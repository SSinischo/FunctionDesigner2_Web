// Port of src/core/Sample.{h,cpp}: imported audio as a wavetable.
import { kTableSize, kSpectralBins, kMaxFrames } from './types.js';
import { FFT } from './fft.js';
import { hash32 } from './library.js';
import { clamp, llround, fmtG, f32 } from './util.js';

const kPi = 3.14159265358979323846;
const kTwoPi = 2.0 * kPi;
let serialCounter = 1;

export const ImportMode = Object.freeze({
  PitchAverage: 0, PitchFollow: 1, ZeroSnap: 2, FrequencyEstimate: 3, Fixed: 4,
  Fft256: 5, Fft512: 6, Fft1024: 7, Fft2048: 8, SingleCycle: 9,
});
export const kNumImportModes = 10;

export function importModeName(m) {
  return ['Pitch average', 'Pitch follow', 'Zero snap', 'Frequency estimate', 'Fixed', 'FFT 256', 'FFT 512', 'FFT 1024', 'FFT 2048', 'Single cycle'][m] ?? '';
}
export function importModeShortName(m) {
  return ['pitch avg', 'pitch follow', 'zero snap', 'freq est', 'fixed', 'FFT 256', 'FFT 512', 'FFT 1024', 'FFT 2048', 'single cycle'][m] ?? '';
}
export function importModeKey(m) {
  return ['pitchavg', 'pitchfollow', 'zerosnap', 'freqest', 'fixed', 'fft256', 'fft512', 'fft1024', 'fft2048', 'single'][m] ?? '';
}
/** The mode, or null. */
export function importModeFromKey(key) {
  for (let i = 0; i < kNumImportModes; ++i) if (key === importModeKey(i)) return i;
  return null;
}
export function fftSizeOf(m) {
  switch (m) {
    case ImportMode.Fft256: return 256;
    case ImportMode.Fft512: return 512;
    case ImportMode.Fft1024: return 1024;
    case ImportMode.Fft2048: return 2048;
    default: return 0;
  }
}
export const isFftMode = (m) => fftSizeOf(m) > 0;

/** Mono audio as decoded from a file. */
export class SampleSource {
  constructor(audio = new Float32Array(0), sampleRate = 44100, name = '') { this.audio = audio; this.sampleRate = sampleRate; this.name = name; }
}

export class SampleTable {
  constructor() {
    this.numFrames = 0;
    this.waves = null;   // Float32Array numFrames * kTableSize
    this.spectra = null; // Float32Array numFrames * kSpectralBins
    this.name = '';
    this.mode = ImportMode.PitchAverage;
    this.samplesPerCycle = 0.0;
    this.fixedSize = kTableSize;
    this.source = null;
    this.serial = 0;
  }
  frameOffset(f) { return f * kTableSize; }

  value(phase, position) {
    if (this.numFrames <= 0 || !Number.isFinite(phase) || !Number.isFinite(position)) return 0.0;
    const p = (phase - Math.floor(phase)) * kTableSize;
    let i0 = Math.trunc(p);
    const t = p - i0;
    i0 &= kTableSize - 1;
    const i1 = (i0 + 1) & (kTableSize - 1);
    const fpos = clamp(position, 0.0, 1.0) * (this.numFrames - 1);
    const f0 = Math.min(Math.trunc(fpos), this.numFrames - 1);
    const f1 = Math.min(f0 + 1, this.numFrames - 1);
    const u = fpos - f0;
    const w = this.waves;
    const a = f0 * kTableSize;
    const va = w[a + i0] + (w[a + i1] - w[a + i0]) * t;
    if (f1 === f0 || u <= 0.0) return va;
    const b = f1 * kTableSize;
    const vb = w[b + i0] + (w[b + i1] - w[b + i0]) * t;
    return va + (vb - va) * u;
  }

