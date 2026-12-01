'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const hub = require('./hub');
const { openRoutedSession, verificationUrl } = require('./routed-session');
const { hostIssues } = require('./compatibility');
const { normalizeEmail, aliasEmail, createEmailHistory } = require('./email-history');
const { nicknameValue, normalizeNickname } = require('./nickname-window');
require('./test-stability');

function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function pluginFixture({ failedSettings = [], rejectedSettings = [], failAccountSave = false, coreVersion = '1.2.34', compatible = true,
  cachedData = {}, failHistorySave = false, identityEmail } = {}) {
  const actions = {}, timers = new Map(), closed = [], writes = [];
  let handlers, timerId = 0, passwordWindow, emailWindow, nicknameWindow, identityCalls = 0, openOptions;
  let storedData = structuredClone(cachedData);
  const dataWrites = [];
  let open, openBridge, enroll = hub.enrollAutoGrind, failDataRead = false, failBrowserClose = false;
  let bridgeCloses = 0;
  let fill = async () => {}, check = async () => {};
  const ipcMain = new EventEmitter();
  class PasswordWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      if (options.title === 'Local signup email') emailWindow = this;
      else if (options.title === 'Local signup nickname') nicknameWindow = this;
      else passwordWindow = this;
      this.webContents = new EventEmitter();
      this.webContents.setWindowOpenHandler = () => {};
      this.webContents.send = () => {};
    }
    focus() {}
    loadURL() { return Promise.resolve(); }
    isDestroyed() { return this.destroyed === true; }
    close() { this.destroyed = true; this.emit('closed'); }
    destroy() { this.close(); }
  }
  const browser = {
    partition: 'test-partition', status: () => ({ phase: 'ready' }),
    fillSignup: values => fill(values), check: () => check(),
    identity: async () => {
      identityCalls++;
      return { userId: 'test-user', name: 'test', token: 'synthetic-token', ...(identityEmail ? { email: identityEmail } : {}) };
    },
    close: keep => { closed.push(keep); if (failBrowserClose) throw Error('synthetic close failure'); },
  };
  open = async () => browser;
  openBridge = async () => ({ close() { bridgeCloses++; }, code: 'test' });
  const host = {
    runAction() {}, plugins: new Map(), site: { t: { applyRoute() {} } },
    engine: {
      routes: new Map([['test-route', { label: 'test route' }]]),
      emit() {}, hasRoute: () => true, routeDown: () => false, hasRoom: () => true, start() {}, settings: {},
    },
    store: {
      accounts: [], get: () => undefined,
      saveAccounts() { if (failAccountSave) throw Error('simulated disk failure'); },
    },
  };
  const settings = new Map([['route', 'test-route'], ['usernameNumber', 34], ['emailNumber', 10]]);
  const ctx = {
    coreVersion,
    data: {
      get: () => { if (failDataRead) throw Error('synthetic read failure'); return structuredClone(storedData); },
      set: value => {
        if (failHistorySave) throw Error('synthetic cache write failure');
        storedData = structuredClone(value);
        dataWrites.push(structuredClone(value));
      },
    },
    settings: {
      get: key => settings.get(key), setOptions() {},
      set(key, value) {
        writes.push([key, value]);
        if (failedSettings.includes(key)) throw Error('simulated settings failure');
        if (rejectedSettings.includes(key)) return { ok: false, error: 'simulated validation failure' };
        settings.set(key, value);
      },
    },
    network: { state: () => ({ routes: [{ id: 'test-route', group: 'test', down: false }] }) },
    panel: { action: (name, fn) => { actions[name] = fn; }, tab() {} },
    shared: { get() {} },
  };
  const mod = { exports: {} };
  const fakeRequire = name => {
    if (name === './fingerprint-profile') return require(name);
    if (name === './email-history' || name === './email-window') return require(name);
    if (name === './nickname-window') return require(name);
    if (name === './password-window' || name === './async-guard') return require(name);
    if (name === 'node:path') return require(name);
    if (name === './compatibility') return {
      guard: () => ({ ok: compatible, summary: 'Compatibility OK', button: { type: 'text', text: 'test diagnostic' }, block() { this.ok = false; } }),
      hostIssues,
    };
    if (name === './hub') return {
      ...hub, enrollAutoGrind: (...args) => enroll(...args),
      bindHost: (_type, _owner, callbacks) => { handlers = callbacks; return () => {}; },
    };
    if (name === './routed-session') return { verificationUrl, openRoutedSession: async options => { openOptions = options; return open(options); } };
    if (name === './bridge') return { openBridge: (...args) => openBridge(...args) };
    if (name === 'electron') return {
      app: { getAppPath: () => '/fake' }, ipcMain, BrowserWindow: PasswordWindow,
      clipboard: { readText: () => 'https://case-clicker.com/api/auth/verify-email?token=synthetic' },
    };
    if (name.endsWith('host.js')) return { PluginHost: class { runAction() {} } };
    if (name.endsWith('transport.js')) return { routePartition: () => 'test-route' };
    throw Error('Unexpected module: ' + name);
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('./index'), 'utf8'), {
    module: mod, require: fakeRequire, __dirname, AbortController,
    setTimeout: (fn, ms) => { timers.set(++timerId, { fn, ms }); return timerId; },
    clearTimeout: id => timers.delete(id),
  });
  mod.exports.start(ctx);
  return {
    actions, host, closed, writes, settings, timers, dataWrites,
    data: () => structuredClone(storedData),
    failHistory: value => { failHistorySave = value; },
    failRead: value => { failDataRead = value; },
    failClose: () => { failBrowserClose = true; },
    setOpen: fn => { open = fn; },
    setBridge: fn => { openBridge = fn; },
    setEnroll: fn => { enroll = fn; },
    browser, bridgeCloses: () => bridgeCloses,
    pair: () => handlers.pair(host),
    stop: () => mod.exports.stop(),
    identityCalls: () => identityCalls,
    openOptions: () => openOptions,
    setFill: fn => { fill = fn; },
    setCheck: fn => { check = fn; },
    nickname(value, event = {}) {
      actions['set-nickname']();
      ipcMain.emit('zsb-local-nickname-entry', { sender: nicknameWindow.webContents, ...event }, value);
    },
    nicknameWindow: () => nicknameWindow,
    nicknameListeners: () => ipcMain.listenerCount('zsb-local-nickname-entry'),
    email(value = 'synthetic@example.invalid', sender) {
      actions['set-email']();
      ipcMain.emit('zsb-local-email-entry', { sender: sender || emailWindow.webContents }, value);
    },
    password(withEmail = true) {
      actions['set-password']();
      ipcMain.emit('zsb-local-password-entry', { sender: passwordWindow.webContents }, 'synthetic-test-password');
      if (withEmail) {
        actions['set-email']();
        ipcMain.emit('zsb-local-email-entry', { sender: emailWindow.webContents }, 'synthetic@example.invalid');
      }
    },
  };
}

