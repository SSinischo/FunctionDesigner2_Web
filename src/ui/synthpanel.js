// Port of src/ui/SynthPanel.{h,cpp}: the tabbed synth strip (Synth, Voice, FX) and frame routes.
import * as theme from './theme.js';
import { Component, MouseCursor, getDesktop } from './juce/component.js';
import { Rectangle, Point } from './juce/geometry.js';
import { Colours } from './juce/colour.js';
import { Justification } from './juce/graphics.js';
import {
  Slider, Label, ComboBox, ToggleButton, PopupMenu, PopupMenuOptions, ColourIds as CI,
  SliderAttachment, ComboBoxAttachment, ButtonAttachment,
} from './juce/widgets.js';
import { ids, frameTargetForParam, frameTargetName, roundToInt } from '../plugin/parameters.js';
import { FrameTarget, kNumFrameRoutes } from '../engine/synth.js';

/** A knob's slider that hands a right-click to its owner (for the frame route menu) instead of moving. */
class KnobSlider extends Slider {
  constructor() { super(Slider.RotaryHorizontalVerticalDrag, Slider.TextBoxBelow); this.onPopupMenu = null; this.popupClick = false; }
  mouseDown(e) {
    this.popupClick = e.mods.isPopupMenu() && this.onPopupMenu != null;
    if (this.popupClick) this.onPopupMenu(); else super.mouseDown(e);
  }
  mouseDrag(e) { if (!this.popupClick) super.mouseDrag(e); }
  mouseUp(e) { if (!this.popupClick) super.mouseUp(e); this.popupClick = false; }
}

class Knob {
  constructor() {
    this.slider = new KnobSlider();
    this.label = new Label();
    this.attachment = null;
    this.paramId = '';
    this.frameTarget = FrameTarget.None;
    this.shownRouted = false; this.shownAmount = 0; this.shownNow = -1;
  }
  area() { return this.slider.getBounds().getUnion(this.label.getBounds()); }
}

/** A draggable modulation source ("mod|env", "fxmod|frame"...). */
export class ModChip extends Component {
  constructor(dragDescription, text, colour) {
    super();
    this.description = dragDescription; this.label = text; this.colour = colour;
    this.setMouseCursor(MouseCursor.DraggingHandCursor);
  }
  paint(g) {
    const r = this.getLocalBounds().toFloat().reduced(0.5);
    g.setColour(this.colour.withAlpha(0.2)); theme.fillBox(g, r, 4);
    g.setColour(this.colour); theme.strokeBox(g, r, 4, 1);
    g.setFont(theme.font(11, true));
    g.drawText(this.label, this.getLocalBounds(), Justification.centred);
  }
  mouseDrag(e) {
    if (e.getDistanceFromDragStart() < 4) return;
    const d = getDesktop();
    if (!d.isDragAndDropActive()) d.startDragging(this.description, this, this.createComponentSnapshot(this.getLocalBounds()));
  }
}

const routeAmounts = [0.25, 0.5, 1.0, -0.25, -0.5, -1.0];
const routeLabels = ['+25%', '+50%', '+100%', '-25%', '-50%', '-100%'];

