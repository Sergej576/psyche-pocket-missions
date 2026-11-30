/**
 * Soft edges for scrolling areas.
 *
 * When a screen's content does not fit, its middle part scrolls and the content
 * is cut off at the edge. fadeScrollEdges() makes that cut a short fade, on the
 * side(s) where there is more to see, so that it reads as "this continues" and
 * not as a mistake. Nothing is faded while everything fits.
 *
 * It only maintains the attribute data-more="up" | "down" | "both" on the area;
 * the fade itself is a mask in styles/base.css (.pm-scroll[data-more]).
 */

import type { Unsubscribe } from '@/engine/api';
import { setAttr } from '@/ui/dom';

/** Scroll positions are fractions on some screens: closer than this counts as "at the edge". */
const EDGE_TOLERANCE_PX = 1;

/**
 * Starts fading the edges of a scrolling area (an element with the class
 * "pm-scroll"). Call it once the area's content has been built.
 *
 * @returns A function that stops it. Call it in the screen's destroy().
 */
export function fadeScrollEdges(area: HTMLElement): Unsubscribe {
  const check = (): void => {
    const hidden = area.scrollHeight - area.clientHeight;
    const up = area.scrollTop > EDGE_TOLERANCE_PX;
    const down = area.scrollTop < hidden - EDGE_TOLERANCE_PX;
    setAttr(area, 'data-more', up && down ? 'both' : up ? 'up' : down ? 'down' : null);
  };

  area.addEventListener('scroll', check, { passive: true });
  window.addEventListener('resize', check);
  // Content can change height without the window changing: fonts arrive, text
  // wraps differently, a setting makes everything larger.
  let watcher: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    watcher = new ResizeObserver(check);
    watcher.observe(area);
    for (let i = 0; i < area.children.length; i++) watcher.observe(area.children[i] as Element);
  }
  check();

  return () => {
    area.removeEventListener('scroll', check);
    window.removeEventListener('resize', check);
    watcher?.disconnect();
    area.removeAttribute('data-more');
  };
}