test('failed compatibility check opens no windows, binds no host and registers no setup actions', t => {
  const f = pluginFixture({ compatible: false });
  t.after(f.stop);
  assert.deepEqual(Object.keys(f.actions), []);
  assert.equal(f.timers.size, 0);
  assert.equal(f.host.store.accounts.length, 0);
  assert.deepEqual(f.writes, []);
});

test('a future Hub number can initialize setup when compatibility passes', t => {
  const f = pluginFixture({ coreVersion: '9.9.9' });
  t.after(f.stop);
  assert.equal(typeof f.actions['set-password'], 'function');
});

test('new panel settings reach the routed window without changing the route or enrollment preference', async t => {
  const f = pluginFixture();
  t.after(f.stop);
  for (const [key, value] of Object.entries({
    fingerprintDevice: 'tablet-2736', fingerprintRegion: 'pl-PL', fingerprintTheme: 'dark',
    fingerprintMotion: 'reduce', fingerprintContrast: 'more', fingerprintCanvas: '2',
    fingerprintWebgl: 'hide-debug', fingerprintAudio: '4', fingerprintDepth: '24',
  })) f.settings.set(key, value);
  assert.equal((await f.pair()).ok, true);
  const options = f.openOptions();
  for (const key of require('./fingerprint-profile').settingKeys) assert.equal(options[key], f.settings.get(key));
  assert.equal(options.routeId, 'test-route');
  assert.equal(f.host.store.accounts.length, 0);
  assert.deepEqual(f.writes, []);
});

test('live host API mismatch stops setup before opening or importing accounts', async t => {
  const f = pluginFixture();
  t.after(f.stop);
  delete f.host.site.t.applyRoute;
  assert.equal((await f.pair()).ok, false);
  assert.equal(f.actions['set-password']().ok, false);
  assert.equal(f.host.store.accounts.length, 0);
  assert.equal(f.timers.size, 0);
});

test('stable Hub settings rejection preserves imported session and reports counters', async t => {
  const f = pluginFixture({ rejectedSettings: ['usernameNumber'] });
  t.after(f.stop);
  f.password();
  await f.pair();
  await f.actions['fill-signup']();
  const result = await f.actions['add-account']();
  assert.equal(result.ok, true);
  assert.match(result.message, /Counter save failed.*35.*11/);
  assert.deepEqual(f.closed, [true]);
  assert.equal(f.host.store.accounts.length, 1);
});