class FrameRoutesView extends Component {
  constructor(proc) {
    super();
    this.proc = proc;
    this.chip = new ModChip('fxmod|frame', 'FRAME', theme.accentBlue);
    this.chip.setTooltip('Drag to an FX or filter knob');
    this.addAndMakeVisible(this.chip);
    this.signature = '';
    this.dragRoute = -1; this.dragStart = 0; this.dragWidth = 100;
  }
  refresh() {
    let sig = '';
    for (let i = 0; i < kNumFrameRoutes; ++i) sig += this.proc.frameRouteTarget(i) + ':' + roundToInt(this.proc.frameRouteAmount(i) * 1000) + ';';
    if (sig !== this.signature) { this.signature = sig; this.repaint(); }
  }
  resized() { this.chip.setBounds(this.getLocalBounds().removeFromTop(theme.scaledInt(18)).removeFromLeft(theme.scaledInt(64))); }
  paint(g) {
    const used = this.usedRoutes();
    if (used.length === 0) {
      g.setColour(theme.textFaint);
      g.setFont(theme.font(10.5));
      g.drawFittedText('Drag FRAME to a knob\nor right-click one', this.getLocalBounds().withTrimmedTop(theme.scaledInt(22)), Justification.topLeft, 2);
      return;
    }
    used.forEach((route, k) => {
      const row = this.rowBounds(k);
      const name = row.withWidth(this.nameWidth());
      const bar = this.barBounds(row).toFloat();
      const cross = this.crossBounds(row);
      const amount = this.proc.frameRouteAmount(route);
      g.setColour(theme.text); g.setFont(theme.font(10.5));
      g.drawText(frameTargetName(this.proc.frameRouteTarget(route)), name, Justification.centredLeft, true);
      g.setColour(theme.background); theme.fillBox(g, bar, 2);
      const zero = bar.getCentreX(), x = zero + amount * bar.w * 0.5;
      g.setColour(theme.accentBlue.withAlpha(0.75));
      theme.fillBox(g, new Rectangle(Math.min(zero, x), bar.y, Math.abs(x - zero), bar.h), 2);
      g.setColour(theme.outline); g.drawVerticalLine(Math.trunc(zero), bar.y, bar.getBottom());
      g.setColour(theme.text); g.setFont(theme.font(9.5));
      const pct = roundToInt(amount * 100);
      g.drawText((pct > 0 ? '+' : '') + pct + '%', bar.toNearestInt(), Justification.centred);
      g.setColour(theme.textDim); g.setFont(theme.font(11));
      g.drawText('×', cross, Justification.centred);
    });
  }
  mouseDown(e) {
    this.dragRoute = -1;
    const used = this.usedRoutes();
    for (let k = 0; k < used.length; ++k) {
      const row = this.rowBounds(k);
      if (!row.contains(e.getPosition())) continue;
      const route = used[k];
      if (this.crossBounds(row).contains(e.getPosition())) this.proc.clearFrameRoute(route);
      else if (e.mods.isPopupMenu()) this.showMenu(route);
      else {
        this.dragRoute = route;
        this.dragStart = this.proc.frameRouteAmount(route);
        this.dragWidth = Math.max(20, this.barBounds(row).w);
      }
      return;
    }
  }
  mouseDrag(e) {
    if (this.dragRoute < 0) return;
    const scale = e.mods.isShiftDown() ? 0.2 : 1.0;
    const amount = this.dragStart + scale * 2 * e.getDistanceFromDragStartX() / this.dragWidth;
    this.proc.setFrameRouteAmount(this.dragRoute, Math.min(1, Math.max(-1, Math.round(amount * 100) / 100)));
  }
  mouseUp() { this.dragRoute = -1; }
  mouseDoubleClick(e) {
    const used = this.usedRoutes();
    used.forEach((route, k) => { if (this.barBounds(this.rowBounds(k)).contains(e.getPosition())) this.proc.setFrameRouteAmount(route, 0.5); });
  }
  nameWidth() { return Math.min(theme.scaledInt(60), Math.trunc(this.getWidth() * 2 / 5)); }
  usedRoutes() { const out = []; for (let i = 0; i < kNumFrameRoutes; ++i) if (this.proc.frameRouteTarget(i) !== FrameTarget.None) out.push(i); return out; }
  rowBounds(k) { const rowH = theme.scaledInt(16); return new Rectangle(0, theme.scaledInt(21) + k * rowH, this.getWidth(), rowH - 1); }
  crossBounds(row) { return row.withLeft(row.getRight() - theme.scaledInt(12)); }
  barBounds(row) { return row.withTrimmedLeft(this.nameWidth() + 2).withTrimmedRight(theme.scaledInt(14)).reduced(0, 1); }
  showMenu(route) {
    const current = this.proc.frameRouteAmount(route);
    const m = new PopupMenu();
    for (let i = 0; i < 6; ++i) m.addItem(i + 1, routeLabels[i], true, Math.abs(current - routeAmounts[i]) < 0.001);
    m.addSeparator();
    m.addItem(100, 'Remove');
    m.showMenuAsync(new PopupMenuOptions(), (r) => {
      if (r === 0) return;
      if (r === 100) this.proc.clearFrameRoute(route);
      else this.proc.setFrameRouteAmount(route, routeAmounts[r - 1]);
    });
  }
}

