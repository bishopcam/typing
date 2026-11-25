# typing roguelike

A typing game that will become a roguelike. Phase 1 is the core loop: a 30-second run chasing a pace box (the "ghost"), then a Balatro-style scoring tally, then progress toward a level target.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # core logic tests
npm run sim        # headless balance report, e.g. npm run sim -- 80 score.streakAdd=0.4
```

## Controls

- Type the words; space submits a word, backspace fixes the current word, option/ctrl+backspace clears it.
- Tab restarts the run, Esc goes back to the title.
- Menus are typed: type `start` / `next` / `retry` and press space.
- Backtick (`` ` ``) opens the tuning panel. Every number in `src/tuning.ts` is live there, plus autoplay (a bot typist), a fake-lead slider for testing effects, and preset save/copy/paste.

## Where things live

- `src/core/` — pure logic, no rendering: typing engine, rows, ghost timeline (`pace/model.ts`), skill profile and anti-sandbagging (`pace/profile.ts`), tension and catch-up detection, scoring rules, levels, bot + sims.
- `src/render/` — Pixi drawing: typing view, behind/catch-up/fire effects, tally physics, splashes, slot-reel counters, typed menu.
- `src/scenes/` — title, typing (also the first-launch intro), tally.
- `src/tuning.ts` — every tunable number.
