/**
 * INPUT HANDLER: the one gate that all player input passes on its way to a
 * mini-game (design report 6.1.2, SFR-02, SNFR-09).
 *
 * A game never listens to the canvas, the keyboard or its own buttons directly.
 * It listens here, to two kinds of input:
 *
 *   pointers   fingers, mouse and pen on the playfield canvas
 *   actions    named things the player can do ("thrust-left", "fire"), whatever
 *              produced them: a key, an on-screen button, a slider
 *
 * The gate is open only while the session is actively being played. The session
 * controller closes it for the briefing, a pause, a blocking info panel and the
 * end of the session. While it is closed all input is thrown away, and at the
 * moment it closes everything that is held down is released, so a thruster can
 * never stay "stuck on" across a pause.
 */

import type { PointerSample, ReadonlySignal, Unsubscribe } from '@/engine/api';
import { clamp01 } from '@/engine/math';
import { Signal } from '@/engine/signal';
import type { ActionEvent, GameInput } from './api';

/** The part of the engine's PointerSource that the input handler uses. */
export interface PointerInput {
  readonly down: ReadonlySignal<PointerSample>;
  readonly move: ReadonlySignal<PointerSample>;
  readonly up: ReadonlySignal<PointerSample>;
  /** Ends every held pointer; a finger that stays down is ignored until it is lifted. */
  cancelAll(): void;
}

/** The part of the engine's KeySource that the input handler uses. */
export interface KeyInput {
  readonly pressed: ReadonlySignal<{ readonly code: string; readonly repeat: boolean }>;
  readonly released: ReadonlySignal<{ readonly code: string }>;
  /** Forgets every held key; a key that stays down is ignored until it is pressed again. */
  releaseAll(): void;
}

/** A PointerSample that this module may update while the pointer is down. */
type LiveSample = { -readonly [K in keyof PointerSample]: PointerSample[K] };

/**
 * Implements GameInput on top of the engine's pointer and key sources.
 *
 * What a game can rely on:
 * - Every pointerDown is followed by exactly one pointerUp, and every 'press' of
 *   an action by exactly one 'release'. When play is interrupted, the pointerUp has
 *   `cancelled === true` and the release simply comes early.
 * - An action counts as held while at least one thing holds it. With two keys bound
 *   to the same action, 'press' comes with the first key down and 'release' with
 *   the last key up.
 * - trigger(action) without a value is a tap. It arrives exactly like a quick key
 *   press: a 'press' followed at once by a 'release'. (A tap on an action that is
 *   being held at that moment is ignored.) trigger(action, value) is an analog
 *   change and arrives as ONE event with the phase 'change'.
 * - A handler that should fire once per tap or key press, whichever of the above
 *   it is given, skips the releases: `if (event.phase !== 'release') fire();`
 * - The sample passed to pointerMove listeners is the object in `pointers` and is
 *   updated in place (no garbage while a finger moves): read x and y when you get
 *   it, and copy the numbers if you need them later. pointerDown and pointerUp
 *   samples are not changed afterwards.
 * - A finger or key that went down while the gate was closed delivers nothing,
 *   not even after the gate opens: it has to be lifted and put down again.
 *
 * Registering (onAction, bindKeys, connecting to the pointer signals) works at any
 * time, also while the gate is closed. A game does it in create().
 */
export class InputHandler implements GameInput {
  readonly pointerDown: ReadonlySignal<PointerSample>;
  readonly pointerMove: ReadonlySignal<PointerSample>;
  readonly pointerUp: ReadonlySignal<PointerSample>;
  readonly pointers: ReadonlyMap<number, PointerSample>;

