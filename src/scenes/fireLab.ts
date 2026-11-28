import { Container } from 'pixi.js';
import type { Game, KeyInput, Scene } from '../game';
import { BlockParticles } from '../render/fx/particles';
import { FLAME_NAMES, FLAME_STAGES, flameProfile } from '../render/fx/pixelFire';
import { GlyphPool, GlyphText, mixColor } from '../render/glyphs';
import { HeatMeterView } from '../render/heatMeter';
import { T, hex } from '../tuning';

const SAMPLE = ['the sun also rises over the', 'river and the old man sat', 'and watched the fire burn'];

/** Raw meter heat where a (fractional) flame stage burns in a run: stage = (log heat − 2) × 1.5. */
export function rawForStage(stage: number): number {
  return Math.pow(2, 2 + stage / 1.5) - 1;
}

/**
 * Debug screen for tuning the fire without having to type ahead of the ghost. Each flame stage (ember,
 * flame, violet, jet) has its own settings in the panel's "fire lab" folder; pick the stage with 1–4 (or
 * the slider), and the thermometer shows where on the meter that stage burns in a run. Space douses,
 * Esc goes back to the title.
 */
export class FireLabScene implements Scene {
  readonly root = new Container();
  private readonly pool: GlyphPool;
  private readonly halo: GlyphPool;
  private readonly hud: GlyphText;
  private readonly info: GlyphText;
  private readonly hud2: GlyphText;
  private readonly meter = new HeatMeterView();
  private readonly drips = new BlockParticles(400, 'normal');
  private time = 0;
  private outT = 0;

  constructor(private readonly game: Game) {
    this.pool = new GlyphPool(game.glyphs);
    this.halo = new GlyphPool(game.glyphs);
    this.hud = new GlyphText(game.glyphs);
    this.info = new GlyphText(game.glyphs);
    this.hud2 = new GlyphText(game.glyphs);
    this.root.addChild(this.halo.root, this.pool.root, this.drips.root, this.hud, this.hud2, this.info, this.meter.root);
  }

  enter() {
    this.time = 0;
    this.outT = 0;
    this.game.fire.clear();
    this.meter.reset();
  }

  exit() {
    this.game.synth.fireRoar(0, 0);
    this.drips.clear();
  }

  key(k: KeyInput) {
    if (k.kind === 'escape') this.game.goto('title');
    if (k.kind === 'space') this.douse();
    if (k.kind === 'char' && k.ch && k.ch >= '1' && k.ch <= '4') {
      T.lab.labTier = Number(k.ch) - 1;
      T.lab.labCycle = false;
      this.game.refreshPanel();
    }
  }

  /** Put it out (also bound to the panel's douse button). */
  douse() {
    this.game.fire.douse();
    this.game.synth.whoosh();
    this.outT = T.fire.wetSec;
  }

  update(dtMs: number) {
    const dt = dtMs / 1000;
    this.time += dt;
    const { W, H } = this.game;
    const d = T.lab;
    const f = T.fire;
    const fire = this.game.fire;
    const size = Math.min(T.text.fontSize * 1.2, W / 32);
    const adv = this.game.glyphs.adv * size;
    const rowH = size * 1.7;
    const stage = d.labCycle ? (this.time * 0.35) % 3.999 : Math.max(0, Math.min(3, d.labTier));
    this.outT = Math.max(0, this.outT - dt);
    const out = this.outT > 0 ? this.outT / Math.max(0.05, f.wetSec) : 0;
    const level = d.labLevel * (1 - out);
    const core = flameProfile(stage).core;
    if (level > 0) {
      fire.intensity = Math.max(fire.intensity, level);
      fire.tier = Math.max(fire.tier, stage);
    }
    this.game.synth.fireRoar(d.labSound ? level : 0, fire.tierShown);
    if (d.labSound && level > 0) this.game.synth.crackle(level, dt);

    const light = hex(f.letterTint);
    const white = hex(T.text.colTyped);
    this.pool.begin();
    this.halo.begin();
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
          fire.seedGlyph(this.game.glyphs, ch, x, y, size, level * core);
        }
        this.pool.get(ch, x, y, size, mixColor(white, light, level), 1);
      });
    });
    this.pool.end();
    this.halo.end();

    // recovering: cold drips off the end of the text, like the caret in a run
    if (out > 0 && Math.random() < f.dripRate * out * dt) {
      this.drips.spawn({
        x: lastX, y: lastY + size * 0.55, vx: (Math.random() - 0.5) * 12, vy: 20 + Math.random() * 40,
        life: 0.6, size: 3 + Math.random() * 2.5, color: 0x8fd0ff, colorEnd: 0x2a5a90, gravity: 900,
        round: true, stretch: 0.8, holdAlpha: 0.6,
      });
    }
    this.drips.update(dt);

    // where this stage burns on the meter in a run
    this.meter.root.visible = true;
    const meterY = H * 0.45 + rowH * 2.4; // below the text: flames only rise
    this.meter.update(dtMs, rawForStage(stage), out > 0, right - T.meter.width, meterY);

    const name = FLAME_NAMES[Math.min(3, Math.round(stage))];
    const shown = FLAME_NAMES[Math.min(3, Math.floor(fire.tierShown + 0.5))];
    this.info.position.set(left, meterY);
    const label = stage % 1 === 0 ? `${name} (${FLAME_STAGES[stage]})` : `${FLAME_NAMES[Math.floor(stage)]}>${FLAME_NAMES[Math.min(3, Math.floor(stage) + 1)]} (blend)`;
    this.info.set(label, 15, hex('#8a8a8a'), 0);
    const p = flameProfile(stage);
    this.hud.position.set(W / 2, H * 0.82);
    this.hud.set(
      `cool ${p.cool.toFixed(3)} · core ${p.core.toFixed(2)} · embers ${p.embers.toFixed(0)} · drift ${p.drift.toFixed(2)} · speed ${p.speed.toFixed(2)} · flicker ${p.flicker.toFixed(2)} · blur ${p.blur.toFixed(1)} · alpha ${p.alpha.toFixed(2)}`,
      13,
      hex('#6a6a6a'),
      0.5,
    );
    this.hud2.position.set(W / 2, H * 0.82 + 22);
    this.hud2.set(
      `showing ${shown} · level ${level.toFixed(2)}${out > 0 ? ' · recovering' : ''} · 1-4 picks a stage · space douses · esc leaves`,
      13,
      hex('#5a5a5a'),
      0.5,
    );
  }
}
