import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ArcadePlayStage } from '../components/ArcadePlayStage';
import { DEFAULT_GAME_FILTERS } from '../../../shared/types';
import { buildMockGameConcept, buildMockMutation, buildMockSceneBlueprint } from '../../../server/mockAi';
import { buildTemplateGameForConcept } from '../../../server/templates';
import {
  enforceLevelGuardrails,
  SANDBOX_CSP_POLICY,
  sanitizeMutationResponse,
  validateAndSanitizeGameConcept,
} from '../../../shared/guardrails';
import type { BrowserSpeechRecognition, BrowserSpeechRecognitionEvent } from '../lib/browserSupport';

class MockSpeechRecognition implements BrowserSpeechRecognition {
  public static instances: MockSpeechRecognition[] = [];

  public continuous = false;
  public interimResults = false;
  public lang = '';
  public maxAlternatives = 1;
  public onstart: (() => void) | null = null;
  public onend: (() => void) | null = null;
  public onerror: ((event: { error: string }) => void) | null = null;
  public onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null = null;

  public start = vi.fn(() => {
    this.onstart?.();
  });
  public stop = vi.fn(() => {
    this.onend?.();
  });
  public abort = vi.fn(() => {
    this.onend?.();
  });

  constructor() {
    MockSpeechRecognition.instances.push(this);
  }

  public emitTranscript(transcript: string, isFinal: boolean) {
    const event: BrowserSpeechRecognitionEvent = {
      resultIndex: 0,
      results: {
        length: 1,
        0: {
          isFinal,
          length: 1,
          0: { transcript, confidence: 0.96 },
        },
      },
    };
    this.onresult?.(event);
  }
}

