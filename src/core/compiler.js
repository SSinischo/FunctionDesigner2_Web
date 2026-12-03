// Port of src/core/Compiler.{h,cpp}: compiles a tree to a register program and runs it vectorised.
import { NodeKind, visitTree } from './node.js';
import { Library, CycleFx, cpow } from './library.js';
import { kDrawnHarmonics, kHarmonicTicks } from './types.js';
import { curveOutput } from './curve.js';
import { fftOfSize } from './fft.js';
import { clamp } from './util.js';

export const RegPhase = 0, RegFrame = 1, RegHarmonic = 2, RegRand = 3, kNumVarRegisters = 4;

export const OpCode = Object.freeze({
  Const: 0, Add: 1, Sub: 2, Mul: 3, Div: 4, Mod: 5, Pow: 6, Neg: 7, Not: 8,
  Lt: 9, Gt: 10, Le: 11, Ge: 12, Eq: 13, Ne: 14, And: 15, Or: 16,
  Fn1: 17, Fn2: 18, Fn3: 19, Select: 20, Curve: 21, CycleFx: 22, Sample: 23,
});

export const LiveNote = 1, LiveVelocity = 2, LiveEnv = 4, LiveLfo = 8, LiveWheel = 16;

export class LiveValues {
  constructor() { this.note = 60.0; this.velocity = 0.8; this.env = 0.0; this.lfo = 0.0; this.wheel = 0.0; }
}

class Instr {
  constructor() {
    this.op = OpCode.Const; this.dst = 0; this.a = 0; this.b = 0; this.c = 0; this.e = 0; this.k = 0;
    this.fx = CycleFx.None; this.f1 = null; this.f2 = null; this.f3 = null; this.curve = null; this.sample = null;
  }
}

export class Program {
  constructor() {
    this.code = [];
    this.numRegisters = kNumVarRegisters;
    this.outRegister = 0;
    this.nodeRegister = new Map();
    this.usesFrame = false;
    this.usesHarmonic = false;
    this.usesDrawn = false;
    this.drawnInputs = []; // { reg, levels, phases, partialLevels, partialPhases }
    this.curves = [];
    this.samples = [];
    this.usesPhase = false;
    this.liveMask = 0;
  }
}

export function randomForIndex(index) {
  let x = (Math.imul(index >>> 0, 747796405) + 2891336453) >>> 0;
  x ^= x >>> 16; x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15; x = Math.imul(x, 0x846ca68b) >>> 0;
  x ^= x >>> 16;
  return (x >>> 0) / 4294967295.0 * 2.0 - 1.0;
}

function usesVariable(n, name) {
  if (n.kind === NodeKind.Variable && n.name === name) return true;
  for (const c of n.children) if (c && usesVariable(c, name)) return true;
  return false;
}

const binaryOps = {
  '+': OpCode.Add, '-': OpCode.Sub, '*': OpCode.Mul, '/': OpCode.Div, '%': OpCode.Mod, '^': OpCode.Pow,
  '<': OpCode.Lt, '>': OpCode.Gt, '<=': OpCode.Le, '>=': OpCode.Ge, '==': OpCode.Eq, '!=': OpCode.Ne,
  '&&': OpCode.And, '||': OpCode.Or,
};

class Compiler {
  constructor(p, params, live) {
    this.prog = p; this.params = params; this.live = live; this.lib = Library.instance();
    this.constRegs = new Map();
    this.phaseReg = RegPhase;
    this.dryReg = -1;
  }

  compile(n, slot, env, record, depth = 0) {
    const reg = this.compileInner(n, slot, env, record, depth);
    if (record) this.prog.nodeRegister.set(n.id, reg);
    return reg;
  }

  newRegister() { return this.prog.numRegisters++; }

  constant(v) {
    if (!Number.isFinite(v)) v = 0.0;
    const r = this.constRegs.get(v);
    if (r !== undefined) return r;
    const i = new Instr();
    i.op = OpCode.Const;
    i.dst = this.newRegister();
    i.k = v;
    this.prog.code.push(i);
    this.constRegs.set(v, i.dst);
    return i.dst;
  }

