'use strict';

const assert = require('node:assert/strict');
const { proxyRule, siteUrl } = require('./routed-session');

assert.equal(proxyRule('PROXY proxy.example:8080'), 'http://proxy.example:8080');
assert.equal(proxyRule('SOCKS5 127.0.0.1:1080'), 'socks5://127.0.0.1:1080');
assert.throws(() => proxyRule('DIRECT'));
assert.throws(() => proxyRule('PROXY proxy.example:8080; DIRECT'));
assert.throws(() => proxyRule('PROXY proxy.example:65536'));
assert.equal(siteUrl('https://case-clicker.com/api/auth/verify-email?token=x'),
  'https://case-clicker.com/api/auth/verify-email?token=x');
assert.throws(() => siteUrl('https://case-clicker.com.evil.example/'));
assert.throws(() => siteUrl('https://user:pass@case-clicker.com/'));
console.log('Offline proxy and URL checks passed.');
