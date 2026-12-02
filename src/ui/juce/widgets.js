// JUCE widgets on the canvas: LookAndFeel_V4 defaults, Button/TextButton/ToggleButton, Label, Slider, ComboBox,
// TextEditor (a DOM <input> while editing), PopupMenu, ScrollBar/Viewport, TooltipWindow, CallOutBox,
// MidiKeyboardComponent and ColourSelector.
import { Component, MouseCursor, KeyPress, ModifierKeys, getDesktop, callAsync } from './component.js';
import { Rectangle, Point } from './geometry.js';
import { Colour, Colours, ColourGradient } from './colour.js';
import { Path, PathStrokeType, Font, Justification, AffineTransform, wrapLines } from './graphics.js';
import { NormalisableRange } from '../../engine/juce.js';

export const ColourIds = {
  TextButton: { buttonColourId: 'tb.button', buttonOnColourId: 'tb.buttonOn', textColourOffId: 'tb.textOff', textColourOnId: 'tb.textOn' },
  ToggleButton: { textColourId: 'toggle.text', tickColourId: 'toggle.tick', tickDisabledColourId: 'toggle.tickDisabled' },
  Label: { backgroundColourId: 'label.bg', textColourId: 'label.text', outlineColourId: 'label.outline', backgroundWhenEditingColourId: 'label.bgEdit', textWhenEditingColourId: 'label.textEdit', outlineWhenEditingColourId: 'label.outlineEdit' },
  Slider: { backgroundColourId: 'slider.bg', thumbColourId: 'slider.thumb', trackColourId: 'slider.track', rotarySliderFillColourId: 'slider.rotaryFill', rotarySliderOutlineColourId: 'slider.rotaryOutline', textBoxTextColourId: 'slider.tbText', textBoxBackgroundColourId: 'slider.tbBg', textBoxHighlightColourId: 'slider.tbHighlight', textBoxOutlineColourId: 'slider.tbOutline' },
  ComboBox: { backgroundColourId: 'combo.bg', textColourId: 'combo.text', outlineColourId: 'combo.outline', buttonColourId: 'combo.button', arrowColourId: 'combo.arrow', focusedOutlineColourId: 'combo.focused' },
  TextEditor: { backgroundColourId: 'te.bg', textColourId: 'te.text', highlightColourId: 'te.highlight', highlightedTextColourId: 'te.highlightedText', outlineColourId: 'te.outline', focusedOutlineColourId: 'te.focused', shadowColourId: 'te.shadow' },
  CaretComponent: { caretColourId: 'caret' },
  PopupMenu: { backgroundColourId: 'pm.bg', textColourId: 'pm.text', headerTextColourId: 'pm.header', highlightedBackgroundColourId: 'pm.hiBg', highlightedTextColourId: 'pm.hiText' },
  TooltipWindow: { backgroundColourId: 'tt.bg', textColourId: 'tt.text', outlineColourId: 'tt.outline' },
  ScrollBar: { backgroundColourId: 'sb.bg', thumbColourId: 'sb.thumb', trackColourId: 'sb.track' },
  ListBox: { backgroundColourId: 'lb.bg', outlineColourId: 'lb.outline', textColourId: 'lb.text' },
  MidiKeyboardComponent: { whiteNoteColourId: 'kb.white', blackNoteColourId: 'kb.black', keySeparatorLineColourId: 'kb.line', mouseOverKeyOverlayColourId: 'kb.over', keyDownOverlayColourId: 'kb.down', textLabelColourId: 'kb.text', shadowColourId: 'kb.shadow' },
  ResizableWindow: { backgroundColourId: 'rw.bg' },
};

Component.prototype.setColour = function (id, c) { if (!this.colours) this.colours = new Map(); this.colours.set(id, c); this.repaint(); };
Component.prototype.removeColour = function (id) { if (this.colours) this.colours.delete(id); };
Component.prototype.isColourSpecified = function (id) { return !!(this.colours && this.colours.has(id)); };
Component.prototype.findColour = function (id, inheritFromParent = false) {
  if (this.colours && this.colours.has(id)) return this.colours.get(id);
  if (inheritFromParent && this.parent) return this.parent.findColour(id, true);
  const lf = this.getLookAndFeel();
  return lf ? lf.findColour(id) : Colours.black;
};
Component.prototype.getProperties = function () { return this.properties; };

/** juce::LookAndFeel_V4 (the parts this app uses). */
export class LookAndFeelV4 {
  constructor() {
    this.colours = new Map();
    const C = (v) => new Colour(v);
    const set = (o) => { for (const [k, v] of Object.entries(o)) this.colours.set(k, C(v)); };
    set({
      'tb.button': 0xff414141, 'tb.buttonOn': 0xff42a2c8, 'tb.textOff': 0xffffffff, 'tb.textOn': 0xffffffff,
      'toggle.text': 0xffffffff, 'toggle.tick': 0xffffffff, 'toggle.tickDisabled': 0x80ffffff,
      'label.bg': 0x00000000, 'label.text': 0xffffffff, 'label.outline': 0x00000000, 'label.bgEdit': 0xff263238, 'label.textEdit': 0xffffffff, 'label.outlineEdit': 0xff42a2c8,
      'slider.bg': 0xff263238, 'slider.thumb': 0xff42a2c8, 'slider.track': 0xff181f22, 'slider.rotaryFill': 0xff42a2c8, 'slider.rotaryOutline': 0xff181f22,
      'slider.tbText': 0xffffffff, 'slider.tbBg': 0x00000000, 'slider.tbHighlight': 0x6642a2c8, 'slider.tbOutline': 0xff181f22,
      'combo.bg': 0xff263238, 'combo.text': 0xffffffff, 'combo.outline': 0xff181f22, 'combo.button': 0xff263238, 'combo.arrow': 0xffffffff, 'combo.focused': 0xff42a2c8,
      'te.bg': 0xff263238, 'te.text': 0xffffffff, 'te.highlight': 0x6642a2c8, 'te.highlightedText': 0xffffffff, 'te.outline': 0xff181f22, 'te.focused': 0xff42a2c8, 'te.shadow': 0x38000000,
      caret: 0xffffffff,
      'pm.bg': 0xff263238, 'pm.text': 0xffffffff, 'pm.header': 0xffffffff, 'pm.hiBg': 0xff42a2c8, 'pm.hiText': 0xffffffff,
      'tt.bg': 0xff323e44, 'tt.text': 0xffffffff, 'tt.outline': 0xff181f22,
      'sb.bg': 0x00000000, 'sb.thumb': 0xff42a2c8, 'sb.track': 0x00000000,
      'lb.bg': 0xff263238, 'lb.outline': 0xff181f22, 'lb.text': 0xffffffff,
      'kb.white': 0xffffffff, 'kb.black': 0xff000000, 'kb.line': 0x66000000, 'kb.over': 0x80ffff00, 'kb.down': 0xffb6b600, 'kb.text': 0xff000000, 'kb.shadow': 0x4c000000,
      'rw.bg': 0xff323e44,
    });
  }
  setColour(id, c) { this.colours.set(id, c); }
  findColour(id) { return this.colours.get(id) || Colours.black; }
  defaultFont(height) { return Font.withHeightFor(Font.defaultSans, height); }

  getTextButtonFont(button, buttonHeight) { return this.defaultFont(Math.min(16, buttonHeight * 0.6)); }
  getLabelFont(l) { return l.getFont(); }
  getPopupMenuFont() { return this.defaultFont(17); }
  getComboBoxFont(box) { return this.defaultFont(Math.min(16, box.getHeight() * 0.85)); }

  drawButtonBackground(g, button, bg, over, down) {
    const r = button.getLocalBounds().toFloat().reduced(0.5);
    let c = bg.withMultipliedSaturation(button.hasKeyboardFocus(true) ? 1.3 : 0.9).withMultipliedAlpha(button.isEnabled() ? 1 : 0.5);
    if (down || over) c = c.contrasting(down ? 0.2 : 0.05);
    g.setColour(c); g.fillRoundedRectangle(r, 6);
    g.setColour(button.findColour(ColourIds.ComboBox.outlineColourId)); g.drawRoundedRectangle(r, 6, 1);
  }

  drawButtonText(g, button, over, down) {
    const font = this.getTextButtonFont(button, button.getHeight());
    g.setFont(font);
    g.setColour(button.findColour(button.getToggleState() ? ColourIds.TextButton.textColourOnId : ColourIds.TextButton.textColourOffId)
      .withMultipliedAlpha(button.isEnabled() ? 1 : 0.5));
    const yIndent = Math.min(4, Math.round(button.getHeight() * 0.3));
    const cornerSize = Math.trunc(Math.min(button.getHeight(), button.getWidth()) / 2);
    const fontHeight = Math.round(font.getHeight() * 0.6);
    const leftIndent = Math.min(fontHeight, 2 + Math.trunc(cornerSize / (button.isConnectedOnLeft() ? 4 : 2)));
    const rightIndent = Math.min(fontHeight, 2 + Math.trunc(cornerSize / (button.isConnectedOnRight() ? 4 : 2)));
    const textWidth = button.getWidth() - leftIndent - rightIndent;
    if (textWidth > 0) g.drawFittedText(button.getButtonText(), leftIndent, yIndent, textWidth, button.getHeight() - yIndent * 2, Justification.centred, 2);
  }

  drawTickBox(g, comp, x, y, w, h, ticked, enabled, over, down) {
    const box = new Rectangle(x, y, w, h).reduced(1);
    g.setColour(comp.findColour(ColourIds.ToggleButton.tickDisabledColourId)); g.drawRoundedRectangle(box, 4, 1);
    if (ticked) {
      g.setColour(comp.findColour(enabled ? ColourIds.ToggleButton.tickColourId : ColourIds.ToggleButton.tickDisabledColourId));
      const t = new Path(); const b = box.reduced(box.w / 5);
      t.startNewSubPath(b.x, b.getCentreY()); t.lineTo(b.x + b.w * 0.4, b.getBottom()); t.lineTo(b.getRight(), b.y);
      g.strokePath(t, new PathStrokeType(2));
    }
  }

  drawToggleButton(g, button, over, down) {
    const fontSize = Math.min(15, button.getHeight() * 0.75);
    const tickWidth = fontSize * 1.1;
    this.drawTickBox(g, button, 4, (button.getHeight() - tickWidth) * 0.5, tickWidth, tickWidth, button.getToggleState(), button.isEnabled(), over, down);
    g.setColour(button.findColour(ColourIds.ToggleButton.textColourId));
    g.setFont(this.defaultFont(fontSize));
    g.drawFittedText(button.getButtonText(), button.getLocalBounds().withTrimmedLeft(Math.round(tickWidth) + 10).withTrimmedRight(2), Justification.centredLeft, 10);
  }

  drawLabel(g, label) {
    g.setColour(label.findColour(ColourIds.Label.backgroundColourId));
    g.fillRect(label.getLocalBounds());
    if (!label.isBeingEdited()) {
      const alpha = label.isEnabled() ? 1 : 0.5;
      const font = this.getLabelFont(label);
      g.setColour(label.findColour(ColourIds.Label.textColourId).withMultipliedAlpha(alpha));
      g.setFont(font);
      const b = label.border;
      const area = new Rectangle(b.left, b.top, label.getWidth() - b.left - b.right, label.getHeight() - b.top - b.bottom);
      g.drawFittedText(label.getText(), area, label.getJustificationType(), Math.max(1, Math.trunc(area.h / font.getHeight())), label.getMinimumHorizontalScale() || 0.7);
      g.setColour(label.findColour(ColourIds.Label.outlineColourId).withMultipliedAlpha(alpha));
    } else if (label.isEnabled()) g.setColour(label.findColour(ColourIds.Label.outlineColourId));
    g.drawRect(label.getLocalBounds());
  }

  getSliderThumbRadius(slider) { return Math.min(12, slider.isHorizontal() ? slider.getHeight() * 0.5 : slider.getWidth() * 0.5); }

