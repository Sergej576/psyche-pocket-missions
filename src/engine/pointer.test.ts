// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PointerSample } from './api';
import { PointerSource } from './pointer';

/** Where the fake canvas sits in the page. Tests move it to check that the rect is re-read. */
const corner = { left: 100, top: 50 };

let target: HTMLElement;
let source: PointerSource;
let measure: ReturnType<typeof vi.fn>;

/** Dispatches a pointer event the way a browser would (bubbling and cancelable). */
function fire(type: string, init: PointerEventInit = {}, on: EventTarget = target): PointerEvent {
  const event = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: 1,
    pointerType: 'touch',
    ...init,
  });
  on.dispatchEvent(event);
  return event;
}

/** Records every sample a signal delivers, copied so that live samples cannot change later. */
function record(signal: PointerSource['down']): PointerSample[] {
  const samples: PointerSample[] = [];
  signal.connect((sample) => samples.push({ ...sample }));
  return samples;
}

beforeEach(() => {
  corner.left = 100;
  corner.top = 50;
  target = document.createElement('canvas');
  document.body.appendChild(target);
  measure = vi.fn(() => ({ left: corner.left, top: corner.top }) as DOMRect);
  target.getBoundingClientRect = measure as unknown as () => DOMRect;
  source = new PointerSource(target);
});

afterEach(() => {
  source.destroy();
  target.remove();
});

describe('PointerSource: down', () => {
  it('reports a press in CSS px relative to the target', () => {
    const downs = record(source.down);
    fire('pointerdown', { pointerId: 7, clientX: 130, clientY: 90 });
    expect(downs).toEqual([{ id: 7, x: 30, y: 40, kind: 'touch', cancelled: false }]);
  });

  it('keeps the held pointer in `active`', () => {
    fire('pointerdown', { pointerId: 7, clientX: 130, clientY: 90 });
    expect(source.active.size).toBe(1);
    expect(source.active.get(7)).toMatchObject({ id: 7, x: 30, y: 40, cancelled: false });
  });

  it('cancels the browser default and captures the pointer', () => {
    const capture = vi.fn();
    target.setPointerCapture = capture;
    const event = fire('pointerdown', { pointerId: 3 });
    expect(event.defaultPrevented).toBe(true);
    expect(capture).toHaveBeenCalledWith(3);
  });

  it('still works when the pointer cannot be captured', () => {
    target.setPointerCapture = () => {
      throw new Error('InvalidPointerId');
    };
    const downs = record(source.down);
    expect(() => fire('pointerdown')).not.toThrow();
    expect(downs).toHaveLength(1);
  });

  it('tells touch, pen and mouse apart', () => {
    const downs = record(source.down);
    fire('pointerdown', { pointerId: 1, pointerType: 'touch' });
    fire('pointerdown', { pointerId: 2, pointerType: 'pen' });
    fire('pointerdown', { pointerId: 3, pointerType: 'mouse', button: 0 });
    fire('pointerdown', { pointerId: 4, pointerType: '' });
    expect(downs.map((sample) => sample.kind)).toEqual(['touch', 'pen', 'mouse', 'mouse']);
  });

  it('ignores the middle and right mouse buttons completely', () => {
    const downs = record(source.down);
    const capture = vi.fn();
    target.setPointerCapture = capture;
    const middle = fire('pointerdown', { pointerType: 'mouse', button: 1 });
    const right = fire('pointerdown', { pointerType: 'mouse', button: 2 });
    expect(downs).toEqual([]);
    expect(source.active.size).toBe(0);
    expect(middle.defaultPrevented).toBe(false);
    expect(right.defaultPrevented).toBe(false);
    expect(capture).not.toHaveBeenCalled();
  });

  it('re-reads the position of the target on every press', () => {
    const downs = record(source.down);
    fire('pointerdown', { pointerId: 1, clientX: 110, clientY: 60 });
    fire('pointerup', { pointerId: 1, clientX: 110, clientY: 60 });
    corner.left = 0;
    corner.top = 0;
    fire('pointerdown', { pointerId: 1, clientX: 110, clientY: 60 });
    expect(downs.map((sample) => [sample.x, sample.y])).toEqual([
      [10, 10],
      [110, 60],
    ]);
  });

  it('hands out a copy that later movement does not change', () => {
    let kept: PointerSample | null = null;
    source.down.connect((sample) => {
      kept = sample;
    });
    fire('pointerdown', { clientX: 110, clientY: 60 });
    fire('pointermove', { clientX: 150, clientY: 80 });
    expect(kept).toEqual({ id: 1, x: 10, y: 10, kind: 'touch', cancelled: false });
  });

  it('ends a press it never saw released before starting it again', () => {
    const downs = record(source.down);
    const ups = record(source.up);
    fire('pointerdown', { pointerId: 1, pointerType: 'mouse', clientX: 110, clientY: 60 });
    fire('pointerdown', { pointerId: 1, pointerType: 'mouse', clientX: 120, clientY: 70 });
    expect(ups).toEqual([{ id: 1, x: 10, y: 10, kind: 'mouse', cancelled: true }]);
    expect(downs).toHaveLength(2);
    expect(source.active.size).toBe(1);
    expect(source.active.get(1)).toMatchObject({ x: 20, y: 20, cancelled: false });
  });

  it('gives the window keyboard focus when the document does not have it', () => {
    const focus = vi.spyOn(window, 'focus').mockImplementation(() => {});
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    fire('pointerdown');
    expect(focus).toHaveBeenCalledTimes(1);

    hasFocus.mockReturnValue(true);
    fire('pointerdown', { pointerId: 2 });
    expect(focus).toHaveBeenCalledTimes(1);
  });
});

