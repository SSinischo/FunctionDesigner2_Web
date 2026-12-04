// Port of src/ui/TreeEditor.{h,cpp}: the formula as an outline tree, and the middle panel (TreePanel).
import * as theme from './theme.js';
import { Component, MouseCursor, ModifierKeys, KeyPress, getDesktop, callAsync } from './juce/component.js';
import { Rectangle, Point } from './juce/geometry.js';
import { Path, PathStrokeType, Justification } from './juce/graphics.js';
import { TextEditor, TextButton, Viewport, PopupMenu, PopupMenuOptions, ColourIds as CI } from './juce/widgets.js';
import { Library, isValidIdentifier } from '../core/library.js';
import { parseFormula } from '../core/parser.js';
import { formatNumber, toText } from '../core/printer.js';
import { NodeKind } from '../core/node.js';
import { InsertItem, describeInsert, deleteNode, toggleBypass, unwrapNode, replaceWithExpression, copyNodeToClipboard, nodeFromClipboard } from '../core/edits.js';
import { NodeDropAction, canDropNode } from '../core/document.js';
import { curveValue } from '../core/curve.js';
import { isLayerStrength } from '../core/layers.js';
import { kThumbSize } from '../core/types.js';
import { decodeItem, buildPaletteEntries, encodeNodeDrag, parseNodeDrag } from './palette.js';
import { TextPrompt } from './parampanel.js';
import { LayersView } from './layersview.js';
import { FormulaAutocomplete } from './formulaautocomplete.js';

const textWidth = (f, s) => (s ? Math.ceil(f.getStringWidthFloat(s)) : 0);
const titleFont = () => theme.font(15, true);
const subtitleFont = () => theme.font(13);
const labelFont = () => theme.font(13);
const chipFont = () => theme.mono(14);

function chipText(n, spec) {
  switch (n.kind) {
    case NodeKind.Number: return formatNumber(n.number);
    case NodeKind.Variable:
    case NodeKind.Param: return n.name;
    case NodeKind.Empty: return spec ? spec.defaultExpr : '_';
    default: return toText(n);
  }
}

function headText(n) {
  if (n.kind === NodeKind.Call) return n.name + '(…)';
  if (n.kind === NodeKind.Operator) { const def = Library.instance().operatorFor(n); return def ? def.display : n.name; }
  return chipText(n, null);
}

// A small picture of a curve across the wavetable, inside `box`.
function drawCurvePicture(g, box, curve, colour) {
  const line = new Path();
  for (let i = 0; i <= 44; ++i) {
    const f = i / 44;
    const px = box.x + 2 + f * (box.w - 4), py = box.getBottom() - 2 - curveValue(curve, f) * (box.h - 4);
    if (i === 0) line.startNewSubPath(px, py); else line.lineTo(px, py);
  }
  g.setColour(colour);
  g.strokePath(line, new PathStrokeType(1.4));
}

function dashedBox(g, rect, radius, dashes, thickness = 1) {
  const p = theme.boxPath(rect, radius);
  const ctx = g.ctx;
  ctx.save(); ctx.setLineDash(dashes); ctx.strokeStyle = g.fillStyle(); ctx.lineWidth = thickness;
  p.trace(ctx); ctx.stroke(); ctx.restore();
}

const kRowHeight = 30;
const rowHeight = () => theme.scaledInt(kRowHeight);
const indentStep = () => Math.min(28, theme.scaledInt(20));
const kNewSketchId = -2;
const kPixelsPerStep = 6;

export class TreeEditor extends Component {
  constructor(proc) {
    super('treeEditor');
    this.proc = proc;
    this.rows = []; this.order = [];
    this.showThumbnails = false;
    this.availableWidth = 600; this.minimumHeight = 200;
    this.lastSelection = 0;
    this.newSketchSelected = false; // in place of the selected node: Ctrl+V pastes into a new sketch
    this.mouseDownId = 0; this.dragStarted = false;
    this.numberDownId = 0; this.numberDragging = false; this.numberDragFine = false; this.numberDragAnchor = 0; this.numberDragAnchorY = 0;
    this.hoverId = 0;
    this.dropTargetId = 0; this.dropHint = ''; this.dropPos = new Point();
    this.inlineEditor = null; this.editingId = 0;
    this.onTypeToInsert = null; this.onMutate = null; this.onShowLayers = null; this.onAddLayerTo = null;
    this.setWantsKeyboardFocus(true);
    this.listener = { documentChanged: () => this.documentChanged(), renderUpdated: () => this.renderUpdated() };
    proc.addListener(this.listener);
    this.rebuild();
  }

  lookAndFeelChanged() { this.rebuild(); }
  setShowThumbnails(on) { this.showThumbnails = on; this.repaint(); }
  getShowThumbnails() { return this.showThumbnails; }
  setAvailableSize(width, minHeight) { this.availableWidth = Math.max(200, width); this.minimumHeight = minHeight; this.rebuild(); }

  documentChanged() {
    this.rebuild();
    const sel = this.proc.document().state.selectedId;
    if (sel !== this.lastSelection) {
      this.newSketchSelected = false; // whatever changed the selection (a paste included) shows it again
      this.lastSelection = sel;
      this.scrollToSelection();
    }
  }
  renderUpdated() { if (!this.inlineEditor) this.rebuild(); else if (this.showThumbnails) this.repaint(); }

  rebuild() {
    this.rows = []; this.order = [];
    const doc = this.proc.document();
    const hasSketches = doc.state.sketches.length > 0;
    if (hasSketches) this.addHeader(-1, doc.state.root.id);
    if (doc.state.root) this.addRows(doc.state.root, 0, '');
    doc.state.sketches.forEach((sk, i) => {
      this.addHeader(i, sk.id);
      const first = this.rows.length;
      this.addRows(sk, 0, '');
      for (let r = first; r < this.rows.length; ++r) this.rows[r].tree = i;
    });
    this.rows.push(this.newRow({ type: 'newSketch', id: kNewSketchId, title: '+  New sketch' }));
    const tf = titleFont(), sf = subtitleFont(), lf = labelFont(), cf = chipFont();
    const rh = rowHeight(), ind = indentStep(), toggleSz = theme.scaledInt(14), chipPad = theme.scaledInt(16);
    let y = 6;
    for (const r of this.rows) {
      if (r.type !== 'node') {
        if (r.type === 'header' && r !== this.rows[0]) y += 10;
        r.bounds = new Rectangle(6, y, this.availableWidth - 12, rh - 4);
        y += rh;
        continue;
      }
      r.bounds = new Rectangle(6, y, this.availableWidth - 12, rh - 4);
      let x = r.bounds.x + 8 + r.depth * ind;
      r.toggleBounds = r.expandable ? new Rectangle(x, r.bounds.getCentreY() - Math.trunc(toggleSz / 2), toggleSz, toggleSz) : new Rectangle();
      x += toggleSz + 4;
      if (r.slotLabel) x += textWidth(lf, r.slotLabel + ':') + 6;
      let titleW = textWidth(tf, r.title);
      if (r.subtitle) titleW += 6 + textWidth(sf, r.subtitle);
      r.titleBounds = new Rectangle(x, r.bounds.y, titleW + 4, r.bounds.h);
      x = r.titleBounds.getRight() + 12;
      for (const c of r.chips) {
        if (c.slotLabel) x += textWidth(lf, c.slotLabel + ':') + 4;
        const w = c.curve ? theme.scaledInt(56) : textWidth(cf, c.text) + chipPad;
        c.bounds = new Rectangle(x, r.bounds.y + 3, w, r.bounds.h - 6);
        x = c.bounds.getRight() + 10;
      }
      y += rh;
    }
    this.setSize(this.availableWidth, Math.max(y + 40, this.minimumHeight));
    this.repaint();
  }

