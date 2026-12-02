// Ports of src/ui/FoldTab.h, src/ui/Splitter.h and src/ui/TopBar.{h,cpp}.
import * as theme from './theme.js';
import { Component, MouseCursor } from './juce/component.js';
import { Rectangle, Point } from './juce/geometry.js';
import { Justification } from './juce/graphics.js';
import { TextButton, ColourIds as CI } from './juce/widgets.js';
import { Mode } from '../core/types.js';
import { FD2Processor } from '../plugin/processor.js';

export class FoldTab extends Component {
  static kStripWidth = 16;
  static kFoldedHeight = 22;
  static stripWidth() { return Math.min(24, Math.max(14, theme.scaledInt(FoldTab.kStripWidth))); }
  static foldedHeight() { return theme.scaledInt(FoldTab.kFoldedHeight); }
  constructor(title, summary) {
    super('foldTab');
    this.title = title; this.summary = summary; this.folded = false; this.onToggle = null;
    this.setMouseCursor(MouseCursor.PointingHandCursor);
    this.updateTooltip();
  }
  setFolded(f) { if (this.folded === f) return; this.folded = f; this.updateTooltip(); this.repaint(); }
  isFolded() { return this.folded; }
  paint(g) {
    const hot = this.isMouseOver();
    g.fillAll(hot ? theme.panelRaised.brighter(0.06) : theme.panel);
    g.setColour(theme.outline);
    if (this.folded) {
      g.drawHorizontalLine(0, 0, this.getWidth());
      const row = this.getLocalBounds().reduced(10, 0);
      theme.drawDisclosure(g, row.removeFromLeft(theme.scaledInt(12)).toFloat(), false, hot ? theme.text : theme.textDim);
      row.removeFromLeft(theme.scaledInt(3));
      const titleWidth = Math.min(row.w, theme.sectionTitleWidth(this.title, false) + theme.scaledInt(12));
      theme.drawSectionTitle(g, row.removeFromLeft(titleWidth), this.title, null, false);
      g.setColour(theme.textFaint);
      g.setFont(theme.font(10.5));
      g.drawText(this.summary, row, Justification.centredLeft, true);
    } else {
      g.drawVerticalLine(this.getWidth() - 1, 0, this.getHeight());
      g.drawHorizontalLine(0, 0, this.getWidth());
      theme.drawDisclosure(g, this.getLocalBounds().removeFromTop(FoldTab.foldedHeight()).toFloat(), true, hot ? theme.text : theme.textFaint);
    }
  }
  mouseEnter() { this.repaint(); }
  mouseExit() { this.repaint(); }
  mouseUp(e) { if (e.mouseWasClicked() && this.getLocalBounds().contains(e.getPosition()) && this.onToggle) this.onToggle(); }
  updateTooltip() { this.setTooltip(this.folded ? 'Show ' + this.title.toLowerCase() : 'Hide ' + this.title.toLowerCase()); }
}

export class Splitter extends Component {
  constructor(vertical) {
    super('splitter');
    this.vertical = vertical;
    this.over = false; this.dragging = false;
    this.onDragStart = null; this.onReset = null; this.onDrag = null;
    this.setMouseCursor(vertical ? MouseCursor.LeftRightResizeCursor : MouseCursor.UpDownResizeCursor);
    this.setTooltip('Drag to resize. Double-click to reset.');
  }
  paint(g) {
    const r = this.getLocalBounds().toFloat();
    const hot = this.over || this.dragging;
    g.setColour(hot ? theme.accent.withAlpha(0.35) : theme.outline.withAlpha(0.6));
    if (this.vertical) g.fillRect(r.withSizeKeepingCentre(this.dragging ? 2 : 1, r.h));
    else g.fillRect(r.withSizeKeepingCentre(r.w, this.dragging ? 2 : 1));
    g.setColour(hot ? theme.accent : theme.textFaint);
    const c = r.getCentre();
    for (let i = -1; i <= 1; ++i) {
      const p = this.vertical ? new Point(c.x, c.y + i * 5) : new Point(c.x + i * 5, c.y);
      g.fillEllipse(p.x - 1.2, p.y - 1.2, 2.4, 2.4);
    }
  }
  mouseEnter() { this.over = true; this.repaint(); }
  mouseExit() { this.over = false; this.repaint(); }
  mouseDown() { this.dragging = true; this.onDragStart?.(); this.repaint(); }
  mouseDrag(e) { this.onDrag?.(this.vertical ? e.getDistanceFromDragStartX() : e.getDistanceFromDragStartY()); }
  mouseUp() { this.dragging = false; this.repaint(); }
  mouseDoubleClick() { this.onReset?.(); }
}

