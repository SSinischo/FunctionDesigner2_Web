// Port of src/ui/PalettePreview.{h,cpp}: the rich preview card shown when hovering over a palette block.
import * as theme from './theme.js';
import { Component } from './juce/component.js';
import { Rectangle, Point } from './juce/geometry.js';
import { Colours } from './juce/colour.js';
import { Path, PathStrokeType, Justification } from './juce/graphics.js';
import { TextLayout } from './juce/widgets.js';
import { findPaletteGroup, drawPaletteIcon } from './palette.js';
import { compileProgram, runProgram, fillDrawnRegisters, randomForIndex, RegPhase, RegFrame, RegHarmonic, RegRand } from '../core/compiler.js';
import { Library, CycleFx } from '../core/library.js';
import { parseFormula } from '../core/parser.js';
import { formatNumber, toText } from '../core/printer.js';
import { NodeKind, cloneTree, Slot } from '../core/node.js';
import { InsertKind } from '../core/edits.js';
import { curvePreset, curveValue, CurvePreset, CurveShape } from '../core/curve.js';
import { Ref } from '../core/util.js';

const kCardWidth = 356, kPadX = 14, kPadY = 12, kPlotHeight = 104, kGaugeHeight = 52, kHoverDelayMs = 170, kCurveSamples = 160;
const Kind = Object.freeze({ None: 0, Curves: 1, Bars: 2, RangeGauge: 3 });

function evalExpr(expr, count, overFrame = false, fixedFrame = 0) {
  const parsed = parseFormula(expr);
  if (!parsed.ok()) return [];
  const prog = compileProgram(parsed.root, new Map());
  const regs = new Float64Array(prog.numRegisters * count);
  for (let i = 0; i < count; ++i) {
    const t = count > 1 ? i / (count - 1) : 0;
    regs[RegPhase * count + i] = overFrame ? 0 : t;
    regs[RegFrame * count + i] = overFrame ? t : fixedFrame;
    regs[RegHarmonic * count + i] = 1;
    regs[RegRand * count + i] = randomForIndex(i);
  }
  if (prog.usesDrawn) fillDrawnRegisters(prog, regs, count, false);
  runProgram(prog, regs, count);
  const out = new Array(count);
  const src = prog.outRegister * count;
  for (let i = 0; i < count; ++i) out[i] = Number.isFinite(regs[src + i]) ? regs[src + i] : NaN;
  return out;
}

function evalMathCurve(exprWithX, x0, x1, count) {
  const parsed = parseFormula(exprWithX);
  if (!parsed.ok()) return [];
  const out = new Array(count);
  for (let i = 0; i < count; ++i) {
    const t = count > 1 ? i / (count - 1) : 0;
    const prog = compileProgram(parsed.root, new Map([['x', x0 + (x1 - x0) * t]]));
    const regs = new Float64Array(prog.numRegisters);
    regs[RegPhase] = t;
    regs[RegHarmonic] = 1;
    runProgram(prog, regs, 1);
    const v = regs[prog.outRegister];
    out[i] = Number.isFinite(v) ? v : NaN;
  }
  return out;
}

function evalHarmonics(expr, count) {
  const parsed = parseFormula(expr);
  if (!parsed.ok()) return [];
  const prog = compileProgram(parsed.root, new Map());
  const regs = new Float64Array(prog.numRegisters * count);
  for (let i = 0; i < count; ++i) {
    regs[RegPhase * count + i] = count > 1 ? i / (count - 1) : 0;
    regs[RegHarmonic * count + i] = i + 1;
    regs[RegRand * count + i] = randomForIndex(i);
  }
  runProgram(prog, regs, count, true);
  const out = new Array(count);
  const src = prog.outRegister * count;
  for (let i = 0; i < count; ++i) out[i] = Number.isFinite(regs[src + i]) ? Math.min(1.5, Math.max(0, regs[src + i])) : 0;
  return out;
}

function fillEmptiesWithSine(slot) {
  if (!slot.v) return;
  if (slot.v.kind === NodeKind.Empty) { const s = parseFormula('sine()'); if (s.ok()) slot.v = s.root; return; }
  const n = slot.v;
  for (let i = 0; i < n.children.length; ++i) fillEmptiesWithSine(new Slot(n.children, i));
}

function makeWrappedText(text, font, colour, width, lineSpacing = 2) {
  return TextLayout.create([{ text, font, colour }], width, Justification.topLeft, lineSpacing);
}

const entryKey = (e) => e.group + '|' + e.label + '|' + e.item.kind + '|' + e.item.name + '|' + e.userBlock;
const newCurve = () => ({ y: [], colour: theme.text, thickness: 2, dashed: false, stepped: false, fillUnder: false, label: '' });
const newPlot = () => ({ kind: Kind.None, caption: '', xLabelLeft: '', xLabelRight: '', yLabelTop: '', yLabelBottom: '', yMin: -1.15, yMax: 1.15,
  curves: [], refs: [], bars: [], barMarker: -1, rangeMin: 0, rangeMax: 1, rangeValue: 0.5 });

function dashedStroke(g, path, dashes, thickness) {
  const ctx = g.ctx;
  ctx.save();
  ctx.setLineDash(dashes);
  ctx.strokeStyle = g.fillStyle();
  new PathStrokeType(thickness, PathStrokeType.curved, PathStrokeType.rounded).apply(ctx);
  path.trace(ctx);
  ctx.stroke();
  ctx.restore();
}

export class PalettePreviewCard extends Component {
  constructor(proc) {
    super('palettePreview');
    this.proc = proc;
    this.pendingEntry = null; this.pendingAnchor = new Rectangle(); this.pendingPaletteRight = 0;
    this.content = null; this.hasContent = false;
    this.setInterceptsMouseClicks(false, false);
    this.setVisible(false);
  }

  showFor(entry, anchorInParent, paletteRightX, immediate = false) {
    const newKey = entryKey(entry);
    const alreadyVisible = this.isVisible();
    const sameItem = this.hasContent && this.content.key === newKey;
    this.pendingEntry = entry; this.pendingAnchor = anchorInParent; this.pendingPaletteRight = paletteRightX;
    if (immediate || alreadyVisible) {
      this.stopTimer();
      if (!sameItem || !alreadyVisible) this.applyPending(); else this.positionCard(this.getWidth(), this.getHeight());
      return;
    }
    this.startTimer(kHoverDelayMs);
  }
  clear() { this.stopTimer(); this.pendingEntry = null; if (this.isVisible()) this.setVisible(false); }
  timerCallback() { this.stopTimer(); this.applyPending(); }
  applyPending() {
    if (!this.pendingEntry) return;
    this.content = this.buildContent(this.pendingEntry);
    this.hasContent = true;
    const cardW = theme.scaledInt(kCardWidth);
    this.positionCard(cardW, this.computeHeight(cardW));
    this.setVisible(true);
    this.toFront();
    this.repaint();
  }
  positionCard(width, height) {
    const parent = this.parent;
    if (!parent) { this.setBounds(0, 0, width, height); return; }
    const margin = 8;
    const maxW = Math.max(240, parent.getWidth() - margin * 2);
    const w = Math.min(width, maxW);
    const h = Math.min(height, Math.max(120, parent.getHeight() - margin * 2));
    let x = this.pendingPaletteRight + 8;
    if (x + w > parent.getWidth() - margin) x = Math.max(margin, this.pendingAnchor.x - w - 8);
    let y = this.pendingAnchor.getCentreY() - Math.trunc(h / 2);
    y = Math.min(Math.max(margin, parent.getHeight() - h - margin), Math.max(margin, y));
    this.setBounds(x, y, w, h);
  }

