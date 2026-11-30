import { describe, expect, it } from 'vitest';
import { GAME_IDS } from '@/content/model';
import { CARD_ART, GAME_LOADERS } from './registry';

describe('game registry', () => {
  it('knows exactly the four games', () => {
    expect(Object.keys(GAME_LOADERS).sort()).toEqual([...GAME_IDS].sort());
    expect(Object.keys(CARD_ART).sort()).toEqual([...GAME_IDS].sort());
  });

  it('loads for every id the module of that very game', async () => {
    for (const id of GAME_IDS) {
      const loaded = await GAME_LOADERS[id]();
      expect(loaded.default.id, id).toBe(id);
      expect(typeof loaded.default.create, id).toBe('function');
    }
  });

  it('has a card picture for every game', () => {
    for (const id of GAME_IDS) expect(typeof CARD_ART[id], id).toBe('function');
  });
});
