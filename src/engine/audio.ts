/**
 * The audio engine: owns the page's one AudioContext and decides WHEN something may sound.
 * WHAT things sound like is described in audio-synth.ts.
 *
 * The mixer it builds:
 *
 *   effects, tones, loops -> sfx bus   --+
 *                                        +--> master -> limiter -> speakers
 *   music beds            -> music bus --+
 *
 * Browser rules that shape this file:
 * - Audio may only start from a user gesture, so nothing is created before unlock(). Until
 *   then every call is a harmless no-op that only remembers the wanted music, volumes and loops.
 * - A browser can stop the context behind our back (a phone call on iOS, a hidden tab).
 *   Whenever the context should be running but is not, the engine asks again: on the next
 *   unlock(), on the next tap or key press, and when the page becomes visible.
 * - iPhones mute Web Audio while the ring/silent switch is set to silent. That is the system's
 *   rule for game sound, not a bug in this file.
 * - No method ever throws. If Web Audio is missing or fails, the game simply stays silent.
 */

import type {
  AudioEngine,
  LoopHandle,
  LoopOptions,
  MusicTrack,
  Rng,
  SfxName,
  SfxOptions,
  ToneOptions,
} from './api';
import { SILENT_LOOP } from './audio-null';
import {
  LoopVoice,
  MUSIC_TRACKS,
  type MusicBed,
  noiseBuffer,
  scheduleSfx,
  scheduleTone,
  sfxVoices,
  startMusicBed,
  toneEnd,
} from './audio-synth';
import { clamp } from './math';
import { now, onVisibilityChange } from './platform';
import { createRng } from './rng';

export { MUSIC_TRACKS, SFX_NAMES, scheduleSfx, scheduleTone } from './audio-synth';

// ---------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------

/** Most one-shot voices that may sound at once. A new sound that does not fit is dropped. */
export const MAX_VOICES = 24;
/** The same effect cannot start again within this many seconds. */
export const RETRIGGER_SECONDS = 0.04;
/** Most loops that may exist at once: more than this means a game forgot to stop() them. */
export const MAX_LOOPS = 8;

/** How often the music scheduler wakes up, and how far ahead of the audio clock it plans. */
const SCHEDULER_TICK_MS = 100;
const SCHEDULER_LOOKAHEAD = 0.3;
const MUSIC_FADE_SECONDS = 1.5;
/** A bed that is still fading out when the music changes yet again is hurried along. */
const MUSIC_HURRY_SECONDS = 0.15;

/**
 * Volume changes glide with this time constant, which completes 95% of the change within 30 ms:
 * fast enough to feel instant, slow enough not to crackle ("zipper noise") under a moving slider.
 */
const VOLUME_GLIDE = 0.01;
/** suspend() waits this long, so the fade to silence is over before the context freezes. */
const SUSPEND_DELAY_MS = 80;
/**
 * Sounds start this far in the future. The audio thread runs a little ahead of the page, and
 * a sound scheduled for "right now" would otherwise lose the start of its fade-in.
 */
const START_AHEAD = 0.01;
/**
 * The first tap of a session asks for a sound before the browser has started audio. That one
 * sound is kept and played if audio starts within this many milliseconds.
 */
const FIRST_SOUND_GRACE_MS = 400;
/**
 * Level in front of the limiter. It puts the loudest single effect right at the limiter's
 * threshold, so one sound passes untouched and only stacked sounds are squeezed. The limiter
 * adds about as much gain as this takes away: overall, a sound comes out as loud as it went in.
 */
const MASTER_HEADROOM = 0.56;
/** How quickly the limiter lets go again after squeezing a loud moment, in seconds. */
const LIMITER_RELEASE = 0.25;
/**
 * Start-up values for the limiter; wire() explains why they exist. The release time starts
 * out very short and becomes LIMITER_RELEASE after the warm-up.
 */
