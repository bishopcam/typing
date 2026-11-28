import type { TypingEngine } from '../typing/engine';

export type DouseCause = 'behind' | 'typo';

/**
 * Decides when the fire gets put out. A typo on its own doesn't: you have until the ghost catches up to
 * fix it. The fire goes out when
 *  - you fall behind the ghost (the moment your lead crosses zero), or
 *  - the ghost reaches a letter you got wrong and never fixed (a wrong or missing letter, or extra
 *    letters at the end of a word once the ghost reaches the space after it).
 * Pure and cheap: each frame it checks only the few stream positions the ghost passed since last frame.
 * The game and the balance sims run the same watch.
 */
export class DouseWatch {
  /** Next stream position to check. */
  private upTo = 0;
  private ahead = false;

  reset() {
    this.upTo = 0;
    this.ahead = false;
  }

  /** `ghostPos` = the ghost's fractional stream index; `leadSec` > 0 when you're ahead. */
  check(eng: TypingEngine, ghostPos: number, leadSec: number): DouseCause | null {
    let cause: DouseCause | null = null;
    if (leadSec < 0 && this.ahead) cause = 'behind';
    this.ahead = leadSec > 0;

    const reached = Math.floor(ghostPos);
    while (this.upTo <= reached) {
      const { wi, ci } = eng.locate(this.upTo);
      const w = eng.words[wi];
      // not typed yet (you're behind, which is handled above): check it once you get there
      if (wi > eng.wi) break;
      const typedHere = ci < w.typed.length || (ci === w.target.length && w.submitted);
      if (wi === eng.wi && !typedHere && !(ci === w.target.length && w.typed.length > ci)) break;
      this.upTo++;
      const wrong =
        ci < w.target.length
          ? w.typed[ci] !== w.target[ci] // wrong, or missing from a word you skipped past
          : w.typed.length > w.target.length; // extra letters at the end of the word
      if (wrong) cause ??= 'typo';
    }
    return cause;
  }
}