for (const failedSettings of [[], ['usernameNumber'], ['emailNumber'], ['usernameNumber', 'emailNumber']]) {
  test('import preserves session; failed counters: ' + (failedSettings.join(', ') || 'none'), async t => {
    const f = pluginFixture({ failedSettings });
    t.after(f.stop);
    f.password();
    assert.equal((await f.pair()).ok, true);
    assert.equal((await f.actions['fill-signup']()).ok, true);
    const result = await f.actions['add-account']();
    assert.equal(result.ok, true);
    assert.equal(f.host.store.accounts.length, 1);
    assert.deepEqual(f.closed, [true]);
    assert.deepEqual(f.writes, [['usernameNumber', 35], ['emailNumber', 11]]);
    if (failedSettings.length) assert.match(result.message, /Counter save failed.*35.*11/);
    else assert.doesNotMatch(result.message, /failed/);
    f.actions.cancel();
    assert.deepEqual(f.closed, [true]);
    assert.equal(f.timers.size, 0);
  });
}

test('account save failure does not advance counters or adopt session', async t => {
  const f = pluginFixture({ failAccountSave: true });
  t.after(f.stop);
  f.password();
  await f.pair();
  await f.actions['fill-signup']();
  assert.equal((await f.actions['add-account']()).ok, false);
  assert.equal(f.host.store.accounts.length, 0);
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.closed, []);
  f.actions.cancel();
  assert.deepEqual(f.closed, [false]);
});

test('fill excludes concurrent import/verification and ignores cancelled completion', async t => {
  const f = pluginFixture(), gate = deferred();
  t.after(f.stop);
  f.password();
  await f.pair();
  f.setFill(() => gate.promise);
  const fill = f.actions['fill-signup']();
  assert.equal((await f.actions['add-account']()).ok, false);
  assert.equal((await f.actions['verify-link']()).ok, false);
  assert.equal(f.identityCalls(), 0);
  f.actions.cancel();
  gate.resolve();
  assert.equal((await fill).ok, false);
  assert.equal(f.host.store.accounts.length, 0);
});

test('route watcher schedules the next lookup only after completion and stops on cancel', async t => {
  const f = pluginFixture(), gate = deferred();
  t.after(f.stop);
  await f.pair();
  f.setCheck(() => gate.promise);
  const [id, timer] = [...f.timers].find(([, value]) => value.ms === 2000);
  f.timers.delete(id); // A fired one-shot timer is no longer pending.
  const running = timer.fn();
  assert.equal([...f.timers.values()].some(value => value.ms === 2000), false);
  f.actions.cancel();
  gate.resolve();
  await running;
  assert.equal(f.timers.size, 0);
});

test('notification failure after account save does not fail handoff', () => {
  const f = pluginFixture();
  try {
    f.host.engine.emit = () => { throw Error('simulated UI failure'); };
    const result = hub.addPinned(f.host, 'test-route', { userId: 'test', token: 'synthetic' }, 'test-partition');
    assert.equal(f.host.store.accounts[0].id, result.id);
  } finally { f.stop(); }
});

test('verification accepts only one nonempty token on the correct endpoint', () => {
  const base = 'https://case-clicker.com';
  assert.equal(verificationUrl(base + '/api/auth/verify-email?token=test'), base + '/api/auth/verify-email?token=test');
  for (const input of [
    base + '/auth/signup?token=test', base + '/api/auth/verify-email',
    base + '/api/auth/verify-email?token=%20', base + '/api/auth/verify-email?token=a&token=b',
    'https://user:pass@case-clicker.com/api/auth/verify-email?token=test',
    'https://example.invalid/api/auth/verify-email?token=test',
  ]) assert.throws(() => verificationUrl(input), hub.SetupError);
});

