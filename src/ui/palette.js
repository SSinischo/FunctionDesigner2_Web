// Port of src/ui/Palette.{h,cpp}: the block palette (group tiles, the open group's blocks, search).
import * as theme from './theme.js';
import { Component, MouseCursor, getDesktop } from './juce/component.js';
import { Rectangle, Point } from './juce/geometry.js';
import { Path, PathStrokeType, Justification } from './juce/graphics.js';
import { TextEditor, Viewport, PopupMenu, PopupMenuOptions, TextLayout } from './juce/widgets.js';
import { Library, Category, categoryName, isSoundCategory } from '../core/library.js';
import { parseFormula } from '../core/parser.js';
import { formatNumber, toText } from '../core/printer.js';
import { firstEmpty } from '../core/node.js';
import { InsertItem, InsertKind } from '../core/edits.js';

const sep = '\u001f';

function inputsText(args) {
  let s = '';
  for (const a of args) {
    s += '\n  ' + a.name;
    if (a.description) s += ': ' + a.description;
    s += '  (default ' + a.defaultExpr + ')';
  }
  return s;
}

const usageHint = '\n\nClick: apply to the selected node.  Drag: drop onto any node.\n'
  + 'Functions wrap what they land on; values replace it. Hold Alt to replace instead of wrap.';

export function encodeItem(item) {
  return 'item' + sep + item.kind + sep + item.name + sep + item.value.toFixed(10) + sep + (item.snippet ? toText(item.snippet) : '');
}

/** Drag-and-drop descriptions for a node dragged out of the tree: its id, or 0 if it isn't one. */
const nodeDragPrefix = 'node|';
export function encodeNodeDrag(nodeId) { return nodeDragPrefix + nodeId; }
export function parseNodeDrag(description) {
  const s = String(description);
  if (!s.startsWith(nodeDragPrefix)) return 0;
  return parseInt(s.slice(nodeDragPrefix.length), 10) || 0;
}

export function decodeItem(description) {
  const parts = String(description).split(sep);
  if (parts.length < 5 || parts[0] !== 'item') return null;
  const item = new InsertItem();
  item.kind = parseInt(parts[1], 10);
  item.name = parts[2];
  item.value = parseFloat(parts[3]) || 0;
  if (item.kind === InsertKind.Snippet) {
    const parsed = parseFormula(parts[4]);
    if (!parsed.ok()) return null;
    item.snippet = parsed.root;
  }
  return item;
}

const entry = (o) => ({ label: '', group: '', tooltip: '', colour: theme.text, item: new InsertItem(), sound: false, userBlock: -1, newParameter: false, ...o });

export function buildPaletteEntries(doc) {
  const lib = Library.instance();
  const out = [];
  const addFunction = (f, group) => {
    let tooltip = f.signature() + '\n' + f.description;
    if (f.args.length) tooltip += '\n\nInputs:' + inputsText(f.args);
    if (f.isBlock()) tooltip += '\n\nInside: ' + f.body;
    tooltip += usageHint;
    out.push(entry({ label: f.name, group, colour: theme.forCategory(f.category), item: InsertItem.function(f.name), sound: isSoundCategory(f.category), tooltip }));
  };
  for (const cat of [Category.Oscillator, Category.Shaper, Category.Combiner, Category.Motion, Category.Phase, Category.Spectral, Category.Effect, Category.Layer])
    for (const f of lib.functions()) if (f.category === cat && !f.isSample) addFunction(f, categoryName(cat));
  for (const v of lib.variables()) {
    out.push(entry({
      label: v.name,
      group: v.isConstant ? 'Numbers' : (v.live ? 'Playing' : (v.category === Category.Layer ? categoryName(Category.Layer) : 'Variables')),
      sound: v.category === Category.Layer, colour: theme.forCategory(v.category), item: InsertItem.variable(v.name),
      tooltip: v.name + '\n' + v.description + usageHint,
    }));
  }
  for (const n of [1.0, 0.5, 2.0, 0.25]) {
    const label = formatNumber(n);
    out.push(entry({ label, group: 'Numbers', colour: theme.numberColour, item: InsertItem.number(n),
      tooltip: 'The number ' + label + '. Double-click it in the tree to type another value; right-click > Make parameter to give it a knob.' + usageHint }));
  }
  for (const o of lib.operators()) {
    if (o.category === Category.Logic) continue;
    out.push(entry({ label: o.arity === 1 ? o.display + 'x' : o.display, group: 'Operators', colour: theme.forCategory(o.category),
      item: InsertItem.op(o.symbol), tooltip: o.label + '\n' + o.description + usageHint }));
  }
  for (const f of lib.functions()) if (f.category === Category.Math) addFunction(f, 'Functions');
  for (const f of lib.functions()) if (f.category === Category.Logic) addFunction(f, 'Logic');
  for (const o of lib.operators()) {
    if (o.category !== Category.Logic) continue;
    out.push(entry({ label: o.display, group: 'Logic', colour: theme.forCategory(o.category), item: InsertItem.op(o.symbol),
      tooltip: o.label + '\n' + o.description + usageHint }));
  }
  for (const s of doc.state.slots) {
    if (!s.inUse()) continue;
    out.push(entry({ label: s.name, group: 'Parameters', colour: theme.paramColour, item: InsertItem.param(s.name),
      tooltip: "Parameter '" + s.name + "' (" + formatNumber(s.minValue) + ' to ' + formatNumber(s.maxValue) + '), controlled by its knob in the Parameters panel.' + usageHint }));
  }
  out.push(entry({ label: '+ new', group: 'Parameters', colour: theme.paramColour, newParameter: true,
    tooltip: 'Create a new parameter with a knob. Tip: right-click any number in the tree > Make parameter.' }));
  doc.userBlocks.forEach((b, i) => {
    const parsed = parseFormula(b.formula);
    if (!parsed.ok()) return;
    out.push(entry({ label: b.name, group: 'My blocks', colour: theme.myBlocksColour, item: InsertItem.fromSnippet(parsed.root), userBlock: i,
      tooltip: b.name + ' = ' + b.formula + (firstEmpty(parsed.root) ? '\nWraps what you drop it on (fills its first _).' : '\nReplaces what you drop it on.') + '\nRight-click to delete.' }));
  });
  return out;
}

