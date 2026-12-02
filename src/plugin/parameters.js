// Port of src/plugin/Parameters.{h,cpp}: the synth's parameters (what the host could automate).
import { NormalisableRange } from '../engine/juce.js';
import { EngineSettings, FrameTarget, kNumFrameRoutes } from '../engine/synth.js';
import { kNumParamSlots } from '../core/types.js';

export const ids = {
  frame: 'frame', ampA: 'ampA', ampD: 'ampD', ampS: 'ampS', ampR: 'ampR', modA: 'modA', modD: 'modD', modS: 'modS', modR: 'modR',
  lfoRate: 'lfoRate', lfoShape: 'lfoShape', lfoRetrig: 'lfoRetrig', envToFrame: 'envToFrame', lfoToFrame: 'lfoToFrame',
  velToFrame: 'velToFrame', noteToFrame: 'noteToFrame', wheelToFrame: 'wheelToFrame', uniVoices: 'uniVoices',
  uniDetune: 'uniDetune', uniSpread: 'uniSpread', uniBlend: 'uniBlend', uniPhase: 'uniPhase', uniMode: 'uniMode',
  voiceMode: 'voiceMode', maxVoices: 'maxVoices', glide: 'glide', octave: 'octave', fineTune: 'fineTune',
  bendRange: 'bendRange', velToAmp: 'velToAmp', subLevel: 'subLevel', subOctave: 'subOctave', subShape: 'subShape',
  fltType: 'fltType', fltCutoff: 'fltCutoff', fltReso: 'fltReso', fltDrive: 'fltDrive', fltEnv: 'fltEnv', fltLfo: 'fltLfo', fltKey: 'fltKey',
  distMode: 'distMode', distDrive: 'distDrive', distTone: 'distTone', distMix: 'distMix',
  chorusMix: 'chorusMix', chorusRate: 'chorusRate', chorusDepth: 'chorusDepth', chorusFeedback: 'chorusFeedback', chorusDelay: 'chorusDelay',
  phaserMix: 'phaserMix', phaserRate: 'phaserRate', phaserDepth: 'phaserDepth', phaserFeedback: 'phaserFeedback', phaserFreq: 'phaserFreq',
  delayMix: 'delayMix', delayTime: 'delayTime', delayFeedback: 'delayFeedback', delayTone: 'delayTone', delayPingPong: 'delayPingPong',
  reverbMix: 'reverbMix', reverbSize: 'reverbSize', reverbDamp: 'reverbDamp', reverbWidth: 'reverbWidth',
  gain: 'gain', stereoWidth: 'stereoWidth',
  slot: (i) => 'p' + (i + 1),
  frameRouteTarget: (i) => 'fr' + (i + 1) + 'T',
  frameRouteAmount: (i) => 'fr' + (i + 1) + 'A',
};

const frameTargets = [
  [null, 'None'],
  [ids.distDrive, 'Dist Drive'], [ids.distTone, 'Dist Tone'], [ids.distMix, 'Dist Mix'],
  [ids.chorusMix, 'Chorus Mix'], [ids.chorusRate, 'Chorus Rate'], [ids.chorusDepth, 'Chorus Depth'],
  [ids.chorusFeedback, 'Chorus Fdbk'], [ids.chorusDelay, 'Chorus Delay'],
  [ids.phaserMix, 'Phaser Mix'], [ids.phaserRate, 'Phaser Rate'], [ids.phaserDepth, 'Phaser Depth'],
  [ids.phaserFeedback, 'Phaser Fdbk'], [ids.phaserFreq, 'Phaser Freq'],
  [ids.delayMix, 'Delay Mix'], [ids.delayTime, 'Delay Time'], [ids.delayFeedback, 'Delay Fdbk'], [ids.delayTone, 'Delay Tone'],
  [ids.reverbMix, 'Rev Mix'], [ids.reverbSize, 'Rev Size'], [ids.reverbDamp, 'Rev Damp'], [ids.reverbWidth, 'Rev Width'],
  [ids.stereoWidth, 'Width'],
  [ids.fltCutoff, 'Cutoff'], [ids.fltReso, 'Reso'],
];

export function frameTargetParamId(t) { return t >= 0 && t < frameTargets.length ? frameTargets[t][0] : null; }
export function frameTargetName(t) { return t >= 0 && t < frameTargets.length ? frameTargets[t][1] : 'None'; }
export function frameTargetForParam(paramId) {
  for (let i = 1; i < frameTargets.length; ++i) if (paramId === frameTargets[i][0]) return i;
  return FrameTarget.None;
}

