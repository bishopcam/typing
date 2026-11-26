import { Container, Graphics } from 'pixi.js';
import { clamp, halfLifeK, smoothstep } from '../core/rng';
import { charsPerRow, layoutRows, nextTopRow, type RowLayout } from '../core/typing/rows';
import type { TypingEngine } from '../core/typing/engine';
import { T, hex } from '../tuning';
import { GlyphPool, GlyphText, mixColor, type GlyphAtlas } from './glyphs';
import { Juice } from './juice';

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
  /** Typed, but wrong (or an extra letter). */
  wrong: boolean;
  scaleX: number;
  rot: number;
  /** Alpha of a dark outline drawn behind the letter (used while burning, for contrast). */
  halo: number;
}

const easeOutCubic = (t: number) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
const easeOutBack = (t: number) => {
  const c1 = 2.2, c3 = c1 + 1;
  const x = clamp(t, 0, 1) - 1;
  return 1 + c3 * x * x * x + c1 * x * x;
};

/**
 * Monkeytype-style text: 3 rows, ~10 words per row. Rows 1-2 don't move; stepping onto row 3 shifts
 * everything up one row (fast ease) and the new row pops in. Typed letters fade out by time since they
 * were typed, timed to land around 5 words back at your pace.
 */
export class TypingView {
  readonly root = new Container();
  readonly glyphLayer = new Container();
  private readonly pool: GlyphPool;
  private readonly haloPool: GlyphPool;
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
  private scrollT = 1;
  private scrollFrom = 0;
  private popRow = -1;
  private popT = 1;
  caretX = 0;
  caretY = 0;
  private caretInit = false;
  ghostX = 0;
  ghostY = 0;
  ghostVisible = false;
  /** True when the ghost's real position is off the visible rows and it's pinned to the window edge. */
  ghostPinned = false;
  private ghostInit = false;
  /** Effects can override these each frame. */
  caretTint = 0xffffff;
  ghostTint = 0xffffff;
  ghostScaleX = 1;
  ghostAlpha = 1;
  ghostOffsetX = 0;
  ghostOffsetY = 0;
  caretAlpha = 1;
  timerTint: number | null = null;
  /** Effects can thicken the caret (e.g. while it's cold after a douse). */
  caretWidthMult = 1;
  /** Wobble on the ghost box (e.g. when you pass it). */
  readonly ghostJuice = new Juice();

  constructor(readonly atlas: GlyphAtlas) {
    this.pool = new GlyphPool(atlas);
    this.haloPool = new GlyphPool(atlas);
    this.glyphLayer.addChild(this.haloPool.root, this.pool.root);
    this.timer = new GlyphText(atlas);
    this.hint = new GlyphText(atlas);
    this.root.addChild(this.ghost, this.glyphLayer, this.caret, this.timer, this.hint);
  }

  reset() {
    this.top = 0;
    this.scrollT = 1;
    this.popT = 1;
    this.popRow = -1;
    this.caretInit = false;
    this.ghostInit = false;
  }

  /** Screen position (center) of stream char i, or null if it isn't laid out. */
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

