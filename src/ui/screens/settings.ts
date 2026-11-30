/**
 * The settings screen (the SETTINGS state, UC-008, SFR-12).
 *
 * It is reached from the main menu or from the pause menu and works the same in
 * both: BACK returns to wherever the player came from (the state machine keeps
 * track of that, the screen only dispatches BACK).
 *
 * Four numbered panels: Sound, Display, Play and Advanced. Every control
 *  - starts from the stored value (services.settings.values),
 *  - writes through services.settings.set(),
 *  - shows the stored value again, with a short message, when set() refuses the
 *    new one (UC-008 extension 4a), and
 *  - follows settings.changed, so it stays right when a value changes somewhere
 *    else (the defaults are restored, a test hook, the device's motion setting).
 *
 * The screen applies nothing itself: the app root reacts to brightness, contrast,
 * text size and motion, and the session controller to the volumes.
 */

import '@/ui/styles/settings.css';

import type { ChoiceStrings, SwitchStrings } from '@/content/ui/settings';
import type { SettingKey, Settings } from '@/logic/api';
import { h } from '@/ui/dom';
import {
  button,
  card,
  fadeScrollEdges,
  fill,
  icon,
  iconButton,
  type Slider,
  segmented,
  slider,
  toggle,
  uniqueId,
} from '@/ui/kit';
import type { Screen, ScreenFactory } from '@/ui/screen';

/**
 * Shortest time in milliseconds between two sample sounds while a volume slider
 * moves. Dragging produces many changes per second; this keeps the preview to a
 * few calm blips, the last of which always plays at the final volume.
 */
const SAMPLE_INTERVAL_MS = 180;

/** The settings that are switches, and the ones that are a choice of a few options. */
type SwitchKey = 'highContrast' | 'largeText' | 'relaxedPace' | 'haptics' | 'showFps';
type ChoiceKey = 'quality' | 'reducedMotion';

/** For each setting, the function that shows a value on its control. */
type Views = { [K in SettingKey]?: (value: Settings[K]) => void };

