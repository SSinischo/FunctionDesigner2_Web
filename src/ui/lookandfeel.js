// Port of theme::LookAndFeel (the second half of src/ui/Theme.cpp).
import * as theme from './theme.js';
import { Corner, Grid, Knob, Tint, style, font, mono, fillBox, strokeBox, strokeGlow, ramp } from './theme.js';
import { LookAndFeelV4, ColourIds as CI, Slider as JSlider, TextLayout } from './juce/widgets.js';
import { Colour, Colours, ColourGradient } from './juce/colour.js';
import { Rectangle, Point } from './juce/geometry.js';
import { Path, PathStrokeType, Justification, AffineTransform } from './juce/graphics.js';

const isGradient = () => style.bars === theme.Bars.Gradient;

function drawFrameRoute(g, slider, centre, arcRadius, lineW, sliderPos, startAngle, endAngle) {
  const props = slider.getProperties();
  if (!('frameMod' in props)) return;
  const amount = props.frameMod;
  const now = 'frameNow' in props ? props.frameNow : -1;
  const modRadius = arcRadius - lineW * 1.25;
  const toPos = Math.min(1, Math.max(0, sliderPos + amount));
  const a0 = startAngle + sliderPos * (endAngle - startAngle), a1 = startAngle + toPos * (endAngle - startAngle);
  const mod = new Path();
  mod.addCentredArc(centre.x, centre.y, modRadius, modRadius, 0, Math.min(a0, a1), Math.max(a0, a1), true);
  g.setColour(theme.accentBlue);
  g.strokePath(mod, new PathStrokeType(Math.max(1.5, lineW * 0.55), PathStrokeType.curved, PathStrokeType.rounded));
  if (now >= 0) {
    const nowPos = Math.min(1, Math.max(0, sliderPos + amount * now));
    const dot = centre.getPointOnCircumference(arcRadius, startAngle + nowPos * (endAngle - startAngle));
    const d = Math.max(4, lineW * 1.5);
    g.setColour(theme.accentBlue.brighter(0.4));
    g.fillEllipse(dot.x - d * 0.5, dot.y - d * 0.5, d, d);
  }
}

/** The lit part of a knob's track: a gradient along the arc, from the fill colour at the zero end to a
    much lighter one at the value. Drawn in short pieces, as there is no angular gradient. */
function strokeLitArc(g, c, radius, zeroAngle, angle, width, fill, capStyle) {
  const from = fill.brighter(style.light ? 0 : 0.1);
  const to = fill.brighter(style.light ? 0.6 : 0.8);
  const pieces = Math.max(2, Math.ceil(Math.abs(angle - zeroAngle) / 0.1));
  const step = (angle - zeroAngle) / pieces;
  const overlap = (step > 0 ? 0.5 : -0.5) / radius; // hides the seams between pieces
  for (let i = 0; i < pieces; ++i) {
    const a0 = zeroAngle + step * i;
    const a1 = zeroAngle + step * (i + 1) + (i < pieces - 1 ? overlap : 0);
    const piece = new Path();
    piece.addCentredArc(c.x, c.y, radius, radius, 0, a0, a1, true);
    g.setColour(from.interpolatedWith(to, i / (pieces - 1)));
    g.strokePath(piece, new PathStrokeType(width, PathStrokeType.curved, capStyle));
  }
}

