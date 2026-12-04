// Port of src/ui/HarmonicsView.{h,cpp}: the harmonic level and phase strips.
import * as theme from './theme.js';
import { Component, MouseCursor } from './juce/component.js';
import { Rectangle } from './juce/geometry.js';
import { Justification } from './juce/graphics.js';
import { PopupMenu, PopupMenuOptions } from './juce/widgets.js';
import { gainToDecibels } from '../engine/juce.js';
import { HarmonicChannel, HarmonicOp, harmonicOpGenerates, drawnValueAt, hasDrawnLevels } from '../core/harmonicops.js';
import { kDrawnHarmonics, kViewHarmonics, kHarmonicTicks, kMaxHarmonicTick } from '../core/types.js';
import { roundToInt } from '../plugin/parameters.js';
import { TextPrompt } from './parampanel.js';

const kBars = 64; // bars across the strip
/** The grid multipliers on offer, as steps in 1/kHarmonicTicks of a harmonic: 8x down to 1/32x. */
const kGridSteps = [256, 128, 64, 32, 16, 8, 4, 2, 1];
const isGridStep = (step) => kGridSteps.includes(step);
// The first bar is at 0 (the DC, never drawn) only on grids coarser than 1x, so harmonic 1 still shows.
const minGridStart = (step) => (step > kHarmonicTicks ? 0 : step);
const maxGridStart = (step, bars) => Math.max(minGridStart(step), Math.trunc((kMaxHarmonicTick - (bars - 1) * step) / step) * step);
/** A grid position as text: "3", "1.25". */
export const positionText = (tick) => String(tick / kHarmonicTicks);
/** A grid step as its multiplier: "8x", "1x", "1/4x". */
export const stepText = (step) => (step >= kHarmonicTicks ? step / kHarmonicTicks + 'x' : '1/' + kHarmonicTicks / step + 'x');

/** The loudest harmonic in the whole wavetable: the view's full height, so moving the frame shows real level changes. */
/** The line under the legend: it takes a second line only when it needs one, leaving the help below its room. */
function drawStateLine(g, labels, text) {
  const wraps = labels.h >= theme.scaledInt(26) && g.getCurrentFont().getStringWidthFloat(text) * 0.85 > labels.w;
  g.drawFittedText(text, labels.removeFromTop(Math.min(labels.h, theme.scaledInt(wraps ? 28 : 14))), Justification.topLeft, wraps ? 2 : 1, 0.85);
}

/** The help at the bottom of the labels: only the lines that fit whole. */
function drawHelpLines(g, labels, lines) {
  const lineHeight = theme.scaledInt(11);
  for (const line of lines) {
    if (labels.h < lineHeight) break;
    g.drawFittedText(line, labels.removeFromTop(lineHeight), Justification.centredLeft, 1, 0.85);
  }
}

