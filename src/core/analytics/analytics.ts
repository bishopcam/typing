/**
 * Run analytics, built for tuning the race and the game, and kept deliberately small.
 *
 * Cost while typing: RunTracker.frame() does a few additions per frame and records one lead sample per
 * second (a 30-number "race trace"). Nothing per keystroke — key timing is read from the engine's own
 * log once, at the end of the run.
 *
 * What's stored (one JSON blob, written once per run, hard-capped in size):
 *  - `runs`: a ring of the last RING compact run summaries (~250 bytes each); only the newest TRACE_RUNS
 *    keep their race trace.
 *  - `life`: lifetime counters and a WPM histogram (constant size).
 *  - `days`: one row per day played, capped at DAYS rows (old days just drop off).
 *  - `keys`: a personal timing model — a running average interval per letter and per letter pair, plus
 *    error rates per letter. This is what a personal WeightedPace / difficulty model will read.
 *
 * Quits (tab restart / esc) are logged too, with outcome 'quit'.
 */
import type { RunLog } from '../typing/engine';

export const ANALYTICS_VERSION = 1;
const RING = 100;
const TRACE_RUNS = 30;
const DAYS = 180;
const WPM_BIN = 5;
const WPM_BINS = 50; // 0..250 WPM
const MAX_BYTES = 64 * 1024;

export type Outcome = 'done' | 'snap' | 'quit';

/** One run, compact. Short keys on purpose: hundreds of these live in storage. */
export interface RunSummary {
  /** Unix minutes. */
  t: number;
  out: Outcome;
  /** Seconds actually typed. */
  sec: number;
  wpm: number;
  raw: number;
  /** Accuracy % (correct keystrokes). */
  acc: number;
  /** Consistency % (monkeytype-style: steadiness of per-second speed). */
  cons: number;
  /** Perfect words %. */
  perf: number;
  words: number;
  /** Ghost WPM it raced (0 = no ghost). */
  ghost: number;
  /** Lead over the ghost, seconds: mean / min / max, and % of the run spent ahead. */
  lead: [number, number, number];
  ahead: number;
  /** % of the run at each heat tier: plain, glow, fire, violet, jet. */
  tiers: number[];
  catchups: number;
  /** Typos that knocked the fire down while it was burning. */
  douses: number;
  score: number;
  /** Score as % of the level target (0 if no level). */
  goal: number;
  lvl: number;
  wl: string;
  /** Lead over the ghost each second, in tenths of a second (newest TRACE_RUNS runs only). */
  trace?: number[];
}

export interface DayRow {
  /** Days since epoch. */
  d: number;
  runs: number;
  quits: number;
  wpmSum: number;
  best: number;
  secs: number;
}

export interface KeyModel {
  /** Per letter: [average ms before typing it, samples (capped), error rate ×1000]. */
  ch: Record<string, [number, number, number]>;
  /** Per letter pair "ab": [average ms between them, samples (capped)]. */
  bi: Record<string, [number, number]>;
}

export interface AnalyticsData {
  v: number;
  runs: RunSummary[];
  life: {
    started: number;
    done: number;
    snaps: number;
    quits: number;
    secs: number;
    keys: number;
    errors: number;
    wpmHist: number[];
  };
  days: DayRow[];
  keys: KeyModel;
}

const r1 = (x: number) => Math.round(x * 10) / 10;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** Monkeytype-style consistency: 100 when every second is typed at the same speed, lower as it varies. */
export function consistency(keyTimes: readonly number[], start: number, end: number): number {
  const secs = Math.floor((end - start) / 1000);
  if (secs < 2) return 0;
  const per = new Array(secs).fill(0);
  for (const t of keyTimes) {
    const s = Math.floor((t - start) / 1000);
    if (s >= 0 && s < secs) per[s]++;
  }
  const mean = per.reduce((a, b) => a + b, 0) / secs;
  if (mean <= 0) return 0;
  const sd = Math.sqrt(per.reduce((a, b) => a + (b - mean) ** 2, 0) / secs);
  const cov = sd / mean;
  return 100 * (1 - Math.tanh(cov + cov ** 3 / 3 + cov ** 5 / 5));
}

/** Collects the cheap in-run numbers. One per run; `frame()` every frame while the run is live. */
export class RunTracker {
  private leadSum = 0;
  private leadMin = Infinity;
  private leadMax = -Infinity;
  private liveMs = 0;
  private aheadMs = 0;
  private tierMs = [0, 0, 0, 0, 0];
  private nextSampleMs = 1000;
  readonly trace: number[] = [];
  catchups = 0;
  douses = 0;
  hasGhost = false;