function drawCap(g, c, capR, angle, enabled, darkCap) {
  g.setColour(Colours.black.withAlpha(style.light ? 0.22 : 0.5));
  g.fillEllipse(new Rectangle(capR * 2 + 1, capR * 2 + 1).withCentre(c.translated(0, 1.5)));
  const top = darkCap ? new Colour(0xff45433d) : theme.panelRaised.brighter(style.light ? 0 : 0.3);
  const bottom = darkCap ? new Colour(0xff1c1b18) : theme.panelRaised.darker(style.light ? 0.08 : 0.15);
  g.setGradientFill(new ColourGradient(top, c.x, c.y - capR, bottom, c.x, c.y + capR, false));
  g.fillEllipse(new Rectangle(capR * 2, capR * 2).withCentre(c));
  g.setColour(Colours.black.withAlpha(darkCap ? 0.6 : 0.3));
  g.drawEllipse(new Rectangle(capR * 2, capR * 2).withCentre(c), 1);
  g.setColour(Colours.white.withAlpha(darkCap ? 0.12 : 0.08));
  g.drawEllipse(new Rectangle(capR * 2 - 2.5, capR * 2 - 2.5).withCentre(c), 1);
  const p0 = c.getPointOnCircumference(capR * 0.3, angle), p1 = c.getPointOnCircumference(capR * 0.9, angle);
  g.setColour(!enabled ? theme.textFaint : (darkCap ? new Colour(0xfff2f0eb) : theme.text));
  g.drawLine(p0.x, p0.y, p1.x, p1.y, Math.max(1.6, capR * 0.14));
}

function drawKnobStyle(g, box, sliderPos, startAngle, endAngle, zeroAngle, slider) {
  const enabled = slider.isEnabled();
  const fill = slider.findColour(CI.Slider.rotarySliderFillColourId);
  const angle = startAngle + sliderPos * (endAngle - startAngle);
  const radius = Math.min(box.w, box.h) * 0.5;
  const c = box.getCentre();
  const moved = enabled && Math.abs(angle - zeroAngle) > 0.001;
  const lo = Math.min(zeroAngle, angle), hi = Math.max(zeroAngle, angle);
  let arcR = radius, lineW = 2;
  switch (style.knob) {
    case Knob.Cap: {
      const R = radius - 4;
      g.setColour(theme.textFaint);
      for (let i = 0; i <= 10; ++i) {
        const a = startAngle + (endAngle - startAngle) * i / 10;
        const len = (i === 0 || i === 5 || i === 10) ? 3.5 : 2;
        const p0 = c.getPointOnCircumference(R + 1, a), p1 = c.getPointOnCircumference(R + 1 + len, a);
        g.drawLine(p0.x, p0.y, p1.x, p1.y, 1);
      }
      arcR = R - 1;
      const track = new Path(); track.addCentredArc(c.x, c.y, arcR, arcR, 0, startAngle, endAngle, true);
      g.setColour(theme.outline); g.strokePath(track, new PathStrokeType(2));
      if (moved) { const v = new Path(); v.addCentredArc(c.x, c.y, arcR, arcR, 0, lo, hi, true); strokeGlow(g, v, fill, 2, 0.5); strokeLitArc(g, c, arcR, zeroAngle, angle, 2, fill, PathStrokeType.rounded); }
      drawCap(g, c, R - 5, angle, enabled, style.light);
      break;
    }
    case Knob.Dot: {
      const R = radius - 2;
      arcR = R; lineW = 1.5;
      const track = new Path(); track.addCentredArc(c.x, c.y, R, R, 0, startAngle, endAngle, true);
      g.setColour(theme.outline); g.strokePath(track, new PathStrokeType(1));
      if (moved) strokeLitArc(g, c, R, zeroAngle, angle, 1.5, fill, PathStrokeType.rounded);
      const faceR = R - 5;
      g.setColour(style.light ? theme.panelRaised : theme.panelRaised.brighter(0.05));
      g.fillEllipse(new Rectangle(faceR * 2, faceR * 2).withCentre(c));
      g.setColour(theme.outline); g.drawEllipse(new Rectangle(faceR * 2, faceR * 2).withCentre(c), 1);
      const dot = c.getPointOnCircumference(faceR - 4.5, angle);
      g.setColour(enabled ? (style.light ? theme.text : fill) : theme.textFaint);
      g.fillEllipse(new Rectangle(4, 4).withCentre(dot));
      break;
    }
    case Knob.Leds: {
      const R = radius - 2.5, leds = 15;
      const d = Math.min(4.5, Math.max(2.5, R * 0.17));
      for (let i = 0; i < leds; ++i) {
        const a = startAngle + (endAngle - startAngle) * i / (leds - 1);
        const lit = moved && a >= lo - 0.02 && a <= hi + 0.02;
        const colour = (style.tint === Tint.Level ? ramp(i / (leds - 1)) : fill).brighter(0.2);
        const p = c.getPointOnCircumference(R - d * 0.5, a);
        if (lit) { g.setColour(colour.withAlpha(0.25)); g.fillEllipse(new Rectangle(d * 2.2, d * 2.2).withCentre(p)); }
        g.setColour(lit ? colour : theme.outline.withAlpha(0.8));
        g.fillEllipse(new Rectangle(d, d).withCentre(p));
      }
      arcR = R - d * 0.5; lineW = d;
      drawCap(g, c, R - d - 4, angle, enabled, false);
      break;
    }
    case Knob.Pie: {
      const R = radius - 2;
      arcR = R;
      g.setColour(style.light ? theme.panelRaised : theme.background);
      g.fillEllipse(new Rectangle(R * 2, R * 2).withCentre(c));
      if (moved) {
        const wedge = new Path(); const wr = new Rectangle(R * 2 - 4, R * 2 - 4).withCentre(c);
        wedge.addPieSegment(wr.x, wr.y, wr.w, wr.h, lo, hi, 0);
        g.setColour(fill.withAlpha(0.8)); g.fillPath(wedge);
      }
      g.setColour(theme.outline.brighter(style.light ? 0 : 0.15)); g.drawEllipse(new Rectangle(R * 2, R * 2).withCentre(c), 1);
      const tip = c.getPointOnCircumference(R - 1, angle);
      g.setColour(enabled ? theme.text : theme.textFaint);
      g.drawLine(c.x, c.y, tip.x, tip.y, 1.6);
      g.fillEllipse(new Rectangle(4, 4).withCentre(c));
      break;
    }
  }
  drawFrameRoute(g, slider, c, arcR, lineW, sliderPos, startAngle, endAngle);
}