export const Icon = Object.freeze({ Sine: 0, Shaper: 1, Combine: 2, Motion: 3, Phase: 4, Spectral: 5, Layers: 6, Filter: 7, Ramp: 8, Keys: 9, Hash: 10, Plus: 11, Curve: 12, Diamond: 13, Knob: 14, Star: 15 });

let groupsCache = null, builtFor = '';
export function paletteGroups() {
  if (groupsCache && builtFor === theme.style.id + (theme.accent ? theme.accent.toString() : '')) return groupsCache;
  builtFor = theme.style.id + (theme.accent ? theme.accent.toString() : '');
  const G = (name, description, colour, icon, tier) => ({ name, description, colour, icon, tier });
  const fc = theme.forCategory;
  groupsCache = [
    G(categoryName(Category.Oscillator), 'Basic wave shapes to start from.', fc(Category.Oscillator), Icon.Sine, 0),
    G(categoryName(Category.Shaper), 'Bend, fold, clip and crush a wave to add harmonics.', fc(Category.Shaper), Icon.Shaper, 0),
    G(categoryName(Category.Combiner), 'Blend, multiply or morph between two waves.', fc(Category.Combiner), Icon.Combine, 0),
    G(categoryName(Category.Motion), 'Make the wave move across the frames of the wavetable.', fc(Category.Motion), Icon.Motion, 0),
    G(categoryName(Category.Phase), 'Change how the wave travels through its cycle: FM, sync, warp.', fc(Category.Phase), Icon.Phase, 0),
    G(categoryName(Category.Spectral), 'Shape the harmonics: filters, formants and falloff.', fc(Category.Spectral), Icon.Spectral, 0),
    G(categoryName(Category.Effect), 'Filters, phaser and flanger on each frame of the wave. Plug frame into their cutoff, '
      + 'center or time and they sweep as each note moves through the wavetable.', fc(Category.Effect), Icon.Filter, 0),
    G(categoryName(Category.Layer), 'Put a harmonic, wave or effect on your sound only where you want it across the wavetable, '
      + 'with a curve you draw (add, subtract, blend, multiply, FM). Easiest from the Layers view.', fc(Category.Layer), Icon.Layers, 0),
    G('Variables', 'The inputs every formula reads from: where you are in the wave, the frame, the harmonic.', fc(Category.Variable), Icon.Ramp, 1),
    G('Playing', 'Live values that follow what you play: note, velocity, envelope, LFO and mod wheel.', theme.playingColour, Icon.Keys, 1),
    G('Numbers', 'Constants (pi, tau, e) and handy numbers.', fc(Category.Constant), Icon.Hash, 1),
    G('Operators', 'Add, subtract, multiply, divide, wrap and power.', fc(Category.Operator), Icon.Plus, 1),
    G('Functions', 'Math functions: trig, rounding, logs, min and max, clamp, smoothstep, noise.', fc(Category.Math), Icon.Curve, 1),
    G('Logic', 'Comparisons and conditions: if, and, or, odd, even.', fc(Category.Logic), Icon.Diamond, 1),
    G('Parameters', 'Your knobs. Drag one into the formula to control that part with its knob.', theme.paramColour, Icon.Knob, 2),
    G('My blocks', 'Parts of formulas you saved with Save... in the inspector.', theme.myBlocksColour, Icon.Star, 2),
  ];
  return groupsCache;
}

export function findPaletteGroup(name) { return paletteGroups().find((g) => g.name === name) || null; }
function groupIndex(name) { return paletteGroups().findIndex((g) => g.name === name); }