const LIMITER_WARMUP_RELEASE = 0.005;
const LIMITER_WARMUP_SECONDS = 0.1;
/** No sound starts earlier than this after the mixer was built: the limiter is settling. */
const LIMITER_SETTLE_SECONDS = 0.03;
/** Level of the signal that wakes the limiter up: 100 dB below full scale, far from audible. */
const LIMITER_PRIMER_LEVEL = 0.00001;
const MAX_BUILD_ATTEMPTS = 3;
/** Psyche's launch date (13 October 2023): the default seed for the music's note choices. */
const DEFAULT_SEED = 20231013;

/** The events that count as a user gesture for the browser's audio rules. */
const GESTURES = ['pointerup', 'touchend', 'keydown', 'click'] as const;
/** Capture, so the engine hears the gesture even if a game stops the event from bubbling. */
const GESTURE_OPTIONS: AddEventListenerOptions = { capture: true, passive: true };

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested without any audio)
// ---------------------------------------------------------------------------

/**
 * Turns a volume setting (0..1, as shown on a slider) into the gain that is applied.
 *
 * Ears do not hear loudness linearly: with a 1:1 mapping the upper half of a slider seems to
 * do nothing. Squaring the value spreads the change evenly, and 0.5 sounds about half as loud.
 */
export function volumeToGain(volume: number): number {
  const level = Number.isFinite(volume) ? clamp(volume, 0, 1) : 0;
  return level * level;
}

/**
 * Keeps the mix clean and cheap: at most MAX_VOICES one-shot voices at a time, and no effect
 * retriggered within RETRIGGER_SECONDS (twenty coins collected in one frame must not play
 * twenty blips on top of each other).
 *
 * It only compares times (seconds on the audio clock) and never touches Web Audio. Voices end
 * on their own, so "how many are sounding" is simply "how many end times are still ahead".
 */
export class VoiceBudget {
  /** End time of the voice in each slot. A slot whose time has passed is free again. */
  private readonly ends = new Float64Array(MAX_VOICES);
  private readonly lastStart = new Map<string, number>();

  /** How many booked voices are still sounding at `time`. */
  live(time: number): number {
    let count = 0;
    for (let i = 0; i < this.ends.length; i++) {
      if ((this.ends[i] ?? 0) > time) count++;
    }
    return count;
  }

  /** True when `count` more voices fit under the limit at `time`. */
  hasRoom(time: number, count: number): boolean {
    return this.live(time) + count <= MAX_VOICES;
  }

  /** Books one voice, at `time`, that will end at `end`. Check hasRoom() first. */
  book(time: number, end: number): void {
    // Normally a free slot exists. If not, the voice that ends soonest gives up its slot.
    let slot = 0;
    for (let i = 0; i < this.ends.length; i++) {
      const slotEnd = this.ends[i] ?? 0;
      if (slotEnd <= time) {
        slot = i;
        break;
      }
      if (slotEnd < (this.ends[slot] ?? 0)) slot = i;
    }
    this.ends[slot] = end;
  }

  /**
   * Asks whether the effect `name` may start at `time`. Returns false when it started less
   * than RETRIGGER_SECONDS ago; otherwise remembers `time` as its latest start and returns true.
   */
  retrigger(name: string, time: number): boolean {
    const last = this.lastStart.get(name);
    if (last !== undefined && time >= last && time - last < RETRIGGER_SECONDS) return false;
    this.lastStart.set(name, time);
    return true;
  }
}

// ---------------------------------------------------------------------------
// The engine
// ---------------------------------------------------------------------------

/** The live context and the mixer nodes, created together by the first unlock(). */
interface Mixer {
  readonly ctx: AudioContext;
  readonly master: GainNode;
  readonly sfxBus: GainNode;
  readonly musicBus: GainNode;
  /** Context time from which sounds may start (see LIMITER_SETTLE_SECONDS). */
  readonly readyAt: number;
}

function ignore(): void {
  // For promises whose failure needs no reaction (a refused resume() is retried later).
}

function setting(value: number, previous: number): number {
  return Number.isFinite(value) ? clamp(value, 0, 1) : previous;
}

