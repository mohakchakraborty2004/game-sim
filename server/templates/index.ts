import type { ConcreteGenre, FallbackTemplateId, GameConcept } from '../../shared/types.js';
import { buildDodgerHtml } from './dodger.js';
import { buildLaneRunnerHtml } from './laneRunner.js';
import { buildOneTapFlyerHtml } from './oneTapFlyer.js';
import { buildVerticalJumperHtml } from './verticalJumper.js';

export const FALLBACK_TEMPLATE_IDS: readonly FallbackTemplateId[] = [
  'lane_runner',
  'one_tap_flyer',
  'dodger',
  'vertical_jumper',
] as const;

export function selectTemplateForGenre(genre: ConcreteGenre): FallbackTemplateId {
  switch (genre) {
    case 'endless_runner':
    case 'lane_racer':
    case 'rhythm_dash':
      return 'lane_runner';
    case 'one_tap_flyer':
      return 'one_tap_flyer';
    case 'vertical_jumper':
      return 'vertical_jumper';
    case 'shoot_em_up':
    case 'dodge_survive':
    case 'catch_collect':
    default:
      return 'dodger';
  }
}

export function buildTemplateGameById(templateId: FallbackTemplateId, concept: GameConcept): string {
  switch (templateId) {
    case 'lane_runner':
      return buildLaneRunnerHtml(concept);
    case 'one_tap_flyer':
      return buildOneTapFlyerHtml(concept);
    case 'vertical_jumper':
      return buildVerticalJumperHtml(concept);
    case 'dodger':
    default:
      return buildDodgerHtml(concept);
  }
}

export function buildTemplateGameForConcept(concept: GameConcept): {
  templateId: FallbackTemplateId;
  html: string;
} {
  const templateId = selectTemplateForGenre(concept.genre);
  return {
    templateId,
    html: buildTemplateGameById(templateId, concept),
  };
}
