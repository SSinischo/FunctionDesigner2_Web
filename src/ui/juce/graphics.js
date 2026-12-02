// juce::Path, PathStrokeType, Justification, Font, AffineTransform and Graphics, on a CanvasRenderingContext2D.
import { Rectangle, Point } from './geometry.js';
import { Colour, Colours, ColourGradient } from './colour.js';

export const Justification = Object.freeze({
  left: 1, right: 2, horizontallyCentred: 4, top: 8, bottom: 16, verticallyCentred: 32, horizontallyJustified: 64,
  centred: 36, centredLeft: 33, centredRight: 34, centredTop: 12, centredBottom: 20,
  topLeft: 9, topRight: 10, bottomLeft: 17, bottomRight: 18,
});

export class AffineTransform {
  constructor(a = 1, b = 0, c = 0, d = 0, e = 1, f = 0) { this.m = [a, b, c, d, e, f]; } // x' = a x + b y + c; y' = d x + e y + f
  static translation(x, y) { return new AffineTransform(1, 0, x, 0, 1, y); }
  static rotation(a, px = 0, py = 0) {
    const c = Math.cos(a), s = Math.sin(a);
    return new AffineTransform(c, -s, -c * px + s * py + px, s, c, -s * px - c * py + py);
  }
  static scale(sx, sy = sx, px = 0, py = 0) { return new AffineTransform(sx, 0, px - sx * px, 0, sy, py - sy * py); }
  followedBy(o) {
    const [a, b, c, d, e, f] = this.m, [A, B, C, D, E, F] = o.m;
    return new AffineTransform(A * a + B * d, A * b + B * e, A * c + B * f + C, D * a + E * d, D * b + E * e, D * c + E * f + F);
  }
  translated(x, y) { return this.followedBy(AffineTransform.translation(x, y)); }
  rotated(a, px = 0, py = 0) { return this.followedBy(AffineTransform.rotation(a, px, py)); }
  scaled(sx, sy = sx, px = 0, py = 0) { return this.followedBy(AffineTransform.scale(sx, sy, px, py)); }
  apply(x, y) { const [a, b, c, d, e, f] = this.m; return [a * x + b * y + c, d * x + e * y + f]; }
}

