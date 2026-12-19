// @vitest-environment node
import crypto from 'node:crypto';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  ImageTooLargeError,
  InvalidImageError,
  prepareImageForClaude,
} from './imageOptimize';

async function createHighEntropyPng(width: number, height: number): Promise<Buffer> {
  // High-entropy random RGB pixels resist JPEG compression so the retry ladder genuinely exercises fallbacks
  const raw = crypto.randomBytes(width * height * 3);
  return sharp(raw, { raw: { width, height, channels: 3 } })
    .png({ compressionLevel: 1 })
    .toBuffer();
}

describe('prepareImageForClaude retry ladder and safety guards', () => {
  it('falls back through 1200px / 1024px dimension ladder when tight byte budget requires smaller dimensions', async () => {
    const noisyPng = await createHighEntropyPng(1800, 1200);
    const noisyBase64 = noisyPng.toString('base64');

    // Measure 1568px q58 vs 1024px q52 sizes to pick a deterministic budget that forces fallback <= 1200px
    const at1568LowQ = await sharp(noisyPng)
      .resize({ width: 1568, height: 1568, fit: 'inside' })
      .jpeg({ quality: 58, mozjpeg: true })
      .toBuffer();
    const at1024LowQ = await sharp(noisyPng)
      .resize({ width: 1024, height: 1024, fit: 'inside' })
      .jpeg({ quality: 52, mozjpeg: true })
      .toBuffer();

    expect(at1024LowQ.byteLength).toBeLessThan(at1568LowQ.byteLength);

    // Choose a maxBytes strictly below 1568px@q58 but strictly above 1024px@q52
    const forcedFallbackBudget = Math.floor((at1568LowQ.byteLength + at1024LowQ.byteLength) / 2);

    const result = await prepareImageForClaude(noisyBase64, 'image/png', {
      maxBytes: forcedFallbackBudget,
      targetBytes: forcedFallbackBudget,
    });

    expect(result.resized).toBe(true);
    expect(result.mimeType).toBe('image/jpeg');
    expect(result.finalBytes).toBeLessThan(forcedFallbackBudget);
    expect(result.usedFallbackEdge).toBeLessThanOrEqual(1200);
    expect(Math.max(result.width || 0, result.height || 0)).toBeLessThanOrEqual(1200);
  });

  it('throws ImageTooLargeError when even the 1024px fallback cannot fit within maxBytes', async () => {
    const noisyPng = await createHighEntropyPng(1400, 1000);
    await expect(
      prepareImageForClaude(noisyPng.toString('base64'), 'image/png', {
        maxBytes: 1024, // Impossibly tight 1KB ceiling
        targetBytes: 1024,
      }),
    ).rejects.toBeInstanceOf(ImageTooLargeError);
  });

  it('throws InvalidImageError for corrupt non-image bytes under maxBytes', async () => {
    const corruptBase64 = Buffer.from('not-a-real-image-payload-at-all').toString('base64');
    await expect(prepareImageForClaude(corruptBase64, 'image/png')).rejects.toBeInstanceOf(
      InvalidImageError,
    );
  });

  it('throws ImageTooLargeError when image dimensions exceed maxInputPixels safety cap', async () => {
    const mediumPng = await sharp({
      create: { width: 500, height: 500, channels: 3, background: { r: 20, g: 20, b: 30 } },
    })
      .png()
      .toBuffer();

    await expect(
      prepareImageForClaude(mediumPng.toString('base64'), 'image/png', {
        maxInputPixels: 100_000, // 500x500 = 250,000 pixels > 100,000 cap
      }),
    ).rejects.toBeInstanceOf(ImageTooLargeError);
  });
});
