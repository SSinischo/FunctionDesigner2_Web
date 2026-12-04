// Port of src/ui/Theme.{h,cpp}: the palette, the style, the fonts and the themed drawing helpers.
// Import as `import * as theme from './theme.js'` and read theme.accent etc. (live bindings).
import { Colour, Colours, ColourGradient } from './juce/colour.js';
import { Rectangle, Point } from './juce/geometry.js';
import { Path, PathStrokeType, Font, Justification } from './juce/graphics.js';
import { Library, Category } from '../core/library.js';
import { NodeKind } from '../core/node.js';

export const Corner = Object.freeze({ Round: 0, Chamfer: 1, Sharp: 2 });
export const Grid = Object.freeze({ Lines: 0, Dots: 1, Graticule: 2, Paper: 3, Plain: 4, Ruled: 5 });
export const Bars = Object.freeze({ Solid: 0, Segmented: 1, Stem: 2, Gradient: 3, Outline: 4, Leds: 5, Envelope: 6, Hairline: 7, Pins: 8 });
export const Tint = Object.freeze({ Accent: 0, Octave: 1, Level: 2 });
export const Knob = Object.freeze({ Arc: 0, Cap: 1, Dot: 2, Leds: 3, Pie: 4 });
export const Panels = Object.freeze({ Flat: 0, Cards: 1, Wells: 2, Rules: 3, Raised: 4 });
export const Trace = Object.freeze({ Line: 0, Fill: 1, Split: 2, Ghosts: 3, Samples: 4 });

/** The typeface files, each loaded as its own CSS family. */
export const fontFiles = {
  OxaniumMedium: 'Oxanium-Medium.ttf', OxaniumBold: 'Oxanium-Bold.ttf', JetBrainsMono: 'JetBrainsMono-Regular.ttf',
  ManropeMedium: 'Manrope-Medium.ttf', ManropeBold: 'Manrope-Bold.ttf', FiraCode: 'FiraCode-Regular.ttf',
  IBMPlexSans: 'IBMPlexSans-Regular.ttf', IBMPlexSansSemiBold: 'IBMPlexSans-SemiBold.ttf', IBMPlexMono: 'IBMPlexMono-Regular.ttf',
  SourceSerif4SemiBold: 'SourceSerif4-SemiBold.ttf', Inter: 'Inter-Regular.ttf', InterSemiBold: 'Inter-SemiBold.ttf',
  GeistMono: 'GeistMono-Regular.ttf', SpaceGrotesk: 'SpaceGrotesk-Regular.ttf', SpaceGroteskSemiBold: 'SpaceGrotesk-SemiBold.ttf',
};
export const familyOf = (key) => '"FD2 ' + key + '"';

/** Loads every typeface (FontFace API). baseUrl: the folder holding the .ttf files. */
export async function loadFonts(baseUrl) {
  const loads = Object.entries(fontFiles).map(async ([key, file]) => {
    try {
      const face = new FontFace('FD2 ' + key, 'url(' + baseUrl + file + ')');
      await face.load();
      document.fonts.add(face);
    } catch (e) { console.warn('font', file, e); }
  });
  await Promise.all(loads);
  Font.fontsReady = true;
}

export let background, panel, panelRaised, outline, text, textDim, textFaint, accent, accent2, accentBlue, onAccent,
  warning, danger, selection, paramColour, myBlocksColour, playingColour, numberColour, emptyColour, keyWhite, keyBlack,
  keyLine, screen;
export let dataColours = [];

export const style = {
  id: '', name: '', tagline: '', light: false, corner: Corner.Round, radiusScale: 1, glow: 0, waveFill: 0,
  brackets: false, scanlines: false, grid: Grid.Lines, bars: Bars.Solid, tint: Tint.Accent, knob: Knob.Arc,
  panels: Panels.Flat, trace: Trace.Line, titleTracking: 0.08, titleMark: false, secondControls: false, details: false,
  sansScale: 1, monoScale: 1, sans: null, sansBold: null, mono: null,
};

const C = (v) => new Colour(v >>> 0);
const cats = (a) => ({ oscillator: a[0], shaper: a[1], combiner: a[2], motion: a[3], phase: a[4], spectral: a[5], layer: a[6],
  effect: a[7], math: a[8], logic: a[9], op: a[10], variable: a[11], constant: a[12] });

function def(id, name, tagline, colours, k, light, corner, radiusScale, glow, waveFill, brackets, scanlines, grid, bars,
  titleTracking, titleMark, sans, sansBold, mono, sansScale, monoScale, extra = {}) {
  const [background, panel, panelRaised, outline, text, textDim, textFaint, accent, accent2, accentBlue, onAccent, warning, danger,
    selection, param, myBlocks, playing, number, empty, keyWhite, keyBlack, keyLine] = colours;
  return {
    id, name, tagline, background, panel, panelRaised, outline, text, textDim, textFaint, accent, accent2, accentBlue, onAccent,
    warning, danger, selection, param, myBlocks, playing, number, empty, keyWhite, keyBlack, keyLine, cats: cats(k), light,
    corner, radiusScale, glow, waveFill, brackets, scanlines, grid, bars, titleTracking, titleMark, sans, sansBold, mono,
    sansScale, monoScale, knob: Knob.Arc, panels: Panels.Flat, trace: Trace.Line, tint: Tint.Accent, screen: 0, data: [0, 0, 0, 0, 0, 0],
    customColours: false, secondControls: false, details: false, ...extra,
  };
}

