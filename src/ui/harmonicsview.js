// Port of src/ui/HarmonicsView.{h,cpp}: the harmonic level and phase strips.
import * as theme from './theme.js';
import { Component, MouseCursor } from './juce/component.js';
import { Rectangle } from './juce/geometry.js';
import { Justification } from './juce/graphics.js';
import { PopupMenu, PopupMenuOptions } from './juce/widgets.js';
import { gainToDecibels } from '../engine/juce.js';
import { HarmonicChannel, HarmonicOp, harmonicOpGenerates } from '../core/harmonicops.js';
import { kDrawnHarmonics, kViewHarmonics } from '../core/types.js';
import { roundToInt } from '../plugin/parameters.js';

const kBars = kDrawnHarmonics;
const derivedColour = () => theme.accent;
const drawnColour = () => theme.warning;
const DEG = '°';

function drawLegendSwatch(g, row, colour, text) {
  row = row.clone();
  const sz = theme.scaledInt(8);
  g.setColour(colour);
  theme.fillBox(g, row.removeFromLeft(sz).withSizeKeepingCentre(sz, sz).toFloat(), 2);
  row.removeFromLeft(5);
  g.setFont(theme.font(11));
  g.drawText(text, row, Justification.centredLeft, true);
}

export class HarmonicsView extends Component {
  static kCollapsedHeight = 22;
  static collapsedHeight() { return theme.scaledInt(HarmonicsView.kCollapsedHeight); }

  constructor(proc, channel = HarmonicChannel.Levels) {
    super('harmonics');
    this.proc = proc;
    this.channel = channel;
    this.barsArea = new Rectangle(); this.labelArea = new Rectangle(); this.titleArea = new Rectangle();
    this.shownFrame = -1;
    this.drawing = false; this.lastBar = -1; this.lastValue = 0;
    this.hoverBar = -1; this.hoverValue = '';
    this.evenOnly = false; this.oddOnly = false; this.snapQuarters = false; this.scaleByHarmonic = false;
    this.onCollapsedChanged = null;
    this.setTooltip(this.isPhaseView() ? 'Harmonic phase (0-360 deg). Green: formula. Orange: selected drawn node.'
      : 'Harmonic levels (dB). Green: formula. Orange: selected drawn node.');
    this.setMouseCursor(MouseCursor.CrosshairCursor);
    this.listener = { renderUpdated: () => this.repaint(), documentChanged: () => this.repaint() };
    proc.addListener(this.listener);
    this.startTimerHz(30);
  }

  isPhaseView() { return this.channel === HarmonicChannel.Phases; }
  isCollapsed() { return this.isPhaseView() && this.proc.uiPhaseCollapsed; }
  setCollapsed(c) {
    if (!this.isPhaseView() || c === this.isCollapsed()) return;
    this.proc.uiPhaseCollapsed = c;
    this.onCollapsedChanged?.();
    this.resized();
    this.repaint();
  }
  displayPosition() { return this.proc.displayFramePosition(); }
  timerCallback() {
    if (this.isCollapsed()) return;
    const r = this.proc.latestRender();
    if (r && r.frameIndex(this.displayPosition()) !== this.shownFrame) this.repaint();
  }
  resized() {
    const area = this.getLocalBounds().reduced(10, this.isCollapsed() ? 0 : 6);
    this.labelArea = area.removeFromLeft(Math.min(theme.scaledInt(120), Math.trunc(area.w / 4)));
    this.titleArea = this.isCollapsed() ? this.getLocalBounds() : this.labelArea.withHeight(theme.scaledInt(18)).expanded(4, 2);
    area.removeFromLeft(8);
    this.barsArea = area.withTrimmedTop(2).withTrimmedBottom(theme.scaledInt(13));
  }
  barAt(x) { const w = this.barsArea.w / kBars; return Math.min(kBars - 1, Math.max(0, Math.trunc((x - this.barsArea.x) / w))); }
  valueAt(y) {
    const v = Math.min(1, Math.max(0, (this.barsArea.getBottom() - y) / this.barsArea.h));
    return this.snapQuarters ? Math.round(v * 4) / 4 : v;
  }
  canDrawBar(bar) { const even = (bar + 1) % 2 === 0; return !((this.evenOnly && !even) || (this.oddOnly && even)); }
  storedValue(bar, shown) { return this.scaleByHarmonic && !this.isPhaseView() ? shown / (bar + 1) : shown; }
  shownValue(bar, stored) { return this.scaleByHarmonic && !this.isPhaseView() ? Math.min(1, stored * (bar + 1)) : stored; }