const kKnobDialHeight = 56;

export class SynthPanel extends Component {
  static preferredHeight() {
    const headerH = theme.scaledInt(18);
    const knobColH = theme.scaledInt(14) + kKnobDialHeight + theme.scaledInt(14);
    const extraColH = theme.scaledInt(20) + 4 + theme.scaledInt(24) + 4 + theme.scaledInt(24);
    return 12 + 8 + headerH + Math.max(knobColH, extraColH);
  }

  constructor(proc) {
    super('synthPanel');
    this.proc = proc;
    this.currentTab = 0;
    this.tabRects = [new Rectangle(), new Rectangle(), new Rectangle()];
    this.lastTabDot = [false, false, false];
    this.ticks = 0;
    this.dropKnob = null;
    this.knobs = []; this.chips = []; this.combos = []; this.toggles = []; this.groups = [];

    const group = (tab, title, ks, extras = [], extraWidth = 0, knobW = 58) => {
      this.groups.push({ tab, title, knobs: ks, extras, knobWidth: knobW, extraWidth, width: ks.length * knobW + extraWidth + 16, bounds: new Rectangle() });
    };
    const chip = (desc, text, tip) => { const c = new ModChip(desc, text, theme.accentBlue); c.setTooltip(tip); this.chips.push(c); return c; };
    const K = (id, label, tip) => this.makeKnob(id, label, tip);

    group(0, 'Amp envelope', [K(ids.ampA, 'Attack', 'Amp attack'), K(ids.ampD, 'Decay', 'Amp decay'), K(ids.ampS, 'Sustain', 'Amp sustain'), K(ids.ampR, 'Release', 'Amp release')]);
    const envChip = chip('mod|env', 'ENV', 'Drag to frame slider');
    group(0, 'Mod envelope', [K(ids.modA, 'Attack', 'Mod attack'), K(ids.modD, 'Decay', 'Mod decay'), K(ids.modS, 'Sustain', 'Mod sustain'), K(ids.modR, 'Release', 'Mod release')], [envChip], 44);
    const lfoChip = chip('mod|lfo', 'LFO', 'Drag to frame slider');
    const lfoShape = this.makeCombo(ids.lfoShape, ['Sine', 'Triangle', 'Saw Up', 'Square', 'Saw Down', 'S&H'], 'LFO waveform');
    const lfoRetrig = this.makeToggle(ids.lfoRetrig, 'Retrig', 'Retrigger LFO on note');
    group(0, 'LFO', [K(ids.lfoRate, 'Rate', 'LFO rate (Hz)')], [lfoChip, lfoShape, lfoRetrig], 96);
    const velChip = chip('mod|vel', 'VEL', 'Velocity: drag to frame slider');
    const noteChip = chip('mod|note', 'NOTE', 'Note: drag to frame slider');
    const wheelChip = chip('mod|wheel', 'WHEEL', 'Mod wheel: drag to frame slider or parameter');
    group(0, 'Frame mod', [K(ids.envToFrame, 'Env', 'Mod env to frame (bipolar)'), K(ids.lfoToFrame, 'LFO', 'LFO to frame'),
      K(ids.velToFrame, 'Vel', 'Velocity to frame'), K(ids.noteToFrame, 'Note', 'Note to frame (centred on middle C)'),
      K(ids.wheelToFrame, 'Wheel', 'Mod wheel to frame')], [velChip, noteChip, wheelChip], 54);
    group(0, 'Output', [K(ids.gain, 'Gain', 'Output gain (dB)'), K(ids.stereoWidth, 'Width', 'Master stereo width (0% mono, 100% normal, 200% wide)')]);

    const uniMode = this.makeCombo(ids.uniMode, ['Linear', 'Super', 'Octave', 'Fifth'], 'Unison detune spread mode');
    group(1, 'Unison', [K(ids.uniVoices, 'Voices', 'Unison voices (1-8)'), K(ids.uniDetune, 'Detune', 'Unison detune (cents)'),
      K(ids.uniSpread, 'Spread', 'Stereo spread'), K(ids.uniBlend, 'Blend', 'Side voice level relative to center'),
      K(ids.uniPhase, 'Phase', 'Initial phase randomization (0% punchy, 100% smooth)')], [uniMode], 76, 52);
    const voiceMode = this.makeCombo(ids.voiceMode, ['Poly', 'Mono Leg', 'Mono Ret'], 'Poly: polyphonic. Mono Leg: legato, last-note priority. Mono Ret: retrigger envelopes.');
    group(1, 'Voice', [K(ids.maxVoices, 'Poly', 'Maximum simultaneous voices (1-16)'), K(ids.glide, 'Glide', 'Portamento glide time (works in mono and poly)'),
      K(ids.octave, 'Oct', 'Octave transpose (-3 to +3)'), K(ids.fineTune, 'Fine', 'Fine tune (-100 to +100 cents)'),
      K(ids.bendRange, 'Bend', 'Pitch bend range (semitones)'), K(ids.velToAmp, 'Vel>Amp', 'Velocity sensitivity to amplitude')], [voiceMode], 84, 48);
    const subOct = this.makeCombo(ids.subOctave, ['-2 Oct', '-1 Oct', '0 Oct'], 'Sub oscillator octave');
    const subShape = this.makeCombo(ids.subShape, ['Sine', 'Triangle', 'Saw', 'Square'], 'Sub oscillator waveform');
    group(1, 'Sub', [K(ids.subLevel, 'Level', 'Sub oscillator level')], [subOct, subShape], 74, 52);
    const fltType = this.makeCombo(ids.fltType, ['Off', 'LP 12', 'LP 24', 'HP 12', 'BP 12', 'Notch'], 'Per-voice filter type');
    const filterFrameChip = chip('fxmod|frame', 'FRAME', "Drag to Cutoff or Reso (each note's own frame)");
    group(1, 'Filter', [K(ids.fltCutoff, 'Cutoff', 'Filter cutoff frequency'), K(ids.fltReso, 'Reso', 'Filter resonance'),
      K(ids.fltDrive, 'Drive', 'Pre-filter saturation drive'), K(ids.fltEnv, 'Env', 'Mod envelope to filter cutoff'),
      K(ids.fltLfo, 'LFO', 'LFO to filter cutoff'), K(ids.fltKey, 'Key', 'Keyboard tracking to filter cutoff')], [fltType, filterFrameChip], 74, 50);

    this.routesView = new FrameRoutesView(proc);
    this.addAndMakeVisible(this.routesView);
    group(2, 'Frame →', [], [this.routesView], 176);
    const distMode = this.makeCombo(ids.distMode, ['Off', 'Soft', 'Hard', 'Tube', 'Fold', 'Crush', 'Rectify'], 'Distortion algorithm');
    group(2, 'Distortion', [K(ids.distDrive, 'Drive', 'Distortion drive / intensity'), K(ids.distTone, 'Tone', 'Post-distortion lowpass tone'),
      K(ids.distMix, 'Mix', 'Distortion dry/wet mix')], [distMode], 78, 52);
    group(2, 'Chorus', [K(ids.chorusMix, 'Mix', 'Chorus wet mix'), K(ids.chorusRate, 'Rate', 'Chorus LFO rate (Hz)'),
      K(ids.chorusDepth, 'Depth', 'Chorus modulation depth'), K(ids.chorusFeedback, 'Feedbk', 'Chorus feedback'),
      K(ids.chorusDelay, 'Delay', 'Chorus base delay (ms)')], [], 0, 52);
    group(2, 'Phaser', [K(ids.phaserMix, 'Mix', 'Phaser wet mix'), K(ids.phaserRate, 'Rate', 'Phaser LFO rate (Hz)'),
      K(ids.phaserDepth, 'Depth', 'Phaser sweep depth'), K(ids.phaserFeedback, 'Feedbk', 'Phaser resonance feedback (bipolar)'),
      K(ids.phaserFreq, 'Freq', 'Phaser center frequency')], [], 0, 52);
    const delayPingPong = this.makeToggle(ids.delayPingPong, 'Ping-Pong', 'Bounce delay echoes between left and right');
    group(2, 'Delay', [K(ids.delayMix, 'Mix', 'Delay wet mix'), K(ids.delayTime, 'Time', 'Delay time (ms)'),
      K(ids.delayFeedback, 'Feedbk', 'Delay feedback'), K(ids.delayTone, 'Tone', 'Delay feedback damping tone')], [delayPingPong], 70, 52);
    group(2, 'Reverb', [K(ids.reverbMix, 'Mix', 'Reverb wet mix'), K(ids.reverbSize, 'Size', 'Reverb room size'),
      K(ids.reverbDamp, 'Damp', 'Reverb high-frequency damping'), K(ids.reverbWidth, 'Width', 'Reverb stereo width')], [], 0, 52);

    for (const c of this.chips) this.addAndMakeVisible(c);
    this.setTab(0);
    this.startTimerHz(30);
  }

