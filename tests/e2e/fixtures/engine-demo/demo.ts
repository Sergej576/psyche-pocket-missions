/**
 * Engine demo: one small, complete scene built ONLY from src/engine.
 *
 * It is the fixture of tests/e2e/engine.spec.ts (Chromium, WebKit and Firefox) and
 * a worked example of how the engine's pieces fit together:
 *
 *   Surface                     sizes the canvas, reports the safe area
 *   FixedLoop                   update() in fixed steps, render() once per frame
 *   PointerSource, KeySource    input
 *   Particles, Starfield, Shake cosmetic effects
 *   Tweens, Timers              things that happen over game time
 *   AudioEngine, Haptics        feedback
 *   Rng                         every random number
 *
 * Open it with the dev server running:
 *   /tests/e2e/fixtures/engine-demo/index.html
 *   ?autostart=0   manual mode: the loop never runs, tests step it with __demo.advance()
 *   ?seed=123      another ball
 *
 * THE RULE THIS DEMO PROVES. The "game" is one bouncing ball. It changes only
 * inside update(dt), using numbers from the seeded Rng and plain arithmetic (no
 * sine, cosine or powers, whose last digit differs between browsers). The same
 * number of steps therefore gives exactly the same ball in every browser:
 * window.__demo.stateHash(). Input, particles, shake, sound and the camera are
 * cosmetic and never touch the ball.
 */

import {
  FIXED_DT,
  type LoopHandle,
  type LoopStats,
  type PointerSample,
  type Rect,
  type SfxOptions,
  type Vec2,
  type Viewport,
} from '@/engine/api';
import { createAudioEngine } from '@/engine/audio';
import { lighten, rgba } from '@/engine/color';
import {
  arrow,
  cachedLinearGradient,
  drawTextBlock,
  fillCircle,
  fillRoundRect,
  fitFontSize,
  type GradientStop,
  measureCached,
  regularPolygon,
  ringSegment,
  roundRectPath,
  setFont,
  strokeDashedCircle,
  strokeRoundRect,
  wrapText,
} from '@/engine/draw';
import { createHaptics } from '@/engine/haptics';
import { type KeyPress, KeySource } from '@/engine/keyboard';
import { FixedLoop } from '@/engine/loop';
import {
  addScaledInto,
  clamp,
  formatNumber,
  insetRectInto,
  lerp,
  normalizeInto,
  rectContains,
  remap,
  scaleInto,
  TAU,
} from '@/engine/math';
import { type EmitSpec, Particles } from '@/engine/particles';
import {
  deviceTier,
  onMediaChange,
  onVisibilityChange,
  prefersReducedMotion,
  REDUCED_MOTION_QUERY,
} from '@/engine/platform';
import { PointerSource } from '@/engine/pointer';
import { createRng, hashString } from '@/engine/rng';
import { Shake } from '@/engine/shake';
import { drawGlow } from '@/engine/sprites';
import { createStarfield, type StarfieldDrawOptions } from '@/engine/starfield';
import { createStore, readJson, writeJson } from '@/engine/storage';
import { type Insets, Surface } from '@/engine/surface';
import { easeOutBack, easeOutCubic, Timers, type TweenOptions, Tweens } from '@/engine/tween';

// ---------------------------------------------------------------------------
// What the page exposes to the tests
// ---------------------------------------------------------------------------

/** A copy of the deterministic state, for error messages when two hashes differ. */
export interface BallSnapshot {
  steps: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  pulse: number;
  bounces: number;
  kicks: number;
}

export interface EngineDemoApi {
  readonly ready: boolean;
  /** The loop's live statistics object (fps, averageFps, worstFrameMs). */
  readonly stats: LoopStats;
  /** Particles alive right now. */
  readonly particleCount: number;
  /** Hash of the deterministic state: the ball, bit for bit, and the step count. */
  stateHash(): number;
  /** Runs exactly `steps` updates now (and redraws when the loop is not running). */
  advance(steps: number): void;

