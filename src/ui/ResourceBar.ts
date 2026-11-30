import { RES, TIER } from '../shared/constants';
import type { ActiveFireInfo, BuildRejectionReason } from '../shared/types';

const REASON_LABELS: Record<BuildRejectionReason, string> = {
  NO_ISLAND: 'Muss auf einer Insel gebaut werden.',
  UNFIT_TILE: 'Untergrund für dieses Gebäude nicht geeignet.',
  NO_COAST: 'Muss an der Küste (Küste + Bauland) errichtet werden.',
  NO_DEPOSIT: 'Muss exakt auf einem passenden Lehm-, Stein- oder Bergvorkommen stehen.',
  NO_SETTLEMENT: 'Nur innerhalb des eigenen Siedlungsbereichs baubar.',
  ISLAND_ALREADY_SETTLED: 'Diese Insel hat bereits ein Kontor.',
  ONLY_NEAR_SHIP: 'Neues Kontor erfordert ein Schiff in Küstennähe (<= 8 Felder).',
  NO_BOAT_BUILDER: 'Kein Bootsbauer in dieser Siedlung vorhanden.',
  BLOCKED: 'Bauplatz ist durch ein anderes Objekt blockiert.',
  INSUFFICIENT_RESOURCES: 'Nicht genügend Ressourcen vorhanden.',
  TIER_LOCKED: 'Gebäude noch gesperrt — erreiche eine höhere Bevölkerungsstufe zum Freischalten.',
  INFERTILE_ISLAND: 'Diese Insel ist für diese Feldfrucht nicht fruchtbar — kolonisere eine passende Insel!',
  UNKNOWN_BUILDING: 'Unbekannter Gebäudetyp.',
  NOT_TEARABLE: 'Dieses Objekt kann nicht abgerissen werden.',
};

export class ResourceBar {
  private readonly goldEl = document.getElementById('res-gold');
  private readonly boardsEl = document.getElementById('res-boards');
  private readonly bricksEl = document.getElementById('res-bricks');
  private readonly toolsEl = document.getElementById('res-tools');
  private readonly cannonsEl = document.getElementById('res-cannons');
  private readonly foodEl = document.getElementById('res-food');
  private readonly popEl = document.getElementById('res-pop');
  private readonly storageEl = document.getElementById('res-storage');
  private readonly storagePillEl = document.getElementById('res-storage-pill');
  private readonly fireEl = document.getElementById('res-fire');
  private readonly plagueEl = document.getElementById('res-plague');
  private readonly toastEl = document.getElementById('build-toast');
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private firstFire: ActiveFireInfo | null = null;
  private firstPlague: ActiveFireInfo | null = null;

  bindFireFocus(onFocus: (x: number, y: number) => void): void {
    if (this.fireEl) {
      this.fireEl.onclick = () => {
        if (this.firstFire) onFocus(this.firstFire.x, this.firstFire.y);
      };
    }
  }

  bindPlagueFocus(onFocus: (x: number, y: number) => void): void {
    if (this.plagueEl) {
      this.plagueEl.onclick = () => {
        if (this.firstPlague) onFocus(this.firstPlague.x, this.firstPlague.y);
      };
    }
  }

  update(
    resources: Record<number, number>,
    inhabitants: number,
    tierCounts: Record<number, number> = {},
    activeFires: readonly ActiveFireInfo[] = [],
    activePlagues: readonly ActiveFireInfo[] = [],
    storageLimit?: number,
  ): void {
    if (this.goldEl) this.goldEl.textContent = String(resources[RES.GOLD] ?? 0);
    if (this.boardsEl) this.boardsEl.textContent = String(resources[RES.BOARDS] ?? 0);
    if (this.bricksEl) this.bricksEl.textContent = String(resources[RES.BRICKS] ?? 0);
    if (this.toolsEl) this.toolsEl.textContent = String(resources[RES.TOOLS] ?? 0);
    if (this.cannonsEl) this.cannonsEl.textContent = String(resources[RES.CANNON] ?? 0);
    if (this.foodEl) this.foodEl.textContent = String(resources[RES.FOOD] ?? 0);
    if (this.storageEl && this.storagePillEl) {
      if (storageLimit !== undefined && Number.isFinite(storageLimit)) {
        this.storageEl.textContent = String(storageLimit);
        this.storagePillEl.style.display = 'inline-block';
      } else {
        this.storagePillEl.style.display = 'none';
      }
    }
    if (this.popEl) {
      const p = tierCounts[TIER.PIONEERS] ?? 0;
      const s = tierCounts[TIER.SETTLERS] ?? 0;
      const c = tierCounts[TIER.CITIZENS] ?? 0;
      const m = tierCounts[TIER.MERCHANTS] ?? 0;
      const ar = tierCounts[TIER.ARISTOCRATS] ?? 0;
      const parts: string[] = [];
      if (p > 0) parts.push(`${p} Pion`);
      if (s > 0) parts.push(`${s} Sied`);
      if (c > 0) parts.push(`${c} Bürg`);
      if (m > 0) parts.push(`${m} Kaufl`);
      if (ar > 0) parts.push(`${ar} Arist`);
      this.popEl.textContent = parts.length > 0 ? `${inhabitants} (${parts.join('·')})` : String(inhabitants);
    }
    this.firstFire = activeFires[0] ?? null;
    if (this.fireEl) {
      if (activeFires.length > 0) {
        this.fireEl.textContent = `🔥 ${activeFires.length}`;
        this.fireEl.style.display = 'inline-block';
      } else {
        this.fireEl.style.display = 'none';
      }
    }
    this.firstPlague = activePlagues[0] ?? null;
    if (this.plagueEl) {
      if (activePlagues.length > 0) {
        this.plagueEl.textContent = `☣ ${activePlagues.length}`;
        this.plagueEl.style.display = 'inline-block';
      } else {
        this.plagueEl.style.display = 'none';
      }
    }
  }

  showRejection(reason: BuildRejectionReason): void {
    this.showMessage(REASON_LABELS[reason], true);
  }

  showMessage(text: string, isError = false): void {
    if (!this.toastEl) return;
    this.toastEl.textContent = text;
    this.toastEl.dataset['kind'] = isError ? 'error' : 'info';
    this.toastEl.style.opacity = '1';
    if (this.toastTimer !== null) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      if (this.toastEl) this.toastEl.style.opacity = '0';
    }, 3200);
  }
}
