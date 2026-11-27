import { describe, expect, it } from 'vitest';
import { makeRng } from '../src/core/rng';
import { SequenceSource } from '../src/core/words/source';
import { TypingEngine } from '../src/core/typing/engine';
import {
  RunTracker, addRun, consistency, emptyAnalytics, importMonkeytype, parse, report, serialize, summarize, type RunSummary,
} from '../src/core/analytics/analytics';

function playRun(words: string[], msPerKey: number, typo = false) {
  const e = new TypingEngine(new SequenceSource(words), makeRng(1), { seconds: 30, maxExtra: 8 });
  let t = 1000;
  words.forEach((w, i) => {
    for (const ch of w) e.input('char', typo && i === 1 ? 'x' : ch, (t += msPerKey));
    e.input('space', undefined, (t += msPerKey));
  });
  e.update(31000);
  return { e, log: e.log(31000), end: t };
}

const summary = (over: Partial<RunSummary> = {}): RunSummary => ({
  t: 29_000_000, out: 'done', sec: 30, wpm: 80, raw: 82, acc: 97, cons: 78, perf: 85, words: 40, ghost: 77,
  lead: [0.8, -0.2, 1.5], ahead: 90, tiers: [40, 40, 15, 5, 0], catchups: 1, douses: 0, score: 3000, goal: 33,
  lvl: 1, wl: 'english-200', trace: [3, 5, 8], ...over,
});

describe('analytics', () => {
  it('consistency is 100 for perfectly even typing and drops when bursty', () => {
    const even = Array.from({ length: 300 }, (_, i) => i * 100);
    expect(consistency(even, 0, 30000)).toBeGreaterThan(99);
    const bursty = [...Array.from({ length: 150 }, (_, i) => i * 20), ...Array.from({ length: 50 }, (_, i) => 15000 + i * 300)];
    expect(consistency(bursty, 0, 30000)).toBeLessThan(40);
  });

  it('tracker samples the race once a second and splits time by heat tier', () => {
    const tr = new RunTracker();
    tr.hasGhost = true;
    for (let ms = 16; ms <= 5008; ms += 16) tr.frame(16, ms, ms < 2500 ? -0.5 : 1, ms < 2500 ? 0 : 2);
    const r = tr.result();
    expect(tr.trace.length).toBe(5);
    expect(r.ahead).toBe(50);
    expect(r.tiers[0]).toBe(50);
    expect(r.tiers[2]).toBe(50);
    expect(r.lead[1]).toBe(-0.5);
  });

  it('summarizes a run compactly and learns per-key timing', () => {
    const { log, end } = playRun(['the', 'cat', 'sat', 'there'], 150, true);
    const tr = new RunTracker();
    const s = summarize(log, tr, { outcome: 'done', ghostWpm: 70, score: 100, target: 400, level: 1, wordList: 'test', now: 0 }, 1150, end);
    expect(s.goal).toBe(25);
    expect(s.perf).toBe(75);
    expect(s.ghost).toBe(0); // no ghost tracked -> no race numbers
    expect(JSON.stringify(s).length).toBeLessThan(400);
    const data = emptyAnalytics();
    addRun(data, s, log);
    expect(data.keys.ch['t'][0]).toBe(150);
    expect(data.keys.bi['th'][0]).toBe(150);
    expect(data.keys.ch['x'][2]).toBe(1000); // always wrong
    expect(data.life.keys).toBe(14);
    expect(data.life.errors).toBe(3);
  });

  it('stays bounded: run ring, traces only on recent runs, day rows', () => {
    const data = emptyAnalytics();
    for (let i = 0; i < 260; i++) addRun(data, summary({ t: 29_000_000 + i * 1440, out: i % 4 === 0 ? 'quit' : 'done' }), null);
    expect(data.runs.length).toBe(100);
    expect(data.runs.filter((r) => r.trace).length).toBe(30);
    expect(data.days.length).toBe(180);
    expect(data.life.started).toBe(260);
    expect(data.life.quits).toBe(65);
    const json = serialize(data);
    expect(json.length).toBeLessThan(64 * 1024);
    expect(parse(JSON.parse(json)).runs.length).toBe(100);
  });

  it('reports quits separately so kept runs are not the only story', () => {
    const data = emptyAnalytics();
    for (let i = 0; i < 10; i++) addRun(data, summary({ wpm: 80 + i, out: i < 3 ? 'quit' : 'done' }), null);
    const r = report(data, 10);
    expect(r.quitRate).toBe(30);
    expect(r.wpm).toBe(86); // median of the 7 kept runs (83..89)
  });

  it('summarizes a monkeytype export without keeping the rows', () => {
    const head = '_id,isPb,wpm,acc,rawWpm,consistency,charStats,mode,mode2,quoteLength,restartCount,testDuration,afkDuration,incompleteTestSeconds,punctuation,numbers,language,funbox,difficulty,lazyMode,blindMode,bailedOut,tags,timestamp';
    const rows = Array.from({ length: 40 }, (_, i) =>
      `id${i},false,${70 + i},96,${70 + i},75,1;0;0;0,time,30,-1,2,30,0,20,false,false,english,,normal,false,false,false,,${1700000000000 + i * 1000}`,
    );
    rows.push('zz,false,200,100,200,90,1;0;0;0,words,10,-1,0,5,0,0,false,false,english_450k,,normal,false,false,false,,1700000999000');
    const x = importMonkeytype([head, ...rows].join('\n'))!;
    expect(x.runs).toBe(40); // the words-mode row is ignored
    expect(x.restartsPerRun).toBe(2);
    expect(x.abandonedTimeShare).toBeCloseTo(0.4, 1);
    expect(x.suggestedBaseline).toBeLessThan(x.medianWpm);
  });
});
