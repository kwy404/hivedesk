// The studio's live synth on the audio thread (AudioWorklet): plays notes from the MIDI keyboard, the on screen
// keys and the piano roll with no delay from the page. Messages: { type: 'on', m, v }, { type: 'off', m },
// { type: 'all-off' }, { type: 'wave', value: 'piano'|'pluck'|'pad'|'lead'|'bass' }. Up to 24 voices.
/* global sampleRate, registerProcessor, AudioWorkletProcessor */
const SHAPES = {
  piano: { a: 0.004, d: 1.2, s: 0, r: 0.25, h: [1, 0.5, 0.25, 0.12] },
  pluck: { a: 0.002, d: 0.6, s: 0, r: 0.1, h: [1, 0.6, 0.4, 0.3, 0.2] },
  pad: { a: 0.25, d: 0.4, s: 0.8, r: 0.6, h: [1, 0.4, 0.3, 0.2, 0.15, 0.1] },
  lead: { a: 0.01, d: 0.2, s: 0.7, r: 0.15, h: [1, 0, 0.33, 0, 0.2] },
  bass: { a: 0.005, d: 0.5, s: 0.5, r: 0.1, h: [1, 0.25] },
};

class StudioSynth extends AudioWorkletProcessor {
  constructor() {
    super();
    this.voices = [];
    this.shape = SHAPES.piano;
    this.port.onmessage = (e) => {
      const d = e.data || {};
      if (d.type === 'on') {
        if (this.voices.length >= 24) this.voices.shift();
        this.voices.push({ m: d.m, f: 440 * 2 ** ((d.m - 69) / 12), v: Math.max(0.05, Math.min(1, d.v ?? 0.8)), ph: 0, t: 0, off: -1, shape: this.shape });
      } else if (d.type === 'off') {
        for (const v of this.voices) if (v.m === d.m && v.off < 0) v.off = v.t;
      } else if (d.type === 'all-off') {
        for (const v of this.voices) if (v.off < 0) v.off = v.t;
      } else if (d.type === 'wave' && SHAPES[d.value]) this.shape = SHAPES[d.value];
    };
  }

  process(inputs, outputs) {
    const out = outputs[0];
    const L = out[0], R = out[1] || out[0];
    const dt = 1 / sampleRate;
    for (let i = 0; i < L.length; i++) {
      let s = 0;
      for (const v of this.voices) {
        const sh = v.shape;
        let env = v.t < sh.a ? v.t / sh.a : sh.s + (1 - sh.s) * Math.exp(-(v.t - sh.a) * 3 / sh.d);
        if (v.off >= 0) env *= Math.exp(-(v.t - v.off) * 5 / sh.r);
        let x = 0;
        for (let k = 0; k < sh.h.length; k++) if (sh.h[k]) x += sh.h[k] * Math.sin(v.ph * (k + 1));
        s += x * env * v.v * 0.18;
        v.ph += 2 * Math.PI * v.f * dt;
        if (v.ph > 2 * Math.PI * 64) v.ph -= 2 * Math.PI * 64;
        v.t += dt;
      }
      L[i] = Math.tanh(s);
      if (R !== L) R[i] = L[i];
    }
    this.voices = this.voices.filter((v) => v.off < 0 || v.t - v.off < v.shape.r * 2);
    return true;
  }
}

registerProcessor('hivedesk-studio-synth', StudioSynth);
