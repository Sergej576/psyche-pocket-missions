/**
 * GAME SANDBOX - run ONE mini-game with the real logic services, without the menus.
 *
 * Open with the dev server running:
 *   http://localhost:5173/tests/e2e/fixtures/game-sandbox/index.html?game=laser-link&seed=7
 *
 * Query options
 *   game=<id>      cruise-control | gravity-assist | laser-link | orbit-ops (default: the first)
 *   seed=<n>       session seed (default: random)
 *   brief=1        stay in the briefing state instead of starting play at once
 *   relaxed=1      turn the "Relaxed pace" setting on
 *   quality=low    force low graphics quality
 *   motion=reduce  turn "Reduce motion" on
 *   hud=0          hide the debug read-out (for clean screenshots)
 *
 * The debug read-out at the top lists everything the game reports through its
 * SessionApi (meters, progress, score, objective, toasts, topics, milestones), so
 * a game can be built and checked before the real HUD exists. The real app shows
 * the same game inside the game screen; nothing here is used in production.
 *
 * window.__PSYCHE_TEST__ is available as in the app (dev builds only).
 */

import '@/ui/styles/base.css';
import '@/ui/styles/kit.css';
import { CONTENT } from '@/content';
import { isGameId } from '@/content/model';
import { createAudioEngine } from '@/engine/audio';
import { GAME_LOADERS } from '@/games/registry';
import { GameState, type SessionView } from '@/logic/api';
import { createLogicServices } from '@/logic/create-services';
import { installTestHooks } from '@/logic/test-hooks';
import { configureKit } from '@/ui/kit';

const params = new URLSearchParams(window.location.search);
const requested = params.get('game');
const gameId = isGameId(requested) ? requested : 'cruise-control';
const seedText = params.get('seed');
const showHud = params.get('hud') !== '0';

// --- Page structure -----------------------------------------------------------

const root = document.getElementById('sandbox') as HTMLElement;
root.className = 'pm-app';
root.style.cssText = 'position:fixed;inset:0;display:flex;justify-content:center;';
// The same custom properties, on the same element (the page root), as the app
// root's applyTheme() (src/ui/app.ts), and the same marker for graphics quality.
for (const [name, value] of Object.entries(CONTENT.theme.css)) {
  document.documentElement.style.setProperty(name, value);
}

const stage = document.createElement('div');
stage.style.cssText =
  'position:relative;width:100%;max-width:560px;height:100%;overflow:hidden;' +
  `background:linear-gradient(${CONTENT.theme.ui.space1},${CONTENT.theme.ui.space2});`;
root.appendChild(stage);

const canvas = document.createElement('canvas');
canvas.style.cssText =
  'position:absolute;inset:0;width:100%;height:100%;touch-action:none;display:block;';
canvas.setAttribute('aria-label', 'Game');
const overlay = document.createElement('div');
overlay.style.cssText = 'position:absolute;inset:0;pointer-events:none;';
const panel = document.createElement('div');
panel.style.cssText = 'position:absolute;left:0;right:0;bottom:0;';
const hud = document.createElement('pre');
hud.style.cssText =
  'position:absolute;left:0;right:0;top:0;margin:0;padding:6px 8px;font:11px/1.35 ui-monospace,Menlo,monospace;' +
  'background:rgba(4,4,6,0.82);color:#c9c9d1;white-space:pre-wrap;pointer-events:none;max-height:38%;overflow:hidden;';
if (!showHud) hud.style.display = 'none';
const log = document.createElement('div');
log.style.cssText =
  'position:absolute;right:6px;top:40%;width:52%;font:11px/1.3 ui-monospace,Menlo,monospace;color:#f2c56b;' +
  'pointer-events:none;text-shadow:0 1px 2px #000;';
if (!showHud) log.style.display = 'none';
stage.append(canvas, overlay, panel, hud, log);

// --- Services ----------------------------------------------------------------

