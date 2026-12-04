// Port of src/core/Layers.{h,cpp}: layers across the wavetable.
import { NodeKind, makeVariable, makeEmpty, makeCall, makeOperator, makeNumber, findSlot, findNode, findParentInfo, cloneTree, visitTree } from './node.js';
import { CurveRange, makeCurveRange } from './curve.js';
import { Mode } from './types.js';
import { formatNumber, toText } from './printer.js';
import { EditResult } from './edits.js';
import { cround } from './util.js';

export const BlendMode = Object.freeze({ Add: 0, Subtract: 1, Blend: 2, Multiply: 3, FM: 4 });
export const kNumBlendModes = 5;

export function blendFunction(m) { return ['layer_add', 'layer_sub', 'layer_mix', 'layer_ring', 'layer_fm'][m] ?? 'layer_add'; }
export function blendModeName(m) { return ['Add', 'Subtract', 'Blend', 'Multiply', 'FM'][m] ?? ''; }
export function blendModeDescription(m) {
  return ['Sum with sound', 'Subtract from sound', 'Crossfade (dry/wet)', 'Ring modulation', 'Phase modulation (waveform mode)'][m] ?? '';
}

/** The blend mode, or null when the node isn't a layer. */
export function blendModeOf(n) {
  if (n.kind !== NodeKind.Call) return null;
  for (let i = 0; i < kNumBlendModes; ++i) if (n.name === blendFunction(i)) return i;
  return null;
}
export const isLayer = (n) => blendModeOf(n) !== null;

/** A layer whose wave input is still empty: added with "+ Layer", waiting for its source. */
export const isBlankLayer = (n) => isLayer(n) && (n.children.length < 2 || !n.children[1] || n.children[1].kind === NodeKind.Empty);

export class LayerStack {
  constructor() { this.topId = 0; this.baseId = 0; this.layerIds = []; }
  hasLayers() { return this.layerIds.length > 0; }
}

function pathTo(n, id, path) {
  path.push(n);
  if (n.id === id) return true;
  for (const c of n.children) if (c && pathTo(c, id, path)) return true;
  path.pop();
  return false;
}

function firstLayer(n) {
  if (isLayer(n)) return n;
  for (const c of n.children) {
    if (c) { const f = firstLayer(c); if (f) return f; }
  }
  return null;
}

function baseOf(layer) { return layer.children.length > 0 && layer.children[0] ? layer.children[0] : null; }

function stackFrom(top) {
  const s = new LayerStack();
  s.topId = top.id;
  let n = top;
  while (n && isLayer(n)) {
    s.layerIds.push(n.id);
    const below = baseOf(n);
    if (!below) break;
    n = below;
  }
  s.baseId = n ? n.id : top.id;
  s.layerIds.reverse();
  return s;
}

function wholeNumber(v) { return Math.abs(v - cround(v)) < 1.0e-9 && v >= 1.0 && v <= 4096.0; }

function swapLayers(outer, inner) {
  for (const k of ['id', 'name', 'bypassed', 'collapsed']) { const t = outer[k]; outer[k] = inner[k]; inner[k] = t; }
  const outerRest = outer.children.slice(1), innerRest = inner.children.slice(1);
  outer.children.length = 1;
  inner.children.length = 1;
  outer.children.push(...innerRest);
  inner.children.push(...outerRest);
}

export function findLayerStack(root, focusId) {
  const path = [];
  if (focusId !== 0 && pathTo(root, focusId, path)) {
    for (let i = path.length - 1; i >= 0; --i) {
      if (!isLayer(path[i])) continue;
      while (i > 0 && isLayer(path[i - 1]) && baseOf(path[i - 1]) === path[i]) --i;
      return stackFrom(path[i]);
    }
  }
  const first = firstLayer(root);
  if (first) return stackFrom(first);
  const none = new LayerStack();
  none.topId = none.baseId = root.id;
  return none;
}

export function strengthCurveNode(layer) {
  if (!isLayer(layer) || layer.children.length < 3 || !layer.children[2]) return null;
  return layer.children[2].isCurve() ? layer.children[2] : null;
}

/** The drawing the harmonic editor edits while n is selected: n itself when it is a drawn node, or a layer's
    source when that is one (so a layer's harmonics can be drawn with the layer selected); else null. */
export function drawnNodeToEdit(n) {
  if (n.isDrawn()) return n;
  if (isLayer(n) && n.children.length > 1 && n.children[1] && n.children[1].isDrawn()) return n.children[1];
  return null;
}