  getSliderLayout(slider) {
    const pos = slider.textBoxPos;
    const bounds = slider.getLocalBounds();
    const layout = { sliderBounds: bounds.clone(), textBoxBounds: new Rectangle() };
    if (pos !== Slider.NoTextBox) {
      const tw = Math.min(bounds.w, slider.textBoxWidth), th = Math.min(bounds.h, slider.textBoxHeight);
      if (pos === Slider.TextBoxBelow) {
        layout.textBoxBounds = new Rectangle(Math.trunc((bounds.w - tw) / 2), bounds.h - th, tw, th);
        layout.sliderBounds = bounds.withTrimmedBottom(th);
      } else if (pos === Slider.TextBoxAbove) {
        layout.textBoxBounds = new Rectangle(Math.trunc((bounds.w - tw) / 2), 0, tw, th);
        layout.sliderBounds = bounds.withTrimmedTop(th);
      } else if (pos === Slider.TextBoxLeft) {
        layout.textBoxBounds = new Rectangle(0, Math.trunc((bounds.h - th) / 2), tw, th);
        layout.sliderBounds = bounds.withTrimmedLeft(tw);
      } else {
        layout.textBoxBounds = new Rectangle(bounds.w - tw, Math.trunc((bounds.h - th) / 2), tw, th);
        layout.sliderBounds = bounds.withTrimmedRight(tw);
      }
    }
    if (slider.isLinear()) {
      const indent = this.getSliderThumbRadius(slider);
      layout.sliderBounds = slider.isHorizontal() ? layout.sliderBounds.reduced(indent, 0) : layout.sliderBounds.reduced(0, indent);
    }
    return layout;
  }

  drawRotarySlider(g, x, y, width, height, sliderPos, startAngle, endAngle, slider) {
    const outline = slider.findColour(ColourIds.Slider.rotarySliderOutlineColourId);
    const fill = slider.findColour(ColourIds.Slider.rotarySliderFillColourId);
    const bounds = new Rectangle(x, y, width, height).reduced(10);
    const radius = Math.min(bounds.w, bounds.h) / 2;
    const toAngle = startAngle + sliderPos * (endAngle - startAngle);
    const lineW = Math.min(8, radius * 0.5);
    const arcRadius = radius - lineW * 0.5;
    const c = bounds.getCentre();
    const bg = new Path(); bg.addCentredArc(c.x, c.y, arcRadius, arcRadius, 0, startAngle, endAngle, true);
    g.setColour(outline); g.strokePath(bg, new PathStrokeType(lineW, PathStrokeType.curved, PathStrokeType.rounded));
    if (slider.isEnabled()) {
      const v = new Path(); v.addCentredArc(c.x, c.y, arcRadius, arcRadius, 0, startAngle, toAngle, true);
      g.setColour(fill); g.strokePath(v, new PathStrokeType(lineW, PathStrokeType.curved, PathStrokeType.rounded));
    }
  }

  drawLinearSlider(g, x, y, width, height, sliderPos, minPos, maxPos, style, slider) {
    const trackWidth = Math.min(6, slider.isHorizontal() ? height * 0.25 : width * 0.25);
    const sy = y + height * 0.5;
    g.setColour(slider.findColour(ColourIds.Slider.backgroundColourId));
    g.drawLine(x, sy, x + width, sy, trackWidth);
    g.setColour(slider.findColour(ColourIds.Slider.trackColourId));
    g.drawLine(x, sy, sliderPos, sy, trackWidth);
    g.setColour(slider.findColour(ColourIds.Slider.thumbColourId));
    const t = this.getSliderThumbRadius(slider);
    g.fillEllipse(new Rectangle(t, t).withCentre(new Point(sliderPos, sy)));
  }

  createSliderTextBox(slider) {
    const l = new Label();
    l.setJustificationType(Justification.centred);
    l.setKeyboardType = () => {};
    l.setColour(ColourIds.Label.textColourId, slider.findColour(ColourIds.Slider.textBoxTextColourId));
    l.setColour(ColourIds.Label.backgroundColourId, slider.findColour(ColourIds.Slider.textBoxBackgroundColourId));
    l.setColour(ColourIds.Label.outlineColourId, slider.findColour(ColourIds.Slider.textBoxOutlineColourId));
    l.setFont(this.defaultFont(Math.min(15, slider.textBoxHeight * 0.9)));
    return l;
  }

  drawComboBox(g, width, height, isDown, bx, by, bw, bh, box) {
    const r = new Rectangle(0, 0, width, height);
    g.setColour(box.findColour(ColourIds.ComboBox.backgroundColourId)); g.fillRoundedRectangle(r.toFloat(), 3);
    g.setColour(box.findColour(ColourIds.ComboBox.outlineColourId)); g.drawRoundedRectangle(r.toFloat().reduced(0.5), 3, 1);
  }
  positionComboBoxText(box, label) {
    label.setBounds(1, 1, box.getWidth() - 30, box.getHeight() - 2);
    label.setFont(this.getComboBoxFont(box));
  }

  fillTextEditorBackground(g, w, h, editor) { g.setColour(editor.findColour(ColourIds.TextEditor.backgroundColourId)); g.fillRect(0, 0, w, h); }
  drawTextEditorOutline(g, w, h, editor) {
    if (!editor.isEnabled()) return;
    if (editor.hasKeyboardFocus(true) && !editor.isReadOnly()) { g.setColour(editor.findColour(ColourIds.TextEditor.focusedOutlineColourId)); g.drawRect(0, 0, w, h, 2); }
    else { g.setColour(editor.findColour(ColourIds.TextEditor.outlineColourId)); g.drawRect(0, 0, w, h); }
  }

  getPopupMenuBorderSize() { return 2; }
  drawPopupMenuBackground(g, w, h) { g.fillAll(this.findColour(ColourIds.PopupMenu.backgroundColourId)); }
  getIdealPopupMenuItemSize(text, isSeparator, standardHeight) {
    if (isSeparator) return { w: 50, h: standardHeight > 0 ? Math.trunc(standardHeight / 10) : 10 };
    let font = this.getPopupMenuFont();
    if (standardHeight > 0 && font.getHeight() > standardHeight / 1.3) font = font.withHeight(standardHeight / 1.3);
    const h = standardHeight > 0 ? standardHeight : Math.round(font.getHeight() * 1.3);
    return { w: font.getStringWidth(text) + h * 2, h };
  }
  getTickShape() {
    const p = new Path();
    p.startNewSubPath(0.1, 0.55); p.lineTo(0.38, 0.85); p.lineTo(0.9, 0.15);
    return p;
  }
  drawPopupMenuItem(g, area, isSeparator, isActive, isHighlighted, isTicked, hasSubMenu, text, shortcut, textColour) {
    if (isSeparator) {
      const r = area.reduced(5, 0);
      r.removeFromTop(Math.round(r.h * 0.5 - 0.5));
      g.setColour(this.findColour(ColourIds.PopupMenu.textColourId).withAlpha(0.3));
      g.fillRect(r.removeFromTop(1));
      return;
    }
    const tc = textColour || this.findColour(ColourIds.PopupMenu.textColourId);
    const r = area.reduced(1);
    if (isHighlighted && isActive) {
      g.setColour(this.findColour(ColourIds.PopupMenu.highlightedBackgroundColourId)); g.fillRect(r);
      g.setColour(this.findColour(ColourIds.PopupMenu.highlightedTextColourId));
    } else g.setColour(tc.withMultipliedAlpha(isActive ? 1 : 0.5));
    r.reduce(Math.min(5, Math.trunc(area.w / 20)), 0);
    let font = this.getPopupMenuFont();
    const maxFontHeight = r.h / 1.3;
    if (font.getHeight() > maxFontHeight) font = font.withHeight(maxFontHeight);
    g.setFont(font);
    const iconArea = r.removeFromLeft(Math.round(maxFontHeight)).toFloat();
    if (isTicked) {
      const box = iconArea.reduced(iconArea.w / 5, 0);
      const s = Math.min(box.w, box.h);
      const sq = box.withSizeKeepingCentre(s, s);
      const tick = this.getTickShape();
      g.strokePath(tick, new PathStrokeType(2 / s), AffineTransform.scale(s, s).translated(sq.x, sq.y));
    }
    if (hasSubMenu) {
      const arrowH = 0.6 * this.getPopupMenuFont().getAscent();
      const x = r.removeFromRight(Math.trunc(arrowH)).x, halfH = r.getCentreY();
      const p = new Path(); p.startNewSubPath(x, halfH - arrowH * 0.5); p.lineTo(x + arrowH * 0.6, halfH); p.lineTo(x, halfH + arrowH * 0.5);
      g.strokePath(p, new PathStrokeType(2));
    }
    r.removeFromRight(3);
    g.drawFittedText(text, r, Justification.centredLeft, 1);
    if (shortcut) {
      g.setFont(font.withHeight(font.getHeight() * 0.75).withHorizontalScale(0.95));
      g.drawText(shortcut, r, Justification.centredRight, true);
    }
  }
  drawPopupMenuSectionHeader(g, area, name) {
    g.setFont(this.getPopupMenuFont().boldened());
    g.setColour(this.findColour(ColourIds.PopupMenu.headerTextColourId));
    g.drawFittedText(name, area.x + 12, area.y, area.w - 16, Math.trunc(area.h * 0.8), Justification.bottomLeft, 1);
  }

  drawScrollbar(g, bar, x, y, w, h, vertical, thumbStart, thumbSize, over, down) {
    const thumb = vertical ? new Rectangle(x, thumbStart, w, thumbSize) : new Rectangle(thumbStart, y, thumbSize, h);
    const c = bar.findColour(ColourIds.ScrollBar.thumbColourId);
    g.setColour(over ? c.brighter(0.25) : c);
    g.fillRoundedRectangle(thumb.reduced(1), 4);
  }

  getTooltipBounds(tipText, screenPos, parentArea) {
    const f = this.defaultFont(13);
    const w = Math.min(400, f.getStringWidth(tipText) + 14), h = Math.round(f.getHeight() * 1.4 * Math.max(1, wrapLines(f, tipText, 400, 20).length));
    return new Rectangle(screenPos.x > parentArea.getCentreX() ? screenPos.x - (w + 12) : screenPos.x + 24,
      screenPos.y > parentArea.getCentreY() ? screenPos.y - (h + 6) : screenPos.y + 6, w, h).constrainedWithin(parentArea);
  }
  drawTooltip(g, text, w, h) {
    g.fillAll(this.findColour(ColourIds.TooltipWindow.backgroundColourId));
    g.setColour(this.findColour(ColourIds.TooltipWindow.textColourId));
    g.setFont(this.defaultFont(13));
    g.drawFittedText(text, new Rectangle(0, 0, w, h).reduced(4), Justification.centred, 10);
  }

  drawCallOutBoxBackground(g, box, path) {
    g.setColour(Colours.black.withAlpha(0.4)); g.fillPath(path, AffineTransform.translation(0, 2));
    g.setColour(this.findColour(ColourIds.PopupMenu.backgroundColourId)); g.fillPath(path);
    g.setColour(this.findColour(ColourIds.TextEditor.outlineColourId)); g.strokePath(path, new PathStrokeType(1));
  }
}

