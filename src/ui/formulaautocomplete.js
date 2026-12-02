// Port of src/ui/FormulaAutocomplete.{h,cpp}: IDE-style autocomplete for a formula text box.
import * as theme from './theme.js';
import { Component, KeyPress, callAsync } from './juce/component.js';
import { Rectangle, Point } from './juce/geometry.js';
import { Justification } from './juce/graphics.js';
import { TextLayout } from './juce/widgets.js';
import { Library, categoryName, isValidIdentifier } from '../core/library.js';
import { CompletionKind, completionsAtCaret, callAtCaret, applyCompletion, shouldStepOverClosingParen } from '../core/completion.js';

const colourFor = (item) => (item.kind === CompletionKind.Parameter ? theme.paramColour : theme.forCategory(item.category));

function groupFor(item) {
  switch (item.kind) {
    case CompletionKind.Function: return categoryName(item.category);
    case CompletionKind.Constant: return 'Constant';
    case CompletionKind.Parameter: return 'Parameter';
    default: return 'Variable';
  }
}

/** The floating box: the matching names on top, then a description of the highlighted one and/or the call's inputs. */
class Popup extends Component {
  constructor() {
    super('autocomplete');
    this.items = [];
    this.call = { function: null, argIndex: 0, nameStart: 0 };
    this.selected = 0;
    this.onChoose = null;
    this.layout = TextLayout.create([], 100);
    this.alwaysOnTop = true;
    this.setInterceptsMouseClicks(true, false);
    this.setMouseClickGrabsKeyboardFocus(false); // clicking it must not take focus from the text box
    this.setWantsKeyboardFocus(false);
  }

  static rowHeight() { return theme.scaledInt(22); }
  static pad() { return theme.scaledInt(8); }
  listHeight() { return this.items.length ? 8 + this.items.length * Popup.rowHeight() : 0; }

  /** Lays the text out for this width and returns the height the box needs. */
  fit(width) {
    this.layout = this.makeDetail(width - 2 * Popup.pad());
    return this.listHeight() + 2 * Popup.pad() + Math.ceil(this.layout.getHeight());
  }

  paint(g) {
    const bounds = this.getLocalBounds().toFloat();
    g.setColour(theme.panelRaised); theme.fillBox(g, bounds, 5);
    g.setColour(theme.outline); theme.strokeBox(g, bounds.reduced(0.5), 5, 1);
    const rh = Popup.rowHeight();
    this.items.forEach((it, i) => {
      const row = new Rectangle(4, 4 + i * rh, this.getWidth() - 8, rh);
      if (i === this.selected) { g.setColour(theme.selection.withAlpha(0.35)); theme.fillBox(g, row.toFloat(), 3); }
      g.setColour(colourFor(it)); g.setFont(theme.mono(13));
      g.drawText(it.name, row.withTrimmedLeft(6), Justification.centredLeft);
      g.setColour(theme.textFaint); g.setFont(theme.font(11));
      g.drawText(groupFor(it), row.withTrimmedRight(6), Justification.centredRight);
    });
    const top = this.listHeight();
    if (top > 0) { g.setColour(theme.outline); g.drawHorizontalLine(top, 6, this.getWidth() - 6); }
    const pad = Popup.pad();
    this.layout.draw(g, new Rectangle(pad, top + pad, this.getWidth() - 2 * pad, this.layout.getHeight()));
  }

  mouseDown(e) {
    const i = Math.trunc((e.y - 4) / Popup.rowHeight());
    if (e.y >= 4 && i >= 0 && i < this.items.length) this.onChoose?.(i);
  }

  makeDetail(width) {
    const code = theme.mono(13), small = theme.font(12);
    const runs = [];
    const add = (text, font, colour) => runs.push({ text, font, colour });

    // name(input, input) with the input being typed marked.
    const signature = (f, active) => {
      add(f.name, code, theme.forCategory(f.category));
      add('(', code, theme.textDim);
      f.args.forEach((a, i) => {
        if (i > 0) add(', ', code, theme.textDim);
        add(a.name, code, i === active ? theme.accentBlue : theme.text);
      });
      add(')\n', code, theme.textDim);
    };

    if (this.items.length) {
      const it = this.items[Math.min(Math.max(this.selected, 0), this.items.length - 1)];
      const f = it.kind === CompletionKind.Function ? Library.instance().function(it.name) : null;
      if (f) signature(f, -1); else add(it.name + '\n', code, colourFor(it));
      add(it.description, small, theme.textDim);
    }

    const fn = this.call.function;
    if (fn) {
      if (this.items.length) add('\n\n', small, theme.textDim);
      signature(fn, this.call.argIndex);
      if (!this.items.length) add(fn.description + '\n', small, theme.textDim);
      if (this.call.argIndex >= 0 && this.call.argIndex < fn.args.length) {
        const a = fn.args[this.call.argIndex];
        add(a.name, theme.mono(12), theme.accentBlue);
        add(': ' + a.description + '  (default ' + a.defaultExpr + ')', small, theme.textDim);
      }
    }
    return TextLayout.create(runs, Math.max(100, width), Justification.topLeft, 2);
  }
}

