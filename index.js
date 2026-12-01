'use strict';

const path = require('node:path');
const { openBridge } = require('./bridge');
const { addPinned, bindHost, enrollAutoGrind, SetupError } = require('./hub');
const { openRoutedSession, verificationUrl } = require('./routed-session');
const { guard, hostIssues } = require('./compatibility');
const { settingKeys } = require('./fingerprint-profile');
const { createEmailHistory } = require('./email-history');
const { openEmailWindow } = require('./email-window');
const { openNicknameWindow, nicknameValue } = require('./nickname-window');
const { openPasswordWindow } = require('./password-window');
const { safely, WaitError } = require('./async-guard');

const SESSION_MS = 20 * 60_000;
let cleanup;

function start(ctx) {
  if (cleanup) { safely(cleanup); cleanup = null; }
  const electron = require('electron');
  const compatibility = guard(ctx, electron, 'zsb-account-setup');
  if (!compatibility.ok) return;
  const root = electron.app.getAppPath();
  let PluginHost, routePartition;
  try {
    ({ PluginHost } = require(path.join(root, 'src/plugins/host.js')));
    ({ routePartition } = require(path.join(root, 'src/app/transport.js')));
  } catch {
    compatibility.block('Could not load reviewed Hub integration modules.');
    return;
  }
  if (typeof PluginHost?.prototype?.runAction !== 'function' || typeof routePartition !== 'function') {
    compatibility.block('Missing PluginHost.runAction or routePartition export.');
    return;
  }
  let routes = new Map();
  let current;
  let finalizing = false;
  let stopped = false;
  let message = '';
  let signupPassword = null;
  let passwordWindow = null;
  let signupEmail = null;
  let emailWindow = null;
  let signupNickname = { base: 'roczek', numbered: true };
  let nicknameWindow = null;
  let emailHistory;
  const pendingEmails = new Set();
  const history = () => emailHistory ||= createEmailHistory(ctx.data);
  const selected = () => ctx.settings.get('route');
  function flushHistory() {
    const saved = history();
    saved.flush();
    for (const address of pendingEmails) {
      saved.remember(address);
      pendingEmails.delete(address);
    }
  }

  function enterNickname() {
    if (nicknameWindow && !nicknameWindow.isDestroyed()) {
      nicknameWindow.focus();
      return reply(true, 'Nickname entry is already open.');
    }
    try {
      nicknameWindow = openNicknameWindow(electron, {
        value: signupNickname, nextNumber: Number(ctx.settings.get('usernameNumber')),
        onSave(value) {
          if (stopped || current?.busy || finalizing) throw new SetupError('Wait for the current operation to finish.');
          nicknameValue(value, Number(ctx.settings.get('usernameNumber')));
          signupNickname = value;
          message = 'Nickname selected for this plugin session. Use Fill signup fields to apply it.';
        },
        onClose: win => { if (nicknameWindow === win) nicknameWindow = null; },
        onError: () => { message = 'Could not open local nickname entry. Try again.'; },
      });
      return reply(true, 'Enter the nickname in the local window.');
    } catch {
      return reply(false, 'Could not open local nickname entry.');
    }
  }

  function enterEmail() {
    if (emailWindow && !emailWindow.isDestroyed()) {
      emailWindow.focus();
      return reply(true, 'Email entry is already open.');
    }
    try {
      flushHistory();
      emailWindow = openEmailWindow(electron, {
        base: signupEmail || '', used: history().list(),
        onSave(value) {
          if (stopped || current?.busy || finalizing) throw new SetupError('Wait for the current operation to finish.');
          signupEmail = value;
          message = 'Base email selected. Its +number alias will be filled locally.';
        },
        onClose: win => { if (emailWindow === win) emailWindow = null; },
        onError: () => { message = 'Could not open local email entry. Try again.'; },
      });
      return reply(true, 'Enter the base email in the local window.');
    } catch (error) {
      return reply(false, error instanceof SetupError ? error.message : 'Could not open local email entry.');
    }
  }

  function enterPassword() {
    if (passwordWindow && !passwordWindow.isDestroyed()) {
      passwordWindow.focus();
      return reply(true, 'Password entry is already open.');
    }
    try {
      passwordWindow = openPasswordWindow(electron, {
        onSave(value) {
          if (stopped || current?.busy || finalizing) throw new SetupError('Wait for the current operation to finish.');
          signupPassword = value;
        },
        onClose: win => { if (passwordWindow === win) passwordWindow = null; },
        onError: () => { message = 'Could not open local password entry. Try again.'; },
      });
      return reply(true, 'Enter the password in the local window.');
    } catch { return reply(false, 'Could not open local password entry. Try again.'); }
  }

  function sync(host) {
    const options = [];
    routes = new Map(host.engine.routes);
    for (const { id, group, down } of ctx.network.state().routes) {
      if (id === 'direct' || !routes.has(id)) continue;
      const label = routes.get(id).label;
      const exit = group.startsWith('ip:') ? ' · ' + group.slice(3) : '';
      options.push({ value: id, label: label + exit + (down ? ' · unavailable' : '') });
    }
    ctx.settings.setOptions('route', [{ value: '', label: 'Choose a route' }, ...options]);
    safely(() => host.engine.emit('change'));
    return options.length;
  }

  function end(job, text, adopted = false) {
    if (current !== job) return;
    current = null;
    clearTimeout(job.timeout);
    clearTimeout(job.check);
    message = text;
    safely(() => job.browser?.close(adopted));
    if (!adopted) safely(() => job.abort.abort());
    safely(() => job.bridge?.close());
    // A panel listener must not turn a completed handoff into a failed import.
    try { job.host.engine.emit('change'); } catch {}
  }

  function reply(ok, text) { return { ok, message: text }; }

  function checkHost(host) {
    const issues = hostIssues(host);
    if (issues.length) {
      stopped = true;
      signupPassword = null;
      signupEmail = null;
      signupNickname = null;
      closeLocalWindows();
      if (current) end(current, 'Hub integration changed. Setup stopped.');
      compatibility.block(issues.join(' '));
      return false;
    }
    return compatibility.ok;
  }

  function watchRoute(job) {
    job.check = setTimeout(async () => {
      if (current !== job) return;
      try {
        await job.browser.check();
      } catch {
        end(job, 'The selected route stopped or changed. Restore it and start a new setup session.');
        return;
      }
      if (current === job) watchRoute(job);
    }, 2000);
  }

  async function dispatch(job, command, payload) {
    if (current !== job) return reply(false, 'This setup session ended.');
    if (command === 'status') return reply(true, 'The routed signup window is open on the Hub desktop.');
    if (command === 'cancel') {
      end(job, 'Setup cancelled.');
      return reply(true, message);
    }
    if (command !== 'verify' && command !== 'add') return reply(false, 'Unknown setup command.');
    if (job.busy) return reply(false, 'Wait for the current check to finish.');
    job.busy = true;
    try {
      if (command === 'verify') {
        await job.browser.verify(payload.link);
        return reply(true, 'Verification link opened in the routed window. Complete sign-in there.');
      }
      const identity = await job.browser.identity();
      if (current !== job) return reply(false, 'This setup session ended.');
      finalizing = job;
      const { id, name, started } = addPinned(job.host, job.routeId, identity, job.browser.partition);
      let added = started ? name + ' added, pinned and started.' : name + ' added and pinned. Start it when the route has a free slot and Hub has a main account.';
      // Account storage is committed. Preserve its session before optional writes.
      end(job, added, true);
      // The account is already saved. History failure must not undo its session.
      const importedEmail = identity.email || job.filledNumbers?.address;
      if (importedEmail) {
        pendingEmails.add(importedEmail);
        try { flushHistory(); }
        catch { added += ' Email history save failed. Open Set local email to retry before closing Hub.'; }
      }
      if (job.filledNumbers) {
        const nextUsername = job.filledNumbers.username === null ? null : job.filledNumbers.username + 1;
        const nextEmail = job.filledNumbers.email + 1;
        let failed = false;
        for (const [key, value] of [...(nextUsername !== null ? [['usernameNumber', nextUsername]] : []), ['emailNumber', nextEmail]]) {
          try {
            if (ctx.settings.set(key, value)?.ok === false) failed = true;
          } catch { failed = true; }
        }
        if (failed) {
          added += ' Counter save failed. Before the next signup, set ' +
            (nextUsername !== null ? 'username number to ' + nextUsername + ' and ' : '') + 'email number to ' + nextEmail + '.';
          if (!current) message = added;
        }
      }
      if (job.autoGrind) {
        try { added += await enrollAutoGrind(job.host, ctx, id); }
        catch { added += ' Auto Grind enrollment failed. Select the account in Auto Grind.'; }
      }
      if (!current) message = added;
      try { job.host.engine.emit('change'); } catch {}
      return reply(true, added);
    } catch (error) {
      return reply(false, error instanceof SetupError ? error.message : 'Could not verify the session. Check your signup window and route.');
    } finally {
      job.busy = false;
      if (finalizing === job) finalizing = false;
    }
  }

  const unbind = bindHost(PluginHost, module.exports, {
    routes(host) {
      if (!checkHost(host)) return reply(false, 'Hub integration check failed. Copy the compatibility report and request a review.');
      const count = sync(host);
      return reply(true, count ? 'Choose the route this account will farm on.' : 'Start a route in Hub’s Proxy manager, then refresh.');
    },
    async pair(host) {
      if (!checkHost(host)) return reply(false, 'Hub integration check failed. Copy the compatibility report and request a review.');
      if (stopped || current || finalizing) return reply(false, 'Finish the current setup and account handoff first.');
      sync(host);
      const routeId = selected();
      if (!routes.has(routeId) || host.engine.routeDown(routeId)) {
        return reply(false, 'Choose an available proxy or WireGuard route.');
      }
      const job = current = { host, routeId, busy: false, abort: new AbortController(), autoGrind: ctx.settings.get('autoGrind') === true };
      job.timeout = setTimeout(() => end(job, 'Opening setup timed out. Restore the route and try again.'), 60000);
      message = 'Opening routed signup…';
      try {
        job.browser = await openRoutedSession({
          electron, host, routeId, routePartition, signal: job.abort.signal,
          ...Object.fromEntries(settingKeys.map(key => [key, ctx.settings.get(key)])),
          fingerprintCpu: ctx.settings.get('fingerprintCpu'),
          fingerprintExtras: ctx.settings.get('fingerprintExtras') === true,
          fingerprintMemory: ctx.settings.get('fingerprintMemory'),
          fingerprintLanguage: ctx.settings.get('fingerprintLanguage'),
          fingerprintScreen: ctx.settings.get('fingerprintScreen'),
          onClose: () => end(job, 'Signup window closed.'),
          onStatus: () => { if (current === job) safely(() => host.engine.emit('change')); },
        });
        if (current !== job) {
          safely(() => job.browser.close(false));
          return reply(false, 'This setup session ended.');
        }
        job.bridge = await openBridge((command, payload) => dispatch(job, command, payload));
        if (current !== job) {
          safely(() => job.bridge.close());
          return reply(false, 'This setup session ended.');
        }
        clearTimeout(job.timeout);
        job.timeout = setTimeout(() => end(job, 'Pairing expired. Start a new setup session.'), SESSION_MS);
        watchRoute(job);
        message = 'Opening signup through the selected farming route…';
        safely(() => host.engine.emit('change'));
        return reply(true, message);
      } catch (error) {
        if (current !== job) return reply(false, 'This setup session ended.');
        end(job, error instanceof SetupError || error instanceof WaitError ? error.message : 'Could not open the routed connection. Check Proxy manager and retry.');
        return reply(false, message);
      }
    },
  });

  ctx.panel.action('verify-link', () => {
    const job = current;
    if (!job?.bridge) return reply(false, 'Open routed signup first.');
    const link = electron.clipboard.readText();
    // Only consume a Case Clicker email-verification link. It stays in memory and the routed window.
    try { verificationUrl(link); } catch {
      return reply(false, 'Copy the full Case Clicker verification link from your email first.');
    }
    return dispatch(job, 'verify', { link });
  });
  ctx.panel.action('set-password', () => stopped ? reply(false, 'Setup stopped. Re-enable after reviewing compatibility.') : enterPassword());
  ctx.panel.action('set-email', () => stopped ? reply(false, 'Setup stopped. Re-enable after reviewing compatibility.') : enterEmail());
  ctx.panel.action('set-nickname', () => stopped ? reply(false, 'Setup stopped. Re-enable after reviewing compatibility.') : enterNickname());
  ctx.panel.action('fill-signup', async () => {
    const job = current;
    if (!job?.browser || job.browser.status().phase !== 'ready') return reply(false, 'Open the signup page first.');
    if (job.busy) return reply(false, 'Wait for the current check to finish.');
    if (!signupPassword) return reply(false, 'Set the local password first.');
    if (!signupEmail) return reply(false, 'Set the local base email first.');
    const username = signupNickname?.numbered ? Number(ctx.settings.get('usernameNumber')) : null;
    const email = Number(ctx.settings.get('emailNumber'));
    if (![...(username !== null ? [username] : []), email].every(n => Number.isSafeInteger(n) && n >= 0 && n < 999999)) {
      return reply(false, 'Check the next username and email numbers.');
    }
    job.busy = true;
    try {
      flushHistory();
      const alias = history().next(signupEmail, email);
      await job.browser.fillSignup({ name: nicknameValue(signupNickname, username), email: alias.address, password: signupPassword });
      if (current !== job) return reply(false, 'This setup session ended.');
      job.filledNumbers = { username, email: alias.number, address: alias.address };
      return reply(true, 'Fields filled. Review them and complete signup and verification yourself.');
    } catch (error) {
      return reply(false, error instanceof SetupError ? error.message : 'Could not fill the signup form.');
    } finally {
      job.busy = false;
    }
  });
  ctx.panel.action('add-account', () => {
    const job = current;
    if (!job?.bridge) return reply(false, 'Open routed signup first.');
    return dispatch(job, 'add');
  });
  ctx.panel.action('retry-signup', () => {
    if (current?.busy) return reply(false, 'Wait for the current check to finish.');
    const browser = current?.browser;
    if (!browser || browser.status().phase !== 'error') return reply(false, 'Retry is available when a routed page fails.');
    browser.retry();
    return reply(true, 'Reconnecting on the selected farming route.');
  });
  ctx.panel.action('copy', () => {
    if (!current?.bridge) return reply(false, 'Open routed signup first.');
    electron.clipboard.writeText(current.bridge.code);
    return reply(true, 'Pairing code copied.');
  });
  ctx.panel.action('cancel', () => {
    if (current) end(current, 'Setup cancelled.');
    return reply(true, 'Setup cancelled.');
  });
  ctx.panel.tab('Account Setup', () => {
    const blocks = [{ type: 'notice', text: compatibility.summary }, compatibility.button];
    if (current) {
      const status = current.browser?.status();
      blocks.push({ type: 'notice', text: status?.message || message || 'Opening routed signup…' });
      if (current.autoGrind) blocks.push({ type: 'text', text: 'Auto Grind is selected for this account.' });
      blocks.push({ type: 'buttons', items: [
        ...(status?.phase === 'error' ? [{ label: 'Retry signup', action: 'retry-signup', primary: true }] : []),
        ...(current.bridge && status?.phase !== 'loading' ? [
          { label: 'Set local email / history', action: 'set-email' },
          { label: 'Set local nickname', action: 'set-nickname' },
          { label: 'Fill signup fields', action: 'fill-signup' },
          { label: 'Open copied verification link', action: 'verify-link' },
          { label: 'Add to Hub', action: 'add-account', primary: true },
          { label: 'Copy CLI pairing code', action: 'copy' },
        ] : []),
        { label: 'Cancel setup', action: 'cancel' },
      ] });
    } else {
      if (message) blocks.push({ type: 'notice', text: message });
      blocks.push({ type: 'text', text: 'Profiles apply to the next signup window. Device presets override CPU, RAM, screen and color depth; region presets pair language, HTTP language and timezone. Select the region yourself to match your route. Canvas/audio are optional perturbations; WebGL can hide renderer details. These settings do not guarantee a new Visitor ID.' });
      blocks.push({ type: 'settings', keys: ['route', ...settingKeys, 'fingerprintCpu', 'fingerprintExtras', 'fingerprintMemory', 'fingerprintLanguage', 'fingerprintScreen', 'usernameNumber', 'emailNumber', 'autoGrind'] }, { type: 'buttons', items: [
        { label: 'Set local password', action: 'set-password' },
        { label: 'Set local email / history', action: 'set-email' },
        { label: 'Set local nickname', action: 'set-nickname' },
        { label: 'Refresh Hub routes', action: 'routes' },
        { label: 'Open routed signup', action: 'pair', primary: true },
      ] });
      if (ctx.settings.get('autoGrind') && !ctx.shared.get('auto-grind/enrollment')) {
        blocks.push({ type: 'notice', text: 'Install and enable Auto Grind from External Marketplace to enroll the account after signup.' });
      }
    }
    return { blocks };
  });

  function closeLocalWindows() {
    for (const win of [passwordWindow, emailWindow, nicknameWindow]) {
      safely(() => { if (win && !win.isDestroyed()) win.destroy(); });
    }
  }
  cleanup = () => {
    stopped = true;
    signupPassword = null;
    signupEmail = null;
    signupNickname = null;
    closeLocalWindows();
    safely(unbind);
    if (current) end(current, 'Setup disabled.');
    if (emailHistory || pendingEmails.size) safely(flushHistory);
  };
}

module.exports = { start, stop() { cleanup?.(); cleanup = null; } };