// ---- Buttons ---------------------------------------------------------------------------
export class Button extends Component {
  constructor(text = '') {
    super(text);
    this.buttonText = text;
    this.toggleState = false;
    this.clickingToggles = false;
    this.radioGroupId = 0;
    this.onClick = null;
    this.onStateChange = null;
    this.downState = false;
    this.wantsFocus = false;
    this.connectedEdges = 0;
    this.triggerOnMouseDown = false;
  }
  setButtonText(t) { if (t !== this.buttonText) { this.buttonText = t; this.repaint(); } }
  getButtonText() { return this.buttonText; }
  setToggleState(on, notification = false) {
    if (on === this.toggleState) return;
    this.toggleState = on;
    if (on && this.radioGroupId && this.parent)
      for (const c of this.parent.children) if (c !== this && c instanceof Button && c.radioGroupId === this.radioGroupId) c.setToggleState(false, notification);
    this.repaint();
    if (notification) { this.clicked?.(); this.onStateChange?.(); }
  }
  getToggleState() { return this.toggleState; }
  setClickingTogglesState(b) { this.clickingToggles = b; }
  setRadioGroupId(id) { this.radioGroupId = id; }
  setTriggeredOnMouseDown(b) { this.triggerOnMouseDown = b; }
  setConnectedEdges(e) { this.connectedEdges = e; this.repaint(); }
  isConnectedOnLeft() { return (this.connectedEdges & 1) !== 0; }
  isConnectedOnRight() { return (this.connectedEdges & 2) !== 0; }
  isDown() { return this.downState; }
  isOver() { return this.isMouseOver(true); }
  triggerClick() { this.internalClick(ModifierKeys.current); }
  internalClick(mods) {
    if (this.clickingToggles) this.setToggleState(this.radioGroupId ? true : !this.toggleState, false);
    this.clicked?.(mods);
    this.onClick?.(mods);
    this.onStateChange?.();
  }
  mouseEnter() { this.repaint(); }
  mouseExit() { this.repaint(); }
  mouseDown(e) {
    if (e.mods.isPopupMenu() && !this.allowsRightClick) return;
    this.downState = true; this.repaint();
    if (this.triggerOnMouseDown) this.internalClick(e.mods);
  }
  mouseDrag(e) { const d = this.getLocalBounds().contains(e.x, e.y); if (d !== this.downState) { this.downState = d; this.repaint(); } }
  mouseUp(e) {
    const was = this.downState;
    this.downState = false; this.repaint();
    if (was && !this.triggerOnMouseDown && this.getLocalBounds().contains(e.x, e.y) && this.isEnabled()) this.internalClick(e.mods);
  }
  paint(g) { this.paintButton(g, this.isMouseOver(true), this.downState); }
  paintButton(g, over, down) {}
}

export class TextButton extends Button {
  paintButton(g, over, down) {
    const lf = this.getLookAndFeel();
    lf.drawButtonBackground(g, this, this.findColour(this.getToggleState() ? ColourIds.TextButton.buttonOnColourId : ColourIds.TextButton.buttonColourId), over, down);
    lf.drawButtonText(g, this, over, down);
  }
  changeWidthToFitText(h = this.getHeight()) {
    const f = this.getLookAndFeel().getTextButtonFont(this, h);
    this.setSize(f.getStringWidth(this.buttonText) + h, h);
  }
  getBestWidthForHeight(h) { return this.getLookAndFeel().getTextButtonFont(this, h).getStringWidth(this.buttonText) + h; }
}

export class ToggleButton extends Button {
  constructor(text = '') { super(text); this.clickingToggles = true; }
  paintButton(g, over, down) { this.getLookAndFeel().drawToggleButton(g, this, over, down); }
}

// ---- Label ---------------------------------------------------------------------------------
export class Label extends Component {
  constructor(name = '', text = '') {
    super(name);
    this.text = text;
    this.font = Font.withHeightFor(Font.defaultSans, 15);
    this.justification = Justification.centredLeft;
    this.border = { top: 1, left: 5, bottom: 1, right: 5 };
    this.minimumHorizontalScale = 0;
    this.editSingleClick = false; this.editDoubleClick = false;
    this.editor = null;
    this.onTextChange = null; this.onEditorShow = null; this.onEditorHide = null;
  }
  setText(t) { t = String(t ?? ''); if (t !== this.text) { this.text = t; this.repaint(); } }
  getText() { return this.text; }
  setFont(f) { this.font = f; this.repaint(); }
  getFont() { return this.font; }
  setJustificationType(j) { this.justification = j; this.repaint(); }
  getJustificationType() { return this.justification; }
  setBorderSize(t, l, b, r) { this.border = { top: t, left: l, bottom: b, right: r }; this.repaint(); }
  setMinimumHorizontalScale(s) { this.minimumHorizontalScale = s; }
  getMinimumHorizontalScale() { return this.minimumHorizontalScale; }
  setEditable(single, double = false) { this.editSingleClick = single; this.editDoubleClick = double; this.cursor = single ? MouseCursor.IBeamCursor : MouseCursor.NormalCursor; }
  isBeingEdited() { return !!this.editor; }
  paint(g) { this.getLookAndFeel().drawLabel(g, this); }
  mouseUp(e) { if (this.editSingleClick && !e.mouseWasDraggedSinceMouseDown() && this.isEnabled()) this.showEditor(); }
  mouseDoubleClick() { if (this.editDoubleClick && this.isEnabled()) this.showEditor(); }
  showEditor() {
    if (this.editor) return;
    const ed = new TextEditor();
    this.editor = ed;
    ed.setFont(this.font);
    ed.setJustification(this.justification);
    ed.setColour(ColourIds.TextEditor.backgroundColourId, this.findColour(ColourIds.Label.backgroundWhenEditingColourId));
    ed.setColour(ColourIds.TextEditor.textColourId, this.findColour(ColourIds.Label.textWhenEditingColourId));
    ed.setColour(ColourIds.TextEditor.outlineColourId, this.findColour(ColourIds.Label.outlineWhenEditingColourId));
    ed.setColour(ColourIds.TextEditor.focusedOutlineColourId, this.findColour(ColourIds.Label.outlineWhenEditingColourId));
    ed.setText(this.text);
    ed.setBounds(this.getLocalBounds());
    this.addAndMakeVisible(ed);
    let done = false;
    const finish = (keep) => {
      if (done) return; done = true;
      const t = ed.getText();
      this.editor = null;
      this.removeChildComponent(ed);
      ed.dispose();
      this.onEditorHide?.();
      if (keep && t !== this.text) { this.text = t; this.repaint(); this.textWasEdited?.(); this.onTextChange?.(); }
      this.repaint();
    };
    ed.onReturnKey = () => finish(true);
    ed.onEscapeKey = () => finish(false);
    ed.onFocusLost = () => finish(true);
    this.onEditorShow?.();
    ed.startEditing(true);
  }
  hideEditor(discard) { if (this.editor) (discard ? this.editor.onEscapeKey : this.editor.onReturnKey)(); }
}

// ---- Slider --------------------------------------------------------------------------------
export class Slider extends Component {
  static LinearHorizontal = 0; static LinearVertical = 1; static LinearBar = 2; static Rotary = 3;
  static RotaryHorizontalDrag = 4; static RotaryVerticalDrag = 5; static RotaryHorizontalVerticalDrag = 6;
  static NoTextBox = 0; static TextBoxLeft = 1; static TextBoxRight = 2; static TextBoxAbove = 3; static TextBoxBelow = 4;

  constructor(style = Slider.LinearHorizontal, textBoxPos = Slider.NoTextBox) {
    super();
    this.style = style;
    this.textBoxPos = textBoxPos;
    this.textBoxWidth = 80; this.textBoxHeight = 20; this.textBoxReadOnly = false;
    this.range = new NormalisableRange(0, 10, 0);
    this.value = 0;
    this.doubleClickReturn = null;
    this.rotaryStart = Math.PI * 1.2; this.rotaryEnd = Math.PI * 2.8;
    this.pixelsForFullDrag = 250;
    this.onValueChange = null; this.onDragStart = null; this.onDragEnd = null;
    this.textFromValueFunction = null; this.valueFromTextFunction = null;
    this.textSuffix = ''; this.numDecimals = 7;
    this.valueBox = null;
    this.wantsFocus = false;
    this.scrollWheelEnabled = true;
    this.updateTextBox();
  }
  setSliderStyle(s) { this.style = s; this.resized(); this.repaint(); }
  getSliderStyle() { return this.style; }
  isRotary() { return this.style >= Slider.Rotary; }
  isLinear() { return !this.isRotary(); }
  isHorizontal() { return this.style === Slider.LinearHorizontal || this.style === Slider.LinearBar; }
  isVertical() { return this.style === Slider.LinearVertical; }
  setTextBoxStyle(pos, readOnly, w, h) { this.textBoxPos = pos; this.textBoxReadOnly = readOnly; this.textBoxWidth = w; this.textBoxHeight = h; this.updateTextBox(); this.resized(); }
  setRotaryParameters(start, end, stopAtEnd = true) { this.rotaryStart = start; this.rotaryEnd = end; this.repaint(); }
  setMouseDragSensitivity(px) { this.pixelsForFullDrag = Math.max(1, px); }
  setScrollWheelEnabled(b) { this.scrollWheelEnabled = b; }
  setRange(lo, hi, interval = 0) { this.range = new NormalisableRange(lo, hi, interval); this.setValue(this.value, false); this.updateText(); }
  setNormalisableRange(r) { this.range = r; this.updateText(); this.repaint(); }
  setSkewFactorFromMidPoint(mid) { this.range.setSkewForCentre(mid); }
  getMinimum() { return this.range.start; }
  getMaximum() { return this.range.end; }
  getValue() { return this.value; }
  setValue(v, notify = true) {
    v = this.range.snapToLegalValue(v);
    if (v === this.value) return;
    this.value = v;
    this.updateText();
    this.repaint();
    if (notify) { this.valueChanged?.(); this.onValueChange?.(); }
  }
  setDoubleClickReturnValue(enabled, v) { this.doubleClickReturn = enabled ? v : null; }
  setTextValueSuffix(s) { this.textSuffix = s; this.updateText(); }
  setNumDecimalPlacesToDisplay(n) { this.numDecimals = n; this.updateText(); }
  valueToProportionOfLength(v) { return this.range.convertTo0to1(v); }
  proportionOfLengthToValue(p) { return this.range.convertFrom0to1(p); }
  getPositionOfValue(v) {
    const r = this.sliderRect || this.getLookAndFeel().getSliderLayout(this).sliderBounds;
    const prop = this.valueToProportionOfLength(v);
    return this.isHorizontal() ? r.x + prop * r.w : r.getBottom() - prop * r.h;
  }
  getTextFromValue(v) {
    if (this.textFromValueFunction) return this.textFromValueFunction(v);
    let s = this.numDecimals < 7 ? v.toFixed(this.numDecimals) : String(Math.round(v * 1e7) / 1e7);
    return s + this.textSuffix;
  }
  getValueFromText(t) { if (this.valueFromTextFunction) return this.valueFromTextFunction(t); return parseFloat(t) || 0; }
  updateTextBox() {
    if (this.valueBox) { this.removeChildComponent(this.valueBox); this.valueBox = null; }
    if (this.textBoxPos === Slider.NoTextBox) return;
    this.pendingTextBox = true;
  }
  lookAndFeelChanged() {
    this.updateTextBox();
    this.resized();
    this.repaint();
  }
  ensureTextBox() {
    if (!this.pendingTextBox || !this.getLookAndFeel()) return;
    this.pendingTextBox = false;
    const lf = this.getLookAndFeel();
    const vb = lf.createSliderTextBox(this);
    this.valueBox = vb;
    vb.setEditable(!this.textBoxReadOnly && this.isEnabled());
    vb.textWasEdited = () => {
      const v = this.getValueFromText(vb.getText());
      this.onDragStart?.();
      this.setValue(Math.min(this.range.end, Math.max(this.range.start, v)));
      this.onDragEnd?.();
      this.updateText();
    };
    this.addAndMakeVisible(vb);
    this.updateText();
    this.resized();
  }
  parentHierarchyChanged() { this.ensureTextBox(); }
  updateText() { if (this.valueBox) this.valueBox.setText(this.getTextFromValue(this.value)); }
  setTooltip(t) { super.setTooltip(t); }
  resized() {
    this.ensureTextBox();
    const lf = this.getLookAndFeel();
    if (!lf) return;
    const layout = lf.getSliderLayout(this);
    this.sliderRect = layout.sliderBounds;
    if (this.valueBox) this.valueBox.setBounds(layout.textBoxBounds);
  }
  paint(g) {
    this.ensureTextBox();
    const lf = this.getLookAndFeel();
    const r = this.sliderRect || lf.getSliderLayout(this).sliderBounds;
    const prop = this.valueToProportionOfLength(this.value);
    if (this.isRotary()) lf.drawRotarySlider(g, r.x, r.y, r.w, r.h, prop, this.rotaryStart, this.rotaryEnd, this);
    else {
      const pos = this.isHorizontal() ? r.x + prop * r.w : r.getBottom() - prop * r.h;
      lf.drawLinearSlider(g, r.x, r.y, r.w, r.h, pos, 0, 0, this.style, this);
    }
  }
  mouseDown(e) {
    if (!this.isEnabled()) return;
    if (e.mods.isPopupMenu()) return;
    this.dragging = true;
    this.valueOnDown = this.value;
    this.onDragStart?.();
    this.startedDragging?.();
    if (this.isLinear()) this.dragTo(e);
  }
  dragTo(e) {
    const r = this.sliderRect || this.getLocalBounds();
    let p;
    if (this.style === Slider.RotaryHorizontalVerticalDrag) {
      const diff = (e.x - e.mouseDownX) + (e.mouseDownY - e.y);
      p = this.valueToProportionOfLength(this.valueOnDown) + diff / this.pixelsForFullDrag;
    } else if (this.style === Slider.RotaryVerticalDrag) {
      p = this.valueToProportionOfLength(this.valueOnDown) + (e.mouseDownY - e.y) / this.pixelsForFullDrag;
    } else if (this.style === Slider.RotaryHorizontalDrag) {
      p = this.valueToProportionOfLength(this.valueOnDown) + (e.x - e.mouseDownX) / this.pixelsForFullDrag;
    } else if (this.isRotary()) {
      const c = r.getCentre();
      let a = Math.atan2(e.x - c.x, c.y - e.y);
      while (a < this.rotaryStart) a += Math.PI * 2;
      p = (a - this.rotaryStart) / (this.rotaryEnd - this.rotaryStart);
    } else if (this.isHorizontal()) p = (e.x - r.x) / Math.max(1, r.w);
    else p = (r.getBottom() - e.y) / Math.max(1, r.h);
    this.setValue(this.proportionOfLengthToValue(Math.min(1, Math.max(0, p))));
  }
  mouseDrag(e) { if (this.dragging) this.dragTo(e); }
  mouseUp(e) { if (this.dragging) { this.dragging = false; this.onDragEnd?.(); this.stoppedDragging?.(); } }
  mouseDoubleClick(e) {
    if (this.doubleClickReturn !== null && this.isEnabled()) { this.onDragStart?.(); this.setValue(this.doubleClickReturn); this.onDragEnd?.(); }
  }
  mouseWheelMove(e, w) {
    if (!this.scrollWheelEnabled || !this.isEnabled()) { super.mouseWheelMove(e, w); return; }
    const d = Math.abs(w.deltaX) > Math.abs(w.deltaY) ? -w.deltaX : w.deltaY;
    if (d === 0) return;
    const p = this.valueToProportionOfLength(this.value) + d * 0.15 * (this.range.interval > 0 ? 1 : 1);
    let nv = this.proportionOfLengthToValue(Math.min(1, Math.max(0, p)));
    if (this.range.interval > 0 && nv === this.value) nv = this.value + Math.sign(d) * this.range.interval;
    this.onDragStart?.(); this.setValue(Math.min(this.range.end, Math.max(this.range.start, nv))); this.onDragEnd?.();
  }
}

