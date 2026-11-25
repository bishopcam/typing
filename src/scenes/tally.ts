import { Container, Graphics } from 'pixi.js';
import { clamp, lerp } from '../core/rng';
import type { RunOutcome } from '../core/level/level';
import type { ScoreBreakdown, WordScore } from '../core/scoring/rules';
import { launchSchedule } from '../core/scoring/schedule';
import type { RunLog } from '../core/typing/engine';
import type { Game, KeyInput, Scene } from '../game';
import { GlyphPool, GlyphText, hsl, mixColor } from '../render/glyphs';
import { ReelCounter } from '../render/tally/counter';
import { LetterPhysics, type Body } from '../render/tally/physics';
import { Splashes } from '../render/tally/splash';
import { TypedMenu } from '../render/ui/typedMenu';
import { T, hex } from '../tuning';

export interface TallyArgs {
  log: RunLog;
  breakdown: ScoreBreakdown;
  /** The leash snapped and the round ended early. */
  snapped?: boolean;
}

type Phase = 'launch' | 'merge' | 'progress' | 'menu';

/**
 * Balatro-style tally: your words launch one at a time in arcs, the letters tumble and bump,
 * fall off the bottom with a Smash-style splash. Faster, brighter and more rainbow the hotter the run.
 * Chips × Mult spin on slot reels, then slam into the Total.
 */
export class TallyScene implements Scene {
  readonly root = new Container();
  private readonly physics = new LetterPhysics();
  private readonly splashes = new Splashes();
  private readonly letters: GlyphPool;
  private readonly chips: ReelCounter;
  private readonly mult: ReelCounter;
  private readonly total: ReelCounter;
  private readonly times: GlyphText;
  private readonly triggers: GlyphText;
  private readonly levelText: GlyphText;
  private readonly targetText: GlyphText;
  private readonly outcomeText: GlyphText;
  private readonly bar = new Graphics();
  private readonly menu: TypedMenu;

  private words: WordScore[] = [];
  private breakdown!: ScoreBreakdown;
  private next = 0;
  private clock = 0;
  private launchAt: number[] = [];
  private snapped = false;
  private lastLaunch = 0;
  private heatS = 0;
  private speed = 1;
  private acc = 0;
  private phase: Phase = 'launch';
  private phaseT = 0;
  private outcome: RunOutcome = 'continue';
  private levelBefore = 0;
  private bodyId = 0;
  private time = 0;
  private wordHeat = new Map<number, number>();

  constructor(private readonly game: Game) {
    this.letters = new GlyphPool(game.bold);
    this.chips = new ReelCounter(game.bold, { fontSize: 44, color: hex(T.counter.colChips), decimals: 0 });
    this.mult = new ReelCounter(game.bold, { fontSize: 44, color: hex(T.counter.colMult), decimals: 2 });
    this.total = new ReelCounter(game.bold, { fontSize: 60, color: hex(T.counter.colTotal), decimals: 0 });
    this.times = new GlyphText(game.bold);
    this.triggers = new GlyphText(game.glyphs);
    this.levelText = new GlyphText(game.glyphs);
    this.targetText = new GlyphText(game.glyphs);
    this.outcomeText = new GlyphText(game.glyphs);
    this.menu = new TypedMenu(game.glyphs, [], game.synth);
    this.root.addChild(
      this.splashes.root, this.letters.root, this.chips, this.mult, this.times, this.total, this.triggers,
      this.bar, this.levelText, this.targetText, this.outcomeText, this.menu.root,
    );
  }

