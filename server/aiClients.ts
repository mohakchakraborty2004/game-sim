import Anthropic from '@anthropic-ai/sdk';
import {
  DEFAULT_GAME_RULES,
  ENEMY_TYPES,
  FILTER_MODES,
  GAME_ROLES,
  WEATHER_TYPES,
  type CaptureMode,
  type CompactObjectSummary,
  type DoodleStroke,
  type GameConcept,
  type GameFilters,
  type GameRules,
} from '../shared/types.js';
import { describeStrokesForVisionPrompt } from '../shared/geometry.js';
import { extractJsonFromText } from '../shared/guardrails.js';
import {
  composeBuilderPrompt,
  composeDirectorPrompt,
  composeRepairPrompt,
  EMIT_GAME_CONCEPT_TOOL,
} from './prompts/gamePrompts.js';

export type SupportedImageMediaType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

export interface SceneAnalysisInput {
  imageBase64: string;
  mimeType: SupportedImageMediaType;
  sceneHint?: string;
  strokes?: DoodleStroke[];
  captureMode?: CaptureMode;
}

export interface RuleMutationInput {
  phrase: string;
  gameRules: GameRules;
  objects: CompactObjectSummary[];
}

export interface GameDirectorInput {
  imageBase64: string;
  mimeType: SupportedImageMediaType;
  filters: GameFilters;
  sceneHint?: string;
}

export interface GameBuilderProgress {
  chars: number;
  estimatedLines: number;
}

export interface GameBuilderInput {
  concept: GameConcept;
  filters: GameFilters;
  onProgress?: (progress: GameBuilderProgress) => void;
}

export interface GameRepairInput {
  html: string;
  error: string;
  concept: GameConcept;
  filters: GameFilters;
}

export interface AiProviders {
  analyzeScene: (
    input: SceneAnalysisInput,
  ) => Promise<{ raw: unknown; model: string; source: 'claude' | 'mock' }>;
  mutateRules: (
    input: RuleMutationInput,
  ) => Promise<{ raw: unknown; model: string; source: 'claude' | 'mock' }>;
  directGameConcept?: (
    input: GameDirectorInput,
  ) => Promise<{ raw: unknown; model: string; source: 'claude' | 'mock' }>;
  buildGameHtml?: (
    input: GameBuilderInput,
  ) => Promise<{ html: string; model: string; source: 'claude' | 'mock' }>;
  repairGameHtml?: (
    input: GameRepairInput,
  ) => Promise<{ html: string; model: string; source: 'claude' | 'mock' }>;
  isClaudeConfigured: () => boolean;
  getVisionModel: () => string;
  getBuilderModel?: () => string;
  getMutationModel: () => string;
}

export const DEFAULT_CLAUDE_VISION_MODEL = 'claude-sonnet-5-5';
export const DEFAULT_CLAUDE_MUTATION_MODEL = 'claude-haiku-5-5';
export const DEFAULT_BUILDER_MAX_TOKENS = 16000;
export const DEFAULT_BUILDER_TIMEOUT_MS = 180_000;