  buildContent(entry) {
    const lib = Library.instance(), doc = this.proc.document();
    const c = { key: entryKey(entry), title: entry.label, signature: '', groupName: entry.group, colour: entry.colour, icon: 0, hasIcon: false,
      description: '', inputs: [], formulaLabel: '', formula: '', usageHint: '', plot: newPlot() };
    const grp = findPaletteGroup(entry.group);
    if (grp) { c.icon = grp.icon; c.hasIcon = true; }
    if (entry.newParameter) {
      c.title = 'New Parameter';
      c.signature = 'Adds a controllable knob';
      c.description = 'Create a named parameter with a knob in the Parameters panel (automatable by your DAW as Param 1..16). '
        + 'Tip: right-click any number in the tree and choose Make parameter.';
      c.usageHint = 'Click to create a new parameter knob';
      return c;
    }
    if (entry.userBlock >= 0 && entry.userBlock < doc.userBlocks.length) {
      const ub = doc.userBlocks[entry.userBlock];
      const wraps = entry.item.wrapsByDefault();
      c.title = ub.name;
      c.signature = wraps ? 'Saved block (wraps selection)' : 'Saved block (replaces selection)';
      c.description = wraps ? 'Your custom block. Dropping it onto a node fills its first empty slot (_) with that node.'
        : 'Your custom saved formula snippet. Dropping it onto a node replaces it.';
      c.formulaLabel = 'FORMULA';
      c.formula = ub.formula;
      c.usageHint = wraps ? 'Click: wrap selected  •  Drag: drop  •  Right-click: delete' : 'Click: replace selected  •  Drag: drop  •  Right-click: delete';
      c.plot = this.buildPlot(entry);
      return c;
    }
    switch (entry.item.kind) {
      case InsertKind.Function: {
        const f = lib.function(entry.item.name);
        if (f) {
          c.title = f.name; c.signature = f.signature(); c.description = f.description;
          for (const a of f.args) c.inputs.push({ name: a.name, defaultExpr: a.defaultExpr, description: a.description });
          if (f.isBlock()) { c.formulaLabel = 'INSIDE THE BOX'; c.formula = f.body; }
        }
        break;
      }
      case InsertKind.Operator: {
        const o = lib.binaryOperator(entry.item.name) || lib.unaryOperator(entry.item.name);
        if (o) {
          c.title = o.label;
          c.signature = o.arity === 1 ? o.display + ' x' : 'a ' + o.display + ' b';
          c.description = o.description;
          for (const a of o.args) c.inputs.push({ name: a.name, defaultExpr: a.defaultExpr, description: a.description });
        }
        break;
      }
      case InsertKind.Variable: {
        const v = lib.variable(entry.item.name);
        if (v) {
          c.title = v.name;
          if (v.isConstant) c.signature = 'Constant  ≈  ' + v.value.toFixed(5);
          else if (v.live) c.signature = 'Live input (follows MIDI)';
          else c.signature = 'Built-in variable';
          c.description = v.description;
        }
        break;
      }
      case InsertKind.Number:
        c.title = entry.label;
        c.signature = 'Constant number';
        c.description = 'A fixed numeric value (' + entry.label + '). Double-click it in the tree to edit the number, '
          + 'or right-click > Make parameter to turn it into a knob.';
        break;
      case InsertKind.Param: {
        const slotIdx = doc.slotIndex(entry.item.name);
        c.title = entry.label;
        if (slotIdx >= 0) {
          const s = doc.state.slots[slotIdx];
          c.signature = 'Range ' + formatNumber(s.minValue) + ' to ' + formatNumber(s.maxValue) + '   (Param ' + (slotIdx + 1) + ')';
        } else c.signature = 'User parameter';
        c.description = 'Controlled by its knob in the Parameters panel. Drag it into any input to modulate that part of your formula.';
        break;
      }
    }
    c.usageHint = entry.item.wrapsByDefault() ? 'Click: wrap selected  •  Drag: drop on node  •  Alt: replace'
      : 'Click: replace selected  •  Drag: drop on node';
    c.plot = this.buildPlot(entry);
    return c;
  }

