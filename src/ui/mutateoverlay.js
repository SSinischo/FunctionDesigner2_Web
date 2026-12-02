// Port of src/ui/MutateOverlay.{h,cpp}: a grid of variations to audition, keep, morph to or breed from.
import * as theme from './theme.js';
import { Component, KeyPress, callAsync } from './juce/component.js';
import { Rectangle } from './juce/geometry.js';
import { Path, PathStrokeType, Justification } from './juce/graphics.js';
import { Button, TextButton, Slider, SliderAttachment, PopupMenu, PopupMenuOptions, ColourIds as CI } from './juce/widgets.js';
import { Category } from '../core/library.js';
import { toText } from '../core/printer.js';
import { NodeKind, cloneTree, findNode, drawnNodes, curvesToString } from '../core/node.js';
import {
  SweepShape, SweepProfile, MutateFocus, MutateOptions, kPreviewFrames, kFingerprintSize, sweepProfileAt, retargetVariation, mutate, previewOf,
} from '../core/mutator.js';
import { AuditionUse } from '../plugin/processor.js';
import { ids } from '../plugin/parameters.js';

const kFocusWidth = 0.16;
const jlimit = (lo, hi, v) => Math.min(hi, Math.max(lo, v));
const fixed2 = (v) => Number(v).toFixed(2);

function colourForCategory(c) {
  if (c === 'NEW') return theme.accent;
  if (c === 'SHAPER') return theme.forCategory(Category.Shaper);
  if (c === 'PHASE') return theme.forCategory(Category.Phase);
  if (c === 'LAYER') return theme.forCategory(Category.Combiner);
  if (c === 'MOTION') return theme.forCategory(Category.Motion);
  if (c === 'WINDOW') return theme.forCategory(Category.Spectral);
  if (c === 'SWAP') return theme.accentBlue;
  return theme.textDim;
}

function drawProfile(g, r, p, colour, thickness, fill) {
  const line = new Path();
  const steps = 40;
  for (let i = 0; i <= steps; ++i) {
    const t = i / steps;
    const x = r.x + r.w * t;
    const y = r.getBottom() - r.h * sweepProfileAt(p, t);
    if (i === 0) line.startNewSubPath(x, y); else line.lineTo(x, y);
  }
  if (fill) {
    const area = line.clone();
    area.lineTo(r.getRight(), r.getBottom());
    area.lineTo(r.x, r.getBottom());
    area.closeSubPath();
    g.setColour(colour.withAlpha(0.18));
    g.fillPath(area);
  }
  g.setColour(colour);
  g.strokePath(line, new PathStrokeType(thickness, PathStrokeType.curved, PathStrokeType.rounded));
}

function layoutTile(area) {
  const inner = area.reduced(8, 6);
  const header = inner.removeFromTop(theme.scaledInt(16));
  inner.removeFromTop(2);
  const text = inner.removeFromBottom(jlimit(theme.scaledInt(16), theme.scaledInt(30), Math.trunc(inner.h / 3)));
  const strip = inner.removeFromBottom(jlimit(10, 18, Math.trunc(inner.h / 5)));
  inner.removeFromBottom(4);
  return { header, wave: inner, strip, text };
}

function shortProfile(p) {
  switch (p.shape) {
    case SweepShape.Ramp: return p.reversed ? 'END → START' : 'START → END';
    case SweepShape.Peak: return 'AROUND ' + fixed2(p.center);
    case SweepShape.Dip: return 'EXCEPT ' + fixed2(p.center);
    case SweepShape.Rise: return 'FROM ' + fixed2(p.center);
    case SweepShape.Fall: return 'UP TO ' + fixed2(p.center);
  }
  return 'MOVES';
}

export const Where = Object.freeze({ Mixed: 0, Forward: 1, Reverse: 2, Around: 3, Except: 4, After: 5, Before: 6 });

