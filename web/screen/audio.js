/**
 * 4-Bus Web Audio Mixer (Music, SFX, VO, Ambience) + 4-Stem Adaptive Overtime Crowd
 * + Lazy-loaded per-prompt host audio with bounded cache eviction
 */
class AudioMixer {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.unlocked = false;
    this.manifest = null;
    this.bufferCache = new Map();
    this.currentMusic = null;
    this.currentMusicKey = null;
    this.overtimeNodes = [];
    this.buses = {};
    this.lastVoteMoveAt = 0;
  }

  async init() {
    if (!this.manifest) {
      try {
        const res = await fetch('/assets/data/audio-manifest.json');
        this.manifest = await res.json();
      } catch {
        this.manifest = { cues: {} };
      }
    }
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      const master = this.ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.85;
      master.connect(this.ctx.destination);
      this.master = master;

      for (const name of ['music', 'sfx', 'vo', 'ambience']) {
        const g = this.ctx.createGain();
        g.gain.value = name === 'music' ? 0.40 : name === 'ambience' ? 0.55 : name === 'vo' ? 1.0 : 0.9;
        g.connect(master);
        this.buses[name] = g;
      }
    }
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    this.unlocked = this.ctx.state === 'running';
    return this.unlocked;
  }

  setMuted(mute) {
    this.muted = mute;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(mute ? 0 : 0.85, this.ctx.currentTime, 0.05);
    }
  }

  async loadBuffer(url) {
    if (!url || !this.ctx) return null;
    if (this.bufferCache.has(url)) return this.bufferCache.get(url);
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const arr = await res.arrayBuffer();
      const buf = await this.ctx.decodeAudioData(arr);
      if (this.bufferCache.size > 40) {
        const oldest = this.bufferCache.keys().next().value;
        this.bufferCache.delete(oldest);
      }
      this.bufferCache.set(url, buf);
      return buf;
    } catch {
      return null;
    }
  }

  pickClipUrl(cueKey) {
    const cue = this.manifest?.cues?.[cueKey];
    if (!cue || !cue.clips?.length) return null;
    return cue.clips[Math.floor(Math.random() * cue.clips.length)].url;
  }

  async playUrl(url, bus = 'vo') {
    if (!this.unlocked || !url) return;
    const buf = await this.loadBuffer(url);
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.buses[bus] || this.buses.vo);
    src.start();
  }

  async playSfx(cueKey, bus = 'sfx') {
    if (!this.unlocked) return;
    const url = this.pickClipUrl(cueKey);
    if (!url) return;
    await this.playUrl(url, bus);
  }

  playVoteShift() {
    const now = Date.now();
    if (now - this.lastVoteMoveAt < 380) return;
    this.lastVoteMoveAt = now;
    this.playSfx('sfx_vote_move', 'sfx');
  }

  async playMusic(cueKey) {
    if (!this.unlocked) return;
    if (this.currentMusicKey === cueKey) return;
    this.stopMusic();
    this.currentMusicKey = cueKey;
    const url = this.pickClipUrl(cueKey);
    if (!url) return;
    const buf = await this.loadBuffer(url);
    if (!buf || this.currentMusicKey !== cueKey) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const fade = this.ctx.createGain();
    fade.gain.setValueAtTime(0.01, this.ctx.currentTime);
    fade.gain.linearRampToValueAtTime(1.0, this.ctx.currentTime + 0.45);
    src.connect(fade);
    fade.connect(this.buses.music);
    src.start();
    this.currentMusic = { src, fade };
  }

  stopMusic() {
    if (this.currentMusic) {
      try {
        this.currentMusic.src.stop(this.ctx.currentTime + 0.15);
      } catch {}
      this.currentMusic = null;
    }
    this.currentMusicKey = null;
  }

  async startOvertimeCrowd() {
    if (!this.unlocked) return;
    this.stopOvertimeCrowd();
    const cue = this.manifest?.cues?.overtime_crowd;
    if (!cue?.clips?.length) return;
    const now = this.ctx.currentTime + 0.05;
    for (let i = 0; i < cue.clips.length; i++) {
      const buf = await this.loadBuffer(cue.clips[i].url);
      if (!buf) continue;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const g = this.ctx.createGain();
      g.gain.value = i === 0 ? 1.0 : 0.0;
      src.connect(g);
      g.connect(this.buses.ambience);
      src.start(now);
      this.overtimeNodes.push({ src, g });
    }
  }

  setOvertimeIntensity(leadRatio) {
    const t = this.ctx?.currentTime || 0;
    this.overtimeNodes.forEach((node, idx) => {
      if (idx === 0) return;
      const threshold = idx * 0.22;
      const target = leadRatio >= threshold ? 0.85 : 0.0;
      node.g.gain.setTargetAtTime(target, t, 0.25);
    });
  }

  stopOvertimeCrowd() {
    for (const n of this.overtimeNodes) {
      try { n.src.stop(); } catch {}
    }
    this.overtimeNodes = [];
  }
}

export const mixer = new AudioMixer();
