/**
 * The tally plan: decides, before the tally starts, how excited it gets and how fast it goes.
 *
 * Everything is relative, so it keeps working as level goals climb and roguelike bonuses inflate scores:
 *  - hype comes from this run's score ÷ the level goal, on a log scale. A typical run (about a third of
 *    the goal) stays calm, clearing the goal in one run is the full show, 5× the goal goes extreme.
 *  - each word's impact is its score against a "typical word" for this level (goal ÷ targetMult ÷ words),
 *    also log scale, so a big word hits harder at level 1 or level 20 alike.
 *  - pacing follows streaks: each word deeper in a perfect streak plays faster; a miss breaks the rhythm
 *    and gets a beat of its own; the whole tally fits a time budget (a bit longer for great runs).
 *  - detail is earned by time: slow beats show letter and mult pops, streak flurries show only the word's
 *    score, the deepest streaks just tick.
 *  - local heat builds through a streak (more for big words) and fizzles on a miss; hype caps how far it
 *    can go, so a mediocre run never gets the full show even mid-streak.
 * Pure: unit-tested, and the tally scene only plays it back.
 */
export interface TallyPlanParams {
  /** Time on the first word, so you can read how scoring works. */
  firstGapMs: number;
  /** An ordinary word, not in a streak. */
  baseGapMs: number;
  /** Each word deeper into a streak plays this much faster (ratio), up to `streakAccelCap` words. */
  streakAccel: number;
  streakAccelCap: number;
  /** A missed word gets this long: the rhythm breaks. */
  missGapMs: number;
  /** Even when compressed to fit the budget, a miss keeps at least this long (you should feel it). */
  missMinMs: number;
  minGapMs: number;
  /** Launch-phase time budget for a calm run and for a full-hype run. */
  budgetSec: number;
  budgetHypeSec: number;
  /** Score ÷ goal where hype starts, where it's full (cleared in one run), and the cap (5× goal ≈ 2). */
  hypeFrom: number;
  hypeFull: number;
  hypeMax: number;
  /** Local heat: gain per word (× impact and streak), decay per word, and what a miss leaves. */
  heatGain: number;
  heatDecay: number;
  heatFizzle: number;
  /** Beat lengths that earn full detail (letter + mult pops) and brief detail (score pop). */
  fullDetailMs: number;
  briefDetailMs: number;
}

export type Detail = 'full' | 'brief' | 'instant';

export interface TallyBeat {
  /** Seconds from the start of the launch phase. */
  at: number;
  /** Seconds until the next word. */
  gap: number;
  /** log2(word score ÷ typical word score): 0 typical, +1 double, negative for weak words. */
  impact: number;
  /** 0..1 local excitement (already capped by hype). */
  heat: number;
  detail: Detail;
  miss: boolean;
}

export interface TallyPlan {
  ratio: number;
  /** 0 calm … 1 cleared the goal in one run … up to hypeMax (extreme). */
  hype: number;
  beats: TallyBeat[];
  duration: number;
}

export interface PlanWord {
  score: number;
  streak: number;
  perfect: boolean;
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

export function hypeFor(ratio: number, p: TallyPlanParams): number {
  if (ratio <= 0) return 0;
  return clamp(Math.log(ratio / p.hypeFrom) / Math.log(p.hypeFull / p.hypeFrom), 0, p.hypeMax);
}

/** How high local heat may go at this hype: calm runs stay calm even mid-streak. */
export function heatCap(hype: number): number {
  return clamp(0.3 + 0.7 * hype, 0.3, 1);
}

export function planTally(words: readonly PlanWord[], goal: number | null, targetMult: number, p: TallyPlanParams): TallyPlan {
  const n = words.length;
  const total = words.reduce((s, w) => s + w.score, 0);
  const ratio = goal && goal > 0 ? total / goal : 1 / Math.max(1, targetMult);
  const hype = hypeFor(ratio, p);
  if (!n) return { ratio, hype, beats: [], duration: 0 };

  // what a typical word is worth at this level (falls back to this run's median without a goal)
  let ref: number;
  if (goal && goal > 0) ref = goal / Math.max(1, targetMult) / n;
  else {
    const s = words.map((w) => w.score).sort((a, b) => a - b);
    ref = Math.max(1, s[Math.floor(n / 2)]);
  }

  const cap = heatCap(hype);
  let h = 0;
  const raw: { gap: number; impact: number; heat: number; miss: boolean }[] = words.map((w, i) => {
    const impact = clamp(Math.log2(Math.max(w.score, ref / 8) / ref), -3, 5);
    const miss = !w.perfect;
    if (miss) h *= p.heatFizzle;
    else h = h * p.heatDecay + p.heatGain * Math.max(0, impact + 1) * (1 + Math.min(w.streak, 15) / 10);
    let gap: number;
    if (i === 0) gap = p.firstGapMs;
    else if (miss) gap = p.missGapMs;
    else gap = p.baseGapMs * Math.pow(p.streakAccel, Math.min(w.streak, p.streakAccelCap));
    // a big word lingers a touch so it lands
    gap *= 1 + 0.15 * clamp(impact, 0, 2);
    return { gap: gap / 1000, impact, heat: clamp(h, 0, 1) * cap, miss };
  });

  // fit the time budget: compress every gap after the first (never below the floor)
  const budget = p.budgetSec + (p.budgetHypeSec - p.budgetSec) * clamp(hype, 0, 1);
  const minGap = p.minGapMs / 1000;
  // misses keep a floor so you feel them, but all misses together never take more than half the budget
  const misses = raw.filter((r, i) => i > 0 && r.miss).length;
  let missFloor = Math.max(minGap, Math.min(p.missMinMs / 1000, misses ? (budget * 0.5) / misses : Infinity));
  let wordFloor = minGap;
  // if even the floors don't fit (a very long run), shrink them too
  const floorsSum = misses * missFloor + (n - 1 - misses) * wordFloor;
  const room0 = Math.max(0.001, budget - raw[0].gap);
  if (floorsSum > room0) {
    missFloor *= room0 / floorsSum;
    wordFloor *= room0 / floorsSum;
  }
  const floor = (r: { miss: boolean }) => (r.miss ? missFloor : wordFloor);
  const sumAfterFirst = (k: number) => raw.slice(1).reduce((s, r) => s + Math.max(floor(r), r.gap * k), 0);
  const room = Math.max(0, budget - raw[0].gap);
  let k = 1;
  if (sumAfterFirst(1) > room) {
    let lo = 0;
    let hi = 1;
    for (let it = 0; it < 30; it++) {
      const mid = (lo + hi) / 2;
      if (sumAfterFirst(mid) > room) hi = mid;
      else lo = mid;
    }
    k = lo;
  }

  let at = 0;
  const beats: TallyBeat[] = raw.map((r, i) => {
    const gap = i === 0 ? r.gap : Math.max(floor(r), r.gap * k);
    const ms = gap * 1000;
    const detail: Detail = ms >= p.fullDetailMs ? 'full' : ms >= p.briefDetailMs ? 'brief' : 'instant';
    const beat = { at, gap, impact: r.impact, heat: r.heat, detail, miss: r.miss };
    at += gap;
    return beat;
  });
  return { ratio, hype, beats, duration: at };
}
