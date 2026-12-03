// Port of src/ui/Inspector.{h,cpp}: explains the selected node and offers its actions.
import * as theme from './theme.js';
import { Component, callAsync } from './juce/component.js';
import { Rectangle } from './juce/geometry.js';
import { ColourGradient } from './juce/colour.js';
import { Justification } from './juce/graphics.js';
import { TextButton, PopupMenu, PopupMenuOptions, TextLayout } from './juce/widgets.js';
import { Library, CycleFx, categoryName } from '../core/library.js';
import { NodeKind } from '../core/node.js';
import { toText } from '../core/printer.js';
import { toggleBypass, unwrapNode } from '../core/edits.js';
import { blendModeOf, blendModeName, BlendMode } from '../core/layers.js';
import { curveOutput, curveValueText, curveShapeName } from '../core/curve.js';
import { Mode, kTableSize } from '../core/types.js';
import { ImportMode, importModeName, isFftMode } from '../core/sample.js';
import { importMenuChoices, fixedSizeFromText } from './importoverlay.js';
import { TextPrompt } from './parampanel.js';

export class Inspector extends Component {
  constructor(proc) {
    super('inspector');
    this.proc = proc;
    this.scrollY = 0; this.shownId = 0;
    this.layout = TextLayout.create([], 100);
    this.textArea = new Rectangle();
    this.openButton = new TextButton('Open block');
    this.bypassButton = new TextButton('Bypass');
    this.unwrapButton = new TextButton('Unwrap');
    this.paramButton = new TextButton('Make parameter');
    this.saveButton = new TextButton('Save...');
    this.reimportButton = new TextButton('Re-import');
    this.buttons = [this.openButton, this.bypassButton, this.unwrapButton, this.paramButton, this.saveButton, this.reimportButton];
    for (const b of this.buttons) { this.addChildComponent(b); b.setWantsKeyboardFocus(false); }
    this.openButton.setTooltip('Expand block into its math (Ctrl+E)');
    this.bypassButton.setTooltip('Bypass: pass first input through (Ctrl+B)');
    this.unwrapButton.setTooltip('Remove node, keep first input');
    this.paramButton.setTooltip('Make parameter');
    this.saveButton.setTooltip('Save to My blocks');
    this.reimportButton.onClick = () => this.showReimportMenu();
    const selected = () => proc.document().state.selectedId;
    this.openButton.onClick = () => proc.openBox(selected());
    this.bypassButton.onClick = () => { const id = selected(); proc.editTree(id, (root) => toggleBypass(root, id)); };
    this.unwrapButton.onClick = () => { const id = selected(); proc.editTree(id, (root) => unwrapNode(root, id)); };
    this.paramButton.onClick = () => proc.makeParameter(selected());
    this.saveButton.onClick = () => TextPrompt.show(this, this.saveButton.getBounds(), 'Save as block', ['Name'], ['myblock'], (v) => proc.saveSelectionAsBlock(v[0]));
    this.listener = { documentChanged: () => this.documentChanged() };
    proc.addListener(this.listener);
    this.documentChanged();
  }