  // Extras that make the tests precise.
  readonly running: boolean;
  readonly paused: boolean;
  readonly steps: number;
  /** Frames the loop has drawn (frames drawn by hand with render() are not counted). */
  readonly frames: number;
  /** How many of those frames were given no, one, two, or three and more updates. */
  readonly pacing: { none: number; one: number; two: number; more: number };
  readonly ball: { readonly x: number; readonly y: number; readonly radius: number };
  readonly viewport: Viewport;
  readonly tier: 'low' | 'high';
  readonly activePointers: number;
  readonly input: { downs: number; moves: number; ups: number; cancels: number; keys: number };
  readonly shakeTrauma: number;
  readonly shakeOffset: number;
  readonly audioUnlocked: boolean;
  readonly taps: number;
  /** Errors thrown by update() or render(), as text. Empty when all is well. */
  readonly errors: readonly string[];
  snapshot(): BallSnapshot;
  resetStats(): void;
  /** Draws one frame now. */
  render(): void;
}

declare global {
  interface Window {
    __demo?: EngineDemoApi;
  }
}

// ---------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------

/** Psyche's launch date, like the audio engine's default seed. */
const DEFAULT_SEED = 20231013;

const BALL_RADIUS = 14;
const BALL_SPEED = 230;
/** Every this many seconds the ball is sent off in a new random direction. */
const KICK_SECONDS = 1.5;

const HUD_HEIGHT = 44;
const HUD_MARGIN = 6;
const PANEL_HEIGHT = 84;
const BUTTON_SIZE = 44;

const CAMERA_DRIFT_X = 16;
const CAMERA_DRIFT_Y = 6;
const CAMERA_KEY_SPEED = 240;

const COLORS = {
  skyTop: '#070b1d',
  skyBottom: '#1d1238',
  panelTop: '#1b2347',
  panelBottom: '#121831',
  edge: '#5f6fc0',
  text: '#eef1ff',
  textDim: '#aab3dc',
  ball: '#ffb454',
  accent: '#7dd3fc',
  spark: '#ffe08a',
  hot: '#ff7a59',
} as const;

const SKY_STOPS: readonly GradientStop[] = [
  [0, COLORS.skyTop],
  [1, COLORS.skyBottom],
];
const PANEL_STOPS: readonly GradientStop[] = [
  [0, COLORS.panelTop],
  [1, COLORS.panelBottom],
];
const PANEL_EDGE = rgba(COLORS.edge, 0.7);
const SAFE_OUTLINE = rgba(COLORS.accent, 0.22);
const BALL_HIGHLIGHT = lighten(COLORS.ball, 0.6);
const DIM = rgba('#000000', 0.55);

const HINT =
  'Tap for a burst, drag for a trail of sparks. Keyboard: Space bursts at the ball, P pauses, M switches the music, arrow keys push the stars.';

/** Emit specs are constants whose x and y are rewritten: no object per emit. */
const BURST: EmitSpec = {
  x: 0,
  y: 0,
  count: 28,
  speed: [70, 260],
  life: [0.45, 0.95],
  size: [4, 1],
  colors: [COLORS.spark, COLORS.hot, '#ffffff'],
  gravity: { x: 0, y: 240 },
  drag: 1.4,
  shape: 'spark',
  additive: true,
};
const SHOCKWAVE: EmitSpec = {
  x: 0,
  y: 0,
  count: 1,
  speed: 0,
  life: [0.5, 0.5],
  size: [10, 150],
  colors: '#ffffff',
  shape: 'ring',
};
const TRAIL: EmitSpec = {
  x: 0,
  y: 0,
  count: 2,
  speed: [8, 46],
  life: [0.4, 0.9],
  size: [6, 0],
  colors: [COLORS.accent, '#c4b5fd', '#ffffff'],
  drag: 2,
  additive: true,
};
/** A slow drip under every held finger; the fractional count is on purpose. */
const DRIP: EmitSpec = {
  x: 0,
  y: 0,
  count: 0.35,
  speed: [20, 70],
  angle: Math.PI / 2,
  spread: 0.9,
  life: [0.5, 0.8],
  size: [3, 3],
  colors: COLORS.accent,
  gravity: { x: 0, y: 120 },
  shape: 'square',
};

