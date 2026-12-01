'use strict';

const { SetupError } = require('./hub');
const { safely } = require('./async-guard');

function openLocalWindow(electron, { title, width, height, preload, channel, html, state, onSubmit, onClose, onError }) {
  const { BrowserWindow, ipcMain } = electron;
  const win = new BrowserWindow({
    width, height, title, autoHideMenuBar: true,
    webPreferences: { preload, contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  const contents = win.webContents;
  const url = 'data:text/html;charset=utf-8,' + encodeURIComponent(html);
  let closed = false;
  function finish() {
    if (closed) return;
    closed = true;
    ipcMain.removeListener(channel + '-entry', receive);
    contents.removeListener('did-finish-load', loaded);
    contents.removeListener('render-process-gone', fail);
    safely(() => onClose?.(win));
  }
  function fail() {
    if (closed) return; // A late rejected load must not affect a replacement window.
    finish();
    safely(() => { if (!win.isDestroyed()) win.destroy(); });
    safely(() => onError?.());
  }
  function receive(event, value) {
    if (closed || win.isDestroyed() || event.sender !== contents ||
        (event.senderFrame && event.senderFrame !== contents.mainFrame) ||
        (typeof contents.getURL === 'function' && contents.getURL() !== url)) return;
    try {
      onSubmit(value);
      win.close();
    } catch (error) {
      safely(() => contents.send(channel + '-result', error instanceof SetupError ? error.message : 'Could not save this input. Try again.'));
    }
  }
  function loaded() {
    if (!closed && state !== undefined) safely(() => contents.send(channel + '-state', state));
  }
  try {
    win.once('closed', finish);
    ipcMain.on(channel + '-entry', receive);
    contents.once('did-finish-load', loaded);
    contents.on('render-process-gone', fail);
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', event => event.preventDefault());
    contents.on('will-redirect', event => event.preventDefault());
    Promise.resolve(win.loadURL(url)).catch(fail);
    return win;
  } catch {
    fail();
    throw new SetupError('Could not open the local entry window. Try again.');
  }
}

module.exports = { openLocalWindow };