  level(harmonicIndex, position) {
    if (this.numFrames <= 0 || harmonicIndex < 0 || harmonicIndex >= kSpectralBins || !Number.isFinite(position)) return 0.0;
    const fpos = clamp(position, 0.0, 1.0) * (this.numFrames - 1);
    const f0 = Math.min(Math.trunc(fpos), this.numFrames - 1);
    const f1 = Math.min(f0 + 1, this.numFrames - 1);
    const u = fpos - f0;
    const a = this.spectra[f0 * kSpectralBins + harmonicIndex];
    const b = this.spectra[f1 * kSpectralBins + harmonicIndex];
    return a + (b - a) * u;
  }
}

export class ImportSettings {
  constructor() { this.mode = ImportMode.PitchAverage; this.fixedSize = kTableSize; this.maxFrames = kMaxFrames; }
}

function nextPowerOfTwo(v) { let p = 1; while (p < v) p <<= 1; return p; }

function readSinc(x, len, pos, cutoff) {
  const kZeroCrossings = 8;
  const half = kZeroCrossings / cutoff;
  const lo = Math.max(0, Math.ceil(pos - half));
  const hi = Math.min(len - 1, Math.floor(pos + half));
  let sum = 0.0;
  for (let k = lo; k <= hi; ++k) {
    const t = pos - k;
    const arg = kPi * cutoff * t;
    const sinc = Math.abs(arg) < 1.0e-9 ? 1.0 : Math.sin(arg) / arg;
    const window = 0.5 + 0.5 * Math.cos(kPi * t / half);
    sum += x[k] * cutoff * sinc * window;
  }
  return sum;
}

function stretchCycle(src, start, length, out, outOff, fadeEdges) {
  const x = src.audio;
  const len = x.length;
  const step = length / kTableSize;
  const cutoff = Math.min(1.0, 1.0 / step);
  const read = (p) => readSinc(x, len, p, cutoff);
  for (let i = 0; i < kTableSize; ++i) out[outOff + i] = read(start + i * step);
  if (!fadeEdges) return;
  const fade = kTableSize / 32;
  const ease = (lin) => 0.5 - 0.5 * Math.cos(kPi * lin);
  if (start >= fade * step) {
    for (let i = kTableSize - fade; i < kTableSize; ++i) {
      const u = ease((i - (kTableSize - fade)) / fade);
      out[outOff + i] = (1.0 - u) * out[outOff + i] + u * read(start + i * step - length);
    }
  } else if (start + length + fade * step < len) {
    for (let i = 0; i < fade; ++i) {
      const u = ease(1.0 - i / fade);
      out[outOff + i] = (1.0 - u) * out[outOff + i] + u * read(start + i * step + length);
    }
  }
}

function audibleSpan(x) {
  const s = { begin: 0, end: 0, peak: 0 };
  for (let i = 0; i < x.length; ++i) s.peak = Math.max(s.peak, Math.abs(x[i]));
  s.peak = f32(s.peak);
  if (s.peak <= 0) return s;
  const gate = f32(s.peak * 0.01);
  let first = 0, last = x.length - 1;
  while (first < last && Math.abs(x[first]) <= gate) ++first;
  while (last > first && Math.abs(x[last]) <= gate) --last;
  s.begin = first;
  s.end = last + 1;
  return s;
}

