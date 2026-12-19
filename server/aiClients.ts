import Anthropic from '@anthropic-ai/sdk';
import {
  DEFAULT_GAME_RULES,
  ENEMY_TYPES,
  FILTER_MODES,
  GAME_ROLES,
  WEATHER_TYPES,
  type CompactObjectSummary,
  type GameRules,
} from '../shared/types.js';
import { extractJsonFromText } from '../shared/guardrails.js';

export type SupportedImageMediaType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

export interface SceneAnalysisInput {
  imageBase64: string;
  mimeType: SupportedImageMediaType;
  sceneHint?: string;
}

export interface RuleMutationInput {
  phrase: string;
  gameRules: GameRules;
  objects: CompactObjectSummary[];
}

export interface AiProviders {
  analyzeScene: (
    input: SceneAnalysisInput,
  ) => Promise<{ raw: unknown; model: string; source: 'claude' | 'mock' }>;
  mutateRules: (
    input: RuleMutationInput,
  ) => Promise<{ raw: unknown; model: string; source: 'claude' | 'mock' }>;
  isClaudeConfigured: () => boolean;
  getVisionModel: () => string;
  getMutationModel: () => string;
}

export const DEFAULT_CLAUDE_VISION_MODEL = 'claude-sonnet-5-5';
export const DEFAULT_CLAUDE_MUTATION_MODEL = 'claude-haiku-5-5';

const LEVEL_BLUEPRINT_TOOL: Anthropic.Tool = {
  name: 'emit_level_blueprint',
  description:
    'Emit a playable 2D platformer level blueprint mapped directly onto real-world objects in the image using normalized 0.0-1.0 coordinates.',
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['themeName', 'palette', 'spawn', 'goal', 'objects'],
    properties: {
      themeName: {
        type: 'string',
        description: 'Punchy 2-4 word arcade stage name inspired by the image.',
      },
      palette: {
        type: 'object',
        required: ['accent', 'glow', 'backgroundTint'],
        properties: {
          accent: { type: 'string', description: 'Hex accent color e.g. #22d3ee' },
          glow: { type: 'string', description: 'Hex glow color e.g. #a855f7' },
          backgroundTint: {
            type: 'string',
            description: 'Subtle CSS rgba tint e.g. rgba(10, 14, 30, 0.45)',
          },
        },
      },
      spawn: {
        type: 'object',
        required: ['x', 'y'],
        properties: {
          x: { type: 'number', description: 'Normalized X coordinate (0.0 to 1.0)' },
          y: { type: 'number', description: 'Normalized Y coordinate (0.0 to 1.0)' },
        },
      },
      goal: {
        type: 'object',
        required: ['x', 'y', 'label'],
        properties: {
          x: { type: 'number', description: 'Normalized X coordinate (0.0 to 1.0)' },
          y: { type: 'number', description: 'Normalized Y coordinate (0.0 to 1.0)' },
          label: { type: 'string', description: 'Short label for the goal beacon' },
        },
      },
      objects: {
        type: 'array',
        description: '6 to 11 visible real-world objects with non-overlapping normalized hitboxes.',
        items: {
          type: 'object',
          required: ['id', 'realLabel', 'gameRole', 'gameTagline', 'x', 'y', 'w', 'h', 'color'],
          properties: {
            id: { type: 'string' },
            realLabel: { type: 'string' },
            gameRole: { type: 'string', enum: [...GAME_ROLES] },
            gameTagline: { type: 'string', description: 'e.g. Coffee Mug → Espresso Trampoline' },
            x: { type: 'number' },
            y: { type: 'number' },
            w: { type: 'number' },
            h: { type: 'number' },
            color: { type: 'string' },
          },
        },
      },
    },
  },
};

const MUTATE_RULES_TOOL: Anthropic.Tool = {
  name: 'emit_rule_mutation',
  description:
    'Emit either { ignored: true } for casual player commentary/filler, or a live JSON rule mutation patch for the running 60fps platformer.',
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['ignored'],
    properties: {
      ignored: {
        type: 'boolean',
        description:
          'Set true when the phrase is casual filler/exclamations ("whoa", "whoa nice", "oh no", "haha", "nice", "wait a second") rather than a game mutation command.',
      },
      resetAll: {
        type: 'boolean',
        description: 'Set true for "reset rules", "back to normal", or similar.',
      },
      rulesPatch: {
        type: 'object',
        properties: {
          gravity: { type: 'number' },
          jumpForce: { type: 'number' },
          moveSpeed: { type: 'number' },
          friction: { type: 'number' },
          bounciness: { type: 'number' },
          maxJumps: { type: 'integer' },
          playerScale: { type: 'number' },
          timeScale: { type: 'number' },
          floorIsLava: { type: 'boolean' },
          lowGravityFloat: { type: 'boolean' },
        },
      },
      visualFX: {
        type: 'object',
        properties: {
          weather: { type: 'string', enum: [...WEATHER_TYPES] },
          filterMode: { type: 'string', enum: [...FILTER_MODES] },
          glowIntensity: { type: 'number' },
          screenTint: { type: 'string' },
        },
      },
      objectMutations: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            realLabel: { type: 'string' },
            gameRole: { type: 'string', enum: [...GAME_ROLES] },
            shootsLasers: { type: 'boolean' },
            moving: { type: 'boolean' },
            bouncyMultiplier: { type: 'number' },
            dissolveOnTouch: { type: 'boolean' },
          },
        },
      },
      spawnEnemies: {
        type: 'array',
        items: {
          type: 'object',
          required: ['type', 'speed', 'count'],
          properties: {
            type: { type: 'string', enum: [...ENEMY_TYPES] },
            speed: { type: 'number' },
            count: { type: 'integer' },
          },
        },
      },
      announcerLine: {
        type: 'string',
        description: 'Punchy 1-line arcade callout of what just changed (max 90 chars).',
      },
    },
  },
};

