'use strict';

// Runs in the sandboxed isolated preload; exposes no Node or Electron API.
const { contextBridge } = require('electron');
const arg = process.argv.find(value => /^--zsb-test-cpu=(2|4|6|8|12|16|24|32)$/.test(value));
const cpu = arg ? Number(arg.split('=')[1]) : null;
const profileArg = process.argv.find(value => value.startsWith('--zsb-test-profile='));
let profile = null;
let code = 'OK';
try {
  if (profileArg) {
    // Use browser APIs: newer sandboxed Electron preloads do not provide Buffer.
    const encoded = profileArg.slice('--zsb-test-profile='.length).replace(/-/g, '+').replace(/_/g, '/');
    const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
    const parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) &&
        Object.keys(parsed).length > 0 && Object.keys(parsed).every(key =>
          ['memory', 'language', 'screen', 'viewport', 'dpr', 'touch', 'depth', 'locale', 'timezone',
            'theme', 'motion', 'contrast', 'canvas', 'webgl', 'audio'].includes(key)) &&
        (!Object.hasOwn(parsed, 'memory') || [1, 2, 4, 8].includes(parsed.memory)) &&
        (!Object.hasOwn(parsed, 'language') || ['en-US', 'en-GB', 'pl-PL', 'de-DE', 'fr-FR', 'es-ES'].includes(parsed.language)) &&
        (!Object.hasOwn(parsed, 'screen') || (Array.isArray(parsed.screen) && parsed.screen.length === 2 &&
          [[1280, 720], [1366, 768], [1536, 864], [1600, 900], [1920, 1080], [2560, 1440], [3840, 2160], [1280, 800], [1368, 912]]
            .some(pair => pair[0] === parsed.screen[0] && pair[1] === parsed.screen[1]))) &&
        (!Object.hasOwn(parsed, 'viewport') || (Array.isArray(parsed.viewport) && parsed.viewport.length === 2 &&
          parsed.viewport.every((n, i) => Number.isInteger(n) && n >= 600 && n <= parsed.screen?.[i]) &&
          [1, 1.25, 1.5, 2].includes(parsed.dpr))) &&
        (!Object.hasOwn(parsed, 'dpr') || [1, 1.25, 1.5, 2].includes(parsed.dpr)) &&
        (!Object.hasOwn(parsed, 'touch') || [0, 10].includes(parsed.touch)) &&
        (!Object.hasOwn(parsed, 'depth') || [24, 30].includes(parsed.depth)) &&
        (!Object.hasOwn(parsed, 'locale') || (parsed.locale === parsed.language &&
          ['en-US', 'en-GB', 'pl-PL', 'de-DE', 'fr-FR', 'es-ES'].includes(parsed.locale))) &&
        (!Object.hasOwn(parsed, 'timezone') || ({
          'pl-PL': 'Europe/Warsaw', 'de-DE': 'Europe/Berlin', 'fr-FR': 'Europe/Paris',
          'es-ES': 'Europe/Madrid', 'en-GB': 'Europe/London', 'en-US': 'America/New_York',
        })[parsed.locale] === parsed.timezone) &&
        (!Object.hasOwn(parsed, 'theme') || ['light', 'dark'].includes(parsed.theme)) &&
        (!Object.hasOwn(parsed, 'motion') || ['no-preference', 'reduce'].includes(parsed.motion)) &&
        (!Object.hasOwn(parsed, 'contrast') || ['no-preference', 'more'].includes(parsed.contrast)) &&
        (!Object.hasOwn(parsed, 'canvas') || [1, 2, 3, 4].includes(parsed.canvas)) &&
        (!Object.hasOwn(parsed, 'webgl') || parsed.webgl === 'hide-debug') &&
        (!Object.hasOwn(parsed, 'audio') || [1, 2, 3, 4].includes(parsed.audio))) profile = parsed;
    else code = 'PROFILE_INVALID';
  }
} catch (_) { code = 'PROFILE_DECODE_FAILED'; }
if (code === 'OK' && (cpu || profile)) {
  if (typeof contextBridge.executeInMainWorld !== 'function') code = 'BRIDGE_UNAVAILABLE';
  else {
    try {
      const applied = contextBridge.executeInMainWorld({
        func: (value, p) => {
          try {
            if (value) Object.defineProperty(navigator, 'hardwareConcurrency', { configurable: true, get: () => value });
            if (p) {
              if (p.memory !== undefined) Object.defineProperty(navigator, 'deviceMemory', { configurable: true, get: () => p.memory });
              if (p.language !== undefined) {
                const languages = Object.freeze([p.language, p.language.split('-')[0]]);
                Object.defineProperty(navigator, 'language', { configurable: true, get: () => p.language });
                Object.defineProperty(navigator, 'languages', { configurable: true, get: () => languages });
              }
              if (p.screen) {
                // Keep the reported work area within the selected screen.
                const gapX = Math.max(0, screen.width - screen.availWidth) || 0;
                const gapY = Math.max(0, screen.height - screen.availHeight) || 0;
                const availWidth = Math.max(1, p.screen[0] - gapX);
                const availHeight = Math.max(1, p.screen[1] - gapY);
                Object.defineProperty(screen, 'width', { configurable: true, get: () => p.screen[0] });
                Object.defineProperty(screen, 'height', { configurable: true, get: () => p.screen[1] });
                Object.defineProperty(screen, 'availWidth', { configurable: true, get: () => availWidth });
                Object.defineProperty(screen, 'availHeight', { configurable: true, get: () => availHeight });
              }
              if (p.depth) {
                Object.defineProperty(screen, 'colorDepth', { configurable: true, get: () => p.depth });
                Object.defineProperty(screen, 'pixelDepth', { configurable: true, get: () => p.depth });
              }
              if (p.canvas) {
                const proto = CanvasRenderingContext2D.prototype;
                const canvasProto = HTMLCanvasElement.prototype;
                const get = proto.getImageData, put = proto.putImageData, draw = proto.drawImage;
                const context = canvasProto.getContext;
                const create = document.createElement.bind(document);
                function perturb(image, width, x = 0, y = 0) {
                  if (!(image.data instanceof Uint8ClampedArray)) return image;
                  const column = Math.min(p.canvas - 1, width - 1) - x;
                  const row = -y;
                  if (column >= 0 && column < image.width && row >= 0 && row < image.height) {
                    const offset = (row * image.width + column) * 4;
                    if (image.data[offset + 3] > 0) image.data[offset + (p.canvas - 1) % 3] ^= 1;
                  }
                  return image;
                }
                Object.defineProperty(proto, 'getImageData', { configurable: true, writable: true,
                  value: function (...args) {
                    const image = Reflect.apply(get, this, args);
                    const x = Math.trunc(Number(args[0])) + (Number(args[2]) < 0 ? Math.trunc(Number(args[2])) : 0);
                    const y = Math.trunc(Number(args[1])) + (Number(args[3]) < 0 ? Math.trunc(Number(args[3])) : 0);
                    return perturb(image, this.canvas.width, x, y);
                  },
                });
                for (const method of ['toDataURL', 'toBlob']) {
                  const original = canvasProto[method];
                  Object.defineProperty(canvasProto, method, { configurable: true, writable: true,
                    value: function (...args) {
                      if (!this.width || !this.height) return Reflect.apply(original, this, args);
                      const copy = create('canvas');
                      copy.width = this.width; copy.height = this.height;
                      const ctx = Reflect.apply(context, copy, ['2d']);
                      Reflect.apply(draw, ctx, [this, 0, 0]);
                      const pixels = Reflect.apply(get, ctx, [0, 0, copy.width, copy.height]);
                      Reflect.apply(put, ctx, [perturb(pixels, copy.width), 0, 0]);
                      return Reflect.apply(original, copy, args);
                    },
                  });
                }
              }
              if (p.webgl) {
                for (const Type of [globalThis.WebGLRenderingContext, globalThis.WebGL2RenderingContext]) {
                  if (!Type) continue;
                  const proto = Type.prototype;
                  const extension = proto.getExtension, supported = proto.getSupportedExtensions;
                  Object.defineProperty(proto, 'getExtension', { configurable: true, writable: true,
                    value: function (...args) {
                      if (typeof args[0] === 'string' && args[0].toLowerCase() === 'webgl_debug_renderer_info') {
                        Reflect.apply(supported, this, []); // Validate receiver without enabling the extension.
                        return null;
                      }
                      return Reflect.apply(extension, this, args);
                    },
                  });
                  Object.defineProperty(proto, 'getSupportedExtensions', { configurable: true, writable: true,
                    value: function () {
                      return Reflect.apply(supported, this, [])?.filter(name => name.toLowerCase() !== 'webgl_debug_renderer_info') ?? null;
                    },
                  });
                }
              }
              if (p.audio) {
                const proto = AudioBuffer.prototype;
                const get = proto.getChannelData, copy = proto.copyFromChannel;
                const applied = new WeakMap();
                function channel(buffer, index, values = Reflect.apply(get, buffer, [index])) {
                  let channels = applied.get(buffer);
                  if (!channels) { channels = new Set(); applied.set(buffer, channels); }
                  const key = Number(index) >>> 0;
                  if (!channels.has(key)) {
                    const step = [97, 101, 103, 107][p.audio - 1];
                    const delta = (p.audio % 2 ? 1 : -1) * 1e-7;
                    let changed = false;
                    for (let i = p.audio - 1; i < values.length; i += step) {
                      if (Number.isFinite(values[i]) && values[i] !== 0 && Math.abs(values[i]) < 1) {
                        values[i] += delta;
                        changed = true;
                      }
                    }
                    if (changed) channels.add(key);
                  }
                  return values;
                }
                Object.defineProperty(proto, 'getChannelData', { configurable: true, writable: true,
                  value: function (...args) { return channel(this, args[0], Reflect.apply(get, this, args)); },
                });
                Object.defineProperty(proto, 'copyFromChannel', { configurable: true, writable: true,
                  value: function (...args) {
                    // Validate native arguments before changing the source channel.
                    Reflect.apply(copy, this, args);
                    channel(this, args[1]);
                    return Reflect.apply(copy, this, args);
                  },
                });
              }
            }
            return true;
          } catch (_) { return false; }
        },
        args: [cpu, profile],
      });
      if (applied !== true) code = 'APPLY_FAILED';
    } catch (_) { code = 'BRIDGE_EXECUTION_FAILED'; }
  }
}
// Read-only diagnostic data; no Node/Electron functions or credentials exposed.
contextBridge.exposeInMainWorld('__zsbProfileStatus', { code });
