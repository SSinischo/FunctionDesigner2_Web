// Port of src/ui/FormulaBar.{h,cpp}: the whole formula as syntax-coloured text.
import * as theme from './theme.js';
import { Component, MouseCursor } from './juce/component.js';
import { Rectangle, Point } from './juce/geometry.js';
import { Justification } from './juce/graphics.js';
import { TextButton, TextEditor, PopupMenu, PopupMenuOptions, ColourIds as CI } from './juce/widgets.js';
import { printFormula } from '../core/printer.js';
import { findNode } from '../core/node.js';
import { FormulaAutocomplete } from './formulaautocomplete.js';

const labelWidth = () => theme.scaledInt(86);
const buttonWidth = () => theme.scaledInt(60);
const lineHeight = () => theme.scaledInt(20);

export class FormulaBar extends Component {
  static kFoldedHeight = 24;
  static foldedHeight() { return theme.scaledInt(FormulaBar.kFoldedHeight); }

  constructor(proc) {
    super('formulaBar');
    this.proc = proc;
    this.printed = printFormula(proc.document().state.root);
    this.treeIndex = -1; this.treeRootId = 0;
    this.charColours = [];
    this.editing = false;
    this.error = '';

    this.editor = new TextEditor();
    this.updateFonts();
    this.editor.setMultiLine(false);
    this.editor.setReturnKeyStartsNewLine(false);
    this.editor.setColour(CI.TextEditor.backgroundColourId, theme.background);
    this.editor.onReturnKey = () => this.commit();
    this.editor.onEscapeKey = () => this.finishEditing();
    this.editor.onFocusLost = () => this.textEditorFocusLost();
    this.addChildComponent(this.editor);
    this.autocomplete = new FormulaAutocomplete(this.editor, proc);

    this.editButton = new TextButton('Edit');
    this.addAndMakeVisible(this.editButton);
    this.editButton.setWantsKeyboardFocus(false);
    this.editButton.setTooltip('Edit as text (Enter: apply, Esc: cancel)');
    this.editButton.onClick = () => { if (this.editing) this.commit(); else this.startEditing(this.printed.text.length); };

    this.setTooltip('Click: select. Double-click: edit. _ empty slot, ~ bypassed.');
    this.listener = { documentChanged: () => this.documentChanged() };
    proc.addListener(this.listener);
    this.documentChanged();
  }

  updateFonts() {
    this.codeFont = theme.mono(15);
    this.foldedFont = theme.mono(12.5);
    this.charWidth = theme.monoCharWidth(this.codeFont);
    this.foldedCharWidth = theme.monoCharWidth(this.foldedFont);
    this.editor?.setFont(this.codeFont);
  }
  lookAndFeelChanged() { this.updateFonts(); this.repaint(); }

  isFolded() { return this.proc.uiFormulaFolded && !this.editing; }
  charsPerLine() { return Math.max(10, Math.trunc(this.textArea().w / (this.isFolded() ? this.foldedCharWidth : this.charWidth))); }
  textArea() {
    if (this.isFolded()) return this.getLocalBounds().reduced(10, 0).withTrimmedLeft(labelWidth()).withTrimmedRight(6);
    return this.getLocalBounds().reduced(10, 8).withTrimmedLeft(labelWidth()).withTrimmedRight(buttonWidth() + 10);
  }
  foldArea() {
    const r = this.getLocalBounds().withWidth(10 + labelWidth() - 8);
    return this.isFolded() ? r : r.withHeight(8 + lineHeight() + 2);
  }
  setFolded(f) {
    if (this.proc.uiFormulaFolded === f) return;
    this.proc.uiFormulaFolded = f;
    this.editButton.setVisible(!this.isFolded());
    this.relayoutParent();
    this.repaint();
  }
  relayoutParent() { if (this.parent) this.parent.resized(); }

  preferredHeight(width) {
    if (this.isFolded()) return FormulaBar.foldedHeight();
    const usable = Math.max(100, width - 20 - labelWidth() - buttonWidth() - 10);
    const perLine = Math.max(10, Math.trunc(usable / this.charWidth));
    const lines = Math.min(4, Math.max(1, Math.trunc((this.printed.text.length + perLine - 1) / perLine)));
    return 16 + lines * lineHeight() + (this.error ? theme.scaledInt(16) : 0);
  }

