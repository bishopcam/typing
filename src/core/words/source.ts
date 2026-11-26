import type { Rng } from '../rng';

/** Anything that can hand out the next word. Roguelike modifiers wrap these. */
export interface WordSource {
  next(rng: Rng): string;
  /** Average word length, used to size rows (~10 words per row). */
  readonly avgLength: number;
}

/** Uniform random pick from a frequency list, never the same word twice in a row (monkeytype-like). */
export class FrequencySource implements WordSource {
  readonly avgLength: number;
  private last = '';
  constructor(private readonly words: readonly string[]) {
    if (words.length < 2) throw new Error('word list too small');
    this.avgLength = words.reduce((s, w) => s + w.length, 0) / words.length;
  }
  next(rng: Rng): string {
    let w = rng.pick(this.words);
    for (let i = 0; i < 5 && w === this.last; i++) w = rng.pick(this.words);
    this.last = w;
    return w;
  }
}

/** Fixed sequence (intro passages, tests). Loops when exhausted. */
export class SequenceSource implements WordSource {
  readonly avgLength: number;
  private i = 0;
  constructor(private readonly words: readonly string[]) {
    this.avgLength = words.reduce((s, w) => s + w.length, 0) / Math.max(1, words.length);
  }
  next(): string {
    const w = this.words[this.i % this.words.length];
    this.i++;
    return w;
  }
}

/**
 * Plays whole snippets (short passages) word by word, in order, then picks another at random.
 * Never repeats the same snippet twice in a row.
 */
export class SnippetSource implements WordSource {
  readonly avgLength: number;
  private queue: string[] = [];
  private last = -1;
  constructor(private readonly snippets: readonly string[]) {
    if (!snippets.length) throw new Error('no snippets');
    let letters = 0;
    let words = 0;
    for (let i = 0; i < snippets.length; i += Math.max(1, Math.floor(snippets.length / 2000))) {
      for (const w of snippets[i].split(' ')) {
        letters += w.length;
        words++;
      }
    }
    this.avgLength = letters / Math.max(1, words);
  }
  next(rng: Rng): string {
    if (!this.queue.length) {
      let i = rng.int(this.snippets.length);
      if (i === this.last && this.snippets.length > 1) i = (i + 1) % this.snippets.length;
      this.last = i;
      this.queue = this.snippets[i].split(' ');
    }
    return this.queue.shift()!;
  }
}
