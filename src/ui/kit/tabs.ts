/**
 * Tabs: a row of tab buttons that switch between panels of one screen.
 *
 * Keyboard behaviour follows the standard tab pattern: Tab moves into the row and
 * out of it again ("roving tabindex": only the selected tab is a Tab stop), the
 * left and right arrow keys, Home and End move between tabs, and the panel of the
 * focused tab is shown straight away.
 */

import { h } from '@/ui/dom';
import { playTap } from './context';
import { type IconName, icon } from './icons';
import { uniqueId } from './text';

export interface TabDef<T extends string> {
  id: T;
  label: string;
  icon?: IconName;
}

export interface TabsOptions<T extends string> {
  /** Name of the tab row for screen readers, e.g. "Library sections". */
  label: string;
  tabs: readonly TabDef<T>[];
  /** The tab selected at the start. */
  selected: T;
  /** Called when the player picks another tab. */
  onSelect?: (id: T) => void;
  className?: string;
}

export interface Tabs<T extends string> {
  /** The tab row (role="tablist"). */
  readonly el: HTMLElement;
  readonly selected: T;
  /** Shows a tab from code. Does not call onSelect and does not move the focus. */
  select(id: T): void;
  /**
   * Connects a panel to its tab: gives it the tabpanel role and the tab's name,
   * and from then on shows it only while that tab is selected.
   */
  attachPanel(id: T, panel: HTMLElement): void;
}

/** Creates a row of tabs. */
export function tabs<T extends string>(options: TabsOptions<T>): Tabs<T> {
  const defs = options.tabs;
  const groupId = uniqueId('pm-tabs');
  const panels = new Map<T, HTMLElement>();
  let current = options.selected;

  const tabId = (id: T): string => `${groupId}-tab-${id}`;
  const panelId = (id: T): string => `${groupId}-panel-${id}`;

  const buttons = defs.map((def) =>
    h(
      'button',
      {
        class: 'pm-tab',
        id: tabId(def.id),
        role: 'tab',
        attrs: { type: 'button' },
      },
      def.icon ? icon(def.icon, 20) : null,
      h('span', { class: 'pm-tab__label' }, def.label),
    ),
  );

  const show = (id: T): void => {
    current = id;
    for (let i = 0; i < buttons.length; i++) {
      const button = buttons[i] as HTMLButtonElement;
      const selected = (defs[i] as TabDef<T>).id === id;
      button.setAttribute('aria-selected', selected ? 'true' : 'false');
      button.tabIndex = selected ? 0 : -1;
      button.classList.toggle('is-selected', selected);
    }
    panels.forEach((panel, panelKey) => {
      panel.hidden = panelKey !== id;
    });
  };

  const pick = (index: number, moveFocus: boolean): void => {
    const def = defs[index];
    const button = buttons[index];
    if (def === undefined || button === undefined) return;
    if (moveFocus) button.focus();
    if (def.id === current) return;
    show(def.id);
    playTap();
    options.onSelect?.(def.id);
  };

  const el = h(
    'div',
    {
      class: ['pm-tabs', options.className],
      role: 'tablist',
      aria: { label: options.label },
      on: {
        click: (event) => {
          const target = (event.target as Element).closest('.pm-tab');
          const index = buttons.indexOf(target as HTMLButtonElement);
          if (index !== -1) pick(index, false);
        },
        keydown: (event) => {
          const count = buttons.length;
          const index = defs.findIndex((def) => def.id === current);
          let next = -1;
          if (event.key === 'ArrowRight') next = (index + 1) % count;
          else if (event.key === 'ArrowLeft') next = (index - 1 + count) % count;
          else if (event.key === 'Home') next = 0;
          else if (event.key === 'End') next = count - 1;
          if (next === -1) return;
          event.preventDefault();
          pick(next, true);
        },
      },
    },
    buttons,
  );
  show(current);

  return {
    el,
    get selected(): T {
      return current;
    },
    select: show,
    attachPanel(id: T, panel: HTMLElement): void {
      panel.id = panelId(id);
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', tabId(id));
      // Lets keyboard users move from the tab straight into a panel without controls.
      panel.tabIndex = 0;
      const button = buttons[defs.findIndex((def) => def.id === id)];
      if (button) button.setAttribute('aria-controls', panel.id);
      panels.set(id, panel);
      panel.hidden = id !== current;
    },
  };
}
