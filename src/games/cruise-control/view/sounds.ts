/**
 * CRUISE CONTROL - the sounds of the game, all synthesized (no audio files).
 *
 *   engine hum   a low, filtered hum while the thruster fires; it rises in pitch
 *                with the engine level and fades out when the engine stops
 *   latch        the throttle clicking into a new level (higher level, higher click)
 *   month tick   a soft clock tick at the start of every month
 *   radio        chirps when a check-in starts, a ripple of data when it ends
 *   chime        a science chance captured
 *   alarm        the xenon pressure drop; a spool-up when the backup line opens
 *   whoosh       the Mars flyby
 *   power down   safe mode; a crackle for a solar storm
 *   arrival      a warm chord as the spacecraft reaches the asteroid
 *
 * Shared effects (warnings, milestones, refused actions, the outcome fanfare) are
 * played by the session itself; this file adds only the game's own cues. Every
 * recipe is a constant, so playing a sound creates no new objects.
 */

import type { AudioEngine, LoopHandle, SfxOptions, ToneOptions } from '@/engine/api';

const HUM_BASE_HZ = 44;
const HUM_STEP_HZ = 7;
const HUM_VOLUME = 0.075;

const TICK: SfxOptions = { volume: 0.22, pitch: -5 };
const LATCH: readonly SfxOptions[] = [
  { volume: 0.6, pitch: -4 },
  { volume: 0.6, pitch: -2 },
  { volume: 0.6, pitch: 0 },
  { volume: 0.6, pitch: 2 },
  { volume: 0.6, pitch: 4 },
];
const TOGGLE_ON: SfxOptions = { volume: 0.7, pitch: 2 };
const TOGGLE_OFF: SfxOptions = { volume: 0.7, pitch: -3 };
const HEATER: readonly SfxOptions[] = [
  { volume: 0.7, pitch: -3 },
  { volume: 0.7, pitch: 0 },
  { volume: 0.7, pitch: 3 },
];

const RADIO_START: readonly ToneOptions[] = [
  { wave: 'sine', freq: 1320, duration: 0.06, volume: 0.16, delay: 0 },
  { wave: 'sine', freq: 1760, duration: 0.06, volume: 0.16, delay: 0.09 },
  { wave: 'sine', freq: 1320, duration: 0.06, volume: 0.14, delay: 0.18 },
];
const RADIO_DONE: readonly ToneOptions[] = [
  { wave: 'square', freq: 1568, duration: 0.035, volume: 0.06, delay: 0 },
  { wave: 'square', freq: 1319, duration: 0.035, volume: 0.06, delay: 0.05 },
  { wave: 'square', freq: 1760, duration: 0.035, volume: 0.06, delay: 0.1 },
  { wave: 'square', freq: 1175, duration: 0.035, volume: 0.06, delay: 0.15 },
  { wave: 'sine', freq: 2093, duration: 0.18, volume: 0.12, delay: 0.21 },
];
const ALARM: readonly ToneOptions[] = [
  { wave: 'sine', freq: 140, freqEnd: 50, duration: 0.5, volume: 0.35, release: 0.3 },
  { wave: 'triangle', freq: 880, duration: 0.14, volume: 0.22, delay: 0.1 },
  { wave: 'triangle', freq: 660, duration: 0.14, volume: 0.22, delay: 0.3 },
  { wave: 'triangle', freq: 880, duration: 0.14, volume: 0.22, delay: 0.5 },
  { wave: 'triangle', freq: 660, duration: 0.14, volume: 0.22, delay: 0.7 },
];
const SPOOL_UP: readonly ToneOptions[] = [
  {
    wave: 'sawtooth',
    freq: 45,
    freqEnd: 90,
    duration: 0.9,
    volume: 0.18,
    attack: 0.2,
    filter: { type: 'lowpass', freq: 300, freqEnd: 900 },
  },
  { wave: 'sine', freq: 523, duration: 0.3, volume: 0.14, delay: 0.55 },
  { wave: 'sine', freq: 784, duration: 0.5, volume: 0.14, delay: 0.7 },
];
const WHOOSH: readonly ToneOptions[] = [
  {
    wave: 'noise',
    freq: 0,
    duration: 1.4,
    volume: 0.45,
    attack: 0.5,
    release: 0.8,
    filter: { type: 'bandpass', freq: 250, freqEnd: 2600, q: 0.8 },
  },
  { wave: 'sine', freq: 70, freqEnd: 140, duration: 1.2, volume: 0.25, attack: 0.4, release: 0.6 },
];
const POWER_DOWN: readonly ToneOptions[] = [
  {
    wave: 'sawtooth',
    freq: 330,
    freqEnd: 60,
    duration: 0.8,
    volume: 0.16,
    release: 0.4,
    filter: { type: 'lowpass', freq: 1400, freqEnd: 200 },
  },
  { wave: 'sine', freq: 220, freqEnd: 110, duration: 0.6, volume: 0.2, delay: 0.2 },
];
const CRACKLE: readonly ToneOptions[] = [
  {
    wave: 'noise',
    freq: 0,
    duration: 0.9,
    volume: 0.35,
    attack: 0.02,
    release: 0.7,
    filter: { type: 'highpass', freq: 2400 },
  },
  {
    wave: 'noise',
    freq: 0,
    duration: 0.3,
    volume: 0.3,
    delay: 0.25,
    filter: { type: 'bandpass', freq: 900, q: 2 },
  },
];
const ARRIVAL: readonly ToneOptions[] = [
  { wave: 'sine', freq: 262, duration: 2.2, volume: 0.16, attack: 0.4, release: 1.4 },
  { wave: 'sine', freq: 392, duration: 2.2, volume: 0.14, attack: 0.5, release: 1.4, delay: 0.15 },
  { wave: 'sine', freq: 523, duration: 2.2, volume: 0.13, attack: 0.6, release: 1.4, delay: 0.3 },
  { wave: 'triangle', freq: 1047, duration: 1.2, volume: 0.06, attack: 0.3, delay: 0.6 },
];
const FREEZE: readonly ToneOptions[] = [
  { wave: 'triangle', freq: 1800, freqEnd: 600, duration: 0.9, volume: 0.08, release: 0.6 },
  { wave: 'sine', freq: 180, freqEnd: 90, duration: 1, volume: 0.18, delay: 0.1 },
];
const SPUTTER: readonly ToneOptions[] = [
  { wave: 'noise', freq: 0, duration: 0.12, volume: 0.25, filter: { type: 'lowpass', freq: 500 } },
  {
    wave: 'noise',
    freq: 0,
    duration: 0.1,
    volume: 0.2,
    delay: 0.25,
    filter: { type: 'lowpass', freq: 450 },
  },
  {
    wave: 'noise',
    freq: 0,
    duration: 0.08,
    volume: 0.14,
    delay: 0.55,
    filter: { type: 'lowpass', freq: 400 },
  },
];

