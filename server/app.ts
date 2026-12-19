import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors, { type CorsOptions } from 'cors';
import { rateLimit } from 'express-rate-limit';
import {
  CAPTURE_MODES,
  GAME_ROLES,
  type ApiErrorResponse,
  type CaptureMode,
  type CompactObjectSummary,
  type GameRole,
  type GameRules,
  type GenerateGameStreamEvent,
  type HealthResponse,
  type RepairGameResponse,
} from '../shared/types.js';
import { sanitizeStrokes } from '../shared/geometry.js';
import {
  assertSafeGameHtml,
  enforceLevelGuardrails,
  sanitizeGameFilters,
  sanitizeGameRules,
  sanitizeMutationResponse,
  validateAndSanitizeGameConcept,
} from '../shared/guardrails.js';
import {
  createLiveAiProviders,
  type AiProviders,
  type SupportedImageMediaType,
} from './aiClients.js';
import {
  CLAUDE_MAX_IMAGE_BYTES,
  ImageTooLargeError,
  InvalidImageError,
  prepareImageForClaude,
} from './imageOptimize.js';
import {
  buildMockGameConcept,
  buildMockMutation,
  buildMockSceneBlueprint,
} from './mockAi.js';
import { buildTemplateGameForConcept } from './templates/index.js';

const DATA_URL_RE = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i;
const SUPPORTED_MEDIA_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);
const BASE64_BODY_RE = /^[A-Za-z0-9+/=\s]+$/;
const MAX_RAW_UPLOAD_BYTES = 16 * 1024 * 1024; // Allow up to 16MB raw upload before server-side downscaling to <5MB
const MAX_RAW_BASE64_LENGTH = Math.ceil((MAX_RAW_UPLOAD_BYTES * 4) / 3) + 4;

export interface RateLimitConfig {
  windowMs?: number;
  analyzeMax?: number;
  mutateMax?: number;
}

export interface CreateAppOptions {
  providers?: AiProviders;
  mockApis?: boolean;
  serveStatic?: boolean;
  apiSharedSecret?: string;
  rateLimit?: RateLimitConfig | false;
  buildFallbackTemplate?: typeof buildTemplateGameForConcept;
}

/**
 * Permits CORS from any localhost origin, LAN private IPv4/mDNS origin,
 * Expo/Capacitor mobile origins, and native requests with no Origin header.
 */
export function isAllowedCorsOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  if (origin === 'null') return true;

  try {
    const parsed = new URL(origin);
    const protocol = parsed.protocol.toLowerCase();
    const host = parsed.hostname.toLowerCase();

    if (protocol === 'exp:' || protocol === 'capacitor:' || protocol === 'ionic:') {
      return true;
    }
    if (protocol !== 'http:' && protocol !== 'https:') {
      return false;
    }

    // Localhost & loopback
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]') {
      return true;
    }

    // mDNS / local network hostnames
    if (host.endsWith('.local') || host.endsWith('.lan')) {
      return true;
    }

    // RFC 1918 LAN IPv4 ranges: 10.x.x.x, 192.168.x.x, 172.16-31.x.x, 169.254.x.x
    const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4) {
      const a = Number(ipv4[1]);
      const b = Number(ipv4[2]);
      if (a === 10) return true;
      if (a === 192 && b === 168) return true;
      if (a === 172 && b >= 16 && b <= 31) return true;
      if (a === 169 && b === 254) return true;
    }

    return false;
  } catch {
    return false;
  }
}

export function isMockApisEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.MOCK_APIS ?? env.MOCK_AI ?? '').trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes';
}

function estimateDecodedBase64Bytes(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

function redactSecrets(text: string): string {
  return text
    .replace(/sk-ant-[A-Za-z0-9_-]+/gi, '[REDACTED_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]');
}

function extractCleanUpstreamMessage(err: UpstreamErrorMeta): string {
  const direct = err.error?.error?.message || err.error?.message;
  if (direct) return redactSecrets(String(direct));

  const raw = String(err.message || 'Unknown upstream error');
  // Anthropic SDK often formats message as `400 {"type":"error","error":{"type":"...","message":"..."}}`
  const jsonStart = raw.indexOf('{');
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(raw.slice(jsonStart)) as {
        error?: { message?: string };
        message?: string;
      };
      const inner = parsed.error?.message || parsed.message;
      if (inner) return redactSecrets(String(inner));
    } catch {
      // fall through
    }
  }
  return redactSecrets(raw);
}

interface UpstreamErrorMeta {
  name?: string;
  status?: number;
  code?: string;
  message?: string;
  requestID?: string;
  error?: {
    type?: string;
    error?: { type?: string; message?: string };
    message?: string;
  };
}

