// Port of src/ui/LayersView.{h,cpp}: the formula's layer stack as lanes across the wavetable.
import * as theme from './theme.js';
import { Component, MouseCursor, KeyPress } from './juce/component.js';
import { Rectangle, Point } from './juce/geometry.js';
import { Path, PathStrokeType, Justification } from './juce/graphics.js';
import { TextButton, PopupMenu, PopupMenuOptions, Viewport, ColourIds as CI } from './juce/widgets.js';
import { Library, Category } from '../core/library.js';
import { parseFormula } from '../core/parser.js';
import { toText } from '../core/printer.js';
import { NodeKind, makeEmpty, makeVariable, cloneTree, containsId, firstEmpty, findSlot } from '../core/node.js';
import { InsertKind, EditResult } from '../core/edits.js';
import { compileProgram, runProgram, RegFrame, RegHarmonic } from '../core/compiler.js';
import {
  Curve, CurveShape, CurvePoint, kNumCurveShapes, curveShapeName, curveShapeDescription, curveValue, tidyCurve, CurvePreset,
  kNumCurvePresets, curvePresetName, curvePreset, invertCurve, mirrorCurve, paintCurve, curveFromSamples, smoothSamples, smoothCurve,
} from '../core/curve.js';
import {
  BlendMode, kNumBlendModes, blendFunction, blendModeName, blendModeDescription, blendModeOf, isLayer, isBlankLayer, strengthCurveNode,
  harmonicWave, describeLayerWave,
} from '../core/layers.js';
import { Mode } from '../core/types.js';
import { Ref } from '../core/util.js';
import { decodeItem, parseNodeDrag } from './palette.js';
import { TextPrompt } from './parampanel.js';

const kHeaderMin = 210, kHeaderMax = 300, kGap = 8;
const kAnyHarmonic = 5001;
const kMaxHarmonicInMenu = 32;
const kStartEverywhere = 9001, kStartAroundHere = 9002, kStartNowhere = 9003;

/** Sets where new layers' curves start from a menu result (kStartEverywhere...kStartNowhere). */
function setNewLayerStart(proc, menuResult) {
  proc.uiNewLayerStart = menuResult - kStartEverywhere;
  proc.saveUiSettings?.();
  proc.setStatus(menuResult === kStartEverywhere ? 'New layers: everywhere'
    : menuResult === kStartAroundHere ? 'New layers: around current frame' : 'New layers: nowhere');
}
const jlimit = (lo, hi, v) => Math.min(hi, Math.max(lo, v));
const roundToInt = (v) => Math.floor(v + 0.5);
const fixed2 = (v) => v.toFixed(2);

function shortText(n, max = 30) {
  let t = toText(n);
  if (t.length > max) t = t.substring(0, max - 3) + '...';
  return t;
}

function formula(text) {
  const r = parseFormula(text);
  return r.ok() ? r.root : makeEmpty();
}

function drawSmallButton(g, r, lit, litColour) {
  const box = r.toFloat().reduced(0.5);
  g.setColour(lit ? litColour.withAlpha(0.28) : theme.background.withAlpha(0.6));
  theme.fillBox(g, box, 3);
  g.setColour(lit ? litColour : theme.outline.brighter(0.2));
  theme.strokeBox(g, box, 3, 1);
}

function drawTriangle(g, r, up, c) {
  const b = r.toFloat().reduced(r.w * 0.3, r.h * 0.32);
  const p = new Path();
  if (up) p.addTriangle(b.x, b.getBottom(), b.getRight(), b.getBottom(), b.getCentreX(), b.y);
  else p.addTriangle(b.x, b.y, b.getRight(), b.y, b.getCentreX(), b.getBottom());
  g.setColour(c);
  g.fillPath(p);
}

function drawCross(g, r, c) {
  const b = r.toFloat().reduced(r.w * 0.32);
  g.setColour(c);
  g.drawLine(b.x, b.y, b.getRight(), b.getBottom(), 1.5);
  g.drawLine(b.getRight(), b.y, b.x, b.getBottom(), 1.5);
}

function drawExpandArrows(g, r, expanded, c) {
  const b = r.toFloat().reduced(r.w * 0.3, r.h * 0.2);
  const cx = b.getCentreX(), half = b.w / 2, mid = b.getCentreY();
  const p = new Path();
  if (expanded) {
    p.addTriangle(cx - half, b.y, cx + half, b.y, cx, mid - 1);
    p.addTriangle(cx - half, b.getBottom(), cx + half, b.getBottom(), cx, mid + 1);
  } else {
    p.addTriangle(cx - half, mid - 1.5, cx + half, mid - 1.5, cx, b.y);
    p.addTriangle(cx - half, mid + 1.5, cx + half, mid + 1.5, cx, b.getBottom());
  }
  g.setColour(c);
  g.fillPath(p);
}

function strokeDashed(g, path, dashes, thickness) {
  const ctx = g.ctx;
  ctx.save(); ctx.setLineDash(dashes); ctx.strokeStyle = g.fillStyle(); ctx.lineWidth = thickness;
  path.trace(ctx); ctx.stroke(); ctx.restore();
}

function smoothLevelName(level) { return ['Off', 'Low', 'Medium', 'High'][level] ?? 'Off'; }

const LaneKind = Object.freeze({ Base: 0, Layer: 1, LooseCurve: 2 });
const Drag = Object.freeze({ None: 0, Paint: 1, Line: 2, Point: 3, Erase: 4, Ruler: 5, Resize: 6 });
const DropKind = Object.freeze({ None: 0, InsertLayer: 1, SetWave: 2, WrapWave: 3, SetMode: 4, SetStrength: 5, ConvertToCurve: 6, ReplaceBase: 7, WrapBase: 8 });
// Generic: any other block, or a node dragged from the tree; it can be a layer's source.
const DragRole = Object.freeze({ None: 0, Wave: 1, Shaper: 2, SpectralAdd: 3, SpectralFilter: 4, LayerBlock: 5, Strength: 6, Curve: 7, Generic: 8 });

function newLane(o) {
  const e = () => new Rectangle();
  const l = {
    kind: LaneKind.Layer, nodeId: 0, curveId: 0, waveId: 0, mode: BlendMode.Add, muted: false, selected: false, blank: false, label: '', detail: '',
    curve: new Curve(), computed: [], bounds: e(), header: e(), area: e(), modeChip: e(), waveLabel: e(), detailArea: e(), muteButton: e(),
    upButton: e(), downButton: e(), removeButton: e(), actionButton: e(), expandButton: e(), resizeHandle: e(), ...o,
  };
  l.heightKey = () => (l.kind === LaneKind.Layer ? l.nodeId : (l.kind === LaneKind.LooseCurve ? l.curveId : 0));
  return l;
}

function newDropTarget() {
  return { kind: DropKind.None, nodeId: 0, mode: BlendMode.Add, highlight: new Rectangle(), isLine: false, hint: '', pos: new Point() };
}

function blendModeForName(name) {
  for (let i = 0; i < kNumBlendModes; ++i) if (name === blendFunction(i)) return i;
  return null;
}

function classifyDragItem(item, mode) {
  const lib = Library.instance();
  switch (item.kind) {
    case InsertKind.Function: {
      const f = lib.function(item.name);
      if (!f) return DragRole.None;
      switch (f.category) {
        case Category.Oscillator: return mode === Mode.Waveform ? DragRole.Wave : DragRole.None;
        case Category.Shaper: return mode === Mode.Waveform ? DragRole.Shaper : DragRole.None;
        case Category.Motion: return DragRole.Strength;
        case Category.Spectral:
          if (mode !== Mode.Spectral) return DragRole.None;
          return f.name === 'lowpass' || f.name === 'highpass' || f.name === 'hollow' ? DragRole.SpectralFilter : DragRole.SpectralAdd;
        case Category.Layer:
          if (f.name === 'layer_fm' && mode === Mode.Spectral) return DragRole.None;
          return blendModeForName(f.name) !== null ? DragRole.LayerBlock : DragRole.Generic;
        default: return DragRole.Generic;
      }
    }
    case InsertKind.Variable: {
      if (item.name === 'drawn' || item.name === 'rand') return DragRole.Wave;
      if (item.name === 'curve') return DragRole.Curve;
      if (item.name === 'frame') return DragRole.Strength;
      const v = lib.variable(item.name);
      if (v && v.live && item.name !== 'note') return DragRole.Strength;
      return item.name === 'note' ? DragRole.None : DragRole.Generic;
    }
    case InsertKind.Param: return DragRole.Strength;
    case InsertKind.Snippet:
      if (!item.snippet) return DragRole.None;
      return firstEmpty(item.snippet) ? DragRole.Shaper : DragRole.Wave;
    case InsertKind.Operator:
    case InsertKind.Number: return DragRole.Generic;
    default: return DragRole.None;
  }
}

function instantiateWithDry(item) {
  const ref = new Ref(item.instantiate());
  const hole = firstEmpty(ref.v);
  if (hole) { const slot = findSlot(ref, hole.id); if (slot) slot.v = makeVariable('dry'); }
  return ref.v;
}

function makeNewLayerForDrag(item, role, mode) {
  switch (role) {
    case DragRole.Shaper: return { mode: BlendMode.Blend, wave: instantiateWithDry(item), label: item.label() + ' (dry/wet)' };
    case DragRole.SpectralFilter: return { mode: BlendMode.Multiply, wave: item.instantiate(), label: item.label() };
    case DragRole.LayerBlock: return { mode: blendModeForName(item.name) ?? BlendMode.Add, wave: harmonicWave(2, mode), label: 'harmonic 2' };
    default: return { mode: BlendMode.Add, wave: item.instantiate(), label: item.label() };
  }
}

export class LayersView extends Component {
  static kPointReach = 9; static kEraserReach = 6;
  static kRulerHeight = 30; static kBaseHeight = 34; static kLaneHeight = 50; static kTallLaneHeight = 160; static kMaxLaneHeight = 480;
  static rulerHeight() { return theme.scaledInt(LayersView.kRulerHeight); }
  static baseHeight() { return theme.scaledInt(LayersView.kBaseHeight); }
  static defaultLaneHeight() { return Math.max(LayersView.kLaneHeight, theme.scaledInt(LayersView.kLaneHeight)); }
  static clipboard = null;

  static parseHarmonicList(text) {
    const out = [];
    const add = (h) => { if (h >= 1 && h <= 512 && out.length < 24) out.push(h); };
    for (let token of String(text).split(/[ ,;]+/)) {
      token = token.trim();
      if (!token) continue;
      const dash = token.indexOf('-');
      if (dash > 0) {
        const a = parseInt(token.substring(0, dash), 10) || 0, b = parseInt(token.substring(dash + 1), 10) || 0;
        if (a >= 1 && b >= a) for (let h = a; h <= Math.min(b, 512) && out.length < 24; ++h) add(h);
        continue;
      }
      if (/^[0-9]+$/.test(token)) add(parseInt(token, 10));
    }
    return out;
  }