class WhereButton extends Button {
  constructor(owner, which, text) {
    super(text);
    this.owner = owner; this.which = which;
    this.setWantsKeyboardFocus(false);
  }
  where() { return this.which; }
  anchored() { const w = this.which; return w === Where.Around || w === Where.Except || w === Where.After || w === Where.Before; }
  anchor() {
    if (this.getToggleState() && this.owner.distribution) return this.owner.distribution.center;
    return this.owner.sliderFrame();
  }
  paintButton(g, over, down) {
    const on = this.getToggleState();
    const r = this.getLocalBounds().toFloat().reduced(0.5);
    g.setColour(on ? theme.accent.withAlpha(0.2) : theme.panelRaised.brighter(over ? 0.08 : 0).darker(down ? 0.1 : 0));
    theme.fillBox(g, r, 4);
    g.setColour(on ? theme.accent : theme.outline);
    theme.strokeBox(g, r, 4, 1);
    const inner = this.getLocalBounds().reduced(7, 6);
    const icon = inner.removeFromLeft(28).toFloat();
    inner.removeFromLeft(6);
    const colour = on ? theme.accent : theme.textDim;
    g.setColour(theme.outline);
    g.drawHorizontalLine(Math.trunc(icon.getBottom()), icon.x, icon.getRight());
    if (this.which === Where.Mixed) {
      drawProfile(g, icon, new SweepProfile({ shape: SweepShape.Ramp, reversed: false, center: 0.5, width: 0.25, curve: 0.5 }), colour.withAlpha(0.8), 1.1, false);
      drawProfile(g, icon, new SweepProfile({ shape: SweepShape.Peak, reversed: false, center: 0.35, width: 0.18, curve: 0.5 }), colour.withAlpha(0.6), 1.1, false);
      drawProfile(g, icon, new SweepProfile({ shape: SweepShape.Ramp, reversed: true, center: 0.5, width: 0.25, curve: 0.75 }), colour.withAlpha(0.45), 1.1, false);
    } else {
      const p = this.owner.profileFor(this.which, this.anchor());
      if (p) {
        drawProfile(g, icon, p, colour, 1.5, true);
        if (this.anchored()) {
          const x = icon.x + icon.w * this.anchor();
          g.setColour(theme.warning.withAlpha(0.9));
          g.drawVerticalLine(Math.trunc(x), icon.y - 1, icon.getBottom() + 2);
        }
      }
    }
    g.setColour(on ? theme.text : theme.textDim);
    g.setFont(theme.font(12, on));
    g.drawText(this.getButtonText(), inner, Justification.centredLeft, true);
  }
}

function newGeneration() {
  return { baseTree: null, scopeId: 0, sources: [], variations: [], basePreview: [], chosen: -1, label: '' };
}

export class MutateOverlay extends Component {
  constructor(proc) {
    super('mutateOverlay');
    this.proc = proc;
    this.history = [newGeneration()];
    this.tiles = [];
    this.scoped = false;
    this.treeIndex = -1;
    this.seed = Date.now() >>> 0;
    this.baseFormula = '';
    this.focus = MutateFocus.Shape;
    this.fresh = false;
    this.where = Where.Mixed;
    this.distribution = null;
    this.lastFrame = -1;
    this.hoverTile = -1;
    this.hoverFrame = -1;
    this.timer = null;
    const T = (t) => new TextButton(t);
    this.yoursButton = T('Your sound'); this.freshButton = T('Something new');
    this.shapeButton = T('Wave shape'); this.motionButton = T('Across the wavetable'); this.anyButton = T('Anything');
    this.breedButton = T('Mutate this one'); this.keepButton = T('Keep'); this.sketchButton = T('Keep as sketch');
    this.morphButton = T('Morph to it'); this.blendButton = T('Blend with knob');
    this.againButton = T('Try again'); this.cancelButton = T('Cancel');
    this.crumbs = [];
    this.whereButtons = [];
    this.titleArea = new Rectangle(); this.targetArea = new Rectangle(); this.startLabelArea = new Rectangle(); this.varyLabelArea = new Rectangle();
    this.whereLabelArea = new Rectangle(); this.whereHintArea = new Rectangle(); this.frameLabelArea = new Rectangle();

    this.setWantsKeyboardFocus(true);
    for (const b of [this.yoursButton, this.freshButton, this.shapeButton, this.motionButton, this.anyButton, this.breedButton, this.keepButton,
      this.sketchButton, this.morphButton, this.blendButton, this.againButton, this.cancelButton]) {
      this.addAndMakeVisible(b);
      b.setWantsKeyboardFocus(false);
    }
    this.yoursButton.setTooltip('Vary current sound (or selection)');
    this.freshButton.setTooltip('Generate new sounds');
    this.yoursButton.setConnectedEdges(2);
    this.freshButton.setConnectedEdges(1);
    this.yoursButton.onClick = () => this.setFresh(false);
    this.freshButton.onClick = () => this.setFresh(true);
    this.shapeButton.setTooltip('Vary wave shape');
    this.motionButton.setTooltip('Vary motion across frames');
    this.anyButton.setTooltip('Vary shape and motion');
    this.shapeButton.setConnectedEdges(2);
    this.motionButton.setConnectedEdges(3);
    this.anyButton.setConnectedEdges(1);
    this.shapeButton.onClick = () => this.setFocus(MutateFocus.Shape);
    this.motionButton.onClick = () => this.setFocus(MutateFocus.Motion);
    this.anyButton.onClick = () => this.setFocus(MutateFocus.Any);
    const wheres = [[Where.Mixed, 'Mixed'], [Where.Forward, 'Start → End'], [Where.Reverse, 'End → Start'], [Where.Around, 'Around here'],
      [Where.Except, 'Except here'], [Where.After, 'From here on'], [Where.Before, 'Up to here']];
    for (const [w, text] of wheres) {
      const b = new WhereButton(this, w, text);
      b.onClick = () => this.setWhere(w);
      this.addAndMakeVisible(b);
      this.whereButtons.push(b);
    }
    const tips = ['Each variation picks its own', 'Current sound to variation', 'Variation to current sound', 'Only around current frame',
      'All except around current frame', 'Current sound until current frame, then variation', 'Variation until current frame, then current sound'];
    tips.forEach((t, i) => this.whereButtons[i].setTooltip(t));
    this.breedButton.setTooltip('Mutate chosen variation (B)');
    this.lookAndFeelChanged();
    this.keepButton.setTooltip('Replace with chosen variation (Enter)');
    this.sketchButton.setTooltip('Save chosen variation as sketch');
    this.morphButton.setTooltip('morph(current, variation) across frames');
    this.blendButton.setTooltip('mix(current, variation, knob)');
    this.breedButton.onClick = () => this.breedFromChosen();
    this.keepButton.onClick = () => this.keep(AuditionUse.Replace);
    this.sketchButton.onClick = () => this.keep(AuditionUse.NewSketch);
    this.morphButton.onClick = () => this.keep(AuditionUse.Morph);
    this.blendButton.onClick = () => this.keep(AuditionUse.Blend);
    this.againButton.setTooltip('New batch, same settings');
    this.againButton.onClick = () => this.generate();
    this.cancelButton.onClick = () => this.cancel();

    this.frameSlider = new Slider(Slider.LinearHorizontal, Slider.NoTextBox);
    this.addAndMakeVisible(this.frameSlider);
    this.frameSlider.setTooltip('Frame position');
    this.frameSlider.onValueChange = () => this.repaint();
    this.frameAttachment = new SliderAttachment(proc.parameters(), ids.frame, this.frameSlider);

    this.setFocus(MutateFocus.Shape);
    this.updateButtons();
    this.listener = { documentChanged: () => this.documentChanged() };
    proc.addListener(this.listener);
  }

