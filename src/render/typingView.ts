import { Container, Graphics } from 'pixi.js';
import { clamp, halfLifeK } from '../core/rng';
import { charsPerRow, layoutRows, nextTopRow, type RowLayout } from '../core/typing/rows';
import type { TypingEngine } from '../core/typing/engine';
import { T, hex } from '../tuning';
import { GlyphPool, GlyphText, mixColor, type GlyphAtlas } from './glyphs';

/** One visible character this frame. Effects edit these before they're drawn. */
export interface GlyphState {
  ch: string;
  x: number;
  y: number;
  color: number;
  alpha: number;
  /** Index in the target stream, or -1 for extra letters. */
  stream: number;
  wi: number;
  ci: number;
  typed: boolean;
  /** Extra copies drawn by effects. */
  scaleX: number;
}

const easeOutCubic = (t: number) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);

/**
 * Monkeytype-style text: 3 rows, ~10 words per row. Rows 1-2 don't move; stepping onto row 3 shifts
 * everything up one row (fast ease) and the new row pops in. Typed words fade out a few words back.
 */
export class TypingView {
  readonly root = new Container();
  readonly glyphLayer = new Container();
  private readonly pool: GlyphPool;
  private readonly caret = new Graphics();
  private readonly ghost = new Graphics();
  readonly timer: GlyphText;
  readonly hint: GlyphText;

  glyphs: GlyphState[] = [];
  fontSize = 32;
  adv = 19;
  rowH = 50;
  x0 = 0;
  y0 = 0;
  cols = 50;
  private layout: RowLayout = { wordRow: [], wordCol: [], rowStart: [0] };
  private top = 0;
  private scrollT = 1; // 0..1 progress of the current scroll
  private scrollFrom = 0; // px offset at scroll start
  private popRow = -1;
  private popT = 1;
  private wordAlpha = new Map<number, number>();
  caretX = 0;
  caretY = 0;
  private caretInit = false;
  ghostX = 0;
  ghostY = 0;
  ghostVisible = false;
  private ghostInit = false;
  /** Effects can override these each frame. */
  caretTint = 0xffffff;
  ghostTint = 0xffffff;
  ghostScaleX = 1;
  ghostAlpha = 1;
  caretAlpha = 1;

  constructor(readonly atlas: GlyphAtlas) {
    this.pool = new GlyphPool(atlas);
    this.glyphLayer.addChild(this.pool.root);
    this.timer = new GlyphText(atlas);
    this.hint = new GlyphText(atlas);
    this.root.addChild(this.ghost, this.glyphLayer, this.caret, this.timer, this.hint);
  }

  reset() {
    this.top = 0;
    this.scrollT = 1;
    this.popT = 1;
    this.popRow = -1;
    this.wordAlpha.clear();
    this.caretInit = false;
    this.ghostInit = false;
  }

  /** Screen position (center) of stream char i, or null if not on a visible row. */
  posOfStream(eng: TypingEngine, i: number): { x: number; y: number; row: number } | null {
    const { wi, ci } = eng.locate(i);
    return this.posOf(eng, wi, ci);
  }

  posOf(eng: TypingEngine, wi: number, ci: number): { x: number; y: number; row: number } | null {
    const row = this.layout.wordRow[wi];
    if (row === undefined) return null;
    const w = eng.words[wi];
    const col = this.layout.wordCol[wi] + (ci >= w.target.length ? this.displayLen(eng, wi) : ci);
    return { x: this.x0 + (col + 0.5) * this.adv, y: this.rowY(row), row };
  }

  private displayLen(eng: TypingEngine, wi: number) {
    const w = eng.words[wi];
    return wi <= eng.wi ? Math.max(w.target.length, w.typed.length) : w.target.length;
  }

  private scrollOffset() {
    return this.scrollFrom * (1 - easeOutCubic(this.scrollT));
  }

