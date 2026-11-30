/**
 * LASER LINK view - every sound of the game, synthesized (there are no audio files).
 *
 *   carrier hum      a quiet buzz while the link is open; it brightens with the
 *                    lock and goes dull while a cloud hides the telescope
 *   pulse blips      one tiny note per received pulse, climbing a five-note scale
 *                    as the lock builds; once locked, a soft high shimmer
 *   lock chord       "link locked"
 *   static hiss      the lock was lost
 *   countdown ticks  3, 2, 1 before the link opens, then a rising sweep
 *   cloud whoosh     a cloud is coming
 *   file fanfare     a file is complete
 *   power-down       a pass ended without the file
 *
 * The tone recipes are constants, and the one recipe that changes (the blip's
 * pitch) is a single object that is reused, so playing sounds creates no garbage.
 */

import type { AudioEngine, LoopHandle, ToneOptions } from '@/engine/api';

/** C major pentatonic from C5 up: the blips climb it as the lock builds. */
const CLIMB_HZ: readonly number[] = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51];
/** Once locked, every second pulse plays the next note of this high arpeggio. */
const SHIMMER_HZ: readonly number[] = [1046.5, 1318.51, 1567.98, 1318.51];

const LOCK_CHORD: readonly ToneOptions[] = [
  { wave: 'triangle', freq: 523.25, duration: 0.5, volume: 0.13, attack: 0.01, release: 0.35 },
  {
    wave: 'triangle',
    freq: 659.25,
    duration: 0.5,
    volume: 0.12,
    attack: 0.01,
    release: 0.35,
    delay: 0.05,
  },
  {
    wave: 'triangle',
    freq: 783.99,
    duration: 0.55,
    volume: 0.12,
    attack: 0.01,
    release: 0.4,
    delay: 0.1,
  },
  {
    wave: 'sine',
    freq: 1046.5,
    duration: 0.7,
    volume: 0.1,
    attack: 0.01,
    release: 0.5,
    delay: 0.15,
  },
];

const HISS: ToneOptions = {
  wave: 'noise',
  freq: 0,
  duration: 0.38,
  volume: 0.13,
  attack: 0.01,
  release: 0.24,
  filter: { type: 'bandpass', freq: 2600, freqEnd: 700, q: 0.8 },
};

const LINK_OPEN: readonly ToneOptions[] = [
  {
    wave: 'sawtooth',
    freq: 220,
    freqEnd: 880,
    duration: 0.28,
    volume: 0.1,
    attack: 0.02,
    release: 0.12,
    filter: { type: 'lowpass', freq: 900, freqEnd: 3200 },
  },
  {
    wave: 'sine',
    freq: 880,
    duration: 0.3,
    volume: 0.1,
    attack: 0.005,
    release: 0.22,
    delay: 0.24,
  },
];

const INTRO_PING: readonly ToneOptions[] = [
  { wave: 'sine', freq: 1174.66, duration: 0.5, volume: 0.1, attack: 0.004, release: 0.4 },
  {
    wave: 'sine',
    freq: 1174.66,
    duration: 0.4,
    volume: 0.04,
    attack: 0.004,
    release: 0.3,
    delay: 0.22,
  },
];

const WHOOSH: ToneOptions = {
  wave: 'noise',
  freq: 0,
  duration: 1.1,
  volume: 0.1,
  attack: 0.45,
  release: 0.5,
  filter: { type: 'bandpass', freq: 380, freqEnd: 900, q: 0.7 },
};

const FANFARE: readonly ToneOptions[] = [
  { wave: 'triangle', freq: 523.25, duration: 0.16, volume: 0.15, release: 0.1 },
  { wave: 'triangle', freq: 659.25, duration: 0.16, volume: 0.15, release: 0.1, delay: 0.09 },
  { wave: 'triangle', freq: 783.99, duration: 0.16, volume: 0.15, release: 0.1, delay: 0.18 },
  { wave: 'triangle', freq: 1046.5, duration: 0.6, volume: 0.16, release: 0.45, delay: 0.27 },
  { wave: 'sine', freq: 1567.98, duration: 0.5, volume: 0.07, release: 0.4, delay: 0.36 },
  { wave: 'sine', freq: 2093, duration: 0.4, volume: 0.05, release: 0.3, delay: 0.45 },
];

const POWER_DOWN: readonly ToneOptions[] = [
  {
    wave: 'triangle',
    freq: 440,
    freqEnd: 247,
    duration: 0.6,
    volume: 0.15,
    attack: 0.02,
    release: 0.35,
  },
  {
    wave: 'sawtooth',
    freq: 110,
    freqEnd: 55,
    duration: 0.6,
    volume: 0.06,
    attack: 0.02,
    release: 0.4,
    filter: { type: 'lowpass', freq: 600, freqEnd: 200 },
  },
];

