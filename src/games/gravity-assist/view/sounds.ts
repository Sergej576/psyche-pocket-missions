/**
 * GRAVITY ASSIST view: the game's own sounds, all synthesized.
 *
 * Shared effects (lock, tick) come from the engine; the rest are small recipes of
 * tones defined once below, so that playing a sound creates no objects. The
 * thruster hum is one continuous loop that is faded up while the engine pushes.
 */

import type { AudioEngine, LoopHandle, ToneOptions } from '@/engine/api';

/** Loudness of the hum while thrusting (0..1). */
const HUM_VOLUME = 0.16;
/** Pitch of the hum: a low, steady drone. */
const HUM_FREQ = 62;

/** Rising whoosh at closest approach: filtered noise sweeping up over a climbing tone. */
const WHOOSH: readonly ToneOptions[] = [
  {
    wave: 'noise',
    freq: 0,
    duration: 1.3,
    volume: 0.3,
    attack: 0.5,
    release: 0.6,
    filter: { type: 'bandpass', freq: 380, freqEnd: 2600, q: 0.8 },
  },
  { wave: 'sine', freq: 196, freqEnd: 587, duration: 1.2, volume: 0.12, attack: 0.4, release: 0.5 },
];

/** Soft thud for a lost flyby: a low knock with a muffled crack of noise. */
const THUD: readonly ToneOptions[] = [
  {
    wave: 'sine',
    freq: 120,
    freqEnd: 46,
    duration: 0.42,
    volume: 0.42,
    attack: 0.004,
    release: 0.35,
  },
  {
    wave: 'noise',
    freq: 0,
    duration: 0.22,
    volume: 0.2,
    attack: 0.002,
    release: 0.18,
    filter: { type: 'lowpass', freq: 600, freqEnd: 180 },
  },
];

/** A sharper estimate: a short radio "ping" with an echo. */
const PING: readonly ToneOptions[] = [
  { wave: 'sine', freq: 1568, duration: 0.09, volume: 0.13, attack: 0.003, release: 0.07 },
  {
    wave: 'sine',
    freq: 2093,
    duration: 0.12,
    volume: 0.08,
    attack: 0.003,
    release: 0.1,
    delay: 0.1,
  },
];

/** The forecast moved into a better rating. */
const BETTER: readonly ToneOptions[] = [
  { wave: 'sine', freq: 988, duration: 0.12, volume: 0.1, attack: 0.004, release: 0.1 },
  {
    wave: 'sine',
    freq: 1319,
    duration: 0.16,
    volume: 0.1,
    attack: 0.004,
    release: 0.13,
    delay: 0.07,
  },
];

/** The forecast moved into a failing rating: a dull low two-step. */
const WORSE: readonly ToneOptions[] = [
  { wave: 'triangle', freq: 247, freqEnd: 233, duration: 0.12, volume: 0.16, release: 0.08 },
  {
    wave: 'triangle',
    freq: 196,
    freqEnd: 185,
    duration: 0.18,
    volume: 0.16,
    release: 0.14,
    delay: 0.11,
  },
];

/** Xenon used up: a short sputter. */
const SPUTTER: readonly ToneOptions[] = [
  {
    wave: 'noise',
    freq: 0,
    duration: 0.25,
    volume: 0.18,
    attack: 0.005,
    release: 0.2,
    filter: { type: 'bandpass', freq: 900, freqEnd: 300, q: 1.4 },
  },
];

/** Flyby intro: two soft notes. */
const INTRO: readonly ToneOptions[] = [
  { wave: 'triangle', freq: 523, duration: 0.18, volume: 0.12, attack: 0.01, release: 0.14 },
  {
    wave: 'triangle',
    freq: 784,
    duration: 0.3,
    volume: 0.12,
    attack: 0.01,
    release: 0.24,
    delay: 0.12,
  },
];

/** One bright chime per star of a passed flyby, each a step higher. */
const STAR_CHIMES: readonly (readonly ToneOptions[])[] = [1319, 1661, 1976].map((freq, index) => [
  {
    wave: 'sine' as const,
    freq,
    duration: 0.45,
    volume: 0.16,
    attack: 0.004,
    release: 0.4,
    delay: 0.25 + index * 0.28,
  },
  {
    wave: 'sine' as const,
    freq: freq * 2,
    duration: 0.2,
    volume: 0.04,
    attack: 0.004,
    release: 0.18,
    delay: 0.25 + index * 0.28,
  },
]);

/** The cues of one session. */
export class GravityAssistSounds {
  private readonly audio: AudioEngine;
  private hum: LoopHandle | null = null;
  private thrusting = false;

  constructor(audio: AudioEngine) {
    this.audio = audio;
  }

  /** Play begins: the hum loop is created silent and only faded up while thrusting. */
  start(): void {
    if (this.hum !== null) return;
    this.hum = this.audio.loop({
      wave: 'sawtooth',
      freq: HUM_FREQ,
      volume: 0,
      fadeIn: 0.05,
      filter: { type: 'lowpass', freq: 340, q: 1.2 },
    });
  }

  /** The engine started or stopped pushing. */
  thrust(on: boolean): void {
    this.thrusting = on;
    this.hum?.setVolume(on ? HUM_VOLUME : 0, on ? 0.06 : 0.15);
  }

  /** Silences the hum while the game is paused. */
  pause(): void {
    this.hum?.setVolume(0, 0.05);
  }

  /** Restores the hum after a pause (input was released, so normally it stays silent). */
  resume(): void {
    if (this.thrusting) this.hum?.setVolume(HUM_VOLUME, 0.1);
  }

  /** The engine locked at the hands-off point. */
  lock(): void {
    this.audio.sfx('game.lock');
  }

  /** One second of the hands-off countdown. */
  tick(): void {
    this.audio.sfx('game.tick', { volume: 0.7 });
  }

  whoosh(): void {
    this.audio.tones(WHOOSH);
  }

  thud(): void {
    this.audio.tones(THUD);
  }

  ping(): void {
    this.audio.tones(PING);
  }

  better(): void {
    this.audio.tones(BETTER);
  }

  worse(): void {
    this.audio.tones(WORSE);
  }

  sputter(): void {
    this.audio.tones(SPUTTER);
  }

  intro(): void {
    this.audio.tones(INTRO);
  }

  /** A chime for each star, played in a rising sequence. */
  stars(count: number): void {
    for (let i = 0; i < count && i < STAR_CHIMES.length; i++) {
      this.audio.tones(STAR_CHIMES[i] as readonly ToneOptions[]);
    }
  }

  /** Stops every continuous sound. Safe to call more than once. */
  destroy(): void {
    this.hum?.stop(0.1);
    this.hum = null;
    this.thrusting = false;
  }
}
