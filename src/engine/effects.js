// Port of src/engine/EffectsChain.{h,cpp}: Distortion -> Chorus -> Phaser -> Delay -> Reverb -> Width.
import { Reverb } from './juce.js';

const kTwoPi = 6.28318530717958647692;
const kPi = 3.14159265358979323846;
const clamp = (v, lo, hi) => (v < lo ? lo : (v > hi ? hi : v));
const flush = (v) => (Math.abs(v) < 1.0e-20 ? 0 : v);

export class FxSettings {
  constructor() {
    this.distMode = 0; this.distDrive = 0.4; this.distTone = 0.7; this.distMix = 0.5;
    this.chorusMix = 0.0; this.chorusRate = 0.6; this.chorusDepth = 0.5; this.chorusFeedback = 0.2; this.chorusDelayMs = 8.0;
    this.phaserMix = 0.0; this.phaserRate = 0.5; this.phaserDepth = 0.6; this.phaserFeedback = 0.4; this.phaserFreq = 800.0;
    this.delayMix = 0.0; this.delayTimeMs = 350.0; this.delayFeedback = 0.4; this.delayTone = 0.65; this.delayPingPong = false;
    this.reverbMix = 0.0; this.reverbSize = 0.55; this.reverbDamp = 0.45; this.reverbWidth = 1.0;
    this.stereoWidth = 1.0;
  }
}

function readDelayLinear(buf, writePos, delaySamples) {
  const size = buf.length;
  if (size <= 1) return 0;
  const clamped = clamp(delaySamples, 1.0, size - 2);
  let readPos = writePos - clamped;
  if (readPos < 0) readPos += size;
  const i0 = Math.trunc(readPos);
  const i1 = i0 + 1 < size ? i0 + 1 : 0;
  const frac = readPos - i0;
  return buf[i0] + frac * (buf[i1] - buf[i0]);
}

function onePoleCoeff(cutoffHz, sr) {
  const fc = clamp(cutoffHz, 10.0, 0.45 * sr);
  return 1.0 - Math.exp(-kTwoPi * fc / sr);
}

export class EffectsChain {
  constructor() {
    this.sampleRate = 44100;
    this.distLp = [0, 0]; this.distDcX = [0, 0]; this.distDcY = [0, 0]; this.crushHold = [0, 0]; this.crushPhase = 0;
    this.chorusBufL = new Float32Array(0); this.chorusBufR = new Float32Array(0); this.chorusWrite = 0; this.chorusPhase = 0;
    this.chorusFb = [0, 0]; this.chorusHp = [0, 0];
    this.phaserZ = [new Float64Array(6), new Float64Array(6)]; this.phaserFb = [0, 0]; this.phaserPhase = 0;
    this.delayBufL = new Float32Array(0); this.delayBufR = new Float32Array(0); this.delayWrite = 0;
    this.smoothedDelaySamples = 15000; this.delayLp = [0, 0]; this.delayHp = [0, 0];
    this.reverb = new Reverb();
  }

  prepare(sr) {
    this.sampleRate = sr > 0 ? sr : 44100;
    const chorusSamples = Math.max(64, Math.ceil(this.sampleRate * 0.08) + 8);
    this.chorusBufL = new Float32Array(chorusSamples); this.chorusBufR = new Float32Array(chorusSamples);
    const delaySamples = Math.max(64, Math.ceil(this.sampleRate * 1.6) + 8);
    this.delayBufL = new Float32Array(delaySamples); this.delayBufR = new Float32Array(delaySamples);
    this.reverb.setSampleRate(this.sampleRate);
    this.reset();
  }

  reset() {
    this.distLp = [0, 0]; this.distDcX = [0, 0]; this.distDcY = [0, 0]; this.crushHold = [0, 0]; this.crushPhase = 0;
    this.chorusBufL.fill(0); this.chorusBufR.fill(0); this.chorusWrite = 0; this.chorusPhase = 0;
    this.chorusFb = [0, 0]; this.chorusHp = [0, 0];
    this.phaserZ[0].fill(0); this.phaserZ[1].fill(0); this.phaserFb = [0, 0]; this.phaserPhase = 0;
    this.delayBufL.fill(0); this.delayBufR.fill(0); this.delayWrite = 0;
    this.smoothedDelaySamples = 0.35 * this.sampleRate; this.delayLp = [0, 0]; this.delayHp = [0, 0];
    this.reverb.reset();
  }