function trackPitch(x, sampleRate, span, maxWindows) {
  const frames = [];
  const minPeriod = Math.max(2, Math.floor(sampleRate / 2000.0));
  let maxPeriod = Math.max(minPeriod + 4, Math.ceil(sampleRate / 20.0));
  let window = Math.max(1024, nextPowerOfTwo(maxPeriod));
  const avail = span.end - span.begin;
  if (avail < window + maxPeriod) {
    maxPeriod = Math.min(maxPeriod, Math.trunc(avail / 2));
    window = avail - maxPeriod;
    if (maxPeriod < 2 * minPeriod || window < 64) return frames;
  }
  const n = nextPowerOfTwo(window + maxPeriod);
  const fft = new FFT(n);
  const room = avail - window - maxPeriod;
  const hop = Math.max(Math.trunc(window / 4), Math.trunc(room / Math.max(1, maxWindows)) + 1);
  const gateRms = span.peak * 0.01;
  const aRe = new Float64Array(n), aIm = new Float64Array(n), bRe = new Float64Array(n), bIm = new Float64Array(n);
  const prefix = new Float64Array(window + maxPeriod + 1);
  const cmnd = new Float64Array(maxPeriod + 1);

  for (let t = span.begin; t <= span.begin + room; t += hop) {
    aRe.fill(0); aIm.fill(0); bRe.fill(0); bIm.fill(0);
    let e1 = 0.0;
    for (let j = 0; j < window; ++j) { const v = x[t + j]; aRe[j] = v; e1 += v * v; }
    prefix[0] = 0.0;
    for (let j = 0; j < window + maxPeriod; ++j) { const v = x[t + j]; bRe[j] = v; prefix[j + 1] = prefix[j] + v * v; }
    fft.transform(aRe, aIm, false);
    fft.transform(bRe, bIm, false);
    for (let k = 0; k < n; ++k) {
      const ar = aRe[k], ai = -aIm[k], br = bRe[k], bi = bIm[k];
      aRe[k] = ar * br - ai * bi; aIm[k] = ar * bi + ai * br;
    }
    fft.transform(aRe, aIm, true);
    let running = 0.0;
    cmnd[0] = 1.0;
    for (let tau = 1; tau <= maxPeriod; ++tau) {
      const r = aRe[tau] / n;
      const d = Math.max(0.0, e1 + (prefix[tau + window] - prefix[tau]) - 2.0 * r);
      running += d;
      cmnd[tau] = running > 0.0 ? d * tau / running : 1.0;
    }
    let best = -1;
    for (let tau = minPeriod; tau < maxPeriod; ++tau) {
      if (cmnd[tau] < 0.15) {
        while (tau + 1 < maxPeriod && cmnd[tau + 1] < cmnd[tau]) ++tau;
        best = tau;
        break;
      }
    }
    if (best < 0) {
      best = minPeriod;
      for (let tau = minPeriod; tau < maxPeriod; ++tau) if (cmnd[tau] < cmnd[best]) best = tau;
    }
    let period = best;
    if (best > 1 && best < maxPeriod) {
      const p = cmnd[best - 1], q = cmnd[best], r = cmnd[best + 1];
      const denom = p - 2.0 * q + r;
      if (denom > 1.0e-12) period += clamp(0.5 * (p - r) / denom, -1.0, 1.0);
    }
    frames.push({ centre: t + window * 0.5, period, voiced: cmnd[best] < 0.35 && Math.sqrt(e1 / window) > gateRms });
  }
  return frames;
}

function median(v) {
  if (v.length === 0) return 0.0;
  const s = Float64Array.from(v).sort();
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m] : 0.5 * (s[m - 1] + s[m]);
}

class PitchMap {
  constructor() { this.centres = []; this.periods = []; }
  empty() { return this.periods.length === 0; }
  periodAt(pos) {
    const c = this.centres, p = this.periods;
    if (pos <= c[0]) return p[0];
    if (pos >= c[c.length - 1]) return p[p.length - 1];
    let lo = 0, hi = c.length; // upper_bound
    while (lo < hi) { const mid = (lo + hi) >> 1; if (c[mid] <= pos) lo = mid + 1; else hi = mid; }
    const i = lo;
    const t = (pos - c[i - 1]) / (c[i] - c[i - 1]);
    return p[i - 1] + (p[i] - p[i - 1]) * t;
  }
}

function buildPitchMap(frames) {
  const map = new PitchMap();
  const raw = [];
  for (const f of frames) if (f.voiced) { map.centres.push(f.centre); raw.push(f.period); }
  for (let i = 0; i < raw.length; ++i) {
    const lo = i >= 2 ? i - 2 : 0, hi = Math.min(raw.length, i + 3);
    map.periods.push(median(raw.slice(lo, hi)));
  }
  return map;
}

