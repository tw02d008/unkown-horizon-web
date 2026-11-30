import { BUILDINGS, FACTIONS, RES, TIER } from '../shared/constants';
import { getGermanResourceName } from '../shared/deNames';
import { getTierNameDe, PRODUCTION_CHAINS, TIER_UNLOCK_HINTS_DE } from '../shared/progression';
import type { BuildingInspectorInfo, EconomyStats, GameData } from '../shared/types';

export interface StatsPanelCallbacks {
  onFocusLocation: (x: number, y: number) => void;
  onCloseInspector: () => void;
  onRepairBuilding?: (buildingInstanceId: number) => void;
  onRecruitSoldier?: (barracksId: number) => void;
  onTogglePauseBuilding?: (buildingInstanceId: number) => void;
  onSetTaxRate?: (taxRate: number) => void;
  onSetUpgradeLock?: (locked: boolean) => void;
}

const DIFFICULTY_LABELS: Record<string, string> = {
  relaxed: 'Entspannt',
  normal: 'Normal',
  hard: 'Anspruchsvoll',
};

const TAX_STEPS: ReadonlyArray<{ rate: number; label: string; happyHint: string }> = [
  { rate: 0.5, label: '50%', happyHint: '+2 %/s Zufriedenheit (sehr niedrig)' },
  { rate: 0.75, label: '75%', happyHint: '+1 %/s Zufriedenheit (mild)' },
  { rate: 1.0, label: '100%', happyHint: '±0 %/s Zufriedenheit (Standard)' },
  { rate: 1.25, label: '125%', happyHint: '-1 %/s Zufriedenheit (hoch)' },
  { rate: 1.5, label: '150%', happyHint: '-2 %/s Zufriedenheit (sehr hoch)' },
];

type StatsTabId = 'overview' | 'flows' | 'chains';

const REASON_TEXT: Record<string, string> = {
  NO_ROAD: 'Keine Straße',
  MISSING_INPUT: 'Fehlt Rohstoff',
  STORAGE_FULL: 'Lager voll',
};

function fmtRate(v: number): string {
  return v.toFixed(1).replace('.', ',');
}

export class StatsPanel {
  private readonly panelEl = document.getElementById('stats-panel');
  private readonly tabsEl = document.getElementById('stats-tabs');
  private readonly overviewEl = document.getElementById('stats-view-overview');
  private readonly flowsEl = document.getElementById('stats-view-flows');
  private readonly chainsEl = document.getElementById('stats-view-chains');
  private readonly balanceEl = document.getElementById('stats-balance');
  private readonly populationEl = document.getElementById('stats-population');
  private readonly tiersEl = document.getElementById('stats-tiers');
  private readonly bottlenecksEl = document.getElementById('stats-bottlenecks');
  private readonly toggleBtn = document.getElementById('btn-stats') as HTMLButtonElement | null;
  private readonly inspectorEl = document.getElementById('inspector-box');

