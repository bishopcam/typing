import { BlurFilter, Container, Graphics } from 'pixi.js';
import { clamp } from '../../core/rng';
import { T, hex } from '../../tuning';
import { GlyphPool, mixColor, type GlyphAtlas } from '../glyphs';
import type { GlyphState, TypingView } from '../typingView';

/**
 * Falling behind. The "debt zone" is the text between your caret and the ghost — characters the ghost
 * has already passed. It tints red with a soft blur; faded copies stretch back toward your caret like a
 * rubber band. Near the leash limit the band goes taut: the debt letters shake, everything else dims,
 * a thin red tether between you and the ghost vibrates. Past the limit it snaps (LeashSnap) and the
 * round ends early.
 */
export class BehindFx {
  readonly root = new Container();
  private readonly glow = new Container();
  private readonly pool: GlyphPool;
  private readonly blur = new BlurFilter({ strength: 4, quality: 2 });
  private readonly tether = new Graphics();
  private readonly coneBlur = new BlurFilter({ strength: 6, quality: 3 });
  private time = 0;

  constructor(private readonly atlas: GlyphAtlas) {
    this.pool = new GlyphPool(atlas);
    this.glow.addChild(this.pool.root);
    this.glow.filters = [this.blur];
    this.tether.filters = [this.coneBlur];
    this.tether.blendMode = 'add';
    this.root.addChild(this.tether, this.glow);
  }

  /** Edits glyphs in place and draws glow/smear/tether. Returns the debt-zone glyphs. */
  apply(view: TypingView, playerStream: number, ghostPos: number | null, behind: number, strain: number, dtMs: number): GlyphState[] {
    this.time += dtMs / 1000;
    const b = T.behind;
    const L = T.leash;
    const f = view.fontSize;
    const debt: GlyphState[] = [];
    const red = hex(b.colDebt);
    this.pool.begin();
    this.tether.clear();
    if (ghostPos !== null && (behind > 0.002 || strain > 0) && ghostPos > playerStream) {
      const span = Math.max(1, ghostPos - playerStream);
      const smearBase = behind > b.smearFrom ? (behind - b.smearFrom) / (1 - b.smearFrom) : 0;
      const smear = Math.max(smearBase, strain);
      const shake = L.jitter * strain * strain;
      for (const g of view.glyphs) {
        if (g.stream < playerStream || g.stream >= ghostPos || g.typed) {
          if (strain > 0) g.alpha *= 1 - L.dimOthers * strain;
          continue;
        }
        debt.push(g);
        const age = 1 - (g.stream - playerStream) / span; // oldest debt (nearest your caret) is reddest
        const k = Math.max(behind * (0.45 + 0.55 * age), strain);
        g.color = mixColor(g.color, red, k * b.tint);
        if (shake > 0) {
          g.x += (Math.random() - 0.5) * 2 * shake;
          g.y += (Math.random() - 0.5) * 2 * shake;
        }
        if (b.glow > 0) this.pool.get(g.ch, g.x, g.y, f * 1.08, red, g.alpha * b.glow * k);
        for (let j = 1; j <= b.smearCopies && smear > 0; j++) {
          const t = j / b.smearCopies;
          const s = this.pool.get(g.ch, g.x - smear * b.smearDist * f * t * (1 + strain), g.y, f, red, g.alpha * b.smearAlpha * smear * (1 - t * 0.7));
          s.scale.x *= 1 + 0.35 * smear * t + 0.5 * strain * t;
        }
      }
      if (strain > 0.01 && view.ghostVisible) this.drawTether(view, strain);
      view.ghostTint = mixColor(hex(T.ghost.colBox), red, strain);
      view.ghostOffsetX = 0; // the ghost box stays steady (shaking it was distracting)
      view.timerTint = mixColor(hex(T.text.colTimer), red, strain);
    } else {
      view.ghostOffsetX = 0;
      view.timerTint = null;
    }
    this.pool.end();
    this.glow.visible = debt.length > 0;
    this.blur.strength = 1 + b.blur * Math.max(behind, strain);
    return debt;
  }

