import { Container } from 'pixi.js';
import { clamp, halfLifeK, lerp, makeRng, smoothstep } from '../core/rng';
import { ConstantPace, PaceTimeline, WeightedPace, normalizedWeights } from '../core/pace/model';
import { Tension } from '../core/pace/tension';
import { FireMeter } from '../core/pace/fireMeter';
import { RaceDirector } from '../core/pace/director';
import { scoreRun } from '../core/scoring/score';
import { BotTypist } from '../core/sim/bot';
import { TypingEngine, type KeyKind as EngineKey } from '../core/typing/engine';
import { SequenceSource, type WordSource } from '../core/words/source';
import type { Game, KeyInput, Scene } from '../game';
import { BehindFx, LeashSnap } from '../render/fx/behind';
import { FlashEffect, type CatchUpInfo } from '../render/fx/catchup';
import { fireColor } from '../render/fx/pixelFire';
import { BlockParticles } from '../render/fx/particles';
import { mixColor } from '../render/glyphs';
import type { GlyphState } from '../render/typingView';
import { TypingView } from '../render/typingView';
import { HeatMeterView } from '../render/heatMeter';
import { flameProfile } from '../render/fx/pixelFire';
import { DouseWatch } from '../core/pace/douseWatch';
import { RunTracker, summarize, type Outcome } from '../core/analytics/analytics';
import { T, hex } from '../tuning';

export interface TypingArgs {
  mode: 'run' | 'intro';
}

const INTRO_WORDS = 24;

/** The 30-second run: typing, the ghost, falling behind (and the leash), catching up, burning ahead. Also the first-launch intro. */
export class TypingScene implements Scene {
  readonly root = new Container();
  private readonly view: TypingView;
  private readonly behind: BehindFx;
  private readonly flash = new FlashEffect();
  private readonly snap: LeashSnap;
  private mode: 'run' | 'intro' = 'run';
  private eng!: TypingEngine;
  private source!: WordSource;
  private timeline: PaceTimeline | null = null;
  private readonly tension = new Tension();
  private director = new RaceDirector();
  /** Race bookkeeping for the race multiplier: ms of the run spent ahead / on fire. */
  private aheadMs = 0;
  private fireMs = 0;
  private fireLevel = 0;
  private prevRaw = 0;
  /** Live run score (re-scored on every submitted word) for the score drone. */
  private liveScore = 0;
  private bot: BotTypist | null = null;
  private botPending: { kind: EngineKey; ch?: string; at: number } | null = null;
  private lastKeyT = 0;
  private debtTyped = new Set<number>();
  private lastDebt: GlyphState[] = [];
  /** Stream indices of the letters flung away by the snap (hidden from the text). */
  private snappedStreams = new Set<number>();
  /** wi*64+ci -> how hot this letter is (decays back when the fire stops). */
  private burnt = new Map<number, number>();
  /** 1 right after a typo puts the fire out; relights as it falls back to 0. */
  /** Fire meter: heat climbs while you stay ahead; letters are stamped (and paid) by its tier. */
  private readonly meter = new FireMeter();
  /** Puts the fire out when you fall behind or the ghost reaches a typo you never fixed. */
  private readonly douseWatch = new DouseWatch();
  /** Ghost's stream position this frame (null without a ghost). */
  private ghostPos: number | null = null;
  private wasBurning = false;
  private meterT = 0;
  private readonly drips = new BlockParticles(500, 'normal');
  private readonly heatView = new HeatMeterView();
  /** Cheap in-run analytics (lead, heat tiers, events); summarized once at the end. */
  private tracker = new RunTracker();
  private snapping = false;
  private snapped = false;
  private done = false;

  constructor(private readonly game: Game) {
    this.view = new TypingView(game.glyphs);
    this.behind = new BehindFx(game.glyphs);
    this.snap = new LeashSnap(game.glyphs);
    this.root.addChild(this.behind.root, this.view.root, this.flash.root, this.snap.root, this.drips.root, this.heatView.root);
  }

  enter(args?: unknown) {
    this.mode = (args as TypingArgs | undefined)?.mode ?? 'run';
    this.start();
  }

