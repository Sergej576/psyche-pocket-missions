# Portal submission sheet

What the Psyche Capstone Web-based Game Portal needs to list the game. The portal keeps one record per game in
`/data/games.js` (fields: `id, title, thumbnail, difficulty, genre, age, class, gtype, video, credits, src, description`);
the portal maintainer adds it, so send them these values. Confirm the details with the sponsor first.

| Field | Value | Notes |
| --- | --- | --- |
| `id` / `title` | `Psyche: Pocket Missions — Mobile Edition` | The portal shows a game under **Device Type: Mobile** only if its id contains the word "mobile" (checked in the portal's `app.js`, Nov 2026). The card title is the id with hyphens turned into spaces. |
| `src` | `https://<org>.github.io/<repository>/` | Any static host works; all paths in `dist/` are relative. Must be https. |
| `difficulty` | `Medium` | Allowed: Easy, Medium, Hard. Each mission has a relaxed-pace setting. |
| `genre` | `Simulation` | Allowed: Arcade, Adventure, Simulation, Trivia, AR Experience. Two missions are arcade-style and two are strategy/simulation. |
| `age` | `Middle School` | Allowed: Elementary, Middle School, High School. The text is written for ages 13 and up. |
| `class` | The 2026-27 class label (for example `Gold - 2027`) | The portal's filter list must gain the new class; ask the maintainer. |
| `gtype` | (lower-case class name, as for other entries) | |
| `credits` | Dylan Dunmire, Dan Vanicek, Sergej Stojanovic, Angel Zayas Valentin | |
| `thumbnail` | `docs/portal/thumbnail.png` (1280 x 800 PNG) | Shown at 16:10 with `object-fit: cover`, centred; keep the subject in the middle. |
| `video` | optional | |

## Description (portal card)

> Four small games about NASA's Psyche mission to a metal-rich asteroid. Share fading sunlight on the long cruise,
> aim the Mars flyby, keep a laser link on Earth, and plan the science orbits to work out what Psyche may be.
> Made for phones; also plays with mouse and keyboard.

## Before publishing

- Replace `[COURSE NUMBER]` in `src/content/about.ts` (and in `README.md`) with the course number for the
  required acknowledgement text.
- Run `npm run check` and `npm run test:e2e`, then `npm run build` and publish the contents of `dist/`.
- Open the published address inside the portal's game page on a real iPhone and a real Android phone: in the small
  frame the game asks you to tap the full-screen button; in full screen it plays.
