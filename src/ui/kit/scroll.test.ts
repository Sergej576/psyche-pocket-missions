// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { h } from '@/ui/dom';
import { fadeScrollEdges } from './scroll';

/** A scrolling area with made-up sizes (the test DOM does not lay anything out). */
function areaOf(scrollHeight: number, clientHeight: number): HTMLElement {
  const area = h('div', { class: 'pm-scroll' }, h('div'));
  Object.defineProperty(area, 'scrollHeight', { configurable: true, get: () => scrollHeight });
  Object.defineProperty(area, 'clientHeight', { configurable: true, get: () => clientHeight });
  document.body.replaceChildren(area);
  return area;
}

function scrollTo(area: HTMLElement, top: number): void {
  area.scrollTop = top;
  area.dispatchEvent(new Event('scroll'));
}

describe('fadeScrollEdges', () => {
  it('marks nothing while everything fits', () => {
    const area = areaOf(400, 400);
    fadeScrollEdges(area);
    expect(area.hasAttribute('data-more')).toBe(false);
  });

  it('marks the side(s) where more content waits', () => {
    const area = areaOf(1000, 400);
    fadeScrollEdges(area);
    expect(area.getAttribute('data-more')).toBe('down');
    scrollTo(area, 300);
    expect(area.getAttribute('data-more')).toBe('both');
    scrollTo(area, 600);
    expect(area.getAttribute('data-more')).toBe('up');
  });

  it('treats a position within a pixel of the edge as the edge', () => {
    const area = areaOf(1000, 400);
    fadeScrollEdges(area);
    scrollTo(area, 0.5);
    expect(area.getAttribute('data-more')).toBe('down');
    scrollTo(area, 599.5);
    expect(area.getAttribute('data-more')).toBe('up');
  });

  it('checks again when the window is resized', () => {
    let room = 400;
    const area = h('div', { class: 'pm-scroll' });
    Object.defineProperty(area, 'scrollHeight', { configurable: true, get: () => 600 });
    Object.defineProperty(area, 'clientHeight', { configurable: true, get: () => room });
    fadeScrollEdges(area);
    expect(area.getAttribute('data-more')).toBe('down');
    room = 600;
    window.dispatchEvent(new Event('resize'));
    expect(area.hasAttribute('data-more')).toBe(false);
  });

  it('stops and cleans up', () => {
    const area = areaOf(1000, 400);
    const stop = fadeScrollEdges(area);
    stop();
    expect(area.hasAttribute('data-more')).toBe(false);
    scrollTo(area, 300);
    expect(area.hasAttribute('data-more')).toBe(false);
  });
});
