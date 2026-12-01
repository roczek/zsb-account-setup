'use strict';

const path = require('node:path');
const { normalizeEmail } = require('./email-history');
const { openLocalWindow } = require('./local-window');

function openEmailWindow(electron, { base, used, onSave, onClose, onError }) {
  // Addresses are sent as IPC data, never interpolated into HTML or JavaScript.
  const html = `<!doctype html><html><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action 'none'">
    <title>Local signup email</title></head>
    <body style="font:15px sans-serif;background:#16161c;color:white;padding:20px">
    <form id="form"><label for="email">Base email address (without +tag)</label>
    <input id="email" type="email" list="bases" maxlength="254" autocomplete="off" required autofocus style="display:block;width:95%;margin:12px 0;padding:8px">
    <datalist id="bases"></datalist><button type="submit">Use this address</button></form>
    <p>Example: name@example.com → name+10@example.com. Your email provider must support +aliases.</p>
    <p id="status" role="status"></p><p id="count"></p>
    <textarea id="history" readonly aria-label="Previously imported email aliases" style="width:95%;height:160px"></textarea>
    <p>History is stored locally after account import. The password is never stored here.</p></body></html>`;
  return openLocalWindow(electron, {
    title: 'Local signup email', width: 560, height: 520, channel: 'zsb-local-email',
    preload: path.join(__dirname, 'email-preload.js'), html, state: { base, used },
    onSubmit: value => onSave(normalizeEmail(value, true)), onClose, onError,
  });
}

module.exports = { openEmailWindow };