export function drawPaletteIcon(g, icon, area, colour) {
  const side = Math.min(area.w, area.h);
  const r = area.withSizeKeepingCentre(side, side);
  const pt = (x, y) => new Point(r.x + x * r.w, r.y + y * r.h);
  const box = (x0, y0, x1, y1) => Rectangle.fromPoints(pt(x0, y0), pt(x1, y1));
  const stroke = new Path(), fill = new Path();
  const poly = (points, close = false) => {
    points.forEach(([x, y], i) => { const p = pt(x, y); if (i === 0) stroke.startNewSubPath(p.x, p.y); else stroke.lineTo(p.x, p.y); });
    if (close) stroke.closeSubPath();
  };
  const cubic = (a, b, c) => { const p1 = pt(...a), p2 = pt(...b), p3 = pt(...c); stroke.cubicTo(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y); };
  const move = (x, y) => { const p = pt(x, y); stroke.startNewSubPath(p.x, p.y); };
  const line = (x, y) => { const p = pt(x, y); stroke.lineTo(p.x, p.y); };
  const quad = (a, b) => { const p1 = pt(...a), p2 = pt(...b); stroke.quadraticTo(p1.x, p1.y, p2.x, p2.y); };
  switch (icon) {
    case Icon.Sine:
      for (let i = 0; i <= 24; ++i) { const t = i / 24; const p = pt(0.08 + 0.84 * t, 0.5 - 0.32 * Math.sin(2 * Math.PI * t)); if (i === 0) stroke.startNewSubPath(p.x, p.y); else stroke.lineTo(p.x, p.y); }
      break;
    case Icon.Shaper:
      poly([[0.1, 0.5], [0.9, 0.5]]); poly([[0.5, 0.1], [0.5, 0.9]]);
      for (let i = 0; i <= 20; ++i) { const x = -1 + 2 * i / 20; const q = pt(0.5 + 0.4 * x, 0.5 - 0.36 * Math.tanh(2.4 * x)); if (i === 0) stroke.startNewSubPath(q.x, q.y); else stroke.lineTo(q.x, q.y); }
      break;
    case Icon.Combine:
      stroke.addEllipse(box(0.12, 0.12, 0.88, 0.88)); poly([[0.5, 0.28], [0.5, 0.72]]); poly([[0.28, 0.5], [0.72, 0.5]]);
      break;
    case Icon.Motion:
      for (let f = 0; f < 3; ++f) { const ox = 0.08 + 0.12 * f, oy = 0.66 - 0.18 * f; move(ox, oy); cubic([ox + 0.16, oy - 0.3], [ox + 0.36, oy + 0.12], [ox + 0.56, oy - 0.08]); }
      break;
    case Icon.Phase: {
      stroke.addEllipse(box(0.12, 0.12, 0.88, 0.88)); poly([[0.5, 0.5], [0.88, 0.5]]); poly([[0.5, 0.5], [0.77, 0.23]]);
      const c = pt(0.5, 0.5);
      stroke.addCentredArc(c.x, c.y, side * 0.2, side * 0.2, 0, Math.PI / 4, Math.PI / 2, true);
      break;
    }
    case Icon.Spectral: {
      const heights = [0.72, 0.52, 0.36, 0.2];
      for (let i = 0; i < 4; ++i) { const x = 0.1 + 0.215 * i; fill.addRoundedRectangle(box(x, 0.86 - heights[i], x + 0.15, 0.86), side * 0.04); }
      break;
    }
    case Icon.Filter:
      move(0.08, 0.42); line(0.42, 0.42); cubic([0.54, 0.42], [0.54, 0.16], [0.6, 0.16]); cubic([0.68, 0.16], [0.7, 0.84], [0.92, 0.86]);
      break;
    case Icon.Layers:
      poly([[0.5, 0.12], [0.9, 0.32], [0.5, 0.52], [0.1, 0.32]], true); poly([[0.1, 0.5], [0.5, 0.7], [0.9, 0.5]]); poly([[0.1, 0.68], [0.5, 0.88], [0.9, 0.68]]);
      break;
    case Icon.Ramp: poly([[0.08, 0.8], [0.6, 0.2], [0.6, 0.8], [0.92, 0.43]]); break;
    case Icon.Keys:
      stroke.addRoundedRectangle(box(0.1, 0.2, 0.9, 0.8), side * 0.06); poly([[0.367, 0.55], [0.367, 0.8]]); poly([[0.633, 0.55], [0.633, 0.8]]);
      fill.addRectangle(box(0.3, 0.2, 0.43, 0.56)); fill.addRectangle(box(0.57, 0.2, 0.7, 0.56));
      break;
    case Icon.Hash:
      poly([[0.12, 0.3], [0.88, 0.26]]); move(0.36, 0.28); quad([0.36, 0.66], [0.24, 0.86]); move(0.64, 0.27); line(0.64, 0.74); quad([0.66, 0.86], [0.8, 0.8]);
      break;
    case Icon.Plus: poly([[0.5, 0.14], [0.5, 0.86]]); poly([[0.14, 0.5], [0.86, 0.5]]); break;
    case Icon.Curve:
      move(0.78, 0.16); cubic([0.66, 0.06], [0.52, 0.12], [0.5, 0.3]); line(0.44, 0.72); cubic([0.42, 0.9], [0.28, 0.94], [0.2, 0.84]); poly([[0.3, 0.42], [0.7, 0.42]]);
      break;
    case Icon.Diamond: poly([[0.5, 0.1], [0.9, 0.5], [0.5, 0.9], [0.1, 0.5]], true); break;
    case Icon.Knob: stroke.addEllipse(box(0.14, 0.14, 0.86, 0.86)); poly([[0.5, 0.5], [0.73, 0.27]]); break;
    case Icon.Star: {
      const c = pt(0.5, 0.54), inner = side * 0.19, outer = side * 0.45;
      for (let i = 0; i < 10; ++i) {
        const a = Math.PI * i / 5, rr = i % 2 === 0 ? outer : inner;
        const x = c.x + rr * Math.sin(a), y = c.y - rr * Math.cos(a);
        if (i === 0) fill.startNewSubPath(x, y); else fill.lineTo(x, y);
      }
      fill.closeSubPath();
      break;
    }
  }
  g.setColour(colour);
  if (!stroke.isEmpty()) g.strokePath(stroke, new PathStrokeType(Math.max(1.2, side * 0.09), PathStrokeType.curved, PathStrokeType.rounded));
  if (!fill.isEmpty()) g.fillPath(fill);
}

