// @vitest-environment node
import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp, isAllowedCorsOrigin } from './app';
import {
  createLiveAiProviders,
  DEFAULT_CLAUDE_MUTATION_MODEL,
  DEFAULT_CLAUDE_VISION_MODEL,
  extractStructuredClaudePayload,
} from './aiClients';
import { DEFAULT_GAME_RULES } from '../shared/types';
import { boxesOverlap } from '../shared/guardrails';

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
});
