/**
 * Minimal PNG encoder.
 *
 * suggests node-canvas for the image assets. This is a deliberate substitution: the
 * phantoms and heatmaps here are pure pixel math with no vector drawing or system fonts
 * involved, so a ~120-line encoder over node's built-in zlib buys the same output with no
 * native build step, which matters for a repo a reviewer is meant to be able to clone
 * and run. Text is drawn with the bitmap font in ./font.ts.
 */
import { deflateSync } from 'node:zlib';

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const typeBytes = Buffer.from(type, 'ascii');
  const body = Buffer.concat([typeBytes, Buffer.from(data)]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

export interface Raster {
  width: number;
  height: number;
  /** RGBA, 4 bytes per pixel, row-major */
  data: Uint8ClampedArray;
}

export function createRaster(width: number, height: number): Raster {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

export function setPixel(r: Raster, x: number, y: number, rgba: [number, number, number, number]): void {
  if (x < 0 || y < 0 || x >= r.width || y >= r.height) return;
  const i = (y * r.width + x) * 4;
  r.data[i] = rgba[0];
  r.data[i + 1] = rgba[1];
  r.data[i + 2] = rgba[2];
  r.data[i + 3] = rgba[3];
}

/** Alpha-composite a source color over what is already there. */
export function blendPixel(r: Raster, x: number, y: number, rgb: [number, number, number], alpha: number): void {
  if (x < 0 || y < 0 || x >= r.width || y >= r.height || alpha <= 0) return;
  const i = (y * r.width + x) * 4;
  const a = Math.min(1, alpha);
  r.data[i] = r.data[i] * (1 - a) + rgb[0] * a;
  r.data[i + 1] = r.data[i + 1] * (1 - a) + rgb[1] * a;
  r.data[i + 2] = r.data[i + 2] * (1 - a) + rgb[2] * a;
  r.data[i + 3] = Math.max(r.data[i + 3], Math.round(255 * a));
}

export function fill(r: Raster, rgba: [number, number, number, number]): void {
  for (let i = 0; i < r.data.length; i += 4) {
    r.data[i] = rgba[0];
    r.data[i + 1] = rgba[1];
    r.data[i + 2] = rgba[2];
    r.data[i + 3] = rgba[3];
  }
}

export function encodePng(r: Raster): Buffer {
  const { width, height, data } = r;

  // Filter type 0 (None) per scanline. These images are small and noisy, so the fancier
  // filters buy little and cost clarity.
  const raw = Buffer.alloc(height * (width * 4 + 1));
  let p = 0;
  for (let y = 0; y < height; y++) {
    raw[p++] = 0;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      raw[p++] = data[i];
      raw[p++] = data[i + 1];
      raw[p++] = data[i + 2];
      raw[p++] = data[i + 3];
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filtering
  ihdr[12] = 0; // no interlace

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', new Uint8Array(0)),
  ]);
}
