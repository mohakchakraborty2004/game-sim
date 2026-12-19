// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  buildPlayerDirectivesBlock,
  composeBuilderPrompt,
  composeDirectorPrompt,
  composeRepairPrompt,
  EMIT_GAME_CONCEPT_TOOL,
  STAGE1_DIRECTOR_MASTER_PROMPT,
  STAGE2_BUILDER_MASTER_PROMPT,
} from './gamePrompts';
import { buildMockGameConcept } from '../mockAi';

describe('Prompt and filter-to-directive composition', () => {
  it('produces an Auto directive summary when all 6 filters are Auto', () => {
    const block = buildPlayerDirectivesBlock({});
    expect(block).toContain('PLAYER DIRECTIVES');
    expect(block).toMatch(/All filters are set to Auto/i);
  });

  it('composes exact directives for Genre, Camera, Graphics (Pixel Art & Your Doodle), Color Grading, Vibe (Full Brainrot safety), and Difficulty', () => {
    const block1 = buildPlayerDirectivesBlock({
      genre: 'lane_racer',
      cameraView: 'pseudo_3d_lanes',
      graphicsStyle: 'pixel_art_8bit',
      colorGrading: 'synthwave',
      vibe: 'full_brainrot',
      difficulty: 'speedrun_ramp',
    });

    expect(block1).toContain('PLAYER DIRECTIVES (override your own choices):');
    expect(block1).toContain('Use genre = "lane_racer"');
    expect(block1).toContain('Use cameraView = "pseudo_3d_lanes"');
    expect(block1).toContain('1/4-resolution offscreen canvas');
    expect(block1).toContain('imageSmoothingEnabled = false');
    expect(block1).toContain('Final palette = [#120826, #ff2a85, #00f0ff, #ffb800, #f5e6ff]');
    expect(block1).toContain('magenta/cyan chromatic split');
    expect(block1).toContain('Use no real people, real brands, hateful or sexual content.');
    expect(block1).toContain('Speedrun Ramp');

    const block2 = buildPlayerDirectivesBlock({
      graphicsStyle: 'your_doodle',
      difficulty: 'zen',
    });
    expect(block2).toContain('window.SNAP_IMAGE crops');
    expect(block2).toContain('wobbly hand-drawn ink outlines');
    expect(block2).toContain('3 lives');
  });

  it('layers PLAYER DIRECTIVES onto both Stage 1 Director and Stage 2 Builder prompts', () => {
    const filters = {
      genre: 'one_tap_flyer' as const,
      colorGrading: 'game_boy_green' as const,
      vibe: 'unhinged' as const,
    };

    const director = composeDirectorPrompt(filters, 'A pigeon flying over pizza');
    expect(director.system).toContain(STAGE1_DIRECTOR_MASTER_PROMPT);
    expect(director.system).toContain('Use genre = "one_tap_flyer"');
    expect(director.system).toContain('Game Boy Green');
    expect(director.userText).toContain('A pigeon flying over pizza');
    expect(EMIT_GAME_CONCEPT_TOOL.name).toBe('emit_game_concept');

    const concept = buildMockGameConcept(filters, 'bird');
    const builder = composeBuilderPrompt(concept, filters);
    expect(builder.system).toContain(STAGE2_BUILDER_MASTER_PROMPT);
    expect(builder.system).toContain('Use genre = "one_tap_flyer"');
    expect(builder.userText).toContain(concept.title);
    expect(builder.userText).toContain('GAME_CONCEPT:');

    const repair = composeRepairPrompt('<html><body>broken</body></html>', 'ReferenceError: foo', concept, filters);
    expect(repair.system).toContain('Fix this bug and return the full corrected HTML');
    expect(repair.userText).toContain('ReferenceError: foo');
    expect(repair.userText).toContain('BROKEN HTML:');
  });
});
