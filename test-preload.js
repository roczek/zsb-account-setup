'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { buildProfile } = require('./fingerprint-profile');
const manifest = require('./plugin.json');
const { EventEmitter } = require('node:events');
const { applyRuntimeProfile, mismatches } = require('./fingerprint-runtime');
const source = fs.readFileSync(require.resolve('./fingerprint-preload'), 'utf8');
const profile = { memory: 2, language: 'pl-PL', screen: [1280, 720] };
const profileArg = '--zsb-test-profile=' + Buffer.from(JSON.stringify(profile)).toString('base64url');

function run(args, { unavailable = false, locked = false } = {}) {
  const page = vm.createContext({ navigator: {}, screen: { width: 1920, height: 1080, availWidth: 1920, availHeight: 1040 } });
  if (locked) Object.defineProperty(page.navigator, 'deviceMemory', { value: 8, configurable: false });
  const bridge = {
    exposeInMainWorld: (key, value) => { page[key] = structuredClone(value); },
  };
  if (!unavailable) bridge.executeInMainWorld = ({ func, args: values }) => {
    // Serialize the function as Electron does: isolated-world closures are unavailable.
    return vm.runInContext('(' + func.toString() + ')(...' + JSON.stringify(values) + ')', page);
  };
  vm.runInNewContext(source, {
    process: { argv: args },
    require: name => {
      assert.equal(name, 'electron');
      return { contextBridge: bridge };
    },
    // Browser decoding must work without the legacy sandbox Buffer polyfill.
    atob, TextDecoder,
  });
  return page;
}

test('profile decodes with browser APIs without Buffer and applies in main world', () => {
  const page = run(['--zsb-test-cpu=4', profileArg]);
  assert.equal(page.__zsbProfileStatus.code, 'OK');
  assert.equal(page.navigator.hardwareConcurrency, 4);
  assert.equal(page.navigator.deviceMemory, 2);
  assert.equal(page.navigator.language, 'pl-PL');
  assert.equal(page.navigator.languages[0], 'pl-PL');
  assert.equal(page.screen.width, 1280);
  assert.equal(page.screen.height, 720);
  assert.equal(page.screen.availWidth, 1280);
  assert.equal(page.screen.availHeight, 680);
  assert.deepEqual(Array.from(page.navigator.languages), ['pl-PL', 'pl']);
  assert.equal(Object.isFrozen(page.navigator.languages), true);
});

test('malformed or out-of-range profiles report failure without partial application', () => {
  for (const [argument, code] of [
    ['not-json', 'PROFILE_DECODE_FAILED'],
    [Buffer.from(JSON.stringify({ ...profile, memory: 999 })).toString('base64url'), 'PROFILE_INVALID'],
  ]) {
    const page = run(['--zsb-test-cpu=4', '--zsb-test-profile=' + argument]);
    assert.equal(page.__zsbProfileStatus.code, code);
    assert.equal(page.navigator.hardwareConcurrency, undefined);
    assert.equal(page.navigator.deviceMemory, undefined);
  }
});

test('invalid base64 and UTF-8 are rejected before applying any profile values', () => {
  for (const encoded of ['@@@@', '/w==']) {
    const page = run(['--zsb-test-cpu=4', '--zsb-test-profile=' + encoded]);
    assert.equal(page.__zsbProfileStatus.code, 'PROFILE_DECODE_FAILED');
    assert.equal(page.navigator.hardwareConcurrency, undefined);
    assert.equal(page.navigator.deviceMemory, undefined);
  }
});

test('unavailable bridge reports a specific failure', () => {
  const page = run([profileArg], { unavailable: true });
  assert.equal(page.__zsbProfileStatus.code, 'BRIDGE_UNAVAILABLE');
});

test('nonconfigurable property reports failure instead of silent success', () => {
  const page = run([profileArg], { locked: true });
  assert.equal(page.__zsbProfileStatus.code, 'APPLY_FAILED');
  assert.equal(page.navigator.deviceMemory, 8);
});

function argumentsFor({ cpu, profile: selected }) {
  return [
    ...(cpu ? ['--zsb-test-cpu=' + cpu] : []),
    ...(selected ? ['--zsb-test-profile=' + Buffer.from(JSON.stringify(selected)).toString('base64url')] : []),
  ];
}

test('defaults leave native values alone and existing extras retain their original pools', () => {
  assert.deepEqual(buildProfile(), { cpu: null, profile: null });
  assert.deepEqual(buildProfile({ fingerprintExtras: true }, () => 0), {
    cpu: null, profile: { memory: 2, language: 'en-US', screen: [1280, 720] },
  });
  assert.deepEqual(buildProfile({ fingerprintExtras: true }, n => n - 1), {
    cpu: null, profile: { memory: 8, language: 'pl-PL', screen: [1920, 1080] },
  });
  const unchanged = run(argumentsFor(buildProfile()));
  assert.equal(unchanged.screen.width, 1920);
  assert.equal(unchanged.screen.availHeight, 1040);
  assert.equal(Object.hasOwn(unchanged.navigator, 'language'), false);
});