function viewPeak(r) {
  let peak = 1.0e-9;
  const n = Math.min(r.viewHarmonics.length, r.numFrames * kViewHarmonics);
  for (let i = 0; i < n; ++i) peak = Math.max(peak, r.viewHarmonics[i]);
  return peak;
}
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

  /** Harmonic numbers typed by the user: "4", "2 5 7", "1-6" (each 1 to kDrawnHarmonics, no repeats). */
  static parseHarmonicList(text) {
    const out = [];
    const add = (h) => { if (h >= 1 && h <= kDrawnHarmonics && !out.includes(h)) out.push(h); };
    for (let token of String(text).split(/[ ,;]+/)) {
      token = token.trim();
      if (!token) continue;
      // A range: "1-6" is 1, 2, 3, 4, 5 and 6.
      const dash = token.indexOf('-');
      if (dash > 0) {
        const a = parseInt(token.substring(0, dash), 10) || 0, b = parseInt(token.substring(dash + 1), 10) || 0;
        if (a >= 1 && b >= a) for (let h = a; h <= Math.min(b, kDrawnHarmonics); ++h) add(h);
        continue;
      }
      if (/^[0-9]+$/.test(token)) add(parseInt(token, 10));
    }
    return out;
  }

  /** Drawn levels as the harmonics that sound, in that form: "1-6 9" (in-between harmonics are left out). */
  static harmonicListText(levels) {
    // Runs of three or more as ranges: "1-6 9 12".
    const parts = [];
    const n = levels.length;
    for (let h = 0; h < n;) {
      if (!(levels[h] > 0)) { ++h; continue; }
      let end = h;
      while (end + 1 < n && levels[end + 1] > 0) ++end;
      if (end - h >= 2) parts.push((h + 1) + '-' + (end + 1));
      else for (let k = h; k <= end; ++k) parts.push(String(k + 1));
      h = end + 1;
    }
    return parts.join(' ');
  }

  constructor(proc, channel = HarmonicChannel.Levels) {
    super('harmonics');
    this.proc = proc;
    this.channel = channel;
    this.barsArea = new Rectangle(); this.labelArea = new Rectangle(); this.titleArea = new Rectangle();
    this.shownFrame = -1; this.shownStep = -1; this.shownStart = -1;
    // The grid control under the title (empty when it doesn't fit), and wheel movement not yet turned into a step.
    this.gridMinus = new Rectangle(); this.gridChip = new Rectangle(); this.gridPlus = new Rectangle();
    this.wheelZoom = 0; this.wheelScroll = 0;
    this.drawing = false; this.lastBar = -1; this.lastValue = 0;
    this.hoverBar = -1; this.hoverValue = '';
    this.evenOnly = false; this.oddOnly = false; this.snapQuarters = false; this.scaleByHarmonic = false;
    this.onCollapsedChanged = null;
    this.setTooltip(this.isPhaseView() ? 'Harmonic phase (0-360 deg): formula, or the selected drawn node. Wheel: scroll. Ctrl+wheel: grid.'
      : 'Harmonic levels: formula, or the selected drawn node. Wheel: scroll. Ctrl+wheel: grid.');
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
    // The other strip changed the shared grid.
    if (this.gridStep() !== this.shownStep || this.gridStart() !== this.shownStart) { this.repaint(); return; }
    const r = this.proc.latestRender();
    if (r && r.frameIndex(this.displayPosition()) !== this.shownFrame) this.repaint();
  }
  resized() {
    const area = this.getLocalBounds().reduced(10, this.isCollapsed() ? 0 : 6);
    this.labelArea = area.removeFromLeft(Math.min(theme.scaledInt(120), Math.trunc(area.w / 4)));
    this.titleArea = this.isCollapsed() ? this.getLocalBounds() : this.labelArea.withHeight(theme.scaledInt(18)).expanded(4, 2);
    area.removeFromLeft(8);
    this.barsArea = area.withTrimmedTop(2).withTrimmedBottom(theme.scaledInt(13));
    // The grid control: a row under the title, when there's room for it.
    this.gridMinus = new Rectangle(); this.gridChip = new Rectangle(); this.gridPlus = new Rectangle();
    const labels = this.labelArea.withTrimmedTop(theme.scaledInt(18) + 1);
    if (!this.isCollapsed() && labels.h >= theme.scaledInt(16)) {
      const row = labels.removeFromTop(theme.scaledInt(16)).withWidth(Math.min(labels.w, theme.scaledInt(96)));
      this.gridMinus = row.removeFromLeft(theme.scaledInt(18));
      this.gridPlus = row.removeFromRight(theme.scaledInt(18));
      this.gridChip = row.reduced(2, 0);
    }
  }
  barAt(x) { const w = this.barsArea.w / kBars; return Math.min(kBars - 1, Math.max(0, Math.trunc((x - this.barsArea.x) / w))); }

  // The grid, shared with the other strip through the processor.
  gridStep() { const step = this.proc.uiHarmonicStep; return isGridStep(step) ? step : kHarmonicTicks; }
  gridStart() {
    const step = this.gridStep();
    const start = Math.trunc(this.proc.uiHarmonicStart / step) * step;
    return Math.min(maxGridStart(step, kBars), Math.max(minGridStart(step), start));
  }
  tickAt(bar) { return this.gridStart() + bar * this.gridStep(); }
  xForTick(tick) { return this.barsArea.x + ((tick - this.gridStart()) / this.gridStep() + 0.5) * (this.barsArea.w / kBars); }
  /** How many whole harmonics the "whole spectrum" operations fill: up to the last one in view. */
  harmonicsInView() { return Math.min(kDrawnHarmonics, Math.max(1, Math.trunc(this.tickAt(kBars - 1) / kHarmonicTicks))); }
  setGrid(step, start) {
    if (!isGridStep(step)) return;
    start = Math.min(maxGridStart(step, kBars), Math.max(minGridStart(step), Math.trunc(start / step) * step));
    this.proc.uiHarmonicStep = step;
    this.proc.uiHarmonicStart = start;
    this.repaint();
  }
  setGridStep(step) {
    const oldStep = this.gridStep(), oldStart = this.gridStart();
    if (step === oldStep || !isGridStep(step)) return;
    // Keep the harmonic last drawn or clicked where it is on screen; if it's out of view, keep the middle.
    let anchor = this.proc.uiHarmonicAnchor;
    let bar = (anchor - oldStart) / oldStep;
    if (bar < 0 || bar > kBars - 1) { bar = kBars / 2; anchor = oldStart + (kBars / 2) * oldStep; }
    this.setGrid(step, roundToInt((anchor - bar * step) / step) * step);
    this.proc.setStatus('Grid ' + stepText(step));
  }
  stepGrid(dir) {
    const i = kGridSteps.indexOf(this.gridStep());
    if (i + dir >= 0 && i + dir < kGridSteps.length) this.setGridStep(kGridSteps[i + dir]);
  }
  scrollBars(bars) { if (bars !== 0) this.setGrid(this.gridStep(), this.gridStart() + bars * this.gridStep()); }
  setAnchor(bar) { this.proc.uiHarmonicAnchor = this.tickAt(Math.min(kBars - 1, Math.max(0, bar))); }
  showGridMenu() {
    const m = new PopupMenu();
    m.addSectionHeader('Grid');
    kGridSteps.forEach((step, i) => m.addItem(i + 1, stepText(step), true, step === this.gridStep()));
    m.showMenuAsync(new PopupMenuOptions().withTargetComponent(this).withMousePosition(), (r) => {
      if (r >= 1 && r <= kGridSteps.length) this.setGridStep(kGridSteps[r - 1]);
    });
  }
  valueAt(y) {
    const v = Math.min(1, Math.max(0, (this.barsArea.getBottom() - y) / this.barsArea.h));
    return this.snapQuarters ? Math.round(v * 4) / 4 : v;
  }
  canDrawAt(tick) {
    if (tick <= 0 || tick > kMaxHarmonicTick) return false;
    if (!this.evenOnly && !this.oddOnly) return true;
    // Even or odd only: whole harmonics only.
    const whole = tick % kHarmonicTicks === 0;
    const even = whole && (tick / kHarmonicTicks) % 2 === 0;
    return whole && !((this.evenOnly && !even) || (this.oddOnly && even));
  }
  storedValue(tick, shown) { return this.scaleByHarmonic && !this.isPhaseView() ? Math.min(1, shown / (tick / kHarmonicTicks)) : shown; }
  shownValue(tick, stored) { return this.scaleByHarmonic && !this.isPhaseView() ? Math.min(1, stored * (tick / kHarmonicTicks)) : stored; }

  paintTitle(g, labels) {
    const row = labels.removeFromTop(theme.scaledInt(18));
    if (this.isPhaseView()) {
      theme.drawDisclosure(g, row.removeFromLeft(theme.scaledInt(12)).toFloat(), true, theme.textDim);
      row.removeFromLeft(3);
      theme.drawSectionTitle(g, row, 'Phase', null, false);
    } else theme.drawSectionTitle(g, row, 'Harmonics');
  }
  paintGridControl(g, labels) {
    if (this.gridChip.isEmpty()) return;
    labels.removeFromTop(this.gridChip.getBottom() - labels.y + 2);
    const step = this.gridStep();
    const drawArrow = (r, text, enabled) => {
      g.setColour(enabled ? theme.textDim : theme.textFaint.withAlpha(0.4));
      g.setFont(theme.font(13, true));
      g.drawText(text, r, Justification.centred, false);
    };
    drawArrow(this.gridMinus, '\u2212', step !== kGridSteps[kGridSteps.length - 1]);
    drawArrow(this.gridPlus, '+', step !== kGridSteps[0]);
    g.setColour(theme.outline.withAlpha(0.8));
    theme.strokeBox(g, this.gridChip.toFloat().reduced(0.5), this.gridChip.h * 0.5, 1);
    g.setColour(step === kHarmonicTicks ? theme.textDim : theme.accentBlue);
    g.setFont(theme.mono(10.5));
    g.drawText(stepText(step), this.gridChip, Justification.centred, false);
  }
  paintAxis(g) {
    const b = this.barsArea, barW = b.w / kBars, step = this.gridStep();
    g.setColour(theme.textFaint);
    g.setFont(theme.font(10));
    const numW = theme.scaled(40), numH = theme.scaled(12);
    // The first bar, then every 8th grid position (1x: 1, 8, 16, ...), never crowded.
    let lastLabelled = -100;
    for (let i = 0; i < kBars; ++i) {
      const tick = this.tickAt(i);
      if ((i !== 0 && Math.trunc(tick / step) % 8 !== 0) || i - lastLabelled < 5) continue;
      g.drawText(positionText(tick), new Rectangle(b.x + i * barW, b.getBottom() + 1, numW, numH), Justification.centredLeft);
      lastLabelled = i;
    }
    // Where the view is among all the harmonics, when it can scroll.
    const minStart = minGridStart(step), maxStart = maxGridStart(step, kBars);
    if (maxStart > minStart) {
      const span = kMaxHarmonicTick - minStart;
      const track = new Rectangle(b.x, b.y - 3, b.w, 2);
      const x0 = (this.gridStart() - minStart) / span, x1 = (this.tickAt(kBars - 1) - minStart) / span;
      g.setColour(theme.outline.withAlpha(0.5)); g.fillRect(track);
      g.setColour(theme.accentBlue.withAlpha(0.7));
      g.fillRect(track.withX(track.x + x0 * track.w).withWidth(Math.max(3, (x1 - x0) * track.w)));
    }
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
    this.shownStep = this.gridStep();
    this.shownStart = this.gridStart();
    this.paintAxis(g);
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
    const number = positionText(this.tickAt(this.hoverBar));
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
      this.paintGridControl(g, labels);
      if (labels.h >= theme.scaledInt(12))
        drawLegendSwatch(g, labels.removeFromTop(theme.scaledInt(15)), derivedColour(), 'from the formula');
      if (labels.h >= theme.scaledInt(13)) {
        g.setFont(theme.font(11));
        g.setColour(theme.textDim);
        let where = 'frame ' + position.toFixed(2);
        if (r && !r.usesFrame) where += ' (all frames alike)';
        drawStateLine(g, labels, where);
      }
      g.setColour(theme.textFaint);
      g.setFont(theme.font(10.5));
      drawHelpLines(g, labels, ['click: copy / draw new', 'right-click: options']);
    }
    theme.drawPlotBackground(g, this.barsArea.toFloat().expanded(4, 3), 5);
    this.paintGrid(g);
    if (!r || r.viewHarmonics.length < r.numFrames * kViewHarmonics || r.viewPhases.length < r.numFrames * kViewHarmonics) return;
    const frame = r.frameIndex(position);
    this.shownFrame = frame;
    const mo = frame * kViewHarmonics;
    const mags = r.viewHarmonics, phases = r.viewPhases;
    const peak = viewPeak(r);
    // The whole harmonic at a bar (0-based), or -1 where the bar is between harmonics: those show nothing.
    const harmonicAt = (bar) => {
      const tick = this.tickAt(bar);
      return tick > 0 && tick % kHarmonicTicks === 0 && tick / kHarmonicTicks <= kViewHarmonics ? tick / kHarmonicTicks - 1 : -1;
    };
    // Levels are linear (as in Serum): Copy Harmonics gives a drawing with exactly these heights.
    const bars = Array.from({ length: kBars }, () => ({ height: 0, level: 0, alpha: 1 }));
    for (let b = 0; b < kBars; ++b) {
      const h = harmonicAt(b);
      if (h < 0) continue;
      const level = mags[mo + h] / peak;
      const loudness = (gainToDecibels(level, -60) + 60) / 60;
      if (loudness <= 0.01) continue;
      const height = this.isPhaseView() ? Math.max(1.5 / this.barsArea.h, phases[mo + h]) : level;
      const alpha = h % 2 === 0 ? 0.85 : 0.65;
      bars[b] = { height, level: loudness, alpha: this.isPhaseView() ? alpha * (0.35 + 0.65 * loudness) : alpha };
    }
    if (this.hoverBar >= 0 && this.hoverBar < kBars) {
      const h = harmonicAt(this.hoverBar);
      const db = h < 0 ? -60 : gainToDecibels(mags[mo + h] / peak, -60);
      this.hoverValue = h < 0 ? '' : this.isPhaseView() ? roundToInt(phases[mo + h] * 360) + DEG : (db <= -59.9 ? 'off' : db.toFixed(1) + ' dB');
    }
    theme.drawSpectrum(g, this.barsArea.toFloat(), bars, derivedColour());
  }

  paintDrawn(g, node) {
    const values = this.isPhaseView() ? node.phases : node.levels;
    {
      const labels = this.labelArea.clone();
      this.paintTitle(g, labels);
      this.paintGridControl(g, labels);
      if (labels.h >= theme.scaledInt(12))
        drawLegendSwatch(g, labels.removeFromTop(theme.scaledInt(15)), drawnColour(), 'drawn (this node)');
      if (labels.h >= theme.scaledInt(13)) {
        g.setFont(theme.font(11));
        g.setColour(theme.textDim);
        drawStateLine(g, labels, this.isPhaseView() ? '0 to 360' + DEG + ', every frame' : 'same at every frame');
      }
      g.setColour(theme.textFaint);
      g.setFont(theme.font(10.5));
      drawHelpLines(g, labels, ['drag: draw', 'right-click: options']);
    }
    const field = this.barsArea.toFloat().expanded(4, 3);
    theme.drawPlotBackground(g, field, 5);
    g.setColour(drawnColour().withAlpha(0.06)); theme.fillBox(g, field, 5);
    g.setColour(drawnColour().withAlpha(0.45)); theme.strokeBox(g, field.reduced(0.5), 5, 1);
    this.paintGrid(g);
    // Bars you can't draw on (even/odd only, the DC) are shaded.
    const barW = this.barsArea.w / kBars;
    g.setColour(theme.background.withAlpha(0.55));
    for (let b = 0; b < kBars; ++b)
      if (!this.canDrawAt(this.tickAt(b))) g.fillRect(new Rectangle(this.barsArea.x + b * barW, this.barsArea.y, barW, this.barsArea.h));
    const any = this.isPhaseView() ? node.partialPhases.size > 0 || values.some((x) => x > 0) : hasDrawnLevels(node);
    this.paintBetween(g, node);
    const bars = Array.from({ length: kBars }, () => ({ height: 0, level: 0, alpha: 1 }));
    for (let b = 0; b < kBars; ++b) {
      const tick = this.tickAt(b);
      const h = tick / kHarmonicTicks - 1; // for odd / even shading
      const stored = drawnValueAt(node, this.channel, tick);
      const audible = drawnValueAt(node, HarmonicChannel.Levels, tick) > 0;
      let height = this.shownValue(tick, stored);
      if (this.isPhaseView()) {
        if (!audible && stored <= 0) continue;
        height = Math.max(1.5 / this.barsArea.h, height);
      } else if (stored <= 0) continue;
      const alpha = (h % 2 === 0 ? 0.85 : 0.65) * (this.isPhaseView() && !audible ? 0.4 : 1);
      bars[b] = { height, level: height, alpha };
    }
    if (this.hoverBar >= 0 && this.hoverBar < kBars) {
      const stored = drawnValueAt(node, this.channel, this.tickAt(this.hoverBar));
      this.hoverValue = this.isPhaseView() ? roundToInt(stored * 360) + DEG : (stored <= 0 ? 'off' : gainToDecibels(stored, -96).toFixed(1) + ' dB');
    }
    theme.drawSpectrum(g, this.barsArea.toFloat(), bars, drawnColour(), false);
    if (!any && this.barsArea.h >= 24) {
      g.setColour(drawnColour().withAlpha(0.7));
      g.setFont(theme.font(12));
      g.drawText(this.isPhaseView() ? 'All phases 0' + DEG : 'Nothing drawn', this.barsArea, Justification.centred, true);
    }
  }

  /** Drawn harmonics off the grid: a thin pin at each one's exact place. */
  paintBetween(g, node) {
    const step = this.gridStep(), phases = this.isPhaseView(), b = this.barsArea;
    const floorY = b.getBottom(), h = b.h;
    // Every drawn harmonic off the grid and in view, the tallest per pixel column.
    const tallest = new Float32Array(Math.max(1, Math.trunc(b.w))).fill(-1);
    const add = (tick) => {
      if (tick % step === 0) return; // on the grid: it has its bar
      const level = drawnValueAt(node, HarmonicChannel.Levels, tick), value = drawnValueAt(node, this.channel, tick);
      if (phases ? (level <= 0 && value <= 0) : value <= 0) return;
      const x = Math.floor(this.xForTick(tick)) - b.x;
      if (x < 0 || x >= tallest.length) return;
      tallest[x] = Math.max(tallest[x], phases ? Math.max(1.5 / h, value) : this.shownValue(tick, value));
    };
    const whole = phases ? node.phases : node.levels;
    for (let i = 0; i < Math.max(whole.length, node.levels.length); ++i) add((i + 1) * kHarmonicTicks);
    for (const tick of node.partialLevels.keys()) add(tick);
    if (phases) for (const tick of node.partialPhases.keys()) if (!node.partialLevels.has(tick)) add(tick);
    // A thin pin per harmonic: a faint stem and a dot at its height.
    const colour = drawnColour(), dot = theme.scaled(2);
    for (let x = 0; x < tallest.length; ++x) {
      if (tallest[x] < 0) continue;
      const px = b.x + x + 0.5, y = floorY - Math.min(1, Math.max(0, tallest[x])) * h;
      g.setColour(colour.withAlpha(0.35)); g.drawVerticalLine(b.x + x, y, floorY);
      g.setColour(colour.withAlpha(0.9)); g.fillEllipse(px - dot, y - dot, dot * 2, dot * 2);
    }
  }

  drawAt(p) {
    const bar = this.barAt(p.x), value = this.valueAt(p.y);
    const set = (b, v) => {
      const tick = this.tickAt(b);
      if (this.canDrawAt(tick)) this.proc.setDrawnAt(tick, this.storedValue(tick, v));
    };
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
    this.setAnchor(bar);
  }

  showMenu(bar) {
    const phases = this.isPhaseView();
    const hasNode = this.proc.selectedDrawnNode() != null;
    const tick = this.tickAt(bar), n = positionText(tick), count = this.harmonicsInView();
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
    if (!phases) { m.addSeparator(); m.addItem(105, 'Enter Harmonics...'); }
    m.addSeparator();
    m.addItem(101, 'Draw Even Harmonics Only', true, this.evenOnly);
    m.addItem(102, 'Draw Odd Harmonics Only', true, this.oddOnly);
    m.addItem(103, 'Snap Vertical Draw to Quarters', true, this.snapQuarters);
    if (!phases) m.addItem(104, 'Scale Freq Values by Bin Index', true, this.scaleByHarmonic);
    const grid = new PopupMenu();
    kGridSteps.forEach((step, i) => grid.addItem(201 + i, stepText(step), true, step === this.gridStep()));
    m.addSeparator();
    m.addSubMenu('Grid', grid);
    if (phases) { m.addSeparator(); m.addItem(110, 'Hide Phase Strip'); }
    m.showMenuAsync(new PopupMenuOptions().withTargetComponent(this).withMousePosition(), (r) => {
      if (r === 0) return;
      switch (r) {
        case 101: this.evenOnly = !this.evenOnly; if (this.evenOnly) this.oddOnly = false; break;
        case 102: this.oddOnly = !this.oddOnly; if (this.oddOnly) this.evenOnly = false; break;
        case 103: this.snapQuarters = !this.snapQuarters; break;
        case 104: this.scaleByHarmonic = !this.scaleByHarmonic; break;
        case 105: this.promptForHarmonics(); break;
        case 110: this.setCollapsed(true); break;
        default:
          if (r >= 1 && r <= entries.length)
            this.proc.applyHarmonicOperation(this.channel, entries[r - 1][0], tick, (Math.random() * 4294967296) >>> 0, count);
          else if (r >= 201 && r < 201 + kGridSteps.length) this.setGridStep(kGridSteps[r - 201]);
      }
      this.repaint();
    });
  }

  /** "Enter Harmonics...": type the harmonic numbers to sound (full level; every other harmonic off). */
  promptForHarmonics() {
    // Starts from the selected drawn node's harmonics, so they can be edited as text.
    const n = this.proc.selectedDrawnNode();
    const current = n ? HarmonicsView.harmonicListText(n.levels) : '';
    const mouse = this.getMouseXYRelative();
    TextPrompt.show(this, new Rectangle(mouse.x - 4, mouse.y - 4, 8, 8), 'Harmonics', ['Harmonics (9, 2 5 7, 1-6)'], [current], (v) => {
      const numbers = HarmonicsView.parseHarmonicList(v[0]);
      if (!numbers.length) { this.proc.setStatus('Invalid harmonics (1-' + kDrawnHarmonics + ')'); return; }
      this.proc.setDrawnHarmonics(numbers);
      this.repaint();
    });
  }

  showNewMenu() {
    // The selected node's harmonics at the shown frame, as a drawn node's levels and phases.
    let levels = [], phases = [];
    const r = this.proc.latestRender();
    if (r && r.viewHarmonics.length >= r.numFrames * kViewHarmonics && r.viewPhases.length >= r.numFrames * kViewHarmonics) {
      const o = r.frameIndex(this.displayPosition()) * kViewHarmonics;
      // The levels the view shows (relative to the loudest harmonic in the wavetable), so the copy looks the same.
      const peak = viewPeak(r);
      if (peak > 1.0e-6) {
        const scale = 1 / peak;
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
    const pos = e.getPosition();
    const overGrid = this.gridMinus.contains(pos) || this.gridChip.contains(pos) || this.gridPlus.contains(pos);
    this.setMouseCursor(overTitle || overGrid ? MouseCursor.PointingHandCursor : MouseCursor.CrosshairCursor);
    const overBars = !this.isCollapsed() && this.barsArea.expanded(4, 4).withTrimmedBottom(-10).contains(pos);
    this.setHoverBar(overBars ? this.barAt(e.x) : -1);
  }
  mouseWheelMove(e, wheel) {
    if (this.isCollapsed()) return;
    // Ctrl + wheel: a finer or coarser grid. Wheel: scroll through the harmonics.
    if (e.mods.isCtrlDown() || e.mods.isCommandDown()) {
      this.wheelZoom += wheel.deltaY;
      if (Math.abs(this.wheelZoom) < 0.2) return;
      const dir = this.wheelZoom > 0 ? 1 : -1; // up: finer
      this.wheelZoom = 0;
      this.stepGrid(dir);
      return;
    }
    this.wheelScroll += (Math.abs(wheel.deltaX) > Math.abs(wheel.deltaY) ? -wheel.deltaX : -wheel.deltaY) * 16;
    const bars = Math.trunc(this.wheelScroll);
    this.wheelScroll -= bars;
    this.scrollBars(bars);
    if (this.barsArea.expanded(4, 4).contains(e.getPosition())) this.setHoverBar(this.barAt(e.x));
  }
  mouseExit() { if (!this.drawing) this.setHoverBar(-1); }
  mouseDown(e) {
    if (this.isCollapsed()) { this.setCollapsed(false); return; }
    // The grid control: finer, coarser, or pick one.
    const pos = e.getPosition();
    if (this.gridMinus.contains(pos) || this.gridPlus.contains(pos)) { this.stepGrid(this.gridMinus.contains(pos) ? 1 : -1); return; }
    if (this.gridChip.contains(pos)) { this.showGridMenu(); return; }
    if (e.mods.isPopupMenu()) { this.setAnchor(this.barAt(e.x)); this.showMenu(this.barAt(e.x)); return; }
    if (this.isPhaseView() && this.titleArea.contains(e.getPosition())) { this.setCollapsed(true); return; }
    // No drawn node to draw on: offer to copy these harmonics into a new one, or start an empty one.
    if (!this.proc.selectedDrawnNode()) {
      if (this.barsArea.expanded(4, 4).contains(e.getPosition())) { this.setAnchor(this.barAt(e.x)); this.showNewMenu(); }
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