describe('PointerSource: move', () => {
  it('reports movement of a held pointer', () => {
    const moves = record(source.move);
    fire('pointerdown', { clientX: 110, clientY: 60 });
    fire('pointermove', { clientX: 115, clientY: 62 });
    fire('pointermove', { clientX: 125, clientY: 70 });
    expect(moves).toEqual([
      { id: 1, x: 15, y: 12, kind: 'touch', cancelled: false },
      { id: 1, x: 25, y: 20, kind: 'touch', cancelled: false },
    ]);
    expect(source.active.get(1)).toMatchObject({ x: 25, y: 20 });
  });

  it('passes the live sample from `active` instead of creating a new object', () => {
    const seen: PointerSample[] = [];
    source.move.connect((sample) => seen.push(sample));
    fire('pointerdown', { clientX: 110, clientY: 60 });
    fire('pointermove', { clientX: 115, clientY: 62 });
    fire('pointermove', { clientX: 125, clientY: 70 });
    expect(seen[0]).toBe(source.active.get(1));
    expect(seen[1]).toBe(seen[0]);
  });

  it('ignores a pointer that is not held (a hovering mouse)', () => {
    const moves = record(source.move);
    fire('pointermove', { pointerId: 9, pointerType: 'mouse', clientX: 115, clientY: 62 });
    expect(moves).toEqual([]);
    expect(source.active.size).toBe(0);
  });

  it('stays quiet when the position did not change', () => {
    const moves = record(source.move);
    fire('pointerdown', { clientX: 110, clientY: 60 });
    fire('pointermove', { clientX: 110, clientY: 60 });
    fire('pointermove', { clientX: 111, clientY: 60 });
    fire('pointermove', { clientX: 111, clientY: 60 });
    expect(moves).toHaveLength(1);
  });

  it('does not measure the target while a pointer moves', () => {
    fire('pointerdown', { clientX: 110, clientY: 60 });
    const before = measure.mock.calls.length;
    for (let i = 0; i < 20; i++) fire('pointermove', { clientX: 111 + i, clientY: 60 });
    fire('pointerup', { clientX: 140, clientY: 60 });
    expect(measure.mock.calls.length).toBe(before);
  });

  it.each(['resize', 'scroll'])('measures again after a %s', (type) => {
    const moves = record(source.move);
    fire('pointerdown', { clientX: 110, clientY: 60 });
    const before = measure.mock.calls.length;
    corner.left = 90;
    corner.top = 40;
    window.dispatchEvent(new Event(type));
    fire('pointermove', { clientX: 111, clientY: 60 });
    fire('pointermove', { clientX: 112, clientY: 60 });
    expect(measure.mock.calls.length).toBe(before + 1);
    expect(moves.map((sample) => [sample.x, sample.y])).toEqual([
      [21, 20],
      [22, 20],
    ]);
  });

  it('notices scrolling inside any element of the page', () => {
    const scroller = document.createElement('div');
    document.body.appendChild(scroller);
    fire('pointerdown', { clientX: 110, clientY: 60 });
    const before = measure.mock.calls.length;
    scroller.dispatchEvent(new Event('scroll'));
    fire('pointermove', { clientX: 111, clientY: 60 });
    expect(measure.mock.calls.length).toBe(before + 1);
    scroller.remove();
  });
});