  newRow(o) {
    return { type: 'node', tree: -1, id: 0, depth: 0, slotLabel: '', title: '', subtitle: '', colour: theme.text, expandable: false,
      collapsed: false, bypassed: false, empty: false, block: false, chips: [], bounds: new Rectangle(), toggleBounds: new Rectangle(),
      titleBounds: new Rectangle(), ...o };
  }

  addHeader(tree, rootId) {
    this.rows.push(this.newRow({ type: 'header', tree, id: rootId, title: tree < 0 ? 'FORMULA' : 'SKETCH ' + (tree + 1), subtitle: tree < 0 ? 'output' : 'muted' }));
  }

  rowAt(p) { return this.rows.find((r) => r.bounds.contains(p)) || null; }

  addRows(node, depth, slotLabel) {
    const lib = Library.instance();
    const r = this.newRow({ id: node.id, depth, slotLabel, colour: theme.forNode(node), bypassed: node.bypassed,
      empty: node.kind === NodeKind.Empty, collapsed: node.collapsed });
    switch (node.kind) {
      case NodeKind.Number: r.title = formatNumber(node.number); r.subtitle = 'number'; break;
      case NodeKind.Variable: r.title = node.name; r.subtitle = lib.variable(node.name) && lib.variable(node.name).isConstant ? 'constant' : 'variable'; break;
      case NodeKind.Param: {
        r.title = node.name;
        const slot = this.proc.document().slotIndex(node.name);
        r.subtitle = slot >= 0 ? '= ' + formatNumber(Math.round(this.proc.parameterValue(slot) * 1000) / 1000) : '(no free slot: 0)';
        break;
      }
      case NodeKind.Empty: r.title = 'empty'; r.subtitle = 'drop something here'; break;
      case NodeKind.Operator: { const def = lib.operatorFor(node); r.title = def ? def.display : node.name; r.subtitle = def ? def.label : ''; break; }
      case NodeKind.Call: {
        const def = lib.function(node.name);
        r.title = node.name;
        r.block = !!def && def.isBlock();
        r.subtitle = def ? (r.block ? 'block' : '') : 'unknown';
        break;
      }
    }
    if (node.bypassed) r.subtitle = 'bypassed';
    let inlineChildren = node.children.length > 0 && !node.bypassed && node.children.length <= 3;
    for (const c of node.children) if (!c || !c.isLeaf()) inlineChildren = false;
    const chipFor = (child, i, full) => {
      const spec = lib.argSpecFor(node, i);
      return { id: child.id, slotLabel: node.kind === NodeKind.Call && spec ? spec.name : '',
        text: full || child.isLeaf() ? chipText(child, spec) : headText(child), colour: theme.forNode(child), empty: child.kind === NodeKind.Empty,
        curve: child.isCurve(), bounds: new Rectangle() };
    };
    if (inlineChildren) node.children.forEach((child, i) => r.chips.push(chipFor(child, i, true)));
    r.expandable = node.children.length > 0 && !inlineChildren;
    if (r.expandable && node.collapsed) node.children.forEach((child, i) => { if (child) r.chips.push(chipFor(child, i, false)); });
    this.rows.push(r);
    this.order.push(r.id);
    for (const c of r.chips) this.order.push(c.id);
    if (r.expandable && !node.collapsed) {
      node.children.forEach((child, i) => {
        const spec = lib.argSpecFor(node, i);
        const label = node.kind === NodeKind.Call && spec ? spec.name : '';
        if (child.kind === NodeKind.Empty) {
          this.rows.push(this.newRow({ id: child.id, depth: depth + 1, slotLabel: label, colour: theme.forNode(child), empty: true,
            title: 'empty', subtitle: spec ? 'uses ' + spec.defaultExpr : 'uses 0' }));
          this.order.push(child.id);
          return;
        }
        this.addRows(child, depth + 1, label);
      });
    }
  }

  idAt(p, toggleOut = null) {
    if (toggleOut) toggleOut.on = false;
    for (const r of this.rows) {
      if (!r.bounds.contains(p)) continue;
      if (r.type !== 'node') return r.id;
      if (r.expandable && r.toggleBounds.expanded(4).contains(p)) { if (toggleOut) toggleOut.on = true; return r.id; }
      for (const c of r.chips) if (c.bounds.expanded(3, 0).contains(p)) return c.id;
      return r.id;
    }
    return 0;
  }

  boundsFor(id) {
    for (const r of this.rows) {
      if (r.id === id && r.type === 'node') return r.bounds;
      for (const c of r.chips) if (c.id === id) return c.bounds;
    }
    return new Rectangle();
  }

  // "New sketch" selected: only the tree de-selects. The node selected before stays the document's
  // selection, so it is still what plays and shows elsewhere.
  setNewSketchSelected(on) {
    if (on) this.lastSelection = this.proc.document().state.selectedId; // so only a change from here on ends it
    this.newSketchSelected = on;
    this.repaint();
  }

  scrollToSelection() {
    const viewport = this.findParentComponentOfClass(Viewport);
    const b = this.boundsFor(this.proc.document().state.selectedId);
    if (!viewport || b.isEmpty()) return;
    const view = viewport.getViewArea();
    if (b.y < view.y) viewport.setViewPosition(view.x, Math.max(0, b.y - 10));
    else if (b.getBottom() > view.getBottom()) viewport.setViewPosition(view.x, b.getBottom() - view.h + 10);
  }

  currentFrame() { return this.proc.displayFramePosition(); }