  buildPlot(entry) {
    const p = newPlot();
    const col = entry.colour;
    const dimRef = theme.textDim.withAlpha(0.45);
    const altCol = col.withRotatedHue(0.12).brighter(0.15);
    const zeroCol = theme.outline.brighter(0.18);
    const addZero = () => p.refs.push({ horizontal: true, value: 0, colour: zeroCol, label: '' });
    const addWaveCurve = (expr, c, thick, dashed, stepped, fill, label, overFrame = false, fixedFrame = 0) => {
      const cv = { y: evalExpr(expr, kCurveSamples, overFrame, fixedFrame), colour: c, thickness: thick, dashed, stepped, fillUnder: fill, label };
      if (cv.y.length) p.curves.push(cv);
    };
    const addMath = (expr, x0, x1, c, thick, dashed, stepped, fill, label) => {
      const cv = { y: evalMathCurve(expr, x0, x1, kCurveSamples), colour: c, thickness: thick, dashed, stepped, fillUnder: fill, label };
      if (cv.y.length) p.curves.push(cv);
    };
    const setWaveAxes = (caption, yLo = -1.18, yHi = 1.18) => {
      p.kind = Kind.Curves;
      p.caption = caption;
      p.xLabelLeft = '0';
      p.xLabelRight = 'phase 1';
      const standardBipolar = Math.abs(yHi - 1.18) < 0.05 && Math.abs(yLo + 1.18) < 0.05;
      p.yLabelTop = standardBipolar ? '+1' : '+' + yHi.toFixed(1);
      p.yLabelBottom = standardBipolar ? '-1' : yLo.toFixed(1);
      p.yMin = yLo;
      p.yMax = yHi;
      addZero();
    };

    // ---- User blocks ------------------------------------------------------------
    if (entry.userBlock >= 0 && entry.item.snippet != null)
    {
        const cloned = new Ref(cloneTree(entry.item.snippet, true));
        fillEmptiesWithSine(cloned);
        const expr = toText(cloned.v);
        setWaveAxes(entry.item.wrapsByDefault() ? "Applied to sine()" : "Waveform preview");
        if (entry.item.wrapsByDefault())
            addWaveCurve("sine()", dimRef, 1.3, true, false, false, "in");
        addWaveCurve(expr, col, 2.2, false, false, true, entry.label);
        return p;
    }

    // ---- Parameters -------------------------------------------------------------
    if (entry.item.kind == InsertKind.Param)
    {
        const doc = this.proc.document();
        const idx = doc.slotIndex(entry.item.name);
        if (idx >= 0)
        {
            const s = doc.state.slots[idx];
            p.kind = Kind.RangeGauge;
            p.rangeMin = s.minValue;
            p.rangeMax = s.maxValue;
            p.rangeValue = this.proc.parameterValue(idx);
            p.caption = "Current value";
        }
        return p;
    }

    // ---- Numbers ----------------------------------------------------------------
    if (entry.item.kind == InsertKind.Number)
    {
        const v = entry.item.value;
        const top = v > 1.0 ? 2.5 : 1.2;
        p.kind = Kind.Curves;
        p.caption = "Constant level = " + entry.label;
        p.xLabelLeft = "0";
        p.xLabelRight = "1";
        p.yLabelTop = v > 1.0 ? "2.5" : "1.2";
        p.yLabelBottom = "0";
        p.yMin = -0.15;
        p.yMax = top;
        addZero();
        if (v > 1.0)
            p.refs.push({ horizontal: true, value: 1.0, colour: dimRef, label: '' });
        const cv = newCurve();
        cv.y = new Array(kCurveSamples).fill(v);
        cv.colour = col;
        cv.thickness = 2.2;
        cv.fillUnder = true;
        cv.label = entry.label;
        p.curves.push(cv);
        return p;
    }

    const name = entry.item.name;

    // ---- Variables & Constants --------------------------------------------------
    if (entry.item.kind == InsertKind.Variable)
    {
        if (name == "phase")
        {
            p.kind = Kind.Curves;
            p.caption = "Ramps 0 → 1 across one cycle";
            p.xLabelLeft = "start";
            p.xLabelRight = "end";
            p.yLabelTop = "1";
            p.yLabelBottom = "0";
            p.yMin = -0.12;
            p.yMax = 1.15;
            addZero();
            addWaveCurve("phase", col, 2.2, false, false, true, "phase");
        }
        else if (name == "frame")
        {
            p.kind = Kind.Curves;
            p.caption = "Ramps 0 → 1 across wavetable frames";
            p.xLabelLeft = "frame 0";
            p.xLabelRight = "frame 1";
            p.yLabelTop = "1";
            p.yLabelBottom = "0";
            p.yMin = -0.12;
            p.yMax = 1.15;
            addZero();
            for (const m of [ 0.25, 0.5, 0.75 ])
                p.refs.push({ horizontal: false, value: m, colour: zeroCol.withAlpha(0.5), label: '' });
            addWaveCurve("frame", col, 2.2, false, false, true, "frame", true);
        }
        else if (name == "harmonic")
        {
            p.kind = Kind.Bars;
            p.caption = "Harmonic index: 1, 2, 3, ...";
            p.xLabelLeft = "h1";
            p.xLabelRight = "h16";
            p.yLabelTop = "16";
            p.yLabelBottom = "0";
            for (let i = 1; i <= 16; ++i)
                p.bars.push(i / 16.0);
        }
        else if (name == "drawn")
        {
            p.kind = Kind.Bars;
            p.caption = "Your hand-drawn harmonic levels";
            p.xLabelLeft = "h1";
            p.xLabelRight = "h16";
            p.yLabelTop = "1";
            p.yLabelBottom = "0";
            p.bars = [ 0.95, 0.45, 0.75, 0.20, 0.62, 0.12, 0.42, 0.08, 0.30, 0.15, 0.22, 0.05, 0.18, 0.0, 0.10, 0.04 ];
        }
        else if (name == "curve")
        {
            p.kind = Kind.Curves;
            p.caption = "A curve you draw: here, the start and end but not the middle";
            p.xLabelLeft = "frame 0";
            p.xLabelRight = "frame 1";
            p.yLabelTop = "1";
            p.yLabelBottom = "0";
            p.yMin = -0.12;
            p.yMax = 1.15;
            addZero();
            const example = curvePreset(CurvePreset.Edges, 0.5, CurveShape.Smooth);
            const cv = newCurve();
            for (let i = 0; i < kCurveSamples; ++i)
                cv.y.push(curveValue(example, i / (kCurveSamples - 1)));
            cv.colour = col;
            cv.thickness = 2.2;
            cv.fillUnder = true;
            cv.label = "curve";
            p.curves.push(cv);
        }
        else if (name == "dry")
        {
            setWaveAxes("In layer_mix(saw(), fold(dry), 1), dry is the saw");
            addWaveCurve("saw()", dimRef, 1.3, true, false, false, "dry");
            addWaveCurve("layer_mix(saw(), fold(dry), 1)", col, 2.2, false, false, true, "fold(dry)");
        }
        else if (name == "rand")
        {
            setWaveAxes("Fixed deterministic noise(-1 to 1)");
            addWaveCurve("rand", col, 1.5, false, false, false, "rand");
        }
        else if (name == "note")
        {
            p.kind = Kind.Curves;
            p.caption = "MIDI note number of the played key(C3 = 48 .. C4 = 60)";
            p.xLabelLeft = "C3";
            p.xLabelRight = "C4";
            p.yLabelTop = "60";
            p.yLabelBottom = "48";
            p.yMin = 47.0;
            p.yMax = 61.0;
            const scaleNotes = [ 48.0, 50.0, 52.0, 53.0, 55.0, 57.0, 59.0, 60.0 ];
            const cv = newCurve();
            cv.y = new Array(kCurveSamples).fill(0);
            for (let i = 0; i < kCurveSamples; ++i)
            {
                const idx = Math.min(7, Math.trunc((i * 8) / kCurveSamples));
                cv.y[i] = scaleNotes[idx];
            }
            cv.colour = col;
            cv.thickness = 2.2;
            cv.stepped = true;
            cv.fillUnder = true;
            cv.label = "note";
            p.curves.push(cv);
        }
        else if (name == "velocity")
        {
            p.kind = Kind.Bars;
            p.caption = "Key strike strength(0 to 1)";
            p.xLabelLeft = "soft";
            p.xLabelRight = "hard";
            p.yLabelTop = "1";
            p.yLabelBottom = "0";
            p.bars = [ 0.125, 0.25, 0.375, 0.50, 0.625, 0.75, 0.875, 1.0 ];
        }
        else if (name == "env")
        {
            p.kind = Kind.Curves;
            p.caption = "Modulation ADSR envelope(0 to 1)";
            p.xLabelLeft = "note on";
            p.xLabelRight = "release";
            p.yLabelTop = "1";
            p.yLabelBottom = "0";
            p.yMin = -0.1;
            p.yMax = 1.15;
            addZero();
            const cv = newCurve();
            cv.y = new Array(kCurveSamples).fill(0);
            for (let i = 0; i < kCurveSamples; ++i)
            {
                const t = i / (kCurveSamples - 1);
                if (t < 0.18)
                    cv.y[i] = t / 0.18;
                else if (t < 0.42)
                    cv.y[i] = 0.58 + 0.42 * Math.exp(-6.0 * (t - 0.18) / 0.24);
                else if (t < 0.72)
                    cv.y[i] = 0.58;
                else
                    cv.y[i] = 0.58 * Math.exp(-5.5 * (t - 0.72) / 0.28);
            }
            cv.colour = col;
            cv.thickness = 2.2;
            cv.fillUnder = true;
            cv.label = "ADSR";
            p.curves.push(cv);
        }
        else if (name == "lfo")
        {
            p.kind = Kind.Curves;
            p.caption = "Low-frequency oscillator(-1 to 1)";
            p.xLabelLeft = "time";
            p.xLabelRight = "";
            p.yLabelTop = "+1";
            p.yLabelBottom = "-1";
            p.yMin = -1.18;
            p.yMax = 1.18;
            addZero();
            addWaveCurve("sine(phase, 3)", col, 2.2, false, false, true, "LFO");
        }
        else if (name == "wheel")
        {
            p.kind = Kind.Curves;
            p.caption = "Mod wheel position(0 to 1)";
            p.xLabelLeft = "down";
            p.xLabelRight = "up";
            p.yLabelTop = "1";
            p.yLabelBottom = "0";
            p.yMin = -0.1;
            p.yMax = 1.15;
            addZero();
            addWaveCurve("phase", col, 2.2, false, false, true, "wheel");
        }
        else if (name == "pi" || name == "tau")
        {
            setWaveAxes(name == "pi" ? "pi = half a cycle (180°)" : "tau = 2π = one full cycle (360°)");
            p.xLabelLeft = "0";
            p.xLabelRight = "τ(2π)";
            addWaveCurve("sin(tau * phase)", col, 2.0, false, false, true, "sin");
            p.refs.push({ horizontal: false, value: name == "pi" ? 0.5 : 0.995, colour: theme.warning, label: name == "pi" ? "π" : "τ" });
        }
        else if (name == "e")
        {
            p.kind = Kind.Curves;
            p.caption = "e^x (at x = 1, y = e ≈ 2.718)";
            p.xLabelLeft = "-1";
            p.xLabelRight = "1.5";
            p.yLabelTop = "4.5";
            p.yLabelBottom = "0";
            p.yMin = -0.2;
            p.yMax = 4.6;
            addZero();
            p.refs.push({ horizontal: false, value: 2.0 / 2.5, colour: theme.warning.withAlpha(0.8), label: "x=1" });
            addMath("exp(x)", -1.0, 1.5, col, 2.2, false, false, true, "e^x");
        }
        return p;
    }

    // ---- Operators --------------------------------------------------------------
    if (entry.item.kind == InsertKind.Operator)
    {
        if (name == "+")
        {
            setWaveAxes("sine() + 0.5 × sine(phase, 2)", -1.55, 1.55);
            addWaveCurve("sine()", dimRef, 1.3, true, false, false, "A");
            addWaveCurve("0.5 * sine(phase, 2)", altCol.withAlpha(0.45), 1.3, true, false, false, "B");
            addWaveCurve("sine() + 0.5 * sine(phase, 2)", col, 2.2, false, false, true, "A + B");
        }
        else if (name == "-")
        {
            setWaveAxes("sine() − 0.5 × saw()", -1.55, 1.55);
            addWaveCurve("sine()", dimRef, 1.3, true, false, false, "A");
            addWaveCurve("sine() - 0.5 * saw()", col, 2.2, false, false, true, "A − B");
        }
        else if (name == "*")
        {
            setWaveAxes("sine() × sine(phase, 3)");
            addWaveCurve("sine()", dimRef, 1.3, true, false, false, "A");
            addWaveCurve("sine() * sine(phase, 3)", col, 2.2, false, false, true, "A × B");
        }
        else if (name == "/")
        {
            setWaveAxes("sine() ÷ 2");
            addWaveCurve("sine()", dimRef, 1.3, true, false, false, "A");
            addWaveCurve("sine() / 2", col, 2.2, false, false, true, "A ÷ 2");
        }
        else if (name == "%")
        {
            p.kind = Kind.Curves;
            p.caption = "(phase × 3) % 1  (repeating ramp)";
            p.xLabelLeft = "0";
            p.xLabelRight = "1";
            p.yLabelTop = "1";
            p.yLabelBottom = "0";
            p.yMin = -0.12;
            p.yMax = 1.15;
            addZero();
            addWaveCurve("(phase * 3) % 1", col, 2.1, false, false, true, "% 1");
        }
        else if (name == "^")
        {
            p.kind = Kind.Curves;
            p.caption = "phase^0.4(curved up) vs phase^3(curved down)";
            p.xLabelLeft = "0";
            p.xLabelRight = "1";
            p.yLabelTop = "1";
            p.yLabelBottom = "0";
            p.yMin = -0.1;
            p.yMax = 1.15;
            addZero();
            addWaveCurve("phase", dimRef, 1.2, true, false, false, "x^1");
            addWaveCurve("phase ^ 0.4", altCol, 1.8, false, false, false, "x^0.4");
            addWaveCurve("phase ^ 3", col, 2.2, false, false, false, "x^3");
        }
        else if (name == "neg")
        {
            setWaveAxes("−saw()  (flipped upside down)");
            addWaveCurve("saw()", dimRef, 1.3, true, false, false, "x");
            addWaveCurve("-saw()", col, 2.2, false, false, true, "−x");
        }
        else if (name == "<" || name == ">" || name == "<=" || name == ">=")
        {
            p.kind = Kind.Curves;
            p.caption = "phase " + name + " 0.5  (1 where true, 0 where false)";
            p.xLabelLeft = "0";
            p.xLabelRight = "1";
            p.yLabelTop = "1";
            p.yLabelBottom = "0";
            p.yMin = -0.15;
            p.yMax = 1.18;
            addZero();
            p.refs.push({ horizontal: true, value: 0.5, colour: dimRef, label: "0.5" });
            addWaveCurve("phase", dimRef, 1.2, true, false, false, "phase");
            addWaveCurve("phase " + name + " 0.5", col, 2.2, false, true, true, "result");
        }
        else if (name == "==" || name == "!=")
        {
            p.kind = Kind.Bars;
            p.caption = name == "==" ? "h == 4  (1 only where equal)" : "h != 4  (1 everywhere except 4)";
            p.xLabelLeft = "h1";
            p.xLabelRight = "h8";
            p.yLabelTop = "1";
            p.yLabelBottom = "0";
            for (let h = 1; h <= 8; ++h)
                p.bars.push((name == "==" ? (h == 4) : (h != 4)) ? 1.0 : 0.0);
            p.barMarker = 3;
        }
        else if (name == "&&" || name == "||" || name == "!")
        {
            p.kind = Kind.Curves;
            p.xLabelLeft = "0";
            p.xLabelRight = "1";
            p.yLabelTop = "1";
            p.yLabelBottom = "0";
            p.yMin = -0.15;
            p.yMax = 1.18;
            addZero();

            if (name == "!")
            {
                p.caption = "not(phase < 0.5)  (inverts 0 and 1)";
                addWaveCurve("phase < 0.5", dimRef, 1.3, true, true, false, "in");
                addWaveCurve("!(phase < 0.5)", col, 2.2, false, true, true, "not");
            }
            else if (name == "&&")
            {
                p.caption = "True only where BOTH inputs are true";
                addWaveCurve("phase > 0.25", dimRef, 1.2, true, true, false, "A");
                addWaveCurve("phase < 0.75", altCol.withAlpha(0.5), 1.2, true, true, false, "B");
                addWaveCurve("(phase > 0.25) && (phase < 0.75)", col, 2.2, false, true, true, "A and B");
            }
            else
            {
                p.caption = "True where EITHER input is true";
                addWaveCurve("phase < 0.3", dimRef, 1.2, true, true, false, "A");
                addWaveCurve("phase > 0.7", altCol.withAlpha(0.5), 1.2, true, true, false, "B");
                addWaveCurve("(phase < 0.3) || (phase > 0.7)", col, 2.2, false, true, true, "A or B");
            }
        }
        return p;
    }

    // ---- Functions & Sound Blocks -----------------------------------------------
    if (entry.item.kind == InsertKind.Function)
    {
        // Oscillators
        if (name == "sine")
        {
            setWaveAxes("Pure sine wave  (cycles = 1 vs 2)");
            addWaveCurve("sine(phase, 2)", altCol.withAlpha(0.45), 1.3, true, false, false, "cycles=2");
            addWaveCurve("sine()", col, 2.2, false, false, true, "cycles=1");
        }
        else if (name == "saw")
        {
            setWaveAxes("Sawtooth ramp  (cycles = 1 vs 2)");
            addWaveCurve("saw(phase, 2)", altCol.withAlpha(0.45), 1.3, true, false, false, "cycles=2");
            addWaveCurve("saw()", col, 2.2, false, false, true, "cycles=1");
        }
        else if (name == "square")
        {
            setWaveAxes("Pulse wave  (width = 0.5 vs 0.25)");
            addWaveCurve("square(phase, 1, 0.25)", altCol.withAlpha(0.55), 1.4, true, true, false, "w=0.25");
            addWaveCurve("square(phase, 1, 0.5)", col, 2.2, false, true, true, "w=0.5");
        }
        else if (name == "triangle")
        {
            setWaveAxes("Triangle wave  (cycles = 1 vs 2)");
            addWaveCurve("triangle(phase, 2)", altCol.withAlpha(0.45), 1.3, true, false, false, "cycles=2");
            addWaveCurve("triangle()", col, 2.2, false, false, true, "cycles=1");
        }
        else if (name == "steps")
        {
            setWaveAxes("16 random stepped levels per cycle");
            addWaveCurve("steps(phase, 16)", col, 2.0, false, true, true, "count=16");
        }
        // Shapers
        else if (name == "fold")
        {
            setWaveAxes("sine()  →  fold(sine(), 0.5)");
            addWaveCurve("sine()", dimRef, 1.3, true, false, false, "in");
            addWaveCurve("fold(sine(), 0.5)", col, 2.2, false, false, true, "folded");
        }
        else if (name == "softclip")
        {
            setWaveAxes("sine()  →  softclip(sine(), 0.5)");
            addWaveCurve("sine()", dimRef, 1.3, true, false, false, "in");
            addWaveCurve("softclip(sine(), 0.5)", col, 2.2, false, false, true, "saturated");
        }
        else if (name == "clip")
        {
            setWaveAxes("sine()  →  clip(sine(), 0.5)");
            addWaveCurve("sine()", dimRef, 1.3, true, false, false, "in");
            addWaveCurve("clip(sine(), 0.5)", col, 2.2, false, false, true, "clipped");
        }
        else if (name == "bend")
        {
            setWaveAxes("bend(sine(), 0.15) thin  vs  bend(sine(), 0.85) fat");
            addWaveCurve("sine()", dimRef, 1.2, true, false, false, "0.5");
            addWaveCurve("bend(sine(), 0.15)", altCol, 1.8, false, false, false, "0.15");
            addWaveCurve("bend(sine(), 0.85)", col, 2.2, false, false, false, "0.85");
        }
        else if (name == "crush")
        {
            setWaveAxes("sine()  →  crush(sine(), 2)  (quantized levels)");
            addWaveCurve("sine()", dimRef, 1.3, true, false, false, "in");
            addWaveCurve("crush(sine(), 2)", col, 2.1, false, true, true, "bits=2");
        }
        else if (name == "rectify")
        {
            setWaveAxes("sine()  →  rectify(sine())");
            addWaveCurve("sine()", dimRef, 1.3, true, false, false, "in");
            addWaveCurve("rectify(sine())", col, 2.2, false, false, true, "rectified");
        }
        // Combiners
        else if (name == "mix")
        {
            setWaveAxes("mix(sine(), saw(), 0.5)");
            addWaveCurve("sine()", dimRef, 1.2, true, false, false, "A");
            addWaveCurve("saw()", altCol.withAlpha(0.45), 1.2, true, false, false, "B");
            addWaveCurve("mix(sine(), saw(), 0.5)", col, 2.2, false, false, true, "50%");
        }
        else if (name == "ring")
        {
            setWaveAxes("ring(sine(), sine(phase, 3))");
            addWaveCurve("sine()", dimRef, 1.2, true, false, false, "A");
            addWaveCurve("ring(sine(), sine(phase, 3))", col, 2.2, false, false, true, "A × B");
        }
        else if (name == "morph")
        {
            setWaveAxes("morph(sine(), saw()) across frames 0 → 1");
            const frames = [ 0.0, 0.25, 0.5, 0.75, 1.0 ];
            for (let i = 0; i < 5; ++i)
            {
                const alpha = 0.22 + 0.195 * i;
                const lbl = i == 0 ? "f=0" : (i == 4 ? "f=1" : '');
                addWaveCurve("morph(sine(), saw())", col.withAlpha(alpha), i == 4 ? 2.2 : 1.4, i == 0, false, false, lbl, false, frames[i]);
            }
        }
        // Motion
        else if (name == "sweep")
        {
            p.kind = Kind.Curves;
            p.caption = "sweep(0, 1): from 0 → to 1 across frames";
            p.xLabelLeft = "frame 0";
            p.xLabelRight = "frame 1";
            p.yLabelTop = "1";
            p.yLabelBottom = "0";
            p.yMin = -0.12;
            p.yMax = 1.15;
            addZero();
            addWaveCurve("sweep(0, 1)", col, 2.2, false, false, true, "sweep", true);
        }
        else if (name == "peak")
        {
            p.kind = Kind.Curves;
            p.caption = "peak(0, 1, 0.5, 0.25): rises to 1 in the middle and returns";
            p.xLabelLeft = "frame 0";
            p.xLabelRight = "frame 1";
            p.yLabelTop = "1";
            p.yLabelBottom = "0";
            p.yMin = -0.12;
            p.yMax = 1.15;
            addZero();
            addWaveCurve("peak(0, 1, 0.5, 0.25)", col, 2.2, false, false, true, "peak", true);
        }
        else if (name == "fade")
        {
            p.kind = Kind.Curves;
            p.caption = "fade(0, 1, 0.5, 1): holds 0, then moves to 1 from frame 0.5";
            p.xLabelLeft = "frame 0";
            p.xLabelRight = "frame 1";
            p.yLabelTop = "1";
            p.yLabelBottom = "0";
            p.yMin = -0.12;
            p.yMax = 1.15;
            addZero();
            addWaveCurve("fade(0, 1, 0.5, 1)", col, 2.2, false, false, true, "fade", true);
        }
        else if (name == "wobble")
        {
            p.kind = Kind.Curves;
            p.caption = "wobble(0.5, 0.35, 2) across wavetable frames";
            p.xLabelLeft = "frame 0";
            p.xLabelRight = "frame 1";
            p.yLabelTop = "1";
            p.yLabelBottom = "0";
            p.yMin = -0.1;
            p.yMax = 1.12;
            addZero();
            p.refs.push({ horizontal: true, value: 0.5, colour: dimRef, label: "center" });
            addWaveCurve("wobble(0.5, 0.35, 2)", col, 2.2, false, false, true, "wobble", true);
        }
        // Phase
        else if (name == "fm")
        {
            setWaveAxes("sine(fm(phase, sine(), 0.25))");
            addWaveCurve("sine()", dimRef, 1.3, true, false, false, "plain");
            addWaveCurve("sine(fm(phase, sine(), 0.25))", col, 2.2, false, false, true, "FM");
        }
        else if (name == "sync")
        {
            setWaveAxes("sine(sync(phase, 2.5))");
            addWaveCurve("sine()", dimRef, 1.3, true, false, false, "plain");
            addWaveCurve("sine(sync(phase, 2.5))", col, 2.2, false, false, true, "sync");
        }
        else if (name == "quantize")
        {
            setWaveAxes("sine(quantize(phase, 10))");
            addWaveCurve("sine()", dimRef, 1.3, true, false, false, "plain");
            addWaveCurve("sine(quantize(phase, 10))", col, 2.1, false, true, true, "stepped");
        }
        else if (name == "warp")
        {
            setWaveAxes("sine(warp(phase, 0.78))");
            addWaveCurve("sine()", dimRef, 1.3, true, false, false, "plain");
            addWaveCurve("sine(warp(phase, 0.78))", col, 2.2, false, false, true, "warped");
        }
        // Spectral
        else if (name == "falloff")
        {
            p.kind = Kind.Bars;
            p.caption = "Harmonic spectrum: falloff(1) = 1 / h";
            p.xLabelLeft = "h1";
            p.xLabelRight = "h24";
            p.yLabelTop = "1";
            p.yLabelBottom = "0";
            p.bars = evalHarmonics("falloff(1)", 24);
        }
        else if (name == "lowpass")
        {
            p.kind = Kind.Bars;
            p.caption = "Harmonic response: lowpass(10, 2)";
            p.xLabelLeft = "h1";
            p.xLabelRight = "h24";
            p.yLabelTop = "1";
            p.yLabelBottom = "0";
            p.bars = evalHarmonics("lowpass(10, 2)", 24);
            p.barMarker = 9;
        }
        else if (name == "highpass")
        {
            p.kind = Kind.Bars;
            p.caption = "Harmonic response: highpass(8, 2)";
            p.xLabelLeft = "h1";
            p.xLabelRight = "h24";
            p.yLabelTop = "1";
            p.yLabelBottom = "0";
            p.bars = evalHarmonics("highpass(8, 2)", 24);
            p.barMarker = 7;
        }
        else if (name == "formant")
        {
            p.kind = Kind.Bars;
            p.caption = "Resonant peak: formant(8, 3)";
            p.xLabelLeft = "h1";
            p.xLabelRight = "h24";
            p.yLabelTop = "1";
            p.yLabelBottom = "0";
            p.bars = evalHarmonics("formant(8, 3)", 24);
            p.barMarker = 7;
        }
        else if (name == "hollow")
        {
            p.kind = Kind.Bars;
            p.caption = "Removes even harmonics: hollow(1)";
            p.xLabelLeft = "h1";
            p.xLabelRight = "h16";
            p.yLabelTop = "1";
            p.yLabelBottom = "0";
            p.bars = evalHarmonics("hollow(1)", 16);
        }
        // Effects: the gain each harmonic gets(the same in both modes; in waveform mode the phases shift too)
        else if (Library.instance().function(name) && Library.instance().function(name).cycleFx !== CycleFx.None)
        {
            let expr = "lpf(1, 0.4, 0.5)";
            let caption = "Harmonic response: lpf(_, 0.4, 0.5), cutoff at h16";
            let marker = 15;
            switch (Library.instance().function(name).cycleFx)
            {
                case CycleFx.Highpass: expr = "hpf(1, 0.4, 0.5)"; caption = "Harmonic response: hpf(_, 0.4, 0.5), cutoff at h16"; break;
                case CycleFx.Bandpass: expr = "bpf(1, 0.4, 0.5)"; caption = "Harmonic response: bpf(_, 0.4, 0.5), centred on h16"; break;
                case CycleFx.Notch:    expr = "notch(1, 0.4, 0.5)"; caption = "Harmonic response: notch(_, 0.4, 0.5), gap at h16"; break;
                case CycleFx.Phaser:   expr = "phaser(1, 0.4, 0.5, 1)"; caption = "Harmonic response: phaser(_, 0.4), notches around h16"; break;
                case CycleFx.Flanger:  expr = "flanger(1, 0.6, 0.3, 1)"; caption = "Harmonic response: flanger(_, 0.6), a comb of notches"; marker = -1; break;
                default: break;
            }

            p.kind = Kind.Bars;
            p.caption = caption;
            p.xLabelLeft = "h1";
            p.xLabelRight = "h32";
            p.yLabelTop = "1";
            p.yLabelBottom = "0";
            p.bars = evalHarmonics(expr, 32);
            if (marker >= 0)
                p.barMarker = marker;
        }
        // Layers(strength fixed here; in use it is a curve drawn across the wavetable)
        else if (name == "layer_add")
        {
            setWaveAxes("saw() with the 4th harmonic added(strength 0.5)", -1.6, 1.6);
            addWaveCurve("saw()", dimRef, 1.3, true, false, false, "base");
            addWaveCurve("layer_add(saw(), sine(phase, 4), 0.5)", col, 2.2, false, false, true, "+ layer");
        }
        else if (name == "layer_sub")
        {
            setWaveAxes("sine() with its own harmonic taken away(strength 0.7)");
            addWaveCurve("sine()", dimRef, 1.3, true, false, false, "base");
            addWaveCurve("layer_sub(sine(), sine(), 0.7)", col, 2.2, false, false, true, "− layer");
        }
        else if (name == "layer_mix")
        {
            setWaveAxes("saw() blended halfway to fold(dry): dry/wet");
            addWaveCurve("saw()", dimRef, 1.3, true, false, false, "dry");
            addWaveCurve("layer_mix(saw(), fold(dry, 1), 0.5)", col, 2.2, false, false, true, "50% wet");
        }
        else if (name == "layer_ring")
        {
            setWaveAxes("saw() multiplied by harmonic 3(strength 1)");
            addWaveCurve("saw()", dimRef, 1.3, true, false, false, "base");
            addWaveCurve("layer_ring(saw(), sine(phase, 3), 1)", col, 2.2, false, false, true, "× layer");
        }
        else if (name == "layer_fm")
        {
            setWaveAxes("sine() with its phase pushed by harmonic 2(depth 0.25)");
            addWaveCurve("sine()", dimRef, 1.3, true, false, false, "base");
            addWaveCurve("layer_fm(sine(), sine(phase, 2), 1, 0.25)", col, 2.2, false, false, true, "FM");
        }
        // Logic functions
        else if (name == "if")
        {
            setWaveAxes("if(phase < 0.5, sine(), saw())");
            p.refs.push({ horizontal: false, value: 0.5, colour: dimRef, label: "0.5" });
            addWaveCurve("if(phase < 0.5, sine(), saw())", col, 2.2, false, false, true, "if");
        }
        else if (name == "odd" || name == "even")
        {
            p.kind = Kind.Bars;
            p.caption = name == "odd" ? "1 on odd integers(1, 3, 5, ...)" : "1 on even integers(2, 4, 6, ...)";
            p.xLabelLeft = "1";
            p.xLabelRight = "12";
            p.yLabelTop = "1";
            p.yLabelBottom = "0";
            p.bars = evalHarmonics(name + "(harmonic)", 12);
        }
        // Math functions
        else if (name == "sin" || name == "cos")
        {
            p.kind = Kind.Curves;
            p.caption = name + "(x)  for x in 0..τ";
            p.xLabelLeft = "0";
            p.xLabelRight = "τ";
            p.yLabelTop = "+1";
            p.yLabelBottom = "-1";
            p.yMin = -1.18;
            p.yMax = 1.18;
            addZero();
            addWaveCurve(name + "(tau * phase)", col, 2.2, false, false, true, name);
        }
        else if (name == "tan")
        {
            p.kind = Kind.Curves;
            p.caption = "tan(x)  for x in −π..π  (clipped at ±4)";
            p.xLabelLeft = "-π";
            p.xLabelRight = "+π";
            p.yLabelTop = "+4";
            p.yLabelBottom = "-4";
            p.yMin = -4.2;
            p.yMax = 4.2;
            addZero();
            p.refs.push({ horizontal: false, value: 0.5, colour: zeroCol, label: '' });
            addMath("tan(x)", -3.14159, 3.14159, col, 2.0, false, false, false, "tan");
        }
        else if (name == "asin" || name == "acos")
        {
            p.kind = Kind.Curves;
            p.caption = name + "(x)  for x in −1..1";
            p.xLabelLeft = "-1";
            p.xLabelRight = "+1";
            p.yLabelTop = name == "asin" ? "+π/2" : "π";
            p.yLabelBottom = name == "asin" ? "-π/2" : "0";
            p.yMin = name == "asin" ? -1.75 : -0.2;
            p.yMax = name == "asin" ? 1.75 : 3.35;
            addZero();
            p.refs.push({ horizontal: false, value: 0.5, colour: zeroCol, label: '' });
            addMath(name + "(x)", -1.0, 1.0, col, 2.2, false, false, true, name);
        }
        else if (name == "atan" || name == "tanh")
        {
            const lim = name == "atan" ? 1.5708 : 1.0;
            p.kind = Kind.Curves;
            p.caption = name + "(x)  for x in −4..4";
            p.xLabelLeft = "-4";
            p.xLabelRight = "+4";
            p.yLabelTop = name == "atan" ? "+π/2" : "+1";
            p.yLabelBottom = name == "atan" ? "-π/2" : "-1";
            p.yMin = -lim * 1.22;
            p.yMax = lim * 1.22;
            addZero();
            p.refs.push({ horizontal: false, value: 0.5, colour: zeroCol, label: '' });
            p.refs.push({ horizontal: true, value: lim, colour: dimRef, label: '' });
            p.refs.push({ horizontal: true, value: -lim, colour: dimRef, label: '' });
            addMath(name + "(x)", -4.0, 4.0, col, 2.2, false, false, true, name);
        }
        else if (name == "sinh" || name == "cosh")
        {
            p.kind = Kind.Curves;
            p.caption = name + "(x)  for x in −2..2";
            p.xLabelLeft = "-2";
            p.xLabelRight = "+2";
            p.yLabelTop = "+4";
            p.yLabelBottom = name == "sinh" ? "-4" : "0";
            p.yMin = name == "sinh" ? -4.0 : -0.2;
            p.yMax = 4.0;
            addZero();
            p.refs.push({ horizontal: false, value: 0.5, colour: zeroCol, label: '' });
            addMath(name + "(x)", -2.0, 2.0, col, 2.2, false, false, true, name);
        }
        else if (name == "abs" || name == "sign")
        {
            setWaveAxes(name + "(sine())");
            addWaveCurve("sine()", dimRef, 1.3, true, false, false, "in");
            addWaveCurve(name + "(sine())", col, 2.2, false, name == "sign", true, name);
        }
        else if (name == "floor" || name == "ceil" || name == "round")
        {
            p.kind = Kind.Curves;
            p.caption = name + "(x)  for x in −2..2";
            p.xLabelLeft = "-2";
            p.xLabelRight = "+2";
            p.yLabelTop = "+2";
            p.yLabelBottom = "-2";
            p.yMin = -2.35;
            p.yMax = 2.35;
            addZero();
            p.refs.push({ horizontal: false, value: 0.5, colour: zeroCol, label: '' });
            addMath("x", -2.0, 2.0, dimRef, 1.2, true, false, false, "x");
            addMath(name + "(x)", -2.0, 2.0, col, 2.2, false, true, false, name);
        }
        else if (name == "frac")
        {
            p.kind = Kind.Curves;
            p.caption = "frac(phase × 3)  (decimal part, 0..1)";
            p.xLabelLeft = "0";
            p.xLabelRight = "3";
            p.yLabelTop = "1";
            p.yLabelBottom = "0";
            p.yMin = -0.12;
            p.yMax = 1.15;
            addZero();
            addWaveCurve("frac(phase * 3)", col, 2.2, false, false, true, "frac");
        }
        else if (name == "sqrt")
        {
            p.kind = Kind.Curves;
            p.caption = "sqrt(x)  for x in 0..4";
            p.xLabelLeft = "0";
            p.xLabelRight = "4";
            p.yLabelTop = "2";
            p.yLabelBottom = "0";
            p.yMin = -0.15;
            p.yMax = 2.25;
            addZero();
            addMath("sqrt(x)", 0.0, 4.0, col, 2.2, false, false, true, "√x");
        }
        else if (name == "exp")
        {
            p.kind = Kind.Curves;
            p.caption = "exp(x)  for x in −2..2";
            p.xLabelLeft = "-2";
            p.xLabelRight = "+2";
            p.yLabelTop = "7.4";
            p.yLabelBottom = "0";
            p.yMin = -0.3;
            p.yMax = 7.8;
            addZero();
            p.refs.push({ horizontal: false, value: 0.5, colour: zeroCol, label: '' });
            addMath("exp(x)", -2.0, 2.0, col, 2.2, false, false, true, "exp");
        }
        else if (name == "ln" || name == "log2" || name == "log10")
        {
            const yHi = name == "log2" ? 2.3 : (name == "ln" ? 1.6 : 0.8);
            const yLo = name == "log2" ? -3.5 : (name == "ln" ? -2.6 : -1.4);
            p.kind = Kind.Curves;
            p.caption = name + "(x)  for x in 0.1..4";
            p.xLabelLeft = "0.1";
            p.xLabelRight = "4";
            p.yLabelTop = yHi.toFixed(1);
            p.yLabelBottom = yLo.toFixed(1);
            p.yMin = yLo;
            p.yMax = yHi;
            addZero();
            addMath(name + "(x)", 0.1, 4.0, col, 2.2, false, false, false, name);
        }
        else if (name == "noise")
        {
            setWaveAxes("noise(phase × 12)  (random value per integer)");
            addWaveCurve("noise(phase * 12)", col, 2.0, false, true, true, "noise");
        }
        else if (name == "pow")
        {
            p.kind = Kind.Curves;
            p.caption = "pow(x, 0.4) vs pow(x, 3)  for x in 0..1";
            p.xLabelLeft = "0";
            p.xLabelRight = "1";
            p.yLabelTop = "1";
            p.yLabelBottom = "0";
            p.yMin = -0.1;
            p.yMax = 1.15;
            addZero();
            addWaveCurve("phase", dimRef, 1.2, true, false, false, "y=1");
            addWaveCurve("pow(phase, 0.4)", altCol, 1.8, false, false, false, "y=0.4");
            addWaveCurve("pow(phase, 3)", col, 2.2, false, false, false, "y=3");
        }
        else if (name == "min")
        {
            setWaveAxes("min(sine(), 0.4)  (caps peaks at 0.4)");
            p.refs.push({ horizontal: true, value: 0.4, colour: theme.warning.withAlpha(0.7), label: "0.4" });
            addWaveCurve("sine()", dimRef, 1.3, true, false, false, "in");
            addWaveCurve("min(sine(), 0.4)", col, 2.2, false, false, true, "min");
        }
        else if (name == "max")
        {
            setWaveAxes("max(sine(), −0.4)  (lifts troughs to −0.4)");
            p.refs.push({ horizontal: true, value: -0.4, colour: theme.warning.withAlpha(0.7), label: "-0.4" });
            addWaveCurve("sine()", dimRef, 1.3, true, false, false, "in");
            addWaveCurve("max(sine(), -0.4)", col, 2.2, false, false, true, "max");
        }
        else if (name == "clamp")
        {
            setWaveAxes("clamp(sine() × 1.6, −0.7, 0.7)", -1.75, 1.75);
            p.refs.push({ horizontal: true, value: 0.7, colour: theme.warning.withAlpha(0.65), label: "+0.7" });
            p.refs.push({ horizontal: true, value: -0.7, colour: theme.warning.withAlpha(0.65), label: "-0.7" });
            addWaveCurve("sine() * 1.6", dimRef, 1.3, true, false, false, "in");
            addWaveCurve("clamp(sine() * 1.6, -0.7, 0.7)", col, 2.2, false, false, true, "clamped");
        }
        else if (name == "lerp")
        {
            p.kind = Kind.Curves;
            p.caption = "lerp(a, b, t)  linear blend from a to b";
            p.xLabelLeft = "t = 0";
            p.xLabelRight = "t = 1";
            p.yLabelTop = "b";
            p.yLabelBottom = "a";
            p.yMin = -0.12;
            p.yMax = 1.15;
            addZero();
            addWaveCurve("lerp(0, 1, phase)", col, 2.2, false, false, true, "lerp");
        }
        else if (name == "smoothstep")
        {
            p.kind = Kind.Curves;
            p.caption = "smoothstep(0, 1, x)  smooth S-curve";
            p.xLabelLeft = "edge0";
            p.xLabelRight = "edge1";
            p.yLabelTop = "1";
            p.yLabelBottom = "0";
            p.yMin = -0.12;
            p.yMax = 1.15;
            addZero();
            addWaveCurve("phase", dimRef, 1.2, true, false, false, "linear");
            addWaveCurve("smoothstep(0, 1, phase)", col, 2.2, false, false, true, "smooth");
        }
        else if (name == "atan2")
        {
            p.kind = Kind.Curves;
            p.caption = "atan2(sin(θ), cos(θ))  angle from −π to +π";
            p.xLabelLeft = "0";
            p.xLabelRight = "τ";
            p.yLabelTop = "+π";
            p.yLabelBottom = "-π";
            p.yMin = -3.45;
            p.yMax = 3.45;
            addZero();
            addWaveCurve("atan2(sin(tau * phase), cos(tau * phase))", col, 2.2, false, false, false, "atan2");
        }
    }

        return p;
  }

