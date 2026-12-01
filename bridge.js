'use strict';

const { randomBytes, timingSafeEqual } = require('node:crypto');
const { createServer } = require('node:http');

const LOOPBACK = '127.0.0.1';
const COMMANDS = new Set(['/status', '/verify', '/add', '/cancel']);
const BODY_LIMIT = 8192;

async function bodyOf(req) {
  let body = '';
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    body += chunk;
    if (Buffer.byteLength(body) > BODY_LIMIT) throw Error('Request too large.');
  }
  const value = JSON.parse(body || '{}');
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Expected an object.');
  return value;
}

async function openBridge(dispatch) {
  const secret = randomBytes(24).toString('base64url');
  const expected = Buffer.from('Bearer ' + secret);
  const server = createServer({ requestTimeout: 12000, headersTimeout: 5000 }, async (req, res) => {
    function reply(status, data) {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Connection: 'close' });
      res.end(JSON.stringify(data));
    }
    const provided = Buffer.from(req.headers.authorization || '');
    if (req.headers.host !== LOOPBACK + ':' + server.address()?.port || req.headers.origin || req.headers['sec-fetch-site']
      || provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      reply(403, { message: 'Pairing refused.' });
      return;
    }
    if (req.method !== 'POST' || !COMMANDS.has(req.url) || req.headers['content-type'] !== 'application/json') {
      reply(404, { message: 'Unknown companion request.' });
      return;
    }
    let payload;
    try {
      payload = await bodyOf(req);
    } catch {
      if (!res.destroyed) reply(400, { message: 'Invalid companion request.' });
      return;
    }
    req.setTimeout(0);
    try {
      const outcome = await dispatch(req.url.slice(1), payload);
      reply(outcome.ok ? 200 : 409, outcome);
    } catch {
      reply(500, { message: 'Account setup encountered an unexpected error.' });
    }
  });
  server.setTimeout(15000);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, LOOPBACK, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  return { code: server.address().port + '-' + secret, close: () => server.close() };
}

module.exports = { openBridge };
