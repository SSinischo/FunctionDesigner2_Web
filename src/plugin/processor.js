// Port of src/plugin/PluginProcessor.{h,cpp}: owns the document, the parameters, the render worker and the
// audio thread, and is the UI's editing API. Every editing call is one undoable step.
import {
  NodeKind, visitTree, makeEmpty, makeNumber, makeVariable, makeOperator, makeCall, makeParam, cloneTree, findNode, findSlot, containsId,
  drawnNodes, curveNodes, sampleNodes, curvesToString, curvesFromString, setAllDrawings, transferDrawings,
  makeSampleNode, Slot,
} from '../core/node.js';
import { Library } from '../core/library.js';
import { parseFormula } from '../core/parser.js';
import { toText, formatNumber } from '../core/printer.js';
import { Document, ParamSlot, NodeDropAction, dropNodeInDocument } from '../core/document.js';
import { EditResult, applyInsert, expandBlock, numberToParam } from '../core/edits.js';
import { Curve, CurvePreset, CurveShape, curvePreset, curveOutput, curveValueText, withRange, flatCurve, makeCurveRange } from '../core/curve.js';
import { HarmonicChannel, applyHarmonicOpToNode, harmonicOpGenerates, setDrawnValueAt, hasDrawnLevels } from '../core/harmonicops.js';
import * as Layers from '../core/layers.js';
import { liveVariablesUsed, LiveValues } from '../core/compiler.js';
import { RenderRequest } from '../core/renderer.js';
import {
  Mode, kDefaultFrames, kDrawnHarmonics, kHarmonicTicks, kMaxHarmonicTick, kNumParamSlots, kFrameCountChoices, kMaxFrames, clampFrameCount,
} from '../core/types.js';
import {
  ImportMode, SampleSource, importSample, importSingleCycles, importModeShortName, isFftMode,
  sampleTableToString, sampleTableFromString,
} from '../core/sample.js';
import { ParameterState, ids, readEngineSettings, settingsToMessage, frameTargetForParam, frameTargetName, roundToInt } from './parameters.js';
import { FrameTarget, kNumFrameRoutes } from '../engine/synth.js';
import { ValueTree } from './valuetree.js';
import { requestToData, resultFromData, collectSamples, sampleToData } from './serialize.js';

export const AuditionUse = Object.freeze({ Replace: 0, NewSketch: 1, Morph: 2, Blend: 3 });
export const NewLayerStart = Object.freeze({ Everywhere: 0, AroundHere: 1, Nowhere: 2 });

function niceCeiling(v) {
  if (v <= 0) return 1;
  const magnitude = Math.pow(10, Math.floor(Math.log10(v)));
  for (const step of [1, 2, 5, 10]) if (v <= step * magnitude) return step * magnitude;
  return 10 * magnitude;
}

function drawingsToString(root, channel = 'levels') {
  return drawnNodes(root).map((n) => {
    if (n[channel].length === 0) return '-';
    // Up to the last nonzero value: the rest of the (mostly empty) kDrawnHarmonics are 0.
    let end = n[channel].length;
    while (end > 1 && n[channel][end - 1] === 0) --end;
    return n[channel].slice(0, end).map((v) => v.toFixed(4)).join(',');
  }).join(';');
}

/** Each drawn node's in-between harmonics (levels or phases), in pre-order: "tick:value" joined by ',',
    nodes by ';', '-' for none. */
function partialsToString(root, channel = 'partialLevels') {
  let any = false;
  const text = drawnNodes(root).map((n) => {
    if (n[channel].size === 0) return '-';
    any = true;
    return [...n[channel]].sort((a, b) => a[0] - b[0]).map(([t, v]) => t + ':' + v.toFixed(4)).join(',');
  }).join(';');
  return any ? text : '';
}

function partialsFromString(root, text, channel = 'partialLevels') {
  const nodes = drawnNodes(root);
  const parts = text.split(';').filter((t) => t.length > 0);
  for (let i = 0; i < nodes.length; ++i) {
    const m = new Map();
    if (i < parts.length) {
      for (const entry of parts[i].split(',')) {
        const [a, b] = entry.split(':');
        const tick = parseInt(a, 10), v = Math.fround(Math.min(1, Math.max(0, parseFloat(b) || 0)));
        if (tick > 0 && tick < kMaxHarmonicTick && tick % kHarmonicTicks !== 0 && v !== 0) m.set(tick, v);
      }
    }
    nodes[i][channel] = m;
  }
}

function levelsFromString(text) {
  const values = text.split(',').filter((t) => t.length > 0);
  const levels = [];
  for (let i = 0; i < Math.min(values.length, kDrawnHarmonics); ++i) {
    const v = parseFloat(values[i]);
    levels.push(Math.fround(Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0))));
  }
  if (!levels.some((v) => v !== 0)) return [];
  while (levels.length < kDrawnHarmonics) levels.push(0); // saved up to the last nonzero value
  return levels;
}

function drawingsFromString(root, text, channel = 'levels') {
  const nodes = drawnNodes(root);
  const parts = text.split(';').filter((t) => t.length > 0);
  for (let i = 0; i < nodes.length && i < parts.length; ++i)
    nodes[i][channel] = parts[i].trim() === '-' ? [] : levelsFromString(parts[i]);
}

function appendDrawings(root) {
  let key = '';
  for (const n of drawnNodes(root)) {
    key += n.levels.join(',') + ',/' + n.phases.join(',') + ',/';
    for (const [t, v] of n.partialLevels) key += t + ':' + v + ',';
    key += '/';
    for (const [t, v] of n.partialPhases) key += t + ':' + v + ',';
    key += ';';
  }
  key += curvesToString(root) + ';';
  for (const n of sampleNodes(root)) key += 's' + (n.sample ? n.sample.serial : 0) + ';';
  return key;
}

function sampleIndexList(root, tables) {
  return sampleNodes(root).map((n) => {
    if (!n.sample) return '-';
    let i = tables.indexOf(n.sample);
    if (i < 0) { tables.push(n.sample); i = tables.length - 1; }
    return String(i);
  }).join(',');
}

function samplesFromIndexList(root, text, tables) {
  const nodes = sampleNodes(root);
  const parts = text.split(',').filter((t) => t.length > 0);
  for (let i = 0; i < nodes.length && i < parts.length; ++i) {
    const part = parts[i].trim();
    const index = parseInt(part, 10);
    if (part !== '-' && index >= 0 && index < tables.length) nodes[i].sample = tables[index];
  }
}

function frameCountFor(frames) {
  for (const c of kFrameCountChoices) if (c >= frames) return c;
  return kMaxFrames;
}

function importSummary(t) {
  let s = t.numFrames + (t.numFrames === 1 ? ' frame · ' : ' frames · ') + importModeShortName(t.mode);
  if (t.mode === ImportMode.Fixed) s += ' ' + t.fixedSize;
  if (t.samplesPerCycle > 0 && t.mode !== ImportMode.Fixed && !isFftMode(t.mode)) s += ' · ' + t.samplesPerCycle.toFixed(1) + ' smp';
  return s;
}

function replaceParamWithNumber(slot, name, value) {
  if (!slot.v) return;
  if (slot.v.kind === NodeKind.Param && slot.v.name === name) { slot.v = makeNumber(value); return; }
  const n = slot.v;
  for (let i = 0; i < n.children.length; ++i) replaceParamWithNumber(new Slot(n.children, i), name, value);
}

const percent = (amount) => { const p = roundToInt(amount * 100); return (p > 0 ? '+' : '') + p + '%'; };

