/**
 * The player's skill profile. The ghost and level targets are relative to `baseline`,
 * so a 40 WPM and a 120 WPM typist face the same relative challenge.
 *
 * Anti-sandbagging:
 *  - asymmetric average: rises fast when you beat it, falls slowly when you don't, with a per-run drop cap
 *  - the baseline is snapshotted at the start of a roguelike run and never changes mid-run (see level/level.ts)
 *  - runs you abandon (after `partialMinSec`) still count, at `partialWeight`: otherwise restarting the
 *    slow ones would keep inflating the ghost (the monkeytype export shows ~3 restarts per kept test)
 */

export interface RunRecord {
  wpm: number;
  acc: number;
  perfectRate: number;
  t: number;
  kind: 'run' | 'intro' | 'partial';
}

export interface ProfileParams {
  alphaUp: number;
  alphaDown: number;
  /** Max fractional drop per run, e.g. 0.03 = 3%. */
  maxDropPct: number;
  defaultWpm: number;
  defaultPerfectRate: number;
  partialWeight: number;
  partialMinSec: number;
}

export function nextBaseline(prev: number | null, wpm: number, p: ProfileParams, weight = 1): number {
  if (prev === null) return wpm;
  if (wpm >= prev) return prev + p.alphaUp * weight * (wpm - prev);
  const eased = prev + p.alphaDown * weight * (wpm - prev);
  return Math.max(eased, prev * (1 - p.maxDropPct * weight));
}

export class SkillProfile {
  history: RunRecord[] = [];
  baseline: number | null = null;

  get hasBaseline() {
    return this.baseline !== null;
  }

  record(r: RunRecord, p: ProfileParams) {
    this.history.push(r);
    // only the last few are needed (perfect rate); per-run detail lives in analytics now
    if (this.history.length > 30) this.history.splice(0, this.history.length - 30);
    this.baseline = nextBaseline(this.baseline, r.wpm, p, r.kind === 'partial' ? p.partialWeight : 1);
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
