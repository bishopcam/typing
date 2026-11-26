/**
 * The race director: makes the ghost feel like a racing rival without ever changing the outcome.
 *
 * - Head start for you: the ghost leaves `headStartSec` late (and runs a touch under your pace, via the
 *   pace model), so a normal run spends most of its time ahead — that's where the game is fun.
 * - Zero-sum surges: the ghost's clock is warped forward/back by up to `maxWarpSec` to create drama
 *   (it reels you in when you're comfortable, pushes when you're close, fights back right after you pass
 *   and then fades, eases off when you're far behind). The warp is always steered back to 0 over the last
 *   `settleSec`, so over a whole run the ghost covers exactly its target distance: drama, not rubber-banding.
 */
export interface DirectorParams {
  enabled: boolean;
  headStartSec: number;
  maxWarpSec: number;
  /** Max ghost speed change from the director, as a fraction (0.12 = ±12%). */
  maxRate: number;
  /** How quickly the director changes its mind (rate change per second). */
  accel: number;
  /** Lead (s) that counts as "comfortable", and how long it must last before the ghost reels you in. */
  comfortSec: number;
  comfortHoldSec: number;
  /** Behind by less than this (s) = "close": the ghost pushes a little so the pass is earned. */
  closeSec: number;
  /** After you pass, the ghost fights back for part of this window, then fades. */
  passFightSec: number;
  /** Behind by more than this (s): the ghost eases off. */
  farBehindSec: number;
  /** Final seconds in which the warp is returned to zero. */
  settleSec: number;
}

export type DirectorMode = 'cruise' | 'reel-in' | 'push' | 'fight' | 'fade' | 'ease' | 'settle';

export class RaceDirector {
  warpMs = 0;
  private rate = 0;
  private comfortMs = 0;
  private prevGap = 0;
  private passedAtMs = -1e9;
  mode: DirectorMode = 'cruise';

  /** The ghost's clock: where on its own timeline the ghost is at `elapsedMs` of your run. */
  clock(elapsedMs: number, p: DirectorParams): number {
    return Math.max(0, elapsedMs - p.headStartSec * 1000) + (p.enabled ? this.warpMs : 0);
  }

  /**
   * Advance one frame. `gapMs` is the gap to the ghost as you see it (positive = you're behind).
   * `runMs` is the run length.
   */
  update(dtMs: number, elapsedMs: number, runMs: number, gapMs: number, p: DirectorParams) {
    if (!p.enabled || dtMs <= 0) return;
    const max = p.maxRate;
    const remaining = runMs - elapsedMs;
    const lead = -gapMs / 1000;

    if (this.prevGap > 0 && gapMs <= 0) this.passedAtMs = elapsedMs;
    this.prevGap = gapMs;
    this.comfortMs = lead > p.comfortSec ? this.comfortMs + dtMs : 0;

    let target = 0;
    const sincePass = (elapsedMs - this.passedAtMs) / 1000;
    if (remaining < p.settleSec * 1000) {
      this.mode = 'settle';
      target = clamp((-this.warpMs / Math.max(250, remaining)) * 1.5, -max, max);
    } else if (sincePass < p.passFightSec) {
      const fighting = sincePass < p.passFightSec * 0.4;
      this.mode = fighting ? 'fight' : 'fade';
      target = fighting ? max * 0.7 : -max * 0.8;
    } else if (this.comfortMs > p.comfortHoldSec * 1000) {
      this.mode = 'reel-in';
      target = max;
    } else if (gapMs > 0 && gapMs / 1000 < p.closeSec) {
      this.mode = 'push';
      target = max * 0.4;
    } else if (gapMs / 1000 > p.farBehindSec) {
      this.mode = 'ease';
      target = -max;
    } else {
      this.mode = 'cruise';
      target = clamp(-this.warpMs / 2000, -max * 0.5, max * 0.5);
    }

    // the warp is bounded; stop pushing past the bound
    const bound = p.maxWarpSec * 1000;
    if (this.warpMs >= bound && target > 0) target = 0;
    if (this.warpMs <= -bound && target < 0) target = 0;

    const step = p.accel * (dtMs / 1000);
    this.rate += clamp(target - this.rate, -step, step);
    if (this.mode === 'settle') this.rate = target;
    this.warpMs = clamp(this.warpMs + this.rate * dtMs, -bound, bound);
  }
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