describe('End-to-end Snap & Play flow and resource cleanup', () => {
  const closeAudioSpy = vi.fn(async () => {});
  const stopTrackSpy = vi.fn();
  const cancelRafSpy = vi.spyOn(window, 'cancelAnimationFrame');
  const OriginalImage = window.Image;
  let rafCounter = 1;

  beforeEach(() => {
    MockSpeechRecognition.instances = [];
    closeAudioSpy.mockClear();
    stopTrackSpy.mockClear();
    cancelRafSpy.mockClear();

    // Ensure normalizeImageToDataUrl completes deterministically in jsdom
    class MockImage {
      public naturalWidth = 960;
      public naturalHeight = 540;
      public onload: (() => void) | null = null;
      public onerror: (() => void) | null = null;
      private _src = '';
      get src() {
        return this._src;
      }
      set src(val: string) {
        this._src = val;
        queueMicrotask(() => this.onload?.());
      }
    }
    (window as unknown as { Image: unknown }).Image = MockImage;

    // Mock SpeechRecognition
    (window as unknown as { SpeechRecognition: unknown }).SpeechRecognition = MockSpeechRecognition;

    // Mock AudioContext (used by both ArcadeSoundEngine and mic AnalyserNode)
    class MockAudioContext {
      public state = 'running';
      public currentTime = 0;
      public destination = {};
      public resume = vi.fn(async () => {});
      public close = closeAudioSpy;
      public createOscillator = vi.fn(() => ({
        type: 'sine',
        frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      }));
      public createGain = vi.fn(() => ({
        gain: {
          setValueAtTime: vi.fn(),
          linearRampToValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
      }));
      public createBiquadFilter = vi.fn(() => ({
        type: 'lowpass',
        frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
        connect: vi.fn(),
      }));
      public createMediaStreamSource = vi.fn(() => ({
        connect: vi.fn(),
        disconnect: vi.fn(),
      }));
      public createAnalyser = vi.fn(() => ({
        fftSize: 64,
        smoothingTimeConstant: 0.72,
        frequencyBinCount: 32,
        getByteFrequencyData: vi.fn(),
        disconnect: vi.fn(),
      }));
    }
    (window as unknown as { AudioContext: unknown }).AudioContext = MockAudioContext;

    // Mock getUserMedia for mic waveform meter & webcam
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn(async () => ({
          getTracks: () => [{ stop: stopTrackSpy }],
        })),
      },
    });

    // Mock requestAnimationFrame (non-recursing so tests stay deterministic)
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => ++rafCounter);

    // Mock fetch for /api/health and /api/mutate-rules (backed by shared mock mutator + guardrails)
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/health')) {
        return new Response(
          JSON.stringify({
            status: 'ok',
            anthropicKeySet: true,
            claudeConfigured: true,
            mockApis: true,
            visionModel: 'claude-sonnet-5-5',
            builderModel: 'claude-sonnet-5-5',
            mutationModel: 'claude-haiku-5-5',
            models: {
              vision: { id: 'claude-sonnet-5-5', configured: true },
              builder: { id: 'claude-sonnet-5-5', configured: true },
              mutation: { id: 'claude-haiku-5-5', configured: true },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/generate-game')) {
        const body = JSON.parse(String(init?.body || '{}'));
        const concept = buildMockGameConcept(body.filters, body.sceneHint);
        const { html, templateId } = buildTemplateGameForConcept(concept);
        const sse = [
          `data: ${JSON.stringify({ type: 'status', stage: 'director', message: 'Studying image…', progress: 15 })}`,
          `data: ${JSON.stringify({ type: 'concept', concept, model: 'claude-sonnet-5-5 (mock)', source: 'mock', latencyMs: 42 })}`,
          `data: ${JSON.stringify({ type: 'progress', stage: 'builder', chars: html.length, estimatedLines: html.split('\n').length, message: 'Coding game…', progress: 80 })}`,
          `data: ${JSON.stringify({ type: 'complete', concept, html, source: 'mock', fallbackUsed: false, directorModel: 'claude-sonnet-5-5 (mock)', builderModel: 'claude-sonnet-5-5 (mock)', totalLatencyMs: 95, templateId })}`,
        ].join('\n\n') + '\n\n';
        return new Response(sse, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        });
      }
      if (url.endsWith('/api/repair-game')) {
        const body = JSON.parse(String(init?.body || '{}'));
        const concept = validateAndSanitizeGameConcept(body.concept, body.filters);
        const { html, templateId } = buildTemplateGameForConcept(concept);
        const fallbackUsed = Boolean(body.forceTemplate);
        return new Response(
          JSON.stringify({
            html,
            model: fallbackUsed ? undefined : 'claude-sonnet-5-5 (mock)',
            source: fallbackUsed ? 'template' : 'mock',
            latencyMs: 35,
            fallbackUsed,
            ...(fallbackUsed ? { templateId } : {}),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/analyze-scene')) {
        const body = JSON.parse(String(init?.body || '{}'));
        const raw = buildMockSceneBlueprint(body.sceneHint, body.strokes);
        const bp = enforceLevelGuardrails(raw, 145, 'mock', 'claude-sonnet-5-5 (mock)', {
          strokes: body.strokes,
          captureMode: body.captureMode,
        });
        return new Response(JSON.stringify(bp), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/mutate-rules')) {
        const body = JSON.parse(String(init?.body || '{}'));
        const raw = buildMockMutation(body.phrase, body.gameRules, body.objects);
        const sanitized = sanitizeMutationResponse(raw, 118, 'claude-haiku-5-5 (mock)', 'mock');
        return new Response(JSON.stringify(sanitized), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: 'Not found', code: 'NOT_FOUND' }), { status: 404 });
    });
  });

  afterEach(() => {
    (window as unknown as { Image: unknown }).Image = OriginalImage;
    vi.restoreAllMocks();
  });

  it('plays sample scene, ignores filler speech "whoa nice", applies chained mutations, and cleans up on unmount', async () => {
    render(<App />);

    // Switch to Classic Level mode
    fireEvent.click(screen.getByRole('tab', { name: /classic level/i }));

    // 1. Launch built-in sample scene ("Messy Desk")
    const deskCard = await screen.findByTestId('sample-card-messy-desk');
    const playBtn = deskCard.querySelector('button');
    expect(playBtn).toBeTruthy();
    fireEvent.click(playBtn!);

    // Verify Play Mode opened with Vision/Sample badge & continuous Live SpeechRecognition active
    expect(await screen.findByTestId('vision-badge')).toHaveTextContent('8 objects mapped');
    await waitFor(() => {
      expect(MockSpeechRecognition.instances.length).toBeGreaterThanOrEqual(1);
    });
    const rec = MockSpeechRecognition.instances[0];
    expect(rec.continuous).toBe(true);
    expect(rec.interimResults).toBe(true);
    expect(rec.start).toHaveBeenCalled();

    // Baseline gravity
    expect(screen.getByTestId('stat-gravity')).toHaveTextContent('1650');

    // 2. Filler speech "whoa nice" -> ignored, physics untouched
    await act(async () => {
      rec.emitTranscript('whoa nice', true);
    });
    await waitFor(() => {
      expect(screen.getByTestId('mutation-feed')).toHaveTextContent('Ignored casual filler');
    });
    expect(screen.getByTestId('stat-gravity')).toHaveTextContent('1650');

    // 3. Chained live mutations:
    //    (a) "zero gravity!" via voice
    await act(async () => {
      rec.emitTranscript('zero gravity!', true);
    });
    await waitFor(() => {
      expect(screen.getByTestId('stat-gravity')).toHaveTextContent('240');
    });
    expect(screen.getByTestId('claude-latency-badge')).toHaveTextContent('⚡ Claude mutated in 118ms');

    //    (b) "turn the coffee mug into a laser turret!" via voice
    await act(async () => {
      rec.emitTranscript('turn the coffee mug into a laser turret!', true);
    });
    await waitFor(() => {
      expect(screen.getByTestId('mutation-feed')).toHaveTextContent('COFFEE MUG ARMED WITH LASERS');
    });

    //    (c) "floor is lava and spawn a chaser!" via text command bar
    const input = screen.getByLabelText('Rule mutation command');
    fireEvent.change(input, { target: { value: 'floor is lava and spawn a chaser!' } });
    fireEvent.submit(input.closest('form')!);
    await waitFor(() => {
      expect(screen.getByText('LAVA FLOOR')).toBeInTheDocument();
      expect(screen.getByTestId('stat-enemies')).toHaveTextContent('embers · 1');
    });

    //    (d) "reset rules" restores baseline physics and clears lava/enemies
    await act(async () => {
      rec.emitTranscript('reset rules', true);
    });
    await waitFor(() => {
      expect(screen.getByTestId('stat-gravity')).toHaveTextContent('1650');
      expect(screen.getByTestId('stat-enemies')).toHaveTextContent('none · 0');
    });

    // 4. Unmount Play Mode (click Scenes back button) -> verify full cleanup with no leaks
    fireEvent.click(screen.getByRole('button', { name: /scenes/i }));
    await waitFor(() => {
      expect(screen.getByTestId('sample-card-messy-desk')).toBeInTheDocument();
    });

    // SpeechRecognition stopped/aborted & handlers cleared so it cannot restart
    expect(rec.abort).toHaveBeenCalled();
    expect(rec.onend).toBeNull();
    expect(rec.onresult).toBeNull();

    // AudioContext(s) closed, MediaStream tracks stopped, and rAF loop cancelled
    expect(closeAudioSpy).toHaveBeenCalled();
    expect(stopTrackSpy).toHaveBeenCalled();
    expect(cancelRafSpy).toHaveBeenCalled();
  });

  it('triggers interim >=2 word phrases after ~550ms silence debounce and deduplicates matching final transcript', async () => {
    render(<App />);

    fireEvent.click(screen.getByRole('tab', { name: /classic level/i }));

    const deskCard = await screen.findByTestId('sample-card-messy-desk');
    fireEvent.click(deskCard.querySelector('button')!);
    await waitFor(() => expect(MockSpeechRecognition.instances.length).toBeGreaterThanOrEqual(1));
    const rec = MockSpeechRecognition.instances[0];

    const fetchSpy = vi.mocked(globalThis.fetch);
    const beforeCalls = fetchSpy.mock.calls.filter(([u]) => String(u).endsWith('/api/mutate-rules')).length;

    // Emit interim phrase (not final yet) -> should fire after ~550ms debounce
    await act(async () => {
      rec.emitTranscript('neon rain', false);
    });

    await waitFor(
      () => {
        expect(screen.getByTestId('stat-enemies')).toHaveTextContent('neon_rain · 0');
      },
      { timeout: 1500 },
    );

    const afterInterimCalls = fetchSpy.mock.calls.filter(([u]) =>
      String(u).endsWith('/api/mutate-rules'),
    ).length;
    expect(afterInterimCalls).toBe(beforeCalls + 1);

    // Now browser emits the matching isFinal transcript -> must be deduplicated (no duplicate call!)
    await act(async () => {
      rec.emitTranscript('neon rain', true);
    });
    const afterFinalCalls = fetchSpy.mock.calls.filter(([u]) =>
      String(u).endsWith('/api/mutate-rules'),
    ).length;
    expect(afterFinalCalls).toBe(beforeCalls + 1);
  });

  it('captures vector strokes from Quick Doodle Pad, sends them to /api/analyze-scene, and launches PlayStage with drawn surfaces', async () => {
    render(<App />);

    fireEvent.click(screen.getByRole('tab', { name: /classic level/i }));

    // Switch to Quick Doodle Pad tab
    fireEvent.click(screen.getByRole('button', { name: /quick doodle pad/i }));

    const canvas = document.querySelector('canvas') as HTMLCanvasElement;
    expect(canvas).toBeTruthy();

    // Mock bounding rect & toDataURL in jsdom
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 960,
      bottom: 540,
      width: 960,
      height: 540,
      toJSON: () => ({}),
    });
    vi.spyOn(canvas, 'toDataURL').mockReturnValue(
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    );

    // Draw a sloped truck-like stroke across the doodle canvas
    fireEvent.pointerDown(canvas, { clientX: 120, clientY: 420, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 420, clientY: 420, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 600, clientY: 220, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 780, clientY: 220, pointerId: 1 });
    fireEvent.pointerUp(canvas, { pointerId: 1 });

    // Submit doodle to /api/analyze-scene
    const submitBtn = screen.getByRole('button', { name: /capture doodle/i });
    expect(submitBtn).not.toBeDisabled();
    fireEvent.click(submitBtn);

    // Verify Play Mode opened with drawn surface count badge
    const badge = await screen.findByTestId('vision-badge');
    expect(badge.textContent).toMatch(/surfaces/i);
    expect(badge.textContent).toMatch(/objects mapped/i);

    // Verify /api/analyze-scene payload contained captured vector strokes & captureMode='doodle'
    const fetchSpy = vi.mocked(globalThis.fetch);
    const analyzeCall = fetchSpy.mock.calls.find(([u]) => String(u).endsWith('/api/analyze-scene'));
    expect(analyzeCall).toBeDefined();
    const sentBody = JSON.parse(String(analyzeCall?.[1]?.body || '{}'));
    expect(sentBody.captureMode).toBe('doodle');
    expect(Array.isArray(sentBody.strokes)).toBe(true);
    expect(sentBody.strokes.length).toBe(1);
    expect(sentBody.strokes[0].points.length).toBeGreaterThanOrEqual(4);
  });

  it('runs the default Endless Arcade flow with 6 filters, sandboxed iframe (no allow-same-origin), CSP + SNAP_IMAGE injection, score/ready/error protocol, repair pass, and remix', async () => {
    render(<App />);

    // Default mode is Endless Arcade with 6 filters defaulting to Auto
    const genreSelect = screen.getByLabelText('Genre filter') as HTMLSelectElement;
    const cameraSelect = screen.getByLabelText('Camera view filter') as HTMLSelectElement;
    const graphicsSelect = screen.getByLabelText('Graphics style filter') as HTMLSelectElement;
    const colorSelect = screen.getByLabelText('Color grading filter') as HTMLSelectElement;
    const vibeSelect = screen.getByLabelText('Vibe level filter') as HTMLSelectElement;
    const diffSelect = screen.getByLabelText('Difficulty filter') as HTMLSelectElement;

    expect(genreSelect.value).toBe('auto');
    expect(cameraSelect.value).toBe('auto');
    expect(graphicsSelect.value).toBe('auto');
    expect(colorSelect.value).toBe('auto');
    expect(vibeSelect.value).toBe('auto');
    expect(diffSelect.value).toBe('auto');

    // Select custom filters
    fireEvent.change(genreSelect, { target: { value: 'lane_racer' } });
    fireEvent.change(colorSelect, { target: { value: 'synthwave' } });
    fireEvent.change(vibeSelect, { target: { value: 'full_brainrot' } });

    // Generate Game from sample scene
    const deskCard = await screen.findByTestId('sample-card-messy-desk');
    const generateBtn = deskCard.querySelector('button');
    expect(generateBtn).toBeTruthy();
    fireEvent.click(generateBtn!);

    // Verify sandboxed iframe mounts with strict sandbox="allow-scripts" (NO allow-same-origin!)
    const iframe = (await screen.findByTestId('arcade-game-iframe')) as HTMLIFrameElement;
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts');
    expect(iframe.getAttribute('sandbox')).not.toContain('allow-same-origin');

    // Verify CSP meta tag + window.SNAP_IMAGE injected into srcdoc
    const srcdoc = iframe.getAttribute('srcdoc') || '';
    expect(srcdoc).toContain(SANDBOX_CSP_POLICY);
    expect(srcdoc).toContain('window.SNAP_IMAGE=');

    // Verify /api/generate-game received our chosen filters
    const fetchSpy = vi.mocked(globalThis.fetch);
    const genCall = fetchSpy.mock.calls.find(([u]) => String(u).endsWith('/api/generate-game'));
    expect(genCall).toBeDefined();
    const sentGenBody = JSON.parse(String(genCall?.[1]?.body || '{}'));
    expect(sentGenBody.filters).toMatchObject({
      genre: 'lane_racer',
      colorGrading: 'synthwave',
      vibe: 'full_brainrot',
    });

    // Allow React effects in ArcadePlayStage to attach message listeners, then simulate iframe host protocol
    await act(async () => {
      await Promise.resolve();
    });
    const focusSpy = vi.spyOn(iframe, 'focus');
    await act(async () => {
      window.dispatchEvent(
        new window.MessageEvent('message', {
          data: { type: 'snap:ready' },
          source: iframe.contentWindow,
        }),
      );
      window.dispatchEvent(
        new window.MessageEvent('message', {
          data: { type: 'snap:score', score: 420, best: 690 },
          source: iframe.contentWindow,
        }),
      );
    });
    expect(screen.getByTestId('arcade-score-pill')).toHaveTextContent('420');
    expect(screen.getByTestId('arcade-score-pill')).toHaveTextContent('BEST 690');
    expect(focusSpy).toHaveBeenCalled();

    // Simulate a runtime snap:error -> should trigger ONE /api/repair-game call
    await act(async () => {
      window.dispatchEvent(
        new window.MessageEvent('message', {
          data: { type: 'snap:error', message: 'ReferenceError: boom is not defined' },
          source: iframe.contentWindow,
        }),
      );
    });

    await waitFor(() => {
      const repairCalls = fetchSpy.mock.calls.filter(([u]) => String(u).endsWith('/api/repair-game'));
      expect(repairCalls.length).toBe(1);
    });

    // Simulate a second snap:error after repair -> should fall back to built-in template (forceTemplate: true)
    const repairedIframe = screen.getByTestId('arcade-game-iframe') as HTMLIFrameElement;
    await act(async () => {
      window.dispatchEvent(
        new window.MessageEvent('message', {
          data: { type: 'snap:error', message: 'Still broken after repair' },
          source: repairedIframe.contentWindow,
        }),
      );
    });

    await waitFor(() => {
      const repairCalls = fetchSpy.mock.calls.filter(([u]) => String(u).endsWith('/api/repair-game'));
      expect(repairCalls.length).toBe(2);
      const secondBody = JSON.parse(String(repairCalls[1]?.[1]?.body || '{}'));
      expect(secondBody.forceTemplate).toBe(true);
    });
    expect(screen.getByTestId('arcade-source-badge')).toHaveTextContent('Built-in Template');

    // Verify Remix opens FilterPanel and Regenerate triggers another /api/generate-game call
    fireEvent.click(screen.getByRole('button', { name: /remix/i }));
    const remixGenre = screen.getByLabelText('Genre filter') as HTMLSelectElement;
    fireEvent.change(remixGenre, { target: { value: 'one_tap_flyer' } });
    fireEvent.click(screen.getByRole('button', { name: /remix game/i }));

    await waitFor(() => {
      const genCalls = fetchSpy.mock.calls.filter(([u]) => String(u).endsWith('/api/generate-game'));
      expect(genCalls.length).toBe(2);
      const remixBody = JSON.parse(String(genCalls[1]?.[1]?.body || '{}'));
      expect(remixBody.filters.genre).toBe('one_tap_flyer');
    });
  });

  it('triggers one repair pass and then falls back to a template if snap:ready never arrives within timeout', async () => {
    const concept = buildMockGameConcept({ genre: 'one_tap_flyer' }, 'bird');
    const { html } = buildTemplateGameForConcept(concept);
    const pngDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

    render(
      <ArcadePlayStage
        readyTimeoutMs={60}
        onBack={() => {}}
        onRegenerate={() => {}}
        session={{
          imageDataUrl: pngDataUrl,
          sandboxImageDataUrl: pngDataUrl,
          filters: { ...DEFAULT_GAME_FILTERS },
          concept,
          html,
          source: 'claude',
          fallbackUsed: false,
          directorModel: 'claude-sonnet-5-5',
          builderModel: 'claude-sonnet-5-5',
          totalLatencyMs: 250,
        }}
      />,
    );

    const fetchSpy = vi.mocked(globalThis.fetch);
    await waitFor(
      () => {
        const repairCalls = fetchSpy.mock.calls.filter(([u]) => String(u).endsWith('/api/repair-game'));
        expect(repairCalls.length).toBe(2);
        const firstBody = JSON.parse(String(repairCalls[0]?.[1]?.body || '{}'));
        const secondBody = JSON.parse(String(repairCalls[1]?.[1]?.body || '{}'));
        expect(firstBody.forceTemplate).toBe(false);
        expect(firstBody.error).toMatch(/snap:ready/i);
        expect(secondBody.forceTemplate).toBe(true);
      },
      { timeout: 1500 },
    );

    expect(screen.getByTestId('arcade-source-badge')).toHaveTextContent('Built-in Template');
  });

  it('strictly ignores snap:* messages whose event.source is null or not the game iframe contentWindow', async () => {
    const concept = buildMockGameConcept({ genre: 'lane_racer' }, 'car');
    const { html } = buildTemplateGameForConcept(concept);
    const pngDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

    render(
      <ArcadePlayStage
        readyTimeoutMs={8000}
        onBack={() => {}}
        onRegenerate={() => {}}
        session={{
          imageDataUrl: pngDataUrl,
          sandboxImageDataUrl: pngDataUrl,
          filters: { ...DEFAULT_GAME_FILTERS },
          concept,
          html,
          source: 'claude',
          fallbackUsed: false,
          directorModel: 'claude-sonnet-5-5',
          builderModel: 'claude-sonnet-5-5',
          totalLatencyMs: 250,
        }}
      />,
    );

    const iframe = screen.getByTestId('arcade-game-iframe') as HTMLIFrameElement;
    const fetchSpy = vi.mocked(globalThis.fetch);

    // Send spurious messages with source=null and source=window (not iframe.contentWindow)
    await act(async () => {
      window.dispatchEvent(new window.MessageEvent('message', { data: { type: 'snap:ready' }, source: null }));
      window.dispatchEvent(
        new window.MessageEvent('message', {
          data: { type: 'snap:score', score: 9999, best: 9999 },
          source: null,
        }),
      );
      window.dispatchEvent(
        new window.MessageEvent('message', {
          data: { type: 'snap:error', message: 'Spoofed error from parent window' },
          source: window,
        }),
      );
    });

    // None of those spurious messages should take effect (still booting, score untouched, no repair triggered)
    expect(screen.getByText(/booting sandboxed arcade engine/i)).toBeInTheDocument();
    expect(screen.getByTestId('arcade-score-pill')).toHaveTextContent('0');
    expect(screen.getByTestId('arcade-score-pill')).toHaveTextContent('BEST 0');
    const repairCalls = fetchSpy.mock.calls.filter(([u]) => String(u).endsWith('/api/repair-game'));
    expect(repairCalls.length).toBe(0);

    // Legitimate messages from iframe.contentWindow ARE accepted
    await act(async () => {
      window.dispatchEvent(
        new window.MessageEvent('message', {
          data: { type: 'snap:ready' },
          source: iframe.contentWindow,
        }),
      );
      window.dispatchEvent(
        new window.MessageEvent('message', {
          data: { type: 'snap:score', score: 315, best: 315 },
          source: iframe.contentWindow,
        }),
      );
    });
    expect(screen.queryByText(/booting sandboxed arcade engine/i)).not.toBeInTheDocument();
    expect(screen.getByTestId('arcade-score-pill')).toHaveTextContent('315');
  });
});
