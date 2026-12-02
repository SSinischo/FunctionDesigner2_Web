// Ports of the small JUCE pieces the engine uses: ADSR, SmoothedValue (linear), Reverb (Freeverb),
// Random, Decibels and NormalisableRange.
const f32 = Math.fround;

export class ADSR {
  constructor() {
    this.state = 0; // 0 idle, 1 attack, 2 decay, 3 sustain, 4 release
    this.attack = f32(0.1); this.decay = f32(0.1); this.sustain = 1; this.release = f32(0.1);
    this.sampleRate = 44100;
    this.envelopeVal = 0; this.attackRate = 0; this.decayRate = 0; this.releaseRate = 0;
    this.recalculateRates();
  }
  setParameters(attack, decay, sustain, release) {
    this.attack = f32(attack); this.decay = f32(decay); this.sustain = f32(sustain); this.release = f32(release);
    this.recalculateRates();
  }
  isActive() { return this.state !== 0; }
  setSampleRate(sr) { this.sampleRate = sr; }
  reset() { this.envelopeVal = 0; this.state = 0; }
  noteOn() {
    if (this.attackRate > 0) this.state = 1;
    else if (this.decayRate > 0) { this.envelopeVal = 1; this.state = 2; }
    else { this.envelopeVal = this.sustain; this.state = 3; }
  }
  noteOff() {
    if (this.state !== 0) {
      if (this.release > 0) {
        this.releaseRate = f32(this.envelopeVal / (this.release * this.sampleRate));
        this.state = 4;
      } else this.reset();
    }
  }
  getNextSample() {
    switch (this.state) {
      case 0: return 0;
      case 1:
        this.envelopeVal = f32(this.envelopeVal + this.attackRate);
        if (this.envelopeVal >= 1) { this.envelopeVal = 1; this.goToNextState(); }
        break;
      case 2:
        this.envelopeVal = f32(this.envelopeVal - this.decayRate);
        if (this.envelopeVal <= this.sustain) { this.envelopeVal = this.sustain; this.goToNextState(); }
        break;
      case 3: this.envelopeVal = this.sustain; break;
      case 4:
        this.envelopeVal = f32(this.envelopeVal - this.releaseRate);
        if (this.envelopeVal <= 0) this.goToNextState();
        break;
    }
    return this.envelopeVal;
  }
  recalculateRates() {
    const getRate = (distance, t, sr) => (t > 0 ? f32(distance / (t * sr)) : -1);
    this.attackRate = getRate(1, this.attack, this.sampleRate);
    this.decayRate = getRate(f32(1 - this.sustain), this.decay, this.sampleRate);
    this.releaseRate = getRate(this.sustain, this.release, this.sampleRate);
    if ((this.state === 1 && this.attackRate <= 0)
      || (this.state === 2 && (this.decayRate <= 0 || this.envelopeVal <= this.sustain))
      || (this.state === 4 && this.releaseRate <= 0))
      this.goToNextState();
  }
  goToNextState() {
    if (this.state === 1) { this.state = this.decayRate > 0 ? 2 : 3; return; }
    if (this.state === 2) { this.state = 3; return; }
    if (this.state === 4) this.reset();
  }
}

export class SmoothedValue {
  constructor(v = 0) { this.currentValue = v; this.target = v; this.countdown = 0; this.stepsToTarget = 0; this.step = 0; }
  reset(sampleRate, seconds) { this.stepsToTarget = Math.floor(seconds * sampleRate); this.setCurrentAndTargetValue(this.target); }
  setCurrentAndTargetValue(v) { this.target = this.currentValue = v; this.countdown = 0; }
  isSmoothing() { return this.countdown > 0; }
  setTargetValue(v) {
    v = f32(v);
    if (Math.abs(v - this.target) <= 1.1920929e-7 * Math.max(1, Math.abs(v), Math.abs(this.target))) return;
    if (this.stepsToTarget <= 0) { this.setCurrentAndTargetValue(v); return; }
    this.target = v;
    this.countdown = this.stepsToTarget;
    this.step = f32((this.target - this.currentValue) / this.countdown);
  }
  getNextValue() {
    if (!this.isSmoothing()) return this.target;
    --this.countdown;
    if (this.isSmoothing()) this.currentValue = f32(this.currentValue + this.step);
    else this.currentValue = this.target;
    return this.currentValue;
  }
}

