export interface LevelParams {
  /** 30-second runs per level. */
  attempts: number;
  /** Target = targetMult × expected score of one typical run at your baseline. */
  targetMult: number;
  /** Each cleared level multiplies the next target by this. */
  growth: number;
  personalAccuracy?: boolean;
}

export type RunOutcome = 'continue' | 'cleared' | 'failed';

/**
 * One roguelike run. The ghost speed (baselineWpm) is locked when this is created,
 * so playing slowly in early rounds can't make later rounds easier.
 */
export class RunState {
  level = 1;
  attempt = 0;
  levelScore = 0;
  totalScore = 0;

  constructor(
    readonly baselineWpm: number,
    readonly expectedRunScore: number,
    private readonly p: () => LevelParams,
  ) {}

  get attempts() {
    return this.p().attempts;
  }

  target(): number {
    const p = this.p();
    return Math.max(1, Math.round(p.targetMult * this.expectedRunScore * Math.pow(p.growth, this.level - 1)));
  }

  addScore(score: number): RunOutcome {
    this.attempt++;
    this.levelScore += score;
    this.totalScore += score;
    if (this.levelScore >= this.target()) return 'cleared';
    if (this.attempt >= this.attempts) return 'failed';
    return 'continue';
  }

  nextLevel() {
    this.level++;
    this.attempt = 0;
    this.levelScore = 0;
  }
}