  frame(dtMs: number, elapsedMs: number, leadSec: number, tier: number) {
    if (dtMs <= 0) return;
    this.liveMs += dtMs;
    this.leadSum += leadSec * dtMs;
    if (leadSec < this.leadMin) this.leadMin = leadSec;
    if (leadSec > this.leadMax) this.leadMax = leadSec;
    if (leadSec > 0) this.aheadMs += dtMs;
    this.tierMs[clamp(tier | 0, 0, 4)] += dtMs;
    while (elapsedMs >= this.nextSampleMs && this.trace.length < 120) {
      this.trace.push(clamp(Math.round(leadSec * 10), -127, 127));
      this.nextSampleMs += 1000;
    }
  }

  result() {
    const ms = Math.max(1, this.liveMs);
    return {
      lead: (this.liveMs > 0 ? [r1(this.leadSum / ms), r1(this.leadMin), r1(this.leadMax)] : [0, 0, 0]) as [number, number, number],
      ahead: Math.round((this.aheadMs / ms) * 100),
      tiers: this.tierMs.map((m) => Math.round((m / ms) * 100)),
    };
  }
}

export interface RunExtras {
  outcome: Outcome;
  ghostWpm: number;
  score: number;
  target: number;
  level: number;
  wordList: string;
  now: number;
}

/** Turn a run log + tracker into a compact summary. Runs once, at the end of a run. */
export function summarize(log: RunLog, tracker: RunTracker, x: RunExtras, startedAt: number, endedAt: number): RunSummary {
  const keyTimes: number[] = [];
  let words = 0;
  let perfect = 0;
  for (const w of log.words) {
    for (const k of w.keys) if (k.kind === 'char' || k.kind === 'space') keyTimes.push(k.t);
    if (!w.partial) {
      words++;
      if (!w.hadError) perfect++;
    }
  }
  const tr = tracker.result();
  return {
    t: Math.floor(x.now / 60000),
    out: x.outcome,
    sec: r1(Math.max(0, endedAt - startedAt) / 1000),
    wpm: r1(log.wpm),
    raw: r1(log.rawWpm),
    acc: r1(log.acc * 100),
    cons: r1(consistency(keyTimes, startedAt, endedAt)),
    perf: words ? Math.round((perfect / words) * 100) : 0,
    words,
    ghost: tracker.hasGhost ? r1(x.ghostWpm) : 0,
    lead: tracker.hasGhost ? tr.lead : [0, 0, 0],
    ahead: tracker.hasGhost ? tr.ahead : 0,
    tiers: tr.tiers,
    catchups: tracker.catchups,
    douses: tracker.douses,
    score: Math.round(x.score),
    goal: x.target > 0 ? Math.round((x.score / x.target) * 100) : 0,
    lvl: x.level,
    wl: x.wordList,
    trace: tracker.hasGhost ? tracker.trace.slice() : undefined,
  };
}

export function emptyAnalytics(): AnalyticsData {
  return {
    v: ANALYTICS_VERSION,
    runs: [],
    life: { started: 0, done: 0, snaps: 0, quits: 0, secs: 0, keys: 0, errors: 0, wpmHist: new Array(WPM_BINS).fill(0) },
    days: [],
    keys: { ch: {}, bi: {} },
  };
}

/** Fold a run's keystrokes into the personal timing model (running averages, capped sample counts). */
export function updateKeyModel(model: KeyModel, log: RunLog) {
  const CAP = 200; // after this many samples a key's average keeps adapting at a fixed rate
  let prevT = -1;
  let prevCh = '';
  for (const w of log.words) {
    for (const k of w.keys) {
      if (k.kind === 'char' && k.ch) {
        const ch = k.ch.toLowerCase();
        const e = model.ch[ch] ?? (model.ch[ch] = [0, 0, 0]);
        // error rate: running average of misses, ×1000
        const n = Math.min(CAP, e[1] + 1);
        e[2] = Math.round(e[2] + ((k.correct ? 0 : 1000) - e[2]) / n);
        if (k.correct && prevT >= 0) {
          const dt = k.t - prevT;
          if (dt > 15 && dt < 1500) {
            e[0] = Math.round(e[0] + (dt - e[0]) / n);
            e[1] = n;
            if (prevCh) {
              const key = prevCh + ch;
              const b = model.bi[key] ?? (model.bi[key] = [0, 0]);
              const bn = Math.min(CAP, b[1] + 1);
              b[0] = Math.round(b[0] + (dt - b[0]) / bn);
              b[1] = bn;
            }
          }
        }
        prevCh = k.correct ? ch : '';
        prevT = k.t;
      } else if (k.kind === 'space') {
        prevCh = ' ';
        prevT = k.t;
      } else {
        prevCh = '';
        prevT = -1;
      }
    }
  }
}

