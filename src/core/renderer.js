// Port of src/core/Renderer.{h,cpp}: formula -> band-limited wavetable plus the views' data.
import { makeEmpty, findNode, drawnNodes } from './node.js';
import {
  compileProgram, runProgram, fillDrawnRegisters, randomForIndex, LiveValues,
  RegPhase, RegFrame, RegHarmonic, RegRand, kNumVarRegisters,
} from './compiler.js';
import {
  Mode, kTableSize, kDefaultFrames, kMaxHarmonic, kNumMipLevels, kSpectralBins, kDrawnHarmonics, kThumbHarmonics, kDisplaySize,
  kViewHarmonics, kThumbSize, kSweepSteps, clampFrameCount, mipLevelSize,
} from './types.js';
import { fftOfSize } from './fft.js';
import { clamp } from './util.js';

export class Wavetable {
  constructor() { this.numFrames = kDefaultFrames; this.levelOffset = new Array(kNumMipLevels).fill(0); this.data = null; }
  allocate(frames) {
    this.numFrames = frames;
    let offset = 0;
    for (let level = 0; level < kNumMipLevels; ++level) {
      this.levelOffset[level] = offset;
      offset += frames * (Wavetable.size(level) + 1);
    }
    this.data = new Float32Array(offset);
  }
  static size(level) { return mipLevelSize(level); }
  /** Offset of a frame's samples in data. */
  frameOffset(level, frameIndex) { return this.levelOffset[level] + frameIndex * (Wavetable.size(level) + 1); }
  static levelForFrequency(frequency, sampleRate) {
    if (frequency <= 0 || sampleRate <= 0) return 0;
    const ratio = kMaxHarmonic * frequency / (0.5 * sampleRate);
    if (ratio <= 1.0) return 0;
    const level = Math.ceil(Math.log2(ratio)) | 0;
    return clamp(level, 0, kNumMipLevels - 1);
  }
  static fromData(numFrames, data) {
    const t = new Wavetable();
    t.numFrames = numFrames;
    let offset = 0;
    for (let level = 0; level < kNumMipLevels; ++level) { t.levelOffset[level] = offset; offset += numFrames * (Wavetable.size(level) + 1); }
    t.data = data;
    return t;
  }
}

export class RenderRequest {
  constructor() {
    this.root = null;
    this.extraRoots = [];
    this.audioNodeId = 0;
    this.viewNodeId = 0;
    this.mode = Mode.Waveform;
    this.numFrames = kDefaultFrames;
    this.params = new Map();
    this.live = new LiveValues();
    this.liveMask = 0;
    this.safeOutput = true;
    this.buildTable = true;
    this.sweepParam = '';
    this.sweepMin = 0.0; this.sweepMax = 1.0; this.sweepFrame = 0.0;
    this.serial = 0;
  }
}

export class RenderResult {
  constructor() {
    this.serial = 0;
    this.mode = Mode.Waveform;
    this.numFrames = kDefaultFrames;
    this.viewNodeId = 0;
    this.live = new LiveValues();
    this.liveMask = 0;
    this.table = null;
    this.viewFrames = null;
    this.outputFrames = null;
    this.viewHarmonics = null;
    this.viewPhases = null;
    this.sweepFrames = null;
    this.thumbnails = new Map();
    this.viewPeak = 0;
    this.outputGain = 1;
    this.outputDc = 0;
    this.rawPeak = 0;
    this.silent = false;
    this.usesFrame = false;
    this.renderMilliseconds = 0;
  }
  frameIndex(position) {
    const i = Math.trunc(Math.fround(Math.fround(position * (this.numFrames - 1)) + 0.5));
    return i < 0 ? 0 : (i >= this.numFrames ? this.numFrames - 1 : i);
  }
}

function sanitize(v) {
  if (!Number.isFinite(v)) return 0.0;
  return v < -1.0e4 ? -1.0e4 : (v > 1.0e4 ? 1.0e4 : v);
}

const twoPi = 6.283185307179586;
const wrapPhase = (p) => p - Math.floor(p);

/** wave[off..] = sum of amps[h-1] sin(2 pi (h i / N + phases[h-1])). bufRe/bufIm: kTableSize scratch. */
function synthesize(bufRe, bufIm, amps, ampsOff, numAmps, wave, waveOff, phases) {
  bufRe.fill(0); bufIm.fill(0);
  const limit = Math.min(numAmps, kMaxHarmonic - 1);
  for (let h = 1; h <= limit; ++h) {
    const a = sanitize(amps[ampsOff + h - 1]);
    let cr = 0, ci = -0.5 * a;
    if (phases && h <= kDrawnHarmonics && phases[h - 1] !== 0) {
      const ang = twoPi * phases[h - 1], pr = Math.cos(ang), pi = Math.sin(ang);
      const nr = cr * pr - ci * pi, ni = cr * pi + ci * pr;
      cr = nr; ci = ni;
    }
    bufRe[h] = cr; bufIm[h] = ci;
    bufRe[kTableSize - h] = cr; bufIm[kTableSize - h] = -ci;
  }
  fftOfSize(kTableSize).transform(bufRe, bufIm, true);
  for (let i = 0; i < kTableSize; ++i) wave[waveOff + i] = bufRe[i];
}

