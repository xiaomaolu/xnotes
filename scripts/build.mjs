import { build, context } from 'esbuild';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

const ROOT = resolve(import.meta.dirname, '..');
const DIST = resolve(ROOT, 'dist');
const WATCH = process.argv.includes('--watch');

/**
 * Pure-Node minimal PNG encoder (RGBA) to generate crisp extension icons
 * without external binary dependencies.
 */
function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c ^= buf[i];
      for (let k = 0; k < 8; k++) {
        c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
      }
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function chunk(type, data) {
    const typeBuf = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([typeBuf, data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([len, body, crc]);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // filter none
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = deflateSync(raw, { level: 9 });

  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const r = size * 0.22;

  function setPixel(x, y, red, green, blue, alpha) {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const idx = (y * size + x) * 4;
    const a = alpha / 255;
    const prevA = buf[idx + 3] / 255;
    const outA = a + prevA * (1 - a);
    if (outA <= 0) return;
    buf[idx] = Math.round((red * a + buf[idx] * prevA * (1 - a)) / outA);
    buf[idx + 1] = Math.round((green * a + buf[idx + 1] * prevA * (1 - a)) / outA);
    buf[idx + 2] = Math.round((blue * a + buf[idx + 2] * prevA * (1 - a)) / outA);
    buf[idx + 3] = Math.round(outA * 255);
  }

  function inRoundedRect(px, py, x0, y0, w, h, rad) {
    const cx = Math.max(x0 + rad, Math.min(px, x0 + w - rad));
    const cy = Math.max(y0 + rad, Math.min(py, y0 + h - rad));
    const dx = px - cx;
    const dy = py - cy;
    return dx * dx + dy * dy <= rad * rad;
  }

  // Clean monochrome charcoal squircle + crisp white minimal note glyph
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5;
      const py = y + 0.5;

      // Deep neutral charcoal squircle (#18181B)
      if (inRoundedRect(px, py, 0.5, 0.5, size - 1, size - 1, r)) {
        setPixel(x, y, 24, 24, 27, 255);
      }

      // Minimalist crisp white note sheet with folded corner
      const bx = size * 0.27;
      const by = size * 0.21;
      const bw = size * 0.46;
      const bh = size * 0.58;
      const fold = size * 0.15;
      if (
        inRoundedRect(px, py, bx, by, bw, bh, size * 0.07) &&
        !(px > bx + bw - fold && py < by + fold && (px - (bx + bw - fold)) + (by + fold - py) > fold)
      ) {
        setPixel(x, y, 244, 244, 245, 255);
      }

      // Subtle dark lines inside the note
      const stroke = Math.max(1, size * 0.055);
      if (
        (px >= size * 0.35 && px <= size * 0.63 && Math.abs(py - size * 0.50) <= stroke / 2) ||
        (px >= size * 0.35 && px <= size * 0.55 && Math.abs(py - size * 0.63) <= stroke / 2)
      ) {
        setPixel(x, y, 24, 24, 27, 255);
      }
    }
  }

  return encodePng(size, size, buf);
}

function copyStaticAssets() {
  mkdirSync(resolve(DIST, 'icons'), { recursive: true });
  mkdirSync(resolve(DIST, 'fonts'), { recursive: true });
  cpSync(resolve(ROOT, 'manifest.json'), resolve(DIST, 'manifest.json'));
  cpSync(resolve(ROOT, 'public/_locales'), resolve(DIST, '_locales'), { recursive: true });
  cpSync(resolve(ROOT, 'src/popup/popup.html'), resolve(DIST, 'popup.html'));
  cpSync(resolve(ROOT, 'src/popup/popup.css'), resolve(DIST, 'popup.css'));
  cpSync(resolve(ROOT, 'src/options/options.html'), resolve(DIST, 'options.html'));
  cpSync(resolve(ROOT, 'src/options/options.css'), resolve(DIST, 'options.css'));
  cpSync(
    resolve(ROOT, 'node_modules/allo-font/fonts/webfonts/AlloVariableFriendly.woff2'),
    resolve(DIST, 'fonts/AlloVariableFriendly.woff2'),
  );

  for (const size of [16, 32, 48, 128]) {
    writeFileSync(resolve(DIST, `icons/icon${size}.png`), renderIcon(size));
  }
}

const commonOptions = {
  bundle: true,
  sourcemap: WATCH ? 'inline' : false,
  minify: !WATCH,
  target: ['chrome120'],
  logLevel: 'info',
};

const targets = [
  {
    entryPoints: [resolve(ROOT, 'src/background/index.ts')],
    outfile: resolve(DIST, 'background.js'),
    format: 'esm',
  },
  {
    entryPoints: [resolve(ROOT, 'src/content/main-world-hook.ts')],
    outfile: resolve(DIST, 'main-world-hook.js'),
    format: 'iife',
  },
  {
    entryPoints: [resolve(ROOT, 'src/content/index.ts')],
    outfile: resolve(DIST, 'content.js'),
    format: 'iife',
  },
  {
    entryPoints: [resolve(ROOT, 'src/popup/main.ts')],
    outfile: resolve(DIST, 'popup.js'),
    format: 'esm',
  },
  {
    entryPoints: [resolve(ROOT, 'src/options/main.ts')],
    outfile: resolve(DIST, 'options.js'),
    format: 'esm',
  },
];

rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST, { recursive: true });
copyStaticAssets();

if (WATCH) {
  const ctxs = await Promise.all(targets.map((t) => context({ ...commonOptions, ...t })));
  await Promise.all(ctxs.map((c) => c.watch()));
  console.log('[XNotes] Watching for changes...');
} else {
  await Promise.all(targets.map((t) => build({ ...commonOptions, ...t })));
  console.log('[XNotes] Build complete -> dist/');
}
