/**
 * Minimal zero-dependency pure-TS RGBA bitmap + PNG data URL encoder.
 * Works identically on React Native (Hermes), Web, and Node.
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  const MOD = 65521;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % MOD;
    b = (b + a) % MOD;
  }
  return ((b << 16) | a) >>> 0;
}

function writeU32BE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = (val >>> 24) & 0xff;
  buf[offset + 1] = (val >>> 16) & 0xff;
  buf[offset + 2] = (val >>> 8) & 0xff;
  buf[offset + 3] = val & 0xff;
}

function makeChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  writeU32BE(chunk, 0, data.length);
  for (let i = 0; i < 4; i++) {
    chunk[4 + i] = type.charCodeAt(i);
  }
  chunk.set(data, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  writeU32BE(chunk, 8 + data.length, crc);
  return chunk;
}

function deflateStored(raw: Uint8Array): Uint8Array {
  const MAX_BLOCK = 65535;
  const blockCount = Math.max(1, Math.ceil(raw.length / MAX_BLOCK));
  const out = new Uint8Array(2 + raw.length + blockCount * 5 + 4);
  let pos = 0;
  // zlib header (CMF=0x78, FLG=0x01)
  out[pos++] = 0x78;
  out[pos++] = 0x01;

  let src = 0;
  for (let b = 0; b < blockCount; b++) {
    const len = Math.min(MAX_BLOCK, raw.length - src);
    const isFinal = b === blockCount - 1 ? 1 : 0;
    out[pos++] = isFinal;
    out[pos++] = len & 0xff;
    out[pos++] = (len >>> 8) & 0xff;
    const nlen = ~len & 0xffff;
    out[pos++] = nlen & 0xff;
    out[pos++] = (nlen >>> 8) & 0xff;
    out.set(raw.subarray(src, src + len), pos);
    pos += len;
    src += len;
  }

  writeU32BE(out, pos, adler32(raw));
  return out;
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += B64_CHARS[(triplet >>> 18) & 63];
    out += B64_CHARS[(triplet >>> 12) & 63];
    out += i + 1 < bytes.length ? B64_CHARS[(triplet >>> 6) & 63] : '=';
    out += i + 2 < bytes.length ? B64_CHARS[triplet & 63] : '=';
  }
  return out;
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
    ];
  }
  if (clean.length >= 6) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  return [248, 250, 252];
}

export class PixelCanvas {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;

  constructor(width: number, height: number, bgHex = '#0f172a') {
    this.width = width;
    this.height = height;
    this.pixels = new Uint8Array(width * height * 4);
    this.fillRect(0, 0, width, height, bgHex);
  }

  setPixel(x: number, y: number, r: number, g: number, b: number, a = 255): void {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= this.width || iy < 0 || iy >= this.height) return;
    const idx = (iy * this.width + ix) * 4;
    this.pixels[idx] = r;
    this.pixels[idx + 1] = g;
    this.pixels[idx + 2] = b;
    this.pixels[idx + 3] = a;
  }

  fillRect(x: number, y: number, w: number, h: number, hex: string): void {
    const [r, g, b] = hexToRgb(hex);
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.width, Math.ceil(x + w));
    const y1 = Math.min(this.height, Math.ceil(y + h));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const idx = (py * this.width + px) * 4;
        this.pixels[idx] = r;
        this.pixels[idx + 1] = g;
        this.pixels[idx + 2] = b;
        this.pixels[idx + 3] = 255;
      }
    }
  }

  fillCircle(cx: number, cy: number, radius: number, hex: string): void {
    const [r, g, b] = hexToRgb(hex);
    const rad = Math.max(1, radius);
    const r2 = rad * rad;
    const x0 = Math.max(0, Math.floor(cx - rad));
    const y0 = Math.max(0, Math.floor(cy - rad));
    const x1 = Math.min(this.width - 1, Math.ceil(cx + rad));
    const y1 = Math.min(this.height - 1, Math.ceil(cy + rad));
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const dx = px - cx;
        const dy = py - cy;
        if (dx * dx + dy * dy <= r2) {
          const idx = (py * this.width + px) * 4;
          this.pixels[idx] = r;
          this.pixels[idx + 1] = g;
          this.pixels[idx + 2] = b;
          this.pixels[idx + 3] = 255;
        }
      }
    }
  }

  drawSegment(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    thickness: number,
    hex: string
  ): void {
    const dist = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(1, Math.ceil(dist / Math.max(1, thickness * 0.35)));
    const rad = Math.max(1, thickness / 2);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      this.fillCircle(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, rad, hex);
    }
  }

  toPngDataUrl(): string {
    const stride = this.width * 4;
    const raw = new Uint8Array((stride + 1) * this.height);
    for (let y = 0; y < this.height; y++) {
      const rowOffset = y * (stride + 1);
      raw[rowOffset] = 0; // filter type None
      raw.set(this.pixels.subarray(y * stride, (y + 1) * stride), rowOffset + 1);
    }

    const ihdr = new Uint8Array(13);
    writeU32BE(ihdr, 0, this.width);
    writeU32BE(ihdr, 4, this.height);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // RGBA
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;

    const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const ihdrChunk = makeChunk('IHDR', ihdr);
    const idatChunk = makeChunk('IDAT', deflateStored(raw));
    const iendChunk = makeChunk('IEND', new Uint8Array(0));

    const png = new Uint8Array(
      sig.length + ihdrChunk.length + idatChunk.length + iendChunk.length
    );
    let pos = 0;
    png.set(sig, pos);
    pos += sig.length;
    png.set(ihdrChunk, pos);
    pos += ihdrChunk.length;
    png.set(idatChunk, pos);
    pos += idatChunk.length;
    png.set(iendChunk, pos);

    return `data:image/png;base64,${bytesToBase64(png)}`;
  }
}

export interface DoodleStroke {
  color: string;
  width: number;
  points: Array<{ x: number; y: number }>;
}

export function rasterizeDoodleToPngDataUrl(
  strokes: DoodleStroke[],
  sourceWidth: number,
  sourceHeight: number,
  outWidth = 360,
  outHeight = 225
): string {
  const canvas = new PixelCanvas(outWidth, outHeight, '#0f172a');
  const sx = outWidth / Math.max(1, sourceWidth);
  const sy = outHeight / Math.max(1, sourceHeight);
  const scale = (sx + sy) / 2;

  for (const stroke of strokes) {
    if (stroke.points.length === 0) continue;
    const thickness = Math.max(2, stroke.width * scale);
    if (stroke.points.length === 1) {
      canvas.fillCircle(
        stroke.points[0].x * sx,
        stroke.points[0].y * sy,
        thickness / 2,
        stroke.color
      );
      continue;
    }
    for (let i = 1; i < stroke.points.length; i++) {
      const a = stroke.points[i - 1];
      const b = stroke.points[i];
      canvas.drawSegment(a.x * sx, a.y * sy, b.x * sx, b.y * sy, thickness, stroke.color);
    }
  }

  return canvas.toPngDataUrl();
}