  private readonly pointerSource: PointerInput;
  private readonly keySource: KeyInput;
  private readonly downSignal = new Signal<PointerSample>();
  private readonly moveSignal = new Signal<PointerSample>();
  private readonly upSignal = new Signal<PointerSample>();
  /** Pointers whose `down` was delivered to the game and whose `up` is still to come. */
  private readonly livePointers = new Map<number, LiveSample>();
  private readonly actionSignals = new Map<string, Signal<ActionEvent>>();
  /** Key code -> the action it is bound to. */
  private readonly keyBindings = new Map<string, string>();
  /** Key code -> the action it is holding right now. */
  private readonly heldKeys = new Map<string, string>();
  /** Actions held through press(), i.e. by one of the game's own DOM controls. */
  private readonly heldControls = new Set<string>();
  /** Action -> how many keys and controls hold it. Actions that are not held have no entry. */
  private readonly holdCounts = new Map<string, number>();
  private readonly disconnectors: Unsubscribe[];
  private isEnabled = false;

  /** The gate starts closed: the session controller opens it when play begins. */
  constructor(pointerSource: PointerInput, keySource: KeyInput) {
    this.pointerSource = pointerSource;
    this.keySource = keySource;
    this.pointerDown = this.downSignal;
    this.pointerMove = this.moveSignal;
    this.pointerUp = this.upSignal;
    this.pointers = this.livePointers;
    this.disconnectors = [
      pointerSource.down.connect(this.onPointerDown),
      pointerSource.move.connect(this.onPointerMove),
      pointerSource.up.connect(this.onPointerUp),
      keySource.pressed.connect(this.onKeyPressed),
      keySource.released.connect(this.onKeyReleased),
    ];
  }

  get enabled(): boolean {
    return this.isEnabled;
  }

  /**
   * Opens or closes the gate. Closing it releases everything first: each pointer
   * that is down gets a cancelled pointerUp and each held action a 'release'.
   * Inside those last listeners `enabled` is already false, so whatever they try
   * to start in response is dropped.
   */
  setEnabled(enabled: boolean): void {
    if (enabled === this.isEnabled) return;
    this.isEnabled = enabled;
    if (!enabled) this.releaseEverything();
  }

  onAction(action: string, handler: (event: ActionEvent) => void): Unsubscribe {
    let signal = this.actionSignals.get(action);
    if (signal === undefined) {
      signal = new Signal<ActionEvent>();
      this.actionSignals.set(action, signal);
    }
    return signal.connect(handler);
  }

  isHeld(action: string): boolean {
    return this.holdCounts.has(action);
  }

  /**
   * Adds key bindings. Calling it again adds to the earlier bindings; a key that is
   * named again moves to the new action.
   */
  bindKeys(bindings: Readonly<Record<string, readonly string[]>>): void {
    for (const [action, codes] of Object.entries(bindings)) {
      for (const code of codes) this.keyBindings.set(code, action);
    }
  }

  press(action: string): void {
    if (!this.isEnabled || this.heldControls.has(action)) return;
    this.heldControls.add(action);
    this.hold(action);
  }

  release(action: string): void {
    // Nothing is held while the gate is closed, so a release is then dropped here too.
    if (!this.heldControls.delete(action)) return;
    this.letGo(action);
  }

  trigger(action: string, value?: number): void {
    if (!this.isEnabled) return;
    if (value === undefined) {
      // A tap is the shortest possible hold. Going through hold() keeps the promise
      // of one release per press, even if a listener of the press pauses the game,
      // and makes a tap on an action that is already held change nothing.
      this.hold(action);
      this.letGo(action);
      return;
    }
    if (typeof value !== 'number' || Number.isNaN(value)) return;
    this.emitAction(action, 'change', clamp01(value));
  }

  /**
   * Stops listening to the sources and disconnects every listener of this object.
   * Emits nothing: call setEnabled(false) first if the game must still be told
   * about releases. The sources themselves belong to whoever created them.
   */
  destroy(): void {
    this.isEnabled = false;
    for (const disconnect of this.disconnectors) disconnect();
    this.disconnectors.length = 0;
    this.livePointers.clear();
    this.heldKeys.clear();
    this.heldControls.clear();
    this.holdCounts.clear();
    this.keyBindings.clear();
    this.downSignal.clear();
    this.moveSignal.clear();
    this.upSignal.clear();
    for (const signal of this.actionSignals.values()) signal.clear();
    this.actionSignals.clear();
  }

