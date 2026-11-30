/**
 * The Psyche Info Panel (SFR-04): one educational topic in a dialog, with the
 * official pages it is based on.
 *
 * It reads at a glance: the kind of fact (an icon and a word), the title, a
 * drawing of the spacecraft with the part the fact is about (when it has one)
 * and the fact in one sentence. The full text and the sources wait behind two
 * buttons, "More" and "Sources", so every fact still cites where it comes from.
 *
 * Two ways in:
 *  - openTopic(ui, topicId) shows any topic. The outcome screen uses it for the
 *    log entries and the Mission Library for its log.
 *  - createTopicPresenter() follows a running session: when the game raises a
 *    topic, a small "New log entry" toast appears (non-blocking topics), or the
 *    panel opens at once (blocking topics). While the panel is open during play
 *    the simulation is held (services.sessions.holdForModal) and continues when
 *    it is closed.
 */

// The panel is also opened from screens other than the game screen (the Mission Library).
import '@/ui/styles/session.css';

import type { ComponentId, Source, Topic, TopicCategory } from '@/content/model';
import type { AppContent } from '@/content/ui';
import type { Unsubscribe } from '@/engine/api';
import type { SessionView } from '@/logic/api';
import { h } from '@/ui/dom';
import { button, type DialogHandle, fill, type IconName, icon, srOnly, uniqueId } from '@/ui/kit';
import type { Toasts, UiContext } from '@/ui/screen';

/** How long a "New log entry" toast stays, in ms (the player may be busy playing). */
export const FACT_TOAST_MS = 7000;

/** Sharpest the drawing of the spacecraft is painted (device pixels per CSS px). */
const MAX_ART_DPR = 2;

/** The icon of each kind of topic, shown in the badge above the title. */
export const CATEGORY_ICONS: Readonly<Record<TopicCategory, IconName>> = {
  spacecraft: 'satellite',
  journey: 'rocket',
  asteroid: 'orbit',
  science: 'telescope',
  technology: 'zap',
  team: 'star',
};

/**
 * True when `record` has an entry of its own called `key`. Unlike `key in record`
 * it is not fooled by names every object has, such as "constructor". (Written
 * without Object.hasOwn, which our oldest browsers do not know.)
 */
export function hasOwnEntry(record: object, key: string): boolean {
  return Object.getOwnPropertyDescriptor(record, key) !== undefined;
}

/** The topic with this id, or null. */
export function topicOf(content: AppContent, topicId: string): Topic | null {
  return hasOwnEntry(content.topics, topicId) ? (content.topics[topicId] ?? null) : null;
}

/** The sources a topic cites, in its order, leaving out ids that do not exist. */
export function sourcesOf(content: AppContent, topic: Topic): Source[] {
  const found: Source[] = [];
  for (const id of topic.sources) {
    if (!hasOwnEntry(content.sources, id)) continue;
    const source = content.sources[id];
    if (source !== undefined) found.push(source);
  }
  return found;
}

export interface OpenTopicOptions {
  /** Called once when the panel closes, however it was closed. */
  onClose?: () => void;
}

/**
 * A button that shows and hides `region` (a disclosure). The region starts hidden;
 * the chevron at the end of the button turns when it opens.
 */
function disclosure(label: string, region: HTMLElement): HTMLButtonElement {
  region.hidden = true;
  const control = button({
    label,
    size: 'sm',
    className: 'pm-info__toggle',
    attrs: { 'aria-expanded': 'false', 'aria-controls': region.id },
    onPress: () => {
      region.hidden = !region.hidden;
      control.setAttribute('aria-expanded', String(!region.hidden));
    },
  });
  const chevron = icon('chevron-right', 16);
  chevron.classList.add('pm-chevron');
  control.appendChild(chevron);
  return control;
}

/**
 * A still drawing of the spacecraft with one part outlined, painted once the
 * dialog is on screen and has a size. Without a canvas (or when the drawing code
 * fails) the figure simply stays empty.
 */
function partFigure(ui: UiContext, part: ComponentId, name: string): HTMLElement {
  const { services } = ui;
  const canvas = h('canvas', {
    class: 'pm-info__canvas',
    role: 'img',
    aria: { label: fill(services.content.ui.session.info.part, { part: name }) },
  });
  const paint = (): void => {
    const g = canvas.getContext('2d');
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (g === null || width === 0 || height === 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_ART_DPR);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    g.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    g.clearRect(0, 0, width, height);
    g.save();
    try {
      services.spacecraft.draw(g, width, height, { highlight: part, time: 0 });
    } catch (error) {
      console.error('Info panel: the spacecraft drawing failed.', error);
    }
    g.restore();
  };
  window.requestAnimationFrame(paint);
  return h('figure', { class: 'pm-info__figure' }, canvas);
}

