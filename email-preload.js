'use strict';

// Local document only. No privileged API is exposed to its main world.
const { ipcRenderer } = require('electron');
let ready = false;
let state;
function render() {
  if (!ready || !state) return;
  document.getElementById('email').value = typeof state.base === 'string' ? state.base : '';
  const used = Array.isArray(state.used) ? state.used.filter(value => typeof value === 'string') : [];
  document.getElementById('history').value = used.slice(-1000).reverse().join('\n');
  document.getElementById('count').textContent = 'Saved aliases: ' + used.length + ' (showing the latest 1000).';
  const list = document.getElementById('bases');
  list.replaceChildren();
  for (const address of [...new Set(used.map(value => value.replace(/\+\d+(?=@)/, '')))].slice(-1000).reverse()) {
    const option = document.createElement('option');
    option.value = address;
    list.append(option);
  }
}
ipcRenderer.on('zsb-local-email-state', (_event, value) => { state = value; render(); });
ipcRenderer.on('zsb-local-email-result', (_event, value) => {
  if (ready) document.getElementById('status').textContent = typeof value === 'string' ? value : '';
});
window.addEventListener('DOMContentLoaded', () => {
  ready = true;
  render();
  document.getElementById('form').addEventListener('submit', event => {
    event.preventDefault();
    ipcRenderer.send('zsb-local-email-entry', document.getElementById('email').value);
  });
});