const POP: TweenOptions = { ease: easeOutBack };
const SLIDE_IN: TweenOptions = { ease: easeOutCubic, delay: 0.15 };
const STAR_OPTIONS: StarfieldDrawOptions = { twinkle: true, alpha: 1 };
const SFX_OPTIONS: SfxOptions = { volume: 1, pitch: 0, pan: 0 };

// ---------------------------------------------------------------------------
// The engine objects
// ---------------------------------------------------------------------------

const query = new URLSearchParams(window.location.search);
/** Manual mode (?autostart=0): the loop never runs; tests step it with advance(). */
const MANUAL = query.get('autostart') === '0';

const canvas = document.getElementById('stage') as HTMLCanvasElement;
const notchProbe = document.getElementById('notch-probe') as HTMLElement;

const tier = deviceTier();
const surface = new Surface(canvas);
const g = surface.ctx;

/** The gameplay stream. Only update() may draw from it. */
const rng = createRng(Number(query.get('seed') ?? DEFAULT_SEED));
const particles = new Particles({ rng: rng.fork('fx'), capacity: 512 });
const starfield = createStarfield({ seed: rng.seed });
const shake = new Shake({ maxOffset: 10 });
const tweens = new Tweens();
const timers = new Timers();
const pointer = new PointerSource(canvas);
const keys = new KeySource();
const audio = createAudioEngine({ seed: rng.seed });
const haptics = createHaptics(() => true);
const store = createStore('engine-demo');

const errors: string[] = [];

// Bookkeeping for the tests: how the loop spreads updates over real frames. On a
// 60 Hz screen every frame should get exactly one update.
let frames = 0;
let updatesThisFrame = 0;
const pacing = { none: 0, one: 0, two: 0, more: 0 };

const loop = new FixedLoop(
  {
    update(dt) {
      updatesThisFrame += 1;
      update(dt);
    },
    render(alpha) {
      frames += 1;
      if (updatesThisFrame === 0) pacing.none += 1;
      else if (updatesThisFrame === 1) pacing.one += 1;
      else if (updatesThisFrame === 2) pacing.two += 1;
      else pacing.more += 1;
      updatesThisFrame = 0;
      render(alpha);
    },
  },
  {
    onError(error) {
      errors.push(error instanceof Error ? `${error.name}: ${error.message}` : String(error));
      console.error('Engine demo: the loop stopped because of an error.', error);
    },
  },
);

if (tier === 'low') {
  surface.setMaxDpr(1.5);
  particles.setBudget(0.4);
}

// ---------------------------------------------------------------------------
// The deterministic part: one ball
// ---------------------------------------------------------------------------

interface Ball {
  readonly pos: Vec2;
  /** Where the ball was one step ago; render() blends between the two. */
  readonly prev: Vec2;
  readonly vel: Vec2;
  /** Drawn size relative to the radius. A tween makes the ball "pop" on a bounce. */
  pulse: number;
  bounces: number;
  kicks: number;
}

const ball: Ball = {
  pos: { x: 0, y: 0 },
  prev: { x: 0, y: 0 },
  vel: { x: 0, y: 0 },
  pulse: 1,
  bounces: 0,
  kicks: 0,
};
let steps = 0;

/** Where the ball's CENTRE may be: the safe area made smaller by the radius. */
const ballArea: Rect = { x: 0, y: 0, width: 0, height: 0 };

/** A new random direction at full speed, from the gameplay stream. Arithmetic only. */
function aimBall(): void {
  const vel = ball.vel;
  vel.x = rng.range(-1, 1);
  vel.y = rng.range(-1, 1);
  normalizeInto(vel, vel);
  if (vel.x === 0 && vel.y === 0) vel.x = 1;
  scaleInto(vel, vel, BALL_SPEED);
}

function kickBall(): void {
  ball.kicks += 1;
  aimBall();
}

function onBounce(): void {
  ball.bounces += 1;
  ball.pulse = 1.4;
  // A tween that starts on a property another tween is moving takes it over, so
  // quick double bounces need no bookkeeping here.
  tweens.to(ball, { pulse: 1 }, 0.35, POP);
}

