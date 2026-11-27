/**
 * Headless balance report: `npm run sim [baselineWpm]`
 * Checks the core promise: a great run (all perfect, ahead the whole way) ≈ 3× a typical run.
 */
import words200 from '../src/data/words/english-200.json';
import { makeRng } from '../src/core/rng';
import { ConstantPace } from '../src/core/pace/model';
import { defaultRules } from '../src/core/scoring/rules';
import { FrequencySource } from '../src/core/words/source';
import { calibratedBot, median, percentile, simulateRun, type ExpectedOptions } from '../src/core/sim/expected';
import { RunState } from '../src/core/level/level';
import { T } from '../src/tuning';

// Usage: npm run sim -- 80 score.streakAdd=0.15 score.aheadAdd=0.4
const args = process.argv.slice(2);
for (const a of args.filter((x) => x.includes('='))) {
  const [path, v] = a.split('=');
  const keys = path.split('.');
  let o: any = T;
  for (const k of keys.slice(0, -1)) o = o[k];
  const last = keys[keys.length - 1];
  o[last] = typeof o[last] === 'boolean' ? v === 'true' : Number(v);
}
const baseline = Number(args.find((x) => !x.includes('=')) ?? 80);
const N = 300;
const makeSource = () => new FrequencySource(words200);
const avg = makeSource().avgLength;
const rules = defaultRules();
const race = { headStartSec: T.race.headStartSec, fire: T.fire };
const opts: ExpectedOptions = {
  makeSource, avgWordLen: avg, seconds: T.run.seconds, baselineWpm: baseline,
  perfectRate: T.profile.defaultPerfectRate, rules, score: T.score,
  paceMult: T.race.paceMult, ...race,
};
const ghost = new ConstantPace(baseline * T.race.paceMult);

function batch(label: string, wpm: number, perfectRate: number) {
  const bot = calibratedBot(opts, wpm, perfectRate);
  const res = Array.from({ length: N }, (_, i) =>
    simulateRun({ makeSource, seconds: T.run.seconds, bot, ghost, rules, score: T.score, seed: 5000 + i, ...race }),
  );
  const scores = res.map((r) => r.score);
  const wpms = res.map((r) => r.wpm);
  const perf = res.map((r) => r.breakdown.perfectWords / Math.max(1, r.breakdown.words.length));
  const avgMult = res.map((r) => r.breakdown.words.reduce((s, w) => s + w.mult, 0) / Math.max(1, r.breakdown.words.length));
  const raceM = res.map((r) => r.breakdown.raceMult);
  const aheadS = res.map((r) => r.log.race?.aheadShare ?? 0);
  const fireS = res.map((r) => r.log.race?.fireShare ?? 0);
  const letterV = res.map((r) => { const ls = r.breakdown.words.flatMap((w) => w.letters).filter((l) => l.correct); return ls.reduce((a, l) => a + l.chips, 0) / Math.max(1, ls.length); });
  console.log(
    `${label.padEnd(26)} netWPM ${median(wpms).toFixed(0).padStart(4)}  perfect ${(median(perf) * 100).toFixed(0).padStart(3)}%` +
      `  avgMult ${median(avgMult).toFixed(2).padStart(5)}  ahead ${(median(aheadS) * 100).toFixed(0).padStart(3)}%  tiers ${[1, 2, 3, 4].map((k) => (res.reduce((a, r) => a + (r.tierShare?.[k] ?? 0), 0) / res.length * 100).toFixed(0).padStart(2)).join('/')}%  letter ${median(letterV).toFixed(2)}  score med ${median(scores).toFixed(0).padStart(5)}  p90 ${percentile(scores, 0.9).toFixed(0).padStart(5)}`,
  );
  return { scores, med: median(scores) };
}

console.log(`baseline ${baseline} WPM, ${T.run.seconds}s runs, english-200 (avg len ${avg.toFixed(2)}), ${N} sims each\n`);
const typical = batch('typical (baseline, 85%)', baseline, 0.85);
batch('sloppy (baseline, 70%)', baseline, 0.7);
batch('slow (90%, 85%)', baseline * 0.9, 0.85);
batch('fast (110%, 85%)', baseline * 1.1, 0.85);
const near = batch('near-perfect (110%, 97%)', baseline * 1.1, 0.97);
const great = batch('great (115%, 100%)', baseline * 1.15, 0.999);

console.log(`\nnear-perfect ÷ typical = ${(near.med / typical.med).toFixed(2)}  (goal: just reaches 3 = clears a level in one run)`);
console.log(`great ÷ typical = ${(great.med / typical.med).toFixed(2)}`);

// Level clear rates: 3 attempts at the target with typical play.
const rng = makeRng(9);
let cleared = 0;
const trials = 2000;
for (let i = 0; i < trials; i++) {
  const r = new RunState(baseline, typical.med, () => T.level);
  let out = 'continue';
  while (out === 'continue') out = r.addScore(typical.scores[rng.int(typical.scores.length)]);
  if (out === 'cleared') cleared++;
}
console.log(`typical play clears a level (3 runs, target ${T.level.targetMult}× median) ${((cleared / trials) * 100).toFixed(0)}% of the time`);
