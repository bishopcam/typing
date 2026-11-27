/**
 * Read an analytics export (tuning panel → "download analytics JSON") or a monkeytype results.csv and
 * print a tuning report.
 *   npm run analytics -- ~/Downloads/typing-analytics-2026-11-27.json
 *   npm run analytics -- ~/Downloads/results.csv
 */
import { readFileSync } from 'node:fs';
import { importMonkeytype, parse, report } from '../src/core/analytics/analytics';

const file = process.argv[2];
if (!file) {
  console.log('usage: npm run analytics -- <analytics.json | results.csv>');
  process.exit(1);
}
const text = readFileSync(file, 'utf8');

if (file.endsWith('.csv')) {
  const x = importMonkeytype(text);
  console.log(x ? x : 'no 30s english tests found');
  process.exit(0);
}

const data = parse(JSON.parse(text));
const r = report(data, 50);
console.log('last 50 runs:', { ...r, lifetime: undefined, external: undefined });
console.log('lifetime:', { ...r.lifetime, wpmHist: undefined });

// average lead over the ghost at each second of a run (from the race traces) — shows the shape of the race:
// does the head start hold, does the director reel people in mid-run, do runs fall apart late?
const traced = data.runs.filter((s) => s.trace && s.out !== 'quit');
if (traced.length) {
  const secs = Math.max(...traced.map((s) => s.trace!.length));
  const row: string[] = [];
  for (let i = 0; i < secs; i += 3) {
    const at = traced.map((s) => s.trace![i]).filter((v) => v !== undefined);
    row.push(`${i + 1}s ${(at.reduce((a, b) => a + b, 0) / at.length / 10).toFixed(2)}`);
  }
  console.log(`lead by second (${traced.length} runs):`, row.join(' · '));
}

console.log('\nrecent runs:');
for (const s of data.runs.slice(-15)) {
  const when = new Date(s.t * 60000).toISOString().slice(5, 16).replace('T', ' ');
  console.log(
    `${when} ${s.out.padEnd(4)} ${String(s.wpm).padStart(5)} wpm  acc ${s.acc}%  cons ${s.cons}%  ` +
      `ghost ${s.ghost}  lead ${s.lead.join('/')}s  ahead ${s.ahead}%  tiers ${s.tiers.join('/')}  goal ${s.goal}%`,
  );
}
if (data.ext) console.log('\nmonkeytype:', data.ext);
