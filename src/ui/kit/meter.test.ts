// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { meter, meterForResource } from './meter';
import { setUpKit } from './testing';

describe('meter', () => {
  beforeEach(() => {
    setUpKit();
  });

  const numberOf = (element: HTMLElement): string =>
    (element.querySelector('.pm-meter__number') as HTMLElement).textContent ?? '';
  const fillOf = (element: HTMLElement): string =>
    (element.querySelector('.pm-meter__fill') as HTMLElement).style.transform;

  it('shows label, value with unit, and a bar', () => {
    const { el } = meter({ icon: 'xenon', label: 'Xenon', max: 1000, value: 250, unit: 'kg' });
    expect(el.getAttribute('role')).toBe('meter');
    expect(el.getAttribute('aria-label')).toBe('Xenon');
    expect(el.getAttribute('aria-valuemin')).toBe('0');
    expect(el.getAttribute('aria-valuemax')).toBe('1000');
    expect(el.getAttribute('aria-valuenow')).toBe('250');
    expect(el.getAttribute('aria-valuetext')).toBe('250 kg');
    expect(numberOf(el)).toBe('250');
    expect(el.querySelector('.pm-meter__unit')?.textContent).toBe('kg');
    expect(fillOf(el)).toBe('scaleX(0.25)');
    expect(el.getAttribute('data-level')).toBe('ok');
  });

  it('changes level in three ways at once: attribute for colour, icon, and a word', () => {
    const control = meter({ icon: 'power', label: 'Power', max: 100, value: 50, unit: '%' });
    control.update(20, 'low');
    expect(control.el.getAttribute('data-level')).toBe('low');
    expect(control.el.getAttribute('aria-valuetext')).toBe('20 %, low');
    // The warning signs are in the page from the start; the style sheet picks by level.
    const signs = Array.from(control.el.querySelectorAll('.pm-meter__icon svg')).map((sign) =>
      sign.getAttribute('data-for'),
    );
    expect(signs).toEqual(['ok', 'low', 'critical', 'empty']);

    control.update(5, 'critical');
    expect(control.el.getAttribute('aria-valuetext')).toBe('5 %, critical');
    control.update(0, 'empty');
    expect(control.el.getAttribute('aria-valuetext')).toBe('0 %, empty');
    control.update(80, 'ok');
    expect(control.el.getAttribute('aria-valuetext')).toBe('80 %');
  });

  it('clamps values to the range', () => {
    const control = meter({ icon: 'power', label: 'Power', max: 100, value: 50 });
    control.update(250, 'ok');
    expect(numberOf(control.el)).toBe('100');
    expect(fillOf(control.el)).toBe('scaleX(1)');
    control.update(-5, 'empty');
    expect(numberOf(control.el)).toBe('0');
    expect(fillOf(control.el)).toBe('scaleX(0)');
  });

  it('formats decimals and thousands', () => {
    const signal = meter({ icon: 'signal', label: 'Signal', max: 1, value: 0.845, decimals: 2 });
    expect(numberOf(signal.el)).toBe('0.85');
    const data = meter({ icon: 'data', label: 'Data', max: 5000, value: 1234.4 });
    expect(numberOf(data.el)).toBe('1,234');
  });

  it('touches the DOM only when something on screen changes', () => {
    const control = meter({ icon: 'power', label: 'Power', max: 100, value: 50 });
    const setAttribute = vi.spyOn(control.el, 'setAttribute');
    const number = (control.el.querySelector('.pm-meter__number') as HTMLElement)
      .firstChild as Text;
    const fill = control.el.querySelector('.pm-meter__fill') as HTMLElement;
    const transformBefore = fill.style.transform;

    // Same value, and values that round to the same number and the same bar step.
    control.update(50, 'ok');
    control.update(50.04, 'ok');
    control.update(49.96, 'ok');
    expect(setAttribute).not.toHaveBeenCalled();
    expect(number.data).toBe('50');
    expect(fill.style.transform).toBe(transformBefore);

    // The bar moves in half-percent steps although the number still reads 50.
    control.update(50.3, 'ok');
    expect(fill.style.transform).toBe('scaleX(0.505)');
    expect(setAttribute).not.toHaveBeenCalled();

    control.update(51, 'ok');
    expect(number.data).toBe('51');
    expect(setAttribute).toHaveBeenCalledWith('aria-valuenow', '51');
  });

  it('draws pips for small whole numbers', () => {
    const control = meter({ icon: 'attempts', label: 'Tries', max: 5, value: 3, display: 'pips' });
    const filled = (): number => control.el.querySelectorAll('.pm-meter__pip.is-filled').length;
    expect(control.el.querySelectorAll('.pm-meter__pip')).toHaveLength(5);
    expect(control.el.querySelector('.pm-meter__track')).toBeNull();
    expect(filled()).toBe(3);
    control.update(1, 'low');
    expect(filled()).toBe(1);
  });

  it('falls back to a bar when there would be too many pips', () => {
    const { el } = meter({ icon: 'data', label: 'Data', max: 40, value: 10, display: 'pips' });
    expect(el.querySelector('.pm-meter__pip')).toBeNull();
    expect(el.querySelector('.pm-meter__track')).not.toBeNull();
  });

  it('builds a meter from a resource of the running session', () => {
    const { el } = meterForResource({
      def: { id: 'heat', label: 'Heat', icon: 'temperature', max: 100, initial: 50, unit: '%' },
      value: 12,
      level: 'critical',
    });
    expect(el.getAttribute('aria-label')).toBe('Heat');
    expect(el.getAttribute('aria-valuetext')).toBe('12 %, critical');
  });
});
