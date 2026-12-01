'use strict';

// Run with a separate Electron executable, never the installed Hub.
// All HTTP is restricted to this synthetic loopback server. No account data.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { buildProfile } = require('./fingerprint-profile');
const { applyRuntimeProfile, observation, mismatches } = require('./fingerprint-runtime');
const manifest = require('./plugin.json');
const dataRoot = path.join(require('node:os').tmpdir(), 'opencode');
fs.mkdirSync(dataRoot, { recursive: true });
app.setPath('userData', process.env.ZSB_TEST_USER_DATA ||
  fs.mkdtempSync(path.join(dataRoot, 'zsb-profile-electron-')));
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('enable-unsafe-swiftshader');
app.on('window-all-closed', () => {});
const requests = new Map();
const server = http.createServer((req, res) => {
  requests.set(req.url, req.headers['accept-language']);
  res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
  res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>Local synthetic test only</body></html>');
});

async function probe() {
  // A clean child realm lets the test independently inspect original pixel data.
  // This also demonstrates the documented limitation: overrides are not universal.
  const frame = document.createElement('iframe');
  frame.srcdoc = '<!doctype html><body>Local reference realm</body>';
  const ready = new Promise(resolve => { frame.onload = resolve; });
  document.body.append(frame);
  await ready;
  try {
    const rawGet = frame.contentWindow.CanvasRenderingContext2D.prototype.getImageData;
    const canvas = document.createElement('canvas');
    canvas.width = 16; canvas.height = 16;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = 'rgb(80,120,160)';
    ctx.fillRect(0, 0, 16, 16);
    const nativeBefore = Array.from(Reflect.apply(rawGet, ctx, [0, 0, 16, 16]).data);
    const pixels = Array.from(ctx.getImageData(0, 0, 16, 16).data);
    const region = Array.from(ctx.getImageData(2, 0, 4, 3).data);
    const url = canvas.toDataURL();
    const blob = await new Promise(resolve => canvas.toBlob(resolve));
    const bitmap = await createImageBitmap(blob);
    const decoded = document.createElement('canvas');
    decoded.width = 16; decoded.height = 16;
    const decodedCtx = decoded.getContext('2d');
    decodedCtx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const exported = Array.from(Reflect.apply(rawGet, decodedCtx, [0, 0, 16, 16]).data);
    const nativeAfter = Array.from(Reflect.apply(rawGet, ctx, [0, 0, 16, 16]).data);
    const repeated = Array.from(ctx.getImageData(0, 0, 16, 16).data);
    const audio = new AudioBuffer({ length: 512, sampleRate: 44100, numberOfChannels: 1 });
    audio.copyToChannel(new Float32Array(512).fill(0.25), 0);
    const samples = Array.from(audio.getChannelData(0));
    const copied = new Float32Array(512);
    audio.copyFromChannel(copied, 0);
    const samplesAgain = Array.from(audio.getChannelData(0));
    const copyFirst = new AudioBuffer({ length: 512, sampleRate: 44100, numberOfChannels: 1 });
    copyFirst.copyToChannel(new Float32Array(512).fill(0.25), 0);
    const copiedFirst = new Float32Array(512);
    copyFirst.copyFromChannel(copiedFirst, 0);
    let audioArgumentError = false;
    try { audio.getChannelData(); } catch (e) { audioArgumentError = e instanceof TypeError; }
    const webgl = [];
    for (const kind of ['webgl', 'webgl2']) {
      const gl = document.createElement('canvas').getContext(kind);
      if (!gl) { webgl.push({ available: false }); continue; }
      const supported = gl.getSupportedExtensions().includes('WEBGL_debug_renderer_info');
      const extension = gl.getExtension('WEBGL_debug_renderer_info');
      gl.clearColor(0.25, 0.5, 0.75, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      const pixel = new Uint8Array(4);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      webgl.push({ available: true, supported, extension: !!extension, pixel: Array.from(pixel), error: gl.getError() });
    }
    return {
      nativeBefore, pixels, region, exported, nativeAfter, repeated, url,
      samples, copied: Array.from(copied), samplesAgain, copiedFirst: Array.from(copiedFirst), audioArgumentError, webgl,
      offsets: [new Date(2026, 0, 1).getTimezoneOffset(), new Date(2026, 6, 1).getTimezoneOffset()],
      number: new Intl.NumberFormat().format(1234.5), node: typeof require,
      touchPointer: matchMedia('(pointer: coarse)').matches,
    };
  } finally { frame.remove(); }
}

let count = 0;
const canvasVariants = new Set(), audioVariants = new Set();
async function check(origin, settings, { signals = false } = {}) {
  const { cpu, profile: p } = buildProfile(settings);
  const id = ++count;
  if (process.env.ZSB_TEST_TRACE) console.log('START case ' + id + ': ' + JSON.stringify(settings));
  const win = new BrowserWindow({
    show: false, autoHideMenuBar: true,
    webPreferences: {
      sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'offline-v190-' + id,
      preload: path.join(__dirname, 'fingerprint-preload.js'),
      additionalArguments: [
        ...(cpu ? ['--zsb-test-cpu=' + cpu] : []),
        ...(p ? ['--zsb-test-profile=' + Buffer.from(JSON.stringify(p)).toString('base64url')] : []),
      ],
    },
  });
  let runtime;
  try {
    if (process.env.ZSB_TEST_TRACE) {
      const debug = win.webContents.debugger;
      const send = debug.sendCommand.bind(debug);
      debug.sendCommand = async (method, params) => {
        console.log('CDP start ' + method);
        const result = await send(method, params);
        console.log('CDP done ' + method);
        return result;
      };
    }
    const ses = win.webContents.session;
    ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (details, cb) =>
      cb({ cancel: new URL(details.url).origin !== origin }));
    ses.setPermissionRequestHandler((_, __, cb) => cb(false));
    ses.setPermissionCheckHandler(() => false);
    if (p?.locale) ses.setUserAgent(ses.getUserAgent(), p.locale + ',' + p.locale.split('-')[0]);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    runtime = await applyRuntimeProfile(win, p);
    await win.loadURL(origin + '/case-' + id);
    const result = await win.webContents.executeJavaScript(observation);
    assert.equal(result.code, 'OK', JSON.stringify(settings));
    assert.deepEqual(mismatches(result, cpu, p), [], JSON.stringify({ settings, result }));
    const prefs = win.webContents.getLastWebPreferences();
    assert.equal(prefs.sandbox, true);
    assert.equal(prefs.contextIsolation, true);
    assert.equal(prefs.nodeIntegration, false);
    if (p?.locale) assert.match(requests.get('/case-' + id), new RegExp('^' + p.locale + ',' + p.locale.split('-')[0] + '(?:;q=0\\.9)?$'));
    let first;
    if (signals) {
      first = await win.webContents.executeJavaScript('(' + probe.toString() + ')()');
      assert.equal(first.node, 'undefined');
      assert.deepEqual(first.nativeBefore, first.nativeAfter, 'Canvas must not change visible pixels');
      assert.deepEqual(first.pixels, first.repeated, 'Repeated Canvas readback must be stable');
      assert.deepEqual(first.pixels, first.exported, 'PNG export must match readback');
      const region = [];
      for (let row = 0; row < 3; row++) region.push(...first.pixels.slice((row * 16 + 2) * 4, (row * 16 + 6) * 4));
      assert.deepEqual(first.region, region, 'Subregion coordinates must agree');
      assert.equal(first.pixels.filter((value, i) => value !== first.nativeBefore[i]).length, p?.canvas ? 1 : 0);
      assert.deepEqual(first.samples, first.copied);
      assert.deepEqual(first.samples, first.samplesAgain);
      assert.deepEqual(first.samples, first.copiedFirst);
      assert.equal(first.audioArgumentError, true);
      const changed = first.samples.filter(value => value !== 0.25);
      assert.equal(changed.length > 0, !!p?.audio);
      assert.ok(changed.every(value => Math.abs(value - 0.25) < 2e-7));
      for (const gl of first.webgl) {
        assert.equal(gl.available, true, 'Software WebGL context is required for this test');
        assert.equal(gl.error, 0);
        assert.deepEqual(gl.pixel, [64, 128, 191, 255]);
        if (p?.webgl) { assert.equal(gl.extension, false); assert.equal(gl.supported, false); }
      }
      if (p?.locale) assert.equal(first.number, new Intl.NumberFormat(p.locale).format(1234.5));
      if (p?.timezone) {
        const offsets = p.timezone === 'America/New_York' ? [300, 240] : p.timezone === 'Europe/London' ? [0, -60] : [-60, -120];
        assert.deepEqual(first.offsets, offsets);
      }
      if (p?.touch !== undefined) assert.equal(first.touchPointer, p.touch > 0);
      if (p?.canvas) canvasVariants.add(first.url);
      if (p?.audio) audioVariants.add(JSON.stringify(first.samples));
    }
    await win.loadURL(origin + '/reload-' + id);
    assert.deepEqual(await win.webContents.executeJavaScript(observation), result);
    if (signals) assert.deepEqual(await win.webContents.executeJavaScript('(' + probe.toString() + ')()'), first);
    runtime.check();
    console.log('PASS local Electron case ' + id);
  } finally {
    runtime?.dispose();
    win.destroy();
  }
}

