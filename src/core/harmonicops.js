// Port of src/core/HarmonicOps.{h,cpp}: the harmonic editor's right-click operations.
import { kDrawnHarmonics } from './types.js';
import { clamp, MT19937, f32 } from './util.js';

export const HarmonicChannel = Object.freeze({ Levels: 0, Phases: 1 });

export const HarmonicOp = Object.freeze({
  ClearAll: 0, ClearHigh: 1, ClearLow: 2, GenerateSaw: 3, RandomizeLow: 4, RandomizeLowHalf: 5, RandomizeAll: 6,
  RandomGaps: 7, ProgressiveFade: 8, OctaveUp: 9, OctaveDown: 10, RepeatGroup: 11,
});

export function harmonicOpGenerates(op) {
  return op === HarmonicOp.GenerateSaw || op === HarmonicOp.RandomizeLow
    || op === HarmonicOp.RandomizeLowHalf || op === HarmonicOp.RandomizeAll;
}

/** Returns the new values, or null when nothing changed. */
export function applyHarmonicOp(values, op, channel, bin, seed) {
  const count = kDrawnHarmonics;
  const phases = channel === HarmonicChannel.Phases;
  bin = clamp(bin, 0, count - 1);
  let v = Array.from(values).slice(0, count);
  while (v.length < count) v.push(0);
  const old = v.slice();
  const rng = new MT19937(seed >>> 0);
  const unit = () => { const r = f32(rng.next() / 4294967296); return r >= 1 ? f32(0.99999994) : r; };
  const randomValue = (halfSteps) => {
    if (!halfSteps) return unit();
    return phases ? 0.5 * (rng.next() % 2) : 0.5 * (rng.next() % 3);
  };

  switch (op) {
    case HarmonicOp.ClearAll: v.fill(0); break;
    case HarmonicOp.ClearHigh: v.fill(0, bin); break;
    case HarmonicOp.ClearLow: v.fill(0, 0, bin + 1); break;
    case HarmonicOp.GenerateSaw: for (let h = 0; h < count; ++h) v[h] = phases ? 0 : f32(1 / (h + 1)); break;
    case HarmonicOp.RandomizeLow:
    case HarmonicOp.RandomizeLowHalf:
      for (let h = 0; h <= bin; ++h) v[h] = randomValue(op === HarmonicOp.RandomizeLowHalf);
      break;
    case HarmonicOp.RandomizeAll: for (let h = 0; h < count; ++h) v[h] = randomValue(false); break;
    case HarmonicOp.RandomGaps: {
      const nonZero = [];
      for (let h = 0; h < count; ++h) if (v[h] !== 0) nonZero.push(h);
      let any = false;
      for (const h of nonZero) if (rng.next() % 3 === 0) { v[h] = 0; any = true; }
      if (!any && nonZero.length > 1) v[nonZero[rng.next() % nonZero.length]] = 0;
      break;
    }
    case HarmonicOp.ProgressiveFade: for (let h = 0; h < count; ++h) v[h] = f32(v[h] * f32(1 - h / count)); break;
    case HarmonicOp.OctaveUp:
      v.fill(0);
      for (let h = 0; 2 * (h + 1) <= count; ++h) v[2 * (h + 1) - 1] = old[h];
      break;
    case HarmonicOp.OctaveDown:
      v.fill(0);
      for (let h = 0; 2 * (h + 1) <= count; ++h) v[h] = old[2 * (h + 1) - 1];
      break;
    case HarmonicOp.RepeatGroup:
      for (let h = bin + 1; h < count; ++h) v[h] = old[h % (bin + 1)];
      break;
  }

  if (v.every((x) => x === 0)) v = [];
  let before = Array.from(values);
  if (before.every((x) => x === 0)) before = [];
  else { before = before.slice(0, count); while (before.length < count) before.push(0); }
  if (v.length === before.length && v.every((x, i) => x === before[i])) return null;
  return v;
}
