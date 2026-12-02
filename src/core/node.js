// Port of src/core/Node.{h,cpp}: the formula tree.
import { Curve, curveToString, curveFromString } from './curve.js';

export const NodeKind = Object.freeze({
  Number: 'Number', Variable: 'Variable', Param: 'Param', Operator: 'Operator', Call: 'Call', Empty: 'Empty',
});

let counter = 1;
export function newNodeId() { return counter++; }
/** Keeps ids unique after nodes arrive from elsewhere (e.g. a worker). */
export function bumpNodeIds(atLeast) { if (atLeast >= counter) counter = atLeast + 1; }

export class Node {
  constructor(kind = NodeKind.Empty) {
    this.kind = kind;
    this.number = 0.0;
    this.name = '';
    this.children = [];
    this.bypassed = false;
    this.collapsed = false;
    this.id = 0;
    this.levels = []; // a 'drawn' variable's harmonic levels (index 0 = harmonic 1)
    this.phases = []; // a 'drawn' variable's harmonic phases (0..1)
    this.partialLevels = new Map(); // a 'drawn' variable's in-between harmonics: tick (1/kHarmonicTicks of a harmonic,
    this.partialPhases = new Map(); // never a whole harmonic) -> level or phase, as above; nonzero entries only
    this.curve = new Curve();
    this.sample = null; // SampleTable (shared, immutable)
  }
  isDrawn() { return this.kind === NodeKind.Variable && this.name === 'drawn'; }
  isCurve() { return this.kind === NodeKind.Variable && this.name === 'curve'; }
  isSample() { return this.kind === NodeKind.Call && this.name === 'sample'; }
  isLeaf() {
    const k = this.kind;
    return k === NodeKind.Number || k === NodeKind.Variable || k === NodeKind.Param || k === NodeKind.Empty;
  }
  canBypass() {
    return (this.kind === NodeKind.Operator || this.kind === NodeKind.Call) && this.children.length > 0;
  }
}

function makeNode(kind) {
  const n = new Node(kind);
  n.id = newNodeId();
  return n;
}

export function makeNumber(value) { const n = makeNode(NodeKind.Number); n.number = value; return n; }
export function makeVariable(name) { const n = makeNode(NodeKind.Variable); n.name = name; return n; }
export function makeParam(name) { const n = makeNode(NodeKind.Param); n.name = name; return n; }
export function makeOperator(symbol, children) { const n = makeNode(NodeKind.Operator); n.name = symbol; n.children = children; return n; }
export function makeCall(fn, children) { const n = makeNode(NodeKind.Call); n.name = fn; n.children = children; return n; }
export function makeEmpty() { return makeNode(NodeKind.Empty); }

export function cloneTree(node, freshIds) {
  const copy = new Node(node.kind);
  copy.number = node.number;
  copy.name = node.name;
  copy.bypassed = node.bypassed;
  copy.collapsed = node.collapsed;
  copy.id = freshIds ? newNodeId() : node.id;
  copy.levels = node.levels.slice();
  copy.phases = node.phases.slice();
  copy.partialLevels = new Map(node.partialLevels);
  copy.partialPhases = new Map(node.partialPhases);
  copy.curve = node.curve.clone();
  copy.sample = node.sample;
  for (const c of node.children) copy.children.push(c ? cloneTree(c, freshIds) : makeEmpty());
  return copy;
}

/** A slot holding a node: the root reference, or a parent's child slot. `slot.v` reads/writes it. */
export class Slot {
  constructor(holder, key) { this.h = holder; this.k = key; }
  get v() { return this.h[this.k]; }
  set v(n) { this.h[this.k] = n; }
}

/** Finds the slot that holds the node with this id. `ref` is a Ref (ref.v = root). */
export function findSlot(ref, id) {
  if (!ref.v) return null;
  if (ref.v.id === id) return new Slot(ref, 'v');
  return findSlotIn(ref.v, id);
}

