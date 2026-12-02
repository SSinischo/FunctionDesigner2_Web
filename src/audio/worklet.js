// The audio thread: FD2Processor::processBlock (on-screen keyboard + drone) and the SynthEngine.
import { SynthEngine, EngineSettings, Table, FrameRoute } from '../engine/synth.js';
import { NormalisableRange } from '../engine/juce.js';

class FD2Worklet extends AudioWorkletProcessor {
  constructor() {
    super();
    this.engine = new SynthEngine();
    this.engine.prepare(sampleRate);
    this.settings = new EngineSettings();
    this.midi = []; // pending events: [status, d1, d2]
    this.droneWanted = false; this.droneActive = false;
    this.lastNotePlayed = 60; this.heldDroneNote = 60; this.lastVelocity = 100; this.lastChannel = 1;
    this.keysDown = new Uint8Array(128);
    this.renderPort = null;
    this.blocks = 0;
    this.port.onmessage = (e) => this.onMessage(e.data);
  }

  onMessage(m) {
    switch (m.type) {
      case 'renderPort':
        this.renderPort = m.port;
        this.renderPort.onmessage = (e) => {
          if (e.data.type === 'table') this.engine.publish(new Table(e.data.numFrames, e.data.data));
        };
        break;
      case 'settings': {
        const s = Object.assign(new EngineSettings(), m.settings);
        s.fx = Object.assign(this.settings.fx, m.settings.fx);
        s.frameRoutes = m.settings.frameRoutes.map((r) => {
          const fr = new FrameRoute();
          fr.target = r.target; fr.amount = r.amount; fr.base = r.base;
          fr.range = r.range ? new NormalisableRange(r.range.start, r.range.end, r.range.interval, r.range.skew) : null;
          return fr;
        });
        this.settings = s;
        break;
      }
      case 'midi': this.midi.push(m.data); break;
      case 'drone': this.droneWanted = m.on; break;
      case 'reset': this.engine.reset(); this.keysDown.fill(0); this.droneActive = false; break;
    }
  }

  /** FD2Processor::processDrone: the drone latches the last note played. */
  processDrone(events) {
    const out = [];
    const noteOn = (ch, note, vel) => [0x90 | ((ch - 1) & 15), note, vel];
    const noteOff = (ch, note) => [0x80 | ((ch - 1) & 15), note, 0];
    if (this.droneWanted && !this.droneActive) {
      const note = this.lastNotePlayed;
      this.heldDroneNote = note;
      if (!this.keysDown[note]) out.push({ pos: 0, data: noteOn(this.lastChannel, note, this.lastVelocity) });
      this.droneActive = true;
    } else if (!this.droneWanted && this.droneActive) {
      const note = this.heldDroneNote;
      if (!this.keysDown[note]) out.push({ pos: 0, data: noteOff(this.lastChannel, note) });
      this.droneActive = false;
    }
    for (const ev of events) {
      const m = ev.data, type = m[0] & 0xf0;
      if (type === 0x90 && m[2] > 0) {
        const note = m[1];
        this.keysDown[note] = 1;
        this.lastNotePlayed = note;
        this.lastVelocity = m[2];
        this.lastChannel = (m[0] & 15) + 1;
        if (this.droneActive) {
          const old = this.heldDroneNote;
          if (note === old) continue;
          if (!this.keysDown[old]) out.push({ pos: ev.pos, data: noteOff((m[0] & 15) + 1, old) });
          this.heldDroneNote = note;
        }
      } else if (type === 0x80 || (type === 0x90 && m[2] === 0)) {
        const note = m[1];
        this.keysDown[note] = 0;
        if (this.droneActive && note === this.heldDroneNote) continue;
      } else if (type === 0xb0 && (m[1] === 120 || m[1] === 123)) {
        this.keysDown.fill(0);
      }
      out.push(ev);
    }
    return out;
  }

  process(inputs, outputs) {
    const out = outputs[0];
    if (!out || out.length === 0) return true;
    const left = out[0], right = out.length > 1 ? out[1] : new Float32Array(left.length);
    const events = this.midi.map((data) => ({ pos: 0, data }));
    this.midi.length = 0;
    this.engine.process(left, right, left.length, this.processDrone(events), this.settings);

    const e = this.engine;
    if (this.renderPort && (this.blocks & 1) === 0) this.renderPort.postMessage({ type: 'live', live: e.liveValues() });
    if ((this.blocks % 6) === 0) {
      this.port.postMessage({
        type: 'state', liveFrame: e.liveFrame, fxFrame: e.fxFrameShown, activeVoices: e.activeVoices, wheel: e.wheel,
        live: e.liveValues(), droneActive: this.droneActive, droneNote: this.droneActive ? this.heldDroneNote : this.lastNotePlayed,
      });
    }
    ++this.blocks;
    return true;
  }
}

registerProcessor('fd2-synth', FD2Worklet);
