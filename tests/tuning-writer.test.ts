import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { writeTuning } from '../scripts/tuning-writer';
import { T } from '../src/tuning';

const SRC = `export const X = 1;

const defaults = {
  run: {
    seconds: 30,
    wordList: 'english-200' as 'english-200' | 'english-500',
    freedom: false, // monkeytype freedom mode, with a, comma
  },
  text: {
    colBg: '#000000',
    rowHeight: 1.6, // × fontSize
  },
};

export type Tuning = typeof defaults;
`;

describe('tuning writer', () => {
  it('replaces only the literal values, keeping comments and types', () => {
    const { src, changed } = writeTuning(SRC, {
      run: { seconds: 45, wordList: 'english-500', freedom: true },
      text: { colBg: '#101010', rowHeight: 1.6 },
    });
    expect(changed).toEqual(['run.seconds', 'run.wordList', 'run.freedom', 'text.colBg']);
    expect(src).toContain("    seconds: 45,\n");
    expect(src).toContain("    wordList: 'english-500' as 'english-200' | 'english-500',\n");
    expect(src).toContain('    freedom: true, // monkeytype freedom mode, with a, comma\n');
    expect(src).toContain("    colBg: '#101010',\n");
    expect(src).toContain('    rowHeight: 1.6, // × fontSize\n');
    expect(src.startsWith('export const X = 1;')).toBe(true);
  });

  it('rounds float noise from sliders', () => {
    const { src } = writeTuning(SRC, { text: { rowHeight: 1.7000000000000002 } });
    expect(src).toContain('    rowHeight: 1.7, // × fontSize');
  });

  it('round-trips the real tuning file without changes', () => {
    const real = readFileSync('src/tuning.ts', 'utf8');
    const { src, changed } = writeTuning(real, JSON.parse(JSON.stringify(T)));
    expect(changed).toEqual([]);
    expect(src).toBe(real);
  });

  it('can reach every value in the real tuning file', () => {
    const real = readFileSync('src/tuning.ts', 'utf8');
    const bumped: Record<string, Record<string, unknown>> = JSON.parse(JSON.stringify(T));
    let n = 0;
    for (const sec of Object.values(bumped))
      for (const k of Object.keys(sec)) {
        const v = sec[k];
        sec[k] = typeof v === 'number' ? v + 1 : typeof v === 'boolean' ? !v : v + 'x';
        n++;
      }
    const { changed } = writeTuning(real, bumped);
    expect(changed.length).toBe(n);
  });
});
