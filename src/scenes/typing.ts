import { Container } from 'pixi.js';
import { clamp, halfLifeK, lerp, makeRng } from '../core/rng';
import { ConstantPace, PaceTimeline, WeightedPace, gapMs, normalizedWeights } from '../core/pace/model';
import { Tension } from '../core/pace/tension';
import { scoreRun } from '../core/scoring/score';
import { BotTypist } from '../core/sim/bot';
import { TypingEngine, type KeyKind as EngineKey } from '../core/typing/engine';
import { SequenceSource, type WordSource } from '../core/words/source';
import type { Game, KeyInput, Scene } from '../game';
import { BehindFx } from '../render/fx/behind';
import { FlashEffect, SnapEffect, type CatchUpInfo } from '../render/fx/catchup';
import { fireColor } from '../render/fx/pixelFire';
import { mixColor } from '../render/glyphs';
import { TypingView } from '../render/typingView';
import { T, hex } from '../tuning';

export interface TypingArgs {
  mode: 'run' | 'intro';
}

const INTRO_WORDS = 24;

/** The 30-second run: typing, the ghost, falling behind, catching up, burning ahead. Also the first-launch intro. */
export class TypingScene implements Scene {
  readonly root = new Container();
  private readonly view: TypingView;
  private readonly behind: BehindFx;
  private readonly flash = new FlashEffect();
  private readonly snap: SnapEffect;
  private mode: 'run' | 'intro' = 'run';
  private eng!: TypingEngine;
  private source!: WordSource;
  private timeline: PaceTimeline | null = null;
  private readonly tension = new Tension();
  private bot: BotTypist | null = null;
  private botPending: { kind: EngineKey; ch?: string; at: number } | null = null;
  private lastKeyT = 0;
  private debtTyped = new Set<number>();
  /** wi*64+ci -> how consumed by fire this letter is (decays back when the fire stops). */
  private burnt = new Map<number, number>();
  private done = false;

  constructor(private readonly game: Game) {
    this.view = new TypingView(game.glyphs);
    this.behind = new BehindFx(game.glyphs);
    this.snap = new SnapEffect(game.glyphs);
    this.root.addChild(this.behind.root, this.view.root, this.snap.root, this.flash.root);
  }

  enter(args?: unknown) {
    this.mode = (args as TypingArgs | undefined)?.mode ?? 'run';
    this.start();
  }

  private start() {
    const rng = makeRng();
    if (this.mode === 'intro') {
      const list = this.game.baseList();
      const words = Array.from({ length: INTRO_WORDS }, () => rng.pick(list));
      this.source = new SequenceSource(words);
      this.eng = new TypingEngine(this.source, rng, { seconds: 0, wordLimit: INTRO_WORDS, maxExtra: 8 });
      this.timeline = null;
    } else {
      this.source = this.game.makeSource();
      this.eng = new TypingEngine(this.source, rng, { seconds: T.run.seconds, maxExtra: 8 });
      const wpm = this.game.ghostWpm();
      const model = T.ghost.weighted ? new WeightedPace(wpm, normalizedWeights(this.game.baseList())) : new ConstantPace(wpm);
      this.timeline = new PaceTimeline(model, this.eng.charAt);
      this.game.stats.ghostWpm = wpm;
    }
    this.tension.reset();
    this.view.reset();
    this.debtTyped.clear();
    this.burnt.clear();
    this.bot = null;
    this.botPending = null;
    this.done = false;
    this.game.fire.clear();
  }

  exit() {}

  key(k: KeyInput) {
    if (k.kind === 'escape') {
      this.game.run = null;
      this.game.goto('title');
      return;
    }
    if (k.kind === 'tab') {
      this.start();
      return;
    }
    if (k.kind === 'enter') return;
    this.input(k.kind, k.ch, k.t);
  }

