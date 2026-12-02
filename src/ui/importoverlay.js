// Port of src/ui/ImportOverlay.{h,cpp}: the import mode chooser shown while audio files are dragged in.
import * as theme from './theme.js';
import { Component } from './juce/component.js';
import { Rectangle } from './juce/geometry.js';
import { Justification } from './juce/graphics.js';
import { ImportMode, ImportSettings, samplesForNoteName } from '../core/sample.js';
import { kTableSize } from '../core/types.js';
import { llround } from '../core/util.js';

function choiceFor(mode, fixedSize = kTableSize, ask = false) {
  const settings = new ImportSettings();
  settings.mode = mode;
  settings.fixedSize = fixedSize;
  return { settings, asSketch: false, askFixedSize: ask };
}
const copyChoice = (c) => ({ settings: Object.assign(new ImportSettings(), c.settings), asSketch: c.asSketch, askFixedSize: c.askFixedSize });

export function importMenuChoices() {
  return [
    ['Pitch average', choiceFor(ImportMode.PitchAverage)],
    ['Pitch follow', choiceFor(ImportMode.PitchFollow)],
    ['Zero snap', choiceFor(ImportMode.ZeroSnap)],
    ['Frequency estimate', choiceFor(ImportMode.FrequencyEstimate)],
    ['Fixed 2048', choiceFor(ImportMode.Fixed)],
    ['Fixed...', choiceFor(ImportMode.Fixed, kTableSize, true)],
    ['FFT 256', choiceFor(ImportMode.Fft256)],
    ['FFT 512', choiceFor(ImportMode.Fft512)],
    ['FFT 1024', choiceFor(ImportMode.Fft1024)],
    ['FFT 2048', choiceFor(ImportMode.Fft2048)],
    ['Single cycle', choiceFor(ImportMode.SingleCycle)],
  ];
}

export function fixedSizeFromText(text, sampleRate) {
  const t = String(text).trim();
  if (!t) return 0;
  if (/^[0-9]+$/.test(t)) { const v = parseInt(t, 10); return v >= 16 && v <= 16384 ? v : 0; }
  const v = llround(samplesForNoteName(t, sampleRate));
  return v >= 16 && v <= 16384 ? v : 0;
}