describe('PointerSource: up', () => {
  it('reports the release with its final position and forgets the pointer', () => {
    const ups = record(source.up);
    fire('pointerdown', { clientX: 110, clientY: 60 });
    fire('pointerup', { clientX: 130, clientY: 90 });
    expect(ups).toEqual([{ id: 1, x: 30, y: 40, kind: 'touch', cancelled: false }]);
    expect(source.active.size).toBe(0);
  });

  it('ignores a release of a pointer that is not held', () => {
    const ups = record(source.up);
    fire('pointerup', { pointerId: 5 });
    expect(ups).toEqual([]);
  });

  it('ignores movement after the release', () => {
    const moves = record(source.move);
    fire('pointerdown', { clientX: 110, clientY: 60 });
    fire('pointerup', { clientX: 110, clientY: 60 });
    fire('pointermove', { clientX: 130, clientY: 90 });
    expect(moves).toEqual([]);
  });

  it('marks a pointercancel as cancelled and keeps the last known position', () => {
    const ups = record(source.up);
    fire('pointerdown', { clientX: 110, clientY: 60 });
    fire('pointermove', { clientX: 120, clientY: 65 });
    fire('pointercancel', { clientX: 0, clientY: 0 });
    expect(ups).toEqual([{ id: 1, x: 20, y: 15, kind: 'touch', cancelled: true }]);
    expect(source.active.size).toBe(0);
  });

  it('marks a lost capture as cancelled', () => {
    const ups = record(source.up);
    fire('pointerdown', { clientX: 110, clientY: 60 });
    fire('lostpointercapture');
    expect(ups).toEqual([{ id: 1, x: 10, y: 10, kind: 'touch', cancelled: true }]);
  });

  it('reports one release only when the browser adds lostpointercapture after pointerup', () => {
    const ups = record(source.up);
    fire('pointerdown');
    fire('pointerup');
    fire('lostpointercapture');
    expect(ups).toHaveLength(1);
    expect(ups[0]?.cancelled).toBe(false);
  });
});

describe('PointerSource: multi-touch', () => {
  it('tracks every pointer id on its own', () => {
    const moves = record(source.move);
    const ups = record(source.up);
    fire('pointerdown', { pointerId: 1, clientX: 110, clientY: 60 });
    fire('pointerdown', { pointerId: 2, clientX: 200, clientY: 150 });
    expect(source.active.size).toBe(2);

    fire('pointermove', { pointerId: 2, clientX: 210, clientY: 150 });
    fire('pointermove', { pointerId: 1, clientX: 110, clientY: 70 });
    expect(moves.map((sample) => [sample.id, sample.x, sample.y])).toEqual([
      [2, 110, 100],
      [1, 10, 20],
    ]);

    fire('pointerup', { pointerId: 1, clientX: 110, clientY: 70 });
    expect(ups.map((sample) => sample.id)).toEqual([1]);
    expect(Array.from(source.active.keys())).toEqual([2]);
  });
});

