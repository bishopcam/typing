import { Pane } from 'tweakpane';
import type { Game } from '../game';
import { report, serialize } from '../core/analytics/analytics';
import { FLAME_NAMES, FLAME_STAGES } from '../render/fx/pixelFire';
import { T, changedTuning, defaultTuning, exportTuning, importTuning, persistableTuning, resetTuning } from '../tuning';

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
  'meter.markGrowth': { min: 1, max: 3, step: 0.05 },
  'particles.density': { min: 0, max: 3, step: 0.05 },
  'particles.max': { min: 100, max: 50000, step: 100 },
  'leash.limitSec': { min: 1, max: 10, step: 0.1 },
  'text.wordsPerRow': { min: 5, max: 16, step: 1 },
  'audio.master': { min: 0, max: 1, step: 0.01 },
  'modifiers.injectRate': { min: 0, max: 1, step: 0.01 },
  'modifiers.doubleRate': { min: 0, max: 1, step: 0.01 },
};

/** Ranges for each flame stage's settings (fireEmber … fireJet). */
const STAGE_RANGES: Record<string, { min: number; max: number; step?: number }> = {
  cool: { min: 0, max: 0.4, step: 0.005 },
  core: { min: 0, max: 1, step: 0.01 },
  embers: { min: 0, max: 400, step: 1 },
  drift: { min: 0, max: 1, step: 0.01 },
  speed: { min: 0.25, max: 4, step: 0.05 },
  flicker: { min: 0, max: 0.6, step: 0.01 },
  blur: { min: 0, max: 30, step: 0.5 },
  alpha: { min: 0, max: 1, step: 0.01 },
  fill: { min: 0, max: 1, step: 0.01 },
  spread: { min: 0, max: 4, step: 0.1 },
  base: { min: 0, max: 1, step: 0.01 },
  baseRows: { min: 1, max: 8, step: 1 },
  contrast: { min: 0.3, max: 3, step: 0.05 },
  sparkBurnRate: { min: 0, max: 80, step: 0.5 },
  sparkCount: { min: 0, max: 6, step: 0.05 },
  sparkFlicker: { min: 0, max: 0.6, step: 0.01 },
  tintMix: { min: 0, max: 1, step: 0.01 },
  sparkRate: { min: 0, max: 60, step: 0.5 },
  sparkLife: { min: 0.05, max: 2, step: 0.01 },
  sparkRise: { min: 0, max: 600, step: 5 },
  sparkSpread: { min: 0, max: 400, step: 5 },
  sparkGravity: { min: 0, max: 2000, step: 10 },
  sparkSize: { min: 0.5, max: 4, step: 0.1 },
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
  tweaks.addBinding(tw, 'changed', { readonly: true, multiline: true, rows: 5 });
  tweaks.addBinding(tw, 'status', { readonly: true });
  // every tuning binding, so a changed one can show what it was: "cool (was 0.14)"
  const tuned: { binding: { label?: string | null }; section: string; key: string; shown: boolean }[] = [];
  const fmt = (v: unknown) => (typeof v === 'number' ? String(Number(v.toPrecision(4))) : String(v));
  const refreshChanged = () => {
    const c = changedTuning();
    const t = T as unknown as Record<string, Record<string, unknown>>;
    tw.changed = c.length
      ? c.map((p) => {
          const [s, k] = p.split('.');
          return `${p}: ${fmt(defaultTuning(s, k))} → ${fmt(t[s][k])}`;
        }).join('\n')
      : 'none';
    for (const b of tuned) {
      const def = defaultTuning(b.section, b.key);
      const changed = def !== undefined && def !== t[b.section][b.key];
      if (changed === b.shown) continue;
      b.shown = changed;
      b.binding.label = changed ? `${b.key} (was ${fmt(def)})` : b.key;
    }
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

  // Analytics: a live summary of recent runs for tuning, plus export / reset.
  const an = pane.addFolder({ title: 'analytics (last 20 runs)', expanded: false });
  const av = { race: '', you: '', heat: '', keys: '', life: '', status: '' };
  an.addBinding(av, 'race', { readonly: true, multiline: true, rows: 5 });
  an.addBinding(av, 'you', { readonly: true, multiline: true, rows: 4 });
  an.addBinding(av, 'heat', { readonly: true, multiline: true, rows: 2 });
  an.addBinding(av, 'keys', { readonly: true, multiline: true, rows: 4 });
  an.addBinding(av, 'life', { readonly: true, multiline: true, rows: 3 });
  an.addBinding(av, 'status', { readonly: true });
  const refreshAnalytics = () => {
    if (!an.expanded) return; // only computed while you're looking at it
    const r = report(game.analytics);
    av.race = [
      `ahead ${r.aheadPct}% of the run`,
      `lead mean ${r.leadMean}s, low ${r.leadMin}s`,
      `snapped ${r.snapRate}% · quit ${r.quitRate}%`,
      `catch-ups ${r.catchups}/run`,
      `score ${r.goalPct}% of level goal`,
    ].join('\n');
    av.you = [
      `${r.wpm} wpm (p25 ${r.wpmP25} p75 ${r.wpmP75})`,
      `acc ${r.acc}% · cons ${r.cons}%`,
      `perfect words ${r.perfect}%`,
      `ghost baseline ${game.profile.baseline?.toFixed(1) ?? '—'}`,
    ].join('\n');
    av.heat = `glow/fire/violet/jet ${r.tiers.slice(1).join('/')}%\ndoused ${r.douses}/run`;
    av.keys = [
      'slowest keys',
      r.slowKeys.join(', ') || '— (needs more runs)',
      'slowest pairs',
      r.slowPairs.join(', ') || '— (needs more runs)',
    ].join('\n');
    const L = r.lifetime;
    av.life = [
      `${L.started} runs: ${L.done} done, ${L.snaps} snap, ${L.quits} quit`,
      `${Math.round(L.secs / 60)} min · ${L.keys} keys · ${L.keys ? ((L.errors / L.keys) * 100).toFixed(1) : 0}% wrong`,
      `stored ${(serialize(game.analytics).length / 1024).toFixed(1)} KB`,
    ].join('\n');
  };
  setInterval(refreshAnalytics, 1500);
  an.addButton({ title: 'copy analytics JSON' }).on('click', () => {
    navigator.clipboard?.writeText(serialize(game.analytics));
    av.status = 'copied';
  });
  an.addButton({ title: 'download analytics JSON' }).on('click', () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([serialize(game.analytics)], { type: 'application/json' }));
    a.download = `typing-analytics-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  });
  an.addButton({ title: 'reset analytics' }).on('click', () => {
    game.resetAnalytics();
    av.status = 'analytics cleared';
    refreshAnalytics();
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
  actions.addButton({ title: 'title screen' }).on('click', () => {
    game.run = null;
    game.goto('title');
  });

  const track = (binding: { label?: string | null }, section: string, key: string) => {
    tuned.push({ binding, section, key, shown: false });
  };

  // fire lab: open it, pick a stage, and tune each flame stage on its own
  const lab = pane.addFolder({ title: 'fire lab', expanded: false });
  lab.addButton({ title: 'open fire lab' }).on('click', () => {
    game.run = null;
    game.goto('firelab');
  });
  lab.addButton({ title: 'douse' }).on('click', () => {
    const scene = game.current as unknown as { douse?: () => void };
    if (game.currentName === 'firelab' && scene.douse) scene.douse();
  });
  for (const key of Object.keys(T.lab)) track(lab.addBinding(T.lab, key as keyof typeof T.lab, RANGES[`lab.${key}`] ?? {}), 'lab', key);
  FLAME_STAGES.forEach((sec, i) => {
    const stage = lab.addFolder({ title: `${i + 1} · ${FLAME_NAMES[i]}`, expanded: i === 1 });
    const obj = T[sec] as unknown as Record<string, number | string>;
    for (const key of Object.keys(obj)) {
      const isColor = typeof obj[key] === 'string' && /^#[0-9a-f]{6}$/i.test(obj[key] as string);
      track(stage.addBinding(obj, key, isColor ? { view: 'color' } : (STAGE_RANGES[key] ?? {})), sec, key);
    }
  });

  for (const section of Object.keys(T) as (keyof typeof T)[]) {
    if (section === 'lab' || (FLAME_STAGES as readonly string[]).includes(section)) continue;
    const folder = pane.addFolder({ title: section, expanded: section === 'debug' });
    const obj = T[section] as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      const path = `${section}.${key}`;
      const opts: Record<string, unknown> = {};
      if (OPTIONS[path]) opts.options = OPTIONS[path];
      if (RANGES[path]) Object.assign(opts, RANGES[path]);
      try {
        track(folder.addBinding(obj, key, opts), section, key);
      } catch {}
    }
  }

  const toggle = () => el.classList.toggle('open');
  return { pane, toggle };
}