  paint(g) {
    g.fillAll(theme.background);
    const doc = this.proc.document();
    const selected = this.newSketchSelected ? 0 : doc.state.selectedId;
    const result = this.proc.latestRender();
    const frame = result ? result.frameIndex(this.currentFrame()) : 0;

    for (const r of this.rows) {
      if (r.type === 'header') {
        const drop = r.id === this.dropTargetId;
        const area = r.bounds.reduced(2, 0);
        if (drop) { g.setColour(theme.accent.withAlpha(0.18)); theme.fillBox(g, area.toFloat(), 4); }
        g.setColour(r.tree < 0 ? theme.accent : theme.accentBlue);
        g.setFont(theme.font(13, true));
        const tw = textWidth(theme.font(13, true), r.title);
        g.drawText(r.title, area.removeFromLeft(tw + 12).withTrimmedLeft(6), Justification.centredLeft, false);
        g.setColour(theme.textFaint); g.setFont(theme.font(12.5));
        g.drawText(r.subtitle, area, Justification.centredLeft, true);
        g.setColour(theme.outline);
        g.drawHorizontalLine(r.bounds.getBottom(), r.bounds.x, r.bounds.getRight());
        continue;
      }
      if (r.type === 'newSketch') {
        const drop = r.id === this.dropTargetId;
        const rect = r.bounds.toFloat().reduced(2, 1);
        if (drop) { g.setColour(theme.accentBlue.withAlpha(0.15)); theme.fillBox(g, rect, 5); }
        g.setColour(drop ? theme.accentBlue : theme.outline.brighter(0.3));
        dashedBox(g, rect, 5, [5, 4]);
        if (this.newSketchSelected) { g.setColour(theme.selection); theme.strokeBox(g, rect.reduced(0.5), 5, 1.5); }
        g.setColour(drop ? theme.accentBlue : this.newSketchSelected ? theme.text : theme.textFaint);
        g.setFont(theme.font(13.5));
        g.drawText(r.title, r.bounds, Justification.centred, true);
        continue;
      }
      const ind = indentStep();
      g.setColour(theme.outline.withAlpha(0.6));
      for (let d = 0; d < r.depth; ++d) {
        const x = r.bounds.x + 8 + d * ind + 7;
        g.drawVerticalLine(x, r.bounds.y - 4, r.bounds.getBottom() + 4);
      }
      const isSelected = r.id === selected, isHover = r.id === this.hoverId, isDrop = r.id === this.dropTargetId;
      const alpha = r.bypassed ? 0.45 : 1;
      const rowRect = r.bounds.toFloat().withLeft(r.bounds.x + 4 + r.depth * ind);
      g.setColour(isSelected ? theme.panelRaised.brighter(0.12) : (isHover ? theme.panelRaised.brighter(0.05) : theme.panelRaised));
      theme.fillBox(g, rowRect, 5);
      g.setColour(r.colour.withAlpha(0.9 * alpha));
      theme.fillBox(g, rowRect.withWidth(3), 1.5);
      if (r.empty) { g.setColour(theme.textFaint); dashedBox(g, rowRect.reduced(0.5), 5, [4, 3]); }
      if (isSelected) { g.setColour(theme.selection); theme.strokeBox(g, rowRect.reduced(0.5), 5, 1.5); }
      if (isDrop) { g.setColour(theme.accent); theme.strokeBox(g, rowRect.reduced(0.5), 5, 2); }
      if (r.expandable) {
        const arrow = new Path();
        const tb = r.toggleBounds.toFloat().reduced(3);
        if (r.collapsed) arrow.addTriangle(tb.x, tb.y, tb.getRight(), tb.getCentreY(), tb.x, tb.getBottom());
        else arrow.addTriangle(tb.x, tb.y + 1, tb.getRight(), tb.y + 1, tb.getCentreX(), tb.getBottom());
        g.setColour(theme.textDim);
        g.fillPath(arrow);
      }
      const x = r.titleBounds.x;
      if (r.slotLabel) {
        const label = r.slotLabel + ':';
        const w = textWidth(labelFont(), label);
        g.setColour(theme.textDim.withAlpha(alpha)); g.setFont(labelFont());
        g.drawText(label, x - w - 6, r.bounds.y, w + 2, r.bounds.h, Justification.centredLeft, false);
      }
      g.setFont(titleFont());
      g.setColour((r.empty ? theme.textFaint : r.colour.brighter(0.2)).withAlpha(alpha));
      const tw = textWidth(titleFont(), r.title);
      g.drawText(r.title, x, r.bounds.y, tw + 2, r.bounds.h, Justification.centredLeft, false);
      if (r.subtitle) {
        g.setFont(subtitleFont());
        g.setColour(r.bypassed ? theme.warning : theme.textFaint);
        g.drawText(r.subtitle, x + tw + 6, r.bounds.y, textWidth(subtitleFont(), r.subtitle) + 4, r.bounds.h, Justification.centredLeft, false);
      }
      const node = doc.findAnywhere(r.id);
      if (node && node.isCurve()) {
        const left = x + textWidth(titleFont(), r.title) + 6 + textWidth(subtitleFont(), r.subtitle) + 12;
        const box = new Rectangle(left, r.bounds.y + 5, 90, r.bounds.h - 10);
        if (box.getRight() < r.bounds.getRight() - 4) {
          g.setColour(theme.background); theme.fillBox(g, box, 3);
          drawCurvePicture(g, box, node.curve, r.colour.withAlpha(0.9 * alpha));
        }
      }
      for (const c of r.chips) {
        if (c.slotLabel) {
          const label = c.slotLabel + ':';
          const w = textWidth(labelFont(), label);
          g.setFont(labelFont()); g.setColour(theme.textDim);
          g.drawText(label, c.bounds.x - w - 4, r.bounds.y, w + 2, r.bounds.h, Justification.centredLeft, false);
        }
        const cr = c.bounds.toFloat();
        g.setColour(c.empty ? theme.background : c.colour.withAlpha(0.14)); theme.fillBox(g, cr, 4);
        if (c.empty) { g.setColour(theme.textFaint); dashedBox(g, cr.reduced(0.5), 4, [3, 2]); }
        else { g.setColour(c.colour.withAlpha(0.55)); theme.strokeBox(g, cr.reduced(0.5), 4, 1); }
        if (c.id === selected) { g.setColour(theme.selection); theme.strokeBox(g, cr.reduced(0.5), 4, 2); }
        if (c.id === this.dropTargetId) { g.setColour(theme.accent); theme.strokeBox(g, cr.reduced(0.5), 4, 2); }
        // A curve chip shows the curve itself, as a curve's own row does.
        const curveNode = c.curve ? doc.findAnywhere(c.id) : null;
        if (curveNode && curveNode.isCurve()) { drawCurvePicture(g, cr.reduced(3, 2), curveNode.curve, c.colour.brighter(0.3)); continue; }
        g.setFont(chipFont());
        g.setColour(c.empty ? theme.textFaint : c.colour.brighter(0.3));
        g.drawText(c.text, c.bounds, Justification.centred, false);
      }
      if (this.showThumbnails && result) {
        const t = result.thumbnails.get(r.id);
        if (t && t.length >= result.numFrames * kThumbSize) {
          const off = frame * kThumbSize;
          let peak = 1.0e-6;
          for (let i = 0; i < kThumbSize; ++i) peak = Math.max(peak, Math.abs(t[off + i]));
          const box = new Rectangle(r.bounds.getRight() - 96, r.bounds.y + 3, 88, r.bounds.h - 6);
          g.setColour(theme.background); theme.fillBox(g, box, 3);
          theme.drawWave(g, box.reduced(3, 2), t, kThumbSize, peak, r.colour.withAlpha(0.9 * alpha), 1.2, off);
        }
      }
    }
    if (this.dropTargetId !== 0 && this.dropHint) {
      g.setFont(theme.font(12, true));
      const w = textWidth(theme.font(12, true), this.dropHint) + theme.scaledInt(16);
      const h = theme.scaledInt(20);
      const bubble = new Rectangle(this.dropPos.x + 14, this.dropPos.y - h - 6, w, h).constrainedWithin(this.getLocalBounds());
      g.setColour(theme.accent); theme.fillBox(g, bubble.toFloat(), 4);
      g.setColour(theme.background);
      g.drawText(this.dropHint, bubble, Justification.centred, false);
    }
    if (this.rows.length === 2 && this.rows[0].empty) {
      g.setColour(theme.textFaint); g.setFont(theme.font(14));
      const topY = this.rows[this.rows.length - 1].bounds.getBottom() + 10;
      g.drawText('Empty', this.getLocalBounds().withTrimmedTop(topY).withHeight(theme.scaledInt(30)), Justification.centred);
    }
  }

