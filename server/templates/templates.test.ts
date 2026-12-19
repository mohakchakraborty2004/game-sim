// @vitest-environment node
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { CONCRETE_GENRES, type FallbackTemplateId } from '../../shared/types';
import { assertSafeGameHtml, prepareSandboxedGameHtml, SANDBOX_CSP_POLICY } from '../../shared/guardrails';
import { buildMockGameConcept } from '../mockAi';
import {
  buildTemplateGameById,
  FALLBACK_TEMPLATE_IDS,
  selectTemplateForGenre,
} from './index';

const SAMPLE_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

function createCanvas2DMock() {
  const noop = () => {};
  return {
    save: noop,
    restore: noop,
    translate: noop,
    scale: noop,
    rotate: noop,
    setTransform: noop,
    fillRect: noop,
    strokeRect: noop,
    clearRect: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    quadraticCurveTo: noop,
    arc: noop,
    ellipse: noop,
    rect: noop,
    roundRect: noop,
    clip: noop,
    fill: noop,
    stroke: noop,
    setLineDash: noop,
    fillText: noop,
    drawImage: noop,
    measureText: (t: string) => ({ width: t.length * 8 }),
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    font: '12px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    globalAlpha: 1,
    shadowColor: 'transparent',
    shadowBlur: 0,
    lineDashOffset: 0,
    imageSmoothingEnabled: true,
  };
}

describe('Built-in fallback arcade templates', () => {
  it('routes every concrete genre to one of the 4 built-in templates', () => {
    for (const genre of CONCRETE_GENRES) {
      const tpl = selectTemplateForGenre(genre);
      expect(FALLBACK_TEMPLATE_IDS).toContain(tpl);
    }
  });

  const templateCases: Array<{
    templateId: FallbackTemplateId;
    genre: (typeof CONCRETE_GENRES)[number];
    graphicsStyle: 'pixel_art_8bit' | 'your_doodle' | 'retro_crt_arcade' | 'neon_vector';
    colorGrading: 'synthwave' | 'game_boy_green' | 'vaporwave_acid' | 'high_contrast_comic';
  }> = [
    { templateId: 'lane_runner', genre: 'lane_racer', graphicsStyle: 'your_doodle', colorGrading: 'synthwave' },
    { templateId: 'one_tap_flyer', genre: 'one_tap_flyer', graphicsStyle: 'pixel_art_8bit', colorGrading: 'game_boy_green' },
    { templateId: 'dodger', genre: 'shoot_em_up', graphicsStyle: 'retro_crt_arcade', colorGrading: 'vaporwave_acid' },
    { templateId: 'vertical_jumper', genre: 'vertical_jumper', graphicsStyle: 'neon_vector', colorGrading: 'high_contrast_comic' },
  ];

  for (const tc of templateCases) {
    it(`boots "${tc.templateId}" cleanly in jsdom with CSP + SNAP_IMAGE and posts snap:ready without errors`, async () => {
      const concept = buildMockGameConcept({
        genre: tc.genre,
        graphicsStyle: tc.graphicsStyle,
        colorGrading: tc.colorGrading,
      });

      const rawHtml = buildTemplateGameById(tc.templateId, concept);
      // Verify template HTML itself is safe (no external resources)
      expect(() => assertSafeGameHtml(rawHtml)).not.toThrow();

      // Inject host CSP + window.SNAP_IMAGE exactly as the web iframe host does
      const preparedHtml = prepareSandboxedGameHtml(rawHtml, SAMPLE_DATA_URL);
      expect(preparedHtml).toContain(SANDBOX_CSP_POLICY);
      expect(preparedHtml).toContain('window.SNAP_IMAGE=');

      const postedMessages: unknown[] = [];
      const rafCallbacks: Array<(ts: number) => void> = [];

      const dom = new JSDOM(preparedHtml, {
        runScripts: 'dangerously',
        pretendToBeVisual: true,
        beforeParse(win) {
          const mockCtx = createCanvas2DMock();
          Object.defineProperty(win.HTMLCanvasElement.prototype, 'getContext', {
            configurable: true,
            value: () => mockCtx,
          });
          Object.defineProperty(win, 'parent', {
            configurable: true,
            value: {
              postMessage: (msg: unknown) => {
                postedMessages.push(msg);
              },
            },
          });
          win.requestAnimationFrame = (cb: (ts: number) => void) => {
            rafCallbacks.push(cb);
            return rafCallbacks.length;
          };
        },
      });

      try {
        // Verify SNAP_IMAGE was injected into the sandbox window
        expect((dom.window as unknown as { SNAP_IMAGE?: string }).SNAP_IMAGE).toBe(SAMPLE_DATA_URL);

        // Drive initial render frame and a gameplay tick after starting
        expect(rafCallbacks.length).toBeGreaterThanOrEqual(1);
        const firstFrame = rafCallbacks.shift()!;
        firstFrame(16);

        expect(postedMessages).toContainEqual({ type: 'snap:ready' });

        // Simulate pressing Space to start gameplay and advance 2 frames
        dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { code: 'Space', key: ' ' }));
        const secondFrame = rafCallbacks.shift();
        if (secondFrame) secondFrame(32);
        const thirdFrame = rafCallbacks.shift();
        if (thirdFrame) thirdFrame(64);

        const errors = postedMessages.filter(
          (m) => m && typeof m === 'object' && (m as { type?: string }).type === 'snap:error',
        );
        expect(errors).toEqual([]);
      } finally {
        dom.window.close();
      }
    });
  }
});
