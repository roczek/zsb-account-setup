'use strict';

const path = require('node:path');
const { SetupError } = require('./hub');

function normalizeNickname(value) {
  if (!value || typeof value.base !== 'string' || typeof value.numbered !== 'boolean') {
    throw new SetupError('Enter a nickname and choose whether to append the counter.');
  }
  const base = value.base.trim();
  if (!base || base.length > 40 || !/^[\p{L}\p{N}_.-]+$/u.test(base)) {
    throw new SetupError('Use 1–40 letters, numbers, underscores, dots or dashes, without spaces.');
  }
  return { base, numbered: value.numbered };
}

function nicknameValue(value, number) {
  const { base, numbered } = normalizeNickname(value);
  if (numbered && (!Number.isSafeInteger(number) || number < 0 || number >= 999999)) {
    throw new SetupError('Check the next username number (0–999998).');
  }
  const name = base + (numbered ? number : '');
  if (name.length > 40) throw new SetupError('The nickname including its counter must be at most 40 characters.');
  return name;
}

function openNicknameWindow(electron, { value, nextNumber, onSave, onClose, onError }) {
  const { BrowserWindow, ipcMain } = electron;
  const win = new BrowserWindow({
    width: 520, height: 360, title: 'Local signup nickname', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'nickname-preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  const receive = (event, input) => {
    if (event.sender !== win.webContents || (event.senderFrame && event.senderFrame !== win.webContents.mainFrame)) return;
    try {
      onSave(normalizeNickname(input));
      win.close();
    } catch (error) {
      win.webContents.send('zsb-local-nickname-result', error instanceof SetupError ? error.message : 'Could not select this nickname. Try again.');
    }
  };
  ipcMain.on('zsb-local-nickname-entry', receive);
  win.once('closed', () => {
    ipcMain.removeListener('zsb-local-nickname-entry', receive);
    onClose();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.once('did-finish-load', () => {
    if (!win.isDestroyed()) win.webContents.send('zsb-local-nickname-state', { value, nextNumber });
  });
  const html = `<!doctype html><html><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action 'none'">
    <title>Local signup nickname</title></head>
    <body style="font:15px sans-serif;background:#16161c;color:white;padding:20px">
    <form id="form"><label for="nickname">Nickname or nickname prefix</label>
    <input id="nickname" type="text" maxlength="40" autocomplete="off" required autofocus style="display:block;width:95%;margin:12px 0;padding:8px">
    <label><input id="numbered" type="checkbox"> Append the next username number</label>
    <p id="preview"></p><button type="submit">Use this nickname</button></form>
    <p id="status" role="status"></p><p>Uncheck the box to use exactly the entered nickname.
    This selection stays in memory until the plugin stops. The signup site validates name availability.</p></body></html>`;
  void win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(() => {
    if (!win.isDestroyed()) win.close();
    onError();
  });
  return win;
}

module.exports = { openNicknameWindow, normalizeNickname, nicknameValue };