  mouseDown(e) {
    if (this.inlineEditor) this.commitInlineEdit();
    this.grabKeyboardFocus();
    const tog = { on: false };
    const id = this.idAt(e.getPosition(), tog);
    this.dragStarted = false; this.mouseDownId = 0; this.numberDownId = 0;
    // "New sketch", and the blank area under it.
    if (id === kNewSketchId || (id === 0 && this.rows.length && e.getPosition().y >= this.rows[this.rows.length - 1].bounds.y)) {
      this.setNewSketchSelected(true);
      if (e.mods.isPopupMenu()) this.showNewSketchMenu();
      return;
    }
    if (id === 0) return;
    if (tog.on) { this.proc.toggleCollapsed(id); return; }
    this.mouseDownId = id;
    if (e.mods.isPopupMenu()) { this.setNewSketchSelected(false); this.proc.select(id); this.mouseDownId = 0; this.showContextMenu(id); return; }
    if (this.numberValueAt(e.getPosition()) === id) {
      // Pressing or dragging a constant leaves the selection as it is, so the views keep
      // showing what was active. A plain click selects the constant on release.
      this.numberDownId = id;
      return;
    }
    this.setNewSketchSelected(false);
    this.proc.select(id);
  }

  numberValueAt(p) {
    const isNumber = (id) => this.proc.draggableNumber(id) !== null;
    for (const r of this.rows) {
      if (r.type !== 'node' || !r.bounds.contains(p)) continue;
      for (const c of r.chips) if (c.bounds.expanded(3, 0).contains(p)) return isNumber(c.id) ? c.id : 0;
      return r.titleBounds.contains(p) && isNumber(r.id) ? r.id : 0;
    }
    return 0;
  }

  updateNumberDrag(e) {
    const y = e.getPosition().y;
    const fine = e.mods.isShiftDown();
    if (fine !== this.numberDragFine) {
      const n = this.proc.document().findAnywhere(this.numberDownId);
      if (n) this.numberDragAnchor = n.number;
      this.numberDragAnchorY = y;
      this.numberDragFine = fine;
    }
    const up = this.numberDragAnchorY - y;
    let value = fine ? this.numberDragAnchor + up * 0.01 : this.numberDragAnchor + Math.trunc(up / kPixelsPerStep);
    value = Math.round(value * 1.0e9) / 1.0e9;
    this.proc.updateNumberDrag(value);
  }

  mouseDrag(e) {
    if (this.numberDragging) { this.updateNumberDrag(e); return; }
    if (this.numberDownId !== 0 && !this.dragStarted) {
      const d = e.getOffsetFromDragStart();
      if (Math.abs(d.y) >= 3 && Math.abs(d.y) >= Math.abs(d.x)) {
        const start = this.proc.draggableNumber(this.numberDownId);
        if (start !== null) {
          this.numberDragging = true;
          this.numberDragFine = e.mods.isShiftDown();
          this.numberDragAnchor = start;
          this.numberDragAnchorY = e.getMouseDownY();
          this.proc.beginNumberDrag(this.numberDownId);
          this.updateNumberDrag(e);
          return;
        }
      }
    }
    if (this.mouseDownId === 0 || this.dragStarted || e.getDistanceFromDragStart() < 6) return;
    this.dragStarted = true;
    let b = this.boundsFor(this.mouseDownId);
    b = b.withWidth(Math.min(b.w, 360));
    const img = this.createComponentSnapshot(b);
    const d = getDesktop();
    d.startDragging(encodeNodeDrag(this.mouseDownId), this, img);
    const o = this.getScreenPosition();
    d.drag.offset = new Point(d.mouseX - (o.x + b.x), d.mouseY - (o.y + b.y));
  }

  mouseUp() {
    const clickedNumber = this.numberDownId;
    const plainNumberClick = clickedNumber !== 0 && !this.numberDragging && !this.dragStarted;
    if (this.numberDragging) { this.numberDragging = false; this.proc.endNumberDrag(); }
    if (plainNumberClick) { this.setNewSketchSelected(false); this.proc.select(clickedNumber); }
    this.numberDownId = 0; this.mouseDownId = 0; this.dragStarted = false;
  }

  mouseDoubleClick(e) {
    const tog = { on: false };
    const id = this.idAt(e.getPosition(), tog);
    if (id === 0 || id === kNewSketchId || tog.on) return;
    const n = this.proc.document().findAnywhere(id);
    if (n && n.isCurve() && this.onShowLayers) { this.proc.select(id); this.onShowLayers(); return; }
    this.startInlineEdit(id);
  }

  mouseMove(e) {
    const id = this.idAt(e.getPosition());
    if (id !== this.hoverId) { this.hoverId = id; this.repaint(); }
    this.setMouseCursor(this.numberValueAt(e.getPosition()) !== 0 ? MouseCursor.UpDownResizeCursor : MouseCursor.NormalCursor);
  }
  mouseExit() { this.hoverId = 0; this.repaint(); }