  lookAndFeelChanged() {
    const f = theme.font(11);
    const valW = theme.scaledInt(54), valH = theme.scaledInt(14);
    for (const k of this.knobs) {
      k.label.setFont(f);
      k.slider.setTextBoxStyle(Slider.TextBoxBelow, false, valW, valH);
    }
    this.repaint();
  }

  makeKnob(paramId, text, tooltip) {
    const k = new Knob();
    k.slider.setTextBoxStyle(Slider.TextBoxBelow, false, theme.scaledInt(54), theme.scaledInt(14));
    k.slider.setTooltip(tooltip);
    k.slider.setColour(CI.Slider.textBoxTextColourId, theme.textDim);
    k.slider.setColour(CI.Slider.textBoxOutlineColourId, Colours.transparentBlack);
    k.slider.setColour(CI.Slider.textBoxBackgroundColourId, Colours.transparentBlack);
    this.addAndMakeVisible(k.slider);
    k.attachment = new SliderAttachment(this.proc.parameters(), paramId, k.slider);
    k.paramId = paramId;
    k.frameTarget = frameTargetForParam(paramId);
    if (k.frameTarget !== FrameTarget.None) k.slider.onPopupMenu = () => this.showFrameMenu(k);
    k.label.setText(text);
    k.label.setJustificationType(Justification.centred);
    k.label.setFont(theme.font(11));
    k.label.setColour(CI.Label.textColourId, theme.textDim);
    this.addAndMakeVisible(k.label);
    this.knobs.push(k);
    return k;
  }

