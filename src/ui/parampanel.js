// Ports of src/ui/Prompt.h (TextPrompt) and src/ui/ParamPanel.{h,cpp}.
import * as theme from './theme.js';
import { Component, callAsync } from './juce/component.js';
import { Rectangle } from './juce/geometry.js';
import { Justification } from './juce/graphics.js';
import {
  Slider, Label, TextEditor, TextButton, PopupMenu, PopupMenuOptions, CallOutBox, SliderAttachment, ColourIds as CI,
} from './juce/widgets.js';
import { formatNumber } from '../core/printer.js';
import { InsertItem } from '../core/edits.js';
import { kNumParamSlots } from '../core/types.js';
import { ids } from '../plugin/parameters.js';

/** A small call-out with labelled text fields and an OK button. Enter confirms, Escape cancels. */
export class TextPrompt extends Component {
  constructor(title, labels, initial, callback) {
    super('prompt');
    this.title = title; this.callback = callback;
    this.labelComponents = []; this.editors = [];
    labels.forEach((text, i) => {
      const l = new Label('', text);
      l.setFont(theme.font(12));
      l.setColour(CI.Label.textColourId, theme.textDim);
      this.addAndMakeVisible(l);
      this.labelComponents.push(l);
      const e = new TextEditor();
      e.setText(initial[i] ?? '', false);
      e.setFont(theme.mono(14));
      e.onReturnKey = () => this.confirm();
      e.onEscapeKey = () => this.dismiss();
      this.addAndMakeVisible(e);
      this.editors.push(e);
    });
    this.ok = new TextButton('OK');
    this.ok.onClick = () => this.confirm();
    this.addAndMakeVisible(this.ok);
    this.setSize(theme.scaledInt(260), theme.scaledInt(40) + labels.length * theme.scaledInt(52) + theme.scaledInt(34));
  }
  paint(g) {
    g.setColour(theme.text);
    g.setFont(theme.font(14, true));
    g.drawText(this.title, this.getLocalBounds().reduced(8).removeFromTop(theme.scaledInt(22)), Justification.centredLeft);
  }
  resized() {
    const area = this.getLocalBounds().reduced(8);
    area.removeFromTop(theme.scaledInt(28));
    this.editors.forEach((e, i) => {
      this.labelComponents[i].setBounds(area.removeFromTop(theme.scaledInt(20)));
      e.setBounds(area.removeFromTop(theme.scaledInt(26)));
      area.removeFromTop(6);
    });
    this.ok.setBounds(area.removeFromBottom(theme.scaledInt(26)).removeFromRight(theme.scaledInt(80)));
  }
  static show(anchor, target, title, labels, initial, cb) {
    const content = new TextPrompt(title, labels, initial, cb);
    const box = CallOutBox.launchAsynchronously(content, anchor.localAreaToGlobal(target));
    callAsync(() => { if (content.editors.length) { content.editors[0].selectAllWhenFocused = true; content.editors[0].grabKeyboardFocus(); } });
    return box;
  }
  confirm() {
    const values = this.editors.map((e) => e.getText());
    const cb = this.callback;
    this.dismiss();
    cb?.(values);
  }
  dismiss() {
    for (const e of this.editors) e.stopEditing();
    const box = this.findParentComponentOfClass(CallOutBox);
    if (box) box.dismiss();
  }
}

const depths = [0.0, 0.25, 0.5, 1.0, -0.5, -1.0];
const depthLabels = ['Off', '+25%', '+50%', '+100%', '-50%', '-100%'];

