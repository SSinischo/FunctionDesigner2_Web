// Port of src/core/Document.{h,cpp}: the edited sound, its parameters and undo history.
import {
  NodeKind, makeEmpty, makeCall, makeOperator, makeNumber, makeParam, cloneTree, findSlot, findNode,
  findParentInfo, containsId, firstEmpty, visitTree, transferDrawings, Slot,
} from './node.js';
import { Library, isValidIdentifier } from './library.js';
import { parseFormula } from './parser.js';
import { toText } from './printer.js';
import { EditResult, renameParamInTree } from './edits.js';
import { Mode, kDefaultFrames, kNumParamSlots } from './types.js';
import { Ref } from './util.js';

export class ParamSlot {
  constructor() { this.name = ''; this.minValue = 0.0; this.maxValue = 1.0; this.wheelDepth = 0.0; }
  inUse() { return this.name !== ''; }
  toValue(normalized) { return this.minValue + normalized * (this.maxValue - this.minValue); }
  toNormalized(value) { return this.maxValue !== this.minValue ? (value - this.minValue) / (this.maxValue - this.minValue) : 0.0; }
  clone() { const s = new ParamSlot(); Object.assign(s, this); return s; }
  equals(o) { return o && this.name === o.name && this.minValue === o.minValue && this.maxValue === o.maxValue && this.wheelDepth === o.wheelDepth; }
}

export class DocState {
  constructor() {
    this.root = null;
    this.sketches = [];
    this.mode = Mode.Waveform;
    this.frameCount = kDefaultFrames;
    this.safeOutput = true;
    this.slots = Array.from({ length: kNumParamSlots }, () => new ParamSlot());
    this.selectedId = 0;
  }
}

export function cloneState(s) {
  const c = new DocState();
  c.root = s.root ? cloneTree(s.root, false) : makeEmpty();
  c.sketches = s.sketches.filter(Boolean).map((sk) => cloneTree(sk, false));
  c.mode = s.mode;
  c.frameCount = s.frameCount;
  c.safeOutput = s.safeOutput;
  c.slots = s.slots.map((p) => p.clone());
  c.selectedId = s.selectedId;
  return c;
}

const kMaxHistory = 200;

export class Document {
  constructor() {
    this.state = new DocState();
    this.userBlocks = []; // { name, formula }
    this.hearSelection = false;
    this.axis3D = 'frame';
    this.undoStack = [];
    this.redoStack = [];
    this.state.root = parseFormula('saw()').root;
    this.state.selectedId = this.state.root.id;
  }

  /** A reference to the output formula's root (for edits that replace it). */
  rootRef() { return new Slot(this.state, 'root'); }

  snapshot() { return cloneState(this.state); }

  pushUndo() {
    this.undoStack.push(this.snapshot());
    if (this.undoStack.length > kMaxHistory) this.undoStack.shift();
    this.redoStack.length = 0;
  }
  canUndo() { return this.undoStack.length > 0; }
  canRedo() { return this.redoStack.length > 0; }
  undo() {
    if (this.undoStack.length === 0) return false;
    this.redoStack.push(this.snapshot());
    this.state = this.undoStack.pop();
    this.ensureValidSelection();
    return true;
  }
  redo() {
    if (this.redoStack.length === 0) return false;
    this.undoStack.push(this.snapshot());
    this.state = this.redoStack.pop();
    this.ensureValidSelection();
    return true;
  }
  discardLastUndo() { if (this.undoStack.length > 0) this.undoStack.pop(); }
  clearHistory() { this.undoStack.length = 0; this.redoStack.length = 0; }

  formulaText() { return this.state.root ? toText(this.state.root) : '_'; }

  /** Returns '' on success, else the error. */
  setFormulaText(text) {
    const r = parseFormula(text);
    if (!r.ok()) return r.error || 'error';
    if (this.state.root) transferDrawings(this.state.root, r.root);
    this.state.root = r.root;
    this.state.selectedId = this.state.root.id;
    this.bindParams();
    return '';
  }

