// Port of src/ui/PreviewPanel.{h,cpp}: the wave view, the 3D view and the frame slider.
import * as theme from './theme.js';
import { Component, MouseCursor } from './juce/component.js';
import { Rectangle, Point } from './juce/geometry.js';
import { Colours, ColourGradient } from './juce/colour.js';
import { Path, PathStrokeType, Justification } from './juce/graphics.js';
import { Slider, TextButton, ComboBox, SliderAttachment, ColourIds as CI } from './juce/widgets.js';
import { ids } from '../plugin/parameters.js';
import { kFrameCountChoices, kDisplaySize, kSweepSteps, Mode } from '../core/types.js';
import { LiveNote, LiveVelocity, LiveEnv, LiveLfo, LiveWheel } from '../core/compiler.js';
import { formatNumber } from '../core/printer.js';

const modSources = [
  { key: 'env', paramId: ids.envToFrame, label: 'Mod envelope' },
  { key: 'lfo', paramId: ids.lfoToFrame, label: 'LFO' },
  { key: 'vel', paramId: ids.velToFrame, label: 'Velocity' },
  { key: 'note', paramId: ids.noteToFrame, label: 'Note (keyboard position)' },
  { key: 'wheel', paramId: ids.wheelToFrame, label: 'Mod wheel' },
];

function modSourceFor(description) {
  const s = String(description);
  if (!s.startsWith('mod|')) return null;
  const key = s.slice(s.indexOf('|') + 1);
  return modSources.find((m) => m.key === key) || null;
}

const xForPhase = (a, phase) => a.x + a.w * (phase + 0.5) * 0.5;

function cyclePath(a, data, off, count, scale, fromPhase, toPhase) {
  const midY = a.getCentreY(), halfH = a.h * 0.5;
  const first = Math.round(fromPhase * count), last = Math.round(toPhase * count);
  const p = new Path();
  for (let i = first; i <= last; ++i) {
    const v = data[off + (((i % count) + count) % count)];
    const x = xForPhase(a, i / count);
    const y = midY - Math.min(1.2, Math.max(-1.2, v / scale)) * halfH;
    if (i === first) p.startNewSubPath(x, y); else p.lineTo(x, y);
  }
  return p;
}

function drawCycles(g, a, data, off, count, scale, fromPhase, toPhase, colour, thickness) {
  if (!data || count < 2 || scale <= 0) return;
  theme.strokeGlow(g, cyclePath(a, data, off, count, scale, fromPhase, toPhase), colour, thickness, thickness >= 2 ? 1 : 0);
}

function fillCycle(g, a, data, off, count, scale, colour) {
  if (theme.style.waveFill <= 0 || !data || count < 2 || scale <= 0) return;
  const p = cyclePath(a, data, off, count, scale, 0, 1);
  p.lineTo(xForPhase(a, 1), a.getCentreY()); p.lineTo(xForPhase(a, 0), a.getCentreY()); p.closeSubPath();
  const a0 = theme.style.waveFill;
  const grad = new ColourGradient(colour.withAlpha(a0), 0, a.y, colour.withAlpha(a0), 0, a.getBottom(), false);
  grad.addColour(0.5, colour.withAlpha(a0 * 0.08));
  g.setGradientFill(grad);
  g.fillPath(p);
}

export class FrameSlider extends Slider {
  constructor() { super(Slider.LinearHorizontal, Slider.NoTextBox); this.liveFrame = -1; this.dropHighlight = false; }
  setLiveFrame(f) { if (Math.abs(f - this.liveFrame) > 0.001) { this.liveFrame = f; this.repaint(); } }
  setDropHighlight(on) { if (on !== this.dropHighlight) { this.dropHighlight = on; this.repaint(); } }
  paintOverChildren(g) {
    const track = this.getLocalBounds().toFloat().reduced(10, 0);
    if (this.dropHighlight) { g.setColour(theme.accent.withAlpha(0.25)); theme.fillBox(g, this.getLocalBounds().toFloat(), 4); }
    if (this.liveFrame >= 0) {
      const x = track.x + this.liveFrame * track.w;
      const tri = new Path(); tri.addTriangle(x - 5, 0, x + 5, 0, x, 7);
      g.setColour(theme.accent); g.fillPath(tri);
      g.drawVerticalLine(Math.trunc(x), 6, this.getHeight() - 2);
    }
  }
}