  makeCombo(paramId, items, tooltip) {
    const box = new ComboBox();
    box.addItemList(items, 1);
    box.setTooltip(tooltip);
    this.addAndMakeVisible(box);
    new ComboBoxAttachment(this.proc.parameters(), paramId, box);
    this.combos.push(box);
    return box;
  }

  makeToggle(paramId, text, tooltip) {
    const btn = new ToggleButton(text);
    btn.setTooltip(tooltip);
    this.addAndMakeVisible(btn);
    new ButtonAttachment(this.proc.parameters(), paramId, btn);
    this.toggles.push(btn);
    return btn;
  }

  showTab(i) { this.setTab(i); }

  isTabActive(index) {
    const val = (id) => this.proc.parameters().getRaw(id);
    if (index === 1)
      return val(ids.fltType) > 0.5 || val(ids.subLevel) > 0.001 || val(ids.uniVoices) > 1.5 || val(ids.voiceMode) > 0.5
        || val(ids.glide) > 0.001 || Math.abs(val(ids.octave)) > 0.5;
    if (index === 2)
      return (val(ids.distMode) > 0.5 && val(ids.distMix) > 0.001) || val(ids.chorusMix) > 0.001 || val(ids.phaserMix) > 0.001
        || val(ids.delayMix) > 0.001 || val(ids.reverbMix) > 0.001;
    return false;
  }

  timerCallback() {
    this.updateFrameRoutes();
    if (++this.ticks % 8 !== 0) return;
    let changed = false;
    for (let i = 0; i < 3; ++i) {
      const dot = this.isTabActive(i);
      if (dot !== this.lastTabDot[i]) { this.lastTabDot[i] = dot; changed = true; }
    }
    if (changed) this.repaint(0, 0, 76, this.getHeight());
  }

