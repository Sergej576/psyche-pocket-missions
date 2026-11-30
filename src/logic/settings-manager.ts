/**
 * SETTINGS MANAGER: validates, applies and remembers the player's settings
 * (design report 6.1.2, UC-008, SFR-12).
 *
 * It answers three questions:
 *
 *   values    What did the player choose? Shown on the settings screen and saved.
 *   set()     May this value be chosen? Anything outside the documented range is
 *             refused and the old value stays (UC-008 extension 4a).
 *   game      What does that mean for a mini-game right now? Here 'auto' and
 *             'system' are already worked out, so games never look at the device.
 *
 * Settings survive a restart of a session (SFR-09 resets everything EXCEPT
 * settings) and, where the browser allows storage, a reload of the page.
 */

import type { ReadonlySignal, Unsubscribe } from '@/engine/api';
import { Signal } from '@/engine/signal';
import type { GameSettings, SettingKey, SettingResult, Settings, SettingsApi } from './api';
import type { SettingsStorage } from './save';

/** The settings of a first visit. */
export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  masterVolume: 80,
  musicVolume: 60,
  sfxVolume: 90,
  brightness: 100,
  quality: 'auto',
  reducedMotion: 'system',
  highContrast: false,
  largeText: false,
  relaxedPace: false,
  haptics: true,
  showFps: false,
});

/**
 * What the settings manager needs to know about the device. The composition root
 * passes the engine's platform functions; tests pass fakes.
 */
export interface SettingsEnvironment {
  /** Rough performance class of the device: what quality 'auto' starts out as. */
  deviceTier(): 'low' | 'high';
  /** True when the system asks for less animation: what reducedMotion 'system' follows. */
  prefersReducedMotion(): boolean;
  /** Calls `listener` whenever that system preference changes. Returns "stop listening". */
  onReducedMotionChange(listener: (reduced: boolean) => void): Unsubscribe;
}

/**
 * Turns a volume setting in percent (0..100) into a gain factor (0..1).
 *
 * Loudness is not heard linearly, so the percentage is squared: 50% gives a gain of
 * 0.25, which sounds about half as loud. NOTE: the engine's AudioEngine.setVolumes()
 * already applies this curve to the 0..1 values it is given. Pass it `percent / 100`
 * and use this function only where a real gain is needed; never apply the curve twice.
 */
export function volumeToGain(percent: number): number {
  if (typeof percent !== 'number' || Number.isNaN(percent)) return 0;
  const level = Math.min(100, Math.max(0, percent)) / 100;
  return level * level;
}

// ---------------------------------------------------------------------------
// Validation rules
// ---------------------------------------------------------------------------

/** Decides whether a value may be stored for one setting. */
interface Rule<T> {
  accepts(value: unknown): value is T;
  /** Completes the sentence "<setting> must be ..." in the reason for a refusal. */
  readonly expected: string;
}

/** A number that is `min`, `max` or a whole number of steps in between (NaN fails every test). */
function steppedNumber(min: number, max: number, step: number): Rule<number> {
  return {
    accepts: (value): value is number =>
      typeof value === 'number' && value >= min && value <= max && (value - min) % step === 0,
    expected: `a whole number from ${min} to ${max} in steps of ${step}`,
  };
}

function oneOf<T extends string>(choices: readonly T[]): Rule<T> {
  return {
    accepts: (value): value is T => (choices as readonly unknown[]).includes(value),
    expected: `one of ${choices.map((choice) => `'${choice}'`).join(', ')}`,
  };
}

const VOLUME = steppedNumber(0, 100, 5);
const ON_OFF: Rule<boolean> = {
  accepts: (value): value is boolean => typeof value === 'boolean',
  expected: 'true or false',
};

/** One rule per setting, matching the ranges documented on the Settings type in api.ts. */
const RULES: { readonly [K in SettingKey]: Rule<Settings[K]> } = {
  masterVolume: VOLUME,
  musicVolume: VOLUME,
  sfxVolume: VOLUME,
  brightness: steppedNumber(60, 140, 5),
  quality: oneOf(['auto', 'low', 'high']),
  reducedMotion: oneOf(['system', 'on', 'off']),
  highContrast: ON_OFF,
  largeText: ON_OFF,
  relaxedPace: ON_OFF,
  haptics: ON_OFF,
  showFps: ON_OFF,
};

const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS) as SettingKey[];

const ACCEPTED: SettingResult = Object.freeze({ ok: true });

/** The stored value of one setting if it passes that setting's rule, otherwise the default. */
function storedOrDefault<K extends SettingKey>(
  stored: Readonly<Record<string, unknown>>,
  key: K,
): Settings[K] {
  const rule: Rule<Settings[K]> = RULES[key];
  const candidate = stored[key];
  return rule.accepts(candidate) ? candidate : DEFAULT_SETTINGS[key];
}

/**
 * Builds valid settings from stored data, one field at a time: a field that is
 * missing or damaged gets its default, and the other fields are kept.
 */
function sanitize(stored: Readonly<Record<string, unknown>> | null): Readonly<Settings> {
  if (stored === null) return DEFAULT_SETTINGS;
  return Object.freeze({
    masterVolume: storedOrDefault(stored, 'masterVolume'),
    musicVolume: storedOrDefault(stored, 'musicVolume'),
    sfxVolume: storedOrDefault(stored, 'sfxVolume'),
    brightness: storedOrDefault(stored, 'brightness'),
    quality: storedOrDefault(stored, 'quality'),
    reducedMotion: storedOrDefault(stored, 'reducedMotion'),
    highContrast: storedOrDefault(stored, 'highContrast'),
    largeText: storedOrDefault(stored, 'largeText'),
    relaxedPace: storedOrDefault(stored, 'relaxedPace'),
    haptics: storedOrDefault(stored, 'haptics'),
    showFps: storedOrDefault(stored, 'showFps'),
  });
}