export class LookAndFeel extends LookAndFeelV4 {
  constructor() { super(); this.refreshColours(); }

  refreshColours() {
    const t = theme, s = (id, c) => this.setColour(id, c);
    s(CI.ResizableWindow.backgroundColourId, t.background);
    s(CI.ListBox.backgroundColourId, t.panel);
    s(CI.ScrollBar.backgroundColourId, Colours.transparentBlack);
    const solidToggles = style.light || style.corner === Corner.Sharp;
    s(CI.TextButton.buttonColourId, t.panelRaised);
    s(CI.TextButton.buttonOnColourId, solidToggles ? t.accent : t.accent.withAlpha(style.glow > 0 ? 0.18 : 0.28));
    s(CI.TextButton.textColourOffId, t.text);
    s(CI.TextButton.textColourOnId, solidToggles ? t.onAccent : t.text);
    s(CI.ComboBox.backgroundColourId, t.panelRaised);
    s(CI.ComboBox.outlineColourId, t.outline);
    s(CI.ComboBox.arrowColourId, t.textDim);
    s(CI.ComboBox.textColourId, t.text);
    s(CI.ComboBox.buttonColourId, t.panelRaised);
    s(CI.TextEditor.backgroundColourId, t.background);
    s(CI.TextEditor.outlineColourId, t.outline);
    s(CI.TextEditor.focusedOutlineColourId, t.accentBlue);
    s(CI.TextEditor.textColourId, t.text);
    s(CI.TextEditor.highlightColourId, t.selection.withAlpha(0.35));
    s(CI.TextEditor.highlightedTextColourId, t.text);
    s(CI.CaretComponent.caretColourId, t.accent);
    s(CI.Label.textColourId, t.text);
    s(CI.Label.backgroundWhenEditingColourId, t.background);
    s(CI.Label.textWhenEditingColourId, t.text);
    s(CI.Label.outlineWhenEditingColourId, t.accentBlue);
    s(CI.Slider.textBoxTextColourId, t.textDim);
    s(CI.Slider.textBoxOutlineColourId, Colours.transparentBlack);
    s(CI.Slider.textBoxBackgroundColourId, Colours.transparentBlack);
    s(CI.Slider.rotarySliderFillColourId, style.secondControls ? t.accent2 : t.accent);
    s(CI.Slider.rotarySliderOutlineColourId, t.outline);
    s(CI.Slider.trackColourId, t.accent);
    s(CI.Slider.backgroundColourId, t.outline);
    s(CI.Slider.thumbColourId, t.text);
    s(CI.ToggleButton.textColourId, t.text);
    s(CI.ToggleButton.tickColourId, t.accent);
    s(CI.ToggleButton.tickDisabledColourId, t.textFaint);
    s(CI.PopupMenu.backgroundColourId, t.panelRaised);
    s(CI.PopupMenu.textColourId, t.text);
    s(CI.PopupMenu.headerTextColourId, t.textDim);
    s(CI.PopupMenu.highlightedBackgroundColourId, t.selection.withAlpha(style.light ? 0.16 : 0.35));
    s(CI.PopupMenu.highlightedTextColourId, t.text);
    s(CI.TooltipWindow.backgroundColourId, style.light ? new Colour(0xff1d2228) : t.panelRaised.brighter(0.08));
    s(CI.TooltipWindow.textColourId, style.light ? new Colour(0xfff2f4f7) : t.text);
    s(CI.TooltipWindow.outlineColourId, style.light ? new Colour(0xff1d2228) : t.outline.brighter(0.2));
    s(CI.ScrollBar.thumbColourId, style.light ? t.outline.darker(0.15) : t.outline.brighter(0.25));
  }

