// Port of src/ui/Tips.{h,cpp}: show-once tips (remembered in the browser's storage) and the tip card.
import * as theme from './theme.js';
import { Component } from './juce/component.js';
import { Rectangle } from './juce/geometry.js';
import { Colours } from './juce/colour.js';
import { Justification } from './juce/graphics.js';
import { TextButton, TextLayout, ColourIds as CI } from './juce/widgets.js';

const tips = [
  { id: 'welcome', title: 'FunctionDesigner2',
    body: 'Drag blocks onto the tree: functions wrap, values replace (Alt: always replace).\n'
      + 'Space (standalone): drone.   Ctrl+Z: undo.   ? menu: tips and shortcuts.' },
  { id: 'live-variables', title: 'Live variables',
    body: 'note, velocity, env, lfo and wheel follow the newest note, shared by all voices in Poly. '
      + 'Use Mono, or modulate the frame slider, for per-note behaviour.' },
  { id: 'frame', title: 'Frame-dependent formula', body: 'Frames now differ. Sweep with the frame slider or assign ENV/LFO to it.' },
  { id: 'spectral', title: 'Spectral mode', body: "The formula sets harmonic levels from 'harmonic' (1, 2, 3 ...). Saw: 1 / harmonic." },
  { id: 'hear-selection', title: 'Hear selection', body: 'Only the selected node is audible.' },
  { id: 'parameter', title: 'Parameters', body: 'Named knob values, automatable as Param 1-16. Right-click a knob for options.' },
  { id: 'drawn', title: 'Drawn harmonics', body: "Added a 'drawn' node. Each drawn node stores its own spectrum; select one to edit it." },
  { id: 'open-box', title: 'Block opened', body: 'Replaced by its equivalent math. Ctrl+Z restores the block.' },
  { id: 'safe-off', title: 'Safe output off', body: 'Raw level: may be loud or DC-offset. Hard clip at 0 dBFS remains.' },
  { id: 'sketches', title: 'Sketches', body: 'Muted secondary formulas. Drag one onto the formula to morph, blend, add, multiply, swap or nest it.' },
  { id: 'mutate', title: 'Mutate',
    body: '1-8: audition.   B: mutate chosen.   Enter: keep.   Backspace: back.\nWHERE IN THE WAVETABLE is relative to the frame slider.' },
  { id: 'shortcuts', title: 'Keyboard shortcuts',
    body: 'Ctrl+Z / Ctrl+Y   undo / redo\n'
      + 'Space   drone (standalone)\n'
      + 'Ctrl+M   mutate   (1-8 audition, B breed, Backspace back, Enter keep)\n\n'
      + 'Tree\n'
      + 'arrows   navigate\n'
      + 'type   quick insert (fold, 0.5, _ * 2)\n'
      + 'Enter   edit as text\n'
      + 'Delete   clear slot\n'
      + 'Ctrl+B   bypass       Ctrl+E   open block\n'
      + 'Ctrl+C / V / X   copy, paste, cut\n'
      + 'drag node   swap (Ctrl: copy)\n\n'
      + 'Layers\n'
      + 'drag   paint       Shift-drag   line\n'
      + 'drag point   move       double-click   add / remove point\n'
      + 'Alt-drag   invert snap\n'
      + 'drag bottom edge   resize lane\n'
      + 'Delete   remove layer\n'
      + 'right-click   shapes, smoothing, copy / paste' },
  { id: 'layers', title: 'Layers',
    body: 'Each lane sets where a harmonic, wave or effect applies across the wavetable. Right-click a lane for shapes and smoothing.' },
];

export function findTip(id) { return tips.find((t) => t.id === id) || null; }

export class TipStore {
  constructor() {
    try { this.data = JSON.parse(localStorage.getItem('fd2.tips') || '{}'); } catch { this.data = {}; }
  }
  save() { try { localStorage.setItem('fd2.tips', JSON.stringify(this.data)); } catch { /* ignore */ } }
  enabled() { return this.data.enabled !== false; }
  setEnabled(on) { this.data.enabled = on; this.save(); }
  seen(id) { return !!this.data['seen.' + id]; }
  markSeen(id) { this.data['seen.' + id] = true; this.save(); }
  resetAll() { this.data = { enabled: true }; this.save(); }
}

export class TipCard extends Component {
  constructor() {
    super('tipCard');
    this.tipId = ''; this.title = ''; this.body = '';
    this.gotIt = new TextButton('Got it');
    this.action = new TextButton('');
    this.turnOff = new TextButton('Turn tips off');
    this.onDismiss = null; this.onAction = null; this.onTurnOff = null;
    for (const b of [this.gotIt, this.action, this.turnOff]) { this.addChildComponent(b); b.setWantsKeyboardFocus(false); }
    this.gotIt.setVisible(true);
    this.turnOff.setVisible(true);
    this.lookAndFeelChanged();
    this.turnOff.setColour(CI.TextButton.buttonColourId, Colours.transparentBlack);
    this.turnOff.setColour(CI.TextButton.textColourOffId, theme.textDim);
    this.gotIt.onClick = () => this.onDismiss?.();
    this.action.onClick = () => this.onAction?.();
    this.turnOff.onClick = () => this.onTurnOff?.();
  }
  show(tip, actionLabel) {
    this.tipId = tip.id; this.title = tip.title; this.body = tip.body;
    this.action.setButtonText(actionLabel);
    this.action.setVisible(!!actionLabel);
    this.resized();
    this.repaint();
  }
  currentId() { return this.tipId; }
  layoutFor(width) {
    return TextLayout.create([
      { text: this.title + '\n', font: theme.font(15, true), colour: theme.text },
      { text: '\n', font: theme.font(5), colour: theme.text },
      { text: this.body, font: theme.font(13), colour: theme.text.withAlpha(0.9) },
    ], width, Justification.topLeft);
  }
  preferredHeight(width) { return Math.ceil(this.layoutFor(width - 32).getHeight()) + 32 + theme.scaledInt(40); }
  paint(g) {
    const r = this.getLocalBounds().toFloat().reduced(1);
    g.setColour(theme.panelRaised.brighter(0.06)); theme.fillBox(g, r, 8);
    g.setColour(theme.accent.withAlpha(0.7)); theme.strokeBox(g, r, 8, 1.5);
    theme.fillBox(g, r.withWidth(4).reduced(0, 10), 2);
    this.layoutFor(this.getWidth() - 32).draw(g, this.getLocalBounds().toFloat().reduced(16, 14).withTrimmedBottom(theme.scaled(36)));
  }
  resized() {
    const btnH = theme.scaledInt(28);
    const buttons = this.getLocalBounds().reduced(14, 12).removeFromBottom(btnH);
    this.gotIt.setBounds(buttons.removeFromRight(theme.scaledInt(80)));
    buttons.removeFromRight(8);
    if (this.action.isVisible()) this.action.setBounds(buttons.removeFromRight(Math.min(theme.scaledInt(150), this.action.getBestWidthForHeight(btnH) + 12)));
    this.turnOff.setBounds(buttons.removeFromLeft(theme.scaledInt(110)));
  }
  lookAndFeelChanged() { this.gotIt.setColour(CI.TextButton.buttonColourId, theme.accent.withAlpha(0.3)); }
}