/** Binds a slider to a host parameter (juce::SliderParameterAttachment). */
export class SliderAttachment {
  constructor(params, id, slider) {
    const def = params.getParameter(id);
    this.params = params; this.id = id; this.slider = slider;
    slider.setNormalisableRange(def.range);
    slider.textFromValueFunction = (v) => def.getText(v);
    slider.valueFromTextFunction = (t) => def.fromText(t);
    slider.setDoubleClickReturnValue(true, def.range.snapToLegalValue(def.defaultValue));
    slider.setValue(params.getRaw(id), false);
    slider.onValueChange = ((prev) => () => { if (!this.updating) params.set(id, slider.getValue()); prev?.(); })(slider.onValueChange);
    this.listener = (pid, v) => { if (pid === id) { this.updating = true; slider.setValue(v, false); this.updating = false; } };
    params.addListener(this.listener);
    slider.updateText();
  }
  detach() { this.params.removeListener(this.listener); }
}

export class ComboBoxAttachment {
  constructor(params, id, box) {
    box.setSelectedItemIndex(Math.round(params.getRaw(id)), false);
    box.onChange = ((prev) => () => { if (!this.updating) params.set(id, box.getSelectedItemIndex()); prev?.(); })(box.onChange);
    this.listener = (pid, v) => { if (pid === id) { this.updating = true; box.setSelectedItemIndex(Math.round(v), false); this.updating = false; } };
    params.addListener(this.listener);
  }
}

export class ButtonAttachment {
  constructor(params, id, button) {
    button.setToggleState(params.getRaw(id) > 0.5, false);
    button.onClick = ((prev) => () => { params.set(id, button.getToggleState() ? 1 : 0); prev?.(); })(button.onClick);
    this.listener = (pid, v) => { if (pid === id) button.setToggleState(v > 0.5, false); };
    params.addListener(this.listener);
  }
}

// ---- ComboBox ----------------------------------------------------------------------------
export class ComboBox extends Component {
  constructor(name = '') {
    super(name);
    this.items = []; // { id, text, enabled, isHeader, isSeparator }
    this.selectedId = 0;
    this.label = new Label();
    this.label.setInterceptsMouseClicks(false, false);
    this.addAndMakeVisible(this.label);
    this.textWhenNothingSelected = '';
    this.justification = Justification.centredLeft;
    this.onChange = null;
    this.wantsFocus = true;
    this.repaintsOnMouseActivity = true;
  }
  addItem(text, id) { this.items.push({ id, text, enabled: true }); }
  addItemList(list, firstId) { list.forEach((t, i) => this.addItem(t, firstId + i)); }
  addSeparator() { this.items.push({ isSeparator: true }); }
  addSectionHeading(t) { this.items.push({ isHeader: true, text: t }); }
  setItemEnabled(id, en) { const it = this.items.find((i) => i.id === id); if (it) it.enabled = en; }
  clear(notify = false) { this.items = []; this.setSelectedId(0, notify); }
  realItems() { return this.items.filter((i) => !i.isSeparator && !i.isHeader); }
  getNumItems() { return this.realItems().length; }
  getItemText(index) { const it = this.realItems()[index]; return it ? it.text : ''; }
  getItemId(index) { const it = this.realItems()[index]; return it ? it.id : 0; }
  getSelectedId() { return this.selectedId; }
  getSelectedItemIndex() { return this.realItems().findIndex((i) => i.id === this.selectedId); }
  setSelectedItemIndex(i, notify = true) { const it = this.realItems()[i]; this.setSelectedId(it ? it.id : 0, notify); }
  setSelectedId(id, notify = true) {
    if (id === this.selectedId) { this.updateLabel(); return; }
    this.selectedId = id;
    this.updateLabel();
    if (notify) this.onChange?.();
  }
  getText() { const it = this.items.find((i) => i.id === this.selectedId && !i.isHeader); return it ? it.text : ''; }
  setText(t) { const it = this.realItems().find((i) => i.text === t); if (it) this.setSelectedId(it.id); }
  setTextWhenNothingSelected(t) { this.textWhenNothingSelected = t; this.updateLabel(); }
  setJustificationType(j) { this.justification = j; this.label.setJustificationType(j); }
  updateLabel() {
    const t = this.getText();
    this.label.setText(t || this.textWhenNothingSelected);
    this.label.setColour(ColourIds.Label.textColourId, this.findColour(ColourIds.ComboBox.textColourId).withMultipliedAlpha(t ? 1 : 0.6));
  }
  lookAndFeelChanged() { this.resized(); this.repaint(); }
  resized() {
    const lf = this.getLookAndFeel();
    if (lf) lf.positionComboBoxText(this, this.label);
    this.label.setJustificationType(this.justification);
    this.updateLabel();
  }
  paint(g) {
    const lf = this.getLookAndFeel();
    lf.drawComboBox(g, this.getWidth(), this.getHeight(), false, this.getWidth() - 30, 0, 30, this.getHeight(), this);
  }
  mouseDown(e) { if (this.isEnabled() && !this.menuOpen) this.showPopup(); }
  showPopup() {
    const m = new PopupMenu();
    for (const it of this.items) {
      if (it.isSeparator) m.addSeparator();
      else if (it.isHeader) m.addSectionHeader(it.text);
      else m.addItem(it.id, it.text, it.enabled !== false, it.id === this.selectedId);
    }
    this.menuOpen = true;
    m.showMenuAsync(new PopupMenuOptions().withTargetComponent(this).withMinimumWidth(this.getWidth()).withStandardItemHeight(Math.max(this.getHeight() - 2, 0) || 0), (r) => {
      this.menuOpen = false;
      if (r !== 0) this.setSelectedId(r);
    });
  }
}

// ---- TextEditor -----------------------------------------------------------------------------
/** Painted on the canvas; a DOM <input>/<textarea> sits over it while it has focus. */
export class TextEditor extends Component {
  constructor(name = '') {
    super(name);
    this.text = '';
    this.font = Font.withHeightFor(Font.defaultSans, 15);
    this.multiLine = false; this.returnStartsNewLine = false; this.readOnly = false;
    this.placeholder = ''; this.placeholderColour = null;
    this.justification = Justification.left | Justification.verticallyCentred;
    this.indents = { left: 4, top: 4 };
    this.border = { top: 1, left: 1, bottom: 1, right: 1 };
    this.onReturnKey = null; this.onEscapeKey = null; this.onTextChange = null; this.onFocusLost = null;
    this.listeners = []; this.keyListeners = [];
    this.selectAllWhenFocused = false;
    this.inputRestrictions = null;
    this.wantsFocus = true;
    this.cursor = MouseCursor.IBeamCursor;
    this.el = null;
    this.caret = 0;
  }
  setText(t, notify = true) {
    t = String(t ?? '');
    if (t === this.text) return;
    this.text = t;
    if (this.el && this.el.value !== t) this.el.value = t;
    this.caret = Math.min(this.caret, t.length);
    this.repaint();
    if (notify) this.notifyTextChanged();
  }
  /** juce::TextEditor::Listener (textEditorTextChanged, textEditorCaretMoved, textEditorFocusLost) and juce::KeyListener. */
  addListener(l) { this.listeners.push(l); }
  removeListener(l) { this.listeners = this.listeners.filter((x) => x !== l); }
  addKeyListener(l) { this.keyListeners.push(l); }
  removeKeyListener(l) { this.keyListeners = this.keyListeners.filter((x) => x !== l); }
  notifyTextChanged() { this.onTextChange?.(); for (const l of [...this.listeners]) l.textEditorTextChanged?.(this); }
  notifyCaretMoved() { this.onCaretMoved?.(); for (const l of [...this.listeners]) l.textEditorCaretMoved?.(this); }
  getText() { return this.el ? this.el.value : this.text; }
  isEmpty() { return this.getText().length === 0; }
  clear() { this.setText(''); }
  setFont(f) { this.font = f; this.styleElement(); this.repaint(); }
  applyFontToAllText(f) { this.setFont(f); }
  getFont() { return this.font; }
  setMultiLine(m) { this.multiLine = m; }
  setReturnKeyStartsNewLine(b) { this.returnStartsNewLine = b; }
  setReadOnly(b) { this.readOnly = b; if (this.el) this.el.readOnly = b; }
  isReadOnly() { return this.readOnly; }
  setTextToShowWhenEmpty(t, c) { this.placeholder = t; this.placeholderColour = c; this.repaint(); }
  setJustification(j) { this.justification = j; this.styleElement(); this.repaint(); }
  setIndents(l, t) { this.indents = { left: l, top: t }; this.styleElement(); }
  getLeftIndent() { return this.indents.left; }
  setBorder(t, l, b, r) { if (typeof t === 'object') this.border = t; else this.border = { top: t, left: l, bottom: b, right: r }; this.styleElement(); }
  setSelectAllWhenFocused(b) { this.selectAllWhenFocused = b; }
  setInputRestrictions(maxLen, allowed = '') { this.inputRestrictions = { maxLen, allowed }; }
  setCaretPosition(p) { this.caret = p; if (this.el) this.el.setSelectionRange(p, p); }
  getCaretPosition() { return this.el ? this.el.selectionStart : this.caret; }
  selectAll() { if (this.el) this.el.select(); }
  setHighlightedRegion(start, end) { if (this.el) this.el.setSelectionRange(start, end); }
  getHighlightedRegion() { return this.el ? { start: this.el.selectionStart, end: this.el.selectionEnd } : { start: this.caret, end: this.caret }; }
  insertTextAtCaret(t) {
    if (!this.el) { this.setText(this.text.slice(0, this.caret) + t + this.text.slice(this.caret)); this.caret += t.length; return; }
    // execCommand keeps the browser's own undo history; it fires the input event, which does the rest.
    if (document.execCommand && document.execCommand('insertText', false, t)) { this.text = this.el.value; return; }
    this.el.setRangeText(t, this.el.selectionStart, this.el.selectionEnd, 'end');
    this.text = this.el.value;
    this.notifyTextChanged();
  }
  setScrollbarsShown() {}
  setScrollToShowCursor() {}
  setPopupMenuEnabled() {}
  setEscapeAndReturnKeysConsumed() {}
  setCaretVisible() {}

