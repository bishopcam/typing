import { clamp } from '../rng';
import type { RunLog } from '../typing/engine';
import type { Rule, ScoreBreakdown, ScoreCtx, ScoreParams, WordScore } from './rules';

/**
 * Pure scoring: RunLog + rules -> ordered breakdown. The tally animation only replays this,
 * so skipping the animation never changes the result.
 *
 * Per word: score = chips × mult, where mult = (1 + additive bonuses) × multiplicative bonuses (Balatro order).
 * Run total = sum of word scores.
 */
export function scoreRun(log: RunLog, rules: readonly Rule[], params: ScoreParams): ScoreBreakdown {
  const breakdown: ScoreBreakdown = { words: [], base: 0, raceMult: 1, total: 0, perfectWords: 0, maxStreak: 0 };
  const letterRules = rules.filter((r) => r.phase === 'letter');
  const wordRules = rules.filter((r) => r.phase === 'word');
  const runRules = rules.filter((r) => r.phase === 'run');

  let streak = 0;
  for (const rec of log.words) {
    const perfect = !rec.partial && !rec.hadError && rec.typed === rec.target;
    streak = perfect ? streak + 1 : 0;
    const word: WordScore = {
      index: rec.index,
      target: rec.target,
      typed: rec.typed,
      perfect,
      partial: rec.partial,
      gapMs: rec.gapAtSubmit,
      letters: [...rec.target].map((ch, i) => ({ ch, correct: rec.typed[i] === ch, chips: 0, tier: rec.charTier?.[i] ?? 0 })),
      chips: 0,
      multAdd: 1,
      multX: 1,
      mult: 1,
      score: 0,
      streak,
      heat: 0,
      triggers: [],
    };
    const ctx: ScoreCtx = { params, log, word, letter: null, letterIndex: -1, breakdown };
    word.letters.forEach((letter, i) => {
      ctx.letter = letter;
      ctx.letterIndex = i;
      for (const r of letterRules) r.apply(ctx);
    });
    ctx.letter = null;
    ctx.letterIndex = -1;
    word.chips = word.letters.reduce((s, l) => s + l.chips, 0);
    for (const r of wordRules) r.apply(ctx);
    word.mult = word.multAdd * word.multX;
    word.score = Math.round(word.chips * word.mult);

    const lead = word.gapMs === null ? 0 : clamp(-word.gapMs / 1000 / params.heatLeadFull, 0, 1);
    const streakH = clamp(streak / params.heatStreakFull, 0, 1);
    word.heat = clamp(params.heatStreakShare * streakH + (1 - params.heatStreakShare) * lead, 0, 1);

    breakdown.words.push(word);
    if (perfect) breakdown.perfectWords++;
    breakdown.maxStreak = Math.max(breakdown.maxStreak, streak);
  }

  breakdown.base = breakdown.words.reduce((s, w) => s + w.score, 0);
  const ctx: ScoreCtx = { params, log, word: breakdown.words[0], letter: null, letterIndex: -1, breakdown };
  for (const r of runRules) r.apply(ctx);
  breakdown.total = Math.round(breakdown.base * breakdown.raceMult);
  return breakdown;
}
