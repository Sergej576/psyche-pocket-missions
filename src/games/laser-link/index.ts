/**
 * Laser Link: the game module, loaded on demand by src/games/registry.ts.
 *
 * The player steers the laser of NASA's Deep Space Optical Communications test,
 * which flew on the Psyche spacecraft, onto a moving telescope on Earth. Light
 * takes time to arrive, so every pulse lands where the laser pointed when it left:
 * the player has to aim ahead.
 *
 *   logic/  the rules (pure and deterministic), the bots and the balance tests
 *   view/   the playfield, controls, sounds, briefing pictures and their tests
 *
 * Keep the default export: the registry imports exactly that.
 */

import type { MiniGameModule } from '@/logic/api';
import { LaserLinkGame } from './view/game';
import { ILLUSTRATIONS } from './view/illustrations';

const laserLink: MiniGameModule = {
  id: 'laser-link',
  create: (context) => new LaserLinkGame(context),
  illustrations: ILLUSTRATIONS,
};

export default laserLink;