const kDefaultYaw = 0.42, kDefaultPitch = 0.55;

export class PreviewPanel extends Component {
  constructor(proc) {
    super('previewPanel');
    this.proc = proc;
    this.show3D = false;
    this.waveTab = new TextButton('Wave'); this.tab3D = new TextButton('3D');
    this.axisBox = new ComboBox(); this.framesBox = new ComboBox();
    this.frameSlider = new FrameSlider();
    this.viewArea = new Rectangle(); this.hearingArea = new Rectangle(); this.footerLabelArea = new Rectangle();
    this.lastLiveFrame = -2;
    this.hoverX = -1; // the wave view's crosshair, in component x; negative when the pointer is elsewhere
    this.yaw = kDefaultYaw; this.pitch = kDefaultPitch; this.zoom = 1;
    this.dragYaw = 0; this.dragPitch = 0; this.rotating = false;

    this.addAndMakeVisible(this.waveTab);
    this.addAndMakeVisible(this.tab3D);
    this.addChildComponent(this.axisBox);
    this.addAndMakeVisible(this.framesBox);
    for (const c of kFrameCountChoices) this.framesBox.addItem(c + ' frames', c);
    this.framesBox.setTooltip('Frame count');
    this.framesBox.setSelectedId(proc.document().state.frameCount, false);
    this.framesBox.onChange = () => proc.setFrameCount(this.framesBox.getSelectedId());
    this.addAndMakeVisible(this.frameSlider);
    this.waveTab.setConnectedEdges(2);
    this.tab3D.setConnectedEdges(1);
    this.waveTab.setToggleState(true);
    this.waveTab.setWantsKeyboardFocus(false);
    this.tab3D.setWantsKeyboardFocus(false);
    this.waveTab.setColour(CI.TextButton.buttonColourId, theme.background.withAlpha(0.75));
    this.tab3D.setColour(CI.TextButton.buttonColourId, theme.background.withAlpha(0.75));
    this.framesBox.setColour(CI.ComboBox.backgroundColourId, theme.background.withAlpha(0.75));
    this.axisBox.setColour(CI.ComboBox.backgroundColourId, theme.background.withAlpha(0.75));
    this.waveTab.setTooltip('Selected node at current frame. Grey: full output.');
    this.tab3D.setTooltip('All frames in 3D');
    this.waveTab.onClick = () => this.setShow3D(false);
    this.tab3D.onClick = () => this.setShow3D(true);
    this.axisBox.setTooltip('3D depth axis');
    this.axisBox.onChange = () => {
      const t = this.axisBox.getText();
      if (t) proc.set3DAxis(t === 'frame' ? 'frame' : t);
    };
    this.frameSlider.setTooltip('Frame position (drop a mod source to modulate)');
    this.frameAttachment = new SliderAttachment(proc.parameters(), ids.frame, this.frameSlider);
    const prev = this.frameSlider.onValueChange;
    this.frameSlider.onValueChange = () => { prev?.(); this.repaint(); };
    this.listener = { documentChanged: () => this.documentChanged(), renderUpdated: () => this.repaint() };
    proc.addListener(this.listener);
    this.startTimerHz(30);
  }

  setCamera(yaw, pitch, zoom = 1) {
    this.yaw = yaw; this.pitch = Math.min(1.5, Math.max(0, pitch)); this.zoom = Math.min(3, Math.max(0.4, zoom));
    this.repaint();
  }
  isShowing3D() { return this.show3D; }

  setShow3D(on) {
    if (this.show3D === on) return;
    this.show3D = on;
    this.hoverX = -1;
    this.waveTab.setToggleState(!on);
    this.tab3D.setToggleState(on);
    this.axisBox.setVisible(on);
    if (on) this.refreshAxisChoices();
    this.resized();
    this.repaint();
  }

