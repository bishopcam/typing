import { makeRng } from '../rng';
import { ConstantPace, PaceTimeline, type PaceModel } from '../pace/model';
import { FireMeter, type FireMeterParams } from '../pace/fireMeter';
import { DouseWatch } from '../pace/douseWatch';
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
  /** Your head start on the ghost (s). */
  headStartSec?: number;
  /** The fire meter, as in the game: letters are stamped (and paid) by its tier. */
  fire?: FireMeterParams;
}

export interface SimResult {
  log: RunLog;
  breakdown: ScoreBreakdown;
  score: number;
  wpm: number;
  /** Share of the run spent at each heat tier (plain, glow, fire, violet, jet). */
  tierShare?: number[];
}

/** Play one headless run with the bot. */
export function simulateRun(o: SimOptions): SimResult {
  const rng = makeRng(o.seed);
  const eng = new TypingEngine(o.makeSource(), rng, { seconds: o.seconds, maxExtra: 8 });
  const timeline = new PaceTimeline(o.ghost, eng.charAt);
  const bot = new BotTypist(o.bot, makeRng(o.seed ^ 0x9e3779b9));
  let t = 0;
  const end = o.seconds * 1000;
  const head = (o.headStartSec ?? 0) * 1000;
  const gapAt = (time: number) => Math.max(0, eng.elapsed(time) - head) - timeline.timeAt(eng.charIndex());
  const meter = new FireMeter();
  const watch = new DouseWatch();
  let aheadMs = 0;
  let fireMs = 0;
  const tierMs = [0, 0, 0, 0, 0];
  let prevT = 0;
  const account = (upTo: number) => {
    if (!eng.started) return;
    const dt = upTo - prevT;
    const g = gapAt(upTo);
    if (g < 0) aheadMs += dt;
    if (o.fire) {
      if (watch.check(eng, timeline.posAt(Math.max(0, eng.elapsed(upTo) - head)), -g / 1000)) meter.douse(o.fire);
      meter.update(dt / 1000, -g / 1000, o.fire);
      if (meter.heat >= 1) fireMs += dt;
      tierMs[meter.tier] += dt;
    }
    prevT = upTo;
  };
  for (let guard = 0; guard < 100000; guard++) {
    const a = bot.nextAction(eng);
    if (eng.started) t += a.delay;
    if (eng.started && t >= end) break;
    account(t);
    eng.tierNow = o.fire ? meter.tier : 0;
    const res = eng.input(a.kind, a.ch, t);
    if (!eng.started) continue;
    if (prevT === 0) prevT = t;
    if (res?.kind === 'submit') res.word.gapAtSubmit = gapAt(t);
  }
  account(end);
  eng.update(end);
  const log = eng.log(end);
  const total = Math.max(1, end - (eng.startedAt ?? 0));
  log.race = { aheadShare: aheadMs / total, fireShare: fireMs / total };
  const breakdown = scoreRun(log, o.rules, o.score);
  return { log, breakdown, score: breakdown.total, wpm: log.wpm, tierShare: tierMs.map((m) => m / total) };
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
  /** Race setup the ghost uses in game: pace as a fraction of baseline, your head start, fire threshold. */
  paceMult?: number;
  headStartSec?: number;
  fire?: FireMeterParams;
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
  const key = JSON.stringify([Math.round(o.baselineWpm), Math.round(o.perfectRate * 50), o.seconds, o.score, o.avgWordLen.toFixed(2), o.paceMult, o.headStartSec, o.fire]);
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const bot = calibratedBot(o, o.baselineWpm, o.perfectRate);
  const ghost = new ConstantPace(o.baselineWpm * (o.paceMult ?? 1));
  const n = o.sims ?? 40;
  const scores = Array.from({ length: n }, (_, i) =>
    simulateRun({
      makeSource: o.makeSource, seconds: o.seconds, bot, ghost, rules: o.rules, score: o.score, seed: 77 + i,
      headStartSec: o.headStartSec, fire: o.fire,
    }).score,
  );
  const m = median(scores);
  cache.set(key, m);
  return m;
}