  computeHeight(width) {
    const c = this.content;
    const innerW = width - kPadX * 2 - 4;
    let y = kPadY;
    y += theme.scaled(22);
    if (c.signature) y += theme.scaled(18);
    y += 6;
    if (c.plot.kind === Kind.RangeGauge) y += kGaugeHeight + 10;
    else if (c.plot.kind !== Kind.None) y += kPlotHeight + 10;
    if (c.description) y += makeWrappedText(c.description, theme.font(12.5), theme.text, innerW, 2).getHeight() + 10;
    if (c.inputs.length) {
      y += theme.scaled(16);
      for (const inp of c.inputs) {
        y += theme.scaled(16);
        if (inp.description) y += makeWrappedText(inp.description, theme.font(11.5), theme.textDim, innerW - 10, 1.5).getHeight() + 2;
        y += 4;
      }
      y += 4;
    }
    if (c.formula) {
      y += theme.scaled(15);
      y += makeWrappedText(c.formula, theme.mono(11.5), theme.text, innerW - 14, 1.5).getHeight() + 12 + 8;
    }
    if (c.usageHint) y += theme.scaled(22);
    y += kPadY - 2;
    return Math.ceil(y);
  }

  paint(g) {
    if (!this.hasContent) return;
    const c = this.content;
    const card = this.getLocalBounds().toFloat().reduced(2);
    g.setColour(Colours.black.withAlpha(0.45)); theme.fillBox(g, card.translated(0, 2).expanded(1.5), 9);
    g.setColour(theme.panelRaised.brighter(0.05)); theme.fillBox(g, card, 8);
    g.setColour(c.colour.withAlpha(0.55)); theme.strokeBox(g, card, 8, 1.25);
    g.setColour(c.colour.withAlpha(0.9)); theme.fillBox(g, card.withWidth(3.5).reduced(0, 10), 2);
    const leftX = kPadX + 4;
    const innerW = this.getWidth() - leftX - kPadX;
    let y = kPadY;
    {
      const titleH = theme.scaled(22), badgeH = theme.scaled(19);
      const badgeFont = theme.font(10.5, true);
      const badgeTextW = Math.ceil(badgeFont.getStringWidthFloat(c.groupName.toUpperCase()));
      const badgeW = badgeTextW + (c.hasIcon ? theme.scaled(34) : theme.scaled(18));
      const badgeRect = new Rectangle(leftX + innerW - badgeW, y + 1, badgeW, badgeH);
      g.setColour(c.colour.withAlpha(0.16)); theme.fillBox(g, badgeRect, badgeH * 0.5);
      g.setColour(c.colour.withAlpha(0.45)); theme.strokeBox(g, badgeRect, badgeH * 0.5, 0.9);
      const badgeInner = badgeRect.reduced(6, 0);
      if (c.hasIcon) { const ic = theme.scaled(11); drawPaletteIcon(g, c.icon, badgeInner.removeFromLeft(ic).withSizeKeepingCentre(ic, ic), c.colour); badgeInner.removeFromLeft(4); }
      g.setColour(c.colour.brighter(0.35)); g.setFont(badgeFont);
      g.drawText(c.groupName.toUpperCase(), badgeInner, Justification.centredLeft, false);
      g.setColour(c.colour.brighter(0.45)); g.setFont(theme.font(16.5, true));
      g.drawText(c.title, new Rectangle(leftX, y - 1, innerW - badgeW - 8, titleH), Justification.centredLeft, true);
      y += titleH;
    }
    if (c.signature) {
      const sigH = theme.scaled(18);
      g.setColour(theme.text.withAlpha(0.78)); g.setFont(theme.mono(12));
      g.drawText(c.signature, new Rectangle(leftX, y, innerW, sigH - 1), Justification.centredLeft, true);
      y += sigH;
    }
    y += 6;
    if (c.plot.kind === Kind.RangeGauge) { this.drawPlot(g, new Rectangle(leftX, y, innerW, kGaugeHeight)); y += kGaugeHeight + 10; }
    else if (c.plot.kind !== Kind.None) { this.drawPlot(g, new Rectangle(leftX, y, innerW, kPlotHeight)); y += kPlotHeight + 10; }
    if (c.description) {
      const tl = makeWrappedText(c.description, theme.font(12.5), theme.text.withAlpha(0.92), innerW, 2);
      tl.draw(g, new Rectangle(leftX, y, innerW, tl.getHeight() + 2));
      y += tl.getHeight() + 10;
    }
    if (c.inputs.length) {
      const lineH = theme.scaled(16);
      g.setColour(theme.textDim); g.setFont(theme.font(10.5, true));
      g.drawText('INPUTS', new Rectangle(leftX, y, innerW, lineH - 2), Justification.centredLeft, false);
      y += lineH;
      for (const inp of c.inputs) {
        const nameFont = theme.mono(12);
        const nameW = nameFont.getStringWidthFloat(inp.name) + 6;
        g.setColour(c.colour.brighter(0.4)); g.setFont(nameFont);
        g.drawText(inp.name, new Rectangle(leftX, y, nameW + 4, lineH - 1), Justification.centredLeft, false);
        g.setColour(theme.textFaint.brighter(0.2)); g.setFont(theme.mono(11));
        g.drawText('= ' + inp.defaultExpr, new Rectangle(leftX + nameW + 4, y + 0.5, innerW - nameW - 4, lineH - 1), Justification.centredLeft, true);
        y += lineH;
        if (inp.description) {
          const tl = makeWrappedText(inp.description, theme.font(11.5), theme.textDim, innerW - 10, 1.5);
          tl.draw(g, new Rectangle(leftX + 10, y, innerW - 10, tl.getHeight() + 2));
          y += tl.getHeight() + 2;
        }
        y += 4;
      }
      y += 4;
    }
    if (c.formula) {
      const lblH = theme.scaled(15);
      g.setColour(theme.textDim); g.setFont(theme.font(10.5, true));
      g.drawText(c.formulaLabel, new Rectangle(leftX, y, innerW, lblH - 1), Justification.centredLeft, false);
      y += lblH;
      const tl = makeWrappedText(c.formula, theme.mono(11.5), c.colour.brighter(0.35), innerW - 14, 1.5);
      const boxH = tl.getHeight() + 12;
      const box = new Rectangle(leftX, y, innerW, boxH);
      g.setColour(theme.background); theme.fillBox(g, box, 5);
      g.setColour(theme.outline); theme.strokeBox(g, box, 5, 0.9);
      tl.draw(g, box.reduced(7, 6));
      y += boxH + 8;
    }
    if (c.usageHint) {
      g.setColour(theme.outline.withAlpha(0.8));
      g.drawHorizontalLine(Math.trunc(y), leftX, leftX + innerW);
      y += 5;
      g.setColour(theme.textFaint.brighter(0.18)); g.setFont(theme.font(10.5));
      g.drawText(c.usageHint, new Rectangle(leftX, y, innerW, theme.scaled(15)), Justification.centredLeft, true);
    }
  }

