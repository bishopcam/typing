import { makeRng } from '../rng';
import { ConstantPace, PaceTimeline, gapMs, type PaceModel } from '../pace/model';
import { scoreRun } from '../scoring/score';
import type { Rule, ScoreBreakdown, ScoreParams } from '../scoring/rules';
import { TypingEngine, type RunLog } from '../typing/engine';
import type { WordSource } from '../words/source';
import { BotTypist, errRateForPerfectRate, type BotParams } from './bot';

export interface SimOptions {
  makeSource: () => WordSource;
  seconds: number;
  bot: BotParams;
  /** Ghost the bot is measured against. */
  ghost: PaceModel;
  rules: readonly Rule[];
  score: ScoreParams;
  seed: number;
}

export interface SimResult {
  log: RunLog;
  breakdown: ScoreBreakdown;
  score: number;
  wpm: number;
}

/** Play one headless run with the bot. */
export function simulateRun(o: SimOptions): SimResult {
  const rng = makeRng(o.seed);
  const eng = new TypingEngine(o.makeSource(), rng, { seconds: o.seconds, maxExtra: 8 });
  const timeline = new PaceTimeline(o.ghost, eng.charAt);
  const bot = new BotTypist(o.bot, makeRng(o.seed ^ 0x9e3779b9));
  let t = 0;
  const end = o.seconds * 1000;
  for (let guard = 0; guard < 100000; guard++) {
    const a = bot.nextAction(eng);
    if (eng.started) t += a.delay;
    if (eng.started && t >= end) break;
    const res = eng.input(a.kind, a.ch, t);
    if (res?.kind === 'submit') res.word.gapAtSubmit = gapMs(timeline, eng.charIndex(), eng.elapsed(t));
  }
  eng.update(end);
  const log = eng.log(end);
  const breakdown = scoreRun(log, o.rules, o.score);
  return { log, breakdown, score: breakdown.total, wpm: log.wpm };
}

export const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};
export const percentile = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0;
};

export interface ExpectedOptions {
  makeSource: () => WordSource;
  avgWordLen: number;
  seconds: number;
  baselineWpm: number;
  perfectRate: number;
  rules: readonly Rule[];
  score: ScoreParams;
  sims?: number;
}

/** Bot params whose *net* WPM lands near `targetWpm` (errors cost time, so nominal runs a bit hotter). */
export function calibratedBot(o: ExpectedOptions, targetWpm: number, perfectRate: number): BotParams {
  const bot: BotParams = {
    wpm: targetWpm,
    errRate: errRateForPerfectRate(perfectRate, o.avgWordLen),
    jitter: 0.35,
    fixRate: 0.85,
    noticeChars: 2,
  };
  const ghost = new ConstantPace(targetWpm);
  for (let pass = 0; pass < 2; pass++) {
    const net = median(
      Array.from({ length: 12 }, (_, i) =>
        simulateRun({ makeSource: o.makeSource, seconds: o.seconds, bot, ghost, rules: o.rules, score: o.score, seed: 1000 + i }).wpm,
      ),
    );
    if (net > 0) bot.wpm *= targetWpm / net;
  }
  return bot;
}

const cache = new Map<string, number>();

/** Median score of a typical run at the player's baseline, against a ghost at the same baseline. */
export function expectedRunScore(o: ExpectedOptions): number {
  const key = JSON.stringify([Math.round(o.baselineWpm), Math.round(o.perfectRate * 50), o.seconds, o.score, o.avgWordLen.toFixed(2)]);
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const bot = calibratedBot(o, o.baselineWpm, o.perfectRate);
  const ghost = new ConstantPace(o.baselineWpm);
  const n = o.sims ?? 40;
  const scores = Array.from({ length: n }, (_, i) =>
    simulateRun({ makeSource: o.makeSource, seconds: o.seconds, bot, ghost, rules: o.rules, score: o.score, seed: 77 + i }).score,
  );
  const m = median(scores);
  cache.set(key, m);
  return m;
}
