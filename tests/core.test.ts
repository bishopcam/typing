import { describe, expect, it } from 'vitest';
import { makeRng } from '../src/core/rng';
import { SequenceSource, SnippetSource } from '../src/core/words/source';
import { TypingEngine } from '../src/core/typing/engine';
import { layoutRows, nextTopRow, charsPerRow } from '../src/core/typing/rows';
import { ConstantPace, PaceTimeline, WeightedPace, gapMs, normalizedWeights, msPerChar } from '../src/core/pace/model';
import { SkillProfile, nextBaseline, type ProfileParams } from '../src/core/pace/profile';
import { Tension, type TensionParams } from '../src/core/pace/tension';
import { scoreRun } from '../src/core/scoring/score';
import { aheadBonus, defaultRules, letterChips, perfectWord, streakBonus, wrongWord, type ScoreParams } from '../src/core/scoring/rules';
import { RaceDirector, type DirectorParams } from '../src/core/pace/director';
import { FireMeter, type FireMeterParams } from '../src/core/pace/fireMeter';
import { RunState } from '../src/core/level/level';
import { launchSchedule } from '../src/core/scoring/schedule';

const engine = (words: string[], seconds = 30) =>
  new TypingEngine(new SequenceSource(words), makeRng(1), { seconds, maxExtra: 8 });

function typeWord(e: TypingEngine, s: string, t0: number, dt = 100): number {
  let t = t0;
  for (const ch of s) {
    if (ch === ' ') e.input('space', undefined, t);
    else e.input('char', ch, t);
    t += dt;
  }
  return t;
}

describe('TypingEngine', () => {
  it('starts the timer on the first key and submits words with space', () => {
    const e = engine(['hello', 'world']);
    expect(e.started).toBe(false);
    typeWord(e, 'hello ', 1000);
    expect(e.startedAt).toBe(1000);
    expect(e.wi).toBe(1);
    expect(e.words[0].submitted).toBe(true);
    expect(e.words[0].hadError).toBe(false);
  });

  it('a corrected typo is not perfect', () => {
    const e = engine(['cat', 'dog']);
    e.input('char', 'c', 0);
    e.input('char', 'x', 10);
    e.input('back', undefined, 20);
    e.input('char', 'a', 30);
    e.input('char', 't', 40);
    e.input('space', undefined, 50);
    expect(e.words[0].typed).toBe('cat');
    expect(e.words[0].hadError).toBe(true);
  });

  it('space on an empty word is ignored; backword clears the word', () => {
    const e = engine(['abc', 'def']);
    expect(e.input('space', undefined, 0)).toBeNull();
    e.input('char', 'a', 0);
    e.input('char', 'b', 1);
    e.input('backword', undefined, 2);
    expect(e.current.typed).toBe('');
    expect(e.wi).toBe(0);
  });

  it('extra letters do not advance the char index', () => {
    const e = engine(['ab', 'cd']);
    typeWord(e, 'abzz', 0);
    expect(e.charIndex()).toBe(2);
    e.input('space', undefined, 500);
    expect(e.charIndex()).toBe(3);
  });

  it('finishes after the time limit', () => {
    const e = engine(['a', 'b'], 30);
    e.input('char', 'a', 0);
    expect(e.update(29999)).toBe(false);
    expect(e.update(30000)).toBe(true);
    expect(e.input('char', 'b', 30001)).toBeNull();
  });

  it('rejects keys timestamped after the timer ran out', () => {
    const e = engine(['ab', 'cd'], 30);
    e.input('char', 'a', 0);
    expect(e.input('char', 'b', 30500)).toBeNull();
    expect(e.finished).toBe(true);
    expect(e.current.typed).toBe('a');
  });

  it('a word-count test finishes as soon as the last word is typed correctly', () => {
    const e = new TypingEngine(new SequenceSource(['ab', 'cd']), makeRng(1), { seconds: 0, wordLimit: 2, maxExtra: 8 });
    typeWord(e, 'ab cd', 0);
    expect(e.finished).toBe(true);
    expect(e.words[1].submitted).toBe(true);
    expect(e.stats(400).submitted).toBe(2);
  });

  it('a wrong last word still needs space to finish', () => {
    const e = new TypingEngine(new SequenceSource(['ab', 'cd']), makeRng(1), { seconds: 0, wordLimit: 2, maxExtra: 8 });
    typeWord(e, 'ab cx', 0);
    expect(e.finished).toBe(false);
    e.input('space', undefined, 500);
    expect(e.finished).toBe(true);
  });

  it('charAt walks the word stream with spaces', () => {
    const e = engine(['ab', 'cd']);
    expect([0, 1, 2, 3, 4, 5].map(e.charAt).join('')).toBe('ab cd ');
  });
});