export const LEVEL_BLUEPRINT_TOOL: Anthropic.Tool = {
  name: 'emit_level_blueprint',
  description:
    'Identify what the doodle or photo depicts and emit a playable 2D platformer level blueprint with game elements anchored directly ON the drawn shapes or real objects using normalized 0.0-1.0 coordinates.',
  input_schema: {
    type: 'object',
    required: ['subject', 'themeName', 'palette', 'spawn', 'goal', 'objects'],
    properties: {
      subject: {
        type: 'string',
        description:
          'Concise description of what the doodle or photo depicts, e.g. "a pickup truck", "a desk with a coke can and laptop", "a medieval castle", "a skateboarding dinosaur".',
      },
      themeName: {
        type: 'string',
        description: 'Punchy 2-4 word arcade stage name inspired by the depicted subject (e.g. "Turbo Truck Climb", "Coke Can Canyon").',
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
          x: {
            type: 'number',
            description: 'Normalized X coordinate (0.0 to 1.0) on the left side of the drawn structure or leftmost solid object.',
          },
          y: {
            type: 'number',
            description: 'Normalized Y coordinate (0.0 to 1.0) slightly above a safe walkable surface/stroke.',
          },
        },
      },
      goal: {
        type: 'object',
        required: ['x', 'y', 'label'],
        properties: {
          x: {
            type: 'number',
            description: 'Normalized X coordinate (0.0 to 1.0) on the highest dramatic point of the drawn structure (e.g. truck cab roof) or top object.',
          },
          y: {
            type: 'number',
            description: 'Normalized Y coordinate (0.0 to 1.0) right above that highest point.',
          },
          label: {
            type: 'string',
            description: 'Themed short label for the goal beacon (e.g. "Cab Roof Beacon", "Can Crown").',
          },
        },
      },
      objects: {
        type: 'array',
        description:
          '5 to 11 themed interactive game elements anchored directly ON specific parts of the drawn shapes or visible photo objects (non-overlapping normalized boxes). Never invent generic floating platforms in empty air.',
        items: {
          type: 'object',
          required: [
            'id',
            'realLabel',
            'gameRole',
            'gameTagline',
            'anchoredPart',
            'x',
            'y',
            'w',
            'h',
            'color',
          ],
          properties: {
            id: { type: 'string' },
            realLabel: {
              type: 'string',
              description: 'Specific part or object seen in the image (e.g. "Front Wheel", "Rear Bumper", "Coke Can", "Cab Roof").',
            },
            gameRole: { type: 'string', enum: [...GAME_ROLES] },
            gameTagline: {
              type: 'string',
              description: 'Themed role tagline e.g. "Front Wheel → Turbo Tire Trampoline" or "Rear Bumper → Exhaust Hazard".',
            },
            anchoredPart: {
              type: 'string',
              description: 'Exact part of the drawing/photo this element sits on (e.g. "front wheel arch", "truck cab roof", "coke can top rim").',
            },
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

export const CLAUDE_VISION_SYSTEM_PROMPT = `You are a playful, geometry-aware arcade level designer for "Snap & Play", a 2D platformer where the user's actual drawing or photo IS the playable world.
Analyze the provided image (a hand-drawn doodle OR a real-world photo) and emit a structured level blueprint in NORMALIZED coordinates from 0.0 to 1.0 (origin top-left).

CRITICAL RULES:
1. IDENTIFY THE SUBJECT FIRST: Determine what the doodle or photo depicts (e.g. "a truck", "a castle", "a desk with a coke can and laptop") and set "subject" and a punchy themed "themeName" matching it.
2. FOR DOODLES (WHEN DRAWN STROKES ARE PRESENT):
   - Every drawn stroke in the image is ALREADY turned into solid, walkable/sloped collision geometry by the engine! The player can run across roofs, wheel arches, hills, and ground lines directly on the strokes.
   - DO NOT invent generic floating platforms ("Launch Ledge", "Bounce Pad", "Mid Bridge", "Goal Ledge") in empty air!
   - Place "spawn" on the LEFT side of the drawn structure, slightly above a walkable drawn stroke (never inside a hazard).
   - Place "goal" on the HIGHEST dramatic point of the drawn structure (for example, on top of a truck's cab roof, a castle spire, or a mountain summit), with a themed goal label.
   - Place 2-4 "collectible" orbs tracing ALONG the drawn strokes (e.g. along the truck bed, hood, or ramp) to guide the player's climb.
   - Anchor "trampoline", "hazard", "portal", and "moving_platform" elements directly ON specific recognizable parts of the drawing (e.g., wheels → trampolines, bumpers/exhaust/spikes → hazards, headlights/windows → portals, tailgate/elevator → moving_platform), each with a creative themed realLabel, gameTagline, and anchoredPart.
3. FOR REAL-WORLD PHOTOS (WEBCAM / UPLOAD):
   - Client-side edge detection extracts major photo contours into walkable surfaces, combined with your mapped object boxes.
   - Map 5 to 11 real visible objects from the photo (e.g. coke can, desk edge, mug, book stack, monitor, lamp) with tight, accurate bounding boxes (x, y, w, h in 0.0..1.0) aligned DIRECTLY over each real object.
   - Place "spawn" over a safe left/lower surface and "goal" on a prominent high object far from spawn, ensuring a jumpable climbable path using real photo objects.
4. NON-OVERLAPPING & REACHABLE: Ensure object bounding boxes do not overlap each other, never place hazards on spawn or goal, and keep every placement reachable by normal platformer jumps.
5. Call the emit_level_blueprint tool with complete, valid structured data (or if replying with text, return ONLY a single raw JSON object matching the emit_level_blueprint schema with no markdown or prose). Use crisp neon hex colors suitable for dark arcade overlays.`;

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
  return /tool_choice|tools?.*not supported|input_schema/i.test(String(err.message || ''));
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

function extractTextFromClaudeMessage(message: Anthropic.Message): string {
  const parts = message.content
    .filter((block): block is Anthropic.TextBlock => block.type === 'text')
    .map((block) => block.text);
  const combined = parts.join('').trim();
  if (!combined) {
    const err = new Error('Claude returned no HTML text content.');
    (err as Error & { code?: string }).code = 'INVALID_MODEL_OUTPUT';
    throw err;
  }
  return combined;
}

export function createLiveAiProviders(
  env: NodeJS.ProcessEnv = process.env,
  clientFactory: (apiKey: string) => AnthropicClientLike = (apiKey) =>
    new Anthropic({ apiKey, timeout: DEFAULT_BUILDER_TIMEOUT_MS }),
): AiProviders {
  const getAnthropicKey = () => env.ANTHROPIC_API_KEY?.trim() || '';
  const getVisionModel = () => env.CLAUDE_VISION_MODEL?.trim() || DEFAULT_CLAUDE_VISION_MODEL;
  const getBuilderModel = () => env.CLAUDE_BUILDER_MODEL?.trim() || getVisionModel();
  const getMutationModel = () => env.CLAUDE_MUTATION_MODEL?.trim() || DEFAULT_CLAUDE_MUTATION_MODEL;
  const getBuilderMaxTokens = () =>
    Math.min(32_000, Math.max(4000, Number(env.CLAUDE_BUILDER_MAX_TOKENS) || DEFAULT_BUILDER_MAX_TOKENS));
  const getBuilderTimeoutMs = () =>
    Math.max(30_000, Number(env.CLAUDE_BUILDER_TIMEOUT_MS) || DEFAULT_BUILDER_TIMEOUT_MS);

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
    getBuilderModel,
    getMutationModel,

    async analyzeScene({ imageBase64, mimeType, sceneHint, strokes, captureMode }: SceneAnalysisInput) {
      const client = requireClient();
      const model = getVisionModel();
      const modeLine =
        captureMode === 'doodle' || (strokes && strokes.length > 0)
          ? 'Mode: HAND-DRAWN DOODLE (the drawn lines are solid walkable collision geometry; anchor spawn, goal, collectibles, trampolines, hazards, and portals directly ON the drawn parts — do NOT create generic floating ledges).'
          : captureMode === 'webcam' || captureMode === 'upload'
            ? 'Mode: REAL-WORLD PHOTO (map tight boxes directly onto real visible objects in the photo so the player walks and jumps across them).'
            : 'Analyze this scene and map all key interactive objects.';

      const hintLine = sceneHint
        ? `Optional context from player: "${sceneHint.slice(0, 180)}".`
        : '';
      const strokeSummary = strokes && strokes.length > 0 ? describeStrokesForVisionPrompt(strokes) : '';
      const promptText = [
        modeLine,
        hintLine,
        strokeSummary,
        'Call emit_level_blueprint now (or output only raw JSON matching its schema).',
      ]
        .filter(Boolean)
        .join(' ');

      const raw = await runStructuredMessage(client, LEVEL_BLUEPRINT_TOOL, {
        model,
        max_tokens: 1800,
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
                text: promptText,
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

    async directGameConcept({ imageBase64, mimeType, filters, sceneHint }: GameDirectorInput) {
      const client = requireClient();
      const model = getVisionModel();
      const { system, userText } = composeDirectorPrompt(filters, sceneHint);

      const raw = await runStructuredMessage(client, EMIT_GAME_CONCEPT_TOOL, {
        model,
        max_tokens: 2600,
        system,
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
                text: userText,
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

    async buildGameHtml({ concept, filters, onProgress }: GameBuilderInput) {
      const client = requireClient();
      const model = getBuilderModel();
      const maxTokens = getBuilderMaxTokens();
      const timeout = getBuilderTimeoutMs();
      const { system, userText } = composeBuilderPrompt(concept, filters);

      const params: Anthropic.MessageCreateParamsNonStreaming = {
        model,
        max_tokens: maxTokens,
        system,
        messages: [
          {
            role: 'user',
            content: userText,
          },
        ],
      };

      const streamFn = (client.messages as unknown as { stream?: Anthropic['messages']['stream'] }).stream;
      if (typeof streamFn === 'function') {
        const stream = streamFn.call(client.messages, params, { timeout });
        let chars = 0;
        let newlines = 0;
        let lastEmittedChars = 0;
        stream.on('text', (delta: string) => {
          chars += delta.length;
          for (let i = 0; i < delta.length; i++) {
            if (delta.charCodeAt(i) === 10) newlines += 1;
          }
          if (onProgress && chars - lastEmittedChars >= 450) {
            lastEmittedChars = chars;
            onProgress({ chars, estimatedLines: newlines + 1 });
          }
        });
        const finalMsg = await stream.finalMessage();
        const html = extractTextFromClaudeMessage(finalMsg);
        if (onProgress) {
          onProgress({ chars: html.length, estimatedLines: html.split('\n').length });
        }
        return { html, model, source: 'claude' };
      }

      const message = await client.messages.create(params, { timeout });
      const html = extractTextFromClaudeMessage(message);
      if (onProgress) {
        onProgress({ chars: html.length, estimatedLines: html.split('\n').length });
      }
      return { html, model, source: 'claude' };
    },

    async repairGameHtml({ html: brokenHtml, error, concept, filters }: GameRepairInput) {
      const client = requireClient();
      const model = getBuilderModel();
      const maxTokens = getBuilderMaxTokens();
      const timeout = getBuilderTimeoutMs();
      const { system, userText } = composeRepairPrompt(brokenHtml, error, concept, filters);

      const message = await client.messages.create(
        {
          model,
          max_tokens: maxTokens,
          system,
          messages: [
            {
              role: 'user',
              content: userText,
            },
          ],
        },
        { timeout },
      );

      const repairedHtml = extractTextFromClaudeMessage(message);
      return {
        html: repairedHtml,
        model,
        source: 'claude',
      };
    },
  };
}
