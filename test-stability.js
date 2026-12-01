'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, getEventListeners } = require('node:events');
const http = require('node:http');
const { waitFor, WaitError, safely } = require('./async-guard');
const { openLocalWindow } = require('./local-window');
const { openRoutedSession, loadDocument } = require('./routed-session');
const { openBridge, bodyOf } = require('./bridge');
const { createEmailHistory } = require('./email-history');
const { bindHost, addPinned, enrollAutoGrind, SetupError } = require('./hub');
const { applyRuntimeProfile } = require('./fingerprint-runtime');

const tick = () => new Promise(setImmediate);

test('bounded waits clear abort listeners and ignore late rejected native promises', async () => {
  const abort = new AbortController();
  let rejectLate;
  const result = waitFor(() => new Promise((_, reject) => { rejectLate = reject; }), { signal: abort.signal });
  assert.equal(getEventListeners(abort.signal, 'abort').length, 1);
  abort.abort();
  await assert.rejects(result, WaitError);
  assert.equal(getEventListeners(abort.signal, 'abort').length, 0);
  rejectLate(Error('synthetic late rejection'));
  await tick();
  let calls = 0;
  await assert.rejects(waitFor(() => calls++, { signal: abort.signal }), WaitError);
  assert.equal(calls, 0);
});

test('bounded waits handle timeout, synchronous throws and completed operations', async () => {
  await assert.rejects(waitFor(() => new Promise(() => {}), { timeout: 5, message: 'synthetic deadline' }), /synthetic deadline/);
  await assert.rejects(waitFor(() => { throw Error('synthetic sync failure'); }), /synthetic sync failure/);
  assert.equal(await waitFor(() => 42), 42);
  for (const reason of [undefined, null, false, 0, '']) {
    const result = await waitFor(() => Promise.reject(reason)).then(
      () => ({ rejected: false }), error => ({ rejected: true, error }),
    );
    assert.deepEqual(result, { rejected: true, error: reason });
  }
  safely(() => { throw Error('synthetic cleanup failure'); });
  safely(() => Promise.reject(Error('synthetic cleanup rejection')));
  await tick();
});

function localFixture(load) {
  let win, saved, closes = 0, errors = 0;
  const ipcMain = new EventEmitter();
  class Window extends EventEmitter {
    constructor(options) {
      super(); win = this; this.options = options;
      this.webContents = Object.assign(new EventEmitter(), {
        mainFrame: {}, setWindowOpenHandler() {}, getURL: () => this.url,
        send() {},
      });
    }
    loadURL(url) { this.url = url; return load ? load(this) : Promise.resolve(); }
    close() { this.destroyed = true; this.emit('closed'); }
    destroy() { this.close(); }
    isDestroyed() { return !!this.destroyed; }
  }
  return {
    open: () => openLocalWindow({ BrowserWindow: Window, ipcMain }, {
      title: 'Synthetic local window', width: 400, height: 300, preload: '/synthetic',
      channel: 'synthetic-entry', html: '<!doctype html><body>Local synthetic test</body>',
      state: { synthetic: true }, onSubmit: value => { saved = value; },
      onClose: () => closes++, onError: () => errors++,
    }),
    win: () => win, saved: () => saved, closes: () => closes, errors: () => errors, ipcMain,
  };
}

test('synchronous local-window load failure destroys the window and removes its IPC listener', () => {
  const f = localFixture(() => { throw Error('synthetic load failure'); });
  assert.throws(f.open, SetupError);
  assert.equal(f.win().isDestroyed(), true);
  assert.equal(f.ipcMain.listenerCount('synthetic-entry-entry'), 0);
  assert.equal(f.closes(), 1);
  assert.equal(f.errors(), 1);
});

test('late load rejection after manual close does not report an error for a replacement window', async () => {
  let reject;
  const f = localFixture(() => new Promise((_, no) => { reject = no; }));
  f.open().close();
  reject(Error('synthetic late load error'));
  await tick();
  assert.equal(f.errors(), 0);
  assert.equal(f.closes(), 1);
  assert.equal(f.ipcMain.listenerCount('synthetic-entry-entry'), 0);
});

