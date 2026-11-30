/**
 * Stand-ins for the browser and the engine, shared by the unit tests of the logic
 * layer. ONLY for tests: application code must never import this file.
 *
 * Each fake behaves like the real thing in the ways the logic layer depends on
 * (who emits what, and when), and lets a test decide what "the device" does: when
 * a frame happens, where a finger goes down, which key is held.
 */

import type {
  AudioEngine,
  KeyValueStore,
  PointerSample,
  Unsubscribe,
  Viewport,
} from '@/engine/api';
import { createNullAudio } from '@/engine/audio-null';
import type { LoopHost } from '@/engine/loop';
import { Signal } from '@/engine/signal';
import type { GameSurface, Insets } from './api';
import type { KeyInput, PointerInput } from './input-handler';
import type { SurfaceLike } from './session-controller';
import type { SettingsEnvironment } from './settings-manager';

/** Lets promise callbacks that are already due run (a loaded module, a resolved import). */
export async function settle(): Promise<void> {
  for (let turn = 0; turn < 10; turn++) await Promise.resolve();
}

// ---------------------------------------------------------------------------
// Frames
// ---------------------------------------------------------------------------

/**
 * A frame source for the engine's real FixedLoop (its `host` option). Nothing
 * happens until the test calls run().
 */
export class FakeFrames implements LoopHost {
  private readonly pending = new Map<number, (timeMs: number) => void>();
  private nextId = 1;
  private nowMs = 1000;

  requestFrame(callback: (timeMs: number) => void): number {
    const id = this.nextId++;
    this.pending.set(id, callback);
    return id;
  }

  cancelFrame(id: number): void {
    this.pending.delete(id);
  }

  /** True while a loop is running, i.e. waiting for its next frame. */
  get waiting(): boolean {
    return this.pending.size > 0;
  }

  /** Lets `count` frames happen, `stepMs` milliseconds apart (default: a 60 Hz screen). */
  run(count = 1, stepMs = 1000 / 60): void {
    for (let frame = 0; frame < count; frame++) {
      this.nowMs += stepMs;
      const due = Array.from(this.pending.values());
      this.pending.clear();
      for (const callback of due) callback(this.nowMs);
    }
  }
}

// ---------------------------------------------------------------------------
// Canvas
// ---------------------------------------------------------------------------

/**
 * A 2D context that accepts every call and every property and draws nothing.
 * `calls` counts how often each method was used.
 */
