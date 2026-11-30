import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HapticKind } from './api';
import { createHaptics, HAPTIC_PATTERNS } from './haptics';

/** Gives the test a phone that can vibrate and returns the spy standing in for its motor. */
function phoneWithVibration() {
  const motor = vi.fn((_pattern: number | number[]) => true);
  vi.stubGlobal('navigator', { vibrate: motor });
  return motor;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createHaptics', () => {
  it('uses short, distinct patterns', () => {
    expect(HAPTIC_PATTERNS).toEqual({
      tap: 10,
      success: [15, 40, 30],
      warning: [30, 60, 30],
      failure: [60, 40, 120],
    });
  });

  it.each([
    ['tap', 10],
    ['success', [15, 40, 30]],
    ['warning', [30, 60, 30]],
    ['failure', [60, 40, 120]],
  ] as const)('vibrates the %s pattern', (kind, pattern) => {
    const motor = phoneWithVibration();
    createHaptics(() => true).pulse(kind);
    expect(motor).toHaveBeenCalledTimes(1);
    expect(motor).toHaveBeenCalledWith(pattern);
  });

  it('stays still while vibration is switched off', () => {
    const motor = phoneWithVibration();
    const haptics = createHaptics(() => false);
    haptics.pulse('tap');
    haptics.pulse('failure');
    expect(motor).not.toHaveBeenCalled();
  });

  it('asks for the setting on every pulse, so a change applies at once', () => {
    const motor = phoneWithVibration();
    let enabled = false;
    const haptics = createHaptics(() => enabled);
    haptics.pulse('tap');
    enabled = true;
    haptics.pulse('tap');
    enabled = false;
    haptics.pulse('tap');
    expect(motor).toHaveBeenCalledTimes(1);
  });

  it('does nothing, silently, where vibration does not exist', () => {
    vi.stubGlobal('navigator', {});
    const isEnabled = vi.fn(() => true);
    const haptics = createHaptics(isEnabled);
    expect(() => haptics.pulse('success')).not.toThrow();

    vi.stubGlobal('navigator', undefined);
    expect(() => haptics.pulse('success')).not.toThrow();
  });

  it('does not pass on an error from a browser that refuses to vibrate', () => {
    vi.stubGlobal('navigator', {
      vibrate: () => {
        throw new Error('NotAllowedError');
      },
    });
    expect(() => createHaptics(() => true).pulse('warning')).not.toThrow();
  });

  it('ignores a kind it does not know', () => {
    const motor = phoneWithVibration();
    const haptics = createHaptics(() => true);
    expect(() => haptics.pulse('earthquake' as HapticKind)).not.toThrow();
    expect(motor).not.toHaveBeenCalled();
  });
});