/** juce::String (v, n): fixed decimals. */
const fixed = (v, n) => v.toFixed(n);
/** juce::roundToInt: round half to even. */
export function roundToInt(v) {
  const r = Math.round(v);
  return (Math.abs(v % 1) === 0.5 && r % 2 !== 0) ? r - 1 : r;
}

const secondsText = (v) => (v < 0.9995 ? roundToInt(v * 1000) + ' ms' : fixed(v, 2) + ' s');
const percentText = (v) => roundToInt(v * 100) + '%';
const bipolarText = (v) => { const p = roundToInt(v * 100); return (p > 0 ? '+' : '') + p + '%'; };
const hzText = (v) => {
  if (v >= 10000) return fixed(v / 1000, 1) + ' kHz';
  if (v >= 1000) return fixed(v / 1000, 2) + ' kHz';
  if (v >= 100) return roundToInt(v) + ' Hz';
  return fixed(v, v < 10 ? 2 : 1) + ' Hz';
};
const msText = (v) => fixed(v, v < 10 ? 1 : 0) + ' ms';
const centsText = (v) => roundToInt(v) + ' ct';
const bipolarCentsText = (v) => { const c = roundToInt(v); return (c > 0 ? '+' : '') + c + ' ct'; };
const semiText = (v) => roundToInt(v) + ' st';
const dbText = (v) => fixed(v, 1) + ' dB';
const plainText = (v) => fixed(v, 2);

function floatValue(t) { const v = parseFloat(t); return Number.isFinite(v) ? v : 0; }
function parseValue(text) {
  const t = text.trim().toLowerCase();
  let v = floatValue(t);
  if (t.endsWith('khz')) v *= 1000;
  else if (t.endsWith('ms')) v /= 1000;
  else if (t.endsWith('%')) v /= 100;
  return v;
}
function parseMsValue(text) {
  const t = text.trim().toLowerCase();
  let v = floatValue(t);
  if (t.endsWith('s') && !t.endsWith('ms')) v *= 1000;
  return v;
}

export class ParamDef {
  constructor(o) {
    this.id = o.id; this.name = o.name; this.kind = o.kind || 'float'; this.range = o.range;
    this.defaultValue = o.def; this.choices = o.choices || null;
    this.toText = o.toText || ((v) => (this.choices ? this.choices[Math.round(v)] : String(v)));
    this.fromText = o.fromText || ((t) => (this.choices ? Math.max(0, this.choices.indexOf(t)) : floatValue(t)));
  }
  /** Normalised -> value, as the parameter class would (snapped). */
  convertFrom0to1(n) { return this.range.snapToLegalValue(this.range.convertFrom0to1(n)); }
  convertTo0to1(v) { return this.range.convertTo0to1(v); }
  getText(v) { return this.toText(v); }
}

const R = (a, b, interval = 0) => new NormalisableRange(a, b, interval);
function timeRange(maxSeconds) { const r = R(0, maxSeconds); r.setSkewForCentre(maxSeconds * 0.08); return r; }
function skewed(a, b, centre) { const r = R(a, b); r.setSkewForCentre(centre); return r; }

const floatParam = (id, name, range, def, toText) => new ParamDef({ id, name, range, def, toText, fromText: parseValue });
const msParam = (id, name, range, def) => new ParamDef({ id, name, range, def, toText: msText, fromText: parseMsValue });
const choiceParam = (id, name, choices, def) => new ParamDef({ id, name, kind: 'choice', range: R(0, choices.length - 1, 1), def, choices });
const boolParam = (id, name, def) => new ParamDef({ id, name, kind: 'bool', range: R(0, 1, 1), def: def ? 1 : 0, toText: (v) => (v > 0.5 ? 'On' : 'Off') });
const intParam = (id, name, lo, hi, def) => new ParamDef({ id, name, kind: 'int', range: R(lo, hi, 1), def, toText: (v) => String(Math.round(v)) });