async function routedFixture(fingerprintSettings = {}) {
  const ready = deferred();
  let win, lookup = async () => 'PROXY proxy.example:8080';
  let fieldQueries = 0;
  const media = new Map();
  let locale, timezone, userAgentArgs;
  class Input {
    constructor() { this.events = []; }
    set value(value) { this.current = value; }
    dispatchEvent(event) { this.events.push(event.type); }
  }
  const fields = { username: new Input(), email: new Input(), password: new Input() };
  const page = {
    navigator: { hardwareConcurrency: 8, deviceMemory: 8, language: 'en-US', languages: ['en-US'] },
    screen: { width: 1920, height: 1080, availWidth: 1920, availHeight: 1040 },
    matchMedia: query => {
      const [, name, value] = /^\(([\w-]+): ([\w-]+)\)$/.exec(query);
      return { matches: media.get(name) === value };
    },
    Intl: {
      NumberFormat: function (language, options) { return new Intl.NumberFormat(language || locale, options); },
      DateTimeFormat: function (language, options) { return new Intl.DateTimeFormat(language || locale, { timeZone: timezone, ...options }); },
    },
    location: { origin: 'https://case-clicker.com', pathname: '/auth/signup' },
    HTMLInputElement: Input, Event: class { constructor(type) { this.type = type; } },
    document: {
      querySelector(selector) {
        fieldQueries++;
        if (selector === 'input[autocomplete="username"]') return fields.username;
        if (selector === 'input[type="email"]') return fields.email;
        if (selector === 'input[type="password"][autocomplete="new-password"]') return fields.password;
        return null;
      },
    },
  };
  page.window = page;
  const ses = Object.assign(new EventEmitter(), {
    clearStorageData: async () => {}, closeAllConnections: async () => {},
    setProxy: async () => {}, resolveProxy: async () => 'PROXY proxy.example:8080',
    setUserAgent(...args) { userAgentArgs = args; }, setPermissionRequestHandler() {}, setPermissionCheckHandler() {},
  });
  const route = { resolveProxy: () => lookup(), getUserAgent: () => 'test-browser' };
  class Window extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      win = this;
      this.webContents = Object.assign(new EventEmitter(), {
        getURL: () => this.url, stop() {}, setWindowOpenHandler() {}, setWebRTCIPHandlingPolicy() {},
        executeJavaScript: async script => vm.runInNewContext(script, page),
      });
      let attached = false;
      this.webContents.debugger = Object.assign(new EventEmitter(), {
        attach() { attached = true; },
        isAttached: () => attached,
        detach() { attached = false; win.webContents.debugger.emit('detach'); },
        async sendCommand(method, params) {
          if (method === 'Emulation.setLocaleOverride') locale = params.locale;
          if (method === 'Emulation.setTimezoneOverride') timezone = params.timezoneId;
          if (method === 'Emulation.setDeviceMetricsOverride') {
            page.innerWidth = params.width; page.innerHeight = params.height; page.devicePixelRatio = params.deviceScaleFactor;
          }
          if (method === 'Emulation.setTouchEmulationEnabled') page.navigator.maxTouchPoints = params.enabled ? params.maxTouchPoints : 0;
          if (method === 'Emulation.setEmulatedMedia') for (const { name, value } of params.features) media.set(name, value);
        },
      });
    }
    setContentSize() {}
    async loadURL(url) {
      this.url = url;
      const parsed = new URL(url);
      page.location = { origin: parsed.origin, pathname: parsed.pathname };
      if (this.options.webPreferences.preload) {
        vm.runInNewContext(fs.readFileSync(this.options.webPreferences.preload, 'utf8'), {
          process: { argv: this.options.webPreferences.additionalArguments }, atob, TextDecoder,
          require: name => {
            assert.equal(name, 'electron');
            return { contextBridge: {
              executeInMainWorld: ({ func, args }) => vm.runInNewContext('(' + func.toString() + ')(...' + JSON.stringify(args) + ')', page),
              exposeInMainWorld: (key, value) => { page[key] = structuredClone(value); },
            } };
          },
        });
      }
      this.webContents.emit('dom-ready');
    }
    isDestroyed() { return !!this.destroyed; }
    destroy() { this.destroyed = true; this.emit('closed'); }
  }
  const browser = await openRoutedSession({
    ...fingerprintSettings,
    electron: { BrowserWindow: Window, session: { fromPartition: id => id === 'route' ? route : ses } },
    host: { engine: { hasRoute: () => true, routeDown: () => false }, site: { t: { applyRoute: async () => {} } } },
    routeId: 'test', routePartition: () => 'route', onClose() {},
    onStatus: () => ready.resolve(),
  });
  // Signup uses only immediately resolved promises in this fixture.
  await ready.promise;
  await new Promise(setImmediate);
  assert.equal(browser.status().phase, 'ready');
  return {
    browser, fields, page, win, ses, fieldQueries: () => fieldQueries, userAgentArgs,
    setLookup: fn => { lookup = fn; },
  };
}

test('navigation during route check prevents any form access or filling', async t => {
  const f = await routedFixture(), gate = deferred();
  t.after(() => f.browser.close());
  f.setLookup(() => gate.promise);
  const result = f.browser.fillSignup({ name: 'test', email: 'test@example.invalid', password: 'synthetic' });
  f.page.location = { origin: 'https://example.invalid', pathname: '/auth/signup' };
  gate.resolve('PROXY proxy.example:8080');
  await assert.rejects(result, /page changed/);
  assert.equal(f.fieldQueries(), 0);
});

