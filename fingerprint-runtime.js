'use strict';

const { waitFor, safely } = require('./async-guard');
// Target-scoped emulation. No global Chromium switches, network interception,
// user-agent replacement or changes to other Hub windows.
async function applyRuntimeProfile(win, profile, onLost = () => {}, { signal } = {}) {
  const p = profile || {};
  const commands = [];
  if (p.locale) commands.push(['Emulation.setLocaleOverride', { locale: p.locale }]);
  if (p.timezone) commands.push(['Emulation.setTimezoneOverride', { timezoneId: p.timezone }]);
  if (p.viewport) commands.push(['Emulation.setDeviceMetricsOverride', {
    width: p.viewport[0], height: p.viewport[1], deviceScaleFactor: p.dpr,
    mobile: false, screenWidth: p.screen[0], screenHeight: p.screen[1],
  }]);
  if (p.touch !== undefined) commands.push(['Emulation.setTouchEmulationEnabled', {
    enabled: p.touch > 0, ...(p.touch > 0 ? { maxTouchPoints: p.touch } : {}),
  }]);
  const features = [['theme', 'prefers-color-scheme'], ['motion', 'prefers-reduced-motion'], ['contrast', 'prefers-contrast']]
    .filter(([key]) => p[key] !== undefined).map(([key, name]) => ({ name, value: p[key] }));
  if (features.length) commands.push(['Emulation.setEmulatedMedia', { features }]);
  if (!commands.length) return { check() {}, dispose() {} };
  const debug = win.webContents.debugger;
  if (!debug || typeof debug.attach !== 'function' || typeof debug.sendCommand !== 'function' ||
      typeof debug.isAttached !== 'function' || typeof debug.on !== 'function' ||
      typeof debug.removeListener !== 'function' || typeof debug.detach !== 'function' || debug.isAttached()) {
    throw Error('PROFILE_EMULATION_UNAVAILABLE');
  }
  let owned = false, lost = false;
  function detached() { lost = true; safely(onLost); }
  function dispose() {
    safely(() => debug.removeListener('detach', detached));
    try { if (owned && debug.isAttached()) debug.detach(); } catch {}
    owned = false;
  }
  function check() {
    if (lost || !debug.isAttached()) throw Error('PROFILE_EMULATION_LOST');
  }
  try {
    // Electron 41 needs an initialized renderer/widget for device metrics.
    // Initialize on a local blank document before any routed site is loaded.
    await waitFor(() => win.loadURL('about:blank'), { signal });
    if (win.isDestroyed?.()) throw Error('PROFILE_WINDOW_CLOSED');
    debug.attach('1.3');
    owned = true;
    debug.on('detach', detached);
    if (p.viewport) win.setContentSize(p.viewport[0], p.viewport[1]);
    for (const [method, params] of commands) {
      check();
      await waitFor(() => debug.sendCommand(method, params), { signal });
    }
    check();
    return { check, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

const observation = `({
  cpu: navigator.hardwareConcurrency, memory: navigator.deviceMemory,
  language: navigator.language, languages: Array.from(navigator.languages),
  width: screen.width, height: screen.height, availWidth: screen.availWidth, availHeight: screen.availHeight,
  depth: screen.colorDepth, pixelDepth: screen.pixelDepth,
  viewport: [window.innerWidth, window.innerHeight], dpr: window.devicePixelRatio,
  touch: navigator.maxTouchPoints,
  locale: Intl.NumberFormat().resolvedOptions().locale,
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  theme: typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
  motion: typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches ? 'reduce' : 'no-preference',
  contrast: typeof matchMedia === 'function' && matchMedia('(prefers-contrast: more)').matches ? 'more' : 'no-preference',
  code: window.__zsbProfileStatus?.code
})`;

function mismatches(observed, cpu, p = {}) {
  p ||= {};
  const result = [];
  if (cpu && observed?.cpu !== cpu) result.push('CPU');
  if (p.memory !== undefined && observed?.memory !== p.memory) result.push('RAM');
  if (p.language && (observed?.language !== p.language ||
      observed?.languages?.join(',') !== [p.language, p.language.split('-')[0]].join(','))) result.push('language');
  if (p.screen && (observed?.width !== p.screen[0] || observed?.height !== p.screen[1] ||
      !(observed?.availWidth > 0 && observed.availWidth <= p.screen[0]) ||
      !(observed?.availHeight > 0 && observed.availHeight <= p.screen[1]))) result.push('screen');
  if (p.viewport && observed?.viewport?.join('x') !== p.viewport.join('x')) result.push('viewport');
  if (p.dpr !== undefined && !(Math.abs(observed?.dpr - p.dpr) < 1e-5)) result.push('dpr');
  for (const key of ['touch', 'depth', 'locale', 'timezone', 'theme', 'motion', 'contrast']) {
    if (p[key] !== undefined && observed?.[key] !== p[key]) result.push(key);
  }
  if (p.depth && observed?.pixelDepth !== p.depth) result.push('pixelDepth');
  return result;
}

module.exports = { applyRuntimeProfile, observation, mismatches };