const defs = [
  def('vector', 'Vector', 'Instrument HUD',
    [0xff05080d, 0xff0a0f16, 0xff111a26, 0xff1d2b3b, 0xffdcecf7, 0xff7f97ad, 0xff4b6075,
      0xff3ee8ff, 0xff3b7bff, 0xff8fa8ff, 0xff04121a, 0xffffb020, 0xffff4d5e, 0xff2f7dff,
      0xff3ee8c4, 0xffffd37a, 0xff8f9bff, 0xffc4d4e2, 0xff4b6075, 0xffc6d3df, 0xff0a0f16, 0xff4b6075],
    [0xffffc857, 0xffff7a59, 0xffff5fa2, 0xffb6f35c, 0xff3ee8ff, 0xff9d8cff, 0xffe07bff, 0xff2fe0c0, 0xffb28cff, 0xff6ff0d8, 0xff9fb3c8, 0xff6aa8ff, 0xff8fd8ff],
    false, Corner.Chamfer, 1.0, 0.55, 0.0, true, false, Grid.Lines, Bars.Segmented, 0.14, true,
    'OxaniumMedium', 'OxaniumBold', 'JetBrainsMono', 1.08, 0.98),
  def('lumen', 'Lumen', 'Drafting paper (light)',
    [0xffe8ebee, 0xfff6f7f9, 0xffffffff, 0xffcdd3da, 0xff12161c, 0xff58616e, 0xff8d96a3,
      0xff1f5bff, 0xff00a3b4, 0xff7a3cff, 0xffffffff, 0xffd97706, 0xffdc2626, 0xff1f5bff,
      0xff2b8a3e, 0xffb7791f, 0xff5f3dc4, 0xff343a40, 0xffadb5bd, 0xffffffff, 0xff1d2228, 0xff9aa3ad],
    [0xffc27c00, 0xffd9480f, 0xffc2255c, 0xff5c940d, 0xff0b7285, 0xff6741d9, 0xff9c36b5, 0xff087f5b, 0xff7048e8, 0xff0c8599, 0xff495057, 0xff1c7ed6, 0xff1971c2],
    true, Corner.Round, 0.8, 0.0, 0.1, false, false, Grid.Paper, Bars.Solid, 0.14, false,
    'ManropeMedium', 'ManropeBold', 'FiraCode', 1.0, 0.95),
  def('studio', 'Studio', 'Warm hardware, LED meters',
    [0xff161513, 0xff1e1d1a, 0xff282622, 0xff3a3732, 0xffece6da, 0xffa59d8f, 0xff6e675c,
      0xffdcb87a, 0xff8fb3a0, 0xff8fa9c7, 0xff1a1814, 0xffe39a5b, 0xffd9645a, 0xff6d8fb3,
      0xff9cc3a6, 0xffe0c891, 0xffb3a4d6, 0xffd8d0c2, 0xff6e675c, 0xffe6dfd2, 0xff1a1916, 0xff6e675c],
    [0xffdcb87a, 0xffd98e6a, 0xffc98aa0, 0xffa8c07e, 0xff86b8c4, 0xffa59bd0, 0xffc29bc8, 0xff8fbfae, 0xffb4a6d0, 0xff93c5b9, 0xffb0a898, 0xff8fa9c7, 0xffa7c1d6],
    false, Corner.Round, 0.7, 0.0, 0.0, false, false, Grid.Plain, Bars.Leds, 0.1, false,
    'ManropeMedium', 'ManropeBold', 'JetBrainsMono', 1.0, 0.98,
    { knob: Knob.Leds, panels: Panels.Wells, trace: Trace.Line, tint: Tint.Level, screen: 0xff0f0e0d,
      data: [0xff7fae8a, 0xffa6bf7a, 0xffd4c070, 0xffdcab68, 0xffd9895f, 0xffcf6a5a] }),
  def('folio', 'Folio', 'Editorial notebook (light)',
    [0xffefebe3, 0xfff7f4ee, 0xfffffdf9, 0xffd6cfc2, 0xff1d1b18, 0xff5f594f, 0xff958d80,
      0xff1f2a44, 0xffc2462e, 0xff3c5a99, 0xfffffdf9, 0xffb86a12, 0xffb3261e, 0xff3c5a99,
      0xff2f7a55, 0xff9a6a12, 0xff6a4c9c, 0xff2d2a26, 0xffb5ad9f, 0xfffffdf9, 0xff24221f, 0xffb5ad9f],
    [0xffa86a00, 0xffc2462e, 0xffa8325e, 0xff4f7a1f, 0xff16707a, 0xff5a4aa8, 0xff8a3a9a, 0xff1f7a5c, 0xff5d48b0, 0xff127a80, 0xff5f594f, 0xff2f5fa8, 0xff28628f],
    true, Corner.Sharp, 0.0, 0.0, 0.0, false, false, Grid.Ruled, Bars.Hairline, 0.16, false,
    'IBMPlexSans', 'SourceSerif4SemiBold', 'IBMPlexMono', 1.0, 0.98,
    { knob: Knob.Dot, panels: Panels.Rules, trace: Trace.Samples, tint: Tint.Accent, screen: 0xfffffdf9,
      data: [0xff1f2a44, 0xff3c5a99, 0xff16707a, 0xff9a6a12, 0xffc2462e, 0xffa8325e] }),
  def('slate', 'Slate', 'Neutral, colour for data',
    [0xff1f2124, 0xff272a2e, 0xff31353a, 0xff3b3f45, 0xffe3e5e8, 0xff9aa0a8, 0xff6b7179,
      0xff8cb4d9, 0xffd9a38c, 0xff9fb7d0, 0xff16181b, 0xffe0b36a, 0xffe07a6e, 0xff5a7ea6,
      0xff8fc4a8, 0xffdcc58c, 0xffb8a6dc, 0xffc5cad1, 0xff6b7179, 0xffd9dde2, 0xff1c1e21, 0xff6b7179],
    [0xffd8b56e, 0xffd98f74, 0xffcc8fae, 0xffa6c486, 0xff7fbcc9, 0xffa6a0d8, 0xffc4a0d0, 0xff86c2b0, 0xffb3a6d9, 0xff8cc8bf, 0xffaab0b8, 0xff8cb4d9, 0xffa8c4dc],
    false, Corner.Round, 1.2, 0.0, 0.0, false, false, Grid.Lines, Bars.Solid, 0.06, false,
    'Inter', 'InterSemiBold', 'GeistMono', 1.0, 0.98,
    { knob: Knob.Pie, panels: Panels.Flat, trace: Trace.Split, tint: Tint.Octave, screen: 0xff1a1c1f,
      data: [0xff7fa7d0, 0xff7fbcc0, 0xff9cc48a, 0xffd6bf7a, 0xffd99a78, 0xffc58fb0] }),
  def('console', 'Console', 'Bench instrument, dark screens',
    [0xffb9b6ae, 0xffcfccc4, 0xffdcd9d2, 0xffa29e95, 0xff1e1d1b, 0xff4f4c46, 0xff6f6b63,
      0xffe5a845, 0xff6fc7b5, 0xff2f6f9e, 0xff1e1d1b, 0xffd9822b, 0xffc0392b, 0xff2f6f9e,
      0xff2e7d57, 0xff8a6410, 0xff5c4a9a, 0xff2a2926, 0xff8a867e, 0xfff2f0eb, 0xff26251f, 0xff8a867e],
    [0xff9a6a00, 0xffb0461f, 0xffa33a64, 0xff4a7a1c, 0xff16707a, 0xff5848a0, 0xff86388f, 0xff1d7457, 0xff5a46a8, 0xff11777c, 0xff4f4c46, 0xff2a5c9e, 0xff27608a],
    true, Corner.Round, 0.6, 0.3, 0.0, false, false, Grid.Graticule, Bars.Outline, 0.12, false,
    'IBMPlexSans', 'IBMPlexSansSemiBold', 'IBMPlexMono', 1.0, 0.98,
    { knob: Knob.Cap, panels: Panels.Raised, trace: Trace.Line, tint: Tint.Level, screen: 0xff15171a,
      data: [0xff5fbf8a, 0xff8fcc6a, 0xffc8cc5a, 0xffe5b045, 0xffe58a3c, 0xffe0603a] }),
  def('nocturne', 'Nocturne', 'Sunrise, soft cards, pins',
    [0xff050505, 0xff0c0c0d, 0xff161617, 0xff2a2a2c, 0xffebebec, 0xffa2a2a6, 0xff6c6c71,
      0xffffb85e, 0xffec7f8f, 0xffb0b2ec, 0xff140f0a, 0xffffd36e, 0xffff5252, 0xffffb85e,
      0xffec7f8f, 0xffe6cb94, 0xffb5a8dc, 0xffd2d2d4, 0xff6c6c71, 0xffe2e2e2, 0xff121213, 0xff6c6c71],
    [0xffdcbc84, 0xffd99a86, 0xffd49ab4, 0xffaec792, 0xff8cc3cc, 0xffaba6dc, 0xffc8a6d6, 0xff8fc6b8, 0xffb8acdc, 0xff92cbc4, 0xffa9aebb, 0xff9aaee0, 0xffaac6e0],
    false, Corner.Round, 1.6, 0.2, 0.0, false, false, Grid.Dots, Bars.Pins, 0.12, false,
    'SpaceGrotesk', 'SpaceGroteskSemiBold', 'FiraCode', 1.1, 1.04,
    { knob: Knob.Arc, panels: Panels.Cards, trace: Trace.Fill, tint: Tint.Level, screen: 0xff070707,
      data: [0xff7d5a69, 0xffb56b7a, 0xffec7f8f, 0xfff49870, 0xffffb85e, 0xffffd690], customColours: true,
      secondControls: true, details: true }),
];