  textArea() {
    const b = this.border;
    return new Rectangle(b.left, b.top, this.getWidth() - b.left - b.right, this.getHeight() - b.top - b.bottom);
  }
  /** juce::TextEditor::getTextBounds for a single-line editor: where the range {start, end} sits, in the editor's coordinates. */
  getTextBounds(range) {
    const a = this.textArea().reduced(this.indents.left, 0), t = this.getText(), f = this.font;
    const x = a.x + f.getStringWidthFloat(t.slice(0, range.start)) - (this.el ? this.el.scrollLeft : 0);
    return new Rectangle(Math.trunc(x), a.y, Math.ceil(f.getStringWidthFloat(t.slice(range.start, range.end))), a.h);
  }
  paint(g) {
    const lf = this.getLookAndFeel();
    lf.fillTextEditorBackground(g, this.getWidth(), this.getHeight(), this);
    if (!this.el) {
      const a = this.textArea().reduced(this.indents.left, 0);
      const t = this.text;
      if (t) {
        g.setColour(this.findColour(ColourIds.TextEditor.textColourId));
        g.setFont(this.font);
        if (this.multiLine) {
          const f = this.font;
          const lines = wrapLines(f, t, a.w, 1000);
          lines.forEach((line, i) => g.rawText(line, a.x, this.border.top + this.indents.top + f.getAscent() + i * f.getHeight(), f));
        } else g.drawText(t, a, this.justification & ~Justification.top | Justification.verticallyCentred, false);
      } else if (this.placeholder) {
        g.setColour(this.placeholderColour || this.findColour(ColourIds.TextEditor.textColourId).withMultipliedAlpha(0.5));
        g.setFont(this.font);
        g.drawText(this.placeholder, a, this.multiLine ? Justification.topLeft : Justification.centredLeft, true);
      }
    }
  }
  paintOverChildren(g) { this.getLookAndFeel().drawTextEditorOutline(g, this.getWidth(), this.getHeight(), this); }

