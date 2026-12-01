'use strict';
const { ipcRenderer } = require('electron');
ipcRenderer.on('zsb-local-password-result', (_event, value) => {
  const status = document.getElementById('status');
  if (status) status.textContent = typeof value === 'string' ? value : '';
});
window.addEventListener('DOMContentLoaded', () => {
  document.getElementById('form').addEventListener('submit', event => {
    event.preventDefault();
    ipcRenderer.send('zsb-local-password-entry', document.getElementById('password').value);
  });
});
