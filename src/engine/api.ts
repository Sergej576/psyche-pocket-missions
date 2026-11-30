/**
 * ENGINE / PLATFORM LAYER — public contracts.
 *
 * This layer replaces the Godot runtime from the original design report. It knows
 * nothing about Psyche, menus or game rules: it only provides a fixed-step loop, a
 * DPR-aware canvas surface, normalized pointer input, synthesized audio, seeded
 * randomness, typed signals and safe local storage.
 *
 * Everything above this layer (content, logic, games, ui) may import from it.
 * This layer never imports from the layers above.
 */

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

export interface Vec2 {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

// ---------------------------------------------------------------------------
// Signals ("signals go up")
// ---------------------------------------------------------------------------

export type Listener<T> = (payload: T) => void;
export type Unsubscribe = () => void;

/** Read-only view of a signal: callers can listen but not emit. */
export interface ReadonlySignal<T> {
  /** Subscribe. Returns a function that removes the listener. */
  connect(listener: Listener<T>): Unsubscribe;
  /** Subscribe for a single emission. */
  once(listener: Listener<T>): Unsubscribe;
}

// ---------------------------------------------------------------------------
// Seeded randomness (deterministic rules, SNFR-08)
// ---------------------------------------------------------------------------

export interface Rng {
  /** The seed this stream was created from. */
  readonly seed: number;
  /** Uniform float in [0, 1). */
  next(): number;
  /** Uniform float in [min, max). */
  range(min: number, max: number): number;
  /** Uniform integer in [min, max] (both inclusive). */
  int(min: number, max: number): number;
  /** True with probability p (0..1). */
  chance(p: number): boolean;
  /** Random element. Throws on an empty array. */
  pick<T>(items: readonly T[]): T;
  /** In-place Fisher-Yates shuffle; returns the same array. */
  shuffle<T>(items: T[]): T[];
  /** Normally distributed value (Box-Muller). */
  gaussian(mean?: number, stdDev?: number): number;
  /**
   * Derive an independent stream. Use a fork for cosmetic effects (particles,
   * twinkles) so that drawing can never change the gameplay random sequence.
   */
  fork(label: string): Rng;
}

// ---------------------------------------------------------------------------
// Canvas surface
// ---------------------------------------------------------------------------

/**
 * Describes the drawable area. All numbers are CSS pixels; the surface applies the
 * device-pixel-ratio transform, so games draw in CSS pixels and stay crisp.
 */
export interface Viewport {
  /** Full canvas width in CSS px. */
  readonly width: number;
  /** Full canvas height in CSS px. */
  readonly height: number;
  /** Backing-store scale actually in use (capped by the graphics-quality setting). */
  readonly dpr: number;
  /**
   * The part of the canvas that is NOT covered by the HUD bar, the game's control
   * panel or device notches. Keep everything the player must see or touch inside
   * this rectangle; draw backgrounds across the full canvas.
   */
  readonly safe: Rect;
}

// ---------------------------------------------------------------------------
// Pointer input (touch, mouse and pen unified)
// ---------------------------------------------------------------------------

export interface PointerSample {
  /** Stable id for the lifetime of one touch/drag. */
  readonly id: number;
  /** Position in CSS px relative to the canvas top-left corner. */
  readonly x: number;
  readonly y: number;
  readonly kind: 'touch' | 'mouse' | 'pen';
  /** True when the gesture was interrupted (system gesture, pause, lost capture). */
  readonly cancelled: boolean;
}

// ---------------------------------------------------------------------------
// Audio (all sound is synthesized with the Web Audio API; there are no audio files)
// ---------------------------------------------------------------------------

/** Ready-made sound effects shared by the shell and all games. */
export type SfxName =
  | 'ui.tap'
  | 'ui.back'
  | 'ui.toggle'
  | 'ui.open'
  | 'ui.close'
  | 'ui.error'
  | 'game.start'
  | 'game.success'
  | 'game.failure'
  | 'game.milestone'
  | 'game.collect'
  | 'game.bonus'
  | 'game.hit'
  | 'game.tick'
  | 'game.lock'
  | 'game.launch'
  | 'warn.low'
  | 'warn.critical'
  | 'info.fact'
  | 'quiz.right'
  | 'quiz.wrong'
  | 'medal';

export interface SfxOptions {
  /** 0..1 multiplier on top of the SFX volume setting. Default 1. */
  volume?: number;
  /** Pitch shift in semitones. Default 0. */
  pitch?: number;
  /** Stereo position -1 (left) .. 1 (right). Default 0. */
  pan?: number;
}

export type WaveShape = 'sine' | 'square' | 'sawtooth' | 'triangle' | 'noise';

export interface FilterOptions {
  type: 'lowpass' | 'highpass' | 'bandpass';
  /** Cutoff/centre frequency in Hz at the start of the sound. */
  freq: number;
  /** Optional frequency to sweep to by the end of the sound. */
  freqEnd?: number;
  q?: number;
}

/** One synthesized voice. Games use this for bespoke one-shot sounds. */
export interface ToneOptions {
  wave?: WaveShape;
  /** Start frequency in Hz (ignored for noise). */
  freq: number;
  /** Optional frequency to glide to by the end. */
  freqEnd?: number;
  /** Length in seconds. */
  duration: number;
  /** 0..1, default 0.5. */
  volume?: number;
  /** Seconds, default 0.005. */
  attack?: number;
  /** Seconds, default 0.08. */
  release?: number;
  /** Start offset in seconds from "now" (lets you schedule short melodies). */
  delay?: number;
  pan?: number;
  filter?: FilterOptions;
}

export interface LoopOptions {
  wave?: WaveShape;
  freq?: number;
  volume?: number;
  filter?: FilterOptions;
  /** Fade-in time in seconds, default 0.15. */
  fadeIn?: number;
}

/** A continuous sound (e.g. a thruster hum) that the game shapes over time. */
export interface LoopHandle {
  setVolume(volume: number, rampSeconds?: number): void;
  setFreq(freq: number, rampSeconds?: number): void;
  setFilterFreq(freq: number, rampSeconds?: number): void;
  /** Fades out and frees the voice. Safe to call more than once. */
  stop(fadeSeconds?: number): void;
}

/** Generative ambient music beds. `null` means silence. */
export type MusicTrack = 'hub' | 'drift' | 'pulse' | 'tension' | 'wonder';

export interface AudioEngine {
  /** Must be called from a user gesture once (browsers block audio before that). */
  unlock(): void;
  /** True once the audio context is running. */
  readonly unlocked: boolean;
  sfx(name: SfxName, options?: SfxOptions): void;
  tone(options: ToneOptions): void;
  /** Play several voices as one sound (chords, arpeggios, layered effects). */
  tones(voices: readonly ToneOptions[]): void;
  loop(options: LoopOptions): LoopHandle;
  /** Cross-fade to a music bed, or to silence with null. */
  setMusic(track: MusicTrack | null): void;
  /** Volumes are 0..1. */
  setVolumes(volumes: { master: number; music: number; sfx: number }): void;
  /** Pause all sound output (tab hidden, game paused). */
  suspend(): void;
  resume(): void;
}

// ---------------------------------------------------------------------------
// Haptics (vibration; silently does nothing where unsupported, e.g. iOS Safari)
// ---------------------------------------------------------------------------

export type HapticKind = 'tap' | 'success' | 'warning' | 'failure';

export interface Haptics {
  pulse(kind: HapticKind): void;
}

// ---------------------------------------------------------------------------
// Fixed-step loop
// ---------------------------------------------------------------------------

/** Simulation step in seconds. Game logic always advances in steps of exactly this size. */
export const FIXED_DT = 1 / 60;

export interface LoopStats {
  /** Smoothed frames per second over roughly the last second. */
  readonly fps: number;
  /** Average frames per second since the loop was started (SNFR-04 measurements). */
  readonly averageFps: number;
  /** Slowest frame time in ms within roughly the last second. */
  readonly worstFrameMs: number;
}

// ---------------------------------------------------------------------------
// Key/value storage (wraps localStorage; falls back to memory when blocked)
// ---------------------------------------------------------------------------

export interface KeyValueStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
  /** False when the browser blocked persistent storage and values only live in memory. */
  readonly persistent: boolean;
}
