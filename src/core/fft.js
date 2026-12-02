// Port of src/core/FFT.{h,cpp}: in-place radix-2 complex FFT on separate real/imag arrays.
// The inverse is unscaled (divide by size yourself).
export class FFT {
  constructor(size) {
    this.n = size;
    let bits = 0;
    while ((1 << bits) < size) ++bits;
    this.bitReverse = new Int32Array(size);
    for (let i = 0; i < size; ++i) {
      let r = 0;
      for (let b = 0; b < bits; ++b) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
      this.bitReverse[i] = r;
    }
    const half = size >> 1;
    this.twRe = new Float64Array(half);
    this.twIm = new Float64Array(half);
    const twoPi = 6.28318530717958647692;
    for (let i = 0; i < half; ++i) {
      const a = -twoPi * i / size;
      this.twRe[i] = Math.cos(a);
      this.twIm[i] = Math.sin(a);
    }
  }

  size() { return this.n; }

  /** re/im: Float64Array (or arrays) of length >= n, starting at offset 0. */
  transform(re, im, inverse) {
    const n = this.n, br = this.bitReverse;
    for (let i = 0; i < n; ++i) {
      const r = br[i];
      if (r > i) {
        let t = re[i]; re[i] = re[r]; re[r] = t;
        t = im[i]; im[i] = im[r]; im[r] = t;
      }
    }
    const twRe = this.twRe, twIm = this.twIm;
    const sign = inverse ? -1 : 1;
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1;
      const step = n / len;
      for (let start = 0; start < n; start += len) {
        for (let k = 0; k < half; ++k) {
          const wr = twRe[k * step], wi = sign * twIm[k * step];
          const i0 = start + k, i1 = i0 + half;
          const ur = re[i0], ui = im[i0];
          const xr = re[i1], xi = im[i1];
          const vr = xr * wr - xi * wi, vi = xr * wi + xi * wr;
          re[i0] = ur + vr; im[i0] = ui + vi;
          re[i1] = ur - vr; im[i1] = ui - vi;
        }
      }
    }
  }
}

const cache = new Map();
/** A shared FFT of a power-of-two size (2..65536), or null. */
export function fftOfSize(n) {
  if (n < 2 || (n & (n - 1)) !== 0) return null;
  let f = cache.get(n);
  if (!f) { f = new FFT(n); cache.set(n, f); }
  return f;
}
