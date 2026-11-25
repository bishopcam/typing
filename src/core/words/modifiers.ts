import type { Rng } from '../rng';
import type { WordSource } from './source';

/**
 * WordSource decorators. These are the seed of roguelike word-bank modifiers.
 * They make text harder; WeightedPace (pace/model.ts) slows the ghost to match,
 * and letter values can pay more, so harder text is a trade-off rather than a penalty.
 */

/** Occasionally swap in a word from another (harder) list. */
export function injectWords(base: WordSource, extra: readonly string[], rate: () => number): WordSource {
  return {
    get avgLength() {
      return base.avgLength;
    },
    next(rng: Rng) {
      const w = base.next(rng);
      return rng() < rate() ? rng.pick(extra) : w;
    },
  };
}

/** Occasionally double one letter in a word ("great" -> "greeat"). */
export function doubleLetter(base: WordSource, rate: () => number): WordSource {
  return {
    get avgLength() {
      return base.avgLength;
    },
    next(rng: Rng) {
      const w = base.next(rng);
      if (w.length < 2 || rng() >= rate()) return w;
      const i = rng.int(w.length);
      return w.slice(0, i + 1) + w[i] + w.slice(i + 1);
    },
  };
}
