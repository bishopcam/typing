export interface Body {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  a: number;
  va: number;
  r: number;
  /** Letter index within its word, whether it was typed correctly, and the word it came from. */
  li: number;
  correct: boolean;
  ref: unknown;
  /** Tally clock time at which this letter bursts in mid-air (missed words), if any. */
  popAt?: number;
  /** This letter burned during the run: it keeps burning lightly while it flies. */
  lit?: boolean;
  /** Typed while glowing (tier 1): warm tint in flight. */
  glow?: boolean;
  /** Juice pulse when this letter (or its word) scores. */
  juice?: import('../juice').Juice;
  /** 0..1 escalation level of the word this letter came from. */
  heat: number;
  perfect: boolean;
  wordIndex: number;
  ch: string;
  alive: boolean;
}

export interface PhysicsParams {
  gravity: number; // px/s²
  restitution: number;
  collide: boolean;
  width: number;
  height: number;
}

/**
 * Tiny, approximate letter physics: gravity, circle-circle bumps via a uniform spatial grid, side walls.
 * Letters that fall off the bottom are returned as exits (that's where the splash goes).
 */
export class LetterPhysics {
  bodies: Body[] = [];
  private grid = new Map<number, Body[]>();

  add(b: Body) {
    this.bodies.push(b);
  }

  step(dt: number, p: PhysicsParams): Body[] {
    const exits: Body[] = [];
    for (const b of this.bodies) {
      b.vy += p.gravity * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.a += b.va * dt;
      if (b.x < b.r) {
        b.x = b.r;
        b.vx = Math.abs(b.vx) * p.restitution;
        b.va *= -0.6;
      } else if (b.x > p.width - b.r) {
        b.x = p.width - b.r;
        b.vx = -Math.abs(b.vx) * p.restitution;
        b.va *= -0.6;
      }
      if (b.y > p.height + b.r) {
        b.alive = false;
        exits.push(b);
      }
    }
    if (exits.length) this.bodies = this.bodies.filter((b) => b.alive);
    if (p.collide && this.bodies.length > 1) this.collide(p.restitution);
    return exits;
  }

  private collide(e: number) {
    const grid = this.grid;
    grid.clear();
    let maxR = 0;
    for (const b of this.bodies) maxR = Math.max(maxR, b.r);
    const cs = maxR * 2 || 1;
    const key = (cx: number, cy: number) => (cx + 4096) * 8192 + (cy + 4096);
    for (const b of this.bodies) {
      const k = key(Math.floor(b.x / cs), Math.floor(b.y / cs));
      let cell = grid.get(k);
      if (!cell) grid.set(k, (cell = []));
      cell.push(b);
    }
    for (const a of this.bodies) {
      const cx = Math.floor(a.x / cs);
      const cy = Math.floor(a.y / cs);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const cell = grid.get(key(cx + dx, cy + dy));
          if (!cell) continue;
          for (const b of cell) {
            if (b.id <= a.id) continue;
            const ddx = b.x - a.x;
            const ddy = b.y - a.y;
            const rr = a.r + b.r;
            const d2 = ddx * ddx + ddy * ddy;
            if (d2 >= rr * rr || d2 < 1e-6) continue;
            const d = Math.sqrt(d2);
            const nx = ddx / d;
            const ny = ddy / d;
            const overlap = (rr - d) * 0.5;
            a.x -= nx * overlap;
            a.y -= ny * overlap;
            b.x += nx * overlap;
            b.y += ny * overlap;
            const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
            if (vn < 0) {
              const j = (-(1 + e) * vn) / 2;
              a.vx -= j * nx;
              a.vy -= j * ny;
              b.vx += j * nx;
              b.vy += j * ny;
              // a little spin from glancing hits
              const vt = (b.vx - a.vx) * -ny + (b.vy - a.vy) * nx;
              a.va += vt * 0.01;
              b.va -= vt * 0.01;
            }
          }
        }
      }
    }
  }

  clear() {
    this.bodies = [];
  }
}
