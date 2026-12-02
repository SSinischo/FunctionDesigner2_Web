// Port of src/engine/SynthEngine.{h,cpp}: the polyphonic wavetable synth. Runs in the AudioWorklet.
import { ADSR, JRandom, decibelsToGain } from './juce.js';
import { EffectsChain, FxSettings } from './effects.js';
import { kMaxHarmonic, kNumMipLevels, mipLevelSize } from '../core/types.js';

export const FrameTarget = Object.freeze({
  None: 0, DistDrive: 1, DistTone: 2, DistMix: 3,
  ChorusMix: 4, ChorusRate: 5, ChorusDepth: 6, ChorusFeedback: 7, ChorusDelay: 8,
  PhaserMix: 9, PhaserRate: 10, PhaserDepth: 11, PhaserFeedback: 12, PhaserFreq: 13,
  DelayMix: 14, DelayTime: 15, DelayFeedback: 16, DelayTone: 17,
  ReverbMix: 18, ReverbSize: 19, ReverbDamp: 20, ReverbWidth: 21,
  StereoWidth: 22, FilterCutoff: 23, FilterReso: 24, Count: 25,
});
export const kNumFrameRoutes = 4;

const clamp = (v, lo, hi) => (v < lo ? lo : (v > hi ? hi : v));
const f32 = Math.fround;

/** A frame route. `range` is { start, end, skew } (a NormalisableRange-like object with convertFrom0to1). */
export class FrameRoute {
  constructor() { this.target = FrameTarget.None; this.amount = 0; this.base = 0; this.range = null; }
  active() { return this.target !== FrameTarget.None && this.range != null && this.amount !== 0; }
  valueAt(framePosition) {
    const norm = clamp(this.base + this.amount * framePosition, 0, 1);
    return this.range.convertFrom0to1(norm);
  }
}

export class EngineSettings {
  constructor() {
    this.frame = 0;
    this.ampAttack = 0.005; this.ampDecay = 0.2; this.ampSustain = 0.8; this.ampRelease = 0.3;
    this.modAttack = 0.5; this.modDecay = 0.5; this.modSustain = 0.0; this.modRelease = 0.5;
    this.lfoRate = 1.0; this.lfoShape = 0; this.lfoRetrigger = true;
    this.envToFrame = 0; this.lfoToFrame = 0; this.velToFrame = 0; this.noteToFrame = 0; this.wheelToFrame = 0;
    this.unisonVoices = 1; this.unisonDetune = 15; this.unisonSpread = 0.5; this.unisonBlend = 1; this.unisonPhase = 1; this.unisonMode = 0;
    this.voiceMode = 0; this.maxVoices = 16; this.glide = 0; this.octave = 0; this.fineTune = 0; this.pitchBendRange = 2; this.velToAmp = 0.75;
    this.subLevel = 0; this.subOctave = -1; this.subShape = 0;
    this.filterType = 0; this.filterCutoff = 18000; this.filterReso = 0.1; this.filterDrive = 0;
    this.filterEnv = 0; this.filterLfo = 0; this.filterKey = 0;
    this.fx = new FxSettings();
    this.frameRoutes = Array.from({ length: kNumFrameRoutes }, () => new FrameRoute());
    this.gainDb = -9.0;
    this.softLimit = true;
  }
}

/** A wavetable as received from the renderer: { numFrames, data: Float32Array }. */
export class Table {
  constructor(numFrames, data) {
    this.numFrames = numFrames;
    this.data = data;
    this.levelOffset = new Int32Array(kNumMipLevels);
    let o = 0;
    for (let l = 0; l < kNumMipLevels; ++l) { this.levelOffset[l] = o; o += numFrames * (mipLevelSize(l) + 1); }
  }
}

export function levelForFrequency(frequency, sampleRate) {
  if (frequency <= 0 || sampleRate <= 0) return 0;
  const ratio = kMaxHarmonic * frequency / (0.5 * sampleRate);
  if (ratio <= 1.0) return 0;
  return clamp(Math.ceil(Math.log2(ratio)) | 0, 0, kNumMipLevels - 1);
}

const kMaxVoices = 16, kMaxUnison = 8, kFadeLength = 1024;

