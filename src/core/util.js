// Small helpers that stand in for the C++ standard library in the port.

export const f32 = Math.fround;

export function clamp(v, lo, hi) {
  return v < lo ? lo : (hi < v ? hi : v);
}

/** std::llround / std::lround: rounds half away from zero. */
export function llround(x) {
  return x < 0 ? -Math.round(-x) : Math.round(x);
}

/** std::round on doubles: half away from zero. */
export const cround = llround;

/** C integer cast (truncation toward zero). */
export function itrunc(x) {
  return Math.trunc(x);
}

/** C's printf("%.Ng") */
export function fmtG(v, prec = 6) {
  if (Number.isNaN(v)) return 'nan';
  if (!Number.isFinite(v)) return v > 0 ? 'inf' : '-inf';
  if (prec === 0) prec = 1;
  if (v === 0) return Object.is(v, -0) ? '-0' : '0';
  const e = v.toExponential(prec - 1);
  const ei = e.indexOf('e');
  const X = parseInt(e.slice(ei + 1), 10);
  if (X < -4 || X >= prec) {
    let mant = e.slice(0, ei);
    if (mant.indexOf('.') >= 0) mant = mant.replace(/0+$/, '').replace(/\.$/, '');
    const ax = Math.abs(X);
    return mant + 'e' + (X < 0 ? '-' : '+') + (ax < 10 ? '0' + ax : String(ax));
  }
  let s = v.toFixed(Math.max(0, prec - 1 - X));
  if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s;
}

/** C's printf("%.Nf") */
export function fmtF(v, digits = 6) {
  if (!Number.isFinite(v)) return Number.isNaN(v) ? 'nan' : (v > 0 ? 'inf' : '-inf');
  let s = v.toFixed(digits);
  if (/^-0(\.0*)?$/.test(s) && !(v < 0 || Object.is(v, -0))) s = s.slice(1);
  return s;
}

/** strtod-like: parses a leading number from s at index i. Returns { value, end } (end === i when none). */
export function strtod(s, i = 0) {
  const re = /^[ \t\n\r\f\v]*[+-]?(?:(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|inf(?:inity)?|nan)/i;
  const m = re.exec(s.slice(i));
  if (!m) return { value: 0, end: i };
  const t = m[0].trim().toLowerCase();
  let value;
  if (t.endsWith('inf') || t.endsWith('infinity')) value = t.startsWith('-') ? -Infinity : Infinity;
  else if (t.endsWith('nan')) value = NaN;
  else value = parseFloat(t);
  return { value, end: i + m[0].length };
}

export const isDigit = (c) => c >= '0' && c <= '9';
export const isAlpha = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
export const isAlnum = (c) => isDigit(c) || isAlpha(c);
export const isSpace = (c) => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f' || c === '\v';

/** A holder for something passed by reference in C++ (NodePtr& root). */
export class Ref {
  constructor(v = null) { this.v = v; }
}

/** std::stable_sort is Array.prototype.sort (stable in all modern engines). */
export function stableSort(arr, less) {
  return arr.sort((a, b) => (less(a, b) ? -1 : (less(b, a) ? 1 : 0)));
}

/** uint32 multiply (C++ uint32_t arithmetic). */
export const mul32 = (a, b) => Math.imul(a, b) >>> 0;

/** std::mt19937, for code that seeds a generator. */
export class MT19937 {
  constructor(seed = 5489) { this.mt = new Uint32Array(624); this.seed(seed); }
  seed(s) {
    const mt = this.mt;
    mt[0] = s >>> 0;
    for (let i = 1; i < 624; i++) {
      const p = mt[i - 1] ^ (mt[i - 1] >>> 30);
      mt[i] = (Math.imul(1812433253, p) + i) >>> 0;
    }
    this.idx = 624;
  }
  next() {
    const mt = this.mt;
    if (this.idx >= 624) {
      for (let i = 0; i < 624; i++) {
        const y = (mt[i] & 0x80000000) | (mt[(i + 1) % 624] & 0x7fffffff);
        mt[i] = mt[(i + 397) % 624] ^ (y >>> 1) ^ ((y & 1) ? 0x9908b0df : 0);
      }
      this.idx = 0;
    }
    let y = mt[this.idx++];
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    y ^= y >>> 18;
    return y >>> 0;
  }
  /** std::generate_canonical<double, 53> as libstdc++/MSVC do it: two draws. */
  canonical() {
    const a = this.next(), b = this.next();
    const r = (a + b * 4294967296) / 18446744073709551616;
    return r >= 1 ? 1 - Number.EPSILON / 2 : r;
  }
  /** std::uniform_real_distribution<T>(lo, hi) */
  uniform(lo, hi) { return lo + (hi - lo) * this.canonical(); }
  /** std::uniform_int_distribution<int>(lo, hi), inclusive. */
  uniformInt(lo, hi) {
    const range = (hi - lo + 1) >>> 0;
    if (range === 0) return lo + this.next();
    const limit = Math.floor(4294967296 / range) * range;
    let r;
    do { r = this.next(); } while (r >= limit);
    return lo + (r % range);
  }
}