export class TopBar extends Component {
  constructor(proc) {
    super('topBar');
    this.proc = proc;
    this.menuButton = new TextButton('Menu');
    this.waveformButton = new TextButton('Waveform');
    this.spectralButton = new TextButton('Spectral');
    this.safeButton = new TextButton('Safe output');
    this.hearButton = new TextButton('Hear selection');
    this.helpButton = new TextButton('?');
    this.droneButton = new TextButton('Drone');
    this.mutateButton = new TextButton('Mutate');
    this.readoutArea = new Rectangle();
    this.onMutate = null; this.onHelp = null; this.onMenu = null;
    for (const b of [this.menuButton, this.waveformButton, this.spectralButton, this.safeButton, this.hearButton, this.droneButton, this.mutateButton, this.helpButton]) {
      this.addAndMakeVisible(b);
      b.setWantsKeyboardFocus(false);
    }
    this.menuButton.setTooltip('Menu');
    this.waveformButton.setTooltip("Waveform mode (formula of 'phase')");
    this.spectralButton.setTooltip("Spectral mode (formula of 'harmonic')");
    this.safeButton.setTooltip('Normalize, remove DC, soft-limit');
    this.hearButton.setTooltip('Audition selected node only');
    this.helpButton.setTooltip('Tips and shortcuts');
    this.droneButton.setTooltip(proc.isStandalone() ? 'Hold last note (Space)' : 'Hold last note');
    this.mutateButton.setTooltip('Mutate (Ctrl+M)');
    this.waveformButton.setConnectedEdges(2);
    this.spectralButton.setConnectedEdges(1);
    this.menuButton.onClick = () => this.onMenu?.(this.menuButton);
    this.waveformButton.onClick = () => proc.setMode(Mode.Waveform);
    this.spectralButton.onClick = () => proc.setMode(Mode.Spectral);
    this.safeButton.onClick = () => proc.setSafeOutput(!proc.document().state.safeOutput);
    this.hearButton.onClick = () => proc.setHearSelection(!proc.document().hearSelection);
    this.helpButton.onClick = () => this.onHelp?.(this.helpButton);
    this.droneButton.onClick = () => {
      proc.setDrone(!proc.isDroneOn());
      this.refresh();
      if (proc.isDroneOn()) proc.setStatus('Drone: ' + FD2Processor.noteName(proc.droneNote()));
    };
    this.mutateButton.onClick = () => this.onMutate?.();
    this.lookAndFeelChanged();
    this.listener = { documentChanged: () => this.refresh(), renderUpdated: () => this.repaint() };
    proc.addListener(this.listener);
    this.refresh();
    this.startTimerHz(8);
  }
  timerCallback() { this.updateDroneLabel(); }
  refresh() {
    const doc = this.proc.document();
    this.waveformButton.setToggleState(doc.state.mode === Mode.Waveform);
    this.spectralButton.setToggleState(doc.state.mode === Mode.Spectral);
    this.safeButton.setToggleState(doc.state.safeOutput);
    this.hearButton.setToggleState(doc.hearSelection);
    this.droneButton.setToggleState(this.proc.isDroneOn());
    this.updateDroneLabel();
    this.repaint();
  }
  updateDroneLabel() {
    const t = 'Drone ' + FD2Processor.noteName(this.proc.droneNote());
    if (this.droneButton.getButtonText() !== t) this.droneButton.setButtonText(t);
    if (this.droneButton.getToggleState() !== this.proc.isDroneOn()) this.droneButton.setToggleState(this.proc.isDroneOn());
  }
  lookAndFeelChanged() { this.mutateButton.setColour(CI.TextButton.buttonColourId, theme.accent.withAlpha(0.22)); }
  paint(g) {
    theme.drawPanel(g, this.getLocalBounds());
    theme.drawHeaderRule(g, new Rectangle(0, this.getHeight() - 1, this.getWidth(), 1));
    theme.drawLogo(g, this.logoArea().toFloat());
    const r = this.proc.latestRender();
    if (r) {
      const safe = this.proc.document().state.safeOutput;
      let readout;
      if (r.silent) readout = 'silent';
      else if (safe) readout = 'gain x' + r.outputGain.toFixed(2) + '   dc ' + (-r.outputDc).toFixed(3);
      else readout = 'raw peak ' + r.rawPeak.toFixed(2) + (r.rawPeak > 1 ? '  (clips)' : '');
      g.setColour(r.silent || (!safe && r.rawPeak > 1) ? theme.warning : theme.textDim);
      g.setFont(theme.mono(12));
      g.drawText(readout, this.readoutArea, Justification.centredLeft, true);
    }
  }
  logoArea() {
    const h = Math.min(this.getHeight() - 8, theme.scaledInt(26));
    return new Rectangle(12, Math.trunc((this.getHeight() - h) / 2), Math.ceil(theme.logoWidth(h)) + 4, h);
  }
  resized() {
    const area = this.getLocalBounds().reduced(8, 6);
    const compact = this.getWidth() < theme.scaledInt(1300);
    area.removeFromLeft(this.logoArea().getRight() + 6 - area.x);
    this.hearButton.setButtonText(compact ? 'Hear sel.' : 'Hear selection');

    let helpW = theme.scaledInt(30);
    let mutateW = theme.scaledInt(compact ? 76 : 90);
    let droneW = theme.scaledInt(84);
    let hearW = theme.scaledInt(compact ? 84 : 116);
    let menuW = theme.scaledInt(64);
    let modeW = theme.scaledInt(84);
    let safeW = theme.scaledInt(96);
    let gap = theme.scaledInt(6);
    let bigGap = theme.scaledInt(compact ? 10 : 18);
    let rightGap = theme.scaledInt(10);

    const needed = menuW + bigGap + modeW * 2 + bigGap + safeW + gap
      + rightGap + hearW + gap + droneW + gap + mutateW + gap + helpW;
    if (needed > area.w && needed > 0) {
      const fit = area.w / needed;
      const sc = (v) => Math.max(1, Math.round(v * fit));
      helpW = sc(helpW); mutateW = sc(mutateW); droneW = sc(droneW); hearW = sc(hearW);
      menuW = sc(menuW); modeW = sc(modeW); safeW = sc(safeW);
      gap = Math.max(2, sc(gap)); bigGap = Math.max(4, sc(bigGap)); rightGap = Math.max(4, sc(rightGap));
    }

    this.helpButton.setBounds(area.removeFromRight(helpW));
    area.removeFromRight(gap);
    this.mutateButton.setBounds(area.removeFromRight(mutateW));
    area.removeFromRight(gap);
    this.droneButton.setBounds(area.removeFromRight(droneW));
    area.removeFromRight(gap);
    this.hearButton.setBounds(area.removeFromRight(hearW));
    area.removeFromRight(rightGap);
    this.menuButton.setBounds(area.removeFromLeft(menuW));
    area.removeFromLeft(bigGap);
    this.waveformButton.setBounds(area.removeFromLeft(modeW));
    this.spectralButton.setBounds(area.removeFromLeft(modeW));
    area.removeFromLeft(bigGap);
    this.safeButton.setBounds(area.removeFromLeft(safeW));
    area.removeFromLeft(gap);
    this.readoutArea = area;
  }
}
