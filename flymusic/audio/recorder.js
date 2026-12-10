// flymusic/audio/recorder.js — WAV capture from the live master bus.
// A ScriptProcessor tap is used deliberately: it needs no worklet file and
// works over file://, python -m http.server and the bundled node server.

export function encodeWav(channels, sampleRate) {
  const numCh = channels.length;
  const frames = channels[0].length;
  const bytes = frames * numCh * 2;
  const buf = new ArrayBuffer(44 + bytes);
  const view = new DataView(buf);
  const writeStr = (off, s) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + bytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numCh, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numCh * 2, true);
  view.setUint16(32, numCh * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, bytes, true);
  let off = 44;
  for (let i = 0; i < frames; i++) {
    for (let ch = 0; ch < numCh; ch++) {
      let s = channels[ch][i];
      s = s < -1 ? -1 : s > 1 ? 1 : s;
      view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      off += 2;
    }
  }
  return new Blob([buf], { type: 'audio/wav' });
}

export class WavRecorder {
  constructor(synth, opts = {}) {
    this.synth = synth;
    this.maxSeconds = opts.maxSeconds ?? 900;
    this.chunksL = [];
    this.chunksR = [];
    this.frames = 0;
    this.node = null;
    this.mute = null;
    this.recording = false;
    this.startedAt = 0;
    this.sampleRate = 44100;
  }

  start() {
    if (this.recording) return false;
    const ctx = this.synth.ctx;
    if (!ctx) return false;
    this.sampleRate = ctx.sampleRate;
    this.chunksL.length = 0;
    this.chunksR.length = 0;
    this.frames = 0;
    this.node = ctx.createScriptProcessor(4096, 2, 2);
    this.node.onaudioprocess = (ev) => {
      if (!this.recording) return;
      const l = ev.inputBuffer.getChannelData(0);
      const r = ev.inputBuffer.numberOfChannels > 1 ? ev.inputBuffer.getChannelData(1) : l;
      this.chunksL.push(new Float32Array(l));
      this.chunksR.push(new Float32Array(r));
      this.frames += l.length;
      if (this.frames > this.maxSeconds * this.sampleRate) this.stop();
    };
    this.mute = ctx.createGain();
    this.mute.gain.value = 0;
    this.synth.recorderSource.connect(this.node);
    this.node.connect(this.mute);
    this.mute.connect(ctx.destination);
    this.recording = true;
    this.startedAt = ctx.currentTime;
    return true;
  }

  stop() {
    if (!this.recording) return null;
    this.recording = false;
    const ctx = this.synth.ctx;
    try {
      this.synth.recorderSource.disconnect(this.node);
      this.node.disconnect();
      this.mute.disconnect();
    } catch {}
    const merge = (chunks) => {
      const out = new Float32Array(this.frames);
      let off = 0;
      for (const c of chunks) {
        out.set(c, off);
        off += c.length;
      }
      return out;
    };
    const left = merge(this.chunksL);
    const right = merge(this.chunksR);
    const duration = this.frames / this.sampleRate;
    const blob = encodeWav([left, right], this.sampleRate);
    this.chunksL.length = 0;
    this.chunksR.length = 0;
    this.node = null;
    return { blob, duration, sampleRate: this.sampleRate, frames: this.frames, endedAt: ctx ? ctx.currentTime : 0 };
  }

  get elapsed() {
    return this.frames / this.sampleRate;
  }
}

export async function blobToBase64(blob) {
  const buf = await blob.arrayBuffer();
  let binary = '';
  const bytes = new Uint8Array(buf);
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBlob(base64, mime = 'application/octet-stream') {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}
