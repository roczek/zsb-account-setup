'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('passwordEntry', {
  submit: value => ipcRenderer.send('zsb-local-password-entry', value),
});