  defaultFont(height) { return font(height); }

  drawRotarySlider(g, x, y, width, height, sliderPos, startAngle, endAngle, slider) {
    const ticks = style.corner !== Corner.Round || style.grid === Grid.Graticule || style.details;
    const bounds = new Rectangle(x, y, width, height).reduced(ticks ? 5 : 3);
    const radius = Math.min(bounds.w, bounds.h) * 0.5;
    const centre = bounds.getCentre();
    const lineW = Math.max(2, radius * (style.corner === Corner.Sharp ? 0.1 : 0.15));
    const arcRadius = radius - lineW * 0.5;
    const fill = slider.findColour(CI.Slider.rotarySliderFillColourId);
    const bipolar = slider.getMinimum() < 0 && slider.getMaximum() > 0;
    const angle = startAngle + sliderPos * (endAngle - startAngle);
    const zeroAngle = bipolar ? startAngle + slider.valueToProportionOfLength(0) * (endAngle - startAngle) : startAngle;
    if (style.knob !== Knob.Arc) { drawKnobStyle(g, new Rectangle(x, y, width, height).reduced(2), sliderPos, startAngle, endAngle, zeroAngle, slider); return; }
    if (style.light) {
      const face = arcRadius - lineW * 1.3;
      g.setColour(Colours.black.withAlpha(0.08)); g.fillEllipse(new Rectangle(face * 2, face * 2).withCentre(centre.translated(0, 1)));
      g.setColour(theme.panelRaised); g.fillEllipse(new Rectangle(face * 2, face * 2).withCentre(centre));
      g.setColour(theme.outline); g.drawEllipse(new Rectangle(face * 2, face * 2).withCentre(centre), 1);
    }
    if (ticks) {
      g.setColour(theme.textFaint.withAlpha(style.details ? 0.6 : 0.8));
      for (let i = 0; i <= 10; ++i) {
        const a = startAngle + (endAngle - startAngle) * i / 10;
        const len = (i === 0 || i === 5 || i === 10) ? 3.5 : 2;
        const p0 = centre.getPointOnCircumference(radius + 1.5, a), p1 = centre.getPointOnCircumference(radius + 1.5 + len, a);
        g.drawLine(p0.x, p0.y, p1.x, p1.y, 1);
      }
    }
    const capStyle = style.corner === Corner.Round ? PathStrokeType.rounded : PathStrokeType.butt;
    const track = new Path(); track.addCentredArc(centre.x, centre.y, arcRadius, arcRadius, 0, startAngle, endAngle, true);
    g.setColour(theme.outline);
    g.strokePath(track, new PathStrokeType(style.corner === Corner.Sharp ? 1 : lineW, PathStrokeType.curved, capStyle));
    if (slider.isEnabled() && Math.abs(angle - zeroAngle) > 0.001) {
      const value = new Path();
      value.addCentredArc(centre.x, centre.y, arcRadius, arcRadius, 0, Math.min(zeroAngle, angle), Math.max(zeroAngle, angle), true);
      if (style.glow > 0.01) {
        g.setColour(fill.withAlpha(0.12 * style.glow)); g.strokePath(value, new PathStrokeType(lineW + 5 * style.glow, PathStrokeType.curved, capStyle));
        g.setColour(fill.withAlpha(0.25 * style.glow)); g.strokePath(value, new PathStrokeType(lineW + 2 * style.glow, PathStrokeType.curved, capStyle));
      }
      strokeLitArc(g, centre, arcRadius, zeroAngle, angle, lineW, fill, capStyle);
    }
    const tip = centre.getPointOnCircumference(arcRadius * (style.light ? 0.5 : 0.62), angle);
    const from = style.corner === Corner.Chamfer ? centre.getPointOnCircumference(arcRadius * 0.2, angle) : centre;
    g.setColour(slider.isEnabled() ? theme.text : theme.textFaint);
    g.drawLine(from.x, from.y, tip.x, tip.y, Math.max(1.5, lineW * (style.corner === Corner.Sharp ? 0.8 : 0.6)));
    if (style.glow > 0.01 && slider.isEnabled()) {
      const end = centre.getPointOnCircumference(arcRadius, angle);
      g.setColour(fill.withAlpha(0.35 * style.glow)); g.fillEllipse(new Rectangle(lineW * 2.4, lineW * 2.4).withCentre(end));
      g.setColour(fill.brighter(1.5)); g.fillEllipse(new Rectangle(lineW * 0.9, lineW * 0.9).withCentre(end));
    }
    drawFrameRoute(g, slider, centre, arcRadius, lineW, sliderPos, startAngle, endAngle);
  }

