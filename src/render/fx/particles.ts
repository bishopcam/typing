import { Particle, ParticleContainer, Rectangle, Texture } from 'pixi.js';
import { T } from '../../tuning';

/**
 * Particle engine. Built on PixiJS v8's ParticleContainer: particles are lightweight structs drawn in one
 * batched draw call (no per-particle display objects), so tens of thousands are cheap. Simulation data
 * lives in flat typed arrays (struct-of-arrays) for the same reason. All particles share one tiny atlas
 * (square + round), so any mix of shapes still batches.
 *
 * Every effect in the game goes through `spawn()`; `T.particles.density` scales spawn counts globally and
 * `T.particles.max` caps each system, both live from the tuning panel.
 */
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
  /** Spin (radians/s) for tumbling shards. */
  spin?: number;
  /** Keep full alpha until this fraction of life, then fade (default 0 = fade the whole life). */
  holdAlpha?: number;
}

const TEX = 16;
let atlas: { square: Texture; round: Texture } | null = null;
function getAtlas() {
  if (atlas) return atlas;
  const c = document.createElement('canvas');
  c.width = TEX * 2;
  c.height = TEX;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, TEX, TEX);
  ctx.beginPath();
  ctx.arc(TEX * 1.5, TEX / 2, TEX / 2 - 0.5, 0, Math.PI * 2);
  ctx.fill();
  const base = Texture.from(c);
  atlas = {
    square: new Texture({ source: base.source, frame: new Rectangle(1, 1, TEX - 2, TEX - 2) }),
    round: new Texture({ source: base.source, frame: new Rectangle(TEX, 0, TEX, TEX) }),
  };
  return atlas;
}

/** Global cap across all systems (live particles), for the debug panel. */
export const particleStats = { live: 0 };

export class BlockParticles {
  readonly root: ParticleContainer;
  /** Current storage size; grows (doubling) on demand up to T.particles.max. */
  private cap: number;
  private n = 0;
  // struct-of-arrays simulation state
  private x: Float32Array;
  private y: Float32Array;
  private vx: Float32Array;
  private vy: Float32Array;
  private age: Float32Array;
  private life: Float32Array;
  private size: Float32Array;
  private grav: Float32Array;
  private drag: Float32Array;
  private flick: Float32Array;
  private snap: Float32Array;
  private stretch: Float32Array;
  private spin: Float32Array;
  private rot: Float32Array;
  private hold: Float32Array;
  private c0: Uint32Array;
  private c1: Uint32Array;
  private readonly parts: Particle[] = [];

  constructor(initial = 512, blend: 'add' | 'normal' = 'add') {
    const max = Math.max(16, initial);
    this.cap = max;
    this.root = new ParticleContainer({
      dynamicProperties: { position: true, rotation: true, color: true, vertex: true, uvs: true },
    });
    this.root.blendMode = blend;
    const f = () => new Float32Array(max);
    this.x = f(); this.y = f(); this.vx = f(); this.vy = f(); this.age = f(); this.life = f(); this.size = f();
    this.grav = f(); this.drag = f(); this.flick = f(); this.snap = f(); this.stretch = f(); this.spin = f(); this.rot = f();
    this.hold = f();
    this.c0 = new Uint32Array(max);
    this.c1 = new Uint32Array(max);
  }

  get count() {
    return this.n;
  }

  private grow() {
    const next = Math.min(Math.max(16, T.particles.max), this.cap * 2);
    if (next <= this.cap) return false;
    const g = <A extends Float32Array | Uint32Array>(a: A): A => {
      const b = new (a.constructor as { new (n: number): A })(next);
      b.set(a);
      return b;
    };
    this.x = g(this.x); this.y = g(this.y); this.vx = g(this.vx); this.vy = g(this.vy); this.age = g(this.age);
    this.life = g(this.life); this.size = g(this.size); this.grav = g(this.grav); this.drag = g(this.drag);
    this.flick = g(this.flick); this.snap = g(this.snap); this.stretch = g(this.stretch); this.spin = g(this.spin);
    this.rot = g(this.rot); this.hold = g(this.hold); this.c0 = g(this.c0); this.c1 = g(this.c1);
    this.cap = next;
    return true;
  }