describe('deleting like monkeytype', () => {
  it('backspace on an empty word steps back into a wrong previous word, keeping its input', () => {
    const e = engine(['cat', 'dog']);
    typeWord(e, 'cax ', 0);
    expect(e.wi).toBe(1);
    const r = e.input('back', undefined, 500);
    expect(r?.kind).toBe('backprev');
    expect(e.wi).toBe(0);
    expect(e.current.typed).toBe('cax');
    expect(e.current.submitted).toBe(false);
    e.input('back', undefined, 600);
    e.input('char', 't', 700);
    e.input('space', undefined, 800);
    expect(e.words[0].typed).toBe('cat');
    expect(e.words[0].hadError).toBe(true); // fixed, but still not perfect
  });

  it('cannot step back into a correct word unless freedom mode is on', () => {
    const e = engine(['cat', 'dog']);
    typeWord(e, 'cat ', 0);
    expect(e.input('back', undefined, 500)).toBeNull();
    e.opts.freedom = true;
    expect(e.input('back', undefined, 600)?.kind).toBe('backprev');
  });

  it('word-delete on an empty word jumps back and clears that word', () => {
    const e = engine(['cat', 'dog']);
    typeWord(e, 'cxt ', 0);
    e.input('backword', undefined, 500);
    expect(e.wi).toBe(0);
    expect(e.current.typed).toBe('');
  });

  it('respects the owner veto (word scrolled off screen)', () => {
    const e = engine(['cat', 'dog']);
    typeWord(e, 'cxt ', 0);
    e.canGoBack = () => false;
    expect(e.input('back', undefined, 500)).toBeNull();
  });

  it('keeps accuracy across going back', () => {
    const e = engine(['cat', 'dog']);
    typeWord(e, 'cxt ', 0);
    e.input('back', undefined, 500);
    expect(e.keysTotal).toBe(3);
    expect(e.keysCorrect).toBe(2);
  });
});

describe('tally schedule', () => {
  it('starts slow, accelerates, and lands near the target duration for any run size', () => {
    for (const n of [20, 45, 90]) {
      const t = launchSchedule(n, 0.62, 4.2, 0.014, 0.97);
      expect(t).toHaveLength(n);
      expect(t[1] - t[0]).toBeCloseTo(0.62, 5);
      expect(t[n - 1]).toBeLessThan(4.3);
      expect(t[n - 1]).toBeGreaterThan(3.5);
      for (let i = 2; i < n; i++) expect(t[i] - t[i - 1]).toBeLessThanOrEqual(t[i - 1] - t[i - 2] + 1e-9);
    }
  });
  it('a tiny run just plays slowly', () => {
    const t = launchSchedule(4, 0.62, 4.2, 0.014, 0.97);
    expect(t[3]).toBeLessThan(2);
  });
});

describe('snippet source', () => {
  it('plays whole snippets in order, word by word', () => {
    const src = new SnippetSource(['the sun also rises', 'it was a fine day']);
    const rng = makeRng(4);
    const got = Array.from({ length: 9 }, () => src.next(rng)).join(' ');
    expect(['the sun also rises it was a fine day', 'it was a fine day the sun also rises']).toContain(got);
  });
});

