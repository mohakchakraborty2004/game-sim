import sharp, { type Metadata } from 'sharp';
import type { SupportedImageMediaType } from './aiClients.js';

export const CLAUDE_MAX_LONG_EDGE = 1568;
export const CLAUDE_MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5MB Anthropic per-image limit
export const TARGET_IMAGE_BYTES = Math.floor(4.5 * 1024 * 1024);
export const MAX_INPUT_PIXELS = 40_000_000; // 40MP cap to guard against decompression bombs
const MAX_CONCURRENT_RESIZES = 2;

export interface OptimizeImageOptions {
  maxLongEdge?: number;
  maxBytes?: number;
  targetBytes?: number;
  maxInputPixels?: number;
}

export interface OptimizedImageResult {
  imageBase64: string;
  mimeType: SupportedImageMediaType;
  resized: boolean;
  originalBytes: number;
  finalBytes: number;
  width?: number;
  height?: number;
  usedFallbackEdge?: number;
}

export class ImageTooLargeError extends Error {
  public readonly status = 413;
  public readonly code = 'IMAGE_TOO_LARGE';

  constructor(message: string) {
    super(message);
    this.name = 'ImageTooLargeError';
  }
}

export class InvalidImageError extends Error {
  public readonly status = 400;
  public readonly code = 'INVALID_IMAGE_DATA';

  constructor(message: string) {
    super(message);
    this.name = 'InvalidImageError';
  }
}

let activeResizes = 0;
const resizeQueue: Array<() => void> = [];

async function withResizeSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (activeResizes >= MAX_CONCURRENT_RESIZES) {
    await new Promise<void>((resolve) => {
      resizeQueue.push(resolve);
    });
  }
  activeResizes += 1;
  try {
    return await fn();
  } finally {
    activeResizes -= 1;
    const next = resizeQueue.shift();
    if (next) next();
  }
}

/**
 * Ensures any incoming image fits within Anthropic Vision's optimal <= 1568px long edge
 * and strict < 5MB decoded binary limit. Automatically rotates EXIF-oriented photos,
 * downscales large images with pixel-limit & concurrency guards, and rejects corrupt data.
 */
export async function prepareImageForClaude(
  imageBase64: string,
  mimeType: SupportedImageMediaType,
  options: OptimizeImageOptions = {},
): Promise<OptimizedImageResult> {
  const maxLongEdge = options.maxLongEdge ?? CLAUDE_MAX_LONG_EDGE;
  const maxBytes = options.maxBytes ?? CLAUDE_MAX_IMAGE_BYTES;
  const targetBytes = options.targetBytes ?? Math.min(TARGET_IMAGE_BYTES, maxBytes);
  const limitInputPixels = options.maxInputPixels ?? MAX_INPUT_PIXELS;

  const inputBuf = Buffer.from(imageBase64, 'base64');
  const originalBytes = inputBuf.byteLength;

  return withResizeSlot(async () => {
    let meta: Metadata;
    try {
      meta = await sharp(inputBuf, { failOn: 'none', limitInputPixels }).metadata();
    } catch (err) {
      const msg = String((err as Error)?.message || '');
      if (msg.toLowerCase().includes('pixel limit')) {
        throw new ImageTooLargeError(
          'Image pixel dimensions exceed the server safety limit (40 megapixels).',
        );
      }
      if (originalBytes > maxBytes) {
        throw new ImageTooLargeError(
          "Image exceeds Anthropic's 5MB per-image size limit and could not be decoded for downscaling.",
        );
      }
      throw new InvalidImageError(
        'Image bytes are corrupted or could not be decoded as a valid image.',
      );
    }

    const width = meta.width ?? 0;
    const height = meta.height ?? 0;
    if (width <= 0 || height <= 0) {
      throw new InvalidImageError('Decoded image has invalid dimensions.');
    }
    if (width * height > limitInputPixels) {
      throw new ImageTooLargeError(
        'Image pixel dimensions exceed the server safety limit (40 megapixels).',
      );
    }

    const longEdge = Math.max(width, height);
    const needsOptimization = longEdge > maxLongEdge || originalBytes > targetBytes;

    if (!needsOptimization) {
      return {
        imageBase64,
        mimeType,
        resized: false,
        originalBytes,
        finalBytes: originalBytes,
        width,
        height,
      };
    }

    // Progressive JPEG quality & dimension fallback ladder
    const attempts: Array<{ maxEdge: number; quality: number }> = [
      { maxEdge: maxLongEdge, quality: 85 },
      { maxEdge: maxLongEdge, quality: 72 },
      { maxEdge: maxLongEdge, quality: 58 },
      { maxEdge: Math.min(maxLongEdge, 1200), quality: 65 },
      { maxEdge: Math.min(maxLongEdge, 1024), quality: 52 },
    ];

    for (const attempt of attempts) {
      const { data, info } = await sharp(inputBuf, { failOn: 'none', limitInputPixels })
        .rotate()
        .resize({
          width: attempt.maxEdge,
          height: attempt.maxEdge,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .flatten({ background: '#070a14' })
        .jpeg({ quality: attempt.quality, mozjpeg: true })
        .toBuffer({ resolveWithObject: true });

      if (data.byteLength < maxBytes) {
        return {
          imageBase64: data.toString('base64'),
          mimeType: 'image/jpeg',
          resized: true,
          originalBytes,
          finalBytes: data.byteLength,
          width: info.width,
          height: info.height,
          usedFallbackEdge: attempt.maxEdge,
        };
      }
    }

    throw new ImageTooLargeError(
      "Image could not be compressed below Anthropic's 5MB per-image limit.",
    );
  });
}
