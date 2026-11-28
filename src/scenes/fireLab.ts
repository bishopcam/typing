import { Container } from 'pixi.js';
import type { Game, KeyInput, Scene } from '../game';
import { BlockParticles } from '../render/fx/particles';
import { FLAME_NAMES, FLAME_STAGES, PixelFire, flameProfile } from '../render/fx/pixelFire';
import { GlyphPool, GlyphText, mixColor } from '../render/glyphs';
import { HeatMeterView } from '../render/heatMeter';
import { T, hex } from '../tuning';

const SAMPLE = ['the sun also rises over the', 'river and the old man sat', 'and watched the fire burn'];
const ROW = 'the old man watched the fire';

/** Raw meter heat where a (fractional) flame stage burns in a run: stage = log heat − 1 (one per mark). */
export function rawForStage(stage: number): number {
  return Math.pow(2, 1 + stage) - 1;
}

/**
 * How hard a letter typed at this stage burns, as in a run: letters are stamped with the meter tier they
 * were typed at (ember 1 … jet 4) and seed (tier + 1) / 5 of the stage's core heat.
 */
function letterBurn(stage: number): number {
  const tier = Math.min(4, Math.floor(1 + stage + 1e-6));
  return (tier + 1) / 5;
}

interface Glyph {
  ch: string;
  x: number;
  y: number;
}

/**
 * Debug screen for tuning the fire without having to type ahead of the ghost. By default it shows every
 * stage at once, top to bottom: jet, violet, flame, ember (with its tint and sparks), plain. Each flame stage
 * burns on its own fire layer, so every setting (speed, blur and alpha included) shows side by side; tune
 * them in the panel's "fire lab" folder. Turn off `labAll` for one stage at a time on the game's own fire
 * (1-4 picks it, 0 goes back to all). Space douses, Esc goes back to the title.
 */
export class FireLabScene implements Scene {
  readonly root = new Container();
  private readonly pool: GlyphPool;
  private readonly halo: GlyphPool;
  private readonly hud: GlyphText;
  private readonly hud2: GlyphText;
  private readonly info: GlyphText;
  private readonly labels: GlyphText[] = [];
  private readonly meter = new HeatMeterView();
  private readonly drips = new BlockParticles(400, 'normal');
  /** One fire per flame stage (ember, flame, violet, jet), for the all-stages view. */
  private readonly fires = FLAME_STAGES.map((_, i) => new PixelFire(i));
  private readonly fireLayer = new Container();
  private time = 0;
  private outT = 0;

  constructor(private readonly game: Game) {
    this.pool = new GlyphPool(game.glyphs);
    this.halo = new GlyphPool(game.glyphs);
    this.hud = new GlyphText(game.glyphs);
    this.hud2 = new GlyphText(game.glyphs);
    this.info = new GlyphText(game.glyphs);
    for (let i = 0; i < 5; i++) this.labels.push(new GlyphText(game.glyphs));
    for (const f of this.fires) this.fireLayer.addChild(f.root);
    this.root.addChild(this.fireLayer, this.halo.root, this.pool.root, this.drips.root, this.hud, this.hud2, this.info, this.meter.root, ...this.labels);
  }

  enter() {
    this.time = 0;
    this.outT = 0;
    this.game.fire.clear();
    for (const f of this.fires) f.clear();
    this.meter.reset();
  }

  exit() {
    this.game.synth.fireRoar(0, 0);
    this.drips.clear();
    for (const f of this.fires) f.clear();
  }

  key(k: KeyInput) {
    if (k.kind === 'escape') this.game.goto('title');
    if (k.kind === 'space') this.douse();
    if (k.kind === 'char' && k.ch && k.ch >= '1' && k.ch <= '4') {
      T.lab.labTier = Number(k.ch) - 1;
      T.lab.labCycle = false;
      T.lab.labAll = false;
      this.game.refreshPanel();
    }
    if (k.kind === 'char' && k.ch === '0') {
      T.lab.labAll = true;
      this.game.refreshPanel();
    }
  }

