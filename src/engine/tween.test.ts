import { describe, expect, it, vi } from 'vitest';
import { FIXED_DT } from './api';
import {
  type Ease,
  easeInOutCubic,
  easeInOutQuad,
  easeInQuad,
  easeOutBack,
  easeOutBounce,
  easeOutCubic,
  easeOutElastic,
  easeOutExpo,
  easeOutQuad,
  linear,
  Timers,
  Tweens,
} from './tween';

/** Calls update(FIXED_DT) `steps` times, as the game loop would. */
function run(target: { update(dt: number): void }, steps: number): void {
  for (let i = 0; i < steps; i++) target.update(FIXED_DT);
}

const ALL_EASINGS: ReadonlyArray<readonly [string, Ease]> = [
  ['linear', linear],
  ['easeInQuad', easeInQuad],
  ['easeOutQuad', easeOutQuad],
  ['easeInOutQuad', easeInOutQuad],
  ['easeOutCubic', easeOutCubic],
  ['easeInOutCubic', easeInOutCubic],
  ['easeOutExpo', easeOutExpo],
  ['easeOutBack', easeOutBack],
  ['easeOutElastic', easeOutElastic],
  ['easeOutBounce', easeOutBounce],
];

describe('easing functions', () => {
  it.each(ALL_EASINGS)('%s starts at 0 and ends at 1', (_name, ease) => {
    expect(ease(0)).toBeCloseTo(0, 10);
    expect(ease(1)).toBeCloseTo(1, 10);
  });

  it.each(ALL_EASINGS)('%s returns finite numbers over the whole range', (_name, ease) => {
    for (let i = 0; i <= 1000; i++) expect(Number.isFinite(ease(i / 1000))).toBe(true);
  });

  it.each([
    ['linear', linear],
    ['easeInQuad', easeInQuad],
    ['easeOutQuad', easeOutQuad],
    ['easeInOutQuad', easeInOutQuad],
    ['easeOutCubic', easeOutCubic],
    ['easeInOutCubic', easeInOutCubic],
    ['easeOutExpo', easeOutExpo],
  ] as const)('%s never moves backwards and stays within 0..1', (_name, ease) => {
    let previous = 0;
    for (let i = 0; i <= 1000; i++) {
      const value = ease(i / 1000);
      expect(value).toBeGreaterThanOrEqual(previous);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
      previous = value;
    }
  });

  it('matches known values', () => {
    expect(linear(0.3)).toBe(0.3);
    expect(easeInQuad(0.5)).toBe(0.25);
    expect(easeOutQuad(0.5)).toBe(0.75);
    expect(easeInOutQuad(0.25)).toBe(0.125);
    expect(easeInOutQuad(0.5)).toBe(0.5);
    expect(easeInOutQuad(0.75)).toBe(0.875);
    expect(easeOutCubic(0.5)).toBe(0.875);
    expect(easeInOutCubic(0.25)).toBe(0.0625);
    expect(easeInOutCubic(0.5)).toBe(0.5);
    expect(easeInOutCubic(0.75)).toBe(0.9375);
    expect(easeOutExpo(0.1)).toBe(0.5);
    expect(easeOutExpo(0.5)).toBeCloseTo(0.96875, 12);
    expect(easeOutBack(0.5)).toBeCloseTo(1.0876975, 7);
    expect(easeOutElastic(0.075)).toBeCloseTo(1, 12);
    expect(easeOutBounce(0.5)).toBeCloseTo(0.765625, 12);
    expect(easeOutBounce(2 / 2.75)).toBeCloseTo(1, 12);
  });

  it('makes the "in" curve slow at first and the "out" curves fast at first', () => {
    expect(easeInQuad(0.2)).toBeLessThan(0.2);
    expect(easeOutQuad(0.2)).toBeGreaterThan(0.2);
    expect(easeOutCubic(0.2)).toBeGreaterThan(easeOutQuad(0.2));
    expect(easeOutExpo(0.2)).toBeGreaterThan(easeOutCubic(0.2));
  });

  it('makes the "inOut" curves symmetric around the middle', () => {
    for (const ease of [easeInOutQuad, easeInOutCubic]) {
      for (const t of [0.1, 0.25, 0.4]) {
        expect(ease(t) + ease(1 - t)).toBeCloseTo(1, 12);
      }
    }
  });

  it('lets easeOutBack overshoot by about 10 % and come back', () => {
    let highest = 0;
    for (let i = 0; i <= 1000; i++) highest = Math.max(highest, easeOutBack(i / 1000));
    expect(highest).toBeGreaterThan(1.09);
    expect(highest).toBeLessThan(1.11);
  });

  it('lets easeOutElastic swing above and below the end', () => {
    let highest = 0;
    let dipsBelow = false;
    for (let i = 0; i <= 1000; i++) {
      const value = easeOutElastic(i / 1000);
      highest = Math.max(highest, value);
      if (i > 100 && value < 1) dipsBelow = true;
    }
    expect(highest).toBeGreaterThan(1.2);
    expect(highest).toBeLessThan(1.5);
    expect(dipsBelow).toBe(true);
  });

  it('keeps easeOutBounce within 0..1 and makes it bounce', () => {
    let fallsBack = false;
    let previous = 0;
    for (let i = 0; i <= 1000; i++) {
      const value = easeOutBounce(i / 1000);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1 + 1e-12);
      if (value < previous) fallsBack = true;
      previous = value;
    }
    expect(fallsBack).toBe(true);
  });
});