// ---- Path ------------------------------------------------------------------------------
export class Path {
  constructor() { this.ops = []; this.bounds = null; this.useNonZero = true; }
  clone() { const p = new Path(); p.ops = this.ops.map((o) => o.slice()); p.useNonZero = this.useNonZero; return p; }
  clear() { this.ops = []; }
  isEmpty() { return this.ops.length === 0; }
  startNewSubPath(x, y) { if (x instanceof Point) { y = x.y; x = x.x; } this.ops.push(['M', x, y]); }
  lineTo(x, y) { if (x instanceof Point) { y = x.y; x = x.x; } if (this.ops.length === 0) this.startNewSubPath(0, 0); this.ops.push(['L', x, y]); }
  quadraticTo(cx, cy, x, y) { if (cx instanceof Point) { [cx, cy, x, y] = [cx.x, cx.y, cy.x, cy.y]; } this.ops.push(['Q', cx, cy, x, y]); }
  cubicTo(c1x, c1y, c2x, c2y, x, y) {
    if (c1x instanceof Point) { [c1x, c1y, c2x, c2y, x, y] = [c1x.x, c1x.y, c1y.x, c1y.y, c2x.x, c2x.y]; }
    this.ops.push(['C', c1x, c1y, c2x, c2y, x, y]);
  }
  closeSubPath() { this.ops.push(['Z']); }
  addRectangle(x, y, w, h) {
    if (x instanceof Rectangle) { ({ x, y, w, h } = x); }
    this.startNewSubPath(x, y); this.lineTo(x + w, y); this.lineTo(x + w, y + h); this.lineTo(x, y + h); this.closeSubPath();
  }
  addRoundedRectangle(x, y, w, h, rx, ry) {
    if (x instanceof Rectangle) { const r = x; rx = y; ry = w; ({ x, y, w, h } = r); }
    if (ry === undefined) ry = rx;
    rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2);
    if (rx <= 0 || ry <= 0) { this.addRectangle(x, y, w, h); return; }
    const cs = 0.45; // JUCE's corner curve approximation
    const csx = rx * cs, csy = ry * cs, x2 = x + w, y2 = y + h;
    this.startNewSubPath(x + rx, y);
    this.lineTo(x2 - rx, y);
    this.cubicTo(x2 - csx, y, x2, y + csy, x2, y + ry);
    this.lineTo(x2, y2 - ry);
    this.cubicTo(x2, y2 - csy, x2 - csx, y2, x2 - rx, y2);
    this.lineTo(x + rx, y2);
    this.cubicTo(x + csx, y2, x, y2 - csy, x, y2 - ry);
    this.lineTo(x, y + ry);
    this.cubicTo(x, y + csy, x + csx, y, x + rx, y);
    this.closeSubPath();
  }
  addEllipse(x, y, w, h) {
    if (x instanceof Rectangle) { ({ x, y, w, h } = x); }
    this.ops.push(['E', x + w / 2, y + h / 2, w / 2, h / 2]);
  }
  addTriangle(x1, y1, x2, y2, x3, y3) {
    if (x1 instanceof Point) { [x1, y1, x2, y2, x3, y3] = [x1.x, x1.y, y1.x, y1.y, x2.x, x2.y]; }
    this.startNewSubPath(x1, y1); this.lineTo(x2, y2); this.lineTo(x3, y3); this.closeSubPath();
  }
  addLineSegment(x1, y1, x2, y2, thickness) {
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1, nx = -dy / len * thickness / 2, ny = dx / len * thickness / 2;
    this.startNewSubPath(x1 + nx, y1 + ny); this.lineTo(x2 + nx, y2 + ny); this.lineTo(x2 - nx, y2 - ny); this.lineTo(x1 - nx, y1 - ny); this.closeSubPath();
  }
  /** JUCE angles: 0 = 12 o'clock, clockwise. */
  addArc(x, y, w, h, fromRadians, toRadians, startAsNewSubPath = false) {
    this.addCentredArc(x + w / 2, y + h / 2, w / 2, h / 2, 0, fromRadians, toRadians, startAsNewSubPath);
  }
  addCentredArc(cx, cy, rx, ry, rotation, from, to, startAsNewSubPath = false) {
    if (rx <= 0 || ry <= 0) return;
    const pt = (a) => {
      const px = rx * Math.sin(a), py = -ry * Math.cos(a);
      const c = Math.cos(rotation), s = Math.sin(rotation);
      return [cx + px * c - py * s, cy + px * s + py * c];
    };
    const steps = Math.max(2, Math.ceil(Math.abs(to - from) / 0.05));
    for (let i = 0; i <= steps; ++i) {
      const [x, y] = pt(from + (to - from) * i / steps);
      if (i === 0 && (startAsNewSubPath || this.ops.length === 0)) this.startNewSubPath(x, y);
      else this.lineTo(x, y);
    }
  }
  addPieSegment(x, y, w, h, from, to, innerProportion) {
    const cx = x + w / 2, cy = y + h / 2, rx = w / 2, ry = h / 2;
    this.addCentredArc(cx, cy, rx, ry, 0, from, to, true);
    if (innerProportion > 0) this.addCentredArc(cx, cy, rx * innerProportion, ry * innerProportion, 0, to, from, false);
    else this.lineTo(cx, cy);
    this.closeSubPath();
  }
  addPath(other, transform = null) {
    for (const o of other.ops) {
      if (!transform) { this.ops.push(o.slice()); continue; }
      if (o[0] === 'E') { const [x, y] = transform.apply(o[1], o[2]); this.ops.push(['E', x, y, o[3], o[4]]); continue; }
      const n = [o[0]];
      for (let i = 1; i < o.length; i += 2) n.push(...transform.apply(o[i], o[i + 1]));
      this.ops.push(n);
    }
  }
  applyTransform(t) { const p = new Path(); p.addPath(this, t); this.ops = p.ops; }
  getCurrentPosition() {
    for (let i = this.ops.length - 1; i >= 0; --i) { const o = this.ops[i]; if (o[0] !== 'Z' && o[0] !== 'E') return new Point(o[o.length - 2], o[o.length - 1]); }
    return new Point();
  }
  getBounds() {
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (const o of this.ops) {
      if (o[0] === 'Z') continue;
      if (o[0] === 'E') { l = Math.min(l, o[1] - o[3]); r = Math.max(r, o[1] + o[3]); t = Math.min(t, o[2] - o[4]); b = Math.max(b, o[2] + o[4]); continue; }
      for (let i = 1; i < o.length; i += 2) { l = Math.min(l, o[i]); r = Math.max(r, o[i]); t = Math.min(t, o[i + 1]); b = Math.max(b, o[i + 1]); }
    }
    return l === Infinity ? new Rectangle() : new Rectangle(l, t, r - l, b - t);
  }
  trace(ctx) {
    ctx.beginPath();
    for (const o of this.ops) {
      switch (o[0]) {
        case 'M': ctx.moveTo(o[1], o[2]); break;
        case 'L': ctx.lineTo(o[1], o[2]); break;
        case 'Q': ctx.quadraticCurveTo(o[1], o[2], o[3], o[4]); break;
        case 'C': ctx.bezierCurveTo(o[1], o[2], o[3], o[4], o[5], o[6]); break;
        case 'Z': ctx.closePath(); break;
        case 'E': ctx.moveTo(o[1] + o[3], o[2]); ctx.ellipse(o[1], o[2], o[3], o[4], 0, 0, Math.PI * 2); ctx.closePath(); break;
      }
    }
  }
  contains(x, y) {
    if (x instanceof Point) { y = x.y; x = x.x; }
    const ctx = measureContext();
    this.trace(ctx);
    return ctx.isPointInPath(x, y, this.useNonZero ? 'nonzero' : 'evenodd');
  }
  /** A copy with rounded corners (approximate: corners replaced by quadratic curves). */
  createPathWithRoundedCorners(radius) {
    if (radius <= 0) return this.clone();
    const out = new Path();
    let sub = [];
    const flush = (closed) => {
      if (sub.length < 2) { if (sub.length) out.startNewSubPath(sub[0][0], sub[0][1]); sub = []; return; }
      const n = sub.length;
      const pts = sub;
      const cut = (a, b) => { const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, k = Math.min(radius, d / 2) / d; return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]; };
      if (!closed) {
        out.startNewSubPath(pts[0][0], pts[0][1]);
        for (let i = 1; i < n - 1; ++i) { const p1 = cut(pts[i], pts[i - 1]), p2 = cut(pts[i], pts[i + 1]); out.lineTo(p1[0], p1[1]); out.quadraticTo(pts[i][0], pts[i][1], p2[0], p2[1]); }
        out.lineTo(pts[n - 1][0], pts[n - 1][1]);
      } else {
        const s = cut(pts[0], pts[1]);
        out.startNewSubPath(s[0], s[1]);
        for (let i = 1; i <= n; ++i) {
          const c = pts[i % n], prev = pts[i - 1], next = pts[(i + 1) % n];
          const p1 = cut(c, prev), p2 = cut(c, next);
          out.lineTo(p1[0], p1[1]); out.quadraticTo(c[0], c[1], p2[0], p2[1]);
        }
        out.closeSubPath();
      }
      sub = [];
    };
    for (const o of this.ops) {
      if (o[0] === 'M') { flush(false); sub.push([o[1], o[2]]); }
      else if (o[0] === 'L') sub.push([o[1], o[2]]);
      else if (o[0] === 'Z') flush(true);
      else { flush(false); out.ops.push(o.slice()); }
    }
    flush(false);
    return out;
  }
}