class CombFilter {
  constructor() { this.buffer = new Float32Array(0); this.bufferSize = 0; this.bufferIndex = 0; this.last = 0; }
  setSize(size) {
    if (size !== this.bufferSize) { this.bufferIndex = 0; this.buffer = new Float32Array(size); this.bufferSize = size; }
    this.clear();
  }
  clear() { this.last = 0; this.buffer.fill(0); }
  process(input, damp, feedbackLevel) {
    const output = this.buffer[this.bufferIndex];
    this.last = output * (1 - damp) + this.last * damp;
    if (Math.abs(this.last) < 1e-15) this.last = 0;
    this.buffer[this.bufferIndex] = input + this.last * feedbackLevel;
    this.bufferIndex = (this.bufferIndex + 1) % this.bufferSize;
    return output;
  }
}

class AllPassFilter {
  constructor() { this.buffer = new Float32Array(0); this.bufferSize = 0; this.bufferIndex = 0; }
  setSize(size) {
    if (size !== this.bufferSize) { this.bufferIndex = 0; this.buffer = new Float32Array(size); this.bufferSize = size; }
    this.clear();
  }
  clear() { this.buffer.fill(0); }
  process(input) {
    const bufferedValue = this.buffer[this.bufferIndex];
    this.buffer[this.bufferIndex] = input + bufferedValue * 0.5;
    this.bufferIndex = (this.bufferIndex + 1) % this.bufferSize;
    return bufferedValue - input;
  }
}

/** juce::Reverb (and juce::dsp::Reverb, which wraps it). */
export class Reverb {
  constructor() {
    this.comb = [Array.from({ length: 8 }, () => new CombFilter()), Array.from({ length: 8 }, () => new CombFilter())];
    this.allPass = [Array.from({ length: 4 }, () => new AllPassFilter()), Array.from({ length: 4 }, () => new AllPassFilter())];
    this.damping = new SmoothedValue(); this.feedback = new SmoothedValue();
    this.dryGain = new SmoothedValue(); this.wetGain1 = new SmoothedValue(); this.wetGain2 = new SmoothedValue();
    this.gain = 0.015;
    this.parameters = { roomSize: 0.5, damping: 0.5, wetLevel: 0.33, dryLevel: 0.4, width: 1.0, freezeMode: 0.0 };
    this.setParameters(this.parameters);
    this.setSampleRate(44100);
  }
  setParameters(p) {
    const wet = p.wetLevel * 3.0;
    this.dryGain.setTargetValue(p.dryLevel * 2.0);
    this.wetGain1.setTargetValue(0.5 * wet * (1.0 + p.width));
    this.wetGain2.setTargetValue(0.5 * wet * (1.0 - p.width));
    this.gain = p.freezeMode >= 0.5 ? 0 : 0.015;
    this.parameters = { ...p };
    if (p.freezeMode >= 0.5) { this.damping.setTargetValue(0); this.feedback.setTargetValue(1); }
    else { this.damping.setTargetValue(p.damping * 0.4); this.feedback.setTargetValue(p.roomSize * 0.28 + 0.7); }
  }
  setSampleRate(sampleRate) {
    const combTunings = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
    const allPassTunings = [556, 441, 341, 225];
    const stereoSpread = 23, sr = Math.trunc(sampleRate);
    for (let i = 0; i < 8; ++i) {
      this.comb[0][i].setSize(Math.trunc((sr * combTunings[i]) / 44100));
      this.comb[1][i].setSize(Math.trunc((sr * (combTunings[i] + stereoSpread)) / 44100));
    }
    for (let i = 0; i < 4; ++i) {
      this.allPass[0][i].setSize(Math.trunc((sr * allPassTunings[i]) / 44100));
      this.allPass[1][i].setSize(Math.trunc((sr * (allPassTunings[i] + stereoSpread)) / 44100));
    }
    for (const s of [this.damping, this.feedback, this.dryGain, this.wetGain1, this.wetGain2]) s.reset(sampleRate, 0.01);
  }
  reset() {
    for (let j = 0; j < 2; ++j) {
      for (const c of this.comb[j]) c.clear();
      for (const a of this.allPass[j]) a.clear();
    }
  }
  processStereo(left, right, off, numSamples) {
    const c0 = this.comb[0], c1 = this.comb[1], a0 = this.allPass[0], a1 = this.allPass[1];
    for (let i = off; i < off + numSamples; ++i) {
      const input = (left[i] + right[i]) * this.gain;
      let outL = 0, outR = 0;
      const damp = this.damping.getNextValue(), fb = this.feedback.getNextValue();
      for (let j = 0; j < 8; ++j) { outL += c0[j].process(input, damp, fb); outR += c1[j].process(input, damp, fb); }
      for (let j = 0; j < 4; ++j) { outL = a0[j].process(outL); outR = a1[j].process(outR); }
      const dry = this.dryGain.getNextValue(), wet1 = this.wetGain1.getNextValue(), wet2 = this.wetGain2.getNextValue();
      const l = left[i], r = right[i];
      left[i] = outL * wet1 + outR * wet2 + l * dry;
      right[i] = outR * wet1 + outL * wet2 + r * dry;
    }
  }
}

