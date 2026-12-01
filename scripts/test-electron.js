'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const electron = require('electron');
const version = require('../package.json').devDependencies.electron;
const available = ['test-electron.js', 'test-email-electron.js', 'test-nickname-electron.js', 'test-password-electron.js'];
const requested = process.argv.slice(2);
const scripts = requested.length ? requested : available;
if (scripts.some(script => !available.includes(script))) throw new Error('Unknown integration suite.');

const base = path.join(os.tmpdir(), 'opencode');
fs.mkdirSync(base, { recursive: true });
const directory = fs.mkdtempSync(path.join(base, 'account-setup-integration-'));
const env = { ...process.env, ZSB_TEST_ELECTRON_VERSION: version };
delete env.ELECTRON_RUN_AS_NODE;

try {
  for (const script of scripts) {
    const userData = path.join(directory, path.basename(script, '.js'));
    fs.mkdirSync(userData);
    const result = spawnSync(electron, [path.join(__dirname, '..', script)], {
      env: { ...env, ZSB_TEST_USER_DATA: userData },
      stdio: 'inherit',
      timeout: 240_000,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`${script} failed (${result.status ?? result.signal}).`);
  }
  console.log(`${scripts.length} isolated Electron suite(s) passed on ${version}.`);
} finally {
  fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