export class PathStrokeType {
  static mitered = 0; static curved = 1; static beveled = 2;
  static butt = 0; static square = 1; static rounded = 2;
  constructor(thickness = 1, joint = PathStrokeType.mitered, end = PathStrokeType.butt) { this.thickness = thickness; this.joint = joint; this.end = end; }
  apply(ctx) {
    ctx.lineWidth = this.thickness;
    ctx.lineJoin = this.joint === PathStrokeType.curved ? 'round' : this.joint === PathStrokeType.beveled ? 'bevel' : 'miter';
    ctx.lineCap = this.end === PathStrokeType.rounded ? 'round' : this.end === PathStrokeType.square ? 'square' : 'butt';
    ctx.miterLimit = 10;
  }
}

// ---- Fonts ---------------------------------------------------------------------------------
let mctx = null;
export function measureContext() {
  if (!mctx) {
    const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(4, 4) : document.createElement('canvas');
    mctx = c.getContext('2d');
  }
  return mctx;
}

const metricsCache = new Map();
/** Ascent and descent per em of a CSS family (the font's own line metrics, as JUCE uses for its "height"). */
function familyMetrics(family, bold) {
  const key = family + (bold ? '|b' : '');
  let m = metricsCache.get(key);
  if (!m) {
    const ctx = measureContext();
    ctx.font = (bold ? 'bold ' : '') + '100px ' + family;
    const t = ctx.measureText('Hg');
    const asc = (t.fontBoundingBoxAscent ?? t.actualBoundingBoxAscent ?? 80) / 100;
    const desc = (t.fontBoundingBoxDescent ?? t.actualBoundingBoxDescent ?? 20) / 100;
    m = { asc, desc };
    if (Font.fontsReady) metricsCache.set(key, m);
  }
  return m;
}

export class Font {
  static fontsReady = false;
  static boldFamily = null;
  static defaultSans = '"Segoe UI", system-ui, sans-serif';
  static defaultMono = 'Consolas, "Courier New", monospace';

  /** em: the CSS font size (JUCE "point height"). */
  constructor(family = Font.defaultSans, em = 15 * 0.75, bold = false, kerning = 0, horizontalScale = 1, italic = false) {
    this.family = family; this.em = em; this.bold = bold; this.kerning = kerning; this.horizontalScale = horizontalScale; this.italic = italic;
    this.underline = false;
  }
  /** juce::Font (FontOptions (height)): height = ascent + descent. */
  static withHeightFor(family, height, bold = false) {
    const f = new Font(family, 10, bold);
    return f.withHeight(height);
  }
  clone() { const f = new Font(this.family, this.em, this.bold, this.kerning, this.horizontalScale, this.italic); f.underline = this.underline; return f; }
  metrics() { return familyMetrics(this.family, this.bold); }
  getAscent() { return this.metrics().asc * this.em; }
  getDescent() { return this.metrics().desc * this.em; }
  getHeight() { const m = this.metrics(); return (m.asc + m.desc) * this.em; }
  withHeight(h) { const f = this.clone(); const m = this.metrics(); f.em = h / (m.asc + m.desc); return f; }
  withPointHeight(p) { const f = this.clone(); f.em = p; return f; }
  withExtraKerningFactor(k) { const f = this.clone(); f.kerning = k; return f; }
  getExtraKerningFactor() { return this.kerning; }
  withHorizontalScale(s) { const f = this.clone(); f.horizontalScale = s; return f; }
  boldened() {
    const f = this.clone();
    const b = Font.boldFamily && Font.boldFamily[this.family];
    if (b) f.family = b; else f.bold = true;
    return f;
  }
  italicised() { const f = this.clone(); f.italic = true; return f; }
  isBold() { return this.bold; }
  css() { return (this.italic ? 'italic ' : '') + (this.bold ? 'bold ' : '') + this.em + 'px ' + this.family; }
  /** Width of a string, including the extra kerning (as JUCE's GlyphArrangement). */
  getStringWidthFloat(text) {
    if (!text) return 0;
    const ctx = measureContext();
    ctx.font = this.css();
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    const w = ctx.measureText(text).width;
    return (w + this.kerning * this.em * [...text].length) * this.horizontalScale;
  }
  getStringWidth(text) { return Math.round(this.getStringWidthFloat(text)); }
}

