import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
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
const MAX_BASE64_LENGTH = 14 * 1024 * 1024; // ~10MB binary image

export interface CreateAppOptions {
  providers?: AiProviders;
  mockMode?: boolean;
  serveStatic?: boolean;
}

function sendApiError(res: Response, status: number, code: string, error: string, details?: string) {
  const payload: ApiErrorResponse = { error, code, ...(details ? { details } : {}) };
  res.status(status).json(payload);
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

export function createApp(options: CreateAppOptions = {}) {
  const app = express();
  const mockMode = options.mockMode ?? process.env.MOCK_AI === 'true';
  const liveProviders = options.providers ?? createLiveAiProviders(process.env);

  const providers: AiProviders = mockMode
    ? {
        isClaudeConfigured: () => true,
        getVisionModel: () => `${liveProviders.getVisionModel()} (mock)`,
        getMutationModel: () => `${liveProviders.getMutationModel()} (mock)`,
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

  app.use(cors());
  app.use(express.json({ limit: '16mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    const payload: HealthResponse = {
      status: 'ok',
      claudeConfigured: providers.isClaudeConfigured(),
      visionModel: providers.getVisionModel(),
      mutationModel: providers.getMutationModel(),
      mockMode,
    };
    res.json(payload);
  });

  app.post('/api/analyze-scene', async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return sendApiError(res, 400, 'INVALID_BODY', 'Request body must be a JSON object.');
    }

    const imageDataUrl = body.imageDataUrl;
    if (typeof imageDataUrl !== 'string' || !imageDataUrl.trim()) {
      return sendApiError(
        res,
        400,
        'MISSING_IMAGE',
        'Field "imageDataUrl" is required and must be a base64 image data URL.',
      );
    }

    const match = imageDataUrl.trim().match(DATA_URL_RE);
    if (!match) {
      return sendApiError(
        res,
        400,
        'INVALID_IMAGE_FORMAT',
        'Field "imageDataUrl" must be a valid base64 data URL (png, jpeg, webp, or gif).',
      );
    }

    const rawMime = match[1].toLowerCase();
    const mimeType: SupportedImageMediaType =
      rawMime === 'image/jpg' ? 'image/jpeg' : (rawMime as SupportedImageMediaType);
    const imageBase64 = match[2].replace(/\s+/g, '');
    if (imageBase64.length < 16) {
      return sendApiError(res, 400, 'EMPTY_IMAGE', 'Image payload is too small or empty.');
    }
    if (imageBase64.length > MAX_BASE64_LENGTH) {
      return sendApiError(res, 413, 'IMAGE_TOO_LARGE', 'Image exceeds maximum allowed size (10MB).');
    }

    const sceneHint =
      typeof body.sceneHint === 'string' ? body.sceneHint.trim().slice(0, 200) : undefined;

    const startedAt = performance.now();
    try {
      const { raw, model, source } = await providers.analyzeScene({
        imageBase64,
        mimeType,
        sceneHint,
      });
      const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
      const blueprint = enforceLevelGuardrails(raw, latencyMs, source, model);
      return res.json(blueprint);
    } catch (error) {
      const err = error as Error & { status?: number; code?: string };
      const status = typeof err.status === 'number' ? err.status : 502;
      const code = err.code || 'CLAUDE_VISION_FAILED';
      return sendApiError(
        res,
        status,
        code,
        err.message || 'Failed to analyze scene with Claude Vision.',
      );
    }
  });

  app.post('/api/mutate-rules', async (req: Request, res: Response) => {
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
      const err = error as Error & { status?: number; code?: string };
      const status = typeof err.status === 'number' ? err.status : 502;
      const code = err.code || 'CLAUDE_MUTATION_FAILED';
      return sendApiError(
        res,
        status,
        code,
        err.message || 'Failed to mutate rules with Claude.',
      );
    }
  });

  if (options.serveStatic ?? process.env.NODE_ENV === 'production') {
    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    const distDir = path.resolve(__dirname, '../dist');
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