/**
    IDE-style autocomplete for a formula text box. While you type it lists the functions, variables and
    parameters the word could become; inside a function's parentheses it shows the inputs the function expects,
    with the current one marked, and a short description.
    Up/Down choose, Tab or Enter accept, Esc closes. Accepting a function adds its parentheses.
*/
export class FormulaAutocomplete {
  constructor(editor, proc) {
    this.editor = editor;
    this.proc = proc;
    this.popup = new Popup();
    this.list = { word: { valid: false, start: 0, end: 0, prefix: '' }, items: [] };
    this.dismissed = false; // Esc was pressed: stay closed until the text changes again
    this.completesLoneWord = true;
    this.disposed = false;
    this.popup.onChoose = (i) => this.accept(i);
    editor.addListener(this);
    editor.addKeyListener(this);
  }

  dispose() {
    this.disposed = true;
    this.editor.removeListener(this);
    this.editor.removeKeyListener(this);
    this.popup.parent?.removeChildComponent(this.popup);
  }

  isShowing() { return this.popup.isVisible(); }
  /** Off: when the whole text is a single word, offer no completions for it (the caller lists those itself). */
  setCompletesLoneWord(b) { this.completesLoneWord = b; }
  hide() { this.popup.setVisible(false); this.list = { word: { valid: false, start: 0, end: 0, prefix: '' }, items: [] }; }

  textEditorTextChanged() { this.dismissed = false; this.update(); }
  textEditorFocusLost() { this.hide(); }
  textEditorCaretMoved() { this.update(); } // a key or click has moved the caret

  keyPressed(key) {
    const text = this.editor.getText();
    const caret = this.editor.getCaretPosition();
    const sel = this.editor.getHighlightedRegion();
    if (key.getTextCharacter() === ')' && sel.start === sel.end && shouldStepOverClosingParen(text, caret)) {
      this.editor.setCaretPosition(caret + 1);
      callAsync(() => this.update());
      return true;
    }
    if (this.popup.isVisible()) {
      const count = this.popup.items.length;
      if (key.matches(KeyPress.escapeKey)) { this.dismissed = true; this.hide(); return true; }
      if (count > 0) {
        if (key.matches(KeyPress.downKey) || key.matches(KeyPress.upKey)) {
          this.popup.selected = Math.min(count - 1, Math.max(0, this.popup.selected + (key.matches(KeyPress.downKey) ? 1 : -1)));
          this.place();
          return true;
        }
        if (key.matches(KeyPress.tabKey) || key.matches(KeyPress.returnKey)) { this.accept(this.popup.selected); return true; }
      }
    }
    return false;
  }

  update() {
    const ed = this.editor;
    const sel = ed.getHighlightedRegion();
    if (this.disposed || this.dismissed || !ed.isShowing() || !ed.hasKeyboardFocus(true) || sel.start !== sel.end) { this.hide(); return; }
    const text = ed.getText();
    const caret = ed.getCaretPosition();
    const parameters = this.proc.document().state.slots.filter((s) => s.inUse()).map((s) => s.name);
    const library = Library.instance();
    const newList = completionsAtCaret(text, caret, parameters, library);
    if (!this.completesLoneWord && isValidIdentifier(text.trim())) newList.items = [];
    const call = callAtCaret(text, caret, library);
    if (!newList.items.length && !call.function) { this.hide(); return; }
    const same = this.list.items.length === newList.items.length && this.list.items.every((x, i) => x.name === newList.items[i].name);
    this.list = newList;
    this.popup.items = newList.items;
    this.popup.call = call;
    this.popup.selected = same ? Math.max(0, Math.min(this.popup.selected, newList.items.length - 1)) : 0;
    this.place();
  }

  place() {
    const ed = this.editor;
    const host = ed.getTopLevelComponent();
    if (this.popup.parent !== host) host.addChildComponent(this.popup);

    // Under the word being typed, or the function name when only the call's inputs are shown.
    const text = ed.getText();
    const anchor = this.list.items.length ? this.list.word.start : callAtCaret(text, ed.getCaretPosition(), Library.instance()).nameStart;
    const anchorBox = ed.getTextBounds({ start: anchor, end: anchor + 1 });

    const width = Math.min(theme.scaledInt(420), host.getWidth() - 8);
    const height = this.popup.fit(width);
    const below = host.getLocalPoint(ed, new Point(anchorBox.x, ed.getHeight() + 2));
    const x = Math.min(Math.max(4, below.x), Math.max(4, host.getWidth() - width - 4));
    let y = below.y;
    if (y + height > host.getHeight() - 4) y = host.getLocalPoint(ed, new Point(0, 0)).y - height - 2;
    this.popup.setBounds(x, Math.max(4, y), width, height);
    this.popup.setVisible(true);
    this.popup.toFront();
    this.popup.repaint();
  }

  accept(index) {
    this.update(); // typing may have outrun the last update
    if (index < 0 || index >= this.list.items.length || !this.list.word.valid) return;
    const ed = this.editor;
    const text = ed.getText();
    const word = this.list.word;
    const result = applyCompletion(text, word, this.list.items[index]);
    const tail = text.length - word.end;
    const replacement = result.text.slice(word.start, result.text.length - tail);

    // Typed in, so that undo and the text box's own notifications see it as an edit.
    ed.setHighlightedRegion(word.start, word.end);
    ed.insertTextAtCaret(replacement);
    ed.setCaretPosition(result.caret);
    this.update(); // the edit's own notification came before the caret was placed
  }
}
