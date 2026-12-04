// Port of src/core/Templates.h
import { Curve, CurvePoint, CurveRange, CurveShape } from './curve.js';
import { Mode } from './types.js';

/*
    The Menu's "New from template" list, one submenu per category.

    Most templates are a formula and nothing else: loading one keeps the synth settings. A template with synth
    settings (or frame routes) is a whole sound: loading it puts every synth knob back to its default first,
    then applies its own. Knobs are the formula's parameters, with their ranges, values and mod wheel depths.
*/

/** A parameter the template's formula uses: its range, where its knob starts, and how far the mod wheel moves it. */
const knob = (name, minValue, maxValue, value, wheelDepth = 0.0) => ({ name, minValue, maxValue, value, wheelDepth });

/** A synth setting, as a host parameter id and a value in that parameter's own units (seconds, Hz, a choice's index...). */
const setting = (id, value) => ({ id, value });

/** A frame route: the frame position moving a knob ("reverbMix", "fltCutoff"...) by amount (-1..1 of its range). */
const route = (target, amount) => ({ target, amount });

// The choices of the synth's choice parameters, by index.
const lfoShape = Object.freeze({ Sine: 0, Triangle: 1, SawUp: 2, Square: 3, SawDown: 4, SampleHold: 5 });
const uniMode = Object.freeze({ Linear: 0, Super: 1, Octave: 2, Fifth: 3 });
const voiceMode = Object.freeze({ Poly: 0, MonoLegato: 1, MonoRetrig: 2 });
const subOctave = Object.freeze({ Down2: 0, Down1: 1, Same: 2 });
const subShape = Object.freeze({ Sine: 0, Triangle: 1, Saw: 2, Square: 3 });
const filterType = Object.freeze({ Off: 0, LP12: 1, LP24: 2, HP12: 3, BP12: 4, Notch: 5 });
const distMode = Object.freeze({ Off: 0, Soft: 1, Hard: 2, Tube: 3, Fold: 4, Bitcrush: 5, Rectify: 6 });

/** Curve helper for templates: points as [x, y] pairs. */
function templateCurve(points, shape = CurveShape.Smooth) {
  const c = new Curve();
  c.points = points.map(([x, y]) => new CurvePoint(x, y));
  c.shape = shape;
  return c;
}

/** An automation curve from low to high: points as [x, value] pairs, in the range's own units. */
function automationCurve(low, high, whole, points, shape = CurveShape.Smooth) {
  const c = templateCurve(points.map(([x, v]) => [x, (v - low) / (high - low)]), shape);
  c.range = new CurveRange(low, high, whole);
  return c;
}

/** Harmonic levels 1/n for harmonics 1, 1 + step, 1 + 2 step, ... up to `to` (index 0 = harmonic 1). */
function sawLevels(to, step = 1) {
  const levels = new Array(to).fill(0);
  for (let h = 1; h <= to; h += step) levels[h - 1] = 1 / h;
  return levels;
}

/** The levels with every `every`th harmonic taken out. */
function withGaps(levels, every) {
  return levels.map((v, i) => ((i + 1) % every === 0 ? 0 : v));
}

const T = (o) => ({
  name: '', category: '', formula: '', mode: Mode.Waveform, note: '',
  drawn: [], drawings: [], curves: [], knobs: [], synth: [], routes: [], sketches: [], axis3D: 'frame',
  ...o,
  drawn: (o.drawn || []).map(Math.fround),
  drawings: (o.drawings || []).map((d) => d.map(Math.fround)),
  /** Whether loading it sets up the synth too (or keeps the synth as it is). */
  isWholeSound() { return this.synth.length > 0 || this.routes.length > 0; },
});

