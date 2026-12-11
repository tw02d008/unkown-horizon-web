import { getViewSpriteRotation, gridToScreen, type IsoPoint } from '../render/iso/IsoMath';
import type { CameraRotation } from '../shared/constants';
import type { AudioManifest } from '../shared/types';

export type MusicMood = 'calm' | 'city' | 'combat';

/**
 * Web Audio API engine for adaptive background music crossfades,
 * procedural ocean & seagull ambience, and camera-relative positional 2.5D sound effects.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private ambienceGain: GainNode | null = null;
  private oceanFilter: BiquadFilterNode | null = null;
  private oceanStarted = false;
  private seagullTimerId: ReturnType<typeof setInterval> | null = null;
  private musicEl: HTMLAudioElement | null = null;
  private musicSource: MediaElementAudioSourceNode | null = null;
  private manifest: AudioManifest | null = null;
  private readonly bufferCache = new Map<string, AudioBuffer | null>();
  private readonly pendingLoads = new Set<string>();
  private muted = false;
  private unlocked = false;
  private currentMood: MusicMood = 'calm';
  private trackIndex = 0;
  private cameraZoom = 1.0;
  private readonly tempScreen: IsoPoint = { x: 0, y: 0 };
  private readonly listenerScreen: IsoPoint = { x: 0, y: 0 };

  setManifest(manifest: AudioManifest): void {
    this.manifest = manifest;
  }

  unlock(): void {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      return;
    }
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    try {
      const ctx = new AudioCtx();
      const master = ctx.createGain();
      const sfx = ctx.createGain();
      const music = ctx.createGain();
      const ambience = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.7;
      sfx.gain.value = 0.85;
      music.gain.value = 0.28;
      ambience.gain.value = 0.14;
      sfx.connect(master);
      music.connect(master);
      ambience.connect(master);
      master.connect(ctx.destination);

      this.ctx = ctx;
      this.masterGain = master;
      this.sfxGain = sfx;
      this.musicGain = music;
      this.ambienceGain = ambience;
      this.unlocked = true;

      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      this.startOceanAmbience();
      this.startCurrentMoodTrack();
    } catch {
      // Browser audio context unavailable
    }
  }

  /** Modulates ocean wave ambience softly with camera zoom (quieter zoomed in, fuller at sea overview). */
  setCameraZoom(zoom: number): void {
    this.cameraZoom = Math.max(0.25, Math.min(2.5, zoom));
    if (!this.ctx || !this.ambienceGain) return;
    const t = Math.max(0, Math.min(1, (1.6 - this.cameraZoom) / 1.2));
    const targetGain = this.muted ? 0 : 0.05 + t * 0.12;
    this.ambienceGain.gain.setTargetAtTime(targetGain, this.ctx.currentTime, 0.35);
    if (this.oceanFilter) {
      this.oceanFilter.frequency.setTargetAtTime(260 + t * 240, this.ctx.currentTime, 0.4);
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.7, this.ctx.currentTime, 0.08);
    }
    if (this.musicEl) {
      if (muted) this.musicEl.pause();
      else void this.musicEl.play().catch(() => {});
    }
  }

  toggleMuted(): boolean {
    this.unlock();
    this.setMuted(!this.muted);
    return this.muted;
  }

  setMusicMood(mood: MusicMood): void {
    if (this.currentMood === mood) return;
    this.currentMood = mood;
    if (this.unlocked && !this.muted) {
      this.crossfadeToCurrentMood();
    }
  }

  playUiSfx(key: string): void {
    if (this.muted || !this.unlocked || !this.ctx || !this.sfxGain) return;
    this.playBuffer(key, 0.75, 0);
  }

  playSpatialSfx(
    key: string,
    worldX: number,
    worldY: number,
    camX: number,
    camY: number,
    zoom: number,
    rotation: CameraRotation,
  ): void {
    if (this.muted || !this.unlocked || !this.ctx || !this.sfxGain) return;
    gridToScreen(worldX, worldY, rotation, this.tempScreen);
    gridToScreen(camX, camY, rotation, this.listenerScreen);
    const dx = (this.tempScreen.x - this.listenerScreen.x) * zoom;
    const dy = (this.tempScreen.y - this.listenerScreen.y) * zoom;
    const pan = Math.max(-1, Math.min(1, dx / 520));
    const pixelDist = Math.hypot(dx, dy);
    const gain = Math.max(0.08, Math.min(1, 1 / (1 + pixelDist / 480)));
    void getViewSpriteRotation; // ensure angle helper stays unused-free if needed later
    this.playBuffer(key, gain, pan);
  }

  private startOceanAmbience(): void {
    if (this.oceanStarted || !this.ctx || !this.ambienceGain) return;
    this.oceanStarted = true;
    try {
      const ctx = this.ctx;
      const sampleRate = ctx.sampleRate;
      const seconds = 4;
      const buffer = ctx.createBuffer(1, sampleRate * seconds, sampleRate);
      const data = buffer.getChannelData(0);
      // Soft pink/brown noise for warm ocean surf
      let lastOut = 0;
      for (let i = 0; i < data.length; i++) {
        const white = Math.random() * 2 - 1;
        lastOut = (lastOut + 0.03 * white) / 1.03;
        data[i] = lastOut * 2.4;
      }

      const noise = ctx.createBufferSource();
      noise.buffer = buffer;
      noise.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 340;
      filter.Q.value = 0.7;

      const swellGain = ctx.createGain();
      swellGain.gain.value = 0.55;

      // Gentle 7-second wave swell LFO
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = 0.14;
      const lfoDepth = ctx.createGain();
      lfoDepth.gain.value = 0.25;
      lfo.connect(lfoDepth);
      lfoDepth.connect(swellGain.gain);

      noise.connect(filter);
      filter.connect(swellGain);
      swellGain.connect(this.ambienceGain);

      noise.start();
      lfo.start();
      this.oceanFilter = filter;
      this.setCameraZoom(this.cameraZoom);

      // Subtle periodic seagull call over open sea
      if (this.seagullTimerId === null) {
        this.seagullTimerId = setInterval(() => {
          if (this.muted || !this.ctx || !this.ambienceGain || this.ctx.state !== 'running') return;
          if (this.currentMood === 'combat') return;
          if (Math.random() < 0.45) {
            this.playSubtleSeagull();
          }
        }, 16_000);
      }
    } catch {
      // Ignore procedural ambience failures on restricted audio contexts
    }
  }

  private playSubtleSeagull(): void {
    const ctx = this.ctx;
    const out = this.ambienceGain;
    if (!ctx || !out) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    const baseFreq = 1550 + Math.random() * 350;
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.18, now + 0.12);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.76, now + 0.48);

    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.055, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.5);

    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.random() * 1.4 - 0.7;
      osc.connect(g);
      g.connect(panner);
      panner.connect(out);
    } else {
      osc.connect(g);
      g.connect(out);
    }
    osc.start(now);
    osc.stop(now + 0.52);
  }

  private playBuffer(key: string, volume: number, pan: number): void {
    const ctx = this.ctx;
    const sfxGain = this.sfxGain;
    if (!ctx || !sfxGain) return;

    const cached = this.bufferCache.get(key);
    if (cached) {
      const src = ctx.createBufferSource();
      src.buffer = cached;
      const gainNode = ctx.createGain();
      gainNode.gain.value = volume;

      if (typeof ctx.createStereoPanner === 'function') {
        const panner = ctx.createStereoPanner();
        panner.pan.value = pan;
        src.connect(panner);
        panner.connect(gainNode);
      } else {
        src.connect(gainNode);
      }
      gainNode.connect(sfxGain);
      src.start();
      return;
    }

    if (cached === undefined && !this.pendingLoads.has(key)) {
      const rel = this.manifest?.sounds[key];
      if (!rel) return;
      this.pendingLoads.add(key);
      void fetch(`./${rel}`)
        .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error(`HTTP ${res.status}`))))
        .then((buf) => ctx.decodeAudioData(buf))
        .then((decoded) => {
          this.bufferCache.set(key, decoded);
        })
        .catch(() => {
          this.bufferCache.set(key, null);
        })
        .finally(() => {
          this.pendingLoads.delete(key);
        });
    }
  }

  private crossfadeToCurrentMood(): void {
    if (!this.ctx || !this.musicGain) {
      this.startCurrentMoodTrack();
      return;
    }
    const now = this.ctx.currentTime;
    this.musicGain.gain.cancelScheduledValues(now);
    this.musicGain.gain.setValueAtTime(this.musicGain.gain.value, now);
    this.musicGain.gain.linearRampToValueAtTime(0.02, now + 0.45);
    setTimeout(() => {
      this.startCurrentMoodTrack();
      if (this.ctx && this.musicGain) {
        const t = this.ctx.currentTime;
        this.musicGain.gain.setValueAtTime(0.02, t);
        this.musicGain.gain.linearRampToValueAtTime(0.28, t + 0.85);
      }
    }, 460);
  }

  private startCurrentMoodTrack(): void {
    if (!this.manifest || !this.ctx || !this.musicGain) return;
    const list =
      this.currentMood === 'combat'
        ? this.manifest.music.combat
        : this.currentMood === 'city' && this.manifest.music.calm.length > 1
          ? this.manifest.music.calm.slice(1)
          : this.manifest.music.calm;
    const resolvedList = list.length > 0 ? list : this.manifest.music.calm;
    if (resolvedList.length === 0) return;
    const rel = resolvedList[this.trackIndex % resolvedList.length];
    this.trackIndex = (this.trackIndex + 1) % resolvedList.length;
    if (!rel) return;

    if (!this.musicEl) {
      const audio = new Audio();
      audio.loop = true;
      audio.crossOrigin = 'anonymous';
      this.musicSource = this.ctx.createMediaElementSource(audio);
      this.musicSource.connect(this.musicGain);
      this.musicEl = audio;
    }

    const encodedUrl = `./${rel.split('/').map(encodeURIComponent).join('/')}`;
    if (!this.musicEl.src.endsWith(encodedUrl.slice(1))) {
      this.musicEl.src = encodedUrl;
    }
    if (!this.muted) {
      void this.musicEl.play().catch(() => {});
    }
  }
}