/** Carrier hum: volume while the link is open (plus a little more with the lock) and under a cloud. */
const HUM_VOLUME = 0.028;
const HUM_LOCK_VOLUME = 0.018;
const HUM_CLOUD_VOLUME = 0.014;
/** Lowpass cutoff of the hum in Hz: dull, bright at full lock, duller under a cloud. */
const HUM_FILTER = 420;
const HUM_LOCK_FILTER = 1300;
const HUM_CLOUD_FILTER = 240;

/** Plays the game's sound cues through the shared audio engine. */
export class LaserSounds {
  private readonly audio: AudioEngine;
  private hum: LoopHandle | null = null;
  /** The last values sent to the hum, so that changes are only sent when they matter. */
  private sentVolume = -1;
  private sentFilter = -1;
  private shimmerStep = 0;
  /** The one recipe that changes: reused for every blip. */
  private readonly blip: ToneOptions = {
    wave: 'sine',
    freq: 523.25,
    duration: 0.06,
    volume: 0.06,
    attack: 0.002,
    release: 0.05,
  };

  constructor(audio: AudioEngine) {
    this.audio = audio;
  }

  /** Starts the carrier hum (silent until the link opens). Call from start(). */
  start(): void {
    if (this.hum !== null) return;
    this.hum = this.audio.loop({
      wave: 'sawtooth',
      freq: 98,
      volume: 0,
      filter: { type: 'lowpass', freq: HUM_FILTER },
      fadeIn: 0.3,
    });
    this.sentVolume = 0;
    this.sentFilter = HUM_FILTER;
  }

  /**
   * Shapes the hum for the current moment: `open` while pulses fly, `lock` 0..1,
   * `clouded` while a cloud hides the telescope. Call every step: it only talks to
   * the audio engine when something audible changed.
   */
  setLink(open: boolean, lock: number, clouded: boolean): void {
    const hum = this.hum;
    if (hum === null) return;
    const volume = !open ? 0 : clouded ? HUM_CLOUD_VOLUME : HUM_VOLUME + HUM_LOCK_VOLUME * lock;
    const filter = clouded ? HUM_CLOUD_FILTER : HUM_FILTER + (HUM_LOCK_FILTER - HUM_FILTER) * lock;
    if (Math.abs(volume - this.sentVolume) > 0.003) {
      hum.setVolume(volume, 0.25);
      this.sentVolume = volume;
    }
    if (Math.abs(filter - this.sentFilter) > 60) {
      hum.setFilterFreq(filter, 0.2);
      this.sentFilter = filter;
    }
  }

  /** Silences the hum at once (the game is paused). The next setLink() restores it. */
  pause(): void {
    if (this.hum === null) return;
    this.hum.setVolume(0, 0.05);
    this.sentVolume = 0;
  }

  /** Stops the hum for good. */
  stop(): void {
    this.hum?.stop(0.2);
    this.hum = null;
  }

  /** A pulse was received; `lock` is the lock level after it. */
  received(lock: number, locked: boolean): void {
    const blip = this.blip;
    if (!locked) {
      const step = Math.min(CLIMB_HZ.length - 1, Math.floor(lock * CLIMB_HZ.length));
      blip.freq = CLIMB_HZ[step] ?? 523.25;
      blip.volume = 0.06;
      this.shimmerStep = 0;
    } else {
      this.shimmerStep += 1;
      if (this.shimmerStep % 2 === 1) return;
      blip.freq = SHIMMER_HZ[(this.shimmerStep / 2) % SHIMMER_HZ.length] ?? 1046.5;
      blip.volume = 0.035;
    }
    this.audio.tone(blip);
  }

  lockGained(): void {
    this.audio.tones(LOCK_CHORD);
  }

  lockLost(): void {
    this.audio.tone(HISS);
  }

  /** One tick of the 3-2-1 before the link opens. */
  countdown(): void {
    this.audio.sfx('game.tick', { volume: 0.7 });
  }

  linkOpen(): void {
    this.audio.tones(LINK_OPEN);
  }

  /** A new pass was announced. */
  stageIntro(): void {
    this.audio.tones(INTRO_PING);
  }

  cloudComing(): void {
    this.audio.tone(WHOOSH);
  }

  fileComplete(): void {
    this.audio.tones(FANFARE);
  }

  passFailed(): void {
    this.audio.tones(POWER_DOWN);
  }
}
