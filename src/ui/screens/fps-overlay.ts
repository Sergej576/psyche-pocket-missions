/**
 * The frame-rate readout: a tiny line at the bottom left of the game, shown while
 * the "Show frame rate" setting is on. It reads the loop statistics twice a second:
 * the current frame rate, the average since the loop started and the slowest frame
 * of the last second (the numbers the performance requirement SNFR-04 is measured with).
 *
 * It is a diagnostic aid, so it is hidden from screen readers (its text changes
 * twice a second and would only be noise).
 */

import type { FpsStrings } from '@/content/ui/session';
import type { LoopStats } from '@/engine/api';
import { h, setText } from '@/ui/dom';
import { fill } from '@/ui/kit';
import type { UiContext } from '@/ui/screen';

/** The readout is refreshed this often, in ms. */
export const FPS_REFRESH_MS = 500;

/** The text of the readout: "60 fps · avg 59 · worst 21 ms", or the idle text without a loop. */
export function fpsText(strings: FpsStrings, stats: LoopStats | null): string {
  if (stats === null) return strings.idle;
  return fill(strings.readout, {
    fps: Math.round(stats.fps),
    average: Math.round(stats.averageFps),
    worst: Math.round(stats.worstFrameMs),
  });
}

export interface FpsOverlay {
  readonly el: HTMLElement;
  /** The game screen became visible (true) or was covered (false). */
  setVisible(visible: boolean): void;
  destroy(): void;
}

/** Builds the readout. It shows itself whenever the setting is on and the screen is visible. */
export function createFpsOverlay(ui: UiContext): FpsOverlay {
  const { services } = ui;
  const strings = services.content.ui.session.fps;
  const text = h('span');
  const el = h('p', { class: 'pm-fps', aria: { hidden: true } }, text);
  let visible = false;
  let timer = 0;

  const refresh = (): void => {
    setText(text, fpsText(strings, services.sessions.stats));
  };

  const sync = (): void => {
    const wanted = visible && services.settings.values.showFps;
    el.hidden = !wanted;
    if (wanted && timer === 0) {
      refresh();
      timer = window.setInterval(refresh, FPS_REFRESH_MS);
    } else if (!wanted && timer !== 0) {
      window.clearInterval(timer);
      timer = 0;
    }
  };

  const stopListening = services.settings.changed.connect(({ key }) => {
    if (key === 'showFps') sync();
  });
  sync();

  return {
    el,
    setVisible(next: boolean): void {
      visible = next;
      sync();
    },
    destroy(): void {
      stopListening();
      visible = false;
      sync();
    },
  };
}