export class ImportOverlay extends Component {
  constructor() {
    super('importOverlay');
    this.setInterceptsMouseClicks(false, false);
    this.rows = []; this.zones = []; this.panelArea = new Rectangle(); this.title = ''; this.hovered = -1;
  }
  /** files: array of names */
  begin(files) {
    this.rows = [];
    this.hovered = -1;
    if (files.length > 1) {
      this.title = 'Import ' + files.length + ' files';
      this.rows.push({ name: 'Single cycles', detail: 'One frame per file', choices: [['Formula', choiceFor(ImportMode.SingleCycle)]] });
    } else {
      this.title = 'Import ' + (files[0] || 'audio');
      this.rows.push({ name: 'Pitch average', detail: 'Constant pitch', choices: [['Formula', choiceFor(ImportMode.PitchAverage)]] });
      this.rows.push({ name: 'Pitch follow', detail: 'Varying pitch', choices: [['Formula', choiceFor(ImportMode.PitchFollow)]] });
      this.rows.push({ name: 'Zero snap', detail: 'Varying pitch, simple waves', choices: [['Formula', choiceFor(ImportMode.ZeroSnap)]] });
      this.rows.push({ name: 'Frequency estimate', detail: 'Harmonics only', choices: [['Formula', choiceFor(ImportMode.FrequencyEstimate)]] });
      this.rows.push({ name: 'Fixed', detail: 'Samples per cycle', choices: [['2048', choiceFor(ImportMode.Fixed)], ['Custom...', choiceFor(ImportMode.Fixed, kTableSize, true)]] });
      this.rows.push({ name: 'FFT', detail: 'Spectral, by window size', choices: [['256', choiceFor(ImportMode.Fft256)], ['512', choiceFor(ImportMode.Fft512)],
        ['1024', choiceFor(ImportMode.Fft1024)], ['2048', choiceFor(ImportMode.Fft2048)]] });
      this.rows.push({ name: 'Single cycle', detail: 'Whole file = one cycle', choices: [['Formula', choiceFor(ImportMode.SingleCycle)]] });
    }
    this.resized();
    this.setVisible(true);
    this.toFront();
    this.repaint();
  }
  end() { this.setVisible(false); this.hovered = -1; }
  hover(p) { const z = this.zoneAt(p); if (z !== this.hovered) { this.hovered = z; this.repaint(); } }
  zoneAt(p) { return this.zones.findIndex((z) => z.bounds.contains(p)); }
  choiceAt(p) { const z = this.zoneAt(p); return z < 0 ? null : copyChoice(this.zones[z].choice); }
  resized() {
    this.zones = [];
    if (this.rows.length === 0) return;
    const titleHeight = theme.scaledInt(40), rowGap = 6, cellGap = 6;
    const width = Math.min(theme.scaledInt(820), this.getWidth() - 40);
    const headerWidth = Math.min(Math.trunc(width * 2 / 5), theme.scaledInt(200));
    const minRowH = theme.scaledInt(40), maxRowH = theme.scaledInt(64);
    const rowHeight = Math.min(Math.max(minRowH, maxRowH), Math.max(minRowH, Math.trunc((this.getHeight() - 80 - titleHeight) / this.rows.length) - rowGap));
    const height = Math.min(this.getHeight() - 20, titleHeight + this.rows.length * (rowHeight + rowGap) + 14);
    this.panelArea = this.getLocalBounds().withSizeKeepingCentre(width, height).toNearestInt();
    const area = this.panelArea.reduced(14, 0);
    area.removeFromTop(titleHeight);
    for (const row of this.rows) {
      const r = area.removeFromTop(rowHeight);
      area.removeFromTop(rowGap);
      row.header = r.removeFromLeft(headerWidth);
      const n = row.choices.length;
      const cellWidth = Math.trunc((r.w - cellGap * (n - 1)) / n);
      for (let i = 0; i < n; ++i) {
        const cell = r.removeFromLeft(cellWidth);
        r.removeFromLeft(cellGap);
        const strip = cell.removeFromBottom(Math.max(theme.scaledInt(16), Math.trunc(rowHeight / 3)));
        const choice = row.choices[i][1];
        this.zones.push({ bounds: cell, choice, label: row.choices[i][0] });
        const sketch = copyChoice(choice);
        sketch.asSketch = true;
        this.zones.push({ bounds: strip, choice: sketch, label: 'Sketch' });
      }
    }
  }
  paint(g) {
    g.fillAll(theme.background.withAlpha(0.78));
    g.setColour(theme.panel); theme.fillBox(g, this.panelArea.toFloat(), 8);
    g.setColour(theme.accent.withAlpha(0.6)); theme.strokeBox(g, this.panelArea.toFloat().reduced(0.5), 8, 1.5);
    g.setColour(theme.text); g.setFont(theme.font(16, true));
    g.drawText(this.title, this.panelArea.reduced(16, 0).removeFromTop(theme.scaledInt(40)), Justification.centredLeft, true);
    for (const row of this.rows) {
      g.setColour(theme.text); g.setFont(theme.font(14, true));
      const header = row.header.reduced(2, 4);
      g.drawText(row.name, header.removeFromTop(Math.trunc(header.h / 2)), Justification.bottomLeft, true);
      g.setColour(theme.textDim); g.setFont(theme.font(12));
      g.drawText(row.detail, header, Justification.topLeft, true);
    }
    this.zones.forEach((z, i) => {
      const sketch = z.choice.asSketch, hot = i === this.hovered;
      const base = sketch ? theme.accentBlue : theme.accent;
      const r = z.bounds.toFloat().reduced(0.5);
      g.setColour(hot ? base.withAlpha(0.85) : theme.panelRaised); theme.fillBox(g, r, sketch ? 3 : 4);
      g.setColour(hot ? base : theme.outline); theme.strokeBox(g, r, sketch ? 3 : 4, 1);
      g.setColour(hot ? theme.onAccent : (sketch ? theme.textDim : theme.text));
      g.setFont(theme.font(sketch ? 11 : 13.5, !sketch));
      g.drawText(z.label, z.bounds, Justification.centred, true);
    });
  }
}
