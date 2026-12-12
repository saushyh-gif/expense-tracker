// Draws the app icons as PNG files with no extra packages (uses Node's built-in zlib).
// Run: npm run icons
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const OUT = path.join(__dirname, '..', 'web', 'icons');
const BLUE = [37, 125, 224];
const BLUE_DARK = [23, 87, 172];
const WHITE = [255, 255, 255];

function inRoundRect(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

// Colour of one point in a 1x1 icon (u, v from 0 to 1). null = transparent.
function shade(u, v, rounded) {
  if (rounded && !inRoundRect(u, v, 0, 0, 1, 1, 0.22)) return null;
  // Wallet body
  if (inRoundRect(u, v, 0.2, 0.3, 0.8, 0.74, 0.07)) {
    // Clasp tab on the right with a blue button
    if (inRoundRect(u, v, 0.56, 0.44, 0.84, 0.6, 0.05)) {
      return (u - 0.65) ** 2 + (v - 0.52) ** 2 <= 0.035 ** 2 ? BLUE : WHITE;
    }
    // Fold line near the top
    if (v > 0.385 && v < 0.405 && u > 0.26 && u < 0.74) return BLUE_DARK;
    return WHITE;
  }
  if (inRoundRect(u, v, 0.56, 0.44, 0.84, 0.6, 0.05)) {
    return (u - 0.65) ** 2 + (v - 0.52) ** 2 <= 0.035 ** 2 ? BLUE : WHITE;
  }
  // Card peeking out of the top
  if (inRoundRect(u, v, 0.28, 0.22, 0.68, 0.34, 0.03)) return [255, 196, 64];
  // Soft diagonal gradient background
  const t = (u + v) / 2;
  return BLUE.map((c, i) => Math.round(c + (BLUE_DARK[i] - c) * t * 0.6));
}

function render(size, rounded) {
  const SS = 4; // 4x4 supersampling for smooth edges
  const px = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const c = shade((x + (sx + 0.5) / SS) / size, (y + (sy + 0.5) / SS) / size, rounded);
          if (c) { r += c[0]; g += c[1]; b += c[2]; a++; }
        }
      }
      const i = (y * size + x) * 4;
      if (a) { px[i] = r / a; px[i + 1] = g / a; px[i + 2] = b / a; }
      px[i + 3] = Math.round((a / (SS * SS)) * 255);
    }
  }
  return px;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rgba) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

fs.mkdirSync(OUT, { recursive: true });
const icons = [
  ['icon-192.png', 192, true],
  ['icon-512.png', 512, true],
  ['icon-maskable-512.png', 512, false],
  ['apple-touch-icon.png', 180, false], // iOS rounds the corners itself
];
for (const [name, size, rounded] of icons) {
  fs.writeFileSync(path.join(OUT, name), png(size, render(size, rounded)));
  console.log(`wrote web/icons/${name}`);
}