describe('Tweens: basic movement', () => {
  it('changes nothing until update() is called', () => {
    const tweens = new Tweens();
    const box = { x: 10 };
    tweens.to(box, { x: 110 }, 1);
    expect(box.x).toBe(10);
    expect(tweens.activeCount).toBe(1);
  });

  it('moves linearly by default', () => {
    const tweens = new Tweens();
    const box = { x: 10 };
    tweens.to(box, { x: 110 }, 1);
    tweens.update(0.25);
    expect(box.x).toBeCloseTo(35, 10);
    tweens.update(0.25);
    expect(box.x).toBeCloseTo(60, 10);
    tweens.update(0.5);
    expect(box.x).toBe(110);
  });

  it('moves several properties at once and leaves the others alone', () => {
    const tweens = new Tweens();
    const box = { x: 0, y: 100, alpha: 1, name: 'box' };
    tweens.to(box, { x: 50, y: 0 }, 2);
    tweens.update(1);
    expect(box).toEqual({ x: 25, y: 50, alpha: 1, name: 'box' });
  });

  it('moves downwards and through negative values', () => {
    const tweens = new Tweens();
    const box = { x: 5 };
    tweens.to(box, { x: -15 }, 1);
    tweens.update(0.5);
    expect(box.x).toBeCloseTo(-5, 10);
  });

  it('finishes a half-second tween after exactly 30 steps of 1/60 s', () => {
    const tweens = new Tweens();
    const box = { x: 0 };
    const onComplete = vi.fn();
    const handle = tweens.to(box, { x: 100 }, 0.5, { onComplete });
    run(tweens, 29);
    expect(handle.done).toBe(false);
    expect(box.x).toBeLessThan(100);
    run(tweens, 1);
    expect(box.x).toBe(100);
    expect(handle.done).toBe(true);
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(tweens.activeCount).toBe(0);
  });

  it('lands exactly on the end value, whatever the easing', () => {
    for (const [, ease] of ALL_EASINGS) {
      const tweens = new Tweens();
      const box = { x: 0.1 };
      tweens.to(box, { x: 0.7 }, 0.3, { ease });
      run(tweens, 60);
      expect(box.x).toBe(0.7);
    }
  });

  it('does not overshoot when a step is longer than the tween', () => {
    const tweens = new Tweens();
    const box = { x: 0 };
    tweens.to(box, { x: 100 }, 0.1);
    tweens.update(5);
    expect(box.x).toBe(100);
  });

  it('applies the easing function', () => {
    const tweens = new Tweens();
    const box = { x: 0 };
    tweens.to(box, { x: 100 }, 1, { ease: easeInQuad });
    tweens.update(0.5);
    expect(box.x).toBeCloseTo(25, 10);
  });

  it('lets an easing overshoot the end value on the way', () => {
    const tweens = new Tweens();
    const box = { scale: 0 };
    tweens.to(box, { scale: 1 }, 1, { ease: easeOutBack });
    let highest = 0;
    for (let i = 0; i < 60; i++) {
      tweens.update(FIXED_DT);
      highest = Math.max(highest, box.scale);
    }
    expect(highest).toBeGreaterThan(1.05);
    expect(box.scale).toBe(1);
  });

  it('starts from the value the property has when the tween is created', () => {
    const tweens = new Tweens();
    const box = { x: 0 };
    box.x = 40;
    tweens.to(box, { x: 100 }, 1);
    tweens.update(0.5);
    expect(box.x).toBeCloseTo(70, 10);
  });

  it('gives the same result for the same sequence of updates', () => {
    const play = (): number[] => {
      const tweens = new Tweens();
      const box = { x: 0 };
      tweens.to(box, { x: 100 }, 0.75, { ease: easeOutElastic });
      const values: number[] = [];
      for (let i = 0; i < 50; i++) {
        tweens.update(FIXED_DT);
        values.push(box.x);
      }
      return values;
    };
    expect(play()).toEqual(play());
  });

  it('does not move while update() is not called, like a paused game', () => {
    const tweens = new Tweens();
    const box = { x: 0 };
    tweens.to(box, { x: 100 }, 1);
    tweens.update(0.3);
    const paused = box.x;
    expect(box.x).toBe(paused);
    tweens.update(0.3);
    expect(box.x).toBeCloseTo(60, 10);
  });
});