/** Puts the ball back inside the safe area. Used by every step and after a resize. */
function keepBallInside(): void {
  insetRectInto(ballArea, surface.viewport.safe, BALL_RADIUS);
  const pos = ball.pos;
  // insetRectInto() never returns a negative size, so min <= max holds for clamp().
  pos.x = clamp(pos.x, ballArea.x, ballArea.x + ballArea.width);
  pos.y = clamp(pos.y, ballArea.y, ballArea.y + ballArea.height);
}

function stepBall(dt: number): void {
  const { pos, prev, vel } = ball;
  prev.x = pos.x;
  prev.y = pos.y;
  addScaledInto(pos, pos, vel, dt);

  insetRectInto(ballArea, surface.viewport.safe, BALL_RADIUS);
  const left = ballArea.x;
  const right = left + ballArea.width;
  const top = ballArea.y;
  const bottom = top + ballArea.height;
  let bounced = false;
  // A wall sends the ball back by as much as it went too far (a mirror).
  if (pos.x < left) {
    pos.x = left + (left - pos.x);
    vel.x = Math.abs(vel.x);
    bounced = true;
  } else if (pos.x > right) {
    pos.x = right - (pos.x - right);
    vel.x = -Math.abs(vel.x);
    bounced = true;
  }
  if (pos.y < top) {
    pos.y = top + (top - pos.y);
    vel.y = Math.abs(vel.y);
    bounced = true;
  } else if (pos.y > bottom) {
    pos.y = bottom - (pos.y - bottom);
    vel.y = -Math.abs(vel.y);
    bounced = true;
  }
  // After the window shrank, even the mirrored position can lie outside.
  pos.x = clamp(pos.x, left, right);
  pos.y = clamp(pos.y, top, bottom);
  if (bounced) onBounce();
}

const hashFloats = new Float64Array(5);
const hashWords = new Uint32Array(hashFloats.buffer);

/**
 * Hash of everything deterministic. It takes the raw bits of the numbers, not
 * rounded text, so a difference in the last digit anywhere changes the result.
 */
function stateHash(): number {
  hashFloats[0] = ball.pos.x;
  hashFloats[1] = ball.pos.y;
  hashFloats[2] = ball.vel.x;
  hashFloats[3] = ball.vel.y;
  hashFloats[4] = ball.pulse;
  let text = `${steps}:${ball.bounces}:${ball.kicks}`;
  for (let i = 0; i < hashWords.length; i++) text += `:${(hashWords[i] as number).toString(16)}`;
  return hashString(text);
}

// ---------------------------------------------------------------------------
// The cosmetic part: camera, effects, feedback
// ---------------------------------------------------------------------------

const camera = { x: 0, y: 0, prevX: 0, prevY: 0 };
/** Vertical offsets of the two panels while they slide in. */
const slide = { hud: -(HUD_HEIGHT + 24), panel: PANEL_HEIGHT + 24 };

const input = { downs: 0, moves: 0, ups: 0, cancels: 0, keys: 0 };
let userPaused = false;
let pageHidden = false;
let musicOn = true;
let taps =
  readJson(store, 'taps', (value) =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null,
  ) ?? 0;

/** A soft hum that is only heard while a finger is down: a LoopHandle shaped over time. */
const hum: LoopHandle = audio.loop({
  wave: 'triangle',
  freq: 196,
  volume: 0,
  filter: { type: 'lowpass', freq: 900 },
});

let hudLine = '';
let countLine = '';

function refreshHudText(): void {
  const stats = loop.stats;
  hudLine = `${formatNumber(stats.fps)} fps   avg ${formatNumber(stats.averageFps, 1)}   worst ${formatNumber(stats.worstFrameMs, 1)} ms`;
  countLine = `${particles.count} particles   ${ball.bounces} bounces   ${taps} taps`;
}

function burstAt(x: number, y: number): void {
  const view = surface.viewport;
  BURST.x = x;
  BURST.y = y;
  particles.emit(BURST);
  SHOCKWAVE.x = x;
  SHOCKWAVE.y = y;
  particles.emit(SHOCKWAVE);
  shake.add(0.35);

  // Panned to where it happened, and higher up on the screen sounds higher.
  SFX_OPTIONS.pan = remap(x, 0, view.width, -0.7, 0.7, true);
  SFX_OPTIONS.pitch = Math.round(remap(y, 0, view.height, 7, -5, true));
  audio.sfx('game.hit', SFX_OPTIONS);
  haptics.pulse('tap');

  taps += 1;
  writeJson(store, 'taps', taps);
  refreshHudText();
}