  emit(op, a, b = 0, c = 0) {
    const i = new Instr();
    i.op = op; i.dst = this.newRegister(); i.a = a; i.b = b; i.c = c;
    this.prog.code.push(i);
    return i.dst;
  }

  lastInstr() { return this.prog.code[this.prog.code.length - 1]; }

  static lookup(env, name) {
    if (env) for (const e of env) if (e[0] === name) return e[1];
    return undefined;
  }

  compileDefault(slot, depth) {
    if (slot && slot.defaultTree) return this.compile(slot.defaultTree, null, null, false, depth + 1);
    return this.constant(0.0);
  }

  compileChild(parent, index, env, record, depth) {
    const slot = this.lib.argSpecFor(parent, index);
    if (index >= parent.children.length || !parent.children[index]) return this.compileDefault(slot, depth);
    return this.compile(parent.children[index], slot, env, record, depth + 1);
  }

  compilePhaseModulation(n, env, record, depth) {
    const selfModulates = n.children.length > 1 && n.children[1] && usesVariable(n.children[1], 'dry');
    const outerDry = this.dryReg;
    if (selfModulates) this.dryReg = this.compileChild(n, 0, env, false, depth);
    const mod = this.compileChild(n, 1, env, record, depth);
    this.dryReg = outerDry;
    const strength = this.compileChild(n, 2, env, record, depth);
    const amount = this.compileChild(n, 3, env, record, depth);
    const push = this.emit(OpCode.Mul, this.emit(OpCode.Mul, strength, amount), mod);
    this.prog.usesPhase = true;
    const outerPhase = this.phaseReg;
    this.phaseReg = this.emit(OpCode.Add, this.phaseReg, push);
    const out = this.compileChild(n, 0, env, record, depth);
    this.phaseReg = outerPhase;
    return out;
  }