describe('rows', () => {
  it('wraps words and scrolls only when entering the third row', () => {
    const lay = layoutRows([3, 3, 3, 3, 3, 3], 7); // "aaa bbb" per row
    expect(lay.wordRow).toEqual([0, 0, 1, 1, 2, 2]);
    expect(lay.wordCol).toEqual([0, 4, 0, 4, 0, 4]);
    expect(nextTopRow(0, 0)).toBe(0);
    expect(nextTopRow(1, 0)).toBe(0);
    expect(nextTopRow(2, 0)).toBe(1);
    expect(nextTopRow(3, 1)).toBe(2);
    expect(nextTopRow(1, 2)).toBe(2); // never scrolls back
  });
  it('sizes rows to ~10 average words', () => {
    expect(charsPerRow(10, 4.5)).toBe(54);
  });
});

describe('pace', () => {
  it('60 WPM is 200ms per char', () => {
    expect(msPerChar(60)).toBe(200);
    const tl = new PaceTimeline(new ConstantPace(60), () => 'a');
    expect(tl.timeAt(5)).toBe(1000);
    expect(tl.posAt(1100)).toBeCloseTo(5.5);
  });
  it('gap is positive when behind and negative when ahead', () => {
    const tl = new PaceTimeline(new ConstantPace(60), () => 'a');
    expect(gapMs(tl, 5, 1500)).toBe(500);
    expect(gapMs(tl, 10, 1500)).toBe(-500);
  });
  it('weighted pace averages 1.0 on its sample and slows on rare letters', () => {
    const sample = ['the', 'and', 'with', 'have'];
    const wf = normalizedWeights(sample);
    const text = sample.join(' ') + ' ';
    const avg = [...text].reduce((s, ch, i) => s + wf(ch, i ? text[i - 1] : ' '), 0) / text.length;
    expect(avg).toBeCloseTo(1, 5);
    const pace = new WeightedPace(60, wf);
    expect(pace.charMs(() => 'z', 0)).toBeGreaterThan(pace.charMs(() => 'e', 0));
  });
});

const PP: ProfileParams = { alphaUp: 0.35, alphaDown: 0.08, maxDropPct: 0.03, defaultWpm: 50, defaultPerfectRate: 0.85, partialWeight: 0.5, partialMinSec: 8 };

describe('profile', () => {
  it('rises fast and falls slowly with a drop cap', () => {
    expect(nextBaseline(null, 80, PP)).toBe(80);
    expect(nextBaseline(80, 100, PP)).toBeCloseTo(87);
    expect(nextBaseline(80, 70, PP)).toBeCloseTo(79.2);
    expect(nextBaseline(80, 20, PP)).toBeCloseTo(77.6); // capped at 3%
  });
  it('sandbagging many runs only lowers the baseline slowly', () => {
    const p = new SkillProfile();
    p.record({ wpm: 100, acc: 1, perfectRate: 1, t: 0, kind: 'run' }, PP);
    for (let i = 0; i < 5; i++) p.record({ wpm: 20, acc: 1, perfectRate: 1, t: 0, kind: 'run' }, PP);
    expect(p.baseline!).toBeGreaterThan(85);
  });
});

const TP: TensionParams = {
  halfLifeMs: 200, behindStart: 0.35, behindFull: 3, aheadStart: 0.3, aheadFull: 2.5,
  catchMinDebt: 0.5, catchMinMs: 300, catchPass: 0.05,
};

describe('tension', () => {
  it('fires a catch-up after a real debt episode, with hysteresis', () => {
    const t = new Tension();
    let now = 0;
    // behind by 1s for 500ms
    for (; now < 500; now += 16) expect(t.update(16, 1000, now, TP)).toBeNull();
    // back level with the ghost: no event yet (needs to pass by 50ms)
    expect(t.update(16, 0, (now += 16), TP)).toBeNull();
    expect(t.update(16, -20, (now += 16), TP)).toBeNull();
    const ev = t.update(16, -80, (now += 16), TP);
    expect(ev?.magnitude).toBeCloseTo(1);
    // no repeat
    expect(t.update(16, -80, (now += 16), TP)).toBeNull();
  });
  it('a brief blip behind does not count as debt', () => {
    const t = new Tension();
    t.update(16, 900, 0, TP);
    t.update(16, 900, 100, TP);
    expect(t.update(16, -100, 116, TP)).toBeNull();
  });
  it('signed value: negative behind, positive ahead', () => {
    const t = new Tension();
    for (let i = 0; i < 200; i++) t.update(16, 3000, i * 16, TP);
    expect(t.value).toBeLessThan(-0.9);
    const u = new Tension();
    for (let i = 0; i < 200; i++) u.update(16, -3000, i * 16, TP);
    expect(u.value).toBeGreaterThan(0.9);
  });
});

