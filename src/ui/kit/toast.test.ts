// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MOTION } from './motion';
import { setUpKit } from './testing';
import { createToastLane, type ToastLane } from './toast';

describe('toast lane', () => {
  let lane: ToastLane;
  let announce: ReturnType<typeof vi.fn<(text: string, urgency: 'polite' | 'assertive') => void>>;

  beforeEach(() => {
    vi.useFakeTimers();
    setUpKit();
    announce = vi.fn<(text: string, urgency: 'polite' | 'assertive') => void>();
    // Reduced motion: a toast that leaves is removed at once.
    lane = createToastLane({ reducedMotion: () => true, announce });
    document.body.replaceChildren(lane.el);
  });

  afterEach(() => {
    lane.destroy();
    vi.useRealTimers();
  });

  const texts = (): string[] =>
    Array.from(lane.el.querySelectorAll('.pm-toast__text')).map(
      // Without the word that only screen readers get.
      (element) => element.lastChild?.textContent ?? '',
    );

  it('shows a toast with the icon and screen-reader word of its tone', () => {
    lane.show({ text: 'Xenon is running low.', tone: 'warn' });
    const toast = lane.el.querySelector('.pm-toast') as HTMLElement;
    expect(toast.classList.contains('pm-toast--warn')).toBe(true);
    expect(toast.querySelector('svg')).not.toBeNull();
    expect(toast.querySelector('.pm-sr-only')?.textContent).toBe('Warn: ');
    expect(texts()).toEqual(['Xenon is running low.']);
  });

  it('announces every toast, urgent tones assertively', () => {
    lane.show({ text: 'Halfway there.', tone: 'good' });
    lane.show({ text: 'Power is critically low.', tone: 'bad' });
    expect(announce.mock.calls).toEqual([
      ['Good: Halfway there.', 'polite'],
      ['Bad: Power is critically low.', 'assertive'],
    ]);
  });

  it('is its own live region when the app gives it no announcer', () => {
    const alone = createToastLane();
    expect(alone.el.getAttribute('aria-live')).toBe('polite');
    expect(lane.el.hasAttribute('aria-live')).toBe(false);
    alone.destroy();
  });

  it('removes a toast by itself after its time', () => {
    lane.show({ text: 'One' });
    vi.advanceTimersByTime(3999);
    expect(texts()).toEqual(['One']);
    vi.advanceTimersByTime(1);
    expect(texts()).toEqual([]);
  });

  it('keeps warnings and toasts with an action on screen for longer', () => {
    lane.show({ text: 'Info' });
    lane.show({ text: 'Warning', tone: 'warn' });
    vi.advanceTimersByTime(4000);
    expect(texts()).toEqual(['Warning']);
    vi.advanceTimersByTime(2000);
    expect(texts()).toEqual([]);

    lane.show({ text: 'Fact', action: { label: 'Read', onPress: () => undefined } });
    vi.advanceTimersByTime(7999);
    expect(texts()).toEqual(['Fact']);
    vi.advanceTimersByTime(1);
    expect(texts()).toEqual([]);
  });

  it('shows two at once and queues the rest in order', () => {
    lane.show({ text: 'One' });
    lane.show({ text: 'Two' });
    lane.show({ text: 'Three' });
    lane.show({ text: 'Four' });
    expect(texts()).toEqual(['One', 'Two']);
    // Queued toasts are only announced when they appear.
    expect(announce).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(4000);
    expect(texts()).toEqual(['Three', 'Four']);
    expect(announce).toHaveBeenCalledTimes(4);
    vi.advanceTimersByTime(4000);
    expect(texts()).toEqual([]);
  });

  it('drops the oldest waiting toast when the queue is full', () => {
    const small = createToastLane({ maxVisible: 1, maxWaiting: 2, reducedMotion: () => true });
    document.body.appendChild(small.el);
    for (const text of ['A', 'B', 'C', 'D']) small.show({ text });
    const shown = (): string[] =>
      Array.from(small.el.querySelectorAll('.pm-toast__text')).map(
        (element) => element.lastChild?.textContent ?? '',
      );
    expect(shown()).toEqual(['A']);
    vi.advanceTimersByTime(4000);
    // "B" was pushed out of the queue by "D".
    expect(shown()).toEqual(['C']);
    vi.advanceTimersByTime(4000);
    expect(shown()).toEqual(['D']);
    small.destroy();
  });

  it('does not show the same message twice, but lets it start its time over', () => {
    lane.show({ text: 'Xenon is running low.', tone: 'warn' });
    vi.advanceTimersByTime(5000);
    lane.show({ text: 'Xenon is running low.', tone: 'warn' });
    expect(texts()).toEqual(['Xenon is running low.']);
    expect(announce).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5000);
    expect(texts()).toEqual(['Xenon is running low.']);
    vi.advanceTimersByTime(1000);
    expect(texts()).toEqual([]);
  });

  it('does not queue a message that is already waiting', () => {
    lane.show({ text: 'One' });
    lane.show({ text: 'Two' });
    lane.show({ text: 'Three' });
    lane.show({ text: 'Three' });
    vi.advanceTimersByTime(4000);
    expect(texts()).toEqual(['Three']);
  });

  it('runs the action, closes the toast and lets the next one in', () => {
    const onPress = vi.fn();
    lane.show({ text: 'Fact', action: { label: 'Read', onPress } });
    lane.show({ text: 'Two' });
    lane.show({ text: 'Three' });
    const action = lane.el.querySelector('.pm-toast__action') as HTMLButtonElement;
    expect(action.textContent).toBe('Read');
    action.click();
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(texts()).toEqual(['Two', 'Three']);
  });

  it('waits while the player points at a toast or has the focus in it', () => {
    lane.show({ text: 'One' });
    const toast = lane.el.querySelector('.pm-toast') as HTMLElement;
    toast.dispatchEvent(new Event('pointerenter'));
    vi.advanceTimersByTime(60000);
    expect(texts()).toEqual(['One']);
    toast.dispatchEvent(new Event('pointerleave'));
    vi.advanceTimersByTime(4000);
    expect(texts()).toEqual([]);
  });

  it('fades a leaving toast out before removing it when motion is allowed', () => {
    const animated = createToastLane({ maxVisible: 1 });
    document.body.appendChild(animated.el);
    animated.show({ text: 'One' });
    animated.show({ text: 'Two' });
    vi.advanceTimersByTime(4000);
    const leaving = animated.el.querySelector('.pm-toast') as HTMLElement;
    expect(leaving.classList.contains('is-leaving')).toBe(true);
    // Its place stays taken until it is gone, so two toasts never overlap.
    expect(animated.el.querySelectorAll('.pm-toast')).toHaveLength(1);
    vi.advanceTimersByTime(MOTION.leave);
    expect(animated.el.querySelector('.pm-toast__text')?.lastChild?.textContent).toBe('Two');
    animated.destroy();
  });

  it('clear() removes shown and waiting toasts and stops their timers', () => {
    lane.show({ text: 'One' });
    lane.show({ text: 'Two' });
    lane.show({ text: 'Three' });
    lane.clear();
    expect(texts()).toEqual([]);
    vi.advanceTimersByTime(60000);
    expect(texts()).toEqual([]);
  });
});