  // -------------------------------------------------------------------------
  // Pointers
  // -------------------------------------------------------------------------
  //
  // Only `down` asks whether the gate is open. `move` and `up` ask whether the
  // pointer is one the game knows about, which is never the case while the gate is
  // closed (closing it empties the list) or for a finger that went down meanwhile.

  private readonly onPointerDown = (sample: PointerSample): void => {
    if (!this.isEnabled) return;
    this.livePointers.set(sample.id, {
      id: sample.id,
      x: sample.x,
      y: sample.y,
      kind: sample.kind,
      cancelled: false,
    });
    this.downSignal.emit(sample);
  };

  private readonly onPointerMove = (sample: PointerSample): void => {
    const live = this.livePointers.get(sample.id);
    if (live === undefined) return;
    live.x = sample.x;
    live.y = sample.y;
    this.moveSignal.emit(live);
  };

  private readonly onPointerUp = (sample: PointerSample): void => {
    const live = this.livePointers.get(sample.id);
    if (live === undefined) return;
    this.livePointers.delete(sample.id);
    live.x = sample.x;
    live.y = sample.y;
    live.cancelled = sample.cancelled;
    this.upSignal.emit(live);
  };

  // -------------------------------------------------------------------------
  // Keys
  // -------------------------------------------------------------------------

  private readonly onKeyPressed = (event: {
    readonly code: string;
    readonly repeat: boolean;
  }): void => {
    // The repeats the system sends for a held key are not new presses.
    if (!this.isEnabled || event.repeat || this.heldKeys.has(event.code)) return;
    const action = this.keyBindings.get(event.code);
    if (action === undefined) return;
    this.heldKeys.set(event.code, action);
    this.hold(action);
  };

  private readonly onKeyReleased = (event: { readonly code: string }): void => {
    // Looked up in the list of keys the game was told about, not in the bindings:
    // the release goes to the action that was pressed, even if bindings changed.
    const action = this.heldKeys.get(event.code);
    if (action === undefined) return;
    this.heldKeys.delete(event.code);
    this.letGo(action);
  };

  // -------------------------------------------------------------------------
  // Actions
  // -------------------------------------------------------------------------

  /** One more key or control holds the action; the first one presses it. */
  private hold(action: string): void {
    const count = this.holdCounts.get(action) ?? 0;
    this.holdCounts.set(action, count + 1);
    if (count === 0) this.emitAction(action, 'press', 1);
  }

  /** One key or control lets the action go; the last one releases it. */
  private letGo(action: string): void {
    const count = this.holdCounts.get(action);
    // Nothing to let go: closing the gate has already released the action.
    if (count === undefined) return;
    if (count > 1) {
      this.holdCounts.set(action, count - 1);
      return;
    }
    this.holdCounts.delete(action);
    this.emitAction(action, 'release', 0);
  }

  private emitAction(action: string, phase: ActionEvent['phase'], value: number): void {
    const signal = this.actionSignals.get(action);
    if (signal !== undefined) signal.emit(Object.freeze({ action, phase, value }));
  }

  private releaseEverything(): void {
    // Copies first: a listener may react to a release by calling back into this object.
    const pointers = Array.from(this.livePointers.values());
    const actions = Array.from(this.holdCounts.keys());
    this.livePointers.clear();
    this.heldKeys.clear();
    this.heldControls.clear();
    this.holdCounts.clear();

    for (const pointer of pointers) {
      pointer.cancelled = true;
      this.upSignal.emit(pointer);
    }
    for (const action of actions) this.emitAction(action, 'release', 0);

    // The sources forget as well. Whatever they announce while doing so is about
    // pointers and keys that are no longer in our lists, and falls through.
    this.pointerSource.cancelAll();
    this.keySource.releaseAll();
  }
}