export function makeCurveNode(curve) {
  const n = makeVariable('curve');
  n.curve = curve.clone();
  return n;
}

// ---- Automation -----------------------------------------------------------------------
// A curve node that drives an input other than a layer's strength automates that input across the
// wavetable: sine(phase, curve) with the curve's range set to 1..4 plays 1 to 4 cycles, following the
// drawing. The Layers view shows each one as an automation lane, below the layers.
export function isLayerStrength(curveNode, parent) {
  return !!parent && isLayer(parent) && parent.children.length > 2 && parent.children[2] === curveNode;
}

/** The tree's automation curves (curve nodes that aren't a layer's strength), in pre-order. */
export function automationCurves(root) {
  const out = [];
  visitTree(root, (n, parent) => { if (n.isCurve() && !isLayerStrength(n, parent)) out.push(n); });
  return out;
}

/** Inputs that count something (cycles, steps, bits...): their automation plays whole numbers. */
export function inputWantsWholeNumbers(inputName) {
  return inputName === 'cycles' || inputName === 'count' || inputName === 'bits';
}

/** The nearest of 1, 2, 5, 10, 20, 50... at or above v. */
function niceCeiling(v) {
  if (v <= 0) return 1;
  const magnitude = Math.pow(10, Math.floor(Math.log10(v)));
  for (const step of [1, 2, 5, 10]) if (v <= step * magnitude * (1 + 1.0e-9)) return step * magnitude;
  return 10 * magnitude;
}

/** A range for automating an input that holds `value`: it holds the value with room either side. */
export function automationRange(value, whole) {
  if (!Number.isFinite(value)) value = 0;
  let lo = 0, hi = 1;
  if (whole) {
    // Counts: from 1 (or the value, if it is lower) up to at least 8.
    lo = Math.min(1, Math.floor(value));
    hi = Math.max(lo + 7, 8, niceCeiling(value * 2));
  }
  else if (value > 1) { lo = 0; hi = niceCeiling(value * 2); }
  else if (value < 0 && value >= -1) { lo = -1; hi = 1; }
  else if (value < -1) { hi = niceCeiling(-value * 2); lo = -hi; }
  return makeCurveRange(lo, hi, whole) || new CurveRange();
}

/** Replaces the node with a curve node (automating that input). Selects the curve. */
export function automateNode(ref, targetId, curve) {
  const slot = findSlot(ref, targetId);
  if (!slot) return EditResult.none();
  const n = makeCurveNode(curve);
  slot.v = n;
  return EditResult.done(n.id, 'Automated');
}

/** Puts a number back in an automation curve's place. Selects the number. */
export function removeAutomation(ref, curveId, value) {
  const slot = findSlot(ref, curveId);
  if (!slot || !slot.v.isCurve()) return EditResult.none();
  const n = makeNumber(Number.isFinite(value) ? cround(value * 1000) / 1000 : 0);
  slot.v = n;
  return EditResult.done(n.id, 'Automation removed');
}

export function makeLayer(mode, base, wave, strength) {
  const kids = [base || makeEmpty(), wave || makeEmpty(), makeCurveNode(strength)];
  if (mode === BlendMode.FM) kids.push(makeEmpty());
  return makeCall(blendFunction(mode), kids);
}

export function harmonicWave(harmonic, mode) {
  harmonic = Math.max(1, harmonic);
  if (mode === Mode.Spectral) return makeOperator('==', [makeVariable('harmonic'), makeNumber(harmonic)]);
  return makeCall('sine', [makeVariable('phase'), makeNumber(harmonic)]);
}

export function describeLayerWave(wave, mode) {
  if (!wave || wave.kind === NodeKind.Empty)
    return mode === Mode.Spectral ? 'empty (uses sine(phase, 2))' : 'harmonic 2 (the default)';
  const w = wave;
  if (w.isDrawn()) return 'drawn harmonics';
  if (w.kind === NodeKind.Variable && w.name === 'dry') return 'your sound (dry)';
  if (w.kind === NodeKind.Call && w.name === 'sine' && !w.bypassed) {
    const ph = w.children.length > 0 ? w.children[0] : null;
    const cy = w.children.length > 1 ? w.children[1] : null;
    const plainPhase = !ph || ph.kind === NodeKind.Empty || (ph.kind === NodeKind.Variable && ph.name === 'phase');
    if (plainPhase && (!cy || cy.kind === NodeKind.Empty)) return 'harmonic 1';
    if (plainPhase && cy.kind === NodeKind.Number && wholeNumber(cy.number)) return 'harmonic ' + formatNumber(cy.number);
  }
  if (w.kind === NodeKind.Operator && w.name === '==' && w.children.length === 2 && w.children[0] && w.children[1]) {
    const a = w.children[0], b = w.children[1];
    if (a.kind === NodeKind.Variable && a.name === 'harmonic' && b.kind === NodeKind.Number && wholeNumber(b.number))
      return 'harmonic ' + formatNumber(b.number) + (mode === Mode.Spectral ? '' : ' (spectral)');
  }
  if (w.kind === NodeKind.Call && w.children.length > 0 && w.children[0]
      && w.children[0].kind === NodeKind.Variable && w.children[0].name === 'dry')
    return w.name + ' of your sound';
  const t = toText(w);
  return t.length > 34 ? t.substring(0, 31) + '...' : t;
}