  getTooltip() {
    const p = this.getMouseXYRelative();
    const row = this.rowAt(p);
    if (row) {
      if (row.type === 'newSketch') return 'Drop or paste to start a sketch';
      if (row.type === 'header') return row.tree < 0 ? 'Formula' : 'Sketch (muted). Drag onto the formula to combine.';
    }
    const id = this.idAt(p);
    if (id === 0) return '';
    const n = this.proc.document().findAnywhere(id);
    if (!n) return '';
    const lib = Library.instance();
    let tip = lib.describe(n);
    if (n.kind === NodeKind.Empty) {
      const pi = this.proc.document().parentInfoAnywhere(id);
      if (pi) { const spec = lib.argSpecFor(pi.parent, pi.index); if (spec) tip += '\nDefault: ' + spec.defaultExpr; }
    }
    if (n.kind === NodeKind.Call) { const f = lib.function(n.name); if (f && f.isBlock()) tip += '\n\n' + f.body; }
    return tip;
  }

  moveSelection(delta) {
    const sel = this.proc.document().state.selectedId;
    let index = this.order.indexOf(sel);
    if (index < 0) index = 0;
    index = Math.min(this.order.length - 1, Math.max(0, index + delta));
    if (this.order.length) this.proc.select(this.order[index]);
  }

  keyPressed(key) {
    if (this.inlineEditor) return false;
    const doc = this.proc.document();
    const sel = doc.state.selectedId;
    const mods = key.getModifiers();
    const code = key.getKeyCode();
    // With "New sketch" selected, keys that act on a node have none to act on.
    if (this.newSketchSelected) {
      if (mods.isCommandDown() && code === 86) { this.pasteOverSelection(); return true; }
      if (code === KeyPress.upKey && this.order.length) { // back up into the tree
        this.setNewSketchSelected(false);
        this.proc.select(this.order[this.order.length - 1]);
        this.scrollToSelection();
      }
      return code === KeyPress.upKey || code === KeyPress.downKey || code === KeyPress.deleteKey || code === KeyPress.backspaceKey;
    }
    if (code === KeyPress.upKey) { this.moveSelection(-1); return true; }
    if (code === KeyPress.downKey) { this.moveSelection(1); return true; }
    if (code === KeyPress.leftKey) {
      const n = doc.findAnywhere(sel);
      const expandableRow = this.rows.some((r) => r.id === sel && r.expandable);
      if (n && expandableRow && !n.collapsed) this.proc.toggleCollapsed(sel);
      else { const parent = doc.parentAnywhere(sel); if (parent) this.proc.select(parent.id); }
      return true;
    }
    if (code === KeyPress.rightKey) {
      const n = doc.findAnywhere(sel);
      if (n) { if (n.collapsed) this.proc.toggleCollapsed(sel); else if (n.children.length) this.proc.select(n.children[0].id); }
      return true;
    }
    if (code === KeyPress.deleteKey || code === KeyPress.backspaceKey) { this.proc.editTree(sel, (root) => deleteNode(root, sel)); return true; }
    if (code === KeyPress.returnKey || code === KeyPress.F2Key) { this.startInlineEdit(sel); return true; }
    if (mods.isCommandDown()) {
      switch (code) {
        case 66: this.proc.editTree(sel, (root) => toggleBypass(root, sel)); return true;
        case 67: this.copySelection(); return true;
        case 86: this.pasteOverSelection(); return true;
        case 88: this.copySelection(); this.proc.editTree(sel, (root) => deleteNode(root, sel)); return true;
        case 69: this.proc.openBox(sel); return true;
      }
      return false;
    }
    const ch = key.getTextCharacter();
    if (ch && ch.charCodeAt(0) > 32 && ch.charCodeAt(0) !== 127 && !mods.isAltDown() && this.onTypeToInsert) { this.onTypeToInsert(ch); return true; }
    return false;
  }

  copySelection() {
    // The node itself is kept too, so its drawings (drawn harmonics, curves) paste with it.
    const n = this.proc.document().selectedNode();
    if (!n) return;
    const t = copyNodeToClipboard(n);
    try { navigator.clipboard.writeText(t).catch(() => {}); } catch { /* clipboard unavailable: the kept copy still pastes */ }
    this.proc.setStatus('Copied ' + t);
  }

  async pasteOverSelection() {
    const toNewSketch = this.newSketchSelected; // as it was when asked: reading the clipboard can wait
    // An unreadable clipboard (no permission) gives '': the last copy is pasted.
    let text = '';
    try { text = await navigator.clipboard.readText(); } catch { /* fall back to the last copy */ }
    const { node, error } = nodeFromClipboard(text);
    if (!node) { this.proc.setStatus('Paste failed: ' + error); return; }
    if (toNewSketch) this.proc.newSketch(node, 'Pasted into a new sketch'); // which selects it
    else this.proc.applyItem(0, InsertItem.fromSnippet(node), false);
  }

  showNewSketchMenu() {
    const m = new PopupMenu();
    m.addItem(1, 'Paste   (Ctrl+V)');
    m.showMenuAsync(new PopupMenuOptions(), (result) => { if (result === 1) this.pasteOverSelection(); });
  }

  startInlineEdit(id) {
    const n = this.proc.document().findAnywhere(id);
    if (!n) return;
    this.cancelInlineEdit();
    let b = new Rectangle();
    for (const r of this.rows) {
      if (r.id === id && r.type === 'node') b = r.titleBounds.withY(r.bounds.y).withHeight(r.bounds.h);
      for (const c of r.chips) if (c.id === id) b = c.bounds;
    }
    if (b.isEmpty()) return;
    this.editingId = id;
    const ed = new TextEditor();
    this.inlineEditor = ed;
    ed.setFont(theme.mono(14));
    ed.setText(n.kind === NodeKind.Empty ? '' : toText(n), false);
    ed.setTextToShowWhenEmpty('type a number or formula', theme.textFaint);
    ed.onReturnKey = () => this.commitInlineEdit();
    ed.onEscapeKey = () => this.cancelInlineEdit();
    ed.onFocusLost = () => this.commitInlineEdit();
    this.addAndMakeVisible(ed);
    this.inlineAutocomplete = new FormulaAutocomplete(ed, this.proc);
    ed.setBounds(b.withWidth(Math.max(b.w + 40, 220)).constrainedWithin(this.getLocalBounds()));
    ed.selectAllWhenFocused = true;
    ed.grabKeyboardFocus();
  }

