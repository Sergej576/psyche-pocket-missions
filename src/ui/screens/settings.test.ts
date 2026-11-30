// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type GameSettings,
  GameState,
  type SettingKey,
  type SettingResult,
  type Settings,
  type SettingsApi,
} from '@/logic/api';
import { mountShell, type Shell } from '@/ui/app';
import type { Screen } from '@/ui/screen';
import {
  createMockServices,
  type MockOptions,
  type MockServices,
} from '../../../tests/e2e/fixtures/ui-gallery/mock-services';
import { createSettingsScreen } from './settings';

/** A settings service that refuses every value of the given settings and passes the rest on. */
function refusing(real: SettingsApi, refused: readonly SettingKey[]): SettingsApi {
  return {
    get values(): Readonly<Settings> {
      return real.values;
    },
    defaults: real.defaults,
    set<K extends SettingKey>(key: K, value: Settings[K]): SettingResult {
      if (refused.includes(key)) return { ok: false, reason: `${key} is refused by the test` };
      return real.set(key, value);
    },
    resetToDefaults: () => real.resetToDefaults(),
    changed: real.changed,
    get game(): Readonly<GameSettings> {
      return real.game;
    },
  };
}

describe('settings screen', () => {
  let mocks: MockServices;
  let shell: Shell;
  let screen: Screen;

  const mount = (options: MockOptions = {}, refused: readonly SettingKey[] = []): void => {
    const base = createMockServices(options);
    mocks = refused.length === 0 ? base : { ...base, settings: refusing(base.settings, refused) };
    shell = mountShell(document.body, mocks);
    screen = createSettingsScreen(shell.ui);
    shell.show(screen, 'cover');
  };

  afterEach(() => {
    screen.destroy();
    shell.destroy();
    vi.useRealTimers();
  });

  const row = (key: SettingKey): HTMLElement =>
    screen.el.querySelector(`[data-setting="${key}"]`) as HTMLElement;
  const sliderOf = (key: SettingKey): HTMLInputElement =>
    row(key).querySelector('input[type="range"]') as HTMLInputElement;
  const switchOf = (key: SettingKey): HTMLButtonElement =>
    row(key).querySelector('[role="switch"]') as HTMLButtonElement;
  const optionOf = (key: SettingKey, value: string): HTMLButtonElement =>
    row(key).querySelector(`[role="radio"][data-value="${value}"]`) as HTMLButtonElement;
  const drag = (key: SettingKey, value: number): void => {
    const input = sliderOf(key);
    input.value = String(value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const toastTexts = (): string[] =>
    Array.from(shell.layers.toast.querySelectorAll('.pm-toast__text')).map(
      (toast) => toast.textContent ?? '',
    );
  /** A button of the dialog on top (a closed one may still be fading out below it). */
  const dialogButton = (label: string): HTMLButtonElement => {
    const open = shell.layers.modal.querySelectorAll('.pm-modal:not(.is-leaving)');
    const top = open[open.length - 1];
    const buttons = Array.from(top?.querySelectorAll<HTMLButtonElement>('button') ?? []);
    const found = buttons.find((candidate) => candidate.textContent === label);
    if (found === undefined) throw new Error(`No dialog button "${label}".`);
    return found;
  };

  it('starts every control from the stored value', () => {
    mount({
      settings: {
        masterVolume: 35,
        brightness: 120,
        quality: 'high',
        reducedMotion: 'off',
        relaxedPace: true,
        haptics: false,
      },
    });
    expect(sliderOf('masterVolume').value).toBe('35');
    expect(sliderOf('masterVolume').getAttribute('aria-valuetext')).toBe('35%');
    expect(sliderOf('brightness').value).toBe('120');
    expect(optionOf('quality', 'high').getAttribute('aria-checked')).toBe('true');
    expect(optionOf('reducedMotion', 'off').getAttribute('aria-checked')).toBe('true');
    expect(switchOf('relaxedPace').getAttribute('aria-checked')).toBe('true');
    expect(switchOf('haptics').getAttribute('aria-checked')).toBe('false');
    expect(switchOf('showFps').getAttribute('aria-checked')).toBe('false');
  });

  it('writes every change through settings.set()', () => {
    mount();
    const set = vi.spyOn(mocks.settings, 'set');
    drag('musicVolume', 40);
    optionOf('quality', 'low').click();
    optionOf('reducedMotion', 'on').click();
    switchOf('largeText').click();
    switchOf('showFps').click();
    expect(set.mock.calls).toEqual([
      ['musicVolume', 40],
      ['quality', 'low'],
      ['reducedMotion', 'on'],
      ['largeText', true],
      ['showFps', true],
    ]);
    expect(mocks.settings.values).toMatchObject({
      musicVolume: 40,
      quality: 'low',
      reducedMotion: 'on',
      largeText: true,
      showFps: true,
    });
  });

  it('shows the stored value again, with a message, when a value is refused', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    mount({}, ['brightness', 'relaxedPace', 'quality']);
    const strings = mocks.content.ui.settings;

    drag('brightness', 120);
    expect(sliderOf('brightness').value).toBe('100');
    expect(sliderOf('brightness').getAttribute('aria-valuetext')).toBe('100%');
    expect(row('brightness').querySelector('.pm-slider__value')?.textContent).toBe('100%');

    switchOf('relaxedPace').click();
    expect(switchOf('relaxedPace').getAttribute('aria-checked')).toBe('false');

    optionOf('quality', 'high').click();
    expect(optionOf('quality', 'auto').getAttribute('aria-checked')).toBe('true');
    expect(optionOf('quality', 'high').getAttribute('aria-checked')).toBe('false');

    expect(toastTexts().join(' | ')).toContain(
      strings.refused.replace('{setting}', strings.brightness),
    );
    expect(warn).toHaveBeenCalledWith('Settings: brightness is refused by the test');
  });

  it('follows values that change somewhere else', () => {
    mount();
    mocks.settings.set('sfxVolume', 30);
    mocks.settings.set('highContrast', true);
    mocks.settings.set('reducedMotion', 'off');
    expect(sliderOf('sfxVolume').value).toBe('30');
    expect(switchOf('highContrast').getAttribute('aria-checked')).toBe('true');
    expect(optionOf('reducedMotion', 'off').getAttribute('aria-checked')).toBe('true');

    mocks.settings.resetToDefaults();
    expect(sliderOf('sfxVolume').value).toBe(String(mocks.settings.defaults.sfxVolume));
    expect(switchOf('highContrast').getAttribute('aria-checked')).toBe('false');
    expect(optionOf('reducedMotion', 'system').getAttribute('aria-checked')).toBe('true');
  });

  it('shows the mute hint only while the master volume is at zero', () => {
    mount();
    const hint = row('masterVolume').querySelector('.pm-settings__mute') as HTMLElement;
    expect(hint.hidden).toBe(true);
    expect(sliderOf('masterVolume').hasAttribute('aria-describedby')).toBe(false);

    drag('masterVolume', 0);
    expect(hint.hidden).toBe(false);
    expect(hint.textContent).toBe(mocks.content.ui.settings.muteHint);
    expect(sliderOf('masterVolume').getAttribute('aria-describedby')).toBe(hint.id);

    mocks.settings.set('masterVolume', 25);
    expect(hint.hidden).toBe(true);
    expect(sliderOf('masterVolume').hasAttribute('aria-describedby')).toBe(false);
  });

  it('plays one sample sound at the new volume when master or effects move', () => {
    vi.useFakeTimers();
    mount();
    const sfx = vi.spyOn(mocks.audio, 'sfx');

    drag('sfxVolume', 70);
    drag('sfxVolume', 65);
    drag('masterVolume', 60);
    expect(sfx).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(sfx.mock.calls).toEqual([['ui.toggle']]);

    // Music plays by itself, so moving its slider needs no sample.
    drag('musicVolume', 20);
    vi.advanceTimersByTime(200);
    expect(sfx).toHaveBeenCalledTimes(1);
  });

  it('restores the default settings only after the player confirms', async () => {
    mount({ settings: { brightness: 130, relaxedPace: true } });
    const strings = mocks.content.ui.settings.restoreDefaults;
    const restore = screen.el.querySelector('[data-action="restore-defaults"]') as HTMLElement;

    restore.click();
    dialogButton(mocks.content.ui.menu.kit.cancel).click();
    await Promise.resolve();
    expect(mocks.settings.values.brightness).toBe(130);

    restore.click();
    dialogButton(strings.confirm).click();
    await vi.waitFor(() => expect(mocks.settings.values.brightness).toBe(100));
    expect(sliderOf('brightness').value).toBe('100');
    expect(switchOf('relaxedPace').getAttribute('aria-checked')).toBe('false');
    expect(toastTexts().join(' | ')).toContain(strings.done);
  });

  it('erases the progress but keeps the settings after the player confirms', async () => {
    mount({ settings: { musicVolume: 15 } });
    mocks.mock.setRecord('laser-link', { plays: 3, medal: 'gold', bestScore: 800 });
    mocks.mock.setTopicsSeen(['laser-link.cat-video']);
    const strings = mocks.content.ui.settings.resetProgress;

    (screen.el.querySelector('[data-action="reset-progress"]') as HTMLElement).click();
    const dialog = shell.layers.modal.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.textContent).toContain(strings.message);
    dialogButton(strings.confirm).click();

    await vi.waitFor(() => expect(mocks.save.topicsSeen).toEqual([]));
    expect(mocks.save.record('laser-link').medal).toBeNull();
    expect(mocks.settings.values.musicVolume).toBe(15);
    expect(toastTexts().join(' | ')).toContain(strings.done);
  });

  it('goes back to where the player came from', () => {
    mount();
    mocks.state.dispatch({ type: 'START_GAME', gameId: 'orbit-ops' });
    mocks.state.dispatch({ type: 'BEGIN_PLAY' });
    mocks.state.dispatch({ type: 'PAUSE' });
    mocks.state.dispatch({ type: 'OPEN_SETTINGS' });
    (screen.el.querySelector('[data-action="back"]') as HTMLElement).click();
    expect(mocks.state.snapshot.state).toBe(GameState.PAUSED);
  });

  it('labels the choices with their visible names and hints', () => {
    mount();
    const group = row('reducedMotion').querySelector('[role="radiogroup"]') as HTMLElement;
    const name = document.getElementById(group.getAttribute('aria-labelledby') ?? '');
    const hint = document.getElementById(group.getAttribute('aria-describedby') ?? '');
    expect(name?.textContent).toBe(mocks.content.ui.settings.reducedMotion.label);
    expect(hint?.textContent).toBe(mocks.content.ui.settings.reducedMotion.hint);
    expect(group.hasAttribute('aria-label')).toBe(false);
  });

  it('stops following the settings when it is destroyed', () => {
    mount();
    screen.destroy();
    mocks.settings.set('musicVolume', 5);
    expect(sliderOf('musicVolume').value).toBe(String(mocks.settings.defaults.musicVolume));
  });
});
