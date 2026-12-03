// Port of src/core/Curve.{h,cpp}: a curve drawn across the wavetable.
import { f32, clamp, llround, cround, fmtG, strtod } from './util.js';

export const CurveShape = Object.freeze({ Steps: 0, Linear: 1, Smooth: 2, Exponential: 3, Logarithmic: 4 });
export const kNumCurveShapes = 5;
export const kMaxCurvePoints = 64;

export function curveShapeName(s) {
  return ['Steps', 'Linear', 'Smooth', 'Exponential', 'Logarithmic'][s] ?? '';
}

export function curveShapeDescription(s) {
  return ['Hold until next point', 'Straight segments', 'S-curve ease in/out', 'Slow rise, fast fall', 'Fast rise, slow fall'][s] ?? '';
}

export class CurvePoint {
  constructor(x = 0, y = 0) { this.x = f32(x); this.y = f32(y); }
}

const P = (x, y) => new CurvePoint(x, y);

/** What the bottom (y = 0) and the top (y = 1) of a curve stand for. */
export class CurveRange {
  constructor(low = 0, high = 1, whole = false) { this.low = f32(low); this.high = f32(high); this.whole = whole; }
  clone() { return new CurveRange(this.low, this.high, this.whole); }
  equals(o) { return !!o && o.low === this.low && o.high === this.high && o.whole === this.whole; }
  /** 0 to 1, not rounded: a strength, shown as a percentage. */
  isDefault() { return this.low === 0 && this.high === 1 && !this.whole; }
  /** The value at height y (0..1), rounded when whole. */
  valueAt(y) {
    const v = this.low + y * (this.high - this.low);
    return this.whole ? cround(v) : v;
  }
  /** The height (0..1) of a value, clamped to the range. */
  heightOf(value) {
    const span = this.high - this.low;
    if (!Number.isFinite(value) || Math.abs(span) < 1.0e-12) return 0.0;
    return clamp((value - this.low) / span, 0.0, 1.0);
  }
}

/** Low and high, swapped if they are the wrong way round; null if they are equal or not numbers. */
export function makeCurveRange(low, high, whole) {
  if (!Number.isFinite(low) || !Number.isFinite(high) || Math.abs(high - low) < 1.0e-6) return null;
  if (low > high) { const t = low; low = high; high = t; }
  return new CurveRange(low, high, whole);
}

export class Curve {
  constructor() { this.points = []; this.shape = CurveShape.Smooth; this.range = new CurveRange(); }
  static full(shape = CurveShape.Smooth) {
    const c = new Curve();
    c.points = [P(0, 1), P(1, 1)];
    c.shape = shape;
    return c;
  }
  clone() {
    const c = new Curve();
    c.points = this.points.map((p) => P(p.x, p.y));
    c.shape = this.shape;
    c.range = this.range.clone();
    return c;
  }
  equals(o) {
    if (!o || o.shape !== this.shape || o.points.length !== this.points.length || !this.range.equals(o.range)) return false;
    for (let i = 0; i < this.points.length; i++)
      if (this.points[i].x !== o.points[i].x || this.points[i].y !== o.points[i].y) return false;
    return true;
  }
}

const expDen = Math.exp(4.5) - 1.0;
function expRise(t) { return (Math.exp(4.5 * t) - 1.0) / expDen; }

function shaped(shape, t, rising) {
  switch (shape) {
    case CurveShape.Steps: return 0.0;
    case CurveShape.Linear: return t;
    case CurveShape.Smooth: return t * t * (3.0 - 2.0 * t);
    case CurveShape.Exponential: return rising ? expRise(t) : 1.0 - expRise(1.0 - t);
    case CurveShape.Logarithmic: return rising ? 1.0 - expRise(1.0 - t) : expRise(t);
  }
  return t;
}

function clamp01(v) { return Number.isFinite(v) ? f32(clamp(v, 0, 1)) : 0; }