export function createParameterLayout() {
  const L = [];
  L.push(floatParam(ids.frame, 'Frame', R(0, 1), 0, plainText));
  L.push(floatParam(ids.ampA, 'Amp Attack', timeRange(5), 0.005, secondsText));
  L.push(floatParam(ids.ampD, 'Amp Decay', timeRange(5), 0.25, secondsText));
  L.push(floatParam(ids.ampS, 'Amp Sustain', R(0, 1), 0.8, percentText));
  L.push(floatParam(ids.ampR, 'Amp Release', timeRange(8), 0.3, secondsText));
  L.push(floatParam(ids.modA, 'Mod Env Attack', timeRange(5), 0.8, secondsText));
  L.push(floatParam(ids.modD, 'Mod Env Decay', timeRange(5), 1.0, secondsText));
  L.push(floatParam(ids.modS, 'Mod Env Sustain', R(0, 1), 0.5, percentText));
  L.push(floatParam(ids.modR, 'Mod Env Release', timeRange(8), 0.5, secondsText));
  L.push(floatParam(ids.lfoRate, 'LFO Rate', skewed(0.02, 20, 1.5), 1.0, hzText));
  L.push(choiceParam(ids.lfoShape, 'LFO Shape', ['Sine', 'Triangle', 'Saw Up', 'Square', 'Saw Down', 'S&H'], 0));
  L.push(boolParam(ids.lfoRetrig, 'LFO Retrigger', true));
  L.push(floatParam(ids.envToFrame, 'Mod Env > Frame', R(-1, 1), 0, bipolarText));
  L.push(floatParam(ids.lfoToFrame, 'LFO > Frame', R(-1, 1), 0, bipolarText));
  L.push(floatParam(ids.velToFrame, 'Velocity > Frame', R(-1, 1), 0, bipolarText));
  L.push(floatParam(ids.noteToFrame, 'Note > Frame', R(-1, 1), 0, bipolarText));
  L.push(floatParam(ids.wheelToFrame, 'Mod Wheel > Frame', R(-1, 1), 0, bipolarText));
  L.push(intParam(ids.uniVoices, 'Unison Voices', 1, 8, 1));
  L.push(floatParam(ids.uniDetune, 'Unison Detune', R(0, 100), 20, centsText));
  L.push(floatParam(ids.uniSpread, 'Unison Spread', R(0, 1), 0.6, percentText));
  L.push(floatParam(ids.uniBlend, 'Unison Blend', R(0, 1), 1.0, percentText));
  L.push(floatParam(ids.uniPhase, 'Unison Phase', R(0, 1), 1.0, percentText));
  L.push(choiceParam(ids.uniMode, 'Unison Mode', ['Linear', 'Super', 'Octave', 'Fifth'], 0));
  L.push(choiceParam(ids.voiceMode, 'Voice Mode', ['Poly', 'Mono Legato', 'Mono Retrig'], 0));
  L.push(intParam(ids.maxVoices, 'Max Voices', 1, 16, 16));
  L.push(floatParam(ids.glide, 'Glide', timeRange(2), 0, secondsText));
  L.push(intParam(ids.octave, 'Octave', -3, 3, 0));
  L.push(floatParam(ids.fineTune, 'Fine Tune', R(-100, 100), 0, bipolarCentsText));
  L.push(floatParam(ids.bendRange, 'Pitch Bend Range', R(1, 24, 1), 2, semiText));
  L.push(floatParam(ids.velToAmp, 'Velocity > Amp', R(0, 1), 0.75, percentText));
  L.push(floatParam(ids.subLevel, 'Sub Level', R(0, 1), 0, percentText));
  L.push(choiceParam(ids.subOctave, 'Sub Octave', ['-2 Oct', '-1 Oct', '0 Oct'], 1));
  L.push(choiceParam(ids.subShape, 'Sub Shape', ['Sine', 'Triangle', 'Saw', 'Square'], 0));
  L.push(choiceParam(ids.fltType, 'Filter Type', ['Off', 'LP 12', 'LP 24', 'HP 12', 'BP 12', 'Notch'], 0));
  L.push(floatParam(ids.fltCutoff, 'Filter Cutoff', skewed(20, 20000, 1200), 18000, hzText));
  L.push(floatParam(ids.fltReso, 'Filter Resonance', R(0, 0.95), 0.1, percentText));
  L.push(floatParam(ids.fltDrive, 'Filter Drive', R(0, 1), 0, percentText));
  L.push(floatParam(ids.fltEnv, 'Mod Env > Cutoff', R(-1, 1), 0, bipolarText));
  L.push(floatParam(ids.fltLfo, 'LFO > Cutoff', R(-1, 1), 0, bipolarText));
  L.push(floatParam(ids.fltKey, 'Key > Cutoff', R(0, 1), 0, percentText));
  L.push(choiceParam(ids.distMode, 'Distortion Mode', ['Off', 'Soft Clip', 'Hard Clip', 'Tube', 'Wavefold', 'Bitcrush', 'Rectify'], 0));
  L.push(floatParam(ids.distDrive, 'Distortion Drive', R(0, 1), 0.4, percentText));
  L.push(floatParam(ids.distTone, 'Distortion Tone', R(0, 1), 0.7, percentText));
  L.push(floatParam(ids.distMix, 'Distortion Mix', R(0, 1), 0.5, percentText));
  L.push(floatParam(ids.chorusMix, 'Chorus Mix', R(0, 1), 0, percentText));
  L.push(floatParam(ids.chorusRate, 'Chorus Rate', skewed(0.05, 8, 0.8), 0.6, hzText));
  L.push(floatParam(ids.chorusDepth, 'Chorus Depth', R(0, 1), 0.5, percentText));
  L.push(floatParam(ids.chorusFeedback, 'Chorus Feedback', R(0, 0.75), 0.2, percentText));
  L.push(msParam(ids.chorusDelay, 'Chorus Delay', R(2, 25), 8));
  L.push(floatParam(ids.phaserMix, 'Phaser Mix', R(0, 1), 0, percentText));
  L.push(floatParam(ids.phaserRate, 'Phaser Rate', skewed(0.05, 8, 0.7), 0.5, hzText));
  L.push(floatParam(ids.phaserDepth, 'Phaser Depth', R(0, 1), 0.6, percentText));
  L.push(floatParam(ids.phaserFeedback, 'Phaser Feedback', R(-0.85, 0.85), 0.4, bipolarText));
  L.push(floatParam(ids.phaserFreq, 'Phaser Frequency', skewed(100, 4000, 700), 800, hzText));
  L.push(floatParam(ids.delayMix, 'Delay Mix', R(0, 1), 0, percentText));
  L.push(msParam(ids.delayTime, 'Delay Time', skewed(10, 1500, 300), 350));
  L.push(floatParam(ids.delayFeedback, 'Delay Feedback', R(0, 0.9), 0.4, percentText));
  L.push(floatParam(ids.delayTone, 'Delay Tone', R(0, 1), 0.65, percentText));
  L.push(boolParam(ids.delayPingPong, 'Delay Ping-Pong', false));
  L.push(floatParam(ids.reverbMix, 'Reverb Mix', R(0, 1), 0, percentText));
  L.push(floatParam(ids.reverbSize, 'Reverb Size', R(0, 1), 0.55, percentText));
  L.push(floatParam(ids.reverbDamp, 'Reverb Damping', R(0, 1), 0.45, percentText));
  L.push(floatParam(ids.reverbWidth, 'Reverb Width', R(0, 1), 1.0, percentText));
  L.push(floatParam(ids.gain, 'Gain', R(-48, 6), -9, dbText));
  L.push(floatParam(ids.stereoWidth, 'Stereo Width', R(0, 2), 1.0, percentText));
  for (let i = 0; i < kNumParamSlots; ++i)
    L.push(new ParamDef({ id: ids.slot(i), name: 'Param ' + (i + 1), range: R(0, 1), def: 0.5, toText: (v) => fixed(v, 2) }));
  const targetNames = frameTargets.map((t) => t[1]);
  for (let i = 0; i < kNumFrameRoutes; ++i) {
    L.push(choiceParam(ids.frameRouteTarget(i), 'Frame Route ' + (i + 1) + ' Target', targetNames, 0));
    L.push(floatParam(ids.frameRouteAmount(i), 'Frame Route ' + (i + 1) + ' Amount', R(-1, 1), 0, bipolarText));
  }
  return L;
}

