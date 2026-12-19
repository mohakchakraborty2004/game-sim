import sharp, { type Metadata } from 'sharp';
import type { SupportedImageMediaType } from './aiClients.js';

export const CLAUDE_MAX_LONG_EDGE = 1568;
export const CLAUDE_MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5MB Anthropic per-image limit
export const TARGET_IMAGE_BYTES = Math.floor(4.5 * 1024 * 1024);

export interface OptimizedImageResult {
  imageBase64: string;
  mimeType: SupportedImageMediaType;
  resized: boolean;
  originalBytes: number;
  finalBytes: number;
  width?: number;
  height?: number;
}

export class ImageTooLargeError extends Error {
  public readonly status = 413;
  public readonly code = 'IMAGE_TOO_LARGE';

  constructor(message: string) {
    super(message);
    this.name = 'ImageTooLargeError';
  }
}

/**
 * Ensures any incoming image fits within Anthropic Vision's optimal <= 1568px long edge
 * and strict < 5MB decoded binary limit. Automatically rotates EXIF-oriented photos,
 * downscales large images, and re-encodes to JPEG when needed.
 */
export async function prepareImageForClaude(
  imageBase64: string,
  mimeType: SupportedImageMediaType,
): Promise<OptimizedImageResult> {
  const inputBuf = Buffer.from(imageBase64, 'base64');
  const originalBytes = inputBuf.byteLength;

  let meta: Metadata;
  try {
    meta = await sharp(inputBuf, { failOn: 'none' }).metadata();
  } catch {
    if (originalBytes > CLAUDE_MAX_IMAGE_BYTES) {
      throw new ImageTooLargeError(
        "Image exceeds Anthropic's 5MB per-image size limit and could not be decoded for downscaling.",
      );
    }
    return {
      imageBase64,
      mimeType,
      resized: false,
      originalBytes,
      finalBytes: originalBytes,
    };
  }

  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  const longEdge = Math.max(width, height);
  const needsOptimization =
    longEdge > CLAUDE_MAX_LONG_EDGE || originalBytes > TARGET_IMAGE_BYTES;

  if (!needsOptimization) {
    return {
      imageBase64,
      mimeType,
      resized: false,
      originalBytes,
      finalBytes: originalBytes,
      width: width || undefined,
      height: height || undefined,
    };
  }

  // Try progressive JPEG qualities at <= 1568px long edge, then fall back to 1200px if needed
  const attempts: Array<{ maxEdge: number; quality: number }> = [
    { maxEdge: CLAUDE_MAX_LONG_EDGE, quality: 85 },
    { maxEdge: CLAUDE_MAX_LONG_EDGE, quality: 72 },
    { maxEdge: CLAUDE_MAX_LONG_EDGE, quality: 58 },
    { maxEdge: 1200, quality: 65 },
    { maxEdge: 1024, quality: 52 },
  ];

  for (const attempt of attempts) {
    const { data, info } = await sharp(inputBuf, { failOn: 'none' })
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

    if (data.byteLength < CLAUDE_MAX_IMAGE_BYTES) {
      return {
        imageBase64: data.toString('base64'),
        mimeType: 'image/jpeg',
        resized: true,
        originalBytes,
        finalBytes: data.byteLength,
        width: info.width,
        height: info.height,
      };
    }
  }

  throw new ImageTooLargeError(
    "Image could not be compressed below Anthropic's 5MB per-image limit.",
  );
}
