import { describe, expect, it, vi } from 'vitest';
import type { ReadonlySignal } from './api';
import { Signal } from './signal';

/** Silences console.error for a test that makes a listener throw on purpose. */
function muteConsoleError() {
  return vi.spyOn(console, 'error').mockImplementation(() => {});
}

describe('Signal: connect and emit', () => {
  it('delivers the payload to a listener', () => {
    const signal = new Signal<number>();
    const listener = vi.fn();
    signal.connect(listener);
    signal.emit(7);
    signal.emit(9);
    expect(listener.mock.calls).toEqual([[7], [9]]);
  });

  it('calls listeners in the order they were connected', () => {
    const signal = new Signal<string>();
    const calls: string[] = [];
    signal.connect((value) => calls.push(`a:${value}`));
    signal.connect((value) => calls.push(`b:${value}`));
    signal.connect((value) => calls.push(`c:${value}`));
    signal.emit('x');
    expect(calls).toEqual(['a:x', 'b:x', 'c:x']);
  });

  it('emits without a payload when the type is void', () => {
    const signal = new Signal();
    const listener = vi.fn();
    signal.connect(listener);
    signal.emit();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('does nothing when nobody listens', () => {
    const signal = new Signal<number>();
    expect(() => signal.emit(1)).not.toThrow();
    expect(signal.listenerCount).toBe(0);
  });

  it('passes object payloads through without copying them', () => {
    const signal = new Signal<{ x: number }>();
    const payload = { x: 1 };
    let received: { x: number } | null = null;
    signal.connect((value) => {
      received = value;
    });
    signal.emit(payload);
    expect(received).toBe(payload);
  });

  it('can be handed out as a ReadonlySignal', () => {
    const signal = new Signal<number>();
    const readonlyView: ReadonlySignal<number> = signal;
    const listener = vi.fn();
    const off = readonlyView.connect(listener);
    signal.emit(3);
    off();
    signal.emit(4);
    expect(listener.mock.calls).toEqual([[3]]);
  });
});

describe('Signal: unsubscribing', () => {
  it('stops calling a listener after its unsubscribe function ran', () => {
    const signal = new Signal<number>();
    const kept = vi.fn();
    const removed = vi.fn();
    signal.connect(kept);
    const off = signal.connect(removed);
    signal.emit(1);
    off();
    signal.emit(2);
    expect(kept.mock.calls).toEqual([[1], [2]]);
    expect(removed.mock.calls).toEqual([[1]]);
  });

  it('has an idempotent unsubscribe function', () => {
    const signal = new Signal<number>();
    const first = vi.fn();
    const second = vi.fn();
    const offFirst = signal.connect(first);
    signal.connect(second);
    offFirst();
    offFirst();
    offFirst();
    expect(signal.listenerCount).toBe(1);
    signal.emit(1);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('does not let an old unsubscribe function remove a later registration', () => {
    const signal = new Signal<number>();
    const listener = vi.fn();
    const offOld = signal.connect(listener);
    offOld();
    signal.connect(listener);
    offOld();
    signal.emit(5);
    expect(listener.mock.calls).toEqual([[5]]);
    expect(signal.listenerCount).toBe(1);
  });

  it('keeps the remaining listeners in order after one in the middle is removed', () => {
    const signal = new Signal();
    const calls: string[] = [];
    signal.connect(() => calls.push('a'));
    const offB = signal.connect(() => calls.push('b'));
    signal.connect(() => calls.push('c'));
    offB();
    signal.emit();
    expect(calls).toEqual(['a', 'c']);
  });
});

describe('Signal: connecting the same function twice', () => {
  it('registers it once', () => {
    const signal = new Signal<number>();
    const listener = vi.fn();
    signal.connect(listener);
    signal.connect(listener);
    expect(signal.listenerCount).toBe(1);
    signal.emit(1);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('removes that single registration through either unsubscribe function', () => {
    const signal = new Signal<number>();
    const listener = vi.fn();
    const offFirst = signal.connect(listener);
    const offSecond = signal.connect(listener);
    offSecond();
    expect(signal.listenerCount).toBe(0);
    offFirst();
    signal.emit(1);
    expect(listener).not.toHaveBeenCalled();
  });

  it('keeps the original position in the call order', () => {
    const signal = new Signal();
    const calls: string[] = [];
    const a = () => calls.push('a');
    signal.connect(a);
    signal.connect(() => calls.push('b'));
    signal.connect(a);
    signal.emit();
    expect(calls).toEqual(['a', 'b']);
  });

  it('treats two different functions with the same code as two listeners', () => {
    const signal = new Signal();
    let calls = 0;
    signal.connect(() => {
      calls++;
    });
    signal.connect(() => {
      calls++;
    });
    signal.emit();
    expect(signal.listenerCount).toBe(2);
    expect(calls).toBe(2);
  });
});

describe('Signal: once', () => {
  it('calls the listener for one emit only', () => {
    const signal = new Signal<number>();
    const listener = vi.fn();
    signal.once(listener);
    expect(signal.listenerCount).toBe(1);
    signal.emit(1);
    signal.emit(2);
    expect(listener.mock.calls).toEqual([[1]]);
    expect(signal.listenerCount).toBe(0);
  });

  it('can be cancelled before the emit', () => {
    const signal = new Signal<number>();
    const listener = vi.fn();
    const off = signal.once(listener);
    off();
    signal.emit(1);
    expect(listener).not.toHaveBeenCalled();
  });

  it('has an unsubscribe function that is harmless after the listener fired', () => {
    const signal = new Signal<number>();
    const once = vi.fn();
    const other = vi.fn();
    const off = signal.once(once);
    signal.connect(other);
    signal.emit(1);
    off();
    off();
    signal.emit(2);
    expect(once).toHaveBeenCalledTimes(1);
    expect(other).toHaveBeenCalledTimes(2);
    expect(signal.listenerCount).toBe(1);
  });

  it('removes a once-listener even when it throws', () => {
    const errors = muteConsoleError();
    const signal = new Signal();
    const listener = vi.fn(() => {
      throw new Error('boom');
    });
    signal.once(listener);
    signal.emit();
    signal.emit();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(errors).toHaveBeenCalledTimes(1);
    expect(signal.listenerCount).toBe(0);
  });

  it('calls a once-listener only once when it emits the same signal again', () => {
    const signal = new Signal<number>();
    const seen: number[] = [];
    signal.once((value) => {
      seen.push(value);
      if (value === 1) signal.emit(2);
    });
    signal.emit(1);
    expect(seen).toEqual([1]);
  });

  it('lets a once-listener register itself again for the next emit', () => {
    const signal = new Signal<number>();
    const seen: number[] = [];
    const listener = (value: number): void => {
      seen.push(value);
      if (value < 3) signal.once(listener);
    };
    signal.once(listener);
    signal.emit(1);
    signal.emit(2);
    signal.emit(3);
    signal.emit(4);
    expect(seen).toEqual([1, 2, 3]);
    expect(signal.listenerCount).toBe(0);
  });

  it('becomes permanent when the same function is connected with connect()', () => {
    const signal = new Signal<number>();
    const listener = vi.fn();
    signal.once(listener);
    signal.connect(listener);
    signal.emit(1);
    signal.emit(2);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(signal.listenerCount).toBe(1);
  });

  it('does not turn a permanent listener into a one-off', () => {
    const signal = new Signal<number>();
    const listener = vi.fn();
    signal.connect(listener);
    signal.once(listener);
    signal.emit(1);
    signal.emit(2);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe('Signal: changes made while emitting', () => {
  it('does not call a listener that was connected during the emit', () => {
    const signal = new Signal<number>();
    const late = vi.fn();
    signal.connect(() => {
      signal.connect(late);
    });
    signal.emit(1);
    expect(late).not.toHaveBeenCalled();
    signal.emit(2);
    expect(late.mock.calls).toEqual([[2]]);
  });

  it('skips a listener that an earlier listener removed during the emit', () => {
    const signal = new Signal();
    const victim = vi.fn();
    let offVictim = (): void => {};
    signal.connect(() => offVictim());
    offVictim = signal.connect(victim);
    const last = vi.fn();
    signal.connect(last);
    signal.emit();
    expect(victim).not.toHaveBeenCalled();
    expect(last).toHaveBeenCalledTimes(1);
    expect(signal.listenerCount).toBe(2);
  });

  it('lets a listener remove itself without skipping the next one', () => {
    const signal = new Signal();
    const calls: string[] = [];
    const offA = signal.connect(() => {
      calls.push('a');
      offA();
    });
    signal.connect(() => calls.push('b'));
    signal.connect(() => calls.push('c'));
    signal.emit();
    signal.emit();
    expect(calls).toEqual(['a', 'b', 'c', 'b', 'c']);
  });

  it('lets a listener remove one that already ran without disturbing the rest', () => {
    const signal = new Signal();
    const calls: string[] = [];
    const offA = signal.connect(() => calls.push('a'));
    signal.connect(() => {
      calls.push('b');
      offA();
    });
    signal.connect(() => calls.push('c'));
    signal.emit();
    signal.emit();
    expect(calls).toEqual(['a', 'b', 'c', 'b', 'c']);
  });

  it('does not call a listener that was removed and connected again during the emit', () => {
    const signal = new Signal<number>();
    const moved = vi.fn();
    let offMoved = (): void => {};
    signal.connect(() => {
      offMoved();
      offMoved = signal.connect(moved);
    });
    offMoved = signal.connect(moved);
    signal.emit(1);
    expect(moved).not.toHaveBeenCalled();
    expect(signal.listenerCount).toBe(2);
    signal.emit(2);
    // It was connected again by the first emit, then moved once more by the second.
    expect(moved).not.toHaveBeenCalled();
    offMoved();
    expect(signal.listenerCount).toBe(1);
  });

  it('stops calling the remaining listeners when clear() runs during the emit', () => {
    const signal = new Signal();
    const after = vi.fn();
    signal.connect(() => signal.clear());
    signal.connect(after);
    signal.emit();
    expect(after).not.toHaveBeenCalled();
    expect(signal.listenerCount).toBe(0);
    signal.emit();
    expect(after).not.toHaveBeenCalled();
  });

  it('accepts new listeners after clear() ran during an emit', () => {
    const signal = new Signal<number>();
    const fresh = vi.fn();
    signal.connect(() => {
      signal.clear();
      signal.connect(fresh);
    });
    signal.emit(1);
    expect(fresh).not.toHaveBeenCalled();
    expect(signal.listenerCount).toBe(1);
    signal.emit(2);
    expect(fresh.mock.calls).toEqual([[2]]);
  });

  it('keeps listenerCount correct while listeners come and go during an emit', () => {
    const signal = new Signal();
    const counts: number[] = [];
    const offA = signal.connect(() => {
      offA();
      counts.push(signal.listenerCount);
      signal.connect(() => {});
      counts.push(signal.listenerCount);
    });
    signal.connect(() => {});
    signal.emit();
    expect(counts).toEqual([1, 2]);
    expect(signal.listenerCount).toBe(2);
  });

  it('handles a listener that emits the same signal again', () => {
    const signal = new Signal<number>();
    const calls: string[] = [];
    signal.connect((value) => {
      calls.push(`a${value}`);
      if (value === 1) signal.emit(2);
    });
    signal.connect((value) => calls.push(`b${value}`));
    signal.emit(1);
    expect(calls).toEqual(['a1', 'a2', 'b2', 'b1']);
  });

  it('gives a nested emit the listeners that were connected before it started', () => {
    const signal = new Signal<number>();
    const added = vi.fn();
    signal.connect((value) => {
      if (value !== 1) return;
      signal.connect(added);
      signal.emit(2);
    });
    signal.emit(1);
    // Called by the nested emit (it was connected by then), not by the outer one.
    expect(added.mock.calls).toEqual([[2]]);
  });

  it('skips a removed listener in the outer emit after a nested emit finished', () => {
    const signal = new Signal<number>();
    const victim = vi.fn();
    let offVictim = (): void => {};
    signal.connect((value) => {
      if (value !== 1) return;
      offVictim();
      signal.emit(2);
    });
    offVictim = signal.connect(victim);
    const last = vi.fn();
    signal.connect(last);
    signal.emit(1);
    expect(victim).not.toHaveBeenCalled();
    expect(last.mock.calls).toEqual([[2], [1]]);
    signal.emit(3);
    expect(victim).not.toHaveBeenCalled();
    expect(last).toHaveBeenCalledTimes(3);
    expect(signal.listenerCount).toBe(2);
  });

  it('works normally again after many removals during emits', () => {
    const signal = new Signal<number>();
    const survivors = vi.fn();
    for (let i = 0; i < 20; i++) {
      const off = signal.connect(() => off());
    }
    signal.connect(survivors);
    signal.emit(1);
    expect(signal.listenerCount).toBe(1);
    signal.emit(2);
    expect(survivors.mock.calls).toEqual([[1], [2]]);
  });
});

describe('Signal: listeners that throw', () => {
  it('still calls the other listeners and reports the error', () => {
    const errors = muteConsoleError();
    const signal = new Signal<number>();
    const failure = new Error('listener failed');
    const before = vi.fn();
    const after = vi.fn();
    signal.connect(before);
    signal.connect(() => {
      throw failure;
    });
    signal.connect(after);

    expect(() => signal.emit(1)).not.toThrow();
    expect(before).toHaveBeenCalledTimes(1);
    expect(after).toHaveBeenCalledTimes(1);
    expect(errors).toHaveBeenCalledTimes(1);
    expect(errors.mock.calls[0]).toContain(failure);
  });

  it('keeps a throwing listener connected', () => {
    muteConsoleError();
    const signal = new Signal();
    const listener = vi.fn(() => {
      throw new Error('again');
    });
    signal.connect(listener);
    signal.emit();
    signal.emit();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(signal.listenerCount).toBe(1);
  });

  it('tidies up removed listeners even when another listener threw', () => {
    muteConsoleError();
    const signal = new Signal();
    const off = signal.connect(() => {
      off();
      throw new Error('bye');
    });
    const steady = vi.fn();
    signal.connect(steady);
    signal.emit();
    signal.emit();
    expect(steady).toHaveBeenCalledTimes(2);
    expect(signal.listenerCount).toBe(1);
  });
});

describe('Signal: clear and listenerCount', () => {
  it('counts connected listeners', () => {
    const signal = new Signal();
    expect(signal.listenerCount).toBe(0);
    const offA = signal.connect(() => {});
    signal.once(() => {});
    expect(signal.listenerCount).toBe(2);
    offA();
    expect(signal.listenerCount).toBe(1);
    signal.emit();
    expect(signal.listenerCount).toBe(0);
  });

  it('removes every listener with clear()', () => {
    const signal = new Signal<number>();
    const a = vi.fn();
    const b = vi.fn();
    const offA = signal.connect(a);
    signal.once(b);
    signal.clear();
    expect(signal.listenerCount).toBe(0);
    signal.emit(1);
    expect(a).not.toHaveBeenCalled();
    expect(b).not.toHaveBeenCalled();
    // An unsubscribe function from before the clear must stay harmless.
    offA();
    expect(signal.listenerCount).toBe(0);
  });

  it('can be used again after clear()', () => {
    const signal = new Signal<number>();
    const old = vi.fn();
    signal.connect(old);
    signal.clear();
    const fresh = vi.fn();
    signal.connect(old);
    signal.connect(fresh);
    signal.emit(4);
    expect(old.mock.calls).toEqual([[4]]);
    expect(fresh.mock.calls).toEqual([[4]]);
  });
});