let currentCats = null;
let currentIndex = -1;

export const numThemes = () => defs.length;
export const themeId = (i) => defs[Math.min(Math.max(0, i), defs.length - 1)].id;
export const themeName = (i) => defs[Math.min(Math.max(0, i), defs.length - 1)].name;
export const defaultThemeId = () => 'nocturne';
export function themeIndex(id) {
  for (let i = 0; i < defs.length; ++i) if (String(id).toLowerCase() === defs[i].id) return i;
  return String(id).toLowerCase() === defaultThemeId() ? 0 : themeIndex(defaultThemeId());
}

export function apply(index) {
  if (typeof index === 'string') index = themeIndex(index);
  index = Math.min(Math.max(0, index), defs.length - 1);
  const d = defs[index];
  currentIndex = index;
  background = C(d.background); panel = C(d.panel); panelRaised = C(d.panelRaised); outline = C(d.outline);
  text = C(d.text); textDim = C(d.textDim); textFaint = C(d.textFaint); accent = C(d.accent); accent2 = C(d.accent2);
  accentBlue = C(d.accentBlue); onAccent = C(d.onAccent); warning = C(d.warning); danger = C(d.danger); selection = C(d.selection);
  paramColour = C(d.param); myBlocksColour = C(d.myBlocks); playingColour = C(d.playing); numberColour = C(d.number);
  emptyColour = C(d.empty); keyWhite = C(d.keyWhite); keyBlack = C(d.keyBlack); keyLine = C(d.keyLine);
  currentCats = d.cats;
  screen = d.screen !== 0 ? C(d.screen) : background;
  const k = d.cats;
  const fromCats = [k.variable, k.phase, k.motion, k.oscillator, k.shaper, k.combiner];
  const given = d.data[0] !== 0;
  dataColours = fromCats.map((c, i) => C(given ? d.data[i] : c));
  Object.assign(style, {
    id: d.id, name: d.name, tagline: d.tagline, light: d.light, corner: d.corner, radiusScale: d.radiusScale, glow: d.glow,
    waveFill: d.waveFill, brackets: d.brackets, scanlines: d.scanlines, grid: d.grid, bars: d.bars, tint: d.tint, knob: d.knob,
    panels: d.panels, trace: d.trace, titleTracking: d.titleTracking, titleMark: d.titleMark, secondControls: d.secondControls,
    details: d.details, sansScale: d.sansScale,
    monoScale: d.monoScale, sans: familyOf(d.sans), sansBold: familyOf(d.sansBold), mono: familyOf(d.mono),
  });
  Font.boldFamily = { [style.sans]: style.sansBold };
}

export const hasCustomColours = () => currentIndex >= 0 && defs[currentIndex].customColours;
export const defaultMainColour = () => (currentIndex >= 0 ? C(defs[currentIndex].accent) : accent);
export const defaultSecondColour = () => (currentIndex >= 0 ? C(defs[currentIndex].accent2) : accent2);

/** main/second: Colour or null (the theme's own). */
export function setCustomColours(main, second) {
  if (!hasCustomColours()) return;
  const d = defs[currentIndex];
  main = !main || main.isTransparent() ? C(d.accent) : main.withAlpha(1.0);
  second = !second || second.isTransparent() ? C(d.accent2) : second.withAlpha(1.0);
  accent = main;
  accent2 = second;
  paramColour = second;
  selection = main; // the selection stroke follows the main colour
  if (main.equals(C(d.accent)) && second.equals(C(d.accent2))) {
    dataColours = d.data.map((v) => C(v));
    paramColour = C(d.param);
    selection = C(d.selection);
  } else {
    dataColours = [second.withMultipliedBrightness(0.7), second.withMultipliedBrightness(0.85), second,
      second.interpolatedWith(main, 0.5), main, main.brighter(0.2)];
  }
}

apply(defaultThemeId());

export function forCategory(c) {
  const k = currentCats;
  switch (c) {
    case Category.Oscillator: return C(k.oscillator);
    case Category.Shaper: return C(k.shaper);
    case Category.Combiner: return C(k.combiner);
    case Category.Motion: return C(k.motion);
    case Category.Phase: return C(k.phase);
    case Category.Spectral: return C(k.spectral);
    case Category.Layer: return C(k.layer);
    case Category.Effect: return C(k.effect);
    case Category.Math: return C(k.math);
    case Category.Logic: return C(k.logic);
    case Category.Operator: return C(k.op);
    case Category.Variable: return C(k.variable);
    case Category.Constant: return C(k.constant);
  }
  return text;
}

export function forNode(n) {
  const lib = Library.instance();
  switch (n.kind) {
    case NodeKind.Number: return numberColour;
    case NodeKind.Param: return paramColour;
    case NodeKind.Empty: return emptyColour;
    case NodeKind.Variable: { const v = lib.variable(n.name); return forCategory(v ? v.category : Category.Variable); }
    case NodeKind.Operator: { const o = lib.operatorFor(n); return forCategory(o ? o.category : Category.Operator); }
    case NodeKind.Call: { const f = lib.function(n.name); return forCategory(f ? f.category : Category.Math); }
  }
  return text;
}

export const kMinUiScale = 0.75;
export const kMaxUiScale = 2.0;
export const kDefaultUiScale = 1.25;