  enter(args?: unknown) {
    const a = args as TallyArgs;
    this.breakdown = a.breakdown;
    this.words = a.breakdown.words;
    this.next = 0;
    this.clock = 0;
    this.snapped = !!a.snapped;
    const t = T.tally;
    this.launchAt = launchSchedule(this.words.length, t.firstGapMs / 1000, t.durationSec, t.minGapMs / 1000, t.maxAccel).map(
      (x) => x + t.startDelayMs / 1000,
    );
    this.lastLaunch = 0;
    this.heatS = 0;
    this.speed = 1;
    this.acc = 0;
    this.phase = 'launch';
    this.phaseT = 0;
    this.physics.clear();
    this.splashes.clear();
    this.wordHeat.clear();
    this.chips.snapTo(0);
    this.mult.snapTo(0);
    this.total.snapTo(0);
    [this.chips, this.mult, this.total].forEach((c) => {
      c.heat = 0;
      c.opacity = 1;
      c.visible = true;
    });
    this.chips.opts.color = hex(T.counter.colChips);
    this.mult.opts.color = hex(T.counter.colMult);
    this.total.opts.color = hex(T.counter.colTotal);
    this.triggers.set('', 12, 0xffffff);
    this.outcomeText.set('', 12, 0xffffff);
    this.levelText.set('', 12, 0xffffff);
    this.targetText.set('', 12, 0xffffff);
    this.bar.clear();
    this.menu.setItems([]);
    this.menu.enabled = false;

    const run = this.game.run;
    this.levelBefore = run?.levelScore ?? 0;
    this.outcome = run ? run.addScore(this.breakdown.total) : 'continue';
  }

  exit() {
    this.physics.clear();
    this.splashes.clear();
  }

  key(k: KeyInput) {
    if (this.phase === 'menu') {
      if (k.kind === 'escape') {
        this.game.run = null;
        this.game.goto('title');
        return;
      }
      this.menu.key(k);
      return;
    }
    if (k.kind === 'escape') {
      this.game.run = null;
      this.game.goto('title');
      return;
    }
    // any key fast-forwards
    this.speed = Math.min(64, this.speed * T.tally.skipSpeed);
  }

  private letterColor(w: WordScore, li: number, heat: number, correct: boolean): number {
    if (!w.perfect) return correct ? 0x8a8a8a : 0x6e3a38;
    const base = hsl(205 - 165 * heat, 0.35 + 0.55 * heat, 0.72);
    const r = clamp((heat - T.tally.rainbowFrom) / (1 - T.tally.rainbowFrom), 0, 1);
    if (r <= 0) return base;
    return mixColor(base, hsl(this.time * 260 + li * 38 + w.index * 23, 0.95, 0.64), r);
  }

  private launch(w: WordScore) {
    const { W, H } = this.game;
    const t = T.tally;
    const f = t.fontSize;
    const adv = this.game.bold.adv * f;
    const x0 = W * (0.04 + Math.random() * 0.1);
    const y0 = H * 0.86;
    const vx = t.launchVx * W * (0.75 + Math.random() * 0.5);
    const vy = -t.launchVy * H * (0.88 + Math.random() * 0.24);
    this.heatS += (w.heat - this.heatS) * 0.35;
    this.wordHeat.set(w.index, this.heatS);
    w.letters.forEach((l, li) => {
      const body: Body = {
        id: this.bodyId++,
        x: x0 + li * adv,
        y: y0,
        vx: vx + li * 14 + (Math.random() - 0.5) * t.spread,
        vy: vy + (Math.random() - 0.5) * t.spread * 0.6,
        a: 0,
        va: (Math.random() - 0.5) * t.spin,
        r: t.radius * f,
        li,
        correct: l.correct,
        ref: w,
        heat: this.heatS,
        perfect: w.perfect,
        wordIndex: w.index,
        ch: l.ch,
        alive: true,
      };
      this.physics.add(body);
    });
    this.chips.target = w.chips;
    this.chips.punch();
    this.mult.target = w.mult;
    this.mult.punch();
    if (!t.countOnExit) {
      this.total.target += w.score;
      this.total.punch(0.12 + 0.2 * this.heatS);
    }
    this.triggers.set(w.triggers.map((x) => x.label).join('  ') || (w.partial ? 'UNFINISHED' : 'MISSED'), 13, hex('#6a6a6a'), 0.5);
    this.game.synth.tick(this.heatS * 12 + Math.min(w.streak, 12) * 0.25, w.perfect ? 0.16 : 0.08);
  }

