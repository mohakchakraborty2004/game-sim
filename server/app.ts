import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors, { type CorsOptions } from 'cors';
import { rateLimit } from 'express-rate-limit';
import {
  DEFAULT_GAME_RULES,
  GAME_ROLES,
  type ApiErrorResponse,
  type CompactObjectSummary,
  type GameRole,
  type GameRules,
  type HealthResponse,
} from '../shared/types.js';
import { enforceLevelGuardrails, sanitizeMutationResponse } from '../shared/guardrails.js';
import {
  createLiveAiProviders,
  type AiProviders,
  type SupportedImageMediaType,
} from './aiClients.js';
import { buildMockMutation, buildMockSceneBlueprint } from './mockAi.js';

const DATA_URL_RE = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i;
const SUPPORTED_MEDIA_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);
const BASE64_BODY_RE = /^[A-Za-z0-9+/=\s]+$/;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // Anthropic per-image decoded limit (5MB)
const MAX_BASE64_LENGTH = Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 4; // ~6.99M base64 chars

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

function sendUpstreamError(
  res: Response,
  routeLabel: string,
  code: string,
  genericMessage: string,
  error: unknown,
) {
  const err = error as Error & { status?: number; code?: string };
  if (err?.code === 'MISSING_ANTHROPIC_KEY') {
    return sendApiError(
      res,
      503,
      'MISSING_ANTHROPIC_KEY',
      'Server is missing ANTHROPIC_API_KEY configuration.',
    );
  }

  console.error(`[${routeLabel}] Upstream Claude API error:`, {
    name: err?.name,
    status: err?.status,
    code: err?.code,
    message: err?.message,
  });

  const upstreamStatus = typeof err?.status === 'number' ? err.status : 0;
  const httpStatus =
    upstreamStatus === 429 || upstreamStatus === 503 || upstreamStatus === 529 ? 503 : 502;
  return sendApiError(res, httpStatus, code, genericMessage);
}

function sendApiError(res: Response, status: number, code: string, error: string, details?: string) {
  const payload: ApiErrorResponse = { error, code, ...(details ? { details } : {}) };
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
  if (imageBase64.length > MAX_BASE64_LENGTH || estimateDecodedBase64Bytes(imageBase64) > MAX_IMAGE_BYTES) {
    return {
      ok: false,
      status: 413,
      code: 'IMAGE_TOO_LARGE',
      error: "Image exceeds Anthropic's 5MB per-image size limit.",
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

function mergeGameRulesForValidation(raw: unknown): GameRules | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  return {
    gravity: typeof r.gravity === 'number' ? r.gravity : DEFAULT_GAME_RULES.gravity,
    jumpForce: typeof r.jumpForce === 'number' ? r.jumpForce : DEFAULT_GAME_RULES.jumpForce,
    moveSpeed: typeof r.moveSpeed === 'number' ? r.moveSpeed : DEFAULT_GAME_RULES.moveSpeed,
    friction: typeof r.friction === 'number' ? r.friction : DEFAULT_GAME_RULES.friction,
    bounciness: typeof r.bounciness === 'number' ? r.bounciness : DEFAULT_GAME_RULES.bounciness,
    maxJumps: typeof r.maxJumps === 'number' ? r.maxJumps : DEFAULT_GAME_RULES.maxJumps,
    playerScale: typeof r.playerScale === 'number' ? r.playerScale : DEFAULT_GAME_RULES.playerScale,
    timeScale: typeof r.timeScale === 'number' ? r.timeScale : DEFAULT_GAME_RULES.timeScale,
    floorIsLava: typeof r.floorIsLava === 'boolean' ? r.floorIsLava : DEFAULT_GAME_RULES.floorIsLava,
    lowGravityFloat:
      typeof r.lowGravityFloat === 'boolean' ? r.lowGravityFloat : DEFAULT_GAME_RULES.lowGravityFloat,
  };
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

  const providers: AiProviders = mockApis
    ? {
        isClaudeConfigured: () => liveProviders.isClaudeConfigured(),
        getVisionModel: () => liveProviders.getVisionModel(),
        getMutationModel: () => liveProviders.getMutationModel(),
        async analyzeScene({ sceneHint }) {
          return {
            raw: buildMockSceneBlueprint(sceneHint),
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

  app.use(cors(corsOptions));
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    const configured = mockApis || providers.isClaudeConfigured();
    const visionModel = providers.getVisionModel();
    const mutationModel = providers.getMutationModel();
    const payload: HealthResponse = {
      status: 'ok',
      claudeConfigured: configured,
      mockApis,
      visionModel,
      mutationModel,
      models: {
        vision: { id: visionModel, configured },
        mutation: { id: mutationModel, configured },
      },
    };
    res.json(payload);
  });

  app.post('/api/analyze-scene', ...analyzeGuard, async (req: Request, res: Response) => {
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

    const startedAt = performance.now();
    try {
      const { raw, model, source } = await providers.analyzeScene({
        imageBase64: parsed.data.imageBase64,
        mimeType: parsed.data.mimeType,
        sceneHint,
      });
      const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
      const blueprint = enforceLevelGuardrails(raw, latencyMs, source, model);
      return res.json(blueprint);
    } catch (error) {
      return sendUpstreamError(
        res,
        'POST /api/analyze-scene',
        'CLAUDE_VISION_FAILED',
        'Scene analysis service is temporarily unavailable. Please try again.',
        error,
      );
    }
  });

  app.post('/api/mutate-rules', ...mutateGuard, async (req: Request, res: Response) => {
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
        'Rule mutation service is temporarily unavailable. Please try again.',
        error,
      );
    }
  });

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
