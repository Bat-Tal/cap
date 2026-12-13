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

// Distance d'un point à un segment : sert à dessiner la coche avec des bouts arrondis.
const distSeg = (px, py, ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};

function icon(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const S = 4; // suréchantillonnage pour des bords lisses
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
        const u = (x + (sx + 0.5) / S) / size;
        const v = (y + (sy + 0.5) / S) / size;
        // Fond : dégradé bleu vers violet. Plein cadre, iOS arrondit lui-même les coins.
        let cr = 47 + (138 - 47) * (u * 0.5 + v * 0.5);
        let cg = 91 + (79 - 91) * (u * 0.5 + v * 0.5);
        let cb = 216 + (214 - 216) * (u * 0.5 + v * 0.5);
        const ring = Math.abs(Math.hypot(u - 0.5, v - 0.5) - 0.30);
        const check = Math.min(distSeg(u, v, 0.37, 0.51, 0.46, 0.60), distSeg(u, v, 0.46, 0.60, 0.64, 0.41));
        if (ring < 0.032 || check < 0.036) { cr = 255; cg = 255; cb = 255; }
        r += cr; g += cg; b += cb;
      }
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r / (S * S); raw[o + 1] = g / (S * S); raw[o + 2] = b / (S * S); raw[o + 3] = 255;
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
console.log('icônes créées');
