/**
 * GAME REGISTRY: the one list of the four mini-games.
 *
 * Two things are looked up here by game id:
 *
 *   GAME_LOADERS  how to load a game's code. Each entry is a dynamic import(), so
 *                 the bundler puts every game into a file of its own that is only
 *                 downloaded when the player picks that game. The main menu
 *                 therefore loads fast, however large the games become.
 *   CARD_ART      the small picture on each mission card. These are imported the
 *                 ordinary way because the main menu needs all four at once.
 *
 * The composition root (src/main.ts) passes GAME_LOADERS to the logic services
 * and CARD_ART to the presentation layer. Adding a fifth game means adding its id
 * to GAME_IDS in src/content/model.ts; the compiler then asks for its entries here.
 */

import type { GameId } from '@/content/model';
import type { Illustration, MiniGameModule } from '@/logic/api';
import { cardArt as cruiseControlArt } from './cruise-control/card-art';
import { cardArt as gravityAssistArt } from './gravity-assist/card-art';
import { cardArt as laserLinkArt } from './laser-link/card-art';
import { cardArt as orbitOpsArt } from './orbit-ops/card-art';

/** Loads the module of each game (the default export of src/games/<id>/index.ts). */
export const GAME_LOADERS: Record<GameId, () => Promise<{ default: MiniGameModule }>> = {
  'cruise-control': () => import('./cruise-control/index'),
  'gravity-assist': () => import('./gravity-assist/index'),
  'laser-link': () => import('./laser-link/index'),
  'orbit-ops': () => import('./orbit-ops/index'),
};

/** The card picture of each game for the main menu. */
export const CARD_ART: Record<GameId, Illustration> = {
  'cruise-control': cruiseControlArt,
  'gravity-assist': gravityAssistArt,
  'laser-link': laserLinkArt,
  'orbit-ops': orbitOpsArt,
};