/** Called for every held pointer once per step (see update). A function, not a closure per step. */
function dripAt(sample: PointerSample): void {
  DRIP.x = sample.x;
  DRIP.y = sample.y;
  particles.emit(DRIP);
}

// --- Input -------------------------------------------------------------------

function onPointerDown(sample: PointerSample): void {
  input.downs += 1;
  if (rectContains(layout.button, sample.x, sample.y)) {
    togglePause();
    return;
  }
  if (userPaused) return;
  burstAt(sample.x, sample.y);
}

function onPointerMove(sample: PointerSample): void {
  input.moves += 1;
  if (userPaused) return;
  TRAIL.x = sample.x;
  TRAIL.y = sample.y;
  particles.emit(TRAIL);
  hum.setFreq(remap(sample.y, 0, surface.viewport.height, 330, 147, true), 0.1);
}

function onPointerUp(sample: PointerSample): void {
  input.ups += 1;
  if (sample.cancelled) {
    input.cancels += 1;
    return;
  }
  // A release is a user gesture in every browser (a press is not, on phones).
  audio.unlock();
}

function onKeyPressed(key: KeyPress): void {
  input.keys += 1;
  audio.unlock();
  if (key.repeat) return;
  if (key.code === 'KeyP' || key.code === 'Escape') togglePause();
  else if (key.code === 'KeyM') toggleMusic();
  else if (key.code === 'Space' && !userPaused) burstAt(ball.pos.x, ball.pos.y);
}

function toggleMusic(): void {
  musicOn = !musicOn;
  audio.setMusic(musicOn ? 'drift' : null);
}

// --- Running and pausing --------------------------------------------------------

function togglePause(): void {
  userPaused = !userPaused;
  audio.sfx(userPaused ? 'ui.close' : 'ui.open');
  applyRunState();
}

/** Starts or stops everything that must not go on while the game is paused or hidden. */
function applyRunState(): void {
  if (MANUAL) {
    render(0);
    return;
  }
  const shouldRun = !userPaused && !pageHidden;
  if (shouldRun === loop.running) return;
  if (shouldRun) {
    audio.resume();
    loop.start();
  } else {
    loop.stop();
    audio.suspend();
    // Nothing may stay "held" across a pause.
    pointer.cancelAll();
    keys.releaseAll();
    // The loop no longer draws, so show the paused picture now.
    render(0);
  }
}

// ---------------------------------------------------------------------------
// update(): one fixed step
// ---------------------------------------------------------------------------

function update(dt: number): void {
  steps += 1;
  timers.update(dt);
  tweens.update(dt);
  stepBall(dt);

  // Everything below is cosmetic.
  shake.update(dt);
  particles.update(dt);
  pointer.active.forEach(dripAt);
  hum.setVolume(pointer.active.size > 0 ? 0.16 : 0, 0.15);

  camera.prevX = camera.x;
  camera.prevY = camera.y;
  let panX = CAMERA_DRIFT_X;
  let panY = CAMERA_DRIFT_Y;
  if (keys.isDown('ArrowLeft')) panX -= CAMERA_KEY_SPEED;
  if (keys.isDown('ArrowRight')) panX += CAMERA_KEY_SPEED;
  if (keys.isDown('ArrowUp')) panY -= CAMERA_KEY_SPEED;
  if (keys.isDown('ArrowDown')) panY += CAMERA_KEY_SPEED;
  camera.x += panX * dt;
  camera.y += panY * dt;
}

// ---------------------------------------------------------------------------
// Layout: recomputed when the viewport changes, never per frame
// ---------------------------------------------------------------------------