  /** Processes left/right[off .. off+n). */
  process(left, right, off, n, fx) {
    if (n <= 0) return;
    this.processDistortion(left, right, off, n, fx);
    this.processChorus(left, right, off, n, fx);
    this.processPhaser(left, right, off, n, fx);
    this.processDelay(left, right, off, n, fx);
    this.processReverb(left, right, off, n, fx);
    if (Math.abs(fx.stereoWidth - 1.0) > 0.0005) {
      const w = fx.stereoWidth;
      for (let i = off; i < off + n; ++i) {
        const mid = 0.5 * (left[i] + right[i]), side = 0.5 * (left[i] - right[i]) * w;
        left[i] = mid + side; right[i] = mid - side;
      }
    }
  }

  processDistortion(left, right, off, n, fx) {
    if (fx.distMode <= 0 || fx.distMix <= 0.0005) return;
    const driveNorm = clamp(fx.distDrive, 0, 1);
    const drive = 1.0 + driveNorm * 19.0;
    const mix = clamp(fx.distMix, 0, 1);
    const toneHz = 600.0 * Math.pow(30.0, clamp(fx.distTone, 0, 1));
    const lpAlpha = onePoleCoeff(toneHz, this.sampleRate);
    const dcR = 1.0 - kTwoPi * 12.0 / this.sampleRate;
    const softNorm = 1.0 / Math.tanh(drive);
    const hardNorm = 1.0 / (1.0 + 0.35 * driveNorm);
    const foldGain = 1.0 + driveNorm * 6.0;
    const crushStep = 1.0 + driveNorm * driveNorm * 28.0;
    const quantLevels = Math.pow(2.0, 14.0 - driveNorm * 11.5);
    const mode = fx.distMode;
    const { distDcX, distDcY, distLp, crushHold } = this;

    const shape = (x, ch) => {
      let y = x;
      switch (mode) {
        case 1: y = Math.tanh(x * drive) * softNorm; break;
        case 2: y = clamp(x * drive, -1, 1) * hardNorm; break;
        case 3: {
          const biased = x * (1.0 + driveNorm * 10.0) + 0.18 * driveNorm;
          const sat = biased >= 0 ? Math.tanh(biased) : Math.tanh(biased * 0.75) / 0.75;
          const dcOut = sat - distDcX[ch] + dcR * distDcY[ch];
          distDcX[ch] = sat; distDcY[ch] = flush(dcOut);
          y = dcOut * 0.85;
          break;
        }
        case 4: y = Math.sin(x * foldGain * (kPi * 0.5)); break;
        case 5: { const held = crushHold[ch]; const q = held * quantLevels; y = (q < 0 ? -Math.round(-q) : Math.round(q)) / quantLevels; break; }
        case 6: {
          const driven = Math.tanh(x * (1.0 + driveNorm * 8.0));
          const rect = Math.abs(driven) * 1.4 - 0.35;
          const dcOut = rect - distDcX[ch] + dcR * distDcY[ch];
          distDcX[ch] = rect; distDcY[ch] = flush(dcOut);
          y = dcOut;
          break;
        }
      }
      distLp[ch] = flush(distLp[ch] + lpAlpha * (y - distLp[ch]));
      return distLp[ch];
    };

    for (let i = off; i < off + n; ++i) {
      if (mode === 5) {
        this.crushPhase += 1.0;
        if (this.crushPhase >= crushStep) { this.crushPhase -= crushStep; crushHold[0] = left[i]; crushHold[1] = right[i]; }
      }
      const dryL = left[i], dryR = right[i];
      const wetL = shape(dryL, 0), wetR = shape(dryR, 1);
      left[i] = dryL + mix * (wetL - dryL);
      right[i] = dryR + mix * (wetR - dryR);
    }
  }

