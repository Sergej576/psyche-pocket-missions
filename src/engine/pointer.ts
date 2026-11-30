import type { PointerSample, ReadonlySignal } from './api';
import { Signal } from './signal';

/** A PointerSample that this module is allowed to update while the pointer is held. */
type LiveSample = { -readonly [K in keyof PointerSample]: PointerSample[K] };

/** `preventDefault()` only works in listeners that are registered as non-passive. */
const CAN_PREVENT: AddEventListenerOptions = { passive: false };

/** For listeners that only watch. Passive listeners can never hold up the browser. */
const WATCH_ONLY: AddEventListenerOptions = { passive: true };

/** Scroll events do not bubble, so they are caught on the way down (capture) at the window. */
const ANY_SCROLL: AddEventListenerOptions = { capture: true, passive: true };

/** Safari-only CSS property that controls the long-press popup ("callout"). */
const TOUCH_CALLOUT = '-webkit-touch-callout';
/** Without `touch-action: none` a phone browser claims every drag (pan/zoom) and cancels it. */
const TOUCH_ACTION = 'touch-action';

function preventDefault(event: Event): void {
  event.preventDefault();
}

function kindOf(event: PointerEvent): PointerSample['kind'] {
  if (event.pointerType === 'touch') return 'touch';
  if (event.pointerType === 'pen') return 'pen';
  return 'mouse';
}

/**
 * Touch, mouse and pen input for one element (normally the game canvas), unified.
 *
 * Browsers report all three through Pointer Events. This class turns them into three signals
 * (`down`, `move`, `up`) whose positions are CSS pixels measured from the element's top-left
 * corner, and keeps `active` up to date so a game can also just ask "what is held right now?".
 *
 * Things worth knowing before you use it:
 * - The target MUST have the CSS rule `touch-action: none`. Without it the browser keeps drags
 *   for scrolling/zooming and cancels our pointer after a few pixels of movement.
 * - Every finger is tracked on its own by `id`, so multi-touch needs no extra code.
 * - Every `down` is followed by exactly one `up`. If the gesture was interrupted (system
 *   gesture, pause, lost capture, window lost focus) that `up` has `cancelled === true` and the
 *   game should abandon the action instead of completing it.
 * - To avoid creating garbage on every finger movement, the sample passed to `move` listeners
 *   is the same object that sits in `active`, and it is updated in place. Read `x`/`y` when you
 *   get it; copy the numbers if you need to remember a position. `down` samples are independent
 *   copies and are safe to keep.
 * - Positions assume the element is not scaled or rotated with a CSS transform.
 * - Only the primary (left) mouse button starts a press. As with all Pointer Events, a mouse
 *   press lasts until every mouse button is up again.
 * - The default action of `pointerdown` is cancelled: no text selection, no drag ghost, no
 *   synthetic mouse events. That would also stop a click from giving the page keyboard focus
 *   (inside an iframe the keys would keep going to the outer page), so a press hands the focus
 *   to the game's window itself.
 */
export class PointerSource {
  /** A finger/pen touched the target or the primary mouse button was pressed on it. */
  readonly down: ReadonlySignal<PointerSample>;
  /** A held pointer changed position. The sample is live: see the class comment. */
  readonly move: ReadonlySignal<PointerSample>;
  /** A held pointer was released (`cancelled` false) or interrupted (`cancelled` true). */
  readonly up: ReadonlySignal<PointerSample>;
  /** Every pointer that is currently held, by id. Use it to poll instead of listening. */
  readonly active: ReadonlyMap<number, PointerSample>;

  private readonly target: HTMLElement;
  private readonly view: Window;
  private readonly downSignal = new Signal<PointerSample>();
  private readonly moveSignal = new Signal<PointerSample>();
  private readonly upSignal = new Signal<PointerSample>();
  private readonly pointers = new Map<number, LiveSample>();
  /** One "remove this listener" function per listener we added, so destroy() cannot miss any. */
  private readonly removers: Array<() => void> = [];
  private readonly previousCallout: string;
  private readonly previousTouchAction: string;

  // Top-left corner of the target in viewport coordinates. Measuring forces the browser to do
  // layout work, so it is cached and only refreshed when it can have changed.
  private rectLeft = 0;
  private rectTop = 0;
  private rectStale = true;

  /**
   * @param target The element to watch. Its `touch-action` is set to `none` while the source
   *   exists (and restored by destroy()), so the browser never takes a drag for scrolling or zooming.
   */
  constructor(target: HTMLElement) {
    this.target = target;
    this.view = target.ownerDocument.defaultView ?? window;
    this.down = this.downSignal;
    this.move = this.moveSignal;
    this.up = this.upSignal;
    this.active = this.pointers;

    this.listen(target, 'pointerdown', this.onPointerDown, CAN_PREVENT);
    this.listen(target, 'pointermove', this.onPointerMove, WATCH_ONLY);
    this.listen(target, 'pointerup', this.onPointerUp, WATCH_ONLY);
    this.listen(target, 'pointercancel', this.onPointerLost, WATCH_ONLY);
    this.listen(target, 'lostpointercapture', this.onPointerLost, WATCH_ONLY);

    // Long-press and right-click must not open menus, select text or start an image drag.
    this.listen(target, 'contextmenu', preventDefault, CAN_PREVENT);
    this.listen(target, 'selectstart', preventDefault, CAN_PREVENT);
    this.listen(target, 'dragstart', preventDefault, CAN_PREVENT);
    this.previousCallout = target.style.getPropertyValue(TOUCH_CALLOUT);
    target.style.setProperty(TOUCH_CALLOUT, 'none');
    this.previousTouchAction = target.style.getPropertyValue(TOUCH_ACTION);
    target.style.setProperty(TOUCH_ACTION, 'none');

    this.listen(this.view, 'resize', this.onViewportChange, WATCH_ONLY);
    this.listen(this.view, 'scroll', this.onViewportChange, ANY_SCROLL);
    // A window that loses focus mid-drag may never deliver the matching release.
    this.listen(this.view, 'blur', this.onBlur, WATCH_ONLY);
  }