const layout = {
  hud: { x: 0, y: 0, width: 0, height: 0 } as Rect,
  panel: { x: 0, y: 0, width: 0, height: 0 } as Rect,
  /** The pause button. Its hit area is the whole right end of the HUD bar. */
  button: { x: 0, y: 0, width: 0, height: 0 } as Rect,
  hintLines: [] as string[],
  hintSize: 13,
  /** The font size that makes hudLine fit, and the text it was worked out for. */
  hudSize: 15,
  hudFitted: '',
};

function cssPx(value: string): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/** The notch and home-indicator insets, which the Surface does not know about. */
function readNotch(): Insets {
  const style = getComputedStyle(notchProbe);
  return {
    top: cssPx(style.paddingTop),
    right: cssPx(style.paddingRight),
    bottom: cssPx(style.paddingBottom),
    left: cssPx(style.paddingLeft),
  };
}

/** True while applyLayout() runs; see onResized() for why it is needed. */
let layingOut = false;

function applyLayout(): void {
  layingOut = true;
  try {
    const notch = readNotch();
    surface.setInsets({
      top: notch.top + HUD_MARGIN + HUD_HEIGHT + HUD_MARGIN,
      right: notch.right,
      bottom: notch.bottom + PANEL_HEIGHT,
      left: notch.left,
    });
    // Read the viewport only now: setInsets() may just have replaced it.
    const view = surface.viewport;

    const hud = layout.hud;
    hud.x = notch.left + HUD_MARGIN;
    hud.y = notch.top + HUD_MARGIN;
    hud.width = Math.max(0, view.width - notch.left - notch.right - HUD_MARGIN * 2);
    hud.height = HUD_HEIGHT;

    const button = layout.button;
    button.x = hud.x + hud.width - BUTTON_SIZE;
    button.y = hud.y;
    button.width = BUTTON_SIZE;
    button.height = BUTTON_SIZE;

    const panel = layout.panel;
    panel.x = 0;
    panel.y = view.height - PANEL_HEIGHT - notch.bottom;
    panel.width = view.width;
    panel.height = PANEL_HEIGHT + notch.bottom;

    // Wrapping allocates, so it happens here and the lines are kept.
    const textWidth = Math.max(40, view.width - notch.left - notch.right - 32);
    let size = 13;
    setFont(g, size);
    let lines = wrapText(g, HINT, textWidth);
    if (lines.length > 4) {
      size = 11;
      setFont(g, size);
      lines = wrapText(g, HINT, textWidth);
    }
    layout.hintLines = lines;
    layout.hintSize = size;
    layout.hudFitted = '';

    keepBallInside();
  } finally {
    layingOut = false;
  }
}

function onResized(): void {
  // applyLayout() calls surface.setInsets(), which announces `resized` again when
  // the insets changed: that call arrives here while the layout is half done.
  if (layingOut) return;
  applyLayout();
  // A stopped loop draws nothing, and the canvas is only resized by begin().
  if (!loop.running) render(0);
}

// ---------------------------------------------------------------------------
// render(): one frame
// ---------------------------------------------------------------------------

function render(alpha: number): void {
  surface.begin();
  const view = surface.viewport;
  const seconds = (steps + alpha) * FIXED_DT;

  g.fillStyle = cachedLinearGradient(g, 'sky', 0, 0, 0, view.height, SKY_STOPS);
  g.fillRect(0, 0, view.width, view.height);

  // The world shakes; the HUD on top of it does not.
  g.save();
  shake.apply(g, view.width / 2, view.height / 2);
  starfield.draw(
    g,
    view,
    lerp(camera.prevX, camera.x, alpha),
    lerp(camera.prevY, camera.y, alpha),
    seconds,
    STAR_OPTIONS,
  );
  drawSafeArea(view);
  drawBall(alpha, seconds);
  particles.draw(g);
  g.restore();

  drawHud();
  drawPanel(view);
  if (userPaused) drawPausedOverlay(view);
}

function drawSafeArea(view: Viewport): void {
  const safe = view.safe;
  g.strokeStyle = SAFE_OUTLINE;
  g.lineWidth = 1;
  strokeRoundRect(g, safe.x + 3.5, safe.y + 3.5, safe.width - 7, safe.height - 7, 12);
}

