import { Container, Graphics } from 'pixi.js';
import { clamp } from '../../../core/rng';
import { T, hex } from '../../../tuning';
import { GlyphPool, mixColor, type GlyphAtlas } from '../../glyphs';
import type { GlyphState, TypingView } from '../../typingView';

export interface CatchUpInfo {
  magnitude: number;
  caretX: number;
  caretY: number;
  ghostX: number;
  ghostY: number;
  /** Stream indices of the letters you typed while behind. */
  debtTyped: Set<number>;
  /** Their screen glyphs at the moment of catching up. */
  debtGlyphs: GlyphState[];
  fontSize: number;
}

/** A catch-up effect preset. Switchable live from the panel. */
export interface CatchupEffect {
  readonly root: Container;
  onCatchUp(info: CatchUpInfo): void;
  /** Edit glyphs / caret / ghost for this frame. */
  decorate(view: TypingView, dtMs: number): void;
}

const easeOut = (t: number) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
const easeOutBack = (t: number) => {
  const c1 = 1.70158, c3 = c1 + 1;
  const x = clamp(t, 0, 1) - 1;
  return 1 + c3 * x * x * x + c1 * x * x;
};

/** Ghost box and caret flash green with one thin ring; the letters you clawed back flash green, then cool to white. */
export class FlashEffect implements CatchupEffect {
  readonly root = new Container();
  private readonly ring = new Graphics();
  private t = 1;
  private info: CatchUpInfo | null = null;

  constructor() {
    this.root.addChild(this.ring);
  }

  onCatchUp(info: CatchUpInfo) {
    this.info = { ...info, debtTyped: new Set(info.debtTyped) };
    this.t = 0;
  }

  decorate(view: TypingView, dtMs: number) {
    this.ring.clear();
    if (!this.info || this.t >= 1) return;
    this.t = Math.min(1, this.t + dtMs / Math.max(1, T.catchup.flashMs));
    const c = T.catchup;
    const col = hex(c.colFlash);
    const fade = 1 - easeOut(this.t);
    const mag = clamp(this.info.magnitude, 0, 4);
    for (const g of view.glyphs) {
      if (this.info.debtTyped.has(g.stream)) g.color = mixColor(g.color, col, fade);
    }
    view.caretTint = mixColor(0xffffff, col, fade);
    view.ghostTint = mixColor(hex(T.ghost.colBox), col, fade);
    const r = (c.ringBase + c.ringPerSec * mag) * easeOut(this.t);
    this.ring
      .circle(view.caretX, view.caretY, r)
      .stroke({ width: Math.max(1, 2.5 * fade + 0.5), color: col, alpha: fade * 0.9 });
  }
}

/** The red backward smear snaps forward past the ghost with an eased whip; the ghost box boings. */
export class SnapEffect implements CatchupEffect {
  readonly root = new Container();
  private readonly pool: GlyphPool;
  private t = 1;
  private info: CatchUpInfo | null = null;

  constructor(atlas: GlyphAtlas) {
    this.pool = new GlyphPool(atlas);
    this.root.addChild(this.pool.root);
    this.root.blendMode = 'add';
  }

  onCatchUp(info: CatchUpInfo) {
    this.info = { ...info, debtGlyphs: info.debtGlyphs.map((g) => ({ ...g })) };
    this.t = 0;
  }

  decorate(view: TypingView, dtMs: number) {
    this.pool.begin();
    if (this.info && this.t < 1) {
      this.t = Math.min(1, this.t + dtMs / Math.max(1, T.catchup.snapMs));
      const c = T.catchup;
      const mag = clamp(this.info.magnitude, 0.5, 3);
      const red = hex(T.behind.colDebt);
      const p = easeOutBack(this.t);
      const fade = 1 - this.t;
      const dist = c.snapDist * this.info.fontSize * (0.6 + 0.4 * mag);
      for (const g of this.info.debtGlyphs) {
        for (let j = 0; j < 3; j++) {
          const lag = j * 0.12;
          const pp = Math.max(0, p - lag);
          const s = this.pool.get(g.ch, g.x + dist * pp, g.y, this.info.fontSize, mixColor(red, 0xffffff, this.t), fade * (0.55 - j * 0.15));
          s.scale.x *= 1 + 1.4 * fade * (1 - j * 0.3);
        }
      }
      // ghost boing
      view.ghostScaleX = 1 + 0.8 * Math.sin(this.t * Math.PI * 2.5) * fade;
    }
    this.pool.end();
  }
}