  drawPlot(g, area) {
    const pl = this.content.plot;
    g.setColour(theme.background); theme.fillBox(g, area, 6);
    g.setColour(theme.outline); theme.strokeBox(g, area, 6, 1);
    if (pl.kind === Kind.RangeGauge) { this.drawRangeGauge(g, area.reduced(10, 6)); return; }
    const inner = area.reduced(8, 5);
    const topBar = inner.removeFromTop(theme.scaled(14));
    let captionRight = topBar.getRight();
    if (pl.kind === Kind.Curves) {
      let rx = topBar.getRight();
      const legFont = theme.font(9.5);
      for (let i = pl.curves.length - 1; i >= 0; --i) {
        const cv = pl.curves[i];
        if (!cv.label) continue;
        const tw = legFont.getStringWidthFloat(cv.label);
        const itemW = tw + 14;
        if (rx - itemW < topBar.x + 150) break;
        rx -= itemW;
        const ly = topBar.getCentreY();
        g.setColour(cv.colour);
        if (cv.dashed) g.drawDashedLine({ start: new Point(rx, ly), end: new Point(rx + 9, ly) }, [3, 2], 1.4);
        else g.drawLine(rx, ly, rx + 9, ly, 2);
        g.setColour(theme.textDim); g.setFont(legFont);
        g.drawText(cv.label, new Rectangle(rx + 11, topBar.y, tw + 3, topBar.h), Justification.centredLeft, false);
        rx -= 6;
        captionRight = rx;
      }
    }
    g.setColour(theme.textDim); g.setFont(theme.font(10.5));
    g.drawText(pl.caption, topBar.withRight(Math.max(topBar.x + 40, captionRight)), Justification.centredLeft, true);
    inner.removeFromTop(3);
    const bottomBar = inner.removeFromBottom(theme.scaled(12));
    g.setColour(theme.textFaint); g.setFont(theme.font(9.5));
    if (pl.xLabelLeft) g.drawText(pl.xLabelLeft, bottomBar, Justification.centredLeft, false);
    if (pl.xLabelRight) g.drawText(pl.xLabelRight, bottomBar, Justification.centredRight, false);
    if (pl.yLabelTop || pl.yLabelBottom) {
      const yCol = inner.removeFromLeft(theme.scaled(28));
      const yLblH = theme.scaled(11);
      g.setColour(theme.textFaint); g.setFont(theme.font(9));
      if (pl.yLabelTop) g.drawText(pl.yLabelTop, yCol.withHeight(yLblH), Justification.topRight, false);
      if (pl.yLabelBottom) g.drawText(pl.yLabelBottom, yCol.withTop(yCol.getBottom() - yLblH), Justification.bottomRight, false);
      inner.removeFromLeft(4);
    }
    if (pl.kind === Kind.Curves) this.drawCurvesPlot(g, inner);
    else if (pl.kind === Kind.Bars) this.drawBarsPlot(g, inner);
  }