const CLAUDE_VISION_SYSTEM_PROMPT = `You are a playful arcade level designer for "Snap & Play", a 2D photo-overlay platformer.
Analyze the provided image (a real-world photo or hand-drawn doodle) and map visible objects into an immediately playable 2D side-view platformer level using NORMALIZED coordinates from 0.0 to 1.0 (origin top-left).

CRITICAL RULES:
1. Call the emit_level_blueprint tool with complete, valid structured data (or if replying with text, return ONLY a single raw JSON object matching the emit_level_blueprint schema with no markdown or prose).
2. Map between 6 and 11 real visible objects from the image with accurate bounding boxes (x, y, w, h in 0.0..1.0) so game hitboxes align DIRECTLY on top of the real objects.
3. Ensure hitboxes DO NOT OVERLAP each other.
4. Include at least 3 solid climbable objects (platform / moving_platform / trampoline) creating a fun path from spawn to goal, plus at least 1 collectible and 1 hazard or portal.
5. Place "spawn" slightly above a safe left/bottom platform, and place "goal" in an exciting reachable spot far from spawn.
6. Use crisp neon hex colors suitable for dark arcade overlays.`;

function buildClaudeMutationSystemPrompt(): string {
  return `You are the sub-second Live Rule Mutator for "Snap & Play", a 2D platformer running at 60fps.
Players keep their hands on WASD/Arrow keys and speak live commands mid-jump via an ALWAYS-ON microphone.
Call the emit_rule_mutation tool (or if replying with text, output ONLY raw JSON matching the emit_rule_mutation schema).

RULE 1 — SMART FILLER FILTERING:
If the spoken transcript is casual commentary, laughter, exclamations, or filler (examples: "whoa", "whoa nice", "oh no", "haha", "nice", "wait a second", "let's go", "oops", "so close", "cool", "what", "um") and NOT a request to change the game/world/physics/objects/enemies/visuals, call emit_rule_mutation with ONLY:
{ "ignored": true }

RULE 2 — RESET COMMANDS:
If the player says "reset rules", "back to normal", "reset everything", or similar, emit:
{ "ignored": false, "resetAll": true, "announcerLine": "RULES RESET! Classic arcade physics restored." }

RULE 3 — VALID MUTATION PATCH:
Physics reference ranges:
- gravity: default ${DEFAULT_GAME_RULES.gravity}, range 80-3400 (zero/moon gravity ~160-280 + lowGravityFloat: true)
- jumpForce: default ${DEFAULT_GAME_RULES.jumpForce}, range 280-1250
- moveSpeed: default ${DEFAULT_GAME_RULES.moveSpeed}, range 120-820
- friction: default ${DEFAULT_GAME_RULES.friction}, range 0.45-0.99 (icy=0.975)
- bounciness: default ${DEFAULT_GAME_RULES.bounciness}, range 1.0-3.2
- maxJumps: default ${DEFAULT_GAME_RULES.maxJumps}, range 1-8
- playerScale: default 1.0, range 0.45-2.2
- timeScale: default 1.0, range 0.25-2.2 (slowmo=0.45)
- floorIsLava / lowGravityFloat: booleans

Omit sections/fields that aren't changing. When the player names a scene object (like "turn the mug into a laser turret"), match its exact id and realLabel from the provided sceneObjects list.`;
}

/**
 * Extracts structured JSON from a Claude Message response:
 * prefers the forced tool_use block input, and falls back defensively
 * to stripping markdown fences from any text block.
 */
export function extractStructuredClaudePayload(message: Anthropic.Message, expectedToolName: string): unknown {
  const wrapInvalidOutput = (reason: string): never => {
    const err = new Error(reason);
    (err as Error & { code?: string }).code = 'INVALID_MODEL_OUTPUT';
    throw err;
  };

  const toolBlock = message.content.find(
    (block): block is Anthropic.ToolUseBlock =>
      block.type === 'tool_use' && block.name === expectedToolName,
  );
  if (toolBlock) {
    if (typeof toolBlock.input === 'string') {
      try {
        return extractJsonFromText(toolBlock.input);
      } catch (e) {
        wrapInvalidOutput(`Failed to parse tool_use JSON string: ${(e as Error).message}`);
      }
    }
    return toolBlock.input;
  }

  const anyToolBlock = message.content.find(
    (block): block is Anthropic.ToolUseBlock => block.type === 'tool_use',
  );
  if (anyToolBlock) {
    if (typeof anyToolBlock.input === 'string') {
      try {
        return extractJsonFromText(anyToolBlock.input);
      } catch (e) {
        wrapInvalidOutput(`Failed to parse fallback tool_use JSON: ${(e as Error).message}`);
      }
    }
    return anyToolBlock.input;
  }

  const textBlock = message.content.find(
    (block): block is Anthropic.TextBlock => block.type === 'text' && block.text.trim().length > 0,
  );
  if (textBlock) {
    try {
      return extractJsonFromText(textBlock.text);
    } catch (e) {
      wrapInvalidOutput(`Claude returned non-JSON text: ${(e as Error).message}`);
    }
  }

  wrapInvalidOutput('Claude returned no structured tool output or JSON text.');
}