  private visible = false;
  private activeTab: StatsTabId = 'overview';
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
    if (this.tabsEl) {
      const buttons = this.tabsEl.querySelectorAll<HTMLButtonElement>('button[data-stats-tab]');
      for (const btn of buttons) {
        btn.onclick = () => {
          const next = btn.dataset['statsTab'];
          if (next === 'overview' || next === 'flows' || next === 'chains') {
            this.activeTab = next;
            this.syncTabButtons();
            this.render();
          }
        };
      }
      this.syncTabButtons();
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
      const foodDeficit =
        stats.population &&
        stats.population.foodDemandPerMin > 0 &&
        stats.population.foodProductionPerMin < stats.population.foodDemandPerMin;
      if (warnCount > 0) {
        this.toggleBtn.textContent = `📊 Wirtschaft (${warnCount} ⚠)`;
      } else if (foodDeficit) {
        this.toggleBtn.textContent = '📊 Wirtschaft (🍽 ⚠)';
      } else {
        this.toggleBtn.textContent = '📊 Wirtschaft';
      }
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
    if (info.residentialDetails) {
      parts.push(`Einwohner: ${info.inhabitants}/${info.residentialDetails.maxInhabitants}`);
    } else if (info.inhabitants > 0) {
      parts.push(`Einwohner: ${info.inhabitants}`);
    }
    if (info.underConstruction) {
      parts.push('🏗 IM BAU');
    } else if (info.paused) {
      parts.push('⏸ PAUSIERT');
    } else if (info.producing) {
      parts.push(`Produziert (${Math.round(info.progressRatio * 100)}%)`);
    }
    if (info.onFire) parts.push('🔥 BRENNT!');
    if (info.plagued) parts.push('☣ PEST!');
    meta.textContent = parts.join(' · ');

    this.inspectorEl.append(header, meta);

    if (info.underConstruction) {
      const pct = Math.round((info.constructionProgress ?? 0) * 100);
      const secLeft = info.constructionSecondsLeft ?? 0;
      const wrap = document.createElement('div');
      wrap.className = 'repair-progress-box';
      const label = document.createElement('div');
      label.className = 'diplo-meta';
      label.style.color = '#fbbf24';
      label.textContent = `🏗 Baustelle im Bau… ${pct}% (~${secLeft}s)`;
      const track = document.createElement('div');
      track.className = 'mini-progress-track';
      const fill = document.createElement('div');
      fill.className = 'mini-progress-fill build';
      fill.style.width = `${pct}%`;
      track.appendChild(fill);
      wrap.append(label, track);
      this.inspectorEl.appendChild(wrap);
    }

    if (info.residentialDetails && !info.underConstruction) {
      const rd = info.residentialDetails;
      const trendSign = rd.happinessDeltaPerSec > 0 ? '+' : '';
      const trendCls = rd.happinessDeltaPerSec > 0 ? 'bal-pos' : rd.happinessDeltaPerSec < 0 ? 'bal-neg' : '';

      const happyRow = document.createElement('div');
      happyRow.className = 'econ-kv';
      const hLeft = document.createElement('span');
      hLeft.textContent = 'Zufriedenheit';
      const hRight = document.createElement('strong');
      hRight.className = trendCls;
      hRight.textContent = `${info.happiness}% (${trendSign}${rd.happinessDeltaPerSec}%/s)`;
      happyRow.append(hLeft, hRight);

      const hTrack = document.createElement('div');
      hTrack.className = 'mini-progress-track';
      const hFill = document.createElement('div');
      hFill.className = 'mini-progress-fill';
      hFill.style.width = `${Math.max(0, Math.min(100, info.happiness))}%`;
      hTrack.appendChild(hFill);

      const needsGrid = document.createElement('div');
      needsGrid.className = 'inspector-needs-grid';
      for (const n of rd.needs) {
        const pill = document.createElement('span');
        pill.className = n.satisfied ? 'need-pill ok' : 'need-pill miss';
        pill.textContent = `${n.satisfied ? '✓' : '✗'} ${n.label}`;
        if (n.detail) pill.title = n.detail;
        needsGrid.appendChild(pill);
      }

      const upg = document.createElement('div');
      upg.className = 'diplo-meta';
      upg.style.marginTop = '2px';
      upg.textContent = rd.upgradeHint;

      this.inspectorEl.append(happyRow, hTrack, needsGrid, upg);
    }

    if (info.hubInfo) {
      const hubNote = document.createElement('div');
      hubNote.className = 'diplo-meta';
      hubNote.style.color = '#93c5fd';
      const capSuffix =
        info.hubInfo.storageLimit && Number.isFinite(info.hubInfo.storageLimit)
          ? ` · Limit: ${info.hubInfo.storageLimit}/Ware`
          : '';
      hubNote.textContent = `${info.hubInfo.note}${capSuffix}`;

      const sharedEntries = Object.entries(info.hubInfo.sharedInventory)
        .filter(([, amt]) => amt > 0)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([k, amt]) => `${getGermanResourceName(Number(k), this.lastGameData ?? undefined)}: ${amt}`);
      const stor = document.createElement('div');
      stor.className = 'diplo-meta';
      stor.textContent =
        sharedEntries.length > 0
          ? `Insellager: ${sharedEntries.join(', ')}`
          : 'Insellager: leer';
      this.inspectorEl.append(hubNote, stor);
    } else if (!info.residentialDetails) {
      const stor = document.createElement('div');
      stor.className = 'diplo-meta';
      const entries = Object.entries(info.storage)
        .filter(([, amt]) => amt > 0)
        .map(([k, amt]) => `${getGermanResourceName(Number(k), this.lastGameData ?? undefined)}: ${amt}`);
      stor.textContent = entries.length > 0 ? `Lager: ${entries.join(', ')}` : 'Lager: leer';
      this.inspectorEl.appendChild(stor);
    }

