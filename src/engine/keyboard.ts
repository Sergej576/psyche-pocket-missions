import type { ReadonlySignal } from './api';
import { Signal } from './signal';

/** Payload of {@link KeySource.pressed}. */
export interface KeyPress {
  /** Physical key, e.g. "KeyA", "ArrowLeft", "Space" (see KeyboardEvent.code). */
  readonly code: string;
  /** True for the automatic repeats the system sends while the key stays held. */
  readonly repeat: boolean;
}

/** Payload of {@link KeySource.released}. */
export interface KeyRelease {
  /** Physical key that is no longer held, in the same form as in KeyPress. */
  readonly code: string;
}

/** Input types that do not take typed text: game keys still work while one of them has the focus. */
const NON_TEXT_INPUTS = [
  'button',
  'checkbox',
  'color',
  'file',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
];

/**
 * True when the user is typing into a form field, where keys must reach the field and not the
 * game. Checked by tag name and not with `instanceof` so it also works across iframes.
 * Buttons, checkboxes, radios and sliders do not count: they take no typed text.
 */
function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as (Partial<HTMLElement> & { type?: unknown }) | null;
  if (!element || typeof element.tagName !== 'string') return false;
  const tag = element.tagName;
  if (tag === 'INPUT') {
    const type = typeof element.type === 'string' ? element.type.toLowerCase() : 'text';
    return NON_TEXT_INPUTS.indexOf(type) === -1;
  }
  return tag === 'TEXTAREA' || tag === 'SELECT' || element.isContentEditable === true;
}

/**
 * Keyboard input for desktop players, with the traps of raw key events removed.
 *
 * Keys are identified by `KeyboardEvent.code`, the physical position of the key ("KeyW" is the
 * same key on QWERTY and AZERTY layouts), which is what game controls want.
 *
 * Rules that keep keys from getting "stuck" or stolen:
 * - A press only starts with a real key-down. Auto-repeat of a key we never reported (held while
 *   the page loaded, or held across releaseAll()) is ignored until the key is pressed again.
 * - Every `pressed` is eventually followed by one `released`: on key-up, when the window loses
 *   focus, or when releaseAll() is called (pause).
 * - Presses are ignored while the user types in a text input, textarea, select or contenteditable
 *   (buttons, checkboxes, radios and sliders do not count: game keys keep working while they have focus)
 *   element.
 * - Combinations with Ctrl, Alt or Cmd/Meta belong to the browser and the system (Ctrl+R,
 *   Cmd+Tab, ...). When one starts, every held key is released, because the browser may never
 *   send the matching key-up (macOS does not while Cmd is down). As a consequence the Ctrl, Alt
 *   and Meta keys themselves are never reported: do not bind game actions to them.
 *
 * Notes:
 * - A focused `<button>` still receives Space/Enter as a click while the game also sees the key.
 *   Give game actions other keys, or blur buttons after they are used.
 * - This class only listens; it never cancels what the browser does with a key. If Space or the
 *   arrow keys scroll the page (possible when the game is embedded in another page), the shell
 *   has to prevent that itself.
 */
export class KeySource {
  /** A key went down (repeat false) or is being auto-repeated by the system (repeat true). */
  readonly pressed: ReadonlySignal<KeyPress>;
  /** A key that was reported as pressed is no longer held. */
  readonly released: ReadonlySignal<KeyRelease>;

  private readonly view: Window;
  private readonly pressedSignal = new Signal<KeyPress>();
  private readonly releasedSignal = new Signal<KeyRelease>();
  private readonly held = new Set<string>();

  /** @param target Window to listen on. Defaults to the page's own window. */
  constructor(target?: Window) {
    this.view = target ?? window;
    this.pressed = this.pressedSignal;
    this.released = this.releasedSignal;
    this.view.addEventListener('keydown', this.onKeyDown);
    this.view.addEventListener('keyup', this.onKeyUp);
    this.view.addEventListener('blur', this.onBlur);
  }

  /** True while the key is held. Use it to poll in update() for continuous actions (thrust). */
  isDown(code: string): boolean {
    return this.held.has(code);
  }

  /**
   * Reports every held key as released. Call it when the game pauses: the key-up may arrive
   * while a menu has focus (or never), and nothing should keep moving after a pause.
   */
  releaseAll(): void {
    if (this.held.size === 0) return;
    // Copy first: listeners may call back into this object while we emit.
    const codes = Array.from(this.held);
    this.held.clear();
    for (const code of codes) this.releasedSignal.emit({ code });
  }

  /** Removes the DOM listeners and disconnects all signal listeners. Emits nothing. */
  destroy(): void {
    this.view.removeEventListener('keydown', this.onKeyDown);
    this.view.removeEventListener('keyup', this.onKeyUp);
    this.view.removeEventListener('blur', this.onBlur);
    this.held.clear();
    this.pressedSignal.clear();
    this.releasedSignal.clear();
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) {
      this.releaseAll();
      return;
    }
    const code = event.code;
    // Some on-screen keyboards send key events without a code; there is nothing to map then.
    if (!code || isTypingTarget(event.target)) return;
    if (event.repeat && !this.held.has(code)) return;
    this.held.add(code);
    this.pressedSignal.emit({ code, repeat: event.repeat });
  };

  /**
   * Deliberately has no filters: a key that we reported as pressed must always be released,
   * even if focus moved into a text field or a modifier went down in the meantime.
   */
  private readonly onKeyUp = (event: KeyboardEvent): void => {
    if (this.held.delete(event.code)) this.releasedSignal.emit({ code: event.code });
  };

  private readonly onBlur = (): void => {
    this.releaseAll();
  };
}
