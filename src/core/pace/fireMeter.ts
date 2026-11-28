/**
 * The heat meter: how hot your letters are, which is both what you see and what they're worth.
 *
 * Heat is a reservoir that fills while you're ahead of the ghost — very slowly when you're barely ahead,
 * much faster when you're way ahead (rate grows with the square of your lead) — and drains when you fall
 * behind. Getting doused (falling behind the ghost, or the ghost reaching a typo you never fixed: see
 * douseWatch.ts) puts the fire out (just under the ember mark) and keeps it wet (no gain) for a moment.
 *
 * Tiers sit at doubling thresholds of raw heat (1, 3, 7, 15: each step costs twice the last), so the meter
 * is logarithmic: on the thermometer they're evenly spaced, but each one is about twice as hard to reach.
 *   0 plain · 1 ember · 2 flame · 3 violet · 4 jet   (the four marks, each a flame stage)
 * `heat` is that log scale (0..4, continuous) for visuals; `tier` is its floor and stamps each typed letter.
 * Pure and deterministic: the game and the balance sims run the same meter.
 */
export interface FireMeterParams {
  /** Raw heat gained per second at 1 s of lead (scales with lead²). */
  gainPerSec: number;
  /** Lead below this (s) gains nothing (barely-ahead jitter shouldn't count). */
  gainFromSec: number;
  /** Raw heat lost per second while behind (plus the same again per second behind). */
  drainPerSec: number;
  /** A douse drops raw heat to this (1 = the glow mark: a simmer). */
  typoDropTo: number;
  wetSec: number;
}

/** Raw heat needed for each tier: glow, fire, violet, jet (each step twice the last). */
export const TIER_AT = [1, 3, 7, 15] as const;
export const MAX_TIER = 4;
export const MAX_RAW = 15;

export class FireMeter {
  /** Raw heat 0..15 (the reservoir). */
  raw = 0;
  /** Seconds left being wet after a typo. */
  wet = 0;

  /** Log-scale heat 0..4: 1 = glow, 2 = fire, 3 = violet, 4 = jet. */
  get heat(): number {
    return Math.min(MAX_TIER, Math.log2(this.raw + 1));
  }

  /** The tier a letter typed right now is stamped with. */
  get tier(): number {
    let t = 0;
    while (t < TIER_AT.length && this.raw >= TIER_AT[t] - 1e-9) t++;
    return t;
  }

  update(dtSec: number, leadSec: number, p: FireMeterParams) {
    this.wet = Math.max(0, this.wet - dtSec);
    if (leadSec > p.gainFromSec) {
      if (this.wet <= 0) this.raw += p.gainPerSec * leadSec * leadSec * dtSec;
    } else if (leadSec < 0) {
      this.raw -= p.drainPerSec * (1 - leadSec) * dtSec;
    }
    this.raw = Math.max(0, Math.min(MAX_RAW, this.raw));
  }

  /** Returns how much (log-scale) heat was lost, for sizing the splash. */
  douse(p: FireMeterParams): number {
    const before = this.heat;
    this.raw = Math.min(this.raw, p.typoDropTo);
    this.wet = p.wetSec;
    return before - this.heat;
  }

  reset() {
    this.raw = 0;
    this.wet = 0;
  }
}

/**
 * Where raw heat sits on the thermometer, 0..1. Each stretch between marks is `growth` times longer than
 * the one before (1 = evenly spaced), so the tube shows each tier being harder to reach. Within a
 * stretch it moves on the log scale, so it creeps at a steady visual pace.
 */
export function meterPosition(raw: number, growth = 1): number {
  const heat = Math.min(MAX_TIER, Math.log2(Math.max(0, raw) + 1)); // 0..4, one unit per stretch
  const seg = Math.min(MAX_TIER - 1, Math.floor(heat));
  if (growth === 1) return heat / MAX_TIER;
  const total = (Math.pow(growth, MAX_TIER) - 1) / (growth - 1);
  const before = (Math.pow(growth, seg) - 1) / (growth - 1);
  return (before + (heat - seg) * Math.pow(growth, seg)) / total;
}