function constantSegments(span, period, fileEnd = -1) {
  const out = [];
  const limit = fileEnd >= 0 ? fileEnd : span.end + 0.5;
  for (let s = span.begin; s + period <= limit && s < span.end; s += period) out.push({ start: s, length: period });
  if (out.length === 0) out.push({ start: span.begin, length: period });
  return out;
}

function followSegments(span, map) {
  const out = [];
  for (let s = span.begin; ;) {
    let p = map.periodAt(s);
    p = map.periodAt(s + 0.5 * p);
    if (s + p > span.end + 0.5 || p < 2.0) break;
    out.push({ start: s, length: p });
    s += p;
  }
  if (out.length === 0) out.push({ start: span.begin, length: map.periodAt(span.begin) });
  return out;
}

function nearestUpwardCrossing(x, target, radius) {
  const lo = Math.max(1, Math.floor(target - radius));
  const hi = Math.min(x.length - 1, Math.ceil(target + radius));
  let best = -1.0, bestDistance = 1.0e300;
  for (let i = lo; i <= hi; ++i) {
    const p = x[i - 1], q = x[i];
    if (p < 0 && q >= 0) {
      const pos = (i - 1) + (-p) / (q - p);
      const distance = Math.abs(pos - target);
      if (distance < bestDistance) { bestDistance = distance; best = pos; }
    }
  }
  return best;
}

function zeroSnapSegments(x, span, map) {
  const out = [];
  const firstPeriod = map.periodAt(span.begin);
  let s = nearestUpwardCrossing(x, span.begin + 0.5 * firstPeriod, 0.5 * firstPeriod);
  if (s < 0.0) s = span.begin;
  for (;;) {
    const p = map.periodAt(s + 0.5 * map.periodAt(s));
    if (p < 2.0) break;
    const target = s + p;
    let next = nearestUpwardCrossing(x, target, 0.25 * p);
    if (next < 0.0 || next - s < 0.5 * p) next = target;
    if (next > span.end + 0.5) break;
    out.push({ start: s, length: next - s });
    s = next;
  }
  if (out.length === 0) out.push({ start: s, length: firstPeriod });
  return out;
}

function thinOut(items, count) {
  if (items.length <= count || count <= 0) return items.slice();
  const out = [];
  for (let k = 0; k < count; ++k) {
    const pos = count > 1 ? k * (items.length - 1) / (count - 1) : 0.0;
    out.push(items[llround(pos)]);
  }
  return out;
}

function resynthesizeCycle(src, seg, out, outOff, fft2, fft1, b2Re, b2Im, b1Re, b1Im) {
  const len = src.audio.length;
  const windowLength = 2.0 * seg.length;
  let start = seg.start;
  if (start + windowLength > len) start = Math.max(0.0, seg.start - seg.length);
  const n2 = 2 * kTableSize;
  const step = windowLength / n2;
  const cutoff = Math.min(1.0, 1.0 / step);
  for (let j = 0; j < n2; ++j) {
    const hann = 0.5 - 0.5 * Math.cos(kTwoPi * j / n2);
    b2Re[j] = readSinc(src.audio, len, start + j * step, cutoff) * hann;
    b2Im[j] = 0;
  }
  fft2.transform(b2Re, b2Im, false);
  b1Re.fill(0); b1Im.fill(0);
  for (let h = 1; h < kTableSize / 2; ++h) {
    b1Re[h] = b2Re[2 * h]; b1Im[h] = b2Im[2 * h];
    b1Re[kTableSize - h] = b2Re[2 * h]; b1Im[kTableSize - h] = -b2Im[2 * h];
  }
  fft1.transform(b1Re, b1Im, true);
  for (let i = 0; i < kTableSize; ++i) out[outOff + i] = b1Re[i] / kTableSize;
}