  commitInlineEdit() {
    const ed = this.inlineEditor;
    if (!ed) return;
    const text = ed.getText().trim();
    const id = this.editingId;
    const n = this.proc.document().findAnywhere(id);
    if (!n || !text || text === toText(n)) { this.cancelInlineEdit(); return; }
    const parsed = parseFormula(text);
    if (!parsed.ok()) {
      this.proc.setStatus("Can't use that: " + parsed.error);
      ed.setColour(CI.TextEditor.outlineColourId, theme.danger);
      ed.setColour(CI.TextEditor.focusedOutlineColourId, theme.danger);
      if (!ed.hasKeyboardFocus()) this.cancelInlineEdit();
      return;
    }
    this.cancelInlineEdit();
    this.proc.editTree(id, (root) => replaceWithExpression(root, id, text));
    this.grabKeyboardFocus();
  }

  cancelInlineEdit() {
    const ed = this.inlineEditor;
    if (!ed) return;
    this.inlineEditor = null;
    this.inlineAutocomplete?.dispose(); this.inlineAutocomplete = null;
    ed.onFocusLost = null; ed.onReturnKey = null; ed.onEscapeKey = null;
    ed.dispose();
    this.removeChildComponent(ed);
    this.editingId = 0;
  }

  showContextMenu(id) {
    const doc = this.proc.document();
    const n = doc.findAnywhere(id);
    if (!n) return;
    const tree = doc.treeIndexOf(id);
    const sketchRoot = tree >= 0 && doc.state.sketches[tree].id === id;
    const lib = Library.instance();
    const f = n.kind === NodeKind.Call ? lib.function(n.name) : null;
    const isBlock = !!f && f.isBlock();
    const expandableRow = this.rows.some((r) => r.id === id && r.expandable);
    const m = new PopupMenu();
    m.addItem(1, 'Edit as text   (Enter)');
    if (n.canBypass()) m.addItem(2, n.bypassed ? 'Turn back on   (Ctrl+B)' : 'Bypass   (Ctrl+B)');
    if (n.children.length) m.addItem(3, 'Unwrap');
    if (isBlock) m.addItem(4, 'Open block   (Ctrl+E)');
    if (n.kind === NodeKind.Number) m.addItem(5, 'Make parameter');
    if (this.proc.automatableValue(id) != null) m.addItem(20, 'Automate');
    m.addSeparator();
    m.addItem(6, 'Copy formula   (Ctrl+C)');
    m.addItem(7, 'Paste over   (Ctrl+V)');
    m.addItem(8, 'Save as block...');
    m.addItem(13, 'Copy to new sketch');
    m.addItem(18, 'Add layer');
    if (n.isCurve()) {
      m.addItem(19, 'Edit curve');
      const p = doc.parentInfoAnywhere(id);
      if (!isLayerStrength(n, p ? p.parent : null)) m.addItem(21, 'Remove automation');
    }
    m.addItem(9, 'Mutate...   (Ctrl+M)');
    m.addItem(10, 'Hear selection', true, doc.hearSelection);
    if (expandableRow) m.addItem(11, n.collapsed ? 'Expand' : 'Collapse');
    if (sketchRoot) {
      m.addSeparator();
      m.addSectionHeader('Sketch ' + (tree + 1));
      m.addItem(14, 'Morph formula to sketch');
      m.addItem(15, 'Blend formula with sketch');
      m.addItem(16, 'Swap with formula');
      m.addItem(17, 'Delete sketch');
    }
    m.addSeparator();
    m.addItem(12, 'Delete   (Del)');
    const proc = this.proc;
    m.showMenuAsync(new PopupMenuOptions(), (result) => {
      switch (result) {
        case 1: this.startInlineEdit(id); break;
        case 2: proc.editTree(id, (root) => toggleBypass(root, id)); break;
        case 3: proc.editTree(id, (root) => unwrapNode(root, id)); break;
        case 4: proc.openBox(id); break;
        case 5: proc.makeParameter(id); break;
        case 6: this.copySelection(); break;
        case 7: this.pasteOverSelection(); break;
        case 8: TextPrompt.show(this, this.boundsFor(id), 'Save as block', ['Name'], ['myblock'], (v) => proc.saveSelectionAsBlock(v[0])); break;
        case 9: this.onMutate?.(); break;
        case 10: proc.setHearSelection(!proc.document().hearSelection); break;
        case 11: proc.toggleCollapsed(id); break;
        case 12: proc.editTree(id, (root) => deleteNode(root, id)); break;
        case 13: proc.copyToNewSketch(id); break;
        case 14: proc.dropNodeOnto(id, proc.document().state.root.id, NodeDropAction.Morph); break;
        case 15: proc.dropNodeOnto(id, proc.document().state.root.id, NodeDropAction.Blend); break;
        case 16: proc.useSketchAsOutput(proc.document().treeIndexOf(id)); break;
        case 17: proc.deleteSketch(proc.document().treeIndexOf(id)); break;
        case 18: this.onAddLayerTo?.(id); break;
        case 19: proc.select(id); this.onShowLayers?.(); break;
        case 20: proc.automate(id); this.onShowLayers?.(); break;
        case 21: proc.removeAutomation(id); break;
      }
    });
  }

  isInterestedInDragSource(d) { return parseNodeDrag(d.description) !== 0 || decodeItem(d.description) !== null; }

  describeDrop(d, target) {
    const mods = ModifierKeys.current;
    const doc = this.proc.document();
    if (target === kNewSketchId) return parseNodeDrag(d.description) !== 0 ? 'Copy into a new sketch' : 'Start a new sketch';
    const src = parseNodeDrag(d.description);
    if (src) {
      if (src === target) return '';
      const tgt = doc.findAnywhere(target);
      if (!tgt) return '';
      if (mods.isCommandDown()) return 'Copy here';
      if (tgt.kind === NodeKind.Empty) return canDropNode(doc, src, target, NodeDropAction.Swap).ok ? 'Move here' : "Can't move into own branch";
      return 'Drop for options';
    }
    const item = decodeItem(d.description);
    if (item) { const root = doc.treeRootFor(target); if (root) return describeInsert(root.v, target, item, mods.isAltDown()); }
    return '';
  }