class WebAudioEngine implements AudioEngine {
  private readonly musicRng: Rng;
  private readonly budget = new VoiceBudget();
  private readonly volumes = { master: 1, music: 1, sfx: 1 };
  private readonly loops: LoopVoice[] = [];

  private mixer: Mixer | null = null;
  private buildAttempts = 0;
  /** True once the context has been running at least once. */
  private ran = false;
  /** True between suspend() and resume(). */
  private paused = false;
  private warned = false;
  private warnedAboutLoops = false;

  private wantedTrack: MusicTrack | null = null;
  private bed: MusicBed | null = null;
  /** The bed that was playing before `bed` and may still be fading out. */
  private outgoingBed: MusicBed | null = null;
  private schedulerTimer: ReturnType<typeof setInterval> | null = null;
  private suspendTimer: ReturnType<typeof setTimeout> | null = null;
  private listeningForGestures = false;
  private watchingVisibility = false;

  // The one effect that was asked for while audio was still starting (see FIRST_SOUND_GRACE_MS).
  private waitingName: SfxName | null = null;
  private waitingSince = 0;
  private readonly waitingOptions: SfxOptions = {};

  constructor(seed: number) {
    this.musicRng = createRng(seed).fork('music');
  }

  get unlocked(): boolean {
    return this.ran;
  }

  unlock(): void {
    try {
      if (!this.mixer) this.mixer = this.build();
      this.wake();
      this.sync();
    } catch (error) {
      this.report(error);
    }
  }

  sfx(name: SfxName, options?: SfxOptions): void {
    try {
      if (this.paused) return;
      const mixer = this.mixer;
      if (mixer && mixer.ctx.state === 'running') this.playSfx(mixer, name, options);
      else this.keepForStart(name, options);
    } catch (error) {
      this.report(error);
    }
  }

  tone(options: ToneOptions): void {
    try {
      const mixer = this.liveMixer();
      if (!mixer || !options) return;
      const time = mixer.ctx.currentTime;
      if (this.budget.hasRoom(time, 1)) this.playTone(mixer, options, time);
    } catch (error) {
      this.report(error);
    }
  }

  tones(voices: readonly ToneOptions[]): void {
    try {
      const mixer = this.liveMixer();
      if (!mixer || !voices) return;
      const time = mixer.ctx.currentTime;
      const count = Math.min(voices.length, MAX_VOICES);
      if (!this.budget.hasRoom(time, count)) return;
      for (let i = 0; i < count; i++) {
        const voice = voices[i];
        if (voice) this.playTone(mixer, voice, time);
      }
    } catch (error) {
      this.report(error);
    }
  }

  loop(options: LoopOptions): LoopHandle {
    try {
      this.forgetStoppedLoops();
      if (this.loops.length >= MAX_LOOPS) {
        if (!this.warnedAboutLoops) {
          this.warnedAboutLoops = true;
          console.warn(`Audio: more than ${MAX_LOOPS} loops are alive. Was a stop() forgotten?`);
        }
        return SILENT_LOOP;
      }
      const voice = new LoopVoice(options);
      // Before unlock() there is no mixer yet: the loop waits and wire() starts it.
      if (this.mixer) voice.start(this.mixer.ctx, this.mixer.sfxBus);
      this.loops.push(voice);
      return voice;
    } catch (error) {
      this.report(error);
      return SILENT_LOOP;
    }
  }

  setMusic(track: MusicTrack | null): void {
    try {
      if (track !== null && !MUSIC_TRACKS.includes(track)) return;
      this.wantedTrack = track;
      this.syncMusic();
    } catch (error) {
      this.report(error);
    }
  }

  setVolumes(volumes: { master: number; music: number; sfx: number }): void {
    try {
      if (!volumes) return;
      const kept = this.volumes;
      kept.master = setting(volumes.master, kept.master);
      kept.music = setting(volumes.music, kept.music);
      kept.sfx = setting(volumes.sfx, kept.sfx);
      const mixer = this.mixer;
      if (!mixer) return;
      const time = mixer.ctx.currentTime;
      mixer.master.gain.setTargetAtTime(this.masterGain(), time, VOLUME_GLIDE);
      mixer.musicBus.gain.setTargetAtTime(volumeToGain(kept.music), time, VOLUME_GLIDE);
      mixer.sfxBus.gain.setTargetAtTime(volumeToGain(kept.sfx), time, VOLUME_GLIDE);
    } catch (error) {
      this.report(error);
    }
  }