  /**
   * The taut band: two blurred red cones, one above and one below the text, with their tips at your caret
   * opening out toward the ghost. They grow and flicker hard as you approach the leash limit.
   */
  private drawTether(view: TypingView, strain: number) {
    const L = T.leash;
    const f = view.fontSize;
    const peak = Math.pow(strain, L.conePeak); // stays modest, then spikes near the limit
    const flick = 1 + 0.18 * peak * Math.sin(this.time * 38) + 0.1 * peak * Math.sin(this.time * 91);
    const h = view.rowH * (0.1 + L.coneHeight * peak) * flick;
    const col = hex(L.colTether);
    const alpha = L.tetherAlpha * clamp(0.25 + peak, 0, 1);
    const edge = f * 0.62;
    const cone = (x1: number, x2: number, y: number, tipAtStart: boolean) => {
      for (const dir of [-1, 1]) {
        const base = y + dir * edge;
        const n = Math.max(3, Math.round(Math.abs(x2 - x1) / 8));
        const pts: number[] = [x1, base];
        for (let i = 0; i <= n; i++) {
          const t = i / n;
          const open = tipAtStart ? t : 1 - t;
          const wob = Math.sin(this.time * 47 + t * 11 + dir) * peak * f * 0.12;
          pts.push(x1 + (x2 - x1) * t, base + dir * (h * Math.pow(open, 1.25) + wob));
        }
        pts.push(x2, base);
        // a soft outer layer and a denser core
        this.tether.poly(pts).fill({ color: col, alpha: alpha * 0.55 });
        const core: number[] = [x1, base];
        for (let i = 0; i <= n; i++) {
          const t = i / n;
          const open = tipAtStart ? t : 1 - t;
          core.push(x1 + (x2 - x1) * t, base + dir * h * 0.45 * Math.pow(open, 1.25));
        }
        core.push(x2, base);
        this.tether.poly(core).fill({ color: col, alpha });
      }
    };
    const cx = view.caretX;
    const cy = view.caretY;
    const gx = view.ghostX;
    const gy = view.ghostY;
    if (Math.abs(cy - gy) < view.rowH * 0.5) cone(cx, gx, cy, true);
    else {
      cone(cx, view.x0 + view.cols * view.adv, cy, true);
      cone(view.x0, gx, gy, true);
    }
    this.coneBlur.strength = 4 + 10 * peak;
  }
}

interface Flung {
  ch: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  va: number;
}

/** The band snaps: the debt letters whip back at you and fall away, the tether recoils, the screen jolts. */
export class LeashSnap {
  readonly root = new Container();
  private readonly pool: GlyphPool;
  private readonly g = new Graphics();
  private flung: Flung[] = [];
  private t = 0;
  active = false;
  private cx = 0;
  private cy = 0;
  private gx = 0;
  private gy = 0;
  private fontSize = 32;
  shakeX = 0;
  shakeY = 0;

  constructor(atlas: GlyphAtlas) {
    this.pool = new GlyphPool(atlas);
    this.root.addChild(this.g, this.pool.root);
  }

  start(view: TypingView, debt: GlyphState[]) {
    this.active = true;
    this.t = 0;
    this.cx = view.caretX;
    this.cy = view.caretY;
    this.gx = view.ghostX;
    this.gy = view.ghostY;
    this.fontSize = view.fontSize;
    this.flung = debt.map((d) => ({
      ch: d.ch,
      x: d.x,
      y: d.y,
      vx: -(250 + Math.random() * 550),
      vy: -(120 + Math.random() * 320),
      rot: 0,
      va: (Math.random() - 0.5) * 18,
    }));
  }

  /** Returns 0..1 progress. */
  update(dtMs: number): number {
    const dt = dtMs / 1000;
    this.t += dtMs;
    const k = clamp(this.t / Math.max(1, T.leash.snapMs), 0, 1);
    const red = hex(T.leash.colTether);
    this.pool.begin();
    for (const p of this.flung) {
      p.vy += 1600 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.va * dt;
      const s = this.pool.get(p.ch, p.x, p.y, this.fontSize, mixColor(red, 0x401010, k), 1 - k);
      s.rotation = p.rot;
    }
    this.pool.end();
    // tether halves recoil toward each end
    this.g.clear();
    const r = Math.min(1, k * 4);
    const mid = (this.cx + this.gx) / 2;
    const yo = this.fontSize * 0.66;
    if (r < 1) {
      this.g.moveTo(this.cx, this.cy + yo).lineTo(mid + (this.cx - mid) * r, this.cy + yo + 6 * r).stroke({ width: 2, color: red, alpha: 1 - r });
      this.g.moveTo(this.gx, this.gy + yo).lineTo(mid + (this.gx - mid) * r, this.gy + yo - 6 * r).stroke({ width: 2, color: red, alpha: 1 - r });
    }
    const jolt = (1 - k) * (1 - k) * 10;
    this.shakeX = (Math.random() - 0.5) * 2 * jolt;
    this.shakeY = (Math.random() - 0.5) * 2 * jolt;
    if (k >= 1) this.active = false;
    return k;
  }

  clear() {
    this.active = false;
    this.flung = [];
    this.pool.begin();
    this.pool.end();
    this.g.clear();
    this.shakeX = this.shakeY = 0;
  }
}
