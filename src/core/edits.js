// Port of src/core/Edits.{h,cpp}: tree edits. Functions taking `ref` take a Ref whose .v is the root.
import {
  NodeKind, Node, makeEmpty, makeCall, makeOperator, makeVariable, makeNumber, makeParam, cloneTree,
  findSlot, findNode, containsId, firstEmpty, transferDrawings, newNodeId, Slot,
} from './node.js';
import { Library, Category } from './library.js';
import { parseFormula } from './parser.js';
import { toText, formatNumber } from './printer.js';
import { Curve } from './curve.js';
import { Ref } from './util.js';

function shortText(n) {
  let t = toText(n);
  if (t.length > 28) t = t.substring(0, 25) + '...';
  return t;
}

export const InsertKind = Object.freeze({ Function: 0, Operator: 1, Variable: 2, Number: 3, Param: 4, Snippet: 5 });

export class InsertItem {
  constructor() { this.kind = InsertKind.Number; this.name = ''; this.value = 0; this.snippet = null; }
  static function(n) { const i = new InsertItem(); i.kind = InsertKind.Function; i.name = n; return i; }
  static op(sym) { const i = new InsertItem(); i.kind = InsertKind.Operator; i.name = sym; return i; }
  static variable(n) { const i = new InsertItem(); i.kind = InsertKind.Variable; i.name = n; return i; }
  static number(v) { const i = new InsertItem(); i.kind = InsertKind.Number; i.value = v; return i; }
  static param(n) { const i = new InsertItem(); i.kind = InsertKind.Param; i.name = n; return i; }
  static fromSnippet(tree) { const i = new InsertItem(); i.kind = InsertKind.Snippet; i.snippet = tree; return i; }

  wrapsByDefault() {
    switch (this.kind) {
      case InsertKind.Function:
      case InsertKind.Operator: return true;
      case InsertKind.Snippet: return this.snippet != null && firstEmpty(this.snippet) != null;
      default: return false;
    }
  }

  instantiate() {
    const lib = Library.instance();
    switch (this.kind) {
      case InsertKind.Function: {
        const kids = [];
        const f = lib.function(this.name);
        if (f) {
          for (let i = 0; i < f.args.length; ++i) kids.push(makeEmpty());
          if (f.category === Category.Layer && kids.length >= 3) {
            kids[2] = makeVariable('curve');
            kids[2].curve = Curve.full();
          }
        }
        return makeCall(this.name, kids);
      }
      case InsertKind.Operator:
        if (lib.unaryOperator(this.name) != null && lib.binaryOperator(this.name) == null)
          return makeOperator(this.name, [makeEmpty()]);
        return makeOperator(this.name, [makeEmpty(), makeEmpty()]);
      case InsertKind.Variable: {
        const v = makeVariable(this.name);
        if (v.isCurve()) v.curve = Curve.full();
        return v;
      }
      case InsertKind.Number: return makeNumber(this.value);
      case InsertKind.Param: return makeParam(this.name);
      case InsertKind.Snippet: return this.snippet ? cloneTree(this.snippet, true) : makeEmpty();
    }
    return makeEmpty();
  }

  label() {
    const lib = Library.instance();
    switch (this.kind) {
      case InsertKind.Function: return this.name + '()';
      case InsertKind.Operator: {
        let o = lib.binaryOperator(this.name);
        if (o) return o.display + ' (' + o.label + ')';
        o = lib.unaryOperator(this.name);
        if (o) return o.label;
        return this.name;
      }
      case InsertKind.Variable:
      case InsertKind.Param: return this.name;
      case InsertKind.Number: return formatNumber(this.value);
      case InsertKind.Snippet: return this.snippet ? shortText(this.snippet) : 'snippet';
    }
    return '';
  }
}

export class EditResult {
  constructor() { this.changed = false; this.selection = 0; this.message = ''; }
  static none(msg = '') { const r = new EditResult(); r.message = msg; return r; }
  static done(sel, msg) { const r = new EditResult(); r.changed = true; r.selection = sel; r.message = msg; return r; }
}

/** Accepts a Ref or a bare root node (read-only uses). */
const rootOf = (r) => (r instanceof Ref ? r.v : r);

export function describeInsert(root, targetId, item, invert) {
  const target = findNode(rootOf(root), targetId);
  if (!target) return '';
  if (target.kind === NodeKind.Empty) return 'Fill with ' + item.label();
  if (item.wrapsByDefault() && !invert) return 'Wrap in ' + item.label();
  return 'Replace with ' + item.label();
}

