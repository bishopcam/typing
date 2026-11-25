import { halfLifeK, smoothstep } from '../rng';

export interface TensionParams {
  halfLifeMs: number;
  /** Seconds behind where effects start / are fully on. */
  behindStart: number;
  behindFull: number;
  /** Seconds ahead where effects start / are fully on. */
  aheadStart: number;
  aheadFull: number;
  /** Catch-up: must be behind by more than this many seconds... */
  catchMinDebt: number;
  /** ...for at least this many ms... */
  catchMinMs: number;
  /** ...then get ahead by this many seconds (hysteresis, stops flicker at the ghost). */
  catchPass: number;
}

export interface CatchUpEvent {
  /** Deepest gap during the debt episode, in seconds. Bigger = bigger moment. */
  magnitude: number;
}

/**
 * Turns the jumpy per-keystroke gap into a smooth signed tension:
 * -1 = far behind ... 0 = with the ghost ... +1 = far ahead.
 * Both ends are squared so effects stay subtle near the ghost and only get serious at the extremes.
 */
export class Tension {
  smoothGapMs = 0;
  behind = 0;
  ahead = 0;
  private debtSince: number | null = null;
  private inDebt = false;
  private maxDebt = 0;

  get value() {
    return this.ahead - this.behind;
  }
  /** Seconds ahead (positive) after smoothing. */
  get leadSec() {
    return -this.smoothGapMs / 1000;
  }
  get debtActive() {
    return this.inDebt;
  }

  reset() {
    this.smoothGapMs = 0;
    this.behind = 0;
    this.ahead = 0;
    this.debtSince = null;
    this.inDebt = false;
    this.maxDebt = 0;
  }

  update(dtMs: number, rawGapMs: number, nowMs: number, p: TensionParams): CatchUpEvent | null {
    this.smoothGapMs += (rawGapMs - this.smoothGapMs) * halfLifeK(dtMs, p.halfLifeMs);
    const g = this.smoothGapMs / 1000;
    const b = smoothstep(p.behindStart, p.behindFull, g);
    const a = smoothstep(p.aheadStart, p.aheadFull, -g);
    this.behind = b * b;
    this.ahead = a * a;

    // Catch-up episode detection runs on the raw gap so the moment lands on the keystroke.
    const raw = rawGapMs / 1000;
    if (raw > p.catchMinDebt) {
      if (this.debtSince === null) this.debtSince = nowMs;
      this.maxDebt = Math.max(this.maxDebt, raw);
      if (nowMs - this.debtSince >= p.catchMinMs) this.inDebt = true;
    } else if (!this.inDebt) {
      this.debtSince = null;
      this.maxDebt = 0;
    }
    if (this.inDebt && raw < -p.catchPass) {
      const ev = { magnitude: this.maxDebt };
      this.inDebt = false;
      this.debtSince = null;
      this.maxDebt = 0;
      return ev;
    }
    return null;
  }
}
