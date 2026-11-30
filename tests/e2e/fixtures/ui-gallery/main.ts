/**
 * Entry point of the UI gallery (see index.html for how to use it).
 *
 * It collects the stories of every file in ./stories/, creates the mock services
 * and runs the story named in the address (?story=<id>). Without a story it shows
 * the list of all stories.
 */

import './gallery.css';

import { UI_COLORS } from '@/content/theme';
import { createMockServices, mockOptionsFromUrl, type StoryMap } from './mock-services';

declare global {
  interface Window {
    /** Set to true once the story is mounted and the fonts are loaded (screenshots wait for it). */
    __galleryReady?: boolean;
  }
}

const modules = import.meta.glob<{ stories?: StoryMap }>('./stories/*.ts', { eager: true });
const stories: Record<string, StoryMap[string]> = {};
for (const path of Object.keys(modules).sort()) {
  Object.assign(stories, modules[path]?.stories);
}

/** The list of stories, shown when the address names none (or one that does not exist). */
function showIndex(root: HTMLElement, unknown: string | null): void {
  // The list is outside the app, so it sets the few colours it needs by itself.
  const page = document.documentElement;
  page.style.setProperty('--gal-bg', UI_COLORS.space0);
  page.style.setProperty('--gal-text', UI_COLORS.text1);
  page.style.setProperty('--gal-link', UI_COLORS.accentText);
  document.body.classList.add('gal-index');

  const heading = document.createElement('h1');
  heading.textContent = 'UI gallery';
  root.appendChild(heading);
  if (unknown !== null) {
    const note = document.createElement('p');
    note.textContent = `There is no story called "${unknown}".`;
    root.appendChild(note);
  }
  const list = document.createElement('ul');
  for (const id of Object.keys(stories).sort()) {
    const link = document.createElement('a');
    link.href = `?story=${encodeURIComponent(id)}`;
    link.textContent = id;
    const item = document.createElement('li');
    item.appendChild(link);
    list.appendChild(item);
  }
  root.appendChild(list);
}

const root = document.getElementById('gallery') as HTMLElement;
const requested = new URLSearchParams(window.location.search).get('story');
const story = requested === null ? undefined : stories[requested];

if (story === undefined) {
  showIndex(root, requested);
} else {
  story(root, createMockServices(mockOptionsFromUrl()));
}

// Screenshots must not be taken while the display typeface is still loading.
const markReady = (): void => {
  window.__galleryReady = true;
};
document.fonts.ready.then(markReady, markReady);