function findSlotIn(n, id) {
  for (let i = 0; i < n.children.length; ++i) {
    const c = n.children[i];
    if (!c) continue;
    if (c.id === id) return new Slot(n.children, i);
    const s = findSlotIn(c, id);
    if (s) return s;
  }
  return null;
}

export function findNode(root, id) {
  if (!root) return null;
  if (root.id === id) return root;
  for (const c of root.children) {
    const f = findNode(c, id);
    if (f) return f;
  }
  return null;
}

/** Returns { parent, index } or null. */
export function findParentInfo(root, id) {
  if (!root) return null;
  for (let i = 0; i < root.children.length; ++i) {
    const c = root.children[i];
    if (c && c.id === id) return { parent: root, index: i };
    const p = findParentInfo(c, id);
    if (p) return p;
  }
  return null;
}

export function findParent(root, id) {
  const p = findParentInfo(root, id);
  return p ? p.parent : null;
}

export function containsId(subtree, id) {
  if (subtree.id === id) return true;
  for (const c of subtree.children) if (c && containsId(c, id)) return true;
  return false;
}

/** Pre-order traversal: fn(node, parent, depth). */
export function visitTree(node, fn, parent = null, depth = 0) {
  fn(node, parent, depth);
  for (const c of node.children) if (c) visitTree(c, fn, node, depth + 1);
}

export function countNodes(node) {
  let total = 1;
  for (const c of node.children) if (c) total += countNodes(c);
  return total;
}

export function firstEmpty(node) {
  if (node.kind === NodeKind.Empty) return node;
  for (const c of node.children) {
    if (c) { const e = firstEmpty(c); if (e) return e; }
  }
  return null;
}

function collect(n, pred, out) {
  if (pred(n)) out.push(n);
  for (const c of n.children) if (c) collect(c, pred, out);
  return out;
}

export function drawnNodes(root) { return collect(root, (n) => n.isDrawn(), []); }
export function curveNodes(root) { return collect(root, (n) => n.isCurve(), []); }
export function sampleNodes(root) { return collect(root, (n) => n.isSample(), []); }

export function makeSampleNode(table) {
  const n = makeCall('sample', [makeEmpty(), makeEmpty()]);
  n.sample = table;
  return n;
}

export function transferDrawings(from, to) {
  const source = drawnNodes(from), dest = drawnNodes(to);
  for (let i = 0; i < source.length && i < dest.length; ++i) {
    if (dest[i].levels.length === 0 && dest[i].partialLevels.size === 0) {
      dest[i].levels = source[i].levels.slice();
      dest[i].partialLevels = new Map(source[i].partialLevels);
    }
    if (dest[i].phases.length === 0 && dest[i].partialPhases.size === 0) {
      dest[i].phases = source[i].phases.slice();
      dest[i].partialPhases = new Map(source[i].partialPhases);
    }
  }
  const sc = curveNodes(from), dc = curveNodes(to);
  for (let i = 0; i < sc.length && i < dc.length; ++i)
    if (dc[i].curve.points.length === 0) dc[i].curve = sc[i].curve.clone();
  const ss = sampleNodes(from), ds = sampleNodes(to);
  for (let i = 0; i < ss.length && i < ds.length; ++i)
    if (ds[i].sample == null) ds[i].sample = ss[i].sample;
}

export function curvesToString(root) {
  return curveNodes(root).map((n) => curveToString(n.curve)).join('|');
}

export function curvesFromString(root, text) {
  const nodes = curveNodes(root);
  let start = 0;
  for (let i = 0; i < nodes.length && start <= text.length; ++i) {
    let end = text.indexOf('|', start);
    if (end < 0) end = text.length;
    const c = curveFromString(text.substring(start, end));
    if (c) nodes[i].curve = c;
    start = end + 1;
  }
}

export function setAllDrawings(root, levels) {
  for (const n of drawnNodes(root)) n.levels = levels.slice();
}
