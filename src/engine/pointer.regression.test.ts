// @vitest-environment happy-dom
//
// REGRESSION TESTS from the adversarial review of the io layer. Each test pins a bug or a
// trap that was reproduced in real browser engines with Playwright (see the review summary).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PointerSample } from './api';
import { PointerSource } from './pointer';

const corner = { left: 100, top: 50 };

let target: HTMLElement;
let source: PointerSource;

function fire(type: string, init: PointerEventInit = {}): PointerEvent {
  const event = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: 1,
    pointerType: 'touch',
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

function record(signal: PointerSource['down']): PointerSample[] {
  const samples: PointerSample[] = [];
  signal.connect((sample) => samples.push({ ...sample }));
  return samples;
}

beforeEach(() => {
  target = document.createElement('canvas');
  document.body.appendChild(target);
  target.getBoundingClientRect = () => ({ left: corner.left, top: corner.top }) as DOMRect;
  source = new PointerSource(target);
});

afterEach(() => {
  source.destroy();
  target.remove();
});

describe('PointerSource review: touch-action', () => {
  // Without `touch-action: none` a phone browser takes every drag for itself: measured in
  // Chromium with real touch input, the game gets `down`, two `move`s and then a CANCELLED `up`,
  // even on a page that cannot scroll. Nothing shows on a desktop or in unit tests. The class
  // only documents the rule ("the target MUST have CSS touch-action: none") and no stylesheet in
  // src/ contains it today. It already sets -webkit-touch-callout itself; touch-action is the
  // one that matters more and should be set (and restored) the same way.
  it('makes sure the target cannot be panned or zoomed by the browser', () => {
    expect(target.style.getPropertyValue('touch-action')).toBe('none');
  });

  it('gives the target its old touch-action back when destroyed', () => {
    const own = document.createElement('div');
    own.style.setProperty('touch-action', 'pan-y');
    const ownSource = new PointerSource(own);
    expect(own.style.getPropertyValue('touch-action')).toBe('none');
    ownSource.destroy();
    expect(own.style.getPropertyValue('touch-action')).toBe('pan-y');
  });
});

describe('PointerSource review: keyboard focus', () => {
  // The cancelled pointerdown would have done two things: give the window the keyboard and take
  // the focus away from whatever control had it. claimFocus() only does the first. Measured in
  // Chromium, Firefox and WebKit: focus a DOM button, press the canvas, press Space -> the
  // button is "clicked" again (with a pause button: the game pauses while the player thrusts).
  // With a focused slider KeySource then ignores every key (see keyboard.review.test.ts).
  it('takes the focus away from a DOM control when the playfield is pressed', () => {
    const button = document.createElement('button');
    document.body.appendChild(button);
    button.focus();
    expect(document.activeElement).toBe(button);

    fire('pointerdown', { pointerType: 'mouse', button: 0, clientX: 110, clientY: 60 });

    expect(document.activeElement).not.toBe(button);
    button.remove();
  });
});

describe('PointerSource review: coordinates', () => {
  // getBoundingClientRect() describes the border box, but a canvas draws inside its border and
  // padding. With `border: 10px` the first drawable pixel is reported as (10, 10) (measured in
  // all three engines), so every tap lands 10 px off. Subtracting clientLeft/clientTop fixes it.
  it('reports positions relative to the drawing area, not to the outer edge of the border', () => {
    Object.defineProperty(target, 'clientLeft', { value: 10, configurable: true });
    Object.defineProperty(target, 'clientTop', { value: 10, configurable: true });
    const downs = record(source.down);
    // The pointer is exactly on the first drawable pixel: 10 px inside the border box.
    fire('pointerdown', { clientX: corner.left + 10, clientY: corner.top + 10 });
    expect(downs.map((sample) => [sample.x, sample.y])).toEqual([[0, 0]]);
  });
});