  suspend(): void {
    try {
      if (this.paused) return;
      this.paused = true;
      this.waitingName = null;
      this.stopScheduler();
      const mixer = this.mixer;
      if (!mixer) return;
      mixer.master.gain.setTargetAtTime(0, mixer.ctx.currentTime, VOLUME_GLIDE);
      this.suspendTimer = setTimeout(this.freeze, SUSPEND_DELAY_MS);
    } catch (error) {
      this.report(error);
    }
  }

  resume(): void {
    try {
      this.paused = false;
      this.cancelSuspendTimer();
      const mixer = this.mixer;
      if (!mixer) return;
      mixer.master.gain.setTargetAtTime(this.masterGain(), mixer.ctx.currentTime, VOLUME_GLIDE);
      this.wake();
      this.sync();
    } catch (error) {
      this.report(error);
    }
  }

  // --- Building the mixer ---------------------------------------------------

  /** Creates the context and the mixer. Returns null when Web Audio cannot be used. */
  private build(): Mixer | null {
    if (this.buildAttempts >= MAX_BUILD_ATTEMPTS) return null;
    this.buildAttempts++;
    const Context = globalThis.AudioContext;
    if (typeof Context !== 'function') {
      this.buildAttempts = MAX_BUILD_ATTEMPTS;
      return null;
    }
    const ctx = new Context();
    try {
      return this.wire(ctx);
    } catch (error) {
      // A half-built mixer is useless: give the context back and let a later unlock() retry.
      ctx.close().catch(ignore);
      throw error;
    }
  }

  private wire(ctx: AudioContext): Mixer {
    const builtAt = ctx.currentTime;

    // A limiter: single sounds pass untouched, stacked sounds are squeezed instead of clipping
    // (which would crackle). Measured in Chrome, Firefox and Safari with these settings: even
    // an input thirty times over full scale stays below full scale at the output.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -12;
    limiter.knee.value = 6;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.003;

    // A quirk of the browsers' compressor, measured in Chrome, Firefox and Safari: newly
    // created, it ducks whatever it hears first and needs about its release time to let go.
    // The very first tap of a session came out at a quarter of its level. In Firefox the
    // clock for that only starts with the first sound, however late it comes.
    // The cure is a warm-up: the release time starts out very short and gets its real value a
    // moment later, and meanwhile a signal far too small to hear runs through the limiter.
    limiter.release.value = LIMITER_WARMUP_RELEASE;
    limiter.release.setValueAtTime(LIMITER_RELEASE, builtAt + LIMITER_WARMUP_SECONDS);
    if (typeof ctx.createConstantSource === 'function') {
      const primer = ctx.createConstantSource();
      primer.offset.value = LIMITER_PRIMER_LEVEL;
      primer.connect(limiter);
      primer.start(builtAt);
      primer.stop(builtAt + LIMITER_WARMUP_SECONDS);
      primer.onended = () => primer.disconnect();
    }

    const master = ctx.createGain();
    const sfxBus = ctx.createGain();
    const musicBus = ctx.createGain();
    master.gain.value = this.masterGain();
    sfxBus.gain.value = volumeToGain(this.volumes.sfx);
    musicBus.gain.value = volumeToGain(this.volumes.music);
    sfxBus.connect(master);
    musicBus.connect(master);
    master.connect(limiter);
    limiter.connect(ctx.destination);

    // Fill the shared noise now, during the tap, instead of during the first noisy effect.
    noiseBuffer(ctx);
    // Loops that games asked for before audio was unlocked have been waiting for this moment.
    for (const loop of this.loops) {
      try {
        loop.start(ctx, sfxBus);
      } catch (error) {
        this.report(error);
      }
    }

    ctx.addEventListener('statechange', this.onStateChange);
    if (!this.watchingVisibility) {
      this.watchingVisibility = true;
      onVisibilityChange(this.onVisibility);
    }
    return { ctx, master, sfxBus, musicBus, readyAt: builtAt + LIMITER_SETTLE_SECONDS };
  }

