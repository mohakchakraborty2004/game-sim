import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { buildMockMutation, buildMockSceneBlueprint } from '../../../server/mockAi';
import { enforceLevelGuardrails, sanitizeMutationResponse } from '../../../shared/guardrails';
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
  let rafCounter = 1;

  beforeEach(() => {
    MockSpeechRecognition.instances = [];
    closeAudioSpy.mockClear();
    stopTrackSpy.mockClear();
    cancelRafSpy.mockClear();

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
            mutationModel: 'claude-haiku-5-5',
            models: {
              vision: { id: 'claude-sonnet-5-5', configured: true },
              mutation: { id: 'claude-haiku-5-5', configured: true },
            },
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
    vi.restoreAllMocks();
  });

  it('plays sample scene, ignores filler speech "whoa nice", applies chained mutations, and cleans up on unmount', async () => {
    render(<App />);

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
});