  gen() { return this.history[this.history.length - 1]; }
  shownVariations() { return this.gen().variations; }
  generationCount() { return this.history.length; }

  documentChanged() {
    if (this.isVisible() && this.documentSignature() !== this.baseFormula) {
      this.proc.clearAudition();
      this.close();
    }
  }

  documentSignature() {
    const doc = this.proc.document();
    let s = doc.formulaText();
    for (const sk of doc.state.sketches) s += '|' + toText(sk);
    const addDrawings = (tree) => {
      for (const n of drawnNodes(tree)) {
        s += '|d' + Array.from(n.levels).join(',') + '/' + Array.from(n.phases).join(',');
        for (const [tick, v] of n.partialLevels) s += '/' + tick + ':' + v;
        s += '/';
        for (const [tick, v] of n.partialPhases) s += '/' + tick + ':' + v;
      }
      s += '|c' + curvesToString(tree);
    };
    if (doc.state.root) addDrawings(doc.state.root);
    for (const sk of doc.state.sketches) addDrawings(sk);
    return s;
  }

  timerCallback() {
    const f = this.currentFrame();
    if (Math.abs(f - this.lastFrame) > 0.004) { this.lastFrame = f; this.repaint(); }
  }

  currentFrame() { const live = this.proc.liveFramePosition(); return live >= 0 ? live : this.sliderFrame(); }
  sliderFrame() { return this.frameSlider.getValue(); }

  originalScope() {
    const g = this.gen();
    if (!g.baseTree) return null;
    if (g.scopeId !== 0) { const n = findNode(g.baseTree, g.scopeId); if (n) return n; }
    return g.baseTree;
  }

  baseName() { return this.history.length > 1 ? 'variation ' + this.gen().label : 'your sound'; }

  setFocus(f) { this.focus = f; this.updateButtons(); if (this.isVisible()) this.generate(); }
  setFresh(f) { this.fresh = f; this.updateButtons(); if (this.isVisible()) this.generate(); }

  profileFor(w, anchor) {
    const d = this.distribution;
    const width = d && (d.shape === SweepShape.Peak || d.shape === SweepShape.Dip) ? d.width : kFocusWidth;
    const curve = d && d.shape === SweepShape.Ramp ? d.curve : 0.5;
    anchor = jlimit(0, 1, Math.round(anchor * 100) / 100);
    const P = (shape, reversed, center, wd, c) => new SweepProfile({ shape, reversed, center, width: wd, curve: c });
    switch (w) {
      case Where.Mixed: return null;
      case Where.Forward: return P(SweepShape.Ramp, false, 0.5, 0.25, curve);
      case Where.Reverse: return P(SweepShape.Ramp, true, 0.5, 0.25, curve);
      case Where.Around: return P(SweepShape.Peak, false, anchor, width, 0.5);
      case Where.Except: return P(SweepShape.Dip, false, anchor, width, 0.5);
      case Where.After: return P(SweepShape.Rise, false, jlimit(0, 0.95, anchor), 0.25, 0.5);
      case Where.Before: return P(SweepShape.Fall, false, jlimit(0.05, 1, anchor), 0.25, 0.5);
    }
    return null;
  }

  setWhere(w) { this.where = w; this.applyDistribution(this.profileFor(w, this.sliderFrame()), true); }

