import { Pane } from 'tweakpane';
import type { Game } from '../game';
import { T, changedTuning, exportTuning, importTuning, persistableTuning, resetTuning } from '../tuning';

const OPTIONS: Record<string, Record<string, unknown>> = {
  'run.wordList': { 'english-200': 'english-200', 'english-500': 'english-500', hemingway: 'hemingway' },
  'catchup.preset': { flash: 'flash', none: 'none' },
};

const RANGES: Record<string, { min: number; max: number; step?: number }> = {
  'debug.autoplayPct': { min: 0.5, max: 2, step: 0.05 },
  'debug.autoplayErr': { min: 0, max: 0.2, step: 0.005 },
  'debug.fakeLead': { min: -4, max: 4, step: 0.05 },
  'ghost.speedMult': { min: 0.5, max: 1.5, step: 0.01 },
  'fire.cell': { min: 2, max: 12, step: 1 },
  'lab.labLevel': { min: 0, max: 1, step: 0.01 },
  'lab.labTier': { min: 0, max: 3, step: 0.01 },
  'particles.density': { min: 0, max: 3, step: 0.05 },
  'particles.max': { min: 100, max: 50000, step: 100 },
  'leash.limitSec': { min: 1, max: 10, step: 0.1 },
  'fire.sharpAlpha': { min: 0, max: 1, step: 0.01 },
  'fire.blur': { min: 0, max: 30, step: 0.5 },
  'text.wordsPerRow': { min: 5, max: 16, step: 1 },
  'audio.master': { min: 0, max: 1, step: 0.01 },
  'modifiers.injectRate': { min: 0, max: 1, step: 0.01 },
  'modifiers.doubleRate': { min: 0, max: 1, step: 0.01 },
};

/** Live tuning panel bound to the T object. Toggle with the backtick key. */
export function createPanel(game: Game) {
  const el = document.getElementById('panel')!;
  const pane = new Pane({ container: el, title: 'tuning  ( ` to toggle )' });

  const live = pane.addFolder({ title: 'live', expanded: true });
  live.addBinding(game.stats, 'fps', { readonly: true, view: 'graph', min: 0, max: 150 });
  live.addBinding(game.stats, 'gapMs', { readonly: true, format: (v: number) => `${v > 0 ? 'behind' : 'ahead'} ${Math.abs(v / 1000).toFixed(2)}s` });
  live.addBinding(game.stats, 'tension', { readonly: true, view: 'graph', min: -1, max: 1 });
  live.addBinding(game.stats, 'director', { readonly: true });
  live.addBinding(game.stats, 'particles', { readonly: true, format: (v: number) => v.toFixed(0) });
  live.addBinding(game.stats, 'ghostWpm', { readonly: true, format: (v: number) => v.toFixed(1) });
  live.addBinding(game.stats, 'wpm', { readonly: true, format: (v: number) => v.toFixed(1) });
  live.addBinding(game.stats, 'baseline', { readonly: true, format: (v: number) => v.toFixed(1) });

  // Tweaks: see what you've changed, make it permanent (writes src/tuning.ts), or undo back to it.
  const tweaks = pane.addFolder({ title: 'tweaks', expanded: true });
  const tw = { changed: 'none', status: '' };
  tweaks.addBinding(tw, 'changed', { readonly: true, multiline: true, rows: 3 });
  tweaks.addBinding(tw, 'status', { readonly: true });
  const refreshChanged = () => {
    const c = changedTuning();
    tw.changed = c.length ? `${c.length}: ${c.join(', ')}` : 'none';
  };
  setInterval(refreshChanged, 400);
  if (import.meta.env.DEV) {
    tweaks.addButton({ title: 'make permanent (write to tuning.ts)' }).on('click', async () => {
      const c = changedTuning();
      if (!c.length) {
        tw.status = 'nothing to save';
        return;
      }
      tw.status = 'saving…';
      try {
        const res = await fetch('/__tuning/save', { method: 'POST', body: JSON.stringify(persistableTuning()) });
        const data = await res.json();
        tw.status = res.ok ? `saved ${data.changed.length} to tuning.ts (reloading)` : `failed: ${data.error}`;
      } catch (e) {
        tw.status = `failed: ${e}`;
      }
    });
  }
  tweaks.addButton({ title: 'undo tweaks (back to saved values)' }).on('click', () => {
    resetTuning();
    pane.refresh();
    refreshChanged();
    tw.status = 'reset to saved values';
  });

  const actions = pane.addFolder({ title: 'actions', expanded: false });
  actions.addButton({ title: 'copy tuning JSON' }).on('click', () => navigator.clipboard?.writeText(exportTuning()));
  actions.addButton({ title: 'paste tuning JSON' }).on('click', async () => {
    try {
      importTuning(await navigator.clipboard.readText());
      pane.refresh();
    } catch {}
  });
  actions.addButton({ title: 'reset profile (replays intro)' }).on('click', () => {
    game.resetProfile();
    game.run = null;
    game.goto('title');
  });
  actions.addButton({ title: 'fire lab (tune the fire)' }).on('click', () => {
    game.run = null;
    game.goto('firelab');
  });
  actions.addButton({ title: 'douse fire (in fire lab)' }).on('click', () => {
    const lab = game.current as unknown as { douse?: () => void };
    if (game.currentName === 'firelab' && lab.douse) lab.douse();
  });
  actions.addButton({ title: 'title screen' }).on('click', () => {
    game.run = null;
    game.goto('title');
  });

  for (const section of Object.keys(T) as (keyof typeof T)[]) {
    const folder = pane.addFolder({ title: section, expanded: section === 'debug' });
    const obj = T[section] as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      const path = `${section}.${key}`;
      const opts: Record<string, unknown> = {};
      if (OPTIONS[path]) opts.options = OPTIONS[path];
      if (RANGES[path]) Object.assign(opts, RANGES[path]);
      try {
        folder.addBinding(obj, key, opts);
      } catch {}
    }
  }

  const toggle = () => el.classList.toggle('open');
  return { pane, toggle };
}
