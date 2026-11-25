import { Container, Graphics } from 'pixi.js';
import { clamp } from '../../../core/rng';
import { T, hex } from '../../../tuning';
import { mixColor } from '../../glyphs';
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
