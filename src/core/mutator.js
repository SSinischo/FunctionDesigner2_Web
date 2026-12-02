// Port of src/core/Mutator.{h,cpp}: meaningful variations of a formula.
import {
  NodeKind, makeCall, makeOperator, makeNumber, makeVariable, makeEmpty, cloneTree, findSlot, countNodes, Slot,
} from './node.js';
import { Library, Category } from './library.js';
import { formatNumber, toText } from './printer.js';
import { compileProgram, runProgram, fillDrawnRegisters, randomForIndex, RegPhase, RegFrame, RegHarmonic, RegRand } from './compiler.js';
import { Mode, kTableSize } from './types.js';

const kFingerprintHarmonics = 64; // harmonics a spectral fingerprint evaluates
import { clamp, cround, MT19937, Ref, f32 } from './util.js';

export const SweepShape = Object.freeze({ Ramp: 0, Peak: 1, Dip: 2, Rise: 3, Fall: 4 });

export class SweepProfile {
  constructor(init = {}) {
    this.shape = SweepShape.Ramp; this.reversed = false; this.center = 0.5; this.width = 0.25; this.curve = 0.5;
    Object.assign(this, init);
  }
  clone() { return new SweepProfile(this); }
  equals(o) {
    return o && this.shape === o.shape && this.reversed === o.reversed && this.center === o.center
      && this.width === o.width && this.curve === o.curve;
  }
}

export const kFingerprintSize = 256;
export const kFingerprintFrames = 8;
export const kPreviewFrames = 32;

export const MutateFocus = Object.freeze({ Shape: 0, Motion: 1, Any: 2 });

export class Variation {
  constructor() {
    this.root = null; this.description = ''; this.category = ''; this.preview = []; this.change = []; this.motion = 0;
    this.scopeNodeId = 0; this.hasSweep = false; this.sweepProfile = new SweepProfile(); this.motionNodeIds = [];
    this.baseDescription = '';
  }
  copy() {
    const v = new Variation();
    Object.assign(v, this);
    v.sweepProfile = this.sweepProfile.clone();
    v.motionNodeIds = this.motionNodeIds.slice();
    return v;
  }
}

export class MutateOptions {
  constructor() {
    this.mode = Mode.Waveform; this.params = new Map(); this.scopeId = 0; this.focus = MutateFocus.Shape;
    this.count = 8; this.seed = 1; this.fresh = false; this.profile = null;
  }
}

let sines = null;
function sineTable() {
  if (!sines) {
    sines = new Float64Array(kFingerprintHarmonics * kFingerprintSize);
    const twoPi = 6.28318530717958647692;
    for (let h = 1; h <= kFingerprintHarmonics; ++h)
      for (let i = 0; i < kFingerprintSize; ++i)
        sines[(h - 1) * kFingerprintSize + i] = Math.sin(twoPi * h * i / kFingerprintSize);
  }
  return sines;
}

/** Returns a Float32Array (empty when silent or flat). With `out`, sets out.invalid. */
export function fingerprint(root, mode, params, out = null, frames = kFingerprintFrames) {
  frames = Math.max(2, frames);
  const spectral = mode === Mode.Spectral;
  const n = spectral ? kFingerprintHarmonics : kFingerprintSize;
  const prog = compileProgram(root, params);
  const regs = new Float64Array(prog.numRegisters * n);
  const tab = sineTable();
  for (let i = 0; i < n; ++i) {
    regs[RegPhase * n + i] = i / n;
    regs[RegHarmonic * n + i] = spectral ? i + 1 : 1.0;
    regs[RegRand * n + i] = randomForIndex(i * (kTableSize / kFingerprintSize));
  }
  fillDrawnRegisters(prog, regs, n, spectral);
  const res = new Float32Array(frames * kFingerprintSize);
  let bad = 0;
  for (let f = 0; f < frames; ++f) {
    regs.fill(f / (frames - 1), RegFrame * n, RegFrame * n + n);
    runProgram(prog, regs, n, spectral);
    const src = prog.outRegister * n;
    const dst = f * kFingerprintSize;
    if (spectral) {
      for (let h = 1; h <= n; ++h) {
        let a = regs[src + h - 1];
        if (!Number.isFinite(a)) { ++bad; a = 0.0; }
        if (a === 0) continue;
        const row = (h - 1) * kFingerprintSize;
        for (let i = 0; i < kFingerprintSize; ++i) res[dst + i] += a * tab[row + i];
      }
    } else {
      for (let i = 0; i < kFingerprintSize; ++i) {
        let v = regs[src + i];
        if (!Number.isFinite(v) || Math.abs(v) > 1.0e6) { ++bad; v = 0.0; }
        res[dst + i] = v;
      }
    }
  }
  if (out) out.invalid = bad > Math.trunc((frames * n) / 100);
  let peak = 0;
  for (let f = 0; f < frames; ++f) {
    const o = f * kFingerprintSize;
    let mean = 0.0;
    for (let i = 0; i < kFingerprintSize; ++i) mean += res[o + i];
    mean /= kFingerprintSize;
    for (let i = 0; i < kFingerprintSize; ++i) {
      res[o + i] -= mean;
      peak = Math.max(peak, Math.abs(res[o + i]));
    }
  }
  if (peak < 1.0e-5) return new Float32Array(0);
  for (let i = 0; i < res.length; ++i) res[i] /= peak;
  return res;
}

export function previewOf(root, mode, params) { return fingerprint(root, mode, params, null, kPreviewFrames); }

export function harmonicRichness(fp, frames = kFingerprintFrames) {
  if (fp.length < frames * kFingerprintSize) return 0;
  const tab = sineTable();
  const maxH = Math.min(kFingerprintHarmonics, kFingerprintSize / 2 - 1);
  let best = 0;
  const mag = new Float64Array(128);
  for (let f = 0; f < frames; ++f) {
    const w = f * kFingerprintSize;
    mag.fill(0);
    let loudest = 0.0;
    for (let h = 1; h <= maxH; ++h) {
      const row = (h - 1) * kFingerprintSize;
      let re = 0.0, im = 0.0;
      for (let i = 0; i < kFingerprintSize; ++i) {
        const ci = (h * i + kFingerprintSize / 4) % kFingerprintSize;
        im += fp[w + i] * tab[row + i];
        re += fp[w + i] * tab[ci];
      }
      mag[h] = Math.sqrt(re * re + im * im);
      loudest = Math.max(loudest, mag[h]);
    }
    if (loudest <= 0.0) continue;
    let count = 0;
    for (let h = 1; h <= maxH; ++h) if (mag[h] > loudest * 0.03) ++count;
    best = Math.max(best, count);
  }
  return best;
}

export function changeAcrossFrames(preview, base) {
  const out = new Float32Array(kPreviewFrames).fill(1);
  const need = kPreviewFrames * kFingerprintSize;
  if (!preview || !base || preview.length < need || base.length < need) return out;
  for (let f = 0; f < kPreviewFrames; ++f) {
    const o = f * kFingerprintSize;
    let ea = 0.0, eb = 0.0;
    for (let i = 0; i < kFingerprintSize; ++i) { ea += preview[o + i] * preview[o + i]; eb += base[o + i] * base[o + i]; }
    const ra = Math.sqrt(ea / kFingerprintSize), rb = Math.sqrt(eb / kFingerprintSize);
    if (ra < 1.0e-4 || rb < 1.0e-4) { out[f] = (ra < 1.0e-4 && rb < 1.0e-4) ? 0 : 1; continue; }
    let same = 0.0, flipped = 0.0;
    for (let i = 0; i < kFingerprintSize; ++i) {
      const x = preview[o + i] / ra, y = base[o + i] / rb;
      same += (x - y) * (x - y);
      flipped += (x + y) * (x + y);
    }
    const d = 0.5 * Math.sqrt(Math.min(same, flipped) / kFingerprintSize);
    out[f] = clamp(Math.sqrt(d / 0.6), 0.0, 1.0);
  }
  return out;
}