export function applyInsert(ref, targetId, item, invert) {
  const slot = findSlot(ref, targetId);
  if (!slot) return EditResult.none('Nothing selected');
  const target = slot.v;
  const fresh = item.instantiate();
  if (target.kind === NodeKind.Empty) {
    slot.v = fresh;
    return EditResult.done(fresh.id, 'Inserted ' + item.label() + '.');
  }
  if (item.wrapsByDefault() && !invert) {
    const hole = firstEmpty(fresh);
    const holeSlot = hole ? findSlot(new Ref(fresh), hole.id) : null;
    if (holeSlot) {
      if (holeSlot.h instanceof Ref) {
        // the snippet is itself an empty slot: the target fills it
        slot.v = target;
        return EditResult.done(target.id, 'Wrapped ' + shortText(target) + ' in ' + item.label() + '.');
      }
      holeSlot.v = target;
      slot.v = fresh;
      return EditResult.done(fresh.id, 'Wrapped ' + shortText(target) + ' in ' + item.label() + '.');
    }
  }
  slot.v = fresh;
  return EditResult.done(fresh.id, 'Replaced ' + shortText(target) + ' with ' + item.label() + '.');
}

export function describeNodeDrop(root, sourceId, targetId, copy) {
  root = rootOf(root);
  if (sourceId === targetId) return '';
  const src = findNode(root, sourceId), tgt = findNode(root, targetId);
  if (!src || !tgt) return '';
  if (copy) return tgt.kind === NodeKind.Empty ? 'Copy here' : 'Replace with a copy';
  if (containsId(src, targetId) || containsId(tgt, sourceId)) return "Can't move into own branch";
  return tgt.kind === NodeKind.Empty ? 'Move here' : 'Swap';
}

export function dropNode(ref, sourceId, targetId, copy) {
  if (sourceId === targetId) return EditResult.none();
  const src = findNode(ref.v, sourceId), tgt = findNode(ref.v, targetId);
  if (!src || !tgt) return EditResult.none();
  if (copy) {
    const clone = cloneTree(src, true);
    findSlot(ref, targetId).v = clone;
    return EditResult.done(clone.id, 'Copied ' + shortText(clone) + '.');
  }
  if (containsId(src, targetId) || containsId(tgt, sourceId)) return EditResult.none("Can't move into own branch");
  if (tgt.kind === NodeKind.Empty) {
    const srcSlot = findSlot(ref, sourceId);
    const moved = srcSlot.v;
    srcSlot.v = makeEmpty();
    findSlot(ref, targetId).v = moved;
    return EditResult.done(moved.id, 'Moved ' + shortText(moved) + '.');
  }
  const a = findSlot(ref, sourceId), b = findSlot(ref, targetId);
  const t = a.v; a.v = b.v; b.v = t;
  return EditResult.done(sourceId, 'Swapped two branches.');
}

export function deleteNode(ref, id) {
  const slot = findSlot(ref, id);
  if (!slot || slot.v.kind === NodeKind.Empty) return EditResult.none();
  const empty = makeEmpty();
  slot.v = empty;
  return EditResult.done(empty.id, 'Deleted');
}

export function unwrapNode(ref, id) {
  const slot = findSlot(ref, id);
  if (!slot || slot.v.children.length === 0) return EditResult.none("Can't unwrap this node");
  let keep = null;
  for (const c of slot.v.children) if (c && c.kind !== NodeKind.Empty) { keep = c; break; }
  if (!keep) keep = makeEmpty();
  const name = Library.instance().displayName(slot.v);
  slot.v = keep;
  return EditResult.done(keep.id, 'Removed ' + name + ' and kept its input.');
}

export function toggleBypass(ref, id) {
  const n = findNode(rootOf(ref), id);
  if (!n || !n.canBypass()) return EditResult.none("Can't bypass this node");
  n.bypassed = !n.bypassed;
  const name = Library.instance().displayName(n);
  return EditResult.done(id, n.bypassed ? 'Bypassed ' + name : 'Enabled ' + name);
}