  processChorus(left, right, off, n, fx) {
    if (fx.chorusMix <= 0.0005 || this.chorusBufL.length === 0) return;
    const bufL = this.chorusBufL, bufR = this.chorusBufR, bufSize = bufL.length;
    const mix = clamp(fx.chorusMix, 0, 1), depth = clamp(fx.chorusDepth, 0, 1), fb = clamp(fx.chorusFeedback, 0, 0.75);
    const baseMs = clamp(fx.chorusDelayMs, 2, 25);
    const modMs = Math.min(baseMs * 0.45, 6.0) * depth;
    const baseSamples = baseMs * 0.001 * this.sampleRate, modSamples = modMs * 0.001 * this.sampleRate;
    const phaseInc = clamp(fx.chorusRate, 0.05, 8.0) / this.sampleRate;
    const hpAlpha = onePoleCoeff(120.0, this.sampleRate);
    const cfb = this.chorusFb, chp = this.chorusHp;
    for (let i = off; i < off + n; ++i) {
      const inL = left[i], inR = right[i];
      bufL[this.chorusWrite] = Math.tanh(inL + cfb[0] * fb);
      bufR[this.chorusWrite] = Math.tanh(inR + cfb[1] * fb);
      const p = this.chorusPhase * kTwoPi;
      const s0 = Math.sin(p), s1 = Math.cos(p);
      const tapL1 = readDelayLinear(bufL, this.chorusWrite, baseSamples + modSamples * s0);
      const tapL2 = readDelayLinear(bufL, this.chorusWrite, baseSamples * 1.35 - modSamples * s1);
      const tapR1 = readDelayLinear(bufR, this.chorusWrite, baseSamples + modSamples * s1);
      const tapR2 = readDelayLinear(bufR, this.chorusWrite, baseSamples * 1.35 + modSamples * s0);
      let wetL = 0.5 * (tapL1 + tapL2), wetR = 0.5 * (tapR1 + tapR2);
      chp[0] = flush(chp[0] + hpAlpha * (wetL - chp[0]));
      chp[1] = flush(chp[1] + hpAlpha * (wetR - chp[1]));
      wetL -= chp[0]; wetR -= chp[1];
      cfb[0] = flush(wetL); cfb[1] = flush(wetR);
      left[i] = inL * (1.0 - 0.5 * mix) + wetL * mix;
      right[i] = inR * (1.0 - 0.5 * mix) + wetR * mix;
      if (++this.chorusWrite >= bufSize) this.chorusWrite = 0;
      this.chorusPhase += phaseInc;
      if (this.chorusPhase >= 1.0) this.chorusPhase -= 1.0;
    }
  }

  processPhaser(left, right, off, n, fx) {
    if (fx.phaserMix <= 0.0005) return;
    const mix = clamp(fx.phaserMix, 0, 1), depth = clamp(fx.phaserDepth, 0, 1), fb = clamp(fx.phaserFeedback, -0.85, 0.85);
    const centerHz = clamp(fx.phaserFreq, 100, 4000);
    const phaseInc = clamp(fx.phaserRate, 0.05, 8.0) / this.sampleRate;
    const sr = this.sampleRate;
    const runAllpass = (input, coeff, z) => {
      let y = input;
      for (let s = 0; s < 6; ++s) {
        const out = coeff * y + z[s];
        z[s] = flush(y - coeff * out);
        y = out;
      }
      return y;
    };
    let coeffL = 0, coeffR = 0;
    const pfb = this.phaserFb;
    for (let k = 0; k < n; ++k) {
      const i = off + k;
      if ((k & 7) === 0) {
        const p = this.phaserPhase * kTwoPi;
        const lfoL = Math.sin(p), lfoR = Math.cos(p);
        const fcL = clamp(centerHz * Math.pow(2.0, lfoL * depth * 2.5), 40.0, 0.42 * sr);
        const fcR = clamp(centerHz * Math.pow(2.0, lfoR * depth * 2.5), 40.0, 0.42 * sr);
        const tL = Math.tan(kPi * fcL / sr), tR = Math.tan(kPi * fcR / sr);
        coeffL = (tL - 1.0) / (tL + 1.0);
        coeffR = (tR - 1.0) / (tR + 1.0);
      }
      const inL = left[i], inR = right[i];
      const apL = runAllpass(Math.tanh(inL + pfb[0] * fb), coeffL, this.phaserZ[0]);
      const apR = runAllpass(Math.tanh(inR + pfb[1] * fb), coeffR, this.phaserZ[1]);
      pfb[0] = flush(apL); pfb[1] = flush(apR);
      left[i] = inL * (1.0 - 0.5 * mix) + apL * (0.5 * mix);
      right[i] = inR * (1.0 - 0.5 * mix) + apR * (0.5 * mix);
      this.phaserPhase += phaseInc;
      if (this.phaserPhase >= 1.0) this.phaserPhase -= 1.0;
    }
  }