function sendUpstreamError(
  res: Response,
  routeLabel: string,
  code: string,
  model: string,
  kind: 'vision' | 'mutation',
  error: unknown,
) {
  const err = (error && typeof error === 'object' ? error : {}) as UpstreamErrorMeta;
  if (err.code === 'MISSING_ANTHROPIC_KEY') {
    return sendApiError(
      res,
      503,
      'MISSING_ANTHROPIC_KEY',
      'Server is missing ANTHROPIC_API_KEY configuration. Add ANTHROPIC_API_KEY to .env or enable MOCK_APIS=1.',
      { model },
    );
  }

  const rawMsg = extractCleanUpstreamMessage(err);
  const upstreamType = err.error?.error?.type || err.error?.type || err.name;
  const upstreamStatus = typeof err.status === 'number' ? err.status : undefined;

  // Clear, actionable server-side console log (with any API key redacted)
  console.error(
    `[${routeLabel}] Claude API error (model=${model}, status=${upstreamStatus ?? 'n/a'}, type=${upstreamType ?? 'unknown'}${err.requestID ? `, request_id=${err.requestID}` : ''}): ${rawMsg}`,
  );

  if (err.code === 'INVALID_MODEL_OUTPUT') {
    return sendApiError(
      res,
      502,
      code,
      kind === 'vision'
        ? `Claude model "${model}" returned an invalid blueprint payload.`
        : `Claude model "${model}" returned an invalid rule mutation payload.`,
      { model },
    );
  }

  const lowerMsg = rawMsg.toLowerCase();
  const envVarName = kind === 'vision' ? 'CLAUDE_VISION_MODEL' : 'CLAUDE_MUTATION_MODEL';

  if (upstreamStatus === 401) {
    return sendApiError(
      res,
      502,
      code,
      'Anthropic API key is invalid or unauthorized (upstream 401). Check ANTHROPIC_API_KEY in .env.',
      { upstreamStatus: 401, model },
    );
  }
  if (upstreamStatus === 403) {
    return sendApiError(
      res,
      502,
      code,
      'Anthropic API key does not have permission for this request (upstream 403).',
      { upstreamStatus: 403, model },
    );
  }
  if (upstreamStatus === 404 || upstreamType === 'not_found_error') {
    return sendApiError(
      res,
      502,
      code,
      `Claude model "${model}" was not found (upstream ${upstreamStatus ?? 404}). Update ${envVarName} in .env.`,
      { upstreamStatus: upstreamStatus ?? 404, model },
    );
  }
  if (upstreamStatus === 400) {
    let clientMessage = `Anthropic rejected the request (upstream 400) for model "${model}".`;
    if (lowerMsg.includes('credit balance') || lowerMsg.includes('billing')) {
      clientMessage =
        'Anthropic API credit balance is too low (upstream 400). Check your Anthropic billing settings.';
    } else if (
      /image\s+(exceeds|is too large|too large|data|could not be processed)|could not process image|invalid image|unsupported image|media_type|base64.*invalid|dimensions.*exceed|5\s*mb/i.test(
        rawMsg,
      )
    ) {
      clientMessage =
        'Image was rejected by Claude Vision as too large or unsupported (upstream 400). Try a smaller photo or JPEG/PNG.';
    }
    const safeDetails = rawMsg.slice(0, 220);
    return sendApiError(res, 502, code, clientMessage, {
      upstreamStatus: 400,
      model,
      details: safeDetails,
    });
  }
  if (upstreamStatus === 413) {
    return sendApiError(
      res,
      413,
      'IMAGE_TOO_LARGE',
      'Image payload exceeded Anthropic maximum request size (upstream 413).',
      { upstreamStatus: 413, model },
    );
  }
  if (upstreamStatus === 429) {
    return sendApiError(
      res,
      503,
      code,
      'Anthropic API rate limit exceeded (upstream 429). Please wait a moment and try again.',
      { upstreamStatus: 429, model },
    );
  }
  if (upstreamStatus === 503 || upstreamStatus === 529) {
    return sendApiError(
      res,
      503,
      code,
      `Anthropic API is temporarily overloaded (upstream ${upstreamStatus}). Please retry shortly.`,
      { upstreamStatus, model },
    );
  }
  if (
    upstreamType === 'APIConnectionError' ||
    upstreamType === 'APIConnectionTimeoutError' ||
    /\b(econnrefused|enotfound|etimedout|econnreset)\b|fetch failed/i.test(rawMsg)
  ) {
    return sendApiError(
      res,
      503,
      code,
      'Could not reach the Anthropic API (network or timeout error). Check server internet access.',
      { ...(upstreamStatus ? { upstreamStatus } : {}), model },
    );
  }

  return sendApiError(
    res,
    502,
    code,
    upstreamStatus
      ? `Upstream Claude API error (upstream ${upstreamStatus}) for model "${model}". Check server logs for details.`
      : `Claude ${kind === 'vision' ? 'Vision' : 'Mutator'} request failed for model "${model}". Check server logs for details.`,
    { ...(upstreamStatus ? { upstreamStatus } : {}), model },
  );
}

