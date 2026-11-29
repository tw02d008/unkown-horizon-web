import { BUILDINGS, FACTIONS, TIER } from '../shared/constants';
import { getGermanResourceName } from '../shared/deNames';
import type { BuildingInspectorInfo, EconomyStats, GameData } from '../shared/types';

export interface StatsPanelCallbacks {
  onFocusLocation: (x: number, y: number) => void;
  onCloseInspector: () => void;
  onRepairBuilding?: (buildingInstanceId: number) => void;
  onRecruitSoldier?: (barracksId: number) => void;
}

const REASON_TEXT: Record<string, string> = {
  NO_ROAD: 'Keine Straße',
  MISSING_INPUT: 'Fehlt Rohstoff',
  STORAGE_FULL: 'Lager voll',
};

export class StatsPanel {
  private readonly panelEl = document.getElementById('stats-panel');
  private readonly balanceEl = document.getElementById('stats-balance');
  private readonly tiersEl = document.getElementById('stats-tiers');
  private readonly bottlenecksEl = document.getElementById('stats-bottlenecks');
  private readonly toggleBtn = document.getElementById('btn-stats') as HTMLButtonElement | null;
  private readonly inspectorEl = document.getElementById('inspector-box');
  private visible = false;
  private callbacks: StatsPanelCallbacks | null = null;
  private lastStats: EconomyStats | null = null;
  private lastTiers: Record<number, number> = {};
  private lastGameData: GameData | null = null;

  bind(callbacks: StatsPanelCallbacks, gameData: GameData): void {
    this.callbacks = callbacks;
    this.lastGameData = gameData;
    if (this.toggleBtn) {
      this.toggleBtn.onclick = () => this.setVisible(!this.visible);
    }
  }

  setVisible(next: boolean): void {
    this.visible = next;
    if (this.panelEl) this.panelEl.style.display = next ? 'flex' : 'none';
    this.toggleBtn?.classList.toggle('active', next);
    if (next) this.render();
  }

  isVisible(): boolean {
    return this.visible;
  }

  update(stats: EconomyStats, tierCounts: Record<number, number>): void {
    this.lastStats = stats;
    this.lastTiers = tierCounts;
    if (this.toggleBtn) {
      const warnCount = stats.bottlenecks.length;
      this.toggleBtn.textContent = warnCount > 0 ? `📊 Bilanz (${warnCount} ⚠)` : '📊 Bilanz';
    }
    if (this.visible) this.render();
  }

