# Psyche: Pocket Missions

Four small games about a big journey: NASA's Psyche mission to a metal-rich asteroid, made for the
[Psyche Capstone Web-based Game Portal](https://gameportal.missiontopsyche.org/) by Team 10
(Penn State Behrend, Computer Science and Software Engineering, Class of 2027).

| Mission            | Mission phase              | Play style           | What you learn                                                                                                                           |
| ------------------ | -------------------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **Cruise Control** | The long cruise, 2023-2029 | Real-time management | Sunlight fades with distance; the gentle electric thrusters, xenon and power budget; checking in with Earth; the real 2025 valve problem |
| **Gravity Assist** | Mars flyby, May 2026       | Precision steering   | Passing behind a planet gives free speed; tiny early nudges beat late big ones; navigation knowledge sharpens on approach                |
| **Laser Link**     | Laser demo, 2023-2025      | Tracking arcade      | Laser vs radio; light takes time, so you aim where Earth's telescope will be; farther means slower data                                  |
| **Orbit Ops**      | Science orbits, 2029-2031  | Turn-based planning  | The four science orbits and their instruments; why sunlight decides the order; what the clues say Psyche may be                          |

Every session runs **briefing -> play (pausable) -> outcome**. The briefing tells the real story, shows how
to play, lets you tap the spacecraft's parts to learn what they do, and asks one quick question. The
**Mission Library** holds a spacecraft explorer, a log of every fact you have discovered, and the credits.

The game is **mobile-first** (portrait phones from 320 px wide, touch), also plays with mouse and keyboard,
downloads only about 230 kB in total and runs fully in the browser with no server.

---

## Quick start

Requirements: [Node.js](https://nodejs.org/) 22 or newer (includes npm) and Git. Any editor works;
Visual Studio Code with the Biome extension is recommended.

```sh
git clone <repository-url>
cd <repository-folder>
npm install            # once
npx playwright install # once, only needed for the browser tests
npm run dev            # starts the game at http://localhost:5173 with live reload
```

To try it on a phone, connect the phone to the same Wi-Fi and open the "Network" address that
`npm run dev` prints.

| Command                           | What it does                                                             |
| --------------------------------- | ------------------------------------------------------------------------ |
| `npm run dev`                     | Development server with live reload (test hooks enabled)                 |
| `npm test`                        | All unit tests (Vitest), including game balance tests with scripted bots |
| `npm run test:e2e`                | Browser tests (Playwright) in Chromium, WebKit (Safari) and Firefox      |
| `npm run lint` / `npm run format` | Check / fix formatting and lint rules (Biome)                            |
| `npm run typecheck`               | TypeScript compiler in strict mode                                       |
| `npm run build`                   | Production build into `dist/` (what goes on the portal)                  |
| `npm run preview`                 | Serve the production build locally                                       |
| `npm run check`                   | Everything above that must pass before merging                           |

### Developing one game in isolation

The **game sandbox** runs a single mini-game with the real game services but without the menus, plus a
read-out of everything the game reports (meters, progress, score, teaching moments, outcome):

```
http://localhost:5173/tests/e2e/fixtures/game-sandbox/index.html?game=laser-link&seed=7
```

Options: `seed=<n>` (same seed = same game), `brief=1`, `relaxed=1`, `quality=low`, `motion=reduce`,
`hud=0`. Keys: **P** pause/resume, **R** restart, **W**/**L** let the bot win/lose.

Other fixtures: `tests/e2e/fixtures/art-gallery/` (every drawing in the art library),
`tests/e2e/fixtures/ui-gallery/?story=<id>` (screens with mock data), `tests/e2e/fixtures/engine-demo/`
and `tests/e2e/fixtures/portal-embed/` (a replica of the portal's game page).

---

## Deploying to the portal

```sh
npm run build
```

`dist/` then contains everything: `index.html` and hashed JavaScript/CSS files. All paths are
relative, so the folder can be served from any path, for example a GitHub Pages site of the capstone
organisation. No special server headers are needed. Each mini-game is a separate file that is only
downloaded when the player picks it.

**Portal listing.** The portal labels a game "Mobile" only if its id contains the word _mobile_, so list it
as **"Psyche: Pocket Missions - Mobile Edition"**. See [`docs/portal-submission.md`](docs/portal-submission.md)
for the metadata, description and thumbnail.

**Embedding.** On a phone the portal shows games in a small landscape frame (about 366 x 220 px) with its
own full-screen button over the top-right corner. The game shows a "tap the full-screen button to play"
card while the frame is too small and keeps that corner free of controls.

---

## How the code is organised

The layered architecture from the design report (section 6.1) is kept. Each layer only imports from the
layers below it, and `tests/unit/architecture.test.ts` fails if that ever changes.

```
src/
  main.ts       Composition root: builds the services and mounts the interface (the only file that knows every layer)
  ui/           PRESENTATION: DOM screens (menu, briefing, HUD, pause, settings, outcome, library) and the UI kit
  logic/        GAME LOGIC (shared): state machine, settings, save data, objective tracker, input handler, session controller
  games/<id>/   GAME LOGIC (per game): logic/ = pure, deterministic rules + bots; view/ = canvas scene and controls
  content/      CONTENT / DATA: every word the player reads, all mission facts with sources, colours, procedural art
  engine/       ENGINE / PLATFORM: fixed-step loop, canvas surface, pointer/keyboard, audio synthesis, rng, storage
tests/
  unit/         Project-wide guards: architecture, browser compatibility, colour contrast
  e2e/          Playwright tests and test fixtures (sandbox, galleries, portal replica)
docs/           Deviations from the design report, portal submission notes
```

Rules that keep it working:

- **Calls go down, signals go up.** Screens call services and listen to their signals; a mini-game talks to the
  rest of the app only through the `SessionApi` it is given (`src/logic/api.ts`).
- **Game rules are pure.** `src/games/<id>/logic` has no DOM, no clocks and no `Math.random()`: the same seed and
  the same inputs always give the same result (SNFR-08). Scripted bots play thousands of sessions in the balance
  tests to prove each game is winnable and fair.
- **All text lives in `src/content`.** That is the one folder the sponsor reviews (SNFR-13/14). Every mission
  fact cites an official source; `src/content/content.test.ts` checks sources, wording (for example "metal-rich",
  never "made of metal"; a science mission, not mining) and reading level.
- **Minimum browsers:** Chrome 90, Firefox 90, Safari 16.4 (iOS 16.4). TypeScript targets ES2021 and
  `tests/unit/compat.test.ts` rejects newer browser APIs and CSS features.

### Adding or changing content

- Mission facts and explanations: `src/content/psyche/topics.ts` and `src/content/games/<id>.ts` (topics, quiz,
  briefing, outcomes). Add the source to `src/content/psyche/sources.ts`.
- Interface words: `src/content/ui/*.ts`. Colours and glass materials: `src/content/theme.ts` (every
  text/background pair is contrast-tested, including text on glass).
- Run `npm test` afterwards: the content tests explain any rule you broke.

### Visual design

The look is calm and minimal, modelled on Apple's Human Interface Guidelines: near-black space, frosted-glass
panels for everything that floats (HUD, control decks, bars, sheets), the device's system font in sentence case,
one blue tint for what the player controls, one amber highlight for the goal, and green/orange/red for status
only. The rules are written at the top of `src/ui/styles/base.css`; the tokens are in `src/content/theme.ts`.
Glass falls back to solid panels where a browser cannot blur (Firefox before 103), at low graphics quality and
in high contrast.

### Coding conventions

TypeScript in strict mode; formatting and linting by Biome (2-space indent, single quotes, semicolons, 100-column
lines). `camelCase` for variables and functions, `PascalCase` for classes and types, `UPPER_SNAKE_CASE` for
constants, `kebab-case` file names, a doc comment on every export, no `any`. `npm run format` fixes most issues.

---

## Accessibility

Built to WCAG 2.2 AA: all text is real HTML (screen readers, zoom), full keyboard play, visible focus,
announcements for warnings and results, colour never the only signal, 48 px touch targets, and settings for
reduced motion, high contrast, larger text and a relaxed pace. Text on frosted glass is checked for 4.5:1
contrast against the brightest picture that may lie behind it. Layouts are tested at 360 x 800, 390 x 844,
414 x 896, 360 x 640 and 320 x 568.

## Credits

Team 10: Dylan Dunmire, Dan Vanicek, Sergej Stojanovic, Angel Zayas Valentin. Course instructor: Naseem Ibrahim.
Faculty advisor: Aiman Munir. Project mentor: Cassie Bowman. Sponsor: NASA Psyche mission, Psyche Student
Collaborations.

Designed and built with substantial help from AI tools (Anthropic's Claude) under the direction of the team;
every mission fact was checked against official NASA, JPL and mission-website sources.

Third-party material: [Lucide](https://lucide.dev) icons (ISC licence). Text is set in each device's own system
font, so no font files are shipped. All artwork is drawn by code and all sound is synthesized; no NASA imagery is
used. Pictures of the asteroid are an artist's concept: nobody has
seen it up close yet.

## Acknowledgement

This work was created in partial fulfillment of the Pennsylvania State University, The Behrend College Capstone Course “[COURSE NUMBER].” The work is a result of the Psyche Student Collaborations component of NASA’s Psyche Mission (https://psyche.ssl.berkeley.edu). “Psyche: A Journey to a Metal World” [Contract number NNM16AA09C] is part of the NASA Discovery Program mission to solar system targets. Trade names and trademarks of ASU and NASA are used in this work for identification only. Their usage does not constitute an official endorsement, either expressed or implied, by Arizona State University or National Aeronautics and Space Administration. The content is solely the responsibility of the authors and does not necessarily represent the official views of ASU or NASA.

> Replace `[COURSE NUMBER]` (here and in `src/content/about.ts`) with the course number before publishing.