  compileInner(n, slot, env, record, depth) {
    const prog = this.prog;
    if (depth > 200) return this.constant(0.0);
    if (n.bypassed && n.canBypass()) return this.compileChild(n, 0, env, record, depth);

    switch (n.kind) {
      case NodeKind.Empty: return this.compileDefault(slot, depth);
      case NodeKind.Number: return this.constant(n.number);
      case NodeKind.Variable:
      case NodeKind.Param: {
        const r = Compiler.lookup(env, n.name);
        if (r !== undefined) return r;
        if (n.kind === NodeKind.Variable) {
          switch (n.name) {
            case 'phase': prog.usesPhase = true; return this.phaseReg;
            case 'frame': prog.usesFrame = true; return RegFrame;
            case 'harmonic': prog.usesHarmonic = true; return RegHarmonic;
            case 'drawn': {
              prog.usesDrawn = true;
              const input = { reg: this.newRegister(), levels: n.levels.slice(), phases: n.phases.slice(),
                partialLevels: new Map(n.partialLevels), partialPhases: new Map(n.partialPhases) };
              prog.drawnInputs.push(input);
              return input.reg;
            }
            case 'curve': {
              prog.usesFrame = true;
              const data = n.curve.clone();
              const reg = this.emit(OpCode.Curve, RegFrame);
              this.lastInstr().curve = data;
              prog.curves.push(data);
              return reg;
            }
            case 'dry': return this.dryReg >= 0 ? this.dryReg : this.constant(0.0);
            case 'rand': return RegRand;
            case 'note': prog.liveMask |= LiveNote; return this.constant(this.live.note);
            case 'velocity': prog.liveMask |= LiveVelocity; return this.constant(this.live.velocity);
            case 'env': prog.liveMask |= LiveEnv; return this.constant(this.live.env);
            case 'lfo': prog.liveMask |= LiveLfo; return this.constant(this.live.lfo);
            case 'wheel': prog.liveMask |= LiveWheel; return this.constant(this.live.wheel);
          }
          const v = this.lib.variable(n.name);
          if (v) return this.constant(v.value);
        }
        const pv = this.params.get(n.name);
        return this.constant(pv !== undefined ? pv : 0.0);
      }
      case NodeKind.Operator: {
        if (n.children.length === 1) {
          const a = this.compileChild(n, 0, env, record, depth);
          return this.emit(n.name === '!' ? OpCode.Not : OpCode.Neg, a);
        }
        const a = this.compileChild(n, 0, env, record, depth);
        const b = this.compileChild(n, 1, env, record, depth);
        const code = binaryOps[n.name];
        if (code !== undefined) return this.emit(code, a, b);
        return this.constant(0.0);
      }
      case NodeKind.Call: {
        const f = this.lib.function(n.name);
        if (!f) return this.constant(0.0);
        if (f.modulatesPhase && f.args.length >= 4) return this.compilePhaseModulation(n, env, record, depth);
        if (f.cycleFx !== CycleFx.None) {
          const regs = [0, 0, 0, 0];
          for (let i = 0; i < 4; ++i)
            regs[i] = i < f.args.length ? this.compileChild(n, i, env, record, depth) : this.constant(0.0);
          const r = this.emit(OpCode.CycleFx, regs[0], regs[1], regs[2]);
          this.lastInstr().e = regs[3];
          this.lastInstr().fx = f.cycleFx;
          return r;
        }
        const argRegs = [];
        for (let i = 0; i < f.args.length; ++i) {
          const outerDry = this.dryReg;
          if (i === f.dryInput && argRegs.length > 0) this.dryReg = argRegs[0];
          argRegs.push(this.compileChild(n, i, env, record, depth));
          this.dryReg = outerDry;
        }
        if (f.isBlock()) {
          const blockEnv = f.args.map((a, i) => [a.name, argRegs[i]]);
          return this.compile(f.bodyTree, null, blockEnv, false, depth + 1);
        }
        if (f.isSample) {
          const r = this.emit(OpCode.Sample, argRegs[0], argRegs[1]);
          if (n.sample) {
            this.lastInstr().sample = n.sample;
            prog.samples.push(n.sample);
          }
          return r;
        }
        if (f.isSelect) return this.emit(OpCode.Select, argRegs[0], argRegs[1], argRegs[2]);
        if (f.fn1) { const r = this.emit(OpCode.Fn1, argRegs[0]); this.lastInstr().f1 = f.fn1; return r; }
        if (f.fn2) { const r = this.emit(OpCode.Fn2, argRegs[0], argRegs[1]); this.lastInstr().f2 = f.fn2; return r; }
        if (f.fn3) { const r = this.emit(OpCode.Fn3, argRegs[0], argRegs[1], argRegs[2]); this.lastInstr().f3 = f.fn3; return r; }
        return this.constant(0.0);
      }
    }
    return this.constant(0.0);
  }
}

/** params: Map name -> value. extraRoots: sketches (compiled, but not feeding the output). */
export function compileProgram(root, params, live = new LiveValues(), extraRoots = null) {
  const p = new Program();
  const c = new Compiler(p, params instanceof Map ? params : new Map(Object.entries(params || {})), live);
  p.outRegister = c.compile(root, null, null, true);
  if (extraRoots) for (const extra of extraRoots) if (extra) c.compile(extra, null, null, true);
  return p;
}

export function liveVariablesUsed(root) {
  let mask = 0;
  visitTree(root, (n) => {
    if (n.kind !== NodeKind.Variable) return;
    if (n.name === 'note') mask |= LiveNote;
    else if (n.name === 'velocity') mask |= LiveVelocity;
    else if (n.name === 'env') mask |= LiveEnv;
    else if (n.name === 'lfo') mask |= LiveLfo;
    else if (n.name === 'wheel') mask |= LiveWheel;
  });
  return mask;
}

