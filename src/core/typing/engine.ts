import type { Rng } from '../rng';
import type { WordSource } from '../words/source';

export type KeyKind = 'char' | 'space' | 'back' | 'backword';

export interface KeyEvent {
  t: number;
  kind: KeyKind;
  ch?: string;
  correct?: boolean;
}

export interface WordRec {
  index: number;
  target: string;
  typed: string;
  keys: KeyEvent[];
  /** Any wrong key ever pressed in this word (even if fixed). Decides "perfect". */
  hadError: boolean;
  /** Time of the first key in this word. */
  startT: number | null;
  /** Time the word was submitted with space. */
  endT: number | null;
  submitted: boolean;
  /** Filled in by whoever owns the ghost: ms, positive = behind, negative = ahead. */
  gapAtSubmit: number | null;
  /** Offset of this word's first char in the target stream (words joined by single spaces). */
  offset: number;
  /** When each currently typed char was typed (parallel to `typed`). Drives the time-based fade. */
  charT: number[];
  /** Fire tier each currently typed char was typed at (parallel to `typed`): 0 plain .. 4 jet. */
  charTier: number[];
}

export interface RunLog {
  words: (WordRec & { partial: boolean })[];
  seconds: number;
  wpm: number;
  rawWpm: number;
  acc: number;
  perfectRate: number;
  /** How the race went (filled in by whoever owns the ghost): share of the run spent ahead / on fire. */
  race?: { aheadShare: number; fireShare: number };
}

export interface EngineOptions {
  /** Run length; 0 = untimed (finishes after wordLimit words). */
  seconds: number;
  wordLimit?: number;
  /** Max extra letters past the end of a word. */
  maxExtra: number;
  /**
   * Monkeytype "freedom mode": backspace into any previous word. Off (monkeytype default) = you can only
   * go back into a previous word that was typed wrong.
   */
  freedom?: boolean;
}

export type InputResult =
  | { kind: 'char'; word: WordRec; correct: boolean; started: boolean }
  | { kind: 'submit'; word: WordRec }
  | { kind: 'back'; word: WordRec }
  | { kind: 'backword'; word: WordRec }
  /** Backspaced out of an empty word into the previous one. */
  | { kind: 'backprev'; word: WordRec };

/**
 * Pure typing state machine. Knows nothing about rendering or the ghost.
 * Times are milliseconds on any monotonic clock (KeyboardEvent.timeStamp in game, simulated in sims).
 */
export class TypingEngine {
  readonly words: WordRec[] = [];
  wi = 0;
  startedAt: number | null = null;
  finishedAt: number | null = null;
  /** Run-level keystroke counts (kept separately so going back into a word doesn't lose them). */
  keysTotal = 0;
  keysCorrect = 0;
  /** Extra veto for going back, e.g. "the previous word is still on screen". Set by the owner. */
  canGoBack: (prev: WordRec) => boolean = () => true;
  /** Fire tier the owner sets before each key; typed chars are stamped with it. */
  tierNow = 0;
  private streamLen = 0;

  constructor(
    private readonly source: WordSource,
    private readonly rng: Rng,
    readonly opts: EngineOptions,
  ) {
    this.ensure(60);
  }

  /** Make sure at least n words exist. */
  ensure(n: number) {
    while (this.words.length < n) {
      const target = this.source.next(this.rng);
      this.words.push({
        index: this.words.length,
        target,
        typed: '',
        keys: [],
        hadError: false,
        startT: null,
        endT: null,
        submitted: false,
        gapAtSubmit: null,
        offset: this.streamLen,
        charT: [],
        charTier: [],
      });
      this.streamLen += target.length + 1;
    }
  }

  get current(): WordRec {
    return this.words[this.wi];
  }
  get started() {
    return this.startedAt !== null;
  }
  get finished() {
    return this.finishedAt !== null;
  }