  documentChanged() {
    const lib = Library.instance();
    const doc = this.proc.document();
    const n = doc.selectedNode();
    const runs = [];
    const add = (text, font, colour) => runs.push({ text, font, colour });

    if (!n) add('No selection', theme.font(13), theme.textDim);
    else {
      let kind = '';
      switch (n.kind) {
        case NodeKind.Number: kind = 'Number'; break;
        case NodeKind.Variable: kind = lib.variable(n.name) && lib.variable(n.name).isConstant ? 'Constant' : 'Variable'; break;
        case NodeKind.Param: kind = 'Parameter'; break;
        case NodeKind.Empty: kind = 'Empty slot'; break;
        case NodeKind.Operator: kind = 'Operator'; break;
        case NodeKind.Call: {
          const f = lib.function(n.name);
          if (f) kind = (f.isBlock() || f.cycleFx !== CycleFx.None) ? 'Sound block: ' + categoryName(f.category) : 'Function: ' + categoryName(f.category);
          break;
        }
      }
      add(lib.displayName(n), theme.font(18, true), theme.forNode(n).brighter(0.2));
      add('   ' + kind + (n.bypassed ? '  (bypassed)' : '') + '\n', theme.font(12), n.bypassed ? theme.warning : theme.textDim);
      add(lib.describe(n) + '\n', theme.font(13.5), theme.text);

      if (n.isSample()) {
        const t = n.sample;
        if (t) {
          const dot = ' · ';
          let info = t.numFrames + (t.numFrames === 1 ? ' frame' : ' frames') + dot + importModeName(t.mode);
          if (t.mode === ImportMode.Fixed) info += ' ' + t.fixedSize;
          if (t.samplesPerCycle > 0 && t.mode !== ImportMode.Fixed && !isFftMode(t.mode)) info += dot + t.samplesPerCycle.toFixed(1) + ' smp/cycle';
          add('\n' + t.name + '\n', theme.font(13, true), theme.text);
          add(info + '\n', theme.font(12.5), theme.textDim);
        } else add('\nNo audio\n', theme.font(12.5), theme.warning);
      }

      if (n.kind === NodeKind.Empty) {
        const p = doc.parentInfoAnywhere(n.id);
        if (p) { const spec = lib.argSpecFor(p.parent, p.index); if (spec) add('\nDefault: ' + spec.defaultExpr + '\n', theme.font(13), theme.textDim); }
      }

      let args = null;
      if (n.kind === NodeKind.Call) { const f = lib.function(n.name); if (f) args = f.args; }
      if (n.kind === NodeKind.Operator) { const o = lib.operatorFor(n); if (o) args = o.args; }
      if (args && n.kind === NodeKind.Call && args.length) {
        add('\nINPUTS\n', theme.font(11, true), theme.textDim);
        args.forEach((a, i) => {
          const empty = i >= n.children.length || n.children[i].kind === NodeKind.Empty;
          add(a.name, theme.mono(13), theme.text);
          add(empty ? '  = default ' + a.defaultExpr : '  = ' + toText(n.children[i]), theme.mono(12), empty ? theme.textFaint : theme.accentBlue);
          if (a.description) add('\n   ' + a.description, theme.font(12), theme.textDim);
          add('\n', theme.font(8), theme.text);
        });
      }

      if (n.kind === NodeKind.Call) {
        const f = lib.function(n.name);
        if (f && f.isBlock()) {
          add('\nINSIDE THE BOX\n', theme.font(11, true), theme.textDim);
          add(f.body + '\n', theme.mono(13), theme.forCategory(f.category).brighter(0.3));
        }
      }
      if (n.kind === NodeKind.Variable) {
        const v = lib.variable(n.name);
        if (v && v.live && n.name !== 'wheel')
          add(this.proc.isMonoMode() ? '\nMono: follows the playing note.\n' : '\nPoly: follows the newest note, shared by all voices.\n', theme.font(12.5), theme.warning);
      }
      if (n.kind === NodeKind.Variable && n.name === 'harmonic' && doc.state.mode !== Mode.Spectral)
        add("\n'harmonic' is 1 in waveform mode.\n", theme.font(12.5), theme.warning);
      if (n.kind === NodeKind.Variable && n.name === 'phase' && doc.state.mode === Mode.Spectral)
        add("\nSpectral: 'phase' spans 0-1 across harmonics.\n", theme.font(12.5), theme.warning);
      if (n.isCurve()) {
        const range = n.curve.range;
        const here = curveOutput(n.curve, this.proc.displayFramePosition());
        add('\nCurrent frame: ' + curveValueText(range, here) + '   (' + n.curve.points.length + ' points, ' + curveShapeName(n.curve.shape).toLowerCase() + ')\n',
          theme.font(12.5), theme.textDim);
        if (!range.isDefault())
          add('Range: ' + curveValueText(range, range.low) + ' to ' + curveValueText(range, range.high) + (range.whole ? ', whole numbers' : '') + '\n',
            theme.font(12.5), theme.textDim);
      }
      if (n.kind === NodeKind.Variable && n.name === 'dry') {
        let inWave = false;
        for (let id = n.id; ;) {
          const p = doc.parentInfoAnywhere(id);
          if (!p) break;
          const f = p.parent.kind === NodeKind.Call ? lib.function(p.parent.name) : null;
          if (f && f.dryInput === p.index) { inWave = true; break; }
          id = p.parent.id;
        }
        if (!inWave) add("\n'dry' is 0 outside a layer's wave input.\n", theme.font(12.5), theme.warning);
      }
      const mode = blendModeOf(n);
      if (mode !== null) {
        add('\nBlend mode: ' + blendModeName(mode) + '\n', theme.font(12.5), theme.accentBlue);
        if (mode === BlendMode.FM && doc.state.mode === Mode.Spectral) add('FM has no effect in spectral mode.\n', theme.font(12.5), theme.warning);
      }
    }

    this.layout = TextLayout.create(runs, Math.max(100, this.textArea.w), Justification.topLeft, 2);
    if (doc.state.selectedId !== this.shownId) { this.shownId = doc.state.selectedId; this.scrollY = 0; }
    this.updateButtons();
    this.repaint();
  }

  mouseWheelMove(e, wheel) {
    const maxScroll = Math.max(0, this.layout.getHeight() - this.textArea.h);
    this.scrollY = Math.min(maxScroll, Math.max(0, this.scrollY - wheel.deltaY * 80));
    this.repaint();
  }

