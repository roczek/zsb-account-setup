'use strict';

const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { SetupError } = require('./hub');
const { buildProfile } = require('./fingerprint-profile');
const { applyRuntimeProfile, observation, mismatches } = require('./fingerprint-runtime');
const { normalizeEmail } = require('./email-history');
const { waitFor, WaitError, safely } = require('./async-guard');

const SITE = 'https://case-clicker.com';
const SIGNUP = '/auth/signup';
const NAVIGATION_MS = 14_000;

function proxyRule(value) {
  // Chromium returns one rule for a Hub route. Refuse PAC lists and DIRECT fallback.
  const match = /^(PROXY|HTTPS|SOCKS5) (\[[\da-f:]+\]|[a-z\d.-]+):([1-9]\d{0,4})$/i.exec(value);
  if (!match || Number(match[3]) > 65535) throw new SetupError('Hub has not applied a usable proxy to this route.');
  const protocol = { PROXY: 'http', HTTPS: 'https', SOCKS5: 'socks5' }[match[1].toUpperCase()];
  return protocol + '://' + match[2] + ':' + match[3];
}

function siteUrl(input, origin = SITE) {
  if (typeof input !== 'string' || input.length > 6000) throw new SetupError('Paste the Case Clicker verification link.');
  let url;
  try { url = new URL(input.trim()); } catch { throw new SetupError('Paste the full Case Clicker verification link.'); }
  if (url.origin !== origin || url.username || url.password) throw new SetupError('Use a link from ' + origin + '.');
  return url.href;
}

function verificationUrl(input, origin = SITE) {
  const url = new URL(siteUrl(input, origin));
  const tokens = url.searchParams.getAll('token');
  if (url.pathname !== '/api/auth/verify-email' || tokens.length !== 1 || !tokens[0].trim()) {
    throw new SetupError('Copy the full Case Clicker email-verification link.');
  }
  return url.href;
}

function loadDocument(win, url, origin, signal) {
  const contents = win.webContents;
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = error => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      contents.removeListener('dom-ready', ready);
      contents.removeListener('did-fail-load', failed);
      signal.removeEventListener('abort', stop);
      if (error) reject(error);
      else resolve();
    };
    const ready = () => {
      try { siteUrl(contents.getURL(), origin); } catch { return; }
      finish();
    };
    const navigationError = (code, description) => {
      const name = String(description || code || '').match(/\b(?:net::)?ERR_[A-Z_]+\b/)?.[0];
      const numeric = Number.isInteger(code) ? String(code) : null;
      const detail = [name, numeric].filter(Boolean).join(', ');
      return new SetupError('The routed page could not open' + (detail ? ' (' + detail + ')' : '') + '.');
    };
    const failed = (_event, code, description, _url, mainFrame) => {
      if (mainFrame && code !== -3) finish(navigationError(code, description));
    };
    const stop = () => finish(new SetupError('The signup window was closed.'));
    const timer = setTimeout(() => {
      finish(new SetupError('The routed page took too long to respond.'));
      safely(() => contents.stop());
    }, NAVIGATION_MS);
    if (signal.aborted) { stop(); return; }
    contents.on('dom-ready', ready);
    contents.on('did-fail-load', failed);
    signal.addEventListener('abort', stop, { once: true });
    try {
      Promise.resolve(win.loadURL(url)).then(ready, error => finish(navigationError(error?.errno ?? error?.code, error?.message)));
    } catch (error) {
      finish(navigationError(error?.errno ?? error?.code, error?.message));
    }
  });
}

function messageURL(title, text) {
  const escape = value => value.replace(/[&<>]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char]);
  const html = `<!doctype html><html lang="en"><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
    <title>Routed Account Setup</title><style>body{margin:0;background:#101017;color:#e8e8f1;font:16px system-ui;display:grid;
    place-items:center;min-height:100vh}main{max-width:420px;padding:24px}h1{font-size:24px;margin:0 0 12px}p{color:#b1b1c3;margin:0;line-height:1.5}</style>
    <main><h1>${escape(title)}</h1><p>${escape(text)}</p></main></html>`;
  return 'data:text/html;charset=UTF-8,' + encodeURIComponent(html);
}