  applyDistribution(profile, announce) {
    this.distribution = profile ? profile.clone() : null;
    if (profile) {
      switch (profile.shape) {
        case SweepShape.Ramp: this.where = profile.reversed ? Where.Reverse : Where.Forward; break;
        case SweepShape.Peak: this.where = Where.Around; break;
        case SweepShape.Dip: this.where = Where.Except; break;
        case SweepShape.Rise: this.where = Where.After; break;
        case SweepShape.Fall: this.where = Where.Before; break;
      }
    } else this.where = Where.Mixed;
    const g = this.gen();
    const doc = this.proc.document();
    const params = this.proc.effectiveParameterValues();
    const orig = this.originalScope();
    for (let i = 0; i < g.sources.length && i < g.variations.length; ++i)
      g.variations[i] = profile ? retargetVariation(g.sources[i], profile, orig, doc.state.mode, params, g.basePreview) : g.sources[i];
    if (g.chosen >= 0 && g.chosen < g.variations.length) this.proc.setAudition(g.variations[g.chosen].root, this.treeIndex);
    this.updateButtons();
    this.repaint();
    if (announce) this.proc.setStatus('Where: ' + this.whereExplanation());
  }

  whereExplanation() {
    const base = this.baseName();
    const p = this.distribution;
    if (!p) return 'mixed';
    const at = fixed2(p.center);
    const orig = this.originalScope();
    if (!orig || orig.kind === NodeKind.Empty) return 'nothing to fade from; applies to moving variations only';
    switch (p.shape) {
      case SweepShape.Ramp: return p.reversed ? 'variation to ' + base : base + ' to variation';
      case SweepShape.Peak: return 'only around ' + at;
      case SweepShape.Dip: return 'all except around ' + at;
      case SweepShape.Rise: return base + ' until ' + at + ', then variation';
      case SweepShape.Fall: return 'variation until ' + at + ', then ' + base;
    }
    return '';
  }

  open() {
    this.history = [newGeneration()];
    this.setVisible(true);
    clearInterval(this.timer);
    this.timer = setInterval(() => this.timerCallback(), 50);
    this.generate();
    this.grabKeyboardFocus();
  }

  close() {
    clearInterval(this.timer);
    this.timer = null;
    this.setVisible(false);
    const parent = this.getParentComponent();
    if (parent && parent.isShowing()) parent.grabKeyboardFocus();
  }

  generate() {
    const proc = this.proc;
    proc.clearAudition();
    const g = this.gen();
    const doc = proc.document();
    if (this.history.length === 1) {
      const selected = doc.state.selectedId;
      let tree = doc.treeRootFor(selected);
      if (!tree) tree = doc.rootRef();
      this.treeIndex = doc.treeIndexOf(tree.v.id);
      this.scoped = selected !== tree.v.id;
      g.baseTree = cloneTree(tree.v, false);
      g.scopeId = this.scoped ? selected : 0;
      g.label = this.treeIndex >= 0 ? 'Sketch ' + (this.treeIndex + 1) : 'Your sound';
      this.baseFormula = this.documentSignature();
    }
    const opt = new MutateOptions();
    opt.mode = doc.state.mode;
    opt.params = proc.effectiveParameterValues();
    opt.scopeId = g.scopeId;
    opt.focus = this.focus;
    opt.count = 8;
    opt.seed = this.seed >>> 0;
    this.seed = (this.seed + 1) >>> 0;
    opt.fresh = this.fresh;
    opt.profile = this.distribution ? this.distribution.clone() : null;
    g.chosen = -1;
    g.sources = mutate(g.baseTree, opt);
    g.variations = g.sources.slice();
    g.basePreview = previewOf(g.baseTree, opt.mode, opt.params);
    this.hoverTile = -1;
    this.hoverFrame = -1;
    this.updateButtons();
    if (!g.variations.length) proc.setStatus('No distinct variations found');
    else if (this.history.length > 1) proc.setStatus('Variations of ' + g.label);
    else proc.setStatus('Audition: click or 1-8');
    this.resized();
    this.repaint();
  }

  choose(index) {
    const g = this.gen();
    if (index < 0 || index >= g.variations.length) return;
    g.chosen = index;
    this.proc.setAudition(g.variations[index].root, this.treeIndex);
    this.proc.setStatus('#' + (index + 1) + ': ' + g.variations[index].description);
    this.updateButtons();
    this.repaint();
  }

  breedFromChosen() {
    const cur = this.gen();
    if (cur.chosen < 0 || cur.chosen >= cur.variations.length) return;
    const v = cur.variations[cur.chosen];
    const next = newGeneration();
    next.baseTree = cloneTree(v.root, false);
    next.scopeId = this.scoped ? v.scopeNodeId : 0;
    next.label = '#' + (cur.chosen + 1);
    this.history.push(next);
    this.generate();
  }

  goBackTo(generationIndex) {
    if (generationIndex < 0 || generationIndex >= this.history.length - 1) return;
    this.history.length = generationIndex + 1;
    this.applyDistribution(this.distribution, false);
    const g = this.gen();
    if (g.chosen >= 0) this.proc.setAudition(g.variations[g.chosen].root, this.treeIndex);
    else this.proc.clearAudition();
    this.proc.setStatus('Back to variations of ' + (this.history.length > 1 ? g.label : 'your sound'));
    this.resized();
    this.repaint();
  }