test('explicit off overrides the legacy checkbox and fields can be enabled independently', () => {
  assert.deepEqual(buildProfile({
    fingerprintExtras: true, fingerprintMemory: 'off', fingerprintLanguage: 'off', fingerprintScreen: 'off',
  }), { cpu: null, profile: null });
  for (const settings of [
    { fingerprintMemory: '1' }, { fingerprintLanguage: 'fr-FR' }, { fingerprintScreen: '3840x2160' },
  ]) {
    const selected = buildProfile(settings);
    const page = run(argumentsFor(selected));
    assert.equal(page.__zsbProfileStatus.code, 'OK');
    assert.equal(Object.hasOwn(page.navigator, 'deviceMemory'), 'memory' in selected.profile);
    assert.equal(Object.hasOwn(page.navigator, 'language'), 'language' in selected.profile);
    assert.equal(page.screen.width, selected.profile.screen?.[0] ?? 1920);
  }
});

test('every fixed manifest choice is accepted by the sandboxed preload', () => {
  for (const key of ['fingerprintCpu', 'fingerprintMemory', 'fingerprintLanguage', 'fingerprintScreen']) {
    for (const { value } of manifest.settings[key].options) {
      if (['legacy', 'off', 'random'].includes(value)) continue;
      const selected = buildProfile({ [key]: value });
      const page = run(argumentsFor(selected));
      assert.equal(page.__zsbProfileStatus.code, 'OK', key + '=' + value);
      if (key === 'fingerprintCpu') assert.equal(page.navigator.hardwareConcurrency, Number(value));
      if (key === 'fingerprintMemory') assert.equal(page.navigator.deviceMemory, Number(value));
      if (key === 'fingerprintLanguage') assert.equal(page.navigator.language, value);
      if (key === 'fingerprintScreen') {
        assert.equal(page.screen.width + 'x' + page.screen.height, value);
        assert.ok(page.screen.availHeight <= page.screen.height);
      }
    }
  }
});

test('random pools include new endpoints and profile values remain stable between reads', () => {
  const settings = { fingerprintCpu: 'random', fingerprintMemory: 'random', fingerprintLanguage: 'random', fingerprintScreen: 'random' };
  const first = buildProfile(settings, () => 0);
  const last = buildProfile(settings, n => n - 1);
  assert.deepEqual(first, { cpu: 2, profile: { memory: 1, language: 'en-US', screen: [1280, 720] } });
  assert.deepEqual(last, { cpu: 32, profile: { memory: 8, language: 'es-ES', screen: [3840, 2160] } });
  const page = run(argumentsFor(last));
  assert.equal(page.__zsbProfileStatus.code, 'OK');
  assert.equal(page.navigator.languages, page.navigator.languages);
});

test('invalid settings and malformed partial profiles fail closed', () => {
  for (const settings of [
    { fingerprintCpu: '999' }, { fingerprintMemory: '16' }, { fingerprintLanguage: 'xx' },
    { fingerprintScreen: '0x0' }, { fingerprintMemory: null },
  ]) assert.throws(() => buildProfile(settings), /Invalid experimental/);
  for (const invalid of [{}, [], { language: null }, { screen: [1280, 720, 1] },
    { screen: ['1280', '720'] }, { memory: 2, unexpected: true }]) {
    const page = run(['--zsb-test-cpu=32', '--zsb-test-profile=' + Buffer.from(JSON.stringify(invalid)).toString('base64url')]);
    assert.equal(page.__zsbProfileStatus.code, 'PROFILE_INVALID');
    assert.equal(page.navigator.hardwareConcurrency, undefined);
  }
});

test('device and region presets override contradictory individual settings as coherent bundles', () => {
  const fixed = key => manifest.settings[key].options.map(o => o.value).filter(v => !['off', 'random'].includes(v));
  const unique = new Set();
  for (const device of fixed('fingerprintDevice')) {
    for (const region of fixed('fingerprintRegion')) {
      const { cpu, profile: p } = buildProfile({
        fingerprintDevice: device, fingerprintRegion: region,
        fingerprintCpu: '32', fingerprintMemory: '1', fingerprintLanguage: 'es-ES',
        fingerprintScreen: '3840x2160', fingerprintDepth: '30',
      });
      assert.ok([4, 8, 12, 16].includes(cpu));
      assert.ok([4, 8].includes(p.memory));
      assert.equal(p.depth, 24);
      assert.equal(p.language, region);
      assert.equal(p.locale, region);
      assert.equal(new Intl.DateTimeFormat(region, { timeZone: p.timezone }).resolvedOptions().timeZone, p.timezone);
      assert.ok(p.viewport.every((n, i) => n <= p.screen[i]));
      assert.ok(p.screen.every(n => Number.isInteger(n * p.dpr)));
      assert.equal(p.touch, device.startsWith('tablet-') ? 10 : 0);
      unique.add(JSON.stringify({ cpu, p }));
      assert.equal(run(argumentsFor({ cpu, profile: p })).__zsbProfileStatus.code, 'OK');
    }
  }
  assert.equal(unique.size, 48);
  assert.equal(unique.size * 2 * 2 * 2, 384);
  assert.equal(unique.size * 2 * 2 * 2 * 5 * 2 * 5, 19200);
});