test('routed window applies independent profiles, keeps sandboxing and retains choices on retry', async t => {
  const f = await routedFixture({
    fingerprintCpu: 'random', fingerprintMemory: 'off', fingerprintLanguage: 'de-DE', fingerprintScreen: '2560x1440',
  });
  t.after(() => f.browser.close());
  const prefs = f.win.options.webPreferences;
  assert.equal(prefs.sandbox, true);
  assert.equal(prefs.contextIsolation, true);
  assert.equal(prefs.nodeIntegration, false);
  assert.equal(f.page.navigator.deviceMemory, 8);
  assert.deepEqual(Array.from(f.page.navigator.languages), ['de-DE', 'de']);
  assert.equal(f.page.screen.width, 2560);
  assert.equal(f.page.screen.availHeight, 1400);
  const cpu = f.page.navigator.hardwareConcurrency;
  f.browser.retry();
  await new Promise(setImmediate);
  assert.equal(f.browser.status().phase, 'ready');
  assert.equal(f.page.navigator.hardwareConcurrency, cpu);
  assert.equal(f.page.screen.availHeight, 1400);
});

test('invalid profile settings are rejected before opening a route or window', async () => {
  await assert.rejects(openRoutedSession({ fingerprintMemory: '999' }), /Invalid experimental fingerprint settings/);
});

test('routed presets pair request language and runtime values; lost emulation closes the session', async t => {
  const f = await routedFixture({
    fingerprintDevice: 'tablet-2736', fingerprintRegion: 'pl-PL',
    fingerprintTheme: 'dark', fingerprintMotion: 'reduce', fingerprintContrast: 'more',
  });
  t.after(() => f.browser.close());
  assert.deepEqual(f.userAgentArgs, ['test-browser', 'pl-PL,pl']);
  assert.equal(f.page.navigator.maxTouchPoints, 10);
  assert.equal(f.page.devicePixelRatio, 2);
  assert.equal(f.page.Intl.DateTimeFormat().resolvedOptions().timeZone, 'Europe/Warsaw');
  f.win.webContents.debugger.detach();
  assert.equal(f.win.isDestroyed(), true);
  await assert.rejects(f.browser.check(), /closed/);
});

test('semantic fields fill together; disabled fields prevent partial filling', async t => {
  const f = await routedFixture();
  t.after(() => f.browser.close());
  const values = { name: 'test', email: 'test@example.invalid', password: 'synthetic' };
  f.fields.password.disabled = true;
  await assert.rejects(f.browser.fillSignup(values), /Editable signup fields/);
  assert.equal(f.fields.username.current, undefined);
  f.fields.password.disabled = false;
  await f.browser.fillSignup(values);
  assert.equal(f.fields.username.current, values.name);
  assert.equal(f.fields.email.current, values.email);
  assert.equal(f.fields.password.current, values.password);
  assert.deepEqual(f.fields.password.events, ['input', 'change']);
});

test('concurrent route checks share a lookup; subsequent checks remain fresh', async t => {
  const f = await routedFixture(), gate = deferred();
  t.after(() => f.browser.close());
  let calls = 0;
  f.setLookup(() => { calls++; return gate.promise; });
  const first = f.browser.check(), second = f.browser.check();
  assert.equal(calls, 1);
  gate.resolve('PROXY proxy.example:8080');
  await Promise.all([first, second]);
  f.setLookup(async () => { calls++; return 'PROXY changed.example:8080'; });
  await assert.rejects(f.browser.check(), /route changed/);
  assert.equal(calls, 2);
});

test('email parsing accepts other providers and adds exactly +number before @', () => {
  assert.equal(normalizeEmail(' Person@MAIL.example ', true), 'Person@mail.example');
  assert.equal(aliasEmail('Person@mail.example', 17), 'Person+17@mail.example');
  for (const invalid of ['name+old@example.com', 'name..x@example.com', 'a@b@c.com',
    'a@-bad.example', 'a@localhost', 'a\nb@example.com', '<script>@example.com', null]) {
    assert.throws(() => normalizeEmail(invalid, true), hub.SetupError);
  }
  assert.throws(() => aliasEmail('a'.repeat(63) + '@example.com', 10), hub.SetupError);
  assert.throws(() => aliasEmail('a@example.com', 999999), hub.SetupError);
});

test('history skips previous aliases case-insensitively across reload and preserves unrelated plugin data', () => {
  let data = { other: { retained: true } };
  const api = { get: () => structuredClone(data), set: value => { data = structuredClone(value); } };
  const history = createEmailHistory(api);
  history.remember('User+10@EXAMPLE.com');
  history.remember('user+11@example.com');
  const reloaded = createEmailHistory(api);
  assert.deepEqual(reloaded.next('user@example.com', 10), { address: 'user+12@example.com', number: 12 });
  assert.deepEqual(reloaded.next('other@example.com', 10), { address: 'other+10@example.com', number: 10 });
  assert.equal(data.other.retained, true);
  assert.equal(data.emailHistory.used.length, 2);
  assert.throws(() => createEmailHistory({ get: () => ({ emailHistory: { version: 99, used: [] } }) }), /could not be read/);
});

