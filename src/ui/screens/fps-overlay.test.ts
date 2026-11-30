// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LoopStats } from '@/engine/api';
import { mountShell, type Shell } from '@/ui/app';
import {
  createMockServices,
  type MockServices,
} from '../../../tests/e2e/fixtures/ui-gallery/mock-services';
import { createFpsOverlay, FPS_REFRESH_MS, type FpsOverlay, fpsText } from './fps-overlay';

const STRINGS = { readout: '{fps} fps · avg {average} · worst {worst} ms', idle: '– fps' };

describe('frame-rate text', () => {
  it('rounds the loop statistics', () => {
    expect(fpsText(STRINGS, { fps: 59.6, averageFps: 57.2, worstFrameMs: 21.5 })).toBe(
      '60 fps · avg 57 · worst 22 ms',
    );
  });

  it('says so when no frames are drawn', () => {
    expect(fpsText(STRINGS, null)).toBe('– fps');
  });
});

describe('frame-rate readout', () => {
  let mocks: MockServices;
  let shell: Shell;
  let overlay: FpsOverlay;
  let stats: LoopStats | null;

  beforeEach(() => {
    vi.useFakeTimers();
    mocks = createMockServices();
    stats = { fps: 60, averageFps: 59, worstFrameMs: 18 };
    Object.defineProperty(mocks.sessions, 'stats', { get: () => stats });
    shell = mountShell(document.body, mocks);
    overlay = createFpsOverlay(shell.ui);
    document.body.appendChild(overlay.el);
    overlay.setVisible(true);
  });

  afterEach(() => {
    overlay.destroy();
    shell.destroy();
    vi.useRealTimers();
  });

  it('is hidden while the setting is off', () => {
    expect(overlay.el.hidden).toBe(true);
  });

  it('shows the numbers twice a second while the setting is on', () => {
    mocks.settings.set('showFps', true);
    expect(overlay.el.hidden).toBe(false);
    expect(overlay.el.textContent).toBe('60 fps · avg 59 · worst 18 ms');
    stats = { fps: 31, averageFps: 44, worstFrameMs: 40 };
    vi.advanceTimersByTime(FPS_REFRESH_MS);
    expect(overlay.el.textContent).toBe('31 fps · avg 44 · worst 40 ms');
    stats = null;
    vi.advanceTimersByTime(FPS_REFRESH_MS);
    expect(overlay.el.textContent).toBe('– fps');
  });

  it('stops while the game screen is covered', () => {
    mocks.settings.set('showFps', true);
    overlay.setVisible(false);
    expect(overlay.el.hidden).toBe(true);
    stats = { fps: 12, averageFps: 12, worstFrameMs: 90 };
    vi.advanceTimersByTime(FPS_REFRESH_MS * 4);
    expect(overlay.el.textContent).toBe('60 fps · avg 59 · worst 18 ms');
  });

  it('is hidden from screen readers', () => {
    expect(overlay.el.getAttribute('aria-hidden')).toBe('true');
  });
});