describe('Tweens: duration and delay', () => {
  it('jumps to the end on the next update when the duration is 0', () => {
    const tweens = new Tweens();
    const box = { x: 0 };
    const onComplete = vi.fn();
    tweens.to(box, { x: 100 }, 0, { onComplete });
    expect(box.x).toBe(0);
    expect(onComplete).not.toHaveBeenCalled();
    tweens.update(FIXED_DT);
    expect(box.x).toBe(100);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('treats a negative or NaN duration as 0', () => {
    for (const seconds of [-1, Number.NaN]) {
      const tweens = new Tweens();
      const box = { x: 0 };
      tweens.to(box, { x: 100 }, seconds);
      tweens.update(FIXED_DT);
      expect(box.x).toBe(100);
    }
  });

  it('waits for the delay before moving', () => {
    const tweens = new Tweens();
    const box = { x: 0 };
    const onUpdate = vi.fn();
    tweens.to(box, { x: 100 }, 1, { delay: 0.5, onUpdate });
    tweens.update(0.25);
    expect(box.x).toBe(0);
    expect(onUpdate).not.toHaveBeenCalled();
    expect(tweens.activeCount).toBe(1);
    tweens.update(0.25);
    expect(box.x).toBe(0);
    tweens.update(0.25);
    expect(box.x).toBeCloseTo(25, 10);
  });

  it('carries the rest of a step over the end of the delay', () => {
    const tweens = new Tweens();
    const box = { x: 0 };
    tweens.to(box, { x: 100 }, 1, { delay: 0.5 });
    tweens.update(0.75);
    expect(box.x).toBeCloseTo(25, 10);
  });

  it('starts exactly on time with fixed steps', () => {
    const tweens = new Tweens();
    const box = { x: 0 };
    tweens.to(box, { x: 60 }, 1, { delay: 0.5 });
    run(tweens, 30);
    expect(box.x).toBeCloseTo(0, 6);
    run(tweens, 1);
    expect(box.x).toBeCloseTo(1, 6);
    run(tweens, 59);
    expect(box.x).toBe(60);
  });

  it('reads the start value when the delay ends, not when the tween is created', () => {
    const tweens = new Tweens();
    const box = { x: 0 };
    tweens.to(box, { x: 100 }, 1, { delay: 1 });
    box.x = 50;
    tweens.update(1.5);
    expect(box.x).toBeCloseTo(75, 10);
  });

  it('treats a negative or NaN delay as none', () => {
    for (const delay of [-2, Number.NaN]) {
      const tweens = new Tweens();
      const box = { x: 0 };
      tweens.to(box, { x: 100 }, 1, { delay });
      tweens.update(0.5);
      expect(box.x).toBeCloseTo(50, 10);
    }
  });
});

describe('Tweens: callbacks and handles', () => {
  it('calls onUpdate after every step that moved the value, with the new value in place', () => {
    const tweens = new Tweens();
    const box = { x: 0 };
    const seen: number[] = [];
    tweens.to(box, { x: 3 }, 3, { onUpdate: () => seen.push(box.x) });
    tweens.update(1);
    tweens.update(1);
    tweens.update(1);
    tweens.update(1);
    expect(seen).toEqual([1, 2, 3]);
  });

  it('calls onUpdate before onComplete on the last step', () => {
    const tweens = new Tweens();
    const order: string[] = [];
    tweens.to({ x: 0 }, { x: 1 }, 1, {
      onUpdate: () => order.push('update'),
      onComplete: () => order.push('complete'),
    });
    tweens.update(0.5);
    tweens.update(0.5);
    expect(order).toEqual(['update', 'update', 'complete']);
  });

  it('calls onComplete exactly once', () => {
    const tweens = new Tweens();
    const onComplete = vi.fn();
    tweens.to({ x: 0 }, { x: 1 }, 0.1, { onComplete });
    run(tweens, 60);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('reports done on the handle, also inside onComplete', () => {
    const tweens = new Tweens();
    let doneInside: boolean | null = null;
    const handle = tweens.to({ x: 0 }, { x: 1 }, 0.1, {
      onComplete: () => {
        doneInside = handle.done;
      },
    });
    expect(handle.done).toBe(false);
    tweens.update(1);
    expect(doneInside).toBe(true);
    expect(handle.done).toBe(true);
  });

  it('stops where it is when cancelled, without onComplete', () => {
    const tweens = new Tweens();
    const box = { x: 0 };
    const onComplete = vi.fn();
    const onUpdate = vi.fn();
    const handle = tweens.to(box, { x: 100 }, 1, { onComplete, onUpdate });
    tweens.update(0.4);
    handle.cancel();
    expect(handle.done).toBe(true);
    expect(tweens.activeCount).toBe(0);
    tweens.update(1);
    expect(box.x).toBeCloseTo(40, 10);
    expect(onComplete).not.toHaveBeenCalled();
    expect(onUpdate).toHaveBeenCalledTimes(1);
  });

  it('can be cancelled more than once, and after it finished', () => {
    const tweens = new Tweens();
    const box = { x: 0 };
    const handle = tweens.to(box, { x: 100 }, 0.1);
    tweens.update(1);
    expect(() => {
      handle.cancel();
      handle.cancel();
    }).not.toThrow();
    expect(box.x).toBe(100);
  });

  it('can be cancelled during its delay', () => {
    const tweens = new Tweens();
    const box = { x: 0 };
    const handle = tweens.to(box, { x: 100 }, 1, { delay: 1 });
    handle.cancel();
    tweens.update(5);
    expect(box.x).toBe(0);
  });

  it('lets a tween cancel itself from onUpdate', () => {
    const tweens = new Tweens();
    const box = { x: 0 };
    const onComplete = vi.fn();
    const handle = tweens.to(box, { x: 100 }, 1, {
      onComplete,
      onUpdate: () => {
        if (box.x >= 50) handle.cancel();
      },
    });
    for (let i = 0; i < 20; i++) tweens.update(0.1);
    expect(box.x).toBeCloseTo(50, 10);
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('lets one tween cancel another from a callback', () => {
    const tweens = new Tweens();
    const first = { x: 0 };
    const second = { x: 0 };
    let secondHandle = { cancel(): void {}, done: false };
    tweens.to(first, { x: 1 }, 1, { onUpdate: () => secondHandle.cancel() });
    secondHandle = tweens.to(second, { x: 100 }, 1);
    tweens.update(0.5);
    expect(first.x).toBeCloseTo(0.5, 10);
    expect(second.x).toBe(0);
    expect(tweens.activeCount).toBe(1);
  });
});

describe('Tweens: several tweens on the same property', () => {
  it('replaces the older tween', () => {
    const tweens = new Tweens();
    const box = { x: 0 };
    const oldComplete = vi.fn();
    const newComplete = vi.fn();
    const oldHandle = tweens.to(box, { x: 100 }, 1, { onComplete: oldComplete });
    tweens.update(0.5);
    expect(box.x).toBeCloseTo(50, 10);

    const newHandle = tweens.to(box, { x: 0 }, 1, { onComplete: newComplete });
    expect(oldHandle.done).toBe(true);
    expect(newHandle.done).toBe(false);
    expect(tweens.activeCount).toBe(1);

    // The new tween continues from where the property is, towards its own goal.
    tweens.update(0.5);
    expect(box.x).toBeCloseTo(25, 10);
    tweens.update(0.5);
    expect(box.x).toBe(0);
    expect(oldComplete).not.toHaveBeenCalled();
    expect(newComplete).toHaveBeenCalledTimes(1);
  });

  it('replaces a tween that has not been updated yet', () => {
    const tweens = new Tweens();
    const box = { x: 0 };
    const first = tweens.to(box, { x: 100 }, 1);
    tweens.to(box, { x: -100 }, 1);
    expect(first.done).toBe(true);
    tweens.update(0.5);
    expect(box.x).toBeCloseTo(-50, 10);
  });

  it('takes over only the properties both tweens share', () => {
    const tweens = new Tweens();
    const box = { x: 0, y: 0 };
    const bothComplete = vi.fn();
    const both = tweens.to(box, { x: 100, y: 100 }, 1, { onComplete: bothComplete });
    tweens.update(0.5);
    tweens.to(box, { x: 0 }, 0.25);

    expect(both.done).toBe(false);
    expect(tweens.activeCount).toBe(2);
    tweens.update(0.25);
    expect(box.x).toBe(0);
    expect(box.y).toBeCloseTo(75, 10);
    tweens.update(0.25);
    expect(box.y).toBe(100);
    // It lost x but finished y, so it did complete.
    expect(bothComplete).toHaveBeenCalledTimes(1);
    expect(box.x).toBe(0);
  });

  it('leaves tweens on other properties and other objects alone', () => {
    const tweens = new Tweens();
    const a = { x: 0, y: 0 };
    const b = { x: 0 };
    tweens.to(a, { x: 100 }, 1);
    tweens.to(a, { y: 100 }, 1);
    tweens.to(b, { x: 100 }, 1);
    expect(tweens.activeCount).toBe(3);
    tweens.update(0.5);
    expect(a).toEqual({ x: 50, y: 50 });
    expect(b.x).toBe(50);
  });

  it('lets a delayed tween take over when its delay ends, not before', () => {
    const tweens = new Tweens();
    const box = { alpha: 1 };
    const fadeOut = tweens.to(box, { alpha: 0 }, 1);
    tweens.to(box, { alpha: 1 }, 1, { delay: 0.5 });

    expect(fadeOut.done).toBe(false);
    tweens.update(0.25);
    expect(box.alpha).toBeCloseTo(0.75, 10);
    tweens.update(0.25);
    expect(box.alpha).toBeCloseTo(0.5, 10);
    expect(fadeOut.done).toBe(true);

    // From 0.5, where the first tween left it, back up to 1.
    tweens.update(0.5);
    expect(box.alpha).toBeCloseTo(0.75, 10);
    tweens.update(0.5);
    expect(box.alpha).toBe(1);
  });

  it('plays two queued tweens on one property one after the other', () => {
    const tweens = new Tweens();
    const box = { alpha: 1 };
    const order: string[] = [];
    tweens.to(box, { alpha: 0 }, 0.2, { onComplete: () => order.push('out') });
    tweens.to(box, { alpha: 1 }, 0.2, { delay: 0.2, onComplete: () => order.push('in') });
    run(tweens, 12);
    expect(box.alpha).toBe(0);
    run(tweens, 6);
    expect(box.alpha).toBeCloseTo(0.5, 6);
    run(tweens, 6);
    expect(box.alpha).toBe(1);
    expect(order).toEqual(['out', 'in']);
  });

  it('lets onComplete start the next tween on the same property', () => {
    const tweens = new Tweens();
    const box = { x: 0 };
    const backComplete = vi.fn();
    tweens.to(box, { x: 100 }, 0.5, {
      onComplete: () => {
        tweens.to(box, { x: 0 }, 0.5, { onComplete: backComplete });
      },
    });
    tweens.update(0.5);
    expect(box.x).toBe(100);
    expect(tweens.activeCount).toBe(1);
    tweens.update(0.25);
    expect(box.x).toBeCloseTo(50, 10);
    tweens.update(0.25);
    expect(box.x).toBe(0);
    expect(backComplete).toHaveBeenCalledTimes(1);
  });

  it('ends the old tween when its onUpdate starts a replacement', () => {
    const tweens = new Tweens();
    const box = { x: 0 };
    const oldComplete = vi.fn();
    let replaced = false;
    const old = tweens.to(box, { x: 100 }, 1, {
      onComplete: oldComplete,
      onUpdate: () => {
        if (replaced) return;
        replaced = true;
        tweens.to(box, { x: -100 }, 1);
      },
    });
    tweens.update(0.1);
    expect(old.done).toBe(true);
    expect(box.x).toBeCloseTo(10, 10);
    tweens.update(1);
    expect(box.x).toBe(-100);
    expect(oldComplete).not.toHaveBeenCalled();
  });
});

describe('Tweens: update, clear and odd input', () => {
  it('does not advance a tween that was started by a callback in the same update', () => {
    const tweens = new Tweens();
    const first = { x: 0 };
    const second = { x: 0 };
    tweens.to(first, { x: 1 }, 0.1, {
      onComplete: () => {
        tweens.to(second, { x: 100 }, 1);
      },
    });
    tweens.update(0.5);
    expect(second.x).toBe(0);
    tweens.update(0.5);
    expect(second.x).toBeCloseTo(50, 10);
  });

  it('stops everything with clear(), without callbacks', () => {
    const tweens = new Tweens();
    const box = { x: 0, y: 0 };
    const onComplete = vi.fn();
    const moving = tweens.to(box, { x: 100 }, 1, { onComplete });
    const waiting = tweens.to(box, { y: 100 }, 1, { delay: 1, onComplete });
    tweens.update(0.5);
    tweens.clear();
    expect(tweens.activeCount).toBe(0);
    expect(moving.done).toBe(true);
    expect(waiting.done).toBe(true);
    tweens.update(5);
    expect(box).toEqual({ x: 50, y: 0 });
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('can be used again after clear()', () => {
    const tweens = new Tweens();
    const box = { x: 0 };
    tweens.to(box, { x: 100 }, 1);
    tweens.clear();
    tweens.to(box, { x: 10 }, 1);
    tweens.update(1);
    expect(box.x).toBe(10);
  });

  it('copes with clear() being called from a callback', () => {
    const tweens = new Tweens();
    const a = { x: 0 };
    const b = { x: 0 };
    const fresh = { x: 0 };
    tweens.to(a, { x: 100 }, 1, {
      onUpdate: () => {
        tweens.clear();
        tweens.to(fresh, { x: 100 }, 1);
      },
    });
    tweens.to(b, { x: 100 }, 1);
    tweens.update(0.5);
    expect(a.x).toBe(50);
    expect(b.x).toBe(0);
    expect(tweens.activeCount).toBe(1);
    tweens.update(0.5);
    expect(a.x).toBe(50);
    expect(b.x).toBe(0);
    expect(fresh.x).toBeCloseTo(50, 10);
  });

  it('ignores an update with a negative, NaN or infinite time', () => {
    const tweens = new Tweens();
    const box = { x: 0 };
    tweens.to(box, { x: 100 }, 1);
    tweens.update(0.5);
    tweens.update(-1);
    tweens.update(Number.NaN);
    tweens.update(Number.POSITIVE_INFINITY);
    expect(box.x).toBeCloseTo(50, 10);
    expect(tweens.activeCount).toBe(1);
  });

  it('accepts an update of zero seconds', () => {
    const tweens = new Tweens();
    const box = { x: 0 };
    tweens.to(box, { x: 100 }, 1);
    tweens.update(0);
    expect(box.x).toBe(0);
    tweens.update(0.5);
    expect(box.x).toBeCloseTo(50, 10);
  });

  it('ignores an update() called from inside a callback', () => {
    const tweens = new Tweens();
    const box = { x: 0 };
    tweens.to(box, { x: 100 }, 1, { onUpdate: () => tweens.update(0.5) });
    tweens.update(0.25);
    expect(box.x).toBeCloseTo(25, 10);
  });

  it('skips properties whose goal is not a number', () => {
    const tweens = new Tweens();
    const box = { x: 0, y: 5 };
    tweens.to(box, { x: 100, y: undefined }, 1);
    tweens.to(box, { y: Number.NaN }, 1);
    tweens.update(0.5);
    expect(box).toEqual({ x: 50, y: 5 });
  });

  it('holds a property at its goal when it has no number to start from', () => {
    const tweens = new Tweens();
    const box: { x?: number; y: number } = { y: Number.NaN };
    tweens.to(box, { x: 100, y: 7 }, 1);
    tweens.update(0.5);
    expect(box).toEqual({ x: 100, y: 7 });
  });

  it('still runs and completes with no properties at all', () => {
    const tweens = new Tweens();
    const onComplete = vi.fn();
    tweens.to({}, {}, 0.5, { onComplete });
    tweens.update(0.25);
    expect(onComplete).not.toHaveBeenCalled();
    tweens.update(0.25);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('works on class instances, including properties changed through a setter', () => {
    class Sprite {
      x = 0;
      private angleInDegrees = 0;
      get degrees(): number {
        return this.angleInDegrees;
      }
      set degrees(value: number) {
        this.angleInDegrees = value % 360;
      }
    }
    const tweens = new Tweens();
    const sprite = new Sprite();
    tweens.to(sprite, { x: 100, degrees: 180 }, 1);
    tweens.update(0.5);
    expect(sprite.x).toBe(50);
    expect(sprite.degrees).toBe(90);
  });

  it('stays usable when a callback throws', () => {
    const tweens = new Tweens();
    const a = { x: 0 };
    const b = { x: 0 };
    let shouldThrow = true;
    tweens.to(a, { x: 100 }, 1, {
      onUpdate: () => {
        if (shouldThrow) throw new Error('callback failed');
      },
    });
    tweens.to(b, { x: 100 }, 1);
    expect(() => tweens.update(0.25)).toThrow('callback failed');

    shouldThrow = false;
    tweens.update(0.25);
    expect(a.x).toBeCloseTo(50, 10);
    // The second tween missed the update that was cut short, nothing more.
    expect(b.x).toBeCloseTo(25, 10);
    expect(tweens.activeCount).toBe(2);
  });

  it('handles many tweens that finish at different times', () => {
    const tweens = new Tweens();
    const boxes = Array.from({ length: 200 }, () => ({ x: 0 }));
    let completed = 0;
    boxes.forEach((box, index) => {
      tweens.to(box, { x: 1 }, (index % 20) / 20, {
        onComplete: () => {
          completed++;
        },
      });
    });
    expect(tweens.activeCount).toBe(200);
    for (let step = 0; step < 61; step++) {
      tweens.update(FIXED_DT);
      expect(tweens.activeCount).toBe(200 - completed);
    }
    expect(completed).toBe(200);
    expect(boxes.every((box) => box.x === 1)).toBe(true);
  });
});

describe('Timers: after', () => {
  it('calls the function once the time has passed, and only once', () => {
    const timers = new Timers();
    const fn = vi.fn();
    timers.after(1, fn);
    timers.update(0.5);
    expect(fn).not.toHaveBeenCalled();
    timers.update(0.5);
    expect(fn).toHaveBeenCalledTimes(1);
    timers.update(5);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('fires a half-second timer after exactly 30 steps of 1/60 s', () => {
    const timers = new Timers();
    const fn = vi.fn();
    timers.after(0.5, fn);
    run(timers, 29);
    expect(fn).not.toHaveBeenCalled();
    run(timers, 1);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('fires on time for many different delays', () => {
    for (let steps = 1; steps <= 600; steps += 7) {
      const timers = new Timers();
      const fn = vi.fn();
      timers.after(steps / 60, fn);
      run(timers, steps - 1);
      expect(fn).not.toHaveBeenCalled();
      run(timers, 1);
      expect(fn).toHaveBeenCalledTimes(1);
    }
  });

  it('never fires without an update, even with a time of 0', () => {
    const timers = new Timers();
    const fn = vi.fn();
    timers.after(0, fn);
    expect(fn).not.toHaveBeenCalled();
    timers.update(FIXED_DT);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('treats negative and NaN times as 0', () => {
    const timers = new Timers();
    const fn = vi.fn();
    timers.after(-5, fn);
    timers.after(Number.NaN, fn);
    timers.update(FIXED_DT);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('reports done on the handle once it has fired', () => {
    const timers = new Timers();
    let doneInside: boolean | null = null;
    const handle = timers.after(1, () => {
      doneInside = handle.done;
    });
    expect(handle.done).toBe(false);
    expect(timers.activeCount).toBe(1);
    timers.update(1);
    expect(doneInside).toBe(true);
    expect(handle.done).toBe(true);
    expect(timers.activeCount).toBe(0);
  });

  it('does not fire when cancelled', () => {
    const timers = new Timers();
    const fn = vi.fn();
    const handle = timers.after(1, fn);
    timers.update(0.5);
    handle.cancel();
    handle.cancel();
    expect(handle.done).toBe(true);
    expect(timers.activeCount).toBe(0);
    timers.update(5);
    expect(fn).not.toHaveBeenCalled();
  });

  it('does not run while update() is not called, like a paused game', () => {
    const timers = new Timers();
    const fn = vi.fn();
    timers.after(1, fn);
    timers.update(0.9);
    expect(fn).not.toHaveBeenCalled();
    timers.update(0.1);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('Timers: every', () => {
  it('calls the function again and again', () => {
    const timers = new Timers();
    const fn = vi.fn();
    timers.every(1, fn);
    timers.update(0.5);
    expect(fn).toHaveBeenCalledTimes(0);
    timers.update(0.5);
    expect(fn).toHaveBeenCalledTimes(1);
    timers.update(1);
    expect(fn).toHaveBeenCalledTimes(2);
    timers.update(1);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('keeps an exact rhythm over a long run of fixed steps', () => {
    const timers = new Timers();
    const firedOnStep: number[] = [];
    let step = 0;
    timers.every(0.25, () => firedOnStep.push(step));
    for (step = 1; step <= 600; step++) timers.update(FIXED_DT);
    expect(firedOnStep).toHaveLength(40);
    firedOnStep.forEach((firedOn, index) => {
      expect(firedOn).toBe((index + 1) * 15);
    });
  });

  it('fires several times when one update covers several intervals', () => {
    const timers = new Timers();
    const fn = vi.fn();
    timers.every(0.1, fn);
    timers.update(1);
    expect(fn).toHaveBeenCalledTimes(10);
  });

  it('keeps its rate when the interval is shorter than a step', () => {
    const timers = new Timers();
    const fn = vi.fn();
    // 100 calls per second, with 60 steps per second.
    timers.every(0.01, fn);
    run(timers, 600);
    expect(fn).toHaveBeenCalledTimes(1000);
  });

  it('does not drift when the interval is not a whole number of steps', () => {
    const timers = new Timers();
    const fn = vi.fn();
    timers.every(0.07, fn);
    run(timers, 6000);
    // 100 seconds / 0.07 = 1428.57...
    expect(fn).toHaveBeenCalledTimes(1428);
  });

  it('stops when cancelled, also from inside its own function', () => {
    const timers = new Timers();
    let calls = 0;
    const handle = timers.every(0.1, () => {
      calls++;
      if (calls === 3) handle.cancel();
    });
    timers.update(1);
    expect(calls).toBe(3);
    expect(handle.done).toBe(true);
    timers.update(1);
    expect(calls).toBe(3);
    expect(timers.activeCount).toBe(0);
  });

  it('is never done on its own', () => {
    const timers = new Timers();
    const handle = timers.every(0.1, () => {});
    timers.update(10);
    expect(handle.done).toBe(false);
    expect(timers.activeCount).toBe(1);
  });

  it('cannot freeze the game with an interval of 0', () => {
    for (const seconds of [0, -1, Number.NaN, 1e-12]) {
      const timers = new Timers();
      const fn = vi.fn();
      timers.every(seconds, fn);
      run(timers, 60);
      // Raised to one millisecond: a thousand calls per second at most.
      expect(fn).toHaveBeenCalledTimes(1000);
    }
  });
});

describe('Timers: order and scheduling inside callbacks', () => {
  it('fires timers that are due in the same update in the order of their due times', () => {
    const timers = new Timers();
    const order: string[] = [];
    timers.after(0.3, () => order.push('c'));
    timers.after(0.1, () => order.push('a'));
    timers.after(0.2, () => order.push('b'));
    timers.update(1);
    expect(order).toEqual(['a', 'b', 'c']);
  });

  it('fires timers with the same due time in the order they were created', () => {
    const timers = new Timers();
    const order: string[] = [];
    timers.after(0.5, () => order.push('first'));
    timers.after(0.5, () => order.push('second'));
    timers.after(0.5, () => order.push('third'));
    run(timers, 30);
    expect(order).toEqual(['first', 'second', 'third']);
  });

  it('treats timers that end at the same moment as due together, in creation order', () => {
    const timers = new Timers();
    const order: string[] = [];
    timers.after(0.3, () => order.push('long'));
    run(timers, 12);
    timers.after(0.1, () => order.push('short'));
    run(timers, 6);
    // Both end at 0.3 s; tiny rounding differences must not decide the order.
    expect(order).toEqual(['long', 'short']);
  });

  it('interleaves repeating timers by due time', () => {
    const timers = new Timers();
    const order: string[] = [];
    timers.every(0.3, () => order.push('a'));
    timers.every(0.5, () => order.push('b'));
    timers.after(0.75, () => order.push('once'));
    timers.update(1.05);
    expect(order).toEqual(['a', 'b', 'a', 'once', 'a', 'b']);
  });

  it('does not fire a timer in the update in which a callback created it', () => {
    const timers = new Timers();
    const inner = vi.fn();
    timers.after(0.1, () => {
      timers.after(0, inner);
    });
    timers.update(1);
    expect(inner).not.toHaveBeenCalled();
    expect(timers.activeCount).toBe(1);
    timers.update(FIXED_DT);
    expect(inner).toHaveBeenCalledTimes(1);
  });

  it('starts a timer created in a callback counting from the next update', () => {
    const timers = new Timers();
    const inner = vi.fn();
    timers.after(0.5, () => {
      timers.after(0.5, inner);
    });
    run(timers, 30);
    run(timers, 29);
    expect(inner).not.toHaveBeenCalled();
    run(timers, 1);
    expect(inner).toHaveBeenCalledTimes(1);
  });

  it('lets a function schedule itself again, one call per update at most', () => {
    const timers = new Timers();
    let calls = 0;
    const again = (): void => {
      calls++;
      timers.after(0, again);
    };
    timers.after(0, again);
    run(timers, 10);
    expect(calls).toBe(10);
  });

  it('does not fire a timer that an earlier callback of the same update cancelled', () => {
    const timers = new Timers();
    const late = vi.fn();
    let lateHandle = { cancel(): void {}, done: false };
    timers.after(0.1, () => lateHandle.cancel());
    lateHandle = timers.after(0.2, late);
    timers.update(1);
    expect(late).not.toHaveBeenCalled();
    expect(timers.activeCount).toBe(0);
  });

  it('gives the same sequence for the same sequence of updates', () => {
    const play = (): string[] => {
      const timers = new Timers();
      const log: string[] = [];
      let step = 0;
      timers.every(0.11, () => log.push(`a${step}`));
      timers.every(0.17, () => log.push(`b${step}`));
      timers.after(0.4, () => {
        log.push(`c${step}`);
        timers.every(0.05, () => log.push(`d${step}`));
      });
      for (step = 0; step < 120; step++) timers.update(FIXED_DT);
      return log;
    };
    expect(play()).toEqual(play());
    expect(play().length).toBeGreaterThan(40);
  });
});

describe('Timers: update, clear and errors', () => {
  it('cancels everything with clear()', () => {
    const timers = new Timers();
    const fn = vi.fn();
    const once = timers.after(1, fn);
    const repeating = timers.every(1, fn);
    timers.clear();
    expect(once.done).toBe(true);
    expect(repeating.done).toBe(true);
    expect(timers.activeCount).toBe(0);
    timers.update(10);
    expect(fn).not.toHaveBeenCalled();
  });

  it('can be used again after clear()', () => {
    const timers = new Timers();
    const fn = vi.fn();
    timers.after(1, () => {});
    timers.clear();
    timers.after(1, fn);
    timers.update(1);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('copes with clear() being called from a callback', () => {
    const timers = new Timers();
    const never = vi.fn();
    const fresh = vi.fn();
    timers.after(0.1, () => {
      timers.clear();
      timers.after(0.5, fresh);
    });
    timers.after(0.2, never);
    timers.every(0.1, never);
    timers.update(1);
    expect(never).not.toHaveBeenCalled();
    expect(timers.activeCount).toBe(1);
    timers.update(0.5);
    expect(fresh).toHaveBeenCalledTimes(1);
  });

  it('ignores an update with a negative or NaN time', () => {
    const timers = new Timers();
    const fn = vi.fn();
    timers.after(1, fn);
    timers.update(0.5);
    timers.update(-10);
    timers.update(Number.NaN);
    expect(fn).not.toHaveBeenCalled();
    timers.update(0.5);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('ignores an infinite time instead of firing a repeating timer forever', () => {
    const timers = new Timers();
    const once = vi.fn();
    const repeating = vi.fn();
    timers.after(1, once);
    timers.every(1, repeating);
    timers.update(Number.POSITIVE_INFINITY);
    expect(once).not.toHaveBeenCalled();
    expect(repeating).not.toHaveBeenCalled();
    timers.update(1);
    expect(once).toHaveBeenCalledTimes(1);
    expect(repeating).toHaveBeenCalledTimes(1);
  });

  it('ignores an update() called from inside a callback', () => {
    const timers = new Timers();
    const later = vi.fn();
    timers.after(0.1, () => timers.update(100));
    timers.after(5, later);
    timers.update(1);
    expect(later).not.toHaveBeenCalled();
  });

  it('does nothing when there are no timers', () => {
    const timers = new Timers();
    expect(() => timers.update(1)).not.toThrow();
    expect(timers.activeCount).toBe(0);
  });

  it('stays usable when a callback throws, and does not fire that timer twice', () => {
    const timers = new Timers();
    const after = vi.fn();
    let attempts = 0;
    timers.after(0.1, () => {
      attempts++;
      throw new Error('timer failed');
    });
    timers.after(0.2, after);
    expect(() => timers.update(1)).toThrow('timer failed');
    expect(after).not.toHaveBeenCalled();

    // The timer that was due in the interrupted update fires in the next one.
    timers.update(FIXED_DT);
    expect(after).toHaveBeenCalledTimes(1);
    expect(attempts).toBe(1);
    expect(timers.activeCount).toBe(0);
  });

  it('keeps a repeating timer going after its function threw', () => {
    const timers = new Timers();
    let calls = 0;
    timers.every(1, () => {
      calls++;
      if (calls === 1) throw new Error('first call failed');
    });
    expect(() => timers.update(1)).toThrow('first call failed');
    timers.update(1);
    timers.update(1);
    expect(calls).toBe(3);
  });
});
