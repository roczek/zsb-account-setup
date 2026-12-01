'use strict';

// Separate Electron runtime; local documents and synthetic nicknames only.
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { openNicknameWindow } = require('./nickname-window');
const { waitForText } = require('./test-renderer-ready');
const dataRoot = path.join(require('node:os').tmpdir(), 'opencode');
fs.mkdirSync(dataRoot, { recursive: true });
app.setPath('userData', process.env.ZSB_TEST_USER_DATA ||
  fs.mkdtempSync(path.join(dataRoot, 'zsb-nickname-check-')));
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
const deadline = setTimeout(() => { console.error('Local nickname test timed out'); app.exit(1); }, 30000);

async function check(numbered) {
  let saved, closed = 0;
  const win = openNicknameWindow({ BrowserWindow, ipcMain }, {
    value: { base: 'Sample', numbered: true }, nextNumber: 37,
    onSave: value => { saved = value; },
    onClose: () => closed++,
    onError: () => { throw Error('Local nickname document failed'); },
  });
  win.hide();
  win.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_, cb) => cb({ cancel: true }));
  await once(win.webContents, 'did-finish-load');
  await waitForText(win, 'preview');
  const initial = await win.webContents.executeJavaScript(`({
    base: document.getElementById('nickname').value,
    numbered: document.getElementById('numbered').checked,
    preview: document.getElementById('preview').textContent,
    node: typeof require
  })`);
  assert.equal(initial.base, 'Sample');
  assert.equal(initial.numbered, true);
  assert.equal(initial.preview, 'Will fill: Sample37');
  assert.equal(initial.node, 'undefined');
  const prefs = win.webContents.getLastWebPreferences();
  assert.equal(prefs.sandbox, true);
  assert.equal(prefs.contextIsolation, true);
  assert.equal(prefs.nodeIntegration, false);
  await win.webContents.executeJavaScript(`document.getElementById('nickname').value = 'bad name';
    document.getElementById('form').dispatchEvent(new Event('submit', { cancelable: true }));`);
  await waitForText(win, 'status');
  assert.equal(saved, undefined);
  assert.match(await win.webContents.executeJavaScript(`document.getElementById('status').textContent`), /without spaces/);
  const preview = await win.webContents.executeJavaScript(`(() => {
    document.getElementById('nickname').value = 'Different';
    document.getElementById('nickname').dispatchEvent(new Event('input'));
    document.getElementById('numbered').checked = ${JSON.stringify(numbered)};
    document.getElementById('numbered').dispatchEvent(new Event('change'));
    return document.getElementById('preview').textContent;
  })()`);
  assert.equal(preview, 'Will fill: Different' + (numbered ? '37' : ''));
  const done = once(win, 'closed');
  await win.webContents.executeJavaScript(`document.getElementById('form').dispatchEvent(new Event('submit', { cancelable: true }));`).catch(() => {});
  await done;
  assert.deepEqual(saved, { base: 'Different', numbered });
  assert.equal(closed, 1);
  assert.equal(ipcMain.listenerCount('zsb-local-nickname-entry'), 0);
}

app.whenReady().then(async () => {
  await check(true);
  await check(false);
  clearTimeout(deadline);
  console.log('PASS: local nickname dialog in numbered/exact modes, live preview, validation, save, IPC cleanup and sandbox flags; Electron ' + process.versions.electron);
  app.exit(0);
}).catch(error => { clearTimeout(deadline); console.error(error); app.exit(1); });
