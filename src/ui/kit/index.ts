/**
 * The UI kit: small functions that return ready-styled DOM elements, so that
 * every screen and every mini-game control looks and behaves the same.
 *
 * Import from here (`import { button, icon } from '@/ui/kit'`), not from the
 * single files. Looks live in styles/kit.css; class names start with "pm-".
 *
 * Mini-games may import this folder too (it is the one part of the presentation
 * layer they use): bindHold() and bindTap() connect their buttons to GameInput.
 */

export { type BindTapOptions, bindHold, bindTap } from './bind';
export {
  type ButtonOptions,
  type ButtonSize,
  type ButtonVariant,
  button,
  type IconButtonOptions,
  iconButton,
  isDisabled,
  setDisabled,
} from './button';
export { type CardOptions, type ChipOptions, card, chip } from './card';
export { configureKit, type KitEnvironment } from './context';
export {
  type ConfirmOptions,
  confirmWith,
  createDialogHost,
  type DialogAction,
  type DialogHandle,
  type DialogHost,
  type DialogHostOptions,
  type DialogOptions,
  type DialogResult,
} from './dialog';
export { HUD_ICONS, ICON_NAMES, type IconName, icon, TONE_ICONS } from './icons';
export { medal } from './medal';
export { type Meter, type MeterOptions, meter, meterForResource } from './meter';
export { MOTION } from './motion';
export { type ProgressBar, type ProgressBarOptions, progressBar } from './progress';
export { fadeScrollEdges } from './scroll';
export {
  type Segmented,
  type SegmentedOption,
  type SegmentedOptions,
  segmented,
} from './segmented';
export { type Slider, type SliderOptions, slider } from './slider';
export { type TabDef, type Tabs, type TabsOptions, tabs } from './tabs';
export { fill, srOnly, uniqueId } from './text';
export {
  createToastLane,
  type ToastLane,
  type ToastLaneOptions,
  type ToastOptions,
} from './toast';
export { type Toggle, type ToggleOptions, toggle } from './toggle';