test('base email is required and foreign IPC senders cannot select it', async t => {
  const f = pluginFixture();
  t.after(f.stop);
  f.password(false);
  await f.pair();
  assert.match((await f.actions['fill-signup']()).message, /base email/);
  f.email('foreign@example.invalid', {});
  assert.match((await f.actions['fill-signup']()).message, /base email/);
  f.email('bad+tag@example.invalid');
  assert.match((await f.actions['fill-signup']()).message, /base email/);
  let filled;
  f.setFill(async value => { filled = value; });
  f.email('chosen@mail.example');
  assert.equal((await f.actions['fill-signup']()).ok, true);
  assert.equal(filled.email, 'chosen+10@mail.example');
});

test('successful import records selected alias; filling alone writes no history or secrets', async t => {
  const f = pluginFixture({ cachedData: { retained: 123 } });
  t.after(f.stop);
  f.password();
  await f.pair();
  await f.actions['fill-signup']();
  assert.deepEqual(f.dataWrites, []);
  assert.equal((await f.actions['add-account']()).ok, true);
  assert.deepEqual(f.data().emailHistory.used, ['synthetic+10@example.invalid']);
  assert.equal(f.data().retained, 123);
  assert.doesNotMatch(JSON.stringify(f.data()), /synthetic-test-password|synthetic-token/);
});

test('failed import and cancelled setup do not mark aliases as successfully imported', async t => {
  for (const failAccountSave of [true, false]) {
    const f = pluginFixture({ failAccountSave });
    t.after(f.stop);
    f.password();
    await f.pair();
    await f.actions['fill-signup']();
    if (failAccountSave) assert.equal((await f.actions['add-account']()).ok, false);
    f.actions.cancel();
    assert.deepEqual(f.dataWrites, []);
  }
});

test('cached aliases override a reset email counter and use the chosen number for the next counter', async t => {
  const f = pluginFixture({ cachedData: { emailHistory: { version: 1, used: ['synthetic+10@example.invalid', 'synthetic+11@example.invalid'] } } });
  t.after(f.stop);
  let filled;
  f.setFill(async value => { filled = value; });
  f.password();
  await f.pair();
  await f.actions['fill-signup']();
  assert.equal(filled.email, 'synthetic+12@example.invalid');
  assert.equal((await f.actions['add-account']()).ok, true);
  assert.equal(f.settings.get('emailNumber'), 13);
  assert.equal(f.data().emailHistory.used.length, 3);
});

test('history save failure preserves import/session and can be retried from the local email window', async t => {
  const f = pluginFixture({ failHistorySave: true });
  t.after(f.stop);
  f.password();
  await f.pair();
  await f.actions['fill-signup']();
  const result = await f.actions['add-account']();
  assert.equal(result.ok, true);
  assert.match(result.message, /Email history save failed/);
  assert.deepEqual(f.closed, [true]);
  assert.equal(f.host.store.accounts.length, 1);
  f.failHistory(false);
  assert.equal(f.actions['set-email']().ok, true);
  assert.deepEqual(f.data().emailHistory.used, ['synthetic+10@example.invalid']);
});

test('verified session email takes precedence when the user edits the filled address', async t => {
  const f = pluginFixture({ identityEmail: 'edited+99@mail.example' });
  t.after(f.stop);
  f.password();
  await f.pair();
  await f.actions['fill-signup']();
  assert.equal((await f.actions['add-account']()).ok, true);
  assert.deepEqual(f.data().emailHistory.used, ['edited+99@mail.example']);
});

test('routed identity reads a valid email from the authenticated synthetic session', async t => {
  const f = await routedFixture();
  t.after(() => f.browser.close());
  f.ses.cookies = { get: async () => [{ name: 'session', value: 'synthetic-'.repeat(8) }] };
  f.ses.fetch = async url => ({
    ok: true,
    json: async () => new URL(url).pathname === '/api/auth/get-session'
      ? { user: { id: 'synthetic-user', name: 'Synthetic', emailVerified: true, email: 'chosen+12@MAIL.example' } }
      : { emailVerified: true },
  });
  const identity = await f.browser.identity();
  assert.equal(identity.email, 'chosen+12@mail.example');
  assert.equal(identity.userId, 'synthetic-user');
});

test('malformed history prevents fill instead of silently resetting previous addresses', async t => {
  const f = pluginFixture({ cachedData: { emailHistory: { version: 1, used: ['invalid'] } } });
  t.after(f.stop);
  f.password(false);
  assert.equal(f.actions['set-email']().ok, false);
  assert.deepEqual(f.dataWrites, []);
});

