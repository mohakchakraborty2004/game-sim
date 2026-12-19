import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CaptureStage } from '../components/CaptureStage';
import { SAMPLE_SCENES } from '../data/sampleScenes';

const SAMPLE_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

describe('CaptureStage direct send, auto-upload, doodle capture, and Cancel flows', () => {
  const OriginalImage = globalThis.Image;
  const OriginalFileReader = globalThis.FileReader;

  beforeEach(() => {
    // Make Image onload fire synchronously in jsdom for normalizeImageToDataUrl
    class MockImage {
      public naturalWidth = 640;
      public naturalHeight = 360;
      public onload: (() => void) | null = null;
      public onerror: (() => void) | null = null;
      set src(_val: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    (globalThis as unknown as { Image: unknown }).Image = MockImage;

    // Deterministic FileReader for upload tests
    class MockFileReader {
      public result: string | null = null;
      public onload: (() => void) | null = null;
      readAsDataURL() {
        this.result = SAMPLE_DATA_URL;
        queueMicrotask(() => this.onload?.());
      }
    }
    (globalThis as unknown as { FileReader: unknown }).FileReader = MockFileReader;
  });

  afterEach(() => {
    (globalThis as unknown as { Image: unknown }).Image = OriginalImage;
    (globalThis as unknown as { FileReader: unknown }).FileReader = OriginalFileReader;
    vi.restoreAllMocks();
  });

  it('auto-sends uploaded photo directly to /api/analyze-scene and ignores duplicate uploads while analyzing', async () => {
    const onStartPlay = vi.fn();
    let resolveFetch!: (res: Response) => void;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    render(<CaptureStage health={null} onStartPlay={onStartPlay} />);
    fireEvent.click(screen.getByRole('button', { name: /upload photo/i }));

    const fileInput = screen.getByLabelText(/upload photo file/i);
    const file1 = new File(['abc'], 'desk1.png', { type: 'image/png' });
    fireEvent.change(fileInput, { target: { files: [file1] } });

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByAltText(/captured frame being sent to claude/i)).toBeInTheDocument();
    expect(fileInput).toBeDisabled();

    // Attempting a second drop while analyzing must be ignored
    const file2 = new File(['def'], 'desk2.png', { type: 'image/png' });
    fireEvent.drop(fileInput.parentElement!, {
      dataTransfer: { files: [file2] },
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Complete request -> launches Play Mode
    resolveFetch(
      new Response(JSON.stringify(SAMPLE_SCENES[0].blueprint), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await waitFor(() => {
      expect(onStartPlay).toHaveBeenCalledTimes(1);
    });
  });

  it('aborts in-flight request and clears capturedPreview when Cancel is clicked', async () => {
    const onStartPlay = vi.fn();
    let capturedSignal: AbortSignal | undefined;

    vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
      capturedSignal = init?.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const abortErr = new Error('Aborted');
          abortErr.name = 'AbortError';
          reject(abortErr);
        });
      });
    });

    render(<CaptureStage health={null} onStartPlay={onStartPlay} />);
    fireEvent.click(screen.getByRole('button', { name: /upload photo/i }));

    const fileInput = screen.getByLabelText(/upload photo file/i);
    fireEvent.change(fileInput, {
      target: { files: [new File(['img'], 'photo.jpg', { type: 'image/jpeg' })] },
    });

    await waitFor(() => {
      expect(screen.getByAltText(/captured frame being sent to claude/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));

    await waitFor(() => {
      expect(screen.queryByAltText(/captured frame being sent to claude/i)).not.toBeInTheDocument();
    });
    expect(capturedSignal?.aborted).toBe(true);
    expect(onStartPlay).not.toHaveBeenCalled();
    // Retry button is available after cancelling
    expect(screen.getByRole('button', { name: /retry send to claude/i })).toBeInTheDocument();
  });

  it('clears capturedPreview and shows error message when /api/analyze-scene fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          error: 'Anthropic rejected the request (upstream 400).',
          code: 'CLAUDE_VISION_FAILED',
          details: 'invalid image format',
        }),
        { status: 502, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    render(<CaptureStage health={null} onStartPlay={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /upload photo/i }));

    const fileInput = screen.getByLabelText(/upload photo file/i);
    fireEvent.change(fileInput, {
      target: { files: [new File(['img'], 'broken.png', { type: 'image/png' })] },
    });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/invalid image format/i);
    });
    expect(screen.queryByAltText(/captured frame being sent to claude/i)).not.toBeInTheDocument();
  });

  it('captures doodle canvas PNG directly and sends it to /api/analyze-scene', async () => {
    const onStartPlay = vi.fn();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(SAMPLE_SCENES[1].blueprint), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    render(<CaptureStage health={null} onStartPlay={onStartPlay} />);
    fireEvent.click(screen.getByRole('button', { name: /quick doodle pad/i }));

    const canvas = document.querySelector('canvas')!;
    Object.defineProperty(canvas, 'setPointerCapture', { value: vi.fn() });
    fireEvent.pointerDown(canvas, { clientX: 50, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 200, clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(canvas);

    fireEvent.click(screen.getByRole('button', { name: /capture doodle & send to claude/i }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(onStartPlay).toHaveBeenCalledTimes(1);
    });

    const sentBody = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body || '{}'));
    expect(sentBody.image).toMatch(/^data:image\/png;base64,/);
  });
});