  /** Char at index i of the target stream (letters, ' ' between words). Generates words lazily. */
  charAt = (i: number): string => {
    while (this.streamLen <= i) this.ensure(this.words.length + 20);
    // binary search the word containing i
    let lo = 0;
    let hi = this.words.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.words[mid].offset <= i) lo = mid;
      else hi = mid - 1;
    }
    const w = this.words[lo];
    const k = i - w.offset;
    return k < w.target.length ? w.target[k] : ' ';
  };

  /** Word index + char-in-word for a stream index. */
  locate(i: number): { wi: number; ci: number } {
    this.charAt(i);
    let lo = 0;
    let hi = this.words.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.words[mid].offset <= i) lo = mid;
      else hi = mid - 1;
    }
    return { wi: lo, ci: i - this.words[lo].offset };
  }

  /** Player position in the target stream. Extra letters don't advance it. */
  charIndex(): number {
    const w = this.current;
    return w.offset + Math.min(w.typed.length, w.target.length);
  }

  elapsed(now: number): number {
    if (this.startedAt === null) return 0;
    return (this.finishedAt ?? now) - this.startedAt;
  }

  remaining(now: number): number {
    return Math.max(0, this.opts.seconds * 1000 - this.elapsed(now));
  }

  input(kind: KeyKind, ch: string | undefined, t: number): InputResult | null {
    if (this.finished) return null;
    if (this.startedAt !== null && this.opts.seconds > 0 && t - this.startedAt >= this.opts.seconds * 1000) {
      this.finishedAt = this.startedAt + this.opts.seconds * 1000;
      return null;
    }
    const w = this.current;
    switch (kind) {
      case 'char': {
        if (!ch) return null;
        if (w.typed.length >= w.target.length + this.opts.maxExtra) return null;
        const started = this.startedAt === null;
        if (started) this.startedAt = t;
        if (w.startT === null) w.startT = t;
        const pos = w.typed.length;
        const correct = pos < w.target.length && w.target[pos] === ch;
        w.typed += ch;
        w.charT.push(t);
        w.charTier.push(this.tierNow);
        this.keysTotal++;
        if (correct) this.keysCorrect++;
        if (!correct) w.hadError = true;
        w.keys.push({ t, kind, ch, correct });
        // Like monkeytype: a word-count test ends the moment the last word is typed correctly (no space needed).
        if (this.opts.seconds === 0 && this.opts.wordLimit && this.wi === this.opts.wordLimit - 1 && w.typed === w.target) {
          w.endT = t;
          w.submitted = true;
          this.wi++;
          this.finishedAt = t;
        }
        return { kind: 'char', word: w, correct, started };
      }
      case 'space': {
        if (w.typed.length === 0) return null;
        w.keys.push({ t, kind });
        w.endT = t;
        w.submitted = true;
        if (w.typed !== w.target) w.hadError = true;
        this.wi++;
        this.ensure(this.wi + 60);
        if (this.opts.seconds === 0 && this.opts.wordLimit && this.wi >= this.opts.wordLimit) this.finishedAt = t;
        return { kind: 'submit', word: w };
      }
      case 'back': {
        if (w.typed.length === 0) return this.goBack(t, false);
        w.typed = w.typed.slice(0, -1);
        w.charT.pop();
        w.charTier.pop();
        w.keys.push({ t, kind });
        return { kind: 'back', word: w };
      }
      case 'backword': {
        if (w.typed.length === 0) return this.goBack(t, true);
        w.typed = '';
        w.charT = [];
        w.charTier = [];
        w.keys.push({ t, kind });
        return { kind: 'backword', word: w };
      }
    }
  }

  /**
   * Backspace on an empty word, mirroring monkeytype: step back into the previous word with its full input
   * restored (the backspace only removes the space). Word-delete also clears that word. Only allowed into a
   * word that was typed wrong, unless freedom mode is on. One word per press, repeatable.
   */
  private goBack(t: number, clear: boolean): InputResult | null {
    if (this.wi === 0 || this.startedAt === null) return null;
    const prev = this.words[this.wi - 1];
    if (prev.typed === prev.target && !this.opts.freedom) return null;
    if (!this.canGoBack(prev)) return null;
    const left = this.current;
    left.typed = '';
    left.charT = [];
    left.charTier = [];
    this.wi--;
    prev.submitted = false;
    prev.endT = null;
    prev.gapAtSubmit = null;
    if (clear) {
      prev.typed = '';
      prev.charT = [];
      prev.charTier = [];
    }
    prev.keys.push({ t, kind: clear ? 'backword' : 'back' });
    return { kind: 'backprev', word: prev };
  }

  /** End the run early (the leash snapped). */
  finish(t: number) {
    if (this.finishedAt === null) this.finishedAt = this.startedAt === null ? t : Math.max(this.startedAt, t);
  }

  /** Advance the clock. Returns true on the frame the timer runs out. */
  update(now: number): boolean {
    if (this.finished || this.startedAt === null || this.opts.seconds === 0) return false;
    if (now - this.startedAt >= this.opts.seconds * 1000) {
      this.finishedAt = this.startedAt + this.opts.seconds * 1000;
      return true;
    }
    return false;
  }

  /** Monkeytype-style stats. */
  stats(now: number) {
    let correctChars = 0;
    let rawChars = 0;
    let submitted = 0;
    let perfect = 0;
    for (let i = 0; i <= this.wi && i < this.words.length; i++) {
      const w = this.words[i];
      if (w.submitted) {
        submitted++;
        rawChars += w.typed.length + 1;
        if (w.typed === w.target) correctChars += w.target.length + 1;
        if (!w.hadError) perfect++;
      } else if (w.typed.length > 0) {
        rawChars += w.typed.length;
        if (w.target.startsWith(w.typed)) correctChars += w.typed.length;
      }
    }
    const minutes = Math.max(this.elapsed(now), 1) / 60000;
    return {
      wpm: correctChars / 5 / minutes,
      rawWpm: rawChars / 5 / minutes,
      acc: this.keysTotal ? this.keysCorrect / this.keysTotal : 1,
      perfectRate: submitted ? perfect / submitted : 0,
      submitted,
    };
  }

  log(now: number): RunLog {
    const s = this.stats(now);
    const words: RunLog['words'] = [];
    for (let i = 0; i <= this.wi && i < this.words.length; i++) {
      const w = this.words[i];
      if (w.submitted) words.push({ ...w, partial: false });
      else if (w.typed.length > 0) words.push({ ...w, partial: true });
    }
    return { words, seconds: this.elapsed(now) / 1000, wpm: s.wpm, rawWpm: s.rawWpm, acc: s.acc, perfectRate: s.perfectRate };
  }
}