  styleElement() {
    const el = this.el;
    if (!el) return;
    const p = this.getScreenPosition(), a = this.textArea();
    const s = el.style;
    const k = getDesktop().scale || 1;
    s.left = (p.x + a.x) * k + 'px'; s.top = (p.y + a.y) * k + 'px'; s.width = a.w + 'px'; s.height = a.h + 'px';
    s.transformOrigin = '0 0'; s.transform = k !== 1 ? 'scale(' + k + ')' : '';
    s.font = this.font.css();
    s.letterSpacing = (this.font.kerning * this.font.em) + 'px';
    s.color = this.findColour(ColourIds.TextEditor.textColourId).css();
    s.caretColor = this.findColour(ColourIds.CaretComponent.caretColourId).css();
    s.paddingLeft = this.indents.left + 'px';
    s.paddingTop = this.multiLine ? this.indents.top + 'px' : '0px';
    s.textAlign = (this.justification & Justification.horizontallyCentred) ? 'center' : (this.justification & Justification.right) ? 'right' : 'left';
    const hl = this.findColour(ColourIds.TextEditor.highlightColourId);
    el.style.setProperty('--sel', hl.css());
  }
  moved() { this.styleElement(); }
  resized() { this.styleElement(); }
  focusGained() { this.startEditing(this.selectAllWhenFocused); }
  mouseDown(e) {
    if (!this.el) {
      // Place the caret at the click.
      const a = this.textArea().reduced(this.indents.left, 0);
      const t = this.text;
      let pos = t.length;
      if (!this.multiLine) {
        let x = a.x;
        const tw = this.font.getStringWidthFloat(t);
        if (this.justification & Justification.horizontallyCentred) x = a.x + (a.w - tw) / 2;
        else if (this.justification & Justification.right) x = a.getRight() - tw;
        for (let i = 0; i <= t.length; ++i) {
          const w = this.font.getStringWidthFloat(t.slice(0, i));
          if (x + w >= e.x) { pos = i > 0 && (x + w - e.x) > (e.x - (x + this.font.getStringWidthFloat(t.slice(0, i - 1)))) ? i - 1 : i; break; }
        }
      }
      this.caret = pos;
      this.startEditing(this.selectAllWhenFocused);
    }
  }
  startEditing(selectAll = false) {
    if (this.el || !getDesktop()) return;
    const el = document.createElement(this.multiLine ? 'textarea' : 'input');
    el.className = 'fd2-text';
    el.value = this.text;
    el.readOnly = this.readOnly;
    el.spellcheck = false;
    el.autocomplete = 'off';
    if (this.inputRestrictions && this.inputRestrictions.maxLen > 0) el.maxLength = this.inputRestrictions.maxLen;
    this.el = el;
    document.body.appendChild(el);
    this.styleElement();
    if (getDesktop().focus !== this) getDesktop().setFocus(this);
    el.focus({ preventScroll: true });
    if (selectAll) el.select(); else el.setSelectionRange(this.caret, this.caret);
    el.addEventListener('input', () => {
      if (this.inputRestrictions && this.inputRestrictions.allowed) {
        const ok = [...el.value].filter((c) => this.inputRestrictions.allowed.includes(c)).join('');
        if (ok !== el.value) el.value = ok;
      }
      this.text = el.value; this.notifyTextChanged();
    });
    el.addEventListener('keydown', (ev) => {
      // Key listeners and the filter see every key first, as in JUCE, so they can claim Enter, Esc, Tab and the arrows.
      if (this.keyListeners.length || this.keyFilter) {
        const KP = KeyPress.fromEvent(ev);
        if (this.keyListeners.some((l) => l.keyPressed(KP, this)) || (this.keyFilter && this.keyFilter(KP))) { ev.preventDefault(); return; }
      }
      if (ev.key === 'Enter' && !(this.multiLine && this.returnStartsNewLine && !ev.ctrlKey)) {
        ev.preventDefault();
        this.text = el.value;
        this.onReturnKey?.();
        return;
      }
      if (ev.key === 'Escape') { ev.preventDefault(); this.text = el.value; this.onEscapeKey?.(); if (this.el) this.stopEditing(); return; }
      if (ev.key === 'Tab') ev.preventDefault();
    });
    el.addEventListener('keyup', () => { this.caret = el.selectionStart; this.notifyCaretMoved(); });
    el.addEventListener('click', () => { this.caret = el.selectionStart; this.notifyCaretMoved(); });
    el.addEventListener('blur', () => {
      if (!this.el) return;
      this.text = el.value;
      this.caret = el.selectionStart;
      this.stopEditing();
      if (getDesktop() && getDesktop().focus === this) getDesktop().setFocus(null);
      this.onFocusLost?.();
      for (const l of [...this.listeners]) l.textEditorFocusLost?.(this);
    });
    this.repaint();
    this.trackPosition();
  }
  trackPosition() {
    const tick = () => { if (!this.el) return; if (!this.isShowing()) { this.el.blur(); return; } this.styleElement(); requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }
  stopEditing() {
    const el = this.el;
    if (!el) return;
    this.el = null;
    el.remove();
    this.repaint();
  }
  focusLost() { if (this.el) this.el.blur(); }
  dispose() { this.stopEditing(); }
  grabKeyboardFocus() { this.startEditing(this.selectAllWhenFocused); }
  hasKeyboardFocus() { return !!this.el; }
}

// ---- PopupMenu ------------------------------------------------------------------------------
export class PopupMenuOptions {
  constructor() { this.target = null; this.targetArea = null; this.minWidth = 0; this.maxColumns = 0; this.standardItemHeight = 0; this.direction = 'downwards'; this.parentComponent = null; }
  withTargetComponent(c) { const o = this.copy(); o.target = c; return o; }
  withTargetScreenArea(r) { const o = this.copy(); o.targetArea = r; return o; }
  withMinimumWidth(w) { const o = this.copy(); o.minWidth = w; return o; }
  withMaximumNumColumns(n) { const o = this.copy(); o.maxColumns = n; return o; }
  withStandardItemHeight(h) { const o = this.copy(); o.standardItemHeight = h; return o; }
  withPreferredPopupDirection(d) { const o = this.copy(); o.direction = d === 1 || d === 'upwards' ? 'upwards' : 'downwards'; return o; }
  withParentComponent(c) { const o = this.copy(); o.parentComponent = c; return o; }
  withMousePosition() { const o = this.copy(); const d = getDesktop(); o.targetArea = new Rectangle(d.mouseX, d.mouseY, 1, 1); return o; }
  copy() { return Object.assign(new PopupMenuOptions(), this); }
}

export class PopupMenu {
  constructor() { this.items = []; this.lookAndFeel = null; }
  addItem(id, text, enabled = true, ticked = false, action = null) {
    if (typeof id === 'string') { action = enabled; enabled = true; text = id; id = -1; } // addItem (text, action)
    this.items.push({ id, text, enabled, ticked, action, colour: null, shortcut: '' });
    return this;
  }
  addColouredItem(id, text, colour, enabled = true, ticked = false) { this.items.push({ id, text, enabled, ticked, colour, shortcut: '' }); }
  addItemWithShortcut(id, text, shortcut, enabled = true, ticked = false) { this.items.push({ id, text, enabled, ticked, shortcut }); }
  addSubMenu(text, sub, enabled = true, icon = null, ticked = false, itemId = 0) { this.items.push({ id: itemId, text, enabled, ticked, sub }); }
  addSeparator() { if (this.items.length && !this.items[this.items.length - 1].separator) this.items.push({ separator: true }); }
  addColumnBreak() { if (this.items.length) this.items[this.items.length - 1].breakAfter = true; }
  addSectionHeader(text) { this.items.push({ header: true, text }); }
  addCustomItem(id, component, w, h, triggers = true) { this.items.push({ id, custom: component, w, h, enabled: triggers }); }
  getNumItems() { return this.items.filter((i) => !i.separator && !i.header).length; }
  containsAnyActiveItems() { return this.items.some((i) => (i.enabled && !i.separator && !i.header) || (i.sub && i.sub.containsAnyActiveItems())); }
  setLookAndFeel(l) { this.lookAndFeel = l; }
  showMenuAsync(options = new PopupMenuOptions(), callback = null) {
    const d = getDesktop();
    const win = new MenuWindow(this, options, (r) => {
      if (r !== 0) { const it = findItem(this, r); if (it && it.action) it.action(); }
      callback?.(r);
    }, null);
    d.root.addAndMakeVisible(win);
    win.place();
    return win;
  }
  static dismissAllActiveMenus() { for (const w of [...MenuWindow.open]) w.dismiss(0); }
}

function findItem(menu, id) {
  for (const it of menu.items) {
    if (it.id === id && !it.sub) return it;
    if (it.sub) { const f = findItem(it.sub, id); if (f) return f; }
  }
  return null;
}

class MenuWindow extends Component {
  static open = [];
  constructor(menu, options, done, parentWindow) {
    super('menu');
    this.menu = menu; this.options = options; this.done = done; this.parentWindow = parentWindow;
    this.alwaysOnTop = true;
    this.hi = -1; this.child = null;
    this.wantsFocus = true;
    this.keepsFocusOnOutsideClick = true;
    MenuWindow.open.push(this);
    const d = getDesktop();
    this.lf = menu.lookAndFeel || d.defaultLookAndFeel;
    if (!parentWindow) {
      this.outsideListener = { mouseDownAnywhere: (c) => { if (!(c instanceof MenuWindow) && !(c && c.findParentComponentOfClass(MenuWindow))) this.dismiss(0); } };
      d.overlays.push(this.outsideListener);
    }
    this.layoutItems();
  }
  getLookAndFeel() { return this.lf; }
  layoutItems() {
    const lf = this.lf, std = this.options.standardItemHeight || 0;
    const border = lf.getPopupMenuBorderSize();
    let y = border, w = 0, x = 0, maxY = 0;
    const cols = [];
    this.rows = [];
    const endColumn = () => { cols.push({ x, w }); maxY = Math.max(maxY, y); };
    for (const it of this.menu.items) {
      let size;
      if (it.separator) size = lf.getIdealPopupMenuItemSize('', true, std);
      else if (it.header) { size = lf.getIdealPopupMenuItemSize(it.text, false, std); size = { w: size.w + Math.trunc(size.w / 4), h: size.h + Math.trunc(size.h / 2) }; }
      else if (it.custom) size = { w: it.w, h: it.h };
      else size = lf.getIdealPopupMenuItemSize(it.text + (it.shortcut ? '   ' + it.shortcut : ''), false, std);
      this.rows.push({ it, y, h: size.h, col: cols.length });
      y += size.h;
      w = Math.max(w, size.w);
      if (it.breakAfter) { endColumn(); x += w; w = 0; y = border; }
    }
    endColumn();
    if (cols.length === 1) cols[0].w = Math.max(cols[0].w, this.options.minWidth - border * 2);
    for (const r of this.rows) { r.x = border + cols[r.col].x; r.w = cols[r.col].w; }
    this.contentW = cols.reduce((a, c) => a + c.w, 0);
    this.contentH = maxY + border;
    this.border = border;
  }
  place() {
    const d = getDesktop();
    const screen = d.root.getLocalBounds();
    const w = this.contentW + this.border * 2;
    let h = this.contentH;
    let target;
    if (this.parentWindow) target = this.parentTarget;
    else if (this.options.targetArea) target = this.options.targetArea;
    else if (this.options.target) target = this.options.target.getScreenBounds();
    else target = new Rectangle(d.mouseX, d.mouseY, 1, 1);
    let x, y;
    if (this.parentWindow) {
      x = target.getRight() - 3; y = target.y - this.border;
      if (x + w > screen.getRight()) x = target.x - w + 3;
    } else {
      x = target.x; y = target.getBottom();
      if (this.options.direction === 'upwards' || y + h > screen.getBottom()) {
        if (target.y - h >= 0 || this.options.direction === 'upwards') y = target.y - h;
      }
    }
    h = Math.min(h, screen.h);
    x = Math.max(0, Math.min(x, screen.getRight() - w));
    y = Math.max(0, Math.min(y, screen.getBottom() - h));
    this.setBounds(x, y, w, h);
    for (const r of this.rows) if (r.it.custom) { this.addAndMakeVisible(r.it.custom); r.it.custom.setBounds(r.x, r.y, r.w, r.h); }
    this.grabKeyboardFocus();
  }
  paint(g) {
    const lf = this.lf;
    g.saveState();
    g.reduceClipRegion(this.getLocalBounds());
    lf.drawPopupMenuBackground(g, this.getWidth(), this.getHeight());
    g.restoreState();
    this.rows.forEach((r, i) => {
      const area = new Rectangle(r.x, r.y, r.w, r.h);
      const it = r.it;
      if (it.custom) return;
      if (it.header) lf.drawPopupMenuSectionHeader(g, area, it.text);
      else lf.drawPopupMenuItem(g, area, !!it.separator, !!it.enabled || !!it.sub, i === this.hi, !!it.ticked, !!it.sub, it.text || '', it.shortcut || '', it.colour);
    });
  }
  rowAt(y, x = null) { return this.rows.findIndex((r) => y >= r.y && y < r.y + r.h && (x === null || (x >= r.x && x < r.x + r.w))); }
  selectable(i) { const it = this.rows[i] && this.rows[i].it; return !!it && !it.separator && !it.header && (it.enabled || it.sub); }
  setHi(i) {
    if (i === this.hi) return;
    this.hi = i;
    this.repaint();
    clearTimeout(this.subTimer);
    if (this.child && (i < 0 || this.rows[i].it.sub !== this.child.menu)) { this.child.closeSelf(); this.child = null; }
    if (i >= 0 && this.rows[i].it.sub && !this.child) this.subTimer = setTimeout(() => this.openSub(i), 120);
  }
  openSub(i) {
    if (this.child || this.hi !== i) return;
    const it = this.rows[i].it;
    const win = new MenuWindow(it.sub, this.options.copy(), this.done, this);
    win.parentTarget = new Rectangle(this.getX() + this.rows[i].x - this.border, this.getY() + this.rows[i].y, this.rows[i].w + this.border * 2, this.rows[i].h);
    this.child = win;
    getDesktop().root.addAndMakeVisible(win);
    win.place();
  }
  mouseMove(e) { const i = this.rowAt(e.y, e.x); this.setHi(this.selectable(i) ? i : -1); }
  mouseDrag(e) { this.mouseMove(e); }
  mouseExit() { if (!this.child) this.setHi(-1); }
  mouseUp(e) {
    const i = this.rowAt(e.y, e.x);
    if (!this.selectable(i)) return;
    const it = this.rows[i].it;
    if (it.sub) { this.openSub(i); return; }
    this.root().dismiss(it.id);
  }
  root() { let w = this; while (w.parentWindow) w = w.parentWindow; return w; }
  keyPressed(key) {
    const n = this.rows.length;
    if (key.isKeyCode(KeyPress.escapeKey)) { if (this.parentWindow) { this.closeSelf(); this.parentWindow.child = null; this.parentWindow.grabKeyboardFocus(); } else this.dismiss(0); return true; }
    if (key.isKeyCode(KeyPress.downKey) || key.isKeyCode(KeyPress.upKey)) {
      const dir = key.isKeyCode(KeyPress.downKey) ? 1 : -1;
      let i = this.hi;
      for (let k = 0; k < n; ++k) { i = (i + dir + n) % n; if (this.selectable(i)) break; }
      this.setHi(i);
      return true;
    }
    if (key.isKeyCode(KeyPress.rightKey) && this.hi >= 0 && this.rows[this.hi].it.sub) { this.openSub(this.hi); if (this.child) this.child.grabKeyboardFocus(); return true; }
    if (key.isKeyCode(KeyPress.leftKey) && this.parentWindow) { this.closeSelf(); this.parentWindow.child = null; this.parentWindow.grabKeyboardFocus(); return true; }
    if (key.isKeyCode(KeyPress.returnKey) && this.hi >= 0) { const it = this.rows[this.hi].it; if (it.sub) this.openSub(this.hi); else this.root().dismiss(it.id); return true; }
    return true;
  }
  closeSelf() {
    if (this.child) { this.child.closeSelf(); this.child = null; }
    clearTimeout(this.subTimer);
    MenuWindow.open = MenuWindow.open.filter((w) => w !== this);
    if (this.parent) this.parent.removeChildComponent(this);
  }
  dismiss(result) {
    const r = this.root();
    if (r.dismissed) return;
    r.dismissed = true;
    r.closeSelf();
    const d = getDesktop();
    if (r.outsideListener) d.overlays = d.overlays.filter((o) => o !== r.outsideListener);
    callAsync(() => r.done(result));
  }
}

// ---- ScrollBar and Viewport --------------------------------------------------------------
export class ScrollBar extends Component {
  constructor(vertical = true) {
    super();
    this.vertical = vertical;
    this.rangeStart = 0; this.rangeEnd = 1; this.start = 0; this.size = 1;
    this.listeners = [];
    this.autoHide = true;
    this.repaintsOnMouseActivity = true;
  }
  setRangeLimits(lo, hi) { this.rangeStart = lo; this.rangeEnd = hi; this.repaint(); }
  setCurrentRange(start, size) {
    size = Math.min(size, this.rangeEnd - this.rangeStart);
    start = Math.max(this.rangeStart, Math.min(start, this.rangeEnd - size));
    if (start === this.start && size === this.size) return;
    this.start = start; this.size = size;
    this.repaint();
    for (const l of this.listeners) l(this, start);
  }
  setCurrentRangeStart(s) { this.setCurrentRange(s, this.size); }
  getCurrentRangeStart() { return this.start; }
  addListener(fn) { this.listeners.push(fn); }
  thumb() {
    const len = this.vertical ? this.getHeight() : this.getWidth();
    const total = this.rangeEnd - this.rangeStart;
    const ts = Math.max(Math.min(len, 20), Math.round(len * this.size / Math.max(1e-9, total)));
    const tp = Math.round((len - ts) * (this.start - this.rangeStart) / Math.max(1e-9, total - this.size));
    return { ts, tp, len };
  }
  isNeeded() { return this.size < this.rangeEnd - this.rangeStart; }
  paint(g) {
    if (this.autoHide && !this.isNeeded()) return;
    const { ts, tp } = this.thumb();
    this.getLookAndFeel().drawScrollbar(g, this, 0, 0, this.getWidth(), this.getHeight(), this.vertical, tp, ts, this.isMouseOver(), this.isMouseButtonDown());
  }
  mouseDown(e) {
    const { ts, tp, len } = this.thumb();
    const pos = this.vertical ? e.y : e.x;
    if (pos < tp || pos > tp + ts) {
      const total = this.rangeEnd - this.rangeStart;
      this.setCurrentRangeStart(this.rangeStart + (pos - ts / 2) / Math.max(1, len - ts) * (total - this.size));
    }
    this.dragStartValue = this.start;
  }
  mouseDrag(e) {
    const { ts, len } = this.thumb();
    const delta = this.vertical ? e.y - e.mouseDownY : e.x - e.mouseDownX;
    const total = this.rangeEnd - this.rangeStart;
    this.setCurrentRangeStart(this.dragStartValue + delta / Math.max(1, len - ts) * (total - this.size));
  }
  mouseWheelMove(e, w) { this.setCurrentRangeStart(this.start - (this.vertical ? w.deltaY : w.deltaX) * 60 * this.size / 100); }
}

/** juce::Viewport: shows part of a larger viewed component, with scrollbars. */
export class Viewport extends Component {
  constructor() {
    super();
    this.content = new Component('viewportContent');
    this.content.setInterceptsMouseClicks(false, true);
    this.addAndMakeVisible(this.content);
    this.viewed = null;
    this.vbar = new ScrollBar(true); this.hbar = new ScrollBar(false);
    this.addChildComponent(this.vbar); this.addChildComponent(this.hbar);
    this.vbar.addListener((b, s) => this.setViewPosition(this.viewX, s));
    this.hbar.addListener((b, s) => this.setViewPosition(s, this.viewY));
    this.scrollBarThickness = 8;
    this.showV = true; this.showH = true;
    this.viewX = 0; this.viewY = 0;
  }
  setViewedComponent(c) {
    if (this.viewed) this.content.removeChildComponent(this.viewed);
    this.viewed = c;
    if (c) this.content.addAndMakeVisible(c);
    this.updateVisibleArea();
  }
  getViewedComponent() { return this.viewed; }
  setScrollBarsShown(v, h) { this.showV = v; this.showH = h; this.updateVisibleArea(); }
  setScrollBarThickness(t) { this.scrollBarThickness = t; this.updateVisibleArea(); }
  getScrollBarThickness() { return this.scrollBarThickness; }
  getVerticalScrollBar() { return this.vbar; }
  getViewWidth() { return this.content.getWidth(); }
  getMaximumVisibleWidth() { return this.content.getWidth(); }
  getMaximumVisibleHeight() { return this.content.getHeight(); }
  getViewHeight() { return this.content.getHeight(); }
  getViewPositionY() { return this.viewY; }
  getViewPositionX() { return this.viewX; }
  getViewPosition() { return new Point(this.viewX, this.viewY); }
  getViewArea() { return new Rectangle(this.viewX, this.viewY, this.content.getWidth(), this.content.getHeight()); }
  autoScroll(x, y, active, maxSpeed) {
    // JUCE Viewport::autoScroll: scroll when (x, y), in this component, is within `active` pixels of an edge.
    const speed = (d, size) => {
      if (d < active) return -Math.min(maxSpeed, Math.max(1, Math.trunc((active - d) / 2)));
      if (d > size - active) return Math.min(maxSpeed, Math.max(1, Math.trunc((d - (size - active)) / 2)));
      return 0;
    };
    const dx = this.showH ? speed(x, this.content.getWidth()) : 0, dy = this.showV ? speed(y, this.content.getHeight()) : 0;
    if (!dx && !dy) return false;
    const before = this.getViewPosition();
    this.setViewPosition(this.viewX + dx, this.viewY + dy);
    return !before.equals(this.getViewPosition());
  }
  resized() { this.updateVisibleArea(); }
  updateVisibleArea() {
    if (!this.viewed) { this.content.setBounds(this.getLocalBounds()); return; }
    const t = this.scrollBarThickness;
    const needV = this.showV && this.viewed.getHeight() > this.getHeight();
    const needH = this.showH && this.viewed.getWidth() > this.getWidth() - (needV ? t : 0);
    this.content.setBounds(0, 0, this.getWidth() - (needV ? t : 0), this.getHeight() - (needH ? t : 0));
    this.vbar.setVisible(needV); this.hbar.setVisible(needH);
    if (needV) this.vbar.setBounds(this.getWidth() - t, 0, t, this.content.getHeight());
    if (needH) this.hbar.setBounds(0, this.getHeight() - t, this.content.getWidth(), t);
    this.vbar.setRangeLimits(0, this.viewed.getHeight());
    this.hbar.setRangeLimits(0, this.viewed.getWidth());
    this.setViewPosition(this.viewX, this.viewY);
  }
  setViewPosition(x, y) {
    if (x instanceof Point) { y = x.y; x = x.x; }
    if (!this.viewed) return;
    x = Math.max(0, Math.min(x, this.viewed.getWidth() - this.content.getWidth()));
    y = Math.max(0, Math.min(y, this.viewed.getHeight() - this.content.getHeight()));
    this.viewX = Math.round(x); this.viewY = Math.round(y);
    this.viewed.setTopLeftPosition(-this.viewX, -this.viewY);
    this.vbar.setCurrentRange(this.viewY, this.content.getHeight());
    this.hbar.setCurrentRange(this.viewX, this.content.getWidth());
    this.visibleAreaChanged?.(this.getViewArea());
  }
  mouseWheelMove(e, w) {
    if (this.viewed && this.viewed.getHeight() > this.content.getHeight()) this.setViewPosition(this.viewX, this.viewY - w.deltaY * 120);
    else if (this.viewed && this.viewed.getWidth() > this.content.getWidth()) this.setViewPosition(this.viewX - (w.deltaX || w.deltaY) * 120, this.viewY);
    else super.mouseWheelMove(e, w);
  }
}
// ---- TooltipWindow ----------------------------------------------------------------------------
export class TooltipWindow extends Component {
  constructor(parent, delayMs = 700) {
    super('tooltip');
    this.delay = delayMs;
    this.alwaysOnTop = true;
    this.setInterceptsMouseClicks(false, false);
    this.tip = '';
    this.lastComp = null; this.lastChange = 0; this.shownFor = null;
    this.startTimer(80);
  }
  tooltipFor(c) {
    for (let x = c; x; x = x.parent) {
      if (typeof x.getTooltipAt === 'function') { const t = x.getTooltipAt(x.getMouseXYRelative()); if (t) return t; }
      const t = typeof x.getTooltip === 'function' ? x.getTooltip() : x.tooltip;
      if (t) return t;
      if (x !== c) break;
    }
    return '';
  }
  timerCallback() {
    const d = getDesktop();
    if (!d) return;
    const now = performance.now();
    const c = d.captured ? null : d.hover;
    if (c !== this.lastComp) { this.lastComp = c; this.lastChange = now; if (this.isVisible()) this.hide(); return; }
    if (ModifierKeys.current.isAnyMouseButtonDown() || d.drag) { this.lastChange = now; if (this.isVisible()) this.hide(); return; }
    const t = c ? this.tooltipFor(c) : '';
    if (this.isVisible() && t !== this.tip) { this.hide(); this.lastChange = now; return; }
    if (!this.isVisible() && t && now - this.lastChange > this.delay) this.show(t);
  }
  hide() { this.setVisible(false); this.tip = ''; }
  show(t) {
    const d = getDesktop();
    this.tip = t;
    const lf = d.defaultLookAndFeel;
    const r = lf.getTooltipBounds(t, new Point(d.mouseX, d.mouseY), d.root.getLocalBounds());
    if (this.parent !== d.root) d.root.addChildComponent(this);
    this.setBounds(r);
    this.setVisible(true);
    this.toFront();
  }
  paint(g) { getDesktop().defaultLookAndFeel.drawTooltip(g, this.tip, this.getWidth(), this.getHeight()); }
}

// ---- CallOutBox -----------------------------------------------------------------------------
export class CallOutBox extends Component {
  constructor(content, area) {
    super('callout');
    this.contentComp = content;
    this.alwaysOnTop = true;
    this.arrowSize = 16;
    this.addAndMakeVisible(content);
    this.area = area;
  }
  static launchAsynchronously(content, screenArea, parent = null) {
    const d = getDesktop();
    const box = new CallOutBox(content, screenArea);
    d.root.addAndMakeVisible(box);
    box.layout();
    box.outside = { mouseDownAnywhere: (c) => { if (!(c === box || box.isParentOf(c) || (c && c.findParentComponentOfClass(MenuWindow)))) box.dismiss(); } };
    d.overlays.push(box.outside);
    return box;
  }
  layout() {
    const d = getDesktop();
    const screen = d.root.getLocalBounds();
    const cw = this.contentComp.getWidth(), ch = this.contentComp.getHeight();
    const pad = 12, a = this.arrowSize;
    const w = cw + pad * 2, h = ch + pad * 2 + a;
    const t = this.area;
    let below = t.getBottom() + h <= screen.getBottom() || t.y - h < 0;
    let x = Math.max(0, Math.min(t.getCentreX() - w / 2, screen.getRight() - w));
    let y = below ? t.getBottom() : t.y - h;
    this.below = below;
    this.arrowX = t.getCentreX() - x;
    this.setBounds(x, y, w, h);
    this.contentComp.setTopLeftPosition(pad, pad + (below ? a : 0));
  }
  paint(g) {
    const a = this.arrowSize, b = this.getLocalBounds().toFloat().reduced(1);
    const body = this.below ? b.withTrimmedTop(a) : b.withTrimmedBottom(a);
    const p = new Path();
    p.addRoundedRectangle(body, 6);
    const ax = Math.min(body.getRight() - 14, Math.max(body.x + 14, this.arrowX));
    if (this.below) p.addTriangle(ax - a * 0.6, body.y + 1, ax, b.y, ax + a * 0.6, body.y + 1);
    else p.addTriangle(ax - a * 0.6, body.getBottom() - 1, ax, b.getBottom(), ax + a * 0.6, body.getBottom() - 1);
    this.getLookAndFeel().drawCallOutBoxBackground(g, this, p);
  }
  keyPressed(key) { if (key.isKeyCode(KeyPress.escapeKey)) { this.dismiss(); return true; } return false; }
  dismiss() {
    const d = getDesktop();
    d.overlays = d.overlays.filter((o) => o !== this.outside);
    if (this.parent) this.parent.removeChildComponent(this);
    this.onDismiss?.();
  }
}

// ---- MidiKeyboardComponent --------------------------------------------------------------------
const whiteNotes = [0, 2, 4, 5, 7, 9, 11], blackNotes = [1, 3, 6, 8, 10];
const isBlack = (n) => [1, 3, 6, 8, 10].includes(((n % 12) + 12) % 12);
export function midiNoteName(n, octaveForMiddleC = 3) {
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  return names[((n % 12) + 12) % 12] + (Math.floor(n / 12) + (octaveForMiddleC - 5));
}

/** juce::MidiKeyboardComponent (horizontal). `state` has noteOn(note, vel), noteOff(note), isNoteOn(note), and listeners. */
export class MidiKeyboardComponent extends Component {
  constructor(state) {
    super('keyboard');
    this.state = state;
    this.rangeStart = 0; this.rangeEnd = 127;
    this.keyWidth = 16; this.blackNoteWidthRatio = 0.7; this.blackNoteLengthRatio = 0.7;
    this.xOffset = 0; this.firstKey = 48;
    this.mouseOverNote = -1; this.mouseDownNote = -1;
    this.octaveForMiddleC = 3;
    this.velocity = 1;
    state.listeners.add(() => this.repaint());
  }
  setAvailableRange(lo, hi) { this.rangeStart = lo; this.rangeEnd = hi; this.firstKey = Math.min(hi, Math.max(lo, this.firstKey)); this.updateOffset(); }
  setLowestVisibleKey(n) { this.firstKey = Math.min(this.rangeEnd, Math.max(this.rangeStart, n)); this.updateOffset(); }
  setKeyWidth(w) { this.keyWidth = w; this.updateOffset(); }
  setScrollButtonsVisible() {}
  setOctaveForMiddleC(o) { this.octaveForMiddleC = o; this.repaint(); }
  updateOffset() { this.xOffset = this.keyPosition(this.firstKey).start - this.keyPosition(this.rangeStart).start; this.repaint(); }
  keyPosition(note) {
    const ratio = this.blackNoteWidthRatio;
    const notePos = [0, 1 - ratio * 0.6, 1, 2 - ratio * 0.4, 2, 3, 4 - ratio * 0.7, 4, 5 - ratio * 0.5, 5, 6 - ratio * 0.3, 6];
    const octave = Math.floor(note / 12), n = note % 12;
    const start = octave * 7 * this.keyWidth + notePos[n] * this.keyWidth;
    return { start, w: isBlack(n) ? ratio * this.keyWidth : this.keyWidth };
  }
  getRectangleForKey(note) {
    const p = this.keyPosition(note);
    const x = p.start - this.xOffset - this.keyPosition(this.rangeStart).start;
    if (isBlack(note)) return new Rectangle(x, 0, p.w, this.getHeight() * this.blackNoteLengthRatio);
    return new Rectangle(x, 0, p.w, this.getHeight());
  }
  noteAt(x, y) {
    const bl = this.getHeight() * this.blackNoteLengthRatio;
    if (y < bl)
      for (let o = 0; o < 128; o += 12) for (const b of blackNotes) {
        const n = o + b;
        if (n >= this.rangeStart && n <= this.rangeEnd && this.getRectangleForKey(n).contains(x, y)) return { note: n, vel: Math.max(0, y / bl) };
      }
    for (let o = 0; o < 128; o += 12) for (const w of whiteNotes) {
      const n = o + w;
      if (n >= this.rangeStart && n <= this.rangeEnd && this.getRectangleForKey(n).contains(x, y)) return { note: n, vel: Math.max(0, y / this.getHeight()) };
    }
    return { note: -1, vel: 0 };
  }
  paint(g) {
    const C = ColourIds.MidiKeyboardComponent;
    g.fillAll(this.findColour(C.whiteNoteColourId));
    const lineColour = this.findColour(C.keySeparatorLineColourId), textColour = this.findColour(C.textLabelColourId);
    for (let o = 0; o < 128; o += 12) for (const w of whiteNotes) {
      const n = o + w;
      if (n >= this.rangeStart && n <= this.rangeEnd) this.drawWhiteNote(n, g, this.getRectangleForKey(n), this.state.isNoteOn(n), this.mouseOverNote === n, lineColour, textColour);
    }
    const shadow = this.findColour(C.shadowColourId);
    if (!shadow.isTransparent()) { g.setGradientFill(new ColourGradient(shadow, 0, 0, shadow.withAlpha(0), 0, 5, false)); g.fillRect(0, 0, this.getWidth(), 5); }
    if (!lineColour.isTransparent()) { g.setColour(lineColour); g.fillRect(0, 0, this.getWidth(), 1); }
    const blackColour = this.findColour(C.blackNoteColourId);
    for (let o = 0; o < 128; o += 12) for (const b of blackNotes) {
      const n = o + b;
      if (n >= this.rangeStart && n <= this.rangeEnd) this.drawBlackNote(n, g, this.getRectangleForKey(n), this.state.isNoteOn(n), this.mouseOverNote === n, blackColour);
    }
  }
  drawWhiteNote(n, g, area, down, over, lineColour, textColour) {
    const C = ColourIds.MidiKeyboardComponent;
    let c = Colours.transparentWhite;
    if (down) c = this.findColour(C.keyDownOverlayColourId);
    if (over) c = c.overlaidWith(this.findColour(C.mouseOverKeyOverlayColourId));
    g.setColour(c); g.fillRect(area);
    if (n % 12 === 0) {
      const fh = Math.min(12, this.keyWidth * 0.9);
      g.setColour(textColour);
      g.setFont(Font.withHeightFor(Font.defaultSans, fh).withHorizontalScale(0.8));
      g.drawText(midiNoteName(n, this.octaveForMiddleC), area.withTrimmedLeft(1).withTrimmedBottom(2), Justification.centredBottom, false);
    }
    if (!lineColour.isTransparent()) {
      g.setColour(lineColour);
      g.fillRect(area.withWidth(1));
      if (n === this.rangeEnd) g.fillRect(area.expanded(1, 0).removeFromRight(1));
    }
  }
  drawBlackNote(n, g, area, down, over, fill) {
    const C = ColourIds.MidiKeyboardComponent;
    let c = fill;
    if (down) c = c.overlaidWith(this.findColour(C.keyDownOverlayColourId));
    if (over) c = c.overlaidWith(this.findColour(C.mouseOverKeyOverlayColourId));
    g.setColour(c); g.fillRect(area);
    if (down) { g.setColour(fill); g.drawRect(area); }
    else {
      g.setColour(c.brighter());
      g.fillRect(area.reduced(area.w / 8, 0).removeFromTop(area.h * 7 / 8));
    }
  }
  mouseMove(e) { const { note } = this.noteAt(e.x, e.y); if (note !== this.mouseOverNote) { this.mouseOverNote = note; this.repaint(); } }
  mouseExit() { this.mouseOverNote = -1; this.repaint(); }
  mouseDown(e) {
    const { note, vel } = this.noteAt(e.x, e.y);
    this.mouseOverNote = note;
    if (note >= 0) { this.mouseDownNote = note; this.state.noteOn(note, Math.max(1, Math.round(vel * this.velocity * 127))); }
  }
  mouseDrag(e) {
    const { note, vel } = this.noteAt(e.x, e.y);
    if (note !== this.mouseDownNote) {
      if (this.mouseDownNote >= 0) this.state.noteOff(this.mouseDownNote);
      this.mouseDownNote = note;
      if (note >= 0) this.state.noteOn(note, Math.max(1, Math.round(vel * this.velocity * 127)));
    }
    this.mouseOverNote = note;
    this.repaint();
  }
  mouseUp(e) {
    if (this.mouseDownNote >= 0) this.state.noteOff(this.mouseDownNote);
    this.mouseDownNote = -1;
    const { note } = this.noteAt(e.x, e.y);
    this.mouseOverNote = this.getLocalBounds().contains(e.x, e.y) ? note : -1;
    this.repaint();
  }
}

/** juce::MidiKeyboardState: which keys are down, from every source. */
export class MidiKeyboardState {
  constructor(send) { this.down = new Set(); this.listeners = new Set(); this.send = send; }
  isNoteOn(n) { return this.down.has(n); }
  noteOn(n, vel = 100) { this.down.add(n); this.send?.([0x90, n, vel]); for (const l of this.listeners) l(); }
  noteOff(n) { if (!this.down.has(n)) return; this.down.delete(n); this.send?.([0x80, n, 0]); for (const l of this.listeners) l(); }
  /** Keys pressed elsewhere (e.g. Web MIDI): light them without sending. */
  processExternal(data) {
    const t = data[0] & 0xf0;
    if (t === 0x90 && data[2] > 0) this.down.add(data[1]);
    else if (t === 0x80 || (t === 0x90 && data[2] === 0)) this.down.delete(data[1]);
    else if (t === 0xb0 && (data[1] === 120 || data[1] === 123)) this.down.clear();
    for (const l of this.listeners) l();
  }
  allNotesOff() { for (const n of [...this.down]) this.noteOff(n); }
}

// ---- ColourSelector -------------------------------------------------------------------------
/** juce::ColourSelector (showColourAtTop | editableColour | showColourspace): a hue/saturation/brightness picker. */
export class ColourSelector extends Component {
  constructor() {
    super('colourSelector');
    const c = Colours.white.getHSB();
    this.h = c.h; this.s = c.s; this.v = c.v;
    this.listeners = [];
    this.hex = new TextEditor();
    this.hex.setJustification(Justification.centred);
    this.hex.onReturnKey = () => { const c = Colour.fromString(this.hex.getText()); this.setCurrentColour(c); this.hex.stopEditing(); };
    this.hex.onFocusLost = () => { const c = Colour.fromString(this.hex.getText()); if (c.a) this.setCurrentColour(c); };
    this.addAndMakeVisible(this.hex);
  }
  getCurrentColour() { return Colour.fromHSB(this.h, this.s, this.v, 1); }
  setCurrentColour(c, notify = true) {
    const hsb = c.getHSB();
    this.h = hsb.h; this.s = hsb.s; this.v = hsb.v;
    this.hex.setText(c.toDisplayString(false), false);
    this.repaint();
    if (notify) for (const l of this.listeners) l(this);
  }
  addChangeListener(l) { this.listeners.push(l); }
  changed() { this.hex.setText(this.getCurrentColour().toDisplayString(false), false); this.repaint(); for (const l of this.listeners) l(this); }
  layoutAreas() {
    const r = this.getLocalBounds().reduced(4);
    const top = r.removeFromTop(28);
    r.removeFromTop(6);
    const hue = r.removeFromRight(18);
    r.removeFromRight(6);
    return { top, sv: r, hue };
  }
  resized() { const { top } = this.layoutAreas(); this.hex.setBounds(top.withTrimmedLeft(top.w / 2).reduced(2)); }
  paint(g) {
    const { top, sv, hue } = this.layoutAreas();
    g.setColour(this.getCurrentColour()); g.fillRoundedRectangle(top.withWidth(top.w / 2 - 4).toFloat(), 4);
    const ctx = g.ctx;
    const pure = Colour.fromHSB(this.h, 1, 1, 1);
    let gr = ctx.createLinearGradient(sv.x, 0, sv.getRight(), 0); gr.addColorStop(0, '#fff'); gr.addColorStop(1, pure.css());
    ctx.fillStyle = gr; ctx.fillRect(sv.x, sv.y, sv.w, sv.h);
    gr = ctx.createLinearGradient(0, sv.y, 0, sv.getBottom()); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, '#000');
    ctx.fillStyle = gr; ctx.fillRect(sv.x, sv.y, sv.w, sv.h);
    gr = ctx.createLinearGradient(0, hue.y, 0, hue.getBottom());
    for (let i = 0; i <= 6; ++i) gr.addColorStop(i / 6, Colour.fromHSB(i / 6, 1, 1, 1).css());
    ctx.fillStyle = gr; ctx.fillRect(hue.x, hue.y, hue.w, hue.h);
    const mx = sv.x + this.s * sv.w, my = sv.y + (1 - this.v) * sv.h;
    g.setColour(Colours.black); g.drawEllipse(mx - 5, my - 5, 10, 10, 2.5);
    g.setColour(Colours.white); g.drawEllipse(mx - 5, my - 5, 10, 10, 1.5);
    const hy = hue.y + this.h * hue.h;
    g.setColour(Colours.white); g.drawRect(hue.x - 2, hy - 2, hue.w + 4, 4, 1.5);
  }
  pick(e) {
    const { sv, hue } = this.layoutAreas();
    if (this.dragArea === 'sv') { this.s = Math.min(1, Math.max(0, (e.x - sv.x) / sv.w)); this.v = 1 - Math.min(1, Math.max(0, (e.y - sv.y) / sv.h)); }
    else if (this.dragArea === 'hue') this.h = Math.min(0.9999, Math.max(0, (e.y - hue.y) / hue.h));
    this.changed();
  }
  mouseDown(e) {
    const { sv, hue } = this.layoutAreas();
    this.dragArea = sv.expanded(4).contains(e.x, e.y) ? 'sv' : hue.expanded(4).contains(e.x, e.y) ? 'hue' : null;
    if (this.dragArea) this.pick(e);
  }
  mouseDrag(e) { if (this.dragArea) this.pick(e); }
}