let currentUiScale = kDefaultUiScale;
export const uiScale = () => currentUiScale;
export function setUiScale(s) {
  const n = Number(s);
  currentUiScale = Number.isFinite(n) ? Math.min(kMaxUiScale, Math.max(kMinUiScale, n)) : kDefaultUiScale;
}
export const scaled = (px) => px * currentUiScale;
export const scaledInt = (px) => Math.round(px * currentUiScale);

function fontUnscaled(height, bold = false) { return new Font(bold ? style.sansBold : style.sans, height * 0.75 * style.sansScale, false); }
// Sized by the em square: font (h) has an em of h * 0.75 * sansScale, mono (h) of h * 0.9 * monoScale.
export function font(height, bold = false) { return fontUnscaled(height * currentUiScale, bold); }
export function mono(height) { return new Font(style.mono, height * currentUiScale * 0.9 * style.monoScale, false); }
export function monoCharWidth(f) { return f.getStringWidthFloat('MMMMMMMMMMMMMMMMMMMM') / 20; }

// ---- Shapes ---------------------------------------------------------------------------------
export function boxPath(r, radius) {
  const p = new Path();
  const half = Math.min(r.w, r.h) * 0.5;
  const pill = radius >= half * 0.9 && half > 0;
  switch (style.corner) {
    case Corner.Round: p.addRoundedRectangle(r, Math.min(half, pill ? radius : radius * style.radiusScale)); break;
    case Corner.Sharp: p.addRectangle(r); break;
    case Corner.Chamfer: {
      if (radius < 2.5 || half < 3) { p.addRectangle(r); break; }
      const c = Math.min(half * (pill ? 0.7 : 0.8), pill ? half * 0.7 : Math.min(9, Math.max(2.5, radius * 1.15 * style.radiusScale)));
      const x0 = r.x, y0 = r.y, x1 = r.getRight(), y1 = r.getBottom();
      p.startNewSubPath(x0 + c, y0);
      p.lineTo(pill ? x1 - c : x1, y0);
      if (pill) p.lineTo(x1, y0 + c);
      p.lineTo(x1, y1 - c);
      p.lineTo(x1 - c, y1);
      p.lineTo(pill ? x0 + c : x0, y1);
      if (pill) p.lineTo(x0, y1 - c);
      p.lineTo(x0, y0 + c);
      p.closeSubPath();
      break;
    }
  }
  return p;
}

export function fillBox(g, r, radius, w, h, rad2) {
  if (!(r instanceof Rectangle)) { r = new Rectangle(r, radius, w, h); radius = rad2; }
  if (style.corner === Corner.Round) {
    const half = Math.min(r.w, r.h) * 0.5;
    const pill = radius >= half * 0.9;
    g.fillRoundedRectangle(r, Math.min(half, pill ? radius : radius * style.radiusScale));
  } else g.fillPath(boxPath(r, radius));
}

export function strokeBox(g, r, radius, thickness) { g.strokePath(boxPath(r, radius), new PathStrokeType(thickness)); }

export function strokeGlow(g, p, colour, thickness, glowScale = 1) {
  const glow = style.glow * glowScale;
  const curved = (t) => new PathStrokeType(t, PathStrokeType.curved, PathStrokeType.rounded);
  if (glow > 0.01) {
    g.setColour(colour.withMultipliedAlpha(0.07 * glow)); g.strokePath(p, curved(thickness + 9 * glow));
    g.setColour(colour.withMultipliedAlpha(0.14 * glow)); g.strokePath(p, curved(thickness + 4.5 * glow));
    g.setColour(colour.withMultipliedAlpha(0.3 * glow)); g.strokePath(p, curved(thickness + 1.8 * glow));
  }
  g.setColour(colour);
  g.strokePath(p, curved(thickness));
}

/** data: array-like, read from `offset`. */
export function drawWave(g, area, data, count, scale, colour, thickness, offset = 0) {
  if (!data || count < 2 || scale <= 0) return;
  const p = new Path();
  const midY = area.getCentreY(), halfH = area.h * 0.5;
  for (let i = 0; i <= count; ++i) {
    const v = data[offset + (i % count)];
    const x = area.x + area.w * i / count;
    const y = midY - Math.min(1.2, Math.max(-1.2, v / scale)) * halfH;
    if (i === 0) p.startNewSubPath(x, y); else p.lineTo(x, y);
  }
  strokeGlow(g, p, colour, thickness, area.h < 60 ? 0.4 : 1.0);
}

function titleFont() { return font(11, true).withExtraKerningFactor(style.titleTracking); }

function drawTitleMark(g, c, colour) {
  const s = currentUiScale;
  g.setColour(colour);
  switch (style.corner) {
    case Corner.Chamfer: { const p = new Path(); p.addTriangle(c.x - 2 * s, c.y - 3.5 * s, c.x - 2 * s, c.y + 3.5 * s, c.x + 2.5 * s, c.y); g.fillPath(p); break; }
    case Corner.Sharp: g.fillRect(new Rectangle(5 * s, 5 * s).withCentre(c)); break;
    case Corner.Round: g.fillEllipse(new Rectangle(5 * s, 5 * s).withCentre(c)); break;
  }
}

export function drawSectionTitle(g, area, title, colour = null, mark = true) {
  area = area.clone();
  if (style.titleMark && mark) {
    drawTitleMark(g, new Point(area.x + 2.5 * currentUiScale, area.getCentreY()), accent);
    area.removeFromLeft(scaledInt(10));
  }
  g.setColour(!colour || colour.isTransparent() ? textDim : colour);
  g.setFont(titleFont());
  g.drawText(title.toUpperCase(), area, Justification.centredLeft, true);
}

export function sectionTitleWidth(title, mark = true) {
  return titleFont().getStringWidth(title.toUpperCase()) + (style.titleMark && mark ? scaledInt(10) : 0);
}

export function drawDisclosure(g, box, open, colour) {
  const p = new Path();
  const c = box.getCentre();
  if (open) { p.startNewSubPath(c.x - 3.5, c.y - 1.5); p.lineTo(c.x, c.y + 2); p.lineTo(c.x + 3.5, c.y - 1.5); }
  else { p.startNewSubPath(c.x - 1.5, c.y - 3.5); p.lineTo(c.x + 2, c.y); p.lineTo(c.x - 1.5, c.y + 3.5); }
  g.setColour(colour);
  g.strokePath(p, new PathStrokeType(1.6, PathStrokeType.mitered, PathStrokeType.square));
}

const isGradient = () => style.bars === Bars.Gradient;