const sinCache = new Map();
function sinCosTable(n) {
  let t = sinCache.get(n);
  if (!t) {
    const s = new Float64Array(n), c = new Float64Array(n);
    for (let i = 0; i < n; ++i) { s[i] = Math.sin(6.283185307179586 * i / n); c[i] = Math.cos(6.283185307179586 * i / n); }
    t = { s, c };
    sinCache.set(n, t);
  }
  return t;
}

export function fillDrawnRegisters(program, regs, n, spectral) {
  if (program.drawnInputs.length === 0 || n <= 0) return;
  const tab = spectral ? null : sinCosTable(n);
  for (const input of program.drawnInputs) {
    const off = input.reg * n;
    regs.fill(0, off, off + n);
    const count = Math.min(input.levels.length, kDrawnHarmonics);
    if (spectral) {
      for (let i = 0; i < Math.min(count, n); ++i) regs[off + i] = input.levels[i];
      // An in-between harmonic has no bin of its own: it is shared between the whole harmonics either side.
      for (const [tick, a] of input.partialLevels) {
        const below = Math.trunc(tick / kHarmonicTicks);
        const frac = (tick % kHarmonicTicks) / kHarmonicTicks;
        if (below >= 1 && below <= n) regs[off + below - 1] += a * (1.0 - frac);
        if (below + 1 <= n) regs[off + below] += a * frac;
      }
      continue;
    }
    // In-between harmonics: sines that don't fit a whole number of times in the cycle, so they jump at its end.
    for (const [tick, a] of input.partialLevels) {
      if (a === 0 || tick >= kHarmonicTicks * (n >> 1)) continue;
      const ph = input.partialPhases.get(tick);
      const p = ph !== undefined ? 6.283185307179586 * ph : 0.0;
      const cycles = tick / kHarmonicTicks;
      for (let i = 0; i < n; ++i) regs[off + i] += a * Math.sin(6.283185307179586 * cycles * i / n + p);
    }
    for (let h = 1; h <= count && h < (n >> 1); ++h) {
      const a = input.levels[h - 1];
      if (a === 0) continue;
      const p = (h - 1) < input.phases.length ? 6.283185307179586 * input.phases[h - 1] : 0.0;
      const sw = a * Math.cos(p), cw = a * Math.sin(p);
      for (let i = 0; i < n; ++i) {
        const index = (h * i) % n;
        regs[off + i] += sw * tab.s[index] + cw * tab.c[index];
      }
    }
  }
}

const kTwoPiD = 6.283185307179586;

function average(x, off, n) {
  let sum = 0.0;
  for (let i = 0; i < n; ++i) sum += x[off + i];
  const mean = n > 0 ? sum / n : 0.0;
  return Number.isFinite(mean) ? mean : 0.0;
}

export function cycleFxHarmonic(control) {
  return Math.pow(2.0, clamp(control, 0.0, 1.0) * 10.0);
}

/** Returns [re, im]. */
export function cycleFxResponse(fx, h, c1, c2, c3) {
  switch (fx) {
    case CycleFx.Lowpass:
    case CycleFx.Highpass:
    case CycleFx.Bandpass:
    case CycleFx.Notch: {
      const w = h / cycleFxHarmonic(c1);
      const q = 0.70710678 * Math.pow(16.0, clamp(c2, 0.0, 1.0));
      const rr = 1.0 - w * w, ri = w / q;       // resonant
      const fr = 1.0 - w * w, fi = w * 1.41421356; // flat
      switch (fx) {
        case CycleFx.Lowpass: { const pr = rr * fr - ri * fi, pi = rr * fi + ri * fr; return cdiv(1, 0, pr, pi); }
        case CycleFx.Highpass: { const pr = rr * fr - ri * fi, pi = rr * fi + ri * fr; return cdiv((w * w) * (w * w), 0, pr, pi); }
        case CycleFx.Bandpass: return cdiv(0, w / q, rr, ri);
        default: return cdiv(1.0 - w * w, 0, rr, ri);
      }
    }
    case CycleFx.Phaser:
    case CycleFx.Flanger: {
      let pr, pi;
      if (fx === CycleFx.Phaser) {
        const w = h / cycleFxHarmonic(c1);
        // ((1 - iw) / (1 + iw))^6: unit magnitude, angle -2 atan(w) each
        const [qr, qi] = cdiv(1, -w, 1, w);
        const ang = Math.atan2(qi, qr) * 6, mag = Math.pow(Math.hypot(qr, qi), 6);
        pr = mag * Math.cos(ang); pi = mag * Math.sin(ang);
      } else {
        const delay = 0.5 * Math.pow(2.0, -(1.0 - clamp(c1, 0.0, 1.0)) * 7.0);
        const a = -kTwoPiD * h * delay;
        pr = Math.cos(a); pi = Math.sin(a);
      }
      const feedback = clamp(c2, -0.9, 0.9);
      const mix = clamp(c3, 0.0, 1.0);
      const [wr, wi] = cdiv(pr, pi, 1.0 - feedback * pr, -feedback * pi);
      return [(1.0 - 0.5 * mix) + 0.5 * mix * wr, 0.5 * mix * wi];
    }
  }
  return [1, 0];
}