const SP: ScoreParams = {
  letterChip: 1, tierGlow: 1.25, tierFire: 1.5, tierViolet: 2, tierJet: 2.5, wrongWordX: 0.5, letterValues: false, perfectX: 2, streakAdd: 0.1, streakCap: 60, aheadAdd: 0.5, aheadPerSec: 0, aheadCapSec: 3,
  heatStreakFull: 20, heatLeadFull: 1, heatStreakShare: 0.65,
  raceEnabled: true, raceBase: 0.5, raceAhead: 2, raceCurve: 1.5, raceFire: 0.5, raceMin: 0.5, raceMax: 3,
};

describe('scoring', () => {
  it('scores chips × mult with perfect, streak and ahead bonuses', () => {
    const e = engine(['cat', 'dog', 'sun', 'red']);
    let t = typeWord(e, 'cat ', 0);
    e.words[0].gapAtSubmit = 200; // behind
    t = typeWord(e, 'dog ', t);
    e.words[1].gapAtSubmit = -300; // ahead
    t = typeWord(e, 'sux ', t); // wrong
    e.words[2].gapAtSubmit = -300;
    t = typeWord(e, 're', t); // partial
    e.update(30000);
    const b = scoreRun(e.log(30000), [letterChips, streakBonus, aheadBonus, perfectWord], SP);
    expect(b.words.map((w) => w.perfect)).toEqual([true, true, false, false]);
    // cat: 3 chips × (1) × 2 = 6
    expect(b.words[0].score).toBe(6);
    // dog: 3 × (1 + 0.1 streak + 0.5 ahead) × 2 = 9.6 -> 10
    expect(b.words[1].mult).toBeCloseTo(3.2);
    expect(b.words[1].score).toBe(10);
    // sux: 2 correct letters × (1 + 0.5 ahead) = 3
    expect(b.words[2].chips).toBe(2);
    expect(b.words[2].score).toBe(3);
    // partial "re": 2 chips × 1
    expect(b.words[3].partial).toBe(true);
    expect(b.words[3].score).toBe(2);
    expect(b.total).toBe(21);
  });
});

describe('race multiplier', () => {
  const run = (race?: { aheadShare: number; fireShare: number }) => {
    const e = engine(['cat', 'dog']);
    typeWord(e, 'cat dog ', 0);
    e.update(30000);
    const log = e.log(30000);
    log.race = race;
    return scoreRun(log, defaultRules(), SP);
  };
  it('multiplies the whole run, punishing a run spent behind and peaking at x3', () => {
    const base = run().total; // no race info -> x1
    expect(run({ aheadShare: 0, fireShare: 0 }).raceMult).toBe(0.5);
    expect(run({ aheadShare: 1, fireShare: 1 }).raceMult).toBe(3);
    const mid = run({ aheadShare: 0.7, fireShare: 0.2 });
    expect(mid.raceMult).toBeCloseTo(0.5 + 2 * Math.pow(0.7, 1.5) + 0.1);
    expect(mid.total).toBe(Math.round(base * mid.raceMult));
  });
});

const DP: DirectorParams = {
  enabled: true, headStartSec: 0.35, maxWarpSec: 0.6, maxRate: 0.12, accel: 0.8, comfortSec: 1, comfortHoldSec: 1.5,
  closeSec: 0.5, passFightSec: 1.2, farBehindSec: 1.5, settleSec: 5,
};