let list = null;
export function templates() {
  if (list) return list;
  const W = Mode.Waveform, S = Mode.Spectral;
  const { Steps, Linear, Exponential, Logarithmic } = CurveShape;

  list = [
    // ---- Starting points: one idea each, formula only -------------------------------------
    T({ name: 'Sine', category: 'Starting points', formula: 'sine()', mode: W, note: 'pure sine' }),
    T({ name: 'Saw', category: 'Starting points', formula: 'saw()', mode: W, note: 'plain saw' }),
    T({ name: 'Square (PWM)', category: 'Starting points', formula: 'square(_, _, sweep(0.5, 0.95))', mode: W,
      note: 'pulse width sweeps across frames' }),
    T({ name: 'Folded sine', category: 'Starting points', formula: 'fold(sine(), sweep(0, 1))', mode: W,
      note: 'fold depth sweeps across frames' }),
    T({ name: 'FM growl', category: 'Starting points', formula: 'sine(fm(phase, sine(_, 2), sweep(0, 0.8)))', mode: W,
      note: 'FM depth sweeps across frames' }),
    T({ name: 'Sync sweep', category: 'Starting points', formula: 'saw(sync(phase, sweep(1, 6)))', mode: W,
      note: 'sync ratio sweeps across frames' }),
    T({ name: 'Bitcrushed', category: 'Starting points', formula: 'crush(sine(_, 1), sweep(8, 2))', mode: W,
      note: 'bit depth falls across frames' }),
    T({ name: 'Morph sine to square', category: 'Starting points', formula: 'morph(sine(), square())', mode: W,
      note: 'sine to square across frames' }),
    T({ name: 'Sketchbook', category: 'Starting points', formula: 'lpf(saw(), 0.5, 0.3)', mode: W,
      note: 'two sketches: select one + Hear selection, or drag it onto the formula',
      sketches: ['fold(triangle(), 0.7)', 'sine(fm(phase, sine(phase, 3), 0.3))'] }),

    // ---- Leads ---------------------------------------------------------------------------
    T({ name: 'Sync screamer', category: 'Leads', formula: 'softclip(saw(sync(phase, sweep(1, 7, 0.35))), drive)', mode: W,
      note: 'env sweeps the sync ratio; mono legato, fifth unison',
      knobs: [knob('drive', 0, 1, 0.25)],
      synth: [setting('voiceMode', voiceMode.MonoLegato), setting('glide', 0.07),
        setting('modA', 0), setting('modD', 0.9), setting('modS', 0.35), setting('envToFrame', 0.9),
        setting('uniVoices', 2), setting('uniMode', uniMode.Fifth), setting('uniDetune', 8),
        setting('delayMix', 0.22), setting('delayTime', 375), setting('delayFeedback', 0.35), setting('delayPingPong', 1),
        setting('reverbMix', 0.15), setting('gain', -12)] }),
    T({ name: 'Talk box', category: 'Leads',
      formula: 'falloff(0.9) * (0.1 + formant(peak(1.5, 3.5, 0.5, 0.3), 1.2) + 0.8 * formant(sweep(4.3, 11.5, 0.65), 1.8) + 0.25 * formant(15, 4))',
      mode: S, note: "S&H LFO picks vowels: 'oo', 'ah', 'ee' across frames",
      synth: [setting('voiceMode', voiceMode.MonoLegato), setting('glide', 0.05),
        setting('frame', 0.5), setting('lfoToFrame', 1), setting('lfoShape', lfoShape.SampleHold), setting('lfoRate', 5),
        setting('uniVoices', 2), setting('uniDetune', 8),
        setting('distMode', distMode.Soft), setting('distDrive', 0.3), setting('distMix', 0.3),
        setting('delayMix', 0.2), setting('delayTime', 300), setting('reverbMix', 0.15), setting('gain', -11)] }),
    T({ name: 'Mod wheel lead', category: 'Leads', formula: 'lpf(fold(saw() + 0.4 * square(phase, 2, 0.3), fold_amt), bright, 0.45)',
      mode: W, note: 'the mod wheel folds (blue dot); 3D view sweeps fold_amt',
      knobs: [knob('fold_amt', 0, 1, 0.1, 0.8), knob('bright', 0.2, 0.8, 0.55)],
      synth: [setting('voiceMode', voiceMode.MonoRetrig), setting('glide', 0.03),
        setting('uniVoices', 2), setting('uniDetune', 10),
        setting('chorusMix', 0.2), setting('delayMix', 0.18), setting('reverbMix', 0.12), setting('gain', -11)],
      axis3D: 'fold_amt' }),
    T({ name: 'Velocity bite', category: 'Leads',
      formula: 'softclip(lpf(saw() + 0.5 * saw(phase, 2), 0.25 + 0.4 * velocity, 0.5), 0.15 + 0.7 * velocity)',
      mode: W, note: 'live velocity: harder is brighter and dirtier (mono)',
      synth: [setting('voiceMode', voiceMode.MonoRetrig), setting('velToAmp', 0.4),
        setting('delayMix', 0.15), setting('delayTime', 280), setting('reverbMix', 0.12), setting('gain', -12)] }),

    // ---- Basses --------------------------------------------------------------------------
    T({ name: 'Reese', category: 'Basses', formula: 'lpf(flanger(saw(), wobble(0.45, 0.3, 1), 0.6, 0.8), 0.4, 0.2)', mode: W,
      note: 'a free LFO drifts a flanger comb; detuned pair + sub',
      synth: [setting('voiceMode', voiceMode.MonoLegato), setting('glide', 0.05), setting('octave', -1),
        setting('frame', 0.5), setting('lfoToFrame', 1), setting('lfoRate', 0.25), setting('lfoRetrig', 0),
        setting('uniVoices', 2), setting('uniDetune', 14),
        setting('subLevel', 0.5), setting('subOctave', subOctave.Down1), setting('subShape', subShape.Sine),
        setting('distMode', distMode.Tube), setting('distDrive', 0.35), setting('distMix', 0.35)] }),
    T({ name: 'Wobble', category: 'Basses', formula: 'lpf(softclip(saw() + 0.5 * square(phase, 2), 0.4), sweep(0.1, 0.62), 0.55)',
      mode: W, note: 'LFO > frame sweeps the filter baked into the table',
      synth: [setting('voiceMode', voiceMode.MonoLegato), setting('octave', -1),
        setting('frame', 0.5), setting('lfoToFrame', 1), setting('lfoRate', 3), setting('lfoShape', lfoShape.Sine),
        setting('subLevel', 0.6), setting('uniVoices', 2), setting('uniDetune', 6),
        setting('distMode', distMode.Soft), setting('distDrive', 0.35), setting('distMix', 0.3)] }),
    T({ name: 'Acid', category: 'Basses', formula: 'lpf(saw(), sweep(0.08, 0.62, 0.3), 0.85)', mode: W,
      note: 'env and velocity open a resonant lpf; legato glide',
      synth: [setting('voiceMode', voiceMode.MonoLegato), setting('glide', 0.08), setting('octave', -1),
        setting('modA', 0), setting('modD', 0.28), setting('modS', 0.1), setting('modR', 0.2),
        setting('envToFrame', 0.85), setting('velToFrame', 0.25),
        setting('distMode', distMode.Tube), setting('distDrive', 0.55), setting('distMix', 0.5),
        setting('delayMix', 0.18), setting('delayTime', 250), setting('delayFeedback', 0.3), setting('gain', -5.5)] }),
    T({ name: 'FM pluck bass', category: 'Basses',
      formula: 'softclip(sine(fm(phase, sine(phase, 2) + 0.3 * sine(phase, 5), sweep(0.02, 0.6, 0.6))), 0.25)', mode: W,
      note: 'env decays the FM depth: bright attack, round body',
      synth: [setting('voiceMode', voiceMode.MonoRetrig), setting('octave', -1),
        setting('ampA', 0), setting('ampD', 0.8), setting('ampS', 0.4), setting('ampR', 0.15),
        setting('modA', 0), setting('modD', 0.35), setting('modS', 0.05), setting('envToFrame', 1),
        setting('subLevel', 0.35)] }),
    T({ name: 'Rubber bass', category: 'Basses', formula: 'sine(warp(phase, sweep(0.5, 0.92, 0.4)))', mode: W,
      note: 'phase warp (CZ-style) on env; a frame route moves the voice filter',
      synth: [setting('voiceMode', voiceMode.MonoLegato), setting('glide', 0.04), setting('octave', -1),
        setting('modA', 0), setting('modD', 0.25), setting('modS', 0.2), setting('envToFrame', 0.9),
        setting('fltType', filterType.LP24), setting('fltCutoff', 900), setting('fltReso', 0.25), setting('fltDrive', 0.3),
        setting('fltKey', 0.5), setting('gain', -5.5)],
      routes: [route('fltCutoff', 0.35)] }),

    // ---- Pads ----------------------------------------------------------------------------
    T({ name: 'Glass bloom', category: 'Pads', formula: 'morph(lpf(saw(), 0.32, 0.15), fold(sine() + 0.3 * sine(phase, 3), 0.8))',
      mode: W, note: 'a slow env folds each note into glass; routes widen the FX',
      synth: [setting('ampA', 0.6), setting('ampR', 2),
        setting('modA', 3), setting('modS', 1), setting('modR', 2), setting('envToFrame', 1),
        setting('uniVoices', 5), setting('uniMode', uniMode.Super), setting('uniDetune', 25),
        setting('chorusMix', 0.2), setting('reverbMix', 0.2), setting('reverbSize', 0.8), setting('gain', -11)],
      routes: [route('reverbMix', 0.3), route('chorusMix', 0.25)] }),
    T({ name: 'Choir', category: 'Pads',
      formula: 'falloff(1.1) * (0.05 + formant(sweep(3.4, 1.6), 1.1) + 0.6 * formant(sweep(5.6, 4.2), 1.4) + 0.3 * formant(15, 2.5))',
      mode: S, note: "formants drift 'aah' to 'ooh' on a slow LFO",
      synth: [setting('ampA', 1.2), setting('ampR', 2.5),
        setting('frame', 0.5), setting('lfoToFrame', 0.7), setting('lfoRate', 0.12), setting('lfoRetrig', 0),
        setting('uniVoices', 6), setting('uniDetune', 14), setting('uniSpread', 0.9),
        setting('chorusMix', 0.4), setting('chorusDepth', 0.6),
        setting('reverbMix', 0.45), setting('reverbSize', 0.9), setting('reverbDamp', 0.6), setting('stereoWidth', 1.3),
        setting('gain', -11)] }),
    T({ name: 'Phaser drift', category: 'Pads', formula: 'phaser(saw() + 0.5 * triangle(phase, 2), sweep(0.12, 0.55), 0.6, 1)', mode: W,
      note: 'an in-formula phaser swept by a slow LFO',
      synth: [setting('ampA', 0.8), setting('ampR', 1.8),
        setting('frame', 0.5), setting('lfoToFrame', 1), setting('lfoRate', 0.08), setting('lfoShape', lfoShape.Triangle),
        setting('lfoRetrig', 0),
        setting('uniVoices', 4), setting('uniDetune', 18),
        setting('reverbMix', 0.3), setting('reverbSize', 0.75), setting('stereoWidth', 1.4), setting('gain', -3)] }),

    // ---- Keys and bells ------------------------------------------------------------------
    T({ name: 'FM e-piano', category: 'Keys & bells',
      formula: 'sine(fm(phase, sine(), sweep(0.03, 0.14))) + 0.4 * sine(fm(phase, sine(phase, 14), sweep(0, 0.22, 0.7)))',
      mode: W, note: 'two FM pairs, body and tine; env and velocity brighten',
      synth: [setting('ampA', 0.002), setting('ampD', 2.2), setting('ampS', 0), setting('ampR', 0.4),
        setting('modA', 0), setting('modD', 0.9), setting('modS', 0.1), setting('envToFrame', 0.75), setting('velToFrame', 0.25),
        setting('chorusMix', 0.35), setting('chorusRate', 0.8), setting('reverbMix', 0.2)] }),
    T({ name: 'Glass bells', category: 'Keys & bells',
      formula: 'mix(sine(), ring(sine(phase, 3), sine(phase, 7)) + 0.5 * ring(sine(phase, 2), sine(phase, 13)), sweep(0, 0.85))',
      mode: W, note: 'ring-mod partials ring out into a pure sine',
      synth: [setting('ampA', 0), setting('ampD', 3), setting('ampS', 0), setting('ampR', 1.5),
        setting('modA', 0), setting('modD', 1.2), setting('modS', 0), setting('envToFrame', 1),
        setting('delayMix', 0.25), setting('delayTime', 420), setting('delayFeedback', 0.45), setting('delayPingPong', 1),
        setting('reverbMix', 0.4), setting('reverbSize', 0.85), setting('gain', -11)] }),
    T({ name: 'Noise pluck', category: 'Keys & bells', formula: 'lpf(saw() + 0.4 * steps(phase, 48), sweep(0.12, 0.75, 0.35), 0.15)',
      mode: W, note: 'a noise-burst pluck: env closes the lpf, higher notes stay brighter',
      synth: [setting('ampA', 0), setting('ampD', 0.7), setting('ampS', 0), setting('ampR', 0.35),
        setting('modA', 0), setting('modD', 0.22), setting('modS', 0), setting('envToFrame', 1), setting('noteToFrame', 0.3),
        setting('delayMix', 0.25), setting('delayTime', 330), setting('reverbMix', 0.2), setting('stereoWidth', 1.2)] }),
    T({ name: 'Drawbar organ', category: 'Keys & bells', formula: 'drawn + (harmonic == 3) * frame', mode: S,
      note: 'drawn drawbars; env adds 3rd-harmonic percussion',
      drawn: [1, 0.8, 0.3, 0.6, 0, 0.4, 0, 0.5],
      synth: [setting('ampA', 0.003), setting('ampD', 0.1), setting('ampS', 1), setting('ampR', 0.06),
        setting('modA', 0), setting('modD', 0.35), setting('modS', 0), setting('envToFrame', 1),
        setting('chorusMix', 0.45), setting('chorusRate', 6), setting('chorusDepth', 0.35),
        setting('distMode', distMode.Tube), setting('distDrive', 0.25), setting('distMix', 0.3), setting('reverbMix', 0.15)] }),
    T({ name: 'Clav', category: 'Keys & bells', formula: 'hpf(square(phase, 1, sweep(0.1, 0.32)), 0.1, 0.35)', mode: W,
      note: 'velocity widens the pulse; FX phaser',
      synth: [setting('ampA', 0), setting('ampD', 0.9), setting('ampS', 0), setting('ampR', 0.08), setting('velToFrame', 0.8),
        setting('phaserMix', 0.35), setting('phaserRate', 0.6), setting('gain', -3)] }),

    // ---- Textures and FX -----------------------------------------------------------------
    T({ name: 'Chip tune', category: 'Textures',
      formula: '0.5 * crush(triangle(quantize(phase, curve)), curve) + 0.5 * square(phase, 2, curve)', mode: W,
      note: 'three automation lanes in whole steps; an S&H LFO picks one',
      curves: [automationCurve(4, 32, true, [[0, 32], [0.25, 16], [0.5, 8], [0.75, 4]], Steps),
        automationCurve(2, 6, true, [[0, 6], [1, 2]], Linear),
        automationCurve(0.125, 0.5, false, [[0, 0.5], [0.375, 0.25], [0.625, 0.125], [0.875, 0.25]], Steps)],
      synth: [setting('voiceMode', voiceMode.MonoLegato), setting('ampA', 0), setting('ampR', 0.05),
        setting('frame', 0.5), setting('lfoToFrame', 1), setting('lfoShape', lfoShape.SampleHold), setting('lfoRate', 8),
        setting('distMode', distMode.Hard), setting('distDrive', 0.2), setting('distMix', 0.2),
        setting('delayMix', 0.2), setting('delayTime', 180), setting('delayPingPong', 1), setting('gain', -5)] }),
    T({ name: 'Jet flanger', category: 'Textures', formula: 'flanger(saw() + 0.4 * steps(phase, 64), sweep(0.15, 0.7), 0.6, 1)', mode: W,
      note: 'an in-formula flanger comb swept by a slow LFO',
      synth: [setting('ampA', 0.4), setting('ampR', 1.5),
        setting('frame', 0.5), setting('lfoToFrame', 1), setting('lfoRate', 0.1), setting('lfoShape', lfoShape.Triangle),
        setting('lfoRetrig', 0), setting('uniVoices', 3), setting('uniDetune', 10),
        setting('reverbMix', 0.35), setting('reverbSize', 0.7), setting('gain', -14)] }),
    T({ name: 'Grit drone', category: 'Textures', formula: 'bpf(0.5 * saw() + 0.3 * steps(phase, 128) + 0.2 * rand, wobble(0.42, 0.18, 2), 0.75)',
      mode: W, note: 'noise and rand through a wandering bandpass; octave unison',
      synth: [setting('ampA', 2), setting('ampR', 3), setting('octave', -1),
        setting('frame', 0.5), setting('lfoToFrame', 1), setting('lfoRate', 0.05), setting('lfoRetrig', 0),
        setting('uniVoices', 4), setting('uniMode', uniMode.Octave), setting('uniDetune', 30),
        setting('distMode', distMode.Bitcrush), setting('distDrive', 0.3), setting('distMix', 0.25),
        setting('delayMix', 0.3), setting('delayTime', 700), setting('delayFeedback', 0.6),
        setting('reverbMix', 0.5), setting('reverbSize', 0.95), setting('reverbDamp', 0.3)] }),
    T({ name: 'Filter crossing', category: 'Textures',
      formula: 'notch(bpf(saw() + square(phase, 3, 0.3), sweep(0.2, 0.42), 0.4), sweep(0.5, 0.25), 0.6)', mode: W,
      note: 'a bandpass and a notch sweep past each other',
      synth: [setting('ampA', 0.3), setting('ampR', 1),
        setting('frame', 0.5), setting('lfoToFrame', 1), setting('lfoRate', 0.2), setting('lfoShape', lfoShape.Triangle),
        setting('uniVoices', 3), setting('uniDetune', 12), setting('delayMix', 0.2), setting('reverbMix', 0.25), setting('gain', -13)] }),
    T({ name: 'Riser', category: 'Textures', formula: 'hpf(saw() + 0.5 * steps(phase, 256), sweep(0, 0.45), 0.3)', mode: W,
      note: 'hold a note: env climbs the table, frame routes open reverb and width',
      synth: [setting('ampA', 0.5), setting('ampR', 2),
        setting('modA', 5), setting('modS', 1), setting('envToFrame', 1),
        setting('uniVoices', 6), setting('uniMode', uniMode.Super), setting('uniDetune', 30),
        setting('reverbMix', 0.1), setting('reverbSize', 0.85), setting('stereoWidth', 0.6)],
      routes: [route('reverbMix', 0.6), route('stereoWidth', 0.4), route('delayMix', 0.35)] }),

    // ---- Spectral ------------------------------------------------------------------------
    T({ name: 'Bright to dark (spectral)', category: 'Spectral', formula: 'falloff(sweep(0.6, 2.5))', mode: S,
      note: 'spectral slope sweeps bright to dark' }),
    T({ name: 'Hollow (spectral)', category: 'Spectral', formula: 'hollow() * falloff(1)', mode: S, note: 'odd harmonics only' }),
    T({ name: 'Vowel (spectral)', category: 'Spectral', formula: 'falloff(1) * (0.2 + formant(sweep(4, 9), 2) + 0.8 * formant(sweep(18, 11), 3))',
      mode: S, note: "two formants sweep 'ah' to 'ee'" }),
    T({ name: 'Draw your own (spectral)', category: 'Spectral', formula: 'drawn', mode: S, note: 'editable drawn harmonics',
      drawn: [1.0, 0.5, 0.33, 0.25, 0.2] }),
    T({ name: 'Spectral comb', category: 'Spectral', formula: 'falloff(0.8) * (0.55 + 0.45 * cos(tau * harmonic * sweep(0.04, 0.5, 0.4)))',
      mode: S, note: 'a cosine comb across the harmonics; the LFO slides it',
      synth: [setting('ampA', 0.3), setting('ampR', 1),
        setting('frame', 0.5), setting('lfoToFrame', 1), setting('lfoRate', 0.2),
        setting('uniVoices', 3), setting('uniDetune', 12), setting('reverbMix', 0.25), setting('gain', -11)] }),
    T({ name: 'Odd to even', category: 'Spectral', formula: 'falloff(1.3) * mix(odd(harmonic), even(harmonic) + (harmonic == 1), frame)',
      mode: S, note: 'the mod wheel morphs odd harmonics into even',
      synth: [setting('voiceMode', voiceMode.MonoLegato), setting('glide', 0.04), setting('wheelToFrame', 1),
        setting('delayMix', 0.15), setting('reverbMix', 0.15)] }),
    T({ name: 'Additive bell', category: 'Spectral',
      formula: '(harmonic == 1) + 0.7 * (harmonic == 2) * frame ^ 0.5 + 0.5 * (harmonic == 5) * frame + 0.4 * (harmonic == 9) * frame ^ 2 + 0.3 * (harmonic == 14) * frame ^ 3 + 0.2 * (harmonic == 21) * frame ^ 4',
      mode: S, note: 'each partial fades at its own rate (frame ^ n)',
      synth: [setting('ampA', 0), setting('ampD', 4), setting('ampS', 0), setting('ampR', 2),
        setting('modA', 0), setting('modD', 2.5), setting('modS', 0), setting('envToFrame', 1),
        setting('delayMix', 0.15), setting('reverbMix', 0.35)] }),
    T({ name: 'Resonant sweep', category: 'Spectral',
      formula: 'falloff(1) * lowpass(sweep(3, 48, 0.3), 3) + 0.5 * formant(sweep(3, 48, 0.3), 1.5)', mode: S,
      note: 'lowpass plus a formant riding its cutoff: a resonant filter made of spectra',
      synth: [setting('voiceMode', voiceMode.MonoLegato), setting('glide', 0.05),
        setting('modA', 0), setting('modD', 0.6), setting('modS', 0.2), setting('envToFrame', 1),
        setting('delayMix', 0.15), setting('reverbMix', 0.1)] }),
    T({ name: 'Drawn morph', category: 'Spectral', formula: 'morph(drawn, drawn)', mode: S,
      note: 'two drawings; the mod wheel morphs between them',
      drawings: [withGaps(sawLevels(24), 3), sawLevels(23, 2)],
      synth: [setting('wheelToFrame', 1), setting('uniVoices', 3), setting('uniDetune', 10), setting('reverbMix', 0.15),
        setting('gain', -14)] }),

    // ---- Layers across the wavetable ------------------------------------------------------
    T({ name: 'Harmonic layers', category: 'Layers',
      formula: 'layer_add(layer_add(layer_add(sine(), sine(phase, 2), curve), sine(phase, 5), curve), sine(phase, 7), curve)', mode: W,
      note: 'harmonics 2, 5, 7 at start, middle, end',
      curves: [templateCurve([[0, 1], [0.25, 1], [0.45, 0], [1, 0]]),
        templateCurve([[0, 0], [0.25, 0], [0.45, 1], [0.6, 1], [0.8, 0], [1, 0]]),
        templateCurve([[0, 0], [0.6, 0], [0.85, 1], [1, 1]])] }),
    T({ name: 'Every blend mode', category: 'Layers',
      formula: 'layer_fm(layer_ring(layer_mix(layer_sub(layer_add(saw(), sine(phase, 3), curve), saw(phase, 2), curve), fold(dry, 0.7), curve), sine(phase, 5), curve), dry, curve, 0.3)',
      mode: W, note: 'Add, Subtract, Blend, Multiply, FM: one lane each; hold a note',
      curves: [templateCurve([[0, 1], [0.15, 1], [0.25, 0]]),
        templateCurve([[0, 0], [0.15, 0], [0.25, 0.5], [0.4, 0.5], [0.5, 0]]),
        templateCurve([[0.35, 0], [0.5, 1], [0.6, 1], [0.7, 0]]),
        templateCurve([[0.55, 0], [0.7, 1], [0.8, 1], [0.9, 0]]),
        templateCurve([[0.8, 0], [1, 1]])],
      synth: [setting('ampA', 0.3), setting('ampR', 1.2),
        setting('modA', 5), setting('modS', 1), setting('envToFrame', 1),
        setting('uniVoices', 3), setting('uniDetune', 12), setting('reverbMix', 0.2), setting('gain', -14.5)] }),
    T({ name: 'Harmonic sequencer', category: 'Layers',
      formula: 'layer_add(layer_add(layer_add(layer_add(layer_add(sine(), sine(phase, 3), curve), sine(phase, 4), curve), sine(phase, 5), curve), sine(phase, 6), curve), sine(phase, 8), curve)',
      mode: W, note: 'Steps curves gate harmonics; a saw LFO plays them in turn',
      curves: [templateCurve([[0, 1], [0.125, 0]], Steps),
        templateCurve([[0, 0], [0.125, 1], [0.25, 0], [0.375, 1], [0.5, 0], [0.75, 1], [0.875, 0]], Steps),
        templateCurve([[0, 0], [0.25, 1], [0.375, 0], [0.625, 1], [0.75, 0]], Steps),
        templateCurve([[0, 0], [0.5, 1], [0.625, 0]], Steps),
        templateCurve([[0, 0], [0.875, 1]], Steps)],
      synth: [setting('ampA', 0.01), setting('ampR', 0.4),
        setting('frame', 0.5), setting('lfoToFrame', 1), setting('lfoShape', lfoShape.SawUp), setting('lfoRate', 0.75),
        setting('chorusMix', 0.2), setting('delayMix', 0.3), setting('delayTime', 333), setting('delayFeedback', 0.4),
        setting('delayPingPong', 1), setting('reverbMix', 0.2)] }),
    T({ name: 'Four-wave scanner', category: 'Layers',
      formula: 'layer_add(layer_add(layer_add(layer_add(0, sine(), curve), triangle(), curve), square(_, _, 0.35), curve), saw(), curve)',
      mode: W, note: 'four waves crossfaded by four lanes; the LFO scans them',
      curves: [templateCurve([[0, 1], [0.33, 0]], Linear),
        templateCurve([[0, 0], [0.33, 1], [0.67, 0]], Linear),
        templateCurve([[0.33, 0], [0.67, 1], [1, 0]], Linear),
        templateCurve([[0.67, 0], [1, 1]], Linear)],
      synth: [setting('frame', 0.5), setting('lfoToFrame', 1), setting('lfoShape', lfoShape.Triangle), setting('lfoRate', 0.3),
        setting('uniVoices', 4), setting('uniMode', uniMode.Super), setting('uniDetune', 20), setting('reverbMix', 0.15),
        setting('gain', -12)] }),
    T({ name: 'Strata pad', category: 'Layers',
      formula: 'layer_fm(layer_mix(layer_add(lpf(saw(), 0.3, 0.2), drawn, curve), phaser(dry, 0.6, 0.6, 1), curve), sine(phase, 2), curve, 0.15)',
      mode: W, note: 'drawn shimmer, phaser dry/wet and FM, each on its own lane',
      drawn: [0, 0, 0, 0, 0, 0, 0, 0.6, 0, 0.45, 0, 0.35, 0, 0, 0, 0.25],
      curves: [templateCurve([[0, 0], [1, 1]], Exponential),
        templateCurve([[0, 0], [0.3, 0], [0.6, 1], [1, 0.6]]),
        templateCurve([[0, 0], [0.6, 0], [1, 1]], Logarithmic)],
      synth: [setting('ampA', 1), setting('ampR', 3),
        setting('modA', 4), setting('modS', 1), setting('modR', 3), setting('envToFrame', 1),
        setting('uniVoices', 6), setting('uniMode', uniMode.Super), setting('uniDetune', 22),
        setting('chorusMix', 0.25), setting('reverbMix', 0.45), setting('reverbSize', 0.88), setting('stereoWidth', 1.3),
        setting('gain', -11)] }),
    T({ name: 'Automation lanes', category: 'Layers',
      formula: 'lpf(saw(sync(phase, curve)) + 0.5 * sine(phase, curve), curve, 0.5)', mode: W,
      note: 'three AUTO lanes: sync ratio, cycles in whole steps, cutoff',
      curves: [automationCurve(1, 6, false, [[0, 1.5], [0.5, 4.5], [1, 2.5]]),
        automationCurve(1, 8, true, [[0, 1], [0.25, 4], [0.5, 6], [0.75, 8]], Steps),
        automationCurve(0.15, 0.7, false, [[0, 0.2], [0.4, 0.7], [1, 0.3]], Logarithmic)],
      synth: [setting('voiceMode', voiceMode.MonoLegato), setting('glide', 0.06),
        setting('modA', 1.2), setting('modD', 2), setting('modS', 0.6), setting('envToFrame', 1), setting('ampR', 0.8),
        setting('delayMix', 0.2), setting('reverbMix', 0.15)] }),
    T({ name: 'Fold from here', category: 'Layers', formula: 'layer_mix(triangle() + 0.3 * sine(phase, 3), fold(dry, 0.75), curve)',
      mode: W, note: 'a Blend layer of fold(dry) from the middle on; velocity > frame',
      curves: [templateCurve([[0, 0], [0.5, 0], [1, 1]], Exponential)],
      synth: [setting('velToFrame', 1), setting('ampD', 1), setting('ampS', 0.6),
        setting('chorusMix', 0.2), setting('reverbMix', 0.15)] }),

    // ---- Equations: the math tier making sound ---------------------------------------------
    T({ name: 'Chebyshev shaper', category: 'Equations', formula: '0.6 * cos(tau * phase) + cos(order * acos(cos(tau * phase) * sweep(0.15, 1, 0.4)))', mode: W,
      note: 'cos(n acos x) is the nth Chebyshev polynomial: more drive, more harmonic n',
      knobs: [knob('order', 1, 9, 5)],
      synth: [setting('modA', 0.01), setting('modD', 0.8), setting('modS', 0.3), setting('envToFrame', 1), setting('ampR', 0.5),
        setting('uniVoices', 2), setting('uniDetune', 8), setting('delayMix', 0.15), setting('gain', -6)],
      axis3D: 'order' }),
    T({ name: 'CZ resonance', category: 'Equations', formula: '(1 - phase) * cos(tau * phase * sweep(1, 14, 0.4))', mode: W,
      note: 'a saw-windowed cosine: the CZ resonant sweep',
      synth: [setting('voiceMode', voiceMode.MonoLegato), setting('glide', 0.05), setting('octave', -1),
        setting('modA', 0), setting('modD', 0.5), setting('modS', 0.15), setting('envToFrame', 1), setting('velToFrame', 0.2),
        setting('distMode', distMode.Soft), setting('distDrive', 0.3), setting('distMix', 0.25), setting('reverbMix', 0.1),
        setting('gain', -11)] }),
    T({ name: 'Laser chirp', category: 'Equations',
      formula: 'sine() + 0.7 * sin(tau * 6 * (exp(phase * sweep(0.3, 5)) - 1) / (exp(sweep(0.3, 5)) - 1))', mode: W,
      note: 'exp() bunches 6 cycles into a chirp; env zaps it',
      synth: [setting('octave', -1), setting('ampD', 0.6), setting('ampS', 0.3),
        setting('modA', 0), setting('modD', 0.3), setting('modS', 0), setting('envToFrame', 1),
        setting('delayMix', 0.3), setting('delayTime', 250), setting('delayFeedback', 0.5), setting('delayPingPong', 1),
        setting('gain', -4.5)] }),
    T({ name: 'XOR pulse', category: 'Equations', formula: 'lpf(2 * ((triangle() > sweep(-0.85, 0.85)) != (sine(phase, 3) > 0)) - 1, 0.45, 0.3)',
      mode: W, note: 'comparisons and != (XOR) gate two waves',
      synth: [setting('frame', 0.5), setting('lfoToFrame', 0.9), setting('lfoRate', 0.35), setting('lfoShape', lfoShape.Triangle),
        setting('uniVoices', 3), setting('uniDetune', 15), setting('chorusMix', 0.2), setting('delayMix', 0.15), setting('gain', -5.5)] }),
    T({ name: 'Split sine', category: 'Equations',
      formula: 'if(phase < split, sin(pi * phase / split), -sin(pi * (phase - split) / (1 - split)))', mode: W,
      note: 'if() joins two half-sines at split; the mod wheel moves it',
      knobs: [knob('split', 0.05, 0.95, 0.25, 0.6)],
      synth: [setting('uniVoices', 2), setting('uniDetune', 10), setting('chorusMix', 0.25), setting('reverbMix', 0.15),
        setting('gain', -11)],
      axis3D: 'split' }),
    T({ name: 'Wavewrap', category: 'Equations', formula: '((sine() + 0.5 * sine(phase, 2)) * sweep(1, 5) + 1) % 2 - 1', mode: W,
      note: '% wraps the wave around instead of folding it',
      synth: [setting('modA', 0), setting('modD', 0.6), setting('modS', 0.25), setting('envToFrame', 1), setting('velToFrame', 0.3),
        setting('ampD', 0.8), setting('ampS', 0.6), setting('reverbMix', 0.15), setting('gain', -11.5)] }),
    T({ name: 'Tanh stack', category: 'Equations',
      formula: 'tanh(sweep(1, 6) * (sine() + 0.5 * sine(phase, 2) * frame + 0.33 * sine(phase, 3) * frame ^ 2))', mode: W,
      note: 'harmonics grow with frame, then tanh saturates the sum',
      synth: [setting('modA', 0.3), setting('modD', 1), setting('modS', 0.5), setting('envToFrame', 0.8),
        setting('uniVoices', 3), setting('uniDetune', 12), setting('reverbMix', 0.15), setting('gain', -14.5)] }),
    T({ name: 'Random cycles', category: 'Equations', formula: 'lpf(noise(phase * 48 + floor(frame * 16) * 97), 0.33, 0.45)', mode: W,
      note: 'noise + floor(frame): 16 random cycles; an S&H LFO picks one',
      synth: [setting('voiceMode', voiceMode.MonoLegato), setting('ampA', 0),
        setting('frame', 0.5), setting('lfoToFrame', 1), setting('lfoShape', lfoShape.SampleHold), setting('lfoRate', 4),
        setting('delayMix', 0.25), setting('delayPingPong', 1), setting('gain', -3.5)] }),
    T({ name: 'Atan2 orbit', category: 'Equations', formula: 'atan2(sine(), sweep(0.05, 1) * cos(tau * phase)) / pi', mode: W,
      note: 'the angle around an ellipse: a square when flat, a saw when round; mod wheel',
      synth: [setting('wheelToFrame', 1), setting('uniVoices', 2), setting('uniDetune', 10), setting('reverbMix', 0.15),
        setting('gain', -11.5)] }),
  ];
  return list;
}