/** Add a finished (or abandoned) run. Keeps every structure bounded. */
export function addRun(data: AnalyticsData, s: RunSummary, log: RunLog | null) {
  data.runs.push(s);
  if (data.runs.length > RING) data.runs.splice(0, data.runs.length - RING);
  // only the newest runs keep their race trace
  for (let i = 0; i < data.runs.length - TRACE_RUNS; i++) delete data.runs[i].trace;

  const L = data.life;
  L.started++;
  if (s.out === 'done') L.done++;
  else if (s.out === 'snap') L.snaps++;
  else L.quits++;
  L.secs = Math.round(L.secs + s.sec);
  if (s.out !== 'quit') L.wpmHist[clamp(Math.floor(s.wpm / WPM_BIN), 0, WPM_BINS - 1)]++;

  const d = Math.floor(s.t / 1440);
  let row = data.days[data.days.length - 1];
  if (!row || row.d !== d) {
    row = { d, runs: 0, quits: 0, wpmSum: 0, best: 0, secs: 0 };
    data.days.push(row);
    if (data.days.length > DAYS) data.days.splice(0, data.days.length - DAYS);
  }
  if (s.out === 'quit') row.quits++;
  else {
    row.runs++;
    row.wpmSum = r1(row.wpmSum + s.wpm);
    row.best = Math.max(row.best, s.wpm);
  }
  row.secs = Math.round(row.secs + s.sec);

  if (log) {
    for (const w of log.words)
      for (const k of w.keys)
        if (k.kind === 'char') {
          L.keys++;
          if (!k.correct) L.errors++;
        }
    updateKeyModel(data.keys, log);
  }
}

/** Serialize, trimming old traces and runs if it ever grows past the size cap. */
export function serialize(data: AnalyticsData): string {
  let json = JSON.stringify(data);
  while (json.length > MAX_BYTES && data.runs.length > 10) {
    const withTrace = data.runs.find((r) => r.trace);
    if (withTrace) delete withTrace.trace;
    else data.runs.splice(0, 10);
    json = JSON.stringify(data);
  }
  return json;
}

export function parse(raw: unknown): AnalyticsData {
  const base = emptyAnalytics();
  if (!raw || typeof raw !== 'object' || (raw as AnalyticsData).v !== ANALYTICS_VERSION) return base;
  const d = raw as AnalyticsData;
  return {
    v: ANALYTICS_VERSION,
    runs: Array.isArray(d.runs) ? d.runs : [],
    life: { ...base.life, ...(d.life ?? {}) },
    days: Array.isArray(d.days) ? d.days : [],
    keys: { ch: d.keys?.ch ?? {}, bi: d.keys?.bi ?? {} },
  };
}

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const pct = (xs: number[], p: number) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * p))];
};

/** The numbers worth looking at while tuning, over the last `n` runs (quits counted separately). */
export function report(data: AnalyticsData, n = 20) {
  const recent = data.runs.slice(-n);
  const kept = recent.filter((r) => r.out !== 'quit');
  const raced = kept.filter((r) => r.ghost > 0);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const tierAvg = [0, 1, 2, 3, 4].map((i) => Math.round(avg(raced.map((r) => r.tiers[i] ?? 0))));
  // slowest letters and pairs in the personal model (enough samples only)
  const slowKeys = Object.entries(data.keys.ch)
    .filter(([, v]) => v[1] >= 20)
    .sort((a, b) => b[1][0] - a[1][0])
    .slice(0, 5)
    .map(([k, v]) => `${k === ' ' ? '␣' : k} ${v[0]}ms`);
  const slowPairs = Object.entries(data.keys.bi)
    .filter(([, v]) => v[1] >= 8)
    .sort((a, b) => b[1][0] - a[1][0])
    .slice(0, 5)
    .map(([k, v]) => `${k.replace(' ', '␣')} ${v[0]}ms`);
  return {
    runs: recent.length,
    quitRate: recent.length ? Math.round((recent.filter((r) => r.out === 'quit').length / recent.length) * 100) : 0,
    snapRate: kept.length ? Math.round((kept.filter((r) => r.out === 'snap').length / kept.length) * 100) : 0,
    wpm: r1(median(kept.map((r) => r.wpm))),
    wpmP25: r1(pct(kept.map((r) => r.wpm), 0.25)),
    wpmP75: r1(pct(kept.map((r) => r.wpm), 0.75)),
    acc: r1(median(kept.map((r) => r.acc))),
    cons: r1(median(kept.map((r) => r.cons))),
    perfect: Math.round(median(kept.map((r) => r.perf))),
    leadMean: r1(median(raced.map((r) => r.lead[0]))),
    leadMin: r1(median(raced.map((r) => r.lead[1]))),
    aheadPct: Math.round(median(raced.map((r) => r.ahead))),
    tiers: tierAvg,
    catchups: r1(avg(raced.map((r) => r.catchups))),
    douses: r1(avg(raced.map((r) => r.douses))),
    goalPct: Math.round(median(kept.filter((r) => r.goal > 0).map((r) => r.goal))),
    slowKeys,
    slowPairs,
    lifetime: data.life,
  };
}
