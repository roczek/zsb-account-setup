'use strict';

const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { openPasswordWindow } = require('./password-window');
const { waitForText } = require('./test-renderer-ready');
const dataRoot = path.join(require('node:os').tmpdir(), 'opencode');
fs.mkdirSync(dataRoot, { recursive: true });
app.setPath('userData', process.env.ZSB_TEST_USER_DATA ||
  fs.mkdtempSync(path.join(dataRoot, 'zsb-password-check-')));
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
const deadline = setTimeout(() => { console.error('Local password test timed out'); app.exit(1); }, 30000);

app.whenReady().then(async () => {
  let saved, errors = 0;
  const callbacks = {
    onSave: value => { saved = value; }, onClose() {}, onError: () => errors++,
  };
  const win = openPasswordWindow({ BrowserWindow, ipcMain }, callbacks);
  win.hide();
  win.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_, cb) => cb({ cancel: true }));
  await once(win.webContents, 'did-finish-load');
  const prefs = win.webContents.getLastWebPreferences();
  assert.equal(prefs.sandbox, true);
  assert.equal(prefs.contextIsolation, true);
  assert.equal(prefs.nodeIntegration, false);
  assert.deepEqual(await win.webContents.executeJavaScript('({ node: typeof require, bridge: typeof window.passwordEntry })'),
    { node: 'undefined', bridge: 'undefined' });
  await win.webContents.executeJavaScript(`document.getElementById('password').value = 'short';
    document.getElementById('form').dispatchEvent(new Event('submit', { cancelable: true }));`);
  await waitForText(win, 'status');
  assert.equal(saved, undefined);
  assert.match(await win.webContents.executeJavaScript(`document.getElementById('status').textContent`), /8–128/);
  const closed = once(win, 'closed');
  await win.webContents.executeJavaScript(`document.getElementById('password').value = 'synthetic-only-password';
    document.getElementById('form').dispatchEvent(new Event('submit', { cancelable: true }));`).catch(() => {});
  await closed;
  assert.equal(saved, 'synthetic-only-password');
  assert.equal(ipcMain.listenerCount('zsb-local-password-entry'), 0);
  assert.equal(errors, 0);
  const crashed = openPasswordWindow({ BrowserWindow, ipcMain }, callbacks);
  crashed.hide();
  await once(crashed.webContents, 'did-finish-load');
  const crashClosed = once(crashed, 'closed');
  crashed.webContents.forcefullyCrashRenderer();
  await crashClosed;
  assert.equal(errors, 1);
  assert.equal(ipcMain.listenerCount('zsb-local-password-entry'), 0);
  clearTimeout(deadline);
  console.log('PASS: synthetic password input, validation, no main-world bridge, sandbox flags and actual renderer-crash cleanup.');
  app.exit(0);
}).catch(error => { clearTimeout(deadline); console.error(error); app.exit(1); });