function drawSearchIcon(g, r, colour) {
  const s = Math.min(r.w, r.h);
  r = r.withSizeKeepingCentre(s, s);
  const p = new Path();
  p.addEllipse(r.x + r.w * 0.12, r.y + r.h * 0.12, r.w * 0.52, r.h * 0.52);
  p.startNewSubPath(r.x + r.w * 0.56, r.y + r.h * 0.56);
  p.lineTo(r.x + r.w * 0.88, r.y + r.h * 0.88);
  g.setColour(colour);
  g.strokePath(p, new PathStrokeType(1.6, PathStrokeType.curved, PathStrokeType.rounded));
}

class List extends Component {
  constructor(proc) {
    super('paletteList');
    this.proc = proc;
    this.entries = []; this.placed = []; this.headers = [];
    this.showHeaders = false; this.showIntro = true; this.intro = ''; this.emptyHint = '';
    this.introLayout = null; this.introHeight = 0;
    this.hovered = -1; this.pressed = -1; this.dragStarted = false;
    this.onHover = null; this.onHoverEnd = null;
  }
  setEntries(entries, withHeaders, intro, hint) {
    this.entries = entries; this.showHeaders = withHeaders; this.intro = intro; this.emptyHint = hint;
    this.hovered = this.pressed = -1;
    this.onHoverEnd?.();
    this.layout(this.getWidth());
  }
  findPlacedByLabel(label) {
    for (const pl of this.placed) if (this.entries[pl.entry].label === label) return { entry: this.entries[pl.entry], bounds: pl.bounds };
    return null;
  }
  getEntries() { return this.entries; }
  setShowIntro(b) { this.showIntro = b; }
  setHint(h) { if (h !== this.emptyHint) { this.emptyHint = h; this.repaint(); } }
  sectionTop(group) { const h = this.headers.find((x) => x.group === group); return h ? Math.max(0, h.bounds.y - 4) : -1; }
  layout(width) {
    this.placed = []; this.headers = [];
    width = Math.max(120, width);
    let y = 4;
    this.introHeight = 0;
    if (this.showIntro && this.intro) {
      this.introLayout = TextLayout.create([{ text: this.intro, font: theme.font(11.5), colour: theme.textDim }], width - 8);
      this.introHeight = Math.ceil(this.introLayout.getHeight());
      y += this.introHeight + 8;
    }
    const pillFont = theme.font(13);
    const pillH = theme.scaledInt(25), pillPad = theme.scaledInt(18), hdrH = theme.scaledInt(18);
    const top = y;
    let x = 4, currentGroup = '';
    this.entries.forEach((e, i) => {
      if (this.showHeaders && (i === 0 || e.group !== currentGroup)) {
        if (i > 0) y += pillH + 9;
        this.headers.push({ group: e.group, bounds: new Rectangle(4, y, width - 8, hdrH) });
        y += hdrH + 4;
        x = 4;
      }
      currentGroup = e.group;
      const w = Math.min(width - 8, Math.ceil(pillFont.getStringWidthFloat(e.label)) + pillPad);
      if (x + w > width - 4 && x > 4) { x = 4; y += pillH + 4; }
      this.placed.push({ entry: i, bounds: new Rectangle(x, y, w, pillH) });
      x += w + 5;
    });
    this.setSize(width, this.entries.length === 0 ? top + 120 : y + pillH + 8);
    this.repaint();
  }
  paint(g) {
    if (this.introHeight > 0) this.introLayout.draw(g, new Rectangle(4, 4, this.getWidth() - 8, this.introHeight));
    const iconW = theme.scaledInt(16);
    for (const h of this.headers) {
      const group = findPaletteGroup(h.group);
      const colour = group ? group.colour : theme.textDim;
      const r = h.bounds.clone();
      if (group) drawPaletteIcon(g, group.icon, r.removeFromLeft(iconW).toFloat().reduced(1.5), colour);
      r.removeFromLeft(6);
      g.setColour(colour);
      g.setFont(theme.font(11.5, true));
      g.drawText(h.group, r, Justification.centredLeft, true);
      g.setColour(colour.withAlpha(0.25));
      g.drawHorizontalLine(h.bounds.getBottom(), h.bounds.x, h.bounds.getRight());
    }
    g.setFont(theme.font(13));
    for (const p of this.placed) {
      const e = this.entries[p.entry];
      const over = p.entry === this.hovered;
      const r = p.bounds.toFloat().reduced(0.5);
      g.setColour(e.colour.withAlpha(over ? 0.34 : 0.17)); theme.fillBox(g, r, 6);
      g.setColour(e.colour.withAlpha(over ? 0.95 : 0.5)); theme.strokeBox(g, r, 6, 1);
      g.setColour(e.colour.brighter(over ? 0.6 : 0.35));
      g.drawText(e.label, p.bounds.reduced(4, 0), Justification.centred, true);
    }
    if (this.entries.length === 0 && this.emptyHint) {
      g.setColour(theme.textFaint);
      g.setFont(theme.font(12.5));
      g.drawFittedText(this.emptyHint, this.getLocalBounds().withTrimmedTop(this.introHeight > 0 ? this.introHeight + 12 : 8).reduced(10, 4),
        Justification.centredTop, 8, 1.0);
    }
  }
  entryAt(p) { for (const pl of this.placed) if (pl.bounds.contains(p)) return pl.entry; return -1; }
  boundsForEntry(i) { for (const pl of this.placed) if (pl.entry === i) return pl.bounds; return new Rectangle(); }
  mouseMove(e) {
    const i = this.entryAt(e.getPosition());
    if (i !== this.hovered) {
      this.hovered = i;
      this.setMouseCursor(i >= 0 ? MouseCursor.PointingHandCursor : MouseCursor.NormalCursor);
      this.repaint();
      if (i >= 0) this.onHover?.(this.entries[i], this.boundsForEntry(i)); else this.onHoverEnd?.();
    }
  }
  mouseExit() { this.hovered = -1; this.repaint(); this.onHoverEnd?.(); }
  mouseDown(e) {
    this.onHoverEnd?.();
    this.pressed = this.entryAt(e.getPosition());
    this.dragStarted = false;
    if (this.pressed >= 0 && e.mods.isPopupMenu()) {
      const en = this.entries[this.pressed];
      if (en.userBlock >= 0) {
        const m = new PopupMenu();
        m.addItem(1, "Delete block '" + en.label + "'");
        const index = en.userBlock;
        m.showMenuAsync(new PopupMenuOptions(), (r) => { if (r === 1) this.proc.deleteUserBlock(index); });
      }
      this.pressed = -1;
    }
  }
  mouseDrag(e) {
    if (this.pressed < 0 || this.dragStarted || e.getDistanceFromDragStart() < 5) return;
    const en = this.entries[this.pressed];
    if (en.newParameter) return;
    const d = getDesktop();
    this.dragStarted = true;
    const bounds = this.boundsForEntry(this.pressed);
    const img = new Component();
    img.setSize(Math.max(1, bounds.w), Math.max(1, bounds.h));
    img.paint = (g) => {
      const r = bounds.withZeroOrigin().toFloat().reduced(0.5);
      g.setColour(en.colour.withAlpha(0.85)); theme.fillBox(g, r, 6);
      g.setColour(theme.background); g.setFont(theme.font(13, true));
      g.drawText(en.label, bounds.withZeroOrigin(), Justification.centred, false);
    };
    const snap = img.createComponentSnapshot();
    d.startDragging(encodeItem(en.item), this, snap);
    const o = this.getScreenPosition();
    d.drag.offset = new Point(d.mouseX - (o.x + bounds.x), d.mouseY - (o.y + bounds.y));
  }
  mouseUp(e) {
    if (this.pressed >= 0 && !this.dragStarted && this.entryAt(e.getPosition()) === this.pressed) {
      const en = this.entries[this.pressed];
      if (en.newParameter) this.proc.createParameter('p');
      else this.proc.applyItem(0, en.item, e.mods.isAltDown());
    }
    this.pressed = -1;
    this.dragStarted = false;
  }
}