function nextRandomBipolar(st) {
  st.s = (Math.imul(st.s, 1664525) + 1013904223) >>> 0;
  return f32((st.s >>> 8) / 8388608.0) - 1.0;
}

function polyBlep(t, dt) {
  if (dt <= 0) return 0;
  if (t < dt) { const x = t / dt; return x + x - x * x - 1.0; }
  if (t > 1.0 - dt) { const x = (t - 1.0) / dt; return x * x + x + x + 1.0; }
  return 0;
}

function subSample(phase, inc, shape) {
  switch (shape) {
    case 1: return 1.0 - 4.0 * Math.abs(phase - 0.5);
    case 2: return 2.0 * phase - 1.0 - polyBlep(phase, inc);
    case 3: {
      let v = phase < 0.5 ? 1.0 : -1.0;
      v += polyBlep(phase, inc);
      let p2 = phase + 0.5;
      if (p2 >= 1.0) p2 -= 1.0;
      v -= polyBlep(p2, inc);
      return v;
    }
    default: return Math.sin(2 * Math.PI * phase);
  }
}

/** One SVF stage. st: Float64Array [ic1, ic2] at index base. */
function processSvfStage(x, st, i1, i2, k, a1, a2, a3, mode) {
  const ic1 = st[i1], ic2 = st[i2];
  const v3 = x - ic2;
  const v1 = a1 * ic1 + a2 * v3;
  const v2 = ic2 + a2 * ic1 + a3 * v3;
  let n1 = 2.0 * v1 - ic1, n2 = 2.0 * v2 - ic2;
  if (Math.abs(n1) < 1.0e-20) n1 = 0;
  if (Math.abs(n2) < 1.0e-20) n2 = 0;
  st[i1] = n1; st[i2] = n2;
  switch (mode) {
    case 1: case 2: return v2;
    case 3: return x - k * v1 - v2;
    case 4: return v1;
    case 5: return x - k * v1;
    default: return x;
  }
}

function layoutFor(count, detuneCents, spread, blend, mode) {
  const l = { ratio: new Float64Array(kMaxUnison), left: new Float32Array(kMaxUnison), right: new Float32Array(kMaxUnison), norm: 1 };
  const sideWeight = clamp(blend, 0, 1);
  let weightSqSum = 0;
  for (let u = 0; u < count; ++u) {
    const pos = count > 1 ? u / (count - 1) * 2.0 - 1.0 : 0.0;
    let cents = pos * detuneCents * 0.5;
    if (mode === 1) cents = (0.35 * pos + 0.65 * pos * pos * pos) * detuneCents * 0.5;
    else if (mode === 2 && count > 1) {
      const m = u % 3;
      cents = (m === 1 ? 1200.0 : (m === 2 ? -1200.0 : 0.0)) + pos * detuneCents * 0.35;
    } else if (mode === 3 && count > 1) {
      const m = u % 3;
      cents = (m === 1 ? 700.0 : (m === 2 ? 1200.0 : 0.0)) + pos * detuneCents * 0.35;
    }
    l.ratio[u] = Math.pow(2.0, cents / 1200.0);
    const isCenter = count === 1 || ((count & 1) === 1 && u === (count >> 1))
      || ((count & 1) === 0 && (u === (count >> 1) - 1 || u === (count >> 1)));
    const weight = isCenter ? 1.0 : sideWeight;
    weightSqSum += weight * weight;
    const pan = count > 1 ? pos * spread : 0.0;
    const angle = (pan + 1.0) * 0.25 * Math.PI;
    l.left[u] = Math.cos(angle) * Math.SQRT2 * weight;
    l.right[u] = Math.sin(angle) * Math.SQRT2 * weight;
  }
  l.norm = 1.0 / Math.sqrt(Math.max(1.0, weightSqSum));
  return l;
}

