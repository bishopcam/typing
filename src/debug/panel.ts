import { Pane } from 'tweakpane';
import type { Game } from '../game';
import { importMonkeytype, report, serialize } from '../core/analytics/analytics';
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

  // Analytics: a live summary of recent runs for tuning, plus export / monkeytype import / reset.
  const an = pane.addFolder({ title: 'analytics (last 20 runs)', expanded: false });
  const av = { race: '', you: '', heat: '', keys: '', life: '', monkeytype: 'not imported', status: '' };
  an.addBinding(av, 'race', { readonly: true, multiline: true, rows: 5 });
  an.addBinding(av, 'you', { readonly: true, multiline: true, rows: 4 });
  an.addBinding(av, 'heat', { readonly: true, multiline: true, rows: 2 });
  an.addBinding(av, 'keys', { readonly: true, multiline: true, rows: 4 });
  an.addBinding(av, 'life', { readonly: true, multiline: true, rows: 3 });
  an.addBinding(av, 'monkeytype', { readonly: true, multiline: true, rows: 6 });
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
    const x = r.external;
    if (x)
      av.monkeytype = [
        `${x.runs} tests · best ${x.bestWpm}`,
        `median ${x.medianWpm} (now ${x.recentMedian}, was ${x.earlyMedian})`,
        `acc ${x.medianAcc}% · cons ${x.medianCons}%`,
        `${x.restartsPerRun} restarts per kept test`,
        `${Math.round(x.abandonedTimeShare * 100)}% of time in restarted tests`,
        `suggested ghost ${x.suggestedBaseline} wpm`,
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
  an.addButton({ title: 'import monkeytype results.csv' }).on('click', () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.csv,text/csv';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      const ext = importMonkeytype(await file.text());
      if (!ext) {
        av.status = 'no 30s english tests found in that file';
        return;
      }
      game.analytics.ext = ext; // just the summary; the rows aren't kept
      game.saveAnalytics();
      av.status = `imported ${ext.runs} monkeytype tests`;
      refreshAnalytics();
    };
    input.click();
  });
  an.addButton({ title: 'use monkeytype pace as ghost baseline' }).on('click', () => {
    const x = game.analytics.ext;
    if (!x) {
      av.status = 'import a monkeytype CSV first';
      return;
    }
    game.profile.baseline = x.suggestedBaseline;
    game.saveProfile();
    av.status = `ghost baseline set to ${x.suggestedBaseline} wpm`;
    refreshAnalytics();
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