class Tiles extends Component {
  constructor() {
    super('paletteTiles');
    this.states = []; this.rects = []; this.open = -1; this.hovered = -1; this.searching = false; this.compact = false;
    this.onClick = null; this.onHover = null;
  }
  isCompact() { return this.compact; }
  setState(states, openIndex, searching) { this.states = states; this.open = openIndex; this.searching = searching; this.repaint(); }
  setCompact(c) { this.compact = c; this.rects = Tiles.computeLayout(this.getWidth(), c); this.repaint(); }
  heightFor(width, compact) { let h = 0; for (const r of Tiles.computeLayout(width, compact)) h = Math.max(h, r.getBottom()); return h; }
  resized() { this.setCompact(this.compact); }
  paint(g) {
    const groups = paletteGroups();
    for (let i = 0; i < this.rects.length && i < groups.length; ++i) {
      const group = groups[i];
      const count = i < this.states.length ? this.states[i].count : 0;
      const isOpen = i === this.open, over = i === this.hovered;
      const dim = this.searching && count === 0;
      const bounds = this.rects[i];
      const r = bounds.toFloat().reduced(0.5);
      if (dim) { g.saveState(); g.ctx.globalAlpha *= 0.35; }
      g.setColour(isOpen ? group.colour.withAlpha(0.24) : theme.panelRaised.brighter(over && !dim ? 0.15 : 0)); theme.fillBox(g, r, 5);
      g.setColour(isOpen ? group.colour.withAlpha(0.9) : over && !dim ? group.colour.withAlpha(0.6) : theme.outline);
      theme.strokeBox(g, r, 5, isOpen ? 1.4 : 1);
      if (this.compact) {
        const ic = theme.scaled(16);
        drawPaletteIcon(g, group.icon, bounds.toFloat().withSizeKeepingCentre(ic, ic), group.colour);
        if (this.searching && count > 0) {
          g.setColour(theme.text); g.setFont(theme.font(9.5, true));
          g.drawText(String(count), bounds.reduced(3, 1), Justification.topRight, false);
        }
      } else {
        const inner = bounds.reduced(3);
        const iconBox = inner.removeFromLeft(inner.h).toFloat();
        g.setColour(group.colour.withAlpha(0.16)); theme.fillBox(g, iconBox, 3.5);
        drawPaletteIcon(g, group.icon, iconBox.reduced(2.5), group.colour);
        inner.removeFromLeft(6);
        if (this.searching && count > 0) {
          const badgeText = String(count);
          const badge = inner.removeFromRight(badgeText.length * theme.scaledInt(7) + theme.scaledInt(8)).reduced(0, 2).toFloat();
          g.setColour(group.colour.withAlpha(0.35)); theme.fillBox(g, badge, badge.h * 0.5);
          g.setColour(theme.text); g.setFont(theme.font(10.5, true));
          g.drawText(badgeText, badge, Justification.centred, false);
          inner.removeFromRight(3);
        }
        g.setColour(isOpen ? theme.text : theme.text.withAlpha(0.82));
        g.setFont(theme.font(12, isOpen));
        g.drawFittedText(group.name, inner, Justification.centredLeft, 1, 0.8);
      }
      if (dim) g.restoreState();
    }
  }
  getTooltip() { const i = this.tileAt(this.getMouseXYRelative()); return i >= 0 && i < this.states.length ? this.states[i].tooltip : ''; }
  mouseMove(e) {
    const i = this.tileAt(e.getPosition());
    if (i !== this.hovered) {
      this.hovered = i;
      this.setMouseCursor(i >= 0 ? MouseCursor.PointingHandCursor : MouseCursor.NormalCursor);
      this.repaint();
      this.onHover?.(i);
    }
  }
  mouseExit() { this.hovered = -1; this.repaint(); this.onHover?.(-1); }
  mouseUp(e) { const i = this.tileAt(e.getPosition()); if (i >= 0 && !e.mouseWasDraggedSinceMouseDown()) this.onClick?.(i); }
  static computeLayout(width, compact) {
    const groups = paletteGroups();
    const gap = 3, cellH = compact ? theme.scaledInt(24) : theme.scaledInt(22), tierGap = compact ? 2 : 5;
    const cols = compact ? Math.max(1, Math.trunc((width + gap) / (theme.scaledInt(26) + gap))) : 2;
    const cellW = Math.max(1, Math.trunc((width - (cols - 1) * gap) / cols));
    let tierRows = true;
    if (compact) {
      const perTier = new Map();
      for (const g of groups) perTier.set(g.tier, (perTier.get(g.tier) || 0) + 1);
      let tierRowCount = 0;
      for (const n of perTier.values()) tierRowCount += Math.trunc((n + cols - 1) / cols);
      tierRows = tierRowCount <= Math.trunc((groups.length + cols - 1) / cols);
    }
    const out = [];
    let col = 0, y = 0, tier = groups.length ? groups[0].tier : 0;
    for (const g of groups) {
      if (tierRows && g.tier !== tier) { tier = g.tier; col = 0; y += cellH + gap + tierGap; }
      else if (col === cols) { col = 0; y += cellH + gap; }
      const x = col * (cellW + gap);
      out.push(new Rectangle(x, y, col === cols - 1 ? width - x : cellW, cellH));
      ++col;
    }
    return out;
  }
  tileAt(p) {
    for (let i = 0; i < this.rects.length; ++i)
      if (this.rects[i].contains(p)) {
        if (this.searching && (i >= this.states.length || this.states[i].count === 0)) return -1;
        return i;
      }
    return -1;
  }
}

