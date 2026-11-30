/**
 * Draws the portal thumbnail (1280 x 800, 16:10) from the game's own art: the
 * ambient background of the menus, the title lock-up and the four mission card
 * illustrations on glass tiles. Screenshot it with any browser at 1280 x 800 to
 * refresh docs/portal/thumbnail.png.
 */

import { CONTENT } from '@/content';
import { createAmbientBackdrop } from '@/content/art';
import { GAME_IDS } from '@/content/model';
import { FONTS, HAIRLINE_ALPHA, MATERIALS, UI_COLORS } from '@/content/theme';
import { rgba } from '@/engine/color';
import { CARD_ART } from '@/games/registry';

const W = 1280;
const H = 800;
const canvas = document.getElementById('thumb') as HTMLCanvasElement;
const g = canvas.getContext('2d') as CanvasRenderingContext2D;

/** A rounded rectangle path (arcTo: roundRect() is missing in our oldest browsers). */
function roundedRect(x: number, y: number, width: number, height: number, radius: number): void {
  g.beginPath();
  g.moveTo(x + radius, y);
  g.arcTo(x + width, y, x + width, y + height, radius);
  g.arcTo(x + width, y + height, x, y + height, radius);
  g.arcTo(x, y + height, x, y, radius);
  g.arcTo(x, y, x + width, y, radius);
  g.closePath();
}

function draw(): void {
  createAmbientBackdrop({ seed: 16 }).draw(g, W, H, 40);

  // Title lock-up, centred in the upper half (the portal crops 16:10 from the centre).
  g.textAlign = 'center';
  g.fillStyle = UI_COLORS.text2;
  g.font = `600 30px ${FONTS.body}`;
  g.fillText(CONTENT.about.appKicker, W / 2, 150);
  g.fillStyle = UI_COLORS.text1;
  g.font = `700 112px ${FONTS.display}`;
  g.fillText(CONTENT.about.appTitle, W / 2, 262);
  g.fillStyle = UI_COLORS.text2;
  g.font = `400 32px ${FONTS.body}`;
  g.fillText('Four missions to a metal-rich world', W / 2, 326);

  // The four missions: a picture on a glass tile, the name underneath.
  const size = 212;
  const gap = 40;
  const pad = 16;
  const left = (W - (size * 4 + gap * 3)) / 2;
  const top = 410;
  GAME_IDS.forEach((id, index) => {
    const x = left + index * (size + gap);
    // The tile: thin glass with the hairline edge.
    roundedRect(x - pad, top - pad, size + pad * 2, size + pad * 2 + 62, 40);
    g.fillStyle = rgba(MATERIALS.thin.tint, MATERIALS.thin.alpha);
    g.fill();
    g.lineWidth = 1.5;
    g.strokeStyle = rgba(UI_COLORS.text1, HAIRLINE_ALPHA);
    g.stroke();

    // The picture.
    g.save();
    g.translate(x, top);
    roundedRect(0, 0, size, size, 26);
    g.fillStyle = UI_COLORS.space1;
    g.fill();
    g.save();
    g.clip();
    CARD_ART[id](g, size, size, 3.2);
    g.restore();
    g.lineWidth = 1.5;
    g.strokeStyle = rgba(UI_COLORS.text1, HAIRLINE_ALPHA);
    g.stroke();
    g.restore();

    g.fillStyle = UI_COLORS.text1;
    g.font = `600 27px ${FONTS.display}`;
    g.fillText(CONTENT.games[id].title, x + size / 2, top + size + 46);
  });
  document.body.dataset.ready = 'true';
}

draw();