export function sweepProfileAt(p, frame) {
  frame = clamp(frame, 0.0, 1.0);
  switch (p.shape) {
    case SweepShape.Ramp: {
      const x = p.reversed ? 1.0 - frame : frame;
      return Math.pow(x, Math.pow(4.0, 2.0 * p.curve - 1.0));
    }
    case SweepShape.Peak:
    case SweepShape.Dip: {
      const z = (frame - p.center) / Math.max(Math.abs(p.width), 0.01);
      const bump = Math.exp(-z * z);
      return p.shape === SweepShape.Peak ? bump : 1.0 - bump;
    }
    case SweepShape.Rise: {
      const start = clamp(p.center, 0.0, 0.95);
      return clamp((frame - start) / (1.0 - start), 0.0, 1.0);
    }
    case SweepShape.Fall:
      return 1.0 - clamp(frame / clamp(p.center, 0.05, 1.0), 0.0, 1.0);
  }
  return frame;
}

export function profileSwaps(p) {
  return (p.shape === SweepShape.Ramp && p.reversed) || p.shape === SweepShape.Dip || p.shape === SweepShape.Fall;
}

function shapeDistance(a, b) {
  if (a.length !== b.length || a.length === 0) return 1.0;
  let same = 0.0, flipped = 0.0;
  for (let i = 0; i < a.length; ++i) {
    same += (a[i] - b[i]) * (a[i] - b[i]);
    flipped += (a[i] + b[i]) * (a[i] + b[i]);
  }
  return Math.sqrt(Math.min(same, flipped) / a.length);
}

function sliceDistance(a, ao, b, bo, count) {
  let same = 0.0, flipped = 0.0;
  for (let i = 0; i < count; ++i) {
    const x = a[ao + i], y = b[bo + i];
    same += (x - y) * (x - y);
    flipped += (x + y) * (x + y);
  }
  return Math.sqrt(Math.min(same, flipped) / count);
}

function roundNice(v) {
  if (Math.abs(v) >= 10.0) return cround(v);
  return cround(v * 100.0) / 100.0;
}

function makeMotionEnvelope(base, target, p) {
  switch (p.shape) {
    case SweepShape.Ramp: {
      if (p.reversed) { const t = base; base = target; target = t; }
      if (Math.abs(p.curve - 0.5) < 1e-6) return makeCall('sweep', [base, target]);
      return makeCall('sweep', [base, target, makeNumber(roundNice(p.curve))]);
    }
    case SweepShape.Peak:
      return makeCall('peak', [base, target, makeNumber(roundNice(p.center)), makeNumber(roundNice(p.width))]);
    case SweepShape.Dip:
      return makeCall('peak', [target, base, makeNumber(roundNice(p.center)), makeNumber(roundNice(p.width))]);
    case SweepShape.Rise:
      return makeCall('fade', [base, target, makeNumber(roundNice(clamp(p.center, 0.0, 0.95))), makeNumber(1.0)]);
    case SweepShape.Fall:
      return makeCall('fade', [target, base, makeNumber(0.0), makeNumber(roundNice(clamp(p.center, 0.05, 1.0)))]);
  }
  return makeCall('sweep', [base, target]);
}

function makeMotionMorph(origWave, mutWave, p) {
  if (p.shape === SweepShape.Ramp && Math.abs(p.curve - 0.5) < 1e-6) {
    if (p.reversed) return makeCall('morph', [mutWave, origWave]);
    return makeCall('morph', [origWave, mutWave]);
  }
  const env = makeMotionEnvelope(makeNumber(0.0), makeNumber(1.0), p);
  return makeCall('mix', [origWave, mutWave, env]);
}

/** Every slot in the subtree held by `ref` (a Ref/Slot with .v): { s: Slot, parent, index }. */
function collectSlots(ref, parent, index, out) {
  out.push({ s: ref, parent, index });
  const n = ref.v;
  for (let i = 0; i < n.children.length; ++i) collectSlots(new Slot(n.children, i), n, i, out);
}

const isCallOrOp = (n) => n.kind === NodeKind.Call || n.kind === NodeKind.Operator;
const ARROW = ' → ';

class Mutations {
  constructor(rng, mode) {
    this.rng = rng; this.mode = mode; this.lib = Library.instance();
    this.kinds = [];
    this.activeProfile = new SweepProfile();
    this.usedSweep = false;
    this.motionNodeIds = [];
    this.profileLocked = false;
    this.lastStarter = '';
  }

  uniform(lo, hi) { return this.rng.uniform(lo, hi); }
  integer(lo, hi) { return this.rng.uniformInt(lo, hi); }
  chance(p) { return this.uniform(0.0, 1.0) < p; }
  pickFrom(v) { return v[this.integer(0, v.length - 1)]; }
  filter(slots, pred) { return slots.filter(pred); }

  fadeIn(origWave, mutWave) { return this.morphWaves(origWave, mutWave); }

  enhancerTable() {
    return [
      [2.4, 'shape', (s) => this.wrapShaper(s)],
      [1.8, 'phase', (s) => this.warpPhase(s)],
      [1.4, 'harmonic', (s, sc) => this.addHarmonic(sc)],
      [1.2, 'selfMod', (s) => this.addSelfMod(s)],
      [1.0, 'symmetry', (s) => this.mutateSymmetry(s)],
      [0.9, 'window', (s) => this.applyWindow(s)],
      [0.9, 'ring', (s) => this.ringWithStarter(s)],
      [0.8, 'layer', (s, sc) => this.addLayer(sc)],
    ];
  }

  freshSound(scope, withMotion) {
    const st = this.starter();
    const starterKind = st.kind;
    scope.v = st.node;
    let desc = st.name;
    if (desc) desc = desc[0].toUpperCase() + desc.slice(1);
    const savedKinds = this.kinds.slice();
    const r = this.uniform(0.0, 1.0);
    const enhancers = r < 0.15 ? 0 : (r < 0.65 ? 1 : 2);
    const enh = this.enhancerTable();
    const lowerFirst = (t) => {
      const up = (c) => c >= 'A' && c <= 'Z';
      if (t.length > 1 && up(t[0]) && !up(t[1])) t = t[0].toLowerCase() + t.slice(1);
      return t;
    };
    for (let i = 0; i < enhancers; ++i) {
      const d = this.applyFrom(scope, enh);
      if (d) desc += ', ' + lowerFirst(d);
    }
    if (withMotion) {
      const moves = this.motionTable().filter((e) => e[1] !== 'range');
      const d = this.applyFrom(scope, moves);
      if (d) desc += ', ' + lowerFirst(d);
    }
    this.kinds = savedKinds;
    this.kinds.push('fresh:' + starterKind);
    this.lastStarter = starterKind;
    return desc;
  }

  randomSweepProfile() {
    const p = new SweepProfile();
    const roll = this.uniform(0.0, 1.0);
    if (roll < 0.24) { p.shape = SweepShape.Ramp; p.reversed = false; p.curve = this.pickFrom([0.5, 0.5, 0.25, 0.75]); }
    else if (roll < 0.48) { p.shape = SweepShape.Ramp; p.reversed = true; p.curve = this.pickFrom([0.5, 0.5, 0.25, 0.75]); }
    else if (roll < 0.68) { p.shape = SweepShape.Peak; p.center = 0.5; p.width = this.pickFrom([0.16, 0.25, 0.38]); }
    else if (roll < 0.79) { p.shape = SweepShape.Peak; p.center = this.pickFrom([0.25, 0.30]); p.width = this.pickFrom([0.15, 0.22]); }
    else if (roll < 0.90) { p.shape = SweepShape.Peak; p.center = this.pickFrom([0.70, 0.75]); p.width = this.pickFrom([0.15, 0.22]); }
    else { p.shape = SweepShape.Dip; p.center = this.pickFrom([0.5, 0.5, 0.28, 0.72]); p.width = this.pickFrom([0.18, 0.25, 0.36]); }
    return p;
  }

  shapeTable() {
    return [
      [2.5, 'nudge', (s) => this.nudgeNumber(s)],
      [2.0, 'swap', (s) => this.swapFunction(s)],
      [2.2, 'shape', (s) => this.wrapShaper(s)],
      [1.5, 'layer', (s, sc) => this.addLayer(sc)],
      [1.6, 'harmonic', (s, sc) => this.addHarmonic(sc)],
      [1.6, 'phase', (s) => this.warpPhase(s)],
      [1.2, 'window', (s) => this.applyWindow(s)],
      [1.2, 'selfMod', (s) => this.addSelfMod(s)],
      [1.2, 'symmetry', (s) => this.mutateSymmetry(s)],
      [1.0, 'fill', (s) => this.fillEmpty(s)],
      [3.0, 'seed', (s) => this.seedEmpty(s)],
      [1.1, 'ring', (s) => this.ringWithStarter(s)],
      [0.6, 'replace', (s) => this.replaceBranch(s)],
      [0.6, 'simplify', (s) => this.simplifyBranch(s)],
    ];
  }

