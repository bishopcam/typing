import { Container } from 'pixi.js';
import { lerp } from '../core/rng';
import type { Game, KeyInput, Scene } from '../game';
import { BlockParticles } from '../render/fx/particles';
import { GlyphPool, GlyphText, mixColor } from '../render/glyphs';
import { T, hex } from '../tuning';

const SAMPLE = ['the sun also rises over the', 'river and the old man sat', 'and watched the fire burn'];
const TIER_NAMES = ['ember', 'flame', 'violet', 'jet'];

/**
 * Debug screen for tuning the fire without having to type ahead of the ghost. Drive it from the tuning
 * panel ("fire lab" folder): level, tier, auto-cycle, sound, douse. Esc goes back to the title.
 */
export class FireLabScene implements Scene {
  readonly root = new Container();
  private readonly pool: GlyphPool;
  private readonly halo: GlyphPool;
  private readonly hud: GlyphText;
  private readonly drips = new BlockParticles(400, 'normal');
  private time = 0;
  private outT = 0;

  constructor(private readonly game: Game) {
    this.pool = new GlyphPool(game.glyphs);
    this.halo = new GlyphPool(game.glyphs);
    this.hud = new GlyphText(game.glyphs);
    this.root.addChild(this.halo.root, this.pool.root, this.drips.root, this.hud);
  }

  enter() {
    this.time = 0;
    this.outT = 0;
    this.game.fire.clear();
  }

  exit() {
    this.game.synth.fireRoar(0, 0);
    this.drips.clear();
  }

  key(k: KeyInput) {
    if (k.kind === 'escape') this.game.goto('title');
    if (k.kind === 'space') this.douse();
  }

  /** Put it out (also bound to the panel's douse button). */
  douse() {
    this.game.fire.douse();
    this.game.synth.whoosh();
    this.outT = T.fire.relightSec;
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
    const tier = d.labCycle ? (this.time * 0.35) % 3.999 : d.labTier;
    this.outT = Math.max(0, this.outT - dt);
    const out = this.outT > 0 ? this.outT / Math.max(0.05, f.relightSec) : 0;
    const level = d.labLevel * (1 - out);
    const core = lerp(f.coreHeat, f.coreHeatMax, level);
    if (level > 0) {
      fire.intensity = Math.max(fire.intensity, level);
      fire.tier = Math.max(fire.tier, tier);
    }
    this.game.synth.fireRoar(d.labSound ? level : 0, fire.tierShown);
    if (d.labSound && level > 0) this.game.synth.crackle(level, dt);

    const light = hex(f.letterTint);
    const white = hex(T.text.colTyped);
    this.pool.begin();
    this.halo.begin();
    let lastX = 0;
    let lastY = 0;
    SAMPLE.forEach((line, r) => {
      const x0 = (W - line.length * adv) / 2;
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

    const name = TIER_NAMES[Math.min(3, Math.floor(fire.tierShown))];
    this.hud.position.set(W / 2, H * 0.85);
    this.hud.set(
      `fire lab · tier ${fire.tierShown.toFixed(2)} ${name} · level ${level.toFixed(2)}${out > 0 ? ' · recovering' : ''} · space douses · esc leaves`,
      13,
      hex('#5a5a5a'),
      0.5,
    );
  }
}