  rowY(row: number) {
    return this.y0 + (row - this.top) * this.rowH + this.scrollOffset();
  }

  isRowVisible(row: number) {
    return row >= this.top && row <= this.top + 2;
  }

  /** Recompute layout and the glyph list. Effects then edit `glyphs`, then call draw(). */
  build(eng: TypingEngine, dtMs: number, screenW: number, screenH: number, avgWordLen: number) {
    const tx = T.text;
    this.cols = charsPerRow(tx.wordsPerRow, avgWordLen);
    this.fontSize = Math.min(tx.fontSize, (screenW * 0.88) / (this.cols * this.atlas.adv));
    const f = this.fontSize;
    this.adv = this.atlas.adv * f;
    this.rowH = f * tx.rowHeight;
    this.x0 = Math.round((screenW - this.cols * this.adv) / 2);
    this.y0 = Math.round(screenH * tx.yCenter - this.rowH);

    // layout enough words to fill the window
    const n = Math.min(eng.words.length, eng.wi + 90, eng.opts.wordLimit || Infinity);
    const lens: number[] = [];
    for (let i = 0; i < n; i++) lens.push(this.displayLen(eng, i));
    this.layout = layoutRows(lens, this.cols);

    // scroll rule
    const playerRow = this.layout.wordRow[eng.wi] ?? 0;
    const newTop = nextTopRow(playerRow, this.top);
    if (newTop !== this.top) {
      this.scrollFrom = this.scrollOffset() + (newTop - this.top) * this.rowH;
      this.scrollT = 0;
      this.top = newTop;
      this.popRow = newTop + 2;
      this.popT = 0;
    }
    this.scrollT = Math.min(1, this.scrollT + dtMs / Math.max(1, tx.scrollMs));
    this.popT = Math.min(1, this.popT + dtMs / Math.max(1, tx.popInMs));

    // fade trail per word
    const k = halfLifeK(dtMs, tx.fadeEaseMs / 3);
    const colUntyped = hex(tx.colUntyped);
    const colTyped = hex(tx.colTyped);
    const colError = hex(tx.colError);
    const colExtra = hex(tx.colExtra);

    const glyphs: GlyphState[] = [];
    const firstRow = this.top - 1;
    const lastRow = this.top + 2;
    const startWord = this.layout.rowStart[Math.max(0, firstRow)] ?? 0;
    for (let wi = startWord; wi < n; wi++) {
      const row = this.layout.wordRow[wi];
      if (row > lastRow) break;
      if (row < firstRow) continue;
      const w = eng.words[wi];
      const back = eng.wi - wi;
      let target = 1;
      if (back > 0) {
        target = back <= tx.fadeStartWords ? 1 : back >= tx.fadeEndWords ? 0 : 1 - (back - tx.fadeStartWords) / (tx.fadeEndWords - tx.fadeStartWords);
      }
      const prev = this.wordAlpha.get(wi) ?? target;
      const wa = prev + (target - prev) * k;
      this.wordAlpha.set(wi, wa);
      let rowAlpha = 1;
      let yOff = 0;
      if (row === this.popRow && this.popT < 1) {
        rowAlpha = easeOutCubic(this.popT);
        yOff = (1 - easeOutCubic(this.popT)) * this.rowH * 0.35;
      }
      if (row < this.top) rowAlpha *= 1 - easeOutCubic(this.scrollT);
      const y = this.rowY(row) + yOff;
      const len = this.displayLen(eng, wi);
      const col0 = this.layout.wordCol[wi];
      for (let ci = 0; ci < len; ci++) {
        const isExtra = ci >= w.target.length;
        const typedCh = w.typed[ci];
        const done = wi < eng.wi;
        const typed = typedCh !== undefined;
        let ch = isExtra ? typedCh : w.target[ci];
        let color = colUntyped;
        if (isExtra) color = colExtra;
        else if (typed) color = typedCh === w.target[ci] ? colTyped : colError;
        else if (done) color = mixColor(colUntyped, colError, 0.45); // missed letters in a submitted word
        glyphs.push({
          ch,
          x: this.x0 + (col0 + ci + 0.5) * this.adv,
          y,
          color,
          alpha: (wi <= eng.wi ? wa : 1) * rowAlpha,
          stream: isExtra ? -1 : w.offset + ci,
          wi,
          ci,
          typed,
          scaleX: 1,
        });
      }
    }
    this.glyphs = glyphs;
    // drop alpha memory for words far behind
    if (this.wordAlpha.size > 200) for (const key of this.wordAlpha.keys()) if (key < eng.wi - 20) this.wordAlpha.delete(key);
  }