class ParamKnob extends Component {
  constructor(proc, slot) {
    super('paramKnob');
    this.proc = proc; this.slot = slot; this.name = ''; this.dropHighlight = false;
    this.slider = new Slider(Slider.RotaryHorizontalVerticalDrag, Slider.NoTextBox);
    this.slider.setColour(CI.Slider.rotarySliderFillColourId, theme.paramColour);
    this.addAndMakeVisible(this.slider);
    this.attachment = new SliderAttachment(proc.parameters(), ids.slot(slot), this.slider);
    const prev = this.slider.onValueChange;
    this.slider.onValueChange = () => { prev?.(); this.repaint(); };
    this.slider.addMouseListener(this, false);
    this.refresh();
  }
  refresh() {
    const s = this.proc.document().state.slots[this.slot];
    this.name = s.name;
    this.slider.setTooltip(this.name + ': ' + formatNumber(s.minValue) + ' to ' + formatNumber(s.maxValue)
      + '  (Param ' + (this.slot + 1) + ')' + (s.wheelDepth !== 0 ? '  [wheel]' : '')
      + (this.proc.document().paramUsedInTree(s.name) ? '' : '  [unused]'));
    this.repaint();
  }
  paint(g) {
    const s = this.proc.document().state.slots[this.slot];
    const area = this.getLocalBounds();
    if (this.dropHighlight) { g.setColour(theme.accent.withAlpha(0.2)); theme.fillBox(g, area.toFloat(), 5); }
    const nameH = theme.scaledInt(16), valH = theme.scaledInt(14);
    const used = this.proc.document().paramUsedInTree(s.name);
    g.setColour(used ? theme.text : theme.textFaint);
    g.setFont(theme.mono(12.5));
    g.drawText(this.name, area.removeFromTop(nameH), Justification.centred, true);
    const value = this.proc.parameterValue(this.slot);
    g.setColour(theme.textDim);
    g.setFont(theme.mono(11));
    g.drawText(formatNumber(Math.round(value * 1000) / 1000), this.getLocalBounds().removeFromBottom(valH), Justification.centred, true);
    if (s.wheelDepth !== 0) { g.setColour(theme.accentBlue); g.fillEllipse(this.getWidth() - 9, nameH + 2, 5, 5); }
  }
  resized() { this.slider.setBounds(this.getLocalBounds().withTrimmedTop(theme.scaledInt(16)).withTrimmedBottom(theme.scaledInt(14)).reduced(4, 0)); }
  mouseDown(e) { if (e.mods.isPopupMenu()) this.showMenu(); }
  mouseDoubleClick(e) { if (e.eventComponent === this && e.y < theme.scaledInt(16)) this.rename(); }
  isInterestedInDragSource(d) { return String(d.description).startsWith('mod|'); }
  itemDragEnter() { this.dropHighlight = true; this.repaint(); }
  itemDragExit() { this.dropHighlight = false; this.repaint(); }
  itemDropped(d) {
    this.dropHighlight = false;
    this.repaint();
    if (d.description === 'mod|wheel') this.proc.setParameterWheelDepth(this.slot, 0.5);
    else this.proc.setStatus('Parameters accept the mod wheel only');
  }
  rename() {
    TextPrompt.show(this, this.getLocalBounds(), 'Rename parameter', ['Name'], [this.name], (v) => this.proc.renameParameter(this.slot, v[0]));
  }
  showMenu() {
    const s = this.proc.document().state.slots[this.slot];
    const wheel = new PopupMenu();
    for (let i = 0; i < 6; ++i) wheel.addItem(100 + i, depthLabels[i], true, s.wheelDepth === depths[i]);
    const m = new PopupMenu();
    m.addItem(1, 'Rename...');
    m.addItem(2, 'Set range...');
    m.addSubMenu('Mod wheel', wheel);
    m.addItem(3, 'Insert at selection');
    m.addItem(4, 'Sweep in 3D view');
    m.addSeparator();
    m.addItem(5, 'Remove');
    m.showMenuAsync(new PopupMenuOptions(), (r) => {
      if (r === 0) return;
      const info = this.proc.document().state.slots[this.slot];
      if (r >= 100) { this.proc.setParameterWheelDepth(this.slot, depths[r - 100]); return; }
      switch (r) {
        case 1: this.rename(); break;
        case 2:
          TextPrompt.show(this, this.getLocalBounds(), 'Range of ' + this.name, ['Minimum', 'Maximum'],
            [formatNumber(info.minValue), formatNumber(info.maxValue)],
            (v) => this.proc.setParameterRange(this.slot, parseFloat(v[0]) || 0, parseFloat(v[1]) || 0));
          break;
        case 3: this.proc.applyItem(0, InsertItem.param(info.name), false); break;
        case 4: this.proc.set3DAxis(info.name); this.proc.setStatus('3D axis: ' + info.name); break;
        case 5: this.proc.removeParameter(this.slot); break;
      }
    });
  }
}

export class ParamPanel extends Component {
  constructor(proc) {
    super('paramPanel');
    this.proc = proc;
    this.knobs = []; this.shownSlots = [];
    this.addButton = new TextButton('+ New');
    this.addAndMakeVisible(this.addButton);
    this.addButton.setWantsKeyboardFocus(false);
    this.addButton.setTooltip('New parameter');
    this.addButton.onClick = () => proc.createParameter('p');
    this.listener = { documentChanged: () => this.documentChanged() };
    proc.addListener(this.listener);
    this.documentChanged();
  }
  documentChanged() {
    const slots = [];
    for (let i = 0; i < kNumParamSlots; ++i) if (this.proc.document().state.slots[i].inUse()) slots.push(i);
    if (slots.join(',') !== this.shownSlots.join(',')) {
      this.shownSlots = slots;
      for (const k of this.knobs) { k.attachment.detach(); this.removeChildComponent(k); }
      this.knobs = slots.map((s) => { const k = new ParamKnob(this.proc, s); this.addAndMakeVisible(k); return k; });
      this.resized();
    }
    for (const k of this.knobs) k.refresh();
    this.repaint();
  }
  paint(g) {
    theme.drawPanel(g, this.getLocalBounds());
    g.setColour(theme.outline);
    g.drawVerticalLine(0, 0, this.getHeight());
    const headerH = theme.scaledInt(24);
    theme.drawSectionTitle(g, this.getLocalBounds().reduced(10, 6).removeFromTop(headerH), 'Parameters');
    if (this.knobs.length === 0) {
      g.setColour(theme.textFaint);
      g.setFont(theme.font(13));
      g.drawFittedText('No parameters', this.getLocalBounds().reduced(14).withTrimmedTop(headerH + 6), Justification.topLeft, 1);
    }
  }
  resized() {
    const area = this.getLocalBounds().reduced(8, 6);
    const header = area.removeFromTop(theme.scaledInt(24));
    this.addButton.setBounds(header.removeFromRight(theme.scaledInt(60)).reduced(0, 1));
    area.removeFromTop(6);
    // Rotary knob height stays fixed at 50 px; only label/value rows grow with UI scale.
    const knobW = Math.max(72, theme.scaledInt(60));
    const knobH = theme.scaledInt(16) + 50 + theme.scaledInt(14) + 4;
    const perRow = Math.max(1, Math.trunc(area.w / knobW));
    this.knobs.forEach((k, i) => {
      k.setBounds(area.x + (i % perRow) * knobW, area.y + Math.trunc(i / perRow) * knobH, knobW - 4, knobH - 4);
      k.resized();
    });
  }
}
