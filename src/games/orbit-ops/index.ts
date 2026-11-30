/**
 * Orbit Ops: the game module, loaded on demand by src/games/registry.ts.
 *
 * A turn-based planning puzzle about the science orbits at asteroid Psyche: the
 * rules live in ./logic (pure and tested), the screen in ./view. Keep the default
 * export: the registry imports exactly that.
 */

import type { MiniGameModule } from '@/logic/api';
import { OrbitOpsGame } from './view/game';
import { ILLUSTRATIONS } from './view/illustrations';

const orbitOps: MiniGameModule = {
  id: 'orbit-ops',
  create: (context) => new OrbitOpsGame(context),
  illustrations: ILLUSTRATIONS,
};

export default orbitOps;
