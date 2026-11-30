// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { classes, clear, h, setAttr, setText, svg } from './dom';

describe('classes', () => {
  it('joins strings, lists and flag objects and skips everything falsy', () => {
    expect(classes('a', false, null, undefined, ['b', ['c', false]], { d: true, e: false })).toBe(
      'a b c d',
    );
  });

  it('returns an empty string when nothing is left', () => {
    expect(classes(false, null, { a: false })).toBe('');
  });
});

describe('h', () => {
  it('creates the element with class, id and role', () => {
    const element = h('div', { class: ['pm-a', { 'pm-b': true }], id: 'x', role: 'note' });
    expect(element.tagName).toBe('DIV');
    expect(element.className).toBe('pm-a pm-b');
    expect(element.id).toBe('x');
    expect(element.getAttribute('role')).toBe('note');
  });

  it('writes attributes, skipping false, null and undefined', () => {
    const element = h('button', {
      attrs: { type: 'button', tabindex: -1, hidden: true, disabled: false, title: undefined },
    });
    expect(element.getAttribute('type')).toBe('button');
    expect(element.getAttribute('tabindex')).toBe('-1');
    expect(element.getAttribute('hidden')).toBe('');
    expect(element.hasAttribute('disabled')).toBe(false);
    expect(element.hasAttribute('title')).toBe(false);
  });

  it('writes aria booleans as words, because ARIA needs "false" spelled out', () => {
    const element = h('div', {
      aria: { expanded: false, modal: true, label: 'Pause', live: null },
    });
    expect(element.getAttribute('aria-expanded')).toBe('false');
    expect(element.getAttribute('aria-modal')).toBe('true');
    expect(element.getAttribute('aria-label')).toBe('Pause');
    expect(element.hasAttribute('aria-live')).toBe(false);
  });

  it('writes data attributes and style variables', () => {
    const element = h('div', {
      data: { game: 'laser-link', on: true },
      style: { '--fill': '40%' },
    });
    expect(element.getAttribute('data-game')).toBe('laser-link');
    expect(element.getAttribute('data-on')).toBe('');
    expect(element.style.getPropertyValue('--fill')).toBe('40%');
  });

  it('adds event listeners', () => {
    const onClick = vi.fn();
    const element = h('button', { on: { click: onClick } });
    element.click();
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('appends text and nodes in order, flattening lists and skipping falsy children', () => {
    const inner = h('em', null, 'two');
    const element = h('p', null, 'one ', [inner, [' three ', 4]], false, null, undefined);
    expect(element.textContent).toBe('one two three 4');
    expect(element.children).toHaveLength(1);
  });

  it('never treats text as markup', () => {
    const element = h('p', null, '<img src=x onerror=alert(1)>');
    expect(element.children).toHaveLength(0);
    expect(element.textContent).toBe('<img src=x onerror=alert(1)>');
  });
});

describe('svg', () => {
  it('creates elements in the SVG namespace with their attributes', () => {
    const circle = svg('circle', { cx: 16, cy: 12, r: 10 });
    const drawing = svg('svg', { viewBox: '0 0 32 32', 'aria-hidden': true }, circle);
    expect(drawing.namespaceURI).toBe('http://www.w3.org/2000/svg');
    expect(drawing.getAttribute('viewBox')).toBe('0 0 32 32');
    expect(drawing.getAttribute('aria-hidden')).toBe('true');
    expect(drawing.firstChild).toBe(circle);
    expect(circle.getAttribute('r')).toBe('10');
  });
});

describe('clear', () => {
  it('removes all children', () => {
    const element = h('div', null, h('span'), 'text');
    clear(element);
    expect(element.childNodes).toHaveLength(0);
  });
});

describe('setText', () => {
  it('writes new text and reports that it did', () => {
    const element = h('span', null, 'a');
    expect(setText(element, 'b')).toBe(true);
    expect(element.textContent).toBe('b');
  });

  it('does not touch the DOM when the text is unchanged', () => {
    const element = h('span');
    setText(element, '42');
    const child = element.firstChild;
    expect(setText(element, '42')).toBe(false);
    // The very same text node is still there: nothing was rewritten.
    expect(element.firstChild).toBe(child);
  });

  it('recognises text that was already in the element before the first call', () => {
    const element = h('span', null, 'same');
    const child = element.firstChild;
    expect(setText(element, 'same')).toBe(false);
    expect(element.firstChild).toBe(child);
  });
});

describe('setAttr', () => {
  it('sets, keeps and removes an attribute, reporting real changes only', () => {
    const element = h('div');
    expect(setAttr(element, 'data-level', 'low')).toBe(true);
    expect(setAttr(element, 'data-level', 'low')).toBe(false);
    expect(element.getAttribute('data-level')).toBe('low');
    expect(setAttr(element, 'data-level', null)).toBe(true);
    expect(element.hasAttribute('data-level')).toBe(false);
    expect(setAttr(element, 'data-level', null)).toBe(false);
  });
});