  setTab(index) {
    this.currentTab = Math.min(2, Math.max(0, index));
    this.dropKnob = null;
    for (const grp of this.groups) {
      const vis = grp.tab === this.currentTab;
      for (const k of grp.knobs) { k.slider.setVisible(vis); k.label.setVisible(vis); }
      for (const c of grp.extras) c.setVisible(vis);
    }
    this.resized();
    this.repaint();
  }

  mouseDown(e) {
    for (let i = 0; i < 3; ++i)
      if (this.tabRects[i].contains(e.getPosition())) { if (this.currentTab !== i) this.setTab(i); return; }
  }

  paint(g) {
    theme.drawPanel(g, this.getLocalBounds());
    g.setColour(theme.outline);
    g.drawHorizontalLine(0, 0, this.getWidth());
    const names = ['Synth', 'Voice', 'FX'];
    for (let i = 0; i < 3; ++i) {
      const r = this.tabRects[i];
      const selected = i === this.currentTab;
      g.setColour(selected ? theme.panelRaised : theme.background.withAlpha(0.55));
      theme.fillBox(g, r.toFloat(), 5);
      if (selected) { g.setColour(theme.accent); theme.fillBox(g, r.x, r.y + 4, 3, r.h - 8, 1.5); }
      else { g.setColour(theme.outline.withAlpha(0.6)); theme.strokeBox(g, r.toFloat().reduced(0.5), 5, 1); }
      g.setColour(selected ? theme.text : theme.textDim);
      g.setFont(theme.font(11.5, selected));
      g.drawText(names[i], r.withTrimmedLeft(4), Justification.centred);
      if (this.isTabActive(i)) { g.setColour(theme.accent); g.fillEllipse(r.getRight() - 9, r.y + 5, 5, 5); }
    }
    for (const grp of this.groups) {
      if (grp.tab !== this.currentTab) continue;
      theme.drawGroup(g, grp.bounds.toFloat(), 6);
      theme.drawSectionTitle(g, grp.bounds.reduced(8, 4).removeFromTop(theme.scaledInt(16)), grp.title);
    }
  }

  resized() {
    const area = this.getLocalBounds().reduced(6, 6);
    const tabCol = area.removeFromLeft(Math.min(Math.trunc(area.w / 8), theme.scaledInt(60)));
    area.removeFromLeft(6);
    const tabGap = 4;
    const tabH = Math.trunc((tabCol.h - tabGap * 2) / 3);
    for (let i = 0; i < 3; ++i) {
      this.tabRects[i] = tabCol.removeFromTop(i === 2 ? tabCol.h : tabH);
      tabCol.removeFromTop(tabGap);
    }
    let total = 0, visibleCount = 0;
    for (const grp of this.groups) {
      if (grp.tab === this.currentTab) {
        const extrasW = grp.extraWidth > 0 ? theme.scaledInt(grp.extraWidth) : 0;
        grp.width = grp.knobs.length * grp.knobWidth + extrasW + 16;
        total += grp.width;
        ++visibleCount;
      }
    }
    if (visibleCount > 1) total += (visibleCount - 1) * 6;
    const scale = total > area.w ? area.w / total : 1.0;
    const headerH = theme.scaledInt(18), labelH = theme.scaledInt(14), valH = theme.scaledInt(14);
    const chipH = theme.scaledInt(20), ctrlH = theme.scaledInt(24);
    for (const grp of this.groups) {
      if (grp.tab !== this.currentTab) continue;
      const w = Math.trunc(grp.width * scale);
      grp.bounds = area.removeFromLeft(w);
      area.removeFromLeft(6);
      const inner = grp.bounds.reduced(6, 4);
      inner.removeFromTop(headerH);
      const knobW = Math.max(38, Math.trunc(grp.knobWidth * scale));
      for (const k of grp.knobs) {
        const cell = inner.removeFromLeft(knobW);
        k.label.setBounds(cell.removeFromTop(labelH));
        // Keep the rotary knob height fixed even when labels/extras grow with UI scale.
        const sliderH = Math.min(cell.h, kKnobDialHeight + valH);
        k.slider.setBounds(cell.removeFromTop(sliderH));
      }
      const column = inner.reduced(2, 0);
      for (const c of grp.extras) {
        if (c === this.routesView) { c.setBounds(column); continue; }
        let h = c instanceof ModChip ? chipH : ctrlH;
        // A toggle whose label won't fit beside its tick gets the rest of the column, tick over label.
        if (c instanceof ToggleButton && theme.font(13).getStringWidthFloat(c.getButtonText()) + theme.scaledInt(28) > column.w)
          h = column.h;
        c.setBounds(column.removeFromTop(Math.min(h, column.h)));
        column.removeFromTop(4);
      }
    }
  }