export function drawPlotBackground(g, r, radius) {
  g.setColour(screen);
  fillBox(g, r, radius);
  g.saveState();
  g.reduceClipRegion(boxPath(r, radius));
  if (!screen.equals(background) && screen.getPerceivedBrightness() < panel.getPerceivedBrightness()) {
    const shade = Colours.black.withAlpha(style.light ? 0.45 : 0.3);
    g.setGradientFill(new ColourGradient(shade, 0, r.y, shade.withAlpha(0), 0, r.y + 7, false));
    g.fillRect(r.withHeight(7));
    g.setGradientFill(new ColourGradient(shade.withMultipliedAlpha(0.6), r.x, 0, shade.withAlpha(0), r.x + 5, 0, false));
    g.fillRect(r.withWidth(5));
  }
  switch (style.grid) {
    case Grid.Plain: break;
    case Grid.Ruled:
      g.setColour(accentBlue.withAlpha(0.13));
      for (let y = r.y + 12; y < r.getBottom(); y += 12) g.fillRect(r.x, y, r.w, 1);
      if (r.w > 120 && r.h > 30) { g.setColour(accent2.withAlpha(0.35)); g.fillRect(r.x + 22, r.y, 1, r.h); }
      break;
    case Grid.Lines:
      if (isGradient()) {
        g.setGradientFill(new ColourGradient(accent.withAlpha(0.07), r.getCentreX(), r.getCentreY(), accent.withAlpha(0), r.x, r.y, true));
        g.fillRect(r);
        g.setGradientFill(new ColourGradient(accent2.withAlpha(0.05), r.x, r.getBottom(), accent2.withAlpha(0), r.x, r.getCentreY(), false));
        g.fillRect(r);
      } else {
        g.setColour(outline.withAlpha(0.22));
        for (let x = r.x + 24; x < r.getRight(); x += 24) g.fillRect(x, r.y, 1, r.h);
        for (let y = r.y + 24; y < r.getBottom(); y += 24) g.fillRect(r.x, y, r.w, 1);
      }
      break;
    case Grid.Dots:
      g.setColour(outline.brighter(0.15).withAlpha(0.7));
      for (let y = r.y + 8; y < r.getBottom(); y += 16)
        for (let x = r.x + 8; x < r.getRight(); x += 16) g.fillRect(x, y, 1, 1);
      break;
    case Grid.Graticule: {
      g.setGradientFill(new ColourGradient(accent.withAlpha(0.06), r.getCentreX(), r.getCentreY(), accent.withAlpha(0), r.x, r.getCentreY(), true));
      g.fillRect(r);
      g.setColour(outline.withAlpha(0.55));
      const step = Math.max(20, r.w / 20);
      for (let y = r.y + step * 0.5; y < r.getBottom(); y += step * 0.5)
        for (let x = r.x + step * 0.5; x < r.getRight(); x += step * 0.5) g.fillRect(x, y, 1, 1);
      break;
    }
    case Grid.Paper:
      g.setColour(accent.withAlpha(0.05));
      for (let x = r.x + 8; x < r.getRight(); x += 8) g.fillRect(x, r.y, 1, r.h);
      for (let y = r.y + 8; y < r.getBottom(); y += 8) g.fillRect(r.x, y, r.w, 1);
      g.setColour(accent.withAlpha(0.08));
      for (let x = r.x + 40; x < r.getRight(); x += 40) g.fillRect(x, r.y, 1, r.h);
      for (let y = r.y + 40; y < r.getBottom(); y += 40) g.fillRect(r.x, y, r.w, 1);
      break;
  }
  g.restoreState();
}

export function drawPlotOverlay(g, r) {
  if (style.details && r.w > 120 && r.h > 40) {
    // Ruler ticks along the sides and the bottom, on the dot grid's rows and columns; every fourth is longer.
    g.setColour(textFaint.withAlpha(0.45));
    let i = 0;
    for (let y = r.y + 8; y < r.getBottom() - 4; y += 16, ++i) {
      const len = i % 4 === 3 ? 5 : 3;
      g.fillRect(r.x, y, len, 1);
      g.fillRect(r.getRight() - len, y, len, 1);
    }
    i = 0;
    for (let x = r.x + 8; x < r.getRight() - 4; x += 16, ++i) {
      const len = i % 4 === 3 ? 5 : 3;
      g.fillRect(x, r.getBottom() - len, 1, len);
    }
  }
  if (style.scanlines) {
    g.saveState();
    g.reduceClipRegion(r.toNearestInt());
    g.setColour(Colours.black.withAlpha(0.16));
    for (let y = r.y; y < r.getBottom(); y += 3) g.fillRect(r.x, y, r.w, 1);
    g.restoreState();
  }
  if (style.brackets) {
    const len = Math.min(12, r.h * 0.25), inset = 2.5;
    const b = r.reduced(inset);
    const p = new Path();
    const corner = (c, dx, dy) => { p.startNewSubPath(c.x + dx * len, c.y); p.lineTo(c.x, c.y); p.lineTo(c.x, c.y + dy * len); };
    corner(b.getTopLeft(), 1, 1); corner(b.getTopRight(), -1, 1); corner(b.getBottomLeft(), 1, -1); corner(b.getBottomRight(), -1, -1);
    g.setColour(accent.withAlpha(0.55));
    g.strokePath(p, new PathStrokeType(1.5, PathStrokeType.mitered, PathStrokeType.square));
    if (r.w > 200 && r.h > 40) {
      g.setColour(accent.withAlpha(0.25));
      const n = 32;
      for (let i = 1; i < n; ++i) {
        const x = b.x + b.w * i / n;
        const h = i % 8 === 0 ? 6 : (i % 4 === 0 ? 4 : 2);
        g.fillRect(x, b.getBottom() - h, 1, h);
      }
    }
  }
}

export function drawBar(g, bar, colour, t, floorY) {
  switch (style.bars) {
    case Bars.Solid:
      if (style.glow > 0.01) { g.setColour(colour.withMultipliedAlpha(0.18 * style.glow)); g.fillRect(bar.expanded(1.5, 1.5)); }
      g.setColour(colour); g.fillRect(bar);
      break;
    case Bars.Segmented: {
      g.setColour(colour);
      const seg = 3, gap = 1;
      for (let y = floorY; y > bar.y + 0.5; y -= seg + gap) { const top = Math.max(bar.y, y - seg); g.fillRect(bar.x, top, bar.w, y - top); }
      g.setColour(colour.brighter(0.5));
      g.fillRect(bar.x, bar.y, bar.w, Math.min(1.5, bar.h));
      break;
    }
    case Bars.Stem: {
      const cx = bar.getCentreX();
      g.setColour(colour.withMultipliedAlpha(0.8));
      g.fillRect(cx - 0.6, bar.y, 1.2, floorY - bar.y);
      const d = Math.min(6, Math.max(3, bar.w * 0.6));
      g.setColour(colour);
      g.fillEllipse(new Rectangle(d, d).withCentre(new Point(cx, bar.y)));
      break;
    }
    case Bars.Gradient:
      g.setGradientFill(new ColourGradient(colour, 0, bar.y, colour.withMultipliedAlpha(0.18), 0, floorY, false));
      g.fillRect(bar);
      g.setColour(colour.brighter(0.3));
      g.fillRect(bar.x, bar.y, bar.w, Math.min(1.5, bar.h));
      break;
  }
}

