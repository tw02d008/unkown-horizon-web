import { TICK_RATE } from '../shared/constants';
import { getGermanDifficultyLabel, getGermanResourceName } from '../shared/deNames';
import { PanelRenderGuard } from './domStability';
import type {
  GameData,
  ScenarioIndexEntry,
  ScenarioProgressView,
  SideQuestView,
  VictoryGoalProgress,
  VictoryInfo,
} from '../shared/types';

export interface ScenarioPanelCallbacks {
  onSelectScenario: (scenarioId: string) => void;
  onAcceptQuest?: (questId: number) => void;
  onDeclineQuest?: (questId: number) => void;
  onDeliverQuest?: (questId: number) => void;
  onShowVictoryScreen?: () => void;
}

function formatTicksMinSec(ticks: number): string {
  const sec = Math.max(0, Math.ceil(ticks / TICK_RATE));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

export class ScenarioPanel {
  private readonly panelEl = document.getElementById('scenario-panel');
  private readonly selectEl = document.getElementById('scenario-select') as HTMLSelectElement | null;
  private readonly statusEl = document.getElementById('scenario-status');
  private readonly taskEl = document.getElementById('scenario-task');
  private readonly logEl = document.getElementById('scenario-log');
  private readonly questsEl = document.getElementById('quest-list');
  private readonly questsSummaryEl = document.getElementById('quest-summary');
  private readonly goalsEl = document.getElementById('victory-goals-list');
  private readonly toggleBtn = document.getElementById('btn-scenario') as HTMLButtonElement | null;
  private readonly renderGuard = new PanelRenderGuard(this.panelEl);
  private visible = false;
  private callbacks: ScenarioPanelCallbacks | null = null;
  private gameData: GameData | null = null;
  private lastProgress: ScenarioProgressView | null = null;
  private lastQuests: SideQuestView[] = [];
  private lastCompletedQuests = 0;
  private lastVictoryState: VictoryInfo | null = null;
  private lastVictoryGoals: VictoryGoalProgress[] = [];
  private lastQuestsSig = '';
  private lastGoalsSig = '';
  private lastLogSig = '';

  bind(entries: readonly ScenarioIndexEntry[], callbacks: ScenarioPanelCallbacks, gameData?: GameData): void {
    this.callbacks = callbacks;
    this.gameData = gameData ?? null;
    if (this.selectEl) {
      this.selectEl.replaceChildren();
      const free = document.createElement('option');
      free.value = 'freeplay';
      free.textContent = 'Freies Spiel';
      this.selectEl.appendChild(free);

      for (const sc of entries) {
        const opt = document.createElement('option');
        opt.value = sc.id;
        opt.textContent = `${sc.name} (${getGermanDifficultyLabel(sc.difficulty)})`;
        this.selectEl.appendChild(opt);
      }

      this.selectEl.onchange = () => {
        if (this.selectEl) callbacks.onSelectScenario(this.selectEl.value);
      };
    }

    if (this.toggleBtn) {
      this.toggleBtn.onclick = () => this.setVisible(!this.visible);
    }
  }

  setVisible(next: boolean): void {
    this.visible = next;
    if (this.panelEl) this.panelEl.style.display = next ? 'flex' : 'none';
    this.toggleBtn?.classList.toggle('active', next);
    if (next) {
      this.render();
    } else {
      this.renderGuard.clearPending();
    }
  }

  isVisible(): boolean {
    return this.visible;
  }

  update(
    progress: ScenarioProgressView,
    quests: readonly SideQuestView[] = [],
    completedQuestsCount = 0,
    victoryState: VictoryInfo | null = null,
    victoryGoals: readonly VictoryGoalProgress[] = [],
  ): void {
    this.lastProgress = progress;
    this.lastQuests = [...quests];
    this.lastCompletedQuests = completedQuestsCount;
    this.lastVictoryState = victoryState;
    this.lastVictoryGoals = [...victoryGoals];

    if (this.selectEl && !this.renderGuard.hasFocusedInput() && this.selectEl.value !== progress.scenarioId) {
      this.selectEl.value = progress.scenarioId;
    }
    if (this.toggleBtn) {
      const hasOffered = this.lastQuests.some((q) => q.status === 'offered');
      const hasReadyDelivery = this.lastQuests.some((q) => q.canDeliver);
      let badge = '';
      if (victoryState?.isVictory || progress.status === 'won') badge = ' 🏆';
      else if ((victoryState && !victoryState.isVictory) || progress.status === 'lost') badge = ' 💀';
      else if (this.lastQuests.length > 0) badge = ` (${this.lastQuests.length})`;
      else if (progress.status === 'active') badge = ' •';
      const nextLabel = `📜 Aufträge${badge}`;
      if (this.toggleBtn.textContent !== nextLabel) {
        this.toggleBtn.textContent = nextLabel;
      }
      this.toggleBtn.classList.toggle('quest-highlight', hasOffered || hasReadyDelivery);
    }
    if (this.visible) {
      this.renderGuard.runOrDefer(() => {
        if (this.visible) this.render();
      });
    }
  }

  private render(): void {
    this.renderQuests();
    this.renderVictoryGoals();

    const p = this.lastProgress;
    if (!p) return;

    if (this.statusEl) {
      const stateBadge =
        p.status === 'won'
          ? '🏆 Szenario gewonnen!'
          : p.status === 'lost'
            ? '💀 Szenario verloren'
            : p.status === 'active'
              ? `Aktiv: ${p.currentHeadline}`
              : 'Freies Spiel';
      if (this.statusEl.textContent !== stateBadge) {
        this.statusEl.textContent = stateBadge;
      }
      if (this.statusEl.dataset['status'] !== p.status) {
        this.statusEl.dataset['status'] = p.status;
      }
    }

    if (this.taskEl && this.taskEl.textContent !== p.currentTask) {
      this.taskEl.textContent = p.currentTask;
    }

    if (this.logEl) {
      const recent = p.logEntries.slice(-5).reverse();
      const logSig = recent.map((item) => `${item.tick}:${item.headline}:${item.task || item.message}`).join('|');
      if (logSig !== this.lastLogSig || this.logEl.childElementCount === 0) {
        this.lastLogSig = logSig;
        this.logEl.replaceChildren();
        if (recent.length === 0) {
          const empty = document.createElement('div');
          empty.className = 'diplo-meta';
          empty.textContent = 'Wähle oben ein Tutorial- oder Kampagnen-Szenario.';
          this.logEl.appendChild(empty);
        } else {
          for (const item of recent) {
            const row = document.createElement('div');
            row.className = 'diplo-card';
            const h = document.createElement('strong');
            h.textContent = `[T${item.tick}] ${item.headline}`;
            const m = document.createElement('div');
            m.className = 'diplo-meta';
            m.textContent = item.task || item.message;
            row.append(h, m);
            this.logEl.appendChild(row);
          }
        }
      }
    }
  }

  private renderQuests(): void {
    if (this.questsSummaryEl) {
      const summaryText = `Erfüllt: ${this.lastCompletedQuests}`;
      if (this.questsSummaryEl.textContent !== summaryText) {
        this.questsSummaryEl.textContent = summaryText;
      }
    }
    if (!this.questsEl) return;

    const questsSig = this.lastQuests
      .map(
        (q) =>
          `${q.id}:${q.status}:${q.canDeliver ? 1 : 0}:${q.currentAmount}/${q.targetAmount}:${formatTicksMinSec(q.remainingTicks)}`,
      )
      .join('|');
    if (questsSig === this.lastQuestsSig && this.questsEl.childElementCount > 0) {
      return;
    }
    this.lastQuestsSig = questsSig;
    this.questsEl.replaceChildren();

    if (this.lastQuests.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'diplo-meta';
      empty.textContent = 'Noch kein aktiver Auftrag — sobald dein Kontor steht, melden sich Freihändler, KI & Statthalter.';
      this.questsEl.appendChild(empty);
      return;
    }

    for (const q of this.lastQuests) {
      const card = document.createElement('div');
      card.className = `quest-card ${q.status === 'offered' ? 'offered' : 'active'}${q.canDeliver ? ' ready' : ''}`;

      const head = document.createElement('div');
      head.className = 'quest-head';
      const giverIcon = q.giverKind === 'trader' ? '⛵' : q.giverKind === 'ai' ? '⚖' : '🏛';
      const titleWrap = document.createElement('strong');
      titleWrap.textContent = `${giverIcon} ${q.title}`;
      const timer = document.createElement('span');
      timer.className = 'quest-timer';
      timer.textContent = `⏱ ${formatTicksMinSec(q.remainingTicks)}`;
      head.append(titleWrap, timer);

      const meta = document.createElement('div');
      meta.className = 'diplo-meta';
      meta.textContent = `${q.giverName} · ${q.description}`;

      // Progress bar
      const pct = Math.max(0, Math.min(100, Math.round((q.currentAmount / Math.max(1, q.targetAmount)) * 100)));
      const progLine = document.createElement('div');
      progLine.className = 'quest-prog-row';
      const progLabel = document.createElement('span');
      progLabel.textContent = `Fortschritt: ${Math.min(q.currentAmount, q.targetAmount)} / ${q.targetAmount}`;
      const progPct = document.createElement('span');
      progPct.textContent = `${pct}%`;
      progLine.append(progLabel, progPct);

      const track = document.createElement('div');
      track.className = 'mini-progress-track';
      const fill = document.createElement('div');
      fill.className = 'mini-progress-fill';
      fill.style.width = `${pct}%`;
      track.appendChild(fill);

      // Reward chips
      const rewardParts = [`💰 +${q.rewardGold} G`];
      if (q.rewardReputation > 0 && q.giverKind === 'ai') {
        rewardParts.push(`🤝 +${q.rewardReputation} Ruf`);
      }
      if (q.rewardResourceId !== undefined && q.rewardResourceAmount) {
        const rName = this.gameData
          ? getGermanResourceName(q.rewardResourceId, this.gameData)
          : `Ware #${q.rewardResourceId}`;
        rewardParts.push(`📦 +${q.rewardResourceAmount} ${rName}`);
      }
      const rewardLine = document.createElement('div');
      rewardLine.className = 'quest-reward';
      rewardLine.textContent = `Belohnung: ${rewardParts.join(' · ')}`;

      // Action buttons
      const actions = document.createElement('div');
      actions.className = 'quest-actions';
      if (q.status === 'offered') {
        const acceptBtn = document.createElement('button');
        acceptBtn.type = 'button';
        acceptBtn.className = 'quest-btn primary';
        acceptBtn.textContent = '✓ Annehmen';
        acceptBtn.onclick = () => this.callbacks?.onAcceptQuest?.(q.id);
        actions.appendChild(acceptBtn);

        if (q.kind === 'deliver_goods' && q.canDeliver) {
          const deliverNowBtn = document.createElement('button');
          deliverNowBtn.type = 'button';
          deliverNowBtn.className = 'quest-btn success';
          deliverNowBtn.textContent = '📦 Sofort liefern';
          deliverNowBtn.onclick = () => this.callbacks?.onDeliverQuest?.(q.id);
          actions.appendChild(deliverNowBtn);
        }

        const declineBtn = document.createElement('button');
        declineBtn.type = 'button';
        declineBtn.className = 'quest-btn';
        declineBtn.textContent = '✕ Ablehnen';
        declineBtn.onclick = () => this.callbacks?.onDeclineQuest?.(q.id);
        actions.appendChild(declineBtn);
      } else {
        if (q.kind === 'deliver_goods') {
          const deliverBtn = document.createElement('button');
          deliverBtn.type = 'button';
          deliverBtn.className = `quest-btn ${q.canDeliver ? 'success' : ''}`;
          deliverBtn.disabled = !q.canDeliver;
          deliverBtn.textContent = q.canDeliver ? '📦 Waren liefern' : '⏳ Waren sammeln…';
          deliverBtn.onclick = () => this.callbacks?.onDeliverQuest?.(q.id);
          actions.appendChild(deliverBtn);
        } else {
          const autoHint = document.createElement('span');
          autoHint.className = 'diplo-meta';
          autoHint.textContent = 'Aktiv — schließt bei Erfüllung automatisch ab.';
          actions.appendChild(autoHint);
        }
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'quest-btn';
        cancelBtn.textContent = '✕';
        cancelBtn.title = 'Auftrag abbrechen';
        cancelBtn.onclick = () => this.callbacks?.onDeclineQuest?.(q.id);
        actions.appendChild(cancelBtn);
      }

      card.append(head, meta, progLine, track, rewardLine, actions);
      this.questsEl.appendChild(card);
    }
  }

  private renderVictoryGoals(): void {
    if (!this.goalsEl) return;
    const goalsSig =
      (this.lastVictoryState ? `${this.lastVictoryState.isVictory ? 'W' : 'L'}:${this.lastVictoryState.title}` : 'none') +
      '|' +
      this.lastVictoryGoals
        .map((g) => `${g.label}:${g.achieved ? 1 : 0}:${Math.round(g.progress * 100)}:${g.detail}`)
        .join('|');
    if (goalsSig === this.lastGoalsSig && (this.goalsEl.childElementCount > 0 || (this.lastVictoryGoals.length === 0 && !this.lastVictoryState))) {
      return;
    }
    this.lastGoalsSig = goalsSig;
    this.goalsEl.replaceChildren();

    if (this.lastVictoryState) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'quest-btn primary';
      btn.style.width = '100%';
      btn.textContent = this.lastVictoryState.isVictory
        ? `🏆 ${this.lastVictoryState.title} — Bilanz ansehen`
        : `💀 ${this.lastVictoryState.title} — Bilanz ansehen`;
      btn.onclick = () => this.callbacks?.onShowVictoryScreen?.();
      this.goalsEl.appendChild(btn);
    }

    for (const g of this.lastVictoryGoals) {
      const row = document.createElement('div');
      row.className = `victory-goal-row${g.achieved ? ' achieved' : ''}`;
      const head = document.createElement('div');
      head.className = 'quest-prog-row';
      const lbl = document.createElement('strong');
      lbl.textContent = `${g.icon} ${g.label}`;
      const pct = document.createElement('span');
      pct.textContent = g.achieved ? '✓ Erreicht' : `${Math.round(g.progress * 100)}%`;
      head.append(lbl, pct);

      const detail = document.createElement('div');
      detail.className = 'diplo-meta';
      detail.textContent = g.detail;

      const track = document.createElement('div');
      track.className = 'mini-progress-track';
      const fill = document.createElement('div');
      fill.className = 'mini-progress-fill';
      fill.style.width = `${Math.round(g.progress * 100)}%`;
      track.appendChild(fill);

      row.append(head, detail, track);
      this.goalsEl.appendChild(row);
    }
  }
}
