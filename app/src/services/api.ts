import type {
  CompactObjectSummary,
  GameRules,
  HealthResponse,
  LevelBlueprint,
  MutateRulesResponse,
} from '../core/types';

export const DEFAULT_LOCAL_API_URL = 'http://localhost:8787';

export function isApiUrlConfigured(): boolean {
  const envUrl = process.env.EXPO_PUBLIC_API_URL;
  return typeof envUrl === 'string' && envUrl.trim().length > 0;
}

export function getApiBaseUrl(): string {
  const envUrl = process.env.EXPO_PUBLIC_API_URL;
  if (typeof envUrl === 'string' && envUrl.trim().length > 0) {
    return envUrl.trim().replace(/\/+$/, '');
  }
  return DEFAULT_LOCAL_API_URL;
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status = 500, code = 'API_ERROR') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function parseResponse<T>(res: Response): Promise<T> {
  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    throw new ApiClientError(`Non-JSON response (HTTP ${res.status})`, res.status, 'INVALID_JSON');
  }

  if (!res.ok) {
    const obj = (parsed && typeof parsed === 'object' ? parsed : {}) as Record<string, unknown>;
    const errField = obj.error;
    let message = `Request failed (HTTP ${res.status})`;
    let code = typeof obj.code === 'string' ? obj.code : 'HTTP_ERROR';
    if (typeof errField === 'string' && errField.trim()) {
      message = errField;
    } else if (errField && typeof errField === 'object') {
      const nested = errField as Record<string, unknown>;
      if (typeof nested.message === 'string') message = nested.message;
      if (typeof nested.code === 'string') code = nested.code;
    }
    throw new ApiClientError(message, res.status, code);
  }

  return parsed as T;
}

export async function fetchHealth(
  baseUrl = getApiBaseUrl(),
  signal?: AbortSignal
): Promise<HealthResponse> {
  const res = await fetch(`${baseUrl}/api/health`, { signal });
  return parseResponse<HealthResponse>(res);
}

export async function analyzeScene(
  imageDataUrl: string,
  options: { baseUrl?: string; sceneHint?: string; signal?: AbortSignal } = {}
): Promise<LevelBlueprint> {
  const baseUrl = options.baseUrl ?? getApiBaseUrl();
  const res = await fetch(`${baseUrl}/api/analyze-scene`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      image: imageDataUrl,
      ...(options.sceneHint ? { sceneHint: options.sceneHint } : {}),
    }),
    signal: options.signal,
  });
  return parseResponse<LevelBlueprint>(res);
}

export async function mutateRules(
  payload: {
    phrase: string;
    gameRules: GameRules;
    objects: CompactObjectSummary[];
  },
  options: { baseUrl?: string; signal?: AbortSignal } = {}
): Promise<MutateRulesResponse> {
  const baseUrl = options.baseUrl ?? getApiBaseUrl();
  const res = await fetch(`${baseUrl}/api/mutate-rules`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: options.signal,
  });
  return parseResponse<MutateRulesResponse>(res);
}