function sendApiError(
  res: Response,
  status: number,
  code: string,
  error: string,
  extra?: { upstreamStatus?: number; model?: string; details?: string },
) {
  const payload: ApiErrorResponse = {
    error,
    code,
    ...(extra?.upstreamStatus !== undefined ? { upstreamStatus: extra.upstreamStatus } : {}),
    ...(extra?.model ? { model: extra.model } : {}),
    ...(extra?.details ? { details: extra.details } : {}),
  };
  res.status(status).json(payload);
}

interface ParsedImagePayload {
  mimeType: SupportedImageMediaType;
  imageBase64: string;
}

type ParseImageResult =
  | { ok: true; data: ParsedImagePayload }
  | { ok: false; status: number; code: string; error: string };

function normalizeMediaType(raw: string): SupportedImageMediaType | null {
  const lower = raw.trim().toLowerCase();
  if (!SUPPORTED_MEDIA_TYPES.has(lower)) return null;
  return (lower === 'image/jpg' ? 'image/jpeg' : lower) as SupportedImageMediaType;
}

/**
 * Parses `body.image` (either a base64 data URL string or `{ mediaType, base64 }`)
 * and also accepts legacy `body.imageDataUrl` for backward compatibility.
 */
function parseAnalyzeImageInput(body: Record<string, unknown>): ParseImageResult {
  const rawImage = body.image ?? body.imageDataUrl;
  if (rawImage === undefined || rawImage === null || rawImage === '') {
    return {
      ok: false,
      status: 400,
      code: 'MISSING_IMAGE',
      error:
        'Field "image" is required as a base64 data URL string or { mediaType, base64 } object.',
    };
  }

  let mimeType: SupportedImageMediaType | null = null;
  let imageBase64 = '';

  if (typeof rawImage === 'string') {
    const match = rawImage.trim().match(DATA_URL_RE);
    if (!match) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_IMAGE_FORMAT',
        error:
          'Field "image" string must be a valid base64 data URL (image/png, image/jpeg, image/webp, or image/gif).',
      };
    }
    mimeType = normalizeMediaType(match[1]);
    imageBase64 = match[2].replace(/\s+/g, '');
  } else if (typeof rawImage === 'object' && !Array.isArray(rawImage)) {
    const imgObj = rawImage as Record<string, unknown>;
    if (typeof imgObj.mediaType !== 'string' || typeof imgObj.base64 !== 'string') {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_IMAGE_OBJECT',
        error: 'Field "image" object must include string fields "mediaType" and "base64".',
      };
    }
    mimeType = normalizeMediaType(imgObj.mediaType);
    if (!mimeType) {
      return {
        ok: false,
        status: 400,
        code: 'UNSUPPORTED_MEDIA_TYPE',
        error: 'Field "image.mediaType" must be one of image/png, image/jpeg, image/webp, or image/gif.',
      };
    }
    const stripped = imgObj.base64.trim().replace(/^data:[^;]+;base64,/i, '');
    if (!BASE64_BODY_RE.test(stripped)) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_BASE64',
        error: 'Field "image.base64" must be a valid base64-encoded string.',
      };
    }
    imageBase64 = stripped.replace(/\s+/g, '');
  } else {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_IMAGE_FORMAT',
      error: 'Field "image" must be a base64 data URL string or { mediaType, base64 } object.',
    };
  }

  if (!mimeType) {
    return {
      ok: false,
      status: 400,
      code: 'UNSUPPORTED_MEDIA_TYPE',
      error: 'Unsupported image media type.',
    };
  }
  if (imageBase64.length < 16) {
    return {
      ok: false,
      status: 400,
      code: 'EMPTY_IMAGE',
      error: 'Image payload is too small or empty.',
    };
  }
  if (
    imageBase64.length > MAX_RAW_BASE64_LENGTH ||
    estimateDecodedBase64Bytes(imageBase64) > MAX_RAW_UPLOAD_BYTES
  ) {
    return {
      ok: false,
      status: 413,
      code: 'IMAGE_TOO_LARGE',
      error: 'Raw image upload exceeds maximum allowed size (16MB).',
    };
  }

  return { ok: true, data: { mimeType, imageBase64 } };
}

