import type {
  ApiErrorResponse,
  CaptureMode,
  DoodleStroke,
  GameFilters,
  GenerateGameStreamEvent,
  HealthResponse,
  LevelBlueprint,
  MutateRulesRequest,
  MutationResponse,
  RepairGameRequest,
  RepairGameResponse,
} from '../../../shared/types';

export class ApiClientError extends Error {
  public status: number;
  public code: string;
  public upstreamStatus?: number;
  public model?: string;

  constructor(
    message: string,
    status: number,
    code: string,
    upstreamStatus?: number,
    model?: string,
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.upstreamStatus = upstreamStatus;
    this.model = model;
  }
}

async function parseJsonOrThrow<T>(response: Response): Promise<T> {
  const data = (await response.json().catch(() => null)) as T | ApiErrorResponse | null;
  if (!response.ok) {
    const err = data as ApiErrorResponse | null;
    const baseMsg = err?.error || `Request failed with status ${response.status}`;
    const fullMsg = err?.details && !baseMsg.includes(err.details)
      ? `${baseMsg} Details: ${err.details}`
      : baseMsg;
    throw new ApiClientError(
      fullMsg,
      response.status,
      err?.code || 'HTTP_ERROR',
      err?.upstreamStatus,
      err?.model,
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
  extra?: { strokes?: DoodleStroke[]; captureMode?: CaptureMode },
): Promise<LevelBlueprint> {
  const res = await fetch('/api/analyze-scene', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      image: imageDataUrl,
      ...(sceneHint ? { sceneHint } : {}),
      ...(extra?.strokes && extra.strokes.length > 0 ? { strokes: extra.strokes } : {}),
      ...(extra?.captureMode ? { captureMode: extra.captureMode } : {}),
    }),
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

export type GenerateGameCompleteEvent = Extract<GenerateGameStreamEvent, { type: 'complete' }>;

/**
 * Calls POST /api/generate-game and streams SSE progress events (status -> concept -> progress -> complete).
 */
export async function generateGameStreamApi(
  payload: { image: string; filters?: Partial<GameFilters>; sceneHint?: string },
  onEvent?: (event: GenerateGameStreamEvent) => void,
  signal?: AbortSignal,
): Promise<GenerateGameCompleteEvent> {
  const res = await fetch('/api/generate-game', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    return parseJsonOrThrow<GenerateGameCompleteEvent>(res);
  }

  let completeEvent: GenerateGameCompleteEvent | null = null;
  let errorEvent: Extract<GenerateGameStreamEvent, { type: 'error' }> | null = null;

  const processBlock = (rawBlock: string) => {
    const lines = rawBlock.split(/\r?\n/);
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;
    const rawJson = dataLines.join('\n').trim();
    if (!rawJson) return;
    let evt: GenerateGameStreamEvent;
    try {
      evt = JSON.parse(rawJson) as GenerateGameStreamEvent;
    } catch {
      return;
    }
    onEvent?.(evt);
    if (evt.type === 'complete') {
      completeEvent = evt;
    } else if (evt.type === 'error') {
      errorEvent = evt;
    }
  };

  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let sepIdx = buffer.indexOf('\n\n');
      while (sepIdx !== -1) {
        const block = buffer.slice(0, sepIdx);
        buffer = buffer.slice(sepIdx + 2);
        processBlock(block);
        sepIdx = buffer.indexOf('\n\n');
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const block of buffer.split(/\n\n+/)) {
        processBlock(block);
      }
    }
  } else {
    const text = await res.text();
    for (const block of text.split(/\n\n+/)) {
      processBlock(block);
    }
  }

  if (errorEvent) {
    const err = errorEvent as Extract<GenerateGameStreamEvent, { type: 'error' }>;
    throw new ApiClientError(err.error, 502, err.code, err.upstreamStatus, err.model);
  }
  if (!completeEvent) {
    throw new ApiClientError(
      'Game generation stream ended before completing.',
      502,
      'INCOMPLETE_STREAM',
    );
  }
  return completeEvent;
}

export async function repairGameApi(
  payload: RepairGameRequest,
  signal?: AbortSignal,
): Promise<RepairGameResponse> {
  const res = await fetch('/api/repair-game', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
  return parseJsonOrThrow<RepairGameResponse>(res);
}

/**
 * Downscales the user's photo/doodle to a compact data URL (<= 640px) for injection
 * into window.SNAP_IMAGE inside the sandboxed iframe srcdoc.
 */
export async function downscaleImageForSandbox(sourceDataUrl: string): Promise<string> {
  if (!sourceDataUrl || sourceDataUrl.length < 48_000) {
    return sourceDataUrl;
  }
  try {
    return await normalizeImageToDataUrl(sourceDataUrl, 640, 'image/jpeg');
  } catch {
    return sourceDataUrl;
  }
}

const CLIENT_MAX_LONG_EDGE = 1568;
const CLIENT_TARGET_MAX_BASE64_CHARS = 6_000_000; // ~4.5MB binary, safely under Anthropic's 5MB cap

/**
 * Downscales any photo or SVG data URL so its long edge is <= 1568px
 * and its encoded size stays strictly < 5MB before uploading to Claude Vision.
 */
export function normalizeImageToDataUrl(
  sourceDataUrl: string,
  maxLongEdge = CLIENT_MAX_LONG_EDGE,
  outputMime: 'image/jpeg' | 'image/png' = 'image/jpeg',
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const longEdge = Math.max(img.naturalWidth, img.naturalHeight);
      const ratio = longEdge > maxLongEdge ? maxLongEdge / longEdge : 1;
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
      ctx.fillStyle = '#070a14';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);

      const qualities = [0.86, 0.74, 0.6, 0.48];
      let dataUrl = canvas.toDataURL(outputMime, qualities[0]);
      for (let i = 1; i < qualities.length && dataUrl.length > CLIENT_TARGET_MAX_BASE64_CHARS; i++) {
        dataUrl = canvas.toDataURL('image/jpeg', qualities[i]);
      }
      resolve(dataUrl);
    };
    img.onerror = () => reject(new Error('Failed to load image for conversion'));
    img.src = sourceDataUrl;
  });
}
