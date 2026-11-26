/**
 * Builds typing snippets from the public-domain Hemingway texts in src/data/source-texts/.
 * `npm run snippets` -> src/data/words/hemingway-snippets.json
 *
 * A snippet is one short sentence (or a clause of a longer one), lowercased, punctuation removed,
 * apostrophes dropped ("didn't" -> "didnt"), accents folded to plain letters.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SRC = 'src/data/source-texts';
const OUT = 'src/data/words/hemingway-snippets.json';
const MIN_WORDS = 4;
const MAX_WORDS = 14;
const SKIP = /copyright|scribner|reserved|reproduced|printed in|chapter|contents|book [ivx]+\b/i;

function clean(s: string): string[] {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[’'`]/g, '')
    .replace(/_/g, '')
    .toLowerCase()
    .replace(/[^a-z\s-]/g, ' ')
    .replace(/-+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

const out: { book: string; text: string }[] = [];
const seen = new Set<string>();
for (const file of readdirSync(SRC).filter((f) => f.endsWith('.txt')).sort()) {
  const book = file.replace(/\.txt$/, '');
  const raw = readFileSync(join(SRC, file), 'utf8');
  // paragraphs -> sentences; skip headings, front matter and anything with digits
  const paras = raw.split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim());
  for (const p of paras) {
    if (p.split(' ').length < MIN_WORDS || SKIP.test(p) || /\d/.test(p)) continue;
    if (p === p.toUpperCase()) continue;
    for (const sentence of p.split(/(?<=[.!?])\s+|\s+[—–]\s*|—/)) {
      // long sentences are cut at their commas/semicolons into clauses
      const pieces = clean(sentence).length > MAX_WORDS ? sentence.split(/[,;:]\s*/) : [sentence];
      for (const piece of pieces) {
        const words = clean(piece);
        if (words.length < MIN_WORDS || words.length > MAX_WORDS) continue;
        if (words.some((w) => w.length > 14)) continue;
        const text = words.join(' ');
        if (seen.has(text)) continue;
        seen.add(text);
        out.push({ book, text });
      }
    }
  }
}

const grouped: Record<string, string[]> = {};
for (const s of out) (grouped[s.book] ??= []).push(s.text);
writeFileSync(OUT, JSON.stringify(grouped));
const byBook: Record<string, number> = {};
for (const s of out) byBook[s.book] = (byBook[s.book] ?? 0) + 1;
console.log(`${out.length} snippets`, byBook);
for (let i = 0; i < 8; i++) console.log('  ' + out[Math.floor(Math.random() * out.length)].text);
