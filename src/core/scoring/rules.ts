import type { RunLog } from '../typing/engine';

export interface ScoreParams {
  /** Chips per correct letter (a whole number so tier values stay clean: 4 -> 5, 6, 8, 10). */
  letterChip: number;
  /** Letter value multipliers by fire tier (glow, fire, violet, jet). */
  tierEmber: number;
  tierFlame: number;
  tierViolet: number;
  tierJet: number;
  /** A word with any wrong letter is worth this share. */
  wrongWordX: number;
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
  /**
   * Race multiplier on the whole run: base + ahead × aheadShare^curve + fire × fireShare, clamped.
   * Behind most of the run ≈ ×0.5–0.9 (punishing); ahead the whole way and on fire = ×3.
   */
  raceEnabled: boolean;
  raceBase: number;
  raceAhead: number;
  raceCurve: number;
  raceFire: number;
  raceMin: number;
  raceMax: number;
}

export type TriggerKind = 'chips' | 'mult' | 'xmult' | 'info';
export interface Trigger {
  label: string;
  kind: TriggerKind;
  /** The amount added (mult) or multiplied (xmult), so the tally can play each source as its own beat. */
  value?: number;
}

export interface LetterScore {
  ch: string;
  correct: boolean;
  chips: number;
  /** Fire tier it was typed at: 0 plain, 1 glow, 2 fire, 3 violet, 4 jet. */
  tier: number;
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
  /** Sum of word scores, before the race multiplier. */
  base: number;
  raceMult: number;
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
    if (!letter.correct) {
      letter.chips = 0; // wrong letters are worth nothing
      return;
    }
    const tierX = [1, params.tierEmber, params.tierFlame, params.tierViolet, params.tierJet][Math.max(0, Math.min(4, letter.tier))];
    letter.chips = Math.round(params.letterChip * letterValue(letter.ch, params.letterValues) * tierX);
  },
};

/** A word with a wrong (or missing / extra) letter left in it scores half. */
export const wrongWord: Rule = {
  id: 'wrong-word',
  phase: 'word',
  apply({ word, params }) {
    if (word.partial || word.typed === word.target) return;
    word.multX *= params.wrongWordX;
    word.triggers.push({ label: `WRONG ×${fmt(params.wrongWordX)}`, kind: 'xmult', value: params.wrongWordX });
  },
};

export const perfectWord: Rule = {
  id: 'perfect',
  phase: 'word',
  apply({ word, params }) {
    if (!word.perfect) return;
    word.multX *= params.perfectX;
    word.triggers.push({ label: `PERFECT ×${fmt(params.perfectX)}`, kind: 'xmult', value: params.perfectX });
  },
};

export const streakBonus: Rule = {
  id: 'streak',
  phase: 'word',
  apply({ word, params }) {
    if (!word.perfect || word.streak < 2) return;
    const add = params.streakAdd * Math.min(word.streak - 1, params.streakCap);
    word.multAdd += add;
    word.triggers.push({ label: `STREAK +${fmt(add)}`, kind: 'mult', value: add });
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
    word.triggers.push({ label: `AHEAD +${fmt(add)}`, kind: 'mult', value: add });
  },
};

/** Run-level race multiplier from how much of the run you led, and how much of it you were on fire. */
export const raceMultiplier: Rule = {
  id: 'race',
  phase: 'run',
  apply({ log, params, breakdown }) {
    if (!params.raceEnabled || !log.race) return;
    const { aheadShare, fireShare } = log.race;
    const m = params.raceBase + params.raceAhead * Math.pow(Math.max(0, aheadShare), params.raceCurve) + params.raceFire * Math.max(0, fireShare);
    breakdown.raceMult = Math.min(params.raceMax, Math.max(params.raceMin, m));
  },
};

/**
 * Words score chips × mult (perfect, streak). Being ahead is rewarded once, on the whole run, by the race
 * multiplier (aheadBonus is kept as an optional per-word rule but isn't in the default set).
 */
export function defaultRules(): Rule[] {
  return [letterChips, streakBonus, perfectWord, wrongWord, raceMultiplier];
}