  motionTable() {
    return [
      [2.0, 'sweep', (s) => this.addMotion(s)],
      [1.3, 'wobble', (s) => this.addWobble(s)],
      [2.2, 'morph', (s, sc) => this.morphToVariant(sc)],
      [2.0, 'sweepShape', (s) => this.sweepShaper(s)],
      [1.6, 'sweepPhase', (s) => this.sweepPhase(s)],
      [1.6, 'sweepLayer', (s, sc) => this.sweepAddLayer(sc)],
      [1.2, 'sweepWindow', (s) => this.sweepWindow(s)],
      [1.2, 'sweepSelfMod', (s) => this.sweepSelfMod(s)],
      [1.2, 'sweepOsc', (s) => this.sweepOscParam(s)],
      [1.0, 'range', (s) => this.changeMotionRange(s)],
    ];
  }

  apply(scope, focus) {
    if (scope.v.kind === NodeKind.Empty)
      return this.freshSound(scope, focus === MutateFocus.Motion || (focus === MutateFocus.Any && this.chance(0.5)));
    let table = [];
    if (focus !== MutateFocus.Motion) table = this.shapeTable();
    if (focus !== MutateFocus.Shape) table = table.concat(this.motionTable());
    return this.applyFrom(scope, table);
  }

  applyFrom(scope, table) {
    const slots = [];
    collectSlots(scope, null, 0, slots);
    if (scope.v.kind === NodeKind.Empty) {
      const d = this.seedEmpty(slots);
      if (d) { this.kinds.push('seed:' + this.lastStarter); return d; }
    }
    let total = 0.0;
    for (const t of table) total += t[0];
    for (let attempt = 0; attempt < 10; ++attempt) {
      let pick = this.uniform(0.0, total);
      for (const [weight, kind, fn] of table) {
        if (pick < weight) {
          this.lastStarter = '';
          const d = fn(slots, scope);
          if (d) {
            this.kinds.push(this.lastStarter === '' ? kind : kind + ':' + this.lastStarter);
            return d;
          }
          break;
        }
        pick -= weight;
      }
    }
    return '';
  }

  describeSlot(s) {
    if (!s.parent) return '';
    if (s.parent.kind === NodeKind.Call) {
      const spec = this.lib.argSpecFor(s.parent, s.index);
      if (spec) return s.parent.name + "'s " + spec.name + ': ';
    }
    return this.lib.displayName(s.parent) + ' input: ';
  }

  envelope(from, to) {
    const node = makeMotionEnvelope(this.numberNode(from), this.numberNode(to), this.activeProfile);
    this.motionNodeIds.push(node.id);
    this.usedSweep = true;
    return node;
  }

  morphWaves(origWave, mutWave) {
    const node = makeMotionMorph(origWave, mutWave, this.activeProfile);
    this.motionNodeIds.push(node.id);
    this.usedSweep = true;
    return node;
  }

  nudged(v) {
    if (v === 0) return roundNice(this.uniform(0.2, 0.8));
    const integral = v === Math.floor(v) && Math.abs(v) >= 1.0 && Math.abs(v) <= 64.0;
    if (integral) {
      const options = [v + 1, v - 1, v + 2, v * 2, cround(v / 2)];
      const valid = options.filter((o) => o !== v && o !== 0);
      return this.pickFrom(valid);
    }
    if (Math.abs(v) < 1.0) {
      for (let i = 0; i < 20; ++i) {
        const candidate = roundNice(this.uniform(0.05, 0.95)) * (v < 0 ? -1.0 : 1.0);
        if (Math.abs(candidate - v) > 0.15) return candidate;
      }
      return roundNice(v < 0 ? v + 0.3 : (v > 0.5 ? v - 0.3 : v + 0.3));
    }
    const factors = [0.5, 0.66, 1.5, 2.0];
    return roundNice(v * factors[this.integer(0, 3)]);
  }

  nudgeNumber(slots) {
    const nums = this.filter(slots, (s) => s.s.v.kind === NodeKind.Number);
    if (nums.length === 0) return '';
    const picked = this.pickFrom(nums);
    const node = picked.s.v;
    const before = node.number;
    node.number = this.nudged(before);
    if (node.number === before) return '';
    return this.describeSlot(picked) + formatNumber(before) + ARROW + formatNumber(node.number);
  }

  swapFunction(slots) {
    const calls = this.filter(slots, (s) => isCallOrOp(s.s.v) && !s.s.v.bypassed);
    if (calls.length === 0) return '';
    const node = this.pickFrom(calls).s.v;
    if (node.kind === NodeKind.Operator) {
      let options = [];
      if (node.name === '+') options = ['-', '*'];
      else if (node.name === '-') options = ['+'];
      else if (node.name === '*') options = ['+'];
      if (options.length === 0) return '';
      const before = this.lib.displayName(node);
      node.name = this.pickFrom(options);
      return 'Changed ' + before + ' to ' + this.lib.displayName(node);
    }
    const groups = [
      ['sine', 'saw', 'square', 'triangle'],
      ['fold', 'softclip', 'clip', 'bend', 'crush', 'rectify'],
      ['mix', 'ring', 'morph'],
      ['fm', 'sync', 'quantize', 'warp'],
      ['falloff', 'lowpass', 'highpass', 'formant', 'hollow'],
      ['lpf', 'hpf', 'bpf', 'notch'],
      ['phaser', 'flanger'],
      ['sin', 'cos'],
      ['tanh', 'atan'],
      ['floor', 'round', 'ceil'],
      ['min', 'max'],
      ['layer_add', 'layer_sub', 'layer_mix', 'layer_ring'],
    ];
    for (const g of groups) {
      if (!g.includes(node.name)) continue;
      const others = g.filter((name) => name !== node.name);
      const replacement = this.pickFrom(others);
      const def = this.lib.function(replacement);
      if (!def) return '';
      const oldDef = this.lib.function(node.name);
      const c = oldDef ? oldDef.category : -1;
      const keep = c === Category.Oscillator ? 2 : c === Category.Layer ? 3 : c === Category.Combiner ? 2
        : c === Category.Effect ? 4 : c === Category.Spectral ? 0 : 1;
      const kids = [];
      for (let i = 0; i < def.args.length; ++i) kids.push(i < keep && i < node.children.length ? node.children[i] : makeEmpty());
      const before = node.name;
      node.name = replacement;
      node.children = kids;
      return 'Swapped ' + before + ' for ' + replacement;
    }
    return '';
  }

  numberNode(v) { return makeNumber(roundNice(v)); }
  op(sym, a, b) { return makeOperator(sym, [a, b]); }