const deadline = setTimeout(() => { console.error('Offline Electron deadline exceeded'); app.exit(1); }, 180000);
app.whenReady().then(async () => {
  assert.equal(process.versions.electron, process.env.ZSB_TEST_ELECTRON_VERSION || '41.1.1');
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  await check(origin, {}, { signals: true });
  await check(origin, { fingerprintExtras: true });
  for (const [key, spec] of Object.entries(manifest.settings)) {
    if (!key.startsWith('fingerprint') || spec.type !== 'choice') continue;
    for (const { value } of spec.options) {
      if (!['off', 'random', 'legacy'].includes(value)) await check(origin, { [key]: value },
        { signals: ['fingerprintCanvas', 'fingerprintWebgl', 'fingerprintAudio', 'fingerprintRegion', 'fingerprintDevice'].includes(key) });
    }
  }
  for (const { value: device } of manifest.settings.fingerprintDevice.options) {
    if (['off', 'random'].includes(device)) continue;
    for (const { value: region } of manifest.settings.fingerprintRegion.options) {
      if (['off', 'random'].includes(region)) continue;
      await check(origin, {
        fingerprintDevice: device, fingerprintRegion: region,
        fingerprintTheme: 'random', fingerprintMotion: 'random', fingerprintContrast: 'random',
      });
    }
  }
  await check(origin, {
    fingerprintDevice: 'random', fingerprintRegion: 'random',
    fingerprintTheme: 'dark', fingerprintMotion: 'reduce', fingerprintContrast: 'more',
    fingerprintCanvas: 'random', fingerprintWebgl: 'hide-debug', fingerprintAudio: 'random',
  }, { signals: true });
  assert.equal(canvasVariants.size, 4);
  assert.equal(audioVariants.size, 4);
  clearTimeout(deadline);
  server.close();
  console.log('PASS: ' + count + ' isolated Electron cases, each reloaded; 4 distinct synthetic Canvas and AudioBuffer outputs. No Visitor ID measurement.');
  app.exit(0);
}).catch(error => {
  clearTimeout(deadline);
  server.close();
  console.error(error);
  app.exit(1);
});
