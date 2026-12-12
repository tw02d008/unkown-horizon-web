import type { CameraRotation } from '../shared/constants';
import { getGermanMapName } from '../shared/deNames';
import type { MapIndexEntry } from '../shared/types';
import type { GraphicsQuality } from '../render/layers/WaterLayer';
import {
  parseTouchPreference,
  TOUCH_PREF_STORAGE_KEY,
  type TouchUiPreference,
} from './TouchController';

const QUALITY_STORAGE_KEY = 'uh_graphics_quality';

export function parseGraphicsQuality(raw: string | null | undefined): GraphicsQuality {
  if (raw === 'low' || raw === 'medium' || raw === 'high') return raw;
  return 'high';
}

export interface HudCallbacks {
  onSelectMap: (mapId: string) => void;
  onRotateLeft: () => void;
  onRotateRight: () => void;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onTouchUiPrefChange?: (pref: TouchUiPreference) => void;
  onSpeedChange: (speed: number) => void;
  onQualityChange: (quality: GraphicsQuality) => void;
  onSaveIndexedDb: () => void;
  onLoadIndexedDb: () => void;
  onExportJson: () => void;
  onImportJson: (jsonText: string) => void;
  onToggleAudio: () => boolean;
}

export class Hud {
  private readonly hudEl = document.getElementById('hud');
  private readonly statusEl = document.getElementById('hud-status');
  private readonly cameraEl = document.getElementById('hud-camera');
  private readonly mapSelectEl: HTMLSelectElement | null;
  private readonly qualitySelectEl: HTMLSelectElement | null;
  private readonly touchModeSelectEl: HTMLSelectElement | null;
  private readonly btnLeft: HTMLButtonElement | null;
  private readonly btnRight: HTMLButtonElement | null;
  private readonly btnZoomIn: HTMLButtonElement | null;
  private readonly btnZoomOut: HTMLButtonElement | null;
  private readonly btnSaveIdb: HTMLButtonElement | null;
  private readonly btnLoadIdb: HTMLButtonElement | null;
  private readonly btnExportJson: HTMLButtonElement | null;
  private readonly btnImportJson: HTMLButtonElement | null;
  private readonly btnAudio: HTMLButtonElement | null;
  private readonly btnHudCompact: HTMLButtonElement | null;
  private readonly btnHudHide: HTMLButtonElement | null;
  private readonly btnHudRestore: HTMLButtonElement | null;
  private readonly importInput: HTMLInputElement | null;
  private readonly speedButtons: HTMLButtonElement[] = [];
  private compact = false;
  private hudHidden = false;