// ---- Graphics ----------------------------------------------------------------------------
export class Graphics {
  constructor(ctx) {
    this.ctx = ctx;
    this.state = { colour: Colours.black, gradient: null, opacity: 1, font: new Font(), clipBounds: null };
    this.stack = [];
  }

  saveState() { this.ctx.save(); this.stack.push({ ...this.state }); }
  restoreState() { this.ctx.restore(); if (this.stack.length) this.state = this.stack.pop(); }
  /** Runs fn with the state saved (juce::Graphics::ScopedSaveState). */
  scoped(fn) { this.saveState(); try { fn(); } finally { this.restoreState(); } }

  setColour(c) { this.state.colour = c; this.state.gradient = null; this.state.opacity = 1; }
  setGradientFill(gr) { this.state.gradient = gr; this.state.opacity = 1; }
  setOpacity(o) { this.state.opacity = Math.max(0, Math.min(1, o)); }
  setFillType(f) { if (f instanceof ColourGradient) this.setGradientFill(f); else this.setColour(f); }
  setFont(f) { this.state.font = f; }
  getCurrentFont() { return this.state.font; }

  fillStyle() {
    const s = this.state;
    return s.gradient ? s.gradient.toCanvas(this.ctx, s.opacity) : s.colour.css(s.opacity);
  }

  setOrigin(x, y) { if (x instanceof Point) { y = x.y; x = x.x; } this.ctx.translate(x, y); if (this.state.clipBounds) this.state.clipBounds = this.state.clipBounds.translated(-x, -y); }
  addTransform(t) { const [a, b, c, d, e, f] = t.m; this.ctx.transform(a, d, b, e, c, f); this.state.clipBounds = null; }