  static colourFor(m) {
    switch (m) {
      case BlendMode.Add: return theme.accent;
      case BlendMode.Subtract: return theme.danger;
      case BlendMode.Blend: return theme.accentBlue;
      case BlendMode.Multiply: return theme.forCategory(Category.Combiner);
      case BlendMode.FM: return theme.forCategory(Category.Phase);
    }
    return theme.accent;
  }

  constructor(proc) {
    super('layersView');
    this.proc = proc;
    this.lanes = [];
    this.addButton = new TextButton('+ Layer');
    this.snapButton = new TextButton('Snap');
    this.smoothButton = new TextButton('Smooth');
    this.shownSnapState = -1; this.shownSmoothLevel = -1;
    this.rulerArea = new Rectangle(); this.rulerHeader = new Rectangle();
    this.availableWidth = 600; this.minimumHeight = 200;
    this.lastLayerCount = -1;
    this.shownFrame = -1;
    this.drag = Drag.None; this.dragCurveId = 0; this.dragPoint = -1; this.strokeStart = new Curve();
    this.cells = []; this.cellMin = 0; this.cellMax = 0; this.lastCell = -1; this.lastValue = 0;
    this.lineStart = new Point(); this.strokeMoved = false; this.strokeSnapped = false;
    this.gridValues = []; this.gridMin = 0; this.gridMax = 0; this.lastGrid = -1;
    this.eraseFrom = 0; this.eraseTo = 0; this.eraseAt = 0;
    this.resizeKey = 0; this.resizeStartHeight = 0;
    this.hoverCurveId = 0; this.hoverPoint = -1; this.hoverResizeKey = 0; this.hoverErase = false; this.hoverFrame = 0;
    this.hoverSourceId = 0; // the layer whose source button is under the mouse
    this.lastMousePos = new Point(-1, -1); this.deletedPointHere = false;
    this.dropTarget = newDropTarget();
    this.onLayerCountChanged = null;

    this.addButton.setTooltip('Add blank layer. Right-click: new layer start');
    this.addButton.setWantsKeyboardFocus(false);
    this.addButton.allowsRightClick = true; // right-click opens a menu
    this.addButton.onClick = (mods) => {
      if (mods?.isPopupMenu()) this.showNewLayerStartMenu();
      else this.addLayer();
    };
    this.addAndMakeVisible(this.addButton);
    this.snapButton.setWantsKeyboardFocus(false);
    this.snapButton.onClick = () => this.showSnapMenu();
    this.addAndMakeVisible(this.snapButton);
    this.updateSnapButton();
    this.smoothButton.setWantsKeyboardFocus(false);
    this.smoothButton.onClick = () => this.showSmoothMenu();
    this.addAndMakeVisible(this.smoothButton);
    this.updateSmoothButton();
    this.setWantsKeyboardFocus(true);

    this.listener = { documentChanged: () => this.rebuild() };
    proc.addListener(this.listener);
    this.timer = setInterval(() => this.timerCallback(), 1000 / 30);
    this.rebuild();
  }

  dispose() { clearInterval(this.timer); this.proc.removeListener(this.listener); }

  setAvailableSize(width, minHeight) {
    this.availableWidth = width;
    this.minimumHeight = minHeight;
    this.setSize(width, Math.max(minHeight, this.contentHeight()));
  }

  lookAndFeelChanged() {
    this.setSize(this.availableWidth, Math.max(this.minimumHeight, this.contentHeight()));
    this.layoutLanes();
    this.repaint();
  }

  contentHeight() {
    let h = 8 + LayersView.rulerHeight() + 6;
    for (const l of this.lanes) h += this.laneHeight(l) + 4;
    return h + (this.lanes.some((l) => l.kind === LaneKind.Layer) ? 16 : 150);
  }

  timerCallback() {
    if (!this.isShowing()) return;
    const p = this.proc;
    const snapState = (p.uiCurveSnap ? 1 : 0) + p.uiCurveGridColumns * 2 + p.uiCurveGridRows * 1000;
    if (snapState !== this.shownSnapState) { this.shownSnapState = snapState; this.updateSnapButton(); }
    if (p.uiCurveSmooth !== this.shownSmoothLevel) { this.shownSmoothLevel = p.uiCurveSmooth; this.updateSmoothButton(); }
    const f = p.displayFramePosition();
    if (Math.abs(f - this.shownFrame) > 0.0005) { this.shownFrame = f; this.repaint(); }
  }

  sampleStrength(strength) {
    const prog = compileProgram(strength, this.proc.effectiveParameterValues());
    const regs = new Float64Array(prog.numRegisters);
    const out = [];
    for (let i = 0; i < 64; ++i) {
      regs.fill(0);
      regs[RegFrame] = i / 63;
      regs[RegHarmonic] = 1;
      runProgram(prog, regs, 1);
      const v = regs[prog.outRegister];
      out.push(Number.isFinite(v) ? Math.fround(jlimit(0, 1, v)) : 0);
    }
    return out;
  }

  rebuild() {
    this.lanes = [];
    const doc = this.proc.document();
    const root = this.proc.selectedTreeRoot();
    if (root) {
      const stack = this.proc.currentLayerStack();
      const selected = doc.state.selectedId;
      const mode = doc.state.mode;
      const lib = Library.instance();
      {
        const base = newLane({ kind: LaneKind.Base, nodeId: stack.baseId });
        const n = doc.findAnywhere(stack.baseId);
        if (n) { base.label = n.kind === NodeKind.Empty ? 'silence' : shortText(n, 40); base.selected = containsId(n, selected); }
        this.lanes.push(base);
      }
      for (const id of stack.layerIds) {
        const n = doc.findAnywhere(id);
        if (!n) continue;
        const l = newLane({ kind: LaneKind.Layer, nodeId: id, mode: blendModeOf(n) ?? BlendMode.Add, muted: n.bypassed });
        const wave = n.children.length > 1 ? n.children[1] : null;
        l.waveId = wave ? wave.id : 0;
        l.blank = isBlankLayer(n);
        l.label = l.blank ? 'Choose source' : describeLayerWave(wave, mode);
        const c = strengthCurveNode(n);
        if (c) { l.curveId = c.id; l.curve = c.curve.clone(); }
        else if (n.children.length > 2 && n.children[2]) {
          const strength = n.children[2];
          l.computed = this.sampleStrength(strength);
          l.detail = 'strength: ' + (strength.kind === NodeKind.Empty ? '1 (empty)' : shortText(strength, 24));
        }
        const base = n.children.length ? n.children[0] : null;
        l.selected = containsId(n, selected) && !(base && containsId(base, selected));
        this.lanes.push(l);
      }
      const sel = doc.selectedNode();
      if (sel && sel.isCurve() && !this.lanes.some((l) => l.curveId === sel.id)) {
        const c = newLane({ kind: LaneKind.LooseCurve, nodeId: sel.id, curveId: sel.id, curve: sel.curve.clone(), selected: true, label: 'curve' });
        const pi = doc.parentInfoAnywhere(sel.id);
        if (pi) {
          const spec = lib.argSpecFor(pi.parent, pi.index);
          c.detail = 'drives ' + lib.displayName(pi.parent) + (spec ? ' > ' + spec.name : '');
        } else c.detail = 'the whole formula';
        this.lanes[0].selected = false;
        this.lanes.push(c);
      }
      const count = stack.layerIds.length;
      if (count !== this.lastLayerCount) { this.lastLayerCount = count; this.onLayerCountChanged?.(count); }
    }
    const wanted = Math.max(this.minimumHeight, this.contentHeight());
    if (this.getHeight() !== wanted) this.setSize(this.availableWidth, wanted);
    else this.layoutLanes();
    this.repaint();
  }

  resized() { this.layoutLanes(); }

  layerCurveArea(layerIndex) {
    let i = 0;
    for (const l of this.lanes) if (l.kind === LaneKind.Layer && i++ === layerIndex) return l.area;
    return new Rectangle();
  }
  baseLaneBounds() { const l = this.lanes.find((x) => x.kind === LaneKind.Base); return l ? l.bounds : new Rectangle(); }
  layerHeaderBounds(layerIndex) {
    let i = 0;
    for (const l of this.lanes) if (l.kind === LaneKind.Layer && i++ === layerIndex) return l.header;
    return new Rectangle();
  }
  layerSourceBounds(layerIndex) {
    let i = 0;
    for (const l of this.lanes) if (l.kind === LaneKind.Layer && i++ === layerIndex) return l.waveLabel;
    return new Rectangle();
  }

  laneHeight(l) {
    if (l.kind === LaneKind.Base) return LayersView.baseHeight();
    const defH = LayersView.defaultLaneHeight();
    const h = this.proc.uiLaneHeights.get(l.heightKey());
    return h !== undefined ? jlimit(defH, LayersView.kMaxLaneHeight, h) : defH;
  }

  setLaneHeight(key, height) {
    if (key === 0) return;
    const defH = LayersView.defaultLaneHeight();
    height = jlimit(defH, LayersView.kMaxLaneHeight, height);
    if (height === defH) this.proc.uiLaneHeights.delete(key);
    else this.proc.uiLaneHeights.set(key, height);
    const wanted = Math.max(this.minimumHeight, this.contentHeight());
    if (this.getHeight() !== wanted) this.setSize(this.availableWidth, wanted);
    else this.layoutLanes();
    this.repaint();
  }