  private start() {
    const rng = makeRng();
    if (this.mode === 'intro') {
      const bank = this.game.bank().make();
      const words = Array.from({ length: INTRO_WORDS }, () => bank.next(rng));
      this.source = new SequenceSource(words);
      this.eng = new TypingEngine(this.source, rng, { seconds: 0, wordLimit: INTRO_WORDS, maxExtra: 8, freedom: T.run.freedom });
      this.timeline = null;
    } else {
      this.source = this.game.makeSource();
      this.eng = new TypingEngine(this.source, rng, { seconds: T.run.seconds, maxExtra: 8, freedom: T.run.freedom });
      const wpm = this.game.ghostWpm();
      const model = T.ghost.weighted ? new WeightedPace(wpm, normalizedWeights(this.game.baseList())) : new ConstantPace(wpm);
      this.timeline = new PaceTimeline(model, this.eng.charAt);
      this.game.stats.ghostWpm = wpm;
    }
    // like monkeytype: you can only step back into a word that's still on screen
    this.eng.canGoBack = (prev) => (this.view.rowOfWord(prev.index) ?? -1) >= this.view.topRow;
    this.tension.reset();
    this.director = new RaceDirector();
    this.aheadMs = 0;
    this.fireMs = 0;
    this.fireLevel = 0;
    this.prevRaw = 0;
    this.liveScore = 0;
    this.view.reset();
    this.debtTyped.clear();
    this.lastDebt = [];
    this.burnt.clear();
    this.meter.reset();
    this.douseWatch.reset();
    this.tracker = new RunTracker();
    this.tracker.hasGhost = this.mode === 'run' && !!this.timeline;
    this.heatView.reset();
    this.meterT = 0;
    this.wasBurning = false;
    this.drips.clear();
    this.bot = null;
    this.botPending = null;
    this.snapping = false;
    this.snapped = false;
    this.done = false;
    this.snap.clear();
    this.root.position.set(0, 0);
    this.game.fire.clear();
  }

  exit() {
    this.game.synth.fireRoar(0, 0);
    this.game.synth.drone(0, false);
    this.snap.clear();
    this.root.position.set(0, 0);
  }

  key(k: KeyInput) {
    if (k.kind === 'escape') {
      this.recordQuit(k.t);
      this.game.run = null;
      this.game.goto('title');
      return;
    }
    if (this.snapping) return;
    if (k.kind === 'tab') {
      this.recordQuit(k.t);
      this.start();
      return;
    }
    if (k.kind === 'enter') return;
    this.input(k.kind, k.ch, k.t);
  }

  private input(kind: EngineKey, ch: string | undefined, t: number) {
    if (this.done || this.snapping) return;
    this.eng.opts.freedom = T.run.freedom;
    this.eng.tierNow = this.timeline && this.mode === 'run' ? this.meter.tier : 0;
    const res = this.eng.input(kind, ch, t);
    if (!res) return;
    this.lastKeyT = t;
    if (res.kind === 'char') {
      this.game.synth.key();
      const w = res.word;
      const ci = w.typed.length - 1;
      if (this.tension.debtActive && ci < w.target.length) {
        this.debtTyped.add(w.offset + ci);
        if (this.debtTyped.size > 120) this.debtTyped.delete(this.debtTyped.values().next().value!);
      }
    }
    if (res.kind === 'submit' && this.timeline) {
      res.word.gapAtSubmit = this.gapAt(this.eng.elapsed(t));
    }
    if (res.kind === 'submit' && this.mode === 'run') this.rescore(t);
  }

  /**
   * Falling behind, or the ghost reaching a typo you never fixed, knocks the fire meter down to a simmer
   * (the glow) and keeps it wet for a moment. If it was really burning, that's a splash: water off the
   * burning letters, steam, a whoosh.
   */
  private douse() {
    if (!this.timeline) return;
    const before = this.meter.heat;
    this.meter.douse(T.fire);
    if (before >= 2) {
      this.tracker.douses++;
      this.splash();
      this.game.fire.douse();
      this.game.synth.whoosh();
    }
    this.wasBurning = false;
  }

  /** Score the run so far (with the race so far) for the drone. Cheap: a few dozen words. */
  private rescore(t: number) {
    const log = this.eng.log(t);
    const el = Math.max(1, this.eng.elapsed(t));
    log.race = { aheadShare: Math.min(1, this.aheadMs / el), fireShare: Math.min(1, this.fireMs / el) };
    this.liveScore = scoreRun(log, this.game.rules, T.score).total;
  }

