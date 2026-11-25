import { Container, Sprite, Texture } from 'pixi.js';

export interface BlockSpawn {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number; // seconds
  size: number;
  color: number;
  gravity?: number;
  /** Chance per frame to blink off (embers). */
  flicker?: number;
  /** Snap drawn position to a grid of this many px (keeps the chunky block look). */
  snap?: number;
  /** Color at end of life (fades toward it). */
  colorEnd?: number;
  drag?: number;
  /** Round droplet instead of a square block. */
  round?: boolean;
  /** Stretch along the direction of travel (droplet streaks). */
  stretch?: number;
}

let circleTex: Texture | null = null;
function circleTexture(): Texture {
  if (circleTex) return circleTex;
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(16, 16, 15, 0, Math.PI * 2);
  ctx.fill();
  circleTex = Texture.from(c);
  return circleTex;
}

interface P extends Required<BlockSpawn> {
  age: number;
  sprite: Sprite;
  alive: boolean;
}

/** Pooled square-block particles, additive. Used for embers, sparks and puffs. */
export class BlockParticles {
  readonly root = new Container();
  private readonly ps: P[] = [];
  private free: P[] = [];

  constructor(private readonly max = 1500) {
    this.root.blendMode = 'add';
  }

  get count() {
    return this.ps.length - this.free.length;
  }

  spawn(s: BlockSpawn) {
    let p = this.free.pop();
    if (!p) {
      if (this.ps.length >= this.max) return;
      const sprite = new Sprite(Texture.WHITE);
      sprite.anchor.set(0.5);
      this.root.addChild(sprite);
      p = { ...(s as Required<BlockSpawn>), age: 0, sprite, alive: true };
      this.ps.push(p);
    }
    Object.assign(p, { gravity: 0, flicker: 0, snap: 0, colorEnd: s.color, drag: 0, round: false, stretch: 0 }, s);
    p.sprite.texture = p.round ? circleTexture() : Texture.WHITE;
    p.age = 0;
    p.alive = true;
    p.sprite.visible = true;
  }

  update(dt: number) {
    for (const p of this.ps) {
      if (!p.alive) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.alive = false;
        p.sprite.visible = false;
        this.free.push(p);
        continue;
      }
      p.vy += p.gravity * dt;
      if (p.drag) {
        const k = Math.exp(-p.drag * dt);
        p.vx *= k;
        p.vy *= k;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const t = p.age / p.life;
      const sp = p.sprite;
      const x = p.snap ? Math.round(p.x / p.snap) * p.snap : p.x;
      const y = p.snap ? Math.round(p.y / p.snap) * p.snap : p.y;
      sp.position.set(x, y);
      if (p.stretch) {
        const v = Math.hypot(p.vx, p.vy);
        sp.rotation = Math.atan2(p.vy, p.vx);
        sp.width = p.size * (1 + (p.stretch * v) / 600);
        sp.height = p.size;
      } else {
        sp.rotation = 0;
        sp.width = sp.height = p.size;
      }
      sp.tint = p.colorEnd === p.color ? p.color : mix(p.color, p.colorEnd, t);
      sp.alpha = (1 - t) * (p.flicker && Math.random() < p.flicker ? 0 : 1);
    }
  }

  clear() {
    for (const p of this.ps) {
      if (p.alive) {
        p.alive = false;
        p.sprite.visible = false;
        this.free.push(p);
      }
    }
  }
}

function mix(a: number, b: number, t: number) {
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  return (Math.round(ar + (br - ar) * t) << 16) | (Math.round(ag + (bg - ag) * t) << 8) | Math.round(ab + (bb - ab) * t);
}