function ramp(x) {
  x = Math.min(1, Math.max(0, x)) * (dataColours.length - 1);
  const k = Math.min(dataColours.length - 2, Math.trunc(x));
  return dataColours[k].interpolatedWith(dataColours[k + 1], x - k);
}
export { ramp };

function octaveBand(index) {
  let band = 0;
  for (let h = index + 1; h > 1 && band < dataColours.length - 1; h >>= 1) ++band;
  return band;
}

export function spectrumColour(index, count, level, accentColour) {
  switch (style.tint) {
    case Tint.Octave: return dataColours[octaveBand(index)];
    case Tint.Level: return ramp(level);
  }
  if (isGradient()) return accent.interpolatedWith(accent2, count > 1 ? index / (count - 1) : 0);
  return accentColour;
}

/** bars: [{ height, level, alpha }] */
export function drawSpectrum(g, area, bars, colour, tinted = true) {
  const n = bars.length;
  if (n === 0 || area.isEmpty()) return;
  const barW = area.w / n, floorY = area.getBottom();
  const colourOf = (h) => (tinted ? spectrumColour(h, n, bars[h].level, colour) : colour).withMultipliedAlpha(bars[h].alpha);
  const hClamp = (h) => Math.min(1, Math.max(0, bars[h].height));

  if (style.bars === Bars.Envelope) {
    const line = new Path();
    for (let h = 0; h < n; ++h) {
      const x = area.x + (h + 0.5) * barW, y = floorY - hClamp(h) * area.h;
      if (h === 0) line.startNewSubPath(area.x, y);
      line.lineTo(x, y);
    }
    line.lineTo(area.getRight(), floorY - hClamp(n - 1) * area.h);
    const fill = line.clone();
    fill.lineTo(area.getRight(), floorY); fill.lineTo(area.x, floorY); fill.closeSubPath();
    let grad;
    if (tinted && style.tint === Tint.Level) {
      grad = new ColourGradient(ramp(0), 0, floorY, ramp(1), 0, area.y, false);
      for (let i = 1; i < dataColours.length - 1; ++i) grad.addColour(i / (dataColours.length - 1), dataColours[i]);
    } else if (tinted && style.tint === Tint.Octave) {
      grad = new ColourGradient(dataColours[0], area.x, 0, dataColours[dataColours.length - 1], area.getRight(), 0, false);
      for (let band = 1; band < dataColours.length - 1; ++band) grad.addColour(Math.min(1, Math.max(0, ((1 << band) - 1) / n)), dataColours[band]);
    } else grad = new ColourGradient(colour, 0, area.y, colour, 0, floorY, false);
    const faded = new ColourGradient(Colours.black, 0, 0, Colours.black, 0, 0);
    Object.assign(faded, grad); faded.stops = grad.stops.map((s) => ({ p: s.p, c: s.c }));
    faded.multiplyOpacity(0.22);
    g.setGradientFill(faded); g.fillPath(fill);
    for (let h = 0; h < n; ++h) {
      const height = hClamp(h) * area.h;
      if (height < 1) continue;
      const x = area.x + (h + 0.5) * barW;
      g.setColour(colourOf(h).withMultipliedAlpha(0.35));
      g.fillRect(x - 0.5, floorY - height, 1, height);
    }
    g.setGradientFill(grad);
    g.strokePath(line, new PathStrokeType(1.6, PathStrokeType.curved, PathStrokeType.rounded));
    for (let h = 0; h < n; ++h) {
      const height = hClamp(h) * area.h;
      if (height < 1) continue;
      const d = Math.min(4.5, Math.max(2.5, barW * 0.35));
      g.setColour(colourOf(h));
      g.fillEllipse(new Rectangle(d, d).withCentre(new Point(area.x + (h + 0.5) * barW, floorY - height)));
    }
    return;
  }

  if (style.bars === Bars.Leds) {
    const d = Math.min(6, Math.max(2, barW - 3));
    const step = d + Math.max(1.5, d * 0.35);
    const rows = Math.max(1, Math.trunc(area.h / step));
    for (let h = 0; h < n; ++h) {
      const cx = area.x + (h + 0.5) * barW;
      const lit = hClamp(h) * rows;
      const c = colourOf(h);
      for (let row = 0; row < rows; ++row) {
        const led = new Rectangle(d, d).withCentre(new Point(cx, floorY - step * (row + 0.5)));
        if (row + 0.5 <= lit) g.setColour(tinted && style.tint === Tint.Level ? ramp(row / Math.max(1, rows - 1)).withMultipliedAlpha(bars[h].alpha) : c);
        else g.setColour(outline.withAlpha(style.light ? 0.5 : 0.35));
        g.fillRoundedRectangle(led, d * 0.3);
      }
    }
    return;
  }

  for (let h = 0; h < n; ++h) {
    const height = hClamp(h) * area.h;
    if (height <= 0.5) continue;
    const gap = style.bars === Bars.Pins ? 0 : 1; // space between neighbouring bars
    const bar = new Rectangle(area.x + h * barW + gap * 0.5, floorY - height, Math.max(1, barW - gap), height);
    const c = colourOf(h);
    const t = n > 1 ? h / (n - 1) : 0;
    switch (style.bars) {
      case Bars.Outline:
        g.setColour(c.withMultipliedAlpha(0.14)); g.fillRect(bar);
        g.setColour(c); g.drawRect(bar, 1);
        g.fillRect(bar.x, bar.y, bar.w, Math.min(2, bar.h));
        break;
      case Bars.Pins: {
        const cx = bar.getCentreX();
        const w = Math.max(1.5, barW);
        g.setGradientFill(new ColourGradient(c.withMultipliedAlpha(0.3), 0, bar.y, c.withMultipliedAlpha(0.02), 0, floorY, false));
        g.fillRect(new Rectangle(cx - w * 0.5, bar.y, w, height));
        g.setColour(c.withMultipliedAlpha(0.55));
        g.fillRect(cx - 0.5, bar.y, 1, height);
        const d = Math.min(5, Math.max(2.5, barW * 0.4));
        g.setColour(c);
        g.fillEllipse(new Rectangle(d, d).withCentre(new Point(cx, bar.y)));
        break;
      }
      case Bars.Hairline: {
        const cx = bar.getCentreX();
        g.setColour(c);
        g.fillRect(cx - 0.5, bar.y, 1, height);
        g.fillRect(cx - Math.min(3, barW * 0.35), bar.y, Math.min(6, barW * 0.7), 1.5);
        break;
      }
      default: drawBar(g, bar, c, t, floorY);
    }
  }
}