  wrapShaper(slots) {
    const op = this.op.bind(this);
    if (this.mode === Mode.Spectral) {
      const targets = this.filter(slots, (s) => !s.s.v.isLeaf());
      if (targets.length === 0) return '';
      const slot = this.pickFrom(targets).s;
      switch (this.integer(0, 5)) {
        case 0: slot.v = op('*', slot.v, makeCall('lowpass', [this.numberNode(this.integer(4, 32)), makeEmpty()])); return 'Shaped the spectrum with lowpass';
        case 1: slot.v = op('*', slot.v, makeCall('hollow', [this.numberNode(this.uniform(0.5, 1.0))])); return 'Shaped the spectrum with hollow';
        case 2: slot.v = op('*', slot.v, makeCall('highpass', [this.numberNode(this.integer(2, 8)), makeEmpty()])); return 'Shaped the spectrum with highpass';
        case 3: slot.v = op('*', slot.v, makeCall('formant', [this.numberNode(this.integer(3, 20)), this.numberNode(this.integer(2, 6))])); return 'Shaped the spectrum with formant';
        case 4: {
          const bp = op('*', makeCall('lowpass', [this.numberNode(this.integer(10, 28)), makeEmpty()]),
            makeCall('highpass', [this.numberNode(this.integer(2, 8)), makeEmpty()]));
          slot.v = op('*', slot.v, bp);
          return 'Bandpassed the spectrum';
        }
        default: {
          const comb = op('+', this.numberNode(0.5), op('*', this.numberNode(0.5),
            makeCall('cos', [op('/', op('*', makeVariable('tau'), makeVariable('harmonic')), this.numberNode(this.integer(3, 10)))])));
          slot.v = op('*', slot.v, comb);
          return 'Notched the spectrum with a comb';
        }
      }
    }
    const targets = this.filter(slots, (s) => isCallOrOp(s.s.v));
    if (targets.length === 0) return '';
    const slot = this.pickFrom(targets).s;
    let wrapped, label;
    switch (this.integer(0, 6)) {
      case 0: wrapped = makeCall('fold', [slot.v, this.numberNode(this.uniform(0.2, 0.9))]); label = 'fold'; break;
      case 1: wrapped = makeCall('softclip', [slot.v, this.numberNode(this.uniform(0.2, 0.9))]); label = 'softclip'; break;
      case 2: wrapped = makeCall('clip', [slot.v, this.numberNode(this.uniform(0.2, 0.85))]); label = 'clip'; break;
      case 3: wrapped = makeCall('bend', [slot.v, this.numberNode(this.chance(0.5) ? this.uniform(0.15, 0.35) : this.uniform(0.65, 0.85))]); label = 'bend'; break;
      case 4: wrapped = makeCall('crush', [slot.v, this.numberNode(this.integer(2, 6))]); label = 'crush'; break;
      case 5: wrapped = makeCall('rectify', [slot.v]); label = 'rectify'; break;
      default: {
        const bias = (this.chance(0.5) ? 1.0 : -1.0) * this.uniform(0.2, 0.55);
        wrapped = makeCall(this.chance(0.5) ? 'softclip' : 'fold', [op('+', slot.v, this.numberNode(bias)), this.numberNode(this.uniform(0.25, 0.8))]);
        label = 'asymmetric ' + wrapped.name;
        break;
      }
    }
    slot.v = wrapped;
    return 'Wrapped part of the formula in ' + label;
  }

  randomOscillator() { return this.pickFrom(['sine', 'saw', 'square', 'triangle']); }

  oscillator(name, phase, cycles) {
    const kids = [phase || makeEmpty()];
    kids.push(cycles === 1.0 ? makeEmpty() : this.numberNode(cycles));
    if (name === 'square') kids.push(makeEmpty());
    return makeCall(name, kids);
  }

  waveStarter() {
    const op = this.op.bind(this), osc = this.randomOscillator();
    const S = (node, name, kind) => ({ node, name, kind });
    switch (this.integer(0, 15)) {
      case 0: { const k = this.pickFrom([1, 1, 2, 3]); return S(this.oscillator(osc, null, k), 'a ' + osc + ' wave', 'osc-' + osc); }
      case 1: return S(makeCall('square', [makeEmpty(), this.numberNode(this.integer(1, 2)), this.numberNode(this.uniform(0.06, 0.35))]), 'a narrow pulse wave', 'pulse');
      case 2: {
        let sum = this.oscillator('sine', null, 1);
        const count = this.integer(2, 4);
        for (let h = 0; h < count; ++h) sum = op('+', sum, op('*', this.numberNode(this.uniform(0.15, 0.7)), this.oscillator('sine', null, this.integer(2, 9))));
        return S(sum, 'a few sine harmonics added together', 'additive');
      }
      case 3: {
        const modOsc = this.pickFrom(['sine', 'triangle', 'saw']);
        return S(this.oscillator('sine', makeCall('fm', [makeVariable('phase'), this.oscillator(modOsc, null, this.integer(1, 5)), this.numberNode(this.uniform(0.1, 0.6))]), 1), 'an FM tone', 'fm');
      }
      case 4: return S(this.oscillator('saw', makeCall('sync', [makeVariable('phase'), this.numberNode(1.5 + 0.5 * this.integer(0, 6))]), 1), 'a hard-sync saw', 'sync');
      case 5: return S(op('*', this.oscillator(osc, null, 1), this.oscillator(this.randomOscillator(), null, this.integer(2, 7))), 'two waves multiplied (ring)', 'ring');
      case 6: return S(makeCall('mix', [this.oscillator(osc, null, 1), this.oscillator(this.randomOscillator(), null, this.integer(2, 6)), this.numberNode(this.uniform(0.25, 0.6))]), 'two waves blended', 'blend');
      case 7: {
        const shaper = this.pickFrom(['fold', 'softclip', 'bend']);
        const amount = shaper === 'bend' ? (this.chance(0.5) ? this.uniform(0.1, 0.3) : this.uniform(0.7, 0.9)) : this.uniform(0.3, 0.9);
        return S(makeCall(shaper, [this.oscillator(osc, null, 1), this.numberNode(amount)]), 'a ' + osc + ' through ' + shaper, 'shaped');
      }
      case 8: return S(this.oscillator(osc, makeCall('quantize', [makeVariable('phase'), this.numberNode(this.integer(4, 16))]), 1), 'a stepped ' + osc, 'stepped');
      case 9: return S(this.oscillator(osc, makeCall('warp', [makeVariable('phase'), this.numberNode(this.chance(0.5) ? this.uniform(0.1, 0.3) : this.uniform(0.7, 0.9))]), 1), 'a phase-warped ' + osc, 'warped');
      case 10: return S(op('*', this.oscillator('sine', null, this.integer(3, 12)), op('^', op('-', this.numberNode(1), makeVariable('phase')), this.numberNode(this.uniform(1.0, 4.0)))), 'a decaying burst of sine cycles', 'burst');
      case 11: return S(op('*', this.oscillator('sine', null, this.integer(3, 10)), op('^', makeCall('sin', [op('*', makeVariable('pi'), makeVariable('phase'))]), this.numberNode(this.uniform(1.5, 4.0)))), 'a vocal formant wave', 'formant');
      case 12: return S(makeCall('fold', [op('+', this.oscillator(osc, null, 1), this.numberNode(this.uniform(0.25, 0.55))), this.numberNode(this.uniform(0.3, 0.8))]), 'an asymmetric folded ' + osc, 'asymFold');
      case 13: return S(makeCall('rectify', [this.oscillator(this.pickFrom(['saw', 'sine', 'triangle']), null, this.integer(1, 2))]), 'a rectified wave', 'rectified');
      case 14: return S(makeCall('if', [op('<', makeVariable('phase'), this.numberNode(this.uniform(0.3, 0.7))), this.oscillator(osc, null, 1), this.oscillator(this.randomOscillator(), null, this.integer(2, 5))]), 'a split-cycle hybrid wave', 'split');
      default: return S(makeCall('steps', [makeEmpty(), this.numberNode(this.integer(6, 32))]), 'random steps', 'steps');
    }
  }