  showInspector(info: BuildingInspectorInfo | null): void {
    if (!this.inspectorEl) return;
    if (!info) {
      this.inspectorEl.style.display = 'none';
      return;
    }
    this.inspectorEl.style.display = 'flex';
    this.inspectorEl.replaceChildren();

    const header = document.createElement('div');
    header.className = 'ship-row';
    const title = document.createElement('strong');
    title.textContent = info.name;
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '✕';
    close.onclick = () => this.callbacks?.onCloseInspector();
    header.append(title, close);

    const meta = document.createElement('div');
    meta.className = 'diplo-meta';
    const parts: string[] = [`Pos (${info.x}, ${info.y})`, `Stufe ${info.level}`];
    if (info.maxHp > 0) parts.push(`TP: ${info.hp}/${info.maxHp}`);
    if (info.inhabitants > 0) parts.push(`Einwohner: ${info.inhabitants}`, `Zufriedenheit: ${info.happiness}%`);
    if (info.producing) parts.push(`Produziert (${Math.round(info.progressRatio * 100)}%)`);
    if (info.onFire) parts.push('🔥 BRENNT!');
    if (info.plagued) parts.push('☣ PEST!');
    meta.textContent = parts.join(' · ');

    const stor = document.createElement('div');
    stor.className = 'diplo-meta';
    const entries = Object.entries(info.storage)
      .filter(([, amt]) => amt > 0)
      .map(([k, amt]) => `${getGermanResourceName(Number(k), this.lastGameData ?? undefined)}: ${amt}`);
    stor.textContent = entries.length > 0 ? `Lager: ${entries.join(', ')}` : 'Lager: leer';

    this.inspectorEl.append(header, meta, stor);

    if (info.ownerId === FACTIONS.PLAYER && info.maxHp > 0 && info.hp < info.maxHp && !info.onFire) {
      const repairBtn = document.createElement('button');
      repairBtn.type = 'button';
      const cost = Math.max(10, Math.ceil((info.maxHp - info.hp) * 0.25));
      repairBtn.textContent = `🔧 Reparieren (-${cost} G)`;
      repairBtn.style.cssText =
        'margin-top:4px;background:#1b263b;border:1px solid rgba(244,211,94,0.45);border-radius:4px;padding:4px 7px;font-size:11px;color:#f4d35e;';
      repairBtn.onclick = () => this.callbacks?.onRepairBuilding?.(info.id);
      this.inspectorEl.appendChild(repairBtn);
    }

    if (info.ownerId === FACTIONS.PLAYER && info.buildingId === BUILDINGS.BARRACKS) {
      const recruitBtn = document.createElement('button');
      recruitBtn.type = 'button';
      recruitBtn.id = 'btn-recruit-soldier';
      recruitBtn.textContent = '⚔ Schwertkämpfer (300 G · 1 Schwert)';
      recruitBtn.style.cssText =
        'margin-top:4px;background:#2c4b6e;border:1px solid #f4d35e;border-radius:4px;padding:5px 7px;font-size:11px;color:#f4d35e;font-weight:600;';
      recruitBtn.onclick = () => this.callbacks?.onRecruitSoldier?.(info.id);
      this.inspectorEl.appendChild(recruitBtn);
    }
  }

  private render(): void {
    const s = this.lastStats;
    if (!s) return;

    if (this.balanceEl) {
      this.balanceEl.replaceChildren();
      const sign = s.netBalancePerMin >= 0 ? '+' : '';
      const cls = s.netBalancePerMin >= 0 ? 'bal-pos' : 'bal-neg';
      this.balanceEl.innerHTML =
        `<div>Steuern/Min: <strong>+${s.incomePerMin} G</strong></div>` +
        `<div>Unterhalt/Min: <strong>-${s.upkeepPerMin} G</strong></div>` +
        `<div>Netto-Bilanz: <strong class="${cls}">${sign}${s.netBalancePerMin} G/Min</strong></div>` +
        `<div class="diplo-meta">Betriebe aktiv: ${s.activeProducers} · Gebäude: ${s.buildingCount}</div>`;
    }

    if (this.tiersEl) {
      const m = this.lastTiers[TIER.SAILORS] ?? 0;
      const p = this.lastTiers[TIER.PIONEERS] ?? 0;
      const se = this.lastTiers[TIER.SETTLERS] ?? 0;
      const c = this.lastTiers[TIER.CITIZENS] ?? 0;
      const me = this.lastTiers[TIER.MERCHANTS] ?? 0;
      const ar = this.lastTiers[TIER.ARISTOCRATS] ?? 0;
      this.tiersEl.textContent = `Matr: ${m} · Pion: ${p} · Sied: ${se} · Bürg: ${c} · Kaufl: ${me} · Arist: ${ar}`;
    }

    if (this.bottlenecksEl) {
      this.bottlenecksEl.replaceChildren();
      if (s.bottlenecks.length === 0) {
        const ok = document.createElement('div');
        ok.className = 'diplo-meta';
        ok.textContent = 'Keine Produktionsengpässe.';
        this.bottlenecksEl.appendChild(ok);
      } else {
        for (const w of s.bottlenecks) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'bottleneck-btn';
          const resName = w.missingResId
            ? ` (${getGermanResourceName(w.missingResId, this.lastGameData ?? undefined)})`
            : '';
          btn.textContent = `⚠ ${w.label}: ${REASON_TEXT[w.reason] ?? w.reason}${resName}`;
          btn.onclick = () => this.callbacks?.onFocusLocation(w.x, w.y);
          this.bottlenecksEl.appendChild(btn);
        }
      }
    }
  }
}
