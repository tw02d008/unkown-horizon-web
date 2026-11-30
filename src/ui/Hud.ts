import type { CameraRotation } from '../shared/constants';
import type { MapIndexEntry } from '../shared/types';
import type { GraphicsQuality } from '../render/layers/WaterLayer';

const QUALITY_STORAGE_KEY = 'uh_graphics_quality';

export function parseGraphicsQuality(raw: string | null | undefined): GraphicsQuality {
  if (raw === 'low' || raw === 'medium' || raw === 'high') return raw;
  return 'high';
}

export interface HudCallbacks {
  onSelectMap: (mapId: string) => void;
  onRotateLeft: () => void;
  onRotateRight: () => void;
  onSpeedChange: (speed: number) => void;
  onQualityChange: (quality: GraphicsQuality) => void;
  onSaveIndexedDb: () => void;
  onLoadIndexedDb: () => void;
  onExportJson: () => void;
  onImportJson: (jsonText: string) => void;
  onToggleAudio: () => boolean;
}

export class Hud {
  private readonly statusEl = document.getElementById('hud-status');
  private readonly cameraEl = document.getElementById('hud-camera');
  private readonly mapSelectEl: HTMLSelectElement | null;
  private readonly qualitySelectEl: HTMLSelectElement | null;
  private readonly btnLeft: HTMLButtonElement | null;
  private readonly btnRight: HTMLButtonElement | null;
  private readonly btnSaveIdb: HTMLButtonElement | null;
  private readonly btnLoadIdb: HTMLButtonElement | null;
  private readonly btnExportJson: HTMLButtonElement | null;
  private readonly btnImportJson: HTMLButtonElement | null;
  private readonly btnAudio: HTMLButtonElement | null;
  private readonly importInput: HTMLInputElement | null;
  private readonly speedButtons: HTMLButtonElement[] = [];

  constructor() {
    const sel = document.getElementById('map-select');
    this.mapSelectEl = sel instanceof HTMLSelectElement ? sel : null;
    const qSel = document.getElementById('graphics-quality');
    this.qualitySelectEl = qSel instanceof HTMLSelectElement ? qSel : null;
    const left = document.getElementById('btn-rotate-left');
    this.btnLeft = left instanceof HTMLButtonElement ? left : null;
    const right = document.getElementById('btn-rotate-right');
    this.btnRight = right instanceof HTMLButtonElement ? right : null;
    const saveIdb = document.getElementById('btn-save-idb');
    this.btnSaveIdb = saveIdb instanceof HTMLButtonElement ? saveIdb : null;
    const loadIdb = document.getElementById('btn-load-idb');
    this.btnLoadIdb = loadIdb instanceof HTMLButtonElement ? loadIdb : null;
    const exp = document.getElementById('btn-export-json');
    this.btnExportJson = exp instanceof HTMLButtonElement ? exp : null;
    const imp = document.getElementById('btn-import-json');
    this.btnImportJson = imp instanceof HTMLButtonElement ? imp : null;
    const audio = document.getElementById('btn-audio');
    this.btnAudio = audio instanceof HTMLButtonElement ? audio : null;
    const inp = document.getElementById('import-file-input');
    this.importInput = inp instanceof HTMLInputElement ? inp : null;

    for (const id of ['speed-0', 'speed-1', 'speed-2', 'speed-4']) {
      const btn = document.getElementById(id);
      if (btn instanceof HTMLButtonElement) this.speedButtons.push(btn);
    }

    const hudEl = document.getElementById('hud');
    if (hudEl) {
      const syncHudBottom = (): void => {
        const bottom = Math.ceil(hudEl.getBoundingClientRect().bottom + 8);
        document.documentElement.style.setProperty('--hud-bottom', `${bottom}px`);
      };
      syncHudBottom();
      if (typeof ResizeObserver !== 'undefined') {
        new ResizeObserver(syncHudBottom).observe(hudEl);
      }
      window.addEventListener('resize', syncHudBottom);
    }
  }

  bind(maps: readonly MapIndexEntry[], selectedMapId: string, callbacks: HudCallbacks): void {
    if (this.mapSelectEl) {
      this.mapSelectEl.replaceChildren();
      for (const m of maps) {
        const opt = document.createElement('option');
        opt.value = m.id;
        opt.textContent = `${m.name} (${m.width}×${m.height})`;
        if (m.id === selectedMapId) opt.selected = true;
        this.mapSelectEl.appendChild(opt);
      }
      this.mapSelectEl.onchange = () => {
        if (this.mapSelectEl) callbacks.onSelectMap(this.mapSelectEl.value);
      };
    }

    if (this.qualitySelectEl) {
      const savedQuality = parseGraphicsQuality(localStorage.getItem(QUALITY_STORAGE_KEY));
      this.qualitySelectEl.value = savedQuality;
      callbacks.onQualityChange(savedQuality);
      this.qualitySelectEl.onchange = () => {
        if (!this.qualitySelectEl) return;
        const nextQuality = parseGraphicsQuality(this.qualitySelectEl.value);
        localStorage.setItem(QUALITY_STORAGE_KEY, nextQuality);
        callbacks.onQualityChange(nextQuality);
      };
    }

    if (this.btnLeft) {
      this.btnLeft.onclick = () => callbacks.onRotateLeft();
    }
    if (this.btnRight) {
      this.btnRight.onclick = () => callbacks.onRotateRight();
    }

    for (const btn of this.speedButtons) {
      btn.onclick = () => {
        const val = Number.parseFloat(btn.dataset['speed'] ?? '1');
        for (const other of this.speedButtons) {
          other.classList.toggle('active', other === btn);
        }
        callbacks.onSpeedChange(val);
      };
    }

    if (this.btnSaveIdb) this.btnSaveIdb.onclick = () => callbacks.onSaveIndexedDb();
    if (this.btnLoadIdb) this.btnLoadIdb.onclick = () => callbacks.onLoadIndexedDb();
    if (this.btnExportJson) this.btnExportJson.onclick = () => callbacks.onExportJson();
    if (this.btnAudio) {
      this.btnAudio.onclick = () => this.setAudioMuted(callbacks.onToggleAudio());
    }
    if (this.btnImportJson && this.importInput) {
      this.btnImportJson.onclick = () => this.importInput?.click();
      this.importInput.onchange = async () => {
        const file = this.importInput?.files?.[0];
        if (!file) return;
        const text = await file.text();
        if (this.importInput) this.importInput.value = '';
        callbacks.onImportJson(text);
      };
    }
  }

  setAudioMuted(muted: boolean): void {
    if (this.btnAudio) {
      this.btnAudio.textContent = muted ? '🔇 Stumm' : '🔊 Ton';
      this.btnAudio.classList.toggle('active', !muted);
    }
  }

  setActiveSpeedButton(speed: number): void {
    for (const btn of this.speedButtons) {
      const val = Number.parseFloat(btn.dataset['speed'] ?? '1');
      btn.classList.toggle('active', val === speed);
    }
  }

  setSelectedMap(mapId: string): void {
    if (this.mapSelectEl) this.mapSelectEl.value = mapId;
  }

  setStatus(text: string): void {
    if (this.statusEl) {
      this.statusEl.textContent = text;
    }
  }

  setCamera(rotation: CameraRotation, zoom: number): void {
    if (this.cameraEl) {
      this.cameraEl.textContent = `${rotation}° · ${zoom.toFixed(2)}×`;
    }
  }
}