describe('race director', () => {
  it('gives the player a head start', () => {
    const d = new RaceDirector();
    expect(d.clock(200, DP)).toBe(0);
    expect(d.clock(1350, DP)).toBe(1000);
  });
  it('surges are bounded and fully paid back by the end of the run (zero-sum)', () => {
    for (const lead of [2, 0.2, -0.3, -3]) {
      const d = new RaceDirector();
      let maxWarp = 0;
      for (let t = 0; t <= 30000; t += 16) {
        d.update(16, t, 30000, -lead * 1000, DP);
        maxWarp = Math.max(maxWarp, Math.abs(d.warpMs));
      }
      expect(maxWarp).toBeLessThanOrEqual(600);
      expect(Math.abs(d.warpMs)).toBeLessThan(30);
    }
  });
  it('reels you in when you are comfortably ahead, eases off when you are far behind', () => {
    const ahead = new RaceDirector();
    for (let t = 0; t < 6000; t += 16) ahead.update(16, t, 30000, -2000, DP);
    expect(ahead.mode).toBe('reel-in');
    expect(ahead.warpMs).toBeGreaterThan(0);
    const behind = new RaceDirector();
    for (let t = 0; t < 6000; t += 16) behind.update(16, t, 30000, 2500, DP);
    expect(behind.mode).toBe('ease');
    expect(behind.warpMs).toBeLessThan(0);
  });
});

const FP: FireMeterParams = { gainPerSec: 1, gainFromSec: 0.1, drainPerSec: 1.5, typoDropTo: 1, wetSec: 1 };

describe('fire meter', () => {
  it('fills slowly when barely ahead and fast when way ahead', () => {
    const slow = new FireMeter();
    const fast = new FireMeter();
    for (let i = 0; i < 10; i++) {
      slow.update(1, 0.3, FP);
      fast.update(1, 1.5, FP);
    }
    expect(slow.raw).toBeCloseTo(0.9);
    expect(fast.raw).toBe(15);
    expect(slow.tier).toBe(0);
    expect(fast.tier).toBe(4);
  });
  it('tiers sit at doubling thresholds, evenly spaced on a log scale', () => {
    const m = new FireMeter();
    for (const [raw, tier] of [[0.99, 0], [1, 1], [3, 2], [7, 3], [15, 4]] as const) {
      m.raw = raw;
      expect(m.tier).toBe(tier);
    }
    m.raw = 3;
    expect(m.heat).toBeCloseTo(2);
  });
  it('drains while behind; a typo drops to a simmer and keeps it wet', () => {
    const m = new FireMeter();
    m.raw = 7;
    m.typo(FP);
    expect(m.tier).toBe(1);
    m.update(0.5, 2, FP);
    expect(m.raw).toBe(1); // wet: no gain
    m.update(1, -1, FP);
    expect(m.raw).toBe(0);
  });
});

describe('fire-tier letters and wrong words', () => {
  const P: ScoreParams = { ...SP, letterChip: 4 };
  it('pays letters by the tier they were typed at, wrong letters 0, a wrong word half', () => {
    const e = engine(['abcde', 'fgh']);
    let t = 0;
    for (const [ch, tier] of [['a', 0], ['b', 1], ['c', 2], ['d', 3], ['e', 4]] as const) {
      e.tierNow = tier;
      e.input('char', ch, (t += 100));
    }
    e.input('space', undefined, (t += 100));
    e.tierNow = 0;
    typeWord(e, 'fxh ', t);
    e.update(30000);
    const b = scoreRun(e.log(30000), [letterChips, wrongWord], P);
    expect(b.words[0].letters.map((l) => l.chips)).toEqual([4, 5, 6, 8, 10]);
    expect(b.words[1].letters.map((l) => l.chips)).toEqual([4, 0, 4]);
    expect(b.words[1].mult).toBe(0.5);
    expect(b.words[1].score).toBe(4);
  });
});

describe('level', () => {
  it('clears when the summed score reaches the target, fails after the attempts', () => {
    const r = new RunState(80, 100, () => ({ attempts: 3, targetMult: 3, growth: 1.25 }));
    expect(r.target()).toBe(300);
    expect(r.addScore(100)).toBe('continue');
    expect(r.addScore(100)).toBe('continue');
    expect(r.addScore(99)).toBe('failed');
    const s = new RunState(80, 100, () => ({ attempts: 3, targetMult: 3, growth: 1.25 }));
    expect(s.addScore(310)).toBe('cleared');
    s.nextLevel();
    expect(s.target()).toBe(375);
  });
});
