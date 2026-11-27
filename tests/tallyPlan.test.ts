import { describe, expect, it } from 'vitest';
import { heatCap, hypeFor, planTally, type PlanWord, type TallyPlanParams } from '../src/core/scoring/tallyPlan';

const P: TallyPlanParams = {
  firstGapMs: 900, baseGapMs: 420, streakAccel: 0.84, streakAccelCap: 10, missGapMs: 650, missMinMs: 280, minGapMs: 40,
  budgetSec: 5, budgetHypeSec: 6.5, hypeFrom: 0.2, hypeFull: 1, hypeMax: 2.2, heatGain: 0.07, heatDecay: 0.9,
  heatFizzle: 0.35, fullDetailMs: 260, briefDetailMs: 90,
};

/** A run of `n` words where every `missEvery`-th word is missed, each word worth `score`. */
function run(n: number, score: number, missEvery = 0): PlanWord[] {
  let streak = 0;
  return Array.from({ length: n }, (_, i) => {
    const miss = missEvery > 0 && i % missEvery === missEvery - 1;
    streak = miss ? 0 : streak + 1;
    return { score: miss ? Math.round(score * 0.3) : score, streak, perfect: !miss };
  });
}

describe('tally plan', () => {
  it('hype is the log of score ÷ goal: calm for a typical run, full at the goal, extreme at 5×', () => {
    expect(hypeFor(1 / 3, P)).toBeGreaterThan(0.2);
    expect(hypeFor(1 / 3, P)).toBeLessThan(0.5);
    expect(hypeFor(1, P)).toBeCloseTo(1);
    expect(hypeFor(5, P)).toBeCloseTo(2);
    expect(hypeFor(0.1, P)).toBe(0);
    expect(heatCap(0.3)).toBeLessThan(0.6); // a typical run never gets the full show
    expect(heatCap(1)).toBe(1);
  });

  it('is scale-free: multiplying every score and the goal by 100 gives the same plan', () => {
    const a = planTally(run(40, 30, 6), 3600, 3, P);
    const b = planTally(run(40, 3000, 6), 360000, 3, P);
    expect(b.hype).toBeCloseTo(a.hype);
    expect(b.duration).toBeCloseTo(a.duration);
    b.beats.forEach((x, i) => expect(x.impact).toBeCloseTo(a.beats[i].impact, 1));
  });

  it('streaks speed up toward their end; a miss breaks the rhythm and cools the heat', () => {
    const p = planTally(run(20, 30, 8), 1800, 3, P);
    const b = p.beats;
    expect(b[6].gap).toBeLessThan(b[2].gap); // deeper in the streak = faster
    expect(b[7].miss).toBe(true);
    expect(b[7].gap).toBeGreaterThan(b[6].gap); // the miss gets a beat
    expect(b[7].heat).toBeLessThan(b[6].heat); // and the heat fizzles
  });

  it('fits the time budget, longer only for great runs; the first word keeps its time', () => {
    const calm = planTally(run(60, 30, 5), 60000, 3, P); // far below the goal: no hype, base budget
    const great = planTally(run(60, 30), 1500, 3, P);
    expect(calm.duration).toBeLessThanOrEqual(5.01);
    expect(great.duration).toBeLessThanOrEqual(6.51);
    expect(great.hype).toBeGreaterThan(calm.hype);
    expect(calm.beats[0].gap).toBeCloseTo(0.9);
    expect(calm.beats[0].detail).toBe('full');
  });

  it('a bad run with many misses still stays short', () => {
    const bad = planTally(run(50, 10, 2), 9000, 3, P);
    expect(bad.duration).toBeLessThanOrEqual(5.01);
  });

  it('big words read as big against a typical word for the level', () => {
    const words: PlanWord[] = [
      { score: 30, streak: 1, perfect: true },
      { score: 240, streak: 2, perfect: true },
    ];
    const p = planTally(words, 180, 3, P); // typical word here = 180 / 3 / 2 = 30
    expect(p.beats[0].impact).toBeCloseTo(0, 1);
    expect(p.beats[1].impact).toBeGreaterThan(2.8);
  });
});