/** Builds the settings screen. */
export const createSettingsScreen: ScreenFactory = (ui) => {
  const { services } = ui;
  const { settings, state } = services;
  const strings = services.content.ui.settings;
  const kitWords = services.content.ui.menu.kit;
  const views: Views = {};
  let destroyed = false;

  const percent = (value: number): string => fill(kitWords.percent, { value });

  /** Shows the stored value of one setting on its control. */
  const refresh = <K extends SettingKey>(key: K): void => {
    views[key]?.(settings.values[key]);
  };

  /**
   * Asks the settings service to store a value. When it refuses, the control
   * goes back to the stored value and the player is told why nothing changed.
   * Returns true when the value was accepted.
   */
  const write = <K extends SettingKey>(key: K, value: Settings[K], name: string): boolean => {
    const result = settings.set(key, value);
    if (result.ok) return true;
    refresh(key);
    // The reason is a diagnostic for developers; the player gets the words from content.
    console.warn(`Settings: ${result.reason}`);
    ui.toasts.show({ text: fill(strings.refused, { setting: name }), tone: 'warn' });
    return false;
  };

  // ---------------------------------------------------------------------------
  // Control builders
  // ---------------------------------------------------------------------------

  const percentSlider = (
    key: 'masterVolume' | 'musicVolume' | 'sfxVolume' | 'brightness',
    label: string,
    range: { min: number; max: number },
    afterChange?: () => void,
  ): Slider => {
    const control = slider({
      label,
      min: range.min,
      max: range.max,
      step: 5,
      value: settings.values[key],
      format: percent,
      onChange: (value) => {
        if (write(key, value, label)) afterChange?.();
      },
    });
    views[key] = control.set;
    return control;
  };

  const choice = <K extends ChoiceKey>(
    key: K,
    texts: ChoiceStrings<Settings[K]>,
    order: readonly Settings[K][],
  ): HTMLElement => {
    const nameId = uniqueId('pm-settings-name');
    const hintId = uniqueId('pm-settings-hint');
    const control = segmented<Settings[K]>({
      label: texts.label,
      options: order.map((value) => ({ value, label: texts.options[value] })),
      value: settings.values[key],
      onChange: (value) => {
        write(key, value, texts.label);
      },
      className: 'pm-settings__choice',
    });
    // Named by the visible heading above it (instead of a second, invisible copy of it).
    control.el.removeAttribute('aria-label');
    control.el.setAttribute('aria-labelledby', nameId);
    control.el.setAttribute('aria-describedby', hintId);
    views[key] = control.set as Views[K];
    return h(
      'div',
      { class: 'pm-settings__row', data: { setting: key } },
      h('p', { class: 'pm-settings__name', id: nameId }, texts.label),
      control.el,
      h('p', { class: 'pm-settings__hint', id: hintId }, texts.hint),
    );
  };

  const switchRow = (
    key: SwitchKey,
    texts: SwitchStrings,
    afterChange?: (checked: boolean) => void,
  ): HTMLElement => {
    const control = toggle({
      label: texts.label,
      hint: texts.hint,
      checked: settings.values[key],
      onChange: (checked) => {
        if (write(key, checked, texts.label)) afterChange?.(checked);
      },
    });
    views[key] = control.set;
    return h(
      'div',
      { class: 'pm-settings__row pm-settings__row--switch', data: { setting: key } },
      control.el,
    );
  };

  const row = (key: SettingKey, ...content: HTMLElement[]): HTMLElement =>
    h('div', { class: 'pm-settings__row', data: { setting: key } }, content);

  /** Groups made so far: their number is shown before the heading ("01", "02", …). */
  let sectionCount = 0;

  /** A group: a numbered heading on a thin rule above one panel that holds its rows. */
  const section = (name: string, ...rows: HTMLElement[]): HTMLElement => {
    const headingId = uniqueId('pm-settings-heading');
    sectionCount += 1;
    return h(
      'section',
      { class: 'pm-settings__section', aria: { labelledby: headingId } },
      h(
        'h2',
        { class: 'pm-settings__heading', id: headingId },
        // Decoration for the eye; screen readers hear the name alone.
        h(
          'span',
          { class: 'pm-settings__index', aria: { hidden: true } },
          String(sectionCount).padStart(2, '0'),
        ),
        h('span', { class: 'pm-settings__heading-text' }, name),
      ),
      card({ className: 'pm-settings__card' }, rows),
    );
  };

  // ---------------------------------------------------------------------------
  // Sound
  // ---------------------------------------------------------------------------

  // A short sound at the new volume, so the player hears what the slider did.
  let sampleTimer = 0;
  const playSample = (): void => {
    if (sampleTimer !== 0) return;
    sampleTimer = window.setTimeout(() => {
      sampleTimer = 0;
      services.audio.sfx('ui.toggle');
    }, SAMPLE_INTERVAL_MS);
  };

  const muteHintId = uniqueId('pm-settings-mute');
  const muteHint = h(
    'p',
    { class: 'pm-settings__mute', id: muteHintId },
    icon('volume-x', 20),
    h('span', null, strings.muteHint),
  );

  const master = percentSlider('masterVolume', strings.masterVolume, { min: 0, max: 100 }, () => {
    if (settings.values.masterVolume === 0) ui.announce(strings.muteHint);
    playSample();
  });
  const showMaster = (value: number): void => {
    master.set(value);
    const muted = value === 0;
    muteHint.hidden = !muted;
    // Only described by the hint while it can be seen: hidden text would still be read.
    if (muted) master.input.setAttribute('aria-describedby', muteHintId);
    else master.input.removeAttribute('aria-describedby');
  };
  views.masterVolume = showMaster;
  showMaster(settings.values.masterVolume);

  const music = percentSlider('musicVolume', strings.musicVolume, { min: 0, max: 100 });
  const effects = percentSlider('sfxVolume', strings.sfxVolume, { min: 0, max: 100 }, playSample);

  const sound = section(
    strings.sections.sound,
    row('masterVolume', master.el, muteHint),
    row('musicVolume', music.el),
    row('sfxVolume', effects.el),
  );

  // ---------------------------------------------------------------------------
  // Display, Play, Advanced
  // ---------------------------------------------------------------------------

  const brightness = percentSlider('brightness', strings.brightness, { min: 60, max: 140 });
  const display = section(
    strings.sections.display,
    row('brightness', brightness.el),
    choice('quality', strings.quality, ['auto', 'low', 'high']),
    choice('reducedMotion', strings.reducedMotion, ['system', 'on', 'off']),
    switchRow('highContrast', strings.highContrast),
    switchRow('largeText', strings.largeText),
  );

  const play = section(
    strings.sections.play,
    switchRow('relaxedPace', strings.relaxedPace),
    // A buzz straight away, so the player can tell whether this phone vibrates at all.
    switchRow('haptics', strings.haptics, (checked) => {
      if (checked) services.haptics.pulse('tap');
    }),
  );

  const restoreDefaults = async (): Promise<void> => {
    const texts = strings.restoreDefaults;
    const confirmed = await ui.confirm({
      title: texts.title,
      message: texts.message,
      confirmLabel: texts.confirm,
      icon: 'rotate-ccw',
    });
    if (!confirmed || destroyed) return;
    settings.resetToDefaults();
    ui.toasts.show({ text: texts.done, tone: 'good' });
  };

  const resetProgress = async (): Promise<void> => {
    const texts = strings.resetProgress;
    const confirmed = await ui.confirm({
      title: texts.title,
      message: texts.message,
      confirmLabel: texts.confirm,
      danger: true,
      icon: 'triangle-alert',
    });
    if (!confirmed || destroyed) return;
    services.save.resetProgress();
    ui.toasts.show({ text: texts.done, tone: 'good' });
  };

  const resetHintId = uniqueId('pm-settings-hint');
  const resetButton = button({
    label: strings.resetProgress.label,
    variant: 'danger',
    icon: 'triangle-alert',
    block: true,
    attrs: { 'data-action': 'reset-progress', 'aria-describedby': resetHintId },
    onPress: () => {
      void resetProgress();
    },
  });

  const advanced = section(
    strings.sections.advanced,
    switchRow('showFps', strings.showFps),
    h(
      'div',
      { class: 'pm-settings__row pm-settings__actions' },
      button({
        label: strings.restoreDefaults.label,
        icon: 'rotate-ccw',
        block: true,
        attrs: { 'data-action': 'restore-defaults' },
        onPress: () => {
          void restoreDefaults();
        },
      }),
      resetButton,
      h('p', { class: 'pm-settings__hint', id: resetHintId }, strings.resetProgress.hint),
    ),
  );

  // ---------------------------------------------------------------------------
  // The screen
  // ---------------------------------------------------------------------------

  const body = h(
    'div',
    { class: 'pm-scroll pm-settings__body' },
    h('div', { class: 'pm-page pm-settings__page' }, sound, display, play, advanced),
  );

  const el = h(
    'div',
    { class: 'pm-screen pm-settings', data: { screen: 'settings' } },
    h(
      'header',
      { class: 'pm-topbar' },
      iconButton({
        icon: 'arrow-left',
        label: strings.back,
        attrs: { 'data-action': 'back' },
        onPress: () => state.dispatch({ type: 'BACK' }),
      }),
      h('h1', { class: 'pm-title' }, strings.title),
    ),
    body,
  );

  const stopFading = fadeScrollEdges(body);
  const stopListening = settings.changed.connect(({ key }) => refresh(key));

  const screen: Screen = {
    el,
    destroy(): void {
      destroyed = true;
      window.clearTimeout(sampleTimer);
      sampleTimer = 0;
      stopListening();
      stopFading();
    },
  };
  return screen;
};