function simplifyRange(pts, first, last, tolerance, keep) {
  if (last <= first + 1) return;
  const a = pts[first], b = pts[last];
  const dx = b.x - a.x;
  let worst = -1.0, index = first;
  for (let i = first + 1; i < last; ++i) {
    const t = dx > 1.0e-9 ? (pts[i].x - a.x) / dx : 0.0;
    const onChord = a.y + t * (b.y - a.y);
    const d = Math.abs(pts[i].y - onChord);
    if (d > worst) { worst = d; index = i; }
  }
  if (worst > tolerance) {
    keep[index] = true;
    simplifyRange(pts, first, index, tolerance, keep);
    simplifyRange(pts, index, last, tolerance, keep);
  }
}

function simplify(pts, tolerance) {
  if (pts.length <= 2) return pts.slice();
  const keep = new Array(pts.length).fill(false);
  keep[0] = keep[pts.length - 1] = true;
  simplifyRange(pts, 0, pts.length - 1, tolerance, keep);
  return pts.filter((_, i) => keep[i]);
}

function shapeLetter(s) { return ['t', 'l', 's', 'e', 'g'][s] ?? 's'; }

export function curveValue(curve, x) {
  const p = curve.points;
  if (p.length === 0) return 1.0;
  const onPoint = 1.0e-6;
  if (x <= p[0].x + onPoint) return p[0].y;
  if (x >= p[p.length - 1].x - onPoint) return p[p.length - 1].y;
  let i = 0;
  while (i + 2 < p.length && x >= p[i + 1].x) ++i;
  const x0 = p[i].x, x1 = p[i + 1].x, y0 = p[i].y, y1 = p[i + 1].y;
  const dx = x1 - x0;
  if (dx <= 1.0e-9 || x >= x1 - onPoint) return y1;
  const t = clamp((x - x0) / dx, 0.0, 1.0);
  return y0 + (y1 - y0) * shaped(curve.shape, t, y1 >= y0);
}

/** What the curve plays at x (0..1): its height mapped onto its range. */
export function curveOutput(curve, x) {
  return curve.range.valueAt(curveValue(curve, x));
}

/** The same curve with a new range: the points keep their values (clamped to it; whole numbers when it has them). */
export function withRange(curve, range) {
  const c = curve.clone();
  if (c.points.length === 0) c.points = [P(0, 1), P(1, 1)];
  // Each point keeps its value; with whole numbers, the nearest whole one (so the dots sit on the steps).
  const old = new CurveRange(curve.range.low, curve.range.high, false);
  for (const p of c.points) {
    const v = old.valueAt(p.y);
    p.y = f32(range.heightOf(range.whole ? cround(v) : v));
  }
  c.range = range.clone();
  tidyCurve(c);
  return c;
}

/** A curve held at `value` everywhere, with this range. */
export function flatCurve(value, range) {
  const c = new Curve();
  const y = range.heightOf(value);
  c.points = [P(0, y), P(1, y)];
  c.range = range.clone();
  return c;
}

/** A value as the curve's labels show it: "62%" for a strength, otherwise a short number ("2.5", "4"). */
export function curveValueText(range, value) {
  if (range.isDefault()) return llround(value * 100.0) + '%';
  let s = range.whole ? String(llround(value)) : value.toFixed(2);
  // Trim trailing zeros ("2.50" -> "2.5", "4.00" -> "4") and a minus sign on zero.
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  if (s === '-0') s = '0';
  return s;
}

export function tidyCurve(curve) {
  let p = curve.points;
  for (const q of p) { q.x = clamp01(q.x); q.y = clamp01(q.y); }
  p.sort((a, b) => (a.x < b.x ? -1 : (b.x < a.x ? 1 : 0)));
  const merged = [];
  for (const q of p) {
    if (merged.length >= 2 && Math.abs(q.x - merged[merged.length - 1].x) < 1.0e-4
        && Math.abs(merged[merged.length - 2].x - q.x) < 1.0e-4)
      merged[merged.length - 1] = q;
    else
      merged.push(q);
  }
  p = merged;
  let tolerance = 0.004;
  while (p.length > kMaxCurvePoints && tolerance < 1.0) {
    p = simplify(p, tolerance);
    tolerance *= 1.6;
  }
  if (p.length > kMaxCurvePoints) {
    const kept = [];
    for (let i = 0; i < kMaxCurvePoints; ++i)
      kept.push(p[llround(i * (p.length - 1) / (kMaxCurvePoints - 1))]);
    p = kept;
  }
  curve.points = p;
}