test('local renderer crash cleans up and foreign frames/documents cannot submit values', () => {
  const f = localFixture(), win = f.open(), sender = win.webContents;
  f.ipcMain.emit('synthetic-entry-entry', { sender: {}, senderFrame: sender.mainFrame }, 'foreign');
  f.ipcMain.emit('synthetic-entry-entry', { sender, senderFrame: {} }, 'foreign frame');
  win.url = 'https://example.invalid';
  f.ipcMain.emit('synthetic-entry-entry', { sender, senderFrame: sender.mainFrame }, 'foreign page');
  assert.equal(f.saved(), undefined);
  sender.emit('render-process-gone', {}, { reason: 'crashed' });
  assert.equal(win.isDestroyed(), true);
  assert.equal(f.ipcMain.listenerCount('synthetic-entry-entry'), 0);
  assert.equal(f.errors(), 1);
});

test('local reply failure is contained and closing still cleans the listener', () => {
  const f = localFixture(), win = f.open();
  win.webContents.send = () => { throw Error('synthetic destroyed renderer'); };
  assert.doesNotThrow(() => win.webContents.emit('did-finish-load'));
  win.close();
  assert.equal(f.ipcMain.listenerCount('synthetic-entry-entry'), 0);
});

test('routed startup cancellation during a stuck proxy lookup never opens a window', async () => {
  const abort = new AbortController();
  let windows = 0, cleared = 0;
  const ses = Object.assign(new EventEmitter(), {
    clearStorageData: async () => { cleared++; }, closeAllConnections: async () => {},
  });
  const opening = openRoutedSession({
    signal: abort.signal, routeId: 'synthetic', routePartition: () => 'route',
    electron: {
      session: { fromPartition: id => id === 'route' ? { resolveProxy: () => new Promise(() => {}) } : ses },
      BrowserWindow: class { constructor() { windows++; } },
    },
    host: { engine: { hasRoute: () => true, routeDown: () => false } },
  });
  abort.abort();
  await assert.rejects(opening, WaitError);
  assert.equal(windows, 0);
  assert.equal(cleared, 1);
  assert.equal(getEventListeners(abort.signal, 'abort').length, 0);
});

test('synchronous navigation errors remove all navigation and abort listeners', async () => {
  const contents = Object.assign(new EventEmitter(), { getURL: () => 'https://example.invalid', stop() {} });
  const abort = new AbortController();
  await assert.rejects(loadDocument({
    webContents: contents, loadURL() { throw Error('ERR_FAILED synthetic secret detail'); },
  }, 'https://example.invalid', 'https://example.invalid', abort.signal), /ERR_FAILED/);
  assert.equal(contents.listenerCount('dom-ready'), 0);
  assert.equal(contents.listenerCount('did-fail-load'), 0);
  assert.equal(getEventListeners(abort.signal, 'abort').length, 0);
});

test('cancellation during emulation initialization releases the debugger', async () => {
  const abort = new AbortController();
  let attached = false;
  const debug = Object.assign(new EventEmitter(), {
    isAttached: () => attached, attach() { attached = true; },
    detach() { attached = false; this.emit('detach'); },
    sendCommand: () => new Promise(() => {}),
  });
  const applying = applyRuntimeProfile({
    webContents: { debugger: debug }, loadURL: async () => {}, isDestroyed: () => false,
  }, { theme: 'dark' }, () => {}, { signal: abort.signal });
  await tick();
  assert.equal(attached, true);
  abort.abort();
  await assert.rejects(applying, WaitError);
  assert.equal(attached, false);
  assert.equal(debug.listenerCount('detach'), 0);
});

test('invalid cache reload is atomic rather than partly merging corrupted history', () => {
  let data = { emailHistory: { version: 1, used: ['known+1@example.invalid'] } };
  const history = createEmailHistory({ get: () => data });
  data = { emailHistory: { version: 1, used: ['unexpected+1@example.invalid', 'invalid'] } };
  assert.throws(() => history.list(), /could not be read/);
  data = {};
  assert.deepEqual(history.list(), ['known+1@example.invalid']);
});