  drawLinearSlider(g, x, y, width, height, sliderPos, minPos, maxPos, sliderStyle, slider) {
    if (sliderStyle !== JSlider.LinearHorizontal) { super.drawLinearSlider(g, x, y, width, height, sliderPos, minPos, maxPos, sliderStyle, slider); return; }
    const r = new Rectangle(x, y, width, height);
    const cy = r.getCentreY();
    const trackH = style.corner === Corner.Sharp ? 1 : (style.corner === Corner.Chamfer ? 2 : 4);
    const fill = slider.findColour(CI.Slider.trackColourId);
    if (style.corner !== Corner.Round || style.grid === Grid.Graticule) {
      g.setColour(theme.textFaint.withAlpha(0.7));
      for (let i = 0; i <= 16; ++i) g.fillRect(r.x + r.w * i / 16, cy + 4, 1, i % 8 === 0 ? 6 : (i % 2 === 0 ? 4 : 2));
    }
    g.setColour(theme.outline);
    g.fillRoundedRectangle(r.x, cy - trackH * 0.5, r.w, trackH, style.corner === Corner.Round ? trackH * 0.5 : 0);
    const value = new Path(); value.startNewSubPath(r.x, cy); value.lineTo(sliderPos, cy);
    if (isGradient()) {
      g.setGradientFill(new ColourGradient(theme.accent, r.x, cy, theme.accent2, r.getRight(), cy, false));
      g.fillRoundedRectangle(r.x, cy - trackH * 0.5, sliderPos - r.x, trackH, trackH * 0.5);
    } else if (style.secondControls) {
      // The second colour warming into the main one along the range.
      g.setGradientFill(new ColourGradient(theme.accent2, r.x, cy, theme.accent, r.getRight(), cy, false));
      g.fillRoundedRectangle(r.x, cy - trackH * 0.5, sliderPos - r.x, trackH, trackH * 0.5);
    } else if (style.glow > 0.01) strokeGlow(g, value, fill, trackH, 0.6);
    else { g.setColour(fill); g.fillRoundedRectangle(r.x, cy - trackH * 0.5, sliderPos - r.x, trackH, style.corner === Corner.Round ? trackH * 0.5 : 0); }
    const t = new Point(sliderPos, cy);
    switch (style.corner) {
      case Corner.Chamfer: {
        const d = new Path();
        d.startNewSubPath(t.x, t.y - 7); d.lineTo(t.x + 6, t.y); d.lineTo(t.x, t.y + 7); d.lineTo(t.x - 6, t.y); d.closeSubPath();
        g.setColour(theme.background); g.fillPath(d);
        g.setColour(fill); g.strokePath(d, new PathStrokeType(1.6));
        g.fillEllipse(new Rectangle(3, 3).withCentre(t));
        break;
      }
      case Corner.Sharp: g.setColour(theme.text); g.fillRect(new Rectangle(3, 16).withCentre(t)); break;
      case Corner.Round: {
        const d = 13;
        if (style.glow > 0.01) { g.setColour(fill.withAlpha(0.2 * style.glow)); g.fillEllipse(new Rectangle(d + 8, d + 8).withCentre(t)); }
        if (style.light) { g.setColour(Colours.black.withAlpha(0.15)); g.fillEllipse(new Rectangle(d, d).withCentre(t.translated(0, 1))); }
        g.setColour(style.light ? Colours.white : theme.text); g.fillEllipse(new Rectangle(d, d).withCentre(t));
        g.setColour(isGradient() ? theme.accent2 : fill); g.drawEllipse(new Rectangle(d, d).withCentre(t).reduced(1), 2);
        break;
      }
    }
  }

