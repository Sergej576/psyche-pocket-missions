import { describe, expect, it } from 'vitest';
import { createMemoryStore } from '@/engine/storage';
import type { SettingKey, Settings } from './api';
import { SaveStore, type SettingsStorage } from './save';
import { DEFAULT_SETTINGS, SettingsManager, volumeToGain } from './settings-manager';
import { FakeDevice } from './test-fakes';

/** A settings drawer that remembers what was put into it. */
class FakeStorage implements SettingsStorage {
  readonly saved: Readonly<Settings>[] = [];

  constructor(private stored: Readonly<Record<string, unknown>> | null = null) {}

  loadSettings(): Readonly<Record<string, unknown>> | null {
    return this.stored;
  }

  saveSettings(values: Readonly<Settings>): void {
    this.saved.push(values);
    this.stored = { ...values };
  }
}

function setup(
  stored: Readonly<Record<string, unknown>> | null = null,
  prepare: (device: FakeDevice) => void = () => {},
): {
  settings: SettingsManager;
  storage: FakeStorage;
  device: FakeDevice;
  heard: { key: SettingKey; values: Readonly<Settings> }[];
} {
  const storage = new FakeStorage(stored);
  const device = new FakeDevice();
  prepare(device);
  const settings = new SettingsManager(storage, device);
  const heard: { key: SettingKey; values: Readonly<Settings> }[] = [];
  settings.changed.connect((change) => heard.push(change));
  return { settings, storage, device, heard };
}

/** set() for values the type system would not let through. */
function setAnything(settings: SettingsManager, key: string, value: unknown): unknown {
  return settings.set(key as SettingKey, value as never);
}