  documentChanged() {
    const doc = this.proc.document();
    let tree = doc.treeRootFor(doc.state.selectedId);
    const root = tree ? tree.v : doc.state.root;
    this.treeIndex = doc.treeIndexOf(root.id);
    this.treeRootId = root.id;
    this.printed = printFormula(root);
    const text = this.printed.text;
    this.charColours = new Array(text.length).fill(theme.text);
    const spanLength = new Array(text.length).fill(1 << 30);
    for (const s of this.printed.spans) {
      const len = s.end - s.start;
      const node = findNode(root, s.id);
      if (!node) continue;
      const colour = node.bypassed ? theme.textFaint : theme.forNode(node);
      for (let i = s.start; i < s.end && i < text.length; ++i) {
        if (len <= spanLength[i]) {
          const c = text[i];
          const punctuation = c === '(' || c === ')' || c === ',' || c === ' ';
          this.charColours[i] = punctuation ? theme.textDim : colour;
          spanLength[i] = len;
        }
      }
    }
    this.editButton.setVisible(!this.isFolded());
    const h = this.preferredHeight(this.getWidth() > 0 ? this.getWidth() : 1360);
    if (h !== this.getHeight() && this.isVisible()) this.relayoutParent();
    this.repaint();
  }

  paint(g) {
    theme.drawPanel(g, this.getLocalBounds());
    g.setColour(theme.outline);
    g.drawHorizontalLine(this.getHeight() - 1, 0, this.getWidth());
    const folded = this.isFolded();
    const lh = lineHeight(), lw = labelWidth();
    const labelRow = folded ? this.getLocalBounds().reduced(6, 0).removeFromLeft(lw + 4)
      : this.getLocalBounds().reduced(6, 8).removeFromLeft(lw + 4).removeFromTop(lh);
    const overFold = this.isMouseOver() && this.foldArea().contains(this.getMouseXYRelative());
    theme.drawDisclosure(g, labelRow.removeFromLeft(theme.scaledInt(12)).toFloat(), !folded, overFold ? theme.text : theme.textFaint);
    labelRow.removeFromLeft(2);
    theme.drawSectionTitle(g, labelRow, this.treeIndex >= 0 ? 'Sketch ' + (this.treeIndex + 1) : 'Formula',
      this.treeIndex >= 0 ? theme.accentBlue : theme.textDim, false);
    const text = this.printed.text;

    if (folded) {
      const area = this.textArea();
      const fit = Math.max(1, Math.trunc(area.w / this.foldedCharWidth));
      const cut = text.length > fit;
      g.setFont(this.foldedFont);
      for (let i = 0; i < Math.min(fit, text.length); ++i) {
        const x = area.x + i * this.foldedCharWidth;
        const last = cut && i === fit - 1;
        g.setColour(last ? theme.textDim : this.charColours[i]);
        g.drawText(last ? '…' : text[i], Math.trunc(x), area.y, Math.trunc(this.foldedCharWidth) + 2, area.h, Justification.centredLeft, false);
      }
      return;
    }

    if (this.editing) {
      if (this.error) {
        g.setColour(theme.danger);
        g.setFont(theme.font(12));
        g.drawText(this.error, this.textArea().withTop(this.editor.getBottom() + 2).withHeight(theme.scaledInt(16)), Justification.centredLeft, true);
      }
      return;
    }

    const area = this.textArea();
    const perLine = this.charsPerLine();
    const span = this.printed.spanFor(this.proc.document().state.selectedId);
    if (span && span.end > span.start && !(span.start === 0 && span.end === text.length)) {
      g.setColour(theme.selection.withAlpha(0.28));
      for (let i = span.start; i < span.end;) {
        const line = Math.trunc(i / perLine);
        const lineEnd = Math.min(span.end, (line + 1) * perLine);
        const x = area.x + (i - line * perLine) * this.charWidth;
        const w = (lineEnd - i) * this.charWidth;
        theme.fillBox(g, x - 1, area.y + line * lh, w + 2, lh, 3);
        i = lineEnd;
      }
    }
    g.setFont(this.codeFont);
    const maxLines = 4;
    for (let i = 0; i < text.length; ++i) {
      const line = Math.trunc(i / perLine);
      if (line >= maxLines) break;
      const x = area.x + (i - line * perLine) * this.charWidth;
      const y = area.y + line * lh;
      g.setColour(this.charColours[i]);
      const ellipsis = line === maxLines - 1 && i === (line + 1) * perLine - 1 && text.length > maxLines * perLine;
      g.drawText(ellipsis ? '…' : text[i], Math.trunc(x), y, Math.trunc(this.charWidth) + 2, lh, Justification.centredLeft, false);
    }
  }