export function createFakeContext2D(): CanvasRenderingContext2D & {
  readonly calls: Record<string, number>;
} {
  const calls: Record<string, number> = {};
  const values: Record<string | symbol, unknown> = { calls };
  const gradient = { addColorStop(): void {} };
  return new Proxy(values, {
    get(target, name) {
      if (name in target || typeof name === 'symbol') return target[name];
      // Any other name is a drawing method.
      return (): unknown => {
        calls[name] = (calls[name] ?? 0) + 1;
        return name.startsWith('create') ? gradient : undefined;
      };
    },
    set(target, name, value) {
      target[name] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D & { readonly calls: Record<string, number> };
}

/** Stands in for the engine's Surface: no canvas, but the same viewport bookkeeping. */
export class FakeSurface implements SurfaceLike {
  readonly ctx = createFakeContext2D();
  readonly resized = new Signal<Viewport>();
  viewport: Viewport;
  begins = 0;
  destroyed = false;
  private width = 360;
  private height = 640;
  private insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

  constructor(
    readonly canvas: HTMLCanvasElement,
    public maxDpr: number,
  ) {
    this.viewport = this.makeViewport();
  }

  setInsets(insets: Insets): void {
    this.insets = { ...insets };
    this.update();
  }

  setMaxDpr(maxDpr: number): void {
    this.maxDpr = maxDpr;
    this.update();
  }

  begin(): void {
    this.begins++;
  }

  destroy(): void {
    this.destroyed = true;
    this.resized.clear();
  }

  /** The canvas element changed size on screen (rotation, browser toolbar). */
  resizeTo(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.update();
  }

  private makeViewport(): Viewport {
    const { top, right, bottom, left } = this.insets;
    return {
      width: this.width,
      height: this.height,
      dpr: this.maxDpr,
      safe: {
        x: left,
        y: top,
        width: this.width - left - right,
        height: this.height - top - bottom,
      },
    };
  }

  /** Like the real surface: a new viewport object and `resized`, but only for a real change. */
  private update(): void {
    const next = this.makeViewport();
    if (JSON.stringify(next) === JSON.stringify(this.viewport)) return;
    this.viewport = next;
    this.resized.emit(next);
  }
}

/** The DOM of a game screen: a canvas, a control panel and an overlay (needs happy-dom). */
export function createGameSurface(): GameSurface {
  return {
    canvas: document.createElement('canvas'),
    panel: document.createElement('div'),
    overlay: document.createElement('div'),
  };
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

type LiveSample = { -readonly [K in keyof PointerSample]: PointerSample[K] };

/** Stands in for the engine's PointerSource and behaves like it where it matters. */
export class FakePointers implements PointerInput {
  readonly down = new Signal<PointerSample>();
  readonly move = new Signal<PointerSample>();
  readonly up = new Signal<PointerSample>();
  cancelAllCalls = 0;
  destroyed = false;
  private readonly active = new Map<number, LiveSample>();

  /** A finger goes down. */
  touch(id: number, x = 0, y = 0): void {
    // Like the real source: a press whose release was missed is finished first.
    const stale = this.active.get(id);
    if (stale) {
      this.active.delete(id);
      stale.cancelled = true;
      this.up.emit(stale);
    }
    const sample: LiveSample = { id, x, y, kind: 'touch', cancelled: false };
    this.active.set(id, sample);
    this.down.emit({ ...sample });
  }

  /** A finger that is down moves. */
  drag(id: number, x: number, y: number): void {
    const sample = this.active.get(id);
    if (!sample) return;
    sample.x = x;
    sample.y = y;
    this.move.emit(sample);
  }

  /** A finger is lifted, at its last position unless another one is given. */
  lift(id: number, x?: number, y?: number): void {
    const sample = this.active.get(id);
    if (!sample) return;
    this.active.delete(id);
    if (x !== undefined) sample.x = x;
    if (y !== undefined) sample.y = y;
    this.up.emit(sample);
  }

  cancelAll(): void {
    this.cancelAllCalls++;
    const held = Array.from(this.active.values());
    this.active.clear();
    for (const sample of held) {
      sample.cancelled = true;
      this.up.emit(sample);
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.active.clear();
    this.down.clear();
    this.move.clear();
    this.up.clear();
  }
}

/** Stands in for the engine's KeySource and behaves like it where it matters. */
export class FakeKeys implements KeyInput {
  readonly pressed = new Signal<{ code: string; repeat: boolean }>();
  readonly released = new Signal<{ code: string }>();
  releaseAllCalls = 0;
  destroyed = false;
  private readonly held = new Set<string>();

  /** A key goes down, or (with `repeat`) the system repeats a key that is held. */
  keyDown(code: string, repeat = false): void {
    if (repeat && !this.held.has(code)) return;
    this.held.add(code);
    this.pressed.emit({ code, repeat });
  }

  keyUp(code: string): void {
    if (this.held.delete(code)) this.released.emit({ code });
  }

  releaseAll(): void {
    this.releaseAllCalls++;
    const codes = Array.from(this.held);
    this.held.clear();
    for (const code of codes) this.released.emit({ code });
  }

  destroy(): void {
    this.destroyed = true;
    this.held.clear();
    this.pressed.clear();
    this.released.clear();
  }
}

// ---------------------------------------------------------------------------
// Audio, device, storage
// ---------------------------------------------------------------------------

/** A silent audio engine that writes down what it was asked to do, in order. */
export function createFakeAudio(): AudioEngine & { readonly log: string[] } {
  const log: string[] = [];
  return {
    ...createNullAudio(),
    log,
    sfx: (name) => {
      log.push(`sfx ${name}`);
    },
    setMusic: (track) => {
      log.push(`music ${track}`);
    },
    setVolumes: ({ master, music, sfx }) => {
      log.push(`volumes ${master} ${music} ${sfx}`);
    },
    suspend: () => {
      log.push('suspend');
    },
    resume: () => {
      log.push('resume');
    },
  };
}

/** A device whose answers the test controls. */
export class FakeDevice implements SettingsEnvironment {
  tier: 'low' | 'high' = 'high';
  reducedMotion = false;
  /** How many listeners are watching the reduce-motion preference. */
  listening = 0;
  private listener: ((reduced: boolean) => void) | null = null;

  deviceTier(): 'low' | 'high' {
    return this.tier;
  }

  prefersReducedMotion(): boolean {
    return this.reducedMotion;
  }

  onReducedMotionChange(listener: (reduced: boolean) => void): Unsubscribe {
    this.listener = listener;
    this.listening++;
    return () => {
      this.listener = null;
      this.listening--;
    };
  }

  /** The player flips "reduce motion" in the system settings. */
  switchReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
    this.listener?.(reduced);
  }
}

/** A key/value store in memory that claims to be permanent, like working localStorage. */
export function createPermanentStore(): KeyValueStore {
  const values = new Map<string, string>();
  return {
    persistent: true,
    get: (key) => values.get(key) ?? null,
    set: (key, value) => {
      values.set(key, value);
    },
    remove: (key) => {
      values.delete(key);
    },
  };
}