  documentChanged() {
    this.framesBox.setSelectedId(this.proc.document().state.frameCount, false);
    if (this.show3D) this.refreshAxisChoices();
    this.repaint();
  }

  refreshAxisChoices() {
    const items = ['frame'];
    for (const s of this.proc.document().state.slots) if (s.inUse()) items.push(s.name);
    const current = [];
    for (let i = 0; i < this.axisBox.getNumItems(); ++i) current.push(this.axisBox.getItemText(i));
    if (current.join('\u0001') !== items.join('\u0001')) {
      this.axisBox.clear(false);
      this.axisBox.addItemList(items, 1);
    }
    const index = items.indexOf(this.proc.document().axis3D);
    this.axisBox.setSelectedItemIndex(index >= 0 ? index : 0, false);
  }

  timerCallback() {
    const live = this.proc.liveFramePosition();
    this.frameSlider.setLiveFrame(live);
    if (Math.abs(live - this.lastLiveFrame) > 0.002) { this.lastLiveFrame = live; this.repaint(this.viewArea); }
  }

  displayFrame() { const live = this.proc.liveFramePosition(); return live >= 0 ? live : this.frameSlider.getValue(); }

  resized() {
    const area = this.getLocalBounds().reduced(10, 8);
    const footer = area.removeFromBottom(theme.scaledInt(26));
    this.footerLabelArea = footer.removeFromLeft(theme.scaledInt(84));
    this.frameSlider.setBounds(footer);
    area.removeFromBottom(4);
    this.viewArea = area;
    const overlay = this.viewArea.reduced(8, 6).removeFromTop(theme.scaledInt(22));
    this.tab3D.setBounds(overlay.removeFromRight(theme.scaledInt(40)));
    this.waveTab.setBounds(overlay.removeFromRight(theme.scaledInt(52)));
    overlay.removeFromRight(6);
    if (this.show3D) { this.axisBox.setBounds(overlay.removeFromRight(theme.scaledInt(118))); overlay.removeFromRight(6); }
    this.framesBox.setBounds(overlay.removeFromRight(theme.scaledInt(104)));
    this.hearingArea = overlay;
  }

  paint(g) {
    theme.drawPanel(g, this.getLocalBounds());
    g.setColour(theme.textDim);
    g.setFont(theme.font(11, true));
    g.drawText('FRAME ' + this.displayFrame().toFixed(2), this.footerLabelArea, Justification.centredLeft);
    theme.drawPlotBackground(g, this.viewArea.toFloat(), 6);
    const r = this.proc.latestRender();
    if (r) { if (this.show3D) this.paint3D(g, this.viewArea, r); else this.paintWave(g, this.viewArea, r); }
    theme.drawPlotOverlay(g, this.viewArea.toFloat());
    const doc = this.proc.document();
    const hearingOther = this.proc.isAuditioning() || doc.hearSelection;
    const hearing = this.proc.isAuditioning() ? 'variation'
      : (doc.hearSelection ? (doc.treeIndexOf(doc.state.selectedId) >= 0 ? 'selected (sketch)' : 'selected node') : 'whole formula');
    const hArea = this.hearingArea.clone();
    g.setFont(theme.mono(11));
    g.setColour(theme.textFaint);
    g.drawText('hearing', hArea.removeFromLeft(theme.scaledInt(56)), Justification.centredLeft);
    g.setColour(hearingOther ? theme.warning : theme.accent.withAlpha(0.85));
    g.drawText(hearing, hArea, Justification.centredLeft, true);
  }