describe('PointerSource: cancelAll', () => {
  it('ends every held pointer with a cancelled release', () => {
    const ups = record(source.up);
    fire('pointerdown', { pointerId: 1, clientX: 110, clientY: 60 });
    fire('pointerdown', { pointerId: 2, pointerType: 'pen', clientX: 200, clientY: 150 });
    source.cancelAll();
    expect(ups).toEqual([
      { id: 1, x: 10, y: 10, kind: 'touch', cancelled: true },
      { id: 2, x: 100, y: 100, kind: 'pen', cancelled: true },
    ]);
    expect(source.active.size).toBe(0);
  });

  it('ignores a finger that stays down until it is lifted and put down again', () => {
    const downs = record(source.down);
    const moves = record(source.move);
    const ups = record(source.up);
    fire('pointerdown', { clientX: 110, clientY: 60 });
    source.cancelAll();
    fire('pointermove', { clientX: 120, clientY: 60 });
    fire('pointerup', { clientX: 120, clientY: 60 });
    expect(moves).toEqual([]);
    expect(ups).toHaveLength(1);

    fire('pointerdown', { clientX: 110, clientY: 60 });
    expect(downs).toHaveLength(2);
  });

  it('does nothing when no pointer is held', () => {
    const ups = record(source.up);
    source.cancelAll();
    expect(ups).toEqual([]);
  });

  it('is safe to call again from a listener', () => {
    const ups: number[] = [];
    source.up.connect((sample) => {
      ups.push(sample.id);
      source.cancelAll();
    });
    fire('pointerdown', { pointerId: 1 });
    fire('pointerdown', { pointerId: 2 });
    source.cancelAll();
    expect(ups).toEqual([1, 2]);
  });

  it('runs when the window loses focus', () => {
    const ups = record(source.up);
    fire('pointerdown', { clientX: 110, clientY: 60 });
    window.dispatchEvent(new Event('blur'));
    expect(ups).toEqual([{ id: 1, x: 10, y: 10, kind: 'touch', cancelled: true }]);
  });
});

describe('PointerSource: browser gestures', () => {
  it.each(['contextmenu', 'selectstart', 'dragstart'])('cancels the default of %s', (type) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('turns the touch callout off and restores the old value afterwards', () => {
    const own = document.createElement('div');
    const setProperty = vi.spyOn(own.style, 'setProperty');
    const removeProperty = vi.spyOn(own.style, 'removeProperty');
    const ownSource = new PointerSource(own);
    expect(setProperty).toHaveBeenCalledWith('-webkit-touch-callout', 'none');
    ownSource.destroy();
    expect(removeProperty).toHaveBeenCalledWith('-webkit-touch-callout');
  });
});

describe('PointerSource: listeners', () => {
  it('registers the pointerdown listener as non-passive so it may cancel the default', () => {
    const element = document.createElement('div');
    const add = vi.spyOn(element, 'addEventListener');
    const own = new PointerSource(element);
    const options = new Map(add.mock.calls.map((call) => [call[0], call[2]]));
    for (const type of ['pointerdown', 'contextmenu', 'selectstart', 'dragstart']) {
      expect(options.get(type)).toMatchObject({ passive: false });
    }
    expect(Array.from(options.keys())).toEqual(
      expect.arrayContaining(['pointermove', 'pointerup', 'pointercancel', 'lostpointercapture']),
    );
    own.destroy();
  });

  it('destroy() removes every listener it added', () => {
    const element = document.createElement('div');
    const added: string[] = [];
    const removed: string[] = [];
    const key = (owner: string, args: unknown[]) => {
      const options = args[2] as AddEventListenerOptions | undefined;
      return `${owner}:${String(args[0])}:${options?.capture === true}`;
    };
    const spies = [
      vi.spyOn(element, 'addEventListener').mockImplementation((...args: unknown[]) => {
        added.push(key('element', args));
      }),
      vi.spyOn(element, 'removeEventListener').mockImplementation((...args: unknown[]) => {
        removed.push(key('element', args));
      }),
      vi.spyOn(window, 'addEventListener').mockImplementation((...args: unknown[]) => {
        added.push(key('window', args));
      }),
      vi.spyOn(window, 'removeEventListener').mockImplementation((...args: unknown[]) => {
        removed.push(key('window', args));
      }),
    ];
    const own = new PointerSource(element);
    expect(added.length).toBeGreaterThanOrEqual(10);
    own.destroy();
    expect(removed.sort()).toEqual(added.sort());
    for (const spy of spies) spy.mockRestore();
  });

  it('is silent after destroy()', () => {
    const downs = record(source.down);
    const ups = record(source.up);
    fire('pointerdown', { pointerId: 1 });
    source.destroy();
    expect(source.active.size).toBe(0);
    expect(ups).toEqual([]);

    const event = fire('pointerdown', { pointerId: 2 });
    fire('pointerup', { pointerId: 1 });
    window.dispatchEvent(new Event('blur'));
    expect(downs).toHaveLength(1);
    expect(ups).toEqual([]);
    expect(event.defaultPrevented).toBe(false);
  });

  it('destroy() can be called twice', () => {
    source.destroy();
    expect(() => source.destroy()).not.toThrow();
  });
});
