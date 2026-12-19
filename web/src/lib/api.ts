import type {
  ApiErrorResponse,
  HealthResponse,
  LevelBlueprint,
  MutateRulesRequest,
  MutationResponse,
} from '../../../shared/types';

export class ApiClientError extends Error {
  public status: number;
  public code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
  }
}

async function parseJsonOrThrow<T>(response: Response): Promise<T> {
  const data = (await response.json().catch(() => null)) as T | ApiErrorResponse | null;
  if (!response.ok) {
    const err = data as ApiErrorResponse | null;
    throw new ApiClientError(
      err?.error || `Request failed with status ${response.status}`,
      response.status,
      err?.code || 'HTTP_ERROR',
    );
  }
  if (!data) {
    throw new ApiClientError('Empty JSON response from server', response.status, 'EMPTY_RESPONSE');
  }
  return data as T;
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch('/api/health');
  return parseJsonOrThrow<HealthResponse>(res);
}

export async function analyzeSceneApi(
  imageDataUrl: string,
  sceneHint?: string,
  signal?: AbortSignal,
): Promise<LevelBlueprint> {
  const res = await fetch('/api/analyze-scene', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image: imageDataUrl, ...(sceneHint ? { sceneHint } : {}) }),
    signal,
  });
  return parseJsonOrThrow<LevelBlueprint>(res);
}

export async function mutateRulesApi(
  payload: MutateRulesRequest,
  signal?: AbortSignal,
): Promise<MutationResponse> {
  const res = await fetch('/api/mutate-rules', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
  return parseJsonOrThrow<MutationResponse>(res);
}

/**
 * Normalizes any photo or SVG data URL into a clean JPEG/PNG data URL <= maxWidth px
 * for fast Claude Vision uploads.
 */
export function normalizeImageToDataUrl(
  sourceDataUrl: string,
  maxWidth = 1280,
  outputMime: 'image/jpeg' | 'image/png' = 'image/jpeg',
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const ratio = img.naturalWidth > maxWidth ? maxWidth / img.naturalWidth : 1;
      const w = Math.max(1, Math.round(img.naturalWidth * ratio));
      const h = Math.max(1, Math.round(img.naturalHeight * ratio));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Could not initialize 2D canvas for image conversion'));
        return;
      }
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL(outputMime, 0.88));
    };
    img.onerror = () => reject(new Error('Failed to load image for conversion'));
    img.src = sourceDataUrl;
  });
}