const fxFields = {
  [FrameTarget.DistDrive]: 'distDrive', [FrameTarget.DistTone]: 'distTone', [FrameTarget.DistMix]: 'distMix',
  [FrameTarget.ChorusMix]: 'chorusMix', [FrameTarget.ChorusRate]: 'chorusRate', [FrameTarget.ChorusDepth]: 'chorusDepth',
  [FrameTarget.ChorusFeedback]: 'chorusFeedback', [FrameTarget.ChorusDelay]: 'chorusDelayMs',
  [FrameTarget.PhaserMix]: 'phaserMix', [FrameTarget.PhaserRate]: 'phaserRate', [FrameTarget.PhaserDepth]: 'phaserDepth',
  [FrameTarget.PhaserFeedback]: 'phaserFeedback', [FrameTarget.PhaserFreq]: 'phaserFreq',
  [FrameTarget.DelayMix]: 'delayMix', [FrameTarget.DelayTime]: 'delayTimeMs', [FrameTarget.DelayFeedback]: 'delayFeedback',
  [FrameTarget.DelayTone]: 'delayTone', [FrameTarget.ReverbMix]: 'reverbMix', [FrameTarget.ReverbSize]: 'reverbSize',
  [FrameTarget.ReverbDamp]: 'reverbDamp', [FrameTarget.ReverbWidth]: 'reverbWidth', [FrameTarget.StereoWidth]: 'stereoWidth',
};

function framesFor(t, position) {
  const fpos = position * (t.numFrames - 1);
  const f0 = clamp(Math.trunc(fpos), 0, t.numFrames - 1);
  return { f0, f1: Math.min(f0 + 1, t.numFrames - 1), frac: fpos - f0 };
}

function readTable(t, level, fp, phase) {
  const size = mipLevelSize(level);
  const idx = phase * size;
  const i0 = Math.min(Math.trunc(idx), size - 1);
  const frac = idx - i0;
  const base = t.levelOffset[level], stride = size + 1, d = t.data;
  const a = base + fp.f0 * stride, b = base + fp.f1 * stride;
  const sa = d[a + i0] + frac * (d[a + i0 + 1] - d[a + i0]);
  const sb = d[b + i0] + frac * (d[b + i0 + 1] - d[b + i0]);
  return sa + fp.frac * (sb - sa);
}

class Voice {
  constructor() {
    this.active = false; this.note = -1; this.pitch = 60; this.velocity = 0; this.keyDown = false; this.sustained = false;
    this.startOrder = 0; this.ampEnv = new ADSR(); this.modEnv = new ADSR();
    this.lfoPhase = 0; this.lfoHold = 0; this.lfoSeed = { s: 1 };
    this.phase = new Float64Array(kMaxUnison); this.increment = new Float64Array(kMaxUnison); this.level = new Int32Array(kMaxUnison);
    this.subPhase = 0; this.subIncrement = 0;
    this.svf = new Float64Array(8); // L: ic1[0], ic1[1], ic2[0], ic2[1]; R: same at +4
    this.svfK = 1.8; this.svfA1 = 0.5; this.svfA2 = 0.25; this.svfA3 = 0.125;
    this.framePos = 0; this.modEnvValue = 0; this.lfoValue = 0;
  }
}

export class SynthEngine {
  constructor() {
    this.sampleRate = 44100;
    this.voices = Array.from({ length: kMaxVoices }, () => new Voice());
    this.noteCounter = 0;
    this.sustainPedal = false;
    this.pitchBend = 0;
    this.globalLfoPhase = 0; this.globalLfoHold = 0; this.globalLfoSeed = { s: 0x12345678 };
    this.voiceModeState = 0;
    this.lastPlayedPitch = 60; this.hasPlayedNote = false;
    this.heldNotes = new Int32Array(32); this.heldCount = 0;
    this.layout = layoutFor(1, 15, 0.5, 1, 0);
    this.effects = new EffectsChain();
    this.fxFrame = 0; this.fxFrameKnown = false;
    this.pending = null; this.current = null; this.previous = null; this.fadePos = 0;
    this.liveFrame = -1; this.fxFrameShown = -1; this.activeVoices = 0; this.wheel = 0;
    this.leadNote = 60; this.leadVelocity = 0.8; this.leadEnv = 0; this.leadLfo = 0;
  }

  prepare(sr) {
    this.sampleRate = sr > 0 ? sr : 44100;
    this.effects.prepare(this.sampleRate);
    for (const v of this.voices) { v.ampEnv.setSampleRate(this.sampleRate); v.modEnv.setSampleRate(this.sampleRate); }
    this.reset();
  }

