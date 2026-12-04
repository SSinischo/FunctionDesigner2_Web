// Port of src/ui/PluginEditor.{h,cpp}: the main window, laid out as in the desktop app.
import * as theme from './theme.js';
import { Component, KeyPress, getDesktop } from './juce/component.js';
import { Rectangle, Point } from './juce/geometry.js';
import { Justification } from './juce/graphics.js';
import { Colour } from './juce/colour.js';
import {
  TooltipWindow, PopupMenu, PopupMenuOptions, MidiKeyboardComponent, MidiKeyboardState, ColourSelector, Slider, TextButton, CallOutBox,
  ColourIds as CI,
} from './juce/widgets.js';
import { FD2Processor } from '../plugin/processor.js';
import { ids } from '../plugin/parameters.js';
import { HarmonicChannel } from '../core/harmonicops.js';
import { templates } from '../core/templates.js';
import { ImportMode, ImportSettings } from '../core/sample.js';
import { TopBar, FoldTab, Splitter } from './small.js';
import { FormulaBar } from './formulabar.js';
import { PreviewPanel } from './previewpanel.js';
import { HarmonicsView } from './harmonicsview.js';
import { Palette } from './palette.js';
import { TreePanel } from './treeeditor.js';
import { Inspector } from './inspector.js';
import { ParamPanel, TextPrompt } from './parampanel.js';
import { SynthPanel } from './synthpanel.js';
import { MutateOverlay } from './mutateoverlay.js';
import { ImportOverlay, importMenuChoices, fixedSizeFromText } from './importoverlay.js';
import { TipStore, TipCard, findTip } from './tips.js';
import { PalettePreviewCard } from './palettepreview.js';

const jlimit = (lo, hi, v) => Math.min(hi, Math.max(lo, v));
const kPatchExtension = '.fd2patch';
const audioAccept = '.wav,.wave,.aif,.aiff,.flac,.ogg,.mp3,audio/*';

function sendLookAndFeelChange(c) {
  c.lookAndFeelChanged?.();
  for (const child of c.children) sendLookAndFeelChange(child);
  c.repaint();
}

/** Opens the browser's file chooser. Resolves to an array of File (empty if cancelled). */
function chooseFiles(accept, multiple) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.style.display = 'none';
    let done = false;
    const finish = (files) => { if (done) return; done = true; input.remove(); resolve(files); };
    input.addEventListener('change', () => finish([...(input.files || [])]));
    input.addEventListener('cancel', () => finish([]));
    document.body.appendChild(input);
    input.click();
  });
}