async function openRoutedSession(options) {
  const { electron, host, routeId, routePartition, onClose, onStatus = () => {}, origin = SITE } = options;
  let cpu, profile;
  try {
    ({ cpu, profile } = buildProfile(options));
  } catch {
    throw new SetupError('Invalid experimental fingerprint settings. Choose values from the settings list.');
  }
  const { engine } = host;
  const { session, BrowserWindow } = electron;
  const partition = 'persist:zsb-account-setup-' + randomUUID();
  const routeSession = session.fromPartition(routePartition(routeId));
  const ses = session.fromPartition(partition, { cache: false });
  let win;
  let closed = false;
  let loading = false;
  let routeCheck;
  let runtime;
  let status = { phase: 'loading', message: 'Opening signup through the selected farming route…' };
  const abort = new AbortController();
  const run = (operation, extra = {}) => waitFor(operation, {
    signal: abort.signal, timeout: NAVIGATION_MS, message: 'The routed operation timed out. Restore the route and retry.', ...extra,
  });
  const cancelFromParent = () => close();
  const preventDownload = event => event.preventDefault();

  function routeAvailable() {
    if (routeId === 'direct' || !engine.hasRoute(routeId) || engine.routeDown(routeId)) {
      throw new SetupError('The selected route is unavailable. Restore it or restart setup.');
    }
  }

  function close(keepSession = false) {
    if (closed) return;
    closed = true;
    abort.abort();
    options.signal?.removeEventListener('abort', cancelFromParent);
    safely(() => runtime?.dispose());
    safely(() => { if (win && !win.isDestroyed()) win.destroy(); });
    safely(() => ses.removeListener('will-download', preventDownload));
    if (!keepSession) {
      safely(() => ses.closeAllConnections());
      safely(() => ses.clearStorageData());
    }
  }

  function checkRoute(rule) {
    // Share only an in-flight lookup; every later check performs a fresh lookup.
    if (!routeCheck) {
      routeCheck = (async () => {
        if (closed) throw new SetupError('The signup window is closed.');
        runtime?.check();
        routeAvailable();
        if (proxyRule(await run(() => routeSession.resolveProxy(origin))) !== rule) {
          throw new SetupError('The selected route changed. Start a new setup session.');
        }
        if (closed) throw new SetupError('The signup window is closed.');
        routeAvailable();
      })().finally(() => { routeCheck = null; });
    }
    return routeCheck;
  }

  function setStatus(phase, message) {
    status = { phase, message };
    safely(onStatus);
  }

  options.signal?.addEventListener('abort', cancelFromParent, { once: true });
  if (options.signal?.aborted) cancelFromParent();
  try {
    routeAvailable();
    const rule = proxyRule(await run(() => routeSession.resolveProxy(origin)));
    const proxy = { mode: 'fixed_servers', proxyRules: rule, proxyBypassRules: '<local>' };
    // Register this fresh partition with Hub's proxy-auth handler. Routes may
    // share a gateway and port while using different credentials; without this
    // association Hub cannot safely choose which credentials to provide.
    const transport = host.site?.t;
    if (!transport || typeof transport.applyRoute !== 'function') {
      throw new SetupError('Hub proxy authentication is unavailable for this version.');
    }
    await run(() => transport.applyRoute(partition, routeId));
    await checkRoute(rule);
    async function prepare() {
      await checkRoute(rule);
      await run(() => ses.closeAllConnections());
      await run(() => ses.setProxy(proxy));
      await checkRoute(rule);
      if (proxyRule(await run(() => ses.resolveProxy(origin))) !== rule) {
        throw new SetupError('The signup window could not lock to the selected route.');
      }
    }
    const acceptLanguages = profile?.locale ? profile.locale + ',' + profile.locale.split('-')[0] : undefined;
    ses.setUserAgent(routeSession.getUserAgent(), acceptLanguages);
    await prepare();
    if (closed) throw new SetupError('The signup window is closed.');

    const profileArg = profile ? Buffer.from(JSON.stringify(profile)).toString('base64url') : null;
    win = new BrowserWindow({
      title: 'ZSB Hub · Routed Account Setup', width: 920, height: 820, autoHideMenuBar: true,
      backgroundColor: '#101017',
      webPreferences: {
        session: ses, nodeIntegration: false, contextIsolation: true, sandbox: true,
        ...(cpu || profile ? {
          preload: path.join(__dirname, 'fingerprint-preload.js'),
          additionalArguments: [...(cpu ? ['--zsb-test-cpu=' + cpu] : []), ...(profileArg ? ['--zsb-test-profile=' + profileArg] : [])],
        } : {}),
      },
    });
    ses.setPermissionRequestHandler((_, __, respond) => respond(false));
    ses.setPermissionCheckHandler(() => false);
    ses.on('will-download', preventDownload);
    const contents = win.webContents;
    contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    function limitNavigation(event, details) {
      if (details?.isMainFrame === false || event.isMainFrame === false) return;
      try { siteUrl(details?.url || event.url || details, origin); } catch { event.preventDefault(); }
    }
    contents.on('will-navigate', limitNavigation);
    contents.on('will-redirect', limitNavigation);
    win.once('closed', () => {
      if (closed) return;
      close();
      safely(() => onClose?.());
    });
    contents.on('render-process-gone', () => {
      if (closed) return;
      close();
      safely(() => onClose?.());
    });
    try {
      runtime = await applyRuntimeProfile(win, profile, () => {
        if (!closed) {
          close();
          safely(() => onClose?.());
        }
      }, { signal: abort.signal });
    } catch {
      throw new SetupError('Experimental browser emulation is unavailable. Close DevTools and start a new setup, or disable the selected profile.');
    }

    async function showMessage(title, text) {
      if (!closed) await run(() => win.loadURL(messageURL(title, text))).catch(() => {});
    }

    async function signup(retry = false) {
      if (closed || loading) return;
      loading = true;
      setStatus('loading', 'Opening signup through the selected farming route…');
      try {
        await showMessage('Opening routed signup', 'Connecting to Case Clicker through the farming route selected in Hub.');
        if (retry) await prepare();
        try {
          await loadDocument(win, origin + SIGNUP, origin, abort.signal);
        } catch (error) {
          if (closed) return;
          setStatus('loading', 'Retrying on the same farming route…');
          await prepare();
          await loadDocument(win, origin + SIGNUP, origin, abort.signal);
        }
        if (cpu || profile) {
          runtime?.check();
          const observed = await run(() => contents.executeJavaScript(observation));
          const codes = ['OK', 'PROFILE_INVALID', 'PROFILE_DECODE_FAILED', 'BRIDGE_UNAVAILABLE', 'APPLY_FAILED', 'BRIDGE_EXECUTION_FAILED'];
          const code = codes.includes(observed?.code) ? observed.code : 'PRELOAD_STATUS_MISSING';
          const differences = mismatches(observed, cpu, profile);
          if (code !== 'OK' || differences.length) {
            throw new SetupError('Experimental profile check failed (' + code +
              (differences.length ? '; mismatch: ' + differences.join(', ') : '') + ').');
          }
        }
        if (!closed) setStatus('ready', 'Complete signup in the routed window. Copy the verification link when your email arrives.');
      } catch (error) {
        if (closed) return;
        const reason = error instanceof SetupError || error instanceof WaitError ? error.message : 'The routed page could not open.';
        setStatus('error', reason + ' Choose Retry signup to reconnect.');
        await showMessage('Signup could not open', reason + ' Use Retry signup in Hub’s Account Setup tab.');
      } finally {
        loading = false;
      }
    }

    void signup();

    async function read(path, token, deadline) {
      const signal = AbortSignal.any([abort.signal, deadline, AbortSignal.timeout(8000)]);
      const res = await run(() => ses.fetch(origin + path, {
        headers: { Authorization: 'Bearer ' + token },
        credentials: 'omit', redirect: 'error',
        signal,
      }), { signal });
      if (!res.ok) {
        void res.body?.cancel().catch(() => {});
        return null;
      }
      return run(() => res.json(), { signal }).catch(error => {
        if (signal.aborted || error instanceof WaitError) throw error;
        return null;
      });
    }

    async function identity() {
      if (closed || loading) throw new SetupError('Wait for the routed signup window to finish loading.');
      const deadline = AbortSignal.timeout(25000);
      const signal = AbortSignal.any([abort.signal, deadline]);
      await checkRoute(rule);
      try { siteUrl(contents.getURL(), origin); } catch { throw new SetupError('Open Case Clicker in the signup window first.'); }
      const cookies = await run(() => ses.cookies.get({ url: origin }), { signal });
      const tokens = cookies.filter(cookie => /token|jwt|session|auth/i.test(cookie.name)).map(cookie => cookie.value);
      const browserToken = await run(() => contents.executeJavaScript(
        JSON.stringify(origin) + " === location.origin ? localStorage.getItem('token') || sessionStorage.getItem('token') || '' : ''",
      ), { signal }).catch(error => {
        if (signal.aborted || error instanceof WaitError) throw error;
        return '';
      });
      const candidates = [...new Set([browserToken, ...tokens])].filter(token =>
        typeof token === 'string' && token.length >= 45 && token.length <= 8192 && /^[\x21-\x7e]+$/.test(token),
      ).slice(0, 8);
      for (const token of candidates) {
        await checkRoute(rule);
        const account = await read('/api/me', token, deadline);
        if (!account) continue;
        const current = await read('/api/auth/get-session', token, deadline);
        if (current?.user?.emailVerified === false || account.emailVerified === false) {
          throw new SetupError('Complete email verification and sign in in the routed window.');
        }
        const userId = current?.user?.id || current?.session?.userId
          || (await read('/api/user/profile', token, deadline))?.userId;
        if (typeof userId !== 'string' || !/^[\w-]{1,128}$/.test(userId)) continue;
        const name = typeof current?.user?.name === 'string'
          ? current.user.name.replace(/\p{C}/gu, '').trim().slice(0, 40) : '';
        await checkRoute(rule);
        let email;
        try { email = normalizeEmail(current?.user?.email || account.email); } catch {}
        return { userId, name, token, ...(email ? { email } : {}) };
      }
      throw new SetupError('Finish signup, verify your email and sign in before adding the account.');
    }

    return {
      partition, close, identity, check: () => checkRoute(rule),
      status: () => status,
      retry() { void signup(true); },
      async fillSignup(values) {
        if (closed || loading || new URL(contents.getURL()).origin !== origin || new URL(contents.getURL()).pathname !== SIGNUP) {
          throw new SetupError('Open the signup page before filling fields.');
        }
        await checkRoute(rule);
        const script = `(() => {
          if (location.origin !== ${JSON.stringify(origin)} || location.pathname !== ${JSON.stringify(SIGNUP)}) return 'wrong-page';
          const values = ${JSON.stringify(values)};
          const username = document.querySelector('input[autocomplete="username"]')
            || document.querySelector('input[name="username"]')
            || document.querySelector('input[placeholder="Username"]');
          const password = document.querySelector('input[type="password"][autocomplete="new-password"]')
            || document.querySelector('input[type="password"]');
          const fields = [
            [username, values.name],
            [document.querySelector('input[type="email"]'), values.email],
            [password, values.password]
          ];
          if (fields.some(([field]) => !field || field.disabled || field.readOnly)
            || new Set(fields.map(([field]) => field)).size !== fields.length) return 'missing-fields';
          const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          for (const [field, value] of fields) {
            set.call(field, value);
            field.dispatchEvent(new Event('input', { bubbles: true }));
            field.dispatchEvent(new Event('change', { bubbles: true }));
          }
          return 'filled';
        })()`;
        const result = await run(() => contents.executeJavaScript(script));
        if (result === 'wrong-page') throw new SetupError('The page changed. Open signup before filling fields.');
        if (result !== 'filled') throw new SetupError('Editable signup fields not found. No fields were filled.');
      },
      async verify(input) {
        if (loading) throw new SetupError('Wait for the routed window to finish loading.');
        const url = verificationUrl(input, origin);
        await checkRoute(rule);
        loading = true;
        setStatus('loading', 'Opening the verification link on the selected route…');
        try {
          await loadDocument(win, url, origin, abort.signal);
          setStatus('ready', 'Verification page opened. Finish signing in, then select Add to Hub.');
        } catch (error) {
          if (!closed) {
            setStatus('error', (error instanceof SetupError || error instanceof WaitError ? error.message : 'The verification page could not open.') + ' Try the copied link again.');
            await showMessage('Verification page could not open', 'Return to Account Setup in Hub and try the copied link again.');
          }
          throw error;
        } finally {
          loading = false;
        }
      },
    };
  } catch (error) {
    close();
    throw error;
  }
}

module.exports = { openRoutedSession, proxyRule, siteUrl, verificationUrl, loadDocument };