    if (info.ownerId === FACTIONS.PLAYER && info.canPause && !info.underConstruction) {
      const pauseBtn = document.createElement('button');
      pauseBtn.type = 'button';
      pauseBtn.className = 'inspector-action-btn';
      pauseBtn.textContent = info.paused ? '▶ Betrieb fortsetzen' : '⏸ Betrieb pausieren (spart Unterhalt)';
      pauseBtn.style.cssText = info.paused
        ? 'margin-top:4px;background:#14532d;border:1px solid #4ade80;border-radius:4px;padding:4px 7px;font-size:11px;color:#dcfce7;font-weight:600;'
        : 'margin-top:4px;background:#1b263b;border:1px solid rgba(148,163,184,0.45);border-radius:4px;padding:4px 7px;font-size:11px;color:#cbd5e1;';
      pauseBtn.onclick = () => this.callbacks?.onTogglePauseBuilding?.(info.id);
      this.inspectorEl.appendChild(pauseBtn);
    }

    if (info.repairing) {
      const pct = Math.round((info.repairProgress ?? 0) * 100);
      const wrap = document.createElement('div');
      wrap.className = 'repair-progress-box';
      const label = document.createElement('div');
      label.className = 'diplo-meta';
      label.style.color = '#38bdf8';
      label.textContent = `🔧 Reparatur läuft… ${pct}%`;
      const track = document.createElement('div');
      track.className = 'mini-progress-track';
      const fill = document.createElement('div');
      fill.className = 'mini-progress-fill repair';
      fill.style.width = `${pct}%`;
      track.appendChild(fill);
      wrap.append(label, track);
      this.inspectorEl.appendChild(wrap);
    } else if (
      !info.underConstruction &&
      info.ownerId === FACTIONS.PLAYER &&
      info.maxHp > 0 &&
      info.hp < info.maxHp &&
      !info.onFire
    ) {
      const repairBtn = document.createElement('button');
      repairBtn.type = 'button';
      const missing = info.maxHp - info.hp;
      const cost = Math.max(10, Math.ceil(missing * 0.25));
      const estSec = Math.max(4, Math.min(20, Math.round(missing / 20)));
      repairBtn.textContent = `🔧 Reparieren (-${cost} G · ~${estSec}s)`;
      repairBtn.style.cssText =
        'margin-top:4px;background:#1b263b;border:1px solid rgba(244,211,94,0.45);border-radius:4px;padding:4px 7px;font-size:11px;color:#f4d35e;';
      repairBtn.onclick = () => this.callbacks?.onRepairBuilding?.(info.id);
      this.inspectorEl.appendChild(repairBtn);
    }