  applied(r) {
    if (r.selection !== 0) this.state.selectedId = r.selection;
    const bound = this.bindParams();
    this.ensureValidSelection();
    return bound;
  }

  /** The slot (with .v) of the tree that contains this node, or null. */
  treeRootFor(id) {
    if (this.state.root && containsId(this.state.root, id)) return new Slot(this.state, 'root');
    for (let i = 0; i < this.state.sketches.length; ++i) {
      const sk = this.state.sketches[i];
      if (sk && containsId(sk, id)) return new Slot(this.state.sketches, i);
    }
    return null;
  }

  treeIndexOf(id) {
    if (this.state.root && containsId(this.state.root, id)) return -1;
    for (let i = 0; i < this.state.sketches.length; ++i)
      if (this.state.sketches[i] && containsId(this.state.sketches[i], id)) return i;
    return -2;
  }

  findAnywhere(id) {
    const r = this.treeRootFor(id);
    return r ? findNode(r.v, id) : null;
  }

  /** Returns { parent, index } or null. */
  parentInfoAnywhere(id) {
    const r = this.treeRootFor(id);
    return r ? findParentInfo(r.v, id) : null;
  }
  parentAnywhere(id) { const p = this.parentInfoAnywhere(id); return p ? p.parent : null; }

  dropEmptySketches() {
    this.state.sketches = this.state.sketches.filter((n) => n && n.kind !== NodeKind.Empty);
  }

  selectedNode() { return this.findAnywhere(this.state.selectedId); }
  selectedOrRoot() { return this.selectedNode() ? this.state.selectedId : (this.state.root ? this.state.root.id : 0); }
  select(id) { if (this.findAnywhere(id)) this.state.selectedId = id; }
  ensureValidSelection() {
    if (!this.state.root) this.state.root = makeEmpty();
    if (!this.findAnywhere(this.state.selectedId)) this.state.selectedId = this.state.root.id;
  }

  paramNamesInTree() {
    const names = [], seen = new Set();
    const collect = (n) => {
      if (n.kind === NodeKind.Param && !seen.has(n.name)) { seen.add(n.name); names.push(n.name); }
    };
    if (this.state.root) visitTree(this.state.root, collect);
    for (const sk of this.state.sketches) if (sk) visitTree(sk, collect);
    return names;
  }
  paramUsedInTree(name) { return this.paramNamesInTree().includes(name); }

  slotIndex(name) {
    for (let i = 0; i < kNumParamSlots; ++i) if (this.state.slots[i].name === name) return i;
    return -1;
  }
  firstFreeSlot() {
    for (let i = 0; i < kNumParamSlots; ++i) if (!this.state.slots[i].inUse()) return i;
    return -1;
  }

  bindParams() {
    const assigned = [];
    for (const name of this.paramNamesInTree()) {
      if (this.slotIndex(name) >= 0) continue;
      const free = this.firstFreeSlot();
      if (free < 0) break;
      const s = new ParamSlot();
      s.name = name;
      this.state.slots[free] = s;
      assigned.push(free);
    }
    return assigned;
  }

  uniqueParamName(base) {
    const lib = Library.instance();
    for (let i = 1; i < 1000; ++i) {
      const candidate = base + i;
      if (!lib.isReserved(candidate) && this.slotIndex(candidate) < 0 && !this.paramUsedInTree(candidate)) return candidate;
    }
    return base;
  }

  /** Returns '' on success (or no-op), else the error; null when the slot is invalid. */
  renameParam(slot, newName) {
    if (slot < 0 || slot >= kNumParamSlots) return null;
    if (!isValidIdentifier(newName)) return 'Invalid name (letters, digits, _)';
    if (Library.instance().isReserved(newName)) return "'" + newName + "' is reserved";
    const s = this.state.slots[slot];
    if (s.name === newName) return '';
    if (this.slotIndex(newName) >= 0) return "'" + newName + "' already exists";
    if (this.state.root && s.inUse()) renameParamInTree(this.state.root, s.name, newName);
    for (const sk of this.state.sketches) if (sk && s.inUse()) renameParamInTree(sk, s.name, newName);
    s.name = newName;
    return '';
  }
}

