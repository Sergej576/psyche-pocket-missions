// @vitest-environment happy-dom
//
// REGRESSION TESTS from the adversarial review of the io layer. Each test pins a fixed bug.
//
// Bug: KeySource treats EVERY <input> as a text field. The UI kit's slider is a native
// <input type="range"> (src/ui/kit/slider.ts) and games put sliders and checkbox-like controls
// into their control panel. Once the player has touched such a control it keeps the keyboard
// focus (PointerSource cancels the pointerdown on the canvas, so a press on the playfield does
// not take the focus away either), and from then on KeySource swallows every key: thrust, fire,
// everything. Verified in real Chromium and Firefox (click a range input, click the canvas,
// press KeyA / Space: nothing is reported).
//
// Expected: only fields the player can TYPE into block game keys. A slider, a checkbox, a radio
// button and a button-like input do not take text. (For a slider the browser itself uses the
// arrow keys, Home/End and PageUp/PageDown; those may stay with the slider.)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type KeyPress, KeySource } from './keyboard';

let keys: KeySource;
let pressed: KeyPress[];
const added: HTMLElement[] = [];

function input(type: string): HTMLInputElement {
  const element = document.createElement('input');
  element.type = type;
  document.body.appendChild(element);
  added.push(element);
  return element;
}

function keydown(code: string, on: EventTarget): void {
  on.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true }));
}

beforeEach(() => {
  keys = new KeySource();
  pressed = [];
  keys.pressed.connect((event) => pressed.push(event));
});

afterEach(() => {
  keys.destroy();
  for (const element of added) element.remove();
  added.length = 0;
});

describe('KeySource review: controls that are not text fields', () => {
  it.each(['range', 'checkbox', 'radio', 'button'])(
    'still reports game keys while an <input type="%s"> has the focus',
    (type) => {
      const control = input(type);
      keydown('KeyA', control);
      keydown('ShiftLeft', control);
      expect(pressed.map((event) => event.code)).toEqual(['KeyA', 'ShiftLeft']);
      expect(keys.isDown('KeyA')).toBe(true);
    },
  );

  it('keeps ignoring keys typed into real text fields (control group)', () => {
    for (const type of ['text', 'search', 'email', 'password', 'number']) {
      keydown('KeyA', input(type));
    }
    expect(pressed).toEqual([]);
  });
});