function analyse(bufRe, bufIm, wave, waveOff, mags, phases, outOff, count) {
  for (let i = 0; i < kTableSize; ++i) { bufRe[i] = wave[waveOff + i]; bufIm[i] = 0; }
  fftOfSize(kTableSize).transform(bufRe, bufIm, false);
  for (let h = 1; h <= count; ++h) {
    const r = bufRe[h], im = bufIm[h];
    const abs = Math.hypot(r, im);
    mags[outOff + h - 1] = 2.0 * abs / kTableSize;
    const p = abs > 1.0e-9 ? wrapPhase(Math.atan2(im, r) / twoPi + 0.25) : 0.0;
    phases[outOff + h - 1] = p > 0.99999 ? 0.0 : p;
  }
}

function applySafeOutput(waves, frames, safe) {
  const s = { gain: 1.0, dc: 0.0, rawPeak: 0.0 };
  let peak = 0.0;
  for (let i = 0; i < waves.length; ++i) { const a = Math.abs(waves[i]); if (a > peak) peak = a; }
  s.rawPeak = Math.fround(peak);
  if (!safe) return s;
  let dcSum = 0.0;
  for (let f = 0; f < frames; ++f) {
    const o = f * kTableSize;
    let mean = 0.0;
    for (let i = 0; i < kTableSize; ++i) mean += waves[o + i];
    mean /= kTableSize;
    for (let i = 0; i < kTableSize; ++i) waves[o + i] -= mean;
    dcSum += Math.abs(mean);
  }
  s.dc = Math.fround(dcSum / frames);
  peak = 0.0;
  for (let i = 0; i < waves.length; ++i) { const a = Math.abs(waves[i]); if (a > peak) peak = a; }
  if (peak > 1.0e-9) {
    const g = 1.0 / peak;
    for (let i = 0; i < waves.length; ++i) waves[i] *= g;
    s.gain = Math.fround(g);
  }
  return s;
}

function decimate(waves, frames) {
  const step = kTableSize / kDisplaySize;
  const out = new Float32Array(frames * kDisplaySize);
  for (let f = 0; f < frames; ++f)
    for (let i = 0; i < kDisplaySize; ++i)
      out[f * kDisplaySize + i] = waves[f * kTableSize + i * step];
  return out;
}

const varRegCache = new Map();
function variableRegisters(n, spectral) {
  const key = n * 2 + (spectral ? 1 : 0);
  let regs = varRegCache.get(key);
  if (!regs) {
    regs = new Float64Array(kNumVarRegisters * n);
    for (let i = 0; i < n; ++i) {
      regs[RegPhase * n + i] = i / n;
      regs[RegHarmonic * n + i] = spectral ? (i + 1) : 1.0;
      regs[RegRand * n + i] = randomForIndex(i);
    }
    varRegCache.set(key, regs);
  }
  return regs;
}

function registerFor(prog, id) {
  if (id === 0) return prog.outRegister;
  const r = prog.nodeRegister.get(id);
  return r !== undefined ? r : prog.outRegister;
}

function nodeFor(prog, rq, root, id) {
  if (id === 0 || !prog.nodeRegister.has(id)) return root;
  let n = findNode(root, id);
  if (n) return n;
  for (const extra of rq.extraRoots) { n = findNode(extra, id); if (n) return n; }
  return root;
}

export function spectralPhases(subtree) {
  const phases = new Float64Array(kDrawnHarmonics);
  const loudest = new Float32Array(kDrawnHarmonics).fill(-1);
  for (const n of drawnNodes(subtree)) {
    for (let h = 0; h < kDrawnHarmonics; ++h) {
      const level = h < n.levels.length ? n.levels[h] : 0.0;
      if (level > loudest[h]) {
        loudest[h] = level;
        phases[h] = h < n.phases.length ? n.phases[h] : 0.0;
      }
    }
  }
  return phases;
}

function sameArray(a, b) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return !a && !b;
  for (let i = 0; i < a.length; ++i) if (a[i] !== b[i]) return false;
  return true;
}