  spectralStarter() {
    const op = this.op.bind(this);
    const S = (node, name, kind) => ({ node, name, kind });
    const falloff = (lo, hi) => makeCall('falloff', [this.numberNode(this.uniform(lo, hi))]);
    switch (this.integer(0, 12)) {
      case 0: return S(falloff(0.5, 2.2), 'a simple harmonic slope', 'slope');
      case 1: return S(op('*', makeCall('hollow', [makeEmpty()]), falloff(0.7, 1.6)), 'odd harmonics only (hollow)', 'hollow');
      case 2: return S(op('*', falloff(0.4, 1.2), makeCall('lowpass', [this.numberNode(this.integer(4, 24)), this.numberNode(this.integer(1, 4))])), 'a filtered slope', 'lowpass');
      case 3: return S(op('*', falloff(0.8, 1.3), op('+', op('+', this.numberNode(0.15), makeCall('formant', [this.numberNode(this.integer(3, 8)), this.numberNode(this.integer(1, 3))])),
        op('*', this.numberNode(this.uniform(0.4, 0.9)), makeCall('formant', [this.numberNode(this.integer(10, 24)), this.numberNode(this.integer(2, 4))])))), 'a vowel (two formants)', 'vowel');
      case 4: return S(op('*', makeCall('highpass', [this.numberNode(this.integer(3, 10)), makeEmpty()]), falloff(0.5, 1.2)), 'a thin, airy spectrum', 'highpass');
      case 5: {
        const notches = op('+', this.numberNode(0.5), op('*', this.numberNode(0.5),
          makeCall('cos', [op('/', op('*', makeVariable('tau'), makeVariable('harmonic')), this.numberNode(this.integer(3, 9)))])));
        return S(op('*', falloff(0.6, 1.4), notches), 'a comb (notched) spectrum', 'comb');
      }
      case 6: return S(op('*', falloff(0.6, 1.5), makeCall('abs', [makeCall('noise', [op('+', makeVariable('harmonic'), this.numberNode(this.integer(1, 99) * 37))])])), 'a random spectrum', 'random');
      case 7: return S(makeCall('formant', [this.numberNode(this.integer(2, 12)), this.numberNode(this.uniform(0.6, 3.0))]), 'a single resonance', 'resonance');
      case 8: return S(op('*', falloff(0.7, 1.5), op('-', this.numberNode(1), op('*', this.numberNode(this.uniform(0.4, 0.9)), makeCall('even', [makeVariable('harmonic')])))), 'a partly hollow slope', 'partlyHollow');
      case 9: return S(op('*', makeCall('lowpass', [this.numberNode(this.integer(12, 30)), this.numberNode(2)]), makeCall('highpass', [this.numberNode(this.integer(2, 8)), this.numberNode(2)])), 'a bandpassed spectrum', 'bandpass');
      case 10: return S(op('+', makeCall('formant', [this.numberNode(this.integer(1, 4)), this.numberNode(this.uniform(0.6, 1.5))]),
        op('*', this.numberNode(this.uniform(0.4, 0.9)), makeCall('formant', [this.numberNode(this.integer(7, 19)), this.numberNode(this.uniform(0.8, 2.0))]))), 'a metallic bell spectrum', 'bell');
      case 11: return S(op('*', makeCall('even', [makeVariable('harmonic')]), falloff(0.6, 1.5)), 'even harmonics only', 'evenOnly');
      default: return S(makeCall('lowpass', [this.numberNode(this.integer(6, 40)), this.numberNode(4)]), 'a flat, buzzy spectrum with a cutoff', 'flat');
    }
  }

  starter() { return this.mode === Mode.Spectral ? this.spectralStarter() : this.waveStarter(); }

  seedEmpty(slots) {
    const empties = this.filter(slots, (s) => {
      if (s.s.v.kind !== NodeKind.Empty) return false;
      if (!s.parent) return true;
      const spec = this.lib.argSpecFor(s.parent, s.index);
      if (spec && spec.name === 'phase') return false;
      return !spec || !spec.defaultTree || spec.defaultTree.kind !== NodeKind.Number;
    });
    if (empties.length === 0) return '';
    const picked = this.pickFrom(empties);
    const st = this.starter();
    this.lastStarter = st.kind;
    picked.s.v = st.node;
    return 'Started with ' + st.name;
  }

  addLayer(scope) {
    if (scope.v.kind === NodeKind.Empty) return '';
    const st = this.starter();
    this.lastStarter = st.kind;
    const amount = roundNice(this.uniform(0.2, 0.5));
    if (this.mode === Mode.Spectral) {
      scope.v = this.op('+', scope.v, this.op('*', this.numberNode(amount), st.node));
      return 'Added ' + st.name;
    }
    scope.v = makeCall('mix', [scope.v, st.node, this.numberNode(amount)]);
    return 'Mixed in ' + st.name;
  }

  ringWithStarter(slots) {
    const targets = this.filter(slots, (s) => isCallOrOp(s.s.v));
    if (targets.length === 0) return '';
    const slot = this.pickFrom(targets).s;
    if (this.mode === Mode.Spectral) {
      const st = this.spectralStarter();
      this.lastStarter = st.kind;
      slot.v = this.op('*', slot.v, st.node);
      return 'Shaped part of the spectrum by ' + st.name;
    }
    const osc = this.randomOscillator();
    slot.v = this.op('*', slot.v, this.oscillator(osc, null, this.integer(2, 8)));
    this.lastStarter = osc;
    return 'Multiplied part of the formula by a ' + osc + ' (ring)';
  }

  replaceBranch(slots) {
    const targets = this.filter(slots, (s) => s.parent && isCallOrOp(s.s.v));
    if (targets.length === 0) return '';
    const slot = this.pickFrom(targets).s;
    const before = toText(slot.v);
    const st = this.starter();
    this.lastStarter = st.kind;
    slot.v = st.node;
    return 'Replaced ' + (before.length > 20 ? before.substring(0, 18) + '...' : before) + ' with ' + st.name;
  }

  addHarmonic(scope) {
    const op = this.op.bind(this);
    if (scope.v.kind === NodeKind.Empty) return '';
    if (this.mode === Mode.Spectral) {
      if (this.chance(0.65)) {
        const center = this.integer(2, 24);
        const width = roundNice(this.uniform(1.0, 4.0));
        const amt = roundNice(this.uniform(0.25, 0.8));
        scope.v = op('+', scope.v, op('*', this.numberNode(amt), makeCall('formant', [this.numberNode(center), this.numberNode(width)])));
        return 'Boosted harmonics around #' + center;
      }
      const cutOdd = this.chance(0.5);
      const amt = roundNice(this.uniform(0.4, 0.9));
      scope.v = op('*', scope.v, op('-', this.numberNode(1), op('*', this.numberNode(amt), makeCall(cutOdd ? 'odd' : 'even', [makeVariable('harmonic')]))));
      return cutOdd ? 'Dipped odd harmonics' : 'Dipped even harmonics';
    }
    const h = this.pickFrom([2, 3, 4, 5, 6, 7]);
    const osc = this.chance(0.7) ? 'sine' : 'triangle';
    const amt = roundNice(this.uniform(0.2, 0.55));
    scope.v = op('+', scope.v, op('*', this.numberNode(amt), this.oscillator(osc, null, h)));
    return 'Layered harmonic ' + h + ' (' + osc + ')';
  }

  applyWindow(slots) {
    const op = this.op.bind(this);
    if (this.mode === Mode.Spectral) return '';
    const targets = this.filter(slots, (s) => isCallOrOp(s.s.v));
    if (targets.length === 0) return '';
    const slot = this.pickFrom(targets).s;
    const power = roundNice(this.uniform(1.2, 3.5));
    switch (this.integer(0, 2)) {
      case 0:
        slot.v = op('*', slot.v, op('^', makeCall('sin', [op('*', makeVariable('pi'), makeVariable('phase'))]), this.numberNode(power)));
        return 'Windowed the cycle with a bell curve';
      case 1:
        slot.v = op('*', slot.v, op('^', op('-', this.numberNode(1), makeVariable('phase')), this.numberNode(power)));
        return 'Tapered the cycle with a decay curve';
      default:
        slot.v = op('*', slot.v, op('^', makeVariable('phase'), this.numberNode(power)));
        return 'Tapered the cycle with a rising curve';
    }
  }

  addSelfMod(slots) {
    const op = this.op.bind(this);
    if (this.mode === Mode.Spectral) return '';
    const targets = this.filter(slots, (s) => isCallOrOp(s.s.v));
    if (targets.length === 0) return '';
    const slot = this.pickFrom(targets).s;
    if (this.chance(0.55)) {
      const amt = roundNice(this.uniform(0.15, 0.65));
      slot.v = this.oscillator('sine', makeCall('fm', [makeVariable('phase'), slot.v, this.numberNode(amt)]), 1);
      return "Fed the wave into a sine's phase (self-FM)";
    }
    const h = this.integer(2, 7);
    const amt = roundNice(this.uniform(0.35, 0.85));
    slot.v = op('*', slot.v, op('+', this.numberNode(1), op('*', this.numberNode(amt), this.oscillator('sine', null, h))));
    return 'Added AM sidebands at harmonic ' + h;
  }

