// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import type { GameInput } from '@/logic/api';
import { h } from '@/ui/dom';
import { bindHold, bindTap } from './bind';
import { setDisabled } from './button';

/** A GameInput that only records what the bindings call. */
function recordingInput(): { input: GameInput; calls: string[] } {
  const calls: string[] = [];
  const silent = { connect: () => () => undefined, once: () => () => undefined };
  const input: GameInput = {
    enabled: true,
    pointerDown: silent,
    pointerMove: silent,
    pointerUp: silent,
    pointers: new Map(),
    onAction: () => () => undefined,
    isHeld: () => false,
    bindKeys: () => undefined,
    press: (action) => calls.push(`press ${action}`),
    release: (action) => calls.push(`release ${action}`),
    trigger: (action, value) => calls.push(`trigger ${action} ${value ?? 1}`),
  };
  return { input, calls };
}

function pointer(type: string, pointerId = 1, init: PointerEventInit = {}): PointerEvent {
  return new PointerEvent(type, {
    pointerId,
    pointerType: 'touch',
    button: 0,
    bubbles: true,
    cancelable: true,
    ...init,
  });
}

function key(type: 'keydown' | 'keyup', code: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const keyName = code === 'Space' ? ' ' : code;
  return new KeyboardEvent(type, { key: keyName, code, bubbles: true, cancelable: true, ...init });
}

describe('bindHold', () => {
  let control: HTMLButtonElement;
  let input: GameInput;
  let calls: string[];

  beforeEach(() => {
    control = h('button', { attrs: { type: 'button' } }, 'Thrust');
    document.body.replaceChildren(control);
    ({ input, calls } = recordingInput());
  });

  it('presses on pointer down and releases on pointer up', () => {
    bindHold(control, input, 'thrust');
    control.dispatchEvent(pointer('pointerdown'));
    expect(calls).toEqual(['press thrust']);
    expect(control.classList.contains('is-held')).toBe(true);

    control.dispatchEvent(pointer('pointerup'));
    expect(calls).toEqual(['press thrust', 'release thrust']);
    expect(control.classList.contains('is-held')).toBe(false);
  });

  it.each(['pointercancel', 'pointerleave', 'lostpointercapture'])(
    'releases when the press ends with %s',
    (ending) => {
      bindHold(control, input, 'thrust');
      control.dispatchEvent(pointer('pointerdown'));
      control.dispatchEvent(pointer(ending));
      expect(calls).toEqual(['press thrust', 'release thrust']);
    },
  );

  it('releases exactly once, however many "end" events one press produces', () => {
    bindHold(control, input, 'thrust');
    control.dispatchEvent(pointer('pointerdown'));
    control.dispatchEvent(pointer('pointerup'));
    control.dispatchEvent(pointer('lostpointercapture'));
    control.dispatchEvent(pointer('pointerleave'));
    expect(calls).toEqual(['press thrust', 'release thrust']);
  });

  it('ignores an "end" event without a press before it', () => {
    bindHold(control, input, 'thrust');
    control.dispatchEvent(pointer('pointerup'));
    control.dispatchEvent(pointer('pointerleave'));
    expect(calls).toEqual([]);
  });

  it('ignores mouse buttons other than the main one', () => {
    bindHold(control, input, 'thrust');
    control.dispatchEvent(pointer('pointerdown', 1, { pointerType: 'mouse', button: 2 }));
    expect(calls).toEqual([]);
  });

  it('holds until the last of several fingers is lifted', () => {
    bindHold(control, input, 'thrust');
    control.dispatchEvent(pointer('pointerdown', 1));
    control.dispatchEvent(pointer('pointerdown', 2));
    expect(calls).toEqual(['press thrust']);
    control.dispatchEvent(pointer('pointerup', 1));
    expect(calls).toEqual(['press thrust']);
    control.dispatchEvent(pointer('pointerup', 2));
    expect(calls).toEqual(['press thrust', 'release thrust']);
  });

  it('presses with Space or Enter and releases when the key comes up', () => {
    bindHold(control, input, 'thrust');
    const down = key('keydown', 'Space');
    control.dispatchEvent(down);
    expect(calls).toEqual(['press thrust']);
    // Otherwise Space would scroll the page and add a click.
    expect(down.defaultPrevented).toBe(true);
    control.dispatchEvent(key('keyup', 'Space'));
    expect(calls).toEqual(['press thrust', 'release thrust']);

    control.dispatchEvent(key('keydown', 'Enter'));
    control.dispatchEvent(key('keyup', 'Enter'));
    expect(calls).toEqual(['press thrust', 'release thrust', 'press thrust', 'release thrust']);
  });

  it('does not press again while the key repeats', () => {
    bindHold(control, input, 'thrust');
    control.dispatchEvent(key('keydown', 'Space'));
    control.dispatchEvent(key('keydown', 'Space', { repeat: true }));
    control.dispatchEvent(key('keydown', 'Space', { repeat: true }));
    expect(calls).toEqual(['press thrust']);
  });

  it('ignores other keys', () => {
    bindHold(control, input, 'thrust');
    const event = key('keydown', 'KeyA');
    control.dispatchEvent(event);
    expect(calls).toEqual([]);
    expect(event.defaultPrevented).toBe(false);
  });

  it('releases when the button loses the focus, even with a key and a finger down', () => {
    bindHold(control, input, 'thrust');
    control.dispatchEvent(key('keydown', 'Space'));
    control.dispatchEvent(pointer('pointerdown'));
    control.dispatchEvent(new FocusEvent('blur'));
    expect(calls).toEqual(['press thrust', 'release thrust']);
    expect(control.classList.contains('is-held')).toBe(false);

    // The late key-up and pointer-up belong to the hold that has already ended.
    control.dispatchEvent(key('keyup', 'Space'));
    control.dispatchEvent(pointer('pointerup'));
    expect(calls).toEqual(['press thrust', 'release thrust']);
  });

  it('does nothing while the button is disabled', () => {
    setDisabled(control, true);
    bindHold(control, input, 'thrust');
    control.dispatchEvent(pointer('pointerdown'));
    control.dispatchEvent(key('keydown', 'Enter'));
    expect(calls).toEqual([]);
  });

  it('keeps the long-press menu from opening', () => {
    bindHold(control, input, 'thrust');
    const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    control.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(true);
  });

  it('unbinding releases a held action and stops listening', () => {
    const unbind = bindHold(control, input, 'thrust');
    control.dispatchEvent(pointer('pointerdown'));
    unbind();
    expect(calls).toEqual(['press thrust', 'release thrust']);
    control.dispatchEvent(pointer('pointerdown'));
    expect(calls).toEqual(['press thrust', 'release thrust']);
  });
});