  reset() {
    for (const v of this.voices) {
      v.active = false; v.keyDown = false; v.sustained = false;
      v.ampEnv.reset(); v.modEnv.reset(); v.svf.fill(0);
    }
    this.effects.reset();
    this.fxFrameKnown = false; this.fxFrameShown = -1; this.heldCount = 0; this.sustainPedal = false; this.pitchBend = 0;
    this.hasPlayedNote = false; this.liveFrame = -1; this.activeVoices = 0;
  }

  /** Queue a new table (TableExchange::publish). */
  publish(table) { this.pending = table; }

  liveValues() {
    return { note: this.leadNote, velocity: this.leadVelocity, env: this.leadEnv, lfo: this.leadLfo, wheel: this.wheel };
  }

  processEffects(left, right, n, s) {
    let lead = null;
    for (const v of this.voices) if (v.active && (!lead || v.startOrder > lead.startOrder)) lead = v;
    let target = this.fxFrame;
    if (lead) {
      target = lead.framePos;
      if (!this.fxFrameKnown) this.fxFrame = target;
      this.fxFrameKnown = true;
    } else if (!this.fxFrameKnown) {
      target = this.fxFrame = clamp(s.frame, 0, 1);
    }
    let routed = false;
    for (const r of s.frameRoutes) routed = routed || (r.active() && r.target !== FrameTarget.FilterCutoff && r.target !== FrameTarget.FilterReso);
    if (!routed) {
      this.fxFrame = target;
      this.fxFrameShown = this.fxFrameKnown ? this.fxFrame : -1;
      this.effects.process(left, right, 0, n, s.fx);
      return;
    }
    const start = this.fxFrame;
    const end = target + (start - target) * Math.exp(-n / (0.015 * this.sampleRate));
    const chunk = 32;
    const fx = new FxSettings();
    for (let pos = 0; pos < n; pos += chunk) {
      const len = Math.min(chunk, n - pos);
      const frame = start + (end - start) * (pos + len) / n;
      Object.assign(fx, s.fx);
      for (const r of s.frameRoutes)
        if (r.active()) { const field = fxFields[r.target]; if (field) fx[field] = r.valueAt(frame); }
      this.effects.process(left, right, pos, len, fx);
    }
    this.fxFrame = end;
    this.fxFrameShown = this.fxFrameKnown ? this.fxFrame : -1;
  }

  lfoShapeValue(phase, shape, holdValue) {
    switch (shape) {
      case 1: return 1.0 - 4.0 * Math.abs(phase - 0.5);
      case 2: return 2.0 * phase - 1.0;
      case 3: return phase < 0.5 ? 1.0 : -1.0;
      case 4: return 1.0 - 2.0 * phase;
      case 5: return holdValue;
      default: return Math.sin(2 * Math.PI * phase);
    }
  }

  updateVoiceControl(v, s, unison) {
    const lfoPhase = s.lfoRetrigger ? v.lfoPhase : this.globalLfoPhase;
    const holdVal = s.lfoRetrigger ? v.lfoHold : this.globalLfoHold;
    v.lfoValue = this.lfoShapeValue(lfoPhase, s.lfoShape, holdVal);
    if (s.glide > 0.0005) {
      const coeff = 1.0 - Math.exp(-16.0 / (s.glide * this.sampleRate));
      v.pitch += (v.note - v.pitch) * coeff;
    } else v.pitch = v.note;

    const frame = s.frame + s.envToFrame * v.modEnvValue + s.lfoToFrame * v.lfoValue * 0.5 + s.velToFrame * v.velocity
      + s.noteToFrame * (v.pitch - 60.0) / 48.0 + s.wheelToFrame * this.wheel;
    v.framePos = clamp(frame, 0, 1);

    const tunedPitch = v.pitch + s.octave * 12.0 + s.fineTune / 100.0 + this.pitchBend * s.pitchBendRange;
    const base = 440.0 * Math.pow(2.0, (tunedPitch - 69.0) / 12.0);
    for (let u = 0; u < unison; ++u) {
      const freq = base * this.layout.ratio[u];
      v.increment[u] = freq / this.sampleRate;
      v.level[u] = levelForFrequency(freq, this.sampleRate);
    }
    if (s.subLevel > 0.0005) v.subIncrement = base * Math.pow(2.0, s.subOctave) / this.sampleRate;

    if (s.filterType > 0) {
      let cutoff = s.filterCutoff, reso = s.filterReso;
      for (const r of s.frameRoutes) {
        if (!r.active()) continue;
        if (r.target === FrameTarget.FilterCutoff) cutoff = r.valueAt(v.framePos);
        else if (r.target === FrameTarget.FilterReso) reso = r.valueAt(v.framePos);
      }
      const envOct = s.filterEnv * v.modEnvValue * 6.0;
      const lfoOct = s.filterLfo * v.lfoValue * 4.0;
      const keyOct = s.filterKey * ((v.pitch - 60.0) / 12.0);
      const modulated = cutoff * Math.pow(2.0, envOct + lfoOct + keyOct);
      const fc = clamp(modulated, 20.0, 0.45 * this.sampleRate);
      const g = Math.tan(Math.PI * fc / this.sampleRate);
      v.svfK = Math.max(0.08, 2.0 * (1.0 - clamp(reso, 0.0, 0.95)));
      v.svfA1 = 1.0 / (1.0 + g * (g + v.svfK));
      v.svfA2 = g * v.svfA1;
      v.svfA3 = g * v.svfA2;
    }
  }