  mutateSymmetry(slots) {
    const op = this.op.bind(this);
    const targets = this.filter(slots, (s) => isCallOrOp(s.s.v));
    if (targets.length === 0) return '';
    const slot = this.pickFrom(targets).s;
    if (this.mode === Mode.Spectral) {
      if (this.chance(0.5)) {
        const center = this.integer(3, 20);
        const width = roundNice(this.uniform(1.2, 4.0));
        const depth = roundNice(this.uniform(0.6, 1.0));
        slot.v = op('*', slot.v, op('-', this.numberNode(1), op('*', this.numberNode(depth), makeCall('formant', [this.numberNode(center), this.numberNode(width)]))));
        return 'Carved a spectral notch around harmonic ' + center;
      }
      const p = this.chance(0.5) ? roundNice(this.uniform(0.4, 0.7)) : roundNice(this.uniform(1.5, 2.4));
      slot.v = op('^', makeCall('abs', [slot.v]), this.numberNode(p));
      return p < 1.0 ? 'Flattened the spectrum (brighter)' : 'Sharpened the spectrum (more focused)';
    }
    if (this.chance(0.55)) {
      const split = roundNice(this.uniform(0.3, 0.7));
      const otherOsc = this.randomOscillator();
      slot.v = makeCall('if', [op('<', makeVariable('phase'), this.numberNode(split)), slot.v, this.oscillator(otherOsc, null, this.integer(1, 4))]);
      return 'Split the cycle with a ' + otherOsc + ' in the second half';
    }
    const negScale = roundNice(this.uniform(0.15, 0.55));
    const n = slot.v;
    slot.v = makeCall('if', [op('>', n, this.numberNode(0)), cloneTree(n, true), op('*', n, this.numberNode(negScale))]);
    return 'Made the wave asymmetric (even harmonics)';
  }

  simplifyBranch(slots) {
    if (slots.length < 7) return '';
    const targets = this.filter(slots, (s) => {
      const n = s.s.v;
      if (!isCallOrOp(n)) return false;
      if (n.children.length === 0 || !n.children[0]) return false;
      return !n.children[0].isLeaf();
    });
    if (targets.length === 0) return '';
    const slot = this.pickFrom(targets).s;
    const removed = this.lib.displayName(slot.v);
    slot.v = slot.v.children[0];
    return 'Simplified by unwrapping ' + removed;
  }

  static notMotionInput(s) {
    const n = s.s.v;
    if (n.kind !== NodeKind.Number || n.number === 0) return false;
    if (s.parent && s.parent.kind === NodeKind.Call && (s.parent.name === 'sweep' || s.parent.name === 'peak' || s.parent.name === 'wobble')) return false;
    return true;
  }

  addMotion(slots) {
    const nums = this.filter(slots, Mutations.notMotionInput);
    if (nums.length === 0) return '';
    const slot = this.pickFrom(nums).s;
    const v = slot.v.number;
    const integral = v === Math.floor(v) && Math.abs(v) >= 1.0;
    const ratios = [0.25, 0.5, 2.0, 3.0];
    let target = v * ratios[this.integer(0, 3)];
    if (integral) target = Math.max(1.0, cround(target));
    target = roundNice(target);
    if (target === v) return '';
    slot.v = this.envelope(v, target);
    return 'Swept ' + formatNumber(v) + ' ↔ ' + formatNumber(target);
  }

  phaseTargets(slots) {
    return this.filter(slots, (s) => {
      const n = s.s.v;
      if (n.kind === NodeKind.Variable && n.name === 'phase') return true;
      if (n.kind === NodeKind.Empty && s.parent && s.index === 0 && s.parent.kind === NodeKind.Call) {
        const f = this.lib.function(s.parent.name);
        if (f) return f.category === Category.Oscillator;
      }
      return false;
    });
  }

  warpPhase(slots) {
    const op = this.op.bind(this);
    if (this.mode === Mode.Spectral) return '';
    const targets = this.phaseTargets(slots);
    if (targets.length === 0) return '';
    const slot = this.pickFrom(targets).s;
    let warped, label;
    switch (this.integer(0, 5)) {
      case 0: {
        const modOsc = this.pickFrom(['sine', 'triangle', 'saw']);
        warped = makeCall('fm', [makeVariable('phase'), this.oscillator(modOsc, null, this.integer(1, 5)), this.numberNode(this.uniform(0.05, 0.45))]);
        label = 'fm (' + modOsc + ')';
        break;
      }
      case 1: warped = makeCall('sync', [makeVariable('phase'), this.numberNode(1.5 + 0.5 * this.integer(0, 5))]); label = 'sync'; break;
      case 2: warped = makeCall('warp', [makeVariable('phase'), this.numberNode(this.chance(0.5) ? this.uniform(0.15, 0.35) : this.uniform(0.65, 0.85))]); label = 'warp'; break;
      case 3: warped = makeCall('quantize', [makeVariable('phase'), this.numberNode(this.pickFrom([6, 8, 12, 16, 24]))]); label = 'quantize'; break;
      case 4: warped = makeCall('abs', [op('-', op('*', this.numberNode(2), makeVariable('phase')), this.numberNode(1))]); label = 'mirror'; break;
      default: warped = op('-', this.numberNode(1), makeVariable('phase')); label = 'reverse'; break;
    }
    slot.v = warped;
    return 'Bent the phase with ' + label;
  }

  addWobble(slots) {
    if (this.profileLocked) return '';
    const nums = this.filter(slots, Mutations.notMotionInput);
    if (nums.length === 0) return '';
    const slot = this.pickFrom(nums).s;
    const v = slot.v.number;
    const depth = roundNice(Math.max(0.05, Math.abs(v) * this.uniform(0.2, 0.5)));
    const speed = this.integer(1, 4);
    slot.v = makeCall('wobble', [makeNumber(v), makeNumber(depth), makeNumber(speed)]);
    this.motionNodeIds.push(slot.v.id);
    return 'Made ' + formatNumber(v) + ' wobble ' + speed + 'x across the frames';
  }

  morphToVariant(scope) {
    const variant = new Ref(cloneTree(scope.v, true));
    let inner = '';
    const shapes = this.shapeTable();
    for (let i = 0; i < 4 && !inner; ++i) inner = this.applyFrom(variant, shapes);
    if (!inner) return '';
    scope.v = this.morphWaves(scope.v, variant.v);
    return 'Morphs into a variation (' + inner + ')';
  }

  sweepShaper(slots) {
    const op = this.op.bind(this);
    const targets = this.filter(slots, (s) => !s.s.v.isLeaf());
    if (targets.length === 0) return '';
    const slot = this.pickFrom(targets).s;
    if (this.mode === Mode.Spectral) {
      switch (this.integer(0, 5)) {
        case 0: {
          const a = this.integer(24, 48), b = this.integer(3, 10);
          const darken = this.chance(0.5);
          slot.v = op('*', slot.v, makeCall('lowpass', [this.envelope(darken ? a : b, darken ? b : a), makeEmpty()]));
          return darken ? 'Lowpass cutoff sweeps darker' : 'Lowpass cutoff sweeps brighter';
        }
        case 1: slot.v = op('*', slot.v, makeCall('falloff', [this.envelope(0, roundNice(this.uniform(0.6, 2.0)))])); return 'Spectral falloff sweeps';
        case 2: {
          const from = this.integer(3, 12), to = this.integer(14, 30);
          slot.v = op('+', slot.v, op('*', this.numberNode(roundNice(this.uniform(0.3, 0.7))), makeCall('formant', [this.envelope(from, to), this.numberNode(this.integer(2, 4))])));
          return 'A formant resonance sweeps through the harmonics';
        }
        case 3: slot.v = op('*', slot.v, makeCall('highpass', [this.envelope(1, this.integer(6, 16)), makeEmpty()])); return 'Highpass cutoff sweeps through the lows';
        case 4: slot.v = op('*', slot.v, makeCall('hollow', [this.envelope(0, roundNice(this.uniform(0.7, 1.0)))])); return 'Even harmonics fade in and out (hollow)';
        default: {
          const comb = op('+', this.numberNode(0.5), op('*', this.numberNode(0.5),
            makeCall('cos', [op('/', op('*', makeVariable('tau'), makeVariable('harmonic')), this.envelope(this.integer(2, 5), this.integer(7, 14)))])));
          slot.v = op('*', slot.v, comb);
          return 'Comb notches sweep across the harmonics';
        }
      }
    }
    let wrapped, label;
    const sv = slot.v;
    switch (this.integer(0, 7)) {
      case 6: wrapped = makeCall('lpf', [sv, this.envelope(1, roundNice(this.uniform(0.3, 0.55))), this.numberNode(this.uniform(0.1, 0.6))]); label = 'a lowpass filter'; break;
      case 7: {
        const phaser = this.chance(0.5);
        const a = roundNice(this.uniform(0.2, 0.45)), b = roundNice(this.uniform(0.6, 0.85));
        const up = this.chance(0.5);
        wrapped = makeCall(phaser ? 'phaser' : 'flanger', [sv, this.envelope(up ? a : b, up ? b : a), this.numberNode(this.uniform(0.3, 0.7)), this.envelope(0, 1)]);
        label = phaser ? 'a phaser' : 'a flanger';
        break;
      }
      case 0: wrapped = makeCall('fold', [sv, this.envelope(0, roundNice(this.uniform(0.5, 1.0)))]); label = 'fold'; break;
      case 1: wrapped = makeCall('softclip', [sv, this.envelope(0, roundNice(this.uniform(0.5, 1.0)))]); label = 'softclip'; break;
      case 2: wrapped = makeCall('clip', [sv, this.envelope(0, roundNice(this.uniform(0.4, 0.9)))]); label = 'clip'; break;
      case 3: wrapped = makeCall('bend', [sv, this.envelope(0.5, this.chance(0.5) ? roundNice(this.uniform(0.05, 0.25)) : roundNice(this.uniform(0.75, 0.95)))]); label = 'bend'; break;
      case 4: wrapped = makeCall('crush', [sv, this.envelope(8, this.integer(2, 4))]); label = 'crush'; break;
      default: wrapped = makeCall('mix', [cloneTree(sv, true), makeCall('rectify', [sv]), this.envelope(0, 1)]); label = 'rectify'; break;
    }
    slot.v = wrapped;
    return 'Sweeps ' + label;
  }