describe('bindTap', () => {
  let control: HTMLButtonElement;
  let input: GameInput;
  let calls: string[];

  beforeEach(() => {
    control = h('button', { attrs: { type: 'button' } }, 'Fire');
    document.body.replaceChildren(control);
    ({ input, calls } = recordingInput());
  });

  it('triggers once per click', () => {
    bindTap(control, input, 'fire');
    control.click();
    control.click();
    expect(calls).toEqual(['trigger fire 1', 'trigger fire 1']);
  });

  it('passes the value on', () => {
    bindTap(control, input, 'throttle', { value: 0.5 });
    control.click();
    expect(calls).toEqual(['trigger throttle 0.5']);
  });

  it('does not trigger on the way down by default, so the player can still slide off', () => {
    bindTap(control, input, 'fire');
    control.dispatchEvent(pointer('pointerdown'));
    expect(calls).toEqual([]);
  });

  it('does nothing while the button is disabled', () => {
    setDisabled(control, true);
    bindTap(control, input, 'fire');
    control.click();
    expect(calls).toEqual([]);
  });

  it('stops after unbinding', () => {
    const unbind = bindTap(control, input, 'fire');
    unbind();
    control.click();
    expect(calls).toEqual([]);
  });

  describe('immediate', () => {
    it('triggers on pointer down and not again on the click that follows', () => {
      bindTap(control, input, 'fire', { immediate: true });
      control.dispatchEvent(pointer('pointerdown'));
      expect(calls).toEqual(['trigger fire 1']);
      control.dispatchEvent(pointer('pointerup'));
      control.click();
      expect(calls).toEqual(['trigger fire 1']);
    });

    it('triggers on Space and Enter, once per key press', () => {
      bindTap(control, input, 'fire', { immediate: true });
      const down = key('keydown', 'Enter');
      control.dispatchEvent(down);
      control.dispatchEvent(key('keydown', 'Enter', { repeat: true }));
      control.dispatchEvent(key('keydown', 'Space'));
      expect(calls).toEqual(['trigger fire 1', 'trigger fire 1']);
      expect(down.defaultPrevented).toBe(true);
    });

    it('ignores the secondary mouse button', () => {
      bindTap(control, input, 'fire', { immediate: true });
      control.dispatchEvent(pointer('pointerdown', 1, { pointerType: 'mouse', button: 2 }));
      expect(calls).toEqual([]);
    });

    it('stops after unbinding', () => {
      const unbind = bindTap(control, input, 'fire', { immediate: true });
      unbind();
      control.dispatchEvent(pointer('pointerdown'));
      control.dispatchEvent(key('keydown', 'Enter'));
      expect(calls).toEqual([]);
    });
  });
});
