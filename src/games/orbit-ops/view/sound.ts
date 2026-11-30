/**
 * ORBIT OPS - the game's sounds, all synthesized (no audio files).
 *
 * Calm and precise, like the rest of the game: a soft whoosh and a low hum for a
 * move between orbits, gentle ticks while the goal bars grow, a bright chime when
 * a goal crosses 80%, a sparkle when a clue is revealed, and a quiet low drone
 * while the asteroid is in its dark season. Shared effects (taps, the lock-in of a
 * choice, the end jingle) come from the engine's sfx() library; the session plays
 * the error, milestone and low-resource sounds of the HUD by itself.
 *
 * One-shot sounds are only made on events (never per frame). The two continuous
 * sounds (thruster hum, dark-season drone) are faded out on pause and destroy.
 */

import type { AudioEngine, LoopHandle, ToneOptions } from '@/engine/api';
import type { IncidentKind } from '../logic/sim';

/** Shortest time between two growth ticks, in seconds of play. */
const TICK_GAP = 0.16;
/** Base pitches (Hz) of the growth ticks, one per goal (maps, elements, gravity, magnetism). */
const TICK_PITCH: readonly number[] = [880, 988, 784, 698];
const DRONE_VOLUME = 0.05;
const HUM_VOLUME = 0.07;

/** A bright major arpeggio from `root` Hz. */
function arpeggio(
  root: number,
  gap: number,
  volume: number,
  wave: ToneOptions['wave'],
): ToneOptions[] {
  const ratios = [1, 1.25, 1.5, 2];
  return ratios.map((ratio, i) => ({
    wave,
    freq: root * ratio,
    duration: 0.32,
    volume,
    attack: 0.01,
    release: 0.25,
    delay: i * gap,
  }));
}

/** The sounds of one session. */
export class OrbitSounds {
  private readonly audio: AudioEngine;
  private hum: LoopHandle | null = null;
  private drone: LoopHandle | null = null;
  private dark = false;
  private paused = false;
  private lastTick = Number.NEGATIVE_INFINITY;

  constructor(audio: AudioEngine) {
    this.audio = audio;
  }

  /** The player looks at another orbit or story. */
  select(): void {
    this.audio.sfx('ui.tap', { volume: 0.7 });
  }

  /** A block is committed. */
  commit(): void {
    this.audio.sfx('game.lock', { volume: 0.7 });
  }

  /** A move between orbits starts: a filtered whoosh plus a low hum while it lasts. */
  transfer(seconds: number): void {
    this.audio.tone({
      wave: 'noise',
      freq: 0,
      duration: Math.min(1.2, seconds),
      volume: 0.16,
      attack: 0.12,
      release: 0.35,
      filter: { type: 'bandpass', freq: 380, freqEnd: 1500, q: 1.1 },
    });
    this.stopHum();
    if (this.paused) return;
    this.hum = this.audio.loop({
      wave: 'sine',
      freq: 92,
      volume: HUM_VOLUME,
      filter: { type: 'lowpass', freq: 320 },
      fadeIn: 0.2,
    });
  }

  /** The move is over (or interrupted). */
  stopHum(): void {
    if (this.hum !== null) {
      this.hum.stop(0.3);
      this.hum = null;
    }
  }

  /** A goal bar grew past another step: a soft tick, pitched by goal and level. */
  tick(goalIndex: number, level: number, now: number): void {
    if (now - this.lastTick < TICK_GAP) return;
    this.lastTick = now;
    const base = TICK_PITCH[goalIndex] ?? 880;
    this.audio.tone({
      wave: 'triangle',
      freq: base * (1 + level / 400),
      duration: 0.05,
      volume: 0.07,
      attack: 0.002,
      release: 0.05,
    });
  }

  /** A goal crossed 80%: a bright chime on top of the HUD's milestone sound. */
  goalReached(): void {
    this.audio.tones(arpeggio(1046.5, 0.07, 0.12, 'triangle'));
  }

  /** A clue is revealed: a soft sparkle. */
  clue(): void {
    this.audio.tones(arpeggio(1318.5, 0.05, 0.08, 'sine'));
  }

  /** A block has ended. */
  blockDone(): void {
    this.audio.tones([
      { wave: 'sine', freq: 659, duration: 0.18, volume: 0.08, release: 0.15 },
      { wave: 'sine', freq: 988, duration: 0.22, volume: 0.07, release: 0.18, delay: 0.09 },
    ]);
  }

  /** New orbits are open. */
  unlocked(): void {
    this.audio.sfx('game.collect', { volume: 0.6 });
  }

  /** A surprise of the block. */
  incident(kind: IncidentKind): void {
    switch (kind) {
      case 'safe-mode':
        this.audio.tone({ wave: 'sine', freq: 520, freqEnd: 130, duration: 0.7, volume: 0.14 });
        break;
      case 'conjunction':
        this.audio.tone({
          wave: 'noise',
          freq: 0,
          duration: 0.6,
          volume: 0.06,
          filter: { type: 'lowpass', freq: 1800, freqEnd: 400 },
        });
        break;
      case 'haze':
        this.audio.tone({ wave: 'triangle', freq: 330, freqEnd: 247, duration: 0.5, volume: 0.08 });
        break;
      case 'clear-view':
        this.audio.tone({
          wave: 'triangle',
          freq: 660,
          freqEnd: 880,
          duration: 0.45,
          volume: 0.08,
        });
        break;
      default:
        this.audio.sfx('game.bonus', { volume: 0.7 });
    }
  }

  /** No choice came in time. */
  autoStay(): void {
    this.audio.sfx('warn.low', { volume: 0.6 });
  }

  /** One of the last seconds of a decision. */
  countdown(): void {
    this.audio.sfx('game.tick', { volume: 0.45 });
  }

  /** The answer of the game is revealed. */
  verdict(right: boolean): void {
    if (right) this.audio.tones(arpeggio(784, 0.09, 0.14, 'triangle'));
    else {
      this.audio.tones([
        { wave: 'triangle', freq: 440, duration: 0.3, volume: 0.1, release: 0.2 },
        { wave: 'triangle', freq: 349, duration: 0.4, volume: 0.1, release: 0.3, delay: 0.16 },
      ]);
    }
  }

  /** The low drone of the dark season fades in and out with it. */
  setDark(dark: boolean): void {
    if (dark === this.dark) return;
    this.dark = dark;
    if (this.paused) return;
    if (dark) this.startDrone();
    else this.stopDrone();
  }

  pause(): void {
    this.paused = true;
    this.stopHum();
    this.stopDrone();
  }

  resume(): void {
    this.paused = false;
    if (this.dark) this.startDrone();
  }

  destroy(): void {
    this.paused = true;
    this.stopHum();
    this.stopDrone();
  }

  private startDrone(): void {
    if (this.drone !== null) return;
    this.drone = this.audio.loop({
      wave: 'sine',
      freq: 55,
      volume: DRONE_VOLUME,
      filter: { type: 'lowpass', freq: 240 },
      fadeIn: 1.5,
    });
  }

  private stopDrone(): void {
    if (this.drone !== null) {
      this.drone.stop(1.2);
      this.drone = null;
    }
  }
}
