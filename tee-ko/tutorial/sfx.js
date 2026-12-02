/**
 * Studio-mastered SFX-only Web Audio player for the Tee K.O. Tutorial Rundown.
 * Zero voiceover / zero TTS — snappy normalized Tee K.O. sound effects with brickwall limiter.
 */
export class TutorialSfx {
  constructor(manifestUrl = "./assets/audio/audio-manifest.json") {
    this.manifestUrl = manifestUrl;
    this.manifest = {};
    this.ctx = null;
    this.limiter = null;
    this.masterGain = null;
    this.muted = false;
    this.unlocked = false;
    this.cache = new Map();
    this._activeVoices = new Set();
  }

  async init() {
    try {
      this.manifest = await fetch(this.manifestUrl).then((r) => r.json());
    } catch {
      this.manifest = {};
    }
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.limiter = this.ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -6;
      this.limiter.knee.value = 6;
      this.limiter.ratio.value = 16;
      this.limiter.attack.value = 0.002;
      this.limiter.release.value = 0.14;
      this.limiter.connect(this.ctx.destination);

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.72;
      this.masterGain.connect(this.limiter);
    }
    if (this.ctx.state === "suspended") this.ctx.resume();
    this.unlocked = true;
  }

  setMuted(m) {
    this.muted = Boolean(m);
    if (this.masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.72, now, 0.03);
    }
  }

  stopAll() {
    for (const v of this._activeVoices) {
      try {
        v.source.stop();
      } catch {
        // ignore
      }
    }
    this._activeVoices.clear();
  }

  async _load(url) {
    if (!this.ctx) return null;
    if (this.cache.has(url)) return this.cache.get(url);
    try {
      const arr = await fetch(url).then((r) => r.arrayBuffer());
      const buffer = await this.ctx.decodeAudioData(arr);
      let peak = 0.01;
      const step = Math.max(1, Math.floor(buffer.length / 20000));
      for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
        const d = buffer.getChannelData(ch);
        for (let i = 0; i < d.length; i += step) {
          const a = Math.abs(d[i]);
          if (a > peak) peak = a;
        }
      }
      const entry = { buffer, peak };
      this.cache.set(url, entry);
      return entry;
    } catch {
      return null;
    }
  }

  async play(cue, { gain = 0.9, index = 0 } = {}) {
    if (!this.unlocked || this.muted || !this.ctx) return;
    const list = this.manifest[cue];
    if (!Array.isArray(list) || !list.length) return;
    const rel = list[index % list.length];
    const entry = await this._load(`./${rel}`);
    if (!entry || this.muted) return;

    const norm = Math.min(1.1, 0.56 / entry.peak);
    const src = this.ctx.createBufferSource();
    src.buffer = entry.buffer;
    const g = this.ctx.createGain();
    g.gain.value = Math.max(0.05, Math.min(1.0, norm * gain));
    src.connect(g);
    g.connect(this.masterGain);

    const rec = { source: src, gain: g };
    this._activeVoices.add(rec);
    src.onended = () => this._activeVoices.delete(rec);
    src.start(0);
  }
}