  drawButtonBackground(g, button, bg, over, down) {
    const t = theme;
    const r = button.getLocalBounds().toFloat().reduced(0.5);
    const on = button.getToggleState();
    let c = on ? button.findColour(CI.TextButton.buttonOnColourId) : bg;
    if (style.light) c = down ? c.darker(0.08) : (over ? c.darker(0.035) : c);
    else c = down ? c.brighter(0.15) : (over ? c.brighter(0.07) : c);
    if (on && style.glow > 0.01) { g.setColour(t.accent.withAlpha(0.12 * style.glow)); strokeBox(g, r.expanded(1), 5, 3); }
    if (style.light && !on) { g.setColour(Colours.black.withAlpha(0.05)); fillBox(g, r.translated(0, 1), 5); }
    if (on && isGradient() && c.getAlpha() !== 255) {
      g.setGradientFill(new ColourGradient(t.accent.withAlpha(0.28), r.x, r.y, t.accent2.withAlpha(0.22), r.getRight(), r.getBottom(), false));
      fillBox(g, r, 5);
    } else { g.setColour(c); fillBox(g, r, 5); }
    g.setColour(on ? t.accent.withAlpha(0.85) : (over ? t.outline.brighter(style.light ? -0.1 : 0.25) : t.outline));
    strokeBox(g, r, 5, 1);
    if (on && style.corner === Corner.Chamfer) { g.setColour(t.accent); g.fillRect(r.x + 6, r.getBottom() - 2, r.w * 0.35, 2); }
  }

