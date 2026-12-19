declare module 'jsdom' {
  export interface JSDOMWindow {
    HTMLCanvasElement: { prototype: Record<string, unknown> };
    KeyboardEvent: new (type: string, init?: { code?: string; key?: string }) => unknown;
    dispatchEvent: (event: unknown) => boolean;
    requestAnimationFrame: (cb: (ts: number) => void) => number;
    close: () => void;
    [key: string]: unknown;
  }

  export interface JSDOMOptions {
    runScripts?: 'dangerously' | 'outside-only';
    pretendToBeVisual?: boolean;
    beforeParse?: (window: JSDOMWindow) => void;
  }

  export class JSDOM {
    constructor(html?: string, options?: JSDOMOptions);
    window: JSDOMWindow;
  }
}
