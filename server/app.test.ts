// @vitest-environment node
import type Anthropic from '@anthropic-ai/sdk';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp, isAllowedCorsOrigin, mergeGameRulesForValidation } from './app';
import {
  createLiveAiProviders,
  DEFAULT_CLAUDE_MUTATION_MODEL,
  DEFAULT_CLAUDE_VISION_MODEL,
  extractStructuredClaudePayload,
  generateHtmlDocument,
} from './aiClients';
import { CLAUDE_MAX_IMAGE_BYTES, CLAUDE_MAX_LONG_EDGE, prepareImageForClaude } from './imageOptimize';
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

  it('sends tool_choice: auto (never forced tool/any) and retries plain JSON if a model rejects tool_choice', async () => {
    const createMock = vi.fn().mockResolvedValueOnce({
      content: [
        {
          type: 'tool_use',
          id: 'toolu_opus',
          name: 'emit_level_blueprint',
          input: { themeName: 'Opus Desk', objects: [] },
        },
      ],
    });

    const providers = createLiveAiProviders(
      { ANTHROPIC_API_KEY: 'sk-ant-test', CLAUDE_VISION_MODEL: 'claude-opus-5-5' },
      () => ({ messages: { create: createMock } }) as unknown as Anthropic,
    );

    const res1 = await providers.analyzeScene({
      imageBase64: SAMPLE_PNG_BASE64,
      mimeType: 'image/png',
    });
    expect(res1.model).toBe('claude-opus-5-5');
    expect(createMock).toHaveBeenCalledTimes(1);
    const firstParams = createMock.mock.calls[0][0];
    expect(firstParams.tool_choice).toEqual({ type: 'auto' });
    expect(firstParams.temperature).toBeUndefined();

    // Now test automatic plain-JSON retry if a model rejects tool_choice with 400
    const retryCreateMock = vi
      .fn()
      .mockRejectedValueOnce(
        Object.assign(
          new Error('400 invalid_request_error: tool_choice is not supported for this model'),
          { status: 400 },
        ),
      )
      .mockResolvedValueOnce({
        content: [
          {
            type: 'text',
            text: '```json\n{"ignored": false, "rulesPatch": {"floorIsLava": true}, "announcerLine": "LAVA!"}\n```',
          },
        ],
      });

    const retryProviders = createLiveAiProviders(
      { ANTHROPIC_API_KEY: 'sk-ant-test', CLAUDE_MUTATION_MODEL: 'claude-opus-5-5' },
      () => ({ messages: { create: retryCreateMock } }) as unknown as Anthropic,
    );

    const res2 = await retryProviders.mutateRules({
      phrase: 'floor is lava!',
      gameRules: DEFAULT_GAME_RULES,
      objects: SAMPLE_OBJECTS,
    });
    expect(retryCreateMock).toHaveBeenCalledTimes(2);
    expect(retryCreateMock.mock.calls[1][0].tool_choice).toBeUndefined();
    expect(retryCreateMock.mock.calls[1][0].tools).toBeUndefined();
    expect(res2.raw).toEqual({
      ignored: false,
      rulesPatch: { floorIsLava: true },
      announcerLine: 'LAVA!',
    });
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
    expect(typeof res.body.anthropicKeySet).toBe('boolean');
    expect(res.body.claudeConfigured).toBe(true);
    expect(res.body.mockApis).toBe(true);
    expect(res.body.visionModel).toBe(DEFAULT_CLAUDE_VISION_MODEL);
    expect(res.body.builderModel).toBe(DEFAULT_CLAUDE_VISION_MODEL);
    expect(res.body.mutationModel).toBe(DEFAULT_CLAUDE_MUTATION_MODEL);
    expect(res.body.models).toEqual({
      vision: { id: DEFAULT_CLAUDE_VISION_MODEL, configured: true },
      builder: { id: DEFAULT_CLAUDE_VISION_MODEL, configured: true },
      mutation: { id: DEFAULT_CLAUDE_MUTATION_MODEL, configured: true },
    });
  });

  it('GET /api/health accurately reports anthropicKeySet=false when key is missing even under mockApis', async () => {
    const mockNoKeyApp = createApp({
      mockApis: true,
      serveStatic: false,
      providers: createLiveAiProviders({}),
    });
    const res = await request(mockNoKeyApp).get('/api/health').expect(200);
    expect(res.body.anthropicKeySet).toBe(false);
    expect(res.body.mockApis).toBe(true);
    expect(res.body.visionModel).toBe(DEFAULT_CLAUDE_VISION_MODEL);
    expect(res.body.mutationModel).toBe(DEFAULT_CLAUDE_MUTATION_MODEL);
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

    it('accepts doodle strokes in POST /api/analyze-scene and returns stroke-backed surfaces without generic floating ledges', async () => {
      const truckStrokes = [
        {
          id: 'road',
          color: '#22d3ee',
          width: 0.026,
          role: 'platform',
          points: [
            { x: 0.1, y: 0.84 },
            { x: 0.88, y: 0.84 },
          ],
        },
        {
          id: 'cab_roof',
          color: '#22d3ee',
          width: 0.026,
          role: 'platform',
          points: [
            { x: 0.2, y: 0.68 },
            { x: 0.48, y: 0.68 },
            { x: 0.58, y: 0.42 },
            { x: 0.78, y: 0.42 },
          ],
        },
        {
          id: 'wheel_1',
          color: '#34d399',
          width: 0.022,
          role: 'trampoline',
          points: [
            { x: 0.24, y: 0.8 },
            { x: 0.28, y: 0.74 },
            { x: 0.34, y: 0.74 },
            { x: 0.38, y: 0.8 },
            { x: 0.34, y: 0.84 },
            { x: 0.28, y: 0.84 },
            { x: 0.24, y: 0.8 },
          ],
        },
      ];

      const res = await request(app)
        .post('/api/analyze-scene')
        .send({
          image: SAMPLE_PNG_DATA_URL,
          sceneHint: 'Hand-drawn truck doodle',
          captureMode: 'doodle',
          strokes: truckStrokes,
        })
        .expect(200);

      expect(res.body.geometryMode).toBe('doodle');
      expect(res.body.subject).toBeTruthy();
      expect(res.body.strokes).toHaveLength(3);
      expect(res.body.surfaces.length).toBeGreaterThanOrEqual(5);
      const labels = res.body.objects.map((o: { realLabel: string }) => o.realLabel);
      expect(labels).not.toContain('Launch Ledge');
      expect(labels).not.toContain('Mid Bridge');
      expect(labels).not.toContain('Goal Ledge');
      // Spawn should be on the left side, goal near the high cab roof
      expect(res.body.spawn.x).toBeLessThan(0.3);
      expect(res.body.goal.y).toBeLessThan(0.45);
    });

    it('includes stroke geometry summary and subject/anchoredPart tool schema in Claude Vision calls', async () => {
      const createMock = vi.fn().mockResolvedValueOnce({
        content: [
          {
            type: 'tool_use',
            id: 'toolu_truck',
            name: 'emit_level_blueprint',
            input: {
              subject: 'a pickup truck',
              themeName: 'Turbo Truck Run',
              palette: { accent: '#22d3ee', glow: '#c084fc', backgroundTint: 'rgba(10,14,30,0.4)' },
              spawn: { x: 0.14, y: 0.74 },
              goal: { x: 0.7, y: 0.34, label: 'Cab Roof Beacon' },
              objects: [
                {
                  id: 'wheel',
                  realLabel: 'Front Wheel',
                  gameRole: 'trampoline',
                  gameTagline: 'Front Wheel → Turbo Tire',
                  anchoredPart: 'front wheel',
                  x: 0.24,
                  y: 0.74,
                  w: 0.12,
                  h: 0.09,
                  color: '#34d399',
                },
              ],
            },
          },
        ],
      });

      const providers = createLiveAiProviders(
        { ANTHROPIC_API_KEY: 'sk-ant-test' },
        () => ({ messages: { create: createMock } }) as unknown as Anthropic,
      );

      await providers.analyzeScene({
        imageBase64: SAMPLE_PNG_BASE64,
        mimeType: 'image/png',
        captureMode: 'doodle',
        strokes: [
          {
            id: 's1',
            color: '#22d3ee',
            width: 0.025,
            role: 'platform',
            points: [
              { x: 0.12, y: 0.8 },
              { x: 0.72, y: 0.4 },
            ],
          },
        ],
      });

      const call = createMock.mock.calls[0][0];
      expect(call.system).toContain('IDENTIFY THE SUBJECT FIRST');
      expect(call.system).toContain('DO NOT invent generic floating platforms');
      expect(call.tools[0].input_schema.properties.subject).toBeDefined();
      expect(call.tools[0].input_schema.properties.objects.items.properties.anchoredPart).toBeDefined();
      const textBlock = call.messages[0].content.find((c: { type: string }) => c.type === 'text');
      expect(textBlock.text).toContain('Captured user doodle geometry');
      expect(textBlock.text).toContain('1 strokes');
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
      // Verify server logs redacted the leaked key
      expect(String(consoleErrorSpy.mock.calls[0]?.[0])).toContain('[REDACTED_KEY]');
      expect(String(consoleErrorSpy.mock.calls[0]?.[0])).not.toContain('sk-ant-leaked-secret');
      consoleErrorSpy.mockRestore();
    });

    it('returns safe specific diagnostics for 404 model not found, 400 credit/image errors, 429 rate limits, and invalid blueprint output', async () => {
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const makeErrorApp = (err: Error & { status?: number; code?: string }) =>
        createApp({
          mockApis: false,
          serveStatic: false,
          providers: {
            isClaudeConfigured: () => true,
            getVisionModel: () => 'claude-sonnet-5-5',
            getMutationModel: () => 'claude-haiku-5-5',
            analyzeScene: async () => {
              throw err;
            },
            mutateRules: async () => {
              throw err;
            },
          },
        });

      const notFoundErr = Object.assign(new Error('not_found_error: model: claude-sonnet-5-5'), {
        status: 404,
      });
      const r404 = await request(makeErrorApp(notFoundErr))
        .post('/api/analyze-scene')
        .send({ image: SAMPLE_PNG_DATA_URL })
        .expect(502);
      expect(r404.body.upstreamStatus).toBe(404);
      expect(r404.body.model).toBe('claude-sonnet-5-5');
      expect(r404.body.error).toMatch(/was not found.*CLAUDE_VISION_MODEL/i);

      const creditErr = Object.assign(
        new Error('Your credit balance is too low to access the Anthropic API.'),
        { status: 400 },
      );
      const rCredit = await request(makeErrorApp(creditErr))
        .post('/api/analyze-scene')
        .send({ image: SAMPLE_PNG_DATA_URL })
        .expect(502);
      expect(rCredit.body.upstreamStatus).toBe(400);
      expect(rCredit.body.error).toMatch(/credit balance is too low/i);

      const imgErr = Object.assign(new Error('image exceeds 5 MB maximum'), { status: 400 });
      const rImg = await request(makeErrorApp(imgErr))
        .post('/api/analyze-scene')
        .send({ image: SAMPLE_PNG_DATA_URL })
        .expect(502);
      expect(rImg.body.upstreamStatus).toBe(400);
      expect(rImg.body.error).toMatch(/too large or unsupported/i);

      const rateErr = Object.assign(new Error('rate_limit_error'), { status: 429 });
      const r429 = await request(makeErrorApp(rateErr))
        .post('/api/analyze-scene')
        .send({ image: SAMPLE_PNG_DATA_URL })
        .expect(503);
      expect(r429.body.upstreamStatus).toBe(429);
      expect(r429.body.error).toMatch(/rate limit exceeded/i);

      const invalidOutErr = Object.assign(new Error('Claude returned non-JSON text'), {
        code: 'INVALID_MODEL_OUTPUT',
      });
      const rInvalid = await request(makeErrorApp(invalidOutErr))
        .post('/api/analyze-scene')
        .send({ image: SAMPLE_PNG_DATA_URL })
        .expect(502);
      expect(rInvalid.body.error).toMatch(/invalid blueprint payload/i);

      // Regression guard: a 400 error mentioning "model: ..." must NOT be misclassified as 404 model not found
      const creditWithModelErr = Object.assign(
        new Error('invalid_request_error: Your credit balance is too low for model: claude-sonnet-5-5'),
        { status: 400 },
      );
      const rCreditModel = await request(makeErrorApp(creditWithModelErr))
        .post('/api/analyze-scene')
        .send({ image: SAMPLE_PNG_DATA_URL })
        .expect(502);
      expect(rCreditModel.body.upstreamStatus).toBe(400);
      expect(rCreditModel.body.error).toMatch(/credit balance is too low/i);
      expect(rCreditModel.body.error).not.toMatch(/was not found/i);

      const badParamWithModelErr = Object.assign(
        new Error(
          '400 {"type":"error","error":{"type":"invalid_request_error","message":"max_tokens invalid for model: claude-sonnet-5-5"}}',
        ),
        { status: 400 },
      );
      const rBadParamModel = await request(makeErrorApp(badParamWithModelErr))
        .post('/api/analyze-scene')
        .send({ image: SAMPLE_PNG_DATA_URL })
        .expect(502);
      expect(rBadParamModel.body.upstreamStatus).toBe(400);
      expect(rBadParamModel.body.error).toMatch(/rejected the request \(upstream 400\)/i);
      expect(rBadParamModel.body.error).not.toMatch(/was not found/i);
      expect(rBadParamModel.body.details).toBe('max_tokens invalid for model: claude-sonnet-5-5');

      consoleErrorSpy.mockRestore();
    });

    it('keeps /api/mutate-rules JSON body limit tight (100kb) while /api/analyze-scene accepts large images', async () => {
      const hugePadding = 'x'.repeat(150_000);
      const res = await request(app)
        .post('/api/mutate-rules')
        .send({
          phrase: 'zero gravity',
          gameRules: DEFAULT_GAME_RULES,
          objects: SAMPLE_OBJECTS,
          padding: hugePadding,
        })
        .expect(413);
      expect(res.body.code).toBe('PAYLOAD_TOO_LARGE');
    });

    it('rejects corrupt non-image bytes with 400 INVALID_IMAGE_DATA in live mode before calling Claude', async () => {
      const providerSpy = vi.fn();
      const liveApp = createApp({
        mockApis: false,
        serveStatic: false,
        providers: {
          isClaudeConfigured: () => true,
          getVisionModel: () => DEFAULT_CLAUDE_VISION_MODEL,
          getMutationModel: () => DEFAULT_CLAUDE_MUTATION_MODEL,
          analyzeScene: providerSpy,
          mutateRules: providerSpy,
        },
      });

      const corruptBase64 = Buffer.from('corrupt-bytes-not-a-png-file').toString('base64');
      const res = await request(liveApp)
        .post('/api/analyze-scene')
        .send({ image: { mediaType: 'image/png', base64: corruptBase64 } })
        .expect(400);
      expect(res.body.code).toBe('INVALID_IMAGE_DATA');
      expect(providerSpy).not.toHaveBeenCalled();
    });

    it('auto-downscales large artwork images to <=1568px long edge and <5MB before sending to Claude Vision', async () => {
      // Generate a real 2400x1800 dark artwork PNG buffer
      const largeDarkPng = await sharp({
        create: {
          width: 2400,
          height: 1800,
          channels: 3,
          background: { r: 12, g: 16, b: 28 },
        },
      })
        .png()
        .toBuffer();

      const prepared = await prepareImageForClaude(largeDarkPng.toString('base64'), 'image/png');
      expect(prepared.resized).toBe(true);
      expect(prepared.mimeType).toBe('image/jpeg');
      expect(Math.max(prepared.width || 0, prepared.height || 0)).toBeLessThanOrEqual(
        CLAUDE_MAX_LONG_EDGE,
      );
      expect(prepared.finalBytes).toBeLessThan(CLAUDE_MAX_IMAGE_BYTES);

      // Verify POST /api/analyze-scene passes the downscaled image to the provider
      let providerReceivedMime = '';
      let providerReceivedWidth = 0;
      let providerReceivedHeight = 0;
      const resizeCheckApp = createApp({
        mockApis: false,
        serveStatic: false,
        providers: {
          isClaudeConfigured: () => true,
          getVisionModel: () => DEFAULT_CLAUDE_VISION_MODEL,
          getMutationModel: () => DEFAULT_CLAUDE_MUTATION_MODEL,
          analyzeScene: async ({ imageBase64, mimeType }) => {
            providerReceivedMime = mimeType;
            const meta = await sharp(Buffer.from(imageBase64, 'base64')).metadata();
            providerReceivedWidth = meta.width || 0;
            providerReceivedHeight = meta.height || 0;
            return {
              raw: { themeName: 'Dark Artwork Stage', objects: [] },
              model: DEFAULT_CLAUDE_VISION_MODEL,
              source: 'claude',
            };
          },
          mutateRules: async () => ({
            raw: { ignored: true },
            model: DEFAULT_CLAUDE_MUTATION_MODEL,
            source: 'claude',
          }),
        },
      });

      const res = await request(resizeCheckApp)
        .post('/api/analyze-scene')
        .send({ image: { mediaType: 'image/png', base64: largeDarkPng.toString('base64') } })
        .expect(200);

      expect(res.body.themeName).toBe('Dark Artwork Stage');
      expect(providerReceivedMime).toBe('image/jpeg');
      expect(Math.max(providerReceivedWidth, providerReceivedHeight)).toBeLessThanOrEqual(1568);
      expect(providerReceivedWidth).toBe(1568);
      expect(providerReceivedHeight).toBe(1176);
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

  describe('POST /api/generate-game & POST /api/repair-game (Endless Arcade pipeline)', () => {
    function parseSseEvents(rawBody: string): Array<Record<string, unknown>> {
      return rawBody
        .split(/\n\n+/)
        .map((block) =>
          block
            .split('\n')
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5).trimStart())
            .join('\n')
            .trim(),
        )
        .filter(Boolean)
        .map((json) => JSON.parse(json) as Record<string, unknown>);
    }

    it('defaults CLAUDE_BUILDER_MODEL to CLAUDE_VISION_MODEL and allows overriding it', () => {
      const sameAsVision = createLiveAiProviders({
        CLAUDE_VISION_MODEL: 'claude-vision-custom',
      });
      expect(sameAsVision.getBuilderModel?.()).toBe('claude-vision-custom');

      const separateBuilder = createLiveAiProviders({
        CLAUDE_VISION_MODEL: 'claude-vision-custom',
        CLAUDE_BUILDER_MODEL: 'claude-builder-custom',
      });
      expect(separateBuilder.getBuilderModel?.()).toBe('claude-builder-custom');
    });

    it('rejects missing/invalid image on POST /api/generate-game with 400 JSON before streaming', async () => {
      const r1 = await request(app).post('/api/generate-game').send({}).expect(400);
      expect(r1.body.code).toBe('MISSING_IMAGE');

      const r2 = await request(app)
        .post('/api/generate-game')
        .send({ image: 'https://example.com/nope.png' })
        .expect(400);
      expect(r2.body.code).toBe('INVALID_IMAGE_FORMAT');
    });

    it('streams status -> concept -> progress -> complete via SSE in MOCK_APIS mode and honors all 6 filters', async () => {
      const res = await request(app)
        .post('/api/generate-game')
        .send({
          image: SAMPLE_PNG_DATA_URL,
          sceneHint: 'A doodle of a car on a highway',
          filters: {
            genre: 'lane_racer',
            cameraView: 'pseudo_3d_lanes',
            graphicsStyle: 'your_doodle',
            colorGrading: 'synthwave',
            vibe: 'full_brainrot',
            difficulty: 'speedrun_ramp',
          },
        })
        .expect(200);

      expect(res.headers['content-type']).toContain('text/event-stream');
      const events = parseSseEvents(res.text);
      const types = events.map((e) => e.type);

      expect(types).toContain('status');
      expect(types).toContain('concept');
      expect(types).toContain('progress');
      expect(types[types.length - 1]).toBe('complete');

      const conceptEvent = events.find((e) => e.type === 'concept') as {
        concept: Record<string, unknown>;
      };
      expect(conceptEvent.concept.genre).toBe('lane_racer');
      expect(conceptEvent.concept.cameraView).toBe('pseudo_3d_lanes');
      expect(conceptEvent.concept.vibe).toBe('full_brainrot');
      expect(conceptEvent.concept.difficulty).toBe('speedrun_ramp');

      const completeEvent = events[events.length - 1] as {
        html: string;
        source: string;
        fallbackUsed: boolean;
      };
      expect(completeEvent.source).toBe('mock');
      expect(completeEvent.fallbackUsed).toBe(false);
      expect(completeEvent.html).toContain('<!DOCTYPE html>');
      expect(completeEvent.html).toContain("type: 'snap:ready'");
    });

    it('returns 503 MISSING_ANTHROPIC_KEY when live mode has no API key', async () => {
      const noKeyApp = createApp({
        mockApis: false,
        serveStatic: false,
        providers: createLiveAiProviders({}),
      });
      const res = await request(noKeyApp)
        .post('/api/generate-game')
        .send({ image: SAMPLE_PNG_DATA_URL })
        .expect(503);
      expect(res.body.code).toBe('MISSING_ANTHROPIC_KEY');
    });

    it('falls back to a built-in template when Stage 2 returns unsafe external script HTML', async () => {
      const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const unsafeBuilderApp = createApp({
        mockApis: false,
        serveStatic: false,
        providers: {
          isClaudeConfigured: () => true,
          getVisionModel: () => DEFAULT_CLAUDE_VISION_MODEL,
          getBuilderModel: () => DEFAULT_CLAUDE_VISION_MODEL,
          getMutationModel: () => DEFAULT_CLAUDE_MUTATION_MODEL,
          analyzeScene: async () => ({ raw: {}, model: DEFAULT_CLAUDE_VISION_MODEL, source: 'claude' }),
          mutateRules: async () => ({ raw: { ignored: true }, model: DEFAULT_CLAUDE_MUTATION_MODEL, source: 'claude' }),
          directGameConcept: async () => ({
            raw: {
              title: 'Bird Flap',
              tagline: 'Flap past clouds!',
              detectedSubjects: ['Bird', 'Cloud'],
              genre: 'one_tap_flyer',
              cameraView: 'side_scroller',
              whyThisGame: 'A bird wants to flap.',
            },
            model: DEFAULT_CLAUDE_VISION_MODEL,
            source: 'claude',
          }),
          buildGameHtml: async () => ({
            html: '<!DOCTYPE html><html><head><script src="https://evil.cdn/x.js"></script></head><body><canvas></canvas><script>x()</script></body></html>',
            model: DEFAULT_CLAUDE_VISION_MODEL,
            source: 'claude',
          }),
        },
      });

      const res = await request(unsafeBuilderApp)
        .post('/api/generate-game')
        .send({ image: SAMPLE_PNG_DATA_URL })
        .expect(200);

      const events = parseSseEvents(res.text);
      const complete = events[events.length - 1] as {
        source: string;
        fallbackUsed: boolean;
        templateId?: string;
        html: string;
      };
      expect(complete.source).toBe('template');
      expect(complete.fallbackUsed).toBe(true);
      expect(complete.templateId).toBe('one_tap_flyer');
      expect(complete.html).not.toContain('evil.cdn');
      consoleWarnSpy.mockRestore();
    });

    it('POST /api/repair-game validates body, repairs in mock mode, and falls back to template when repair fails or forceTemplate=true', async () => {
      await request(app).post('/api/repair-game').send({}).expect(400);
      await request(app).post('/api/repair-game').send({ html: '<html></html>' }).expect(400);

      const mockRepaired = await request(app)
        .post('/api/repair-game')
        .send({
          html: '<html><body>broken</body></html>',
          error: 'ReferenceError: foo is not defined',
          concept: { title: 'Test Flyer', genre: 'one_tap_flyer' },
        })
        .expect(200);
      expect(mockRepaired.body.source).toBe('mock');
      expect(mockRepaired.body.fallbackUsed).toBe(false);
      expect(mockRepaired.body.html).toContain('<!DOCTYPE html>');

      const forced = await request(app)
        .post('/api/repair-game')
        .send({
          html: '<html><body>broken</body></html>',
          error: 'Timeout',
          concept: { title: 'Test Jumper', genre: 'vertical_jumper' },
          forceTemplate: true,
        })
        .expect(200);
      expect(forced.body.source).toBe('template');
      expect(forced.body.fallbackUsed).toBe(true);
      expect(forced.body.templateId).toBe('vertical_jumper');

      const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const failingRepairApp = createApp({
        mockApis: false,
        serveStatic: false,
        providers: {
          isClaudeConfigured: () => true,
          getVisionModel: () => DEFAULT_CLAUDE_VISION_MODEL,
          getBuilderModel: () => DEFAULT_CLAUDE_VISION_MODEL,
          getMutationModel: () => DEFAULT_CLAUDE_MUTATION_MODEL,
          analyzeScene: async () => ({ raw: {}, model: DEFAULT_CLAUDE_VISION_MODEL, source: 'claude' }),
          mutateRules: async () => ({ raw: { ignored: true }, model: DEFAULT_CLAUDE_MUTATION_MODEL, source: 'claude' }),
          repairGameHtml: async () => {
            throw new Error('Upstream 529 overloaded');
          },
        },
      });

      const recovered = await request(failingRepairApp)
        .post('/api/repair-game')
        .send({
          html: '<html><body>broken</body></html>',
          error: 'TypeError: boom',
          concept: { title: 'Test Dodger', genre: 'dodge_survive' },
        })
        .expect(200);
      expect(recovered.body.source).toBe('template');
      expect(recovered.body.fallbackUsed).toBe(true);
      expect(recovered.body.templateId).toBe('dodger');
      consoleWarnSpy.mockRestore();
    });

    it('emits CLAUDE_BUILDER_FAILED (not CLAUDE_DIRECTOR_FAILED) on /api/generate-game and returns 500 REPAIR_FALLBACK_FAILED on /api/repair-game if template fallback also fails', async () => {
      const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const brokenFallbackApp = createApp({
        mockApis: false,
        serveStatic: false,
        buildFallbackTemplate: () => ({
          templateId: 'one_tap_flyer',
          html: '<html><body><form action="https://evil.test"></form><canvas></canvas><script>1</script></body></html>',
        }),
        providers: {
          isClaudeConfigured: () => true,
          getVisionModel: () => DEFAULT_CLAUDE_VISION_MODEL,
          getBuilderModel: () => 'claude-builder-custom',
          getMutationModel: () => DEFAULT_CLAUDE_MUTATION_MODEL,
          analyzeScene: async () => ({ raw: {}, model: DEFAULT_CLAUDE_VISION_MODEL, source: 'claude' }),
          mutateRules: async () => ({ raw: { ignored: true }, model: DEFAULT_CLAUDE_MUTATION_MODEL, source: 'claude' }),
          directGameConcept: async () => ({
            raw: {
              title: 'Bird Flap',
              tagline: 'Flap past clouds!',
              detectedSubjects: ['Bird'],
              genre: 'one_tap_flyer',
              cameraView: 'side_scroller',
              whyThisGame: 'A bird wants to flap.',
            },
            model: DEFAULT_CLAUDE_VISION_MODEL,
            source: 'claude',
          }),
          buildGameHtml: async () => {
            throw new Error('Builder overloaded');
          },
          repairGameHtml: async () => {
            throw new Error('Repair overloaded');
          },
        },
      });

      const genRes = await request(brokenFallbackApp)
        .post('/api/generate-game')
        .send({ image: SAMPLE_PNG_DATA_URL })
        .expect(200);
      const events = parseSseEvents(genRes.text);
      const errorEvt = events.find((e) => e.type === 'error') as {
        code?: string;
        model?: string;
        concept?: { title?: string };
      };
      expect(errorEvt).toBeDefined();
      expect(errorEvt.code).toBe('CLAUDE_BUILDER_FAILED');
      expect(errorEvt.model).toBe('claude-builder-custom');
      expect(errorEvt.concept?.title).toBe('Bird Flap');

      const repairRes = await request(brokenFallbackApp)
        .post('/api/repair-game')
        .send({
          html: '<html><body>broken</body></html>',
          error: 'TypeError: boom',
          concept: { title: 'Bird Flap', genre: 'one_tap_flyer' },
        })
        .expect(500);
      expect(repairRes.body.code).toBe('REPAIR_FALLBACK_FAILED');

      consoleWarnSpy.mockRestore();
      consoleErrorSpy.mockRestore();
    });

    it('generateHtmlDocument retries a stream interrupted by a terminated connection without reusing partial HTML', async () => {
      const validHtml =
        '<!DOCTYPE html><html><head><title>Recovered</title></head><body><canvas id="c"></canvas><script>parent.postMessage({type:"snap:ready"},"*")</script></body></html>';
      const interruptedStreamMock = vi.fn(() => ({
        on: vi.fn((_event: string, listener: (delta: string) => void) => {
          listener('<!DOCTYPE html><html><body>partial');
        }),
        finalMessage: async () => {
          const cause = Object.assign(new TypeError('terminated'), { code: 'ECONNRESET' });
          throw Object.assign(new Error('terminated'), { cause });
        },
      }));
      const createSuccessMock = vi.fn().mockResolvedValueOnce({
        content: [{ type: 'text', text: validHtml }],
        stop_reason: 'end_turn',
        usage: { output_tokens: 420 },
      });

      const recovered = await generateHtmlDocument(
        { messages: { stream: interruptedStreamMock, create: createSuccessMock } } as unknown as Anthropic,
        {
          model: DEFAULT_CLAUDE_VISION_MODEL,
          max_tokens: 32000,
          system: 'sys',
          messages: [{ role: 'user', content: 'build' }],
        },
        30_000,
      );

      expect(recovered).toBe(validHtml);
      expect(interruptedStreamMock).toHaveBeenCalledTimes(1);
      expect(createSuccessMock).toHaveBeenCalledTimes(1);
    });

    it('generateHtmlDocument recovers from empty streaming output, thinking-only max_tokens, lower model max_tokens cap, and truncated HTML', async () => {
      const validHtml =
        '<!DOCTYPE html><html><head><title>G</title></head><body><canvas id="c"></canvas><script>parent.postMessage({type:"snap:ready"},"*")</script></body></html>';

      // 1. Streaming returns empty content -> retries non-streaming via messages.create and succeeds
      const streamEmptyMock = vi.fn(() => ({
        on: vi.fn(),
        finalMessage: async () => ({
          content: [],
          stop_reason: 'end_turn',
          usage: { output_tokens: 0 },
        }),
      }));
      const createSuccessMock = vi.fn().mockResolvedValueOnce({
        content: [{ type: 'text', text: validHtml }],
        stop_reason: 'end_turn',
        usage: { output_tokens: 420 },
      });
      const recoveredStream = await generateHtmlDocument(
        { messages: { stream: streamEmptyMock, create: createSuccessMock } } as unknown as Anthropic,
        {
          model: DEFAULT_CLAUDE_VISION_MODEL,
          max_tokens: 16000,
          system: 'sys',
          messages: [{ role: 'user', content: 'build' }],
        },
        30_000,
      );
      expect(recoveredStream).toBe(validHtml);
      expect(streamEmptyMock).toHaveBeenCalledTimes(1);
      expect(createSuccessMock).toHaveBeenCalledTimes(1);

      // 2. Thinking-only max_tokens -> retries with thinking disabled and doubled max_tokens
      const thinkingCreateMock = vi
        .fn()
        .mockResolvedValueOnce({
          content: [{ type: 'thinking', thinking: 'long plan...' }],
          stop_reason: 'max_tokens',
          usage: { output_tokens: 16000 },
        })
        .mockResolvedValueOnce({
          content: [{ type: 'text', text: validHtml }],
          stop_reason: 'end_turn',
          usage: { output_tokens: 1200 },
        });
      const recoveredThinking = await generateHtmlDocument(
        { messages: { create: thinkingCreateMock } } as unknown as Anthropic,
        {
          model: DEFAULT_CLAUDE_VISION_MODEL,
          max_tokens: 16000,
          system: 'sys',
          messages: [{ role: 'user', content: 'build' }],
        },
        30_000,
      );
      expect(recoveredThinking).toBe(validHtml);
      expect(thinkingCreateMock).toHaveBeenCalledTimes(2);
      expect(thinkingCreateMock.mock.calls[1][0].max_tokens).toBe(32000);
      expect(thinkingCreateMock.mock.calls[1][0].thinking).toEqual({ type: 'disabled' });

      // 3. Model rejects max_tokens > 8192 with 400 -> auto-clamps to 8192 and succeeds
      const clampCreateMock = vi
        .fn()
        .mockRejectedValueOnce(
          Object.assign(
            new Error('400 invalid_request_error: max_tokens: 32000 > 8192, which is the maximum allowed'),
            { status: 400 },
          ),
        )
        .mockResolvedValueOnce({
          content: [{ type: 'text', text: validHtml }],
          stop_reason: 'end_turn',
          usage: { output_tokens: 900 },
        });
      const clamped = await generateHtmlDocument(
        { messages: { create: clampCreateMock } } as unknown as Anthropic,
        {
          model: 'claude-3-5-sonnet-20241022',
          max_tokens: 32000,
          system: 'sys',
          messages: [{ role: 'user', content: 'build' }],
        },
        30_000,
      );
      expect(clamped).toBe(validHtml);
      expect(clampCreateMock.mock.calls[1][0].max_tokens).toBe(8192);

      // 4. Truncated HTML (stop_reason=max_tokens without </html>) -> continues and stitches
      const part1 = '<!DOCTYPE html><html><head><title>G</title></head><body><canvas id="c"></canvas><script>';
      const part2 = 'parent.postMessage({type:"snap:ready"},"*")</script></body></html>';
      const contCreateMock = vi
        .fn()
        .mockResolvedValueOnce({
          content: [{ type: 'text', text: part1 }],
          stop_reason: 'max_tokens',
          usage: { output_tokens: 16000 },
        })
        .mockResolvedValueOnce({
          content: [{ type: 'text', text: part2 }],
          stop_reason: 'end_turn',
          usage: { output_tokens: 200 },
        });
      const stitched = await generateHtmlDocument(
        { messages: { create: contCreateMock } } as unknown as Anthropic,
        {
          model: DEFAULT_CLAUDE_VISION_MODEL,
          max_tokens: 16000,
          system: 'sys',
          messages: [{ role: 'user', content: 'build' }],
        },
        30_000,
      );
      expect(stitched).toBe(part1 + part2);
      expect(contCreateMock).toHaveBeenCalledTimes(2);

      // 5. Refusal fails fast with BUILDER_REFUSED and stop_reason diagnostics
      const refusalCreateMock = vi.fn().mockResolvedValueOnce({
        content: [],
        stop_reason: 'refusal',
        usage: { output_tokens: 0 },
      });
      await expect(
        generateHtmlDocument(
          { messages: { create: refusalCreateMock } } as unknown as Anthropic,
          {
            model: DEFAULT_CLAUDE_VISION_MODEL,
            max_tokens: 16000,
            system: 'sys',
            messages: [{ role: 'user', content: 'build' }],
          },
          30_000,
        ),
      ).rejects.toThrow(/refused.*stop_reason=refusal/i);
      expect(refusalCreateMock).toHaveBeenCalledTimes(1);
    });
  });
});