describe('SettingsManager: defaults', () => {
  it('starts with the documented defaults', () => {
    const { settings } = setup();
    expect(settings.values).toEqual({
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
    expect(settings.defaults).toEqual(settings.values);
    expect(settings.defaults).toBe(DEFAULT_SETTINGS);
  });

  it('hands out frozen values', () => {
    const { settings } = setup();
    expect(Object.isFrozen(settings.values)).toBe(true);
    expect(Object.isFrozen(settings.defaults)).toBe(true);
  });

  it('writes nothing just by starting up', () => {
    expect(setup().storage.saved).toEqual([]);
    expect(setup({ masterVolume: 'broken' }).storage.saved).toEqual([]);
  });
});

describe('SettingsManager: set', () => {
  it('applies, saves and announces an accepted value', () => {
    const { settings, storage, heard } = setup();
    const before = settings.values;

    expect(settings.set('musicVolume', 35)).toEqual({ ok: true });

    expect(settings.values.musicVolume).toBe(35);
    expect(settings.values).not.toBe(before);
    expect(before.musicVolume).toBe(60);
    expect(Object.isFrozen(settings.values)).toBe(true);
    expect(storage.saved).toEqual([{ ...DEFAULT_SETTINGS, musicVolume: 35 }]);
    expect(heard).toEqual([{ key: 'musicVolume', values: settings.values }]);
    expect(heard[0]?.values).toBe(settings.values);
  });

  it('saves on every accepted change', () => {
    const { settings, storage } = setup();
    settings.set('masterVolume', 50);
    settings.set('haptics', false);
    settings.set('quality', 'low');
    expect(storage.saved).toHaveLength(3);
    expect(storage.saved[2]).toEqual({
      ...DEFAULT_SETTINGS,
      masterVolume: 50,
      haptics: false,
      quality: 'low',
    });
  });

  it('accepts the value it already has without saving or announcing again', () => {
    const { settings, storage, heard } = setup();
    const before = settings.values;
    expect(settings.set('sfxVolume', 90)).toEqual({ ok: true });
    expect(settings.values).toBe(before);
    expect(storage.saved).toEqual([]);
    expect(heard).toEqual([]);
  });

  it('accepts every value in the documented ranges', () => {
    const { settings } = setup();
    for (const key of ['masterVolume', 'musicVolume', 'sfxVolume'] as const) {
      for (let value = 0; value <= 100; value += 5) {
        expect(settings.set(key, value), `${key} ${value}`).toEqual({ ok: true });
        expect(settings.values[key]).toBe(value);
      }
    }
    for (let value = 60; value <= 140; value += 5) {
      expect(settings.set('brightness', value), `brightness ${value}`).toEqual({ ok: true });
      expect(settings.values.brightness).toBe(value);
    }
    for (const value of ['auto', 'low', 'high'] as const) {
      expect(settings.set('quality', value)).toEqual({ ok: true });
      expect(settings.values.quality).toBe(value);
    }
    for (const value of ['system', 'on', 'off'] as const) {
      expect(settings.set('reducedMotion', value)).toEqual({ ok: true });
      expect(settings.values.reducedMotion).toBe(value);
    }
    for (const key of ['highContrast', 'largeText', 'relaxedPace', 'haptics', 'showFps'] as const) {
      for (const value of [true, false, true]) {
        expect(settings.set(key, value)).toEqual({ ok: true });
        expect(settings.values[key]).toBe(value);
      }
    }
  });

  const REFUSED: readonly [string, unknown][] = [
    // Out of range.
    ['masterVolume', -5],
    ['masterVolume', 105],
    ['musicVolume', 1000],
    ['sfxVolume', -0.0001],
    ['brightness', 55],
    ['brightness', 145],
    ['brightness', 0],
    // Off the step.
    ['masterVolume', 42],
    ['musicVolume', 2.5],
    ['sfxVolume', 99],
    ['brightness', 101],
    ['brightness', 62.5],
    // Not a usable number.
    ['masterVolume', Number.NaN],
    ['masterVolume', Number.POSITIVE_INFINITY],
    ['brightness', Number.NEGATIVE_INFINITY],
    // The wrong type.
    ['masterVolume', '50'],
    ['masterVolume', null],
    ['masterVolume', undefined],
    ['masterVolume', true],
    ['brightness', [100]],
    ['quality', 'ultra'],
    ['quality', 'LOW'],
    ['quality', 1],
    ['quality', null],
    ['reducedMotion', true],
    ['reducedMotion', 'auto'],
    ['reducedMotion', ''],
    ['highContrast', 'true'],
    ['highContrast', 1],
    ['largeText', null],
    ['relaxedPace', undefined],
    ['haptics', 0],
    ['showFps', {}],
  ];

  for (const [key, value] of REFUSED) {
    it(`refuses ${key} = ${JSON.stringify(value) ?? String(value)} and keeps the old value`, () => {
      const { settings, storage, heard } = setup();
      const before = settings.values;

      const result = setAnything(settings, key, value);

      expect(result).toEqual({ ok: false, reason: expect.stringContaining(key) });
      expect(settings.values).toBe(before);
      expect(storage.saved).toEqual([]);
      expect(heard).toEqual([]);
    });
  }

  it('gives a short reason that names the setting and what it expects', () => {
    const { settings } = setup();
    expect(settings.set('masterVolume', 42)).toEqual({
      ok: false,
      reason: 'masterVolume must be a whole number from 0 to 100 in steps of 5',
    });
    expect(settings.set('brightness', 200)).toEqual({
      ok: false,
      reason: 'brightness must be a whole number from 60 to 140 in steps of 5',
    });
    expect(setAnything(settings, 'quality', 'ultra')).toEqual({
      ok: false,
      reason: "quality must be one of 'auto', 'low', 'high'",
    });
    expect(setAnything(settings, 'haptics', 'on')).toEqual({
      ok: false,
      reason: 'haptics must be true or false',
    });
  });

  it('refuses settings that do not exist', () => {
    const { settings, storage, heard } = setup();
    for (const key of ['volume', '', 'toString', '__proto__', 'constructor']) {
      const result = setAnything(settings, key, 50);
      expect(result, key).toEqual({ ok: false, reason: expect.stringContaining('no setting') });
    }
    expect(settings.values).toEqual(DEFAULT_SETTINGS);
    expect(storage.saved).toEqual([]);
    expect(heard).toEqual([]);
  });

  it('keeps an earlier accepted value when a later one is refused', () => {
    const { settings } = setup();
    settings.set('brightness', 120);
    settings.set('brightness', 500);
    expect(settings.values.brightness).toBe(120);
  });
});

describe('SettingsManager: loading stored settings', () => {
  it('uses stored values that are valid', () => {
    const stored: Settings = {
      masterVolume: 0,
      musicVolume: 100,
      sfxVolume: 5,
      brightness: 140,
      quality: 'low',
      reducedMotion: 'on',
      highContrast: true,
      largeText: true,
      relaxedPace: true,
      haptics: false,
      showFps: true,
    };
    expect(setup({ ...stored }).settings.values).toEqual(stored);
  });

  it('replaces only the damaged fields by their defaults', () => {
    const { settings } = setup({
      masterVolume: 43, // off the step
      musicVolume: 25,
      sfxVolume: '90', // wrong type
      brightness: 300, // out of range
      quality: 'high',
      reducedMotion: 'sometimes', // unknown choice
      highContrast: true,
      largeText: 'yes', // wrong type
      relaxedPace: null,
      haptics: false,
      // showFps is missing
      somethingElse: 'ignored',
    });
    expect(settings.values).toEqual({
      masterVolume: 80,
      musicVolume: 25,
      sfxVolume: 90,
      brightness: 100,
      quality: 'high',
      reducedMotion: 'system',
      highContrast: true,
      largeText: false,
      relaxedPace: false,
      haptics: false,
      showFps: false,
    });
    expect(Object.keys(settings.values)).toEqual(Object.keys(DEFAULT_SETTINGS));
  });

  it('falls back to the defaults when nothing usable is stored', () => {
    expect(setup(null).settings.values).toEqual(DEFAULT_SETTINGS);
    expect(setup({}).settings.values).toEqual(DEFAULT_SETTINGS);
  });

  it('remembers settings across visits through the save store', () => {
    const store = createMemoryStore();
    const device = new FakeDevice();
    const first = new SettingsManager(new SaveStore(store), device);
    first.set('musicVolume', 20);
    first.set('reducedMotion', 'on');
    first.set('musicVolume', 21); // refused

    const second = new SettingsManager(new SaveStore(store), device);
    expect(second.values).toEqual({ ...DEFAULT_SETTINGS, musicVolume: 20, reducedMotion: 'on' });
  });

  it('sanitises settings that another page damaged in storage', () => {
    const store = createMemoryStore();
    store.set('settings', '{"masterVolume":35,"quality":"extreme","brightness":"bright"}');
    const settings = new SettingsManager(new SaveStore(store), new FakeDevice());
    expect(settings.values).toEqual({ ...DEFAULT_SETTINGS, masterVolume: 35 });

    store.set('settings', 'not json at all');
    const again = new SettingsManager(new SaveStore(store), new FakeDevice());
    expect(again.values).toEqual(DEFAULT_SETTINGS);
  });

  it('survives the progress being erased', () => {
    const store = createMemoryStore();
    const save = new SaveStore(store);
    const settings = new SettingsManager(save, new FakeDevice());
    settings.set('largeText', true);
    save.resetProgress();
    expect(new SettingsManager(new SaveStore(store), new FakeDevice()).values.largeText).toBe(true);
  });
});

describe('SettingsManager: resetToDefaults', () => {
  it('restores every default, saves once and announces each changed setting', () => {
    const { settings, storage, heard } = setup();
    settings.set('masterVolume', 10);
    settings.set('quality', 'low');
    settings.set('haptics', false);
    storage.saved.length = 0;
    heard.length = 0;

    settings.resetToDefaults();

    expect(settings.values).toEqual(DEFAULT_SETTINGS);
    expect(storage.saved).toEqual([DEFAULT_SETTINGS]);
    expect(heard.map((change) => change.key)).toEqual(['masterVolume', 'quality', 'haptics']);
    // Every announcement already shows the final values.
    for (const change of heard) expect(change.values).toBe(settings.values);
  });

  it('does nothing when everything is at its default already', () => {
    const { settings, storage, heard } = setup();
    settings.resetToDefaults();
    expect(storage.saved).toEqual([]);
    expect(heard).toEqual([]);
  });

  it('brings the game view back as well', () => {
    const { settings } = setup();
    settings.set('highContrast', true);
    settings.set('relaxedPace', true);
    settings.set('reducedMotion', 'on');
    settings.set('quality', 'low');
    settings.resetToDefaults();
    expect(settings.game).toEqual({
      quality: 'high',
      reducedMotion: false,
      highContrast: false,
      relaxedPace: false,
    });
  });
});

describe('SettingsManager: what games see', () => {
  it('is one live object for the whole visit', () => {
    const { settings } = setup();
    const game = settings.game;
    settings.set('highContrast', true);
    settings.set('relaxedPace', true);
    settings.set('quality', 'low');
    settings.set('reducedMotion', 'on');
    settings.resetToDefaults();
    settings.set('relaxedPace', true);
    expect(settings.game).toBe(game);
    expect(game).toEqual({
      quality: 'high',
      reducedMotion: false,
      highContrast: false,
      relaxedPace: true,
    });
  });

  it('mirrors high contrast and relaxed pace', () => {
    const { settings } = setup({ highContrast: true, relaxedPace: true });
    expect(settings.game.highContrast).toBe(true);
    expect(settings.game.relaxedPace).toBe(true);
    settings.set('highContrast', false);
    settings.set('relaxedPace', false);
    expect(settings.game.highContrast).toBe(false);
    expect(settings.game.relaxedPace).toBe(false);
  });

  it('is up to date inside a changed listener', () => {
    const { settings } = setup();
    const seen: boolean[] = [];
    settings.changed.connect(() => seen.push(settings.game.highContrast));
    settings.set('highContrast', true);
    expect(seen).toEqual([true]);
  });
});

describe('SettingsManager: quality', () => {
  it('resolves auto from the class of the device', () => {
    expect(setup(null, (device) => (device.tier = 'high')).settings.game.quality).toBe('high');
    expect(setup(null, (device) => (device.tier = 'low')).settings.game.quality).toBe('low');
  });

  it('asks the device once, at start-up', () => {
    const { settings, device } = setup();
    device.tier = 'low';
    settings.set('quality', 'high');
    settings.set('quality', 'auto');
    expect(settings.game.quality).toBe('high');
  });

  it('lets an explicit choice win over the device', () => {
    const { settings } = setup(null, (device) => (device.tier = 'low'));
    settings.set('quality', 'high');
    expect(settings.game.quality).toBe('high');
    settings.set('quality', 'low');
    expect(settings.game.quality).toBe('low');
    settings.set('quality', 'auto');
    expect(settings.game.quality).toBe('low');
  });

  it('downgrades auto to low for the rest of the visit after slow frames', () => {
    const { settings, storage, heard } = setup();
    expect(settings.game.quality).toBe('high');

    settings.reportSlowFrames();

    expect(settings.game.quality).toBe('low');
    // The stored choice is still "auto": the next visit measures again.
    expect(settings.values.quality).toBe('auto');
    expect(storage.saved).toEqual([]);
    expect(heard).toEqual([{ key: 'quality', values: settings.values }]);

    // Nothing brings it back during this visit, not even a detour or a reset.
    settings.set('quality', 'high');
    settings.set('quality', 'auto');
    expect(settings.game.quality).toBe('low');
    settings.set('quality', 'low');
    settings.resetToDefaults();
    expect(settings.values.quality).toBe('auto');
    expect(settings.game.quality).toBe('low');
  });

  it('announces slow frames only when they change something', () => {
    const { settings, heard } = setup();
    settings.reportSlowFrames();
    settings.reportSlowFrames();
    expect(heard).toHaveLength(1);

    const explicit = setup();
    explicit.settings.set('quality', 'high');
    explicit.heard.length = 0;
    explicit.settings.reportSlowFrames();
    expect(explicit.settings.game.quality).toBe('high');
    expect(explicit.heard).toEqual([]);
    // The measurement is remembered for when the player goes back to auto.
    explicit.settings.set('quality', 'auto');
    expect(explicit.settings.game.quality).toBe('low');

    const alreadyLow = setup(null, (device) => (device.tier = 'low'));
    alreadyLow.settings.reportSlowFrames();
    expect(alreadyLow.heard).toEqual([]);
  });
});

describe('SettingsManager: reduced motion', () => {
  it('follows the system while set to system', () => {
    expect(setup(null, (d) => (d.reducedMotion = true)).settings.game.reducedMotion).toBe(true);
    expect(setup(null, (d) => (d.reducedMotion = false)).settings.game.reducedMotion).toBe(false);
  });

  it('reacts when the system preference changes', () => {
    const { settings, device, storage, heard } = setup();
    device.switchReducedMotion(true);
    expect(settings.game.reducedMotion).toBe(true);
    expect(heard).toEqual([{ key: 'reducedMotion', values: settings.values }]);
    expect(settings.values.reducedMotion).toBe('system');
    expect(storage.saved).toEqual([]);

    device.switchReducedMotion(false);
    expect(settings.game.reducedMotion).toBe(false);
    expect(heard).toHaveLength(2);
  });

  it('lets an explicit choice win over the system', () => {
    const { settings, device, heard } = setup(null, (d) => (d.reducedMotion = true));
    settings.set('reducedMotion', 'off');
    expect(settings.game.reducedMotion).toBe(false);
    settings.set('reducedMotion', 'on');
    expect(settings.game.reducedMotion).toBe(true);
    heard.length = 0;

    // The system flips while the player has chosen for themselves: nothing changes...
    device.switchReducedMotion(false);
    expect(settings.game.reducedMotion).toBe(true);
    expect(heard).toEqual([]);

    // ...but the new preference is known as soon as they go back to "system".
    settings.set('reducedMotion', 'system');
    expect(settings.game.reducedMotion).toBe(false);
  });

  it('stops watching the system when destroyed', () => {
    const { settings, device, heard } = setup();
    expect(device.listening).toBe(1);
    settings.destroy();
    expect(device.listening).toBe(0);
    device.switchReducedMotion(true);
    expect(heard).toEqual([]);
  });
});

describe('volumeToGain', () => {
  it('squares the percentage', () => {
    expect(volumeToGain(0)).toBe(0);
    expect(volumeToGain(100)).toBe(1);
    expect(volumeToGain(50)).toBe(0.25);
    expect(volumeToGain(80)).toBeCloseTo(0.64, 12);
    expect(volumeToGain(10)).toBeCloseTo(0.01, 12);
  });

  it('never decreases as the percentage goes up', () => {
    let previous = -1;
    for (let percent = 0; percent <= 100; percent += 5) {
      const gain = volumeToGain(percent);
      expect(gain).toBeGreaterThan(previous);
      previous = gain;
    }
  });

  it('stays within 0..1 for anything it is given', () => {
    expect(volumeToGain(-20)).toBe(0);
    expect(volumeToGain(250)).toBe(1);
    expect(volumeToGain(Number.NaN)).toBe(0);
    expect(volumeToGain(Number.POSITIVE_INFINITY)).toBe(1);
    expect(volumeToGain('loud' as unknown as number)).toBe(0);
  });
});