  paintTitle(g, labels) {
    const row = labels.removeFromTop(theme.scaledInt(18));
    if (this.isPhaseView()) {
      theme.drawDisclosure(g, row.removeFromLeft(theme.scaledInt(12)).toFloat(), true, theme.textDim);
      row.removeFromLeft(3);
      theme.drawSectionTitle(g, row, 'Phase', null, false);
    } else theme.drawSectionTitle(g, row, 'Harmonics');
  }
  paintCollapsed(g) {
    const row = this.getLocalBounds().reduced(10, 0);
    theme.drawDisclosure(g, row.removeFromLeft(theme.scaledInt(12)).toFloat(), false, theme.textDim);
    row.removeFromLeft(3);
    theme.drawSectionTitle(g, row.removeFromLeft(theme.sectionTitleWidth('Phase', false) + theme.scaledInt(4)), 'Phase', null, false);
    g.setColour(theme.textFaint);
    g.setFont(theme.font(10.5));
    g.drawText('click to expand', row, Justification.centredLeft, true);
  }

  paint(g) {
    theme.drawPanel(g, this.getLocalBounds());
    if (this.isCollapsed()) { this.paintCollapsed(g); return; }
    const dn = this.proc.selectedDrawnNode();
    if (dn) this.paintDrawn(g, dn); else this.paintDerived(g, this.displayPosition());
    const barW = this.barsArea.w / kBars;
    g.setColour(theme.textFaint);
    g.setFont(theme.font(10));
    const numW = theme.scaled(24), numH = theme.scaled(12);
    for (const h of [1, 8, 16, 24, 32, 40, 48, 56, 64])
      g.drawText(String(h), new Rectangle(this.barsArea.x + (h - 1) * barW, this.barsArea.getBottom() + 1, numW, numH), Justification.centredLeft);
    this.paintHover(g);
  }

  paintHover(g) {
    if (this.hoverBar < 0 || this.hoverBar >= kBars) return;
    const b = this.barsArea, barW = b.w / kBars;
    const column = new Rectangle(b.x + this.hoverBar * barW, b.y, barW, b.h);
    const active = theme.accentBlue;
    g.setColour(active.withAlpha(this.drawing ? 0.16 : 0.1)); g.fillRect(column);
    g.setColour(active.withAlpha(0.7)); g.fillRect(column.x, column.getBottom() - 1, column.w, 2);
    const numberFont = theme.font(11, true), valueFont = theme.mono(10.5);
    const number = String(this.hoverBar + 1);
    const numberW = numberFont.getStringWidthFloat(number);
    const valueW = this.hoverValue ? valueFont.getStringWidthFloat(this.hoverValue) + 6 : 0;
    const pad = theme.scaled(10);
    const w = numberW + valueW + (valueW > 0 ? theme.scaled(14) : pad), h = theme.scaled(13);
    const x = Math.min(b.getRight() + 4 - w, Math.max(b.x - 4, column.getCentreX() - (numberW + pad) * 0.5));
    const tag = new Rectangle(x, b.getBottom() + 1, w, h);
    g.setColour(theme.panel); g.fillRect(tag.expanded(2, 0));
    g.setColour(active); theme.fillBox(g, tag, h * 0.5);
    g.setColour(active.contrasting(0.85)); g.setFont(numberFont);
    g.drawText(number, tag.withWidth(numberW + pad), Justification.centred, false);
    if (valueW > 0) {
      g.setColour(active.contrasting(0.85).withAlpha(0.85)); g.setFont(valueFont);
      g.drawText(this.hoverValue, tag.withTrimmedLeft(numberW + theme.scaled(13)).withTrimmedRight(4), Justification.centredLeft, false);
    }
  }
  setHoverBar(bar) { if (bar !== this.hoverBar) { this.hoverBar = bar; this.repaint(); } }

  paintGrid(g) {
    if (!this.isPhaseView()) return;
    const b = this.barsArea;
    g.setFont(theme.font(9.5));
    const dw = theme.scaled(32), dh = theme.scaled(10);
    for (let q = 1; q <= 3; ++q) {
      const y = b.getBottom() - b.h * q / 4;
      g.setColour(theme.outline.withAlpha(q === 2 ? 0.9 : 0.5));
      g.drawHorizontalLine(Math.trunc(y), b.x, b.getRight());
      if (b.h >= 44) {
        g.setColour(theme.textFaint.withAlpha(0.8));
        g.drawText(q * 90 + DEG, new Rectangle(b.getRight() - dw - 2, y - dh - 1, dw, dh), Justification.centredRight);
      }
    }
  }

