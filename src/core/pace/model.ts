/**
 * The ghost ("pace box"). A PaceModel says how long the ghost spends on each character;
 * a PaceTimeline turns that into "when does the ghost reach char i" and "where is the ghost at time t".
 */

export type CharAt = (i: number) => string;

export interface PaceModel {
  /** Nominal speed, for display and expected-score sims. */
  readonly wpm: number;
  /** Milliseconds the ghost spends on stream char i. */
  charMs(charAt: CharAt, i: number): number;
}

/** WPM is (chars / 5) per minute, spaces included -> 12000 / wpm ms per char. */
export const msPerChar = (wpm: number) => 12000 / Math.max(1, wpm);

export class ConstantPace implements PaceModel {
  constructor(readonly wpm: number) {}
  charMs(): number {
    return msPerChar(this.wpm);
  }
}

export type CharWeight = (ch: string, prev: string) => number;

/**
 * Difficulty-aware ghost: each char's time is scaled by a weight, normalized so typical text averages 1.0.
 * Harder text (rare letters, injected words) slows the ghost by exactly as much as it's harder,
 * keeping chase pressure constant.
 */
export class WeightedPace implements PaceModel {
  constructor(
    readonly wpm: number,
    private readonly weight: CharWeight,
  ) {}
  charMs(charAt: CharAt, i: number): number {
    return msPerChar(this.wpm) * this.weight(charAt(i), i > 0 ? charAt(i - 1) : ' ');
  }
}

const RARE = new Set('qzxjkv');
const MID = new Set('bpygfwmcu');

/** Raw letter difficulty tiers (placeholder until we learn per-player bigram timings). */
export function rawLetterWeight(ch: string, prev: string): number {
  let w = RARE.has(ch) ? 1.5 : MID.has(ch) ? 1.1 : ch === ' ' ? 0.9 : 1.0;
  if (ch === prev && ch !== ' ') w *= 0.95;
  return w;
}

/** Normalize a weight function so that `sampleWords` (joined by spaces) averages exactly 1.0. */
export function normalizedWeights(sampleWords: readonly string[], raw: CharWeight = rawLetterWeight): CharWeight {
  let sum = 0;
  let n = 0;
  for (const w of sampleWords) {
    let prev = ' ';
    for (const ch of w + ' ') {
      sum += raw(ch, prev);
      prev = ch;
      n++;
    }
  }
  const k = n ? n / sum : 1;
  return (ch, prev) => raw(ch, prev) * k;
}

export class PaceTimeline {
  /** cum[i] = ms the ghost needs to finish chars [0, i). */
  private readonly cum: number[] = [0];

  constructor(
    readonly model: PaceModel,
    private readonly charAt: CharAt,
  ) {}

  private extendTo(n: number) {
    const cum = this.cum;
    while (cum.length <= n) {
      const i = cum.length - 1;
      cum.push(cum[i] + this.model.charMs(this.charAt, i));
    }
  }

  /** Ms after start when the ghost has finished chars [0, i). */
  timeAt(i: number): number {
    if (i <= 0) return 0;
    this.extendTo(i);
    return this.cum[i];
  }

  /** Ghost position as a fractional stream index at `ms` after start. */
  posAt(ms: number): number {
    if (ms <= 0) return 0;
    const cum = this.cum;
    while (cum[cum.length - 1] <= ms) this.extendTo(cum.length + 32);
    let lo = 0;
    let hi = cum.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cum[mid] <= ms) lo = mid;
      else hi = mid - 1;
    }
    const span = cum[lo + 1] - cum[lo];
    return lo + (span > 0 ? (ms - cum[lo]) / span : 0);
  }
}

/** Positive = player is behind the ghost, negative = ahead. */
export function gapMs(timeline: PaceTimeline, playerCharIndex: number, elapsedMs: number): number {
  return elapsedMs - timeline.timeAt(playerCharIndex);
}