/** juce::Random (48-bit LCG). */
export class JRandom {
  constructor(seed) { this.seed = BigInt.asUintN(48, BigInt(seed)); }
  nextInt() {
    this.seed = (this.seed * 0x5deece66dn + 11n) & 0xffffffffffffn;
    return Number(BigInt.asIntN(32, this.seed >> 16n));
  }
  nextDouble() { return (this.nextInt() >>> 0) / 4294967296.0; }
  nextFloat() { return Math.min(f32((this.nextInt() >>> 0) / 4294967296.0), 0.99999994); }
}

export function decibelsToGain(db, minusInfinityDb = -100) {
  return db > minusInfinityDb ? Math.pow(10.0, db * 0.05) : 0.0;
}
export function gainToDecibels(gain, minusInfinityDb = -100) {
  return gain > 0 ? Math.max(minusInfinityDb, Math.log10(gain) * 20.0) : minusInfinityDb;
}

/** juce::NormalisableRange<float> (with interval and skew). */
export class NormalisableRange {
  constructor(start, end, interval = 0, skew = 1, symmetricSkew = false) {
    this.start = start; this.end = end; this.interval = interval; this.skew = skew; this.symmetricSkew = symmetricSkew;
  }
  setSkewForCentre(centre) { this.skew = Math.log(0.5) / Math.log((centre - this.start) / (this.end - this.start)); }
  convertTo0to1(v) {
    let p = (this.clamp(v) - this.start) / (this.end - this.start);
    if (this.skew === 1) return p;
    if (!this.symmetricSkew) return Math.pow(p, this.skew);
    const d = 2 * p - 1;
    return (1 + Math.sign(d) * Math.pow(Math.abs(d), this.skew)) / 2;
  }
  convertFrom0to1(p) {
    p = Math.min(1, Math.max(0, p));
    if (this.skew !== 1 && p > 0) {
      if (!this.symmetricSkew) p = Math.exp(Math.log(p) / this.skew);
      else {
        const d = 2 * p - 1;
        p = (1 + Math.sign(d) * Math.exp(Math.log(Math.abs(d)) / this.skew)) / 2;
      }
    }
    return this.start + (this.end - this.start) * p;
  }
  snapToLegalValue(v) {
    if (this.interval > 0) v = this.start + this.interval * Math.floor((v - this.start) / this.interval + 0.5);
    return this.clamp(v);
  }
  clamp(v) { return v <= this.start ? this.start : (v >= this.end ? this.end : v); }
}