function spectralFrame(src, start, size, out, outOff, fftN, fft1, bnRe, bnIm, b1Re, b1Im) {
  const len = src.audio.length;
  for (let j = 0; j < size; ++j) {
    const i = start + j;
    const hann = 0.5 - 0.5 * Math.cos(kTwoPi * j / size);
    bnRe[j] = (i >= 0 && i < len ? src.audio[i] : 0.0) * hann;
    bnIm[j] = 0;
  }
  fftN.transform(bnRe, bnIm, false);
  b1Re.fill(0); b1Im.fill(0);
  const limit = Math.min(size / 2 - 1, kTableSize / 2 - 1);
  for (let k = 1; k <= limit; ++k) {
    const phase = kTwoPi * (hash32(Math.imul(k, 2654435761) >>> 0) / 4294967296.0);
    const mag = Math.hypot(bnRe[k], bnIm[k]);
    const cr = mag * Math.cos(phase), ci = mag * Math.sin(phase);
    b1Re[k] = cr; b1Im[k] = ci;
    b1Re[kTableSize - k] = cr; b1Im[kTableSize - k] = -ci;
  }
  fft1.transform(b1Re, b1Im, true);
  for (let i = 0; i < kTableSize; ++i) out[outOff + i] = b1Re[i] / kTableSize;
}

const kBase64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function toBase64(bytes) {
  let out = '';
  const size = bytes.length;
  for (let i = 0; i < size; i += 3) {
    const b0 = bytes[i], b1 = i + 1 < size ? bytes[i + 1] : 0, b2 = i + 2 < size ? bytes[i + 2] : 0;
    const v = (b0 << 16) | (b1 << 8) | b2;
    out += kBase64[(v >> 18) & 63] + kBase64[(v >> 12) & 63]
      + (i + 1 < size ? kBase64[(v >> 6) & 63] : '=') + (i + 2 < size ? kBase64[v & 63] : '=');
  }
  return out;
}

/** Returns a Uint8Array, or null if the text isn't base64. */
export function fromBase64(text) {
  const table = new Int16Array(256).fill(-1);
  for (let i = 0; i < 64; ++i) table[kBase64.charCodeAt(i)] = i;
  const out = new Uint8Array(Math.floor(text.length / 4) * 3 + 3);
  let n = 0, acc = 0, bits = 0;
  for (let i = 0; i < text.length; ++i) {
    const ch = text.charCodeAt(i);
    if (ch === 61) break; // '='
    const v = ch < 256 ? table[ch] : -1;
    if (v < 0) return null;
    acc = ((acc << 6) | v) & 0xffffff;
    bits += 6;
    if (bits >= 8) { bits -= 8; out[n++] = (acc >> bits) & 0xff; }
  }
  return out.slice(0, n);
}

export function makeSampleTable(waves, numFrames) {
  const table = new SampleTable();
  numFrames = Math.max(1, numFrames);
  const w = new Float32Array(numFrames * kTableSize);
  w.set(waves.length > w.length ? waves.subarray(0, w.length) : waves);
  let peak = 0.0;
  for (let f = 0; f < numFrames; ++f) {
    const o = f * kTableSize;
    let mean = 0.0;
    for (let i = 0; i < kTableSize; ++i) mean += Number.isFinite(w[o + i]) ? w[o + i] : 0;
    mean /= kTableSize;
    for (let i = 0; i < kTableSize; ++i) {
      w[o + i] = Number.isFinite(w[o + i]) ? w[o + i] - mean : 0;
      peak = Math.max(peak, Math.abs(w[o + i]));
    }
  }
  if (peak > 1.0e-9) for (let i = 0; i < w.length; ++i) w[i] = w[i] / peak;
  table.numFrames = numFrames;
  table.waves = w;
  table.spectra = new Float32Array(numFrames * kSpectralBins);
  table.serial = serialCounter++;
  const fft = new FFT(kTableSize);
  const re = new Float64Array(kTableSize), im = new Float64Array(kTableSize);
  for (let f = 0; f < numFrames; ++f) {
    for (let i = 0; i < kTableSize; ++i) { re[i] = w[f * kTableSize + i]; im[i] = 0; }
    fft.transform(re, im, false);
    const o = f * kSpectralBins;
    for (let h = 1; h <= kSpectralBins; ++h) table.spectra[o + h - 1] = 2.0 * Math.hypot(re[h], im[h]) / kTableSize;
  }
  return table;
}

