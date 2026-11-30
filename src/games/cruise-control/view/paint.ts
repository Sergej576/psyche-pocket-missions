/**
 * CRUISE CONTROL - small drawing helpers shared by the scene, the briefing
 * pictures and the menu card: the thruster plume and a few line glyphs.
 *
 * Glyphs only TRACE a path (like the engine's draw helpers): the caller fills or
 * strokes it. Nothing here creates objects per call, except the plume sprite,
 * which is painted once on first use and then reused.
 */

import { WORLD_COLORS } from '@/content/theme';
import { parseColor } from '@/engine/color';
import { smoothstep } from '@/engine/math';
import { makeCanvas } from '@/engine/sprites';

const PLUME_W = 24;
const PLUME_H = 96;
let plumeSprite: HTMLCanvasElement | null = null;

/**
 * The glowing blue stream of ONE thruster, nozzle end at the top, painted pixel by
 * pixel once. (The real spacecraft fires one of its four thrusters at a time.)
 */
function buildPlume(): HTMLCanvasElement {
  const outer = parseColor(WORLD_COLORS.ion);
  const core = parseColor(WORLD_COLORS.ionCore);
  return makeCanvas(
    PLUME_W,
    PLUME_H,
    (g) => {
      const width = g.canvas.width;
      const height = g.canvas.height;
      const image = g.createImageData(width, height);
      const data = image.data;
      for (let row = 0; row < height; row++) {
        const along = (row + 0.5) / height;
        const swell = smoothstep(0, 0.12, along);
        const half = (0.3 + 0.32 * swell) * (1 - along) ** 0.65 + 0.04;
        const fade = (1 - along) ** 1.5 * smoothstep(0, 0.04, along);
        for (let column = 0; column < width; column++) {
          const across = (((column + 0.5) / width) * 2 - 1) / half;
          const body = Math.exp(-across * across * 1.8) * fade;
          const hot = Math.exp(-across * across * 8) * (1 - along) ** 3;
          const white = Math.min(1, hot * 1.2 + body * 0.1);
          const index = (row * width + column) * 4;
          data[index] = outer.r + (core.r - outer.r) * white;
          data[index + 1] = outer.g + (core.g - outer.g) * white;
          data[index + 2] = outer.b + (core.b - outer.b) * white;
          data[index + 3] = Math.min(1, body * 0.95 + hot * 0.5) * 255;
        }
      }
      g.putImageData(image, 0, 0);
    },
    2,
  );
}

/**
 * Draws one thruster plume whose nozzle is at (x, y), pointing along `angle`
 * (radians, 0 = down the screen). `length` and `width` in CSS px.
 */
export function drawPlume(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  width: number,
  length: number,
  alpha: number,
): void {
  if (!(length > 0) || !(alpha > 0)) return;
  if (plumeSprite === null) plumeSprite = buildPlume();
  const previous = g.globalAlpha;
  const previousOperation = g.globalCompositeOperation;
  g.save();
  g.translate(x, y);
  if (angle !== 0) g.rotate(angle);
  g.globalAlpha = previous * Math.min(1, alpha);
  g.globalCompositeOperation = 'lighter';
  g.drawImage(plumeSprite, -width / 2, 0, width, length);
  g.restore();
  g.globalCompositeOperation = previousOperation;
}

/** Traces a lightning bolt of height `size` centred on (x, y). */
export function traceBolt(g: CanvasRenderingContext2D, x: number, y: number, size: number): void {
  const s = size / 12;
  g.beginPath();
  g.moveTo(x + 1.5 * s, y - 6 * s);
  g.lineTo(x - 3.5 * s, y + 1 * s);
  g.lineTo(x - 0.2 * s, y + 1 * s);
  g.lineTo(x - 1.5 * s, y + 6 * s);
  g.lineTo(x + 3.5 * s, y - 1 * s);
  g.lineTo(x + 0.2 * s, y - 1 * s);
  g.closePath();
}

/** Traces a six-armed snowflake of radius `r` (stroke it). */
export function traceSnowflake(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  g.beginPath();
  for (let arm = 0; arm < 3; arm++) {
    const a = (arm * Math.PI) / 3 + Math.PI / 2;
    const cx = Math.cos(a) * r;
    const cy = Math.sin(a) * r;
    g.moveTo(x - cx, y - cy);
    g.lineTo(x + cx, y + cy);
  }
  for (let arm = 0; arm < 6; arm++) {
    const a = (arm * Math.PI) / 3 + Math.PI / 2;
    const bx = x + Math.cos(a) * r * 0.6;
    const by = y + Math.sin(a) * r * 0.6;
    const side = r * 0.28;
    g.moveTo(bx, by);
    g.lineTo(bx + Math.cos(a + 0.8) * side, by + Math.sin(a + 0.8) * side);
    g.moveTo(bx, by);
    g.lineTo(bx + Math.cos(a - 0.8) * side, by + Math.sin(a - 0.8) * side);
  }
}

/** Traces a battery outline (w x h, centred on x, y) with its terminal on the right. */
export function traceBattery(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  g.beginPath();
  g.rect(x - w / 2, y - h / 2, w, h);
  g.rect(x + w / 2, y - h * 0.22, w * 0.12, h * 0.44);
}

/** Traces a small flag on a pole whose foot is at (x, y). */
export function traceFlag(g: CanvasRenderingContext2D, x: number, y: number, size: number): void {
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(x, y - size);
  g.lineTo(x + size * 0.7, y - size * 0.78);
  g.lineTo(x, y - size * 0.56);
}

/** Traces a check mark of width `size` centred on (x, y) (stroke it). */
export function traceCheck(g: CanvasRenderingContext2D, x: number, y: number, size: number): void {
  const s = size / 2;
  g.beginPath();
  g.moveTo(x - s, y);
  g.lineTo(x - s * 0.25, y + s * 0.7);
  g.lineTo(x + s, y - s * 0.7);
}

/** Traces a cross of half-size `s` centred on (x, y) (stroke it). */
export function traceCross(g: CanvasRenderingContext2D, x: number, y: number, s: number): void {
  g.beginPath();
  g.moveTo(x - s, y - s);
  g.lineTo(x + s, y + s);
  g.moveTo(x + s, y - s);
  g.lineTo(x - s, y + s);
}