  reduceClipRegion(x, y, w, h) {
    const ctx = this.ctx;
    if (x instanceof Path) { x.trace(ctx); ctx.clip(x.useNonZero ? 'nonzero' : 'evenodd'); return true; }
    if (x instanceof Rectangle) { ({ x, y, w, h } = x); }
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    const r = new Rectangle(x, y, w, h);
    this.state.clipBounds = this.state.clipBounds ? this.state.clipBounds.getIntersection(r) : r;
    return !this.state.clipBounds.isEmpty();
  }
  excludeClipRegion(r) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.rect(-1e5, -1e5, 2e5, 2e5);
    ctx.rect(r.x, r.y + r.h, r.w, -r.h);
    ctx.clip('evenodd');
  }
  getClipBounds() { return this.state.clipBounds ? this.state.clipBounds.clone() : new Rectangle(-1e5, -1e5, 2e5, 2e5); }
  clipRegionIntersects(r) { return !this.state.clipBounds || this.state.clipBounds.intersects(r); }

  fillAll(c) {
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = c ? c.css() : this.fillStyle();
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.restore();
  }

  fillRect(x, y, w, h) {
    if (x instanceof Rectangle) { ({ x, y, w, h } = x); }
    if (w <= 0 || h <= 0) return;
    this.ctx.fillStyle = this.fillStyle();
    this.ctx.fillRect(x, y, w, h);
  }
  fillRectList(list) { for (const r of list) this.fillRect(r); }
  drawRect(x, y, w, h, t = 1) {
    if (x instanceof Rectangle) { t = y === undefined ? 1 : y; ({ x, y, w, h } = x); }
    this.fillRect(x, y, w, t);
    this.fillRect(x, y + t, t, h - t * 2);
    this.fillRect(x + w - t, y + t, t, h - t * 2);
    this.fillRect(x, y + h - t, w, t);
  }
  fillRoundedRectangle(x, y, w, h, r) {
    if (x instanceof Rectangle) { r = y; ({ x, y, w, h } = x); }
    const p = new Path(); p.addRoundedRectangle(x, y, w, h, r); this.fillPath(p);
  }
  drawRoundedRectangle(x, y, w, h, r, t) {
    if (x instanceof Rectangle) { t = w; r = y; ({ x, y, w, h } = x); }
    const p = new Path(); p.addRoundedRectangle(x, y, w, h, r); this.strokePath(p, new PathStrokeType(t));
  }
  fillEllipse(x, y, w, h) {
    if (x instanceof Rectangle) { ({ x, y, w, h } = x); }
    const ctx = this.ctx;
    ctx.fillStyle = this.fillStyle();
    ctx.beginPath(); ctx.ellipse(x + w / 2, y + h / 2, Math.abs(w / 2), Math.abs(h / 2), 0, 0, Math.PI * 2); ctx.fill();
  }
  drawEllipse(x, y, w, h, t) {
    if (x instanceof Rectangle) { t = y; ({ x, y, w, h } = x); }
    const ctx = this.ctx;
    ctx.strokeStyle = this.fillStyle(); ctx.lineWidth = t;
    ctx.beginPath(); ctx.ellipse(x + w / 2, y + h / 2, Math.abs(w / 2), Math.abs(h / 2), 0, 0, Math.PI * 2); ctx.stroke();
  }
  drawLine(x1, y1, x2, y2, t = 1) {
    if (x1 && typeof x1 === 'object' && 'start' in x1) { t = y1 === undefined ? 1 : y1; ({ x: x1, y: y1 } = x1.start); ({ x: x2, y: y2 } = arguments[0].end); }
    const ctx = this.ctx;
    ctx.strokeStyle = this.fillStyle(); ctx.lineWidth = t; ctx.lineCap = 'butt';
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  }
  drawHorizontalLine(y, l, r) { this.fillRect(l, y, r - l, 1); }
  drawVerticalLine(x, t, b) { this.fillRect(x, t, 1, b - t); }
  drawDashedLine(line, dashes, thickness = 1) {
    const ctx = this.ctx;
    ctx.save(); ctx.setLineDash(dashes); ctx.strokeStyle = this.fillStyle(); ctx.lineWidth = thickness;
    ctx.beginPath(); ctx.moveTo(line.start.x, line.start.y); ctx.lineTo(line.end.x, line.end.y); ctx.stroke(); ctx.restore();
  }
  drawArrow(line, thickness, headW, headL) {
    const { start: s, end: e } = line;
    const dx = e.x - s.x, dy = e.y - s.y, len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
    const bx = e.x - ux * headL, by = e.y - uy * headL;
    this.drawLine(s.x, s.y, bx, by, thickness);
    const p = new Path();
    p.addTriangle(e.x, e.y, bx - uy * headW / 2, by + ux * headW / 2, bx + uy * headW / 2, by - ux * headW / 2);
    this.fillPath(p);
  }
  fillPath(p, transform = null) {
    const ctx = this.ctx;
    if (transform) { ctx.save(); const [a, b, c, d, e, f] = transform.m; ctx.transform(a, d, b, e, c, f); }
    ctx.fillStyle = this.fillStyle();
    p.trace(ctx);
    ctx.fill(p.useNonZero ? 'nonzero' : 'evenodd');
    if (transform) ctx.restore();
  }
  strokePath(p, stroke = new PathStrokeType(1), transform = null) {
    const ctx = this.ctx;
    if (transform) { ctx.save(); const [a, b, c, d, e, f] = transform.m; ctx.transform(a, d, b, e, c, f); }
    ctx.strokeStyle = this.fillStyle();
    stroke.apply(ctx);
    p.trace(ctx);
    ctx.stroke();
    if (transform) ctx.restore();
  }
  drawImage(img, dx, dy, dw, dh, sx = 0, sy = 0, sw, sh) {
    if (!img) return;
    const src = img.canvas || img;
    this.ctx.globalAlpha = this.state.opacity;
    if (sw === undefined) this.ctx.drawImage(src, dx, dy, dw, dh);
    else this.ctx.drawImage(src, sx, sy, sw, sh, dx, dy, dw, dh);
    this.ctx.globalAlpha = 1;
  }
  drawImageAt(img, x, y) { const src = img.canvas || img; this.drawImage(img, x, y, img.width ?? src.width, img.height ?? src.height); }
  drawImageWithin(img, x, y, w, h) { this.drawImage(img, x, y, w, h); }

  // ---- Text ------------------------------------------------------------------------------
  applyFont(f) {
    const ctx = this.ctx;
    ctx.font = f.css();
    if ('letterSpacing' in ctx) ctx.letterSpacing = (f.kerning * f.em) + 'px';
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
  }
  /** Draws a line of text with its baseline at (x, y). */
  drawSingleLineText(text, x, y, justification = Justification.left) {
    const f = this.state.font;
    const w = f.getStringWidthFloat(text);
    if (justification & Justification.right) x -= w;
    else if (justification & Justification.horizontallyCentred) x -= w / 2;
    this.rawText(text, x, y, f);
  }
  rawText(text, x, y, f = this.state.font) {
    if (!text) return;
    const ctx = this.ctx;
    this.applyFont(f);
    ctx.fillStyle = this.fillStyle();
    if (f.horizontalScale !== 1) {
      ctx.save(); ctx.translate(x, y); ctx.scale(f.horizontalScale, 1); ctx.fillText(text, 0, 0); ctx.restore();
    } else ctx.fillText(text, x, y);
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  }
  /** juce::Graphics::drawText (JUCE 8): one line curtailed to the width (with an ellipsis), justified in the box. */
  drawText(text, x, y, w, h, just = Justification.left, useEllipses = true) {
    if (x instanceof Rectangle) { useEllipses = w === undefined ? true : w; just = y === undefined ? Justification.left : y; ({ x, y, w, h } = x); }
    text = String(text ?? '');
    if (!text || w <= 0) return;
    const f = this.state.font;
    const glyphs = curtailLine(lineGlyphs(f, text, 0, 0), w, useEllipses);
    justifyGlyphs(glyphs, 0, glyphs.length, x, y, w, h, just);
    this.drawGlyphs(glyphs);
  }
  /** Places one line of text in a box (no curtailing). */
  placeLine(text, tw, x, y, w, h, just, f) {
    const glyphs = lineGlyphs(f, text, 0, 0);
    justifyGlyphs(glyphs, 0, glyphs.length, x, y, w, h, just);
    this.drawGlyphs(glyphs);
  }
  /** juce::Graphics::drawFittedText (JUCE 8's GlyphArrangement::addFittedText): one line if it fits or can be
      squashed to fit within minScale; else up to maxLines with a smaller font and squashing, the last line
      curtailed with an ellipsis. */
  drawFittedText(text, x, y, w, h, just = Justification.left, maxLines = 1, minScale = 0) {
    if (x instanceof Rectangle) { minScale = h === undefined ? 0 : h; maxLines = w === undefined ? 1 : w; just = y; ({ x, y, w, h } = x); }
    text = String(text ?? '');
    if (!text || w <= 0 || h <= 0) return;
    const glyphs = fittedText(this.state.font, text, x, y, w, h, just, maxLines, minScale);
    this.drawGlyphs(glyphs);
  }
  /** Draws positioned glyphs, a run at a time (a run shares a font and a baseline). */
  drawGlyphs(glyphs) {
    let i = 0;
    while (i < glyphs.length) {
      const g0 = glyphs[i];
      let j = i + 1, text = g0.ch;
      while (j < glyphs.length && glyphs[j].f === g0.f && glyphs[j].y === g0.y && Math.abs(glyphs[j].x - glyphRight(glyphs[j - 1])) < 0.01) text += glyphs[j++].ch;
      if (text.trim()) this.rawText(text, g0.x, g0.y, g0.f);
      i = j;
    }
  }
  drawMultiLineText(text, startX, baselineY, maxWidth, just = Justification.left, leading = 0) {
    const f = this.state.font;
    const lines = wrapLines(f, text, maxWidth, 1000);
    lines.forEach((line, i) => {
      const tw = f.getStringWidthFloat(line);
      let x = startX;
      if (just & Justification.right) x = startX + maxWidth - tw;
      else if (just & Justification.horizontallyCentred) x = startX + (maxWidth - tw) / 2;
      this.rawText(line, x, baselineY + i * (f.getHeight() + leading), f);
    });
  }
}