  /** The score drone: swells as (this level's score so far + this run's live score) nears the goal. */
  private updateDrone() {
    const run = this.game.run;
    if (this.mode !== 'run' || !run || !this.eng.started || this.done || this.snapping) {
      this.game.synth.drone(0, false);
      return;
    }
    const ratio = (run.levelScore + this.liveScore) / Math.max(1, run.target());
    const k = smoothstep(T.audio.droneFrom, 1, ratio) + (ratio > 1 ? Math.min(0.2, (ratio - 1) * 0.4) : 0);
    this.game.synth.drone(k, ratio >= 1);
  }

  /** Gap to the ghost as you see it (ms, positive = behind): head start + race director warp included. */
  private gapAt(elapsedMs: number): number {
    if (!this.timeline) return 0;
    return this.director.clock(elapsedMs, T.race) - this.timeline.timeAt(this.eng.charIndex());
  }

  private driveBot(now: number) {
    if (!T.debug.autoplay) {
      this.bot = null;
      this.botPending = null;
      return;
    }
    const wpm = (this.mode === 'intro' ? T.profile.defaultWpm : this.game.ghostWpm()) * T.debug.autoplayPct;
    if (!this.bot) {
      this.bot = new BotTypist({ wpm, errRate: T.debug.autoplayErr, jitter: 0.3, fixRate: 0.85, noticeChars: 2 }, makeRng());
      this.lastKeyT = now;
    }
    this.bot.p.wpm = wpm;
    this.bot.p.errRate = T.debug.autoplayErr;
    for (let i = 0; i < 12 && !this.done && !this.snapping; i++) {
      if (!this.botPending) {
        const a = this.bot.nextAction(this.eng);
        const base = Math.max(this.lastKeyT, now - 250);
        this.botPending = { kind: a.kind, ch: a.ch, at: this.eng.started ? base + a.delay : now };
      }
      if (now < this.botPending.at) break;
      const p = this.botPending;
      this.botPending = null;
      this.input(p.kind, p.ch, p.at);
      this.lastKeyT = p.at;
      if (this.eng.started && this.mode === 'run' && this.eng.elapsed(now) >= T.run.seconds * 1000) break;
    }
  }

