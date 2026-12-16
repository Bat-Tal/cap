// Fabrique les icônes de l'app (PNG) sans dépendance : node tools/make-icons.mjs
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc(body));
  return Buffer.concat([len, body, sum]);
};

const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * Math.max(0, Math.min(1, t)));

// Étincelle à quatre branches, aux creux doux.
const spark = (u, v, cx, cy, r) => Math.abs(u - cx) ** 0.72 + Math.abs(v - cy) ** 0.72 < r ** 0.72;

const BG_TOP = [255, 90, 72], BG_LOW = [216, 22, 60];       // rouge vif vers rouge franc
const WHITE = [255, 255, 255], CREAM = [255, 243, 176];

// Orbite penchée : demi-axes RX et RY, grand axe incliné de 28° vers le haut à droite.
const RX = 0.36, RY = 0.19, TILT = (-28 * Math.PI) / 180;
const CT = Math.cos(TILT), ST = Math.sin(TILT);

// Toi au centre, et l'étincelle qui t'accompagne en orbite. u et v vont de 0 à 1.
function pixel(u, v) {
  let c = mix(BG_TOP, BG_LOW, u * 0.35 + v * 0.75 - 0.05);
  // Position dans le repère de l'orbite : x le long du grand axe, y en travers.
  const x = ((u - 0.5) * CT + (v - 0.5) * ST) / RX, y = (-(u - 0.5) * ST + (v - 0.5) * CT) / RY;
  if (Math.abs(Math.hypot(x, y) - 1) < 0.075) c = mix(c, WHITE, 0.6);
  if (Math.hypot(u - 0.5, v - 0.5) < 0.15) c = WHITE;
  if (spark(u, v, 0.5 + 0.33 * CT, 0.5 + 0.33 * ST, 0.17)) c = CREAM;
  return c;
}

// rounded : coins arrondis et transparents, pour l'onglet du navigateur.
// Sinon plein cadre : iOS et Android arrondissent eux-mêmes les coins.
function icon(size, rounded = false) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const S = 4; // suréchantillonnage pour des bords lisses
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, n = 0;
      for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
        const u = (x + (sx + 0.5) / S) / size;
        const v = (y + (sy + 0.5) / S) / size;
        if (rounded) {
          const R = 0.23;
          const qx = Math.max(Math.abs(u - 0.5) - (0.5 - R), 0), qy = Math.max(Math.abs(v - 0.5) - (0.5 - R), 0);
          if (Math.hypot(qx, qy) > R) continue;
        }
        const c = pixel(u, v);
        r += c[0]; g += c[1]; b += c[2]; n++;
      }
      const o = y * (size * 4 + 1) + 1 + x * 4;
      if (n) { raw[o] = r / n; raw[o + 1] = g / n; raw[o + 2] = b / n; }
      raw[o + 3] = (n / (S * S)) * 255;
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head[8] = 8; head[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const size of [180, 192, 512]) writeFileSync(new URL(`../icons/icon-${size}.png`, import.meta.url), icon(size));
writeFileSync(new URL('../icons/favicon-64.png', import.meta.url), icon(64, true));
console.log('icônes créées');
