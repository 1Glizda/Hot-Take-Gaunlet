/**
 * Studio-mastered Web Audio mixer for Tee K.O. Big Screen:
 * - Brickwall DynamicsCompressor limiter on master bus (zero digital clipping / earrape)
 * - Automatic per-buffer peak + RMS loudness normalization (no jumpscares or clipped Vorbis peaks)
 * - Strict single-track music sequencer with generation token + smooth crossfade (zero overlapping tracks)
 * - Per-cue cooldowns + 4-voice SFX polyphony cap (safe even when 150 players submit/vote at once)
 * - LRU buffer cache capped at 24 cues for low M1 8GB RAM footprint
 */
export class DojoAudio {
  constructor(manifestUrl = "./assets/audio/audio-manifest.json") {
    this.manifestUrl = manifestUrl;
    this.manifest = {};
    this.ctx = null;
    this.muted = false;
    this.unlocked = false;
    this.cache = new Map(); // url -> { buffer, peak, rms } (LRU order)
    this.maxCache = 24;

    this.masterGain = null;
    this.limiter = null;
    this.musicGain = null;
    this.sfxGain = null;

    this.currentMusic = null; // { cue, source, gain }
    this._pendingMusicCue = null;
    this._musicToken = 0;

    this._lastSfxAt = new Map(); // cue -> performance.now()
    this._activeSfx = new Set(); // active { source, gain }
    this._maxSfxVoices = 4;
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

      // Master brickwall limiter prevents any sum of tracks/SFX from clipping
      this.limiter = this.ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -6;
      this.limiter.knee.value = 6;
      this.limiter.ratio.value = 16;
      this.limiter.attack.value = 0.002;
      this.limiter.release.value = 0.14;
      this.limiter.connect(this.ctx.destination);

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.85;
      this.masterGain.connect(this.limiter);

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = 0.36;
      this.musicGain.connect(this.masterGain);

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 0.68;
      this.sfxGain.connect(this.masterGain);
    }
    if (this.ctx.state === "suspended") this.ctx.resume();
    this.unlocked = true;
  }

  setMuted(m) {
    this.muted = Boolean(m);
    if (this.masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.85, now, 0.04);
    }
  }

  _analyzeBuffer(buffer) {
    let peak = 0;
    let sumSq = 0;
    let count = 0;
    const step = Math.max(1, Math.floor(buffer.length / 40000));
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < data.length; i += step) {
        const v = Math.abs(data[i]);
        if (v > peak) peak = v;
        sumSq += v * v;
        count++;
      }
    }
    const rms = count > 0 ? Math.sqrt(sumSq / count) : 0.1;
    return { buffer, peak: Math.max(peak, 0.01), rms: Math.max(rms, 0.01) };
  }

  async _getEntry(url) {
    if (!this.ctx) return null;
    if (this.cache.has(url)) {
      const entry = this.cache.get(url);
      this.cache.delete(url);
      this.cache.set(url, entry);
      return entry;
    }
    try {
      const arr = await fetch(url).then((r) => r.arrayBuffer());
      const decoded = await this.ctx.decodeAudioData(arr);
      const entry = this._analyzeBuffer(decoded);
      if (this.cache.size >= this.maxCache) {
        const oldest = this.cache.keys().next().value;
        this.cache.delete(oldest);
      }
      this.cache.set(url, entry);
      return entry;
    } catch {
      return null;
    }
  }

  _pickUrl(cue) {
    const list = this.manifest[cue];
    if (!Array.isArray(list) || list.length === 0) return null;
    const rel = list[Math.floor(Math.random() * list.length)];
    return `./${rel}`;
  }

  /**
   * Play a short SFX with per-cue cooldown, automatic peak normalization,
   * and strict polyphony limiting so 150-player bursts never clip or distort.
   */
  async playSfx(cue, { cooldownMs = 150, gain = 1.0, delayMs = 0 } = {}) {
    if (!this.unlocked || this.muted || !this.ctx) return;

    const nowMs = performance.now();
    const last = this._lastSfxAt.get(cue) || 0;
    if (cooldownMs > 0 && nowMs - last < cooldownMs) return;
    this._lastSfxAt.set(cue, nowMs);

    const url = this._pickUrl(cue);
    if (!url) return;
    const entry = await this._getEntry(url);
    if (!entry || this.muted) return;

    // Enforce max concurrent SFX voices to prevent harsh stacking
    if (this._activeSfx.size >= this._maxSfxVoices) {
      const oldest = this._activeSfx.values().next().value;
      if (oldest) {
        try {
          const t = this.ctx.currentTime;
          oldest.gain.gain.cancelScheduledValues(t);
          oldest.gain.gain.setTargetAtTime(0, t, 0.015);
          oldest.source.stop(t + 0.06);
        } catch {
          // ignore
        }
        this._activeSfx.delete(oldest);
      }
    }

    // Normalize peak safely below 0.60 so hot Vorbis files (e.g. peak 1.32) never clip
    const norm = Math.min(1.15, 0.58 / entry.peak);
    const targetGain = Math.max(0.05, Math.min(1.0, norm * gain));

    const src = this.ctx.createBufferSource();
    src.buffer = entry.buffer;
    const voiceGain = this.ctx.createGain();
    voiceGain.gain.value = targetGain;
    src.connect(voiceGain);
    voiceGain.connect(this.sfxGain);

    const voice = { source: src, gain: voiceGain };
    this._activeSfx.add(voice);
    src.onended = () => {
      this._activeSfx.delete(voice);
    };

    const startAt = this.ctx.currentTime + Math.max(0, delayMs) / 1000;
    src.start(startAt);
  }

  _fadeOutCurrentMusic(fadeSec = 0.2) {
    if (!this.currentMusic || !this.ctx) return;
    const old = this.currentMusic;
    this.currentMusic = null;
    try {
      const now = this.ctx.currentTime;
      old.gain.gain.cancelScheduledValues(now);
      old.gain.gain.setValueAtTime(old.gain.gain.value, now);
      old.gain.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
      old.source.stop(now + fadeSec + 0.03);
    } catch {
      // ignore
    }
  }

  stopMusic() {
    this._musicToken++;
    this._pendingMusicCue = null;
    this._fadeOutCurrentMusic(0.2);
  }

  /**
   * Race-free single-track music player with smooth crossfade and RMS/peak leveling.
   * Passing loop=false plays a one-shot musical bumper (e.g. Round/Final Winner)
   * on the music bus so it cleanly replaces background music instead of clashing with it.
   */
  async playMusic(cue, loop = true) {
    if (!this.unlocked || !this.ctx) return;
    if (loop && (this.currentMusic?.cue === cue || this._pendingMusicCue === cue)) return;

    const token = ++this._musicToken;
    this._pendingMusicCue = cue;
    const url = this._pickUrl(cue);
    if (!url) {
      if (token === this._musicToken) this._pendingMusicCue = null;
      return;
    }
    const entry = await this._getEntry(url);
    // Abort if a newer music/bumper transition happened while decoding!
    if (!entry || token !== this._musicToken) return;
    this._pendingMusicCue = null;

    this._fadeOutCurrentMusic(0.22);

    // Level music consistently by RMS while respecting peak ceiling
    const rmsNorm = 0.12 / entry.rms;
    const peakCap = 0.65 / entry.peak;
    const targetGain = Math.max(0.15, Math.min(1.0, Math.min(rmsNorm, peakCap)));

    const src = this.ctx.createBufferSource();
    src.buffer = entry.buffer;
    src.loop = loop;

    const trackGain = this.ctx.createGain();
    const now = this.ctx.currentTime;
    trackGain.gain.setValueAtTime(0.0001, now);
    trackGain.gain.linearRampToValueAtTime(targetGain, now + 0.18);

    src.connect(trackGain);
    trackGain.connect(this.musicGain);
    src.start(now);

    const record = { cue, source: src, gain: trackGain };
    this.currentMusic = record;
    if (!loop) {
      src.onended = () => {
        if (this.currentMusic === record) this.currentMusic = null;
      };
    }
  }
}