  update(dtMs: number, now: number) {
    const game = this.game;
    if (!this.snapping) this.driveBot(now);
    this.drips.update(dtMs / 1000);
    this.updateDrone();

    this.eng.update(now);
    if (!this.done && !this.snapping && this.mode === 'run' && this.eng.finished) return this.finishRun(now);
    if (!this.done && this.mode === 'intro' && this.eng.finished) return this.finishIntro(now);

    // ghost + tension (the ghost freezes once the leash has snapped)
    let raw = 0;
    let ghostPos: number | null = null;
    this.ghostPos = null;
    if (this.timeline && T.ghost.enabled) {
      const el = this.eng.elapsed(now);
      ghostPos = this.eng.started ? this.timeline.posAt(this.director.clock(el, T.race)) : 0;
      this.ghostPos = ghostPos;
      if (this.eng.started) {
        raw = this.gapAt(el);
        this.prevRaw = raw;
        if (!this.snapping && this.mode === 'run') {
          this.director.update(dtMs, el, T.run.seconds * 1000, raw, T.race);
          this.tracker.frame(dtMs, el, -raw / 1000, this.meter.tier);
          if (raw < 0) this.aheadMs += dtMs;
          if (this.fireLevel > 0) this.fireMs += dtMs;
        }
      }
      game.stats.director = this.director.mode;
    }
    if (T.debug.fakeLead !== 0) raw = -T.debug.fakeLead * 1000;
    const ev = this.snapping ? null : this.tension.update(dtMs, raw, now, T.tension);
    game.stats.gapMs = raw;
    game.stats.tension = this.tension.value;
    if (this.eng.started) game.stats.wpm = this.eng.stats(now).wpm;

    // the leash: strain builds toward the limit, then it snaps
    const L = T.leash;
    const limit = Math.max(0.5, L.limitSec);
    const behindSec = this.tension.smoothGapMs / 1000;
    const strain = L.enabled && this.timeline && this.mode === 'run' ? clamp((behindSec / limit - L.strainFrom) / (1 - L.strainFrom), 0, 1) : 0;

    // layout
    const view = this.view;
    view.caretTint = 0xffffff;
    view.ghostTint = 0xffffff;
    view.ghostScaleX = 1;
    const paceWpm = this.timeline ? this.timeline.model.wpm : T.profile.defaultWpm;
    const secPerWord = (this.source.avgLength + 1) / ((Math.max(10, paceWpm) * 5) / 60);
    view.build(this.eng, dtMs, game.W, game.H, this.source.avgLength, now, secPerWord);

    if (ev) {
      const info: CatchUpInfo = {
        magnitude: ev.magnitude,
        caretX: view.caretX,
        caretY: view.caretY,
        ghostX: view.ghostX,
        ghostY: view.ghostY,
        debtTyped: this.debtTyped,
        debtGlyphs: view.glyphs.filter((g) => this.debtTyped.has(g.stream)),
        fontSize: view.fontSize,
      };
      this.tracker.catchups++;
      if (T.catchup.preset === 'flash') this.flash.onCatchUp(info);
      this.debtTyped = new Set();
    }

    this.applyFire(dtMs);
    if (!this.snapping) {
      this.lastDebt = this.behind.apply(view, this.eng.charIndex(), ghostPos, this.tension.behind, strain, dtMs);
      this.flash.decorate(view, dtMs);
    }

    // the ghost dims once it's behind you, but never disappears
    const lead = clamp(this.tension.leadSec / 0.4, 0, 1);
    view.ghostAlpha = 1 - (1 - T.ghost.aheadDimAlpha) * lead;

    // snap!
    if (!this.snapping && !this.done && strain > 0 && behindSec >= limit) {
      this.snapping = true;
      this.snapped = true;
      this.eng.finish(now);
      this.snap.start(view, this.lastDebt);
      this.snappedStreams = new Set(this.lastDebt.map((g) => g.stream));
      this.behind.root.visible = false;
      game.synth.snap();
    }
    if (this.snapping) {
      const k = this.snap.update(dtMs);
      for (const g of view.glyphs) g.alpha *= this.snappedStreams.has(g.stream) ? 0 : 1 - k;
      view.ghostAlpha *= 1 - k;
      view.caretAlpha = 1 - k;
      this.root.position.set(this.snap.shakeX, this.snap.shakeY);
      if (k >= 1) {
        this.root.position.set(0, 0);
        return this.finishRun(now);
      }
    } else {
      view.caretAlpha = 1;
      this.behind.root.visible = true;
    }

    let timer = '';
    if (this.mode === 'run') timer = String(Math.ceil(this.eng.remaining(now) / 1000));
    else timer = `${Math.max(0, INTRO_WORDS - this.eng.wi)}`;
    view.draw(this.eng, dtMs, ghostPos, timer);
    // the heat thermometer sits on the timer's line, right-aligned to the text
    this.heatView.root.visible = this.mode === 'run' && !!this.timeline && T.meter.show;
    if (this.heatView.root.visible) {
      const right = view.x0 + view.cols * view.adv;
      this.heatView.update(dtMs, this.meter.raw, this.meter.wet > 0, right - T.meter.width, view.y0 - view.rowH * 1.15);
    }

    view.hint.visible = !this.eng.started;
    if (!this.eng.started) {
      view.hint.position.set(game.W / 2, view.y0 + view.rowH * 3.3);
      view.hint.set(this.mode === 'intro' ? 'type the words to begin' : 'start typing · tab restarts · esc quits', view.fontSize * 0.5, hex(T.text.colTimer), 0.5);
    }
  }