/** waves: Float64Array of numFrames * kTableSize. */
export function buildWavetable(waves, numFrames, framesDiffer) {
  const table = new Wavetable();
  table.allocate(numFrames);
  const framesToBuild = framesDiffer ? numFrames : 1;
  const sRe = new Float64Array(kTableSize), sIm = new Float64Array(kTableSize);
  const tRe = new Float64Array(kTableSize), tIm = new Float64Array(kTableSize);
  const full = fftOfSize(kTableSize);
  const data = table.data;

  for (let f = 0; f < framesToBuild; ++f) {
    const o = f * kTableSize;
    for (let i = 0; i < kTableSize; ++i) { sRe[i] = waves[o + i]; sIm[i] = 0; }
    full.transform(sRe, sIm, false);
    for (let level = 0; level < kNumMipLevels; ++level) {
      const size = Wavetable.size(level);
      const limit = Math.min(kMaxHarmonic >> level, (size >> 1) - 1);
      tRe.fill(0, 0, size); tIm.fill(0, 0, size);
      tRe[0] = sRe[0]; tIm[0] = sIm[0];
      for (let h = 1; h <= limit; ++h) {
        tRe[h] = sRe[h]; tIm[h] = sIm[h];
        tRe[size - h] = sRe[kTableSize - h]; tIm[size - h] = sIm[kTableSize - h];
      }
      fftOfSize(size).transform(tRe, tIm, true);
      const dst = table.frameOffset(level, f);
      for (let i = 0; i < size; ++i) data[dst + i] = tRe[i] / kTableSize;
      data[dst + size] = data[dst];
    }
  }

  if (!framesDiffer)
    for (let level = 0; level < kNumMipLevels; ++level) {
      const len = Wavetable.size(level) + 1, src = table.frameOffset(level, 0);
      for (let f = 1; f < numFrames; ++f) data.copyWithin(table.frameOffset(level, f), src, src + len);
    }
  return table;
}