/** args: array of [name, tree] */
export function substituteArgs(body, args) {
  if (body.kind === NodeKind.Variable || body.kind === NodeKind.Param)
    for (const [name, tree] of args)
      if (name === body.name && tree) return cloneTree(tree, true);
  const copy = new Node(body.kind);
  copy.number = body.number;
  copy.name = body.name;
  copy.bypassed = body.bypassed;
  copy.levels = body.levels.slice();
  copy.phases = body.phases.slice();
  copy.partialLevels = new Map(body.partialLevels);
  copy.partialPhases = new Map(body.partialPhases);
  copy.curve = body.curve.clone();
  copy.sample = body.sample;
  copy.id = newNodeId();
  for (const c of body.children) copy.children.push(c ? substituteArgs(c, args) : makeEmpty());
  return copy;
}

function replaceDry(slot, base) {
  if (!slot.v) return;
  if (slot.v.kind === NodeKind.Variable && slot.v.name === 'dry') {
    slot.v = cloneTree(base, true);
    return;
  }
  const n = slot.v;
  const f = n.kind === NodeKind.Call ? Library.instance().function(n.name) : null;
  for (let i = 0; i < n.children.length; ++i)
    if (f == null || f.dryInput !== i) replaceDry(new Slot(n.children, i), base);
}

export function expandBlock(ref, id) {
  const slot = findSlot(ref, id);
  if (!slot) return EditResult.none();
  const node = slot.v;
  const def = node.kind === NodeKind.Call ? Library.instance().function(node.name) : null;
  if (!def || !def.isBlock()) return EditResult.none('Not a block');
  if (node.bypassed) return EditResult.none('Unbypass the block first');
  const args = [];
  for (let i = 0; i < def.args.length; ++i) {
    let a = i < node.children.length ? node.children[i] : null;
    if (!a || a.kind === NodeKind.Empty) a = def.args[i].defaultTree;
    args.push([def.args[i].name, a]);
  }
  if (def.dryInput > 0 && def.dryInput < args.length && args[def.dryInput][1]) {
    const holder = new Ref(cloneTree(args[def.dryInput][1], true));
    replaceDry(new Slot(holder, 'v'), args[0][1]);
    args[def.dryInput][1] = holder.v;
  }
  const expanded = substituteArgs(def.bodyTree, args);
  const name = node.name;
  slot.v = expanded;
  return EditResult.done(expanded.id, 'Opened ' + name);
}

export function replaceWithExpression(ref, id, text) {
  const slot = findSlot(ref, id);
  if (!slot) return EditResult.none();
  const parsed = parseFormula(text);
  if (!parsed.ok()) return EditResult.none(parsed.error);
  transferDrawings(slot.v, parsed.root);
  slot.v = parsed.root;
  return EditResult.done(parsed.root.id, 'Changed to ' + shortText(parsed.root) + '.');
}

export function numberToParam(ref, id, paramName) {
  const slot = findSlot(ref, id);
  if (!slot || slot.v.kind !== NodeKind.Number) return EditResult.none('Not a number');
  const p = makeParam(paramName);
  slot.v = p;
  return EditResult.done(p.id, "Made parameter '" + paramName + "'");
}

export function renameParamInTree(root, from, to) {
  let count = 0;
  if (root.kind === NodeKind.Param && root.name === from) { root.name = to; ++count; }
  for (const c of root.children) if (c) count += renameParamInTree(c, from, to);
  return count;
}

// ---- Copy and paste --------------------------------------------------------------------
// Copied nodes go to the system clipboard as text, but text loses what a node holds besides its formula
// (drawn harmonics, curves, samples). So the copied node is kept too, and pasting that same text gives it
// back whole: a pasted drawn node has its own copy of the drawing.
let copiedNode = null;
let copiedText = '';

/** Keeps a copy of the node and returns its text, for the system clipboard. */
export function copyNodeToClipboard(n) {
  copiedNode = cloneTree(n, false);
  copiedText = toText(n);
  return copiedText;
}

/** What pasting this text gives: the kept copy (with fresh ids) when the text is what was copied last (or empty,
    when the system clipboard can't be read), else the text parsed. { node: null, error } if it isn't a formula. */
export function nodeFromClipboard(text) {
  const t = String(text ?? '').trim();
  if (copiedNode && (t === '' || t === copiedText.trim())) return { node: cloneTree(copiedNode, true), error: '' };
  const parsed = parseFormula(t);
  if (!parsed.ok()) return { node: null, error: parsed.error };
  return { node: parsed.root, error: '' };
}