type AnthropicClientLike = Pick<Anthropic, 'messages'>;

function isToolChoiceUnsupportedError(error: unknown): boolean {
  const err = error as { status?: number; message?: string } | null;
  if (!err || err.status !== 400) return false;
  return /tool_choice|tools?.*not supported/i.test(String(err.message || ''));
}

async function runStructuredMessage(
  client: AnthropicClientLike,
  tool: Anthropic.Tool,
  baseParams: Omit<Anthropic.MessageCreateParamsNonStreaming, 'tools' | 'tool_choice'>,
): Promise<unknown> {
  try {
    const message = await client.messages.create({
      ...baseParams,
      tools: [tool],
      // Use "auto" rather than forced "tool"/"any" so models like claude-opus-5-5 succeed
      tool_choice: { type: 'auto' },
    });
    return extractStructuredClaudePayload(message, tool.name);
  } catch (err) {
    const errWithCode = err as { code?: string };
    const shouldRetryPlainJson =
      isToolChoiceUnsupportedError(err) || errWithCode?.code === 'INVALID_MODEL_OUTPUT';

    if (!shouldRetryPlainJson) {
      throw err;
    }

    const schemaReminder = `\n\nRespond with ONLY a single valid JSON object matching this JSON Schema (no markdown fences, no commentary):\n${JSON.stringify(tool.input_schema)}`;
    const fallbackMessage = await client.messages.create({
      ...baseParams,
      system: `${typeof baseParams.system === 'string' ? baseParams.system : ''}${schemaReminder}`,
    });
    return extractStructuredClaudePayload(fallbackMessage, tool.name);
  }
}

export function createLiveAiProviders(
  env: NodeJS.ProcessEnv = process.env,
  clientFactory: (apiKey: string) => AnthropicClientLike = (apiKey) => new Anthropic({ apiKey }),
): AiProviders {
  const getAnthropicKey = () => env.ANTHROPIC_API_KEY?.trim() || '';
  const getVisionModel = () => env.CLAUDE_VISION_MODEL?.trim() || DEFAULT_CLAUDE_VISION_MODEL;
  const getMutationModel = () => env.CLAUDE_MUTATION_MODEL?.trim() || DEFAULT_CLAUDE_MUTATION_MODEL;

  const requireClient = () => {
    const apiKey = getAnthropicKey();
    if (!apiKey) {
      const err = new Error('ANTHROPIC_API_KEY is not configured on the server.');
      (err as Error & { code?: string; status?: number }).code = 'MISSING_ANTHROPIC_KEY';
      (err as Error & { code?: string; status?: number }).status = 503;
      throw err;
    }
    return clientFactory(apiKey);
  };

  return {
    isClaudeConfigured: () => Boolean(getAnthropicKey()),
    getVisionModel,
    getMutationModel,

    async analyzeScene({ imageBase64, mimeType, sceneHint }: SceneAnalysisInput) {
      const client = requireClient();
      const model = getVisionModel();
      const hintLine = sceneHint
        ? `Optional context from player: "${sceneHint.slice(0, 180)}".`
        : 'Analyze this scene and map all key interactive objects.';

      const raw = await runStructuredMessage(client, LEVEL_BLUEPRINT_TOOL, {
        model,
        max_tokens: 1800,
        temperature: 0.35,
        system: CLAUDE_VISION_SYSTEM_PROMPT,
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'image',
                source: {
                  type: 'base64',
                  media_type: mimeType,
                  data: imageBase64,
                },
              },
              {
                type: 'text',
                text: `${hintLine} Call emit_level_blueprint now (or output only raw JSON matching its schema).`,
              },
            ],
          },
        ],
      });

      return {
        raw,
        model,
        source: 'claude',
      };
    },

    async mutateRules({ phrase, gameRules, objects }: RuleMutationInput) {
      const client = requireClient();
      const model = getMutationModel();

      const userPayload = JSON.stringify({
        spokenPhrase: phrase,
        currentRules: gameRules,
        sceneObjects: objects,
      });

      const raw = await runStructuredMessage(client, MUTATE_RULES_TOOL, {
        model,
        max_tokens: 512,
        temperature: 0.2,
        system: buildClaudeMutationSystemPrompt(),
        messages: [
          {
            role: 'user',
            content: userPayload,
          },
        ],
      });

      return {
        raw,
        model,
        source: 'claude',
      };
    },
  };
}
