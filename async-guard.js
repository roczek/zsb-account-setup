'use strict';

class WaitError extends Error {}

// Bound native/host promises that do not themselves support AbortSignal.
// Late settlement is consumed, but cannot resume the cancelled workflow.
function waitFor(operation, { signal, timeout = 15000, message = 'The operation timed out. Try again.' } = {}) {
  return new Promise((resolve, reject) => {
    let done = false;
    let timer;
    function finish(failed, value) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      if (failed) reject(value);
      else resolve(value);
    }
    const stop = () => finish(true, new WaitError('Setup was cancelled.'));
    if (signal?.aborted) { stop(); return; }
    signal?.addEventListener('abort', stop, { once: true });
    timer = setTimeout(() => finish(true, new WaitError(message)), timeout);
    try { Promise.resolve(operation()).then(value => finish(false, value), error => finish(true, error)); }
    catch (error) { finish(true, error); }
  });
}

// Cleanup/notifications must not prevent remaining cleanup or undo a commit.
function safely(operation) {
  try { Promise.resolve(operation()).catch(() => {}); } catch {}
}

module.exports = { waitFor, WaitError, safely };