  keep(use) {
    if (this.gen().chosen < 0) return;
    this.close();
    this.proc.commitAudition(use);
  }

  cancel() {
    this.proc.clearAudition();
    this.proc.setStatus('Mutate cancelled');
    this.close();
  }

  updateButtons() {
    const hasChoice = this.gen().chosen >= 0;
    for (const b of [this.breedButton, this.keepButton, this.sketchButton, this.morphButton, this.blendButton]) b.setEnabled(hasChoice);
    const orig = this.originalScope();
    const empty = !!orig && orig.kind === NodeKind.Empty;
    this.yoursButton.setEnabled(!empty);
    this.yoursButton.setToggleState(!this.fresh && !empty, false);
    this.freshButton.setToggleState(this.fresh || empty, false);
    this.freshButton.setTooltip(empty ? 'Empty slot: new sounds only' : 'Generate new sounds');
    this.shapeButton.setToggleState(this.focus === MutateFocus.Shape, false);
    this.motionButton.setToggleState(this.focus === MutateFocus.Motion, false);
    this.anyButton.setToggleState(this.focus === MutateFocus.Any, false);
    for (const b of this.whereButtons) b.setToggleState(b.where() === this.where, false);
    for (const b of this.crumbs) this.removeChildComponent(b);
    this.crumbs = [];
    if (this.history.length > 1) {
      this.history.forEach((h, i) => {
        const b = new TextButton(i === 0 ? 'Start' : h.label);
        b.setWantsKeyboardFocus(false);
        b.setToggleState(i + 1 === this.history.length, false);
        b.setTooltip(i + 1 === this.history.length ? 'Current' : 'Go back');
        b.onClick = () => callAsync(() => this.goBackTo(i));
        this.crumbs.push(b);
        this.addAndMakeVisible(b);
      });
    }
    this.resized();
  }

  tileAt(p) { return this.tiles.findIndex((t) => t.contains(p)); }

  mouseMove(e) {
    const i = this.tileAt(e.getPosition());
    let f = -1;
    if (i >= 0) {
      const strip = layoutTile(this.tiles[i]).strip;
      if (strip.expanded(0, 3).contains(e.getPosition())) f = jlimit(0, 1, (e.x - strip.x) / Math.max(1, strip.w));
    }
    if (i !== this.hoverTile || Math.abs(f - this.hoverFrame) > 0.001) { this.hoverTile = i; this.hoverFrame = f; this.repaint(); }
  }

  mouseExit() { this.hoverTile = -1; this.hoverFrame = -1; this.repaint(); }

  mouseDown(e) {
    const i = this.tileAt(e.getPosition());
    if (i < 0 || i >= this.gen().variations.length) return;
    const strip = layoutTile(this.tiles[i]).strip;
    if (!e.mods.isPopupMenu() && strip.expanded(0, 3).contains(e.getPosition()))
      this.frameSlider.setValue(jlimit(0, 1, (e.x - strip.x) / Math.max(1, strip.w)), true);
    if (i !== this.gen().chosen) this.choose(i);
    if (e.mods.isPopupMenu()) this.showTileMenu(i);
  }

  mouseDoubleClick(e) { if (this.tileAt(e.getPosition()) === this.gen().chosen) this.keep(AuditionUse.Replace); }

  keyPressed(key) {
    const c = key.getTextCharacter();
    const anyMod = key.getModifiers().isAnyModifierKeyDown();
    if (!anyMod && c >= '1' && c <= '8' && c.length === 1) { this.choose(c.charCodeAt(0) - 49); return true; }
    if (key.getKeyCode() === KeyPress.returnKey) { this.keep(AuditionUse.Replace); return true; }
    if (!anyMod && (c === 'b' || c === 'B')) { this.breedFromChosen(); return true; }
    if (key.getKeyCode() === KeyPress.backspaceKey && this.history.length > 1) { this.goBackTo(this.history.length - 2); return true; }
    return false;
  }