const audio = createAudioEngine();
configureKit({ playTap: () => audio.sfx('ui.tap'), strings: CONTENT.ui.menu.kit });
const logic = createLogicServices({
  audio,
  loaders: GAME_LOADERS,
  content: CONTENT,
  messages: { loadFailed: 'Load failed', crashed: 'Crashed' },
});
installTestHooks(logic);
const { state, settings, sessions } = logic;
if (params.get('relaxed') === '1') settings.set('relaxedPace', true);
if (params.get('quality') === 'low') settings.set('quality', 'low');
if (params.get('motion') === 'reduce') settings.set('reducedMotion', 'on');
// The app root keeps this marker up to date (src/ui/app.ts): low quality draws glass as plain panels.
const markQuality = (): void => root.setAttribute('data-quality', settings.game.quality);
markQuality();
settings.changed.connect(markQuality);
if (seedText !== null && seedText !== '' && Number.isFinite(Number(seedText))) {
  sessions.setNextSeed(Number(seedText));
}
window.addEventListener('pointerdown', () => audio.unlock(), { once: false, capture: true });
window.addEventListener('keydown', () => audio.unlock(), { capture: true });

// --- Insets: the debug read-out is NOT counted, so the game sees the real HUD height (~104 px) ---

const REAL_HUD_HEIGHT = 104;
const applyInsets = (): void => {
  sessions.setInsets({ top: REAL_HUD_HEIGHT, right: 0, bottom: panel.offsetHeight, left: 0 });
};
new ResizeObserver(applyInsets).observe(panel);

sessions.attachSurface({ canvas, panel, overlay });
applyInsets();

// --- Debug read-out ------------------------------------------------------------

const lines: string[] = [];
const pushLog = (text: string): void => {
  lines.unshift(text);
  lines.length = Math.min(lines.length, 8);
  log.textContent = lines.join('\n');
};

let view: SessionView | null = null;
const renderHud = (): void => {
  const snap = state.snapshot;
  const parts = [`${gameId}  state=${snap.state}  status=${sessions.status}`];
  if (view !== null) {
    parts.push(
      `seed=${view.seed}  progress=${(view.progress * 100).toFixed(1)}%  score=${view.score}  t=${view.elapsed.toFixed(1)}s`,
      `objective: ${view.objective}`,
    );
    for (const r of view.resources) {
      parts.push(
        `  ${r.def.id.padEnd(10)} ${r.value.toFixed(r.def.decimals ?? 0)}/${r.def.max} ${r.def.unit ?? ''} [${r.level}]`,
      );
    }
  }
  if (snap.outcome !== null) {
    const o = snap.outcome;
    parts.push(
      `OUTCOME ${o.result} (${o.reasonId}) score=${o.score} medal=${o.medal} time=${o.elapsedSeconds.toFixed(1)}s`,
    );
    for (const line of o.stats) parts.push(`  ${line.label}: ${line.value}`);
  }
  const stats = sessions.stats;
  if (stats !== null)
    parts.push(
      `fps=${stats.fps.toFixed(0)} avg=${stats.averageFps.toFixed(0)} worst=${stats.worstFrameMs.toFixed(1)}ms`,
    );
  hud.textContent = parts.join('\n');
};
window.setInterval(renderHud, 250);

const bind = (next: SessionView | null): void => {
  view = next;
  if (next === null) return;
  next.toastRequested.connect(({ text, tone }) => pushLog(`toast[${tone}] ${text}`));
  next.topicRaised.connect(({ topicId, blocking }) =>
    pushLog(`topic${blocking ? '(blocking)' : ''} ${topicId}`),
  );
  next.milestoneReached.connect((text) => pushLog(`milestone ${text}`));
  next.warning.connect(({ resource, level }) => pushLog(`warning ${resource.def.id} ${level}`));
  next.actionRejected.connect((text) => pushLog(`rejected ${text ?? ''}`));
};
sessions.currentChanged.connect(bind);
bind(sessions.current);

// --- Flow: start the game and (unless brief=1) begin play once it is ready ------

sessions.statusChanged.connect((status) => {
  if (
    status === 'ready' &&
    state.snapshot.state === GameState.INSTRUCTIONS &&
    params.get('brief') !== '1'
  ) {
    state.dispatch({ type: 'BEGIN_PLAY' });
  }
});
state.changed.connect(({ to }) => pushLog(`state -> ${to}`));

// Keyboard helpers for manual testing: P pause/resume, R restart, W/L autoplay win/lose.
window.addEventListener('keydown', (event) => {
  if (event.code === 'KeyP') {
    state.dispatch({ type: state.snapshot.state === GameState.PAUSED ? 'RESUME' : 'PAUSE' });
  } else if (event.code === 'KeyR') {
    state.dispatch({ type: 'RESTART' });
  } else if (event.code === 'KeyW' || event.code === 'KeyL') {
    sessions.debugAutoplay(event.code === 'KeyW' ? 'win' : 'lose');
  }
});

state.dispatch({ type: 'START_GAME', gameId });