  sweepPhase(slots) {
    if (this.mode === Mode.Spectral) return '';
    const targets = this.phaseTargets(slots);
    if (targets.length === 0) return '';
    const slot = this.pickFrom(targets).s;
    let warped, what;
    switch (this.integer(0, 3)) {
      case 0: {
        const modOsc = this.pickFrom(['sine', 'triangle', 'saw']);
        warped = makeCall('fm', [makeVariable('phase'), this.oscillator(modOsc, null, this.integer(1, 5)), this.envelope(0, roundNice(this.uniform(0.2, 0.8)))]);
        what = 'FM (' + modOsc + ') depth sweeps';
        break;
      }
      case 1: warped = makeCall('sync', [makeVariable('phase'), this.envelope(1, this.integer(3, 8))]); what = 'hard sync sweeps'; break;
      case 2: warped = makeCall('warp', [makeVariable('phase'), this.envelope(0.5, this.chance(0.5) ? roundNice(this.uniform(0.05, 0.25)) : roundNice(this.uniform(0.75, 0.95)))]); what = 'phase warp sweeps'; break;
      default: warped = makeCall('quantize', [makeVariable('phase'), this.envelope(64, this.integer(4, 12))]); what = 'phase quantization sweeps'; break;
    }
    slot.v = warped;
    return what;
  }

  sweepAddLayer(scope) {
    if (scope.v.kind === NodeKind.Empty) return '';
    const st = this.starter();
    this.lastStarter = st.kind;
    const amt = roundNice(this.uniform(0.35, 0.75));
    if (this.mode === Mode.Spectral) {
      scope.v = this.op('+', scope.v, this.op('*', this.envelope(0, amt), st.node));
      return 'Swells in ' + st.name;
    }
    scope.v = makeCall('mix', [scope.v, st.node, this.envelope(0, amt)]);
    return 'Swells in ' + st.name;
  }

  sweepWindow(slots) {
    const op = this.op.bind(this);
    if (this.mode === Mode.Spectral) return '';
    const targets = this.filter(slots, (s) => isCallOrOp(s.s.v));
    if (targets.length === 0) return '';
    const slot = this.pickFrom(targets).s;
    const maxPow = roundNice(this.uniform(1.5, 4.0));
    if (this.chance(0.55)) {
      slot.v = op('*', slot.v, op('^', makeCall('sin', [op('*', makeVariable('pi'), makeVariable('phase'))]), this.envelope(0, maxPow)));
      return 'Bell window sweeps across the cycle';
    }
    slot.v = op('*', slot.v, op('^', op('-', this.numberNode(1), makeVariable('phase')), this.envelope(0, maxPow)));
    return 'Decay window sweeps across the cycle';
  }

  sweepSelfMod(slots) {
    const op = this.op.bind(this);
    if (this.mode === Mode.Spectral) return '';
    const targets = this.filter(slots, (s) => isCallOrOp(s.s.v));
    if (targets.length === 0) return '';
    const slot = this.pickFrom(targets).s;
    if (this.chance(0.55)) {
      slot.v = this.oscillator('sine', makeCall('fm', [makeVariable('phase'), slot.v, this.envelope(0, roundNice(this.uniform(0.2, 0.75)))]), 1);
      return 'Self-FM depth sweeps';
    }
    const h = this.integer(2, 7);
    slot.v = op('*', slot.v, op('+', this.numberNode(1), op('*', this.envelope(0, roundNice(this.uniform(0.4, 0.9))), this.oscillator('sine', null, h))));
    return 'AM sidebands (h' + h + ') sweep';
  }

  sweepOscParam(slots) {
    if (this.mode === Mode.Spectral) return '';
    const squares = this.filter(slots, (s) => s.s.v.kind === NodeKind.Call && s.s.v.name === 'square' && s.s.v.children.length >= 3);
    if (squares.length > 0) {
      const sq = this.pickFrom(squares).s.v;
      const narrow = roundNice(this.uniform(0.06, 0.25));
      sq.children[2] = this.envelope(0.5, narrow);
      return 'Pulse width sweeps';
    }
    const mixes = this.filter(slots, (s) => s.s.v.kind === NodeKind.Call && s.s.v.name === 'mix' && s.s.v.children.length >= 3);
    if (mixes.length > 0) {
      const mx = this.pickFrom(mixes).s.v;
      mx.children[2] = this.envelope(0.0, 1.0);
      return 'Mix blend sweeps';
    }
    const oscs = this.filter(slots, (s) => {
      const n = s.s.v;
      if (n.kind !== NodeKind.Call || n.children.length < 2) return false;
      const f = this.lib.function(n.name);
      return f != null && f.category === Category.Oscillator && n.name !== 'steps' && !f.isSample;
    });
    if (oscs.length === 0) return '';
    const osc = this.pickFrom(oscs).s.v;
    osc.children[1] = this.envelope(1, this.integer(2, 5));
    return osc.name + ' cycles sweep';
  }

  changeMotionRange(slots) {
    const nums = this.filter(slots, (s) => s.s.v.kind === NodeKind.Number && s.parent && s.parent.kind === NodeKind.Call
      && (s.parent.name === 'sweep' || s.parent.name === 'peak' || s.parent.name === 'wobble'));
    if (nums.length === 0) return '';
    const picked = this.pickFrom(nums);
    const node = picked.s.v;
    const before = node.number;
    node.number = this.nudged(before);
    if (node.number === before) return '';
    return 'Motion range: ' + this.describeSlot(picked) + formatNumber(before) + ARROW + formatNumber(node.number);
  }

  fillEmpty(slots) {
    const empties = this.filter(slots, (s) => {
      if (s.s.v.kind !== NodeKind.Empty || !s.parent) return false;
      const spec = this.lib.argSpecFor(s.parent, s.index);
      return spec != null && spec.defaultTree && spec.defaultTree.kind === NodeKind.Number;
    });
    if (empties.length === 0) return '';
    const s = this.pickFrom(empties);
    const spec = this.lib.argSpecFor(s.parent, s.index);
    const before = spec.defaultTree.number;
    const after = this.nudged(before);
    if (after === before) return '';
    s.s.v = makeNumber(after);
    return s.parent.name + "'s " + spec.name + ': ' + formatNumber(before) + ARROW + formatNumber(after);
  }
}

const fmt2 = (v) => v.toFixed(2);

function categoryFor(kinds) {
  if (kinds.length === 0) return 'CHANGE';
  const f = kinds[0];
  const k = f.indexOf(':') >= 0 ? f.substring(0, f.indexOf(':')) : f;
  if (k === 'fresh' || k === 'seed' || k === 'replace') return 'NEW';
  if (k === 'nudge' || k === 'fill' || k === 'range') return 'TWEAK';
  if (k === 'swap') return 'SWAP';
  if (k === 'shape' || k === 'symmetry') return 'SHAPER';
  if (k === 'layer' || k === 'harmonic' || k === 'ring') return 'LAYER';
  if (k === 'phase' || k === 'selfMod') return 'PHASE';
  if (k === 'window') return 'WINDOW';
  if (k === 'simplify') return 'SIMPLER';
  return 'MOTION';
}

