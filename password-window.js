'use strict';

const path = require('node:path');
const { SetupError } = require('./hub');
const { openLocalWindow } = require('./local-window');

function openPasswordWindow(electron, { onSave, onClose, onError }) {
  const html = `<!doctype html><html><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action 'none'">
    <title>Local signup password</title></head>
    <body style="font:16px sans-serif;background:#16161c;color:white;padding:20px">
    <p>Enter your new password. It stays in memory until the plugin stops.</p>
    <form id="form"><input id="password" type="password" minlength="8" maxlength="128" autocomplete="off" required autofocus>
    <button type="submit">Save in memory</button></form><p id="status" role="status"></p></body></html>`;
  return openLocalWindow(electron, {
    title: 'Local signup password', width: 460, height: 270, channel: 'zsb-local-password',
    preload: path.join(__dirname, 'password-preload.js'), html, onClose, onError,
    onSubmit(value) {
      if (typeof value !== 'string' || value.length < 8 || value.length > 128) {
        throw new SetupError('Use a password of 8–128 characters.');
      }
      onSave(value);
    },
  });
}

module.exports = { openPasswordWindow };