test('nickname validation supports exact names and numbered prefixes without truncation', () => {
  assert.deepEqual(normalizeNickname({ base: ' Player_One ', numbered: false }), { base: 'Player_One', numbered: false });
  assert.equal(nicknameValue({ base: 'Player', numbered: true }, 37), 'Player37');
  assert.equal(nicknameValue({ base: 'Player37', numbered: false }, NaN), 'Player37');
  assert.equal(nicknameValue({ base: 'Żółw', numbered: false }, null), 'Żółw');
  for (const value of [
    null, { base: '', numbered: false }, { base: 'two words', numbered: true },
    { base: '<script>', numbered: false }, { base: 'a\nb', numbered: true },
    { base: 'x'.repeat(41), numbered: false }, { base: 'Player', numbered: 'false' },
  ]) assert.throws(() => normalizeNickname(value), hub.SetupError);
  assert.throws(() => nicknameValue({ base: 'x'.repeat(39), numbered: true }, 37), /at most 40/);
  assert.throws(() => nicknameValue({ base: 'Player', numbered: true }, 999999), /username number/);
});

test('custom numbered nickname fills and advances the existing counter only after import', async t => {
  const f = pluginFixture();
  t.after(f.stop);
  let filled;
  f.setFill(async value => { filled = value; });
  f.password();
  f.nickname({ base: 'CustomPlayer', numbered: true });
  await f.pair();
  assert.equal((await f.actions['fill-signup']()).ok, true);
  assert.equal(filled.name, 'CustomPlayer34');
  assert.deepEqual(f.writes, []);
  assert.equal((await f.actions['add-account']()).ok, true);
  assert.equal(f.settings.get('usernameNumber'), 35);
  assert.doesNotMatch(JSON.stringify(f.data()), /CustomPlayer/);
});

test('exact nickname does not depend on or increment the username counter', async t => {
  const f = pluginFixture({ rejectedSettings: ['usernameNumber'] });
  t.after(f.stop);
  let filled;
  f.setFill(async value => { filled = value; });
  f.password();
  f.settings.set('usernameNumber', 999999);
  f.nickname({ base: 'ExactName', numbered: false });
  await f.pair();
  assert.equal((await f.actions['fill-signup']()).ok, true);
  assert.equal(filled.name, 'ExactName');
  const result = await f.actions['add-account']();
  assert.equal(result.ok, true);
  assert.doesNotMatch(result.message, /Counter save failed/);
  assert.deepEqual(f.writes, [['emailNumber', 11]]);
  assert.equal(f.settings.get('usernameNumber'), 999999);
});

test('foreign nickname IPC and invalid values do not replace the current selection', async t => {
  const f = pluginFixture();
  t.after(f.stop);
  let filled;
  f.setFill(async value => { filled = value; });
  f.password();
  f.nickname({ base: 'Forged', numbered: false }, { sender: {} });
  f.nickname({ base: 'ForgedFrame', numbered: false }, { senderFrame: {} });
  f.nickname({ base: 'bad name', numbered: false });
  await f.pair();
  assert.equal((await f.actions['fill-signup']()).ok, true);
  assert.equal(filled.name, 'roczek34');
});

test('changing nickname mode after filling cannot change the committed counter snapshot', async t => {
  const f = pluginFixture();
  t.after(f.stop);
  f.password();
  f.nickname({ base: 'Prefix', numbered: true });
  await f.pair();
  await f.actions['fill-signup']();
  f.nickname({ base: 'ExactNextTime', numbered: false });
  await f.actions['add-account']();
  assert.deepEqual(f.writes, [['usernameNumber', 35], ['emailNumber', 11]]);
});

test('nickname changes are blocked during fill and stopping closes its local window and IPC', async t => {
  const f = pluginFixture(), gate = deferred();
  t.after(f.stop);
  f.password();
  await f.pair();
  f.setFill(() => gate.promise);
  const filling = f.actions['fill-signup']();
  f.nickname({ base: 'DuringFill', numbered: false });
  assert.equal(f.nicknameWindow().isDestroyed(), false);
  gate.resolve();
  await filling;
  let filled;
  f.setFill(async value => { filled = value; });
  await f.actions['fill-signup']();
  assert.equal(filled.name, 'roczek34');
  f.stop();
  assert.equal(f.nicknameWindow().isDestroyed(), true);
  assert.equal(f.nicknameListeners(), 0);
  assert.equal(f.actions['set-nickname']().ok, false);
});

test('exact nickname counter-save failure mentions only the email counter and preserves the imported session', async t => {
  const f = pluginFixture({ rejectedSettings: ['emailNumber'] });
  t.after(f.stop);
  f.password();
  f.nickname({ base: 'ExactName', numbered: false });
  await f.pair();
  await f.actions['fill-signup']();
  const result = await f.actions['add-account']();
  assert.equal(result.ok, true);
  assert.match(result.message, /Counter save failed.*email number to 11/);
  assert.doesNotMatch(result.message, /username number/);
  assert.deepEqual(f.closed, [true]);
});