function drawBall(alpha: number, seconds: number): void {
  const x = lerp(ball.prev.x, ball.pos.x, alpha);
  const y = lerp(ball.prev.y, ball.pos.y, alpha);
  const radius = BALL_RADIUS * ball.pulse;

  drawGlow(g, x, y, radius * 3.2, COLORS.ball, 0.5, true);

  g.strokeStyle = rgba(COLORS.accent, 0.55);
  g.lineWidth = 1.5;
  strokeDashedCircle(g, x, y, BALL_RADIUS + 9, 5, 7, -seconds * 24);

  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.lineWidth = 2;
  arrow(g, x, y, x + ball.vel.x * 0.2, y + ball.vel.y * 0.2, 7);
  g.stroke();

  g.fillStyle = COLORS.ball;
  fillCircle(g, x, y, radius);
  g.fillStyle = BALL_HIGHLIGHT;
  fillCircle(g, x - radius * 0.32, y - radius * 0.32, radius * 0.3);
}

function drawHud(): void {
  const hud = layout.hud;
  const button = layout.button;
  g.save();
  g.translate(hud.x, hud.y + slide.hud);

  // The gradient is defined in the bar's own coordinates, so it is built once
  // and still follows the bar while it slides in.
  g.fillStyle = cachedLinearGradient(g, 'hud', 0, 0, 0, hud.height, PANEL_STOPS);
  roundRectPath(g, 0, 0, hud.width, hud.height, 14);
  g.fill();
  g.strokeStyle = PANEL_EDGE;
  g.lineWidth = 1;
  g.stroke();

  // FPS readout. Fitting needs measuring, so it is redone only for a new text.
  const textWidth = hud.width - BUTTON_SIZE - 50;
  if (layout.hudFitted !== hudLine) {
    layout.hudFitted = hudLine;
    layout.hudSize = fitFontSize(g, hudLine, textWidth, 15, 9, 700);
  }
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  setFont(g, layout.hudSize, 700);
  g.fillStyle = COLORS.text;
  g.fillText(hudLine, 14, 15);
  setFont(g, 11);
  g.fillStyle = COLORS.textDim;
  g.fillText(countLine, 14, 31);

  // Shake gauge: how much trauma is left.
  const gaugeX = hud.width - BUTTON_SIZE - 18;
  const gaugeY = hud.height / 2;
  g.fillStyle = rgba(COLORS.edge, 0.35);
  ringSegment(g, gaugeX, gaugeY, 8, 12, 0, TAU);
  g.fill();
  if (shake.trauma > 0) {
    g.fillStyle = COLORS.hot;
    ringSegment(g, gaugeX, gaugeY, 8, 12, -Math.PI / 2, -Math.PI / 2 + TAU * shake.trauma);
    g.fill();
  }

  // Pause / play button.
  const bx = button.x - hud.x;
  const centreX = bx + BUTTON_SIZE / 2;
  const centreY = hud.height / 2;
  g.fillStyle = rgba(COLORS.edge, 0.3);
  fillRoundRect(g, bx + 6, 6, BUTTON_SIZE - 12, hud.height - 12, 9);
  g.fillStyle = COLORS.text;
  if (userPaused) {
    regularPolygon(g, centreX + 1, centreY, 8, 3, Math.PI / 2);
    g.fill();
  } else {
    fillRoundRect(g, centreX - 6, centreY - 7, 4, 14, 1.5);
    fillRoundRect(g, centreX + 2, centreY - 7, 4, 14, 1.5);
  }
  g.restore();
}

function drawPanel(view: Viewport): void {
  const panel = layout.panel;
  g.save();
  g.translate(panel.x, panel.y + slide.panel);
  g.fillStyle = cachedLinearGradient(g, 'panel', 0, 0, 0, panel.height, PANEL_STOPS);
  // Rounded on top only: the panel grows out of the bottom edge of the screen.
  roundRectPath(g, 0, 0, panel.width, panel.height + 40, [18, 18, 0, 0]);
  g.fill();
  g.strokeStyle = PANEL_EDGE;
  g.lineWidth = 1;
  g.stroke();

  const lines = layout.hintLines;
  const lineHeight = layout.hintSize + 4;
  setFont(g, layout.hintSize);
  g.textBaseline = 'middle';
  g.fillStyle = COLORS.textDim;
  const blockTop = (PANEL_HEIGHT - lines.length * lineHeight) / 2 + lineHeight / 2;
  drawTextBlock(g, lines, view.width / 2, blockTop, lineHeight, 'center');
  g.restore();
}