  showNodeDropMenu(source, target) {
    const doc = this.proc.document();
    const src = doc.findAnywhere(source), tgt = doc.findAnywhere(target);
    if (!src || !tgt) return;
    const label = (n) => { const t = toText(n); return t.length > 24 ? t.substring(0, 22) + '…' : t; };
    const dragged = label(src), onto = label(tgt);
    const lib = Library.instance();
    const m = new PopupMenu();
    m.addSectionHeader('Drop ' + dragged + ' onto ' + onto);
    m.addItem(1, 'Swap', canDropNode(doc, source, target, NodeDropAction.Swap).ok);
    m.addItem(2, 'Replace with copy');
    m.addItem(3, 'Put inside ' + lib.displayName(src), canDropNode(doc, source, target, NodeDropAction.PutInside).ok);
    m.addSeparator();
    m.addSectionHeader('Combine');
    m.addItem(4, 'Morph  ' + onto + ' → ' + dragged);
    m.addItem(5, 'Blend (knob)');
    m.addItem(6, 'Add');
    m.addItem(7, 'Multiply (ring)');
    const actions = [NodeDropAction.Swap, NodeDropAction.CopyHere, NodeDropAction.PutInside, NodeDropAction.Morph, NodeDropAction.Blend,
      NodeDropAction.Add, NodeDropAction.Multiply];
    m.showMenuAsync(new PopupMenuOptions().withMousePosition(), (r) => { if (r !== 0) this.proc.dropNodeOnto(source, target, actions[r - 1]); });
  }

  updateDragHover(d) {
    let id = this.idAt(d.localPosition);
    if (id === 0 && this.rows.length && d.localPosition.y > this.rows[this.rows.length - 1].bounds.y) id = kNewSketchId;
    this.dropTargetId = id;
    this.dropHint = id !== 0 ? this.describeDrop(d, id) : '';
    this.dropPos = d.localPosition;
    const viewport = this.findParentComponentOfClass(Viewport);
    if (viewport) { const p = viewport.getLocalPoint(this, d.localPosition); viewport.autoScroll(p.x, p.y, 24, 8); }
    this.repaint();
  }
  itemDragEnter(d) { this.updateDragHover(d); }
  itemDragMove(d) { this.updateDragHover(d); }
  itemDragExit() { this.dropTargetId = 0; this.dropHint = ''; this.repaint(); }
  itemDropped(d) {
    this.updateDragHover(d);
    const target = this.dropTargetId;
    this.dropTargetId = 0; this.dropHint = '';
    this.repaint();
    if (target === 0) return;
    const mods = ModifierKeys.current;
    if (target === kNewSketchId) {
      const src = parseNodeDrag(d.description);
      if (src) this.proc.copyToNewSketch(src);
      else { const item = decodeItem(d.description); if (item) this.proc.newSketch(item.instantiate(), 'New sketch: ' + item.label()); }
      return;
    }
    const src = parseNodeDrag(d.description);
    if (src) {
      if (src === target) return;
      const tgt = this.proc.document().findAnywhere(target);
      if (!tgt) return;
      if (mods.isCommandDown()) this.proc.dropNodeOnto(src, target, NodeDropAction.CopyHere);
      else if (tgt.kind === NodeKind.Empty) this.proc.dropNodeOnto(src, target, NodeDropAction.Swap);
      else this.showNodeDropMenu(src, target);
      return;
    }
    const item = decodeItem(d.description);
    if (item) this.proc.applyItem(target, item, mods.isAltDown());
  }
}

class Suggestions extends Component {
  constructor() { super('suggestions'); this.entries = []; this.selected = 0; this.onChoose = null; this.alwaysOnTop = true; }
  static rowHeight() { return theme.scaledInt(22); }
  paint(g) {
    g.setColour(theme.panelRaised); theme.fillBox(g, this.getLocalBounds().toFloat(), 5);
    g.setColour(theme.outline); theme.strokeBox(g, this.getLocalBounds().toFloat().reduced(0.5), 5, 1);
    const rh = Suggestions.rowHeight();
    this.entries.forEach((e, i) => {
      const row = new Rectangle(4, 4 + i * rh, this.getWidth() - 8, rh);
      if (i === this.selected) { g.setColour(theme.selection.withAlpha(0.35)); theme.fillBox(g, row.toFloat(), 3); }
      g.setColour(e.colour); g.setFont(theme.mono(13));
      g.drawText(e.label, row.withTrimmedLeft(6), Justification.centredLeft);
      g.setColour(theme.textFaint); g.setFont(theme.font(11));
      g.drawText(e.group, row.withTrimmedRight(6), Justification.centredRight);
    });
  }
  mouseDown(e) { const i = Math.trunc((e.y - 4) / Suggestions.rowHeight()); if (i >= 0 && i < this.entries.length) this.onChoose?.(i); }
  preferredHeight() { return 8 + this.entries.length * Suggestions.rowHeight(); }
}

export class TreePanel extends Component {
  constructor(proc) {
    super('treePanel');
    this.proc = proc;
    this.tab = 0;
    this.onMutate = null;
    this.quickInsert = new TextEditor();
    this.thumbsButton = new TextButton('Waves');
    this.mutateButton = new TextButton('Mutate selection');
    this.treeTab = new TextButton('Tree');
    this.layersTab = new TextButton('Layers');
    this.viewport = new Viewport();
    this.layersViewport = new Viewport();
    this.tree = new TreeEditor(proc);
    this.layers = new LayersView(proc);

    this.treeTab.setTooltip('Formula tree');
    this.layersTab.setTooltip('Layers across the wavetable');
    for (const b of [this.treeTab, this.layersTab]) {
      b.setWantsKeyboardFocus(false);
      b.setConnectedEdges(b === this.treeTab ? 2 : 1);
      this.addAndMakeVisible(b);
    }
    this.treeTab.onClick = () => this.showTab(0);
    this.layersTab.onClick = () => { this.showTab(1); proc.showTip('layers'); };

    this.layersViewport.setViewedComponent(this.layers);
    this.layersViewport.setScrollBarsShown(true, false);
    this.layersViewport.setScrollBarThickness(8);
    this.addChildComponent(this.layersViewport);
    this.layers.onLayerCountChanged = (count) => this.layersTab.setButtonText(count > 0 ? 'Layers ' + count : 'Layers');
    this.tree.onShowLayers = () => this.showTab(1);
    this.tree.onAddLayerTo = (id) => { this.showTab(1); this.layers.addLayer(id); };

    this.suggestions = new Suggestions();
    this.addChildComponent(this.suggestions);
    this.suggestions.onChoose = (i) => { this.suggestions.selected = i; this.insertFromQuickBox(); };

    const qi = this.quickInsert;
    qi.setTextToShowWhenEmpty('Insert at selection  (_ = selection)', theme.textFaint);
    qi.setFont(theme.mono(13));
    qi.onTextChange = () => this.updateSuggestions();
    qi.onReturnKey = () => this.insertFromQuickBox();
    qi.onEscapeKey = () => { qi.clear(); this.suggestions.setVisible(false); this.tree.grabKeyboardFocus(); };
    qi.onFocusLost = () => setTimeout(() => { if (!qi.hasKeyboardFocus()) this.suggestions.setVisible(false); }, 150);
    qi.keyFilter = (key) => this.quickKey(key);
    qi.setTooltip('Function: wrap. Value: replace. _ = selection.');
    this.addAndMakeVisible(qi);

    // A lone word is completed by the suggestions above (choosing one wraps the selection); the autocomplete
    // takes over for anything longer, and shows a function's inputs inside its parentheses.
    this.quickAutocomplete = new FormulaAutocomplete(qi, proc);
    this.quickAutocomplete.setCompletesLoneWord(false);

    this.thumbsButton.setClickingTogglesState(true);
    this.thumbsButton.setTooltip('Node thumbnails');
    this.thumbsButton.onClick = () => this.tree.setShowThumbnails(this.thumbsButton.getToggleState());
    this.thumbsButton.setWantsKeyboardFocus(false);
    this.addAndMakeVisible(this.thumbsButton);

    this.mutateButton.setTooltip('Mutate selection (Ctrl+M)');
    this.mutateButton.setWantsKeyboardFocus(false);
    this.mutateButton.onClick = () => this.onMutate?.();
    this.addAndMakeVisible(this.mutateButton);

    this.viewport.setViewedComponent(this.tree);
    this.viewport.setScrollBarsShown(true, false);
    this.viewport.setScrollBarThickness(8);
    this.addAndMakeVisible(this.viewport);

    this.tree.onTypeToInsert = (ch) => {
      qi.caret = 1;
      qi.setText(ch, true);
      qi.grabKeyboardFocus();
      qi.setCaretPosition(ch.length);
    };
    this.tree.onMutate = () => this.onMutate?.();
    this.showTab(proc.uiCentreTab);
  }