  paintDerived(g, position) {
    const r = this.proc.latestRender();
    {
      const labels = this.labelArea.clone();
      this.paintTitle(g, labels);
      if (labels.h >= theme.scaledInt(12))
        drawLegendSwatch(g, labels.removeFromTop(theme.scaledInt(15)), derivedColour(), 'from the formula');
      if (labels.h >= theme.scaledInt(13)) {
        g.setFont(theme.font(11));
        g.setColour(theme.textDim);
        let where = 'frame ' + position.toFixed(2);
        if (r && !r.usesFrame) where += ' (all frames alike)';
        const frameLines = labels.h >= theme.scaledInt(26) ? 2 : 1;
        g.drawFittedText(where, labels.removeFromTop(Math.min(labels.h, theme.scaledInt(frameLines === 2 ? 28 : 14))), Justification.topLeft, frameLines);
      }
      if (labels.h >= theme.scaledInt(13)) {
        g.setColour(theme.textFaint);
        g.setFont(theme.font(10.5));
        g.drawFittedText('click: copy / draw new\nright-click: options', labels, Justification.topLeft, Math.max(1, Math.trunc(labels.h / Math.max(1, theme.scaledInt(12)))));
      }
    }
    theme.drawPlotBackground(g, this.barsArea.toFloat().expanded(4, 3), 5);
    this.paintGrid(g);
    if (!r || r.viewHarmonics.length < r.numFrames * kViewHarmonics || r.viewPhases.length < r.numFrames * kViewHarmonics) return;
    const frame = r.frameIndex(position);
    this.shownFrame = frame;
    const mo = frame * kViewHarmonics;
    const mags = r.viewHarmonics, phases = r.viewPhases;
    let peak = 1.0e-9;
    for (let f = 0; f < r.numFrames; ++f)
      for (let h = 0; h < kBars; ++h) peak = Math.max(peak, mags[f * kViewHarmonics + h]);
    const bars = Array.from({ length: kBars }, () => ({ height: 0, level: 0, alpha: 1 }));
    for (let h = 0; h < kBars; ++h) {
      const db = gainToDecibels(mags[mo + h] / peak, -60);
      const loudness = (db + 60) / 60;
      if (loudness <= 0.01) continue;
      const height = this.isPhaseView() ? Math.max(1.5 / this.barsArea.h, phases[mo + h]) : loudness;
      const alpha = h % 2 === 0 ? 0.85 : 0.65;
      bars[h] = { height, level: loudness, alpha: this.isPhaseView() ? alpha * (0.35 + 0.65 * loudness) : alpha };
    }
    if (this.hoverBar >= 0 && this.hoverBar < kBars) {
      const db = gainToDecibels(mags[mo + this.hoverBar] / peak, -60);
      this.hoverValue = this.isPhaseView() ? roundToInt(phases[mo + this.hoverBar] * 360) + DEG : (db <= -59.9 ? 'off' : db.toFixed(1) + ' dB');
    }
    theme.drawSpectrum(g, this.barsArea.toFloat(), bars, derivedColour());
  }