// ---- Text fitting: a port of what JUCE 8's ShapedText / JustifiedText / GlyphArrangement do for drawText and
// drawFittedText (greedy word wrap, squashing, a single U+2026 ellipsis on the last line). ----
const glyphCache = new Map();
const kWidthTolerance = 0.005;
const kEllipsis = '\u2026';
/** Left edges of every character of `text` in font f, then the total width. */
function glyphOffsets(f, text) {
  const key = f.css() + '|' + f.kerning + '|' + f.horizontalScale + '|' + text;
  let xs = glyphCache.get(key);
  if (xs) return xs;
  xs = new Float64Array(text.length + 1);
  for (let i = 1; i <= text.length; ++i) xs[i] = f.getStringWidthFloat(text.slice(0, i));
  if (glyphCache.size > 4000) glyphCache.clear();
  glyphCache.set(key, xs);
  return xs;
}
const glyphRight = (g) => g.x + g.w;
const isWhitespaceChar = (c) => c === ' ' || c === '\t' || c === '\u00a0';
function lineGlyphs(f, text, x, y) {
  const xs = glyphOffsets(f, text), out = [];
  for (let i = 0; i < text.length; ++i) out.push({ ch: text[i], x: x + xs[i], y, w: xs[i + 1] - xs[i], f });
  return out;
}
/** A line's length without its trailing whitespace. */
function lineLength(glyphs) {
  let end = glyphs.length;
  while (end > 0 && isWhitespaceChar(glyphs[end - 1].ch)) --end;
  return end > 0 ? glyphRight(glyphs[end - 1]) - glyphs[0].x : 0;
}
/** JustifiedText's last-line truncation: drop glyphs from the end until what is left plus the ellipsis fits. */
function curtailLine(glyphs, maxWidth, useEllipsis) {
  if (!glyphs.length || lineLength(glyphs) <= maxWidth + kWidthTolerance) return glyphs;
  const x0 = glyphs[0].x, f = glyphs[glyphs.length - 1].f;
  const ellipsisLength = useEllipsis ? f.getStringWidthFloat(kEllipsis) : 0;
  let length = glyphRight(glyphs[glyphs.length - 1]) - x0, keep = 0, at = 0;
  for (let i = glyphs.length - 1; i >= 0; --i) {
    length -= glyphs[i].w;
    if (maxWidth >= ellipsisLength + length) { keep = i; at = length; break; }
  }
  const out = glyphs.slice(0, keep);
  if (useEllipsis) out.push({ ch: kEllipsis, x: x0 + at, y: glyphs[0].y, w: ellipsisLength, f });
  return out;
}
function glyphBounds(glyphs, start, num, includeWhitespace) {
  let r = null;
  for (let i = start; i < start + num; ++i) {
    const g = glyphs[i];
    if (!includeWhitespace && isWhitespaceChar(g.ch)) continue;
    const b = new Rectangle(g.x, g.y - g.f.getAscent(), g.w, g.f.getAscent() + g.f.getDescent());
    r = r ? r.getUnion(b) : b;
  }
  return r || new Rectangle();
}
/** GlyphArrangement::justifyGlyphs. */
function justifyGlyphs(glyphs, start, num, x, y, w, h, just) {
  if (!glyphs.length || num <= 0) return;
  const bb = glyphBounds(glyphs, start, num, !(just & (Justification.horizontallyJustified | Justification.horizontallyCentred)));
  let dx = x, dy = y;
  if (just & Justification.horizontallyJustified) dx -= bb.x;
  else if (just & Justification.horizontallyCentred) dx += (w - bb.w) * 0.5 - bb.x;
  else if (just & Justification.right) dx += w - bb.getRight();
  else dx -= bb.x;
  if (just & Justification.top) dy -= bb.y;
  else if (just & Justification.bottom) dy += h - bb.getBottom();
  else dy += (h - bb.h) * 0.5 - bb.y;
  for (let i = start; i < start + num; ++i) { glyphs[i].x += dx; glyphs[i].y += dy; }
}
/** Greedy line breaking (after whitespace and '-'), at most maxLines (0 = any), the rest on the last line.
    Returns the lines as [start, end) character ranges. */
