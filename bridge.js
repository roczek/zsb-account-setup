'use strict';

const { randomBytes, timingSafeEqual } = require('node:crypto');
const { createServer } = require('node:http');

const LOOPBACK = '127.0.0.1';
const COMMANDS = new Set(['/status', '/verify', '/add', '/cancel']);
const BODY_LIMIT = 8192;

async function bodyOf(req) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += data.length;
    if (bytes > BODY_LIMIT) throw Error('Request too large.');
    chunks.push(data);
  }
  const body = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  const value = JSON.parse(body || '{}');
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Expected an object.');
  return value;
}

async function openBridge(dispatch) {
  const secret = randomBytes(24).toString('base64url');
  const expected = Buffer.from('Bearer ' + secret);
  let closing = false;
  let drainTimer;
  const sockets = new Set();
  const server = createServer({ requestTimeout: 12000, headersTimeout: 5000 }, async (req, res) => {
    function reply(status, data) {
      if (res.destroyed || res.writableEnded) return;
      try {
        const body = JSON.stringify(data);
        res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Connection: 'close' });
        res.end(body);
      } catch { res.destroy(); }
    }
    if (closing) { reply(410, { message: 'This setup session ended.' }); return; }
    const provided = Buffer.from(req.headers.authorization || '');
    if (req.headers.host !== LOOPBACK + ':' + server.address()?.port || 'origin' in req.headers || 'sec-fetch-site' in req.headers
      || provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      reply(403, { message: 'Pairing refused.' });
      return;
    }
    if (req.method !== 'POST' || !COMMANDS.has(req.url) || !/^application\/json(?:;\s*charset=utf-8)?$/i.test(req.headers['content-type'] || '')) {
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
    if (closing) { reply(410, { message: 'This setup session ended.' }); return; }
    req.setTimeout(45000, () => req.destroy());
    try {
      const outcome = await dispatch(req.url.slice(1), payload);
      reply(outcome.ok ? 200 : 409, outcome);
    } catch {
      reply(500, { message: 'Account setup encountered an unexpected error.' });
    }
  });
  function close() {
    if (closing) return;
    closing = true;
    server.close(() => {});
    // Let the active add/cancel response drain, but do not retain stalled clients.
    drainTimer = setTimeout(() => { for (const socket of sockets) socket.destroy(); }, 45000);
    drainTimer.unref();
  }
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  server.once('close', () => clearTimeout(drainTimer));
  server.on('error', close);
  server.setTimeout(15000, socket => socket.destroy());
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, LOOPBACK, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  return { code: server.address().port + '-' + secret, close };
}

module.exports = { openBridge, bodyOf };
