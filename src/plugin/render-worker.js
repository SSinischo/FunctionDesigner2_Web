// Port of src/plugin/RenderService.{h,cpp}: renders formulas off the main thread and hands new wavetables
// straight to the audio thread (through a MessagePort), results to the UI.
import { render } from '../core/renderer.js';
import { LiveNote, LiveVelocity, LiveEnv, LiveLfo, LiveWheel } from '../core/compiler.js';
import { requestFromData, resultToData, sampleFromData } from './serialize.js';

const kLiveThreshold = 0.002;
const kMinLiveIntervalMs = 15.0;

const samples = new Map();
let audioPort = null;
let live = { note: 60, velocity: 0.8, env: 0, lfo: 0, wheel: 0 };

let pending = null, pendingKey = '';
let base = null, baseKey = '', lastKey = '';
let lastLive = { ...live };
let lastLiveRenderMs = 0;
let lastTable = null;
let timer = null;

function liveChanged(a, b, mask) {
  const d = (x, y) => Math.abs(x - y) > kLiveThreshold;
  return ((mask & LiveNote) && d(a.note, b.note)) || ((mask & LiveVelocity) && d(a.velocity, b.velocity))
    || ((mask & LiveEnv) && d(a.env, b.env)) || ((mask & LiveLfo) && d(a.lfo, b.lfo)) || ((mask & LiveWheel) && d(a.wheel, b.wheel));
}

function liveKey(l, mask) {
  const part = (name, v) => name + (Math.round(v * 1000) / 1000).toFixed(6);
  let k = '|live:';
  if (mask & LiveNote) k += part('n', l.note);
  if (mask & LiveVelocity) k += part('v', l.velocity);
  if (mask & LiveEnv) k += part('e', l.env);
  if (mask & LiveLfo) k += part('l', l.lfo);
  if (mask & LiveWheel) k += part('w', l.wheel);
  return k;
}

function schedule(ms) {
  if (timer !== null) clearTimeout(timer);
  timer = setTimeout(run, ms);
}

function run() {
  timer = null;
  let job = null, key = '';
  const now = performance.now();
  if (pending) {
    job = pending; key = pendingKey; pending = null;
    base = job; baseKey = key;
  } else if (base && base.liveMask !== 0) {
    if (!liveChanged(live, lastLive, base.liveMask) || now - lastLiveRenderMs < kMinLiveIntervalMs) {
      schedule(4);
      return;
    }
    job = base; key = baseKey;
  } else return;

  const rq = requestFromData(job, samples);
  if (rq.liveMask !== 0) {
    rq.live = Object.assign(rq.live, live);
    key += liveKey(rq.live, rq.liveMask);
    lastLive = { ...live };
    lastLiveRenderMs = now;
  }
  const reuse = lastTable !== null && key === lastKey;
  rq.buildTable = !reuse;
  const result = render(rq);
  if (!reuse) {
    lastTable = result.table;
    if (audioPort) {
      const copy = new Float32Array(result.table.data); // the worker keeps its own for reuse
      audioPort.postMessage({ type: 'table', numFrames: result.table.numFrames, data: copy }, [copy.buffer]);
    }
  }
  lastKey = key;
  const { data, transfer } = resultToData(result);
  postMessage({ type: 'result', result: data }, transfer);

  if (pending) schedule(0);
  else if (base && base.liveMask !== 0) schedule(4);
}

onmessage = (e) => {
  const m = e.data;
  switch (m.type) {
    case 'port':
      audioPort = m.port;
      audioPort.onmessage = (ev) => {
        if (ev.data.type === 'live') {
          live = ev.data.live;
          if (base && base.liveMask !== 0 && timer === null) schedule(0);
        }
      };
      if (lastTable) {
        const copy = new Float32Array(lastTable.data);
        audioPort.postMessage({ type: 'table', numFrames: lastTable.numFrames, data: copy }, [copy.buffer]);
      }
      break;
    case 'samples':
      for (const d of m.tables) samples.set(d.serial, sampleFromData(d));
      break;
    case 'request':
      pending = m.request;
      pendingKey = m.key;
      schedule(0);
      break;
  }
};