  update(dtMs: number) {
    const { W, H } = this.game;
    const t = T.tally;
    const dt = Math.min(dtMs, 50) / 1000;
    this.time += dt;
    // slow motion for the first word, speeding up through the tally (more so for hot runs)
    const progress = this.words.length ? this.next / this.words.length : 1;
    const endScale = lerp(t.timeScaleEnd, t.timeScaleHot, this.heatS);
    const ts = lerp(t.timeScaleStart, endScale, Math.pow(progress, 1.3)) * (this.phase === 'launch' ? this.speed : 1);
    const sdt = dt * ts;
    this.clock += sdt;

    // layout
    const cf = T.counter.fontSize;
    this.total.opts.fontSize = cf * 1.2;
    this.chips.opts.fontSize = this.mult.opts.fontSize = cf * 0.78;
    const adv = this.game.bold.adv * this.chips.opts.fontSize;
    if (this.phase === 'launch') {
      this.total.bx = W / 2;
      this.total.by = H * 0.13;
      this.chips.bx = W / 2 - adv * 3.8;
      this.mult.bx = W / 2 + adv * 3.8;
      this.chips.by = this.mult.by = H * 0.31;
    }
    this.times.position.set(W / 2, H * 0.31);
    this.times.set(this.phase === 'launch' ? '×' : '', this.chips.opts.fontSize * 0.8, hex('#5a5a5a'), 0.5);
    this.triggers.position.set(W / 2, H * 0.39);

    // launch words
    if (this.phase === 'launch') {
      while (this.next < this.words.length && this.clock >= this.launchAt[this.next]) {
        const w = this.words[this.next++];
        this.launch(w);
        this.lastLaunch = this.clock;
      }
      const allOut = this.next >= this.words.length;
      if (allOut && (this.physics.bodies.length === 0 || this.clock - this.lastLaunch > 2.5)) {
        this.phase = 'merge';
        this.phaseT = 0;
        if (t.countOnExit) this.total.target = this.breakdown.total;
      }
    }

    // physics at fixed 120 Hz (scaled time)
    this.acc += sdt;
    const step = 1 / 120;
    let guard = 0;
    while (this.acc >= step && guard++ < 16) {
      this.acc -= step;
      const exits = this.physics.step(step, {
        gravity: t.gravity * H,
        restitution: t.restitution,
        collide: t.collide,
        width: W,
        height: H,
      });
      for (const b of exits) {
        const word = b.ref as WordScore;
        const scale = 1 + (t.splashMaxScale - 1) * b.heat;
        this.splashes.splash(b.x, H, this.letterColor(word, b.li, b.heat, b.correct), scale, !b.perfect);
        this.game.synth.thump(0.04 + 0.05 * b.heat);
        if (t.countOnExit) {
          this.total.target += word.score / Math.max(1, word.letters.length);
        }
      }
    }
    if (this.acc > step * 16) this.acc = 0;
    this.splashes.update(sdt);

    // draw letters
    const f = t.fontSize;
    this.letters.begin();
    for (const b of this.physics.bodies) {
      const sp = this.letters.get(b.ch, b.x, b.y, f, this.letterColor(b.ref as WordScore, b.li, b.heat, b.correct), 1);
      sp.rotation = b.a;
    }
    this.letters.end();

    // counters
    this.chips.heat = this.mult.heat = this.heatS * 0.9;
    if (this.phase === 'launch') this.total.heat = this.heatS;
    this.phaseT += dt;
    if (this.phase === 'merge') this.updateMerge();
    if (this.phase === 'progress' || this.phase === 'menu') this.updateProgress(dt);
    const fire = this.game.fire;
    this.chips.update(dt, fire, this.time);
    this.mult.update(dt, fire, this.time);
    this.total.update(dt, fire, this.time);
    if (this.total.heat > T.counter.burnFrom) fire.intensity = Math.max(fire.intensity, this.total.heat);

    this.menu.root.visible = this.phase === 'menu';
    if (this.phase === 'menu') {
      this.menu.cx = W / 2;
      this.menu.itemY = H * 0.66;
      this.menu.inputY = H * 0.84;
      this.menu.fontSize = Math.min(T.text.fontSize, W / 30);
      this.menu.update(dt);
    }
  }