  startVoice(v, note, velocity, s) {
    v.active = true;
    v.note = note;
    v.pitch = (s.glide > 0.0005 && this.hasPlayedNote) ? this.lastPlayedPitch : note;
    this.lastPlayedPitch = note;
    this.hasPlayedNote = true;
    v.velocity = velocity;
    v.keyDown = true;
    v.sustained = false;
    v.startOrder = ++this.noteCounter;
    v.lfoPhase = 0;
    v.lfoSeed.s = (Math.imul(this.noteCounter >>> 0, 747796405) + 2891336453) >>> 0;
    v.lfoHold = nextRandomBipolar(v.lfoSeed);
    v.subPhase = 0;
    v.svf.fill(0);
    const unison = clamp(s.unisonVoices, 1, kMaxUnison);
    const phaseRand = clamp(s.unisonPhase, 0, 1);
    const rng = new JRandom(this.noteCounter * 7919);
    for (let u = 0; u < kMaxUnison; ++u) v.phase[u] = unison > 1 ? rng.nextDouble() * phaseRand : 0.0;
    v.ampEnv.reset(); v.modEnv.reset();
    v.ampEnv.noteOn(); v.modEnv.noteOn();
    v.modEnvValue = 0;
    this.updateVoiceControl(v, s, unison);
  }

  releaseVoice(v) {
    v.keyDown = false;
    if (this.sustainPedal) v.sustained = true;
    else { v.ampEnv.noteOff(); v.modEnv.noteOff(); }
  }

  noteOn(note, velocity, s) {
    const limit = clamp(s.maxVoices, 1, kMaxVoices);
    let target = null;
    for (let i = 0; i < limit; ++i) if (!this.voices[i].active) { target = this.voices[i]; break; }
    if (!target) {
      for (let i = 0; i < limit; ++i) {
        const v = this.voices[i];
        if (!v.keyDown && !v.sustained && (!target || v.startOrder < target.startOrder)) target = v;
      }
      if (!target)
        for (let i = 0; i < limit; ++i) {
          const v = this.voices[i];
          if (!target || v.startOrder < target.startOrder) target = v;
        }
    }
    this.startVoice(target, note, velocity, s);
  }

  noteOff(note) {
    for (const v of this.voices) if (v.active && v.keyDown && v.note === note) this.releaseVoice(v);
  }

  removeHeld(note) {
    let write = 0;
    for (let i = 0; i < this.heldCount; ++i) if (this.heldNotes[i] !== note) this.heldNotes[write++] = this.heldNotes[i];
    this.heldCount = write;
  }

  monoNoteOn(note, velocity, s) {
    this.removeHeld(note);
    if (this.heldCount < this.heldNotes.length) this.heldNotes[this.heldCount++] = note;
    const v = this.voices[0];
    const legato = this.voiceModeState === 1;
    if (legato && v.active && v.keyDown) {
      v.note = note;
      this.lastPlayedPitch = note;
      v.velocity = velocity;
      v.startOrder = ++this.noteCounter;
      return;
    }
    const previousPitch = v.pitch, wasSounding = v.active;
    this.startVoice(v, note, velocity, s);
    if (wasSounding && s.glide > 0.0005) v.pitch = previousPitch;
  }