  layoutLanes() {
    const hasLayers = this.lanes.some((l) => l.kind === LaneKind.Layer);
    const area = this.getLocalBounds().reduced(6, 4);
    const headerMin = Math.min(Math.trunc(area.w * 45 / 100), theme.scaledInt(kHeaderMin));
    const headerMax = Math.max(headerMin, Math.min(Math.trunc(area.w * 48 / 100), theme.scaledInt(kHeaderMax)));
    const headerW = jlimit(headerMin, headerMax, Math.trunc(area.w * 32 / 100));
    const top = area.removeFromTop(LayersView.rulerHeight());
    this.rulerHeader = top.removeFromLeft(headerW);
    const buttons = this.rulerHeader.reduced(0, 2);
    const buttonW = Math.trunc((buttons.w - 2 * 6) / 3);
    this.addButton.setBounds(buttons.removeFromLeft(Math.min(theme.scaledInt(88), buttonW)));
    buttons.removeFromLeft(6);
    this.snapButton.setBounds(buttons.removeFromLeft(Math.min(theme.scaledInt(88), buttonW)));
    buttons.removeFromLeft(6);
    this.smoothButton.setBounds(buttons.removeFromLeft(Math.min(theme.scaledInt(96), buttonW)));
    top.removeFromLeft(kGap);
    this.rulerArea = top;
    area.removeFromTop(6);

    const defH = LayersView.defaultLaneHeight();
    for (const l of this.lanes) {
      const h = this.laneHeight(l);
      l.bounds = area.removeFromTop(h);
      area.removeFromTop(4);
      l.header = l.bounds.withWidth(headerW);
      l.area = l.bounds.withTrimmedLeft(headerW + kGap).reduced(0, 3);
      l.resizeHandle = l.kind === LaneKind.Base ? new Rectangle() : l.bounds.withTop(l.bounds.getBottom() - 4).withHeight(8);
      const row = l.header.withHeight(l.kind === LaneKind.Base ? h : defH).reduced(8, 4).withTrimmedLeft(4);
      const firstRow = l.kind === LaneKind.Base ? row.reduced(0, 2) : row.removeFromTop(Math.trunc(row.h / 2) + 1);
      const secondRow = row;
      l.modeChip = firstRow.removeFromLeft(theme.scaledInt(l.kind === LaneKind.Layer ? 74 : 52)).reduced(0, 1);
      firstRow.removeFromLeft(6);
      l.waveLabel = l.kind === LaneKind.Layer ? firstRow.reduced(0, 1) : firstRow; // a layer's is a button
      l.muteButton = new Rectangle(); l.upButton = new Rectangle(); l.downButton = new Rectangle(); l.removeButton = new Rectangle(); l.expandButton = new Rectangle();
      if (l.kind !== LaneKind.Base) {
        const b = Math.min(theme.scaledInt(18), secondRow.h);
        if (l.kind === LaneKind.Layer) {
          l.removeButton = secondRow.removeFromRight(b).withSizeKeepingCentre(b, b);
          secondRow.removeFromRight(4);
          l.downButton = secondRow.removeFromRight(b).withSizeKeepingCentre(b, b);
          secondRow.removeFromRight(2);
          l.upButton = secondRow.removeFromRight(b).withSizeKeepingCentre(b, b);
          secondRow.removeFromRight(4);
          l.muteButton = secondRow.removeFromRight(b).withSizeKeepingCentre(b, b);
          secondRow.removeFromRight(4);
        }
        l.expandButton = secondRow.removeFromRight(b).withSizeKeepingCentre(b, b);
        secondRow.removeFromRight(6);
      }
      l.detailArea = l.kind === LaneKind.Base ? new Rectangle() : secondRow;
      l.actionButton = new Rectangle();
      if (l.kind === LaneKind.Base && hasLayers) {
        const w = Math.min(theme.scaledInt(170), l.area.w);
        const ah = Math.min(l.area.h, theme.scaledInt(24));
        l.actionButton = l.area.withSizeKeepingCentre(w, ah).withX(l.area.getRight() - w);
      }
    }
  }

  frameToX(area, frame) { return area.x + frame * Math.max(1, area.w - 1); }
  xToFrame(lane, x) { return jlimit(0, 1, (x - lane.area.x) / Math.max(1, lane.area.w - 1)); }
  yToValue(lane, y) {
    const top = lane.area.y + 3, bottom = lane.area.getBottom() - 3;
    const v = jlimit(0, 1, (bottom - y) / Math.max(1, bottom - top));
    return v < 0.03 ? 0 : (v > 0.97 ? 1 : v);
  }
  laneAt(p) { return this.lanes.find((l) => l.bounds.contains(p)) || null; }
  resizeHandleAt(p) { return this.lanes.find((l) => l.heightKey() !== 0 && l.resizeHandle.contains(p)) || null; }

  snapActive(mods) { return this.proc.uiCurveSnap !== mods.isAltDown(); }
  snapFrame(frame) { const columns = Math.max(1, this.proc.uiCurveGridColumns); return jlimit(0, 1, Math.round(frame * columns) / columns); }
  snapValue(value) { const rows = Math.max(1, this.proc.uiCurveGridRows); return jlimit(0, 1, Math.round(value * rows) / rows); }

  updateSnapButton() {
    const p = this.proc, on = p.uiCurveSnap;
    this.snapButton.setButtonText(on ? 'Snap ' + p.uiCurveGridColumns + 'x' + p.uiCurveGridRows : 'Snap off');
    this.snapButton.setColour(CI.TextButton.buttonColourId, on ? theme.accent.withAlpha(0.25) : theme.panelRaised);
    this.snapButton.setTooltip('Grid snap (Alt inverts while drawing)');
    this.repaint();
  }

  showSnapMenu() {
    const kToggle = 1, kColumns = 100, kRows = 200;
    const p = this.proc;
    const columns = p.uiCurveGridColumns, rows = p.uiCurveGridRows, on = p.uiCurveSnap;
    const m = new PopupMenu();
    m.addItem(kToggle, 'Snap to grid', true, on);
    m.addSectionHeader('Columns');
    for (const c of [4, 8, 16, 32]) m.addItem(kColumns + c, c + ' columns', true, on && c === columns);
    m.addSectionHeader('Value steps');
    for (const r of [2, 4, 5, 8, 10]) m.addItem(kRows + r, r + ' steps  (' + Math.trunc(100 / r) + '%)', true, on && r === rows);
    m.showMenuAsync(new PopupMenuOptions().withTargetComponent(this.snapButton), (r) => {
      if (r === 0) return;
      if (r === kToggle) p.uiCurveSnap = !p.uiCurveSnap;
      else if (r > kRows) { p.uiCurveGridRows = r - kRows; p.uiCurveSnap = true; }
      else if (r > kColumns) { p.uiCurveGridColumns = r - kColumns; p.uiCurveSnap = true; }
      p.setStatus(p.uiCurveSnap ? 'Snap ' + p.uiCurveGridColumns + 'x' + p.uiCurveGridRows : 'Snap off');
      p.saveUiSettings?.();
      this.updateSnapButton();
      this.repaint();
    });
  }

  static smoothAmount(level) { return [0, 0.008, 0.02, 0.045][level] ?? 0; }

  updateSmoothButton() {
    const level = this.proc.uiCurveSmooth;
    this.smoothButton.setButtonText('Smooth ' + ['off', 'low', 'med', 'high'][jlimit(0, 3, level)]);
    this.smoothButton.setColour(CI.TextButton.buttonColourId, level > 0 ? theme.accent.withAlpha(0.25) : theme.panelRaised);
    this.smoothButton.setTooltip('Stroke smoothing');
    this.repaint();
  }

  showSmoothMenu() {
    const level = this.proc.uiCurveSmooth;
    const m = new PopupMenu();
    m.addSectionHeader('Stroke smoothing');
    for (let i = 0; i <= 3; ++i) m.addItem(i + 1, smoothLevelName(i), true, i === level);
    m.showMenuAsync(new PopupMenuOptions().withTargetComponent(this.smoothButton), (r) => {
      if (r === 0) return;
      this.proc.uiCurveSmooth = r - 1;
      this.proc.setStatus('Smooth ' + smoothLevelName(r - 1).toLowerCase());
      this.proc.saveUiSettings?.();
      this.updateSmoothButton();
    });
  }

  pointAt(lane, p) {
    if (lane.curveId === 0) return -1;
    const top = lane.area.y + 3, bottom = lane.area.getBottom() - 3;
    let best = -1, bestDistance = LayersView.kPointReach;
    lane.curve.points.forEach((q, i) => {
      const d = Math.hypot(this.frameToX(lane.area, q.x) - p.x, bottom - q.y * (bottom - top) - p.y);
      if (d < bestDistance) { bestDistance = d; best = i; }
    });
    return best;
  }

  // ---- painting ----
  paint(g) {
    g.fillAll(theme.background);
    this.paintRuler(g);
    let hasLayers = false;
    for (const l of this.lanes) {
      if (l.kind === LaneKind.Base) this.paintBase(g, l); else this.paintLane(g, l);
      hasLayers = hasLayers || l.kind === LaneKind.Layer;
    }
    if (!hasLayers && this.lanes.length) {
      const hint = this.getLocalBounds().reduced(10, 0).withTop(this.lanes[this.lanes.length - 1].bounds.getBottom() + 10).withHeight(130);
      this.paintEmptyHint(g, hint);
    }
    this.paintDropOverlay(g);
  }

  paintRuler(g) {
    const ra = this.rulerArea, r = ra.toFloat();
    g.setColour(theme.panel);
    theme.fillBox(g, r, 4);
    const markerX = this.frameToX(ra, this.proc.displayFramePosition());
    g.setFont(theme.font(10.5));
    for (let i = 0; i <= 4; ++i) {
      const f = i / 4;
      const x = this.frameToX(ra, f);
      const underMarker = i > 0 && i < 4 && Math.abs(x - markerX) < 48;
      g.setColour(theme.outline.brighter(0.25));
      g.drawVerticalLine(Math.trunc(x), r.getBottom() - 7, r.getBottom());
      if (underMarker) continue;
      g.setColour(theme.textFaint);
      const label = i === 0 ? 'first frame' : (i === 4 ? 'last frame' : fixed2(f));
      const w = theme.scaledInt(i === 0 || i === 4 ? 70 : 34);
      const just = i === 0 ? Justification.centredLeft : (i === 4 ? Justification.centredRight : Justification.centred);
      const left = i === 0 ? x + 3 : (i === 4 ? x - w - 3 : x - w / 2);
      g.drawText(label, new Rectangle(left, r.y + 2, w, r.h - 9), just, false);
    }
    const f = this.proc.displayFramePosition();
    const x = this.frameToX(ra, f);
    const marker = new Path();
    marker.addTriangle(x - 5, r.y + 1, x + 5, r.y + 1, x, r.y + 8);
    g.setColour(theme.accent);
    g.fillPath(marker);
    g.drawVerticalLine(Math.trunc(x), r.y + 6, r.getBottom());
    g.setFont(theme.font(11, true));
    const lw = theme.scaled(70);
    const lx = jlimit(r.x + 2, r.getRight() - lw - 2, x + 6);
    g.drawText('frame ' + fixed2(f), new Rectangle(lx, r.y + 1, lw, theme.scaled(12)), Justification.centredLeft, false);
  }