/** AudioProcessorValueTreeState stand-in: raw values, listeners, and gestures. */
export class ParameterState {
  constructor() {
    this.defs = createParameterLayout();
    this.byId = new Map(this.defs.map((d) => [d.id, d]));
    this.values = new Map(this.defs.map((d) => [d.id, d.range.snapToLegalValue(d.defaultValue)]));
    this.listeners = new Set();
  }
  getParameter(id) { return this.byId.get(id) || null; }
  getRaw(id) { return this.values.get(id) ?? 0; }
  getNormalized(id) { const d = this.byId.get(id); return d ? d.convertTo0to1(this.getRaw(id)) : 0; }
  /** Sets the real value (snapped and clamped like a host parameter). */
  set(id, value) {
    const d = this.byId.get(id);
    if (!d) return;
    const v = d.convertFrom0to1(d.convertTo0to1(value));
    if (this.values.get(id) === v) return;
    this.values.set(id, v);
    for (const l of this.listeners) l(id, v);
  }
  setNormalized(id, n) { const d = this.byId.get(id); if (d) this.set(id, d.convertFrom0to1(n)); }
  addListener(fn) { this.listeners.add(fn); }
  removeListener(fn) { this.listeners.delete(fn); }
  snapshot() { return Object.fromEntries(this.values); }
}

