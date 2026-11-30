/**
 * The interface text of the whole shell, gathered in one object.
 *
 * Each screen has its own file in this folder so that the people working on a
 * screen (and the sponsor reviewing its wording) only have to open that one file.
 * The composition root puts `uiStrings` into the content catalogue as `content.ui`;
 * the screens then read, for example, `services.content.ui.menu.menu.settings`.
 */

import type { ContentCatalog } from '@/content/model';
import { type LibraryStrings, libraryStrings } from './library';
import { type MenuStrings, menuStrings } from './menu';
import { type SessionStrings, sessionStrings } from './session';
import { type SettingsStrings, settingsStrings } from './settings';

/** Interface text by screen. */
export interface UiStrings {
  /** App root, shared UI kit, main menu and the "too small to play" card. */
  menu: MenuStrings;
  /** Game screen: briefing, HUD, pause menu, info panel and outcome. */
  session: SessionStrings;
  settings: SettingsStrings;
  /** Mission Library: spacecraft explorer, mission log and credits. */
  library: LibraryStrings;
}

export const uiStrings: UiStrings = {
  menu: menuStrings,
  session: sessionStrings,
  settings: settingsStrings,
  library: libraryStrings,
};

/** The content catalogue as the presentation layer receives it. */
export type AppContent = ContentCatalog<UiStrings>;

export type { LibraryStrings, MenuStrings, SessionStrings, SettingsStrings };