export function estimatePeriod(audio, sampleRate) {
  const span = audibleSpan(audio);
  if (span.end <= span.begin) return 0.0;
  const periods = [];
  for (const f of trackPitch(audio, sampleRate, span, 400)) if (f.voiced) periods.push(f.period);
  return median(periods);
}

export function samplesForNoteName(text, sampleRate) {
  const s = text.replace(/ /g, '');
  if (s.length < 2 || sampleRate <= 0) return 0.0;
  const semitones = [9, 11, 0, 2, 4, 5, 7];
  const letter = s[0].toUpperCase();
  if (letter < 'A' || letter > 'G') return 0.0;
  let semitone = semitones[letter.charCodeAt(0) - 65];
  let i = 1;
  if (s[i] === '#') { ++semitone; ++i; } else if (s[i] === 'b') { --semitone; ++i; }
  if (i >= s.length) return 0.0;
  let negative = false;
  if (s[i] === '-') { negative = true; ++i; }
  if (i >= s.length) return 0.0;
  let octave = 0;
  for (; i < s.length; ++i) {
    if (!(s[i] >= '0' && s[i] <= '9')) return 0.0;
    octave = octave * 10 + (s.charCodeAt(i) - 48);
  }
  if (negative) octave = -octave;
  const midi = (octave + 2) * 12 + semitone;
  const frequency = 440.0 * Math.pow(2.0, (midi - 69) / 12.0);
  return sampleRate / frequency;
}

/** Returns { table, error }. */
export function importSample(source, settings) {
  if (!source || source.audio.length === 0) return { table: null, error: 'No audio' };
  const src = source, x = src.audio;
  const maxFrames = clamp(settings.maxFrames, 1, kMaxFrames);
  const mode = settings.mode;
  let waves = null, frames = 0, cycleSum = 0.0;

  const addSegments = (all, fadeEdges, resynthesize) => {
    const segs = thinOut(all, maxFrames);
    frames = segs.length;
    waves = new Float32Array(frames * kTableSize);
    const fft2 = new FFT(2 * kTableSize), fft1 = new FFT(kTableSize);
    const b2Re = new Float64Array(2 * kTableSize), b2Im = new Float64Array(2 * kTableSize);
    const b1Re = new Float64Array(kTableSize), b1Im = new Float64Array(kTableSize);
    for (let f = 0; f < frames; ++f) {
      if (resynthesize) resynthesizeCycle(src, segs[f], waves, f * kTableSize, fft2, fft1, b2Re, b2Im, b1Re, b1Im);
      else stretchCycle(src, segs[f].start, segs[f].length, waves, f * kTableSize, fadeEdges);
      cycleSum += segs[f].length;
    }
  };

  if (mode === ImportMode.SingleCycle) {
    frames = 1;
    waves = new Float32Array(kTableSize);
    stretchCycle(src, 0.0, x.length, waves, 0, false);
    cycleSum = x.length;
  } else {
    const span = audibleSpan(x);
    if (span.end <= span.begin) return { table: null, error: 'Silent' };
    if (mode === ImportMode.Fixed) {
      const size = clamp(settings.fixedSize, 16, 16384);
      span.begin = Math.trunc(span.begin / size) * size;
      addSegments(constantSegments(span, size, x.length), false, false);
    } else if (isFftMode(mode)) {
      const size = fftSizeOf(mode);
      let starts = [];
      for (let s = Math.trunc(span.begin / size) * size; s + size <= x.length && s < span.end; s += size) starts.push(s);
      if (starts.length === 0) starts.push(span.begin);
      starts = thinOut(starts, maxFrames);
      frames = starts.length;
      waves = new Float32Array(frames * kTableSize);
      const fftN = new FFT(size), fft1 = new FFT(kTableSize);
      const bnRe = new Float64Array(size), bnIm = new Float64Array(size);
      const b1Re = new Float64Array(kTableSize), b1Im = new Float64Array(kTableSize);
      for (let f = 0; f < frames; ++f) spectralFrame(src, starts[f], size, waves, f * kTableSize, fftN, fft1, bnRe, bnIm, b1Re, b1Im);
      cycleSum = size * frames;
    } else {
      const track = trackPitch(x, src.sampleRate, span, mode === ImportMode.PitchAverage ? 400 : 1500);
      const map = buildPitchMap(track);
      if (map.empty()) return { table: null, error: 'No pitch detected' };
      switch (mode) {
        case ImportMode.PitchAverage: addSegments(constantSegments(span, median(map.periods)), true, false); break;
        case ImportMode.PitchFollow: addSegments(followSegments(span, map), true, false); break;
        case ImportMode.ZeroSnap: addSegments(zeroSnapSegments(x, span, map), false, false); break;
        case ImportMode.FrequencyEstimate: addSegments(followSegments(span, map), false, true); break;
      }
    }
  }

  if (frames <= 0) return { table: null, error: 'Nothing to import' };
  const table = makeSampleTable(waves, frames);
  table.name = src.name;
  table.mode = mode;
  table.samplesPerCycle = cycleSum / frames;
  table.fixedSize = clamp(settings.fixedSize, 16, 16384);
  table.source = source;
  return { table, error: '' };
}