/** Plays the game's own sounds. One per session; stop() in destroy(). */
export class CruiseSounds {
  private readonly audio: AudioEngine;
  private hum: LoopHandle | null = null;
  private humVolume = 0;
  private humFreq = HUM_BASE_HZ;
  private paused = false;

  constructor(audio: AudioEngine) {
    this.audio = audio;
  }

  /** Starts the (silent) engine hum. Call from start(), never earlier. */
  start(): void {
    if (this.hum !== null) return;
    this.hum = this.audio.loop({
      wave: 'sawtooth',
      freq: HUM_BASE_HZ,
      volume: 0,
      fadeIn: 0.4,
      filter: { type: 'lowpass', freq: 240 },
    });
  }

  /** Shapes the hum: silent while the engine is off, louder and higher with each level. */
  engine(firing: boolean, level: number): void {
    const volume = firing ? HUM_VOLUME * (0.55 + 0.15 * level) : 0;
    const freq = HUM_BASE_HZ + HUM_STEP_HZ * level;
    if (volume !== this.humVolume) {
      this.humVolume = volume;
      if (!this.paused) this.hum?.setVolume(volume, 0.35);
    }
    if (freq !== this.humFreq) {
      this.humFreq = freq;
      this.hum?.setFreq(freq, 0.4);
      this.hum?.setFilterFreq(200 + 60 * level, 0.4);
    }
  }

  /** Silences the hum while the game is paused. */
  pause(): void {
    this.paused = true;
    this.hum?.setVolume(0, 0.12);
  }

  /** Brings the hum back after a pause. */
  resume(): void {
    this.paused = false;
    this.hum?.setVolume(this.humVolume, 0.3);
  }

  /** Stops every continuous sound. */
  stop(): void {
    this.hum?.stop(0.25);
    this.hum = null;
  }

  monthTick(): void {
    this.audio.sfx('game.tick', TICK);
  }

  latch(level: number): void {
    this.audio.sfx('game.lock', LATCH[level] ?? LATCH[0]);
  }

  heaters(level: number): void {
    this.audio.sfx('ui.toggle', HEATER[level] ?? HEATER[0]);
  }

  toggle(on: boolean): void {
    this.audio.sfx('ui.toggle', on ? TOGGLE_ON : TOGGLE_OFF);
  }

  radioStart(): void {
    this.audio.tones(RADIO_START);
  }

  radioDone(): void {
    this.audio.tones(RADIO_DONE);
  }

  capture(): void {
    this.audio.sfx('game.bonus');
  }

  alarm(): void {
    this.audio.tones(ALARM);
  }

  spoolUp(): void {
    this.audio.sfx('game.lock');
    this.audio.tones(SPOOL_UP);
  }

  whoosh(): void {
    this.audio.tones(WHOOSH);
  }

  powerDown(): void {
    this.audio.tones(POWER_DOWN);
  }

  storm(): void {
    this.audio.tones(CRACKLE);
  }

  arrival(): void {
    this.audio.tones(ARRIVAL);
  }

  freeze(): void {
    this.audio.tones(FREEZE);
  }

  sputter(): void {
    this.audio.tones(SPUTTER);
  }
}
