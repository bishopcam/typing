import type { Rng } from '../rng';
import type { KeyKind, TypingEngine } from '../typing/engine';

export interface BotParams {
  /** Nominal speed in WPM (chars incl. spaces / 5 per minute). */
  wpm: number;
  /** Chance per letter of hitting a wrong key. */
  errRate: number;
  /** Log-normal sigma of inter-key intervals. */
  jitter: number;
  /** Chance an error gets noticed and fixed with backspace. */
  fixRate: number;
  /** Up to this many extra letters typed before noticing an error. */
  noticeChars: number;
}

export interface BotAction {
  kind: KeyKind;
  ch?: string;
  /** Ms to wait before pressing this key. */
  delay: number;
}

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/** Realistic-ish synthetic typist. Reads engine state and decides the next key. */
export class BotTypist {
  private fixing = false;
  private noticeLeft = 0;
  private willFix = false;

  constructor(
    public p: BotParams,
    private readonly rng: Rng,
  ) {}

  private interval(mult = 1): number {
    const base = (12000 / Math.max(1, this.p.wpm)) * mult;
    // Box-Muller normal
    const u = Math.max(1e-9, this.rng());
    const v = this.rng();
    const n = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    const s = this.p.jitter;
    return base * Math.exp(s * n - (s * s) / 2);
  }

  nextAction(eng: TypingEngine): BotAction {
    const w = eng.current;
    const { target, typed } = w;
    let firstErr = -1;
    for (let i = 0; i < typed.length; i++) {
      if (i >= target.length || typed[i] !== target[i]) {
        firstErr = i;
        break;
      }
    }

    if (firstErr >= 0) {
      if (this.fixing) {
        if (typed.length > firstErr) return { kind: 'back', delay: this.interval(0.75) };
        this.fixing = false;
      } else if (this.willFix) {
        if (this.noticeLeft <= 0) {
          this.fixing = true;
          this.willFix = false;
          return { kind: 'back', delay: this.interval(1.8) };
        }
        this.noticeLeft--;
      }
    } else {
      this.fixing = false;
    }

    if (typed.length < target.length) {
      const want = target[typed.length];
      if (firstErr < 0 && this.rng() < this.p.errRate) {
        let wrong = want;
        while (wrong === want) wrong = LETTERS[this.rng.int(26)];
        this.willFix = this.rng() < this.p.fixRate;
        this.noticeLeft = this.rng.int(this.p.noticeChars + 1);
        return { kind: 'char', ch: wrong, delay: this.interval() };
      }
      return { kind: 'char', ch: want, delay: this.interval() };
    }
    this.willFix = false;
    return { kind: 'space', delay: this.interval() };
  }
}

/** Per-letter error rate that gives roughly `perfectRate` perfect words at `avgLen` letters per word. */
export function errRateForPerfectRate(perfectRate: number, avgLen: number): number {
  const pr = Math.min(0.999, Math.max(0.05, perfectRate));
  return 1 - Math.pow(pr, 1 / Math.max(1, avgLen));
}