export function importSingleCycles(sources, name) {
  const parts = [];
  let cycleSum = 0.0;
  for (const s of sources) {
    if (!s || s.audio.length === 0 || parts.length >= kMaxFrames) continue;
    const w = new Float32Array(kTableSize);
    stretchCycle(s, 0.0, s.audio.length, w, 0, false);
    parts.push(w);
    cycleSum += s.audio.length;
  }
  if (parts.length === 0) return { table: null, error: 'No audio' };
  const waves = new Float32Array(parts.length * kTableSize);
  parts.forEach((w, i) => waves.set(w, i * kTableSize));
  const table = makeSampleTable(waves, parts.length);
  table.name = name;
  table.mode = ImportMode.SingleCycle;
  table.samplesPerCycle = cycleSum / parts.length;
  return { table, error: '' };
}

export function sampleTableToString(table) {
  const bytes = new Uint8Array(table.numFrames * kTableSize * 2);
  for (let i = 0; i < table.waves.length && 2 * i + 1 < bytes.length; ++i) {
    const v = llround(f32(clamp(table.waves[i], -1, 1) * 32767)) & 0xffff;
    bytes[2 * i] = v & 0xff;
    bytes[2 * i + 1] = (v >> 8) & 0xff;
  }
  const nameBytes = new TextEncoder().encode(table.name);
  return 'FD2S1|' + table.numFrames + '|' + importModeKey(table.mode) + '|' + fmtG(table.samplesPerCycle, 6) + '|'
    + table.fixedSize + '|' + toBase64(nameBytes) + '|' + toBase64(bytes);
}

export function sampleTableFromString(text) {
  const parts = text.split('|');
  if (parts.length !== 7 || parts[0] !== 'FD2S1') return null;
  const frames = parseInt(parts[1], 10) || 0;
  if (frames < 1 || frames > kMaxFrames) return null;
  const bytes = fromBase64(parts[6]);
  const nameBytes = fromBase64(parts[5]);
  if (!bytes || bytes.length !== frames * kTableSize * 2 || !nameBytes) return null;
  const waves = new Float32Array(frames * kTableSize);
  for (let i = 0; i < waves.length; ++i) {
    let v = bytes[2 * i] | (bytes[2 * i + 1] << 8);
    if (v >= 32768) v -= 65536;
    waves[i] = v / 32767;
  }
  const table = makeSampleTable(waves, frames);
  table.mode = importModeFromKey(parts[2]) ?? ImportMode.PitchAverage;
  table.samplesPerCycle = parseFloat(parts[3]) || 0;
  table.fixedSize = clamp(parseInt(parts[4], 10) || 0, 16, 16384);
  table.name = new TextDecoder().decode(nameBytes);
  return table;
}
