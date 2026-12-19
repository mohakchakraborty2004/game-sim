// @vitest-environment node
import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp, isAllowedCorsOrigin, mergeGameRulesForValidation } from './app';
import {
  createLiveAiProviders,
  DEFAULT_CLAUDE_MUTATION_MODEL,
  DEFAULT_CLAUDE_VISION_MODEL,
  extractStructuredClaudePayload,
} from './aiClients';
import { DEFAULT_GAME_RULES } from '../shared/types';
import { boxesOverlap, enforceLevelGuardrails, sanitizeMutationResponse } from '../shared/guardrails';

const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const SAMPLE_PNG_DATA_URL = `data:image/png;base64,${SAMPLE_PNG_BASE64}`;

const SAMPLE_OBJECTS = [
  { id: 'desk_keyboard', realLabel: 'Mechanical Keyboard', gameRole: 'platform' as const },
  { id: 'desk_mug', realLabel: 'Coffee Mug', gameRole: 'trampoline' as const },
  { id: 'desk_books', realLabel: 'Book Stack', gameRole: 'platform' as const },
];

describe('Claude AI provider helpers & CORS policy', () => {
  it('reads CLAUDE_VISION_MODEL and CLAUDE_MUTATION_MODEL from env with defaults', () => {
    const defaults = createLiveAiProviders({});
    expect(defaults.getVisionModel()).toBe(DEFAULT_CLAUDE_VISION_MODEL);
    expect(defaults.getMutationModel()).toBe(DEFAULT_CLAUDE_MUTATION_MODEL);
    expect(defaults.isClaudeConfigured()).toBe(false);

    const custom = createLiveAiProviders({
      ANTHROPIC_API_KEY: 'sk-ant-test',
      CLAUDE_VISION_MODEL: 'claude-sonnet-custom',
      CLAUDE_MUTATION_MODEL: 'claude-haiku-custom',
    });
    expect(custom.isClaudeConfigured()).toBe(true);
    expect(custom.getVisionModel()).toBe('claude-sonnet-custom');
    expect(custom.getMutationModel()).toBe('claude-haiku-custom');
  });

  it('allows CORS for localhost, LAN IPs, Expo origins, and native requests while blocking external hosts', () => {
    expect(isAllowedCorsOrigin(undefined)).toBe(true);
    expect(isAllowedCorsOrigin('http://localhost:5173')).toBe(true);
    expect(isAllowedCorsOrigin('http://127.0.0.1:8081')).toBe(true);
    expect(isAllowedCorsOrigin('http://192.168.1.42:8081')).toBe(true);
    expect(isAllowedCorsOrigin('http://10.0.0.15:19006')).toBe(true);
    expect(isAllowedCorsOrigin('http://172.20.10.3:8081')).toBe(true);
    expect(isAllowedCorsOrigin('exp://192.168.1.42:8081')).toBe(true);
    expect(isAllowedCorsOrigin('http://macbook.local:5173')).toBe(true);
    expect(isAllowedCorsOrigin('https://evil.example.com')).toBe(false);
  });

  it('extracts structured payload from tool_use blocks and falls back to fenced JSON text', () => {
    const toolMsg = {
      content: [
        {
          type: 'tool_use',
          id: 'toolu_1',
          name: 'emit_rule_mutation',
          input: { ignored: false, rulesPatch: { floorIsLava: true }, announcerLine: 'LAVA!' },
        },
      ],
    } as unknown as Anthropic.Message;

    expect(extractStructuredClaudePayload(toolMsg, 'emit_rule_mutation')).toEqual({
      ignored: false,
      rulesPatch: { floorIsLava: true },
      announcerLine: 'LAVA!',
    });

    const fencedTextMsg = {
      content: [
        {
          type: 'text',
          text: '```json\n{"ignored": true}\n```',
        },
      ],
    } as unknown as Anthropic.Message;

    expect(extractStructuredClaudePayload(fencedTextMsg, 'emit_rule_mutation')).toEqual({
      ignored: true,
    });
  });

  it('safely guards malformed payloads from tool_use/text fallbacks via guardrails and sanitization', () => {
    const unexpectedToolMsg = {
      content: [
        {
          type: 'tool_use',
          id: 'toolu_wrong',
          name: 'some_other_tool',
          input: { garbage: true, objects: 'not-an-array' },
        },
      ],
    } as unknown as Anthropic.Message;

    const extracted = extractStructuredClaudePayload(unexpectedToolMsg, 'emit_level_blueprint');
    // enforceLevelGuardrails still produces a valid playable blueprint
    const blueprint = enforceLevelGuardrails(extracted, 120, 'claude');
    expect(blueprint.objects.length).toBeGreaterThanOrEqual(5);
    expect(blueprint.spawn.x).toBeGreaterThanOrEqual(0);
    expect(blueprint.goal.x).toBeGreaterThanOrEqual(0);

    // sanitizeMutationResponse degrades unexpected shapes safely to ignored: true
    const mutation = sanitizeMutationResponse(extracted, 90, 'claude-haiku-5-5');
    expect(mutation.ignored).toBe(true);

    // Non-JSON free text throws cleanly so the route returns a sanitized 502
    const badTextMsg = {
      content: [{ type: 'text', text: 'Sorry, I cannot help with that.' }],
    } as unknown as Anthropic.Message;
    expect(() => extractStructuredClaudePayload(badTextMsg, 'emit_rule_mutation')).toThrow();
  });

  it('mergeGameRulesForValidation rejects non-finite numbers and clamps out-of-range values', () => {
    const merged = mergeGameRulesForValidation({
      gravity: Number.NaN,
      jumpForce: Number.POSITIVE_INFINITY,
      moveSpeed: 99999,
      friction: -5,
      maxJumps: 0,
      timeScale: Number.NEGATIVE_INFINITY,
    });

    expect(merged).toEqual({
      ...DEFAULT_GAME_RULES,
      moveSpeed: 820,
      friction: 0.45,
      maxJumps: 1,
    });
  });
});