  private input(kind: EngineKey, ch: string | undefined, t: number) {
    if (this.done) return;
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
      res.word.gapAtSubmit = gapMs(this.timeline, this.eng.charIndex(), this.eng.elapsed(t));
    }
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
    for (let i = 0; i < 12 && !this.done; i++) {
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
    this.driveBot(now);

    this.eng.update(now);
    if (!this.done && this.mode === 'run' && this.eng.finished) return this.finishRun(now);
    if (!this.done && this.mode === 'intro' && this.eng.finished) return this.finishIntro(now);

    // ghost + tension
    let raw = 0;
    let ghostPos: number | null = null;
    if (this.timeline && T.ghost.enabled) {
      const el = this.eng.elapsed(now);
      ghostPos = this.eng.started ? this.timeline.posAt(el) : 0;
      if (this.eng.started) raw = gapMs(this.timeline, this.eng.charIndex(), el);
    }
    if (T.debug.fakeLead !== 0) raw = -T.debug.fakeLead * 1000;
    const ev = this.tension.update(dtMs, raw, now, T.tension);
    game.stats.gapMs = raw;
    game.stats.tension = this.tension.value;
    if (this.eng.started) game.stats.wpm = this.eng.stats(now).wpm;

    // layout
    const view = this.view;
    view.caretTint = 0xffffff;
    view.ghostTint = 0xffffff;
    view.ghostScaleX = 1;
    view.build(this.eng, dtMs, game.W, game.H, this.source.avgLength);

    if (ev) {
      const preset = T.catchup.preset;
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
      if (preset === 'flash' || preset === 'both') this.flash.onCatchUp(info);
      if (preset === 'snap' || preset === 'both') this.snap.onCatchUp(info);
      this.debtTyped = new Set();
    }

    this.applyFire(dtMs);
    this.behind.apply(view.glyphs, this.eng.charIndex(), ghostPos, this.tension.behind, view.fontSize);
    this.flash.decorate(view, dtMs);
    this.snap.decorate(view, dtMs);

    // the ghost dims once it's behind you
    const lead = clamp(this.tension.leadSec / 0.4, 0, 1);
    view.ghostAlpha = 1 - (1 - T.ghost.aheadDimAlpha) * lead;

    let timer = '';
    if (this.mode === 'run') timer = String(Math.ceil(this.eng.remaining(now) / 1000));
    else timer = `${Math.max(0, INTRO_WORDS - this.eng.wi)}`;
    view.draw(this.eng, dtMs, ghostPos, timer);

    view.hint.visible = !this.eng.started;
    if (!this.eng.started) {
      view.hint.position.set(game.W / 2, view.y0 + view.rowH * 3.3);
      view.hint.set(this.mode === 'intro' ? 'type the words to begin' : 'start typing · tab restarts · esc quits', view.fontSize * 0.5, hex(T.text.colTimer), 0.5);
    }
  }

  /** Being far ahead: the letters you just typed turn into block fire. */
  private applyFire(dtMs: number) {
    const f = T.fire;
    const view = this.view;
    const fire = this.game.fire;
    const ahead = this.tension.ahead;
    const level = f.enabled && this.timeline ? clamp((ahead - f.startAhead) / (1 - f.startAhead), 0, 1) : 0;
    const words = Math.round(lerp(f.wordsMin, f.wordsMax, level));
    const core = lerp(f.coreHeat, f.coreHeatMax, level);
    const decay = halfLifeK(dtMs, 450);
    if (level > 0) fire.intensity = Math.max(fire.intensity, level);
    const ember = fireColor(0.45);

    for (const g of view.glyphs) {
      if (!g.typed) continue;
      const key = g.wi * 64 + g.ci;
      const rank = this.eng.wi - g.wi;
      let b = 0;
      if (level > 0 && rank >= 0 && rank < words) b = level * (1 - rank / (words + 0.5));
      let nb = this.burnt.get(key) ?? 0;
      nb = b > nb ? b : nb - nb * decay;
      if (nb < 0.01) {
        this.burnt.delete(key);
        continue;
      }
      this.burnt.set(key, nb);
      if (b > 0) {
        g.alpha *= 1 - nb * f.transform;
        fire.seedGlyph(this.game.glyphs, g.ch, g.x, g.y, view.fontSize, b * core);
      } else {
        // cooling back down: the letter returns, ember-tinted
        g.color = mixColor(g.color, ember, nb);
        g.alpha *= 1 - nb * f.transform * 0.6;
      }
    }
  }

  private finishRun(now: number) {
    this.done = true;
    const log = this.eng.log(now);
    const breakdown = scoreRun(log, this.game.rules, T.score);
    if (log.words.length >= 3 && log.wpm > 5) {
      this.game.profile.record({ wpm: log.wpm, acc: log.acc, perfectRate: log.perfectRate, t: Date.now(), kind: 'run' }, T.profile);
      this.game.saveProfile();
    }
    this.game.goto('tally', { log, breakdown });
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