  private masterGain(): number {
    return this.paused ? 0 : volumeToGain(this.volumes.master) * MASTER_HEADROOM;
  }

  /** The mixer, but only while sound can actually come out of it right now. */
  private liveMixer(): Mixer | null {
    const mixer = this.mixer;
    return mixer && !this.paused && mixer.ctx.state === 'running' ? mixer : null;
  }

  // --- Keeping the context running ------------------------------------------

  /** Asks the browser to run the context whenever it should be running but is not. */
  private wake(): void {
    const mixer = this.mixer;
    if (!mixer || this.paused) return;
    const state = mixer.ctx.state;
    if (state === 'running' || state === 'closed') return;
    // The browser may refuse outside a user gesture, so also try again on the next gesture.
    this.listenForGestures();
    // The answer goes to sync(), never back to wake(): a browser that says "done" without
    // actually running the context must not send the two into an endless loop.
    mixer.ctx.resume().then(this.sync, ignore);
  }

  /**
   * The context changed state, by our doing or behind our back. If it stopped although it
   * should be running (an interruption, or a suspend() that resume() overtook), ask for it back.
   */
  private readonly onStateChange = (): void => {
    try {
      this.wake();
    } catch (error) {
      this.report(error);
    }
    this.sync();
  };

  /**
   * Brings the music, the waiting first sound and the gesture listeners in line with the
   * context's state. Safe to call at any time and as often as needed.
   */
  private readonly sync = (): void => {
    try {
      const mixer = this.mixer;
      if (!mixer) return;
      if (mixer.ctx.state === 'running') {
        this.ran = true;
        this.stopListeningForGestures();
        if (!this.paused) {
          this.playWaitingSfx(mixer);
        } else if (this.suspendTimer === null) {
          // Running although the game asked for silence (it was unlocked while paused, or the
          // browser woke it up again): put it back to sleep.
          this.freeze();
        }
      }
      this.syncMusic();
    } catch (error) {
      this.report(error);
    }
  };

  private readonly onVisibility = (visible: boolean): void => {
    try {
      if (visible) this.wake();
    } catch (error) {
      this.report(error);
    }
  };

  private readonly onGesture = (): void => {
    try {
      this.wake();
    } catch (error) {
      this.report(error);
    }
  };

  private listenForGestures(): void {
    if (this.listeningForGestures || typeof window === 'undefined') return;
    this.listeningForGestures = true;
    for (const type of GESTURES) window.addEventListener(type, this.onGesture, GESTURE_OPTIONS);
  }

  private stopListeningForGestures(): void {
    if (!this.listeningForGestures) return;
    this.listeningForGestures = false;
    for (const type of GESTURES) window.removeEventListener(type, this.onGesture, GESTURE_OPTIONS);
  }

  /** Second half of suspend(): runs once the fade to silence is over. */
  private readonly freeze = (): void => {
    try {
      this.suspendTimer = null;
      const mixer = this.mixer;
      if (mixer && this.paused && mixer.ctx.state === 'running') {
        mixer.ctx.suspend().then(this.onStateChange, ignore);
      }
    } catch (error) {
      this.report(error);
    }
  };

  private cancelSuspendTimer(): void {
    if (this.suspendTimer !== null) clearTimeout(this.suspendTimer);
    this.suspendTimer = null;
  }

  // --- One-shot sounds ---------------------------------------------------------

  private playSfx(mixer: Mixer, name: SfxName, options?: SfxOptions): void {
    const voices = sfxVoices(name);
    if (voices.length === 0) return;
    if (options && options.volume !== undefined && !(options.volume > 0)) return;
    const time = mixer.ctx.currentTime;
    if (!this.budget.hasRoom(time, voices.length) || !this.budget.retrigger(name, time)) return;
    const when = Math.max(time + START_AHEAD, mixer.readyAt);
    for (let i = 0; i < voices.length; i++) {
      const voice = voices[i];
      if (voice) this.budget.book(time, toneEnd(voice, when));
    }
    scheduleSfx(mixer.ctx, mixer.sfxBus, name, when, options);
  }