export const NodeDropAction = Object.freeze({ Swap: 0, CopyHere: 1, PutInside: 2, Morph: 3, Blend: 4, Add: 5, Multiply: 6 });

function shortText(n) {
  const t = toText(n);
  return t.length > 28 ? t.substring(0, 25) + '...' : t;
}

function related(a, b) { return containsId(a, b.id) || containsId(b, a.id); }

/** Returns '' when the drop is possible (null reason), else { ok:false, reason }. */
export function canDropNode(d, source, target, action) {
  const fail = (why) => ({ ok: false, reason: why });
  const src = d.findAnywhere(source), tgt = d.findAnywhere(target);
  if (!src || !tgt || source === target) return fail('');
  switch (action) {
    case NodeDropAction.Swap: return related(src, tgt) ? fail("Can't move into own branch") : { ok: true, reason: '' };
    case NodeDropAction.CopyHere: return { ok: true, reason: '' };
    case NodeDropAction.PutInside:
      if (src.kind !== NodeKind.Call && src.kind !== NodeKind.Operator) return fail("Can't hold another node");
      if (related(src, tgt)) return fail("Can't move into own branch");
      if (!firstEmpty(src)) return fail('No empty input');
      return { ok: true, reason: '' };
    default:
      return tgt.kind !== NodeKind.Empty ? { ok: true, reason: '' } : fail('Nothing to combine with');
  }
}

export function dropNodeInDocument(d, source, target, action, blendParam = '') {
  const can = canDropNode(d, source, target, action);
  if (!can.ok) return EditResult.none(can.reason);
  const srcRoot = d.treeRootFor(source), tgtRoot = d.treeRootFor(target);
  const srcSlot = findSlot(srcRoot, source);
  let tgtSlot = findSlot(tgtRoot, target);
  let result = new EditResult();

  switch (action) {
    case NodeDropAction.Swap:
      if (tgtSlot.v.kind === NodeKind.Empty) {
        const moved = srcSlot.v;
        srcSlot.v = makeEmpty();
        tgtSlot.v = moved;
        result = EditResult.done(moved.id, 'Moved ' + shortText(moved) + '.');
      } else {
        const t = srcSlot.v; srcSlot.v = tgtSlot.v; tgtSlot.v = t;
        result = EditResult.done(source, 'Swapped them.');
      }
      break;
    case NodeDropAction.CopyHere: {
      const copy = cloneTree(srcSlot.v, true);
      tgtSlot.v = copy;
      result = EditResult.done(copy.id, 'Copied ' + shortText(copy) + '.');
      break;
    }
    case NodeDropAction.PutInside: {
      const parent = srcSlot.v, child = tgtSlot.v;
      srcSlot.v = makeEmpty();
      tgtSlot = findSlot(tgtRoot, target);
      const hole = firstEmpty(parent);
      const holder = new Ref(parent);
      findSlot(holder, hole.id).v = child;
      tgtSlot.v = holder.v;
      result = EditResult.done(holder.v.id, 'Put ' + shortText(child) + ' inside ' + parent.name + '.');
      break;
    }
    default: {
      const a = tgtSlot.v, b = cloneTree(srcSlot.v, true);
      let combined, msg;
      if (action === NodeDropAction.Morph) { combined = makeCall('morph', [a, b]); msg = 'Morph: ' + shortText(a) + ' to dropped part'; }
      else if (action === NodeDropAction.Blend) {
        combined = makeCall('mix', [a, b, blendParam === '' ? makeNumber(0.5) : makeParam(blendParam)]);
        msg = "Blend knob: '" + blendParam + "'";
      } else if (action === NodeDropAction.Add) { combined = makeOperator('+', [a, b]); msg = 'Added'; }
      else { combined = makeOperator('*', [a, b]); msg = 'Multiplied'; }
      tgtSlot.v = combined;
      result = EditResult.done(combined.id, msg);
      break;
    }
  }
  d.dropEmptySketches();
  return result;
}
