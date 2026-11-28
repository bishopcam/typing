import { describe, expect, it } from 'vitest';
import { makeRng } from '../src/core/rng';
import { SequenceSource } from '../src/core/words/source';
import { TypingEngine } from '../src/core/typing/engine';
import { DouseWatch } from '../src/core/pace/douseWatch';

const engine = (words: string[]) => new TypingEngine(new SequenceSource(words), makeRng(1), { seconds: 30, maxExtra: 8 });

function type(e: TypingEngine, s: string, t0 = 0): number {
  let t = t0;
  for (const ch of s) {
    if (ch === ' ') e.input('space', undefined, t);
    else e.input('char', ch, t);
    t += 100;
  }
  return t;
}

describe('douse watch', () => {
  it('a typo is safe until the ghost reaches it; fixed in time, the fire stays', () => {
    const e = engine(['abcd', 'efgh']);
    const w = new DouseWatch();
    type(e, 'abx'); // wrong 'c' at stream index 2
    expect(w.check(e, 1.5, 1)).toBeNull(); // ghost hasn't reached it
    e.input('back', undefined, 300);
    e.input('char', 'c', 400); // fixed
    expect(w.check(e, 2.5, 1)).toBeNull();
  });

  it('the ghost reaching an unfixed typo puts it out (once)', () => {
    const e = engine(['abcd', 'efgh']);
    const w = new DouseWatch();
    type(e, 'abxd');
    expect(w.check(e, 1.9, 1)).toBeNull();
    expect(w.check(e, 2.1, 1)).toBe('typo');
    expect(w.check(e, 3.5, 1)).toBeNull();
  });

  it('skipped and extra letters count once the ghost reaches them', () => {
    const e = engine(['abcd', 'efgh', 'ijk']);
    const w = new DouseWatch();
    type(e, 'ab efghzz '); // 'cd' skipped, 'zz' extra
    expect(w.check(e, 1.5, 1)).toBeNull();
    expect(w.check(e, 2, 1)).toBe('typo'); // the skipped 'c'
    expect(w.check(e, 3, 1)).toBe('typo'); // the skipped 'd'
    expect(w.check(e, 8.5, 1)).toBeNull(); // "efgh" itself is right
    expect(w.check(e, 9, 1)).toBe('typo'); // the space after it: extras
  });

  it('falling behind puts it out the moment the lead crosses zero', () => {
    const e = engine(['abcd']);
    const w = new DouseWatch();
    expect(w.check(e, 0, 0.5)).toBeNull();
    expect(w.check(e, 0, -0.1)).toBe('behind');
    expect(w.check(e, 0, -0.5)).toBeNull(); // already behind
  });
});