  paintBase(g, l) {
    const b = l.bounds.toFloat();
    g.setColour(l.selected ? theme.panelRaised.brighter(0.1) : theme.panelRaised);
    theme.fillBox(g, b, 5);
    if (l.selected) { g.setColour(theme.selection); theme.strokeBox(g, b.reduced(0.5), 5, 1.5); }
    g.setColour(theme.textDim.withAlpha(0.18));
    theme.fillBox(g, l.modeChip.toFloat(), 4);
    g.setColour(theme.textDim);
    g.setFont(theme.font(11, true));
    g.drawText('BASE', l.modeChip, Justification.centred, false);
    g.setFont(theme.mono(12.5));
    g.setColour(theme.text);
    g.drawText(l.label, l.waveLabel, Justification.centredLeft, true);
    const a = l.area;
    g.setColour(theme.textFaint);
    g.setFont(theme.font(11.5));
    const hasLayers = !l.actionButton.isEmpty();
    g.drawText(hasLayers ? 'base, under all layers' : 'full wavetable',
      a.withTrimmedRight(l.actionButton.isEmpty() ? 0 : l.actionButton.w + 8), Justification.centredLeft, true);
    if (!l.actionButton.isEmpty()) {
      drawSmallButton(g, l.actionButton, false, theme.accent);
      g.setColour(theme.textDim);
      g.setFont(theme.font(11.5));
      g.drawText('Make layer', l.actionButton, Justification.centred, false);
    }
  }

  paintLane(g, l) {
    const loose = l.kind === LaneKind.LooseCurve;
    const colour = loose ? theme.forCategory(Category.Layer) : LayersView.colourFor(l.mode);
    const alpha = l.muted ? 0.45 : 1;
    const b = l.bounds.toFloat();
    g.setColour(l.selected ? theme.panelRaised.brighter(0.1) : theme.panelRaised);
    theme.fillBox(g, b, 5);
    g.setColour(colour.withAlpha(0.9 * alpha));
    theme.fillBox(g, b.withWidth(3), 1.5);
    if (l.selected) { g.setColour(theme.selection); theme.strokeBox(g, b.reduced(0.5), 5, 1.5); }
    {
      const chip = l.modeChip.toFloat();
      g.setColour(colour.withAlpha(0.2 * alpha));
      theme.fillBox(g, chip, 4);
      g.setColour(colour.withAlpha(0.7 * alpha));
      theme.strokeBox(g, chip.reduced(0.5), 4, 1);
      g.setColour(colour.brighter(0.3).withAlpha(alpha));
      g.setFont(theme.font(12, true));
      if (loose) g.drawText('CURVE', l.modeChip, Justification.centred, false);
      else {
        g.drawText(blendModeName(l.mode), l.modeChip.withTrimmedRight(12), Justification.centred, false);
        drawTriangle(g, l.modeChip.withTrimmedLeft(l.modeChip.w - 16).withTrimmedRight(4), false, colour.withAlpha(0.8 * alpha));
      }
    }
    // What it plays: a button (a dropdown) for a layer, asking for a source while it is blank.
    if (loose) {
      g.setFont(theme.font(13.5, true));
      g.setColour(theme.text);
      g.drawText(l.label, l.waveLabel, Justification.centredLeft, true);
    } else {
      const chip = l.waveLabel.toFloat();
      const hot = this.hoverSourceId === l.nodeId;
      const ink = l.blank ? theme.accent : (l.muted ? theme.textFaint : theme.text);
      g.setColour(l.blank ? theme.accent.withAlpha(hot ? 0.3 : 0.16) : theme.textDim.withAlpha(hot ? 0.18 : 0.07));
      theme.fillBox(g, chip, 4);
      if (l.blank) {
        g.setColour(theme.accent);
        strokeDashed(g, theme.boxPath(chip.reduced(0.6), 4), [4, 3], 1.2);
      } else {
        g.setColour(hot ? theme.textDim : theme.outline.brighter(0.2));
        theme.strokeBox(g, chip.reduced(0.5), 4, 1);
      }
      g.setFont(theme.font(13.5, true));
      g.setColour(ink);
      g.drawText(l.label, l.waveLabel.withTrimmedLeft(6).withTrimmedRight(16), Justification.centredLeft, true);
      drawTriangle(g, l.waveLabel.withTrimmedLeft(l.waveLabel.w - 16).withTrimmedRight(4), false, l.blank ? theme.accent : theme.textDim);
    }
    if (!loose) {
      drawSmallButton(g, l.muteButton, l.muted, theme.warning);
      g.setColour(l.muted ? theme.warning : theme.textDim);
      g.setFont(theme.font(10, true));
      g.drawText('M', l.muteButton, Justification.centred, false);
      drawSmallButton(g, l.upButton, false, theme.accent);
      drawTriangle(g, l.upButton, true, theme.textDim);
      drawSmallButton(g, l.downButton, false, theme.accent);
      drawTriangle(g, l.downButton, false, theme.textDim);
      drawSmallButton(g, l.removeButton, false, theme.danger);
      drawCross(g, l.removeButton, theme.textDim);
    }
    const tall = l.bounds.h > LayersView.kLaneHeight;
    if (!l.expandButton.isEmpty()) {
      drawSmallButton(g, l.expandButton, tall, theme.accentBlue);
      drawExpandArrows(g, l.expandButton, tall, tall ? theme.accentBlue : theme.textDim);
    }
    if (tall) {
      const top = l.area.y + 3, bottom = l.area.getBottom() - 3;
      const column = l.header.withTrimmedRight(6).withTrimmedLeft(l.header.w - 40);
      g.setFont(theme.font(10));
      g.setColour(theme.textFaint);
      const steps = l.bounds.h >= 120 ? 4 : 2;
      for (let i = 0; i <= steps; ++i) {
        const v = i / steps;
        const y = bottom - v * (bottom - top);
        if (y < l.bounds.y + LayersView.kLaneHeight - 4) continue;
        g.drawText(roundToInt(v * 100) + '%', new Rectangle(column.x, y - 6, column.w, 12), Justification.centredRight, false);
      }
    }
    if (l.heightKey() !== 0 && l.heightKey() === this.hoverResizeKey) {
      g.setColour(theme.accentBlue.withAlpha(0.8));
      theme.fillBox(g, l.area.toFloat().withY(l.bounds.getBottom() - 2).withHeight(3), 1.5);
    }
    g.setFont(theme.font(11.5));
    g.setColour(theme.textFaint);
    let detail = l.detail;
    if (l.blank) detail = 'or drop a node';
    else if (l.curveId !== 0) {
      const percent = roundToInt(100 * curveValue(l.curve, this.proc.displayFramePosition()));
      detail = (detail ? detail + '   ' : '') + 'here: ' + percent + '%' + (l.muted ? '   (muted)' : '');
    }
    g.drawText(detail, l.detailArea, Justification.centredLeft, true);
    this.paintCurveArea(g, l, colour.withAlpha(alpha));

    // A blank layer's whole lane takes a dropped source.
    if (l.blank && this.dropTarget.kind === DropKind.None) {
      const font = theme.font(12, true);
      const text = 'Drop source here';
      const w = Math.min(l.area.w - 8, Math.ceil(font.getStringWidthFloat(text)) + 20);
      const pill = l.area.withSizeKeepingCentre(w, Math.min(l.area.h - 6, 22)).toFloat();
      g.setColour(theme.panelRaised.withAlpha(0.9));
      theme.fillBox(g, pill, 4);
      g.setColour(theme.accent.withAlpha(0.8));
      strokeDashed(g, theme.boxPath(pill.reduced(0.5), 4), [4, 3], 1);
      g.setFont(font);
      g.drawText(text, pill, Justification.centred, true);
    }
  }

  paintCurveArea(g, l, colour) {
    const a = l.area.toFloat();
    g.setColour(theme.background);
    theme.fillBox(g, a, 4);
    const top = a.y + 3, bottom = a.getBottom() - 3;
    const yFor = (v) => bottom - v * (bottom - top);
    const p = this.proc;
    if (p.uiCurveSnap) {
      const columns = Math.max(1, p.uiCurveGridColumns), rows = Math.max(1, p.uiCurveGridRows);
      for (let i = 1; i < columns; ++i) {
        const quarter = (i * 4) % columns === 0;
        g.setColour(theme.outline.brighter(0.6).withAlpha(quarter ? 0.9 : 0.55));
        g.drawVerticalLine(Math.trunc(this.frameToX(l.area, i / columns)), top, bottom);
      }
      g.setColour(theme.outline.brighter(0.6).withAlpha(0.5));
      for (let j = 1; j < rows; ++j) g.drawHorizontalLine(Math.trunc(yFor(j / rows)), a.x, a.getRight());
    } else {
      g.setColour(theme.outline.withAlpha(0.5));
      for (let i = 1; i < 4; ++i) g.drawVerticalLine(Math.trunc(this.frameToX(l.area, i / 4)), top, bottom);
      g.setColour(theme.outline.withAlpha(0.3));
      g.drawHorizontalLine(Math.trunc(yFor(0.5)), a.x, a.getRight());
    }
    const editing = this.drag !== Drag.None && this.drag !== Drag.Ruler && this.dragCurveId === l.curveId && l.curveId !== 0;
    if (l.curveId !== 0) {
      const line = new Path(), fill = new Path();
      const w = l.area.w;
      for (let px = 0; px <= w; px += 2) {
        const x = a.x + Math.min(px, w - 1);
        const v = curveValue(l.curve, Math.min(px, w - 1) / Math.max(1, w - 1));
        if (px === 0) { line.startNewSubPath(x, yFor(v)); fill.startNewSubPath(x, bottom); }
        else line.lineTo(x, yFor(v));
        fill.lineTo(x, yFor(v));
      }
      fill.lineTo(a.getRight() - 1, bottom);
      fill.closeSubPath();
      g.setColour(colour.withAlpha(colour.getFloatAlpha() * 0.22));
      g.fillPath(fill);
      g.setColour(colour);
      g.strokePath(line, new PathStrokeType(editing ? 2.2 : 1.8, PathStrokeType.curved, PathStrokeType.rounded));
      const erasing = this.drag === Drag.Erase && this.dragCurveId === l.curveId;
      if (erasing || (this.hoverErase && this.hoverCurveId === l.curveId && this.drag === Drag.None)) {
        const from = erasing ? Math.min(this.eraseFrom, this.eraseTo) : this.hoverFrame;
        const to = erasing ? Math.max(this.eraseFrom, this.eraseTo) : this.hoverFrame;
        const x0 = this.frameToX(l.area, from) - LayersView.kEraserReach, x1 = this.frameToX(l.area, to) + LayersView.kEraserReach;
        g.setColour(theme.danger.withAlpha(0.14));
        g.fillRect(new Rectangle(x0, top, x1 - x0, bottom - top).getIntersection(a));
      }
      l.curve.points.forEach((q, i) => {
        const doomed = this.underEraser(l, q);
        const hot = l.curveId === this.hoverCurveId && i === this.hoverPoint;
        const rad = hot || doomed ? 4.5 : 3;
        const cx = this.frameToX(l.area, q.x), cy = yFor(q.y);
        g.setColour(doomed ? theme.danger : (hot ? theme.text : colour.brighter(0.4)));
        g.fillEllipse(cx - rad, cy - rad, rad * 2, rad * 2);
      });
    } else if (l.computed.length) {
      const line = new Path();
      l.computed.forEach((v, i) => {
        const x = this.frameToX(l.area, i / (l.computed.length - 1));
        if (i === 0) line.startNewSubPath(x, yFor(v)); else line.lineTo(x, yFor(v));
      });
      g.setColour(colour.withAlpha(0.7));
      strokeDashed(g, line, [5, 4], 1.5);
      g.setColour(theme.textDim);
      g.setFont(theme.font(11.5));
      g.drawText('formula - click to convert to curve', l.area.reduced(6, 2), Justification.centredRight, true);
    }
    const fx = this.frameToX(l.area, p.displayFramePosition());
    g.setColour(theme.accent.withAlpha(0.55));
    g.drawVerticalLine(Math.trunc(fx), a.y, a.getBottom());
  }

