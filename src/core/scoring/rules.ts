import type { RunLog } from '../typing/engine';

export interface ScoreParams {
  /** Chips per correct letter. */
  letterChip: number;
  /** Use tiered letter values (rare letters worth more) instead of flat 1s. */
  letterValues: boolean;
  /** Multiplier for a perfect word (no wrong key ever). */
  perfectX: number;
  /** Additive mult per word already in the current perfect streak. */
  streakAdd: number;
  streakCap: number;
  /** Additive mult if you were ahead of the ghost when you submitted the word... */
  aheadAdd: number;
  /** ...plus this much per second of lead, up to aheadCapSec. Seconds are speed-invariant, so this is fair to slow typers. */
  aheadPerSec: number;
  aheadCapSec: number;
  /** Heat: streak length that counts as full heat, lead seconds that count as full, and streak's share. */
  heatStreakFull: number;
  heatLeadFull: number;
  heatStreakShare: number;
}

export type TriggerKind = 'chips' | 'mult' | 'xmult' | 'info';
export interface Trigger {
  label: string;
  kind: TriggerKind;
}

export interface LetterScore {
  ch: string;
  correct: boolean;
  chips: number;
}

export interface WordScore {
  index: number;
  target: string;
  typed: string;
  perfect: boolean;
  partial: boolean;
  /** ms, positive = behind, negative = ahead, null = no ghost. */
  gapMs: number | null;
  letters: LetterScore[];
  chips: number;
  multAdd: number;
  multX: number;
  mult: number;
  score: number;
  /** Perfect streak length ending at this word (0 if not perfect). */
  streak: number;
  /** 0..1, drives tally escalation. */
  heat: number;
  triggers: Trigger[];
}

export interface ScoreBreakdown {
  words: WordScore[];
  total: number;
  perfectWords: number;
  maxStreak: number;
}

export interface ScoreCtx {
  params: ScoreParams;
  log: RunLog;
  word: WordScore;
  letter: LetterScore | null;
  letterIndex: number;
  breakdown: ScoreBreakdown;
}

/**
 * A scoring rule. Future roguelike items are just more rules.
 * 'letter' rules set chips per letter, 'word' rules edit multAdd / multX, 'run' rules see the whole breakdown.
 */
export interface Rule {
  id: string;
  phase: 'letter' | 'word' | 'run';
  apply(ctx: ScoreCtx): void;
}

const TIER3 = new Set('qzxj');
const TIER2 = new Set('kvbpygfwmcu');
export function letterValue(ch: string, tiered: boolean): number {
  if (!tiered) return 1;
  return TIER3.has(ch) ? 3 : TIER2.has(ch) ? 2 : 1;
}

const fmt = (n: number) => (Math.round(n * 100) / 100).toString();

export const letterChips: Rule = {
  id: 'letter-chips',
  phase: 'letter',
  apply({ letter, params }) {
    if (!letter) return;
    letter.chips = letter.correct ? params.letterChip * letterValue(letter.ch, params.letterValues) : 0;
  },
};

export const perfectWord: Rule = {
  id: 'perfect',
  phase: 'word',
  apply({ word, params }) {
    if (!word.perfect) return;
    word.multX *= params.perfectX;
    word.triggers.push({ label: `PERFECT ×${fmt(params.perfectX)}`, kind: 'xmult' });
  },
};

export const streakBonus: Rule = {
  id: 'streak',
  phase: 'word',
  apply({ word, params }) {
    if (!word.perfect || word.streak < 2) return;
    const add = params.streakAdd * Math.min(word.streak - 1, params.streakCap);
    word.multAdd += add;
    word.triggers.push({ label: `STREAK +${fmt(add)}`, kind: 'mult' });
  },
};

export const aheadBonus: Rule = {
  id: 'ahead',
  phase: 'word',
  apply({ word, params }) {
    if (word.gapMs === null || word.gapMs >= 0) return;
    const lead = Math.min(-word.gapMs / 1000, params.aheadCapSec);
    const add = params.aheadAdd + params.aheadPerSec * lead;
    word.multAdd += add;
    word.triggers.push({ label: `AHEAD +${fmt(add)}`, kind: 'mult' });
  },
};

export function defaultRules(): Rule[] {
  return [letterChips, streakBonus, aheadBonus, perfectWord];
}
