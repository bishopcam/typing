/**
 * The player's skill profile. The ghost and level targets are relative to `baseline`,
 * so a 40 WPM and a 120 WPM typist face the same relative challenge.
 *
 * Anti-sandbagging:
 *  - asymmetric average: rises fast when you beat it, falls slowly when you don't, with a per-run drop cap
 *  - the baseline is snapshotted at the start of a roguelike run and never changes mid-run (see level/level.ts)
 */

export interface RunRecord {
  wpm: number;
  acc: number;
  perfectRate: number;
  t: number;
  kind: 'run' | 'intro';
}

export interface ProfileParams {
  alphaUp: number;
  alphaDown: number;
  /** Max fractional drop per run, e.g. 0.03 = 3%. */
  maxDropPct: number;
  defaultWpm: number;
  defaultPerfectRate: number;
}

export function nextBaseline(prev: number | null, wpm: number, p: ProfileParams): number {
  if (prev === null) return wpm;
  if (wpm >= prev) return prev + p.alphaUp * (wpm - prev);
  const eased = prev + p.alphaDown * (wpm - prev);
  return Math.max(eased, prev * (1 - p.maxDropPct));
}

export class SkillProfile {
  history: RunRecord[] = [];
  baseline: number | null = null;

  get hasBaseline() {
    return this.baseline !== null;
  }

  record(r: RunRecord, p: ProfileParams) {
    this.history.push(r);
    if (this.history.length > 200) this.history.splice(0, this.history.length - 200);
    this.baseline = nextBaseline(this.baseline, r.wpm, p);
  }

  /** Baseline to lock in for a new roguelike run. */
  snapshot(p: ProfileParams): number {
    return this.baseline ?? p.defaultWpm;
  }

  perfectRate(p: ProfileParams, n = 10): number {
    const runs = this.history.filter((r) => r.kind === 'run').slice(-n);
    if (!runs.length) return p.defaultPerfectRate;
    return runs.reduce((s, r) => s + r.perfectRate, 0) / runs.length;
  }

  toJSON() {
    return { history: this.history, baseline: this.baseline };
  }

  static fromJSON(data: unknown): SkillProfile {
    const p = new SkillProfile();
    if (data && typeof data === 'object') {
      const d = data as { history?: RunRecord[]; baseline?: number | null };
      if (Array.isArray(d.history)) p.history = d.history;
      if (typeof d.baseline === 'number') p.baseline = d.baseline;
    }
    return p;
  }
}
