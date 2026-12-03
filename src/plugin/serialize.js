// Plain-data forms of trees and render requests/results, for postMessage between threads.
import { Node, bumpNodeIds } from '../core/node.js';
import { Curve, CurvePoint, CurveRange } from '../core/curve.js';
import { SampleTable } from '../core/sample.js';
import { RenderRequest, RenderResult } from '../core/renderer.js';
import { LiveValues } from '../core/compiler.js';

export function treeToData(n) {
  const d = { k: n.kind, id: n.id };
  if (n.number !== 0) d.n = n.number;
  if (n.name) d.nm = n.name;
  if (n.bypassed) d.b = 1;
  if (n.levels.length) d.lv = n.levels;
  if (n.phases.length) d.ph = n.phases;
  if (n.partialLevels.size) d.pl = Array.from(n.partialLevels);
  if (n.partialPhases.size) d.pp = Array.from(n.partialPhases);
  if (n.curve.points.length || n.curve.shape !== 2 || !n.curve.range.isDefault()) {
    d.cv = { s: n.curve.shape, p: n.curve.points.map((p) => [p.x, p.y]) };
    if (!n.curve.range.isDefault()) d.cv.r = [n.curve.range.low, n.curve.range.high, n.curve.range.whole ? 1 : 0];
  }
  if (n.sample) d.sm = n.sample.serial;
  if (n.children.length) d.c = n.children.map((c) => (c ? treeToData(c) : null));
  return d;
}

/** samples: Map serial -> SampleTable */
export function treeFromData(d, samples) {
  const n = new Node(d.k);
  n.id = d.id;
  n.number = d.n || 0;
  n.name = d.nm || '';
  n.bypassed = !!d.b;
  n.levels = d.lv ? Array.from(d.lv) : [];
  n.phases = d.ph ? Array.from(d.ph) : [];
  n.partialLevels = new Map(d.pl || []);
  n.partialPhases = new Map(d.pp || []);
  if (d.cv) {
    n.curve = new Curve();
    n.curve.shape = d.cv.s;
    n.curve.points = d.cv.p.map(([x, y]) => new CurvePoint(x, y));
    if (d.cv.r) n.curve.range = new CurveRange(d.cv.r[0], d.cv.r[1], !!d.cv.r[2]);
  }
  if (d.sm) n.sample = samples.get(d.sm) || null;
  if (d.c) n.children = d.c.map((c) => (c ? treeFromData(c, samples) : null));
  return n;
}

/** Every sample table used by these trees. */
export function collectSamples(trees, out = new Map()) {
  const visit = (n) => {
    if (!n) return;
    if (n.sample) out.set(n.sample.serial, n.sample);
    for (const c of n.children) visit(c);
  };
  for (const t of trees) visit(t);
  return out;
}

export function sampleToData(t) {
  return { serial: t.serial, numFrames: t.numFrames, waves: t.waves, spectra: t.spectra, name: t.name, mode: t.mode };
}

export function sampleFromData(d) {
  const t = new SampleTable();
  Object.assign(t, { serial: d.serial, numFrames: d.numFrames, waves: d.waves, spectra: d.spectra, name: d.name, mode: d.mode });
  return t;
}

export function requestToData(rq) {
  return {
    root: treeToData(rq.root), extraRoots: rq.extraRoots.map(treeToData),
    audioNodeId: rq.audioNodeId, viewNodeId: rq.viewNodeId, mode: rq.mode, numFrames: rq.numFrames,
    params: [...rq.params.entries()], live: { ...rq.live }, liveMask: rq.liveMask, safeOutput: rq.safeOutput,
    buildTable: rq.buildTable, sweepParam: rq.sweepParam, sweepMin: rq.sweepMin, sweepMax: rq.sweepMax,
    sweepFrame: rq.sweepFrame, serial: rq.serial,
  };
}

export function requestFromData(d, samples) {
  const rq = new RenderRequest();
  Object.assign(rq, d);
  rq.root = treeFromData(d.root, samples);
  rq.extraRoots = d.extraRoots.map((t) => treeFromData(t, samples));
  rq.params = new Map(d.params);
  rq.live = Object.assign(new LiveValues(), d.live);
  return rq;
}

/** Result -> data plus the list of buffers to transfer. The table itself goes to the audio thread. */
export function resultToData(r) {
  const d = { ...r, table: null, thumbnails: [...r.thumbnails.entries()], live: { ...r.live } };
  const transfer = [r.viewFrames.buffer, r.outputFrames.buffer, r.viewHarmonics.buffer, r.viewPhases.buffer];
  if (r.sweepFrames) transfer.push(r.sweepFrames.buffer);
  for (const [, t] of d.thumbnails) transfer.push(t.buffer);
  return { data: d, transfer };
}

export function resultFromData(d) {
  const r = new RenderResult();
  Object.assign(r, d);
  r.thumbnails = new Map(d.thumbnails);
  let maxId = 0;
  for (const id of r.thumbnails.keys()) maxId = Math.max(maxId, id);
  bumpNodeIds(maxId);
  return r;
}