export const CurvePreset = Object.freeze({
  Full: 0, Off: 1, FadeIn: 2, FadeOut: 3, Edges: 4, Middle: 5, AroundHere: 6, ExceptHere: 7, FromHere: 8, UpToHere: 9,
});
export const kNumCurvePresets = 10;

export function curvePresetName(p) {
  return ['Full (everywhere)', 'Off (nowhere)', 'Fade in (start to end)', 'Fade out (start to end)',
    'Start and end, not the middle', 'Middle only', 'Around here', 'Everywhere except here', 'From here on', 'Up to here'][p] ?? '';
}

export function curvePreset(preset, anchor, shape, width = 0.15) {
  const a = clamp01(f32(anchor));
  const w = f32(clamp(width, 0.02, 0.5));
  const c = new Curve();
  c.shape = shape;
  switch (preset) {
    case CurvePreset.Full: c.points = [P(0, 1), P(1, 1)]; break;
    case CurvePreset.Off: c.points = [P(0, 0), P(1, 0)]; break;
    case CurvePreset.FadeIn: c.points = [P(0, 0), P(1, 1)]; break;
    case CurvePreset.FadeOut: c.points = [P(0, 1), P(1, 0)]; break;
    case CurvePreset.Edges: c.points = [P(0, 1), P(0.22, 1), P(0.38, 0), P(0.62, 0), P(0.78, 1), P(1, 1)]; break;
    case CurvePreset.Middle: c.points = [P(0, 0), P(0.22, 0), P(0.38, 1), P(0.62, 1), P(0.78, 0), P(1, 0)]; break;
    case CurvePreset.AroundHere:
    case CurvePreset.ExceptHere: {
      const inn = preset === CurvePreset.AroundHere ? 1.0 : 0.0, out = 1.0 - inn;
      c.points.push(P(0.0, out));
      if (f32(a - f32(1.5 * w)) > 0.0) c.points.push(P(a - f32(1.5 * w), out));
      c.points.push(P(Math.max(0.0, f32(a - f32(0.5 * w))), inn));
      c.points.push(P(Math.min(1.0, f32(a + f32(0.5 * w))), inn));
      if (f32(a + f32(1.5 * w)) < 1.0) c.points.push(P(a + f32(1.5 * w), out));
      c.points.push(P(1.0, out));
      if (f32(a - f32(0.5 * w)) <= 0.0) c.points.shift();
      if (f32(a + f32(0.5 * w)) >= 1.0) c.points.pop();
      break;
    }
    case CurvePreset.FromHere: c.points = [P(0, 0), P(a, 0), P(Math.min(1.0, f32(a + w)), 1), P(1, 1)]; break;
    case CurvePreset.UpToHere: c.points = [P(0, 1), P(Math.max(0.0, f32(a - w)), 1), P(a, 0), P(1, 0)]; break;
  }
  tidyCurve(c);
  return c;
}

export function invertCurve(curve) {
  const c = curve.clone();
  if (c.points.length === 0) c.points = [P(0, 1), P(1, 1)];
  for (const p of c.points) p.y = f32(1.0 - p.y);
  return c;
}

export function mirrorCurve(curve) {
  const c = curve.clone();
  for (const p of c.points) p.x = f32(1.0 - p.x);
  c.points.reverse();
  return c;
}

export function paintCurve(before, x0, x1, samples, tolerance = 0.012) {
  let c = before.clone();
  if (c.points.length === 0) { c = Curve.full(before.shape); c.range = before.range.clone(); }
  if (!samples || samples.length === 0) return c;
  let values = Array.from(samples);
  if (x1 < x0) { const t = x0; x0 = x1; x1 = t; values.reverse(); }
  x0 = clamp(x0, 0.0, 1.0);
  x1 = clamp(x1, 0.0, 1.0);
  if (x0 < 0.01) x0 = 0.0;
  if (x1 > 0.99) x1 = 1.0;
  let stroke = [];
  const n = values.length;
  for (let i = 0; i < n; ++i) {
    const x = n > 1 ? x0 + (x1 - x0) * i / (n - 1) : x0;
    stroke.push(P(x, clamp01(values[i])));
  }
  stroke = simplify(stroke, tolerance);
  const eps = f32(1.0e-4);
  const edge = 0.006;
  const result = [];
  for (const p of c.points) if (p.x < f32(f32(x0 - edge) - eps)) result.push(p);
  if (x0 - edge > 0.0) result.push(P(x0 - edge, curveValue(c, x0 - edge)));
  for (const s of stroke) result.push(s);
  if (x1 + edge < 1.0) result.push(P(x1 + edge, curveValue(c, x1 + edge)));
  for (const p of c.points) if (p.x > f32(f32(x1 + edge) + eps)) result.push(p);
  c.points = result;
  tidyCurve(c);
  return c;
}