    if (!info.underConstruction && info.ownerId === FACTIONS.PLAYER && info.buildingId === BUILDINGS.BARRACKS) {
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

  private syncTabButtons(): void {
    if (this.tabsEl) {
      const buttons = this.tabsEl.querySelectorAll<HTMLButtonElement>('button[data-stats-tab]');
      for (const btn of buttons) {
        btn.classList.toggle('active', btn.dataset['statsTab'] === this.activeTab);
      }
    }
    if (this.overviewEl) this.overviewEl.style.display = this.activeTab === 'overview' ? 'flex' : 'none';
    if (this.flowsEl) this.flowsEl.style.display = this.activeTab === 'flows' ? 'flex' : 'none';
    if (this.chainsEl) this.chainsEl.style.display = this.activeTab === 'chains' ? 'flex' : 'none';
  }

  private render(): void {
    const s = this.lastStats;
    if (!s) return;
    this.syncTabButtons();

    if (this.activeTab === 'overview') {
      this.renderOverview(s);
    } else if (this.activeTab === 'flows') {
      this.renderFlows(s);
    } else {
      this.renderChains(s);
    }
  }

  private renderOverview(s: EconomyStats): void {
    if (this.balanceEl) {
      this.balanceEl.replaceChildren();
      const sign = s.netBalancePerMin >= 0 ? '+' : '';
      const cls = s.netBalancePerMin >= 0 ? 'bal-pos' : 'bal-neg';
      const mkRow = (label: string, value: string, valClass = ''): HTMLDivElement => {
        const row = document.createElement('div');
        row.className = 'econ-kv';
        const l = document.createElement('span');
        l.textContent = label;
        const v = document.createElement('strong');
        if (valClass) v.className = valClass;
        v.textContent = value;
        row.append(l, v);
        return row;
      };
      if (s.difficulty) {
        const diffLabel = DIFFICULTY_LABELS[s.difficulty] ?? s.difficulty;
        this.balanceEl.appendChild(mkRow('Schwierigkeit', diffLabel));
      }
      this.balanceEl.append(
        mkRow('Steuern / Min', `+${s.incomePerMin} G`, 'bal-pos'),
        mkRow('Unterhalt / Min', `-${s.upkeepPerMin} G`, s.upkeepPerMin > 0 ? 'bal-neg' : ''),
      );
      if ((s.soldierUpkeepPerMin ?? 0) > 0) {
        this.balanceEl.appendChild(mkRow('↳ davon Truppensold', `-${s.soldierUpkeepPerMin} G`, 'bal-neg'));
      }
      this.balanceEl.appendChild(mkRow('Netto-Bilanz', `${sign}${s.netBalancePerMin} G/Min`, cls));
      const storageTxt =
        s.storageLimit !== undefined && Number.isFinite(s.storageLimit)
          ? `Lagerlimit: ${s.storageLimit} / Ware`
          : 'Lagerlimit: Unbegrenzt';
      const sub = document.createElement('div');
      sub.className = 'diplo-meta';
      sub.textContent = `Betriebe aktiv: ${s.activeProducers} · Gebäude: ${s.buildingCount} · ${storageTxt}`;
      this.balanceEl.appendChild(sub);

      const curTax = s.taxRate ?? 1.0;
      const taxBox = document.createElement('div');
      taxBox.className = 'diplo-card';
      taxBox.style.marginTop = '4px';
      const taxHeader = document.createElement('div');
      taxHeader.className = 'econ-kv';
      const tLbl = document.createElement('span');
      tLbl.textContent = 'Steuersatz';
      const tVal = document.createElement('strong');
      tVal.style.color = '#f4d35e';
      tVal.textContent = `${Math.round(curTax * 100)}%`;
      taxHeader.append(tLbl, tVal);

      const taxRow = document.createElement('div');
      taxRow.className = 'tax-btn-row';
      let activeHint = '±0 %/s Zufriedenheit (Standard)';
      for (const step of TAX_STEPS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'tax-btn';
        const isActive = Math.abs(curTax - step.rate) < 0.05;
        if (isActive) {
          btn.classList.add('active');
          activeHint = step.happyHint;
        }
        btn.textContent = step.label;
        btn.onclick = () => this.callbacks?.onSetTaxRate?.(step.rate);
        taxRow.appendChild(btn);
      }
      const taxHint = document.createElement('div');
      taxHint.className = 'diplo-meta';
      taxHint.textContent = activeHint;
      taxBox.append(taxHeader, taxRow, taxHint);
      this.balanceEl.appendChild(taxBox);

      const locked = Boolean(s.upgradesLocked);
      const lockBtn = document.createElement('button');
      lockBtn.type = 'button';
      lockBtn.className = locked ? 'upgrade-lock-btn locked' : 'upgrade-lock-btn';
      lockBtn.textContent = locked
        ? '🔒 Aufstiege gesperrt (Klick: erlauben)'
        : '🔓 Aufstiege erlaubt (Klick: sperren)';
      lockBtn.title = 'Verhindert automatische Haus-Aufstiege, um Baumaterial & Versorgung zu schonen.';
      lockBtn.onclick = () => this.callbacks?.onSetUpgradeLock?.(!locked);
      this.balanceEl.appendChild(lockBtn);
    }

    if (this.populationEl && s.population) {
      const pop = s.population;
      this.populationEl.replaceChildren();

      const capRatio = pop.maxInhabitants > 0 ? Math.min(1, pop.totalInhabitants / pop.maxInhabitants) : 0;
      const capLine = document.createElement('div');
      capLine.className = 'econ-kv';
      const capLabel = document.createElement('span');
      capLabel.textContent = `Bewohner (${pop.houseCount} Häuser)`;
      const capVal = document.createElement('strong');
      capVal.textContent = `${pop.totalInhabitants} / ${pop.maxInhabitants}`;
      capLine.append(capLabel, capVal);

      const capTrack = document.createElement('div');
      capTrack.className = 'mini-progress-track';
      const capFill = document.createElement('div');
      capFill.className = 'mini-progress-fill';
      capFill.style.width = `${Math.round(capRatio * 100)}%`;
      capTrack.appendChild(capFill);

      const popAdvice = document.createElement('div');
      popAdvice.className = 'diplo-meta';
      if (pop.houseCount === 0) {
        popAdvice.textContent = 'Noch keine Wohnhäuser — baue Häuser nahe Kontor/Marktplatz für Steuern & Stufenaufstieg.';
      } else if (pop.totalInhabitants >= pop.maxInhabitants) {
        popAdvice.textContent = `Wohnraum voll (${pop.avgHappiness}% Zufriedenheit) — baue mehr Wohnhäuser oder steige auf.`;
      } else {
        popAdvice.textContent = `Wachstum aktiv: ${pop.maxInhabitants - pop.totalInhabitants} freie Plätze · Ø Zufriedenheit ${pop.avgHappiness}%.`;
      }

      const foodNet = Math.round((pop.foodProductionPerMin - pop.foodDemandPerMin) * 10) / 10;
      const foodCard = document.createElement('div');
      foodCard.className = foodNet < 0 ? 'econ-callout warn' : 'econ-callout ok';
      const foodTitle = document.createElement('div');
      foodTitle.className = 'econ-kv';
      const fLeft = document.createElement('strong');
      fLeft.textContent = '🍽 Nahrung (Essen)';
      const fRight = document.createElement('strong');
      fRight.className = foodNet >= 0 ? 'bal-pos' : 'bal-neg';
      fRight.textContent = `${foodNet >= 0 ? '+' : ''}${fmtRate(foodNet)}/Min`;
      foodTitle.append(fLeft, fRight);

      const foodSub = document.createElement('div');
      foodSub.className = 'diplo-meta';
      foodSub.textContent =
        `Produktion: ${fmtRate(pop.foodProductionPerMin)}/Min · Bedarf: ${fmtRate(pop.foodDemandPerMin)}/Min ` +
        `(${pop.housesWithFood}/${pop.houseCount} Häuser versorgt)`;
      foodCard.append(foodTitle, foodSub);

      const nextTier = pop.unlockedTier + 1;
      const tierCard = document.createElement('div');
      tierCard.className = 'diplo-card';
      const tierHead = document.createElement('div');
      tierHead.className = 'econ-kv';
      const tL = document.createElement('span');
      tL.textContent = 'Freigeschaltete Stufe';
      const tV = document.createElement('strong');
      tV.style.color = '#f4d35e';
      tV.textContent = `${getTierNameDe(pop.unlockedTier)} (${pop.unlockedTier})`;
      tierHead.append(tL, tV);
      tierCard.appendChild(tierHead);
      if (nextTier <= TIER.ARISTOCRATS) {
        const hint = document.createElement('div');
        hint.className = 'diplo-meta';
        hint.textContent = TIER_UNLOCK_HINTS_DE[nextTier] ?? '';
        tierCard.appendChild(hint);
      }

      this.populationEl.append(capLine, capTrack, popAdvice, foodCard, tierCard);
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

  private renderFlows(s: EconomyStats): void {
    if (!this.flowsEl) return;
    this.flowsEl.replaceChildren();

    const flows = s.resourceFlows ?? [];
    if (s.population) {
      const p = s.population;
      const foodNet = Math.round((p.foodProductionPerMin - p.foodDemandPerMin) * 10) / 10;
      const banner = document.createElement('div');
      banner.className = foodNet < 0 ? 'econ-callout warn' : 'econ-callout ok';
      const title = document.createElement('strong');
      title.textContent =
        foodNet < 0
          ? `⚠ Nahrungs-Defizit: ${fmtRate(foodNet)}/Min`
          : `✓ Nahrung gedeckt: +${fmtRate(foodNet)}/Min`;
      const desc = document.createElement('div');
      desc.className = 'diplo-meta';
      desc.textContent = `Bewohner-Bedarf: ${fmtRate(p.foodDemandPerMin)}/Min (${p.houseCount} Häuser × 1,0) · Erzeugung: ${fmtRate(p.foodProductionPerMin)}/Min`;
      banner.append(title, desc);
      this.flowsEl.appendChild(banner);
    }

    const table = document.createElement('div');
    table.className = 'econ-table';

    const head = document.createElement('div');
    head.className = 'econ-table-row econ-table-head';
    for (const label of ['Ware', 'Lager', 'Prod/m', 'Bed./m', 'Bilanz']) {
      const cell = document.createElement('span');
      cell.textContent = label;
      head.appendChild(cell);
    }
    table.appendChild(head);

    if (flows.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'diplo-meta';
      empty.textContent = 'Noch keine Warenflüsse aktiv. Baue Kontor, Wohnhäuser und Betriebe.';
      this.flowsEl.append(table, empty);
      return;
    }

    for (const f of flows) {
      const row = document.createElement('div');
      row.className = 'econ-table-row';
      const nameCell = document.createElement('span');
      nameCell.className = 'econ-res-name';
      nameCell.textContent = getGermanResourceName(f.resId, this.lastGameData ?? undefined);
      if (f.producerCount > 0) {
        nameCell.title = `${f.activeProducerCount}/${f.producerCount} Betriebe aktiv · Bewohner-Bedarf: ${fmtRate(f.residentDemandPerMin)}/m · Betriebe-Bedarf: ${fmtRate(f.industryDemandPerMin)}/m`;
      } else {
        nameCell.title = `Bewohner-Bedarf: ${fmtRate(f.residentDemandPerMin)}/m · Betriebe-Bedarf: ${fmtRate(f.industryDemandPerMin)}/m`;
      }

      const stockCell = document.createElement('span');
      stockCell.textContent = String(f.stock);

      const prodCell = document.createElement('span');
      prodCell.textContent = f.productionPerMin > 0 ? `+${fmtRate(f.productionPerMin)}` : '0,0';

      const demCell = document.createElement('span');
      demCell.textContent = f.totalDemandPerMin > 0 ? `-${fmtRate(f.totalDemandPerMin)}` : '0,0';
      if (f.residentDemandPerMin > 0 && f.industryDemandPerMin > 0) {
        demCell.title = `Bewohner: ${fmtRate(f.residentDemandPerMin)}/m + Betriebe: ${fmtRate(f.industryDemandPerMin)}/m`;
      } else if (f.residentDemandPerMin > 0) {
        demCell.title = `Bewohner-Bedarf: ${fmtRate(f.residentDemandPerMin)}/m`;
      } else if (f.industryDemandPerMin > 0) {
        demCell.title = `Betriebe-Bedarf: ${fmtRate(f.industryDemandPerMin)}/m`;
      }

      const netCell = document.createElement('strong');
      netCell.className = f.netPerMin > 0 ? 'bal-pos' : f.netPerMin < 0 ? 'bal-neg' : '';
      netCell.textContent = `${f.netPerMin > 0 ? '+' : ''}${fmtRate(f.netPerMin)}`;

      row.append(nameCell, stockCell, prodCell, demCell, netCell);
      table.appendChild(row);
    }

    const legend = document.createElement('div');
    legend.className = 'diplo-meta';
    legend.textContent = 'Raten pro Minute bei 1× Spieltempo. Bedarf = Bewohner + weiterverarbeitende Betriebe.';
    this.flowsEl.append(table, legend);
  }

  private renderChains(s: EconomyStats): void {
    if (!this.chainsEl) return;
    this.chainsEl.replaceChildren();

    const counts = s.buildingCounts ?? {};
    const unlockedTier = s.population?.unlockedTier ?? TIER.SAILORS;
    const flowsByRes = new Map((s.resourceFlows ?? []).map((f) => [f.resId, f]));

    const groupedTiers = [TIER.SAILORS, TIER.PIONEERS, TIER.SETTLERS, TIER.CITIZENS];
    for (const tier of groupedTiers) {
      const chains = PRODUCTION_CHAINS.filter((c) => c.tier === tier);
      if (chains.length === 0) continue;

      const isLocked = tier > unlockedTier;
      const heading = document.createElement('div');
      heading.className = 'chain-tier-heading';
      heading.textContent = isLocked
        ? `🔒 Stufe ${tier}: ${getTierNameDe(tier)}`
        : `Stufe ${tier}: ${getTierNameDe(tier)}`;
      this.chainsEl.appendChild(heading);

      for (const chain of chains) {
        const card = document.createElement('div');
        card.className = isLocked ? 'chain-card locked' : 'chain-card';

        const top = document.createElement('div');
        top.className = 'econ-kv';
        const outTitle = document.createElement('strong');
        outTitle.textContent = chain.outputLabel;
        const flow = flowsByRes.get(chain.outputResId);
        const rateBadge = document.createElement('span');
        rateBadge.className = 'diplo-meta';
        if (flow && (flow.productionPerMin > 0 || flow.totalDemandPerMin > 0)) {
          rateBadge.textContent = `Lager: ${flow.stock} · ${flow.netPerMin >= 0 ? '+' : ''}${fmtRate(flow.netPerMin)}/m`;
          rateBadge.classList.add(flow.netPerMin < 0 ? 'bal-neg' : 'bal-pos');
        } else {
          rateBadge.textContent = chain.outputResId === RES.FOOD ? 'Nahrung' : 'Warenkette';
        }
        top.append(outTitle, rateBadge);

        const stepsRow = document.createElement('div');
        stepsRow.className = 'chain-steps';
        for (let i = 0; i < chain.steps.length; i++) {
          const st = chain.steps[i]!;
          if (i > 0) {
            const arrow = document.createElement('span');
            arrow.className = 'chain-arrow';
            arrow.textContent = '→';
            stepsRow.appendChild(arrow);
          }
          const chip = document.createElement('span');
          const built = st.buildingId !== undefined ? counts[st.buildingId] ?? 0 : -1;
          chip.className = built > 0 ? 'chain-step built' : 'chain-step';
          chip.textContent = built >= 0 ? `${st.label} (${built})` : st.label;
          stepsRow.appendChild(chip);
        }

        card.append(top, stepsRow);
        if (chain.note) {
          const note = document.createElement('div');
          note.className = 'diplo-meta';
          note.textContent = chain.note;
          card.appendChild(note);
        }
        this.chainsEl.appendChild(card);
      }
    }
  }
}