  drawCurvesPlot(g, plotArea) {
    const pl = this.content.plot;
    const span = Math.max(1e-4, pl.yMax - pl.yMin);
    const toY = (v) => plotArea.getBottom() - ((v - pl.yMin) / span) * plotArea.h;
    g.setColour(theme.outline.withAlpha(0.35)); g.drawRect(plotArea, 0.75);
    for (const ref of pl.refs) {
      g.setColour(ref.colour);
      if (ref.horizontal) {
        const ry = toY(ref.value);
        if (ry >= plotArea.y - 1 && ry <= plotArea.getBottom() + 1) {
          if (ref.value === 0 && !ref.label) g.drawHorizontalLine(Math.round(ry), plotArea.x, plotArea.getRight());
          else g.drawDashedLine({ start: new Point(plotArea.x, ry), end: new Point(plotArea.getRight(), ry) }, [3, 3], 1);
        }
      } else {
        const rx = plotArea.x + ref.value * plotArea.w;
        g.drawDashedLine({ start: new Point(rx, plotArea.y), end: new Point(rx, plotArea.getBottom()) }, [3, 3], 1);
        if (ref.label) {
          g.setFont(theme.font(9.5, true));
          const lx = Math.min(plotArea.getRight() - 22, Math.max(plotArea.x, rx - 11));
          g.drawText(ref.label, new Rectangle(lx, plotArea.y + 1, 22, 11), Justification.centred, false);
        }
      }
    }
    g.saveState();
    g.reduceClipRegion(plotArea.toNearestInt().expanded(1));
    const zeroY = Math.min(plotArea.getBottom(), Math.max(plotArea.y, toY(0)));
    for (const cv of pl.curves) {
      const n = cv.y.length;
      if (n < 2) continue;
      const stroke = new Path();
      let inSeg = false, prev = 0;
      for (let i = 0; i < n; ++i) {
        const v = cv.y[i];
        if (!Number.isFinite(v) || v < pl.yMin - span * 4 || v > pl.yMax + span * 4) { inSeg = false; continue; }
        if (inSeg && !cv.stepped && Math.abs(v - prev) > span * 0.95) inSeg = false;
        const px = plotArea.x + plotArea.w * i / (n - 1), py = toY(v);
        if (!inSeg) { stroke.startNewSubPath(px, py); inSeg = true; }
        else { if (cv.stepped) stroke.lineTo(px, toY(prev)); stroke.lineTo(px, py); }
        prev = v;
      }
      if (cv.fillUnder && !stroke.isEmpty()) {
        const fill = stroke.clone();
        fill.lineTo(plotArea.getRight(), zeroY); fill.lineTo(plotArea.x, zeroY); fill.closeSubPath();
        g.setColour(cv.colour.withAlpha(0.14)); g.fillPath(fill);
      }
      g.setColour(cv.colour);
      if (cv.dashed) dashedStroke(g, stroke, [4, 3], cv.thickness);
      else g.strokePath(stroke, new PathStrokeType(cv.thickness, PathStrokeType.curved, PathStrokeType.rounded));
    }
    g.restoreState();
  }