  currentTab() { return this.tab; }
  layersView() { return this.layers; }

  showTab(newTab) {
    this.tab = newTab === 1 ? 1 : 0;
    this.proc.uiCentreTab = this.tab;
    this.viewport.setVisible(this.tab === 0);
    this.layersViewport.setVisible(this.tab === 1);
    this.thumbsButton.setVisible(this.tab === 0);
    this.treeTab.setColour(CI.TextButton.buttonColourId, this.tab === 0 ? theme.selection.withAlpha(0.55) : theme.panelRaised);
    this.layersTab.setColour(CI.TextButton.buttonColourId, this.tab === 1 ? theme.selection.withAlpha(0.55) : theme.panelRaised);
    this.resized();
    this.repaint();
  }

  lookAndFeelChanged() {
    this.quickInsert.setFont(theme.mono(13));
    this.resized();
    this.repaint();
  }

  paint(g) { theme.drawPanel(g, this.getLocalBounds()); }

  resized() {
    const area = this.getLocalBounds().reduced(8, 6);
    const header = area.removeFromTop(theme.scaledInt(26));
    let treeTabW = theme.scaledInt(56), layersTabW = theme.scaledInt(76);
    let mutateW = theme.scaledInt(124), thumbsW = theme.scaledInt(64);
    const fixedNeed = treeTabW + layersTabW + 8 + mutateW + 6 + (this.tab === 0 ? thumbsW + 8 : 0) + theme.scaledInt(90);
    if (fixedNeed > header.w && fixedNeed > 0) {
      const fit = header.w / fixedNeed;
      const sc = (v) => Math.max(1, Math.round(v * fit));
      treeTabW = sc(treeTabW); layersTabW = sc(layersTabW); mutateW = sc(mutateW); thumbsW = sc(thumbsW);
    }
    const tabs = header.removeFromLeft(treeTabW + layersTabW);
    this.treeTab.setBounds(tabs.removeFromLeft(treeTabW));
    this.layersTab.setBounds(tabs);
    header.removeFromLeft(8);
    this.mutateButton.setBounds(header.removeFromRight(mutateW));
    header.removeFromRight(6);
    if (this.tab === 0) { this.thumbsButton.setBounds(header.removeFromRight(thumbsW)); header.removeFromRight(8); }
    this.quickInsert.setBounds(header);
    area.removeFromTop(6);
    this.viewport.setBounds(area);
    this.layersViewport.setBounds(area);
    for (let pass = 0; pass < 2; ++pass) {
      this.tree.setAvailableSize(this.viewport.getMaximumVisibleWidth(), this.viewport.getMaximumVisibleHeight());
      this.viewport.updateVisibleArea();
      this.layers.setAvailableSize(this.layersViewport.getMaximumVisibleWidth(), this.layersViewport.getMaximumVisibleHeight());
      this.layersViewport.updateVisibleArea();
    }
    this.updateSuggestions();
  }

  updateSuggestions() {
    const qi = this.quickInsert;
    const text = qi.getText().trim().toLowerCase();
    if (!text || !qi.hasKeyboardFocus() || !isValidIdentifier(text)) { this.suggestions.setVisible(false); return; }
    const starts = [], contains = [];
    for (const e of buildPaletteEntries(this.proc.document())) {
      if (e.newParameter) continue;
      const label = e.label.toLowerCase();
      if (label.startsWith(text)) starts.push(e); else if (label.includes(text)) contains.push(e);
    }
    const list = starts.concat(contains).slice(0, 8);
    this.suggestions.entries = list;
    this.suggestions.selected = 0;
    if (!list.length) { this.suggestions.setVisible(false); return; }
    this.suggestions.setBounds(qi.getX(), qi.getBottom() + 2, qi.getWidth(), this.suggestions.preferredHeight());
    this.suggestions.setVisible(true);
    this.suggestions.toFront();
    this.suggestions.repaint();
  }

  insertFromQuickBox() {
    const qi = this.quickInsert;
    const text = qi.getText().trim();
    if (!text) return;
    if (this.suggestions.isVisible() && isValidIdentifier(text) && this.suggestions.selected < this.suggestions.entries.length) {
      this.proc.applyItem(0, this.suggestions.entries[this.suggestions.selected].item, false);
    } else {
      const parsed = parseFormula(text);
      if (!parsed.ok()) { this.proc.setStatus("Can't insert that: " + parsed.error); return; }
      this.proc.applyItem(0, InsertItem.fromSnippet(parsed.root), false);
    }
    qi.setText('', false);
    qi.stopEditing();
    this.suggestions.setVisible(false);
    this.tree.grabKeyboardFocus();
  }

  quickKey(key) {
    if (!this.suggestions.isVisible()) return false;
    if (key.isKeyCode(KeyPress.downKey) || key.isKeyCode(KeyPress.tabKey)) {
      this.suggestions.selected = Math.min(this.suggestions.selected + 1, this.suggestions.entries.length - 1);
      this.suggestions.repaint();
      return true;
    }
    if (key.isKeyCode(KeyPress.upKey)) {
      this.suggestions.selected = Math.max(this.suggestions.selected - 1, 0);
      this.suggestions.repaint();
      return true;
    }
    return false;
  }
}