  routableKnobAt(position) {
    for (const k of this.knobs)
      if (k.frameTarget !== FrameTarget.None && k.slider.isVisible() && k.area().contains(position)) return k;
    return null;
  }

  isInterestedInDragSource(d) { return d.description === 'fxmod|frame'; }
  itemDragMove(d) { const k = this.routableKnobAt(d.localPosition); if (k !== this.dropKnob) { this.dropKnob = k; this.repaint(); } }
  itemDragEnter(d) { this.itemDragMove(d); }
  itemDragExit() { this.dropKnob = null; this.repaint(); }
  itemDropped(d) {
    this.dropKnob = null;
    this.repaint();
    const k = this.routableKnobAt(d.localPosition);
    if (k) {
      const route = this.proc.frameRouteFor(k.paramId);
      const amount = route >= 0 ? this.proc.frameRouteAmount(route) : 0;
      this.proc.routeFrameTo(k.paramId, amount !== 0 ? amount : 0.5);
    } else this.proc.setStatus('Drop FRAME on an FX or filter knob');
  }

  paintOverChildren(g) {
    if (this.dropKnob) {
      const r = this.dropKnob.area().toFloat().expanded(2);
      g.setColour(theme.accentBlue.withAlpha(0.2)); theme.fillBox(g, r, 5);
      g.setColour(theme.accentBlue); theme.strokeBox(g, r, 5, 1);
    }
  }

  showFrameMenu(k) {
    const route = this.proc.frameRouteFor(k.paramId);
    const current = route >= 0 ? this.proc.frameRouteAmount(route) : 0;
    const m = new PopupMenu();
    m.addSectionHeader('Frame > ' + frameTargetName(k.frameTarget));
    for (let i = 0; i < 6; ++i) m.addItem(i + 1, routeLabels[i], true, route >= 0 && Math.abs(current - routeAmounts[i]) < 0.001);
    m.addSeparator();
    m.addItem(100, 'Off', route >= 0);
    const id = k.paramId;
    m.showMenuAsync(new PopupMenuOptions().withTargetComponent(k.slider), (r) => {
      if (r === 0) return;
      if (r === 100) this.proc.clearFrameRoute(this.proc.frameRouteFor(id));
      else this.proc.routeFrameTo(id, routeAmounts[r - 1]);
    });
  }

  updateFrameRoutes() {
    const fxNow = this.proc.fxFramePosition(), voiceNow = this.proc.liveFramePosition();
    for (const k of this.knobs) {
      if (k.frameTarget === FrameTarget.None) continue;
      const route = this.proc.frameRouteFor(k.paramId);
      const routed = route >= 0;
      const amount = routed ? this.proc.frameRouteAmount(route) : 0;
      const perVoice = k.frameTarget === FrameTarget.FilterCutoff || k.frameTarget === FrameTarget.FilterReso;
      const now = routed ? (perVoice ? voiceNow : fxNow) : -1;
      if (routed === k.shownRouted && amount === k.shownAmount && Math.abs(now - k.shownNow) < 0.002) continue;
      const props = k.slider.getProperties();
      if (routed) { props.frameMod = amount; props.frameNow = now; }
      else { delete props.frameMod; delete props.frameNow; }
      k.shownRouted = routed; k.shownAmount = amount; k.shownNow = now;
      if (k.slider.isVisible()) k.slider.repaint();
    }
    if (this.routesView && this.routesView.isVisible()) this.routesView.refresh();
  }
}