  monoNoteOff(note) {
    this.removeHeld(note);
    const v = this.voices[0];
    if (!v.active || !v.keyDown || v.note !== note) return;
    if (this.heldCount > 0) {
      v.note = this.heldNotes[this.heldCount - 1];
      this.lastPlayedPitch = v.note;
      if (this.voiceModeState === 2) { v.ampEnv.noteOn(); v.modEnv.noteOn(); }
    } else this.releaseVoice(v);
  }

  /** m: [status, data1, data2] */
  handleMidi(m, s) {
    const isMono = this.voiceModeState > 0;
    const type = m[0] & 0xf0;
    if (type === 0x90 && m[2] > 0) {
      if (isMono) this.monoNoteOn(m[1], m[2] / 127, s); else this.noteOn(m[1], m[2] / 127, s);
    } else if (type === 0x80 || (type === 0x90 && m[2] === 0)) {
      if (isMono) this.monoNoteOff(m[1]); else this.noteOff(m[1]);
    } else if (type === 0xe0) {
      this.pitchBend = ((m[1] | (m[2] << 7)) - 8192) / 8192.0;
    } else if (type === 0xb0) {
      const cc = m[1];
      if (cc === 1) this.wheel = m[2] / 127.0;
      else if (cc === 64) {
        this.sustainPedal = m[2] >= 64;
        if (!this.sustainPedal)
          for (const v of this.voices)
            if (v.active && v.sustained) { v.sustained = false; v.ampEnv.noteOff(); v.modEnv.noteOff(); }
      } else if (cc === 120 || cc === 123) {
        this.heldCount = 0;
        for (const v of this.voices)
          if (v.active) { v.keyDown = false; v.sustained = false; v.ampEnv.noteOff(); v.modEnv.noteOff(); }
      }
    }
  }

  renderVoices(left, right, start, count, s) {
    if (!this.current || count <= 0) return;
    const unison = clamp(s.unisonVoices, 1, kMaxUnison);
    const table = this.current, old = this.previous;
    const lfoIncrement = s.lfoRate * 16.0 / this.sampleRate;
    const hasSub = s.subLevel > 0.0005;
    const hasFilter = s.filterType > 0;
    const hasDrive = hasFilter && s.filterDrive > 0.001;
    const driveGain = 1.0 + s.filterDrive * 4.0;
    const driveNorm = hasDrive ? 1.0 / Math.tanh(driveGain) : 1.0;
    const velSens = clamp(s.velToAmp, 0, 1);
    const L = this.layout;

    for (const v of this.voices) {
      if (!v.active) continue;
      for (let i = 0; i < count; ++i) {
        if ((i & 15) === 0) {
          v.lfoPhase += lfoIncrement;
          if (v.lfoPhase >= 1.0) { v.lfoPhase -= Math.floor(v.lfoPhase); v.lfoHold = nextRandomBipolar(v.lfoSeed); }
          this.updateVoiceControl(v, s, unison);
        }
        const amp = v.ampEnv.getNextSample();
        v.modEnvValue = v.modEnv.getNextSample();
        if (!v.ampEnv.isActive()) { v.active = false; break; }

        const globalIndex = this.fadePos + start + i;
        const fade = (old && globalIndex < kFadeLength) ? globalIndex / kFadeLength : 1.0;
        const fp = framesFor(table, v.framePos);
        const oldFp = fade < 1.0 ? framesFor(old, v.framePos) : null;
        let sumL = 0, sumR = 0;
        for (let u = 0; u < unison; ++u) {
          const ph = v.phase[u], level = v.level[u];
          let sample = readTable(table, level, fp, ph);
          if (fade < 1.0) {
            const oldSample = readTable(old, level, oldFp, ph);
            sample = oldSample + fade * (sample - oldSample);
          }
          sumL += sample * L.left[u];
          sumR += sample * L.right[u];
          let np = ph + v.increment[u];
          if (np >= 1.0) np -= Math.floor(np);
          v.phase[u] = np;
        }
        sumL *= L.norm; sumR *= L.norm;

        if (hasSub) {
          const sub = subSample(v.subPhase, v.subIncrement, s.subShape) * s.subLevel;
          sumL += sub; sumR += sub;
          v.subPhase += v.subIncrement;
          if (v.subPhase >= 1.0) v.subPhase -= Math.floor(v.subPhase);
        }

        if (hasFilter) {
          if (hasDrive) { sumL = Math.tanh(sumL * driveGain) * driveNorm; sumR = Math.tanh(sumR * driveGain) * driveNorm; }
          const st = v.svf;
          sumL = processSvfStage(sumL, st, 0, 2, v.svfK, v.svfA1, v.svfA2, v.svfA3, s.filterType);
          sumR = processSvfStage(sumR, st, 4, 6, v.svfK, v.svfA1, v.svfA2, v.svfA3, s.filterType);
          if (s.filterType === 2) {
            sumL = processSvfStage(sumL, st, 1, 3, v.svfK, v.svfA1, v.svfA2, v.svfA3, 1);
            sumR = processSvfStage(sumR, st, 5, 7, v.svfK, v.svfA1, v.svfA2, v.svfA3, 1);
          }
        }
        const gain = amp * ((1.0 - velSens) + velSens * v.velocity);
        left[start + i] += sumL * gain;
        right[start + i] += sumR * gain;
      }
    }
  }