/** d: { wave, offset, count, scale, frames, numFrames, frame } (frames: all frames, each `count` long). */
export function drawTrace(g, cycle, d, colour) {
  if (!d.wave || d.count < 2 || d.scale <= 0) return;
  const off = d.offset || 0;
  const midY = cycle.getCentreY(), halfH = cycle.h * 0.5;
  const yFor = (v) => midY - Math.min(1.2, Math.max(-1.2, v / d.scale)) * halfH;
  const pathFor = (w, o) => {
    const p = new Path();
    for (let i = 0; i <= d.count; ++i) {
      const x = cycle.x + cycle.w * i / d.count, y = yFor(w[o + (i % d.count)]);
      if (i === 0) p.startNewSubPath(x, y); else p.lineTo(x, y);
    }
    return p;
  };
  const main = pathFor(d.wave, off);
  const area = main.clone();
  area.lineTo(cycle.getRight(), midY); area.lineTo(cycle.x, midY); area.closeSubPath();
  switch (style.trace) {
    case Trace.Line: break;
    case Trace.Fill: {
      const grad = new ColourGradient(colour.withAlpha(0.42), 0, cycle.y, colour.withAlpha(0.42), 0, cycle.getBottom(), false);
      grad.addColour(0.5, colour.withAlpha(0.04));
      g.setGradientFill(grad); g.fillPath(area);
      break;
    }
    case Trace.Split:
      for (let half = 0; half < 2; ++half) {
        g.saveState();
        g.reduceClipRegion((half === 0 ? cycle.withBottom(midY) : cycle.withTop(midY)).expanded(4, 0).toNearestInt());
        const c = half === 0 ? colour : accent2;
        g.setColour(c.withAlpha(0.2)); g.fillPath(area);
        g.setColour(c); g.strokePath(main, new PathStrokeType(2, PathStrokeType.curved, PathStrokeType.rounded));
        g.restoreState();
      }
      return;
    case Trace.Ghosts:
      if (d.frames && d.numFrames > 1) {
        const step = Math.max(1, Math.trunc(d.numFrames / 24));
        for (let k = 6; k >= 1; --k)
          for (const dir of [-1, 1]) {
            const f = d.frame + dir * k * step;
            if (f < 0 || f >= d.numFrames) continue;
            const c = dir < 0 ? accent2 : colour;
            g.setColour(c.withAlpha(0.32 * (1 - k / 7)));
            g.strokePath(pathFor(d.frames, f * d.count), new PathStrokeType(1));
          }
      }
      break;
    case Trace.Samples: {
      const samples = 48;
      for (let s = 0; s < samples; ++s) {
        const x = cycle.x + cycle.w * (s + 0.5) / samples;
        const y = yFor(d.wave[off + Math.trunc((s + 0.5) / samples * d.count) % d.count]);
        g.setColour(accent2.withAlpha(0.55)); g.fillRect(x - 0.5, Math.min(y, midY), 1, Math.abs(y - midY));
        g.setColour(accent2); g.fillEllipse(new Rectangle(4.5, 4.5).withCentre(new Point(x, y)));
      }
      g.setColour(colour);
      g.strokePath(main, new PathStrokeType(1.4, PathStrokeType.curved, PathStrokeType.rounded));
      return;
    }
  }
  strokeGlow(g, main, colour, 2, 1);
}

/** A machined edge: a faint line of the main colour along the top of a card, fading out towards its corners. */
function drawLitEdge(g, r, radius) {
  const inset = Math.min(r.w * 0.25, radius * style.radiusScale);
  const line = new Rectangle(r.x + inset, r.y + 1, r.w - inset * 2, 1);
  if (line.w < 8) return;
  const lit = accent.withAlpha(0.16);
  const grad = new ColourGradient(lit.withAlpha(0), line.x, 0, lit.withAlpha(0), line.getRight(), 0, false);
  grad.addColour(0.2, lit); grad.addColour(0.8, lit);
  g.setGradientFill(grad);
  g.fillRect(line);
}

/** A faint shine of the main colour washing down from the top of a card, as if lit from above. */
function drawShine(g, r, radius) {
  g.saveState();
  g.reduceClipRegion(boxPath(r, radius));
  const h = Math.min(r.h * 0.7, 90);
  g.setGradientFill(new ColourGradient(accent.withAlpha(0.06), 0, r.y, accent.withAlpha(0), 0, r.y + h, false));
  g.fillRect(r.withHeight(h));
  g.restoreState();
}

export function drawPanel(g, bounds, edges = 0) {
  const r = bounds.toFloat();
  switch (style.panels) {
    case Panels.Flat: g.setColour(panel); g.fillRect(bounds); break;
    case Panels.Cards: {
      g.setColour(background); g.fillRect(bounds);
      const card = r.reduced(2.5);
      g.setColour(Colours.black.withAlpha(style.light ? 0.06 : 0.3)); fillBox(g, card.translated(0, 1.5), 9);
      g.setColour(panel); fillBox(g, card, 9);
      if (style.details) drawShine(g, card, 9);
      g.setColour(outline.withAlpha(0.55)); strokeBox(g, card.reduced(0.5), 9, 1);
      if (style.details) drawLitEdge(g, card, 9);
      break;
    }
    case Panels.Wells: {
      g.setColour(panel); g.fillRect(bounds);
      const shade = Colours.black.withAlpha(style.light ? 0.1 : 0.45);
      g.setGradientFill(new ColourGradient(shade, 0, r.y, shade.withAlpha(0), 0, r.y + 9, false)); g.fillRect(r.withHeight(9));
      g.setGradientFill(new ColourGradient(shade.withMultipliedAlpha(0.6), r.x, 0, shade.withAlpha(0), r.x + 6, 0, false)); g.fillRect(r.withWidth(6));
      g.setColour(Colours.white.withAlpha(style.light ? 0.5 : 0.04)); g.fillRect(r.x, r.getBottom() - 1, r.w, 1);
      break;
    }
    case Panels.Rules: g.setColour(background); g.fillRect(bounds); g.setColour(outline); g.fillRect(r.x, r.y, r.w, 1); break;
    case Panels.Raised:
      g.setGradientFill(new ColourGradient(panelRaised, 0, r.y, panel, 0, r.getBottom(), false)); g.fillRect(bounds);
      g.setColour(Colours.white.withAlpha(style.light ? 0.6 : 0.07)); g.fillRect(r.x, r.y, r.w, 1); g.fillRect(r.x, r.y, 1, r.h);
      g.setColour(Colours.black.withAlpha(style.light ? 0.22 : 0.5)); g.fillRect(r.x, r.getBottom() - 1, r.w, 1); g.fillRect(r.getRight() - 1, r.y, 1, r.h);
      break;
  }
}