function validateCompactObjects(raw: unknown): CompactObjectSummary[] | null {
  if (!Array.isArray(raw)) return null;
  if (raw.length > 64) return null;

  const result: CompactObjectSummary[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') return null;
    const obj = item as Record<string, unknown>;
    if (typeof obj.id !== 'string' || !obj.id.trim()) return null;
    if (typeof obj.realLabel !== 'string' || !obj.realLabel.trim()) return null;
    if (typeof obj.gameRole !== 'string' || !(GAME_ROLES as readonly string[]).includes(obj.gameRole)) {
      return null;
    }
    result.push({
      id: obj.id.trim().slice(0, 64),
      realLabel: obj.realLabel.trim().slice(0, 64),
      gameRole: obj.gameRole as GameRole,
    });
  }
  return result;
}

export function mergeGameRulesForValidation(raw: unknown): GameRules | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return sanitizeGameRules(raw);
}

function constantTimeSecretMatch(provided: string, expected: string): boolean {
  const providedBuf = Buffer.from(provided, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (providedBuf.length !== expectedBuf.length) {
    // Still run timingSafeEqual on equal-length dummy buffers to avoid length-timing hints
    crypto.timingSafeEqual(expectedBuf, expectedBuf);
    return false;
  }
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

function createSharedSecretMiddleware(secret: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const headerSecret = req.header('x-api-secret')?.trim() || '';
    const authHeader = req.header('authorization')?.trim() || '';
    const bearerSecret = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : '';
    const candidate = headerSecret || bearerSecret;

    if (!candidate || !constantTimeSecretMatch(candidate, secret)) {
      return sendApiError(
        res,
        401,
        'UNAUTHORIZED',
        'Valid X-API-Secret or Authorization: Bearer token is required.',
      );
    }
    return next();
  };
}

function createEndpointRateLimiter(max: number, windowMs: number) {
  return rateLimit({
    windowMs,
    limit: max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => {
      sendApiError(
        res,
        429,
        'RATE_LIMITED',
        'Too many requests. Please wait a moment before trying again.',
      );
    },
  });
}

export function createApp(options: CreateAppOptions = {}) {
  const app = express();
  const mockApis = options.mockApis ?? isMockApisEnabled(process.env);
  const liveProviders = options.providers ?? createLiveAiProviders(process.env);
  const buildFallbackTemplate = options.buildFallbackTemplate ?? buildTemplateGameForConcept;
  const sharedSecret = (options.apiSharedSecret ?? process.env.API_SHARED_SECRET ?? '').trim();

  const windowMs =
    options.rateLimit && options.rateLimit.windowMs ? options.rateLimit.windowMs : 60_000;
  const analyzeMax =
    (options.rateLimit && options.rateLimit.analyzeMax) ||
    Math.max(1, Number(process.env.RATE_LIMIT_ANALYZE_PER_MIN) || 20);
  const mutateMax =
    (options.rateLimit && options.rateLimit.mutateMax) ||
    Math.max(1, Number(process.env.RATE_LIMIT_MUTATE_PER_MIN) || 90);

  const analyzeGuard = [
    ...(sharedSecret ? [createSharedSecretMiddleware(sharedSecret)] : []),
    ...(options.rateLimit === false ? [] : [createEndpointRateLimiter(analyzeMax, windowMs)]),
  ];
  const mutateGuard = [
    ...(sharedSecret ? [createSharedSecretMiddleware(sharedSecret)] : []),
    ...(options.rateLimit === false ? [] : [createEndpointRateLimiter(mutateMax, windowMs)]),
  ];

  const getBuilderModel = () =>
    liveProviders.getBuilderModel ? liveProviders.getBuilderModel() : liveProviders.getVisionModel();

  const providers: AiProviders = mockApis
    ? {
        isClaudeConfigured: () => liveProviders.isClaudeConfigured(),
        getVisionModel: () => liveProviders.getVisionModel(),
        getBuilderModel,
        getMutationModel: () => liveProviders.getMutationModel(),
        async analyzeScene({ sceneHint, strokes }) {
          return {
            raw: buildMockSceneBlueprint(sceneHint, strokes),
            model: `${liveProviders.getVisionModel()} (mock)`,
            source: 'mock',
          };
        },
        async mutateRules({ phrase, gameRules, objects }) {
          return {
            raw: buildMockMutation(phrase, gameRules, objects),
            model: `${liveProviders.getMutationModel()} (mock)`,
            source: 'mock',
          };
        },
        async directGameConcept({ filters, sceneHint }) {
          return {
            raw: buildMockGameConcept(filters, sceneHint),
            model: `${liveProviders.getVisionModel()} (mock)`,
            source: 'mock',
          };
        },
        async buildGameHtml({ concept, onProgress }) {
          const { html } = buildTemplateGameForConcept(concept);
          const totalLines = html.split('\n').length;
          onProgress?.({ chars: Math.floor(html.length * 0.45), estimatedLines: Math.floor(totalLines * 0.45) });
          onProgress?.({ chars: html.length, estimatedLines: totalLines });
          return {
            html,
            model: `${getBuilderModel()} (mock)`,
            source: 'mock',
          };
        },
        async repairGameHtml({ concept }) {
          const { html } = buildTemplateGameForConcept(concept);
          return {
            html,
            model: `${getBuilderModel()} (mock)`,
            source: 'mock',
          };
        },
      }
    : liveProviders;

  const corsOptions: CorsOptions = {
    origin(origin, callback) {
      if (isAllowedCorsOrigin(origin)) {
        callback(null, true);
      } else {
        callback(null, false);
      }
    },
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-API-Secret'],
  };

  const analyzeJsonParser = express.json({ limit: '24mb' });
  const repairJsonParser = express.json({ limit: '2mb' });
  const defaultJsonParser = express.json({ limit: '100kb' });

  app.use(cors(corsOptions));

  app.get('/api/health', (_req: Request, res: Response) => {
    const anthropicKeySet = liveProviders.isClaudeConfigured();
    const configured = mockApis || anthropicKeySet;
    const visionModel = providers.getVisionModel();
    const builderModel = providers.getBuilderModel ? providers.getBuilderModel() : visionModel;
    const mutationModel = providers.getMutationModel();
    const payload: HealthResponse = {
      status: 'ok',
      anthropicKeySet,
      claudeConfigured: configured,
      mockApis,
      visionModel,
      builderModel,
      mutationModel,
      models: {
        vision: { id: visionModel, configured },
        builder: { id: builderModel, configured },
        mutation: { id: mutationModel, configured },
      },
    };
    res.json(payload);
  });

  app.post(
    '/api/analyze-scene',
    ...analyzeGuard,
    analyzeJsonParser,
    async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return sendApiError(res, 400, 'INVALID_BODY', 'Request body must be a JSON object.');
    }

    const parsed = parseAnalyzeImageInput(body);
    if (!parsed.ok) {
      return sendApiError(res, parsed.status, parsed.code, parsed.error);
    }

    const sceneHint =
      typeof body.sceneHint === 'string' ? body.sceneHint.trim().slice(0, 200) : undefined;
    const strokes = body.strokes !== undefined ? sanitizeStrokes(body.strokes) : undefined;
    const captureMode: CaptureMode | undefined =
      typeof body.captureMode === 'string' &&
      (CAPTURE_MODES as readonly string[]).includes(body.captureMode)
        ? (body.captureMode as CaptureMode)
        : strokes && strokes.length > 0
          ? 'doodle'
          : undefined;

    const startedAt = performance.now();
    try {
      let imageBase64 = parsed.data.imageBase64;
      let mimeType = parsed.data.mimeType;

      if (mockApis) {
        // Skip sharp CPU work in MOCK_APIS mode while still guarding against oversized payloads
        if (estimateDecodedBase64Bytes(imageBase64) > CLAUDE_MAX_IMAGE_BYTES) {
          throw new ImageTooLargeError(
            "Image exceeds Anthropic's 5MB per-image size limit.",
          );
        }
      } else {
        const prepared = await prepareImageForClaude(imageBase64, mimeType);
        imageBase64 = prepared.imageBase64;
        mimeType = prepared.mimeType;
        if (prepared.resized) {
          console.log(
            `[POST /api/analyze-scene] Auto-downscaled image ${(prepared.originalBytes / (1024 * 1024)).toFixed(2)}MB -> ${(prepared.finalBytes / (1024 * 1024)).toFixed(2)}MB (${prepared.width ?? '?'}x${prepared.height ?? '?'}, ${prepared.mimeType})`,
          );
        }
      }

      const { raw, model, source } = await providers.analyzeScene({
        imageBase64,
        mimeType,
        sceneHint,
        ...(strokes && strokes.length > 0 ? { strokes } : {}),
        ...(captureMode ? { captureMode } : {}),
      });
      const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
      const blueprint = enforceLevelGuardrails(raw, latencyMs, source, model, {
        strokes,
        captureMode,
      });
      return res.json(blueprint);
    } catch (error) {
      if (error instanceof ImageTooLargeError) {
        return sendApiError(res, 413, error.code, error.message);
      }
      if (error instanceof InvalidImageError) {
        return sendApiError(res, 400, error.code, error.message);
      }
      return sendUpstreamError(
        res,
        'POST /api/analyze-scene',
        'CLAUDE_VISION_FAILED',
        providers.getVisionModel(),
        'vision',
        error,
      );
    }
  });

  app.post(
    '/api/mutate-rules',
    ...mutateGuard,
    defaultJsonParser,
    async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return sendApiError(res, 400, 'INVALID_BODY', 'Request body must be a JSON object.');
    }

    if (typeof body.phrase !== 'string' || !body.phrase.trim()) {
      return sendApiError(
        res,
        400,
        'MISSING_PHRASE',
        'Field "phrase" is required and must be a non-empty string.',
      );
    }
    const phrase = body.phrase.trim();
    if (phrase.length > 400) {
      return sendApiError(
        res,
        400,
        'PHRASE_TOO_LONG',
        'Field "phrase" must be 400 characters or fewer.',
      );
    }

    const gameRules = mergeGameRulesForValidation(body.gameRules);
    if (!gameRules) {
      return sendApiError(
        res,
        400,
        'INVALID_GAME_RULES',
        'Field "gameRules" must be an object describing current physics rules.',
      );
    }

    const objects = validateCompactObjects(body.objects);
    if (!objects) {
      return sendApiError(
        res,
        400,
        'INVALID_OBJECTS',
        'Field "objects" must be an array of { id, realLabel, gameRole } entries.',
      );
    }

    const startedAt = performance.now();
    try {
      const { raw, model, source } = await providers.mutateRules({
        phrase,
        gameRules,
        objects,
      });
      const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
      const sanitized = sanitizeMutationResponse(raw, latencyMs, model, source);
      return res.json(sanitized);
    } catch (error) {
      return sendUpstreamError(
        res,
        'POST /api/mutate-rules',
        'CLAUDE_MUTATION_FAILED',
        providers.getMutationModel(),
        'mutation',
        error,
      );
    }
  });

  app.post(
    '/api/generate-game',
    ...analyzeGuard,
    analyzeJsonParser,
    async (req: Request, res: Response) => {
      const body = req.body as Record<string, unknown> | undefined;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return sendApiError(res, 400, 'INVALID_BODY', 'Request body must be a JSON object.');
      }

      const parsed = parseAnalyzeImageInput(body);
      if (!parsed.ok) {
        return sendApiError(res, parsed.status, parsed.code, parsed.error);
      }

      const filters = sanitizeGameFilters(body.filters);
      const sceneHint =
        typeof body.sceneHint === 'string' ? body.sceneHint.trim().slice(0, 200) : undefined;

      // Pre-validate / downscale image BEFORE opening SSE headers so 400/413 errors stay JSON
      let imageBase64 = parsed.data.imageBase64;
      let mimeType = parsed.data.mimeType;
      try {
        if (mockApis) {
          if (estimateDecodedBase64Bytes(imageBase64) > CLAUDE_MAX_IMAGE_BYTES) {
            throw new ImageTooLargeError("Image exceeds Anthropic's 5MB per-image size limit.");
          }
        } else {
          const prepared = await prepareImageForClaude(imageBase64, mimeType);
          imageBase64 = prepared.imageBase64;
          mimeType = prepared.mimeType;
        }
      } catch (error) {
        if (error instanceof ImageTooLargeError) {
          return sendApiError(res, 413, error.code, error.message);
        }
        if (error instanceof InvalidImageError) {
          return sendApiError(res, 400, error.code, error.message);
        }
        return sendApiError(res, 400, 'INVALID_IMAGE_DATA', 'Unable to decode uploaded image.');
      }

      if (!mockApis && !providers.isClaudeConfigured()) {
        return sendApiError(
          res,
          503,
          'MISSING_ANTHROPIC_KEY',
          'Server is missing ANTHROPIC_API_KEY configuration. Add ANTHROPIC_API_KEY to .env or enable MOCK_APIS=1.',
          { model: providers.getVisionModel() },
        );
      }

      // Open Server-Sent Events stream
      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      let closed = false;
      res.on('close', () => {
        closed = true;
      });

      const writeEvent = (event: GenerateGameStreamEvent) => {
        if (closed || res.writableEnded) return;
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      };

      const totalStart = performance.now();
      const directorModelId = providers.getVisionModel();
      const builderModelId = providers.getBuilderModel ? providers.getBuilderModel() : directorModelId;

      // Stage 1: Game Director
      let concept: ReturnType<typeof validateAndSanitizeGameConcept>;
      let directedModel = directorModelId;
      try {
        writeEvent({
          type: 'status',
          stage: 'director',
          message: 'Claude Game Director is studying your image…',
          progress: 12,
        });

        const directorStart = performance.now();
        if (!providers.directGameConcept) {
          throw new Error('Game Director provider is not configured.');
        }
        const directed = await providers.directGameConcept({
          imageBase64,
          mimeType,
          filters,
          sceneHint,
        });
        concept = validateAndSanitizeGameConcept(directed.raw, filters);
        directedModel = directed.model;
        const directorLatencyMs = Math.max(1, Math.round(performance.now() - directorStart));

        writeEvent({
          type: 'concept',
          concept,
          model: directed.model,
          source: directed.source,
          latencyMs: directorLatencyMs,
        });
      } catch (error) {
        const err = (error && typeof error === 'object' ? error : {}) as UpstreamErrorMeta;
        const cleanMsg = extractCleanUpstreamMessage(err);
        const upstreamStatus = typeof err.status === 'number' ? err.status : undefined;
        console.error(
          `[POST /api/generate-game] Stage 1 Game Director error (model=${directorModelId}, status=${upstreamStatus ?? 'n/a'}): ${cleanMsg}`,
        );
        writeEvent({
          type: 'error',
          code: err.code === 'MISSING_ANTHROPIC_KEY' ? 'MISSING_ANTHROPIC_KEY' : 'CLAUDE_DIRECTOR_FAILED',
          error:
            err.code === 'MISSING_ANTHROPIC_KEY'
              ? 'Server is missing ANTHROPIC_API_KEY configuration. Add ANTHROPIC_API_KEY to .env or enable MOCK_APIS=1.'
              : upstreamStatus === 401
                ? 'Anthropic API key is invalid or unauthorized (upstream 401). Check ANTHROPIC_API_KEY in .env.'
                : upstreamStatus === 429
                  ? 'Anthropic API rate limit exceeded (upstream 429). Please wait a moment and try again.'
                  : `Game Director failed for model "${directorModelId}". ${cleanMsg.slice(0, 180)}`,
          ...(upstreamStatus !== undefined ? { upstreamStatus } : {}),
          model: directorModelId,
        });
        if (!res.writableEnded) res.end();
        return undefined;
      }

      // Stage 2: Game Builder (with guarded template fallback)
      writeEvent({
        type: 'status',
        stage: 'builder',
        message: `Building "${concept.title}" (${concept.genre.replace(/_/g, ' ')})…`,
        progress: 35,
      });

      let finalHtml = '';
      let finalSource: 'claude' | 'template' | 'mock' = mockApis ? 'mock' : 'claude';
      let fallbackUsed = false;
      let templateId: ReturnType<typeof buildTemplateGameForConcept>['templateId'] | undefined;
      let usedBuilderModel = builderModelId;

      try {
        if (!providers.buildGameHtml) {
          throw new Error('Game Builder provider is not configured.');
        }
        const built = await providers.buildGameHtml({
          concept,
          filters,
          onProgress: ({ chars, estimatedLines }) => {
            const pct = Math.min(92, 38 + Math.round((chars / 22_000) * 54));
            writeEvent({
              type: 'progress',
              stage: 'builder',
              chars,
              estimatedLines,
              message: `Coding game engine… ~${estimatedLines} lines (${Math.max(1, Math.round(chars / 1024))} KB)`,
              progress: pct,
            });
          },
        });
        usedBuilderModel = built.model;
        finalHtml = assertSafeGameHtml(built.html);
        finalSource = built.source;
      } catch (buildErr) {
        const cleanMsg = extractCleanUpstreamMessage(
          (buildErr && typeof buildErr === 'object' ? buildErr : {}) as UpstreamErrorMeta,
        );
        console.warn(
          `[POST /api/generate-game] Stage 2 builder failed or returned unsafe HTML; falling back to template (${concept.genre}): ${cleanMsg}`,
        );
        try {
          const fallback = buildFallbackTemplate(concept);
          finalHtml = assertSafeGameHtml(fallback.html);
          finalSource = 'template';
          fallbackUsed = true;
          templateId = fallback.templateId;
        } catch (fallbackErr) {
          const fallbackMsg = extractCleanUpstreamMessage(
            (fallbackErr && typeof fallbackErr === 'object' ? fallbackErr : {}) as UpstreamErrorMeta,
          );
          console.error(
            `[POST /api/generate-game] Stage 2 builder AND template fallback failed (model=${usedBuilderModel}): ${fallbackMsg}`,
          );
          writeEvent({
            type: 'error',
            code: 'CLAUDE_BUILDER_FAILED',
            error: `Game Builder failed and template fallback could not be validated. ${fallbackMsg.slice(0, 180)}`,
            model: usedBuilderModel,
            concept,
          });
          if (!res.writableEnded) res.end();
          return undefined;
        }
      }

      writeEvent({
        type: 'status',
        stage: 'sanitizing',
        message: 'Verifying sandbox safety & launching game…',
        progress: 96,
      });

      const totalLatencyMs = Math.max(1, Math.round(performance.now() - totalStart));
      writeEvent({
        type: 'complete',
        concept,
        html: finalHtml,
        source: finalSource,
        fallbackUsed,
        directorModel: directedModel,
        builderModel: usedBuilderModel,
        totalLatencyMs,
        ...(templateId ? { templateId } : {}),
      });
      if (!res.writableEnded) res.end();
      return undefined;
    },
  );

  app.post(
    '/api/repair-game',
    ...analyzeGuard,
    repairJsonParser,
    async (req: Request, res: Response) => {
      const body = req.body as Record<string, unknown> | undefined;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return sendApiError(res, 400, 'INVALID_BODY', 'Request body must be a JSON object.');
      }

      if (typeof body.html !== 'string' || !body.html.trim()) {
        return sendApiError(
          res,
          400,
          'MISSING_HTML',
          'Field "html" is required and must be a non-empty string.',
        );
      }

      if (typeof body.error !== 'string' || !body.error.trim()) {
        return sendApiError(
          res,
          400,
          'MISSING_ERROR',
          'Field "error" is required and must describe the boot or runtime error.',
        );
      }

      const filters = sanitizeGameFilters(body.filters);
      const concept = validateAndSanitizeGameConcept(body.concept, filters);
      const startedAt = performance.now();

      const sendTemplateFallback = () => {
        try {
          const fallback = buildFallbackTemplate(concept);
          const payload: RepairGameResponse = {
            html: assertSafeGameHtml(fallback.html),
            source: 'template',
            latencyMs: Math.max(1, Math.round(performance.now() - startedAt)),
            fallbackUsed: true,
            templateId: fallback.templateId,
          };
          return res.json(payload);
        } catch (fallbackErr) {
          const fallbackMsg = extractCleanUpstreamMessage(
            (fallbackErr && typeof fallbackErr === 'object' ? fallbackErr : {}) as UpstreamErrorMeta,
          );
          console.error(
            `[POST /api/repair-game] Template fallback failed (${concept.genre}): ${fallbackMsg}`,
          );
          return sendApiError(
            res,
            500,
            'REPAIR_FALLBACK_FAILED',
            `Game repair and built-in template fallback both failed. ${fallbackMsg.slice(0, 180)}`,
          );
        }
      };

      if (body.forceTemplate === true) {
        return sendTemplateFallback();
      }

      try {
        if (!providers.repairGameHtml) {
          throw new Error('Repair provider not configured.');
        }
        const repaired = await providers.repairGameHtml({
          html: body.html,
          error: body.error,
          concept,
          filters,
        });
        const safeHtml = assertSafeGameHtml(repaired.html);
        const payload: RepairGameResponse = {
          html: safeHtml,
          model: repaired.model,
          source: repaired.source,
          latencyMs: Math.max(1, Math.round(performance.now() - startedAt)),
          fallbackUsed: false,
        };
        return res.json(payload);
      } catch (err) {
        const cleanMsg = extractCleanUpstreamMessage(
          (err && typeof err === 'object' ? err : {}) as UpstreamErrorMeta,
        );
        console.warn(
          `[POST /api/repair-game] Repair pass failed; falling back to template (${concept.genre}): ${cleanMsg}`,
        );
        return sendTemplateFallback();
      }
    },
  );

  if (options.serveStatic ?? process.env.NODE_ENV === 'production') {
    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    const distDir = path.resolve(__dirname, '../web/dist');
    app.use(express.static(distDir));
    app.get(/^\/(?!api\/).*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Handle malformed JSON bodies cleanly as typed JSON
  app.use((err: Error & { type?: string; status?: number }, _req: Request, res: Response, _next: NextFunction) => {
    if (err.type === 'entity.parse.failed' || err.status === 400) {
      return sendApiError(res, 400, 'INVALID_JSON', 'Request body contains malformed JSON.');
    }
    if (err.type === 'entity.too.large' || err.status === 413) {
      return sendApiError(res, 413, 'PAYLOAD_TOO_LARGE', 'Request payload is too large.');
    }
    return sendApiError(res, 500, 'INTERNAL_ERROR', err.message || 'Internal server error.');
  });

  return app;
}