  showTileMenu(index) {
    const g = this.gen();
    if (index < 0 || index >= g.variations.length) return;
    const v = g.variations[index];
    const cur = this.distribution ? this.distribution.clone() : (v.hasSweep ? v.sweepProfile.clone() : new SweepProfile());
    const has = !!this.distribution;
    const peaky = has && (cur.shape === SweepShape.Peak || cur.shape === SweepShape.Dip);
    const ramp = has && cur.shape === SweepShape.Ramp;
    const near = (a, b) => Math.abs(a - b) < 0.02;
    const here = fixed2(this.sliderFrame());
    const w = this.where;
    const m = new PopupMenu();
    m.addSectionHeader('Where in the wavetable');
    m.addItem(1, 'Mixed', true, !has);
    m.addItem(2, 'Start → End', true, w === Where.Forward);
    m.addItem(3, 'End → Start', true, w === Where.Reverse);
    m.addItem(4, 'Around here (' + here + ')', true, w === Where.Around);
    m.addItem(5, 'Except here (' + here + ')', true, w === Where.Except);
    m.addItem(6, 'From here on (' + here + ')', true, w === Where.After);
    m.addItem(7, 'Up to here (' + here + ')', true, w === Where.Before);
    const widths = [0.08, 0.16, 0.25, 0.38], widthNames = ['Narrow', 'Focused', 'Medium', 'Broad'];
    const focusMenu = new PopupMenu();
    for (let i = 0; i < 4; ++i) focusMenu.addItem(20 + i, widthNames[i], true, peaky && near(cur.width, widths[i]));
    m.addSubMenu('Width', focusMenu, true);
    const curves = [0.2, 0.35, 0.5, 0.65, 0.8], curveNames = ['Changes early', 'A little early', 'Even', 'A little late', 'Changes late'];
    const curveMenu = new PopupMenu();
    for (let i = 0; i < 5; ++i) curveMenu.addItem(30 + i, curveNames[i], true, ramp && near(cur.curve, curves[i]));
    m.addSubMenu('Pace', curveMenu, true);
    m.addSeparator();
    m.addItem(50, 'Keep');
    m.addItem(51, 'Keep as sketch');
    m.addItem(52, 'Morph to it');
    m.addItem(53, 'Blend with knob');
    m.addItem(54, 'Mutate this one');
    m.showMenuAsync(new PopupMenuOptions().withMousePosition(), (r) => {
      if (r === 0) return;
      let next = cur.clone();
      switch (r) {
        case 1: this.setWhere(Where.Mixed); return;
        case 2: this.setWhere(Where.Forward); return;
        case 3: this.setWhere(Where.Reverse); return;
        case 4: this.setWhere(Where.Around); return;
        case 5: this.setWhere(Where.Except); return;
        case 6: this.setWhere(Where.After); return;
        case 7: this.setWhere(Where.Before); return;
        case 20: case 21: case 22: case 23:
          if (next.shape !== SweepShape.Peak && next.shape !== SweepShape.Dip)
            next = new SweepProfile({ shape: SweepShape.Peak, reversed: false, center: this.sliderFrame(), width: kFocusWidth, curve: 0.5 });
          next.width = widths[r - 20];
          break;
        case 30: case 31: case 32: case 33: case 34:
          if (next.shape !== SweepShape.Ramp) next = new SweepProfile({ shape: SweepShape.Ramp, reversed: false, center: 0.5, width: 0.25, curve: 0.5 });
          next.curve = curves[r - 30];
          break;
        case 50: this.keep(AuditionUse.Replace); return;
        case 51: this.keep(AuditionUse.NewSketch); return;
        case 52: this.keep(AuditionUse.Morph); return;
        case 53: this.keep(AuditionUse.Blend); return;
        case 54: this.breedFromChosen(); return;
        default: return;
      }
      this.applyDistribution(next, true);
    });
  }

  paintTile(g, index, area) {
    const gn = this.gen();
    const v = gn.variations[index];
    const chosenTile = index === gn.chosen;
    const hovered = index === this.hoverTile;
    const r = area.toFloat();
    g.setColour(chosenTile ? theme.panelRaised.brighter(0.1) : theme.panelRaised.brighter(hovered ? 0.04 : 0));
    theme.fillBox(g, r, 6);
    g.setColour(chosenTile ? theme.warning : (hovered ? theme.textFaint : theme.outline));
    theme.strokeBox(g, r.reduced(0.5), 6, chosenTile ? 2 : 1);
    const l = layoutTile(area);
    const mainColour = chosenTile ? theme.warning : theme.accent;
    {
      const h = l.header;
      g.setFont(theme.font(12, true));
      g.setColour(chosenTile ? theme.warning : theme.textDim);
      g.drawText(String(index + 1), h.removeFromLeft(14), Justification.centredLeft);
      const cat = v.category || 'CHANGE';
      const chipFont = theme.font(9.5, true);
      g.setFont(chipFont);
      const w = Math.round(chipFont.getStringWidthFloat(cat)) + 10;
      const chip = h.removeFromLeft(w).reduced(0, 1).toFloat();
      const cc = colourForCategory(v.category);
      g.setColour(cc.withAlpha(0.18));
      theme.fillBox(g, chip, 3);
      g.setColour(cc);
      g.drawText(cat, chip, Justification.centred);
      const badge = v.hasSweep ? shortProfile(v.sweepProfile) : (v.motion > 0.03 ? 'MOVES' : 'SAME ON ALL FRAMES');
      g.setColour(v.hasSweep || v.motion > 0.03 ? theme.accentBlue : theme.textFaint);
      g.drawText(badge, h, Justification.centredRight, true);
    }
    const fullPreview = v.preview.length >= kPreviewFrames * kFingerprintSize;
    const showFrame = hovered && this.hoverFrame >= 0 ? this.hoverFrame : this.currentFrame();
    const fi = jlimit(0, kPreviewFrames - 1, Math.round(showFrame * (kPreviewFrames - 1)));
    {
      const wave = l.wave.toFloat();
      g.setColour(theme.outline.withAlpha(0.6));
      g.drawHorizontalLine(Math.trunc(wave.getCentreY()), wave.x, wave.getRight());
      if (gn.basePreview.length >= kPreviewFrames * kFingerprintSize)
        theme.drawWave(g, wave, gn.basePreview, kFingerprintSize, 1, theme.textFaint.withAlpha(0.55), 1, fi * kFingerprintSize);
      if (fullPreview) theme.drawWave(g, wave, v.preview, kFingerprintSize, 1, mainColour, 1.7, fi * kFingerprintSize);
      if (hovered && this.hoverFrame >= 0) {
        g.setColour(theme.warning);
        g.setFont(theme.font(10, true));
        g.drawText('frame ' + fixed2(this.hoverFrame), l.wave.withHeight(14), Justification.topRight);
      }
    }
    {
      const s = l.strip.toFloat();
      g.setColour(theme.background);
      theme.fillBox(g, s, 3);
      if (v.change.length === kPreviewFrames) {
        const fillPath = new Path(), line = new Path();
        fillPath.startNewSubPath(s.x, s.getBottom());
        for (let f = 0; f < kPreviewFrames; ++f) {
          const x = s.x + s.w * f / (kPreviewFrames - 1);
          const y = s.getBottom() - (s.h - 2) * jlimit(0, 1, v.change[f]);
          fillPath.lineTo(x, y);
          if (f === 0) line.startNewSubPath(x, y); else line.lineTo(x, y);
        }
        fillPath.lineTo(s.getRight(), s.getBottom());
        fillPath.closeSubPath();
        const col = chosenTile ? theme.warning : theme.accentBlue;
        g.setColour(col.withAlpha(0.3));
        g.fillPath(fillPath);
        g.setColour(col.withAlpha(0.9));
        g.strokePath(line, new PathStrokeType(1.2));
      }
      const px = s.x + s.w * jlimit(0, 1, showFrame);
      g.setColour(theme.text.withAlpha(0.85));
      g.drawLine(px, s.y - 1, px, s.getBottom() + 1, 1.5);
    }
    g.setColour(theme.textDim);
    g.setFont(theme.font(11.5));
    g.drawFittedText(v.description, l.text, Justification.topLeft, 2, 0.9);
  }