function cdiv(ar, ai, br, bi) {
  const d = br * br + bi * bi;
  return [(ar * br + ai * bi) / d, (ai * br - ar * bi) / d];
}

const safe = (v) => (Number.isFinite(v) ? v : 0.0);

/** in/out: arrays with offsets. */
export function applyCycleFx(fx, inp, inOff, out, outOff, n, spectral, c1, c2, c3) {
  if (n <= 0) return;
  if (spectral) {
    for (let i = 0; i < n; ++i) {
      const [gr, gi] = cycleFxResponse(fx, i + 1, c1, c2, c3);
      out[outOff + i] = safe(inp[inOff + i]) * Math.hypot(gr, gi);
    }
    return;
  }
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; ++i) re[i] = safe(inp[inOff + i]);
  const fft = fftOfSize(n);
  if (fft) fft.transform(re, im, false);
  else dft(re, im, n, -1);

  for (let k = 0; k <= (n >> 1); ++k) {
    const [gr, gi] = cycleFxResponse(fx, k, c1, c2, c3);
    if (k === 0 || 2 * k === n) {
      const g = Math.hypot(gr, gi) * (gr < 0.0 ? -1.0 : 1.0);
      re[k] *= g; im[k] *= g;
      continue;
    }
    let xr = re[k], xi = im[k];
    re[k] = xr * gr - xi * gi; im[k] = xr * gi + xi * gr;
    xr = re[n - k]; xi = im[n - k];
    re[n - k] = xr * gr + xi * gi; im[n - k] = xi * gr - xr * gi;
  }

  if (fft) {
    fft.transform(re, im, true);
    for (let i = 0; i < n; ++i) out[outOff + i] = re[i] / n;
  } else {
    dft(re, im, n, 1);
    for (let i = 0; i < n; ++i) out[outOff + i] = re[i] / n;
  }
}

function dft(re, im, n, sign) {
  const xr = Float64Array.from(re), xi = Float64Array.from(im);
  for (let k = 0; k < n; ++k) {
    let sr = 0, si = 0;
    for (let i = 0; i < n; ++i) {
      const a = sign * kTwoPiD * ((k * i) % n) / n;
      const c = Math.cos(a), s = Math.sin(a);
      sr += xr[i] * c - xi[i] * s;
      si += xr[i] * s + xi[i] * c;
    }
    re[k] = sr; im[k] = si;
  }
}

