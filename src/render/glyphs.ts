import { Container, Rectangle, Sprite, Texture } from 'pixi.js';

export const FONT = '"JetBrains Mono", monospace';

const CHARS = (() => {
  let s = '';
  for (let c = 33; c < 127; c++) s += String.fromCharCode(c);
  return s + '×·';
})();

export interface GlyphMask {
  w: number;
  h: number;
  data: Float32Array;
}

/**
 * Every character of JetBrains Mono drawn once, in white, into one texture.
 * Every letter on screen is a tinted sprite from here, which gives per-letter control everywhere.
 * Also produces low-resolution coverage masks that the block fire uses as starting shapes.
 */
export class GlyphAtlas {
  /** Advance width as a fraction of the font size (JetBrains Mono ≈ 0.6). */
  readonly adv: number;
  /** Glyph box height as a fraction of the font size. */
  readonly boxH: number;
  readonly ascent: number;
  private readonly tex = new Map<string, Texture>();
  private readonly masks = new Map<string, GlyphMask>();
  private readonly pad = 6;

  constructor(
    readonly weight: number,
    readonly base: number,
  ) {
    const probe = document.createElement('canvas').getContext('2d')!;
    probe.font = `${weight} ${base}px ${FONT}`;
    const m = probe.measureText('M');
    this.adv = m.width / base;
    const asc = m.fontBoundingBoxAscent ?? base * 1.02;
    const desc = m.fontBoundingBoxDescent ?? base * 0.3;
    this.ascent = asc / base;
    this.boxH = (asc + desc) / base;

    const cw = Math.ceil(this.adv * base) + this.pad * 2;
    const ch = Math.ceil(this.boxH * base) + this.pad * 2;
    const cols = 12;
    const rows = Math.ceil(CHARS.length / cols);
    const canvas = document.createElement('canvas');
    canvas.width = cols * cw;
    canvas.height = rows * ch;
    const ctx = canvas.getContext('2d')!;
    ctx.font = `${weight} ${base}px ${FONT}`;
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'alphabetic';
    [...CHARS].forEach((c, i) => {
      const x = (i % cols) * cw;
      const y = Math.floor(i / cols) * ch;
      ctx.fillText(c, x + this.pad, y + this.pad + asc);
    });
    const baseTex = Texture.from(canvas);
    [...CHARS].forEach((c, i) => {
      const x = (i % cols) * cw;
      const y = Math.floor(i / cols) * ch;
      this.tex.set(c, new Texture({ source: baseTex.source, frame: new Rectangle(x, y, cw, ch) }));
    });
  }

  texture(ch: string): Texture {
    return this.tex.get(ch) ?? this.tex.get('?')!;
  }

  /** Sprite scale for a given on-screen font size. */
  scale(fontSize: number) {
    return fontSize / this.base;
  }

  /**
   * Coverage mask for `ch` at `fontSize` px, sampled on a grid of `cell` px blocks.
   * The mask covers the glyph box (advance × boxH), so its center is the glyph center.
   */
  mask(ch: string, fontSize: number, cell: number): GlyphMask {
    const key = `${ch}|${Math.round(fontSize)}|${cell}`;
    const hit = this.masks.get(key);
    if (hit) return hit;
    const bw = this.adv * fontSize;
    const bh = this.boxH * fontSize;
    const w = Math.max(1, Math.round(bw / cell));
    const h = Math.max(1, Math.round(bh / cell));
    const big = document.createElement('canvas');
    big.width = Math.ceil(bw);
    big.height = Math.ceil(bh);
    const bctx = big.getContext('2d')!;
    bctx.font = `${this.weight} ${fontSize}px ${FONT}`;
    bctx.fillStyle = '#fff';
    bctx.fillText(ch, 0, this.ascent * fontSize);
    const small = document.createElement('canvas');
    small.width = w;
    small.height = h;
    const sctx = small.getContext('2d', { willReadFrequently: true })!;
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(big, 0, 0, w, h);
    const px = sctx.getImageData(0, 0, w, h).data;
    const data = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) data[i] = Math.min(1, (px[i * 4 + 3] / 255) * 1.6);
    const m = { w, h, data };
    this.masks.set(key, m);
    return m;
  }
}

/** A pool of glyph sprites under one container. Call begin(), then get() per glyph, then end(). */
export class GlyphPool {
  readonly root = new Container();
  private readonly sprites: Sprite[] = [];
  private used = 0;

  constructor(private readonly atlas: GlyphAtlas) {}

  begin() {
    this.used = 0;
  }

  get(ch: string, x: number, y: number, fontSize: number, tint: number, alpha = 1): Sprite {
    let s = this.sprites[this.used];
    if (!s) {
      s = new Sprite();
      s.anchor.set(0.5);
      this.sprites.push(s);
      this.root.addChild(s);
    }
    this.used++;
    s.texture = this.atlas.texture(ch);
    s.visible = true;
    s.position.set(x, y);
    const k = this.atlas.scale(fontSize);
    s.scale.set(k);
    s.rotation = 0;
    s.tint = tint;
    s.alpha = alpha;
    return s;
  }

  end() {
    for (let i = this.used; i < this.sprites.length; i++) this.sprites[i].visible = false;
  }
}

/** Simple single-line text from glyph sprites. */
export class GlyphText extends Container {
  private readonly pool: GlyphPool;
  text = '';
  constructor(private readonly atlas: GlyphAtlas) {
    super();
    this.pool = new GlyphPool(atlas);
    this.addChild(this.pool.root);
  }
  /** align: 0 = left edge at x, 0.5 = centered, 1 = right edge. */
  set(text: string, fontSize: number, tint: number, align = 0, alpha = 1) {
    this.text = text;
    const adv = this.atlas.adv * fontSize;
    const x0 = -align * text.length * adv;
    this.pool.begin();
    for (let i = 0; i < text.length; i++) {
      if (text[i] === ' ') continue;
      this.pool.get(text[i], x0 + (i + 0.5) * adv, 0, fontSize, tint, alpha);
    }
    this.pool.end();
  }
}

/** Hex string or number -> mixed color. */
export function mixColor(a: number, b: number, t: number): number {
  const k = t < 0 ? 0 : t > 1 ? 1 : t;
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  return (Math.round(ar + (br - ar) * k) << 16) | (Math.round(ag + (bg - ag) * k) << 8) | Math.round(ab + (bb - ab) * k);
}

export function hsl(h: number, s: number, l: number): number {
  h = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return (Math.round((r + m) * 255) << 16) | (Math.round((g + m) * 255) << 8) | Math.round((b + m) * 255);
}
