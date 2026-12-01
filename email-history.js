'use strict';

const { SetupError } = require('./hub');

function normalizeEmail(value, base = false) {
  if (typeof value !== 'string') throw new SetupError('Enter a valid email address.');
  const text = value.trim();
  const parts = text.split('@');
  const [local, domain] = parts;
  if (parts.length !== 2 || text.length > 254 || !local || local.length > 64 ||
      !/^[a-z\d!#$%&'*+/=?^_`{|}~.-]+$/i.test(local) || local.startsWith('.') || local.endsWith('.') || local.includes('..') ||
      !domain || domain.length > 253 || !domain.includes('.') ||
      !domain.split('.').every(label => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label))) {
    throw new SetupError('Enter a valid email address.');
  }
  if (base && local.includes('+')) throw new SetupError('Enter the base address without a +tag. The plugin adds +number before @.');
  return local + '@' + domain.toLowerCase();
}

function aliasEmail(base, number) {
  const email = normalizeEmail(base, true);
  if (!Number.isSafeInteger(number) || number < 0 || number >= 999999) {
    throw new SetupError('Check the next email number (0–999998).');
  }
  const at = email.lastIndexOf('@');
  return normalizeEmail(email.slice(0, at) + '+' + number + email.slice(at));
}

function createEmailHistory(data) {
  const used = new Map();
  let dirty = false;
  function read() {
    const raw = data.get();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('Invalid plugin data');
    const history = raw.emailHistory;
    if (history !== undefined) {
      if (!history || history.version !== 1 || !Array.isArray(history.used)) throw Error('Invalid email history');
      const validated = [];
      for (const value of history.used) {
        const address = normalizeEmail(value);
        validated.push([address.toLowerCase(), address]);
      }
      for (const [key, address] of validated) used.set(key, address);
    }
    return raw;
  }
  function load() {
    try { return read(); }
    catch { throw new SetupError('Local email history could not be read. No addresses were overwritten.'); }
  }
  load();
  function save() {
    const raw = load();
    try {
      if (data.set({ ...raw, emailHistory: { version: 1, used: [...used.values()] } })?.ok === false) throw Error('Write rejected');
      dirty = false;
    } catch {
      throw new SetupError('Email history could not be saved. The imported account is preserved; retry saving the history before closing Hub.');
    }
  }
  return {
    list() { load(); return [...used.values()]; },
    next(base, start) {
      if (dirty) save();
      else load();
      let number = start;
      let address = aliasEmail(base, number);
      while (used.has(address.toLowerCase())) address = aliasEmail(base, ++number);
      return { address, number };
    },
    remember(value) {
      const address = normalizeEmail(value);
      used.set(address.toLowerCase(), address);
      dirty = true;
      save();
    },
    flush() { if (dirty) save(); },
  };
}

module.exports = { normalizeEmail, aliasEmail, createEmailHistory };