function drawPausedOverlay(view: Viewport): void {
  g.fillStyle = DIM;
  g.fillRect(0, 0, view.width, view.height);

  const title = 'Paused';
  const note = 'Tap the play button or press P';
  setFont(g, 13);
  const width = Math.min(view.width - 32, Math.max(200, measureCached(g, note) + 48));
  const height = 86;
  const x = (view.width - width) / 2;
  const y = (view.height - height) / 2;
  g.fillStyle = cachedLinearGradient(g, 'paused', 0, y, 0, y + height, PANEL_STOPS);
  roundRectPath(g, x, y, width, height, 16);
  g.fill();
  g.strokeStyle = PANEL_EDGE;
  g.lineWidth = 1;
  g.stroke();

  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = COLORS.text;
  setFont(g, 22, 700);
  g.fillText(title, view.width / 2, y + 32);
  g.fillStyle = COLORS.textDim;
  setFont(g, 13);
  g.fillText(note, view.width / 2, y + 60);
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

applyLayout();
ball.pos.x = ballArea.x + ballArea.width / 2;
ball.pos.y = ballArea.y + ballArea.height / 2;
ball.prev.x = ball.pos.x;
ball.prev.y = ball.pos.y;
aimBall();

timers.every(KICK_SECONDS, kickBall);
timers.every(0.25, refreshHudText);
tweens.to(slide, { hud: 0 }, 0.5, SLIDE_IN);
tweens.to(slide, { panel: 0 }, 0.6, SLIDE_IN);
refreshHudText();

surface.resized.connect(onResized);
pointer.down.connect(onPointerDown);
pointer.move.connect(onPointerMove);
pointer.up.connect(onPointerUp);
keys.pressed.connect(onKeyPressed);

function applyMotionPreference(reduced: boolean): void {
  shake.setEnabled(!reduced);
  STAR_OPTIONS.twinkle = !reduced;
}
applyMotionPreference(prefersReducedMotion());
onMediaChange(REDUCED_MOTION_QUERY, applyMotionPreference);

onVisibilityChange((visible) => {
  pageHidden = !visible;
  applyRunState();
});

audio.setVolumes({ master: 0.9, music: 0.6, sfx: 1 });
audio.setMusic('drift');

if (MANUAL) render(0);
else loop.start();

window.__demo = {
  ready: true,
  stats: loop.stats,
  get particleCount() {
    return particles.count;
  },
  stateHash,
  advance(count: number): void {
    loop.advance(count);
    // Steps taken by hand belong to no frame.
    updatesThisFrame = 0;
    if (!loop.running) render(0);
  },
  get running() {
    return loop.running;
  },
  get paused() {
    return userPaused;
  },
  get steps() {
    return steps;
  },
  get frames() {
    return frames;
  },
  pacing,
  get ball() {
    return { x: ball.pos.x, y: ball.pos.y, radius: BALL_RADIUS };
  },
  get viewport() {
    return surface.viewport;
  },
  tier,
  get activePointers() {
    return pointer.active.size;
  },
  input,
  get shakeTrauma() {
    return shake.trauma;
  },
  get shakeOffset() {
    return Math.abs(shake.offsetX) + Math.abs(shake.offsetY) + Math.abs(shake.angle);
  },
  get audioUnlocked() {
    return audio.unlocked;
  },
  get taps() {
    return taps;
  },
  errors,
  snapshot(): BallSnapshot {
    return {
      steps,
      x: ball.pos.x,
      y: ball.pos.y,
      vx: ball.vel.x,
      vy: ball.vel.y,
      pulse: ball.pulse,
      bounces: ball.bounces,
      kicks: ball.kicks,
    };
  },
  resetStats(): void {
    loop.resetStats();
    frames = 0;
    pacing.none = 0;
    pacing.one = 0;
    pacing.two = 0;
    pacing.more = 0;
  },
  render(): void {
    render(0);
  },
};