  paintDrawn(g, node) {
    const values = this.isPhaseView() ? node.phases : node.levels;
    {
      const labels = this.labelArea.clone();
      this.paintTitle(g, labels);
      if (labels.h >= theme.scaledInt(12))
        drawLegendSwatch(g, labels.removeFromTop(theme.scaledInt(15)), drawnColour(), 'drawn (this node)');
      if (labels.h >= theme.scaledInt(13)) {
        g.setFont(theme.font(11));
        g.setColour(theme.textDim);
        const descLines = labels.h >= theme.scaledInt(26) ? 2 : 1;
        g.drawFittedText(this.isPhaseView() ? '0 to 360' + DEG + ', every frame' : 'same at every frame',
          labels.removeFromTop(Math.min(labels.h, theme.scaledInt(descLines === 2 ? 28 : 14))), Justification.topLeft, descLines);
      }
      if (labels.h >= theme.scaledInt(13)) {
        g.setColour(theme.textFaint);
        g.setFont(theme.font(10.5));
        g.drawFittedText('drag: draw\nright-click: options', labels, Justification.topLeft, Math.max(1, Math.trunc(labels.h / Math.max(1, theme.scaledInt(12)))));
      }
    }
    const field = this.barsArea.toFloat().expanded(4, 3);
    theme.drawPlotBackground(g, field, 5);
    g.setColour(drawnColour().withAlpha(0.06)); theme.fillBox(g, field, 5);
    g.setColour(drawnColour().withAlpha(0.45)); theme.strokeBox(g, field.reduced(0.5), 5, 1);
    this.paintGrid(g);
    const barW = this.barsArea.w / kBars;
    if (this.evenOnly || this.oddOnly) {
      g.setColour(theme.background.withAlpha(0.55));
      for (let h = 0; h < kBars; ++h)
        if (!this.canDrawBar(h)) g.fillRect(new Rectangle(this.barsArea.x + h * barW, this.barsArea.y, barW, this.barsArea.h));
    }
    let any = false;
    const bars = Array.from({ length: kBars }, () => ({ height: 0, level: 0, alpha: 1 }));
    for (let h = 0; h < kBars; ++h) {
      const stored = h < values.length ? values[h] : 0;
      const audible = h < node.levels.length && node.levels[h] > 0;
      any = any || stored > 0;
      let height = this.shownValue(h, stored);
      if (this.isPhaseView()) {
        if (!audible && stored <= 0) continue;
        height = Math.max(1.5 / this.barsArea.h, height);
      } else if (stored <= 0) continue;
      const alpha = (h % 2 === 0 ? 0.85 : 0.65) * (this.isPhaseView() && !audible ? 0.4 : 1);
      bars[h] = { height, level: height, alpha };
    }
    if (this.hoverBar >= 0 && this.hoverBar < kBars) {
      const stored = this.hoverBar < values.length ? values[this.hoverBar] : 0;
      this.hoverValue = this.isPhaseView() ? roundToInt(stored * 360) + DEG : (stored <= 0 ? 'off' : gainToDecibels(stored, -96).toFixed(1) + ' dB');
    }
    theme.drawSpectrum(g, this.barsArea.toFloat(), bars, drawnColour(), false);
    if (!any && this.barsArea.h >= 24) {
      g.setColour(drawnColour().withAlpha(0.7));
      g.setFont(theme.font(12));
      g.drawText(this.isPhaseView() ? 'All phases 0' + DEG : 'Nothing drawn', this.barsArea, Justification.centred, true);
    }
  }

  drawAt(p) {
    const bar = this.barAt(p.x), value = this.valueAt(p.y);
    const set = (b, v) => { if (this.canDrawBar(b)) this.proc.setDrawn(b, this.storedValue(b, v)); };
    if (this.lastBar < 0) set(bar, value);
    else {
      const step = bar >= this.lastBar ? 1 : -1;
      for (let b = this.lastBar; ; b += step) {
        const t = bar === this.lastBar ? 1 : (b - this.lastBar) / (bar - this.lastBar);
        const v = this.lastValue + t * (value - this.lastValue);
        set(b, this.snapQuarters ? Math.round(v * 4) / 4 : v);
        if (b === bar) break;
      }
    }
    this.lastBar = bar;
    this.lastValue = value;
  }

  showMenu(bar) {
    const phases = this.isPhaseView();
    const hasNode = this.proc.selectedDrawnNode() != null;
    const n = String(bar + 1);
    const enabled = (op) => hasNode || (!phases && harmonicOpGenerates(op));
    const entries = [
      [HarmonicOp.ClearAll, phases ? 'Clear All (all phases to 0' + DEG + ')' : 'Clear All'],
      [HarmonicOp.ClearHigh, 'Clear HF (Harmonic ' + n + ' to End)'],
      [HarmonicOp.ClearLow, 'Clear LF (Start to Harmonic ' + n + ')'],
      [HarmonicOp.GenerateSaw, 'Generate Saw'],
      [HarmonicOp.RandomizeLow, 'Randomize Low ' + n + ' Bins'],
      [HarmonicOp.RandomizeLowHalf, 'Randomize Low ' + n + ' Bins (with Half)'],
      [HarmonicOp.RandomizeAll, 'Randomize All'],
      [HarmonicOp.RandomGaps, 'Create Random Series Gaps'],
      [HarmonicOp.ProgressiveFade, 'Progressive Fade'],
      [HarmonicOp.OctaveUp, 'Shift Octave Up'],
      [HarmonicOp.OctaveDown, 'Shift Octave Down'],
      [HarmonicOp.RepeatGroup, 'Repeat Bin Group (Start to Harmonic ' + n + ')'],
    ];
    const m = new PopupMenu();
    if (!hasNode) m.addSectionHeader(phases ? 'No drawn node selected' : 'No drawn node: creates one');
    entries.forEach(([op, label], i) => {
      m.addItem(i + 1, label, enabled(op));
      if (op === HarmonicOp.ClearLow || op === HarmonicOp.GenerateSaw || op === HarmonicOp.RandomGaps || op === HarmonicOp.OctaveDown) m.addSeparator();
    });
    m.addSeparator();
    m.addItem(101, 'Draw Even Harmonics Only', true, this.evenOnly);
    m.addItem(102, 'Draw Odd Harmonics Only', true, this.oddOnly);
    m.addItem(103, 'Snap Vertical Draw to Quarters', true, this.snapQuarters);
    if (!phases) m.addItem(104, 'Scale Freq Values by Bin Index', true, this.scaleByHarmonic);
    if (phases) { m.addSeparator(); m.addItem(110, 'Hide Phase Strip'); }
    m.showMenuAsync(new PopupMenuOptions().withTargetComponent(this).withMousePosition(), (r) => {
      if (r === 0) return;
      switch (r) {
        case 101: this.evenOnly = !this.evenOnly; if (this.evenOnly) this.oddOnly = false; break;
        case 102: this.oddOnly = !this.oddOnly; if (this.oddOnly) this.evenOnly = false; break;
        case 103: this.snapQuarters = !this.snapQuarters; break;
        case 104: this.scaleByHarmonic = !this.scaleByHarmonic; break;
        case 110: this.setCollapsed(true); break;
        default:
          if (r >= 1 && r <= entries.length)
            this.proc.applyHarmonicOperation(this.channel, entries[r - 1][0], bar, (Math.random() * 4294967296) >>> 0);
      }
      this.repaint();
    });
  }