  paint(g) {
    g.fillAll(theme.background);
    g.setColour(theme.outline);
    g.drawRect(this.getLocalBounds());
    g.setColour(theme.text);
    g.setFont(theme.font(15, true));
    g.drawText('Mutate', this.titleArea, Justification.centredLeft);
    {
      let what = this.treeIndex >= 0 ? 'Sketch ' + (this.treeIndex + 1) : 'Your formula';
      what += this.scoped ? ' (selection)' : '';
      if (this.history.length > 1) what = 'Variations of ' + this.gen().label;
      g.setColour(theme.textDim);
      g.setFont(theme.font(12.5));
      g.drawText(what + '   |   faint: ' + this.baseName(), this.targetArea, Justification.centredLeft, true);
    }
    g.setColour(theme.textDim);
    g.setFont(theme.font(11, true));
    g.drawText('START FROM', this.startLabelArea, Justification.centredLeft);
    g.drawText('VARY', this.varyLabelArea, Justification.centredLeft);
    g.drawText('WHERE IN THE WAVETABLE', this.whereLabelArea, Justification.centredLeft);
    g.setFont(theme.font(12));
    g.setColour(this.distribution ? theme.text : theme.textDim);
    let explanation = this.whereExplanation();
    explanation = explanation.substring(0, 1).toUpperCase() + explanation.substring(1);
    g.drawFittedText(explanation, this.whereHintArea, Justification.centredLeft, 2);
    g.setColour(theme.textDim);
    g.setFont(theme.font(11, true));
    g.drawText('FRAME ' + fixed2(this.currentFrame()), this.frameLabelArea, Justification.centredLeft);
    const d = this.distribution;
    if (d && d.shape !== SweepShape.Ramp) {
      const x = this.frameSlider.getX() + this.frameSlider.getPositionOfValue(d.center);
      const y = this.frameSlider.getY() + 2;
      const tri = new Path();
      tri.addTriangle(x - 5, y - 4, x + 5, y - 4, x, y + 3);
      g.setColour(theme.warning);
      g.fillPath(tri);
    }
    const gn = this.gen();
    if (!gn.variations.length) {
      g.setColour(theme.textDim);
      g.setFont(theme.font(14));
      g.drawFittedText('No variations', this.getLocalBounds().withTrimmedTop(130).withTrimmedBottom(50), Justification.centred, 2);
    }
    for (let i = 0; i < this.tiles.length && i < gn.variations.length; ++i) this.paintTile(g, i, this.tiles[i]);
  }