export function render(rq) {
  const startTime = (typeof performance !== 'undefined' ? performance : Date).now();
  const out = new RenderResult();
  out.serial = rq.serial;
  out.mode = rq.mode;
  out.live = rq.live;

  const frames = clampFrameCount(rq.numFrames);
  out.numFrames = frames;
  const root = rq.root ? rq.root : makeEmpty();

  const prog = compileProgram(root, rq.params, rq.live, rq.extraRoots);
  const spectral = rq.mode === Mode.Spectral;
  const n = spectral ? kSpectralBins : kTableSize;
  const varRegs = variableRegisters(n, spectral);

  const outReg = prog.outRegister;
  const audioReg = registerFor(prog, rq.audioNodeId);
  const viewReg = registerFor(prog, rq.viewNodeId);

  out.viewNodeId = (rq.viewNodeId !== 0 && prog.nodeRegister.has(rq.viewNodeId)) ? rq.viewNodeId : root.id;
  out.usesFrame = prog.usesFrame;
  out.liveMask = prog.liveMask;

  for (const id of prog.nodeRegister.keys()) out.thumbnails.set(id, new Float32Array(frames * kThumbSize));

  const audioWaves = new Float64Array(frames * kTableSize);
  let outputWaves = new Float64Array(frames * kTableSize);
  const viewWaves = new Float64Array(frames * kTableSize);
  out.viewHarmonics = new Float32Array(frames * kViewHarmonics);
  out.viewPhases = new Float32Array(frames * kViewHarmonics);

  let audioPhases = null, outputPhases = null, viewPhaseTable = null;
  if (spectral) {
    audioPhases = spectralPhases(nodeFor(prog, rq, root, rq.audioNodeId));
    outputPhases = spectralPhases(root);
    viewPhaseTable = spectralPhases(nodeFor(prog, rq, root, rq.viewNodeId));
  }

  const framesToCompute = prog.usesFrame ? frames : 1;
  const regs = new Float64Array(prog.numRegisters * n);
  regs.set(varRegs);
  fillDrawnRegisters(prog, regs, n, spectral);
  const bufRe = new Float64Array(kTableSize), bufIm = new Float64Array(kTableSize);

  const extract = (reg, dest, destOff, phases) => {
    const src = reg * n;
    if (spectral) synthesize(bufRe, bufIm, regs, src, n, dest, destOff, phases);
    else for (let i = 0; i < kTableSize; ++i) dest[destOff + i] = sanitize(regs[src + i]);
  };

  const thumbEntries = [...prog.nodeRegister.entries()].map(([id, reg]) => [out.thumbnails.get(id), reg]);
  const outSameAsAudio = outReg === audioReg && sameArray(outputPhases, audioPhases);
  const viewSameAsAudio = viewReg === audioReg && sameArray(viewPhaseTable, audioPhases);
  const viewSameAsOut = viewReg === outReg && sameArray(viewPhaseTable, outputPhases);

  for (let f = 0; f < framesToCompute; ++f) {
    const frameValue = frames > 1 ? f / (frames - 1) : 0.0;
    regs.fill(frameValue, RegFrame * n, RegFrame * n + n);
    runProgram(prog, regs, n, spectral);

    const o = f * kTableSize;
    extract(audioReg, audioWaves, o, audioPhases);
    if (outSameAsAudio) outputWaves.set(audioWaves.subarray(o, o + kTableSize), o); else extract(outReg, outputWaves, o, outputPhases);
    if (viewSameAsAudio) viewWaves.set(audioWaves.subarray(o, o + kTableSize), o);
    else if (viewSameAsOut) viewWaves.set(outputWaves.subarray(o, o + kTableSize), o);
    else extract(viewReg, viewWaves, o, viewPhaseTable);

    const ho = f * kViewHarmonics;
    if (spectral) {
      const amps = viewReg * n;
      for (let h = 1; h <= kViewHarmonics; ++h) {
        const a = sanitize(regs[amps + h - 1]);
        out.viewHarmonics[ho + h - 1] = Math.abs(a);
        const p = h <= kDrawnHarmonics ? viewPhaseTable[h - 1] : 0.0;
        out.viewPhases[ho + h - 1] = wrapPhase(a < 0.0 ? p + 0.5 : p);
      }
    } else {
      analyse(bufRe, bufIm, viewWaves, o, out.viewHarmonics, out.viewPhases, ho, kViewHarmonics);
    }

    const span = spectral ? kThumbHarmonics : n;
    for (const [thumb, reg] of thumbEntries) {
      const src = reg * n, to = f * kThumbSize;
      for (let i = 0; i < kThumbSize; ++i) thumb[to + i] = sanitize(regs[src + Math.trunc(i * span / kThumbSize)]);
    }
  }

  if (framesToCompute === 1) {
    for (let f = 1; f < frames; ++f) {
      audioWaves.copyWithin(f * kTableSize, 0, kTableSize);
      outputWaves.copyWithin(f * kTableSize, 0, kTableSize);
      viewWaves.copyWithin(f * kTableSize, 0, kTableSize);
      out.viewHarmonics.copyWithin(f * kViewHarmonics, 0, kViewHarmonics);
      out.viewPhases.copyWithin(f * kViewHarmonics, 0, kViewHarmonics);
      for (const thumb of out.thumbnails.values()) thumb.copyWithin(f * kThumbSize, 0, kThumbSize);
    }
  }

  const stats = applySafeOutput(audioWaves, frames, rq.safeOutput);
  out.outputGain = stats.gain;
  out.outputDc = stats.dc;
  out.rawPeak = stats.rawPeak;
  out.silent = stats.rawPeak < 1.0e-6;

  if (outReg === audioReg) outputWaves = Float64Array.from(audioWaves);
  else applySafeOutput(outputWaves, frames, rq.safeOutput);

  out.viewFrames = decimate(viewWaves, frames);
  out.outputFrames = decimate(outputWaves, frames);
  for (const v of out.viewFrames) out.viewPeak = Math.max(out.viewPeak, Math.abs(v));

  if (rq.buildTable) out.table = buildWavetable(audioWaves, frames, prog.usesFrame);

  if (rq.sweepParam) {
    const sweepWaves = new Float64Array(kSweepSteps * kTableSize);
    for (let s = 0; s < kSweepSteps; ++s) {
      const params = new Map(rq.params);
      params.set(rq.sweepParam, rq.sweepMin + (rq.sweepMax - rq.sweepMin) * s / (kSweepSteps - 1));
      const sp = compileProgram(root, params, rq.live, rq.extraRoots);
      const sr = new Float64Array(sp.numRegisters * n);
      sr.set(varRegs);
      fillDrawnRegisters(sp, sr, n, spectral);
      sr.fill(rq.sweepFrame, RegFrame * n, RegFrame * n + n);
      runProgram(sp, sr, n, spectral);
      const src = registerFor(sp, rq.viewNodeId) * n;
      if (spectral) synthesize(bufRe, bufIm, sr, src, n, sweepWaves, s * kTableSize, viewPhaseTable);
      else for (let i = 0; i < kTableSize; ++i) sweepWaves[s * kTableSize + i] = sanitize(sr[src + i]);
    }
    out.sweepFrames = decimate(sweepWaves, kSweepSteps);
  }

  out.renderMilliseconds = (typeof performance !== 'undefined' ? performance : Date).now() - startTime;
  return out;
}