  showNewMenu() {
    // The selected node's harmonics at the shown frame, as a drawn node's levels and phases.
    let levels = [], phases = [];
    const r = this.proc.latestRender();
    if (r && r.viewHarmonics.length >= r.numFrames * kViewHarmonics && r.viewPhases.length >= r.numFrames * kViewHarmonics) {
      const o = r.frameIndex(this.displayPosition()) * kViewHarmonics;
      // Drawn levels top out at 1: scale down (keeping the shape) when louder.
      let peak = 0;
      for (let h = 0; h < kDrawnHarmonics; ++h) peak = Math.max(peak, r.viewHarmonics[o + h]);
      if (peak > 1.0e-6) {
        const scale = peak > 1 ? 1 / peak : 1;
        levels = new Array(kDrawnHarmonics).fill(0);
        phases = new Array(kDrawnHarmonics).fill(0);
        for (let h = 0; h < kDrawnHarmonics; ++h) {
          const a = r.viewHarmonics[o + h];
          if (a < peak * 1.0e-5) continue; // below -100 dB: silence
          levels[h] = Math.min(1, Math.max(0, Math.fround(a * scale)));
          phases[h] = r.viewPhases[o + h];
        }
      }
    }
    const m = new PopupMenu();
    m.addItem(1, 'Copy Harmonics', levels.length > 0);
    m.addItem(2, 'Draw New');
    m.showMenuAsync(new PopupMenuOptions().withTargetComponent(this).withMousePosition(), (res) => {
      if (res === 0) return;
      if (res === 1) this.proc.addDrawnNodeWith(levels, phases);
      else this.proc.addDrawnNodeWith([], []);
      this.repaint();
    });
  }

  mouseMove(e) {
    const overTitle = this.isPhaseView() && this.titleArea.contains(e.getPosition());
    this.setMouseCursor(overTitle ? MouseCursor.PointingHandCursor : MouseCursor.CrosshairCursor);
    const overBars = !this.isCollapsed() && this.barsArea.expanded(4, 4).withTrimmedBottom(-10).contains(e.getPosition());
    this.setHoverBar(overBars ? this.barAt(e.x) : -1);
  }
  mouseExit() { if (!this.drawing) this.setHoverBar(-1); }
  mouseDown(e) {
    if (this.isCollapsed()) { this.setCollapsed(false); return; }
    if (e.mods.isPopupMenu()) { this.showMenu(this.barAt(e.x)); return; }
    if (this.isPhaseView() && this.titleArea.contains(e.getPosition())) { this.setCollapsed(true); return; }
    // No drawn node to draw on: offer to copy these harmonics into a new one, or start an empty one.
    if (!this.proc.selectedDrawnNode()) {
      if (this.barsArea.expanded(4, 4).contains(e.getPosition())) this.showNewMenu();
      return;
    }
    this.drawing = true;
    this.lastBar = -1;
    this.proc.beginDrawing(this.channel);
    this.drawAt(e.getPosition());
    this.setHoverBar(this.barAt(e.x));
    this.repaint();
  }
  mouseDrag(e) { if (this.drawing) { this.drawAt(e.getPosition()); this.setHoverBar(this.barAt(e.x)); } }
  mouseUp() {
    if (!this.drawing) return;
    this.drawing = false;
    this.lastBar = -1;
    this.proc.endDrawing();
    if (!this.getLocalBounds().contains(this.getMouseXYRelative())) this.setHoverBar(-1);
    this.repaint();
  }
}