  paintWave(g, area, r) {
    const a = this.waveArea();
    const x0 = xForPhase(a, 0), x1 = xForPhase(a, 1);
    g.setColour(theme.screen.getPerceivedBrightness() < theme.panel.getPerceivedBrightness() - 0.2 && !theme.screen.equals(theme.background)
      ? Colours.black.withAlpha(0.25) : theme.panel.withAlpha(0.55));
    g.fillRect(new Rectangle(a.x, a.y, x0 - a.x, a.h));
    g.fillRect(new Rectangle(x1, a.y, a.getRight() - x1, a.h));
    g.setColour(theme.outline.withAlpha(0.6));
    g.drawHorizontalLine(Math.trunc(a.getCentreY()), a.x, a.getRight());
    g.setColour(theme.outline.withAlpha(0.3));
    g.drawHorizontalLine(Math.trunc(a.y + a.h * 0.25), a.x, a.getRight());
    g.drawHorizontalLine(Math.trunc(a.y + a.h * 0.75), a.x, a.getRight());
    for (let i = 1; i < 4; ++i) g.drawVerticalLine(Math.trunc(xForPhase(a, i / 4)), a.y, a.getBottom());
    g.setColour(theme.textFaint.withAlpha(0.7));
    for (const x of [x0, x1]) g.drawDashedLine({ start: new Point(x, a.y), end: new Point(x, a.getBottom()) }, [4, 4], 1);
    const cycleLabelY = this.hearingArea.getBottom() + 2;
    const cycleLabelH = theme.scaled(12);
    g.setFont(theme.font(10));
    g.setColour(theme.textFaint);
    g.drawText('previous', new Rectangle(a.x + 4, cycleLabelY, x0 - a.x - 8, cycleLabelH), Justification.centredLeft, true);
    g.drawText('next cycle', new Rectangle(x1 + 4, cycleLabelY, a.getRight() - x1 - 8, cycleLabelH), Justification.centredRight, true);

    const frames = r.numFrames;
    const frame = r.frameIndex(this.displayFrame());
    const doc = this.proc.document();
    const viewingPart = !this.proc.isAuditioning() && r.viewNodeId !== doc.state.root.id;
    if (viewingPart && r.outputFrames.length >= frames * kDisplaySize)
      drawCycles(g, a, r.outputFrames, frame * kDisplaySize, kDisplaySize, 1, 0, 1, theme.textDim.withAlpha(0.35), 1.2);

    if (r.viewFrames.length >= frames * kDisplaySize) {
      const scale = Math.max(1, r.viewPeak);
      const off = frame * kDisplaySize;
      const colour = this.proc.isAuditioning() ? theme.warning : theme.accent;
      drawCycles(g, a, r.viewFrames, off, kDisplaySize, scale, -0.5, 0, colour.withAlpha(0.35), 1.2);
      drawCycles(g, a, r.viewFrames, off, kDisplaySize, scale, 1, 1.5, colour.withAlpha(0.35), 1.2);
      fillCycle(g, a, r.viewFrames, off, kDisplaySize, scale, colour);
      if (theme.style.bars === theme.Bars.Gradient && !this.proc.isAuditioning()) {
        const p = cyclePath(a, r.viewFrames, off, kDisplaySize, scale, 0, 1);
        theme.strokeGlow(g, p, theme.accent, 2, 1);
        g.setGradientFill(new ColourGradient(theme.accent, xForPhase(a, 0), 0, theme.accent2, xForPhase(a, 1), 0, false));
        g.strokePath(p, new PathStrokeType(2.2, PathStrokeType.curved, PathStrokeType.rounded));
      } else {
        theme.drawTrace(g, new Rectangle(x0, a.y, x1 - x0, a.h),
          { wave: r.viewFrames, offset: off, count: kDisplaySize, scale, frames: r.viewFrames, numFrames: frames, frame }, colour);
      }
      g.setFont(theme.mono(11));
      g.setColour(theme.textFaint);
      let note = r.viewPeak > 1.001 ? 'peak ' + r.viewPeak.toFixed(2) + ' (scaled)' : '-1..1';
      if (r.mode === Mode.Spectral) note += '   spectral';
      if (!r.usesFrame) note += "   static (no 'frame')";
      if (r.liveMask !== 0) {
        note += '   live:';
        if (r.liveMask & LiveNote) note += ' note ' + Math.trunc(r.live.note);
        if (r.liveMask & LiveVelocity) note += ' vel ' + r.live.velocity.toFixed(2);
        if (r.liveMask & LiveEnv) note += ' env ' + r.live.env.toFixed(2);
        if (r.liveMask & LiveLfo) note += ' lfo ' + r.live.lfo.toFixed(2);
        if (r.liveMask & LiveWheel) note += ' wheel ' + r.live.wheel.toFixed(2);
        note += this.proc.isMonoMode() ? ' (mono)' : ' (poly)';
      }
      g.drawText(note, area.reduced(10, 4), Justification.bottomLeft, true);
      this.paintCrosshair(g, a, r.viewFrames, off, scale);
    }
    if (r.silent) {
      g.setColour(theme.warning);
      g.setFont(theme.font(14));
      g.drawText('Silent', new Rectangle(area.x, a.getCentreY() - 28, area.w, 20), Justification.centred);
    }
  }