  paintEmptyHint(g, area) {
    const r = area.toFloat();
    g.setColour(theme.outline.brighter(0.3));
    strokeDashed(g, theme.boxPath(r, 6), [5, 4], 1);
    g.setColour(theme.textDim);
    g.setFont(theme.font(13.5, true));
    const text = area.reduced(16, 12);
    g.drawText('No layers', text.removeFromTop(22), Justification.centredLeft, false);
  }

  // ---- mouse ----
  mouseMove(e) {
    const p = e.getPosition();
    if (!p.equals(this.lastMousePos)) { this.lastMousePos = p; this.deletedPointHere = false; }
    const l = this.laneAt(p);
    let newHoverCurve = 0, newHoverResize = 0, newHoverSource = 0, newHoverPoint = -1, newHoverErase = false, newHoverFrame = this.hoverFrame;
    let tip = '';
    let cursor = MouseCursor.NormalCursor;
    const r = this.resizeHandleAt(p);
    const H = MouseCursor.PointingHandCursor;
    if (r) { newHoverResize = r.heightKey(); cursor = MouseCursor.UpDownResizeCursor; tip = 'Drag to resize. Double-click to reset.'; }
    else if (this.rulerArea.contains(p)) { tip = 'Frame position'; cursor = H; }
    else if (l) {
      if (l.area.contains(p) && l.curveId !== 0) {
        newHoverCurve = l.curveId;
        newHoverErase = e.mods.isCommandDown() && !e.mods.isShiftDown();
        newHoverPoint = newHoverErase ? -1 : this.pointAt(l, p);
        newHoverFrame = this.xToFrame(l, p.x);
        cursor = newHoverPoint >= 0 ? MouseCursor.DraggingHandCursor : MouseCursor.CrosshairCursor;
        tip = newHoverPoint >= 0 ? 'Drag to move. Double-click or Del: remove. Ctrl-drag: erase.'
          : 'Shift: line. Ctrl: erase. Double-click: add point. Alt: ' + (this.proc.uiCurveSnap ? 'free draw' : 'snap');
      } else if (l.area.contains(p) && l.computed.length) { cursor = H; tip = 'Formula strength. Click to convert to curve.'; }
      else if (l.modeChip.contains(p) && l.kind === LaneKind.Layer) { cursor = H; tip = blendModeName(l.mode) + ': ' + blendModeDescription(l.mode); }
      else if (l.waveLabel.contains(p) && l.kind === LaneKind.Layer) {
        cursor = H;
        newHoverSource = l.nodeId;
        tip = l.blank ? 'Choose source, or drop a node' : 'Source: click to change, or drop a node';
      }
      else if (l.muteButton.contains(p)) { cursor = H; tip = 'Mute'; }
      else if (l.upButton.contains(p)) { cursor = H; tip = 'Move earlier'; }
      else if (l.downButton.contains(p)) { cursor = H; tip = 'Move later'; }
      else if (l.removeButton.contains(p)) { cursor = H; tip = 'Remove (Del)'; }
      else if (l.expandButton.contains(p)) { cursor = H; tip = l.bounds.h > LayersView.kLaneHeight ? 'Collapse lane' : 'Expand lane'; }
      else if (l.actionButton.contains(p)) { cursor = H; tip = 'Convert base to layer'; }
      else if (l.kind === LaneKind.Base) { cursor = H; tip = 'Base'; }
      else if (l.kind === LaneKind.LooseCurve) tip = 'Selected curve';
    }
    if (newHoverCurve !== this.hoverCurveId || newHoverPoint !== this.hoverPoint || newHoverResize !== this.hoverResizeKey
      || newHoverSource !== this.hoverSourceId || newHoverErase !== this.hoverErase || (newHoverErase && newHoverFrame !== this.hoverFrame)) {
      this.hoverSourceId = newHoverSource;
      this.hoverCurveId = newHoverCurve; this.hoverPoint = newHoverPoint; this.hoverResizeKey = newHoverResize;
      this.hoverErase = newHoverErase; this.hoverFrame = newHoverFrame;
      this.repaint();
    }
    this.setMouseCursor(cursor);
    this.setTooltip(tip);
  }

  mouseExit() {
    if (this.hoverCurveId !== 0 || this.hoverResizeKey !== 0 || this.hoverSourceId !== 0) {
      this.hoverCurveId = 0; this.hoverSourceId = 0; this.hoverPoint = -1; this.hoverResizeKey = 0; this.hoverErase = false;
      this.repaint();
    }
  }

  underEraser(lane, q) {
    if (!this.hoverErase || this.drag !== Drag.None || lane.curveId === 0 || lane.curveId !== this.hoverCurveId) return false;
    return Math.abs(this.frameToX(lane.area, q.x) - this.frameToX(lane.area, this.hoverFrame)) <= LayersView.kEraserReach;
  }

  removePoint(lane, point) {
    if (lane.curveId === 0 || point < 0 || point >= lane.curve.points.length || lane.curve.points.length < 2) return false;
    const c = lane.curve.clone();
    c.points.splice(point, 1);
    this.hoverPoint = -1;
    this.proc.setCurve(lane.curveId, c, 'Point removed');
    return true;
  }

  keyPressed(key) {
    if (key.getKeyCode() !== KeyPress.deleteKey && key.getKeyCode() !== KeyPress.backspaceKey) return false;
    if (this.hoverCurveId !== 0 && this.hoverPoint >= 0) {
      const lane = this.lanes.find((l) => l.curveId === this.hoverCurveId);
      if (lane) {
        if (this.removePoint(lane, this.hoverPoint)) this.deletedPointHere = true;
        else this.proc.setStatus('Last point');
        return true;
      }
    }
    if (this.deletedPointHere) { this.proc.setStatus('No point'); return true; }
    const sel = this.lanes.find((l) => l.kind === LaneKind.Layer && l.selected);
    if (sel) { this.proc.removeLayer(sel.nodeId); return true; }
    this.proc.setStatus('No layer selected');
    return true;
  }

  mouseDown(e) {
    const p = e.getPosition();
    const proc = this.proc;
    this.drag = Drag.None;
    this.strokeMoved = false;
    this.deletedPointHere = false;
    this.grabKeyboardFocus();
    const r = this.resizeHandleAt(p);
    if (r && !e.mods.isPopupMenu()) {
      this.drag = Drag.Resize;
      this.resizeKey = r.heightKey();
      this.resizeStartHeight = this.laneHeight(r);
      return;
    }
    if (this.rulerArea.contains(p)) {
      this.drag = Drag.Ruler;
      proc.setFrameSliderPosition((p.x - this.rulerArea.x) / Math.max(1, this.rulerArea.w - 1));
      this.repaint();
      return;
    }
    const lane = this.laneAt(p);
    if (!lane) return;
    if (e.mods.isPopupMenu()) {
      const inArea = lane.area.contains(p);
      this.showLaneMenu(lane, inArea ? this.xToFrame(lane, p.x) : proc.frameSliderPosition(), inArea ? this.pointAt(lane, p) : -1);
      return;
    }
    if (lane.expandButton.contains(p)) {
      this.setLaneHeight(lane.heightKey(), this.laneHeight(lane) > LayersView.kLaneHeight ? LayersView.kLaneHeight : LayersView.kTallLaneHeight);
      return;
    }
    if (lane.kind === LaneKind.Layer) {
      if (lane.modeChip.contains(p)) { this.showModeMenu(lane); return; }
      if (lane.muteButton.contains(p)) { proc.toggleLayerMute(lane.nodeId); return; }
      if (lane.upButton.contains(p)) { proc.moveLayer(lane.nodeId, -1); return; }
      if (lane.downButton.contains(p)) { proc.moveLayer(lane.nodeId, +1); return; }
      if (lane.removeButton.contains(p)) { proc.removeLayer(lane.nodeId); return; }
      if (lane.waveLabel.contains(p)) { this.showWaveMenu(lane); return; }
      if (!lane.selected) proc.select(lane.nodeId);
    }
    if (lane.kind === LaneKind.Base) {
      if (lane.actionButton.contains(p)) proc.layerTheBase(lane.nodeId);
      else proc.select(lane.nodeId);
      return;
    }
    if (!lane.area.contains(p)) { proc.select(lane.nodeId); return; }
    if (lane.curveId === 0) {
      if (lane.kind === LaneKind.Layer && lane.computed.length) proc.makeStrengthACurve(lane.nodeId, curveFromSamples(lane.computed, CurveShape.Smooth));
      return;
    }
    this.dragCurveId = lane.curveId;
    this.strokeStart = lane.curve.clone();
    proc.beginCurveEdit(this.dragCurveId);
    const f = this.xToFrame(lane, p.x), v = this.yToValue(lane, p.y);
    const point = this.pointAt(lane, p);
    if (e.mods.isCommandDown() && !e.mods.isShiftDown()) {
      this.drag = Drag.Erase;
      this.eraseFrom = this.eraseTo = this.eraseAt = f;
      this.applyErase(lane);
      this.repaint();
    } else if (point >= 0 && !e.mods.isShiftDown()) {
      this.drag = Drag.Point;
      this.dragPoint = point;
    } else if (e.mods.isShiftDown()) {
      this.drag = Drag.Line;
      this.lineStart = new Point(f, v);
    } else {
      this.drag = Drag.Paint;
      this.strokeSnapped = this.snapActive(e.mods);
      if (this.strokeSnapped) {
        const columns = Math.max(1, proc.uiCurveGridColumns);
        this.gridValues = new Array(columns + 1).fill(-1);
        const c = jlimit(0, columns, roundToInt(f * columns));
        this.gridMin = this.gridMax = this.lastGrid = c;
        this.lastValue = v;
        this.gridValues[c] = this.snapValue(v);
      } else {
        this.cells = new Array(jlimit(32, 1024, lane.area.w)).fill(0);
        const c = jlimit(0, this.cells.length - 1, roundToInt(f * (this.cells.length - 1)));
        this.cellMin = this.cellMax = this.lastCell = c;
        this.lastValue = v;
        this.cells[c] = v;
      }
    }
  }

