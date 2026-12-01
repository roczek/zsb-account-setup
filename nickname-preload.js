'use strict';

// Only the local form can send its nickname; no main-world privileged bridge.
const { ipcRenderer } = require('electron');
let ready = false;
let state;
function preview() {
  const base = document.getElementById('nickname').value.trim();
  const numbered = document.getElementById('numbered').checked;
  document.getElementById('preview').textContent = 'Will fill: ' + base +
    (numbered ? Number.isSafeInteger(state?.nextNumber) ? state.nextNumber : ' [set next username number]' : '');
}
function render() {
  if (!ready || !state) return;
  document.getElementById('nickname').value = typeof state.value?.base === 'string' ? state.value.base : '';
  document.getElementById('numbered').checked = state.value?.numbered === true;
  preview();
}
ipcRenderer.on('zsb-local-nickname-state', (_event, value) => { state = value; render(); });
ipcRenderer.on('zsb-local-nickname-result', (_event, value) => {
  if (ready) document.getElementById('status').textContent = typeof value === 'string' ? value : '';
});
window.addEventListener('DOMContentLoaded', () => {
  ready = true;
  render();
  document.getElementById('nickname').addEventListener('input', preview);
  document.getElementById('numbered').addEventListener('change', preview);
  document.getElementById('form').addEventListener('submit', event => {
    event.preventDefault();
    ipcRenderer.send('zsb-local-nickname-entry', {
      base: document.getElementById('nickname').value,
      numbered: document.getElementById('numbered').checked,
    });
  });
});
