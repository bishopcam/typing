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
import { Juice } from '../render/juice';
import { T, hex } from '../tuning';

export interface TallyArgs {
  log: RunLog;
  breakdown: ScoreBreakdown;
  /** The leash snapped and the round ended early. */
  snapped?: boolean;
  /** Letters (wordIndex*64 + letterIndex) that burned during the run. */
  burned?: number[];
}

type Phase = 'launch' | 'merge' | 'race' | 'progress' | 'menu';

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
  /** The "RACE ×2.40" stamp that hits the total at the end. */
  private readonly raceText: GlyphText;
  private readonly bar = new Graphics();
  private readonly menu: TypedMenu;

  private words: WordScore[] = [];
  private breakdown!: ScoreBreakdown;
  private next = 0;
  private clock = 0;
  private launchAt: number[] = [];
  /** Timed scoring beats (tally clock): letters popping chips, mult landing, total adding. */
  private events: { at: number; fn: () => void }[] = [];
  private pops: { text: string; x: number; y: number; t: number; life: number; color: number; size: number }[] = [];
  private readonly popPool: GlyphPool;
  private snapped = false;
  private lastLaunch = 0;
  private heatS = 0;
  /** 0..1, how much of the escalation this run earns (from how close it got to the level goal). */
  private flair = 1;
  private goalFrac = 1;
  /** Speed multiplier; each typed "faster" multiplies it. */
  private speed = 1;
  /** Typed commands during the tally: "faster" and "skip". */
  private readonly cmd: TypedMenu;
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
    this.popPool = new GlyphPool(game.bold);
    this.chips = new ReelCounter(game.bold, { fontSize: 44, color: hex(T.counter.colChips), decimals: 0 });
    this.mult = new ReelCounter(game.bold, { fontSize: 44, color: hex(T.counter.colMult), decimals: 2 });
    this.total = new ReelCounter(game.bold, { fontSize: 60, color: hex(T.counter.colTotal), decimals: 0 });
    this.times = new GlyphText(game.bold);
    this.triggers = new GlyphText(game.glyphs);
    this.levelText = new GlyphText(game.glyphs);
    this.targetText = new GlyphText(game.glyphs);
    this.outcomeText = new GlyphText(game.glyphs);
    this.raceText = new GlyphText(game.bold);
    this.menu = new TypedMenu(game.glyphs, [], game.synth);
    this.cmd = new TypedMenu(game.glyphs, [], game.synth);
    this.cmd.instant = true;
    this.root.addChild(
      this.splashes.root, this.ring, this.letters.root, this.chips, this.mult, this.times, this.total, this.triggers,
      this.bar, this.levelText, this.targetText, this.outcomeText, this.raceText, this.menu.root, this.popPool.root, this.cmd.root,
    );
  }

  enter(args?: unknown) {
    const a = args as TallyArgs;
    this.breakdown = a.breakdown;
    this.words = a.breakdown.words;
    this.next = 0;
    this.clock = 0;
    this.snapped = !!a.snapped;
    this.burned = new Set(a.burned ?? []);
    this.stage = { score: false, outcome: false };
    this.outcomeText.scale.set(1);
    this.targetText.scale.set(1);
    this.shake = 0;
    const t = T.tally;
    this.launchAt = launchSchedule(this.words.length, t.firstGapMs / 1000, t.durationSec, t.minGapMs / 1000, t.maxAccel).map(
      (x) => x + t.startDelayMs / 1000,
    );
    this.lastLaunch = 0;
    this.heatS = 0;
    this.speed = 1;
    this.armCommands();
    this.acc = 0;
    this.phase = 'launch';
    this.phaseT = 0;
    this.physics.clear();
    this.splashes.clear();
    this.wordHeat.clear();
    this.events = [];
    this.pops = [];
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
    this.raceText.set('', 12, 0xffffff);
    this.raceText.scale.set(1);
    this.levelText.set('', 12, 0xffffff);
    this.targetText.set('', 12, 0xffffff);
    this.bar.clear();
    this.menu.setItems([]);
    this.menu.enabled = false;

    const run = this.game.run;
    this.levelBefore = run?.levelScore ?? 0;
    this.outcome = run ? run.addScore(this.breakdown.total) : 'continue';
    // Flair scales with how close this one run got to the level goal: clear it in one and you get the
    // full show; a modest run keeps a little sparkle.
    this.goalFrac = run ? this.breakdown.total / Math.max(1, run.target()) : 1;
    this.flair = clamp(T.tally.flairMin + (1 - T.tally.flairMin) * Math.pow(clamp(this.goalFrac, 0, 1), T.tally.flairCurve), 0, 1);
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
    if (this.phase === 'launch') this.cmd.key(k);
  }

  /** Typed commands: "faster" multiplies the tally speed (stackable), "skip" jumps to the score. */
  private armCommands() {
    this.cmd.setItems([
      {
        label: 'faster',
        onSelect: () => {
          this.speed = Math.min(T.tally.speedMax, this.speed * T.tally.fasterMult);
        },
      },
      { label: 'skip', onSelect: () => this.skip() },
    ]);
  }

  /** Skip straight to the numeric score. */
  private skip() {
    this.next = this.words.length;
    this.events = [];
    this.pops = [];
    this.physics.clear();
    this.splashes.clear();
    this.total.target = this.breakdown.base;
    this.phase = 'merge';
    this.phaseT = 0;
  }

  private burned = new Set<number>();
  private readonly targetJuice = new Juice();
  private readonly outcomeJuice = new Juice();
  private stage = { score: false, outcome: false };
  private shake = 0;
  private readonly ring = new Graphics();
  private rings: { x: number; y: number; t: number }[] = [];

  private letterColor(w: WordScore, li: number, heat: number, correct: boolean): number {
    // missed words read as negative: the wrong letters in the same red as while typing, the rest a dull red-grey
    if (!w.perfect) return correct ? 0x7a4a48 : hex(T.text.colError);
    const base = hsl(205 - 165 * heat, 0.35 + 0.55 * heat, 0.72);
    const r = clamp((heat - T.tally.rainbowFrom) / (1 - T.tally.rainbowFrom), 0, 1);
    if (r <= 0) return base;
    return mixColor(base, hsl(this.time * 260 + li * 38 + w.index * 23, 0.95, 0.64), r);
  }

  private pop(text: string, x: number, y: number, color: number, size: number, life = 0.75) {
    this.pops.push({ text, x, y, t: 0, life, color, size });
  }

  /** `gap` = tally-clock seconds until the next launch; decides how slowly this word's scoring plays out. */
  private launch(w: WordScore, gap: number) {
    const { W, H } = this.game;
    const t = T.tally;
    const f = t.fontSize;
    const adv = this.game.bold.adv * f;
    const x0 = W * (0.04 + Math.random() * 0.1);
    const y0 = H * 0.86;
    // missed words shoot almost straight up and burst at the top instead of arcing across
    const missed = !w.perfect;
    const vx = missed ? (Math.random() - 0.3) * 0.06 * W : t.launchVx * W * (0.75 + Math.random() * 0.5);
    const vy = -t.launchVy * H * (missed ? 0.82 + Math.random() * 0.12 : 0.88 + Math.random() * 0.24);
    const popAt = missed ? this.clock + (Math.abs(vy) / (t.gravity * H)) * 0.92 : undefined;
    const bodies: Body[] = [];
    this.heatS += (w.heat * this.flair - this.heatS) * 0.35;
    this.wordHeat.set(w.index, this.heatS);
    w.letters.forEach((l, li) => {
      const body: Body = {
        id: this.bodyId++,
        x: x0 + li * adv,
        y: y0,
        vx: vx + (missed ? 0 : li * 14) + (Math.random() - 0.5) * t.spread * (missed ? 0.3 : 1),
        vy: vy + (Math.random() - 0.5) * t.spread * (missed ? 0.15 : 0.6),
        a: 0,
        va: (Math.random() - 0.5) * t.spin,
        r: t.radius * f,
        li,
        correct: l.correct,
        ref: w,
        popAt,
        lit: w.perfect && l.tier >= 2, // typed on fire: keeps burning in flight
        glow: w.perfect && l.tier === 1,
        heat: this.heatS,
        perfect: w.perfect,
        wordIndex: w.index,
        ch: l.ch,
        alive: true,
      };
      this.physics.add(body);
      bodies.push(body);
    });

    // The scoring plays out beat by beat: each letter pops its chips, then each mult source pops on the mult
    // counter (additive first, then ×), then the word's score drops into the total. Every pop stays up for a
    // few beats, so slow early words read clearly and fast late ones blip. Late words compress to instant.
    const len = w.letters.length;
    const sources = w.triggers.filter((x) => (x.kind === 'mult' || x.kind === 'xmult') && x.value !== undefined);
    sources.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'mult' ? -1 : 1));
    const beats = len + sources.length + 1;
    const step = clamp((gap * t.beatShare) / (beats + 1), 0, t.beatMaxMs / 1000);
    const readable = step >= t.popMinMs / 1000;
    const now = this.clock;
    const hold = clamp(step * t.popHold, 0.3, 1.1);
    const label = w.triggers.map((x) => x.label).join('  ') || (w.partial ? 'UNFINISHED' : 'MISSED');
    const totalLand = () => {
      if (!t.countOnExit) {
        this.total.target += w.score;
        this.total.punch(0.12 + 0.2 * this.heatS);
      }
      for (const b of bodies) b.juice?.up(0.55);
    };
    for (const b of bodies) b.juice = new Juice();
    if (!readable) {
      this.chips.target = w.chips;
      this.chips.punch();
      this.mult.target = w.mult;
      this.mult.punch();
      this.triggers.set(label, 13, hex('#6a6a6a'), 0.5);
      totalLand();
      this.game.synth.tick(this.heatS * 12 + Math.min(w.streak, 12) * 0.25, w.perfect ? 0.16 : 0.08);
      return;
    }
    this.chips.snapTo(0);
    this.mult.snapTo(1);
    this.triggers.set('', 13, 0xffffff);
    const chipCol = hex(T.counter.colChips);
    const multCol = hex(T.counter.colMult);
    w.letters.forEach((l, li) => {
      this.events.push({
        at: now + step * (li + 1),
        fn: () => {
          const b = bodies[li];
          this.chips.target += l.chips;
          this.chips.punch(0.18);
          b?.juice?.up(0.6);
          // the pop is colored by the fire tier the letter was typed at, so you can see why it's worth more
          const tierCol = [chipCol, hex(T.fire.glowTint), 0xff9a3c, 0xd77cff, 0x6fd8ff][Math.min(4, l.tier)];
          if (b) this.pop(l.chips > 0 ? `+${l.chips}` : '0', b.x, b.y - f * 0.7, l.chips > 0 ? tierCol : 0x5a5a5a, f * (0.7 + 0.06 * l.tier), hold);
          this.game.synth.tick(this.heatS * 12 + li * 1.5, l.chips > 0 ? 0.12 : 0.05);
        },
      });
    });
    let mult = 1;
    sources.forEach((src, si) => {
      mult = src.kind === 'mult' ? mult + src.value! : mult * src.value!;
      const shown = mult;
      this.events.push({
        at: now + step * (len + 1 + si),
        fn: () => {
          this.mult.target = shown;
          this.mult.punch(0.35);
          const text = src.kind === 'mult' ? `+${+src.value!.toFixed(2)}` : `×${+src.value!.toFixed(2)}`;
          this.pop(text, this.mult.bx, this.mult.by - this.mult.opts.fontSize * 0.95, multCol, f * 0.75, hold);
          this.triggers.set(w.triggers.slice(0, si + 1).map((x) => x.label).join('  '), 13, hex('#6a6a6a'), 0.5);
          this.game.synth.tick(this.heatS * 12 + 7 + si * 2, 0.14);
        },
      });
    });
    if (!sources.length) {
      // no mult sources: a miss reads as a miss on the mult counter
      this.events.push({
        at: now + step * (len + 1),
        fn: () => {
          this.mult.target = w.mult;
          this.mult.punch(0.2);
          this.triggers.set(label, 13, hex('#6a6a6a'), 0.5);
          if (!w.perfect) this.pop('miss', this.mult.bx, this.mult.by - this.mult.opts.fontSize * 0.95, hex(T.text.colError), f * 0.6, hold);
        },
      });
    }
    this.events.push({ at: now + step * (beats + Math.max(0, 1 - sources.length)), fn: totalLand });
  }

  /**
   * A missed word's letter is destroyed: it shatters into red shards and chunks with a ring, so a miss reads
   * clearly as a loss. (Correct letters of a missed word break more quietly.)
   */
  private burst(b: Body) {
    const col = this.letterColor(b.ref as WordScore, b.li, b.heat, b.correct);
    const bad = !b.correct;
    const n = bad ? 16 : 8;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.6;
      const v = (bad ? 220 : 140) + Math.random() * (bad ? 280 : 160);
      this.splashes.drops.spawn({
        x: b.x, y: b.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 80,
        life: 0.45 + Math.random() * 0.35, size: bad ? 4 + Math.random() * 5 : 3 + Math.random() * 3,
        color: col, colorEnd: 0x200606, gravity: 900, snap: 3, spin: (Math.random() - 0.5) * 20, holdAlpha: 0.4,
      });
    }
    if (bad) {
      for (let i = 0; i < 3; i++) {
        this.splashes.drops.spawn({
          x: b.x, y: b.y, vx: (Math.random() - 0.5) * 260, vy: -120 - Math.random() * 160,
          life: 0.9, size: 10 + Math.random() * 5, color: col, colorEnd: 0x300808, gravity: 1300,
          spin: (Math.random() - 0.5) * 14, holdAlpha: 0.5,
        });
      }
      this.rings.push({ x: b.x, y: b.y, t: 0 });
    }
  }

  private drawRings(dt: number) {
    this.ring.clear();
    const red = hex(T.text.colError);
    for (const r of this.rings) {
      r.t += dt;
      const k = r.t / 0.3;
      if (k >= 1) continue;
      this.ring.circle(r.x, r.y, 8 + 34 * (1 - (1 - k) * (1 - k))).stroke({ width: 3 * (1 - k) + 0.5, color: red, alpha: 1 - k });
    }
    this.rings = this.rings.filter((r) => r.t < 0.3);
  }

  private runEvents(flushAll = false) {
    if (!this.events.length) return;
    const due = this.events.filter((e) => flushAll || this.clock >= e.at);
    if (!due.length) return;
    this.events = this.events.filter((e) => !due.includes(e));
    due.sort((a, b) => a.at - b.at).forEach((e) => e.fn());
  }

  private drawPops(dt: number) {
    this.popPool.begin();
    for (const p of this.pops) {
      p.t += dt;
      const k = p.t / p.life;
      if (k >= 1) continue;
      const pop = k < 0.15 ? 0.6 + (k / 0.15) * 0.6 : 1.2 - Math.min(0.2, (k - 0.15) * 0.6);
      const adv = this.game.bold.adv * p.size;
      const y = p.y - 46 * (1 - Math.pow(1 - k, 2));
      [...p.text].forEach((ch, i) => {
        const sp = this.popPool.get(ch, p.x + (i - (p.text.length - 1) / 2) * adv * pop, y, p.size * pop, p.color, 1 - k * k);
        sp.rotation = 0;
      });
    }
    this.popPool.end();
    this.pops = this.pops.filter((p) => p.t < p.life);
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
    this.cmd.root.visible = this.phase === 'launch';
    if (this.phase === 'launch') {
      this.cmd.cx = W / 2;
      this.cmd.itemY = H * 0.9;
      this.cmd.inputY = H * 0.965;
      this.cmd.fontSize = Math.min(18, W / 50);
      this.cmd.update(dt);
    }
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
        const i = this.next++;
        const gap = i + 1 < this.launchAt.length ? this.launchAt[i + 1] - this.launchAt[i] : T.tally.firstGapMs / 1000;
        this.launch(this.words[i], gap);
        this.lastLaunch = this.clock;
      }
      this.runEvents();
      const allOut = this.next >= this.words.length;
      if (allOut && this.events.length === 0 && (this.physics.bodies.length === 0 || this.clock - this.lastLaunch > 2.5)) {
        this.runEvents(true);
        this.phase = 'merge';
        this.phaseT = 0;
        if (t.countOnExit) this.total.target = this.breakdown.base;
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
    // missed words burst at the top of their flight
    const bursting = this.physics.bodies.filter((b) => b.popAt !== undefined && this.clock >= b.popAt);
    if (bursting.length) {
      for (const b of bursting) this.burst(b);
      this.physics.bodies = this.physics.bodies.filter((b) => !bursting.includes(b));
      this.game.synth.crunch();
      this.shake = Math.min(1, this.shake + 0.5);
    }
    this.splashes.update(sdt);

    // draw letters
    const f = t.fontSize;
    this.letters.begin();
    const fire = this.game.fire;
    for (const b of this.physics.bodies) {
      // a missed word cracks and trembles just before it shatters
      const cracking = b.popAt !== undefined && b.popAt - this.clock < 0.18;
      const jx = cracking ? (Math.random() - 0.5) * 6 : 0;
      const jy = cracking ? (Math.random() - 0.5) * 6 : 0;
      let col = this.letterColor(b.ref as WordScore, b.li, b.heat, b.correct);
      if (b.glow) col = mixColor(col, hex(T.fire.glowTint), 0.55);
      if (b.lit) {
        // letters that burned during the run are still lightly on fire in flight
        col = mixColor(col, hex(T.fire.letterTint), 0.5);
        fire.seedGlyph(this.game.bold, b.ch, b.x, b.y, f, T.tally.litHeat);
        fire.intensity = Math.max(fire.intensity, T.tally.litHeat * 0.6);
        fire.tier = Math.max(fire.tier, 1);
      }
      b.juice?.update(sdt);
      const js = b.juice ? b.juice.scale : 1;
      const sp = this.letters.get(b.ch, b.x + jx, b.y + jy, f * js, col, 1);
      sp.rotation = b.a + (b.juice ? b.juice.rotation : 0);
    }
    this.letters.end();
    this.drawRings(sdt);
    this.shake *= Math.exp(-dt * 10);
    this.root.position.set((Math.random() - 0.5) * 10 * this.shake, (Math.random() - 0.5) * 10 * this.shake);
    this.drawPops(sdt);

    // counters
    this.chips.heat = this.mult.heat = this.heatS * 0.9;
    if (this.phase === 'launch') this.total.heat = this.heatS;
    this.phaseT += dt;
    if (this.phase === 'merge') this.updateMerge();
    if (this.phase === 'race') this.updateRace();
    if (this.phase === 'progress' || this.phase === 'menu') this.updateProgress(dt);
    this.chips.update(dt, fire, this.time);
    this.mult.update(dt, fire, this.time);
    this.total.update(dt, fire, this.time);
    if (this.total.heat > T.counter.burnFrom) {
      fire.intensity = Math.max(fire.intensity, this.total.heat);
      fire.tier = Math.max(fire.tier, 1 + this.total.heat);
    }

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
      this.total.snapTo(this.breakdown.base);
      this.total.heat = Math.min(this.heatS, 0.6);
      this.total.punch(0.3 + 0.3 * this.flair);
      this.game.synth.slam(0.35 + 0.35 * this.flair);
      this.phase = this.breakdown.raceMult !== 1 ? 'race' : 'progress';
      this.phaseT = 0;
      if (this.phase === 'progress') this.finishTotalHeat();
    }
  }

  /** The total only fully burns if this run cleared the goal on its own (or raced brilliantly). */
  private finishTotalHeat() {
    const streakHot = (this.breakdown.maxStreak >= T.score.heatStreakFull ? 1 : 0) * this.flair;
    const raceHot = clamp((this.breakdown.raceMult - 1.5) / 1.5, 0, 1);
    this.total.heat = this.goalFrac >= 1 ? 1 : Math.max(this.heatS, streakHot, raceHot);
  }

  /** The race result stamps onto the total: "RACE ×2.40", then the total rolls up (or down) to the final. */
  private updateRace() {
    const { W, H } = this.game;
    const m = this.breakdown.raceMult;
    const t = this.phaseT;
    const slamAt = 0.28;
    const k = clamp(t / slamAt, 0, 1);
    const scale = t < slamAt ? 2.4 - 1.4 * k * k : 1 + 0.15 * Math.exp(-(t - slamAt) * 8) * Math.cos((t - slamAt) * 30);
    const col = m < 1 ? 0xc4524f : m < 2 ? mixColor(0xe6e6e6, 0xffd25a, m - 1) : mixColor(0xffd25a, 0xff6a2a, Math.min(1, (m - 2) / 1));
    this.raceText.position.set(W / 2, H * 0.25);
    this.raceText.scale.set(scale);
    this.raceText.alpha = Math.min(1, t / 0.12);
    this.raceText.set(`RACE ×${m.toFixed(2)}`, T.counter.fontSize * 0.55, col, 0.5);
    if (t >= slamAt && this.total.target !== this.breakdown.total) {
      this.total.target = this.breakdown.total;
      this.total.punch(m >= 1 ? 0.5 + 0.35 * (m - 1) : 0.2);
      this.finishTotalHeat();
      this.game.synth.slam(m >= 1 ? Math.min(1.2, 0.5 + 0.3 * m) : 0.3);
    }
    if (t > slamAt + T.tally.revealGapMs / 1000) {
      this.phase = 'progress';
      this.phaseT = 0;
    }
  }

  /**
   * Staged reveals, one beat apart (T.tally.revealGapMs): the level line and bar appear and fill, the new
   * level score lands, then the result ("level cleared" / "out of runs") stamps in with its own sound, then
   * the menu. Each lands on its own instead of everything animating at once.
   */
  private updateProgress(dt: number) {
    const { W, H } = this.game;
    const run = this.game.run;
    this.total.heat = Math.max(0, this.total.heat - dt * 0.15);
    this.targetJuice.update(dt);
    this.outcomeJuice.update(dt);
    const fs = Math.min(T.text.fontSize, W / 30) * 0.6;
    if (!run) {
      if (this.phase !== 'menu') this.showMenu();
      return;
    }
    const gap = T.tally.revealGapMs / 1000;
    const target = run.target();
    const k = clamp(this.phaseT / gap, 0, 1);
    const e = 1 - Math.pow(1 - k, 3);
    const shown = lerp(this.levelBefore, run.levelScore, e);
    const bw = Math.min(W * 0.5, 620);
    const bx = W / 2 - bw / 2;
    const by = H * 0.43;
    const cleared = shown >= target;
    if (k >= 1 && !this.stage.score) {
      this.stage.score = true;
      this.targetJuice.up(0.7);
      this.game.synth.tick(9, 0.14);
    }
    this.levelText.position.set(W / 2, by - fs * 2.6);
    this.levelText.alpha = Math.min(1, this.phaseT / 0.15);
    this.levelText.set(`${this.snapped ? 'snapped · ' : ''}level ${run.level} · run ${run.attempt} of ${run.attempts}`, fs, this.snapped ? hex('#8a3a36') : hex('#5a5a5a'), 0.5);
    this.targetText.position.set(W / 2, by - fs * 1.2);
    this.targetText.scale.set(this.targetJuice.scale);
    this.targetText.rotation = this.targetJuice.rotation;
    this.targetText.set(`${Math.round(shown)} / ${target}`, fs * 1.1, cleared ? 0xffd25a : hex(T.text.colTyped), 0.5);
    this.bar.clear();
    this.bar.rect(bx, by, bw, 6).fill({ color: 0x1e1e1e });
    this.bar.rect(bx, by, bw * clamp(shown / target, 0, 1), 6).fill({ color: cleared ? 0xffd25a : 0xe6e6e6 });

    const msg = this.outcome === 'cleared' ? 'level cleared' : this.outcome === 'failed' ? 'out of runs' : '';
    const outcomeAt = gap * 1.8;
    if (msg && this.phaseT >= outcomeAt) {
      if (!this.stage.outcome) {
        this.stage.outcome = true;
        this.outcomeJuice.up(1);
        if (this.outcome === 'cleared') {
          this.game.synth.tick(12, 0.18);
          this.game.synth.tick(19, 0.14);
          this.total.punch(0.5);
        } else {
          this.game.synth.slam(0.4);
          this.shake = Math.min(1, this.shake + 0.4);
        }
      }
      const col = this.outcome === 'cleared' ? 0xffd25a : 0xc4524f;
      const pop = Math.min(1, (this.phaseT - outcomeAt) / 0.12);
      this.outcomeText.position.set(W / 2, by + fs * 2);
      this.outcomeText.scale.set((1.8 - 0.8 * pop) * this.outcomeJuice.scale);
      this.outcomeText.rotation = this.outcomeJuice.rotation;
      this.outcomeText.set(msg, fs * 1.15, col, 0.5);
    }
    const menuAt = msg ? outcomeAt + gap : gap * 1.6;
    if (this.phaseT >= menuAt + T.tally.finalHoldMs / 1000 - 0.9 && this.phase !== 'menu') this.showMenu();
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
