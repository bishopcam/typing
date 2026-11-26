import { T } from '../tuning';

/**
 * A "juice" pulse: the thing dips smaller, then springs back with a fast decaying wobble and a small
 * rotation wiggle in a random direction. Call `up()` when something happens to it, `update(dt)` every
 * frame, and multiply its scale / add its rotation when drawing. Respects the reduced-motion setting.
 */
export class Juice {
  private t = 1;
  private amount = 0;
  private dur = 0.4;
  private sign = 1;

  up(amount = T.juice.amount, durSec = T.juice.durSec) {
    // a stronger hit never gets cut short by a weaker one
    if (this.t < 1 && this.amount * (1 - this.t) > amount) return;
    this.t = 0;
    this.amount = amount;
    this.dur = Math.max(0.05, durSec);
    this.sign = Math.random() < 0.5 ? -1 : 1;
  }

  update(dt: number) {
    if (this.t < 1) this.t = Math.min(1, this.t + dt / this.dur);
  }

  get active() {
    return this.t < 1 && !T.juice.reducedMotion;
  }

  /** Multiply the drawn scale by this. Starts at 1 − dip, wobbles back to 1. */
  get scale(): number {
    if (!this.active) return 1;
    const left = 1 - this.t;
    const secs = this.t * this.dur;
    return 1 - T.juice.dip * this.amount * left * left * left * Math.cos(secs * T.juice.wobbleHz * Math.PI * 2);
  }

  /** Add this to the drawn rotation (radians). */
  get rotation(): number {
    if (!this.active) return 0;
    const left = 1 - this.t;
    const secs = this.t * this.dur;
    return this.sign * T.juice.twist * this.amount * left * left * Math.sin(secs * T.juice.twistHz * Math.PI * 2);
  }
}
