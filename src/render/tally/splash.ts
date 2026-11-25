import { Container, Graphics } from 'pixi.js';
import { T } from '../../tuning';
import { BlockParticles } from '../fx/particles';

interface Ripple {
  x: number;
  y: number;
  t: number;
  life: number;
  w: number;
  color: number;
  alive: boolean;
}

/**
 * Water splash where a letter drops out of the bottom of the screen: a crown of droplets thrown up and
 * outward that fall back, a thin central jet for hot words, and a flat ripple on the waterline.
 */
export class Splashes {
  readonly root = new Container();
  readonly drops = new BlockParticles(1500);
  private readonly ripples: Ripple[] = [];
  private readonly g = new Graphics();

  constructor() {
    this.root.addChild(this.g, this.drops.root);
  }

  /** scale: 1..splashMaxScale (from heat); dull: imperfect word -> small grey plop. */
  splash(x: number, bottom: number, color: number, scale: number, dull: boolean) {
    const t = T.tally;
    const n = dull ? 3 : Math.round(t.droplets * (0.7 + 0.3 * scale));
    const speed = t.splashSpeed * (dull ? 0.45 : Math.sqrt(scale));
    const end = dull ? 0x202020 : color;
    for (let i = 0; i < n; i++) {
      // crown: spread across an upward fan, outer droplets go wider and lower
      const side = i % 2 ? 1 : -1;
      const spread = 0.25 + Math.random() * 0.95; // radians away from vertical
      const ang = -Math.PI / 2 + side * spread;
      const v = speed * (0.55 + Math.random() * 0.45) * (1.1 - spread * 0.35);
      this.drops.spawn({
        x: x + side * Math.random() * 6,
        y: bottom - 2,
        vx: Math.cos(ang) * v,
        vy: Math.sin(ang) * v,
        life: 0.45 + Math.random() * 0.35,
        size: dull ? 3 : 4 + Math.random() * 3.5 * Math.min(1.6, scale),
        color: dull ? 0x5a5a5a : color,
        colorEnd: end,
        gravity: 1500,
        round: true,
        stretch: 1.2,
      });
    }
    if (!dull && scale > 1.25) {
      // central jet
      const jets = 1 + Math.round(scale - 1);
      for (let i = 0; i < jets; i++) {
        this.drops.spawn({
          x: x + (Math.random() - 0.5) * 3,
          y: bottom - 2,
          vx: (Math.random() - 0.5) * 30,
          vy: -speed * (1.25 + Math.random() * 0.35),
          life: 0.6,
          size: 4 + scale,
          color,
          colorEnd: end,
          gravity: 1500,
          round: true,
          stretch: 1.6,
        });
      }
    }
    let r = this.ripples.find((q) => !q.alive);
    if (!r) {
      r = { x, y: bottom, t: 0, life: 0, w: 0, color, alive: false };
      this.ripples.push(r);
    }
    Object.assign(r, { x, y: bottom - 3, t: 0, life: t.rippleMs / 1000, w: (dull ? 14 : 26) * Math.sqrt(scale), color: dull ? 0x4a4a4a : color, alive: true });
  }

  update(dt: number) {
    this.g.clear();
    for (const r of this.ripples) {
      if (!r.alive) continue;
      r.t += dt;
      const k = r.t / r.life;
      if (k >= 1) {
        r.alive = false;
        continue;
      }
      const e = 1 - Math.pow(1 - k, 3);
      this.g.ellipse(r.x, r.y, r.w * (0.3 + e), 2 + 4 * e).stroke({ width: 2, color: r.color, alpha: 1 - k });
    }
    this.drops.update(dt);
  }

  clear() {
    for (const r of this.ripples) r.alive = false;
    this.g.clear();
    this.drops.clear();
  }
}