  spawn(s: BlockSpawn) {
    if (this.n >= Math.max(16, T.particles.max)) return;
    if (this.n >= this.cap && !this.grow()) return;
    // global density knob: thin out spawns (or let them through) probabilistically
    const d = T.particles.density;
    if (d < 1 && Math.random() > d) return;
    const i = this.n++;
    this.x[i] = s.x; this.y[i] = s.y; this.vx[i] = s.vx; this.vy[i] = s.vy;
    this.age[i] = 0; this.life[i] = Math.max(0.01, s.life); this.size[i] = s.size;
    this.grav[i] = s.gravity ?? 0; this.drag[i] = s.drag ?? 0; this.flick[i] = s.flicker ?? 0;
    this.snap[i] = s.snap ?? 0; this.stretch[i] = s.stretch ?? 0; this.spin[i] = s.spin ?? 0; this.rot[i] = 0;
    this.hold[i] = s.holdAlpha ?? 0;
    this.c0[i] = s.color; this.c1[i] = s.colorEnd ?? s.color;
    const a = getAtlas();
    let p = this.parts[i];
    if (!p) {
      p = new Particle({ texture: a.square, anchorX: 0.5, anchorY: 0.5 });
      this.parts[i] = p;
    }
    p.texture = s.round ? a.round : a.square;
    this.root.particleChildren[i] = p;
    this.root.particleChildren.length = this.n;
    this.root.update();
    if (d > 1 && Math.random() < d - 1) this.spawn({ ...s, x: s.x + (Math.random() - 0.5) * 4, vx: s.vx * (0.85 + Math.random() * 0.3), vy: s.vy * (0.85 + Math.random() * 0.3) });
  }

  private kill(i: number) {
    const j = --this.n;
    if (i !== j) {
      // swap the last live particle into slot i (data and display object)
      this.x[i] = this.x[j]; this.y[i] = this.y[j]; this.vx[i] = this.vx[j]; this.vy[i] = this.vy[j];
      this.age[i] = this.age[j]; this.life[i] = this.life[j]; this.size[i] = this.size[j];
      this.grav[i] = this.grav[j]; this.drag[i] = this.drag[j]; this.flick[i] = this.flick[j]; this.snap[i] = this.snap[j];
      this.stretch[i] = this.stretch[j]; this.spin[i] = this.spin[j]; this.rot[i] = this.rot[j]; this.hold[i] = this.hold[j];
      this.c0[i] = this.c0[j]; this.c1[i] = this.c1[j];
      const tmp = this.parts[i];
      this.parts[i] = this.parts[j];
      this.parts[j] = tmp;
      this.root.particleChildren[i] = this.parts[i];
    }
    this.root.particleChildren.length = this.n;
    this.root.update();
  }

  update(dt: number) {
    let i = 0;
    while (i < this.n) {
      const age = (this.age[i] += dt);
      const life = this.life[i];
      if (age >= life) {
        this.kill(i);
        continue;
      }
      this.vy[i] += this.grav[i] * dt;
      if (this.drag[i]) {
        const k = Math.exp(-this.drag[i] * dt);
        this.vx[i] *= k;
        this.vy[i] *= k;
      }
      this.x[i] += this.vx[i] * dt;
      this.y[i] += this.vy[i] * dt;
      this.rot[i] += this.spin[i] * dt;
      const t = age / life;
      const p = this.parts[i];
      const sn = this.snap[i];
      p.x = sn ? Math.round(this.x[i] / sn) * sn : this.x[i];
      p.y = sn ? Math.round(this.y[i] / sn) * sn : this.y[i];
      const sc = this.size[i] / TEX;
      if (this.stretch[i]) {
        const v = Math.hypot(this.vx[i], this.vy[i]);
        p.rotation = Math.atan2(this.vy[i], this.vx[i]);
        p.scaleX = sc * (1 + (this.stretch[i] * v) / 600);
      } else {
        p.rotation = this.rot[i];
        p.scaleX = sc;
      }
      p.scaleY = sc;
      const c0 = this.c0[i];
      const c1 = this.c1[i];
      p.tint = c0 === c1 ? c0 : mix(c0, c1, t);
      const h = this.hold[i];
      const fade = h > 0 ? (t < h ? 1 : 1 - (t - h) / (1 - h)) : 1 - t;
      p.alpha = this.flick[i] && Math.random() < this.flick[i] ? 0 : fade;
      i++;
    }
    particleStats.live += this.n;
  }

  clear() {
    this.n = 0;
    this.root.particleChildren.length = 0;
    this.root.update();
  }
}

function mix(a: number, b: number, t: number) {
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  return (Math.round(ar + (br - ar) * t) << 16) | (Math.round(ag + (bg - ag) * t) << 8) | Math.round(ab + (bb - ab) * t);
}