const drawerHeaderHeight = () => theme.scaledInt(24);
const kMinDrawerHeight = 150, kMinIntroListHeight = 140;
const closedHint = 'Pick a group above to see its blocks, or search.\n\nClick a block to apply it to the selected node, or drag it onto any node in the tree.';

export class Palette extends Component {
  constructor(proc) {
    super('palette');
    this.proc = proc;
    this.allEntries = []; this.openGroup = -1; this.hoveredTile = -1; this.resultCount = 0; this.drawerHeader = new Rectangle();
    this.onHoverEntry = null; this.onHoverEnd = null;
    this.list = new List(proc);
    this.list.onHover = (en, b) => this.onHoverEntry?.(en, this.getLocalArea(this.list, b), false);
    this.list.onHoverEnd = () => this.onHoverEnd?.();
    this.tiles = new Tiles();
    this.tiles.onClick = (i) => this.tileClicked(i);
    this.tiles.onHover = (i) => this.tileHovered(i);
    this.addAndMakeVisible(this.tiles);
    this.search = new TextEditor();
    this.search.setTextToShowWhenEmpty("Search (try 'bright')", theme.textFaint);
    this.search.setFont(theme.font(13));
    this.search.setTooltip('Search every group by name or description. Enter applies the first match to the selected node; Escape clears.');
    this.search.onTextChange = () => { this.refresh(); this.viewport.setViewPosition(0, 0); };
    this.search.onReturnKey = () => this.searchReturn();
    this.search.onEscapeKey = () => this.search.setText('', true);
    this.addAndMakeVisible(this.search);
    this.viewport = new Viewport();
    this.viewport.setViewedComponent(this.list);
    this.viewport.setScrollBarsShown(true, false);
    this.viewport.setScrollBarThickness(8);
    this.addAndMakeVisible(this.viewport);
    this.listener = { documentChanged: () => this.documentChanged() };
    proc.addListener(this.listener);
    this.documentChanged();
  }
  searching() { return this.search.getText().trim() !== ''; }
  documentChanged() { this.allEntries = buildPaletteEntries(this.proc.document()); this.refresh(); }
  refresh() {
    const groups = paletteGroups();
    const filter = this.search.getText().trim().toLowerCase();
    const isSearching = filter !== '';
    const matches = groups.map(() => []), labels = groups.map(() => []);
    for (const e of this.allEntries) {
      const gi = groupIndex(e.group);
      if (gi < 0) continue;
      labels[gi].push(e.label);
      if (!isSearching || e.label.toLowerCase().includes(filter) || e.group.toLowerCase().includes(filter) || e.tooltip.toLowerCase().includes(filter))
        matches[gi].push(e);
    }
    const states = groups.map((g, i) => {
      let names = labels[i];
      if (names.length > 14) names = names.slice(0, 14).concat(['...']);
      return { count: matches[i].length,
        tooltip: g.name + '\n' + g.description + (names.length ? '\n\n' + names.join(', ') : '') + (isSearching ? '\n\nClick to jump to its matches.' : '\n\nClick to open or close.') };
    });
    if (isSearching) {
      const shown = matches.flat();
      this.resultCount = shown.length;
      this.list.setEntries(shown, true, '', "Nothing matches '" + this.search.getText().trim() + "'.");
    } else if (this.openGroup >= 0 && this.openGroup < groups.length) {
      const group = groups[this.openGroup];
      const hint = group.name === 'My blocks'
        ? 'Nothing saved yet.\n\nSelect part of the formula in the tree and click Save... in the inspector to keep it here.' : 'Nothing here yet.';
      this.list.setEntries(matches[this.openGroup].slice(), false, group.description, hint);
    } else {
      this.openGroup = -1;
      this.list.setEntries([], false, '', closedHint);
    }
    this.tiles.setState(states, isSearching ? -1 : this.openGroup, isSearching);
    this.resized();
    this.repaint();
  }
  showGroup(name) {
    this.onHoverEnd?.();
    this.search.setText('', false);
    this.openGroup = groupIndex(name);
    this.refresh();
    this.viewport.setViewPosition(0, 0);
  }
  previewEntry(label, immediate = true) {
    if (!label) { this.onHoverEnd?.(); return false; }
    const found = this.list.findPlacedByLabel(label);
    if (!found) return false;
    this.onHoverEntry?.(found.entry, this.getLocalArea(this.list, found.bounds), immediate);
    return true;
  }
  tileClicked(index) {
    if (this.searching()) {
      const y = this.list.sectionTop(paletteGroups()[index].name);
      if (y >= 0) this.viewport.setViewPosition(0, y);
      return;
    }
    this.openGroup = this.openGroup === index ? -1 : index;
    this.refresh();
    this.viewport.setViewPosition(0, 0);
  }
  tileHovered(index) {
    this.hoveredTile = index;
    if (this.searching()) return;
    if (this.openGroup < 0) {
      const group = index >= 0 ? paletteGroups()[index] : null;
      this.list.setHint(group ? group.name + '\n' + group.description + '\n\nClick to open it.' : closedHint);
    } else this.repaint(this.drawerHeader);
  }
  searchReturn() {
    if (!this.searching()) return;
    for (const e of this.list.getEntries()) if (!e.newParameter) { this.proc.applyItem(0, e.item, false); return; }
  }
  mouseUp(e) {
    if (!this.drawerHeader.contains(e.getPosition())) return;
    if (this.searching()) this.search.setText('', true);
    else { this.openGroup = -1; this.refresh(); }
  }
  lookAndFeelChanged() {
    this.search.setFont(theme.font(13));
    this.resized();
    this.repaint();
  }
  paint(g) {
    theme.drawPanel(g, this.getLocalBounds());
    g.setColour(theme.outline);
    g.drawVerticalLine(this.getWidth() - 1, 0, this.getHeight());
    theme.drawSectionTitle(g, this.getLocalBounds().reduced(10, 6).removeFromTop(theme.scaledInt(26)).removeFromLeft(theme.sectionTitleWidth('Blocks') + 2), 'Blocks');
    if (this.drawerHeader.isEmpty()) return;
    const isSearching = this.searching();
    const preview = !isSearching && this.tiles.isCompact() && this.hoveredTile >= 0 && this.hoveredTile !== this.openGroup;
    const shownGroup = preview ? this.hoveredTile : this.openGroup;
    const group = !isSearching && shownGroup >= 0 ? paletteGroups()[shownGroup] : null;
    const colour = group ? group.colour : theme.accentBlue;
    const r = this.drawerHeader.toFloat().reduced(0.5);
    g.setColour(colour.withAlpha(preview ? 0.07 : 0.14)); theme.fillBox(g, r, 5);
    g.setColour(colour.withAlpha(preview ? 0.3 : 0.45)); theme.strokeBox(g, r, 5, 1);
    const area = this.drawerHeader.reduced(6, 0);
    const ic = theme.scaled(14);
    const iconArea = area.removeFromLeft(theme.scaledInt(16)).toFloat().withSizeKeepingCentre(ic, ic);
    area.removeFromLeft(6);
    const action = area.removeFromRight(theme.scaledInt(42));
    g.setColour(theme.textDim); g.setFont(theme.font(11));
    g.drawText(isSearching ? 'clear' : preview ? 'open' : 'close', action, Justification.centredRight, false);
    if (group) {
      drawPaletteIcon(g, group.icon, iconArea, colour);
      g.setColour(preview ? colour : colour.brighter(0.3));
      g.setFont(theme.font(12.5, !preview));
      g.drawText(preview ? group.name : group.name + '  (' + this.list.getEntries().length + ')', area, Justification.centredLeft, true);
    } else {
      drawSearchIcon(g, iconArea, colour);
      g.setColour(theme.text); g.setFont(theme.font(12.5, true));
      g.drawText(this.resultCount + (this.resultCount === 1 ? ' match' : ' matches'), area, Justification.centredLeft, true);
    }
  }
  resized() {
    const area = this.getLocalBounds().reduced(8, 6);
    const top = area.removeFromTop(theme.scaledInt(26));
    top.removeFromLeft(theme.sectionTitleWidth('Blocks') + 10);
    this.search.setBounds(top);
    area.removeFromTop(6);
    const drawerOpen = this.searching() || this.openGroup >= 0;
    const width = area.w;
    const namedHeight = this.tiles.heightFor(width, false), compactHeight = this.tiles.heightFor(width, true);
    const hdrH = drawerHeaderHeight();
    const compact = drawerOpen ? area.h - namedHeight - 6 - hdrH - 4 < kMinDrawerHeight : namedHeight > area.h;
    this.tiles.setBounds(area.removeFromTop(compact ? compactHeight : namedHeight));
    this.tiles.setCompact(compact);
    area.removeFromTop(6);
    if (drawerOpen) { this.drawerHeader = area.removeFromTop(hdrH); area.removeFromTop(4); }
    else this.drawerHeader = new Rectangle();
    this.viewport.setBounds(area);
    this.list.setShowIntro(area.h >= kMinIntroListHeight);
    this.list.layout(area.w - this.viewport.getScrollBarThickness());
    this.viewport.updateVisibleArea();
  }
}