export function curveFromSamples(values, shape, tolerance = 0.012) {
  const c = new Curve();
  c.shape = shape;
  c.points = [P(0, 0), P(1, 0)];
  return paintCurve(c, 0.0, 1.0, values, tolerance);
}

export function smoothSamples(values, radius) {
  if (!(radius > 0.0) || values.length < 3) return Array.from(values);
  const n = values.length;
  const reach = Math.max(1, Math.ceil(3.0 * radius));
  const kernel = new Float64Array(reach + 1);
  for (let k = 0; k <= reach; ++k) kernel[k] = Math.exp(-0.5 * k * k / (radius * radius));
  const out = new Array(n);
  for (let i = 0; i < n; ++i) {
    let sum = 0.0, weight = 0.0;
    for (let k = -reach; k <= reach; ++k) {
      const w = kernel[Math.abs(k)];
      sum += w * values[clamp(i + k, 0, n - 1)];
      weight += w;
    }
    out[i] = f32(sum / weight);
  }
  return out;
}

export function smoothCurve(curve, amount) {
  if (!(amount > 0.0) || curve.points.length < 2) return curve.clone();
  const n = 512;
  let values = new Array(n);
  for (let i = 0; i < n; ++i) values[i] = f32(curveValue(curve, i / (n - 1)));
  values = smoothSamples(values, amount * (n - 1));
  const c = curveFromSamples(values, curve.shape === CurveShape.Steps ? CurveShape.Linear : curve.shape);
  c.range = curve.range.clone();
  return c;
}

export function curveToString(curve) {
  let s = shapeLetter(curve.shape);
  // A range other than 0 to 1 follows the letter: "s(1,8,w):..." (low, high, and w for whole numbers).
  if (!curve.range.isDefault())
    s += '(' + fmtG(curve.range.low, 7) + ',' + fmtG(curve.range.high, 7) + (curve.range.whole ? ',w' : '') + ')';
  s += ':';
  curve.points.forEach((p, i) => { s += (i > 0 ? ';' : '') + fmtG(p.x, 4) + ',' + fmtG(p.y, 4); });
  return s;
}

/** Returns the curve, or null if the text isn't one. */
export function curveFromString(text) {
  if (text.length < 2) return null;
  const c = new Curve();
  let colon = 1;
  if (text[1] === '(') {
    // The range: "(low,high)" or "(low,high,w)".
    const close = text.indexOf(')');
    if (close < 0) return null;
    const inside = text.slice(2, close);
    let r = strtod(inside, 0);
    if (r.end === 0 || inside[r.end] !== ',') return null;
    const low = r.value;
    const q = r.end + 1;
    r = strtod(inside, q);
    if (r.end === q) return null;
    const rest = inside.slice(r.end);
    const whole = rest === ',w';
    if (!whole && rest !== '') return null;
    const range = makeCurveRange(low, r.value, whole);
    if (!range) return null;
    c.range = range;
    colon = close + 1;
  }
  if (colon >= text.length || text[colon] !== ':') return null;
  const shapes = { t: CurveShape.Steps, l: CurveShape.Linear, s: CurveShape.Smooth, e: CurveShape.Exponential, g: CurveShape.Logarithmic };
  if (!(text[0] in shapes)) return null;
  c.shape = shapes[text[0]];
  let p = colon + 1;
  while (p < text.length) {
    let r = strtod(text, p);
    if (r.end === p || text[r.end] !== ',') return null;
    const x = r.value;
    p = r.end + 1;
    r = strtod(text, p);
    if (r.end === p) return null;
    const y = r.value;
    c.points.push(P(x, y));
    p = r.end;
    if (text[p] === ';') ++p;
    else if (p < text.length) return null;
  }
  tidyCurve(c);
  return c;
}