  paintCrosshair(g, a, wave, off, scale) {
    if (this.hoverX < a.x || this.hoverX > a.getRight()) return;
    // The phase under the pointer (-0.5..1.5 across the view) and the wave's value there,
    // interpolated between samples the same way the trace joins them.
    const hx = this.hoverX;
    const phase = (hx - a.x) / a.w * 2 - 0.5;
    const pos = phase * kDisplaySize;
    const i0 = Math.floor(pos);
    const sample = (i) => wave[off + (((i % kDisplaySize) + kDisplaySize) % kDisplaySize)];
    const v0 = sample(i0);
    const value = v0 + (sample(i0 + 1) - v0) * (pos - i0);
    const y = a.getCentreY() - Math.min(1.2, Math.max(-1.2, value / scale)) * a.h * 0.5;
    g.setColour(theme.text.withAlpha(0.4));
    g.drawVerticalLine(Math.trunc(hx), a.y, a.getBottom());
    g.drawHorizontalLine(Math.trunc(y), a.x, a.getRight());
    g.setColour(theme.text.withAlpha(0.85));
    g.fillEllipse(new Rectangle(5, 5).withCentre(new Point(hx, y)));
    // The readout sits above and right of the centre, flipping sides to stay inside the plot.
    const readout = 'x ' + phase.toFixed(3) + '  y ' + value.toFixed(3);
    const font = theme.mono(10);
    const w = Math.ceil(font.getStringWidthFloat(readout)) + 8, h = theme.scaled(14);
    const gap = 6;
    const tx = hx + gap + w <= a.getRight() ? hx + gap : hx - gap - w;
    const ty = y - gap - h >= a.y ? y - gap - h : y + gap;
    const tag = new Rectangle(tx, ty, w, h);
    g.setColour(theme.screen.withAlpha(0.85));
    theme.fillBox(g, tag, 3);
    g.setColour(theme.textDim);
    g.setFont(font);
    g.drawText(readout, tag, Justification.centred, false);
  }