export function drawGroup(g, r, radius) {
  switch (style.panels) {
    case Panels.Flat: g.setColour(panelRaised); fillBox(g, r, radius); break;
    case Panels.Cards:
      g.setColour(panelRaised); fillBox(g, r, radius); g.setColour(outline.withAlpha(0.5)); strokeBox(g, r.reduced(0.5), radius, 1);
      if (style.details) drawLitEdge(g, r, radius);
      break;
    case Panels.Wells: {
      g.setColour(style.light ? panel.darker(0.04) : background); fillBox(g, r, radius);
      g.saveState();
      g.reduceClipRegion(boxPath(r, radius));
      const shade = Colours.black.withAlpha(style.light ? 0.12 : 0.5);
      g.setGradientFill(new ColourGradient(shade, 0, r.y, shade.withAlpha(0), 0, r.y + 6, false)); g.fillRect(r.withHeight(6));
      g.setColour(Colours.white.withAlpha(style.light ? 0.6 : 0.05)); g.fillRect(r.x, r.getBottom() - 1, r.w, 1);
      g.restoreState();
      break;
    }
    case Panels.Rules: g.setColour(outline); g.fillRect(r.x, r.y, 1, r.h); break;
    case Panels.Raised:
      g.setGradientFill(new ColourGradient(panelRaised.brighter(style.light ? 0.04 : 0.06), 0, r.y, panelRaised.darker(0.05), 0, r.getBottom(), false));
      fillBox(g, r, radius);
      g.setColour(Colours.white.withAlpha(style.light ? 0.7 : 0.08)); g.fillRect(r.x + radius * 0.5, r.y, r.w - radius, 1);
      g.setColour(Colours.black.withAlpha(style.light ? 0.25 : 0.55)); strokeBox(g, r.reduced(0.5), radius, 1);
      break;
  }
}

const onCircle = (c, r, a) => new Point(c.x + r * Math.sin(a), c.y - r * Math.cos(a));
export { onCircle as pointOnCircumference };

export function drawLogoMark(g, area, c1, c2) {
  const s = Math.min(area.w, area.h);
  const box = area.withSizeKeepingCentre(s, s);
  const c = box.getCentre();
  const R = s * 0.40;
  const line = Math.max(1.2, s * 0.055);
  const grad = new ColourGradient(c1, box.x, box.getBottom(), c2, box.getRight(), box.y, false);
  const ring = new Path(); ring.addEllipse(c.x - R, c.y - R, R * 2, R * 2);
  const ticks = new Path();
  for (let q = 0; q < 4; ++q) {
    const a = Math.PI / 2 * q;
    const p0 = onCircle(c, R + line * 0.9, a), p1 = onCircle(c, R + line * 2.6, a);
    ticks.startNewSubPath(p0.x, p0.y); ticks.lineTo(p1.x, p1.y);
  }
  const wave = new Path();
  const amp = R * 0.56;
  for (let i = 0; i <= 48; ++i) {
    const t = i / 48;
    const x = c.x - R + 2 * R * t, y = c.y - amp * Math.sin(2 * Math.PI * t);
    if (i === 0) wave.startNewSubPath(x, y); else wave.lineTo(x, y);
  }
  const dot = new Point(c.x - R * 0.5, c.y - amp);
  g.setGradientFill(grad);
  g.strokePath(ring, new PathStrokeType(line * 0.75));
  if (s >= 20) g.strokePath(ticks, new PathStrokeType(line * 0.75, PathStrokeType.mitered, PathStrokeType.butt));
  g.setGradientFill(grad);
  g.strokePath(wave, new PathStrokeType(line * 1.25, PathStrokeType.curved, PathStrokeType.rounded));
  if (s >= 20) {
    const ctx = g.ctx;
    g.setColour(c2.withAlpha(0.8));
    ctx.save(); ctx.setLineDash([line * 0.9, line * 0.9]); ctx.strokeStyle = g.fillStyle(); ctx.lineWidth = line * 0.6;
    ctx.beginPath(); ctx.moveTo(dot.x, dot.y); ctx.lineTo(dot.x, c.y); ctx.stroke(); ctx.restore();
  }
  const d = line * 2;
  g.setColour(c2);
  g.fillEllipse(new Rectangle(d, d).withCentre(dot));
}

function measureWordmark(height) {
  const w = {
    bold: fontUnscaled(height * 0.62, true).withExtraKerningFactor(0.02),
    light: fontUnscaled(height * 0.62, false).withExtraKerningFactor(0.02),
    sup: fontUnscaled(height * 0.4, true),
  };
  w.wFunction = w.bold.getStringWidthFloat('Function');
  w.wDesigner = w.light.getStringWidthFloat('Designer');
  w.wSup = w.sup.getStringWidthFloat('2');
  return w;
}

export function drawLogo(g, area) {
  const h = area.h;
  const markSize = h * 0.78;
  drawLogoMark(g, area.withWidth(markSize).withSizeKeepingCentre(markSize, markSize), accent, accent2);
  const w = measureWordmark(h);
  let x = area.x + markSize + h * 0.3;
  const row = area.withX(x).withWidth(area.getRight() - x);
  g.setColour(text); g.setFont(w.bold); g.drawText('Function', row, Justification.centredLeft, false);
  x += w.wFunction;
  g.setColour(textDim); g.setFont(w.light); g.drawText('Designer', row.withX(x).withWidth(area.getRight() - x), Justification.centredLeft, false);
  x += w.wDesigner + 1.5;
  g.setColour(accent); g.setFont(w.sup);
  g.drawText('2', new Rectangle(x, area.y + h * 0.12, w.wSup + 4, h * 0.45), Justification.centredLeft, false);
  x += w.wSup;
  return x - area.x;
}

export function logoWidth(height) {
  const w = measureWordmark(height);
  return height * 0.78 + height * 0.3 + w.wFunction + w.wDesigner + 1.5 + w.wSup;
}

export function drawHeaderRule(g, line) {
  g.setColour(outline);
  g.fillRect(line.withHeight(1));
  if (isGradient()) {
    const grad = new ColourGradient(accent.withAlpha(0), line.x, 0, accent.withAlpha(0), line.getRight(), 0, false);
    grad.addColour(0.15, accent.withAlpha(0.8)); grad.addColour(0.5, accent2.withAlpha(0.6)); grad.addColour(0.85, accent.withAlpha(0));
    g.setGradientFill(grad); g.fillRect(line.withHeight(1));
  } else if (style.brackets) {
    g.setColour(accent); g.fillRect(line.x, line.y - 1, 180, 2);
    g.setColour(accent.withAlpha(0.35));
    for (let x = line.x + 190; x < line.getRight(); x += 8) g.fillRect(x, line.y - 2, 1, Math.trunc((x - line.x) / 8) % 8 === 0 ? 3 : 2);
  } else if (style.grid === Grid.Dots) {
    // A short lit segment under the logo: the main colour, or the second colour warming into the main one.
    if (style.secondControls) g.setGradientFill(new ColourGradient(accent2, line.x, 0, accent, line.x + 40, 0, false));
    else g.setColour(accent);
    g.fillRect(line.x, line.y - 1, 40, 2);
  } else if (style.glow > 0.01) {
    g.setGradientFill(new ColourGradient(accent.withAlpha(0.5), line.x, 0, accent.withAlpha(0), line.getRight() * 0.6, 0, false));
    g.fillRect(line.withHeight(1));
  }
}