  constructor() {
    const sel = document.getElementById('map-select');
    this.mapSelectEl = sel instanceof HTMLSelectElement ? sel : null;
    const qSel = document.getElementById('graphics-quality');
    this.qualitySelectEl = qSel instanceof HTMLSelectElement ? qSel : null;
    const tSel = document.getElementById('touch-ui-mode');
    this.touchModeSelectEl = tSel instanceof HTMLSelectElement ? tSel : null;
    const left = document.getElementById('btn-rotate-left');
    this.btnLeft = left instanceof HTMLButtonElement ? left : null;
    const right = document.getElementById('btn-rotate-right');
    this.btnRight = right instanceof HTMLButtonElement ? right : null;
    const zIn = document.getElementById('btn-zoom-in');
    this.btnZoomIn = zIn instanceof HTMLButtonElement ? zIn : null;
    const zOut = document.getElementById('btn-zoom-out');
    this.btnZoomOut = zOut instanceof HTMLButtonElement ? zOut : null;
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
    const compactBtn = document.getElementById('btn-hud-compact');
    this.btnHudCompact = compactBtn instanceof HTMLButtonElement ? compactBtn : null;
    const hideBtn = document.getElementById('btn-hud-hide');
    this.btnHudHide = hideBtn instanceof HTMLButtonElement ? hideBtn : null;
    const restoreBtn = document.getElementById('btn-hud-restore');
    this.btnHudRestore = restoreBtn instanceof HTMLButtonElement ? restoreBtn : null;
    const inp = document.getElementById('import-file-input');
    this.importInput = inp instanceof HTMLInputElement ? inp : null;

    for (const id of ['speed-0', 'speed-1', 'speed-2', 'speed-4']) {
      const btn = document.getElementById(id);
      if (btn instanceof HTMLButtonElement) this.speedButtons.push(btn);
    }

    if (this.btnHudCompact) {
      this.btnHudCompact.onclick = () => this.toggleCompact();
    }
    if (this.btnHudHide) {
      this.btnHudHide.onclick = () => this.setHudHidden(true);
    }
    if (this.btnHudRestore) {
      this.btnHudRestore.onclick = () => this.setHudHidden(false);
    }

    const bottomDockEl = document.getElementById('bottom-dock');
    const syncLayoutMetrics = (): void => {
      this.syncHudBottom();
      this.syncBottomDockHeight(bottomDockEl);
    };
    syncLayoutMetrics();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(syncLayoutMetrics);
      if (this.hudEl) ro.observe(this.hudEl);
      if (bottomDockEl) ro.observe(bottomDockEl);
    }
    window.addEventListener('resize', syncLayoutMetrics);
    window.addEventListener('orientationchange', () => window.setTimeout(syncLayoutMetrics, 220));
  }

  private syncBottomDockHeight(bottomDockEl: HTMLElement | null): void {
    if (this.hudHidden || !bottomDockEl) {
      document.documentElement.style.setProperty('--bottom-dock-height', '12px');
      return;
    }
    const rect = bottomDockEl.getBoundingClientRect();
    const h = rect.height > 0 ? Math.ceil(window.innerHeight - rect.top) : 12;
    document.documentElement.style.setProperty('--bottom-dock-height', `${Math.max(12, Math.min(320, h))}px`);
  }

  private syncHudBottom(): void {
    if (this.hudHidden) {
      document.documentElement.style.setProperty('--hud-bottom', '56px');
      return;
    }
    if (!this.hudEl) return;
    const rect = this.hudEl.getBoundingClientRect();
    const bottom = Math.max(44, Math.ceil(rect.bottom + 8));
    document.documentElement.style.setProperty('--hud-bottom', `${bottom}px`);
  }

  setCompact(compact: boolean): void {
    this.compact = compact;
    this.hudEl?.classList.toggle('hud-compact', compact);
    if (this.btnHudCompact) {
      this.btnHudCompact.textContent = compact ? '▾' : '▴';
      this.btnHudCompact.title = compact ? 'Aktionsleiste einblenden' : 'Aktionsleiste einklappen';
      this.btnHudCompact.classList.toggle('active', !compact);
    }
    this.syncHudBottom();
  }

  isCompact(): boolean {
    return this.compact;
  }

  toggleCompact(): boolean {
    this.setCompact(!this.compact);
    return this.compact;
  }

  setHudHidden(hidden: boolean): void {
    this.hudHidden = hidden;
    document.documentElement.classList.toggle('hud-hidden', hidden);
    this.syncHudBottom();
  }

  isHudHidden(): boolean {
    return this.hudHidden;
  }

  toggleHudHidden(): boolean {
    this.setHudHidden(!this.hudHidden);
    return this.hudHidden;
  }

  bind(maps: readonly MapIndexEntry[], selectedMapId: string, callbacks: HudCallbacks): void {
    if (this.mapSelectEl) {
      this.mapSelectEl.replaceChildren();
      for (const m of maps) {
        const opt = document.createElement('option');
        opt.value = m.id;
        opt.textContent = `${getGermanMapName(m.id, m.name)} (${m.width}×${m.height})`;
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

    if (this.touchModeSelectEl) {
      const savedTouch = parseTouchPreference(localStorage.getItem(TOUCH_PREF_STORAGE_KEY));
      this.touchModeSelectEl.value = savedTouch;
      callbacks.onTouchUiPrefChange?.(savedTouch);
      this.touchModeSelectEl.onchange = () => {
        if (!this.touchModeSelectEl) return;
        const nextPref = parseTouchPreference(this.touchModeSelectEl.value);
        localStorage.setItem(TOUCH_PREF_STORAGE_KEY, nextPref);
        callbacks.onTouchUiPrefChange?.(nextPref);
      };
    }

    if (this.btnLeft) {
      this.btnLeft.onclick = () => callbacks.onRotateLeft();
    }
    if (this.btnRight) {
      this.btnRight.onclick = () => callbacks.onRotateRight();
    }
    if (this.btnZoomIn) {
      this.btnZoomIn.onclick = () => callbacks.onZoomIn?.();
    }
    if (this.btnZoomOut) {
      this.btnZoomOut.onclick = () => callbacks.onZoomOut?.();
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

  private readonly windArrowEl = document.getElementById('hud-wind-arrow');
  private readonly windLabelEl = document.getElementById('hud-wind-label');
  private readonly windPillEl = document.getElementById('hud-wind-pill');
  private readonly eventPillEl = document.getElementById('hud-event-pill');
  private readonly btnIdleShip = document.getElementById('btn-idle-ship') as HTMLButtonElement | null;
  private readonly btnNextBottleneck = document.getElementById('btn-next-bottleneck') as HTMLButtonElement | null;

  bindQuickJumps(onIdleShip: () => void, onNextBottleneck: () => void): void {
    if (this.btnIdleShip) this.btnIdleShip.onclick = onIdleShip;
    if (this.btnNextBottleneck) this.btnNextBottleneck.onclick = onNextBottleneck;
  }

  setQuickJumpCounts(idleShipCount: number, bottleneckCount: number): void {
    if (this.btnIdleShip) {
      this.btnIdleShip.textContent = idleShipCount > 0 ? `⛵ Untätig (${idleShipCount})` : '⛵ Untätig';
      this.btnIdleShip.classList.toggle('quest-highlight', idleShipCount > 0);
    }
    if (this.btnNextBottleneck) {
      this.btnNextBottleneck.textContent = bottleneckCount > 0 ? `⚠ Engpass (${bottleneckCount})` : '⚠ Engpass';
      this.btnNextBottleneck.classList.toggle('quest-highlight', bottleneckCount > 0);
    }
  }

  setWorldEvent(ev: import('../shared/worldEvents').ActiveWorldEventView | null): void {
    if (!this.eventPillEl) return;
    if (!ev) {
      this.eventPillEl.style.display = 'none';
      return;
    }
    this.eventPillEl.style.display = 'inline-flex';
    this.eventPillEl.dataset['severity'] = ev.severity;
    this.eventPillEl.textContent = `${ev.icon} ${ev.titleDe} · ${ev.remainingSec}s`;
    this.eventPillEl.title = `${ev.descriptionDe} (${ev.shortEffectDe})`;
  }

  setWind(wind: import('../shared/expansion').WindState, cameraRotation: CameraRotation = 45): void {
    if (this.windArrowEl) {
      const screenDeg = ((wind.angleDeg - cameraRotation + 45) % 360 + 360) % 360;
      this.windArrowEl.style.transform = `rotate(${Math.round(screenDeg)}deg)`;
    }
    if (this.windLabelEl) {
      const pct = Math.round(wind.strength * 100);
      this.windLabelEl.textContent = `${wind.compassDe} · ${pct}%`;
    }
    if (this.windPillEl) {
      this.windPillEl.title = `Wind Richtung ${wind.compassDe} (${wind.labelDe}, ${Math.round(wind.strength * 100)}%) — Rückenwind +20% Tempo, Gegenwind -15%`;
    }
  }

  setCamera(rotation: CameraRotation, zoom: number): void {
    if (this.cameraEl) {
      this.cameraEl.textContent = `${rotation}° · ${zoom.toFixed(2)}×`;
    }
  }
}