test('an unbound host wrapper becomes inert even if another plugin wraps it', async () => {
  const owner = {}, actions = { synthetic: () => 'intercepted' };
  class Host {
    constructor() { this.plugins = new Map([['zsb-account-setup', { mod: owner, state: 'running' }]]); }
    runAction() { return 'original'; }
  }
  const unbind = bindHost(Host, owner, actions), wrapped = Host.prototype.runAction;
  Host.prototype.runAction = function (...args) { return wrapped.apply(this, args); };
  const host = new Host();
  assert.equal(await host.runAction('zsb-account-setup', 'synthetic'), 'intercepted');
  unbind();
  assert.equal(await host.runAction('zsb-account-setup', 'synthetic'), 'original');
});

test('account ID exhaustion is bounded and rollback removes only the attempted account', () => {
  let saves = 0;
  const host = {
    engine: { hasRoute: () => true, routeDown: () => false, settings: {}, emit() {} },
    store: { accounts: [], get: () => true, saveAccounts() { saves++; } },
  };
  assert.throws(() => addPinned(host, 'synthetic', { userId: 'synthetic' }, 'test'), /allocate/);
  assert.equal(saves, 0);
  host.store.get = () => undefined;
  host.store.saveAccounts = () => { host.store.accounts.push({ id: 'unrelated' }); throw Error('synthetic save failure'); };
  assert.throws(() => addPinned(host, 'synthetic', { userId: 'synthetic' }, 'test'), /could not save/);
  assert.deepEqual(host.store.accounts, [{ id: 'unrelated' }]);
});

test('enrollment cleanup cannot remove a newer ticket or turn success into failure', async () => {
  for (const replace of [false, true]) {
    const shared = new Map([['auto-grind/enrollment', { version: 1 }]]);
    const ctx = { shared: {
      get: key => shared.get(key),
      set: (key, value) => {
        if (value === null && !replace) throw Error('synthetic cleanup failure');
        shared.set('zsb-account-setup/' + key, value);
      },
    } };
    const result = await enrollAutoGrind({ runAction: async () => {
      if (replace) shared.set('zsb-account-setup/auto-grind-enrollment', { ticket: 'newer' });
      return { ok: true, message: 'Synthetic success' };
    } }, ctx, 'synthetic');
    assert.match(result, /Synthetic success/);
    if (replace) assert.equal(shared.get('zsb-account-setup/auto-grind-enrollment').ticket, 'newer');
  }
});

function stream(chunks) {
  return { iterator: () => (async function* () { for (const chunk of chunks) yield chunk; })() };
}
test('bridge preserves split UTF-8 bytes and rejects oversized, invalid UTF-8 or non-object JSON', async () => {
  const raw = Buffer.from('{"name":"Żółw"}');
  const chunks = [...raw].map(byte => Buffer.from([byte]));
  assert.deepEqual(await bodyOf(stream(chunks)), { name: 'Żółw' });
  for (const chunks of [
    [Buffer.alloc(8193)], [Buffer.from([0xff])], [Buffer.from('[]')], [Buffer.from('null')], [Buffer.from('not json')],
  ]) await assert.rejects(bodyOf(stream(chunks)));
});

function request(bridge, { method = 'POST', endpoint = '/status', headers = {}, body = '{}' } = {}) {
  const split = bridge.code.indexOf('-'), port = Number(bridge.code.slice(0, split)), token = bridge.code.slice(split + 1);
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1', port, method, path: endpoint,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...headers },
    }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, data: JSON.parse(text) }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('real loopback bridge enforces authentication/origin/commands and drains a cancel response', async t => {
  let calls = 0;
  const bridge = await openBridge(async command => {
    calls++;
    if (command === 'cancel') bridge.close();
    return { ok: true, message: 'Synthetic result' };
  });
  t.after(() => bridge.close());
  for (const options of [
    { headers: { Authorization: 'Bearer invalid' } },
    { headers: { Origin: '' } },
    { headers: { 'Sec-Fetch-Site': 'same-origin' } },
    { headers: { Host: 'example.invalid' } },
  ]) assert.equal((await request(bridge, options)).status, 403);
  assert.equal(calls, 0);
  assert.equal((await request(bridge, { endpoint: '/unexpected' })).status, 404);
  assert.equal((await request(bridge, { body: '[]' })).status, 400);
  assert.equal((await request(bridge, { headers: { 'Content-Type': 'application/json; charset=utf-8' } })).status, 200);
  assert.equal((await request(bridge, { endpoint: '/cancel' })).status, 200);
  bridge.close(); // Idempotent.
  await tick();
});