  drawBarsPlot(g, plotArea) {
    const pl = this.content.plot;
    const n = pl.bars.length;
    if (n <= 0) return;
    g.setColour(theme.outline.withAlpha(0.35)); g.drawRect(plotArea, 0.75);
    let maxVal = 1;
    for (const v of pl.bars) maxVal = Math.max(maxVal, v);
    const slotW = plotArea.w / n, barW = Math.max(2, slotW * 0.68);
    for (let i = 0; i < n; ++i) {
      const v = Math.min(maxVal, Math.max(0, pl.bars[i]));
      const bh = (v / maxVal) * (plotArea.h - 4);
      const bx = plotArea.x + (i + 0.5) * slotW - barW * 0.5;
      const isMarker = i === pl.barMarker;
      if (bh > 0.5) {
        g.setColour(isMarker ? this.content.colour.brighter(0.4) : this.content.colour.withAlpha(0.82));
        theme.fillBox(g, new Rectangle(bx, plotArea.getBottom() - bh, barW, bh), Math.min(2, barW * 0.35));
      } else {
        g.setColour(theme.outline.brighter(0.1));
        g.fillRect(bx, plotArea.getBottom() - 1.5, barW, 1.5);
      }
      if (isMarker) {
        const cx = bx + barW * 0.5;
        g.setColour(theme.warning.withAlpha(0.75));
        g.drawDashedLine({ start: new Point(cx, plotArea.y), end: new Point(cx, plotArea.getBottom()) }, [2.5, 2.5], 1);
      }
    }
  }