describe('Express Shared API routes (Claude API)', () => {
  const app = createApp({ mockApis: true, serveStatic: false });

  it('GET /api/health returns typed Claude status & models JSON with LAN CORS headers', async () => {
    const res = await request(app)
      .get('/api/health')
      .set('Origin', 'http://192.168.1.25:8081')
      .expect(200);

    expect(res.headers['access-control-allow-origin']).toBe('http://192.168.1.25:8081');
    expect(res.body.status).toBe('ok');
    expect(res.body.claudeConfigured).toBe(true);
    expect(res.body.mockApis).toBe(true);
    expect(res.body.visionModel).toBe(DEFAULT_CLAUDE_VISION_MODEL);
    expect(res.body.mutationModel).toBe(DEFAULT_CLAUDE_MUTATION_MODEL);
    expect(res.body.models).toEqual({
      vision: { id: DEFAULT_CLAUDE_VISION_MODEL, configured: true },
      mutation: { id: DEFAULT_CLAUDE_MUTATION_MODEL, configured: true },
    });
  });

  describe('POST /api/analyze-scene', () => {
    it('rejects missing or invalid image payload with 400 typed JSON', async () => {
      const r1 = await request(app).post('/api/analyze-scene').send({}).expect(400);
      expect(r1.body.code).toBe('MISSING_IMAGE');

      const r2 = await request(app)
        .post('/api/analyze-scene')
        .send({ image: 'https://example.com/not-base64.png' })
        .expect(400);
      expect(r2.body.code).toBe('INVALID_IMAGE_FORMAT');

      const r3 = await request(app)
        .post('/api/analyze-scene')
        .send({ image: { mediaType: 'application/pdf', base64: SAMPLE_PNG_BASE64 } })
        .expect(400);
      expect(r3.body.code).toBe('UNSUPPORTED_MEDIA_TYPE');
    });

    it('accepts { image: dataURL } and returns guarded LevelBlueprint with latencyMs', async () => {
      const res = await request(app)
        .post('/api/analyze-scene')
        .send({ image: SAMPLE_PNG_DATA_URL, sceneHint: 'Desk photo' })
        .expect(200);

      expect(typeof res.body.themeName).toBe('string');
      expect(typeof res.body.latencyMs).toBe('number');
      expect(res.body.model).toContain(DEFAULT_CLAUDE_VISION_MODEL);
      expect(res.body.spawn).toMatchObject({ x: expect.any(Number), y: expect.any(Number) });
      expect(res.body.goal).toMatchObject({
        x: expect.any(Number),
        y: expect.any(Number),
        label: expect.any(String),
      });
      expect(res.body.objects.length).toBeGreaterThanOrEqual(5);

      for (let i = 0; i < res.body.objects.length; i++) {
        for (let j = i + 1; j < res.body.objects.length; j++) {
          expect(boxesOverlap(res.body.objects[i], res.body.objects[j], 0)).toBe(false);
        }
      }
    });

    it('accepts { image: { mediaType, base64 } } format for mobile/Expo clients', async () => {
      const res = await request(app)
        .post('/api/analyze-scene')
        .send({
          image: { mediaType: 'image/png', base64: SAMPLE_PNG_BASE64 },
          sceneHint: 'Hand-drawn doodle',
        })
        .expect(200);

      expect(res.body.themeName).toBe('Sketchbook Arcade');
      expect(res.body.objects.length).toBeGreaterThanOrEqual(5);
      expect(typeof res.body.latencyMs).toBe('number');
    });

    it('returns 503 when ANTHROPIC_API_KEY is missing and MOCK_APIS is off', async () => {
      const noKeyApp = createApp({
        mockApis: false,
        serveStatic: false,
        providers: createLiveAiProviders({}),
      });

      const r1 = await request(noKeyApp)
        .post('/api/analyze-scene')
        .send({ image: SAMPLE_PNG_DATA_URL })
        .expect(503);
      expect(r1.body.code).toBe('MISSING_ANTHROPIC_KEY');

      const r2 = await request(noKeyApp)
        .post('/api/mutate-rules')
        .send({ phrase: 'zero gravity', gameRules: DEFAULT_GAME_RULES, objects: SAMPLE_OBJECTS })
        .expect(503);
      expect(r2.body.code).toBe('MISSING_ANTHROPIC_KEY');
    });
  });

  describe('POST /api/mutate-rules', () => {
    it('validates phrase, gameRules, and objects strictly with 400 typed JSON', async () => {
      const r1 = await request(app)
        .post('/api/mutate-rules')
        .send({ phrase: '', gameRules: DEFAULT_GAME_RULES, objects: SAMPLE_OBJECTS })
        .expect(400);
      expect(r1.body.code).toBe('MISSING_PHRASE');

      const r2 = await request(app)
        .post('/api/mutate-rules')
        .send({ phrase: 'zero gravity', gameRules: null, objects: SAMPLE_OBJECTS })
        .expect(400);
      expect(r2.body.code).toBe('INVALID_GAME_RULES');

      const r3 = await request(app)
        .post('/api/mutate-rules')
        .send({
          phrase: 'zero gravity',
          gameRules: DEFAULT_GAME_RULES,
          objects: [{ id: 'x', realLabel: 'Bad', gameRole: 'not_a_role' }],
        })
        .expect(400);
      expect(r3.body.code).toBe('INVALID_OBJECTS');
    });

    it('ignores casual filler speech like "whoa nice" and "oh no"', async () => {
      for (const filler of ['whoa nice', 'oh no', 'haha', 'wait a second']) {
        const res = await request(app)
          .post('/api/mutate-rules')
          .send({
            phrase: filler,
            gameRules: DEFAULT_GAME_RULES,
            objects: SAMPLE_OBJECTS,
          })
          .expect(200);

        expect(res.body.ignored).toBe(true);
        expect(typeof res.body.latencyMs).toBe('number');
      }
    });

    it('handles chained live mutations including targeted object mutation and reset', async () => {
      const m1 = await request(app)
        .post('/api/mutate-rules')
        .send({
          phrase: 'zero gravity!',
          gameRules: DEFAULT_GAME_RULES,
          objects: SAMPLE_OBJECTS,
        })
        .expect(200);
      expect(m1.body.ignored).toBe(false);
      expect(m1.body.model).toContain(DEFAULT_CLAUDE_MUTATION_MODEL);
      expect(m1.body.rulesPatch.gravity).toBeLessThan(400);
      expect(m1.body.rulesPatch.lowGravityFloat).toBe(true);

      const m2 = await request(app)
        .post('/api/mutate-rules')
        .send({
          phrase: 'turn the mug into a laser turret!',
          gameRules: { ...DEFAULT_GAME_RULES, ...m1.body.rulesPatch },
          objects: SAMPLE_OBJECTS,
        })
        .expect(200);
      expect(m2.body.ignored).toBe(false);
      expect(m2.body.objectMutations).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'desk_mug', shootsLasers: true }),
        ]),
      );

      const m3 = await request(app)
        .post('/api/mutate-rules')
        .send({
          phrase: 'floor is lava and spawn a chaser!',
          gameRules: DEFAULT_GAME_RULES,
          objects: SAMPLE_OBJECTS,
        })
        .expect(200);
      expect(m3.body.ignored).toBe(false);
      expect(m3.body.rulesPatch.floorIsLava).toBe(true);
      expect(m3.body.spawnEnemies?.[0]?.type).toBe('chaser');

      const m4 = await request(app)
        .post('/api/mutate-rules')
        .send({
          phrase: 'reset rules',
          gameRules: DEFAULT_GAME_RULES,
          objects: SAMPLE_OBJECTS,
        })
        .expect(200);
      expect(m4.body.ignored).toBe(false);
      expect(m4.body.resetAll).toBe(true);
    });
  });

  describe('Security, rate limiting, upstream error mapping, and 5MB cap', () => {
    it('enforces per-route rate limiting with 429 RATE_LIMITED', async () => {
      const limitedApp = createApp({
        mockApis: true,
        serveStatic: false,
        rateLimit: { windowMs: 60_000, analyzeMax: 2, mutateMax: 2 },
      });

      await request(limitedApp)
        .post('/api/mutate-rules')
        .send({ phrase: 'zero gravity', gameRules: DEFAULT_GAME_RULES, objects: SAMPLE_OBJECTS })
        .expect(200);
      await request(limitedApp)
        .post('/api/mutate-rules')
        .send({ phrase: 'floor is lava', gameRules: DEFAULT_GAME_RULES, objects: SAMPLE_OBJECTS })
        .expect(200);

      const blocked = await request(limitedApp)
        .post('/api/mutate-rules')
        .send({ phrase: 'reset rules', gameRules: DEFAULT_GAME_RULES, objects: SAMPLE_OBJECTS })
        .expect(429);
      expect(blocked.body.code).toBe('RATE_LIMITED');
    });

    it('enforces optional API_SHARED_SECRET via X-API-Secret or Authorization Bearer', async () => {
      const authedApp = createApp({
        mockApis: true,
        serveStatic: false,
        apiSharedSecret: 'lan-shared-secret-123',
      });

      // Health endpoint stays readable
      await request(authedApp).get('/api/health').expect(200);

      // Missing or invalid secret -> 401
      const noHeader = await request(authedApp)
        .post('/api/mutate-rules')
        .send({ phrase: 'zero gravity', gameRules: DEFAULT_GAME_RULES, objects: SAMPLE_OBJECTS })
        .expect(401);
      expect(noHeader.body.code).toBe('UNAUTHORIZED');

      await request(authedApp)
        .post('/api/analyze-scene')
        .set('X-API-Secret', 'wrong-secret')
        .send({ image: SAMPLE_PNG_DATA_URL })
        .expect(401);

      // Valid X-API-Secret header -> 200
      await request(authedApp)
        .post('/api/analyze-scene')
        .set('X-API-Secret', 'lan-shared-secret-123')
        .send({ image: SAMPLE_PNG_DATA_URL })
        .expect(200);

      // Valid Authorization: Bearer header -> 200
      await request(authedApp)
        .post('/api/mutate-rules')
        .set('Authorization', 'Bearer lan-shared-secret-123')
        .send({ phrase: 'zero gravity', gameRules: DEFAULT_GAME_RULES, objects: SAMPLE_OBJECTS })
        .expect(200);
    });

    it('maps upstream Anthropic 401/529 errors to 502/503 without leaking upstream status or secrets', async () => {
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const failingAuthApp = createApp({
        mockApis: false,
        serveStatic: false,
        providers: {
          isClaudeConfigured: () => true,
          getVisionModel: () => DEFAULT_CLAUDE_VISION_MODEL,
          getMutationModel: () => DEFAULT_CLAUDE_MUTATION_MODEL,
          analyzeScene: async () => {
            const err = new Error('401 authentication_error: invalid x-api-key sk-ant-leaked-secret');
            (err as Error & { status?: number }).status = 401;
            throw err;
          },
          mutateRules: async () => {
            const err = new Error('529 overloaded_error: Anthropic internal cluster overloaded');
            (err as Error & { status?: number }).status = 529;
            throw err;
          },
        },
      });

      const r1 = await request(failingAuthApp)
        .post('/api/analyze-scene')
        .send({ image: SAMPLE_PNG_DATA_URL })
        .expect(502);
      expect(r1.body.code).toBe('CLAUDE_VISION_FAILED');
      expect(r1.body.upstreamStatus).toBe(401);
      expect(r1.body.error).toMatch(/invalid or unauthorized/i);
      expect(r1.body.error).not.toContain('sk-ant-leaked-secret');

      const r2 = await request(failingAuthApp)
        .post('/api/mutate-rules')
        .send({ phrase: 'zero gravity', gameRules: DEFAULT_GAME_RULES, objects: SAMPLE_OBJECTS })
        .expect(503);
      expect(r2.body.code).toBe('CLAUDE_MUTATION_FAILED');
      expect(r2.body.upstreamStatus).toBe(529);
      expect(r2.body.error).not.toContain('internal cluster');

      expect(consoleErrorSpy).toHaveBeenCalledTimes(2);
      consoleErrorSpy.mockRestore();
    });

    it('rejects images larger than Anthropic 5MB decoded limit with 413 IMAGE_TOO_LARGE', async () => {
      // ~5.25MB decoded binary => ~7,000,000 base64 chars
      const oversizedBase64 = 'A'.repeat(7_000_000);
      const res = await request(app)
        .post('/api/analyze-scene')
        .send({ image: { mediaType: 'image/jpeg', base64: oversizedBase64 } })
        .expect(413);
      expect(res.body.code).toBe('IMAGE_TOO_LARGE');
    });

    it('clamps out-of-range client gameRules before passing them to the mutation provider', async () => {
      let receivedRules: typeof DEFAULT_GAME_RULES | null = null;
      const spyApp = createApp({
        mockApis: false,
        serveStatic: false,
        providers: {
          isClaudeConfigured: () => true,
          getVisionModel: () => DEFAULT_CLAUDE_VISION_MODEL,
          getMutationModel: () => DEFAULT_CLAUDE_MUTATION_MODEL,
          analyzeScene: async () => ({ raw: {}, model: DEFAULT_CLAUDE_VISION_MODEL, source: 'claude' }),
          mutateRules: async ({ gameRules }) => {
            receivedRules = gameRules;
            return {
              raw: { ignored: true },
              model: DEFAULT_CLAUDE_MUTATION_MODEL,
              source: 'claude',
            };
          },
        },
      });

      await request(spyApp)
        .post('/api/mutate-rules')
        .send({
          phrase: 'whoa nice',
          gameRules: { gravity: 999999, jumpForce: -50, moveSpeed: 10000, maxJumps: 99 },
          objects: SAMPLE_OBJECTS,
        })
        .expect(200);

      expect(receivedRules).toMatchObject({
        gravity: 3400,
        jumpForce: 280,
        moveSpeed: 820,
        maxJumps: 8,
      });
    });
  });
});