  /** Chips and Mult slam together into the Total. */
  private updateMerge() {
    const { W, H } = this.game;
    const k = clamp(this.phaseT / 0.28, 0, 1);
    const e = k * k * k;
    this.chips.bx = lerp(W / 2 - this.game.bold.adv * this.chips.opts.fontSize * 3.8, W / 2, e);
    this.mult.bx = lerp(W / 2 + this.game.bold.adv * this.mult.opts.fontSize * 3.8, W / 2, e);
    this.chips.by = this.mult.by = lerp(H * 0.31, H * 0.13, e);
    this.chips.opacity = this.mult.opacity = 1 - e;
    this.triggers.set('', 12, 0xffffff);
    if (k >= 1) {
      this.chips.visible = this.mult.visible = false;
      this.total.snapTo(this.breakdown.total);
      this.total.punch(0.9);
      this.total.heat = Math.max(this.heatS, this.breakdown.maxStreak >= T.score.heatStreakFull ? 1 : 0);
      this.game.synth.slam(0.6 + 0.4 * this.heatS);
      this.phase = 'progress';
      this.phaseT = 0;
    }
  }

  private updateProgress(dt: number) {
    const { W, H } = this.game;
    const run = this.game.run;
    this.total.heat = Math.max(0, this.total.heat - dt * 0.15);
    const fs = Math.min(T.text.fontSize, W / 30) * 0.6;
    if (!run) {
      if (this.phase !== 'menu') this.showMenu();
      return;
    }
    const target = run.target();
    const k = clamp((this.phaseT - 0.35) / 0.7, 0, 1);
    const e = 1 - Math.pow(1 - k, 3);
    const shown = lerp(this.levelBefore, run.levelScore, e);
    const bw = Math.min(W * 0.5, 620);
    const bx = W / 2 - bw / 2;
    const by = H * 0.43;
    const cleared = shown >= target;
    this.levelText.position.set(W / 2, by - fs * 2.6);
    this.levelText.set(`${this.snapped ? 'snapped · ' : ''}level ${run.level} · run ${run.attempt} of ${run.attempts}`, fs, this.snapped ? hex('#8a3a36') : hex('#5a5a5a'), 0.5);
    this.targetText.position.set(W / 2, by - fs * 1.2);
    this.targetText.set(`${Math.round(shown)} / ${target}`, fs * 1.1, cleared ? 0xffd25a : hex(T.text.colTyped), 0.5);
    this.bar.clear();
    this.bar.rect(bx, by, bw, 6).fill({ color: 0x1e1e1e });
    this.bar.rect(bx, by, bw * clamp(shown / target, 0, 1), 6).fill({ color: cleared ? 0xffd25a : 0xe6e6e6 });
    if (k >= 1 && this.phase !== 'menu') {
      const msg = this.outcome === 'cleared' ? 'level cleared' : this.outcome === 'failed' ? 'out of runs' : '';
      const col = this.outcome === 'cleared' ? 0xffd25a : 0xc4524f;
      this.outcomeText.position.set(W / 2, by + fs * 2);
      this.outcomeText.set(msg, fs, col, 0.5);
      if (this.phaseT > 1.05 + T.tally.finalHoldMs / 1000 - 0.6) this.showMenu();
    }
  }

  private showMenu() {
    const g = this.game;
    this.phase = 'menu';
    const items =
      this.outcome === 'failed'
        ? [
            { label: 'retry', onSelect: () => { g.newRun(); g.goto('typing', { mode: 'run' }); } },
            { label: 'quit', onSelect: () => { g.run = null; g.goto('title'); } },
          ]
        : this.outcome === 'cleared'
          ? [{ label: 'next', onSelect: () => { g.run?.nextLevel(); g.goto('typing', { mode: 'run' }); } }]
          : [{ label: 'next', onSelect: () => g.goto('typing', { mode: 'run' }) }];
    this.menu.setItems(items);
  }
}