test('new invalid selections and contradictory encoded regions are rejected', () => {
  for (const settings of [
    { fingerprintDevice: 'android' }, { fingerprintRegion: 'xx' },
    { fingerprintCanvas: '5' }, { fingerprintAudio: '0' }, { fingerprintWebgl: 'fake-gpu' },
    { fingerprintTheme: true }, { fingerprintDepth: '48' },
  ]) assert.throws(() => buildProfile(settings), /Invalid experimental/);
  for (const p of [
    { language: 'pl-PL', locale: 'de-DE', timezone: 'Europe/Warsaw' },
    { language: 'pl-PL', locale: 'pl-PL', timezone: 'America/New_York' },
    { screen: [1280, 720], viewport: [1920, 1080], dpr: 1 },
    { canvas: 0 }, { webgl: true }, { audio: '1' }, { touch: 100 },
  ]) {
    const page = run(argumentsFor({ cpu: 4, profile: p }));
    assert.equal(page.__zsbProfileStatus.code, 'PROFILE_INVALID');
    assert.equal(page.navigator.hardwareConcurrency, undefined);
  }
});

function runtimeFixture({ attached = false, fail } = {}) {
  const commands = [], sizes = [];
  const debug = Object.assign(new EventEmitter(), {
    isAttached: () => attached,
    attach() { attached = true; },
    detach() { attached = false; debug.emit('detach'); },
    async sendCommand(method, params) {
      commands.push([method, params]);
      if (method === fail) throw Error('synthetic emulation failure');
    },
  });
  return { debug, commands, sizes, win: { webContents: { debugger: debug }, loadURL: async () => {}, setContentSize: (...args) => sizes.push(args) } };
}

test('runtime emulation is window-scoped, reports loss and releases its own debugger', async () => {
  const f = runtimeFixture();
  let lost = 0;
  const { profile: p } = buildProfile({
    fingerprintDevice: 'tablet-2736', fingerprintRegion: 'pl-PL',
    fingerprintTheme: 'dark', fingerprintMotion: 'reduce', fingerprintContrast: 'more',
  });
  const runtime = await applyRuntimeProfile(f.win, p, () => lost++);
  assert.deepEqual(f.sizes, [[1280, 800]]);
  assert.deepEqual(f.commands.map(([name]) => name), [
    'Emulation.setLocaleOverride', 'Emulation.setTimezoneOverride', 'Emulation.setDeviceMetricsOverride',
    'Emulation.setTouchEmulationEnabled', 'Emulation.setEmulatedMedia',
  ]);
  assert.equal(f.commands[2][1].mobile, false);
  assert.equal(f.commands[3][1].maxTouchPoints, 10);
  runtime.check();
  f.debug.detach();
  assert.equal(lost, 1);
  assert.throws(runtime.check, /PROFILE_EMULATION_LOST/);
  runtime.dispose();
  assert.equal(f.debug.listenerCount('detach'), 0);
});

test('partial runtime failure releases ownership and never replaces an existing debugger', async () => {
  const f = runtimeFixture({ fail: 'Emulation.setTimezoneOverride' });
  await assert.rejects(applyRuntimeProfile(f.win, { locale: 'pl-PL', timezone: 'Europe/Warsaw' }), /synthetic/);
  assert.equal(f.debug.isAttached(), false);
  assert.equal(f.debug.listenerCount('detach'), 0);
  const busy = runtimeFixture({ attached: true });
  await assert.rejects(applyRuntimeProfile(busy.win, { theme: 'dark' }), /PROFILE_EMULATION_UNAVAILABLE/);
  assert.equal(busy.debug.isAttached(), true);
  assert.deepEqual(busy.commands, []);
  const off = await applyRuntimeProfile({ webContents: {} }, null);
  off.check();
  off.dispose();
});

test('runtime diagnostics identify mismatched region, dimensions, touch and preferences', () => {
  const { cpu, profile: p } = buildProfile({
    fingerprintDevice: 'desktop-fhd', fingerprintRegion: 'de-DE', fingerprintTheme: 'dark',
  });
  const good = {
    ...p, cpu, width: p.screen[0], height: p.screen[1], availWidth: p.screen[0], availHeight: p.screen[1] - 40,
    pixelDepth: p.depth, languages: ['de-DE', 'de'],
  };
  assert.deepEqual(mismatches(good, cpu, p), []);
  assert.deepEqual(mismatches({ ...good, timezone: 'UTC', dpr: 3, touch: 10, theme: 'light' }, cpu, p),
    ['dpr', 'touch', 'timezone', 'theme']);
});