  rowOfWord(wi: number): number | undefined {
    return this.layout.wordRow[wi];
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

  get topRow() {
    return this.top;
  }

  isRowVisible(row: number) {
    return row >= this.top && row <= this.top + 2;
  }

  /**
   * Recompute layout and the glyph list. Effects then edit `glyphs`, then call draw().
   * `secPerWord` converts the "words back" fade settings into time at the current pace.
   */
  build(eng: TypingEngine, dtMs: number, screenW: number, screenH: number, avgWordLen: number, now: number, secPerWord: number) {
    const tx = T.text;
    this.cols = charsPerRow(tx.wordsPerRow, avgWordLen);
    this.fontSize = Math.min(tx.fontSize, (screenW * 0.88) / (this.cols * this.atlas.adv));
    const f = this.fontSize;
    this.adv = this.atlas.adv * f;
    this.rowH = f * tx.rowHeight;
    this.x0 = Math.round((screenW - this.cols * this.adv) / 2);
    this.y0 = Math.round(screenH * tx.yCenter - this.rowH);

    const n = Math.min(eng.words.length, eng.wi + 90, eng.opts.wordLimit || Infinity);
    const lens: number[] = [];
    for (let i = 0; i < n; i++) lens.push(this.displayLen(eng, i));
    this.layout = layoutRows(lens, this.cols);

    // scroll rule (forward only)
    const playerRow = this.layout.wordRow[eng.wi] ?? 0;
    const newTop = nextTopRow(playerRow, this.top);
    if (newTop > this.top) {
      this.scrollFrom = this.scrollOffset() + (newTop - this.top) * this.rowH;
      this.scrollT = 0;
      this.top = newTop;
      this.popRow = newTop + 2;
      this.popT = 0;
    }
    this.scrollT = Math.min(1, this.scrollT + dtMs / Math.max(1, tx.scrollMs));
    this.popT = Math.min(1, this.popT + dtMs / Math.max(1, tx.popInMs));

    const fadeStart = tx.fadeStartWords * secPerWord * 1000;
    const fadeEnd = Math.max(fadeStart + 1, tx.fadeEndWords * secPerWord * 1000);
    const tilt = (tx.typoTiltDeg * Math.PI) / 180;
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
      const past = wi < eng.wi;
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
        const typed = typedCh !== undefined;
        const wrong = typed && (isExtra || typedCh !== w.target[ci]);
        const ch = isExtra ? typedCh : w.target[ci];
        let color = colUntyped;
        if (isExtra) color = colExtra;
        else if (typed) color = wrong ? colError : colTyped;
        else if (past) color = mixColor(colUntyped, colError, 0.45); // missed letters in a submitted word

        // time-based fade for words already submitted; the word you're on stays fully visible
        let alpha = rowAlpha;
        if (past) {
          const t = (typed ? w.charT[ci] : null) ?? w.endT ?? now;
          alpha *= 1 - smoothstep(fadeStart, fadeEnd, now - t);
        }

        let rot = 0;
        let gy = y;
        if (wrong) {
          const age = now - (w.charT[ci] ?? now);
          const k = easeOutBack(age / 140);
          const sign = (wi * 31 + ci * 17) % 2 ? 1 : -1;
          rot = sign * tilt * k;
          gy += f * 0.07 * k;
        }
        glyphs.push({
          ch, x: this.x0 + (col0 + ci + 0.5) * this.adv, y: gy, color, alpha,
          stream: isExtra ? -1 : w.offset + ci, wi, ci, typed, wrong, scaleX: 1, rot, halo: 0,
        });
      }
    }
    this.glyphs = glyphs;
  }

  /** Update caret + ghost, then draw everything. */
  draw(eng: TypingEngine, dtMs: number, ghostPos: number | null, timerText: string) {
    const f = this.fontSize;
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

    // ghost: always visible; pinned to the window edge if its row is off screen
    this.ghostVisible = false;
    this.ghostPinned = false;
    if (ghostPos !== null) {
      const g = Math.floor(ghostPos);
      const frac = ghostPos - g;
      const a = this.posOfStream(eng, g);
      const b = this.posOfStream(eng, g + 1);
      let gx: number;
      let gy: number;
      if (a && this.isRowVisible(a.row)) {
        gx = a.x;
        gy = a.y;
        if (b && b.row === a.row) gx = a.x + (b.x - a.x) * frac;
      } else if (a && a.row < this.top) {
        gx = this.x0 + this.adv * 0.5;
        gy = this.rowY(this.top);
        this.ghostPinned = true;
      } else {
        gx = this.x0 + (this.cols - 0.5) * this.adv;
        gy = this.rowY(this.top + 2);
        this.ghostPinned = true;
      }
      if (!this.ghostInit) {
        this.ghostX = gx;
        this.ghostY = gy;
        this.ghostInit = true;
      }
      if (Math.abs(gy - this.ghostY) > this.rowH * 0.5) {
        this.ghostX = gx;
        this.ghostY = gy;
      } else {
        const k = halfLifeK(dtMs, T.ghost.smoothMs / 2);
        this.ghostX += (gx - this.ghostX) * k;
        this.ghostY += (gy - this.ghostY) * k;
      }
      this.ghostVisible = true;
    }

    // glyphs (+ dark halos behind burning ones)
    this.pool.begin();
    this.haloPool.begin();
    for (const gs of this.glyphs) {
      if (gs.ch === ' ' || gs.alpha <= 0.003) continue;
      if (gs.halo > 0.01) {
        const h = this.haloPool.get(gs.ch, gs.x, gs.y + f * 0.02, f * 1.14, 0x000000, gs.alpha * gs.halo);
        h.rotation = gs.rot;
      }
      const s = this.pool.get(gs.ch, gs.x, gs.y, f, gs.color, gs.alpha);
      if (gs.scaleX !== 1) s.scale.x *= gs.scaleX;
      s.rotation = gs.rot;
    }
    this.pool.end();
    this.haloPool.end();

    // caret
    const ch = f * 1.15;
    const caretCol = this.caretTint === 0xffffff ? hex(T.text.colCaret) : this.caretTint;
    this.caret.clear();
    const cw = T.text.caretWidth * this.caretWidthMult;
    this.caret.rect(this.caretX - cw / 2, this.caretY - ch / 2, cw, ch).fill({ color: caretCol, alpha: this.caretAlpha });

    // ghost box
    this.ghost.clear();
    if (this.ghostVisible && T.ghost.enabled) {
      const bw = this.adv * 1.02 * this.ghostScaleX;
      const bh = f * 1.25;
      const col = this.ghostTint === 0xffffff ? hex(T.ghost.colBox) : this.ghostTint;
      this.ghostJuice.update(dtMs / 1000);
      this.ghost.position.set(this.ghostX + this.ghostOffsetX, this.ghostY + this.ghostOffsetY);
      this.ghost.scale.set(this.ghostJuice.scale);
      this.ghost.rotation = this.ghostJuice.rotation;
      this.ghost
        .rect(-bw / 2, -bh / 2, bw, bh)
        .stroke({ width: Math.max(1.5, f * 0.06), color: col, alpha: T.ghost.boxAlpha * this.ghostAlpha, alignment: 0.5 });
    }

    this.timer.position.set(this.x0, this.y0 - this.rowH * 1.15);
    this.timer.set(timerText, f * 0.95, this.timerTint ?? hex(T.text.colTimer), 0);
  }
}