  processDelay(left, right, off, n, fx) {
    if (fx.delayMix <= 0.0005 || this.delayBufL.length === 0) return;
    const bufL = this.delayBufL, bufR = this.delayBufR, bufSize = bufL.length;
    const mix = clamp(fx.delayMix, 0, 1), fb = clamp(fx.delayFeedback, 0, 0.9);
    const targetSamples = clamp(fx.delayTimeMs * 0.001 * this.sampleRate, 1.0, bufSize - 2);
    const smoothAlpha = onePoleCoeff(12.0, this.sampleRate);
    const toneHz = 400.0 * Math.pow(45.0, clamp(fx.delayTone, 0, 1));
    const lpAlpha = onePoleCoeff(toneHz, this.sampleRate);
    const hpAlpha = onePoleCoeff(60.0, this.sampleRate);
    const lp = this.delayLp, hp = this.delayHp;
    for (let i = off; i < off + n; ++i) {
      this.smoothedDelaySamples += smoothAlpha * (targetSamples - this.smoothedDelaySamples);
      const tapL = readDelayLinear(bufL, this.delayWrite, this.smoothedDelaySamples);
      const tapR = readDelayLinear(bufR, this.delayWrite, this.smoothedDelaySamples);
      lp[0] = flush(lp[0] + lpAlpha * (tapL - lp[0]));
      lp[1] = flush(lp[1] + lpAlpha * (tapR - lp[1]));
      hp[0] = flush(hp[0] + hpAlpha * (lp[0] - hp[0]));
      hp[1] = flush(hp[1] + hpAlpha * (lp[1] - hp[1]));
      const dampL = lp[0] - hp[0], dampR = lp[1] - hp[1];
      const inL = left[i], inR = right[i];
      if (fx.delayPingPong) {
        const mono = 0.5 * (inL + inR);
        bufL[this.delayWrite] = Math.tanh(mono + dampR * fb);
        bufR[this.delayWrite] = Math.tanh(dampL * fb);
      } else {
        bufL[this.delayWrite] = Math.tanh(inL + dampL * fb);
        bufR[this.delayWrite] = Math.tanh(inR + dampR * fb);
      }
      left[i] = inL + mix * (tapL - inL * 0.35);
      right[i] = inR + mix * (tapR - inR * 0.35);
      if (++this.delayWrite >= bufSize) this.delayWrite = 0;
    }
  }

  processReverb(left, right, off, n, fx) {
    if (fx.reverbMix <= 0.0005) return;
    const mix = clamp(fx.reverbMix, 0, 1);
    this.reverb.setParameters({
      roomSize: clamp(fx.reverbSize, 0, 1), damping: clamp(fx.reverbDamp, 0, 1), width: clamp(fx.reverbWidth, 0, 1),
      wetLevel: mix * 0.65, dryLevel: 1.0 - 0.35 * mix, freezeMode: 0,
    });
    this.reverb.processStereo(left, right, off, n);
  }
}