  applySnappedPaint() {
    const columnCount = this.gridValues.length - 1;
    const columns = Math.max(1, columnCount);
    let old = this.strokeStart;
    if (!old.points.length) old = Curve.full(this.strokeStart.shape);
    const lo = this.gridMin > 0 ? (this.gridMin - 1) / columns : -1;
    const hi = this.gridMax < columnCount ? (this.gridMax + 1) / columns : 2;
    const c = old.clone();
    c.points = c.points.filter((q) => !(q.x > lo + 1.0e-4 && q.x < hi - 1.0e-4));
    const pin = (x) => {
      if (x < 0 || x > 1) return;
      if (!c.points.some((q) => Math.abs(q.x - x) <= 1.0e-4)) c.points.push(new CurvePoint(x, curveValue(old, x)));
    };
    pin(lo);
    pin(hi);
    for (let i = this.gridMin; i <= this.gridMax; ++i) if (this.gridValues[i] >= 0) c.points.push(new CurvePoint(i / columns, this.gridValues[i]));
    tidyCurve(c);
    this.proc.updateCurveEdit(c);
  }

  applyPaint() {
    let samples = this.cells.slice(this.cellMin, this.cellMax + 1);
    const n = this.cells.length - 1;
    samples = smoothSamples(samples, LayersView.smoothAmount(this.proc.uiCurveSmooth) * n);
    this.proc.updateCurveEdit(paintCurve(this.strokeStart, this.cellMin / n, this.cellMax / n, samples));
  }

  applyErase(lane) {
    const reach = LayersView.kEraserReach / Math.max(1, lane.area.w - 1);
    const lo = Math.min(this.eraseFrom, this.eraseTo) - reach, hi = Math.max(this.eraseFrom, this.eraseTo) + reach;
    const c = this.strokeStart.clone();
    let kept = c.points.filter((q) => q.x < lo || q.x > hi);
    if (!kept.length && c.points.length) {
      let best = c.points[0];
      for (const q of c.points) if (Math.abs(q.x - this.eraseAt) < Math.abs(best.x - this.eraseAt)) best = q;
      kept = [best];
    }
    c.points = kept;
    this.proc.updateCurveEdit(c);
  }

  mouseDrag(e) {
    const proc = this.proc;
    if (this.drag === Drag.Ruler) {
      proc.setFrameSliderPosition((e.x - this.rulerArea.x) / Math.max(1, this.rulerArea.w - 1));
      this.repaint();
      return;
    }
    if (this.drag === Drag.Resize) { this.setLaneHeight(this.resizeKey, this.resizeStartHeight + e.getDistanceFromDragStartY()); return; }
    if (this.drag === Drag.None) return;
    let lane = null;
    for (const l of this.lanes) if (l.curveId === this.dragCurveId) lane = l;
    if (!lane) return;
    if (this.drag === Drag.Erase) {
      this.eraseAt = this.xToFrame(lane, e.x);
      this.eraseFrom = Math.min(this.eraseFrom, this.eraseAt);
      this.eraseTo = Math.max(this.eraseTo, this.eraseAt);
      this.applyErase(lane);
      this.repaint();
      return;
    }
    if (!this.strokeMoved && e.getDistanceFromDragStart() < 3) return;
    this.strokeMoved = true;
    const snap = this.snapActive(e.mods);
    let f = this.xToFrame(lane, e.x), v = this.yToValue(lane, e.y);
    if (snap && this.drag !== Drag.Paint) { f = this.snapFrame(f); v = this.snapValue(v); }
    switch (this.drag) {
      case Drag.Point: {
        const c = this.strokeStart.clone();
        const pts = c.points;
        const i = this.dragPoint;
        if (i < 0 || i >= pts.length) return;
        const lo = i > 0 ? pts[i - 1].x + 0.001 : 0;
        const hi = i + 1 < pts.length ? pts[i + 1].x - 0.001 : 1;
        pts[i] = new CurvePoint(jlimit(lo, Math.max(lo, hi), f), v);
        proc.updateCurveEdit(c);
        break;
      }
      case Drag.Line: {
        const from = snap ? new Point(this.snapFrame(this.lineStart.x), this.snapValue(this.lineStart.y)) : this.lineStart;
        proc.updateCurveEdit(paintCurve(this.strokeStart, from.x, f, [from.y, v]));
        break;
      }
      case Drag.Paint: {
        if (this.strokeSnapped) {
          const columns = this.gridValues.length - 1;
          const c = jlimit(0, columns, roundToInt(f * columns));
          const step = c >= this.lastGrid ? 1 : -1;
          for (let i = this.lastGrid; ; i += step) {
            const t = c === this.lastGrid ? 1 : (i - this.lastGrid) / (c - this.lastGrid);
            this.gridValues[i] = this.snapValue(this.lastValue + t * (v - this.lastValue));
            if (i === c) break;
          }
          this.gridMin = Math.min(this.gridMin, c);
          this.gridMax = Math.max(this.gridMax, c);
          this.lastGrid = c;
          this.lastValue = v;
          this.applySnappedPaint();
          break;
        }
        const c = jlimit(0, this.cells.length - 1, roundToInt(f * (this.cells.length - 1)));
        const step = c >= this.lastCell ? 1 : -1;
        for (let i = this.lastCell; ; i += step) {
          const t = c === this.lastCell ? 1 : (i - this.lastCell) / (c - this.lastCell);
          this.cells[i] = Math.fround(this.lastValue + t * (v - this.lastValue));
          if (i === c) break;
        }
        this.cellMin = Math.min(this.cellMin, c);
        this.cellMax = Math.max(this.cellMax, c);
        this.lastCell = c;
        this.lastValue = v;
        this.applyPaint();
        break;
      }
    }
  }

  mouseUp(e) {
    const was = this.drag;
    this.drag = Drag.None;
    if (was === Drag.Paint || was === Drag.Line || was === Drag.Point || was === Drag.Erase) this.proc.endCurveEdit();
    if (was === Drag.Erase) this.mouseMove(e);
    this.repaint();
  }

  mouseDoubleClick(e) {
    const was = this.drag;
    if (was === Drag.Paint || was === Drag.Line || was === Drag.Point || was === Drag.Erase) this.proc.endCurveEdit();
    this.drag = Drag.None;
    if (was === Drag.Erase || e.mods.isCommandDown()) return;
    const p = e.getPosition();
    const r = this.resizeHandleAt(p);
    if (r) { this.setLaneHeight(r.heightKey(), LayersView.kLaneHeight); return; }
    const lane = this.laneAt(p);
    if (!lane) return;
    if (lane.area.contains(p) && lane.curveId !== 0) {
      const c = lane.curve.clone();
      const point = this.pointAt(lane, p);
      if (point >= 0) { this.removePoint(lane, point); return; }
      const snap = this.snapActive(e.mods);
      const f = this.xToFrame(lane, p.x), v = this.yToValue(lane, p.y);
      c.points.push(new CurvePoint(snap ? this.snapFrame(f) : f, snap ? this.snapValue(v) : v));
      tidyCurve(c);
      this.proc.setCurve(lane.curveId, c, 'Point added');
    }
  }

  // ---- menus ----
  buildSourceMenu(sources, forChangingWave, idOffset = 0) {
    const doc = this.proc.document();
    const mode = doc.state.mode;
    const spectral = mode === Mode.Spectral;
    const add = (menu, text, bm, wave, label) => { sources.push({ mode: bm, wave, label }); menu.addItem(idOffset + sources.length, text); };
    const m = new PopupMenu();
    const harmonics = new PopupMenu();
    for (let h = 1; h <= kMaxHarmonicInMenu; ++h) {
      add(harmonics, String(h), BlendMode.Add, harmonicWave(h, mode), 'harmonic ' + h);
      if (h % 8 === 0 && h < kMaxHarmonicInMenu) harmonics.addColumnBreak();
    }
    m.addSubMenu('Harmonic', harmonics);
    m.addItem(kAnyHarmonic, forChangingWave ? 'Other harmonic...' : 'Other harmonics...');
    add(m, 'Drawn harmonics', BlendMode.Add, makeVariable('drawn'), 'drawn harmonics');
    const waves = new PopupMenu();
    if (spectral) {
      add(waves, 'Bright slope: falloff(1)', BlendMode.Add, formula('falloff(1)'), 'falloff(1)');
      add(waves, 'Dark slope: falloff(2)', BlendMode.Add, formula('falloff(2)'), 'falloff(2)');
      add(waves, 'Odd harmonics (square-like)', BlendMode.Add, formula('hollow(1) * falloff(1)'), 'odd harmonics');
      add(waves, 'A formant around harmonic 8', BlendMode.Add, formula('formant(8, 3)'), 'formant(8, 3)');
      add(waves, 'Airy top: highpass(8)', BlendMode.Add, formula('highpass(8) * falloff(1)'), 'airy top');
    } else {
      add(waves, 'Saw', BlendMode.Add, formula('saw()'), 'saw');
      add(waves, 'Square', BlendMode.Add, formula('square()'), 'square');
      add(waves, 'Triangle', BlendMode.Add, formula('triangle()'), 'triangle');
      add(waves, 'Saw, an octave up', BlendMode.Add, formula('saw(phase, 2)'), 'saw an octave up');
      add(waves, 'Random steps', BlendMode.Add, formula('steps()'), 'random steps');
      add(waves, 'Noise (rand)', BlendMode.Add, formula('rand * 0.5'), 'noise');
    }
    m.addSubMenu('Wave', waves);
    if (!spectral) {
      const fx = new PopupMenu();
      add(fx, 'Fold (metallic)', BlendMode.Blend, formula('fold(dry, 0.7)'), 'folded (dry/wet)');
      add(fx, 'Saturate (warm)', BlendMode.Blend, formula('softclip(dry, 0.6)'), 'saturated (dry/wet)');
      add(fx, 'Clip (harsh)', BlendMode.Blend, formula('clip(dry, 0.6)'), 'clipped (dry/wet)');
      add(fx, 'Bend thinner', BlendMode.Blend, formula('bend(dry, 0.2)'), 'bent thinner (dry/wet)');
      add(fx, 'Bend fatter', BlendMode.Blend, formula('bend(dry, 0.8)'), 'bent fatter (dry/wet)');
      add(fx, 'Bitcrush', BlendMode.Blend, formula('crush(dry, 3)'), 'bitcrushed (dry/wet)');
      add(fx, 'Rectify (octave-up feel)', BlendMode.Blend, formula('rectify(dry)'), 'rectified (dry/wet)');
      m.addSubMenu('Effect (dry/wet)', fx);
      const fm = new PopupMenu();
      for (const h of [1, 2, 3, 4, 5, 7]) add(fm, 'By harmonic ' + h, BlendMode.FM, harmonicWave(h, mode), 'FM by harmonic ' + h);
      add(fm, 'Self', BlendMode.FM, makeVariable('dry'), 'self-FM');
      m.addSubMenu('FM', fm);
      const ring = new PopupMenu();
      for (const h of [2, 3, 5, 7]) add(ring, 'By harmonic ' + h, BlendMode.Multiply, harmonicWave(h, mode), 'ring by harmonic ' + h);
      m.addSubMenu('Multiply (ring)', ring);
    }
    if (doc.state.sketches.length) {
      const sk = new PopupMenu();
      doc.state.sketches.forEach((s, i) => add(sk, 'Sketch ' + (i + 1) + ':  ' + shortText(s), BlendMode.Add, cloneTree(s, true), 'sketch ' + (i + 1)));
      m.addSubMenu('Sketch', sk);
    }
    const sel = doc.selectedNode();
    if (sel && sel.kind !== NodeKind.Empty && !isLayer(sel)) add(m, 'Selection:  ' + shortText(sel, 26), BlendMode.Add, cloneTree(sel, true), shortText(sel, 26));
    return m;
  }