  updateButtons() {
    const n = this.proc.document().selectedNode();
    const lib = Library.instance();
    const isBlock = !!n && n.kind === NodeKind.Call && !!lib.function(n.name) && lib.function(n.name).isBlock();
    this.openButton.setVisible(isBlock && !n.bypassed);
    this.bypassButton.setVisible(!!n && n.canBypass());
    this.bypassButton.setButtonText(n && n.bypassed ? 'Turn on' : 'Bypass');
    this.unwrapButton.setVisible(!!n && n.children.length > 0);
    this.paramButton.setVisible(!!n && n.kind === NodeKind.Number);
    this.saveButton.setVisible(!!n && n.kind !== NodeKind.Empty);
    this.reimportButton.setVisible(!!n && n.isSample() && !!n.sample);
    this.reimportButton.setEnabled(!!n && !!n.sample && !!n.sample.source);
    this.reimportButton.setTooltip(this.reimportButton.isEnabled() ? 'Re-import in another mode' : 'Original audio not loaded');
    this.resized();
  }

  showReimportMenu() {
    const n = this.proc.document().selectedNode();
    if (!n || !n.isSample() || !n.sample || !n.sample.source) return;
    const id = n.id, source = n.sample.source, current = n.sample.mode;
    const choices = importMenuChoices();
    const m = new PopupMenu();
    choices.forEach(([label, c], i) => m.addItem(i + 1, label, true,
      c.settings.mode === current && !c.askFixedSize && (current !== ImportMode.Fixed || n.sample.fixedSize === kTableSize)));
    m.showMenuAsync(new PopupMenuOptions().withTargetComponent(this.reimportButton), (r) => {
      if (r <= 0) return;
      const choice = choices[r - 1][1];
      if (!choice.askFixedSize) { const e = this.proc.reimportSample(id, choice.settings); if (e) this.proc.setStatus(e); return; }
      TextPrompt.show(this, this.reimportButton.getBounds(), 'Fixed cycle length', ['Samples or note (1024, C2)'], ['2048'], (v) => {
        const size = fixedSizeFromText(v[0], source.sampleRate);
        if (size === 0) { this.proc.setStatus('Invalid cycle length'); return; }
        const settings = Object.assign(Object.create(Object.getPrototypeOf(choice.settings)), choice.settings, { fixedSize: size });
        const e = this.proc.reimportSample(id, settings);
        if (e) this.proc.setStatus(e);
      });
    });
  }

  lookAndFeelChanged() { this.documentChanged(); }

  paint(g) {
    theme.drawPanel(g, this.getLocalBounds());
    g.setColour(theme.outline);
    g.drawVerticalLine(0, 0, this.getHeight());
    g.drawHorizontalLine(this.getHeight() - 1, 0, this.getWidth());
    theme.drawSectionTitle(g, this.getLocalBounds().reduced(10, 6).removeFromTop(theme.scaledInt(22)), 'Selected');
    g.saveState();
    g.reduceClipRegion(this.textArea);
    this.layout.draw(g, this.textArea.toFloat().withY(this.textArea.y - this.scrollY).withHeight(this.layout.getHeight()));
    g.restoreState();
    if (this.layout.getHeight() - this.scrollY > this.textArea.h + 2) {
      const fade = this.textArea.withTop(this.textArea.getBottom() - theme.scaledInt(18)).toFloat();
      g.setGradientFill(new ColourGradient(theme.panel.withAlpha(0), fade.x, fade.y, theme.panel, fade.x, fade.getBottom(), false));
      g.fillRect(fade);
      g.setColour(theme.textFaint);
      g.setFont(theme.font(11));
      g.drawText('scroll for more', fade.toNearestInt(), Justification.centredRight);
    }
  }

  resized() {
    const area = this.getLocalBounds().reduced(12, 6);
    area.removeFromTop(theme.scaledInt(24));
    const btnH = theme.scaledInt(26), gap = 4;
    const visible = [];
    for (const b of this.buttons) {
      if (!b.isVisible()) continue;
      visible.push([b, Math.min(area.w, b.getBestWidthForHeight(btnH) + 4)]);
    }
    const btnRows = [];
    for (const entry of visible) {
      if (!btnRows.length) btnRows.push([entry]);
      else {
        const used = btnRows[btnRows.length - 1].reduce((a, e) => a + e[1] + gap, 0);
        if (used + entry[1] <= area.w) btnRows[btnRows.length - 1].push(entry);
        else btnRows.push([entry]);
      }
    }
    const totalBtnH = btnRows.length ? btnRows.length * btnH + (btnRows.length - 1) * gap : 0;
    if (totalBtnH > 0) {
      const buttonsArea = area.removeFromBottom(totalBtnH);
      for (const rowList of btnRows) {
        const row = buttonsArea.removeFromTop(btnH);
        buttonsArea.removeFromTop(gap);
        for (const [b, w] of rowList) {
          b.setBounds(row.removeFromLeft(w));
          row.removeFromLeft(gap);
        }
      }
      area.removeFromBottom(6);
    }
    const widthChanged = this.textArea.w !== area.w;
    this.textArea = area;
    if (widthChanged) callAsync(() => this.documentChanged());
  }
}