test('cancelling during startup aborts its signal and disposes a late browser without leaving timers', async t => {
  const f = pluginFixture(), gate = deferred();
  t.after(f.stop);
  f.setOpen(() => gate.promise);
  const opening = f.pair();
  assert.equal(f.openOptions().signal.aborted, false);
  f.actions.cancel();
  assert.equal(f.openOptions().signal.aborted, true);
  gate.resolve(f.browser);
  assert.equal((await opening).ok, false);
  assert.deepEqual(f.closed, [false]);
  assert.equal(f.timers.size, 0);
});

test('startup deadline exists before browser creation and late bridge completion is closed', async t => {
  const f = pluginFixture(), gate = deferred();
  t.after(f.stop);
  let closed = 0;
  f.setBridge(() => gate.promise);
  const opening = f.pair();
  await new Promise(setImmediate);
  const timeout = [...f.timers.values()].find(timer => timer.ms === 60000);
  assert.ok(timeout);
  timeout.fn();
  gate.resolve({ close() { closed++; } });
  assert.equal((await opening).ok, false);
  assert.equal(closed, 1);
  assert.equal(f.openOptions().signal.aborted, true);
});

test('browser close and UI notification errors cannot undo successful import or skip counters/history', async t => {
  const f = pluginFixture();
  t.after(f.stop);
  f.password();
  await f.pair();
  await f.actions['fill-signup']();
  f.failClose();
  f.host.engine.emit = () => { throw Error('synthetic listener failure'); };
  const result = await f.actions['add-account']();
  assert.equal(result.ok, true);
  assert.deepEqual(f.closed, [true]);
  assert.equal(f.bridgeCloses(), 1);
  assert.equal(f.host.store.accounts.length, 1);
  assert.equal(f.settings.get('emailNumber'), 11);
  assert.deepEqual(f.data().emailHistory.used, ['synthetic+10@example.invalid']);
});

test('new setup waits until the previous Auto Grind handoff has settled', async t => {
  const f = pluginFixture(), gate = deferred();
  t.after(f.stop);
  f.settings.set('autoGrind', true);
  f.setEnroll(() => gate.promise);
  assert.equal((await f.pair()).ok, true);
  const importing = f.actions['add-account']();
  await new Promise(setImmediate);
  assert.equal(f.host.store.accounts.length, 1);
  assert.equal((await f.pair()).ok, false);
  gate.resolve(' Synthetic handoff complete.');
  assert.equal((await importing).ok, true);
  assert.equal((await f.pair()).ok, true);
});

test('a late cancelled import cannot unlock a newer Auto Grind handoff', async t => {
  const f = pluginFixture(), identity = deferred(), enrollment = deferred();
  t.after(f.stop);
  const originalIdentity = f.browser.identity;
  f.browser.identity = () => identity.promise;
  await f.pair();
  const oldImport = f.actions['add-account']();
  f.actions.cancel();
  f.browser.identity = originalIdentity;
  f.settings.set('autoGrind', true);
  f.setEnroll(() => enrollment.promise);
  await f.pair();
  const newImport = f.actions['add-account']();
  await new Promise(setImmediate);
  identity.resolve({ userId: 'stale', name: 'synthetic', token: 'synthetic' });
  assert.equal((await oldImport).ok, false);
  assert.equal((await f.pair()).ok, false);
  enrollment.resolve(' Synthetic handoff complete.');
  assert.equal((await newImport).ok, true);
  assert.equal((await f.pair()).ok, true);
});

test('a late startup rejection does not replace the message of a newer session', async t => {
  const f = pluginFixture(), opening = deferred();
  t.after(f.stop);
  f.setOpen(() => opening.promise);
  const oldPair = f.pair();
  f.actions.cancel();
  f.setOpen(async () => f.browser);
  assert.equal((await f.pair()).ok, true);
  opening.reject(new hub.SetupError('Stale startup failure'));
  const result = await oldPair;
  assert.equal(result.ok, false);
  assert.equal(result.message, 'This setup session ended.');
  assert.equal(f.openOptions().signal.aborted, false);
});

test('first history read failure after manual import retains the email for later retry', async t => {
  const f = pluginFixture({ identityEmail: 'manual+7@example.invalid' });
  t.after(f.stop);
  await f.pair();
  f.failRead(true);
  const result = await f.actions['add-account']();
  assert.equal(result.ok, true);
  assert.match(result.message, /history save failed/);
  f.failRead(false);
  assert.equal(f.actions['set-email']().ok, true);
  assert.deepEqual(f.data().emailHistory.used, ['manual+7@example.invalid']);
});

test('graceful stop retries dirty history after a transient write failure', async () => {
  const f = pluginFixture({ failHistorySave: true });
  f.password();
  await f.pair();
  await f.actions['fill-signup']();
  await f.actions['add-account']();
  f.failHistory(false);
  f.stop();
  assert.deepEqual(f.data().emailHistory.used, ['synthetic+10@example.invalid']);
});