  /** Adds a blank layer ("+ Layer"). With a target, it goes around that node instead of on top of the stack. */
  addLayer(targetId = 0) {
    this.proc.addBlankLayer(targetId); // selects it; the lanes are rebuilt before this returns
    this.revealSelectedLayer();
  }

  /** Scrolls the viewport holding this view so the selected layer's lane shows. */
  revealSelectedLayer() {
    const viewport = this.findParentComponentOfClass(Viewport);
    if (!viewport) return;
    const l = this.lanes.find((x) => x.kind === LaneKind.Layer && x.selected);
    if (!l) return;
    const top = viewport.getViewPositionY(), height = viewport.getViewHeight();
    let y = top;
    if (l.bounds.getBottom() + 4 > y + height) y = l.bounds.getBottom() + 4 - height;
    if (l.bounds.y < y) y = l.bounds.y;
    if (y !== top) viewport.setViewPosition(viewport.getViewPositionX(), Math.max(0, y));
  }

  showNewLayerStartMenu() {
    const m = new PopupMenu();
    m.addSectionHeader('New layers start');
    const start = this.proc.uiNewLayerStart;
    m.addItem(kStartEverywhere, 'Everywhere', true, start === 0);
    m.addItem(kStartAroundHere, 'Around current frame', true, start === 1);
    m.addItem(kStartNowhere, 'Nowhere', true, start === 2);
    m.showMenuAsync(new PopupMenuOptions().withTargetComponent(this.addButton), (r) => {
      if (r >= kStartEverywhere && r <= kStartNowhere) setNewLayerStart(this.proc, r);
    });
  }

  promptForHarmonics(anchor, targetId, changeLayerId) {
    const changing = changeLayerId !== 0;
    // A blank layer takes several: the first is its source, the rest are new layers on top of it.
    const layer = changing ? this.proc.document().findAnywhere(changeLayerId) : null;
    const several = !changing || (layer && isBlankLayer(layer));
    TextPrompt.show(this, anchor, changing && !several ? 'Change harmonic' : 'Harmonics',
      [several ? 'Harmonics (9, 2 5 7, 1-6)' : 'Harmonic (1-512)'], [''], (v) => {
        const proc = this.proc;
        const numbers = LayersView.parseHarmonicList(v[0]);
        if (!numbers.length) { proc.setStatus('Invalid harmonic (1-512)'); return; }
        const mode = proc.document().state.mode;
        const layerFor = (h) => ({ mode: BlendMode.Add, wave: harmonicWave(h, mode), label: 'harmonic ' + h });
        const layers = numbers.map(layerFor);
        if (changing) {
          proc.setLayerWave(changeLayerId, layers.shift());
          if (layers.length) proc.addLayers(layers, changeLayerId);
          return;
        }
        proc.addLayers(layers, targetId);
      });
  }

  showModeMenu(lane) {
    const m = new PopupMenu();
    m.addSectionHeader('Blend mode');
    for (let i = 0; i < kNumBlendModes; ++i) m.addItem(i + 1, blendModeName(i) + '   ' + blendModeDescription(i), true, i === lane.mode);
    const id = lane.nodeId;
    m.showMenuAsync(new PopupMenuOptions().withTargetScreenArea(this.localAreaToGlobal(lane.modeChip)), (r) => {
      if (r > 0) this.proc.setLayerBlendMode(id, r - 1);
    });
  }

  showWaveMenu(lane) {
    const sources = [];
    const m = this.buildSourceMenu(sources, !lane.blank); // a blank layer takes several harmonics
    const id = lane.nodeId, anchor = lane.waveLabel;
    m.showMenuAsync(new PopupMenuOptions().withTargetScreenArea(this.localAreaToGlobal(lane.waveLabel)), (r) => {
      if (r >= 1 && r <= sources.length) this.proc.setLayerWave(id, sources[r - 1]);
      else if (r === kAnyHarmonic) this.promptForHarmonics(anchor, 0, id);
    });
  }

  showLaneMenu(lane, frameAtMouse, pointAtMouse) {
    const kShape = 100, kPreset = 200, kInvert = 300, kMirror = 301, kCopy = 302, kPaste = 303, kToAll = 304;
    const kMode = 400, kMute = 600, kEarlier = 601, kLater = 602, kSelect = 603, kRemove = 604, kGiveCurve = 605, kMakeCurve = 606, kTaller = 607;
    const kSmooth = 700, kRemovePoint = 800, kSelectSource = 900, kChangeWave = 10000;
    const hasCurve = lane.curveId !== 0;
    const here = this.proc.frameSliderPosition();
    const m = new PopupMenu();
    if (lane.kind === LaneKind.Base) {
      m.addItem(kSelect, 'Select the base');
      m.addItem(kGiveCurve, 'Convert to layer', this.lanes.some((x) => x.kind === LaneKind.Layer));
    }
    if (hasCurve) {
      m.addSectionHeader('Curve');
      if (pointAtMouse >= 0) m.addItem(kRemovePoint, 'Remove point  (Del)', lane.curve.points.length > 1);
      const shapes = new PopupMenu();
      for (let i = 0; i < kNumCurveShapes; ++i) shapes.addItem(kShape + i, curveShapeName(i) + '   ' + curveShapeDescription(i), true, lane.curve.shape === i);
      m.addSubMenu('Interpolation', shapes);
      const smooth = new PopupMenu();
      for (let level = 1; level <= 3; ++level) smooth.addItem(kSmooth + level, smoothLevelName(level));
      m.addSubMenu('Smooth', smooth, lane.curve.points.length >= 2);
      const presets = new PopupMenu();
      for (let i = 0; i < kNumCurvePresets; ++i) {
        let text = curvePresetName(i);
        if (i === CurvePreset.AroundHere || i === CurvePreset.ExceptHere || i === CurvePreset.FromHere || i === CurvePreset.UpToHere)
          text += '   (frame ' + fixed2(here) + ')';
        presets.addItem(kPreset + i, text);
      }
      m.addSubMenu('Ready-made shapes', presets);
      m.addItem(kInvert, 'Invert');
      m.addItem(kMirror, 'Reverse');
      m.addSeparator();
      m.addItem(kCopy, 'Copy curve');
      m.addItem(kPaste, 'Paste curve', LayersView.clipboard !== null);
      if (lane.kind === LaneKind.Layer) m.addItem(kToAll, 'Apply to all layers');
    }
    let sources = null;
    if (lane.kind === LaneKind.Layer) {
      m.addSectionHeader('Layer');
      const modes = new PopupMenu();
      for (let i = 0; i < kNumBlendModes; ++i) modes.addItem(kMode + i, blendModeName(i) + '   ' + blendModeDescription(i), true, lane.mode === i);
      m.addSubMenu('Blend mode', modes);
      sources = [];
      m.addSubMenu('Change source', this.buildSourceMenu(sources, !lane.blank, kChangeWave));
      if (!hasCurve) m.addItem(kMakeCurve, 'Convert to curve');
      m.addItem(kMute, lane.muted ? 'Unmute' : 'Mute');
      m.addItem(kEarlier, 'Apply earlier');
      m.addItem(kLater, 'Apply later');
      m.addItem(kSelect, 'Select in tree');
      m.addItem(kSelectSource, 'Select source in tree', !lane.blank);
      m.addItem(kTaller, 'Expand lane', true, this.laneHeight(lane) > LayersView.kLaneHeight);
      const start = new PopupMenu();
      const startNow = this.proc.uiNewLayerStart;
      start.addItem(kStartEverywhere, 'Everywhere', true, startNow === 0);
      start.addItem(kStartAroundHere, 'Around current frame', true, startNow === 1);
      start.addItem(kStartNowhere, 'Nowhere', true, startNow === 2);
      m.addSubMenu('New layers start', start);
      m.addSeparator();
      m.addItem(kRemove, 'Remove layer  (Del)');
    } else if (lane.kind === LaneKind.LooseCurve) {
      m.addSeparator();
      m.addItem(kSelect, 'Select in tree');
      m.addItem(kTaller, 'Expand lane', true, this.laneHeight(lane) > LayersView.kLaneHeight);
    }
    const l = lane;
    const otherCurves = this.lanes.filter((x) => x.kind === LaneKind.Layer && x.curveId !== 0 && x.curveId !== lane.curveId).map((x) => x.curveId);
    m.showMenuAsync(new PopupMenuOptions().withMousePosition(), (r) => {
      if (r === 0) return;
      const proc = this.proc;
      if (r === kRemovePoint) this.removePoint(l, pointAtMouse);
      else if (r > kSmooth && r <= kSmooth + 3) proc.setCurve(l.curveId, smoothCurve(l.curve, LayersView.smoothAmount(r - kSmooth)), 'Curve smoothed');
      else if (r >= kShape && r < kShape + kNumCurveShapes) {
        const c = l.curve.clone();
        c.shape = r - kShape;
        proc.setCurve(l.curveId, c, 'Interpolation: ' + curveShapeName(c.shape));
      } else if (r >= kPreset && r < kPreset + kNumCurvePresets) {
        const pr = r - kPreset;
        proc.setCurve(l.curveId, curvePreset(pr, here, l.curve.shape), 'Curve: ' + curvePresetName(pr));
      } else if (r === kInvert) proc.setCurve(l.curveId, invertCurve(l.curve), 'Curve inverted');
      else if (r === kMirror) proc.setCurve(l.curveId, mirrorCurve(l.curve), 'Curve reversed');
      else if (r === kCopy) { LayersView.clipboard = l.curve.clone(); proc.setStatus('Curve copied'); }
      else if (r === kPaste && LayersView.clipboard) proc.setCurve(l.curveId, LayersView.clipboard.clone(), 'Curve pasted');
      else if (r === kToAll) {
        const curve = l.curve;
        proc.edit((d) => {
          for (const id of otherCurves) { const n = d.findAnywhere(id); if (n) n.curve = curve.clone(); }
          return otherCurves.length === 0 ? EditResult.none('No other layers') : EditResult.done(0, 'Curve applied to all layers');
        });
      } else if (r >= kMode && r < kMode + kNumBlendModes) proc.setLayerBlendMode(l.nodeId, r - kMode);
      else if (sources && r > kChangeWave && r <= kChangeWave + sources.length) proc.setLayerWave(l.nodeId, sources[r - kChangeWave - 1]);
      else if (r === kAnyHarmonic) this.promptForHarmonics(l.waveLabel, 0, l.nodeId);
      else if (r === kMakeCurve && l.computed.length) proc.makeStrengthACurve(l.nodeId, curveFromSamples(l.computed, CurveShape.Smooth));
      else if (r === kMute) proc.toggleLayerMute(l.nodeId);
      else if (r === kEarlier) proc.moveLayer(l.nodeId, -1);
      else if (r === kLater) proc.moveLayer(l.nodeId, +1);
      else if (r === kSelect) proc.select(l.nodeId);
      else if (r === kSelectSource && l.waveId !== 0) proc.select(l.waveId);
      else if (r >= kStartEverywhere && r <= kStartNowhere) setNewLayerStart(proc, r);
      else if (r === kRemove) proc.removeLayer(l.nodeId);
      else if (r === kGiveCurve) proc.layerTheBase(l.nodeId);
      else if (r === kTaller) this.setLaneHeight(l.heightKey(), this.laneHeight(l) > LayersView.kLaneHeight ? LayersView.kLaneHeight : LayersView.kTallLaneHeight);
    });
  }

