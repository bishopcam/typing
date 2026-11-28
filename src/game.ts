import { Application, Container } from 'pixi.js';
import words200 from './data/words/english-200.json';
import words500 from './data/words/english-500.json';
import hemingwaySnippets from './data/words/hemingway-snippets.json';
import rare from './data/words/rare.json';
import { Synth } from './audio/synth';
import { RunState } from './core/level/level';
import { SkillProfile } from './core/pace/profile';
import { defaultRules } from './core/scoring/rules';
import { expectedRunScore } from './core/sim/expected';
import { doubleLetter, injectWords } from './core/words/modifiers';
import { FrequencySource, SnippetSource, type WordSource } from './core/words/source';
import { GlyphAtlas } from './render/glyphs';
import { PixelFire } from './render/fx/pixelFire';
import { loadJSON, removeKey, saveJSON, saveRaw } from './storage';
import { addRun, emptyAnalytics, parse as parseAnalytics, serialize as serializeAnalytics, type AnalyticsData, type RunSummary } from './core/analytics/analytics';
import { T } from './tuning';

export type KeyKind = 'char' | 'space' | 'back' | 'backword' | 'enter' | 'tab' | 'escape';
export interface KeyInput {
  kind: KeyKind;
  ch?: string;
  t: number;
}

export interface Scene {
  readonly root: Container;
  enter(args?: unknown): void;
  exit(): void;
  update(dtMs: number, now: number): void;
  key(k: KeyInput): void;
}

export interface WordBank {
  /** Fresh source of words for one run. */
  make(): WordSource;
  /** Every distinct word in the bank (intro passage, difficulty weights). */
  words: readonly string[];
}

const listBank = (list: readonly string[]): WordBank => ({ make: () => new FrequencySource(list), words: list });

/**
 * Short passages from Hemingway's US public-domain books (The Sun Also Rises, In Our Time, Men Without
 * Women, A Farewell to Arms), lowercased with punctuation removed. Built by `npm run snippets`.
 */
const snippets: string[] = Object.values(hemingwaySnippets as Record<string, string[]>).flat();
const snippetWords = [...new Set(snippets.flatMap((s) => s.split(' ')))];

export const WORD_BANKS: Record<string, WordBank> = {
  'english-200': listBank(words200),
  'english-500': listBank(words500),
  hemingway: { make: () => new SnippetSource(snippets), words: snippetWords },
};

/** Shared services + scene switching. */
export class Game {
  readonly sceneLayer = new Container();
  readonly fire = new PixelFire();
  readonly synth = new Synth();
  readonly rules = defaultRules();
  profile: SkillProfile;
  run: RunState | null = null;
  private scenes = new Map<string, Scene>();
  current: Scene | null = null;
  currentName = '';
  /** Live numbers for the debug panel. */
  /** Re-reads the tuning panel after code changes a value (set by main; no-op without a panel). */
  refreshPanel: () => void = () => {};
  readonly stats = { fps: 0, gapMs: 0, tension: 0, ghostWpm: 0, baseline: 0, wpm: 0, director: 'cruise' as string, particles: 0 };

  constructor(
    readonly app: Application,
    readonly glyphs: GlyphAtlas,
    readonly bold: GlyphAtlas,
  ) {
    this.profile = SkillProfile.fromJSON(loadJSON('profile'));
    this.analytics = parseAnalytics(loadJSON('analytics'));
    // fire burns behind the text so letters stay readable
    app.stage.addChild(this.fire.root, this.sceneLayer);
  }

  get W() {
    return this.app.screen.width;
  }
  get H() {
    return this.app.screen.height;
  }

  add(name: string, scene: Scene) {
    this.scenes.set(name, scene);
  }

  /** Scene-change input guard: see key(). */
  private switchT = -1e9;
  private lastKeyT = -1e9;
  private swallowing = false;