  drawTickBox(g, component, x, y, w, h, ticked, isEnabled, over, down) {
    const t = theme;
    const box = new Rectangle(x, y, w, h).reduced(1);
    g.setColour(ticked ? t.accent.withAlpha(style.light ? 1 : 0.2) : (style.light ? t.panelRaised : t.background));
    fillBox(g, box, 3);
    g.setColour(ticked ? t.accent : (over ? t.textDim : t.outline.brighter(style.light ? 0 : 0.2)));
    strokeBox(g, box, 3, 1);
    if (ticked) {
      const tick = new Path();
      const b = box.reduced(box.w * 0.22);
      tick.startNewSubPath(b.x, b.getCentreY()); tick.lineTo(b.x + b.w * 0.38, b.getBottom()); tick.lineTo(b.getRight(), b.y);
      g.setColour(style.light ? t.onAccent : (isEnabled ? t.accent : t.textFaint));
      g.strokePath(tick, new PathStrokeType(1.8));
    }
  }

  drawToggleButton(g, button, over, down) {
    const s = theme.uiScale();
    const textColour = button.findColour(CI.ToggleButton.textColourId).withMultipliedAlpha(button.isEnabled() ? 1 : 0.5);

    // Tall (and so narrow, see SynthPanel): the tick over its label, which may take two lines.
    if (button.getHeight() >= theme.scaledInt(40)) {
      const tick = 15 * s;
      const textHeight = theme.scaledInt(28), gap = 4;
      const top = Math.max(0, Math.trunc((button.getHeight() - Math.round(tick) - gap - textHeight) / 2));
      this.drawTickBox(g, button, (button.getWidth() - tick) * 0.5, top, tick, tick, button.getToggleState(), button.isEnabled(), over, down);
      g.setColour(textColour);
      g.setFont(font(11));
      g.drawFittedText(button.getButtonText(), 0, top + Math.round(tick) + gap, button.getWidth(), textHeight, Justification.centredTop, 2, 0.7);
      return;
    }

    const fontSize = Math.min(15, button.getHeight() * 0.75 / s);
    const tickWidth = fontSize * s * 1.1;
    this.drawTickBox(g, button, 4, (button.getHeight() - tickWidth) * 0.5, tickWidth, tickWidth, button.getToggleState(), button.isEnabled(), over, down);
    g.setColour(textColour);
    g.setFont(font(fontSize * 0.88));
    g.drawFittedText(button.getButtonText(), button.getLocalBounds().withTrimmedLeft(Math.round(tickWidth) + 8).withTrimmedRight(2), Justification.centredLeft, 1, 0.9);
  }

  createSliderTextBox(slider) {
    const l = super.createSliderTextBox(slider);
    l.setFont(mono(12));
    l.border = { top: 0, left: 1, bottom: 0, right: 1 };
    l.minimumHorizontalScale = 0.6;
    return l;
  }

  drawComboBox(g, width, height, isDown, bx, by, bw, bh, box) {
    const t = theme;
    const r = new Rectangle(width, height).reduced(0.5);
    g.setColour(box.findColour(CI.ComboBox.backgroundColourId)); fillBox(g, r, 5);
    g.setColour(box.hasKeyboardFocus(true) ? t.accentBlue : (box.isMouseOver(true) ? t.outline.brighter(style.light ? -0.1 : 0.25) : box.findColour(CI.ComboBox.outlineColourId)));
    strokeBox(g, r, 5, 1);
    const a = new Rectangle(width - t.scaled(22), 0, t.scaled(14), height).withSizeKeepingCentre(t.scaled(8), t.scaled(5));
    const chevron = new Path(); chevron.startNewSubPath(a.x, a.y); chevron.lineTo(a.getCentreX(), a.getBottom()); chevron.lineTo(a.getRight(), a.y);
    g.setColour(box.findColour(CI.ComboBox.arrowColourId).withAlpha(box.isEnabled() ? 1 : 0.4));
    g.strokePath(chevron, new PathStrokeType(1.5));
  }
  positionComboBoxText(box, label) {
    const arrowW = theme.scaledInt(24);
    label.setBounds(1, 1, Math.max(1, box.getWidth() - arrowW), Math.max(1, box.getHeight() - 2));
    label.setFont(this.getComboBoxFont(box));
  }