export function describeSweepProfile(p) {
  const focus = () => (p.width < 0.18 ? ', sharp' : (p.width > 0.33 ? ', broad' : ''));
  switch (p.shape) {
    case SweepShape.Ramp: {
      const dir = p.reversed ? 'end → start' : 'start → end';
      if (p.curve < 0.4) return dir + ', fast start';
      if (p.curve > 0.6) return dir + ', late surge';
      return dir;
    }
    case SweepShape.Peak: return 'peak at ' + fmt2(p.center) + focus();
    case SweepShape.Dip: return 'dip at ' + fmt2(p.center) + focus();
    case SweepShape.Rise: return 'from ' + fmt2(clamp(p.center, 0.0, 0.95)) + ' on';
    case SweepShape.Fall: return 'up to ' + fmt2(clamp(p.center, 0.05, 1.0));
  }
  return 'start → end';
}

function refreshPreviews(v, mode, params, basePreview) {
  const fp = fingerprint(v.root, mode, params);
  if (fp.length > 0) v.motion = frameMotion(fp);
  const pv = previewOf(v.root, mode, params);
  if (pv.length > 0) {
    v.change = changeAcrossFrames(pv, basePreview || []);
    v.preview = pv;
  }
}

export function retargetVariation(variation, newProfile, originalScope, mode, params, basePreview = null) {
  const out = variation.copy();
  if (!out.root) return out;
  out.root = cloneTree(variation.root, false);
  const ref = new Ref(out.root);
  const swapped = variation.hasSweep && profileSwaps(variation.sweepProfile);
  let rewritten = false;

  for (const id of variation.motionNodeIds) {
    const slot = findSlot(ref, id);
    if (!slot || !slot.v || slot.v.kind !== NodeKind.Call) continue;
    const call = slot.v;
    let replacement = null;
    if ((call.name === 'sweep' || call.name === 'peak' || call.name === 'fade') && call.children.length >= 2) {
      const a = call.children[0], b = call.children[1];
      replacement = makeMotionEnvelope(swapped ? b : a, swapped ? a : b, newProfile);
    } else if (call.name === 'morph' && call.children.length >= 2) {
      const a = call.children[0], b = call.children[1];
      replacement = makeMotionMorph(swapped ? b : a, swapped ? a : b, newProfile);
    } else if (call.name === 'mix' && call.children.length >= 3) {
      replacement = makeMotionMorph(call.children[0], call.children[1], newProfile);
    } else if (call.name === 'wobble' && call.children.length >= 2) {
      const base = call.children[0], depth = call.children[1];
      let target;
      if (base && depth && base.kind === NodeKind.Number && depth.kind === NodeKind.Number) target = makeNumber(roundNice(base.number + depth.number));
      else target = makeOperator('+', [cloneTree(base, true), depth]);
      replacement = makeMotionEnvelope(base, target, newProfile);
    }
    if (replacement) {
      replacement.id = id;
      slot.v = replacement;
      rewritten = true;
    }
  }

  if (!rewritten && originalScope && originalScope.kind !== NodeKind.Empty) {
    let slot = out.scopeNodeId !== 0 ? findSlot(ref, out.scopeNodeId) : null;
    if (!slot) slot = new Slot(ref, 'v');
    const morphed = makeMotionMorph(cloneTree(originalScope, true), slot.v, newProfile);
    out.motionNodeIds = [morphed.id];
    out.scopeNodeId = morphed.id;
    slot.v = morphed;
    rewritten = true;
  }
  out.root = ref.v;
  if (!rewritten) return out;

  out.hasSweep = true;
  out.sweepProfile = newProfile.clone();
  if (!out.baseDescription) out.baseDescription = variation.description;
  out.description = out.baseDescription + ' (' + describeSweepProfile(newProfile) + ')';
  refreshPreviews(out, mode, params, basePreview);
  return out;
}

export function frameMotion(fp, frames = kFingerprintFrames) {
  if (fp.length < frames * kFingerprintSize) return 0;
  let motion = 0.0;
  for (let f = 1; f < frames; ++f) motion = Math.max(motion, sliceDistance(fp, 0, fp, f * kFingerprintSize, kFingerprintSize));
  return f32(motion);
}

export function mutate(root, options) {
  const result = [];
  const rng = new MT19937(options.seed >>> 0);
  const params = options.params;
  const inv = { invalid: false };
  const original = fingerprint(root, options.mode, params, inv);
  const basePreview = previewOf(root, options.mode, params);
  const seenText = new Set([toText(root)]);
  const accepted = [];

  const probe = new Ref(cloneTree(root, false));
  let probeScope = options.scopeId !== 0 ? findSlot(probe, options.scopeId) : new Slot(probe, 'v');
  if (!probeScope) probeScope = new Slot(probe, 'v');
  const originalScope = probeScope.v;
  const startsEmpty = originalScope.kind === NodeKind.Empty;
  const newSound = options.fresh || startsEmpty;

  const mutations = new Mutations(rng, options.mode);
  mutations.profileLocked = options.profile != null;
  const kindCount = new Map();
  const maxAttempts = 500;

  for (let attempt = 0; attempt < maxAttempts && result.length < options.count; ++attempt) {
    const kindLimit = attempt < 250 ? 2 : (attempt < 400 ? 3 : 100);
    const distinct = attempt < 300 ? 0.14 : 0.08;
    const minRichness = !newSound ? 0 : (attempt < 350 ? 4 : 2);

    mutations.kinds = [];
    mutations.motionNodeIds = [];
    mutations.usedSweep = false;
    mutations.activeProfile = options.profile ? options.profile.clone() : mutations.randomSweepProfile();

    const candidate = new Ref(cloneTree(root, false));
    let scope = options.scopeId !== 0 ? findSlot(candidate, options.scopeId) : new Slot(candidate, 'v');
    if (!scope) scope = new Slot(candidate, 'v');

    let description = '';
    if (newSound) {
      const fadesIn = options.profile != null && !startsEmpty;
      const withMotion = !fadesIn && (options.focus === MutateFocus.Motion || (options.focus === MutateFocus.Any && rng.uniform(0, 1) < 0.5));
      description = mutations.freshSound(scope, withMotion);
    } else {
      const steps = rng.uniform(0, 1) < 0.3 ? 2 : 1;
      for (let s = 0; s < steps; ++s) {
        const d = mutations.apply(scope, options.focus);
        if (d) description += (description ? '; ' : '') + d;
      }
    }
    if (!description) continue;

    if (options.profile && !mutations.usedSweep && mutations.motionNodeIds.length === 0 && !startsEmpty)
      scope.v = mutations.fadeIn(cloneTree(originalScope, true), scope.v);

    const cand = candidate.v;
    if (countNodes(cand) > 150) continue;
    const text = toText(cand);
    if (seenText.has(text)) continue;
    seenText.add(text);

    const badOut = { invalid: false };
    const fp = fingerprint(cand, options.mode, params, badOut);
    if (badOut.invalid || fp.length === 0) continue;
    if (original.length > 0 && shapeDistance(fp, original) < 0.08) continue;
    if (minRichness > 0 && harmonicRichness(fp) < minRichness) continue;
    let overused = false;
    for (const k of mutations.kinds) if ((kindCount.get(k) || 0) >= kindLimit) overused = true;
    if (overused) continue;
    let duplicate = false;
    for (const a of accepted) if (shapeDistance(fp, a) < distinct) duplicate = true;
    if (duplicate) continue;
    const motion = frameMotion(fp);
    if (options.focus === MutateFocus.Motion && motion < 0.12) continue;
    for (const k of mutations.kinds) kindCount.set(k, (kindCount.get(k) || 0) + 1);
    accepted.push(fp);

    const v = new Variation();
    v.root = cand;
    v.baseDescription = description;
    v.category = categoryFor(mutations.kinds);
    v.scopeNodeId = scope.v.id;
    v.hasSweep = mutations.usedSweep;
    v.sweepProfile = mutations.activeProfile.clone();
    v.motionNodeIds = mutations.motionNodeIds.slice();
    v.description = v.hasSweep ? description + ' (' + describeSweepProfile(v.sweepProfile) + ')' : description;
    v.motion = motion;
    v.preview = previewOf(cand, options.mode, params);
    v.change = changeAcrossFrames(v.preview, basePreview);
    result.push(v);
  }
  return result;
}