  /** Update caret + ghost targets, then draw everything. */
  draw(eng: TypingEngine, dtMs: number, ghostPos: number | null, timerText: string) {
    const f = this.fontSize;
    // caret at left edge of next char
    const w = eng.current;
    const cp = this.posOf(eng, eng.wi, w.typed.length);
    if (cp) {
      const cx = cp.x - this.adv / 2;
      if (!this.caretInit) {
        this.caretX = cx;
        this.caretY = cp.y;
        this.caretInit = true;
      }
      const k = halfLifeK(dtMs, T.text.caretSmoothMs / 2);
      this.caretX += (cx - this.caretX) * k;
      this.caretY += (cp.y - this.caretY) * k;
    }

    // ghost
    this.ghostVisible = false;
    if (ghostPos !== null) {
      const g = Math.floor(ghostPos);
      const frac = ghostPos - g;
      const a = this.posOfStream(eng, g);
      const b = this.posOfStream(eng, g + 1);
      if (a && this.isRowVisible(a.row)) {
        let gx = a.x;
        if (b && b.row === a.row) gx = a.x + (b.x - a.x) * frac;
        if (!this.ghostInit) {
          this.ghostX = gx;
          this.ghostY = a.y;
          this.ghostInit = true;
        }
        const k = halfLifeK(dtMs, T.ghost.smoothMs / 2);
        if (Math.abs(a.y - this.ghostY) > this.rowH * 0.5) {
          this.ghostX = gx;
          this.ghostY = a.y;
        } else {
          this.ghostX += (gx - this.ghostX) * k;
          this.ghostY += (a.y - this.ghostY) * k;
        }
        this.ghostVisible = true;
      }
    }

    // glyphs
    this.pool.begin();
    for (const gs of this.glyphs) {
      if (gs.ch === ' ' || gs.alpha <= 0.003) continue;
      const s = this.pool.get(gs.ch, gs.x, gs.y, f, gs.color, gs.alpha);
      if (gs.scaleX !== 1) s.scale.x *= gs.scaleX;
    }
    this.pool.end();

    // caret
    const ch = f * 1.15;
    this.caret.clear();
    this.caret.rect(this.caretX - T.text.caretWidth / 2, this.caretY - ch / 2, T.text.caretWidth, ch).fill({ color: mixColor(hex(T.text.colCaret), this.caretTint, this.caretTint === 0xffffff ? 0 : 1), alpha: this.caretAlpha });

    // ghost box
    this.ghost.clear();
    if (this.ghostVisible && T.ghost.enabled) {
      const bw = this.adv * 1.02 * this.ghostScaleX;
      const bh = f * 1.25;
      const col = this.ghostTint === 0xffffff ? hex(T.ghost.colBox) : this.ghostTint;
      this.ghost
        .rect(this.ghostX - bw / 2, this.ghostY - bh / 2, bw, bh)
        .stroke({ width: Math.max(1.5, f * 0.06), color: col, alpha: T.ghost.boxAlpha * this.ghostAlpha, alignment: 0.5 });
    }

    // timer
    this.timer.position.set(this.x0, this.y0 - this.rowH * 1.15);
    this.timer.set(timerText, f * 0.95, hex(T.text.colTimer), 0);
  }
}