  private playTone(mixer: Mixer, tone: ToneOptions, time: number): void {
    const when = Math.max(time + START_AHEAD, mixer.readyAt);
    this.budget.book(time, toneEnd(tone, when));
    scheduleTone(mixer.ctx, mixer.sfxBus, tone, when);
  }

  private keepForStart(name: SfxName, options?: SfxOptions): void {
    this.waitingName = name;
    this.waitingSince = now();
    this.waitingOptions.volume = options?.volume;
    this.waitingOptions.pitch = options?.pitch;
    this.waitingOptions.pan = options?.pan;
  }

  private playWaitingSfx(mixer: Mixer): void {
    const name = this.waitingName;
    if (name === null) return;
    this.waitingName = null;
    if (now() - this.waitingSince <= FIRST_SOUND_GRACE_MS) {
      this.playSfx(mixer, name, this.waitingOptions);
    }
  }

  private forgetStoppedLoops(): void {
    let kept = 0;
    for (let i = 0; i < this.loops.length; i++) {
      const loop = this.loops[i];
      if (loop && !loop.stopped) {
        this.loops[kept] = loop;
        kept++;
      }
    }
    this.loops.length = kept;
  }

  // --- Music --------------------------------------------------------------------

  /**
   * Makes the playing bed match the wanted one and runs the scheduler exactly while music can
   * be heard. Nothing is scheduled while the context is suspended: the notes would pile up
   * and all play at once on resume.
   */
  private syncMusic(): void {
    const mixer = this.liveMixer();
    if (mixer) {
      const playing = this.bed ? this.bed.track : null;
      if (playing !== this.wantedTrack) this.crossFade(mixer);
    }
    if (mixer && this.bed) this.startScheduler();
    else this.stopScheduler();
  }

  private crossFade(mixer: Mixer): void {
    // At most two beds are heard at once: one that was still fading out is hurried along.
    if (this.outgoingBed) this.outgoingBed.stop(MUSIC_HURRY_SECONDS);
    this.outgoingBed = this.bed;
    this.bed = null;
    if (this.outgoingBed) this.outgoingBed.stop(MUSIC_FADE_SECONDS);
    const track = this.wantedTrack;
    if (track !== null) {
      this.bed = startMusicBed(mixer.ctx, mixer.musicBus, track, this.musicRng, MUSIC_FADE_SECONDS);
    }
  }

  private startScheduler(): void {
    if (this.schedulerTimer !== null) return;
    this.schedulerTimer = setInterval(this.schedule, SCHEDULER_TICK_MS);
    this.schedule();
  }

  private stopScheduler(): void {
    if (this.schedulerTimer !== null) clearInterval(this.schedulerTimer);
    this.schedulerTimer = null;
  }

  /** One tick of the look-ahead scheduler: plan the music a little beyond "now". */
  private readonly schedule = (): void => {
    try {
      const mixer = this.mixer;
      if (mixer && this.bed) this.bed.scheduleUntil(mixer.ctx.currentTime + SCHEDULER_LOOKAHEAD);
    } catch (error) {
      this.report(error);
    }
  };

  /** Something went wrong inside Web Audio. Say so once, then carry on without that sound. */
  private report(error: unknown): void {
    if (this.warned) return;
    this.warned = true;
    console.warn('Audio: Web Audio reported a problem. The game continues without sound.', error);
  }
}

/**
 * Creates the game's audio engine.
 *
 * Creating it is free: no AudioContext exists until unlock() is called from a user gesture.
 * `seed` drives the note choices of the generative music, so the same seed gives the same
 * music; it does not affect any sound effect.
 */
export function createAudioEngine(options: { seed?: number } = {}): AudioEngine {
  return new WebAudioEngine(options.seed ?? DEFAULT_SEED);
}
