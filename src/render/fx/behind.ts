import { BlurFilter, Container } from 'pixi.js';
import { T, hex } from '../../tuning';
import { GlyphPool, mixColor, type GlyphAtlas } from '../glyphs';
import type { GlyphState } from '../typingView';

/**
 * Falling behind: the "debt zone" is the text between your caret and the ghost — characters the ghost
 * has already passed. It tints red and gets a soft red blur; when it gets serious, faded copies of each
 * debt letter stretch back toward your caret, like the text is being dragged back to you.
 */
export class BehindFx {
  readonly root = new Container();
  private readonly pool: GlyphPool;
  private readonly blur = new BlurFilter({ strength: 4, quality: 2 });

  constructor(private readonly atlas: GlyphAtlas) {
    this.pool = new GlyphPool(atlas);
    this.root.addChild(this.pool.root);
    this.root.filters = [this.blur];
  }

  /** Edits glyph colors in the debt zone and draws glow/smear copies. Returns debt-zone glyphs. */
  apply(glyphs: GlyphState[], playerStream: number, ghostPos: number | null, behind: number, fontSize: number): GlyphState[] {
    const b = T.behind;
    const debt: GlyphState[] = [];
    this.pool.begin();
    if (ghostPos !== null && behind > 0.002 && ghostPos > playerStream) {
      const col = hex(b.colDebt);
      const span = Math.max(1, ghostPos - playerStream);
      const smear = behind > b.smearFrom ? (behind - b.smearFrom) / (1 - b.smearFrom) : 0;
      for (const g of glyphs) {
        if (g.stream < playerStream || g.stream >= ghostPos || g.typed) continue;
        debt.push(g);
        // oldest debt (nearest your caret) is reddest
        const age = 1 - (g.stream - playerStream) / span;
        const k = behind * (0.45 + 0.55 * age);
        g.color = mixColor(g.color, col, k * b.tint);
        if (b.glow > 0) {
          this.pool.get(g.ch, g.x, g.y, fontSize * 1.08, col, g.alpha * b.glow * k);
        }
        for (let j = 1; j <= b.smearCopies && smear > 0; j++) {
          const t = j / b.smearCopies;
          const s = this.pool.get(g.ch, g.x - smear * b.smearDist * fontSize * t, g.y, fontSize, col, g.alpha * b.smearAlpha * smear * (1 - t * 0.7));
          s.scale.x *= 1 + 0.35 * smear * t;
        }
      }
    }
    this.pool.end();
    this.root.visible = debt.length > 0;
    this.blur.strength = 1 + b.blur * behind;
    return debt;
  }
}
