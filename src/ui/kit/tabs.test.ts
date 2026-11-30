// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { h } from '@/ui/dom';
import { type Tabs, tabs } from './tabs';
import { pressKey, setUpKit } from './testing';

type TabId = 'spacecraft' | 'log' | 'about';

describe('tabs', () => {
  let onSelect: ReturnType<typeof vi.fn<(id: TabId) => void>>;
  let taps: number[];
  let row: Tabs<TabId>;
  let buttons: HTMLButtonElement[];

  beforeEach(() => {
    taps = setUpKit().taps;
    onSelect = vi.fn<(id: TabId) => void>();
    row = tabs<TabId>({
      label: 'Sections',
      selected: 'spacecraft',
      onSelect,
      tabs: [
        { id: 'spacecraft', label: 'Spacecraft' },
        { id: 'log', label: 'Log' },
        { id: 'about', label: 'About' },
      ],
    });
    document.body.replaceChildren(row.el);
    buttons = Array.from(row.el.querySelectorAll('button'));
  });

  const selectedFlags = (): (string | null)[] =>
    buttons.map((button) => button.getAttribute('aria-selected'));
  const tabStops = (): number[] => buttons.map((button) => button.tabIndex);

  it('is a labelled tab list with one selected tab', () => {
    expect(row.el.getAttribute('role')).toBe('tablist');
    expect(row.el.getAttribute('aria-label')).toBe('Sections');
    expect(buttons.map((button) => button.getAttribute('role'))).toEqual(['tab', 'tab', 'tab']);
    expect(selectedFlags()).toEqual(['true', 'false', 'false']);
  });

  it('makes only the selected tab a Tab stop (roving tabindex)', () => {
    expect(tabStops()).toEqual([0, -1, -1]);
    row.select('about');
    expect(tabStops()).toEqual([-1, -1, 0]);
  });

  it('moves with the arrow keys, wrapping at both ends, and follows with the focus', () => {
    pressKey(buttons[0] as HTMLButtonElement, 'ArrowRight');
    expect(row.selected).toBe('log');
    expect(document.activeElement).toBe(buttons[1]);

    pressKey(buttons[1] as HTMLButtonElement, 'ArrowLeft');
    pressKey(buttons[0] as HTMLButtonElement, 'ArrowLeft');
    expect(row.selected).toBe('about');
    expect(document.activeElement).toBe(buttons[2]);

    pressKey(buttons[2] as HTMLButtonElement, 'ArrowRight');
    expect(row.selected).toBe('spacecraft');
    expect(onSelect.mock.calls.map((call) => call[0])).toEqual([
      'log',
      'spacecraft',
      'about',
      'spacecraft',
    ]);
  });

  it('jumps to the first and last tab with Home and End', () => {
    pressKey(buttons[0] as HTMLButtonElement, 'End');
    expect(row.selected).toBe('about');
    pressKey(buttons[2] as HTMLButtonElement, 'Home');
    expect(row.selected).toBe('spacecraft');
  });

  it('keeps the page from scrolling on the keys it handles, and leaves other keys alone', () => {
    expect(pressKey(buttons[0] as HTMLButtonElement, 'ArrowRight').defaultPrevented).toBe(true);
    expect(pressKey(buttons[1] as HTMLButtonElement, 'ArrowDown').defaultPrevented).toBe(false);
    expect(row.selected).toBe('log');
  });

  it('selects on click, with a tap sound, and tells the screen once', () => {
    (buttons[2] as HTMLButtonElement).click();
    expect(row.selected).toBe('about');
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(taps).toHaveLength(1);

    // Clicking the tab that is already selected changes nothing.
    (buttons[2] as HTMLButtonElement).click();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(taps).toHaveLength(1);
  });

  it('select() from code does not call onSelect and does not move the focus', () => {
    (buttons[0] as HTMLButtonElement).focus();
    row.select('log');
    expect(selectedFlags()).toEqual(['false', 'true', 'false']);
    expect(onSelect).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(buttons[0]);
  });

  it('connects panels to their tabs and shows only the selected one', () => {
    const spacecraft = h('div');
    const log = h('div');
    row.attachPanel('spacecraft', spacecraft);
    row.attachPanel('log', log);

    expect(spacecraft.getAttribute('role')).toBe('tabpanel');
    expect(spacecraft.getAttribute('aria-labelledby')).toBe((buttons[0] as HTMLButtonElement).id);
    expect((buttons[0] as HTMLButtonElement).getAttribute('aria-controls')).toBe(spacecraft.id);
    expect(spacecraft.hidden).toBe(false);
    expect(log.hidden).toBe(true);

    pressKey(buttons[0] as HTMLButtonElement, 'ArrowRight');
    expect(spacecraft.hidden).toBe(true);
    expect(log.hidden).toBe(false);
  });
});