  /**
   * The fire meter (core/pace/fireMeter.ts) climbs while you stay ahead: glow, then fire, violet, jet.
   * Every letter is stamped with the tier it was typed at (that's its value in the tally) and shows it:
   * glow letters warm to gold, fire letters burn — behind the text so they stay readable — fading as
   * they age. Falling behind, or the ghost reaching an unfixed typo, drops the meter to a simmer; the caret
   * stays cold blue while it's wet.
   */
  private applyFire(dtMs: number) {
    const f = T.fire;
    const view = this.view;
    const fire = this.game.fire;
    const live = f.enabled && !!this.timeline && this.mode === 'run' && !this.snapping && this.eng.started;
    // the meter runs on real time (like the run timer), so a slow frame rate can't slow the climb
    const now0 = performance.now();
    const realDt = Math.min(0.5, Math.max(0, (now0 - (this.meterT || now0)) / 1000));
    this.meterT = now0;
    if (live && this.ghostPos !== null && this.douseWatch.check(this.eng, this.ghostPos, this.tension.leadSec)) this.douse();
    if (live) this.meter.update(realDt, this.tension.leadSec, f);
    const heat = live ? this.meter.heat : 0;
    const level = clamp((heat - 1.5) / 2.5, 0, 1); // how big the fire is overall
    this.fireLevel = heat >= 2 ? level : 0;
    // flame stage: ember just past the fire mark, through flame and violet, to jet at the top (each stage's
    // look is tuned on its own: fireEmber … fireJet, in the fire lab)
    const stage = clamp((heat - 2) * 1.5, 0, 3);
    if (heat >= 2) {
      fire.intensity = 1;
      fire.tier = Math.max(fire.tier, stage);
    }
    // building toward fire (glowing, not yet burning): sparse sparks pop off your letters
    const pre = heat > 1 && heat < 2 ? heat - 1 : 0;
    if (pre > 0 && Math.random() < f.sparkRate * pre * pre * (dtMs / 1000)) this.spark();
    // sound: the roar follows the fire; a soft fizzle if it dies because you fell back (not a typo)
    this.game.synth.fireRoar(this.fireLevel, fire.tierShown);
    if (this.fireLevel > 0) this.game.synth.crackle(this.fireLevel, dtMs / 1000);
    if (this.wasBurning && heat < 2 && this.meter.wet <= 0 && !this.done) this.game.synth.fizzle();
    this.wasBurning = heat >= 2;

    // wet after a typo: the caret is clearly cold blue (and thicker) until it dries, with the odd drip
    view.caretWidthMult = 1;
    if (this.meter.wet > 0 && !this.snapping) {
      const cold = Math.min(1, this.meter.wet / 0.25);
      view.caretTint = mixColor(0xffffff, hex(f.coldTint), cold);
      view.caretWidthMult = 1 + 0.8 * cold;
      if (Math.random() < f.dripRate * cold * (dtMs / 1000)) this.drip();
    }

    const glow = hex(f.glowTint);
    const light = hex(f.letterTint);
    const core = flameProfile(stage).core;
    const now = performance.now();
    const holdMs = f.burnHoldSec * 1000;
    this.burnt.clear();
    for (const g of view.glyphs) {
      if (!g.typed || g.wrong) continue;
      const w = this.eng.words[g.wi];
      const tier = w.charTier[g.ci] ?? 0;
      if (tier <= 0) continue;
      const age = now - (w.charT[g.ci] ?? now);
      const fresh = 1 - smoothstep(holdMs * 0.4, holdMs, age); // burning fades as the letter ages
      if (tier === 1) {
        g.color = mixColor(g.color, glow, 0.55);
        continue;
      }
      const b = ((tier - 1) / 3) * fresh;
      g.color = mixColor(g.color, light, 0.3 + 0.7 * fresh);
      if (b <= 0.02) continue;
      this.burnt.set(g.wi * 64 + g.ci, b);
      g.halo = f.halo * fresh;
      fire.seedGlyph(this.game.glyphs, g.ch, g.x, g.y, view.fontSize, b * core);
    }
  }

  /** Dousing: a big burst of water off every burning letter and the caret. */
  private splash() {
    const v = this.view;
    const f = v.fontSize;
    const pts = v.glyphs.filter((g) => (this.burnt.get(g.wi * 64 + g.ci) ?? 0) > 0.05).map((g) => ({ x: g.x, y: g.y }));
    pts.push({ x: v.caretX, y: v.caretY });
    const per = Math.max(3, Math.round(T.fire.splashDrops / pts.length));
    for (const p of pts) {
      for (let i = 0; i < per; i++) {
        const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.4;
        const sp = 180 + Math.random() * 380;
        this.drips.spawn({
          x: p.x + (Math.random() - 0.5) * f * 0.5, y: p.y - f * 0.2,
          vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
          life: 0.5 + Math.random() * 0.45, size: 3 + Math.random() * 4,
          color: Math.random() < 0.3 ? 0xd8f0ff : 0x8fd0ff, colorEnd: 0x2a5a90,
          gravity: 1300, round: true, stretch: 1.1, holdAlpha: 0.5,
        });
      }
    }
  }