/**
 * Implements SettingsApi.
 *
 *     const settings = new SettingsManager(save, environment);
 *     settings.set('musicVolume', 40);     // { ok: true }
 *     settings.set('musicVolume', 43);     // { ok: false, reason: 'musicVolume must be ...' }
 *     if (settings.game.reducedMotion) skipTheScreenShake();
 *
 * Good to know:
 * - `values` is a frozen object that is replaced on every change, never modified.
 * - `game` is ONE object for the whole visit whose fields are kept up to date.
 *   Games read it when they need it (`context.settings.reducedMotion`) and must
 *   not copy it.
 * - `changed` also fires, with the key 'quality' or 'reducedMotion', when the
 *   meaning of 'auto' or 'system' changes although the stored value did not: after
 *   reportSlowFrames() and when the system's reduce-motion preference flips. A
 *   listener that reads `game` on every `changed` is therefore always up to date.
 * - The `reason` of a refusal is a short diagnostic for developers and logs. Text
 *   for the player comes from src/content, like all other text.
 */
export class SettingsManager implements SettingsApi {
  readonly defaults: Readonly<Settings> = DEFAULT_SETTINGS;
  readonly changed: ReadonlySignal<{ key: SettingKey; values: Readonly<Settings> }>;
  readonly game: Readonly<GameSettings>;

  private readonly storage: SettingsStorage;
  private readonly changedSignal = new Signal<{ key: SettingKey; values: Readonly<Settings> }>();
  /** The object behind `game`, which only this class may write to. */
  private readonly liveGame: { -readonly [K in keyof GameSettings]: GameSettings[K] };
  private readonly stopWatchingMotion: Unsubscribe;
  private current: Readonly<Settings>;
  /** What quality 'auto' means on this device. Can only go down during a visit. */
  private autoQuality: 'low' | 'high';
  private systemReducedMotion: boolean;

  constructor(storage: SettingsStorage, environment: SettingsEnvironment) {
    this.storage = storage;
    this.changed = this.changedSignal;
    this.current = sanitize(storage.loadSettings());
    this.autoQuality = environment.deviceTier();
    this.systemReducedMotion = environment.prefersReducedMotion();
    this.liveGame = {
      quality: this.resolveQuality(),
      reducedMotion: this.resolveReducedMotion(),
      highContrast: this.current.highContrast,
      relaxedPace: this.current.relaxedPace,
    };
    this.game = this.liveGame;
    this.stopWatchingMotion = environment.onReducedMotionChange((reduced) => {
      this.systemReducedMotion = reduced;
      this.refreshGame('reducedMotion');
    });
  }

  get values(): Readonly<Settings> {
    return this.current;
  }

  set<K extends SettingKey>(key: K, value: Settings[K]): SettingResult {
    // Only possible from untyped callers (the test hooks pass on whatever they are given).
    if (!SETTING_KEYS.includes(key)) {
      return { ok: false, reason: `there is no setting called "${String(key)}"` };
    }
    const rule: Rule<Settings[K]> = RULES[key];
    if (!rule.accepts(value)) return { ok: false, reason: `${key} must be ${rule.expected}` };
    if (this.current[key] === value) return ACCEPTED;

    this.current = Object.freeze({ ...this.current, [key]: value });
    this.storage.saveSettings(this.current);
    this.updateGame();
    this.changedSignal.emit({ key, values: this.current });
    return ACCEPTED;
  }

  resetToDefaults(): void {
    const previous = this.current;
    const changedKeys = SETTING_KEYS.filter((key) => previous[key] !== DEFAULT_SETTINGS[key]);
    if (changedKeys.length === 0) return;
    this.current = DEFAULT_SETTINGS;
    this.storage.saveSettings(this.current);
    this.updateGame();
    // One announcement per setting that changed, each already showing the final values.
    for (const key of changedKeys) this.changedSignal.emit({ key, values: this.current });
  }

  /**
   * Called by the session controller when the frame rate stays low during play.
   * From then on quality 'auto' means 'low' for the rest of the visit. A player who
   * explicitly chose 'high' keeps it, and nothing is saved: the next visit measures
   * again.
   */
  reportSlowFrames(): void {
    this.autoQuality = 'low';
    this.refreshGame('quality');
  }

  /** Stops listening to the system's reduce-motion preference and disconnects all listeners. */
  destroy(): void {
    this.stopWatchingMotion();
    this.changedSignal.clear();
  }

  private resolveQuality(): 'low' | 'high' {
    return this.current.quality === 'auto' ? this.autoQuality : this.current.quality;
  }

  private resolveReducedMotion(): boolean {
    const choice = this.current.reducedMotion;
    return choice === 'system' ? this.systemReducedMotion : choice === 'on';
  }

  /** Brings the fields of `game` up to date with `values` and the device. */
  private updateGame(): void {
    const game = this.liveGame;
    game.quality = this.resolveQuality();
    game.reducedMotion = this.resolveReducedMotion();
    game.highContrast = this.current.highContrast;
    game.relaxedPace = this.current.relaxedPace;
  }

  /**
   * For changes that come from the device and not from set(): updates `game` and,
   * if that changed what `key` means for games, announces it.
   */
  private refreshGame(key: 'quality' | 'reducedMotion'): void {
    const before = this.liveGame[key];
    this.updateGame();
    if (this.liveGame[key] !== before) this.changedSignal.emit({ key, values: this.current });
  }
}
