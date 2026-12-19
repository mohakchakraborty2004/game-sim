// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  buildBuilderKnowledgeBlock,
  buildDirectorKnowledgeBlock,
  buildPlayerDirectivesBlock,
  CAMERA_BLUEPRINTS,
  composeBuilderPrompt,
  composeDirectorPrompt,
  composeRepairPrompt,
  EMIT_GAME_CONCEPT_TOOL,
  GENRE_PLAYBOOKS,
  SHOWCASE_REFERENCES,
  STAGE1_DIRECTOR_MASTER_PROMPT,
  STAGE2_BUILDER_MASTER_PROMPT,
  VISUAL_STYLE_CRAFT,
} from './gamePrompts';
import {
  CONCRETE_CAMERA_VIEWS,
  CONCRETE_GENRES,
  CONCRETE_GRAPHICS_STYLES,
} from '../../shared/types';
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
    expect(repair.system).toContain('GENRE CONTEXT (One-Tap Flyer)');
    expect(repair.userText).toContain('ReferenceError: foo');
    expect(repair.userText).toContain('BROKEN HTML:');
  });

  it('maintains complete knowledge base entries for all 8 genres, 4 camera views, 6 graphics styles, and researched showcases', () => {
    expect(SHOWCASE_REFERENCES.length).toBeGreaterThanOrEqual(5);

    for (const genre of CONCRETE_GENRES) {
      const pb = GENRE_PLAYBOOKS[genre];
      expect(pb).toBeDefined();
      expect(pb.referenceGames.length).toBeGreaterThanOrEqual(3);
      expect(pb.subArchetypes.length).toBeGreaterThanOrEqual(3);
      expect(pb.corePhysics.length).toBeGreaterThanOrEqual(2);
      expect(pb.proceduralSpawning.length).toBeGreaterThanOrEqual(2);
      expect(pb.riskRewardAndJuice.length).toBeGreaterThanOrEqual(2);
      expect(pb.commonPitfallsToAvoid.length).toBeGreaterThanOrEqual(2);
    }

    for (const cam of CONCRETE_CAMERA_VIEWS) {
      expect(CAMERA_BLUEPRINTS[cam].renderingRecipe.length).toBeGreaterThanOrEqual(3);
    }

    for (const style of CONCRETE_GRAPHICS_STYLES) {
      expect(VISUAL_STYLE_CRAFT[style].canvasRecipe.length).toBeGreaterThanOrEqual(2);
      expect(VISUAL_STYLE_CRAFT[style].snapImageUsage.length).toBeGreaterThan(20);
    }
  });

  it('injects curated archetype catalog into Stage 1 and targeted genre/camera/style/audio playbooks into Stage 2', () => {
    const autoDirectorKb = buildDirectorKnowledgeBlock({});
    expect(autoDirectorKb).toContain('js13kGames');
    expect(autoDirectorKb).toContain('PICO-8');
    expect(autoDirectorKb).toContain('RESEARCHED SHOWCASE PATTERNS');
    expect(autoDirectorKb).toContain('https://poki.com/en/g/subway-surfers');
    expect(autoDirectorKb).toContain('OutRun');
    expect(autoDirectorKb).toContain('Doodle Jump');
    expect(autoDirectorKb).not.toContain('SELECTED GENRE DEEP REFERENCE');

    const racerDirector = composeDirectorPrompt({ genre: 'lane_racer' });
    expect(racerDirector.system).toContain('SELECTED GENRE DEEP REFERENCE (Lane Racer)');
    expect(racerDirector.system).toContain('OutRun');

    // Stage 2 for Lane Racer + Pseudo-3D + Neon Vector gets OutRun projection math, NOT Doodle Jump bounce rules
    const racerConcept = buildMockGameConcept({
      genre: 'lane_racer',
      cameraView: 'pseudo_3d_lanes',
      graphicsStyle: 'neon_vector',
    });
    const racerKb = buildBuilderKnowledgeBlock(racerConcept);
    expect(racerKb).toContain('GAME BUILDER ENGINEERING PLAYBOOK — LANE RACER');
    expect(racerKb).toContain('scale = cameraDepth / z');
    expect(racerKb).toContain('VISUAL STYLE CRAFT (Neon Vector)');
    expect(racerKb).toContain("Jake Gordon's JavaScript Racer: curves");
    expect(racerKb).toContain('CrazyGames: Moto X3M');
    expect(racerKb).toContain('DynamicsCompressorNode');
    expect(racerKb).not.toContain('Doodle Jump');

    const shooterConcept = buildMockGameConcept({ genre: 'shoot_em_up' });
    const shooterKb = buildBuilderKnowledgeBlock(shooterConcept);
    expect(shooterKb).toContain('Newgrounds: Geometry Arena');
    expect(shooterKb).toContain('itch.io: CrossGunr D+');
    expect(shooterKb).not.toContain('CrazyGames: Moto X3M');

    const racerBuilder = composeBuilderPrompt(racerConcept, { genre: 'lane_racer' });
    expect(racerBuilder.system).toContain(racerKb);
    // Explicit PLAYER DIRECTIVES block remains after the knowledge base so user overrides always win
    expect(
      racerBuilder.system.indexOf('PLAYER DIRECTIVES (override your own choices):'),
    ).toBeGreaterThan(racerBuilder.system.indexOf('GAME BUILDER ENGINEERING PLAYBOOK'));

    // Stage 2 for Vertical Jumper + Vertical Scroller + Pixel Art gets Doodle Jump physics, NOT OutRun road curves
    const jumperConcept = buildMockGameConcept({
      genre: 'vertical_jumper',
      cameraView: 'vertical_scroller',
      graphicsStyle: 'pixel_art_8bit',
    });
    const jumperKb = buildBuilderKnowledgeBlock(jumperConcept);
    expect(jumperKb).toContain('GAME BUILDER ENGINEERING PLAYBOOK — VERTICAL JUMPER');
    expect(jumperKb).toContain('Doodle Jump');
    expect(jumperKb).toContain('imageSmoothingEnabled = false');
    expect(jumperKb).not.toContain('OutRun');
  });
});