// ---- Edits ----------------------------------------------------------------------------
export function wrapInLayer(ref, targetId, mode, wave, strength, waveLabel) {
  const slot = findSlot(ref, targetId);
  if (!slot) return EditResult.none('Nothing selected');
  const base = slot.v;
  const layer = makeLayer(mode, base.kind === NodeKind.Empty ? makeEmpty() : base, wave, strength);
  slot.v = layer;
  return EditResult.done(layer.id, blendModeName(mode) + ' layer: ' + waveLabel);
}

export function setBlendMode(ref, layerId, mode) {
  const n = findNode(ref.v, layerId);
  if (!n || !isLayer(n)) return EditResult.none('Select a layer first.');
  const old = blendModeOf(n);
  if (old === mode) return EditResult.none();
  n.name = blendFunction(mode);
  if (mode === BlendMode.FM && n.children.length < 4) while (n.children.length < 4) n.children.push(null);
  if (mode !== BlendMode.FM && n.children.length > 3) n.children.length = 3;
  for (let i = 0; i < n.children.length; ++i) if (!n.children[i]) n.children[i] = makeEmpty();
  return EditResult.done(layerId, 'Blend mode: ' + blendModeName(mode));
}

export function removeLayer(ref, layerId) {
  const slot = findSlot(ref, layerId);
  if (!slot || !isLayer(slot.v)) return EditResult.none('Select a layer first.');
  const base = slot.v.children.length > 0 && slot.v.children[0] ? slot.v.children[0] : makeEmpty();
  slot.v = base;
  return EditResult.done(base.id, 'Layer removed');
}

export function moveLayer(ref, layerId, direction) {
  const n = findNode(ref.v, layerId);
  if (!n || !isLayer(n) || direction === 0) return EditResult.none();
  if (direction > 0) {
    const info = findParentInfo(ref.v, layerId);
    if (!info || info.index !== 0 || !isLayer(info.parent)) return EditResult.none('Already last');
    swapLayers(info.parent, n);
  } else {
    const below = n.children.length === 0 || !n.children[0] ? null : n.children[0];
    if (!below || !isLayer(below)) return EditResult.none('Already first');
    swapLayers(n, below);
  }
  return EditResult.done(layerId, direction > 0 ? 'Layer moved later' : 'Layer moved earlier');
}

export function layerTheBase(ref, baseId, strength) {
  const slot = findSlot(ref, baseId);
  if (!slot) return EditResult.none();
  if (slot.v.kind === NodeKind.Empty) return EditResult.none('Base is empty');
  const layer = makeLayer(BlendMode.Add, makeEmpty(), slot.v, strength);
  slot.v = layer;
  return EditResult.done(layer.id, 'Base converted to layer');
}

/** A copy of a layer for the clipboard: its blend mode, source and strength (drawings included), its base left empty. */
export function copyOfLayer(layer) {
  const copy = cloneTree(layer, true);
  if (copy.children.length) copy.children[0] = makeEmpty();
  return copy;
}

/** Puts a copy of a layer over `targetId`, which becomes its base (the layer's own base is dropped). Selects it. */
export function pasteLayer(ref, targetId, layer) {
  if (!isLayer(layer)) return EditResult.none('Not a layer');
  const slot = findSlot(ref, targetId);
  if (!slot) return EditResult.none('Nothing selected');
  const fresh = cloneTree(layer, true);
  if (!fresh.children.length) fresh.children.push(makeEmpty());
  fresh.children[0] = slot.v.kind === NodeKind.Empty ? makeEmpty() : slot.v;
  slot.v = fresh;
  return EditResult.done(fresh.id, 'Layer pasted');
}