  /** Renders n samples into left/right (Float32Array). midi: [{ pos, data: [status, d1, d2] }], sorted. */
  process(left, right, n, midi, s) {
    left.fill(0, 0, n); right.fill(0, 0, n);
    if (s.voiceMode !== this.voiceModeState) {
      if ((s.voiceMode > 0) !== (this.voiceModeState > 0)) {
        for (const v of this.voices) if (v.active) this.releaseVoice(v);
        this.heldCount = 0;
      }
      this.voiceModeState = s.voiceMode;
    }
    if (this.pending) {
      this.previous = this.current;
      this.current = this.pending;
      this.pending = null;
      this.fadePos = this.previous ? 0 : kFadeLength;
    }
    const unison = clamp(s.unisonVoices, 1, kMaxUnison);
    this.layout = layoutFor(unison, s.unisonDetune, s.unisonSpread, s.unisonBlend, s.unisonMode);
    for (const v of this.voices) {
      v.ampEnv.setParameters(s.ampAttack, s.ampDecay, s.ampSustain, s.ampRelease);
      v.modEnv.setParameters(s.modAttack, s.modDecay, s.modSustain, s.modRelease);
    }

    let position = 0;
    for (const ev of midi) {
      const eventPos = clamp(ev.pos, 0, n);
      this.renderVoices(left, right, position, eventPos - position, s);
      position = eventPos;
      this.handleMidi(ev.data, s);
    }
    this.renderVoices(left, right, position, n - position, s);
    this.processEffects(left, right, n, s);

    this.globalLfoPhase += s.lfoRate * n / this.sampleRate;
    if (this.globalLfoPhase >= 1.0) {
      this.globalLfoPhase -= Math.floor(this.globalLfoPhase);
      this.globalLfoHold = nextRandomBipolar(this.globalLfoSeed);
    }
    this.fadePos = Math.min(this.fadePos + n, kFadeLength);

    const gain = decibelsToGain(s.gainDb, -100);
    const soft = s.softLimit;
    for (const data of [left, right]) {
      for (let i = 0; i < n; ++i) {
        let x = data[i] * gain;
        if (soft) {
          const ax = Math.abs(x);
          if (ax > 0.8) x = Math.sign(x) * (0.8 + 0.2 * Math.tanh((ax - 0.8) / 0.2));
        }
        data[i] = x < -1 ? -1 : (x > 1 ? 1 : x);
      }
    }

    let newest = null, cnt = 0;
    for (const v of this.voices) {
      if (v.active) { ++cnt; if (!newest || v.startOrder > newest.startOrder) newest = v; }
    }
    this.activeVoices = cnt;
    this.liveFrame = newest ? newest.framePos : -1;
    if (newest) {
      this.leadNote = newest.note; this.leadVelocity = newest.velocity; this.leadEnv = newest.modEnvValue; this.leadLfo = newest.lfoValue;
    } else {
      this.leadEnv = 0;
      if (!s.lfoRetrigger) this.leadLfo = this.lfoShapeValue(this.globalLfoPhase, s.lfoShape, this.globalLfoHold);
    }
  }
}