  /**
   * Ends every held pointer with a cancelled `up`. Call it when the game pauses or a menu opens
   * so nothing stays "held". A finger that is still on the screen is ignored until it is lifted
   * and put down again.
   */
  cancelAll(): void {
    if (this.pointers.size === 0) return;
    // Copy first: listeners may start new presses or call cancelAll() again while we emit.
    const held = Array.from(this.pointers.values());
    this.pointers.clear();
    for (const sample of held) {
      sample.cancelled = true;
      this.upSignal.emit(sample);
    }
  }

  /**
   * Removes every DOM listener, forgets held pointers and disconnects all signal listeners.
   * Nothing is emitted: call cancelAll() first if listeners must be told about held pointers.
   */
  destroy(): void {
    for (const remove of this.removers) remove();
    this.removers.length = 0;
    if (this.previousCallout) this.target.style.setProperty(TOUCH_CALLOUT, this.previousCallout);
    else this.target.style.removeProperty(TOUCH_CALLOUT);
    if (this.previousTouchAction)
      this.target.style.setProperty(TOUCH_ACTION, this.previousTouchAction);
    else this.target.style.removeProperty(TOUCH_ACTION);
    this.pointers.clear();
    this.downSignal.clear();
    this.moveSignal.clear();
    this.upSignal.clear();
  }

  private listen<E extends Event>(
    target: EventTarget,
    type: string,
    handler: (event: E) => void,
    options: AddEventListenerOptions,
  ): void {
    const listener = handler as EventListener;
    target.addEventListener(type, listener, options);
    this.removers.push(() => target.removeEventListener(type, listener, options));
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    // Only the primary (usually left) mouse button plays; right/middle clicks are not presses.
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    this.claimFocus();

    const id = event.pointerId;
    try {
      // Capture keeps move/up events coming to the target even when the pointer leaves it.
      this.target.setPointerCapture(id);
    } catch {
      // The pointer is already gone (or the event is synthetic): nothing to capture.
    }

    // If this id still counts as held we missed its release; finish that press first.
    const stale = this.pointers.get(id);
    if (stale) this.finish(stale, true);

    this.measure();
    const sample: LiveSample = {
      id,
      x: event.clientX - this.rectLeft,
      y: event.clientY - this.rectTop,
      kind: kindOf(event),
      cancelled: false,
    };
    this.pointers.set(id, sample);
    this.downSignal.emit({ ...sample });
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    const sample = this.pointers.get(event.pointerId);
    if (!sample) return; // Hovering mouse, or a pointer that was cancelled: not a drag.
    if (this.rectStale) this.measure();
    const x = event.clientX - this.rectLeft;
    const y = event.clientY - this.rectTop;
    if (x === sample.x && y === sample.y) return; // Only pressure/tilt changed.
    sample.x = x;
    sample.y = y;
    this.moveSignal.emit(sample);
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    const sample = this.pointers.get(event.pointerId);
    if (!sample) return;
    if (this.rectStale) this.measure();
    sample.x = event.clientX - this.rectLeft;
    sample.y = event.clientY - this.rectTop;
    this.finish(sample, false);
  };

  /**
   * Handles both `pointercancel` and `lostpointercapture`. After a normal release the browser
   * also reports the lost capture, but by then the pointer is no longer held and this does
   * nothing. The last known position is kept because these events often carry no useful one.
   */
  private readonly onPointerLost = (event: PointerEvent): void => {
    const sample = this.pointers.get(event.pointerId);
    if (sample) this.finish(sample, true);
  };

  private readonly onViewportChange = (): void => {
    this.rectStale = true;
  };

  private readonly onBlur = (): void => {
    this.cancelAll();
  };

  private finish(sample: LiveSample, cancelled: boolean): void {
    this.pointers.delete(sample.id);
    sample.cancelled = cancelled;
    this.upSignal.emit(sample);
  }

  private measure(): void {
    const rect = this.target.getBoundingClientRect();
    // The bounding box includes the border, but drawing starts inside it.
    this.rectLeft = rect.left + (this.target.clientLeft || 0);
    this.rectTop = rect.top + (this.target.clientTop || 0);
    this.rectStale = false;
  }

  /**
   * Does by hand what the cancelled pointerdown would have done: give our window the keys and
   * take the focus away from a DOM control (otherwise Space would "click" that control again,
   * for example the pause button, while the player is using the playfield).
   */
  private claimFocus(): void {
    try {
      if (!this.target.ownerDocument.hasFocus()) this.view.focus();
      const focused = this.target.ownerDocument.activeElement;
      if (
        focused instanceof HTMLElement &&
        focused !== this.target &&
        focused !== this.target.ownerDocument.body
      ) {
        if (this.target.tabIndex >= 0) this.target.focus({ preventScroll: true });
        else focused.blur();
      }
    } catch {
      // Focus is a courtesy; a browser that refuses it must not break the press.
    }
  }
}
