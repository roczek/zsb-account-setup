'use strict';

const { randomInt } = require('node:crypto');

const cpus = [2, 4, 6, 8, 12, 16, 24, 32];
const memories = [1, 2, 4, 8];
const languages = ['en-US', 'en-GB', 'pl-PL', 'de-DE', 'fr-FR', 'es-ES'];
const screens = ['1280x720', '1366x768', '1536x864', '1600x900', '1920x1080', '2560x1440', '3840x2160'];
// Screen/viewport dimensions are CSS pixels, not physical panel pixels.
const devices = {
  'laptop-hd': { cpu: 4, memory: 4, screen: [1366, 768], viewport: [1280, 680], dpr: 1, touch: 0 },
  'laptop-fhd-125': { cpu: 8, memory: 8, screen: [1536, 864], viewport: [1280, 720], dpr: 1.25, touch: 0 },
  'laptop-fhd-150': { cpu: 8, memory: 8, screen: [1280, 720], viewport: [1120, 620], dpr: 1.5, touch: 0 },
  'desktop-fhd': { cpu: 8, memory: 8, screen: [1920, 1080], viewport: [1536, 864], dpr: 1, touch: 0 },
  'desktop-qhd': { cpu: 12, memory: 8, screen: [2560, 1440], viewport: [1920, 1080], dpr: 1, touch: 0 },
  'desktop-4k': { cpu: 16, memory: 8, screen: [1920, 1080], viewport: [1600, 900], dpr: 2, touch: 0 },
  'tablet-2560': { cpu: 8, memory: 8, screen: [1280, 800], viewport: [1120, 700], dpr: 2, touch: 10 },
  'tablet-2736': { cpu: 4, memory: 8, screen: [1368, 912], viewport: [1280, 800], dpr: 2, touch: 10 },
};
const regions = {
  'pl-PL': 'Europe/Warsaw', 'de-DE': 'Europe/Berlin', 'fr-FR': 'Europe/Paris',
  'es-ES': 'Europe/Madrid', 'en-GB': 'Europe/London', 'en-US': 'America/New_York',
};
const settingKeys = [
  'fingerprintDevice', 'fingerprintRegion', 'fingerprintTheme', 'fingerprintMotion', 'fingerprintContrast',
  'fingerprintCanvas', 'fingerprintWebgl', 'fingerprintAudio', 'fingerprintDepth',
];

// Draw once per window, retaining the same values across navigation and retries.
// Legacy selections retain the original pools and the existing extras toggle.
function buildProfile({
  fingerprintCpu = 'off', fingerprintExtras = false,
  fingerprintMemory = 'legacy', fingerprintLanguage = 'legacy', fingerprintScreen = 'legacy',
  fingerprintDevice = 'off', fingerprintRegion = 'off', fingerprintDepth = 'off',
  fingerprintTheme = 'off', fingerprintMotion = 'off', fingerprintContrast = 'off',
  fingerprintCanvas = 'off', fingerprintWebgl = 'off', fingerprintAudio = 'off',
} = {}, draw = randomInt) {
  function choose(value, pool, legacyPool) {
    if (value === 'legacy' && legacyPool) {
      return fingerprintExtras === true ? legacyPool[draw(legacyPool.length)] : null;
    }
    if (value === 'off') return null;
    if (value === 'random') return pool[draw(pool.length)];
    const fixed = pool.find(item => String(item) === String(value));
    if (fixed === undefined) throw new RangeError('Invalid experimental fingerprint setting.');
    return fixed;
  }
  let cpu = choose(fingerprintCpu, cpus);
  const memory = choose(fingerprintMemory, memories, [2, 4, 8]);
  const language = choose(fingerprintLanguage, languages, ['en-US', 'pl-PL']);
  const screen = choose(fingerprintScreen, screens, ['1280x720', '1366x768', '1920x1080']);
  const profile = {
    ...(memory !== null ? { memory } : {}),
    ...(language !== null ? { language } : {}),
    ...(screen !== null ? { screen: screen.split('x').map(Number) } : {}),
  };
  const device = choose(fingerprintDevice, Object.keys(devices));
  const region = choose(fingerprintRegion, Object.keys(regions));
  const depth = choose(fingerprintDepth, [24, 30]);
  if (depth !== null) profile.depth = depth;
  if (device) {
    const selected = devices[device];
    cpu = selected.cpu;
    Object.assign(profile, {
      memory: selected.memory, screen: [...selected.screen], viewport: [...selected.viewport],
      dpr: selected.dpr, touch: selected.touch, depth: 24,
    });
  }
  if (region) Object.assign(profile, { language: region, locale: region, timezone: regions[region] });
  for (const [key, value, pool] of [
    ['theme', fingerprintTheme, ['light', 'dark']],
    ['motion', fingerprintMotion, ['no-preference', 'reduce']],
    ['contrast', fingerprintContrast, ['no-preference', 'more']],
    ['canvas', fingerprintCanvas, [1, 2, 3, 4]],
    ['webgl', fingerprintWebgl, ['hide-debug']],
    ['audio', fingerprintAudio, [1, 2, 3, 4]],
  ]) {
    const selected = choose(value, pool);
    if (selected !== null) profile[key] = selected;
  }
  return { cpu, profile: Object.keys(profile).length ? profile : null };
}

module.exports = { buildProfile, settingKeys };