  /** Put it out (also bound to the panel's douse button). */
  douse() {
    this.game.fire.douse();
    for (const f of this.fires) f.douse();
    this.game.synth.whoosh();
    this.outT = T.fire.wetSec;
  }

  update(dtMs: number) {
    const dt = dtMs / 1000;
    this.time += dt;
    const d = T.lab;
    this.outT = Math.max(0, this.outT - dt);
    const out = this.outT > 0 ? this.outT / Math.max(0.05, T.fire.wetSec) : 0;
    const level = d.labLevel * (1 - out);
    this.pool.begin();
    this.halo.begin();
    const [lastX, lastY, size] = d.labAll ? this.drawAll(dtMs, level) : this.drawOne(dtMs, level);
    this.pool.end();
    this.halo.end();
    this.game.synth.fireRoar(d.labSound ? level : 0, d.labAll ? 3 : this.game.fire.tierShown);
    if (d.labSound && level > 0) this.game.synth.crackle(level, dt);

    // recovering: cold drips off the end of the text, like the caret in a run
    if (out > 0 && Math.random() < T.fire.dripRate * out * dt) {
      this.drips.spawn({
        x: lastX, y: lastY + size * 0.55, vx: (Math.random() - 0.5) * 12, vy: 20 + Math.random() * 40,
        life: 0.6, size: 3 + Math.random() * 2.5, color: 0x8fd0ff, colorEnd: 0x2a5a90, gravity: 900,
        round: true, stretch: 0.8, holdAlpha: 0.6,
      });
    }
    this.drips.update(dt);

    const { W, H } = this.game;
    this.hud2.position.set(W / 2, H * 0.95);
    this.hud2.set(
      `level ${level.toFixed(2)}${out > 0 ? ' · recovering' : ''} · 0 all stages · 1-4 one stage · space douses · esc leaves`,
      13,
      hex('#5a5a5a'),
      0.5,
    );
  }

  /** Every stage at once, each flame stage on its own fire layer. */
  private drawAll(dtMs: number, level: number): [number, number, number] {
    const { W, H } = this.game;
    const size = Math.min(T.text.fontSize, W / 34);
    const adv = this.game.glyphs.adv * size;
    const gap = Math.max(size * 2.2, Math.min(H * 0.12, size * 3.4));
    const x0 = (W - ROW.length * adv) / 2;
    const rowNames = ['jet', 'violet', 'flame', 'ember', 'plain'];
    const top = H * 0.9 - gap * rowNames.length;
    const white = hex(T.text.colTyped);
    const light = hex(T.fire.letterTint);
    const emberCol = mixColor(white, hex(T.fireEmber.tint), T.fireEmber.tintMix);
    rowNames.forEach((name, r) => {
      const y = top + (r + 0.5) * gap;
      const stage = 3 - r; // rows 0..3 are jet..ember; 4 plain
      const glyphs: Glyph[] = [];
      [...ROW].forEach((ch, i) => {
        if (ch !== ' ') glyphs.push({ ch, x: x0 + (i + 0.5) * adv, y });
      });
      const label = this.labels[r];
      label.visible = true;
      label.position.set(x0 - adv * 1.5, y);
      label.set(name, 13, hex('#6a6a6a'), 1);
      if (stage >= 0) {
        const fire = this.fires[stage];
        const heat = level * flameProfile(stage).core * letterBurn(stage);
        if (level > 0) fire.intensity = level;
        for (const g of glyphs) {
          if (level > 0) {
            this.halo.get(g.ch, g.x, g.y + size * 0.02, size * 1.14, 0x000000, T.fire.halo * level);
            fire.seedGlyph(this.game.glyphs, g.ch, g.x, g.y, size, heat);
          }
          // ember letters take the ember tint; hotter stages the burning-letter tint
          this.pool.get(g.ch, g.x, g.y, size, stage === 0 ? mixColor(emberCol, light, level * 0.3) : mixColor(white, light, level), 1);
        }
        // ember sparks, as just before the fire lights
        // (the lab shows both the just-before-lighting sparks and the while-burning ones)
        const sparks = stage === 0 ? (T.fireEmber.sparkRate + T.fireEmber.sparkBurnRate) * (dtMs / 1000) : 0;
        for (let n = sparks; n > 0; n--) {
          if (Math.random() >= n) continue;
          const g = glyphs[Math.floor(Math.random() * glyphs.length)];
          this.fires[0].spark(g.x, g.y, size);
        }
      } else {
        for (const g of glyphs) this.pool.get(g.ch, g.x, g.y, size, white, 1);
      }
    });
    for (const f of this.fires) f.update(dtMs, W, H);
    this.meter.root.visible = false;
    this.info.visible = false;
    this.hud.visible = false;
    return [x0 + ROW.length * adv, top + (rowNames.length - 0.5) * gap, size];
  }