  resized() {
    const area = this.getLocalBounds().reduced(10, 8);
    this.editButton.setBounds(area.removeFromRight(buttonWidth()).removeFromTop(theme.scaledInt(24)));
    this.editor.setBounds(this.textArea().withHeight(theme.scaledInt(26)));
  }

  charIndexAt(p) {
    const area = this.textArea();
    if (!area.expanded(0, 2).contains(p)) return -1;
    const n = this.printed.text.length;
    if (this.isFolded()) {
      const index = Math.trunc((p.x - area.x) / this.foldedCharWidth);
      return index >= 0 && index < n ? index : -1;
    }
    const line = Math.trunc((p.y - area.y) / lineHeight());
    const col = Math.trunc((p.x - area.x) / this.charWidth);
    const index = line * this.charsPerLine() + col;
    return index >= 0 && index < n ? index : -1;
  }

  showMenu() {
    const m = new PopupMenu();
    m.addItem(1, this.isFolded() ? 'Unfold' : 'Fold to one line');
    m.addItem(2, 'Hide');
    m.addSeparator();
    m.addItem(3, 'Edit as text');
    m.showMenuAsync(new PopupMenuOptions().withMousePosition(), (r) => {
      if (r === 1) this.setFolded(!this.isFolded());
      else if (r === 2) {
        this.proc.uiFormulaHidden = true;
        this.proc.setStatus('Formula bar hidden (Menu > Show)');
        this.relayoutParent();
      } else if (r === 3) this.startEditing(this.printed.text.length);
    });
  }

  mouseMove(e) {
    this.setMouseCursor(this.foldArea().contains(e.getPosition()) ? MouseCursor.PointingHandCursor : MouseCursor.NormalCursor);
    this.repaint(this.foldArea());
  }
  mouseExit() { this.repaint(this.foldArea()); }

  mouseDown(e) {
    if (this.editing) return;
    if (e.mods.isPopupMenu()) { this.showMenu(); return; }
    if (this.foldArea().contains(e.getPosition())) { this.setFolded(!this.isFolded()); return; }
    const index = this.charIndexAt(e.getPosition());
    if (index >= 0) { const id = this.printed.nodeAt(index); if (id !== 0) this.proc.select(id); }
  }

  mouseDoubleClick(e) {
    if (this.foldArea().contains(e.getPosition())) return;
    const index = this.charIndexAt(e.getPosition());
    this.startEditing(index >= 0 ? index : this.printed.text.length);
  }

  startEditing(caretIndex) {
    const wasFolded = this.isFolded();
    this.editing = true;
    this.error = '';
    this.editButton.setVisible(true);
    if (wasFolded) this.relayoutParent();
    this.editor.setText(this.printed.text, false);
    this.editor.setVisible(true);
    this.editor.caret = caretIndex;
    this.editor.grabKeyboardFocus();
    this.editor.setCaretPosition(caretIndex);
    this.editButton.setButtonText('Apply');
    this.repaint();
  }

  commit() {
    if (!this.editing) return;
    const text = this.editor.getText();
    if (text === this.printed.text) { this.finishEditing(); return; }
    this.error = this.proc.setTreeText(this.treeRootId, text);
    if (this.error) {
      this.editor.setColour(CI.TextEditor.outlineColourId, theme.danger);
      this.editor.setColour(CI.TextEditor.focusedOutlineColourId, theme.danger);
      this.relayoutParent();
      this.repaint();
      return;
    }
    this.finishEditing();
  }

  finishEditing() {
    this.editing = false;
    this.autocomplete.hide();
    this.error = '';
    this.editor.setColour(CI.TextEditor.outlineColourId, theme.outline);
    this.editor.setColour(CI.TextEditor.focusedOutlineColourId, theme.accentBlue);
    this.editor.stopEditing();
    this.editor.setVisible(false);
    this.editButton.setButtonText('Edit');
    this.editButton.setVisible(!this.isFolded());
    this.relayoutParent();
    this.repaint();
  }

  textEditorFocusLost() {
    if (!this.editing) return;
    const text = this.editor.getText();
    if (text !== this.printed.text) {
      const err = this.proc.setTreeText(this.treeRootId, text);
      if (err) this.proc.setStatus('Formula edit discarded: ' + err);
    }
    this.finishEditing();
  }
}