  drawRangeGauge(g, area) {
    const pl = this.content.plot;
    area = area.clone();
    const span = Math.abs(pl.rangeMax - pl.rangeMin) > 1e-9 ? pl.rangeMax - pl.rangeMin : 1;
    const norm = Math.min(1, Math.max(0, (pl.rangeValue - pl.rangeMin) / span));
    const top = area.removeFromTop(15);
    g.setColour(theme.textDim); g.setFont(theme.font(10.5));
    g.drawText(pl.caption, top, Justification.centredLeft, false);
    g.setColour(this.content.colour.brighter(0.4)); g.setFont(theme.mono(11.5));
    g.drawText(formatNumber(pl.rangeValue), top, Justification.centredRight, false);
    const track = area.removeFromTop(14).withSizeKeepingCentre(area.w, 5);
    g.setColour(theme.outline); theme.fillBox(g, track, 2.5);
    g.setColour(this.content.colour); theme.fillBox(g, track.withWidth(track.w * norm), 2.5);
    const thumbX = track.x + track.w * norm;
    g.setColour(this.content.colour.brighter(0.6));
    g.fillEllipse(thumbX - 4.5, track.getCentreY() - 4.5, 9, 9);
    g.setColour(theme.textFaint); g.setFont(theme.mono(10));
    g.drawText(formatNumber(pl.rangeMin), area, Justification.bottomLeft, false);
    g.drawText(formatNumber(pl.rangeMax), area, Justification.bottomRight, false);
  }
}