  paint3D(g, area, r) {
    const doc = this.proc.document();
    const sweep = doc.axis3D !== 'frame' && r.sweepFrames && r.sweepFrames.length === kSweepSteps * kDisplaySize;
    const data = sweep ? r.sweepFrames : r.viewFrames;
    const slices = sweep ? kSweepSteps : r.numFrames;
    if ((!sweep && r.viewFrames.length < r.numFrames * kDisplaySize) || !data) return;
    const stride = Math.max(1, Math.trunc((slices + 95) / 96));
    let peak = 1.0e-6;
    for (let i = 0; i < slices * kDisplaySize; ++i) peak = Math.max(peak, Math.abs(data[i]));
    let highlight = this.displayFrame();
    if (sweep) {
      const slot = doc.slotIndex(doc.axis3D);
      if (slot >= 0) {
        const s = doc.state.slots[slot];
        const v = this.proc.effectiveParameterValues().get(s.name) ?? 0;
        highlight = Math.min(1, Math.max(0, s.toNormalized(v)));
      }
    }
    const highlightSlice = Math.min(slices - 1, Math.max(0, Math.round(highlight * (slices - 1))));
    const points = 128, halfWidth = 1.2, baseline = -0.55, height = 0.5;
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw), cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const showHint = area.h >= 200;
    const hintHeight = showHint ? theme.scaled(16) : 0;
    const a = area.toFloat().reduced(12, 0).withTrimmedTop(theme.scaled(28)).withTrimmedBottom(hintHeight + theme.scaled(20));
    let extentX = 1.0e-3, top = -10, bottom = 10;
    for (const x of [-halfWidth, halfWidth])
      for (const y of [baseline, height])
        for (const z of [-1, 1]) {
          const screenY = y * cp + (-x * sy + z * cy) * sp;
          extentX = Math.max(extentX, Math.abs(x * cy + z * sy));
          top = Math.max(top, screenY);
          bottom = Math.min(bottom, screenY);
        }
    const labelMarginX = 48;
    const fit = Math.min(a.w / 3.2, a.h / Math.max(1.0e-3, top - bottom), (a.w * 0.5 - labelMarginX) / extentX);
    const scale = this.zoom * Math.max(1, fit);
    const centre = a.getCentre().translated(0, (top + bottom) * 0.5 * scale);
    const project = (x, y, z, depthOut = null) => {
      const x1 = x * cy + z * sy, z1 = -x * sy + z * cy;
      const y2 = y * cp + z1 * sp;
      if (depthOut) depthOut.d = z1 * cp - y * sp;
      return new Point(centre.x + x1 * scale, centre.y - y2 * scale);
    };
    g.saveState();
    g.reduceClipRegion(area);
    const order = [];
    for (let s = 0; s < slices; ++s) {
      if (s % stride !== 0 && s !== highlightSlice && s !== slices - 1) continue;
      const d = { d: 0 };
      project(0, 0, slices > 1 ? s / (slices - 1) * 2 - 1 : 0, d);
      order.push([d.d, s]);
    }
    order.sort((l, rr) => rr[0] - l[0]);
    for (const [, s] of order) {
      const t = slices > 1 ? s / (slices - 1) : 0;
      const z = t * 2 - 1;
      const wo = s * kDisplaySize;
      const curve = new Path(), fill = new Path();
      for (let i = 0; i <= points; ++i) {
        const x = -halfWidth + 2 * halfWidth * i / points;
        const v = data[wo + (Math.trunc(i * kDisplaySize / points) % kDisplaySize)] / peak;
        const p = project(x, v * height, z);
        if (i === 0) { curve.startNewSubPath(p.x, p.y); fill.startNewSubPath(p.x, p.y); }
        else { curve.lineTo(p.x, p.y); fill.lineTo(p.x, p.y); }
      }
      const pr = project(halfWidth, baseline, z), pl = project(-halfWidth, baseline, z);
      fill.lineTo(pr.x, pr.y); fill.lineTo(pl.x, pl.y); fill.closeSubPath();
      g.setColour(theme.background.withAlpha(0.9));
      g.fillPath(fill);
      const isHighlight = s === highlightSlice;
      const colour = isHighlight ? theme.accent : theme.accentBlue.interpolatedWith(theme.textFaint, t).withAlpha(0.35 + 0.5 * (1 - t));
      g.setColour(colour);
      g.strokePath(curve, new PathStrokeType(isHighlight ? 2 : 1));
    }
    const floorCentre = project(0, baseline, 0);
    const labelArea = area.toFloat().reduced(4).withTrimmedTop(26).withTrimmedBottom(hintHeight);
    const label = (text, anchor, edgeMiddle, colour) => {
      let ox = edgeMiddle.x - floorCentre.x, oy = edgeMiddle.y - floorCentre.y;
      const length = Math.hypot(ox, oy);
      if (length > 0.5) { ox /= length; oy /= length; } else { ox = 0; oy = 1; }
      const f = g.getCurrentFont();
      const w = Math.ceil(f.getStringWidthFloat(text)) + 4, h = theme.scaled(14);
      const pos = new Point(anchor.x + ox * (w * 0.5 + 5), anchor.y + oy * (h * 0.5 + 5));
      g.setColour(colour);
      g.drawText(text, new Rectangle(w, h).withCentre(pos).constrainedWithin(labelArea), Justification.centred, false);
    };
    const axisLabels = (from, to, name, startText, endText) => {
      const middle = new Point((from.x + to.x) * 0.5, (from.y + to.y) * 0.5);
      g.setColour(theme.outline);
      g.drawLine(from.x, from.y, to.x, to.y, 1);
      if (from.getDistanceFrom(to) >= 70) {
        label(startText, new Point(from.x + (to.x - from.x) * 0.04, from.y + (to.y - from.y) * 0.04), middle, theme.textFaint);
        label(endText, new Point(to.x + (from.x - to.x) * 0.04, to.y + (from.y - to.y) * 0.04), middle, theme.textFaint);
      }
      label(name, middle, middle, theme.textDim);
    };
    g.setFont(theme.mono(11));
    const nearZ = cy > 0 ? -1 : 1;
    axisLabels(project(-halfWidth, baseline, nearZ), project(halfWidth, baseline, nearZ), 'phase', '0', '1');
    const nearX = sy > 0 ? halfWidth : -halfWidth;
    let depthName = 'frame', first = '0', last = '1';
    if (sweep) {
      const slot = doc.slotIndex(doc.axis3D);
      if (slot >= 0) { const s = doc.state.slots[slot]; depthName = s.name; first = formatNumber(s.minValue); last = formatNumber(s.maxValue); }
    }
    axisLabels(project(nearX, baseline, -1), project(nearX, baseline, 1), depthName, first, last);
    g.restoreState();
    if (showHint) {
      g.setFont(theme.font(11));
      g.setColour(theme.textFaint);
      g.drawText('drag: rotate   scroll: zoom   double-click: reset', area.reduced(10, 4), Justification.bottomRight, true);
    }
  }

  waveArea() { return this.viewArea.toFloat().reduced(8, 10); }
  mouseMove(e) {
    this.setMouseCursor(this.show3D && this.viewArea.contains(e.getPosition()) ? MouseCursor.DraggingHandCursor : MouseCursor.NormalCursor);
    this.setHoverX(!this.show3D && this.waveArea().contains(e.position) ? e.position.x : -1);
  }
  mouseExit() { this.setHoverX(-1); }
  setHoverX(x) { if (x !== this.hoverX) { this.hoverX = x; this.repaint(this.viewArea); } }
  mouseDown(e) {
    if (e.mods.isPopupMenu() && this.viewArea.contains(e.getPosition())) {
      this.rotating = false;
      this.setShow3D(!this.show3D);
      this.setMouseCursor(this.show3D ? MouseCursor.DraggingHandCursor : MouseCursor.NormalCursor);
      return;
    }
    this.rotating = this.show3D && e.mods.isLeftButtonDown() && this.viewArea.contains(e.getPosition());
    this.dragYaw = this.yaw;
    this.dragPitch = this.pitch;
  }
  mouseDrag(e) {
    if (!this.rotating) { this.setHoverX(!this.show3D && this.waveArea().contains(e.position) ? e.position.x : -1); return; }
    this.yaw = this.dragYaw + e.getDistanceFromDragStartX() * 0.01;
    this.pitch = Math.min(1.5, Math.max(0, this.dragPitch + e.getDistanceFromDragStartY() * 0.01));
    this.repaint(this.viewArea);
  }
  mouseDoubleClick(e) {
    if (this.show3D && !e.mods.isPopupMenu() && this.viewArea.contains(e.getPosition())) {
      this.yaw = kDefaultYaw; this.pitch = kDefaultPitch; this.zoom = 1;
      this.repaint(this.viewArea);
    }
  }
  mouseWheelMove(e, wheel) {
    if (!this.show3D || !this.viewArea.contains(e.getPosition())) return;
    this.zoom = Math.min(3, Math.max(0.4, this.zoom * (1 + wheel.deltaY * 0.6)));
    this.repaint(this.viewArea);
  }

  isInterestedInDragSource(d) { return modSourceFor(d.description) != null; }
  itemDragEnter() { this.frameSlider.setDropHighlight(true); }
  itemDragExit() { this.frameSlider.setDropHighlight(false); }
  itemDropped(d) {
    this.frameSlider.setDropHighlight(false);
    const src = modSourceFor(d.description);
    if (!src) return;
    const params = this.proc.parameters();
    if (Math.abs(params.getRaw(src.paramId)) < 0.01) params.set(src.paramId, 0.5);
    this.proc.setStatus(src.label + ' assigned to frame');
  }
}