const kDefaultDroneNote = 60;
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage full or blocked */ } },
  remove(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

export class FD2Processor {
  static kMaxImportSeconds = 120.0;
  static kPatchExtension = '.fd2patch';

  constructor() {
    this.params = new ParameterState();
    this.doc = new Document();
    this.listeners = new Set();
    this.latest = null;
    this.audition = null; this.auditionTree = -1;
    this.renderSerial = 0;
    this.drawTargetId = 0; this.drawingAddedNode = false; this.drawingAddedLayer = false; this.drawChannel = HarmonicChannel.Levels;
    this.curveEditId = 0; this.curveEditBefore = new Curve();
    this.numberDragId = 0; this.numberDragBefore = 0; this.numberDragWasEmpty = false;
    this.lastRequestedParams = null; this.lastRequestedFrame = -1; this.renderPending = true;
    this.safeForAudio = true;
    this.statusText = '';
    this.sampleTextCache = new Map();
    this.patchFileName = '';
    this.sentSamples = new Set();

    // Engine state, as last reported by the audio thread.
    this.engineState = { liveFrame: -1, fxFrame: -1, activeVoices: 0, wheel: 0, live: new LiveValues(), droneActive: false, droneNote: kDefaultDroneNote };
    this.droneWanted = false;
    this.lastNotePlayed = kDefaultDroneNote;

    // UI layout (kept in the browser's storage, like the desktop app's UI settings file).
    this.uiPreviewHeight = -1; this.uiHarmonicsHeight = -1; this.uiPhaseHeight = -1;
    this.uiPhaseCollapsed = false; this.uiCentreTab = 0; this.uiNewLayerStart = 0;
    // The harmonics and phase strips' grid, shared by both: the step between bars and the first bar's position (both in
    // 1/kHarmonicTicks of a harmonic), and the harmonic last drawn or clicked, which zooming keeps in place.
    this.uiHarmonicStep = kHarmonicTicks; this.uiHarmonicStart = kHarmonicTicks; this.uiHarmonicAnchor = kHarmonicTicks;
    this.uiFormulaFolded = false; this.uiFormulaHidden = false; this.uiSynthFolded = false; this.uiKeyboardFolded = false;
    this.uiCurveSnap = false; this.uiCurveGridColumns = 8; this.uiCurveGridRows = 4; this.uiCurveSmooth = 0;
    this.uiEditorWidth = -1; this.uiEditorHeight = -1;
    this.uiTheme = 'nocturne'; this.uiMainColour = null; this.uiSecondColour = null;
    this.uiScale = 1.25;
    this.uiLaneHeights = new Map();

    this.audio = null; // { context, node }
    this.worker = new Worker(new URL('./render-worker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e) => { if (e.data.type === 'result') this.pendingResult = e.data.result; };
    this.pendingResult = null;
    this.renderChannel = new MessageChannel();
    this.worker.postMessage({ type: 'port', port: this.renderChannel.port2 }, [this.renderChannel.port2]);

    this.params.addListener(() => this.sendSettings());

    this.loadUiSettings();
    this.doc.setFormulaText('saw()');
    this.doc.state.mode = Mode.Waveform;
    const blocks = store.get('fd2.userBlocks');
    if (blocks) try { this.doc.userBlocks = JSON.parse(blocks); } catch { /* ignore */ }
    this.loadInitPatch();
    this.doc.clearHistory();
    this.statusText = 'Ready';
    this.requestRender();
    this.timer = setInterval(() => this.timerCallback(), 1000 / 30);
  }

  // ---- Audio -------------------------------------------------------------------------
  /** Starts audio (must follow a user gesture in browsers). */
  async startAudio() {
    if (this.audio) {
      if (this.audio.context.state !== 'running') await this.audio.context.resume();
      return true;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    const context = new AC({ latencyHint: 'interactive' });
    this.audio = { context, node: null, starting: true };
    await context.audioWorklet.addModule(new URL('../audio/worklet.js', import.meta.url));
    const node = new AudioWorkletNode(context, 'fd2-synth', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
    node.connect(context.destination);
    node.port.onmessage = (e) => {
      if (e.data.type === 'state') {
        const s = e.data;
        this.engineState = { ...s, live: Object.assign(new LiveValues(), s.live) };
      }
    };
    // Hand the audio thread a channel to the render worker (tables in, live values out).
    const ch = new MessageChannel();
    this.worker.postMessage({ type: 'port', port: ch.port2 }, [ch.port2]);
    node.port.postMessage({ type: 'renderPort', port: ch.port1 }, [ch.port1]);
    this.audio.node = node;
    this.audio.starting = false;
    this.sendSettings();
    node.port.postMessage({ type: 'drone', on: this.droneWanted });
    if (context.state !== 'running') await context.resume();
    return true;
  }

  isAudioRunning() { return !!(this.audio && this.audio.node && this.audio.context.state === 'running'); }

  sendSettings() {
    if (this.audio && this.audio.node)
      this.audio.node.port.postMessage({ type: 'settings', settings: settingsToMessage(readEngineSettings(this.params, this.safeForAudio)) });
  }

  /** MIDI from the on-screen keyboard, the computer keyboard or Web MIDI: [status, d1, d2]. */
  sendMidi(data) {
    const type = data[0] & 0xf0;
    if (type === 0x90 && data[2] > 0) this.lastNotePlayed = data[1];
    if (type === 0xb0 && data[1] === 1) this.engineState.wheel = data[2] / 127;
    if (!this.audio) { this.startAudio(); }
    const post = () => this.audio && this.audio.node && this.audio.node.port.postMessage({ type: 'midi', data });
    if (this.audio && this.audio.node) post();
    else setTimeout(post, 300);
    for (const l of this.listeners) l.midiEvent?.(data);
  }
  noteOn(note, velocity = 100, channel = 1) { this.sendMidi([0x90 | ((channel - 1) & 15), note, velocity]); }
  noteOff(note, channel = 1) { this.sendMidi([0x80 | ((channel - 1) & 15), note, 0]); }

  // ---- Listeners -------------------------------------------------------------------
  addListener(l) { this.listeners.add(l); }
  removeListener(l) { this.listeners.delete(l); }
  call(fn) { for (const l of [...this.listeners]) fn(l); }

  parameters() { return this.params; }
  document() { return this.doc; }
  latestRender() { return this.latest; }
  isMonoMode() { return this.params.getRaw(ids.voiceMode) > 0.5; }
  isStandalone() { return true; }

  // ---- Synth state (from the audio thread) -----------------------------------------
  liveFramePosition() { return this.engineState.liveFrame; }
  fxFramePosition() { return this.engineState.fxFrame; }
  activeVoiceCount() { return this.engineState.activeVoices; }
  modWheel() { return this.engineState.wheel; }
  liveValues() { return this.engineState.live; }

  setDrone(on) {
    this.droneWanted = on;
    if (on && !this.audio) this.startAudio();
    if (this.audio && this.audio.node) this.audio.node.port.postMessage({ type: 'drone', on });
    this.engineState.droneActive = on;
    if (on) this.engineState.droneNote = this.lastNotePlayed;
  }
  isDroneOn() { return this.droneWanted; }
  droneNote() { return this.engineState.droneActive ? this.engineState.droneNote : this.lastNotePlayed; }
  static noteName(note) {
    const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    return names[((note % 12) + 12) % 12] + (Math.floor(note / 12) - 2);
  }

  // ---- Timer -----------------------------------------------------------------------
  timerCallback() {
    if (this.pendingResult) {
      const r = resultFromData(this.pendingResult);
      this.pendingResult = null;
      this.latest = r;
      if (r.usesFrame) this.fireTip('frame');
      this.call((l) => l.renderUpdated?.());
    }
    const params = this.effectiveParameterValues();
    const frame = this.params.getRaw(ids.frame);
    const sweeping = this.doc.axis3D !== 'frame';
    if (this.renderPending || !sameParams(params, this.lastRequestedParams)
        || (sweeping && Math.abs(frame - this.lastRequestedFrame) > 1.0e-4))
      this.requestRender();
  }

  effectiveParameterValues() {
    const values = new Map();
    const w = this.modWheel();
    for (let i = 0; i < kNumParamSlots; ++i) {
      const s = this.doc.state.slots[i];
      if (!s.inUse()) continue;
      const norm = Math.min(1, Math.max(0, this.params.getRaw(ids.slot(i)) + w * s.wheelDepth));
      values.set(s.name, s.toValue(norm));
    }
    return values;
  }

  requestRender() {
    const rq = new RenderRequest();
    const auditionOutput = this.audition != null && this.auditionTree < 0;
    rq.root = cloneTree(auditionOutput ? this.audition : this.doc.state.root, false);
    rq.liveMask = liveVariablesUsed(rq.root);
    this.doc.state.sketches.forEach((sk, i) => {
      const auditionThis = this.audition != null && this.auditionTree === i;
      rq.extraRoots.push(cloneTree(auditionThis ? this.audition : sk, false));
      rq.liveMask |= liveVariablesUsed(rq.extraRoots[rq.extraRoots.length - 1]);
    });
    if (this.audition) {
      rq.viewNodeId = this.auditionTree < 0 ? 0 : this.audition.id;
      rq.audioNodeId = this.auditionTree < 0 ? 0 : this.audition.id;
    } else {
      rq.viewNodeId = this.doc.state.selectedId;
      rq.audioNodeId = this.doc.hearSelection ? this.doc.state.selectedId : 0;
    }
    rq.mode = this.doc.state.mode;
    rq.numFrames = this.doc.state.frameCount;
    rq.params = this.effectiveParameterValues();
    rq.safeOutput = this.doc.state.safeOutput;
    rq.serial = ++this.renderSerial;
    const frame = this.params.getRaw(ids.frame);
    if (this.doc.axis3D !== 'frame') {
      const slot = this.doc.slotIndex(this.doc.axis3D);
      if (slot >= 0) {
        rq.sweepParam = this.doc.axis3D;
        rq.sweepMin = this.doc.state.slots[slot].minValue;
        rq.sweepMax = this.doc.state.slots[slot].maxValue;
        rq.sweepFrame = frame;
      }
    }
    let key = toText(rq.root) + '|' + rq.mode + '|' + rq.numFrames + '|' + (rq.safeOutput ? 1 : 0) + '|' + rq.audioNodeId + '|';
    if (rq.audioNodeId !== 0) for (const sk of rq.extraRoots) key += toText(sk) + '|';
    for (const [name, value] of rq.params) key += name + '=' + value + ';';
    key += appendDrawings(rq.root);
    if (rq.audioNodeId !== 0) for (const sk of rq.extraRoots) key += appendDrawings(sk);

    this.lastRequestedParams = rq.params;
    this.lastRequestedFrame = frame;
    this.renderPending = false;

    // Imported tables go to the worker once each.
    const newTables = [];
    for (const [serial, t] of collectSamples([rq.root, ...rq.extraRoots]))
      if (!this.sentSamples.has(serial)) { this.sentSamples.add(serial); newTables.push(sampleToData(t)); }
    if (newTables.length) this.worker.postMessage({ type: 'samples', tables: newTables });
    this.worker.postMessage({ type: 'request', request: requestToData(rq), key });
  }

  fireTip(id) { this.call((l) => l.tipEvent?.(id)); }
  showTip(id) { this.fireTip(id); }

  documentChanged() {
    const wasSafe = this.safeForAudio;
    this.safeForAudio = this.doc.state.safeOutput;
    if (wasSafe !== this.safeForAudio) this.sendSettings();
    let live = liveVariablesUsed(this.doc.state.root);
    for (const sk of this.doc.state.sketches) live |= liveVariablesUsed(sk);
    if (live !== 0) this.fireTip('live-variables');
    store.set('fd2.userBlocks', JSON.stringify(this.doc.userBlocks));
    this.requestRender();
    this.call((l) => l.documentChanged?.());
  }

  setStatus(message) {
    this.statusText = message;
    this.call((l) => l.statusChanged?.());
  }
  getStatus() { return this.statusText; }

  // ---- Editing API ------------------------------------------------------------------
  edit(fn) {
    this.audition = null;
    this.auditionTree = -1;
    this.doc.pushUndo();
    const result = fn(this.doc);
    if (!result.changed) {
      this.doc.discardLastUndo();
      if (result.message) this.setStatus(result.message);
      return false;
    }
    this.initialiseNewSlots(this.doc.applied(result));
    if (result.message) this.setStatus(result.message);
    this.documentChanged();
    return true;
  }

  toggleCollapsed(id) {
    const n = this.doc.findAnywhere(id);
    if (n) { n.collapsed = !n.collapsed; this.call((l) => l.documentChanged?.()); }
  }

  select(id) {
    if (id === this.doc.state.selectedId) return;
    this.doc.select(id);
    this.documentChanged();
  }

  undo() {
    this.clearAudition();
    if (this.doc.undo()) { this.setStatus('Undone.'); this.documentChanged(); }
    else this.setStatus('Nothing to undo');
  }

  redo() {
    if (this.doc.redo()) { this.setStatus('Redone.'); this.documentChanged(); }
    else this.setStatus('Nothing to redo');
  }

  setFormulaText(text) {
    const parsed = parseFormula(text);
    if (!parsed.ok()) return parsed.error;
    this.edit((d) => {
      if (d.state.root) transferDrawings(d.state.root, parsed.root);
      d.state.root = parsed.root;
      return EditResult.done(parsed.root.id, 'Formula updated.');
    });
    return '';
  }

  applyItem(targetId, item, invert) {
    this.edit((d) => {
      const id = targetId !== 0 ? targetId : d.selectedOrRoot();
      const root = d.treeRootFor(id);
      if (!root) return EditResult.none('Nothing selected');
      return applyInsert(root, id, item, invert);
    });
  }

  /** Loads a template as one undo step. A whole sound (see Template) also resets the synth and applies its settings. */
  loadTemplate(t) {
    const parsed = parseFormula(t.formula);
    if (!parsed.ok()) return;

    // Your sketches stay unless the template brings its own, and so do the knobs they use: same slots, ranges,
    // mod wheel depths and values. (The template's knobs come first if the slots run out.)
    const kept = [];
    if (!t.sketches.length) {
      const inSketches = new Set();
      for (const sketch of this.doc.state.sketches)
        visitTree(sketch, (n) => { if (n.kind === NodeKind.Param) inSketches.add(n.name); });
      for (const k of t.knobs) inSketches.delete(k.name); // the template's own definition replaces yours

      for (let i = 0; i < kNumParamSlots; ++i)
        if (inSketches.has(this.doc.state.slots[i].name)) kept.push(i);
      while (kept.length && kept.length + t.knobs.length > kNumParamSlots) kept.pop();
    }

    // A whole sound starts from every synth knob at its default (the knob slots are set below).
    if (t.isWholeSound()) {
      const keptKnobs = new Set(kept.map((slot) => ids.slot(slot)));
      for (const def of this.params.defs) if (!keptKnobs.has(def.id)) this.params.set(def.id, def.defaultValue);
      for (const s of t.synth) this.params.set(s.id, s.value);
      for (let i = 0; i < t.routes.length && i < kNumFrameRoutes; ++i) {
        this.params.set(ids.frameRouteTarget(i), frameTargetForParam(t.routes[i].target));
        this.params.set(ids.frameRouteAmount(i), t.routes[i].amount);
      }
    }

    this.edit((d) => {
      d.state.root = parsed.root;
      d.state.mode = t.mode;

      if (t.drawn.length) setAllDrawings(d.state.root, t.drawn);
      const drawn = drawnNodes(d.state.root);
      for (let i = 0; i < drawn.length && i < t.drawings.length; ++i) drawn[i].levels = t.drawings[i].slice();

      const curves = curveNodes(d.state.root);
      curves.forEach((c, i) => { c.curve = i < t.curves.length ? t.curves[i].clone() : Curve.full(); });

      // Its sketches replace yours; a template without any leaves yours alone.
      if (t.sketches.length) {
        d.state.sketches = [];
        for (const text of t.sketches) {
          const sketch = parseFormula(text);
          if (sketch.ok()) d.state.sketches.push(sketch.root);
        }
      }

      // A template is a fresh start apart from the kept knobs: its own take the first free slots, and any
      // other name it uses gets one as it binds.
      d.state.slots = d.state.slots.map((s, i) => (kept.includes(i) ? s : new ParamSlot()));
      for (const k of t.knobs) {
        const free = d.firstFreeSlot();
        if (free < 0) break;
        const s = d.state.slots[free];
        s.name = k.name; s.minValue = k.minValue; s.maxValue = k.maxValue; s.wheelDepth = k.wheelDepth;
      }
      d.axis3D = t.axis3D;

      // A whole sound's levels were set with Safe output on.
      if (t.isWholeSound()) d.state.safeOutput = true;

      return EditResult.done(parsed.root.id, "Loaded '" + t.name + "': " + t.note);
    });

    for (const k of t.knobs) {
      const slot = this.doc.slotIndex(k.name);
      if (slot >= 0) this.setSlotNormalized(slot, this.doc.state.slots[slot].toNormalized(k.value));
    }
  }

  setMode(m) {
    if (this.doc.state.mode === m) return;
    if (m === Mode.Spectral) this.fireTip('spectral');
    this.edit((d) => { d.state.mode = m; return EditResult.done(0, m === Mode.Spectral ? 'Spectral mode' : 'Waveform mode'); });
  }

  setSafeOutput(on) {
    if (this.doc.state.safeOutput === on) return;
    if (!on) this.fireTip('safe-off');
    this.edit((d) => { d.state.safeOutput = on; return EditResult.done(0, on ? 'Safe output on' : 'Safe output off (hard clip at 0 dBFS)'); });
  }

  setHearSelection(on) {
    this.doc.hearSelection = on;
    this.setStatus(on ? 'Hear selection on' : 'Hear selection off');
    if (on) this.fireTip('hear-selection');
    this.documentChanged();
  }

  setFrameCount(frames) {
    frames = clampFrameCount(frames);
    if (frames === this.doc.state.frameCount) return;
    this.edit((d) => { d.state.frameCount = frames; return EditResult.done(0, frames + ' frames'); });
  }

  openBox(id) {
    if (this.editTree(id, (root) => expandBlock(root, id))) this.fireTip('open-box');
  }

  set3DAxis(axis) { this.doc.axis3D = axis; this.documentChanged(); }

  // ---- Parameters ------------------------------------------------------------------
  setSlotNormalized(slot, normalized) {
    if (slot >= 0 && slot < kNumParamSlots) this.params.setNormalized(ids.slot(slot), Math.min(1, Math.max(0, normalized)));
  }
  initialiseNewSlots(slots, normalized = 0.5) { for (const s of slots) this.setSlotNormalized(s, normalized); }
  slotParameter(slot) { return slot < 0 || slot >= kNumParamSlots ? null : this.params.getParameter(ids.slot(slot)); }
  parameterValue(slot) {
    if (slot < 0 || slot >= kNumParamSlots) return 0;
    return this.doc.state.slots[slot].toValue(this.params.getRaw(ids.slot(slot)));
  }

  makeParameter(numberNodeId) {
    const n = this.doc.findAnywhere(numberNodeId);
    if (!n || n.kind !== NodeKind.Number) { this.setStatus('Select a number first'); return; }
    const slot = this.doc.firstFreeSlot();
    if (slot < 0) { this.setStatus('All 16 parameter slots in use'); return; }
    const v = n.number;
    let lo = 0, hi = 1;
    if (v > 1) { lo = 0; hi = niceCeiling(v * 2); }
    else if (v < 0 && v >= -1) { lo = -1; hi = 1; }
    else if (v < -1) { hi = niceCeiling(-v * 2); lo = -hi; }
    const name = this.doc.uniqueParamName('p');
    this.edit((d) => {
      const root = d.treeRootFor(numberNodeId);
      const r = root ? numberToParam(root, numberNodeId, name) : EditResult.none();
      if (r.changed) {
        const s = new ParamSlot();
        s.name = name; s.minValue = lo; s.maxValue = hi;
        d.state.slots[slot] = s;
      }
      return r;
    });
    this.setSlotNormalized(slot, (v - lo) / (hi - lo));
    this.fireTip('parameter');
  }

  createParameter(baseName) {
    const slot = this.doc.firstFreeSlot();
    if (slot < 0) { this.setStatus('All 16 parameter slots in use'); return -1; }
    const name = this.doc.uniqueParamName(baseName);
    this.edit((d) => {
      const s = new ParamSlot();
      s.name = name;
      d.state.slots[slot] = s;
      return EditResult.done(0, "Created parameter '" + name + "'");
    });
    this.setSlotNormalized(slot, 0.5);
    this.fireTip('parameter');
    return slot;
  }

  renameParameter(slot, newName) {
    const name = newName.trim();
    this.edit((d) => {
      const oldName = d.state.slots[slot].name;
      const err = d.renameParam(slot, name);
      if (err === null) return EditResult.none();
      if (err) return EditResult.none(err);
      if (oldName === name) return EditResult.none();
      if (d.axis3D === oldName) d.axis3D = name;
      return EditResult.done(0, "Renamed '" + oldName + "' to '" + name + "'");
    });
  }

  setParameterRange(slot, minValue, maxValue) {
    if (slot < 0 || slot >= kNumParamSlots || minValue === maxValue) { this.setStatus('Min and max must differ'); return; }
    const current = this.parameterValue(slot);
    this.edit((d) => {
      const s = d.state.slots[slot];
      s.minValue = minValue; s.maxValue = maxValue;
      return EditResult.done(0, "'" + s.name + "' range: " + formatNumber(minValue) + ' to ' + formatNumber(maxValue));
    });
    this.setSlotNormalized(slot, (current - minValue) / (maxValue - minValue));
  }

  setParameterWheelDepth(slot, depth) {
    this.edit((d) => {
      const s = d.state.slots[slot];
      s.wheelDepth = depth;
      return EditResult.done(0, depth === 0 ? "Mod wheel no longer moves '" + s.name + "'." : "The mod wheel now moves '" + s.name + "'.");
    });
  }

  removeParameter(slot) {
    if (slot < 0 || slot >= kNumParamSlots) return;
    const value = this.parameterValue(slot);
    this.edit((d) => {
      const s = d.state.slots[slot];
      if (!s.inUse()) return EditResult.none();
      const name = s.name;
      replaceParamWithNumber(new Slot(d.state, 'root'), name, value);
      for (let i = 0; i < d.state.sketches.length; ++i) replaceParamWithNumber(new Slot(d.state.sketches, i), name, value);
      if (d.axis3D === name) d.axis3D = 'frame';
      d.state.slots[slot] = new ParamSlot();
      return EditResult.done(0, "Removed '" + name + "' (replaced with " + formatNumber(value) + ')');
    });
  }

  saveSelectionAsBlock(name) {
    const n = this.doc.selectedNode();
    const trimmed = name.trim();
    if (!n || !trimmed) return;
    this.doc.userBlocks.push({ name: trimmed, formula: toText(n) });
    this.setStatus("Saved '" + trimmed + "' to My blocks");
    this.documentChanged();
  }

  deleteUserBlock(index) {
    if (index >= this.doc.userBlocks.length) return;
    this.doc.userBlocks.splice(index, 1);
    this.documentChanged();
  }

  // ---- Harmonic drawing ----------------------------------------------------------
  /** The drawing the harmonic editor edits: the selected node when it is a 'drawn' node, or the selected layer's
      source when that is one (see drawnNodeToEdit); else null. */
  selectedDrawnNode() {
    const n = this.doc.selectedNode();
    return n ? Layers.drawnNodeToEdit(n) : null;
  }

  beginDrawing(channel = HarmonicChannel.Levels) {
    this.clearAudition();
    this.doc.pushUndo();
    const target = this.selectedDrawnNode();
    this.drawTargetId = target ? target.id : 0;
    this.drawingAddedNode = this.drawingAddedLayer = false;
    this.drawChannel = channel;
  }

  /** True when the Layers view is showing and its base lane holds the selection (not a layer or a curve). */
  newDrawingIsALayer() {
    if (this.uiCentreTab !== 1) return false;
    // The base lane shows the selection: the whole stack, or anything in the base other than an automation curve.
    const stack = this.currentLayerStack();
    const selected = this.doc.state.selectedId;
    const n = this.doc.selectedNode();
    if (!n || selected === stack.topId) return true;
    const base = this.doc.findAnywhere(stack.baseId);
    return !!base && containsId(base, selected) && !n.isCurve();
  }

  /** The status message for a drawn node addDrawnNode added. */
  static addedDrawnMessage(asLayer, copied = false) {
    if (asLayer) return copied ? 'Harmonics copied to a new layer' : 'Added drawn-harmonics layer';
    return copied ? 'Harmonics copied' : 'Added drawn node';
  }

  /** Adds a new drawn node and selects it (for drawing with none selected): a new layer on top of the stack
      when the Layers view shows with its base selected (see newDrawingIsALayer; `out.asLayer` says so), else
      '+ drawn' around the tree holding the selection. */
  addDrawnNode(out = null) {
    const node = makeVariable('drawn');

    // In the Layers view with the base selected: a new layer on top of the stack, as addLayers adds one.
    if (this.newDrawingIsALayer()) {
      const stack = this.currentLayerStack();
      const root = this.doc.treeRootFor(stack.topId);
      if (root && Layers.wrapInLayer(root, stack.topId, Layers.BlendMode.Add, node, this.newLayerCurve(), 'drawn harmonics').changed) {
        this.doc.select(node.id);
        this.fireTip('layers');
        if (out) out.asLayer = true;
        return node;
      }
    }

    let root = this.doc.treeRootFor(this.doc.selectedOrRoot());
    if (!root) root = new Slot(this.doc.state, 'root');
    root.v = (!root.v || root.v.kind === NodeKind.Empty) ? node : makeOperator('+', [root.v, node]);
    this.doc.select(node.id);
    if (out) out.asLayer = false;
    return node;
  }

  setDrawn(harmonicIndex, value) {
    if (harmonicIndex >= 0 && harmonicIndex < kDrawnHarmonics) this.setDrawnAt((harmonicIndex + 1) * kHarmonicTicks, value);
  }

  /** Sets the value at a grid position: 1/kHarmonicTicks of a harmonic, so in-between harmonics too. */
  setDrawnAt(tick, value) {
    if (tick <= 0 || tick > kMaxHarmonicTick) return;
    value = Math.fround(Math.min(1, Math.max(0, value)));
    if (this.drawTargetId === 0) {
      if (value <= 0 || this.drawChannel === HarmonicChannel.Phases) return;
      const out = { asLayer: false };
      this.drawTargetId = this.addDrawnNode(out).id;
      this.drawingAddedNode = true;
      this.drawingAddedLayer = out.asLayer;
    }
    const n = this.doc.findAnywhere(this.drawTargetId);
    if (!n || !n.isDrawn()) return;
    setDrawnValueAt(n, this.drawChannel, tick, value);
    this.documentChanged();
  }

  endDrawing() {
    if (this.drawTargetId === 0) {
      this.doc.discardLastUndo();
      if (this.drawChannel === HarmonicChannel.Phases) this.setStatus('No drawn node selected');
      return;
    }
    if (this.drawingAddedNode) { this.setStatus(FD2Processor.addedDrawnMessage(this.drawingAddedLayer)); this.fireTip('drawn'); }
    else if (this.drawChannel === HarmonicChannel.Phases) this.setStatus('Phases updated');
    else this.setStatus('Drawing updated');
    this.drawTargetId = 0;
    this.drawingAddedNode = this.drawingAddedLayer = false;
    this.doc.ensureValidSelection();
    this.documentChanged();
  }

  /** `tick`: the clicked grid position (1/kHarmonicTicks of a harmonic); `count`: how many harmonics the
      whole-spectrum operations fill (the ones the view shows). */
  applyHarmonicOperation(channel, op, tick, seed, count = kDrawnHarmonics) {
    const phases = channel === HarmonicChannel.Phases;
    this.edit((d) => {
      let n = d.selectedNode() ? Layers.drawnNodeToEdit(d.selectedNode()) : null;
      const keep = d.state.selectedId; // a layer stays selected when its drawing changes
      let added = false;
      const out = { asLayer: false };
      if (!n) {
        if (phases || !harmonicOpGenerates(op)) return EditResult.none('No drawn node selected');
        n = this.addDrawnNode(out);
        added = true;
      }
      if (!applyHarmonicOpToNode(n, op, channel, tick, seed, count))
        return EditResult.none(phases ? "The phases didn't change." : "The drawing didn't change.");
      if (added) this.fireTip('drawn');
      return EditResult.done(added ? n.id : keep, added ? FD2Processor.addedDrawnMessage(out.asLayer) : phases ? 'Phases updated' : 'Drawing updated');
    });
  }

  /** Adds a new drawn node with these levels and phases (both may be empty) and selects it (one undo step):
      '+ drawn' in the tree that holds the selection, or a new layer when the Layers view shows with its base
      selected (see addDrawnNode). */
  addDrawnNodeWith(levels, phases) {
    this.edit(() => {
      const out = { asLayer: false };
      const n = this.addDrawnNode(out);
      n.levels = levels;
      n.phases = phases;
      this.fireTip('drawn');
      return EditResult.done(n.id, FD2Processor.addedDrawnMessage(out.asLayer, levels.length > 0));
    });
  }

  /** Sets the selected drawn node's levels to these whole harmonics at full level, every other harmonic off
      (one undo step). With no drawn node selected, adds one with them, as addDrawnNodeWith does. */
  setDrawnHarmonics(harmonics) {
    const levels = new Array(kDrawnHarmonics).fill(0);
    for (const h of harmonics) if (h >= 1 && h <= kDrawnHarmonics) levels[h - 1] = 1;
    if (!this.selectedDrawnNode()) { this.addDrawnNodeWith(levels, []); return; }
    this.edit((d) => {
      const n = Layers.drawnNodeToEdit(d.selectedNode());
      n.levels = levels;
      n.partialLevels = new Map();
      return EditResult.done(d.state.selectedId, 'Harmonics set');
    });
  }

  clearDrawn() {
    this.edit((d) => {
      const n = d.selectedNode() ? Layers.drawnNodeToEdit(d.selectedNode()) : null;
      if (!n) return EditResult.none('No drawn node selected');
      if (!hasDrawnLevels(n)) return EditResult.none('Nothing drawn');
      n.levels = [];
      n.partialLevels = new Map();
      return EditResult.done(d.state.selectedId, 'Drawing cleared');
    });
  }

  // ---- Layers ------------------------------------------------------------------------
  selectedTreeRoot() {
    const root = this.doc.treeRootFor(this.doc.selectedOrRoot());
    return root ? root.v : this.doc.state.root;
  }

  currentLayerStack() {
    const root = this.selectedTreeRoot();
    return root ? Layers.findLayerStack(root, this.doc.state.selectedId) : new Layers.LayerStack();
  }

  frameSliderPosition() { return this.params.getRaw(ids.frame); }
  displayFramePosition() { const live = this.liveFramePosition(); return live >= 0 ? live : this.frameSliderPosition(); }
  setFrameSliderPosition(position) { this.params.set(ids.frame, Math.min(1, Math.max(0, position))); }

  frameRouteTarget(route) {
    if (route < 0 || route >= kNumFrameRoutes) return FrameTarget.None;
    const t = Math.trunc(this.params.getRaw(ids.frameRouteTarget(route)));
    return t > 0 && t < FrameTarget.Count ? t : FrameTarget.None;
  }
  frameRouteAmount(route) { return route >= 0 && route < kNumFrameRoutes ? this.params.getRaw(ids.frameRouteAmount(route)) : 0; }
  frameRouteFor(paramId) {
    const target = frameTargetForParam(paramId);
    if (target === FrameTarget.None) return -1;
    for (let i = 0; i < kNumFrameRoutes; ++i) if (this.frameRouteTarget(i) === target) return i;
    return -1;
  }

  routeFrameTo(paramId, amount) {
    const target = frameTargetForParam(paramId);
    if (target === FrameTarget.None) { this.setStatus('Frame routes to FX and filter knobs only'); return false; }
    let route = this.frameRouteFor(paramId);
    for (let i = 0; i < kNumFrameRoutes && route < 0; ++i) if (this.frameRouteTarget(i) === FrameTarget.None) route = i;
    if (route < 0) { this.setStatus('All ' + kNumFrameRoutes + ' frame routes in use'); return false; }
    this.params.set(ids.frameRouteTarget(route), target);
    this.params.set(ids.frameRouteAmount(route), Math.min(1, Math.max(-1, amount)));
    this.setStatus('Frame > ' + frameTargetName(target) + ' ' + percent(amount)
      + (target === FrameTarget.FilterCutoff || target === FrameTarget.FilterReso ? ' (per note)' : ' (lead note)'));
    return true;
  }

  setFrameRouteAmount(route, amount) {
    if (route >= 0 && route < kNumFrameRoutes) this.params.set(ids.frameRouteAmount(route), Math.min(1, Math.max(-1, amount)));
  }

  clearFrameRoute(route) {
    if (route < 0 || route >= kNumFrameRoutes) return;
    const target = this.frameRouteTarget(route);
    this.params.set(ids.frameRouteTarget(route), 0);
    this.params.set(ids.frameRouteAmount(route), 0);
    if (target !== FrameTarget.None) this.setStatus('Removed Frame > ' + frameTargetName(target));
  }

  newLayerCurve() {
    switch (this.uiNewLayerStart) {
      case NewLayerStart.AroundHere: return curvePreset(CurvePreset.AroundHere, this.frameSliderPosition(), CurveShape.Smooth);
      case NewLayerStart.Nowhere: return curvePreset(CurvePreset.Off, 0, CurveShape.Smooth);
    }
    return Curve.full();
  }

  /** layers: [{ mode, wave, label }] */
  addLayers(layers, targetId = 0) {
    if (layers.length === 0) return;
    const curve = this.newLayerCurve();
    let drawnAdded = false;
    const changed = this.edit((d) => {
      let target = targetId;
      if (target === 0) {
        const stack = this.currentLayerStack();
        target = stack.topId !== 0 ? stack.topId : d.state.root.id;
      }
      const root = d.treeRootFor(target);
      if (!root) return EditResult.none('Nothing selected');
      let first = new EditResult();
      const labels = [];
      for (const l of layers) {
        const wave = l.wave ? cloneTree(l.wave, true) : makeEmpty();
        const drawn = wave.isDrawn();
        const waveId = wave.id;
        const r = Layers.wrapInLayer(root, target, l.mode, wave, curve, l.label);
        if (!r.changed) return r;
        if (!first.changed) {
          first = r;
          if (drawn) { first.selection = waveId; drawnAdded = true; }
        }
        target = r.selection;
        labels.push(l.label);
      }
      if (layers.length === 1) return first;
      return EditResult.done(first.selection, 'Added ' + layers.length + ' layers: ' + labels.join(', '));
    });
    if (!changed) return;
    this.fireTip('layers');
    if (drawnAdded) { this.setStatus('Added drawn-harmonics layer'); this.fireTip('drawn'); }
  }

  /** Adds one blank layer (one undo step), placed as addLayers places them, and selects it. Its wave is
      empty and it starts muted, so it is silent until its source is chosen (setLayerWave unmutes it). */
  addBlankLayer(targetId = 0) {
    const curve = this.newLayerCurve();
    const changed = this.edit((d) => {
      // Placed as addLayers places them.
      let target = targetId;
      if (target === 0) {
        const stack = this.currentLayerStack();
        target = stack.topId !== 0 ? stack.topId : d.state.root.id;
      }
      const root = d.treeRootFor(target);
      if (!root) return EditResult.none('Nothing selected');
      const r = Layers.wrapInLayer(root, target, Layers.BlendMode.Add, makeEmpty(), curve, 'blank');
      if (!r.changed) return r;
      // Muted while blank: an empty wave would play its default (harmonic 2).
      const layer = findNode(root.v, r.selection);
      if (layer) layer.bypassed = true;
      r.message = 'Blank layer added';
      return r;
    });
    if (changed) this.fireTip('layers');
  }

  /** Pastes a copy of a layer (see copyOfLayer; drawings included), placed as addLayers places them, and selects it. */
  pasteLayer(layer, targetId = 0) {
    const changed = this.edit((d) => {
      // Placed as addLayers places them.
      let target = targetId;
      if (target === 0) {
        const stack = this.currentLayerStack();
        target = stack.topId !== 0 ? stack.topId : d.state.root.id;
      }
      const root = d.treeRootFor(target);
      if (!root) return EditResult.none('Nothing selected');
      return Layers.pasteLayer(root, target, layer);
    });
    if (changed) this.fireTip('layers');
  }

  setLayerBlendMode(layerId, mode) {
    this.editTree(layerId, (root) => Layers.setBlendMode(root, layerId, mode));
    if (mode === Layers.BlendMode.FM && this.doc.state.mode === Mode.Spectral) this.setStatus('FM has no effect in spectral mode');
  }

  setLayerWave(layerId, wave) {
    this.editTree(layerId, (root) => {
      const n = findNode(root.v, layerId);
      if (!n || !Layers.isLayer(n) || n.children.length < 2) return EditResult.none('No layer selected');
      const wasBlank = Layers.isBlankLayer(n);
      const fresh = wave.wave ? cloneTree(wave.wave, true) : makeEmpty();
      n.children[1] = fresh;
      // A blank layer starts muted (see addBlankLayer): it sounds once it has a source.
      if (wasBlank && fresh.kind !== NodeKind.Empty) {
        n.bypassed = false;
        return EditResult.done(fresh.isDrawn() ? fresh.id : layerId, 'Layer source: ' + wave.label);
      }
      return EditResult.done(fresh.isDrawn() ? fresh.id : layerId, 'The layer now plays ' + wave.label + '. Its curve is unchanged.');
    });
  }

  removeLayer(layerId) { this.editTree(layerId, (root) => Layers.removeLayer(root, layerId)); }
  moveLayer(layerId, direction) { this.editTree(layerId, (root) => Layers.moveLayer(root, layerId, direction)); }

  toggleLayerMute(layerId) {
    this.editTree(layerId, (root) => {
      const n = findNode(root.v, layerId);
      if (!n || !Layers.isLayer(n)) return EditResult.none();
      n.bypassed = !n.bypassed;
      return EditResult.done(layerId, n.bypassed ? 'Layer muted' : 'Layer unmuted');
    });
  }

  layerTheBase(baseId) {
    const curve = this.newLayerCurve();
    this.editTree(baseId, (root) => Layers.layerTheBase(root, baseId, curve));
  }

  makeStrengthACurve(layerId, following) {
    this.editTree(layerId, (root) => {
      const n = findNode(root.v, layerId);
      if (!n || !Layers.isLayer(n) || n.children.length < 3) return EditResult.none();
      if (Layers.strengthCurveNode(n)) return EditResult.none('Already a curve');
      n.children[2] = Layers.makeCurveNode(following);
      return EditResult.done(layerId, 'Converted to curve');
    });
  }

  setLayerStrength(layerId, strength, label) {
    this.editTree(layerId, (root) => {
      const n = findNode(root.v, layerId);
      if (!n || !Layers.isLayer(n) || n.children.length < 3) return EditResult.none('No layer selected');
      const fresh = strength ? cloneTree(strength, true) : makeEmpty();
      n.children[2] = fresh;
      return EditResult.done(fresh.id, 'Layer strength: ' + label);
    });
  }

  beginCurveEdit(curveNodeId) {
    const n = this.doc.findAnywhere(curveNodeId);
    if (!n || !n.isCurve()) return;
    this.clearAudition();
    this.doc.pushUndo();
    this.curveEditId = curveNodeId;
    this.curveEditBefore = n.curve.clone();
  }

  updateCurveEdit(curve) {
    const n = this.curveEditId !== 0 ? this.doc.findAnywhere(this.curveEditId) : null;
    if (!n || !n.isCurve() || n.curve.equals(curve)) return;
    n.curve = curve.clone();
    this.documentChanged();
  }

  endCurveEdit() {
    if (this.curveEditId === 0) return;
    const n = this.doc.findAnywhere(this.curveEditId);
    if (!n || n.curve.equals(this.curveEditBefore)) this.doc.discardLastUndo();
    else this.setStatus('Curve updated');
    this.curveEditId = 0;
    this.documentChanged();
  }

  /** Sets a curve's range (one undo step). The drawn values stay where they are, clamped to the new range. */
  setCurveRange(curveNodeId, range) {
    const n = this.doc.findAnywhere(curveNodeId);
    if (!n || !n.isCurve()) return;
    const wholeChanged = range.whole !== n.curve.range.whole;
    const limitsChanged = range.low !== n.curve.range.low || range.high !== n.curve.range.high;
    const message = limitsChanged
      ? 'Range ' + curveValueText(range, range.low) + ' to ' + curveValueText(range, range.high)
      : (range.whole ? 'Whole numbers on' : 'Whole numbers off');
    this.setCurve(curveNodeId, withRange(n.curve, range), wholeChanged || limitsChanged ? message : '');
  }

  // ---- Automation (see core/layers.js): a curve in an input, drawn in the Layers view ----
  /** The value automating this node would start from: a number's, a parameter's, or an empty input's numeric default. */
  automatableValue(id) {
    const n = this.doc.findAnywhere(id);
    if (!n) return null;
    if (n.kind === NodeKind.Param) {
      const slot = this.doc.slotIndex(n.name);
      return slot >= 0 ? this.parameterValue(slot) : null;
    }
    return this.draggableNumber(id);
  }

  /** Replaces a number, parameter or empty number input with a curve held at its value (one undo step) and
      selects it. The range holds the value with room either side (a parameter's own range); inputs that count
      (cycles, steps, bits) get whole numbers. */
  automate(id) {
    const value = this.automatableValue(id);
    const n = this.doc.findAnywhere(id);
    if (value == null || !n) { this.setStatus('Select a number first'); return; }

    const p = this.doc.parentInfoAnywhere(id);
    const spec = p ? Library.instance().argSpecFor(p.parent, p.index) : null;
    const whole = !!spec && Layers.inputWantsWholeNumbers(spec.name);

    let range = Layers.automationRange(value, whole);
    if (n.kind === NodeKind.Param) {
      // A parameter's automation spans its knob's range.
      const s = this.doc.state.slots[this.doc.slotIndex(n.name)];
      range = makeCurveRange(s.minValue, s.maxValue, whole) || range;
    }

    this.editTree(id, (root) => Layers.automateNode(root, id, flatCurve(value, range)));
  }

  /** Puts a number back in an automation curve's place: its value at the current frame (one undo step). */
  removeAutomation(curveNodeId) {
    const n = this.doc.findAnywhere(curveNodeId);
    if (!n || !n.isCurve()) return;
    const value = curveOutput(n.curve, this.displayFramePosition());
    this.editTree(curveNodeId, (root) => Layers.removeAutomation(root, curveNodeId, value));
  }

  /** The value a drag on this node starts from, or null. */
  draggableNumber(id) {
    const n = this.doc.findAnywhere(id);
    if (!n) return null;
    if (n.kind === NodeKind.Number) return n.number;
    if (n.kind !== NodeKind.Empty) return null;
    const p = this.doc.parentInfoAnywhere(id);
    if (!p) return null;
    const spec = Library.instance().argSpecFor(p.parent, p.index);
    if (!spec) return 0;
    if (spec.defaultTree && spec.defaultTree.kind === NodeKind.Number) return spec.defaultTree.number;
    return null;
  }

  beginNumberDrag(numberNodeId) {
    const start = this.draggableNumber(numberNodeId);
    const n = this.doc.findAnywhere(numberNodeId);
    if (!n || start === null) return;
    this.clearAudition();
    this.doc.pushUndo();
    this.numberDragId = numberNodeId;
    this.numberDragBefore = start;
    this.numberDragWasEmpty = n.kind === NodeKind.Empty;
    if (this.numberDragWasEmpty) {
      n.kind = NodeKind.Number;
      n.number = start;
      this.documentChanged();
    }
  }

  updateNumberDrag(value) {
    const n = this.numberDragId !== 0 ? this.doc.findAnywhere(this.numberDragId) : null;
    if (!n || n.kind !== NodeKind.Number || n.number === value) return;
    n.number = value;
    this.documentChanged();
  }

  endNumberDrag() {
    if (this.numberDragId === 0) return;
    const n = this.doc.findAnywhere(this.numberDragId);
    if (!n || n.number === this.numberDragBefore) {
      if (n && this.numberDragWasEmpty) n.kind = NodeKind.Empty;
      this.doc.discardLastUndo();
    }
    this.numberDragId = 0;
    this.numberDragWasEmpty = false;
    this.documentChanged();
  }

  setCurve(curveNodeId, curve, message) {
    this.editTree(curveNodeId, (root) => {
      const n = findNode(root.v, curveNodeId);
      if (!n || !n.isCurve()) return EditResult.none();
      if (n.curve.equals(curve)) return EditResult.none(message);
      n.curve = curve.clone();
      return EditResult.done(0, message);
    });
  }

  // ---- Audition (Mutate) --------------------------------------------------------------
  setAudition(root, treeIndex = -1) { this.audition = root; this.auditionTree = treeIndex; this.requestRender(); }
  clearAudition() {
    if (!this.audition) return;
    this.audition = null;
    this.auditionTree = -1;
    this.requestRender();
  }
  isAuditioning() { return this.audition != null; }

  reserveBlendParameter() {
    const slot = this.doc.firstFreeSlot();
    if (slot < 0) { this.setStatus('All 16 parameter slots in use'); return { slot: -1, name: '' }; }
    return { slot, name: this.doc.uniqueParamName('blend') };
  }

  commitAudition(use = AuditionUse.Replace) {
    if (!this.audition) return;
    const chosen = this.audition, tree = this.auditionTree;
    this.audition = null;
    this.auditionTree = -1;
    let blend = { slot: -1, name: '' };
    if (use === AuditionUse.Blend && (blend = this.reserveBlendParameter()).slot < 0) { this.requestRender(); return; }
    const changed = this.edit((d) => {
      if (tree >= d.state.sketches.length) return EditResult.none();
      const target = tree < 0 ? new Slot(d.state, 'root') : new Slot(d.state.sketches, tree);
      switch (use) {
        case AuditionUse.Replace: target.v = chosen; return EditResult.done(chosen.id, 'Variation kept');
        case AuditionUse.NewSketch: {
          const copy = cloneTree(chosen, true);
          d.state.sketches.push(copy);
          return EditResult.done(copy.id, 'Variation saved as sketch');
        }
        case AuditionUse.Morph:
          target.v = makeCall('morph', [target.v, cloneTree(chosen, true)]);
          return EditResult.done(target.v.id, 'Morphed to variation');
        case AuditionUse.Blend: {
          const s = new ParamSlot();
          s.name = blend.name;
          d.state.slots[blend.slot] = s;
          target.v = makeCall('mix', [target.v, cloneTree(chosen, true), makeParam(blend.name)]);
          return EditResult.done(target.v.id, "Blend knob: '" + blend.name + "'");
        }
      }
      return EditResult.none();
    });
    if (!changed) return;
    if (use === AuditionUse.Blend) { this.setSlotNormalized(blend.slot, 0.5); this.fireTip('parameter'); }
    if (use === AuditionUse.NewSketch) this.fireTip('sketches');
  }

  // ---- Trees ------------------------------------------------------------------------
  editTree(anyId, fn) {
    return this.edit((d) => {
      const root = d.treeRootFor(anyId);
      if (!root) return EditResult.none();
      const r = fn(root);
      d.dropEmptySketches();
      return r;
    });
  }

  dropNodeOnto(source, target, action) {
    let blend = { slot: -1, name: '' };
    if (action === NodeDropAction.Blend && (blend = this.reserveBlendParameter()).slot < 0) return;
    const changed = this.edit((d) => {
      const r = dropNodeInDocument(d, source, target, action, blend.name);
      if (r.changed && action === NodeDropAction.Blend) {
        const s = new ParamSlot();
        s.name = blend.name;
        d.state.slots[blend.slot] = s;
      }
      return r;
    });
    if (changed && action === NodeDropAction.Blend) { this.setSlotNormalized(blend.slot, 0.5); this.fireTip('parameter'); }
  }

  newSketch(tree, message) {
    if (!tree) return;
    if (this.edit((d) => { d.state.sketches.push(tree); return EditResult.done(tree.id, message); })) this.fireTip('sketches');
  }

  copyToNewSketch(id) {
    const n = this.doc.findAnywhere(id);
    if (n) this.newSketch(cloneTree(n, true), 'Copied to new sketch');
  }

  deleteSketch(index) {
    this.edit((d) => {
      if (index < 0 || index >= d.state.sketches.length) return EditResult.none();
      d.state.sketches.splice(index, 1);
      return EditResult.done(d.state.root.id, 'Deleted the sketch.');
    });
  }

  useSketchAsOutput(index) {
    this.edit((d) => {
      if (index < 0 || index >= d.state.sketches.length) return EditResult.none();
      const t = d.state.root; d.state.root = d.state.sketches[index]; d.state.sketches[index] = t;
      return EditResult.done(d.state.root.id, 'Swapped sketch and formula');
    });
  }

  setTreeText(treeRootId, text) {
    if (this.doc.treeIndexOf(treeRootId) === -1) return this.setFormulaText(text);
    const parsed = parseFormula(text);
    if (!parsed.ok()) return parsed.error;
    this.edit((d) => {
      const root = d.treeRootFor(treeRootId);
      if (!root) return EditResult.none();
      if (root.v) transferDrawings(root.v, parsed.root);
      root.v = parsed.root;
      return EditResult.done(parsed.root.id, 'Sketch updated.');
    });
    return '';
  }

  // ---- Imported audio ----------------------------------------------------------------
  static isAudioFile(name) { return /\.(wav|wave|aif|aiff|flac|ogg|mp3)$/i.test(name); }

  /** Decodes an audio File to mono. Returns { source, error }. */
  static async loadAudioFile(file) {
    try {
      const bytes = await file.arrayBuffer();
      const AC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      let buffer = null;
      try {
        const ctx = new AC(1, 1, 44100);
        buffer = await ctx.decodeAudioData(bytes.slice(0));
      } catch {
        buffer = decodeAiff(bytes); // browsers can't decode AIFF themselves
      }
      if (!buffer) return { source: null, error: "Can't read " + file.name };
      const rate = buffer.sampleRate > 0 ? buffer.sampleRate : 44100;
      const length = Math.min(buffer.length, Math.floor(rate * FD2Processor.kMaxImportSeconds));
      if (length <= 0) return { source: null, error: file.name + ' is empty' };
      const channels = Math.max(1, buffer.numberOfChannels);
      const audio = new Float32Array(length);
      for (let c = 0; c < channels; ++c) {
        const data = buffer.getChannelData(c);
        for (let i = 0; i < length; ++i) audio[i] += data[i] / channels;
      }
      return { source: new SampleSource(audio, rate, file.name), error: '' };
    } catch {
      return { source: null, error: "Can't read " + file.name };
    }
  }

  async importAudioFiles(files, settings, asSketch) {
    files = [...files].filter((f) => FD2Processor.isAudioFile(f.name));
    if (files.length === 0) return 'Not an audio file';
    if (files.length === 1) {
      const { source, error } = await FD2Processor.loadAudioFile(files[0]);
      return source ? this.importAudio(source, settings, asSketch) : error;
    }
    files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    const sources = [];
    let error = '';
    for (const f of files) {
      const r = await FD2Processor.loadAudioFile(f);
      if (r.source) sources.push(r.source); else error = r.error;
    }
    if (sources.length === 0) return error;
    const r = importSingleCycles(sources, sources.length + ' files');
    return r.table ? this.addImportedTable(r.table, asSketch) : r.error;
  }

  importAudio(source, settings, asSketch) {
    const name = source ? source.name : '';
    const r = importSample(source, settings);
    if (!r.table) return name + ': ' + r.error;
    return this.addImportedTable(r.table, asSketch);
  }

  addImportedTable(table, asSketch) {
    if (!table) return 'Nothing imported';
    this.edit((d) => {
      const node = makeSampleNode(table);
      if (d.state.frameCount < table.numFrames) d.state.frameCount = frameCountFor(table.numFrames);
      if (asSketch) d.state.sketches.push(node);
      else { d.state.root = node; d.state.mode = Mode.Waveform; }
      return EditResult.done(node.id, 'Imported ' + table.name + ' · ' + importSummary(table));
    });
    if (asSketch) this.fireTip('sketches');
    return '';
  }

  reimportSample(nodeId, settings) {
    const node = this.doc.findAnywhere(nodeId);
    if (!node || !node.isSample() || !node.sample) return 'No sample selected';
    if (!node.sample.source) return 'Original audio not loaded';
    const r = importSample(node.sample.source, settings);
    if (!r.table) return r.error;
    this.edit((d) => {
      const n = d.findAnywhere(nodeId);
      if (!n) return EditResult.none();
      n.sample = r.table;
      if (d.state.frameCount < r.table.numFrames) d.state.frameCount = frameCountFor(r.table.numFrames);
      return EditResult.done(nodeId, 'Re-imported · ' + importSummary(r.table));
    });
    return '';
  }

  // ---- Documents and patches ------------------------------------------------------
  documentToTree() {
    const d = this.doc, t = new ValueTree('Document');
    t.setProperty('version', 1);
    t.setProperty('formula', d.formulaText());
    t.setProperty('mode', d.state.mode === Mode.Spectral ? 'spectral' : 'waveform');
    t.setProperty('safe', d.state.safeOutput);
    t.setProperty('frames', d.state.frameCount);
    t.setProperty('axis3D', d.axis3D);
    t.setProperty('drawings', drawingsToString(d.state.root));
    t.setProperty('phases', drawingsToString(d.state.root, 'phases'));
    if (partialsToString(d.state.root)) t.setProperty('partials', partialsToString(d.state.root));
    if (partialsToString(d.state.root, 'partialPhases')) t.setProperty('partialPhases', partialsToString(d.state.root, 'partialPhases'));
    t.setProperty('curves', curvesToString(d.state.root));
    const tables = [];
    const list = sampleIndexList(d.state.root, tables);
    if (list) t.setProperty('samples', list);
    d.state.slots.forEach((s, i) => {
      if (!s.inUse()) return;
      const st = new ValueTree('Slot');
      st.setProperty('index', i).setProperty('name', s.name).setProperty('min', s.minValue).setProperty('max', s.maxValue).setProperty('wheel', s.wheelDepth);
      t.appendChild(st);
    });
    for (const sk of d.state.sketches) {
      const st = new ValueTree('Sketch');
      st.setProperty('formula', toText(sk));
      st.setProperty('drawings', drawingsToString(sk));
      st.setProperty('phases', drawingsToString(sk, 'phases'));
      if (partialsToString(sk)) st.setProperty('partials', partialsToString(sk));
      if (partialsToString(sk, 'partialPhases')) st.setProperty('partialPhases', partialsToString(sk, 'partialPhases'));
      st.setProperty('curves', curvesToString(sk));
      const l = sampleIndexList(sk, tables);
      if (l) st.setProperty('samples', l);
      t.appendChild(st);
    }
    const stillUsed = new Map();
    tables.forEach((tab, i) => {
      let text = this.sampleTextCache.get(tab.serial);
      if (!text) text = sampleTableToString(tab);
      stillUsed.set(tab.serial, text);
      const st = new ValueTree('Sample');
      st.setProperty('index', i).setProperty('data', text);
      t.appendChild(st);
    });
    this.sampleTextCache = stillUsed;
    for (const b of d.userBlocks) t.appendChild(new ValueTree('UserBlock').setProperty('name', b.name).setProperty('formula', b.formula));
    return t;
  }

  documentFromTree(t, asEdit = false) {
    const d = this.doc;
    this.audition = null;
    this.auditionTree = -1;
    if (asEdit) d.pushUndo();
    d.state.sketches = [];
    const parsed = parseFormula(t.getString('formula'));
    if (parsed.ok()) d.state.root = parsed.root;
    const tables = [];
    for (const child of t.children) {
      if (!child.hasType('Sample')) continue;
      const index = child.getInt('index', -1);
      if (index < 0 || index >= 4096) continue;
      while (tables.length <= index) tables.push(null);
      const data = child.getString('data');
      tables[index] = sampleTableFromString(data);
      if (tables[index]) this.sampleTextCache.set(tables[index].serial, data);
    }
    samplesFromIndexList(d.state.root, t.getString('samples'), tables);
    d.state.mode = t.getString('mode') === 'spectral' ? Mode.Spectral : Mode.Waveform;
    d.state.safeOutput = t.getBool('safe', true);
    d.state.frameCount = clampFrameCount(t.getInt('frames', kDefaultFrames));
    d.axis3D = t.getString('axis3D', 'frame');
    const legacyDrawing = !t.hasProperty('drawings');
    const legacyLevels = levelsFromString(t.getString('drawn'));
    if (legacyDrawing) setAllDrawings(d.state.root, legacyLevels);
    else drawingsFromString(d.state.root, t.getString('drawings'));
    drawingsFromString(d.state.root, t.getString('phases'), 'phases');
    partialsFromString(d.state.root, t.getString('partials'));
    partialsFromString(d.state.root, t.getString('partialPhases'), 'partialPhases');
    for (const n of curveNodes(d.state.root)) n.curve = Curve.full();
    curvesFromString(d.state.root, t.getString('curves'));
    d.state.slots = d.state.slots.map(() => new ParamSlot());
    if (!asEdit) d.userBlocks = [];
    for (const child of t.children) {
      if (child.hasType('Slot')) {
        const i = child.getInt('index', -1);
        if (i < 0 || i >= kNumParamSlots) continue;
        const s = d.state.slots[i];
        s.name = child.getString('name');
        s.minValue = child.getNumber('min', 0);
        s.maxValue = child.getNumber('max', 1);
        s.wheelDepth = child.getNumber('wheel', 0);
      } else if (child.hasType('Sketch')) {
        const sketch = parseFormula(child.getString('formula'));
        if (sketch.ok()) {
          if (legacyDrawing) setAllDrawings(sketch.root, legacyLevels);
          else drawingsFromString(sketch.root, child.getString('drawings'));
          drawingsFromString(sketch.root, child.getString('phases'), 'phases');
          partialsFromString(sketch.root, child.getString('partials'));
          partialsFromString(sketch.root, child.getString('partialPhases'), 'partialPhases');
          for (const n of curveNodes(sketch.root)) n.curve = Curve.full();
          curvesFromString(sketch.root, child.getString('curves'));
          samplesFromIndexList(sketch.root, child.getString('samples'), tables);
          d.state.sketches.push(sketch.root);
        }
      } else if (child.hasType('UserBlock') && !asEdit) {
        d.userBlocks.push({ name: child.getString('name'), formula: child.getString('formula') });
      }
    }
    d.state.selectedId = d.state.root.id;
    d.hearSelection = false;
    d.bindParams();
    if (!asEdit) d.clearHistory();
    this.documentChanged();
  }

  paramsToTree() {
    const p = new ValueTree('PARAMS');
    for (const def of this.params.defs) p.appendChild(new ValueTree('PARAM').setProperty('id', def.id).setProperty('value', this.params.getRaw(def.id)));
    return p;
  }

  replaceParams(tree) {
    for (const c of tree.children) {
      if (!c.hasType('PARAM')) continue;
      const id = c.getString('id');
      if (this.params.getParameter(id)) this.params.set(id, c.getNumber('value', this.params.getParameter(id).defaultValue));
    }
  }

  patchToTree() {
    const patch = new ValueTree('FD2Patch');
    patch.setProperty('version', 1);
    patch.appendChild(this.paramsToTree());
    const document = this.documentToTree();
    document.children = document.children.filter((c) => !c.hasType('UserBlock'));
    patch.appendChild(document);
    return patch;
  }

  loadPatch(patch, name) {
    if (!patch || !patch.hasType('FD2Patch')) return 'Not a FunctionDesigner2 patch';
    const document = patch.getChildWithName('Document');
    if (!document.isValid()) return 'Patch has no formula';
    const parsed = parseFormula(document.getString('formula'));
    if (!parsed.ok()) return 'Invalid formula: ' + parsed.error;
    const params = patch.getChildWithName('PARAMS');
    if (params.isValid()) this.replaceParams(params);
    this.documentFromTree(document, true);
    this.setStatus("Loaded '" + name + "'");
    return '';
  }

  loadPatchText(text, fileName) {
    const tree = ValueTree.fromXmlString(text);
    if (!tree) return "Couldn't read " + fileName + '.';
    const name = fileName.replace(/\.fd2patch$/i, '');
    const error = this.loadPatch(tree, name);
    if (!error) this.patchFileName = fileName;
    return error;
  }

  savePatchText(fileName) {
    this.patchFileName = fileName;
    this.setStatus("Saved '" + fileName.replace(/\.fd2patch$/i, '') + "'");
    return this.patchToTree().toXmlDocument();
  }

  currentPatchFile() { return this.patchFileName; }

  loadInitPatch() {
    const text = store.get('fd2.initPatch');
    if (text) {
      const error = this.loadPatchText(text, 'Init.fd2patch');
      this.patchFileName = '';
      if (!error) { this.setStatus('Init patch (custom)'); return; }
    }
    for (const def of this.params.defs) this.params.set(def.id, def.defaultValue);
    this.edit((d) => {
      d.state.root = makeEmpty();
      d.state.sketches = [];
      d.state.mode = Mode.Waveform;
      d.state.frameCount = kDefaultFrames;
      d.state.safeOutput = true;
      d.state.slots = d.state.slots.map(() => new ParamSlot());
      d.axis3D = 'frame';
      return EditResult.done(d.state.root.id, 'Init patch');
    });
    this.patchFileName = '';
  }

  saveAsInitPatch() {
    store.set('fd2.initPatch', this.patchToTree().toXmlDocument());
    this.setStatus('Saved as init patch');
    return '';
  }

  resetInitPatch() { store.remove('fd2.initPatch'); this.setStatus('Init patch reset'); }
  static hasCustomInitPatch() { return !!store.get('fd2.initPatch'); }

  loadUiSettings() {
    const text = store.get('fd2.ui');
    if (!text) return;
    let ui;
    try { ui = JSON.parse(text); } catch { return; }
    const num = (k, def) => (typeof ui[k] === 'number' ? ui[k] : def);
    const bool = (k, def) => (typeof ui[k] === 'boolean' ? ui[k] : def);
    const lim = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    this.uiPreviewHeight = num('previewHeight', -1);
    this.uiHarmonicsHeight = num('harmonicsHeight', -1);
    this.uiPhaseHeight = num('phaseHeight', -1);
    this.uiPhaseCollapsed = bool('phaseCollapsed', false);
    this.uiHarmonicStep = lim(num('harmonicStep', kHarmonicTicks), 1, 8 * kHarmonicTicks);
    this.uiHarmonicStart = lim(num('harmonicStart', kHarmonicTicks), 0, kMaxHarmonicTick);
    this.uiHarmonicAnchor = lim(num('harmonicAnchor', kHarmonicTicks), 0, kMaxHarmonicTick);
    this.uiCentreTab = lim(num('centreTab', 0), 0, 1);
    this.uiNewLayerStart = lim(num('newLayerStart', 0), 0, 2);
    this.uiFormulaFolded = bool('formulaFolded', false);
    this.uiFormulaHidden = bool('formulaHidden', false);
    this.uiSynthFolded = bool('synthFolded', false);
    this.uiKeyboardFolded = bool('keyboardFolded', false);
    this.uiCurveSnap = bool('curveSnap', false);
    this.uiCurveGridColumns = lim(num('curveGridColumns', 8), 2, 32);
    this.uiCurveGridRows = lim(num('curveGridRows', 4), 2, 16);
    this.uiCurveSmooth = lim(num('curveSmooth', 0), 0, 3);
    this.uiEditorWidth = num('editorWidth', -1);
    this.uiEditorHeight = num('editorHeight', -1);
    if (typeof ui.theme === 'string') this.uiTheme = ui.theme;
    this.uiMainColour = ui.mainColour || null;
    this.uiSecondColour = ui.secondColour || null;
    if (typeof ui.uiScale === 'number') this.uiScale = lim(ui.uiScale, 0.75, 2.0);
  }

  saveUiSettings() {
    store.set('fd2.ui', JSON.stringify({
      previewHeight: this.uiPreviewHeight, harmonicsHeight: this.uiHarmonicsHeight, phaseHeight: this.uiPhaseHeight,
      phaseCollapsed: this.uiPhaseCollapsed, harmonicStep: this.uiHarmonicStep, harmonicStart: this.uiHarmonicStart,
      harmonicAnchor: this.uiHarmonicAnchor, centreTab: this.uiCentreTab, newLayerStart: this.uiNewLayerStart,
      formulaFolded: this.uiFormulaFolded, formulaHidden: this.uiFormulaHidden, synthFolded: this.uiSynthFolded,
      keyboardFolded: this.uiKeyboardFolded, curveSnap: this.uiCurveSnap, curveGridColumns: this.uiCurveGridColumns,
      curveGridRows: this.uiCurveGridRows, curveSmooth: this.uiCurveSmooth, editorWidth: this.uiEditorWidth,
      editorHeight: this.uiEditorHeight, theme: this.uiTheme, mainColour: this.uiMainColour, secondColour: this.uiSecondColour,
      uiScale: this.uiScale,
    }));
  }
}

function sameParams(a, b) {
  if (!a || !b || a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
}

/** A minimal AIFF/AIFC (big-endian PCM) reader, for browsers that can't decode AIFF. */
function decodeAiff(bytes) {
  const v = new DataView(bytes);
  const tag = (o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (bytes.byteLength < 12 || tag(0) !== 'FORM' || (tag(8) !== 'AIFF' && tag(8) !== 'AIFC')) return null;
  let o = 12, channels = 0, frames = 0, bits = 0, rate = 0, dataOff = -1, littleEndian = false;
  while (o + 8 <= bytes.byteLength) {
    const id = tag(o), size = v.getUint32(o + 4);
    if (id === 'COMM') {
      channels = v.getUint16(o + 8); frames = v.getUint32(o + 10); bits = v.getUint16(o + 14);
      const exp = v.getUint16(o + 16) & 0x7fff, hi = v.getUint32(o + 18);
      rate = hi * Math.pow(2, exp - 16383 - 31);
      if (tag(8) === 'AIFC' && size >= 22) littleEndian = tag(o + 26) === 'sowt';
    } else if (id === 'SSND') dataOff = o + 16 + v.getUint32(o + 8);
    o += 8 + size + (size & 1);
  }
  if (!channels || dataOff < 0 || ![8, 16, 24, 32].includes(bits)) return null;
  const bps = bits / 8, out = [];
  for (let c = 0; c < channels; ++c) out.push(new Float32Array(frames));
  for (let i = 0; i < frames; ++i)
    for (let c = 0; c < channels; ++c) {
      const p = dataOff + (i * channels + c) * bps;
      if (p + bps > bytes.byteLength) break;
      let s;
      if (bits === 8) s = v.getInt8(p) / 128;
      else if (bits === 16) s = v.getInt16(p, littleEndian) / 32768;
      else if (bits === 24) {
        const b0 = v.getUint8(p), b1 = v.getUint8(p + 1), b2 = v.getUint8(p + 2);
        let x = littleEndian ? (b2 << 16) | (b1 << 8) | b0 : (b0 << 16) | (b1 << 8) | b2;
        if (x & 0x800000) x -= 0x1000000;
        s = x / 8388608;
      } else s = v.getInt32(p, littleEndian) / 2147483648;
      out[c][i] = s;
    }
  return { sampleRate: rate, length: frames, numberOfChannels: channels, getChannelData: (c) => out[c] };
}