  fillTextEditorBackground(g, w, h, editor) { g.setColour(editor.findColour(CI.TextEditor.backgroundColourId)); fillBox(g, new Rectangle(w, h), 4); }
  drawTextEditorOutline(g, w, h, editor) {
    if (!editor.isEnabled()) return;
    const r = new Rectangle(w, h).reduced(0.5);
    if (editor.hasKeyboardFocus(true) && !editor.isReadOnly()) { g.setColour(editor.findColour(CI.TextEditor.focusedOutlineColourId)); strokeBox(g, r, 4, 1.5); }
    else { g.setColour(editor.findColour(CI.TextEditor.outlineColourId)); strokeBox(g, r, 4, 1); }
  }

  drawPopupMenuBackground(g, width, height) {
    g.fillAll(this.findColour(CI.PopupMenu.backgroundColourId));
    g.setColour(theme.outline.brighter(style.light ? 0 : 0.15));
    g.drawRect(0, 0, width, height, 1);
    if (style.corner === Corner.Chamfer || style.brackets) { g.setColour(theme.accent); g.fillRect(0, 0, Math.min(width, 28), 2); }
  }

  drawScrollbar(g, bar, x, y, width, height, vertical, thumbStart, thumbSize, over, down) {
    const thumb = vertical ? new Rectangle(x, thumbStart, width, thumbSize) : new Rectangle(thumbStart, y, thumbSize, height);
    const t = thumb.toFloat().reduced(vertical ? 3 : 1, vertical ? 1 : 3);
    const c = bar.findColour(CI.ScrollBar.thumbColourId);
    g.setColour(over || down ? (style.light ? c.darker(0.2) : c.brighter(0.3)) : c);
    fillBox(g, t, Math.min(t.w, t.h) * 0.5);
  }

  getTextButtonFont(button, buttonHeight) { return font(Math.min(14, buttonHeight * 0.5 / theme.uiScale())); }
  getLabelFont(l) { return l.getFont(); }
  getPopupMenuFont() { return font(14); }
  getComboBoxFont() { return font(13); }

  layoutTooltip(tipText, maxWidth, colour) {
    return TextLayout.create([{ text: tipText, font: font(13), colour }], maxWidth, Justification.topLeft);
  }
  getTooltipBounds(tipText, screenPos, parentArea) {
    const tl = this.layoutTooltip(tipText, theme.scaled(360), theme.text);
    const w = Math.ceil(tl.getWidth()) + theme.scaledInt(18), h = Math.ceil(tl.getHeight()) + theme.scaledInt(12);
    return new Rectangle(screenPos.x > parentArea.getCentreX() ? screenPos.x - (w + 12) : screenPos.x + 24,
      screenPos.y > parentArea.getCentreY() ? screenPos.y - (h + 6) : screenPos.y + 6, w, h).constrainedWithin(parentArea);
  }
  drawTooltip(g, tipText, width, height) {
    const bounds = new Rectangle(width, height);
    g.setColour(this.findColour(CI.TooltipWindow.backgroundColourId)); fillBox(g, bounds, 5);
    g.setColour(this.findColour(CI.TooltipWindow.outlineColourId)); strokeBox(g, bounds.reduced(0.5), 5, 1);
    const padX = theme.scaled(9), padY = theme.scaled(6);
    const tl = this.layoutTooltip(tipText, width - padX * 2, this.findColour(CI.TooltipWindow.textColourId));
    tl.draw(g, bounds.reduced(padX, padY));
  }

  drawCallOutBoxBackground(g, box, path) {
    g.setColour(Colours.black.withAlpha(style.light ? 0.15 : 0.45)); g.fillPath(path, AffineTransform.translation(0, 2));
    g.setColour(theme.panelRaised); g.fillPath(path);
    g.setColour(theme.outline.brighter(style.light ? 0 : 0.15)); g.strokePath(path, new PathStrokeType(1));
  }
}