  /** One stage (or a blend) on the game's own fire, with its settings read out. */
  private drawOne(dtMs: number, level: number): [number, number, number] {
    const { W, H } = this.game;
    const d = T.lab;
    const f = T.fire;
    const fire = this.game.fire;
    for (const x of this.fires) x.clear();
    for (const l of this.labels) l.visible = false;
    const size = Math.min(T.text.fontSize * 1.2, W / 32);
    const adv = this.game.glyphs.adv * size;
    const rowH = size * 1.7;
    const stage = d.labCycle ? (this.time * 0.35) % 3.999 : Math.max(0, Math.min(3, d.labTier));
    const heat = level * flameProfile(stage).core * letterBurn(stage);
    if (level > 0) {
      fire.intensity = Math.max(fire.intensity, level);
      fire.tier = Math.max(fire.tier, stage);
    }
    const light = hex(f.letterTint);
    const white = hex(T.text.colTyped);
    let lastX = 0;
    let lastY = 0;
    let left = W;
    let right = 0;
    SAMPLE.forEach((line, r) => {
      const x0 = (W - line.length * adv) / 2;
      left = Math.min(left, x0);
      right = Math.max(right, x0 + line.length * adv);
      const y = H * 0.45 + (r - 1) * rowH;
      [...line].forEach((ch, i) => {
        if (ch === ' ') return;
        const x = x0 + (i + 0.5) * adv;
        lastX = x + adv * 0.5;
        lastY = y;
        if (level > 0) {
          this.halo.get(ch, x, y + size * 0.02, size * 1.14, 0x000000, f.halo * level);
          fire.seedGlyph(this.game.glyphs, ch, x, y, size, heat);
        }
        this.pool.get(ch, x, y, size, mixColor(white, light, level), 1);
      });
    });

    // where this stage burns on the meter in a run
    this.meter.root.visible = true;
    const meterY = H * 0.45 + rowH * 2.4; // below the text: flames only rise
    this.meter.update(dtMs, rawForStage(stage), level < d.labLevel, right - T.meter.width, meterY);
    const name = FLAME_NAMES[Math.min(3, Math.round(stage))];
    const label =
      stage % 1 === 0
        ? `${name} (${FLAME_STAGES[stage]})`
        : `${FLAME_NAMES[Math.floor(stage)]}>${FLAME_NAMES[Math.min(3, Math.floor(stage) + 1)]} (blend)`;
    this.info.visible = true;
    this.info.position.set(left, meterY);
    this.info.set(label, 15, hex('#8a8a8a'), 0);
    const p = flameProfile(stage);
    this.hud.visible = true;
    this.hud.position.set(W / 2, H * 0.9);
    this.hud.set(
      `cool ${p.cool.toFixed(3)} · core ${p.core.toFixed(2)} · embers ${p.embers.toFixed(0)} · drift ${p.drift.toFixed(2)} · speed ${p.speed.toFixed(2)} · flicker ${p.flicker.toFixed(2)} · blur ${p.blur.toFixed(1)} · alpha ${p.alpha.toFixed(2)}`,
      13,
      hex('#6a6a6a'),
      0.5,
    );
    return [lastX, lastY, size];
  }
}