/** Multi-run text laid out in a box (juce::AttributedString + TextLayout). runs: [{ text, font, colour }] */
export class TextLayout {
  constructor() { this.lines = []; this.width = 0; this.height = 0; }
  static create(runs, maxWidth, justification = Justification.topLeft, lineSpacing = 0) {
    const tl = new TextLayout();
    tl.justification = justification;
    const words = [];
    for (const r of runs) {
      for (const part of r.text.split(/(\n|\s+)/)) if (part) words.push({ text: part, font: r.font, colour: r.colour });
    }
    let line = { items: [], width: 0, asc: 0, desc: 0 };
    const pushLine = () => {
      while (line.items.length && /^\s+$/.test(line.items[line.items.length - 1].text) && line.items[line.items.length - 1].text !== '\n') {
        line.width -= line.items.pop().w;
      }
      if (line.asc === 0 && runs.length) { const f = runs[runs.length - 1].font; line.asc = f.getAscent(); line.desc = f.getDescent(); }
      tl.lines.push(line);
      line = { items: [], width: 0, asc: 0, desc: 0 };
    };
    for (const w of words) {
      if (w.text === '\n') { if (!line.asc) { line.asc = w.font.getAscent(); line.desc = w.font.getDescent(); } pushLine(); continue; }
      const width = w.font.getStringWidthFloat(w.text);
      const isSpace = /^\s+$/.test(w.text);
      if (!isSpace && line.items.length && line.width + width > maxWidth + 0.01) pushLine();
      if (isSpace && line.items.length === 0 && tl.lines.length) continue;
      line.items.push({ ...w, w: width });
      line.width += width;
      line.asc = Math.max(line.asc, w.font.getAscent());
      line.desc = Math.max(line.desc, w.font.getDescent());
    }
    if (line.items.length || tl.lines.length === 0) pushLine();
    let y = 0;
    for (const l of tl.lines) { l.y = y; y += l.asc + l.desc + lineSpacing; tl.width = Math.max(tl.width, l.width); }
    tl.height = y - (tl.lines.length ? lineSpacing : 0);
    tl.maxWidth = maxWidth;
    return tl;
  }
  getWidth() { return this.width; }
  getHeight() { return this.height; }
  getNumLines() { return this.lines.length; }
  draw(g, area) {
    let top = area.y;
    if (this.justification & Justification.bottom) top = area.getBottom() - this.height;
    else if (this.justification & Justification.verticallyCentred) top = area.y + (area.h - this.height) / 2;
    for (const l of this.lines) {
      let x = area.x;
      if (this.justification & Justification.right) x = area.getRight() - l.width;
      else if (this.justification & Justification.horizontallyCentred) x = area.x + (area.w - l.width) / 2;
      for (const it of l.items) {
        g.setColour(it.colour);
        g.rawText(it.text, x, top + l.y + l.asc, it.font);
        x += it.w;
      }
    }
  }
}
