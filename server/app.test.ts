// @vitest-environment node
import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from './app';
import {
  createLiveAiProviders,
  DEFAULT_CLAUDE_MUTATION_MODEL,
  DEFAULT_CLAUDE_VISION_MODEL,
  extractStructuredClaudePayload,
} from './aiClients';
import { DEFAULT_GAME_RULES } from '../shared/types';
import { boxesOverlap } from '../shared/guardrails';

const SAMPLE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

const SAMPLE_OBJECTS = [
  { id: 'desk_keyboard', realLabel: 'Mechanical Keyboard', gameRole: 'platform' as const },
  { id: 'desk_mug', realLabel: 'Coffee Mug', gameRole: 'trampoline' as const },
  { id: 'desk_books', realLabel: 'Book Stack', gameRole: 'platform' as const },
];

describe('Claude AI provider helpers', () => {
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

describe('Express API routes (Claude API)', () => {
  const app = createApp({ mockMode: true, serveStatic: false });

  it('GET /api/health returns typed Claude status JSON', async () => {
    const res = await request(app).get('/api/health').expect(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.claudeConfigured).toBe(true);
    expect(res.body.mockMode).toBe(true);
    expect(res.body.visionModel).toContain(DEFAULT_CLAUDE_VISION_MODEL);
    expect(res.body.mutationModel).toContain(DEFAULT_CLAUDE_MUTATION_MODEL);
  });

  describe('POST /api/analyze-scene', () => {
    it('rejects missing or invalid imageDataUrl with 400 typed JSON', async () => {
      const r1 = await request(app).post('/api/analyze-scene').send({}).expect(400);
      expect(r1.body.code).toBe('MISSING_IMAGE');

      const r2 = await request(app)
        .post('/api/analyze-scene')
        .send({ imageDataUrl: 'https://example.com/not-base64.png' })
        .expect(400);
      expect(r2.body.code).toBe('INVALID_IMAGE_FORMAT');
    });

    it('returns guarded LevelBlueprint with latencyMs, model, and non-overlapping normalized objects', async () => {
      const res = await request(app)
        .post('/api/analyze-scene')
        .send({ imageDataUrl: SAMPLE_PNG_DATA_URL, sceneHint: 'Desk photo' })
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

    it('returns 503 when ANTHROPIC_API_KEY is missing', async () => {
      const noKeyApp = createApp({
        mockMode: false,
        serveStatic: false,
        providers: createLiveAiProviders({}),
      });

      const r1 = await request(noKeyApp)
        .post('/api/analyze-scene')
        .send({ imageDataUrl: SAMPLE_PNG_DATA_URL })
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
