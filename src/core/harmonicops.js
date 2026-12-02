// Port of src/core/HarmonicOps.{h,cpp}: the harmonic editor's right-click operations.
import { kDrawnHarmonics, kHarmonicTicks, kMaxHarmonicTick } from './types.js';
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

/** Returns the new values, or null when nothing changed. `fillCount`: how many harmonics the whole-spectrum
    operations (generate saw, randomize all, progressive fade) fill: the ones the view shows. */
export function applyHarmonicOp(values, op, channel, bin, seed, fillCount = kDrawnHarmonics) {
  const count = kDrawnHarmonics;
  const phases = channel === HarmonicChannel.Phases;
  bin = clamp(bin, 0, count - 1);
  fillCount = clamp(fillCount, 1, count);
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
    case HarmonicOp.GenerateSaw: for (let h = 0; h < count; ++h) v[h] = phases || h >= fillCount ? 0 : f32(1 / (h + 1)); break;
    case HarmonicOp.RandomizeLow:
    case HarmonicOp.RandomizeLowHalf:
      for (let h = 0; h <= bin; ++h) v[h] = randomValue(op === HarmonicOp.RandomizeLowHalf);
      break;
    case HarmonicOp.RandomizeAll: for (let h = 0; h < fillCount; ++h) v[h] = randomValue(false); break;
    case HarmonicOp.RandomGaps: {
      const nonZero = [];
      for (let h = 0; h < count; ++h) if (v[h] !== 0) nonZero.push(h);
      let any = false;
      for (const h of nonZero) if (rng.next() % 3 === 0) { v[h] = 0; any = true; }
      if (!any && nonZero.length > 1) v[nonZero[rng.next() % nonZero.length]] = 0;
      break;
    }
    case HarmonicOp.ProgressiveFade: for (let h = 0; h < count; ++h) v[h] = f32(v[h] * Math.max(0, f32(1 - h / fillCount))); break;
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

const isWhole = (tick) => tick % kHarmonicTicks === 0;
const wholeKey = (ch) => (ch === HarmonicChannel.Phases ? 'phases' : 'levels');
const partialKey = (ch) => (ch === HarmonicChannel.Phases ? 'partialPhases' : 'partialLevels');

/** A drawn node's level or phase at a grid position (1/kHarmonicTicks of a harmonic); 0 where nothing is drawn. */
export function drawnValueAt(node, channel, tick) {
  if (tick <= 0) return 0;
  if (isWhole(tick)) {
    const v = node[wholeKey(channel)], i = tick / kHarmonicTicks - 1;
    return i < v.length ? v[i] : 0;
  }
  return node[partialKey(channel)].get(tick) || 0;
}

/** Sets a drawn node's level or phase at a grid position. Ticks outside 1..kMaxHarmonicTick are ignored. */
export function setDrawnValueAt(node, channel, tick, value) {
  if (tick <= 0 || tick > kMaxHarmonicTick) return;
  value = f32(value);
  if (isWhole(tick)) {
    const v = node[wholeKey(channel)].slice();
    while (v.length < kDrawnHarmonics) v.push(0);
    v[tick / kHarmonicTicks - 1] = value;
    node[wholeKey(channel)] = v;
    return;
  }
  const m = new Map(node[partialKey(channel)]);
  if (value === 0) m.delete(tick); else m.set(tick, value);
  node[partialKey(channel)] = m;
}

/** True if the node has any level drawn (whole or in-between harmonics). */
export function hasDrawnLevels(node) {
  return node.partialLevels.size > 0 || node.levels.some((x) => x !== 0);
}

const sameMap = (a, b) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);

/**
    The same on a drawn node, at grid position `tick` (1/kHarmonicTicks of a harmonic), so it also reaches the
    node's in-between harmonics: clears remove them on their side of the click, octave shifts move them,
    generate saw replaces them and the fade lowers them. Changes the node; returns true if anything changed.
*/
export function applyHarmonicOpToNode(node, op, channel, tick, seed, count) {
  const partials = node[partialKey(channel)];
  const firstAbove = Math.trunc((tick + kHarmonicTicks - 1) / kHarmonicTicks) - 1; // 0-based: the first at or above
  const lastBelow = Math.trunc(tick / kHarmonicTicks) - 1;                         // 0-based: the last at or below; -1 = none
  const usesBelow = op === HarmonicOp.ClearLow || op === HarmonicOp.RandomizeLow
    || op === HarmonicOp.RandomizeLowHalf || op === HarmonicOp.RepeatGroup;
  let changed = false;
  if (!(usesBelow && lastBelow < 0)) {
    const result = applyHarmonicOp(node[wholeKey(channel)], op, channel, op === HarmonicOp.ClearHigh ? Math.max(0, firstAbove) : lastBelow, seed, count);
    if (result) { node[wholeKey(channel)] = result; changed = true; }
  }

  const sorted = [...partials].sort((a, b) => a[0] - b[0]);
  const next = new Map();
  switch (op) {
    case HarmonicOp.ClearAll:
    case HarmonicOp.GenerateSaw:
      break;
    case HarmonicOp.ClearHigh: for (const [t, x] of sorted) if (t < tick) next.set(t, x); break;
    case HarmonicOp.ClearLow: for (const [t, x] of sorted) if (t > tick) next.set(t, x); break;
    case HarmonicOp.ProgressiveFade:
      for (const [t, x] of sorted) {
        const faded = f32(x * Math.max(0, f32(1 - (t / kHarmonicTicks - 1) / Math.max(1, count))));
        if (faded > 0) next.set(t, faded);
      }
      break;
    case HarmonicOp.OctaveUp:
      for (const [t, x] of sorted) {
        if (2 * t > kMaxHarmonicTick) continue;
        if (isWhole(2 * t)) {
          // Lands on a whole harmonic: an odd one, so no whole harmonic moved there.
          const whole = node[wholeKey(channel)].slice();
          while (whole.length < kDrawnHarmonics) whole.push(0);
          whole[2 * t / kHarmonicTicks - 1] = x;
          node[wholeKey(channel)] = whole;
          changed = true;
        } else next.set(2 * t, x);
      }
      break;
    case HarmonicOp.OctaveDown:
      for (const [t, x] of sorted) if (t % 2 === 0) next.set(t / 2, x); // half of an odd tick is off the finest grid
      break;
    default:
      for (const [t, x] of sorted) next.set(t, x);
      break;
  }
  node[partialKey(channel)] = next;
  return changed || !sameMap(next, partials);
}