function download(text, fileName) {
  const blob = new Blob([text], { type: 'application/xml' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

/** Two colour pickers (main, second) and a reset, for themes whose colours can be chosen. */
class ColourPickerPanel extends Component {
  constructor(main, second, onChange) {
    super('colourPicker');
    this.onChange = onChange;
    this.mainPicker = new ColourSelector();
    this.secondPicker = new ColourSelector();
    for (const s of [this.mainPicker, this.secondPicker]) {
      s.addChangeListener(() => this.onChange?.(this.mainPicker.getCurrentColour(), this.secondPicker.getCurrentColour()));
      this.addAndMakeVisible(s);
    }
    this.mainPicker.setCurrentColour(main, false);
    this.secondPicker.setCurrentColour(second, false);
    this.reset = new TextButton('Reset');
    this.reset.onClick = () => {
      this.mainPicker.setCurrentColour(theme.defaultMainColour(), false);
      this.secondPicker.setCurrentColour(theme.defaultSecondColour(), false);
      this.onChange?.(null, null);
    };
    this.addAndMakeVisible(this.reset);
    this.setSize(2 * 260 + 30, 330);
  }
  paint(g) {
    g.setColour(theme.textDim);
    const h = theme.scaledInt(18);
    theme.drawSectionTitle(g, this.mainPicker.getBounds().withY(6).withHeight(h), 'Main');
    theme.drawSectionTitle(g, this.secondPicker.getBounds().withY(6).withHeight(h), 'Second');
  }
  resized() {
    const r = this.getLocalBounds().reduced(10);
    const bottom = r.removeFromBottom(theme.scaledInt(26));
    this.reset.setBounds(bottom.removeFromRight(theme.scaledInt(70)));
    r.removeFromTop(theme.scaledInt(20));
    r.removeFromBottom(6);
    this.mainPicker.setBounds(r.removeFromLeft(260));
    r.removeFromLeft(10);
    this.secondPicker.setBounds(r);
  }
}

/** Granular UI text/button scaler with slider, presets and default reset. */
class UiScalePanel extends Component {
  constructor(initialScale, onChange) {
    super('uiScalePicker');
    this.onChange = onChange;
    this.currentScale = initialScale;
    this.slider = new Slider(Slider.LinearHorizontal, Slider.NoTextBox);
    this.slider.setRange(theme.kMinUiScale, theme.kMaxUiScale, 0.01);
    this.slider.setDoubleClickReturnValue(true, theme.kDefaultUiScale);
    this.slider.setValue(initialScale, false);
    this.slider.setTooltip('Drag to scale fonts, buttons and menus (double-click: reset)');
    this.slider.onValueChange = () => this.apply(this.slider.getValue());
    this.addAndMakeVisible(this.slider);

    this.presetValues = [0.85, 1.0, 1.15, 1.25, 1.5, 1.75];
    this.presetButtons = this.presetValues.map((p) => {
      const b = new TextButton(Math.round(p * 100) + '%');
      b.setWantsKeyboardFocus(false);
      b.onClick = () => { this.slider.setValue(p, false); this.apply(p); };
      this.addAndMakeVisible(b);
      return b;
    });

    this.reset = new TextButton('Reset');
    this.reset.setWantsKeyboardFocus(false);
    this.reset.setTooltip('Reset to default (' + Math.round(theme.kDefaultUiScale * 100) + '%)');
    this.reset.onClick = () => { this.slider.setValue(theme.kDefaultUiScale, false); this.apply(theme.kDefaultUiScale); };
    this.addAndMakeVisible(this.reset);

    this.updatePresets();
    this.setSize(jlimit(330, 500, theme.scaledInt(360)), jlimit(152, 236, theme.scaledInt(162)));
  }
  apply(s) {
    this.currentScale = jlimit(theme.kMinUiScale, theme.kMaxUiScale, Math.round(s * 100) / 100);
    this.updatePresets();
    this.onChange?.(this.currentScale);
    this.repaint();
  }
  updatePresets() {
    this.presetButtons.forEach((b, i) => b.setToggleState(Math.abs(this.currentScale - this.presetValues[i]) < 0.005, false));
  }
  paint(g) {
    const r = this.getLocalBounds().reduced(12, 10);
    const top = r.removeFromTop(Math.max(18, Math.trunc(this.getHeight() / 8)));
    theme.drawSectionTitle(g, top.withTrimmedRight(64), 'UI size');
    g.setColour(theme.accent);
    g.setFont(theme.mono(13));
    g.drawText(Math.round(this.currentScale * 100) + '%', top, Justification.centredRight, false);
    g.setColour(theme.textDim);
    g.setFont(theme.font(11));
    g.drawText('Scales text & buttons; keeps views and knobs fixed', r.removeFromTop(Math.max(16, Math.trunc(this.getHeight() / 9))), Justification.centredLeft, true);
    const bottom = this.getLocalBounds().reduced(12, 10).removeFromBottom(this.reset.getHeight());
    g.setColour(theme.textFaint);
    g.setFont(theme.font(11));
    g.drawText('75% - 200%   (default ' + Math.round(theme.kDefaultUiScale * 100) + '%)', bottom.withTrimmedRight(this.reset.getWidth() + 8), Justification.centredLeft, true);
  }
  resized() {
    const r = this.getLocalBounds().reduced(12, 10);
    r.removeFromTop(Math.max(18, Math.trunc(this.getHeight() / 8)) + Math.max(16, Math.trunc(this.getHeight() / 9)) + 4);
    const btnH = jlimit(24, 34, Math.trunc(this.getHeight() / 6));
    const bottom = r.removeFromBottom(btnH);
    this.reset.setBounds(bottom.removeFromRight(jlimit(64, 110, Math.trunc(this.getWidth() / 5))));
    r.removeFromBottom(8);
    const presets = r.removeFromBottom(btnH);
    const gap = 4, n = this.presetButtons.length;
    const bw = Math.trunc((presets.w - gap * (n - 1)) / Math.max(1, n));
    this.presetButtons.forEach((b, i) => {
      b.setBounds(presets.removeFromLeft(i === n - 1 ? presets.w : bw));
      presets.removeFromLeft(gap);
    });
    r.removeFromBottom(6);
    this.slider.setBounds(r);
  }
}

export class FD2Editor extends Component {
  static kMinWidth = 1100; static kMinHeight = 760;

  constructor(proc, lookAndFeel) {
    super('editor');
    this.proc = proc;
    this.lookAndFeel = lookAndFeel;
    this.dragStartSize = 0;
    this.statusArea = new Rectangle();
    this.tipQueue = [];
    this.patchHandle = null; // a FileSystemFileHandle when the browser can save back to the opened file

    this.tooltips = new TooltipWindow(this, 700);
    this.topBar = new TopBar(proc);
    this.formulaBar = new FormulaBar(proc);
    this.preview = new PreviewPanel(proc);
    this.harmonics = new HarmonicsView(proc);
    this.phaseView = new HarmonicsView(proc, HarmonicChannel.Phases);
    this.palette = new Palette(proc);
    this.tree = new TreePanel(proc);
    this.inspector = new Inspector(proc);
    this.paramPanel = new ParamPanel(proc);
    this.synthPanel = new SynthPanel(proc);
    this.keyboardState = new MidiKeyboardState((d) => proc.sendMidi(d));
    this.keyboardComponent = new MidiKeyboardComponent(this.keyboardState);
    this.synthFold = new FoldTab('Synth controls', 'envelopes, LFO, frame mod, unison, voice, output');
    this.keyboardFold = new FoldTab('Keyboard', '');
    this.mutateOverlay = new MutateOverlay(proc);
    this.importOverlay = new ImportOverlay();
    this.rowSplitter = new Splitter(false);
    this.harmonicsSplitter = new Splitter(false);
    this.phaseSplitter = new Splitter(false);
    this.tipStore = new TipStore();
    this.tipCard = new TipCard();
    this.palettePreview = new PalettePreviewCard(proc);

    for (const c of [this.topBar, this.formulaBar, this.preview, this.harmonics, this.phaseView, this.palette, this.tree, this.inspector,
      this.paramPanel, this.synthPanel, this.keyboardComponent, this.synthFold, this.keyboardFold, this.rowSplitter, this.harmonicsSplitter])
      this.addAndMakeVisible(c);
    this.addChildComponent(this.phaseSplitter);
    this.addChildComponent(this.mutateOverlay);
    this.addChildComponent(this.importOverlay);

    this.rowSplitter.setTooltip('Drag to resize. Double-click to reset.');
    this.rowSplitter.onDragStart = () => { this.dragStartSize = this.preview.getBottom() - this.harmonics.getY(); };
    this.rowSplitter.onDrag = (delta) => { proc.uiPreviewHeight = this.dragStartSize + delta; this.resized(); };
    this.rowSplitter.onReset = () => { proc.uiPreviewHeight = -1; this.resized(); };
    this.harmonicsSplitter.setTooltip('Drag to resize. Double-click to reset.');
    this.harmonicsSplitter.onDragStart = () => { this.dragStartSize = this.harmonics.getHeight(); };
    this.harmonicsSplitter.onDrag = (delta) => { proc.uiHarmonicsHeight = this.dragStartSize + delta; this.resized(); };
    this.harmonicsSplitter.onReset = () => { proc.uiHarmonicsHeight = -1; this.resized(); };
    this.phaseSplitter.setTooltip('Drag to resize. Double-click to reset.');
    this.phaseSplitter.onDragStart = () => { this.dragStartSize = this.phaseView.getHeight(); };
    this.phaseSplitter.onDrag = (delta) => { proc.uiPhaseHeight = this.dragStartSize + delta; this.resized(); };
    this.phaseSplitter.onReset = () => { proc.uiPhaseHeight = -1; this.resized(); };
    this.phaseView.onCollapsedChanged = () => this.resized();
    this.addChildComponent(this.palettePreview);
    this.addChildComponent(this.tipCard);

    this.palette.onHoverEntry = (entry, boundsInPalette, immediate) => {
      const anchor = this.getLocalArea(this.palette, boundsInPalette);
      this.palettePreview.showFor(entry, anchor, this.palette.getRight(), immediate);
      if (this.tipCard.isVisible()) this.tipCard.toFront(false);
    };
    this.palette.onHoverEnd = () => this.palettePreview.clear();

    this.tipCard.onDismiss = () => {
      this.tipStore.markSeen(this.tipCard.currentId());
      this.tipCard.setVisible(false);
      this.showNextTip();
    };
    this.tipCard.onAction = () => {
      proc.parameters().setNormalized(ids.voiceMode, 1);
      proc.setStatus('Switched to Mono');
      this.tipCard.onDismiss();
    };
    this.tipCard.onTurnOff = () => {
      this.tipStore.setEnabled(false);
      this.tipQueue = [];
      this.tipCard.setVisible(false);
      proc.setStatus('Tips off (? menu to re-enable)');
    };

    const kb = this.keyboardComponent;
    kb.setAvailableRange(24, 108);
    kb.setLowestVisibleKey(24);
    kb.setWantsKeyboardFocus(false);
    this.setKeyboardColours();
    kb.setScrollButtonsVisible(false);

    this.topBar.onMutate = () => this.openMutate();
    this.topBar.onHelp = (anchor) => this.showHelpMenu(anchor);
    this.topBar.onMenu = (anchor) => this.showMainMenu(anchor);
    this.synthFold.onToggle = () => { proc.uiSynthFolded = !proc.uiSynthFolded; this.resized(); };
    this.keyboardFold.onToggle = () => { proc.uiKeyboardFolded = !proc.uiKeyboardFolded; this.resized(); };
    this.tree.onMutate = () => this.openMutate();

    this.listener = {
      statusChanged: () => this.repaint(this.statusArea),
      tipEvent: (id) => this.requestTip(id),
      midiEvent: (data) => this.keyboardState.processExternal(data),
    };
    proc.addListener(this.listener);

    // The browser window is the editor: below the desktop editor's minimum size the whole UI is scaled down.
    getDesktop().setMinimumSize(FD2Editor.kMinWidth, FD2Editor.kMinHeight);

    sendLookAndFeelChange(this);
    this.setWantsKeyboardFocus(true);
    this.installFileDrop();
    window.addEventListener('pagehide', () => this.saveUiSettings());
    setTimeout(() => this.requestTip('welcome'), 500);
  }

  setKeyboardColours() {
    const kb = this.keyboardComponent, K = CI.MidiKeyboardComponent;
    kb.setColour(K.keyDownOverlayColourId, theme.accent.withAlpha(0.6));
    kb.setColour(K.mouseOverKeyOverlayColourId, theme.accent.withAlpha(0.25));
    kb.setColour(K.whiteNoteColourId, theme.keyWhite);
    kb.setColour(K.blackNoteColourId, theme.keyBlack);
    kb.setColour(K.keySeparatorLineColourId, theme.keyLine);
    kb.setColour(K.textLabelColourId, theme.keyWhite.getPerceivedBrightness() > 0.5 ? theme.keyBlack.withAlpha(0.75) : theme.textDim);
  }

  /** Closing the editor keeps the layout for next time. */
  saveUiSettings() {
    this.proc.uiEditorWidth = this.getWidth();
    this.proc.uiEditorHeight = this.getHeight();
    this.proc.saveUiSettings();
  }

  /** A theme applies when the editor reopens: the page reloads, and the sound is handed over through local storage
      (the desktop app keeps it in the processor while its window is reopened). */
  saveSessionForReload() {
    try { localStorage.setItem('fd2.session', JSON.stringify({ patch: this.proc.patchToTree().toXmlDocument(), file: this.proc.currentPatchFile() })); }
    catch { /* storage full or blocked */ }
    this.saveUiSettings();
  }

  paint(g) {
    g.fillAll(theme.background);
    const s = this.statusArea;
    g.setColour(theme.panel);
    g.fillRect(s);
    g.setColour(theme.accent.withAlpha(0.8));
    g.fillEllipse(s.x + 10, s.getCentreY() - 3, 6, 6);
    g.setColour(theme.textDim);
    g.setFont(theme.font(13));
    g.drawText(this.proc.getStatus(), s.withTrimmedLeft(24).withTrimmedRight(8), Justification.centredLeft, true);
  }

  resized() {
    const proc = this.proc;
    const area = this.getLocalBounds();
    this.topBar.setBounds(area.removeFromTop(jlimit(36, 76, theme.scaledInt(42))));
    const formulaShown = !proc.uiFormulaHidden;
    this.formulaBar.setVisible(formulaShown);
    if (formulaShown) this.formulaBar.setBounds(area.removeFromTop(this.formulaBar.preferredHeight(area.w)));

    const keysFolded = proc.uiKeyboardFolded, synthFolded = proc.uiSynthFolded;
    this.keyboardFold.setFolded(keysFolded);
    this.synthFold.setFolded(synthFolded);
    this.keyboardComponent.setVisible(!keysFolded);
    this.synthPanel.setVisible(!synthFolded);
    const foldH = FoldTab.foldedHeight();
    const stripW = FoldTab.stripWidth();
    if (keysFolded && synthFolded) {
      const bar = area.removeFromBottom(foldH);
      this.synthFold.setBounds(bar.removeFromLeft(Math.trunc(bar.w / 2)));
      this.keyboardFold.setBounds(bar);
    } else {
      if (keysFolded) this.keyboardFold.setBounds(area.removeFromBottom(foldH));
      else {
        const row = area.removeFromBottom(58);
        this.keyboardFold.setBounds(row.removeFromLeft(stripW));
        this.keyboardComponent.setBounds(row);
        this.keyboardComponent.setKeyWidth(this.keyboardComponent.getWidth() / 50);
      }
      if (synthFolded) this.synthFold.setBounds(area.removeFromBottom(foldH));
      else {
        const row = area.removeFromBottom(Math.min(Math.trunc(area.h / 3), SynthPanel.preferredHeight()));
        this.synthFold.setBounds(row.removeFromLeft(stripW));
        this.synthPanel.setBounds(row);
      }
    }
    this.statusArea = area.removeFromBottom(theme.scaledInt(26));

    const minHarmonics = 64, minPhase = 44, minWave = 150, minTree = 200, gap = 6;
    const phaseOpen = !this.phaseView.isCollapsed();
    const automaticPhase = 56;
    const wantedPhase = proc.uiPhaseHeight > 0 ? proc.uiPhaseHeight : automaticPhase;
    const phaseCollapsedH = HarmonicsView.collapsedHeight();
    const minPhaseBlock = phaseOpen ? minPhase + gap : phaseCollapsedH;
    const minRow = minHarmonics + gap + minPhaseBlock + minWave;
    const automaticHeight = jlimit(minRow, 470, Math.trunc(area.h / 2)) + (phaseOpen ? automaticPhase + gap : phaseCollapsedH);
    const wantedHeight = proc.uiPreviewHeight > 0 ? proc.uiPreviewHeight : automaticHeight;
    const rowHeight = jlimit(minRow, Math.max(minRow, area.h - minTree), wantedHeight);
    const previewRow = area.removeFromTop(rowHeight);
    this.rowSplitter.setBounds(area.removeFromTop(gap));
    const phaseBlock = phaseOpen ? jlimit(minPhase, Math.max(minPhase, rowHeight - minHarmonics - gap - minWave - gap), wantedPhase) + gap
      : phaseCollapsedH;
    const automaticHarmonics = jlimit(minHarmonics, 150, Math.trunc((rowHeight - phaseBlock) * 3 / 10));
    const wantedHarmonics = proc.uiHarmonicsHeight > 0 ? proc.uiHarmonicsHeight : automaticHarmonics;
    const harmonicsHeight = jlimit(minHarmonics, Math.max(minHarmonics, rowHeight - phaseBlock - minWave - gap), wantedHarmonics);
    this.harmonics.setBounds(previewRow.removeFromTop(harmonicsHeight));
    this.harmonicsSplitter.setBounds(previewRow.removeFromTop(gap));
    this.phaseSplitter.setVisible(phaseOpen);
    if (phaseOpen) {
      this.phaseView.setBounds(previewRow.removeFromTop(phaseBlock - gap));
      this.phaseSplitter.setBounds(previewRow.removeFromTop(gap));
    } else this.phaseView.setBounds(previewRow.removeFromTop(phaseBlock));
    this.preview.setBounds(previewRow);

    this.palette.setBounds(area.removeFromLeft(Math.min(Math.trunc(area.w / 4), theme.scaledInt(230))));
    const right = area.removeFromRight(Math.min(Math.trunc(area.w / 3), theme.scaledInt(330)));
    this.inspector.setBounds(right.removeFromTop(Math.max(170, Math.trunc(right.h * 3 / 5))));
    this.paramPanel.setBounds(right);
    this.tree.setBounds(area);

    this.mutateOverlay.setBounds(this.preview.getBounds().getUnion(this.harmonics.getBounds()).getUnion(this.phaseView.getBounds())
      .getUnion(this.tree.getBounds()));
    this.importOverlay.setBounds(this.getLocalBounds().withTrimmedTop(this.topBar.getBottom()));
    this.layoutTipCard();
  }

  layoutTipCard() {
    const id = this.tipCard.currentId();
    const welcome = id === 'welcome' || id === 'shortcuts';
    const w = Math.min(this.getWidth() - 28, theme.scaledInt(welcome ? 520 : 420));
    const h = this.tipCard.preferredHeight(w);
    if (welcome) this.tipCard.setBounds(this.getLocalBounds().withSizeKeepingCentre(w, h));
    else this.tipCard.setBounds(this.getWidth() - w - 14, this.statusArea.y - h - 10, w, h);
  }

  requestTip(id, force = false) {
    if (!findTip(id)) return;
    if (!force && (!this.tipStore.enabled() || this.tipStore.seen(id))) return;
    if ((this.tipCard.isVisible() && this.tipCard.currentId() === id) || this.tipQueue.includes(id)) return;
    this.tipQueue.push(id);
    if (!this.tipCard.isVisible()) this.showNextTip();
  }

  showNextTip() {
    if (!this.tipQueue.length) return;
    const id = this.tipQueue.shift();
    const tip = findTip(id);
    if (tip) {
      const offerMono = id === 'live-variables' && !this.proc.isMonoMode();
      this.tipCard.show(tip, offerMono ? 'Switch to Mono' : '');
      this.layoutTipCard();
      this.tipCard.setVisible(true);
      this.tipCard.toFront(false);
    }
  }

  showHelpMenu(anchor) {
    const m = new PopupMenu();
    m.addItem(1, 'Welcome tip');
    m.addItem(2, 'Keyboard shortcuts');
    m.addSeparator();
    m.addItem(3, 'Reset tips');
    m.addItem(4, 'Tips on', true, this.tipStore.enabled());
    m.showMenuAsync(new PopupMenuOptions().withTargetComponent(anchor), (r) => {
      switch (r) {
        case 1: this.requestTip('welcome', true); break;
        case 2: this.requestTip('shortcuts', true); break;
        case 3: this.tipStore.resetAll(); this.proc.setStatus('Tips reset'); break;
        case 4:
          this.tipStore.setEnabled(!this.tipStore.enabled());
          this.proc.setStatus(this.tipStore.enabled() ? 'Tips on' : 'Tips off');
          break;
      }
    });
  }

  showColourPicker(anchor) {
    if (!theme.hasCustomColours()) return;
    const panel = new ColourPickerPanel(theme.accent, theme.accent2, (main, second) => {
      const p = this.proc;
      const isDefaultMain = !main || main.equals(theme.defaultMainColour());
      const isDefaultSecond = !second || second.equals(theme.defaultSecondColour());
      p.uiMainColour = isDefaultMain ? null : main.toDisplayString(true);
      p.uiSecondColour = isDefaultSecond ? null : second.toDisplayString(true);
      theme.setCustomColours(isDefaultMain ? null : main, isDefaultSecond ? null : second);
      p.saveUiSettings();
      this.themeColoursChanged();
    });
    CallOutBox.launchAsynchronously(panel, anchor.getScreenBounds(), this);
  }

  showUiScalePicker(anchor) {
    const panel = new UiScalePanel(this.proc.uiScale, (scale) => this.applyUiScale(scale));
    CallOutBox.launchAsynchronously(panel, anchor.getScreenBounds(), this);
  }

  applyUiScale(scale) {
    const clamped = jlimit(theme.kMinUiScale, theme.kMaxUiScale, Math.round(scale * 100) / 100);
    this.proc.uiScale = clamped;
    theme.setUiScale(clamped);
    this.proc.saveUiSettings();
    sendLookAndFeelChange(this);
    this.resized();
    getDesktop().root.repaint();
    this.proc.setStatus('UI size: ' + Math.round(clamped * 100) + '%');
  }

  themeColoursChanged() {
    this.lookAndFeel.refreshColours();
    this.setKeyboardColours();
    sendLookAndFeelChange(this);
    getDesktop().root.repaint();
  }

  showMainMenu(anchor) {
    const kUndo = 1, kRedo = 2, kInit = 10, kOpen = 20, kSave = 21, kSaveAs = 22, kSaveInit = 30, kResetInit = 31;
    const kShowFormula = 40, kFoldFormula = 41, kShowSynth = 42, kShowKeyboard = 43, kUiScale = 58, kColours = 59, kTheme = 60;
    const kImport = 200, kImportSketch = 300, kTemplate = 1000;
    const proc = this.proc;
    const doc = proc.document();
    const m = new PopupMenu();
    m.addItemWithShortcut(kUndo, 'Undo', 'Ctrl+Z', doc.canUndo());
    m.addItemWithShortcut(kRedo, 'Redo', 'Ctrl+Y', doc.canRedo());
    m.addSeparator();
    const customInit = FD2Processor.hasCustomInitPatch();
    m.addItem(kInit, customInit ? 'New (custom init)' : 'New');
    // One submenu per category, in the order the categories first appear.
    const templateMenu = new PopupMenu();
    const list = templates();
    const categories = [];
    for (const t of list) if (!categories.includes(t.category)) categories.push(t.category);
    for (const category of categories) {
      const sub = new PopupMenu();
      list.forEach((t, i) => { if (t.category === category) sub.addItem(kTemplate + i, t.name); });
      templateMenu.addSubMenu(category, sub);
    }
    m.addSubMenu('New from template', templateMenu);
    m.addSeparator();
    const current = proc.currentPatchFile();
    m.addItem(kOpen, 'Open patch...');
    m.addItem(kSave, this.patchHandle && current ? "Save '" + current.replace(/\.fd2patch$/i, '') + "'" : 'Save patch...');
    m.addItem(kSaveAs, 'Save patch as...');
    const importMenu = new PopupMenu(), importSketchMenu = new PopupMenu();
    const importChoices = importMenuChoices();
    importChoices.forEach(([label], i) => {
      importMenu.addItem(kImport + i, label + '...');
      importSketchMenu.addItem(kImportSketch + i, label + '...');
    });
    importMenu.addSeparator();
    importMenu.addSubMenu('To sketch', importSketchMenu);
    m.addSubMenu('Import audio', importMenu);
    const initMenu = new PopupMenu();
    initMenu.addItem(kSaveInit, 'Save as init patch');
    initMenu.addItem(kResetInit, 'Reset init patch', customInit);
    m.addSubMenu(customInit ? 'Init patch (custom)' : 'Init patch', initMenu);
    m.addSeparator();
    const show = new PopupMenu();
    show.addItem(kShowFormula, 'Formula bar', true, !proc.uiFormulaHidden);
    show.addItem(kFoldFormula, 'Fold formula bar', !proc.uiFormulaHidden, proc.uiFormulaFolded);
    show.addItem(kShowSynth, 'Synth controls', true, !proc.uiSynthFolded);
    show.addItem(kShowKeyboard, 'Keyboard', true, !proc.uiKeyboardFolded);
    m.addSubMenu('Show', show);
    const themes = new PopupMenu();
    for (let i = 0; i < theme.numThemes(); ++i) themes.addItem(kTheme + i, theme.themeName(i), true, theme.themeId(i) === proc.uiTheme);
    themes.addSeparator();
    themes.addItem(kColours, 'Colours...', theme.hasCustomColours());
    m.addSubMenu('Theme', themes);
    m.addItem(kUiScale, 'UI size (' + Math.round(proc.uiScale * 100) + '%)...');

    m.showMenuAsync(new PopupMenuOptions().withTargetComponent(anchor), (r) => {
      if (r === 0) return;
      const p = this.proc;
      if (r === kUiScale) { this.showUiScalePicker(anchor.isShowing() ? anchor : this); return; }
      if (r === kColours) { this.showColourPicker(anchor.isShowing() ? anchor : this); return; }
      if (r >= kTheme && r < kTheme + theme.numThemes()) {
        p.uiTheme = theme.themeId(r - kTheme);
        p.saveUiSettings();
        p.setStatus('Theme: ' + theme.themeName(r - kTheme));
        // The desktop app applies a theme when its window is reopened: here, reload the page (the session is kept).
        this.saveSessionForReload();
        setTimeout(() => location.reload(), 150);
        return;
      }
      if (r >= kTemplate && r < kTemplate + templates().length) { p.loadTemplate(templates()[r - kTemplate]); return; }
      const choices = importMenuChoices();
      for (let sketch = 0; sketch < 2; ++sketch) {
        const first = sketch === 0 ? kImport : kImportSketch;
        if (r >= first && r < first + choices.length) {
          const choice = choices[r - first][1];
          choice.asSketch = sketch === 1;
          this.chooseAudioToImport(choice);
          return;
        }
      }
      switch (r) {
        case kUndo: p.undo(); break;
        case kRedo: p.redo(); break;
        case kInit: p.loadInitPatch(); this.patchHandle = null; break;
        case kOpen: this.openPatch(); break;
        case kSave: this.savePatch(!(this.patchHandle && p.currentPatchFile())); break;
        case kSaveAs: this.savePatch(true); break;
        case kSaveInit: { const error = p.saveAsInitPatch(); if (error) p.setStatus(error); break; }
        case kResetInit: p.resetInitPatch(); break;
        case kShowFormula: p.uiFormulaHidden = !p.uiFormulaHidden; this.resized(); break;
        case kFoldFormula: this.formulaBar.setFolded(!p.uiFormulaFolded); break;
        case kShowSynth: p.uiSynthFolded = !p.uiSynthFolded; this.resized(); break;
        case kShowKeyboard: p.uiKeyboardFolded = !p.uiKeyboardFolded; this.resized(); break;
      }
    });
  }

  // ---- Audio files dropped on the window (or chosen from Menu > Import audio) become a wavetable ----
  installFileDrop() {
    const cv = getDesktop().canvas;
    const local = (e) => {
      const r = cv.getBoundingClientRect(), k = getDesktop().scale || 1;
      return this.importOverlay.getLocalPoint(null, new Point(Math.round((e.clientX - r.left) / k), Math.round((e.clientY - r.top) / k)));
    };
    const fileItems = (e) => [...(e.dataTransfer?.items || [])].filter((i) => i.kind === 'file');
    const interesting = (e) => fileItems(e).some((i) => !i.type || i.type.startsWith('audio/') || i.type === 'application/octet-stream');
    let active = false;
    cv.addEventListener('dragenter', (e) => {
      if (!interesting(e)) return;
      e.preventDefault();
      if (!active) {
        active = true;
        const count = fileItems(e).filter((i) => !i.type || i.type.startsWith('audio/') || i.type === 'application/octet-stream').length;
        this.importOverlay.begin(new Array(Math.max(1, count)).fill(''));
      }
      this.importOverlay.hover(local(e));
    });
    cv.addEventListener('dragover', (e) => {
      if (!active) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      this.importOverlay.hover(local(e));
    });
    cv.addEventListener('dragleave', (e) => {
      if (!active || (e.relatedTarget && cv.contains(e.relatedTarget))) return;
      const r = cv.getBoundingClientRect();
      if (e.clientX > r.left && e.clientX < r.right && e.clientY > r.top && e.clientY < r.bottom) return;
      active = false;
      this.importOverlay.end();
    });
    cv.addEventListener('drop', (e) => {
      if (!active) return;
      e.preventDefault();
      active = false;
      const choice = this.importOverlay.choiceAt(local(e));
      this.importOverlay.end();
      const audio = [...(e.dataTransfer.files || [])].filter((f) => FD2Processor.isAudioFile(f.name));
      if (choice && audio.length) this.runImport(audio, choice);
    });
    // Anything else dropped on the page must not navigate away from the app.
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => e.preventDefault());
  }

  async chooseAudioToImport(choice) {
    const several = choice.settings.mode === ImportMode.SingleCycle;
    const files = await chooseFiles(audioAccept, several);
    if (files.length) this.runImport(files, choice);
  }

  async runImport(files, choice) {
    const proc = this.proc;
    if (!choice.askFixedSize || files.length !== 1) {
      const error = await proc.importAudioFiles(files, choice.settings, choice.asSketch);
      if (error) proc.setStatus(error);
      return;
    }
    const { source, error } = await FD2Processor.loadAudioFile(files[0]);
    if (!source) { proc.setStatus(error); return; }
    TextPrompt.show(this, this.getLocalBounds().withSizeKeepingCentre(10, 10), 'Fixed cycle length', ['Samples or note (1024, C2)'], ['2048'], (values) => {
      const size = fixedSizeFromText(values[0], source.sampleRate);
      if (size === 0) { proc.setStatus('Invalid cycle length'); return; }
      const settings = Object.assign(new ImportSettings(), choice.settings);
      settings.fixedSize = size;
      const e = proc.importAudio(source, settings, choice.asSketch);
      if (e) proc.setStatus(e);
    });
  }

  // ---- Patches: the browser's file pickers stand in for the desktop's file chooser ----
  async openPatch() {
    const proc = this.proc;
    let file = null, handle = null;
    if (window.showOpenFilePicker) {
      try {
        [handle] = await window.showOpenFilePicker({ types: [{ description: 'FunctionDesigner2 patch', accept: { 'application/xml': [kPatchExtension] } }] });
        file = await handle.getFile();
      } catch (e) { if (e && e.name === 'AbortError') return; handle = null; }
    }
    if (!file) { [file] = await chooseFiles(kPatchExtension, false); if (!file) return; }
    const error = proc.loadPatchText(await file.text(), file.name);
    if (error) { proc.setStatus(error); return; }
    this.patchHandle = handle;
  }

  async savePatch(askForName) {
    const proc = this.proc;
    const current = proc.currentPatchFile();
    if (!askForName && this.patchHandle && current) {
      try {
        const w = await this.patchHandle.createWritable();
        await w.write(proc.savePatchText(this.patchHandle.name));
        await w.close();
      } catch (e) { proc.setStatus("Couldn't save: " + (e && e.message ? e.message : e)); }
      return;
    }
    const suggested = (current ? current.replace(/\.fd2patch$/i, '') : 'My sound') + kPatchExtension;
    if (window.showSaveFilePicker) {
      try {
        const handle = await window.showSaveFilePicker({ suggestedName: suggested,
          types: [{ description: 'FunctionDesigner2 patch', accept: { 'application/xml': [kPatchExtension] } }] });
        let name = handle.name;
        if (!name.toLowerCase().endsWith(kPatchExtension)) name += kPatchExtension;
        const w = await handle.createWritable();
        await w.write(proc.savePatchText(name));
        await w.close();
        this.patchHandle = handle;
        return;
      } catch (e) { if (e && e.name === 'AbortError') return; }
    }
    // No file system access: ask for a name, then download the patch.
    TextPrompt.show(this, this.getLocalBounds().withSizeKeepingCentre(10, 10), 'Save patch', ['Name'], [suggested.replace(/\.fd2patch$/i, '')], (v) => {
      let name = String(v[0] || '').trim() || 'My sound';
      if (!name.toLowerCase().endsWith(kPatchExtension)) name += kPatchExtension;
      download(proc.savePatchText(name), name);
    });
  }

  keyPressed(key) {
    const mods = key.getModifiers();
    const proc = this.proc;
    const code = key.getKeyCode();
    if (mods.isCommandDown() && code === 90) { if (mods.isShiftDown()) proc.redo(); else proc.undo(); return true; }
    if (mods.isCommandDown() && code === 89) { proc.redo(); return true; }
    if (mods.isCommandDown() && code === 77) { this.openMutate(); return true; }
    if (code === KeyPress.spaceKey && !mods.isAnyModifierKeyDown() && proc.isStandalone()) {
      proc.setDrone(!proc.isDroneOn());
      this.topBar.refresh();
      if (proc.isDroneOn()) proc.setStatus('Drone: ' + FD2Processor.noteName(proc.droneNote()));
      return true;
    }
    if (code === KeyPress.escapeKey && this.tipCard.isVisible()) { this.tipCard.onDismiss(); return true; }
    if (code === KeyPress.escapeKey && this.mutateOverlay.isVisible()) { this.mutateOverlay.cancel(); return true; }
    if (mods.isCommandDown() && code === 83) { this.savePatch(!(this.patchHandle && proc.currentPatchFile())); return true; }
    if (mods.isCommandDown() && code === 79) { this.openPatch(); return true; }
    return false;
  }

  openMutate() {
    this.mutateOverlay.open();
    this.mutateOverlay.toFront(true);
    if (this.tipCard.isVisible()) this.tipCard.toFront(false);
    this.requestTip('mutate');
  }
}
