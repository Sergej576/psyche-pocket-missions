// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isDisabled } from './button';
import { type Slider, slider } from './slider';
import { setUpKit } from './testing';

describe('slider', () => {
  let onChange: ReturnType<typeof vi.fn<(value: number) => void>>;

  beforeEach(() => {
    setUpKit();
    onChange = vi.fn<(value: number) => void>();
  });

  const build = (value: number, min = 0, max = 100, step = 5): Slider => {
    const control = slider({
      label: 'Music volume',
      min,
      max,
      step,
      value,
      format: (shown) => `${shown}%`,
      onChange,
    });
    document.body.replaceChildren(control.el);
    return control;
  };
  const stepButtons = (control: Slider): [HTMLButtonElement, HTMLButtonElement] => {
    const found = control.el.querySelectorAll('button');
    return [found[0] as HTMLButtonElement, found[1] as HTMLButtonElement];
  };
  const readout = (control: Slider): string =>
    (control.el.querySelector('.pm-slider__value') as HTMLElement).textContent ?? '';

  it('is a native range input with a connected label', () => {
    const control = build(60);
    expect(control.input.type).toBe('range');
    const label = control.el.querySelector('label') as HTMLLabelElement;
    expect(label.textContent).toBe('Music volume');
    expect(label.getAttribute('for')).toBe(control.input.id);
    expect(control.input.id).not.toBe('');
  });

  it('shows the value in the readout and tells screen readers the same text', () => {
    const control = build(60);
    expect(control.value).toBe(60);
    expect(control.input.value).toBe('60');
    expect(readout(control)).toBe('60%');
    expect(control.input.getAttribute('aria-valuetext')).toBe('60%');
  });

  it('labels the step buttons from the kit strings', () => {
    const [minus, plus] = stepButtons(build(60));
    expect(minus.getAttribute('aria-label')).toBe('Less Music volume');
    expect(plus.getAttribute('aria-label')).toBe('More Music volume');
  });

  it('steps down and up with the buttons, one step per press', () => {
    const control = build(60);
    const [minus, plus] = stepButtons(control);
    minus.click();
    expect(control.value).toBe(55);
    plus.click();
    plus.click();
    expect(control.value).toBe(65);
    expect(readout(control)).toBe('65%');
    expect(onChange.mock.calls.map((call) => call[0])).toEqual([55, 60, 65]);
  });

  it('stops at the ends and marks the button that cannot go further as disabled', () => {
    const control = build(95);
    const [minus, plus] = stepButtons(control);
    expect(isDisabled(plus)).toBe(false);
    plus.click();
    expect(control.value).toBe(100);
    expect(isDisabled(plus)).toBe(true);
    expect(isDisabled(minus)).toBe(false);

    plus.click();
    expect(control.value).toBe(100);
    expect(onChange).toHaveBeenCalledTimes(1);

    control.set(0);
    expect(isDisabled(minus)).toBe(true);
    expect(isDisabled(plus)).toBe(false);
  });

  it('follows the native input when the player drags or uses the arrow keys', () => {
    const control = build(60);
    control.input.value = '40';
    control.input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(control.value).toBe(40);
    expect(readout(control)).toBe('40%');
    expect(onChange).toHaveBeenCalledWith(40);
  });

  it('snaps values to the step and clamps them to the range', () => {
    const control = build(60, 60, 140, 5);
    control.set(63);
    expect(control.value).toBe(65);
    control.set(500);
    expect(control.value).toBe(140);
    control.set(-10);
    expect(control.value).toBe(60);
  });

  it('keeps decimal steps exact', () => {
    const control = build(0.1, 0, 1, 0.1);
    const [, plus] = stepButtons(control);
    plus.click();
    plus.click();
    // 0.1 + 0.1 + 0.1 is 0.30000000000000004 in floating point.
    expect(control.value).toBe(0.3);
  });

  it('set() from code does not call onChange', () => {
    const control = build(60);
    control.set(20);
    expect(control.value).toBe(20);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('reports how full the track is, for the filled part of the rail', () => {
    const control = build(100, 60, 140, 5);
    expect(control.input.style.getPropertyValue('--pm-fill')).toBe('50%');
  });

  // --- The segments ---------------------------------------------------------------

  const segments = (control: Slider): HTMLElement[] =>
    Array.from(control.el.querySelectorAll<HTMLElement>('.pm-slider__segment'));
  const filled = (control: Slider): number =>
    segments(control).filter((segment) => segment.classList.contains('is-filled')).length;

  it('draws one segment per step and fills as many as the value reaches', () => {
    const volume = build(60);
    expect(segments(volume)).toHaveLength(20);
    expect(filled(volume)).toBe(12);
    const brightness = build(100, 60, 140, 5);
    expect(segments(brightness)).toHaveLength(16);
    expect(filled(brightness)).toBe(8);
    brightness.set(140);
    expect(filled(brightness)).toBe(16);
    brightness.set(60);
    expect(filled(brightness)).toBe(0);
  });

  it('shares segments between steps when there are very many', () => {
    const fine = build(50, 0, 100, 1);
    expect(segments(fine)).toHaveLength(24);
    expect(filled(fine)).toBe(12);
  });

  it('hides the segments from screen readers: the range input speaks for them', () => {
    const control = build(60);
    const row = control.el.querySelector('.pm-slider__segments') as HTMLElement;
    expect(row.getAttribute('aria-hidden')).toBe('true');
    expect(control.input.closest('.pm-slider__track')).not.toBeNull();
  });

  /** The row of segments as 200 px wide, so that each of 20 segments is 10 px. */
  const track = (control: Slider): HTMLElement => {
    const row = control.el.querySelector('.pm-slider__segments') as HTMLElement;
    row.getBoundingClientRect = () => ({ left: 0, width: 200, right: 200 }) as DOMRect;
    return control.el.querySelector('.pm-slider__track') as HTMLElement;
  };
  const pointer = (
    target: HTMLElement,
    type: string,
    clientX: number,
    pointerType: 'mouse' | 'touch' = 'mouse',
  ): void => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, button: 0 });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    Object.defineProperty(event, 'pointerType', { value: pointerType });
    target.dispatchEvent(event);
  };

  it('fills up to the segment the mouse presses, and follows a drag', () => {
    const control = build(60);
    const strip = track(control);
    pointer(strip, 'pointerdown', 55);
    expect(control.value).toBe(30);
    expect(filled(control)).toBe(6);
    pointer(strip, 'pointermove', 151);
    expect(control.value).toBe(80);
    // Past the left end: the minimum.
    pointer(strip, 'pointermove', -30);
    expect(control.value).toBe(0);
    pointer(strip, 'pointerup', -30);
    expect(onChange.mock.calls.map((call) => call[0])).toEqual([30, 80, 0]);
    // After the button is up, moving does nothing.
    pointer(strip, 'pointermove', 120);
    expect(control.value).toBe(0);
  });

  it('takes a touch as a tap when it lifts, and ignores a touch that turned into a scroll', () => {
    const control = build(60);
    const strip = track(control);
    pointer(strip, 'pointerdown', 195, 'touch');
    expect(control.value).toBe(60);
    pointer(strip, 'pointerup', 195, 'touch');
    expect(control.value).toBe(100);

    pointer(strip, 'pointerdown', 15, 'touch');
    pointer(strip, 'pointercancel', 15, 'touch');
    pointer(strip, 'pointerup', 15, 'touch');
    expect(control.value).toBe(100);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('gives the keyboard focus to the range input when the row is pressed', () => {
    const control = build(60);
    const strip = track(control);
    pointer(strip, 'pointerdown', 55);
    expect(document.activeElement).toBe(control.input);
    // No focus ring after a press, until the keyboard is used.
    expect(strip.classList.contains('is-pointer')).toBe(true);
    control.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(strip.classList.contains('is-pointer')).toBe(false);
  });
});