  resized() {
    const area = this.getLocalBounds().reduced(10);
    const row1H = theme.scaledInt(28);
    const row1 = area.removeFromTop(row1H);
    this.titleArea = row1.removeFromLeft(theme.scaledInt(70));
    this.cancelButton.setBounds(row1.removeFromRight(theme.scaledInt(80)));
    row1.removeFromRight(6);
    this.againButton.setBounds(row1.removeFromRight(theme.scaledInt(90)));
    row1.removeFromRight(10);
    for (let i = this.crumbs.length; --i >= 0;) {
      const b = this.crumbs[i];
      b.setBounds(row1.removeFromRight(Math.max(theme.scaledInt(52), b.getBestWidthForHeight(row1H - 4) + 8)).reduced(0, 2));
      row1.removeFromRight(2);
    }
    this.targetArea = row1.withTrimmedRight(8);
    area.removeFromTop(6);
    const row2 = area.removeFromTop(theme.scaledInt(26));
    this.startLabelArea = row2.removeFromLeft(theme.scaledInt(80));
    let yoursW = theme.scaledInt(100), freshW = theme.scaledInt(118), varyGap = theme.scaledInt(24), varyLabelW = theme.scaledInt(40);
    let shapeW = theme.scaledInt(100), motionW = theme.scaledInt(160), anyW = theme.scaledInt(84);
    const row2Need = yoursW + freshW + varyGap + varyLabelW + shapeW + motionW + anyW;
    if (row2Need > row2.w && row2Need > 0) {
      const fit = row2.w / row2Need;
      const sc = (v) => Math.max(1, Math.round(v * fit));
      yoursW = sc(yoursW); freshW = sc(freshW); varyGap = sc(varyGap); varyLabelW = sc(varyLabelW);
      shapeW = sc(shapeW); motionW = sc(motionW); anyW = sc(anyW);
    }
    this.yoursButton.setBounds(row2.removeFromLeft(yoursW));
    this.freshButton.setBounds(row2.removeFromLeft(freshW));
    row2.removeFromLeft(varyGap);
    this.varyLabelArea = row2.removeFromLeft(varyLabelW);
    this.shapeButton.setBounds(row2.removeFromLeft(shapeW));
    this.motionButton.setBounds(row2.removeFromLeft(motionW));
    this.anyButton.setBounds(row2.removeFromLeft(anyW));
    area.removeFromTop(6);
    const whereLabelW = theme.scaledInt(164);
    const row3 = area.removeFromTop(theme.scaledInt(30));
    this.whereLabelArea = row3.removeFromLeft(whereLabelW);
    const bf = theme.font(12, true);
    const whereWs = this.whereButtons.map((b) => 40 + Math.round(bf.getStringWidthFloat(b.getButtonText())) + 12);
    const whereTotal = whereWs.reduce((a, w) => a + w + 4, 0);
    const whereFit = whereTotal > row3.w && whereTotal > 0 ? row3.w / whereTotal : 1;
    this.whereButtons.forEach((b, i) => {
      b.setBounds(row3.removeFromLeft(Math.max(1, Math.round(whereWs[i] * whereFit))));
      row3.removeFromLeft(4);
    });
    this.whereHintArea = row3.withTrimmedLeft(8);
    const footer = area.removeFromBottom(theme.scaledInt(28));
    let blendW = theme.scaledInt(124), morphW = theme.scaledInt(104), sketchW = theme.scaledInt(120);
    let keepW = theme.scaledInt(70), breedW = theme.scaledInt(124), frameLblW = theme.scaledInt(84);
    const footerFixed = blendW + morphW + sketchW + keepW + breedW + frameLblW + 6 * 4 + 16 + 100;
    if (footerFixed > footer.w && footerFixed > 0) {
      const fit = (footer.w - 100) / Math.max(1, footerFixed - 100);
      const sc = (v) => Math.max(1, Math.round(v * fit));
      blendW = sc(blendW); morphW = sc(morphW); sketchW = sc(sketchW);
      keepW = sc(keepW); breedW = sc(breedW); frameLblW = sc(frameLblW);
    }
    this.blendButton.setBounds(footer.removeFromRight(blendW));
    footer.removeFromRight(6);
    this.morphButton.setBounds(footer.removeFromRight(morphW));
    footer.removeFromRight(6);
    this.sketchButton.setBounds(footer.removeFromRight(sketchW));
    footer.removeFromRight(6);
    this.keepButton.setBounds(footer.removeFromRight(keepW));
    footer.removeFromRight(6);
    this.breedButton.setBounds(footer.removeFromRight(breedW));
    footer.removeFromRight(16);
    this.frameLabelArea = footer.removeFromLeft(frameLblW);
    this.frameSlider.setBounds(footer);
    area.removeFromBottom(4);
    area.removeFromTop(8);
    if (this.whereHintArea.w < theme.scaledInt(260)) {
      this.whereHintArea = area.removeFromTop(theme.scaledInt(18)).withTrimmedLeft(whereLabelW);
      area.removeFromTop(2);
    }
    this.tiles = [];
    const cols = 4, rowsCount = 2;
    const w = Math.trunc(area.w / cols), h = Math.trunc(area.h / rowsCount);
    for (let i = 0; i < this.gen().variations.length; ++i) {
      const c = i % cols, r = Math.trunc(i / cols);
      this.tiles.push(new Rectangle(area.x + c * w, area.y + r * h, w, h).reduced(4));
    }
  }

  lookAndFeelChanged() { this.keepButton?.setColour(CI.TextButton.buttonColourId, theme.accent.withAlpha(0.3)); }
}
