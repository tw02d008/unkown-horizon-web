import { getViewSpriteRotation, gridToScreen, type IsoPoint } from '../render/iso/IsoMath';
import type { CameraRotation } from '../shared/constants';
import type { AudioManifest } from '../shared/types';

export type MusicMood = 'calm' | 'combat';

/**
 * Web Audio API engine for adaptive background music crossfades and
 * camera-relative positional 2.5D sound effects.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private musicEl: HTMLAudioElement | null = null;
  private musicSource: MediaElementAudioSourceNode | null = null;
  private manifest: AudioManifest | null = null;
  private readonly bufferCache = new Map<string, AudioBuffer | null>();
  private readonly pendingLoads = new Set<string>();
  private muted = false;
  private unlocked = false;
  private currentMood: MusicMood = 'calm';
  private trackIndex = 0;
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
      master.gain.value = this.muted ? 0 : 0.7;
      sfx.gain.value = 0.85;
      music.gain.value = 0.28;
      sfx.connect(master);
      music.connect(master);
      master.connect(ctx.destination);

      this.ctx = ctx;
      this.masterGain = master;
      this.sfxGain = sfx;
      this.musicGain = music;
      this.unlocked = true;

      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      this.startCurrentMoodTrack();
    } catch {
      // Browser audio context unavailable
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setValueAtTime(muted ? 0 : 0.7, this.ctx.currentTime);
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
      this.startCurrentMoodTrack();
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

  private startCurrentMoodTrack(): void {
    if (!this.manifest || !this.ctx || !this.musicGain) return;
    const list = this.currentMood === 'combat' ? this.manifest.music.combat : this.manifest.music.calm;
    if (list.length === 0) return;
    const rel = list[this.trackIndex % list.length];
    this.trackIndex = (this.trackIndex + 1) % list.length;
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