  goto(name: string, args?: unknown) {
    this.switchT = performance.now();
    this.swallowing = true;
    this.current?.exit();
    if (this.current) this.sceneLayer.removeChild(this.current.root);
    const s = this.scenes.get(name);
    if (!s) throw new Error(`no scene ${name}`);
    this.current = s;
    this.currentName = name;
    this.sceneLayer.addChild(s.root);
    s.enter(args);
  }

  /** The word source for a run: base list + any test modifiers from the panel. */
  makeSource(): WordSource {
    let src: WordSource = this.bank().make();
    src = injectWords(src, rare, () => T.modifiers.injectRate);
    src = doubleLetter(src, () => T.modifiers.doubleRate);
    return src;
  }

  bank(): WordBank {
    return WORD_BANKS[T.run.wordList] ?? WORD_BANKS['english-200'];
  }

  baseList(): readonly string[] {
    return this.bank().words;
  }

  /** Per-run analytics (compact, bounded; see core/analytics). */
  analytics: AnalyticsData;

  /** Record one run (finished, snapped or quit) and save. One write per run. */
  recordRun(s: RunSummary, log: import('./core/typing/engine').RunLog | null) {
    addRun(this.analytics, s, log);
    saveRaw('analytics', serializeAnalytics(this.analytics));
  }

  saveAnalytics() {
    saveRaw('analytics', serializeAnalytics(this.analytics));
  }

  resetAnalytics() {
    this.analytics = emptyAnalytics();
    removeKey('analytics');
  }

  saveProfile() {
    saveJSON('profile', this.profile.toJSON());
  }

  resetProfile() {
    this.profile = new SkillProfile();
    removeKey('profile');
  }

  /** Ghost speed for typing: locked run baseline × internal speed hook, or a debug override. */
  ghostWpm(): number {
    if (T.ghost.wpmOverride > 0) return T.ghost.wpmOverride;
    const base = this.run?.baselineWpm ?? this.profile.snapshot(T.profile);
    return base * T.ghost.speedMult * T.race.paceMult;
  }

  expectedScore(baseline: number): number {
    const bank = this.bank();
    return expectedRunScore({
      makeSource: () => bank.make(),
      avgWordLen: bank.make().avgLength,
      seconds: T.run.seconds,
      // the ghost's speed already includes paceMult (ghostWpm); expected score mirrors that race setup
      paceMult: T.race.paceMult,
      headStartSec: T.race.headStartSec,
      fire: T.fire,
      baselineWpm: baseline,
      perfectRate: T.level.personalAccuracy ? this.profile.perfectRate(T.profile) : T.profile.defaultPerfectRate,
      rules: this.rules,
      score: T.score,
    });
  }

  /** Start a roguelike run: the baseline is snapshotted here and never changes until the run ends. */
  newRun(): RunState {
    const baseline = this.profile.snapshot(T.profile);
    this.run = new RunState(baseline, this.expectedScore(baseline), () => T.level);
    return this.run;
  }

  update(dtMs: number) {
    const now = performance.now();
    this.current?.update(dtMs, now);
    this.fire.update(dtMs, this.W, this.H);
  }

  /**
   * Typing runs straight into the next screen (the timer ends mid-word, or a menu word lands while your
   * fingers are still going), so right after a scene change we drop keys that are part of that same burst:
   * anything pressed before the switch, and keys arriving less than `burstGapMs` after the previous one.
   * The first key after a short pause gets through, so a deliberate key is never eaten. No fixed delay.
   */
  key(k: KeyInput) {
    this.synth.ensure();
    if (k.kind !== 'escape') {
      const prev = this.lastKeyT;
      this.lastKeyT = k.t;
      if (k.t < this.switchT) return;
      if (this.swallowing) {
        const inBurst = k.t - prev < T.input.burstGapMs && k.t - this.switchT < T.input.maxSwallowMs;
        if (inBurst) return;
        this.swallowing = false;
      }
    }
    this.current?.key(k);
  }
}