/** regs: Float64Array of numRegisters * n, register-major. */
export function runProgram(program, regs, n, spectral = false) {
  for (const ins of program.code) {
    const d = ins.dst * n, a = ins.a * n, b = ins.b * n, c = ins.c * n;
    switch (ins.op) {
      case OpCode.Const: regs.fill(ins.k, d, d + n); break;
      case OpCode.Add: for (let i = 0; i < n; ++i) regs[d + i] = regs[a + i] + regs[b + i]; break;
      case OpCode.Sub: for (let i = 0; i < n; ++i) regs[d + i] = regs[a + i] - regs[b + i]; break;
      case OpCode.Mul: for (let i = 0; i < n; ++i) regs[d + i] = regs[a + i] * regs[b + i]; break;
      case OpCode.Div: for (let i = 0; i < n; ++i) { const y = regs[b + i]; regs[d + i] = y !== 0 ? regs[a + i] / y : 0; } break;
      case OpCode.Mod: for (let i = 0; i < n; ++i) { const x = regs[a + i], y = regs[b + i]; regs[d + i] = y !== 0 ? x - y * Math.floor(x / y) : 0; } break;
      case OpCode.Pow: for (let i = 0; i < n; ++i) regs[d + i] = cpow(regs[a + i], regs[b + i]); break;
      case OpCode.Neg: for (let i = 0; i < n; ++i) regs[d + i] = -regs[a + i]; break;
      case OpCode.Not: for (let i = 0; i < n; ++i) regs[d + i] = regs[a + i] === 0 ? 1 : 0; break;
      case OpCode.Lt: for (let i = 0; i < n; ++i) regs[d + i] = regs[a + i] < regs[b + i] ? 1 : 0; break;
      case OpCode.Gt: for (let i = 0; i < n; ++i) regs[d + i] = regs[a + i] > regs[b + i] ? 1 : 0; break;
      case OpCode.Le: for (let i = 0; i < n; ++i) regs[d + i] = regs[a + i] <= regs[b + i] ? 1 : 0; break;
      case OpCode.Ge: for (let i = 0; i < n; ++i) regs[d + i] = regs[a + i] >= regs[b + i] ? 1 : 0; break;
      case OpCode.Eq: for (let i = 0; i < n; ++i) regs[d + i] = regs[a + i] === regs[b + i] ? 1 : 0; break;
      case OpCode.Ne: for (let i = 0; i < n; ++i) regs[d + i] = regs[a + i] !== regs[b + i] ? 1 : 0; break;
      case OpCode.And: for (let i = 0; i < n; ++i) regs[d + i] = (regs[a + i] !== 0 && regs[b + i] !== 0) ? 1 : 0; break;
      case OpCode.Or: for (let i = 0; i < n; ++i) regs[d + i] = (regs[a + i] !== 0 || regs[b + i] !== 0) ? 1 : 0; break;
      case OpCode.Fn1: { const f = ins.f1; for (let i = 0; i < n; ++i) regs[d + i] = f(regs[a + i]); break; }
      case OpCode.Fn2: { const f = ins.f2; for (let i = 0; i < n; ++i) regs[d + i] = f(regs[a + i], regs[b + i]); break; }
      case OpCode.Fn3: { const f = ins.f3; for (let i = 0; i < n; ++i) regs[d + i] = f(regs[a + i], regs[b + i], regs[c + i]); break; }
      case OpCode.Select: for (let i = 0; i < n; ++i) regs[d + i] = regs[a + i] !== 0 ? regs[b + i] : regs[c + i]; break;
      case OpCode.CycleFx:
        applyCycleFx(ins.fx, regs, a, regs, d, n, spectral, average(regs, b, n), average(regs, c, n), average(regs, ins.e * n, n));
        break;
      case OpCode.Curve: {
        let lastX = NaN, lastY = 0;
        for (let i = 0; i < n; ++i) {
          const x = regs[a + i];
          if (x !== lastX) { lastX = x; lastY = ins.curve ? curveOutput(ins.curve, x) : 1.0; }
          regs[d + i] = lastY;
        }
        break;
      }
      case OpCode.Sample: {
        const s = ins.sample;
        if (!s) regs.fill(0, d, d + n);
        else if (spectral) for (let i = 0; i < n; ++i) regs[d + i] = s.level(i, regs[b + i]);
        else for (let i = 0; i < n; ++i) regs[d + i] = s.value(regs[a + i], regs[b + i]);
        break;
      }
    }
  }
}