/**
 * Opens the Psyche Info Panel for one topic: its kind, title, a drawing of the part
 * it is about, the fact in one sentence, "More" (the full text) and "Sources" (links
 * that open in a new tab), and a "Got it" button.
 *
 * @returns The open dialog, or null when the id names no topic.
 */
export function openTopic(
  ui: UiContext,
  topicId: string,
  options: OpenTopicOptions = {},
): DialogHandle | null {
  const { content } = ui.services;
  const topic = topicOf(content, topicId);
  if (topic === null) return null;
  const strings = content.ui.session.info;
  const sources = sourcesOf(content, topic);

  const body: Node[] = [];
  const part =
    topic.component !== undefined && hasOwnEntry(content.components, topic.component)
      ? content.components[topic.component]
      : undefined;
  if (topic.component !== undefined && part !== undefined) {
    body.push(partFigure(ui, topic.component, part.name));
  }
  body.push(h('p', { class: 'pm-info__short' }, topic.short));

  const more = h(
    'div',
    { class: 'pm-info__more', id: uniqueId('pm-info-more') },
    h('p', { class: 'pm-info__text' }, topic.body),
  );
  const toggles: Node[] = [disclosure(strings.more, more)];
  let sourceList: HTMLElement | null = null;
  if (sources.length > 0) {
    sourceList = h(
      'ul',
      { class: 'pm-info__sources', id: uniqueId('pm-info-sources') },
      sources.map((source) =>
        h(
          'li',
          null,
          h(
            'a',
            {
              class: 'pm-info__link',
              attrs: { href: source.url, target: '_blank', rel: 'noopener noreferrer' },
            },
            h(
              'span',
              null,
              fill(strings.sourceLink, { title: source.title, publisher: source.publisher }),
            ),
            icon('external-link', 16),
            srOnly(strings.newTab),
          ),
        ),
      ),
    );
    toggles.push(disclosure(sources.length === 1 ? strings.source : strings.sources, sourceList));
  }
  body.push(h('div', { class: 'pm-info__toggles' }, toggles), more);
  if (sourceList !== null) body.push(sourceList);

  const handle = ui.openDialog({
    title: topic.title,
    body,
    className: 'pm-info',
    actions: [{ id: 'got-it', label: strings.gotIt, variant: 'primary' }],
    onClose: () => options.onClose?.(),
  });

  // The badge sits above the title: the icon of the kind of fact and its name.
  // The kit builds the dialog without one, so it is put in place here.
  const tag = h(
    'p',
    { class: 'pm-info__tag' },
    h('span', { class: 'pm-info__glyph' }, icon(CATEGORY_ICONS[topic.category], 22)),
    strings.categories[topic.category],
  );
  handle.el.insertBefore(tag, handle.el.querySelector('.pm-dialog__title'));
  return handle;
}

/** Shows the topics that a running session raises. */
export interface TopicPresenter {
  /** Follows this session (null: none). */
  bind(view: SessionView | null): void;
  /** Closes every panel it opened, e.g. when the mission is left. */
  closePanels(): void;
  destroy(): void;
}

/** Creates the presenter. `toasts` is where the "New log entry" messages appear. */
export function createTopicPresenter(ui: UiContext, toasts: Toasts): TopicPresenter {
  const { content, sessions } = ui.services;
  const strings = content.ui.session.info;
  let view: SessionView | null = null;
  let stopListening: Unsubscribe | null = null;
  const panels = new Set<DialogHandle>();

  /** Opens the panel and holds the simulation of this session until it closes. */
  const openHeld = (topicId: string): void => {
    const heldFor = view;
    let released = false;
    sessions.holdForModal(true);
    const release = (): void => {
      if (released) return;
      released = true;
      // A session that has been replaced in the meantime started without holds.
      if (view === heldFor) sessions.holdForModal(false);
    };
    let handle: DialogHandle | null = null;
    handle = openTopic(ui, topicId, {
      onClose: () => {
        if (handle !== null) panels.delete(handle);
        release();
      },
    });
    if (handle === null) release();
    else panels.add(handle);
  };

  const onTopic = (raised: { topicId: string; blocking: boolean }): void => {
    const topic = topicOf(content, raised.topicId);
    if (topic === null) return;
    if (raised.blocking) {
      openHeld(raised.topicId);
      return;
    }
    toasts.show({
      text: fill(strings.newEntry, { title: topic.title }),
      tone: 'info',
      duration: FACT_TOAST_MS,
      action: { label: strings.readMore, onPress: () => openHeld(raised.topicId) },
    });
  };

  const closePanels = (): void => {
    for (const panel of Array.from(panels)) panel.close();
    panels.clear();
  };

  return {
    bind(next: SessionView | null): void {
      stopListening?.();
      stopListening = null;
      view = next;
      if (next !== null) stopListening = next.topicRaised.connect(onTopic);
    },
    closePanels,
    destroy(): void {
      stopListening?.();
      stopListening = null;
      closePanels();
      view = null;
    },
  };
}
