import { Container, Sprite, Texture } from 'pixi.js';
import { T } from '../../tuning';
import { BlockParticles } from '../fx/particles';

/** Tapered vertical flare texture: white, bright at the base, fading to the tip. */
function flareTexture(): Texture {
  const w = 64, h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, h, 0, 0);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.75)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(0, h);
  ctx.lineTo(w / 2 - 2, 0);
  ctx.lineTo(w / 2 + 2, 0);
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fill();
  return Texture.from(c);
}

interface Flare {
  sprite: Sprite;
  t: number;
  life: number;
  h: number;
  w: number;
  alive: boolean;
}

/** Smash-style blast-zone splash where letters leave the bottom of the screen: a flare plus block sparks. */
export class Splashes {
  readonly root = new Container();
  readonly sparks = new BlockParticles(1200);
  private readonly flares: Flare[] = [];
  private readonly tex = flareTexture();

  constructor() {
    const flareLayer = new Container();
    flareLayer.blendMode = 'add';
    this.root.addChild(flareLayer, this.sparks.root);
    this.flareLayer = flareLayer;
  }
  private readonly flareLayer: Container;

  /** scale: 1..splashMaxScale (from heat); dull: imperfect word -> small grey puff. */
  splash(x: number, bottom: number, color: number, scale: number, dull: boolean) {
    const t = T.tally;
    if (!dull) {
      let f = this.flares.find((q) => !q.alive);
      if (!f) {
        const sprite = new Sprite(this.tex);
        sprite.anchor.set(0.5, 1);
        this.flareLayer.addChild(sprite);
        f = { sprite, t: 0, life: 0, h: 0, w: 0, alive: false };
        this.flares.push(f);
      }
      f.alive = true;
      f.t = 0;
      f.life = t.flareMs / 1000;
      f.h = t.flareHeight * bottom * scale * (0.7 + Math.random() * 0.6);
      f.w = t.flareWidth * (0.6 + 0.4 * scale);
      f.sprite.visible = true;
      f.sprite.tint = color;
      f.sprite.position.set(x, bottom);
    }
    const n = dull ? 3 : Math.round(t.sparks * scale);
    for (let i = 0; i < n; i++) {
      this.sparks.spawn({
        x: x + (Math.random() - 0.5) * 10,
        y: bottom - 2,
        vx: (Math.random() - 0.5) * (dull ? 120 : 420) * scale,
        vy: -(dull ? 150 : 350 + Math.random() * 500) * Math.sqrt(scale),
        life: dull ? 0.35 : 0.45 + Math.random() * 0.4,
        size: dull ? 4 : Math.random() < 0.3 ? 8 : 5,
        color: dull ? 0x5a5a5a : color,
        colorEnd: dull ? 0x202020 : 0x401008,
        gravity: 1400,
        snap: 4,
        flicker: dull ? 0 : 0.08,
      });
    }
  }

  update(dt: number) {
    for (const f of this.flares) {
      if (!f.alive) continue;
      f.t += dt;
      const k = f.t / f.life;
      if (k >= 1) {
        f.alive = false;
        f.sprite.visible = false;
        continue;
      }
      const rise = 1 - Math.pow(1 - Math.min(1, k * 2.5), 3);
      f.sprite.height = f.h * rise;
      f.sprite.width = f.w * (1 - k * 0.7);
      f.sprite.alpha = 1 - k * k;
    }
    this.sparks.update(dt);
  }

  clear() {
    for (const f of this.flares) {
      f.alive = false;
      f.sprite.visible = false;
    }
    this.sparks.clear();
  }
}