  /** A water drip off the caret while the fire recovers. */
  private drip() {
    const v = this.view;
    this.drips.spawn({
      x: v.caretX + (Math.random() - 0.5) * 3,
      y: v.caretY + v.fontSize * 0.55,
      vx: (Math.random() - 0.5) * 12,
      vy: 20 + Math.random() * 40,
      life: 0.55 + Math.random() * 0.35,
      size: 3 + Math.random() * 2.5,
      color: 0x8fd0ff,
      colorEnd: 0x2a5a90,
      gravity: 900,
      round: true,
      stretch: 0.8,
      holdAlpha: 0.6,
    });
  }

  /** One spark popping off a recently typed letter. */
  private spark() {
    const pool = this.view.glyphs.filter((g) => g.typed && !g.wrong && this.eng.wi - g.wi <= 1 && g.alpha > 0.3);
    if (!pool.length) return;
    const g = pool[Math.floor(Math.random() * pool.length)];
    const f = this.view.fontSize;
    const c = T.fire.cell;
    const n = 1 + (Math.random() < 0.35 ? 1 : 0);
    for (let i = 0; i < n; i++) {
      this.game.fire.embers.spawn({
        x: g.x + (Math.random() - 0.5) * f * 0.4,
        y: g.y - f * 0.35,
        vx: (Math.random() - 0.5) * 140,
        vy: -(140 + Math.random() * 160),
        life: 0.35 + Math.random() * 0.3,
        size: c * (Math.random() < 0.3 ? 2 : 1.5),
        color: fireColor(0.85),
        colorEnd: fireColor(0.3),
        gravity: 500,
        flicker: 0.12,
        snap: c,
      });
    }
  }

  private finishRun(now: number) {
    this.done = true;
    const log = this.eng.log(now);
    // the race: share of the whole run (a snapped run counts the missing time as behind)
    const runMs = T.run.seconds * 1000;
    log.race = { aheadShare: Math.min(1, this.aheadMs / runMs), fireShare: Math.min(1, this.fireMs / runMs) };
    const breakdown = scoreRun(log, this.game.rules, T.score);
    this.recordAnalytics(this.snapped ? 'snap' : 'done', log, breakdown.total, now);
    if (log.words.length >= 3 && log.wpm > 5) {
      this.game.profile.record({ wpm: log.wpm, acc: log.acc, perfectRate: log.perfectRate, t: Date.now(), kind: 'run' }, T.profile);
      this.game.saveProfile();
    }
    this.game.synth.fireRoar(0, 0);
    this.game.goto('tally', { log, breakdown, snapped: this.snapped });
  }

  /** Summarize this run into analytics (one small record; one write). */
  private recordAnalytics(outcome: Outcome, log: import('../core/typing/engine').RunLog, score: number, now: number) {
    if (this.mode !== 'run' || !this.eng.started) return;
    const start = this.eng.startedAt ?? now;
    const end = this.eng.finishedAt ?? now;
    const s = summarize(log, this.tracker, {
      outcome,
      ghostWpm: this.timeline ? this.timeline.model.wpm : 0,
      score,
      target: this.game.run?.target() ?? 0,
      level: this.game.run?.level ?? 0,
      wordList: T.run.wordList,
      now: Date.now(),
    }, start, end);
    this.game.recordRun(s, log);
  }

  /** Quitting mid-run (tab restart, esc) is logged in analytics as a 'quit'. */
  private recordQuit(t: number) {
    if (this.mode !== 'run' || !this.eng.started || this.done || this.snapping) return;
    const now = Math.max(t, performance.now());
    if (this.eng.elapsed(now) < 1500) return; // a false start isn't a run
    this.recordAnalytics('quit', this.eng.log(now), 0, now);
  }

  private finishIntro(now: number) {
    this.done = true;
    const s = this.eng.stats(now);
    if (s.wpm > 5) {
      this.game.profile.record({ wpm: s.wpm, acc: s.acc, perfectRate: s.perfectRate, t: Date.now(), kind: 'intro' }, T.profile);
      this.game.saveProfile();
    }
    this.game.goto('title');
  }
}
