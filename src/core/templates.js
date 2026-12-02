// Port of src/core/Templates.h
import { Curve, CurvePoint, CurveShape } from './curve.js';
import { Mode } from './types.js';

function templateCurve(points, shape = CurveShape.Smooth) {
  const c = new Curve();
  c.points = points.map(([x, y]) => new CurvePoint(x, y));
  c.shape = shape;
  return c;
}

const T = (name, formula, mode, note, drawn = [], curves = []) => ({ name, formula, mode, note, drawn, curves });

let list = null;
export function templates() {
  if (list) return list;
  list = [
    T('Sine', 'sine()', Mode.Waveform, 'pure sine'),
    T('Saw', 'saw()', Mode.Waveform, 'plain saw'),
    T('Square (PWM)', 'square(_, _, sweep(0.5, 0.95))', Mode.Waveform, 'pulse width sweeps across frames'),
    T('Folded sine', 'fold(sine(), sweep(0, 1))', Mode.Waveform, 'fold depth sweeps across frames'),
    T('FM growl', 'sine(fm(phase, sine(_, 2), sweep(0, 0.8)))', Mode.Waveform, 'FM depth sweeps across frames'),
    T('Sync sweep', 'saw(sync(phase, sweep(1, 6)))', Mode.Waveform, 'sync ratio sweeps across frames'),
    T('Bitcrushed', 'crush(sine(_, 1), sweep(8, 2))', Mode.Waveform, 'bit depth falls across frames'),
    T('Morph sine to square', 'morph(sine(), square())', Mode.Waveform, 'sine to square across frames'),
    T('Harmonic layers', 'layer_add(layer_add(layer_add(sine(), sine(phase, 2), curve), sine(phase, 5), curve), sine(phase, 7), curve)',
      Mode.Waveform, 'harmonics 2, 5, 7 at start, middle, end', [],
      [templateCurve([[0, 1], [0.25, 1], [0.45, 0], [1, 0]]),
        templateCurve([[0, 0], [0.25, 0], [0.45, 1], [0.6, 1], [0.8, 0], [1, 0]]),
        templateCurve([[0, 0], [0.6, 0], [0.85, 1], [1, 1]])]),
    T('Bright to dark (spectral)', 'falloff(sweep(0.6, 2.5))', Mode.Spectral, 'spectral slope sweeps bright to dark'),
    T('Hollow (spectral)', 'hollow() * falloff(1)', Mode.Spectral, 'odd harmonics only'),
    T('Vowel (spectral)', 'falloff(1) * (0.2 + formant(sweep(4, 9), 2) + 0.8 * formant(sweep(18, 11), 3))', Mode.Spectral,
      "two formants sweep 'ah' to 'ee'"),
    T('Draw your own (spectral)', 'drawn', Mode.Spectral, 'editable drawn harmonics', [1.0, 0.5, 0.33, 0.25, 0.2].map(Math.fround)),
  ];
  return list;
}
