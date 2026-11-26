import { Container } from 'pixi.js';
import { clamp } from '../../core/rng';
import { T } from '../../tuning';
import type { PixelFire } from '../fx/pixelFire';
import { Juice } from '../juice';
import { GlyphPool, hsl, mixColor, type GlyphAtlas } from '../glyphs';

export interface CounterOpts {
  fontSize: number;
  color: number;
  decimals: number;
  prefix?: string;
  minDigits?: number;
}

/**
 * Slot-machine counter: every digit is its own reel rolling vertically (odometer-style carries),
 * driven by an underdamped spring so big jumps spin fast and overshoot. As heat rises it grows,
 * shakes, shifts color, smears, and finally catches fire (fed into the shared block fire).
 */
export class ReelCounter extends Container {
  target = 0;
  value = 0;
  private vel = 0;
  heat = 0;
  private punchV = 0;
  readonly juice = new Juice();
  private readonly pool: GlyphPool;
  /** Base position (shake is applied on top). */
  bx = 0;
  by = 0;
  colorOverride: number | null = null;
  opacity = 1;

  constructor(
    private readonly atlas: GlyphAtlas,
    public opts: CounterOpts,
  ) {
    super();
    this.pool = new GlyphPool(atlas);
    this.addChild(this.pool.root);
  }

  punch(amount = T.counter.punch) {
    this.punchV = Math.max(this.punchV, amount);
    this.juice.up(Math.min(1, amount * 1.6));
  }

  snapTo(v: number) {
    this.target = this.value = v;
    this.vel = 0;
  }

  update(dt: number, fire: PixelFire | null, time: number) {
    const c = T.counter;
    // spring
    const a = c.spring * (this.target - this.value) - c.damping * this.vel;
    this.vel += a * dt;
    this.value += this.vel * dt;
    if (Math.abs(this.target - this.value) < 1e-3 && Math.abs(this.vel) < 1e-3) {
      this.value = this.target;
      this.vel = 0;
    }
    this.punchV *= Math.exp(-dt * 9);
    this.juice.update(dt);

    const heat = clamp(this.heat, 0, 1);
    const s = (1 + heat * c.growMax + this.punchV) * this.juice.scale;
    this.scale.set(s);
    this.rotation = this.juice.rotation;
    const shake = heat * heat * c.shakeMax;
    this.position.set(this.bx + (Math.random() - 0.5) * 2 * shake, this.by + (Math.random() - 0.5) * 2 * shake);

    // color: base -> gold -> hot orange -> rainbow
    let col = this.colorOverride ?? this.opts.color;
    if (heat > 0) {
      col = mixColor(col, 0xffd25a, clamp(heat / 0.55, 0, 1));
      col = mixColor(col, 0xff6a2a, clamp((heat - 0.55) / 0.3, 0, 1));
      if (heat > 0.85) col = mixColor(col, hsl(time * 360, 0.9, 0.65), (heat - 0.85) / 0.15);
    }

    this.draw(col, heat, fire, s);
  }

  private draw(col: number, heat: number, fire: PixelFire | null, s: number) {
    const o = this.opts;
    const f = o.fontSize;
    const adv = this.atlas.adv * f;
    const h = f * 1.05;
    const scaleK = Math.pow(10, o.decimals);
    const v = Math.max(0, this.value) * scaleK;
    const tgt = Math.max(0, this.target) * scaleK;
    const sig = Math.max(1, Math.floor(Math.max(v, tgt) + 0.5).toString().length);
    const n = Math.max(sig, o.minDigits ?? 1, o.decimals + 1);
    const prefix = o.prefix ?? '';
    const chars = prefix.length + n + (o.decimals > 0 ? 1 : 0);
    let x = (-chars * adv) / 2 + adv / 2;
    const burn = heat > T.counter.burnFrom ? (heat - T.counter.burnFrom) / (1 - T.counter.burnFrom) : 0;
    const alpha = this.opacity * (1 - burn * 0.3);
    const speed = Math.abs(this.vel) * scaleK;

    this.pool.begin();
    const put = (ch: string, lx: number, ly: number, a: number, stretch: number) => {
      if (a <= 0.01) return;
      const sp = this.pool.get(ch, lx, ly, f, col, a * alpha);
      if (stretch !== 1) sp.scale.y *= stretch;
      if (burn > 0 && fire) fire.seedGlyph(this.atlas, ch, this.position.x + lx * s, this.position.y + ly * s, Math.round((f * s) / 8) * 8, burn * 0.9);
    };
    for (const ch of prefix) {
      put(ch, x, 0, 1, 1);
      x += adv;
    }
    const floorV = Math.floor(v);
    for (let i = n - 1; i >= 0; i--) {
      const p = Math.pow(10, i);
      const q = Math.floor(v / p);
      const dig = q % 10;
      const roll = i === 0 ? v - floorV : clamp((v % p) - (p - 1), 0, 1);
      const blank = q === 0 && i > o.decimals;
      const nextBlank = q + 1 === 0;
      const blur = clamp(speed / p / 25, 0, 1);
      const stretch = 1 + blur * 0.8;
      const ba = 1 - blur * 0.35;
      if (!blank) put(String(dig), x, -roll * h, (1 - roll) * ba, stretch);
      if (roll > 0.001 && !nextBlank) put(String((dig + 1) % 10), x, (1 - roll) * h, roll * ba, stretch);
      x += adv;
      if (i === o.decimals && o.decimals > 0) {
        put('.', x, 0, 1, 1);
        x += adv;
      }
    }
    this.pool.end();
  }
}