  // ---- drag and drop: palette items and tree nodes ----
  isInterestedInDragSource(d) {
    if (parseNodeDrag(d.description) !== 0) return this.lanes.length > 0;
    const item = decodeItem(d.description);
    return !!item && classifyDragItem(item, this.proc.document().state.mode) !== DragRole.None;
  }

  /** What a drop of a palette item or tree node (a drag description) at p does. */
  resolveDropTarget(description, p) {
    const t = newDropTarget();
    t.pos = p;
    // A palette item, or a node dragged from the tree (dropped as a copy).
    const item = decodeItem(description);
    const nodeId = item ? 0 : parseNodeDrag(description);
    const node = nodeId !== 0 ? this.proc.document().findAnywhere(nodeId) : null;
    if (!item && !node) return t;
    const mode = this.proc.document().state.mode;
    const role = item ? classifyDragItem(item, mode) : DragRole.Generic;
    if (role === DragRole.None || !this.lanes.length) return t;
    const canInsert = role !== DragRole.Curve;
    const itemLabel = item ? item.label() : shortText(node, 24);
    const stackLanes = this.lanes.filter((l) => l.kind === LaneKind.Base || l.kind === LaneKind.Layer);
    if (!stackLanes.length) return t;
    const insertHint = () => {
      switch (role) {
        case DragRole.Shaper: return 'Add Blend layer: ' + itemLabel + ' (dry/wet)';
        case DragRole.SpectralFilter: return 'Add Multiply layer: ' + itemLabel;
        case DragRole.LayerBlock: return 'Add ' + blendModeName(blendModeForName(item.name) ?? BlendMode.Add) + ' layer';
        default: return 'Add layer: ' + itemLabel;
      }
    };
    // 1. Insertion gap between adjacent stack lanes.
    if (canInsert) {
      for (let i = 0; i + 1 < stackLanes.length; ++i) {
        const midY = Math.trunc((stackLanes[i].bounds.getBottom() + stackLanes[i + 1].bounds.y) / 2);
        if (Math.abs(p.y - midY) <= 7) {
          t.kind = DropKind.InsertLayer;
          t.nodeId = stackLanes[i].nodeId;
          t.highlight = new Rectangle(stackLanes[i].bounds.x, midY - 1, stackLanes[i].bounds.w, 3);
          t.isLine = true;
          t.hint = insertHint();
          return t;
        }
      }
    }
    // 2. Directly over a lane.
    for (const l of this.lanes) {
      if (!l.bounds.contains(p)) continue;
      if (l.kind === LaneKind.Layer) {
        if (role === DragRole.LayerBlock) {
          const bm = blendModeForName(item.name) ?? BlendMode.Add;
          Object.assign(t, { kind: DropKind.SetMode, nodeId: l.nodeId, mode: bm, highlight: l.header, hint: 'Mode: ' + blendModeName(bm) });
          return t;
        }
        // A layer's curve takes what drives its strength; its header (or a whole blank lane) takes its source.
        const onCurve = l.area.contains(p) && !l.blank;
        if (onCurve && role === DragRole.Strength) {
          Object.assign(t, { kind: DropKind.SetStrength, nodeId: l.nodeId, highlight: l.area, hint: 'Strength: ' + itemLabel });
          return t;
        }
        if (onCurve && role === DragRole.Curve) {
          if (l.curveId === 0 && l.computed.length) Object.assign(t, { kind: DropKind.ConvertToCurve, nodeId: l.nodeId, highlight: l.area, hint: 'Convert strength to curve' });
          return t;
        }
        if (role === DragRole.Shaper && !l.blank) {
          Object.assign(t, { kind: DropKind.WrapWave, nodeId: l.waveId, highlight: l.header, hint: 'Wrap source in ' + itemLabel });
          return t;
        }
        Object.assign(t, { kind: DropKind.SetWave, nodeId: l.nodeId, highlight: l.blank ? l.bounds : l.header,
          hint: (l.blank ? 'Source: ' : 'Replace source: ') + itemLabel });
        return t;
      }
      if (l.kind === LaneKind.Base && item) {
        if (role === DragRole.Wave || role === DragRole.SpectralAdd || role === DragRole.SpectralFilter) {
          Object.assign(t, { kind: DropKind.ReplaceBase, nodeId: l.nodeId, highlight: l.bounds, hint: 'Replace base with ' + itemLabel });
          return t;
        }
        if (role === DragRole.Shaper) {
          Object.assign(t, { kind: DropKind.WrapBase, nodeId: l.nodeId, highlight: l.bounds, hint: 'Wrap base in ' + itemLabel });
          return t;
        }
        if (role === DragRole.LayerBlock) {
          Object.assign(t, { kind: DropKind.InsertLayer, nodeId: l.nodeId, highlight: new Rectangle(l.bounds.x, l.bounds.getBottom() + 1, l.bounds.w, 3), isLine: true, hint: insertHint() });
          return t;
        }
      }
      return t;
    }
    // 3. Empty space below the stack lanes: append a new layer on top.
    if (canInsert && p.y > this.rulerArea.getBottom()) {
      const last = stackLanes[stackLanes.length - 1];
      Object.assign(t, { kind: DropKind.InsertLayer, nodeId: last.nodeId, highlight: new Rectangle(last.bounds.x, last.bounds.getBottom() + 2, last.bounds.w, 3), isLine: true, hint: insertHint() });
    }
    return t;
  }

  updateDropTarget(d) {
    const next = this.resolveDropTarget(d.description, d.localPosition);
    const cur = this.dropTarget;
    if (next.kind !== cur.kind || next.nodeId !== cur.nodeId || !next.highlight.equals(cur.highlight) || !next.pos.equals(cur.pos)) {
      this.dropTarget = next;
      this.repaint();
    }
  }
  itemDragEnter(d) { this.updateDropTarget(d); }
  itemDragMove(d) { this.updateDropTarget(d); }
  itemDragExit() { if (this.dropTarget.kind !== DropKind.None) { this.dropTarget = newDropTarget(); this.repaint(); } }

  itemDropped(d) {
    const target = this.resolveDropTarget(d.description, d.localPosition);
    this.dropTarget = newDropTarget();
    this.repaint();
    if (target.kind === DropKind.None) return;
    const proc = this.proc;
    const mode = proc.document().state.mode;
    const item = decodeItem(d.description);
    const node = item ? null : proc.document().findAnywhere(parseNodeDrag(d.description));
    if (!item && !node) return;
    const role = item ? classifyDragItem(item, mode) : DragRole.Generic;
    // What a new layer (or a new source) plays: the item, or a copy of the dragged node.
    const source = item ? makeNewLayerForDrag(item, role, mode) : { mode: BlendMode.Add, wave: cloneTree(node, true), label: shortText(node, 24) };
    switch (target.kind) {
      case DropKind.InsertLayer: proc.addLayers([source], target.nodeId); break;
      case DropKind.SetWave:
        if (item) proc.setLayerWave(target.nodeId, { mode: BlendMode.Add, wave: role === DragRole.Shaper ? instantiateWithDry(item) : item.instantiate(), label: item.label() });
        else proc.setLayerWave(target.nodeId, source);
        break;
      case DropKind.WrapWave: if (item) proc.applyItem(target.nodeId, item, false); break;
      case DropKind.SetMode: proc.setLayerBlendMode(target.nodeId, target.mode); break;
      case DropKind.SetStrength: if (item) proc.setLayerStrength(target.nodeId, item.instantiate(), item.label()); break;
      case DropKind.ConvertToCurve: {
        const l = this.lanes.find((x) => x.nodeId === target.nodeId && x.computed.length);
        if (l) proc.makeStrengthACurve(l.nodeId, curveFromSamples(l.computed, CurveShape.Smooth));
        break;
      }
      case DropKind.ReplaceBase: if (item) proc.applyItem(target.nodeId, item, true); break;
      case DropKind.WrapBase: if (item) proc.applyItem(target.nodeId, item, false); break;
    }
  }

  paintDropOverlay(g) {
    const dt = this.dropTarget;
    if (dt.kind === DropKind.None) return;
    if (dt.isLine) {
      const r = dt.highlight.toFloat();
      g.setColour(theme.accent);
      theme.fillBox(g, r, 1.5);
      g.fillEllipse(r.x - 2, r.getCentreY() - 3.5, 7, 7);
      g.fillEllipse(r.getRight() - 5, r.getCentreY() - 3.5, 7, 7);
    } else {
      const r = dt.highlight.toFloat().reduced(0.5);
      g.setColour(theme.accent.withAlpha(0.14));
      theme.fillBox(g, r, 5);
      g.setColour(theme.accent);
      theme.strokeBox(g, r, 5, 2);
    }
    if (dt.hint) {
      const font = theme.font(12, true);
      g.setFont(font);
      const w = Math.ceil(font.getStringWidthFloat(dt.hint)) + 16;
      const bubble = new Rectangle(dt.pos.x + 14, dt.pos.y - 26, w, 20).constrainedWithin(this.getLocalBounds());
      g.setColour(theme.accent);
      theme.fillBox(g, bubble.toFloat(), 4);
      g.setColour(theme.background);
      g.drawText(dt.hint, bubble, Justification.centred, false);
    }
  }
}
