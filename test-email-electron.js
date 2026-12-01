'use strict';

// Separate Electron runtime, local data: documents and synthetic addresses only.
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { openEmailWindow } = require('./email-window');
const { waitForText } = require('./test-renderer-ready');
const dataRoot = path.join(require('node:os').tmpdir(), 'opencode');
fs.mkdirSync(dataRoot, { recursive: true });
app.setPath('userData', process.env.ZSB_TEST_USER_DATA ||
  fs.mkdtempSync(path.join(dataRoot, 'zsb-email-check-')));
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
const deadline = setTimeout(() => { console.error('Local email test timed out'); app.exit(1); }, 30000);
app.whenReady().then(async () => {
  let saved, closed = 0;
  const used = ['person+10@example.invalid', 'person+11@example.invalid'];
  const win = openEmailWindow({ BrowserWindow, ipcMain }, {
    base: 'person@example.invalid', used,
    onSave: value => { saved = value; },
    onClose: () => closed++,
    onError: () => { throw Error('Local email document failed'); },
  });
  win.hide();
  win.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_, cb) => cb({ cancel: true }));
  await once(win.webContents, 'did-finish-load');
  await waitForText(win, 'count');
  const initial = await win.webContents.executeJavaScript(`({
    base: document.getElementById('email').value,
    history: document.getElementById('history').value,
    suggestions: Array.from(document.querySelectorAll('#bases option')).map(o => o.value),
    node: typeof require
  })`);
  assert.equal(initial.base, 'person@example.invalid');
  assert.equal(initial.history, [...used].reverse().join('\n'));
  assert.deepEqual(initial.suggestions, ['person@example.invalid']);
  assert.equal(initial.node, 'undefined');
  const prefs = win.webContents.getLastWebPreferences();
  assert.equal(prefs.sandbox, true);
  assert.equal(prefs.contextIsolation, true);
  assert.equal(prefs.nodeIntegration, false);
  await win.webContents.executeJavaScript(`document.getElementById('email').value = 'person+tag@example.invalid';
    document.getElementById('form').dispatchEvent(new Event('submit', { cancelable: true }));`);
  await waitForText(win, 'status');
  assert.equal(saved, undefined);
  assert.match(await win.webContents.executeJavaScript(`document.getElementById('status').textContent`), /without a \+tag/);
  const done = once(win, 'closed');
  // Closing destroys the requesting renderer, so the execution promise may reject.
  await win.webContents.executeJavaScript(`document.getElementById('email').value = 'other@MAIL.example';
    document.getElementById('form').dispatchEvent(new Event('submit', { cancelable: true }));`).catch(() => {});
  await done;
  assert.equal(saved, 'other@mail.example');
  assert.equal(closed, 1);
  assert.equal(ipcMain.listenerCount('zsb-local-email-entry'), 0);
  clearTimeout(deadline);
  console.log('PASS: local email dialog, synthetic history/suggestions, validation, save, IPC cleanup and sandbox flags; Electron ' + process.versions.electron);
  app.exit(0);
}).catch(error => { clearTimeout(deadline); console.error(error); app.exit(1); });