function breakLines(f, text, width, maxLines, breakInsideWords) {
  const xs = glyphOffsets(f, text);
  const tokens = [];
  for (let i = 0; i < text.length;) {
    let j = i;
    while (j < text.length && !isWhitespaceChar(text[j]) && text[j] !== '\n' && text[j] !== '-') ++j;
    if (j < text.length && text[j] === '-') ++j;
    while (j < text.length && isWhitespaceChar(text[j])) ++j;
    if (j === i) ++j;
    tokens.push([i, j]);
    i = j;
  }
  const visibleEnd = (a, b) => { while (b > a && isWhitespaceChar(text[b - 1])) --b; return b; };
  const widthOf = (a, b) => xs[visibleEnd(a, b)] - xs[a];
  const lines = [];
  let lineStart = 0, lineEnd = 0;
  const lastLine = () => maxLines > 0 && lines.length === maxLines - 1;
  for (const [a, b] of tokens) {
    if (lineEnd > lineStart && !lastLine() && widthOf(lineStart, b) > width) {
      lines.push([lineStart, lineEnd]);
      lineStart = lineEnd = a;
    }
    if (breakInsideWords && lineEnd === lineStart && widthOf(a, b) > width) {
      // A word longer than the line: break it between characters.
      let k = a;
      while (!lastLine()) {
        let e = k + 1;
        while (e < b && widthOf(k, e + 1) <= width) ++e;
        if (e >= b) break;
        lines.push([k, e]);
        k = e;
      }
      lineStart = k;
      lineEnd = b;
      continue;
    }
    lineEnd = b;
  }
  if (lineEnd > lineStart || !lines.length) lines.push([lineStart, lineEnd]);
  return lines;
}
/** Shapes `text` into lines of `width` in font f and lays them out in the box (JustifiedText). */
function shapeText(f, text, x, y, width, height, just, maxLines, ellipsis, breakInsideWords) {
  const ranges = breakLines(f, text, width, maxLines, breakInsideWords);
  const lineH = f.getHeight(), asc = f.getAscent();
  const total = ranges.length * lineH;
  let top = y;
  if (just & Justification.bottom) top = y + height - total;
  else if (just & Justification.verticallyCentred) top = y + (height - total) / 2;
  const lines = [];
  ranges.forEach(([a, b], i) => {
    let g = lineGlyphs(f, text.slice(a, b), 0, top + i * lineH + asc);
    if (i === ranges.length - 1 && maxLines > 0) g = curtailLine(g, width, ellipsis);
    const len = lineLength(g);
    let lx = x;
    if (just & Justification.horizontallyCentred) lx = x + (width - len) / 2;
    else if (just & Justification.right) lx = x + width - len;
    for (const q of g) q.x += lx;
    lines.push({ glyphs: g, required: lineLength(lineGlyphs(f, text.slice(a, b), 0, 0)) });
  });
  return { lines, glyphs: lines.flatMap((l) => l.glyphs), widths: lines.map((l) => l.required) };
}
const allFit = (st, width) => st.widths.every((w) => w <= width);
function createFittedText(f, text, width, height, layout, maximumLines, minRelScale, breakInsideWords) {
  if (!(layout & (Justification.bottom | Justification.top))) layout = (layout & H_FLAGS) | Justification.verticallyCentred;
  if (!minRelScale) minRelScale = 0.7;
  if (/[\r\n]/.test(text)) {
    // Each paragraph wraps on its own.
    const paras = text.replace(/\r\n?/g, '\n').split('\n');
    const lineH = f.getHeight();
    const parts = paras.map((p) => breakLines(f, p, width, 0, breakInsideWords).map(([a, b]) => p.slice(a, b)));
    const all = parts.flat();
    const total = all.length * lineH;
    let top = y0(layout, 0, height, total);
    const glyphs = [];
    all.forEach((line, i) => {
      const g = lineGlyphs(f, line, 0, top + i * lineH + f.getAscent());
      const len = lineLength(g);
      let lx = 0;
      if (layout & Justification.horizontallyCentred) lx = (width - len) / 2;
      else if (layout & Justification.right) lx = width - len;
      for (const q of g) q.x += lx;
      glyphs.push(...g);
    });
    return { glyphs, widths: [] };
  }
  const trimmed = text.trim();
  const widthFittingTolerance = 0.01;
  {
    const required = lineLength(lineGlyphs(f, trimmed, 0, 0));
    if (required <= width) return shapeText(f, trimmed, 0, 0, width, height, layout, 1, false, breakInsideWords);
    if (required * minRelScale < width) {
      const scale = width / (required + widthFittingTolerance);
      return shapeText(f.withHorizontalScale(f.horizontalScale * scale), trimmed, 0, 0, width, height, layout, 1, false, breakInsideWords);
    }
  }
  const minimumHorizontalScale = minRelScale * f.horizontalScale;
  if (maximumLines <= 1)
    return shapeText(f.withHorizontalScale(minimumHorizontalScale), trimmed, 0, 0, width, height, layout, 1, true, breakInsideWords);
  const length = trimmed.length;
  let numLines = 1;
  if (length <= 12 && !/[ \-\t\r\n]/.test(trimmed)) maximumLines = 1;
  maximumLines = Math.min(maximumLines, length);
  let font = f;
  let cumulativeLineLengths = font.getHeight() * 1.4;
  while (numLines < maximumLines) {
    ++numLines;
    const newFontHeight = height / numLines;
    if (newFontHeight < font.getHeight()) font = font.withHeight(Math.max(8, newFontHeight));
    const squashed = shapeText(font, trimmed, 0, 0, width, height, layout, numLines, false, breakInsideWords);
    if (allFit(squashed, width)) return squashed;
    cumulativeLineLengths = squashed.widths.reduce((a, b) => a + b, 0) + font.getHeight() * numLines * 1.4;
    if (newFontHeight < 8) break;
  }
  const make = (scale) => shapeText(font.withHorizontalScale(scale), trimmed, 0, 0, width, height, layout, numLines, true, breakInsideWords);
  let lower = minimumHorizontalScale;
  let upper = Math.min(1, Math.max(minimumHorizontalScale, numLines * width / cumulativeLineLengths));
  {
    const st = make(upper);
    if (allFit(st, width) || Math.abs(upper - minimumHorizontalScale) < 1.0e-6) return st;
  }
  let candidate = { scale: minimumHorizontalScale, st: make(minimumHorizontalScale) };
  for (let i = 0; i < 3; ++i) {
    const scale = lower + 0.5 * (upper - lower);
    const st = make(scale);
    if (allFit(st, width)) {
      lower = Math.max(lower, scale);
      if (candidate.scale < scale) candidate = { scale, st };
    } else upper = Math.min(upper, scale);
  }
  const greatest = candidate.st.widths.reduce((a, b) => Math.max(a, b), 0);
  const perfect = greatest === 0 ? candidate.scale
    : Math.min(1, Math.max(candidate.scale, candidate.scale * width / (greatest + widthFittingTolerance)));
  if (candidate.scale < perfect) {
    const st = make(perfect);
    if (allFit(st, width)) candidate = { scale: perfect, st };
  }
  return candidate.st;
}
function y0(layout, y, height, total) {
  if (layout & Justification.bottom) return y + height - total;
  if (layout & Justification.top) return y;
  return y + (height - total) / 2;
}
const H_FLAGS = Justification.left | Justification.right | Justification.horizontallyCentred | Justification.horizontallyJustified;
/** GlyphArrangement::addFittedText: shaped without breaks inside words unless a line other than the last needs them. */
function fittedText(f, text, x, y, width, height, layout, maximumLines, minScale) {
  let st = createFittedText(f, text, width, height, layout, maximumLines, minScale, false);
  if (st.widths.length > 1 && !st.widths.slice(0, -1).every((w) => w <= width))
    st = createFittedText(f, text, width, height, layout, maximumLines, minScale, true);
  for (const g of st.glyphs) { g.x += x; g.y += y; }
  return st.glyphs;
}

/** Word-wraps text into lines no wider than `width` (the last line keeps the rest when maxLines is reached). */
export function wrapLines(font, text, width, maxLines) {
  const out = [];
  for (const para of String(text).split('\n')) {
    const words = para.split(/(\s+)/);
    let line = '';
    for (const word of words) {
      const cand = line + word;
      if (line && font.getStringWidthFloat(cand.trimEnd()) > width && word.trim()) {
        out.push(line.trimEnd());
        line = word.trimStart();
      } else line = cand;
    }
    out.push(line.trimEnd());
  }
  if (out.length > maxLines) {
    const head = out.slice(0, maxLines - 1);
    head.push(out.slice(maxLines - 1).join(' '));
    return head;
  }
  return out;
}