/** ParameterCache::read: the engine settings from the current parameter values. */
export function readEngineSettings(p, softLimit) {
  const g = (id) => p.getRaw(id);
  const e = new EngineSettings();
  e.frame = g(ids.frame);
  e.ampAttack = g(ids.ampA); e.ampDecay = g(ids.ampD); e.ampSustain = g(ids.ampS); e.ampRelease = g(ids.ampR);
  e.modAttack = g(ids.modA); e.modDecay = g(ids.modD); e.modSustain = g(ids.modS); e.modRelease = g(ids.modR);
  e.lfoRate = g(ids.lfoRate); e.lfoShape = Math.trunc(g(ids.lfoShape)); e.lfoRetrigger = g(ids.lfoRetrig) > 0.5;
  e.envToFrame = g(ids.envToFrame); e.lfoToFrame = g(ids.lfoToFrame); e.velToFrame = g(ids.velToFrame);
  e.noteToFrame = g(ids.noteToFrame); e.wheelToFrame = g(ids.wheelToFrame);
  e.unisonVoices = Math.trunc(g(ids.uniVoices)); e.unisonDetune = g(ids.uniDetune); e.unisonSpread = g(ids.uniSpread);
  e.unisonBlend = g(ids.uniBlend); e.unisonPhase = g(ids.uniPhase); e.unisonMode = Math.trunc(g(ids.uniMode));
  e.voiceMode = Math.trunc(g(ids.voiceMode)); e.maxVoices = Math.trunc(g(ids.maxVoices)); e.glide = g(ids.glide);
  e.octave = Math.trunc(g(ids.octave)); e.fineTune = g(ids.fineTune); e.pitchBendRange = g(ids.bendRange); e.velToAmp = g(ids.velToAmp);
  e.subLevel = g(ids.subLevel); e.subOctave = Math.trunc(g(ids.subOctave)) - 2; e.subShape = Math.trunc(g(ids.subShape));
  e.filterType = Math.trunc(g(ids.fltType)); e.filterCutoff = g(ids.fltCutoff); e.filterReso = g(ids.fltReso);
  e.filterDrive = g(ids.fltDrive); e.filterEnv = g(ids.fltEnv); e.filterLfo = g(ids.fltLfo); e.filterKey = g(ids.fltKey);
  const fx = e.fx;
  fx.distMode = Math.trunc(g(ids.distMode)); fx.distDrive = g(ids.distDrive); fx.distTone = g(ids.distTone); fx.distMix = g(ids.distMix);
  fx.chorusMix = g(ids.chorusMix); fx.chorusRate = g(ids.chorusRate); fx.chorusDepth = g(ids.chorusDepth);
  fx.chorusFeedback = g(ids.chorusFeedback); fx.chorusDelayMs = g(ids.chorusDelay);
  fx.phaserMix = g(ids.phaserMix); fx.phaserRate = g(ids.phaserRate); fx.phaserDepth = g(ids.phaserDepth);
  fx.phaserFeedback = g(ids.phaserFeedback); fx.phaserFreq = g(ids.phaserFreq);
  fx.delayMix = g(ids.delayMix); fx.delayTimeMs = g(ids.delayTime); fx.delayFeedback = g(ids.delayFeedback);
  fx.delayTone = g(ids.delayTone); fx.delayPingPong = g(ids.delayPingPong) > 0.5;
  fx.reverbMix = g(ids.reverbMix); fx.reverbSize = g(ids.reverbSize); fx.reverbDamp = g(ids.reverbDamp); fx.reverbWidth = g(ids.reverbWidth);
  fx.stereoWidth = g(ids.stereoWidth);
  e.gainDb = g(ids.gain);
  e.softLimit = softLimit;
  for (let i = 0; i < kNumFrameRoutes; ++i) {
    const r = e.frameRoutes[i];
    const t = Math.trunc(g(ids.frameRouteTarget(i)));
    if (t <= 0 || t >= FrameTarget.Count) continue;
    const def = p.getParameter(frameTargetParamId(t));
    if (!def) continue;
    r.target = t;
    r.amount = g(ids.frameRouteAmount(i));
    r.range = def.range;
    r.base = r.range.convertTo0to1(r.range.snapToLegalValue(g(def.id)));
  }
  return e;
}

/** A plain-data form of EngineSettings for postMessage (ranges become {start,end,skew}). */
export function settingsToMessage(e) {
  const m = { ...e, fx: { ...e.fx } };
  m.frameRoutes = e.frameRoutes.map((r) => ({
    target: r.target, amount: r.amount, base: r.base,
    range: r.range ? { start: r.range.start, end: r.range.end, skew: r.range.skew, interval: r.range.interval } : null,
  }));
  return m;
}
