import { TICK_RATE } from '../shared/constants';
import type { DiplomaticEvent } from '../shared/types';
import { PanelRenderGuard } from './domStability';

export interface EventLogPanelCallbacks {
  onFocusLocation: (x: number, y: number) => void;
}

function formatSimTime(tick: number): string {
  const totalSec = Math.floor(tick / TICK_RATE);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

/**
 * Dedicated in-game chronicle / event log panel showing disasters (fires, plagues, ruins),
 * tier unlocks, repairs, combat, and diplomacy events with click-to-focus camera navigation.
 */
export class EventLogPanel {
  private readonly panelEl = document.getElementById('eventlog-panel');
  private readonly listEl = document.getElementById('eventlog-list');
  private readonly toggleBtn = document.getElementById('btn-eventlog') as HTMLButtonElement | null;
  private readonly renderGuard = new PanelRenderGuard(this.panelEl);
  private visible = false;
  private events: DiplomaticEvent[] = [];
  private seenCount = 0;
  private lastSignature = '';
  private unreadDanger = false;
  private callbacks: EventLogPanelCallbacks | null = null;

  bind(callbacks: EventLogPanelCallbacks): void {
    this.callbacks = callbacks;
  }

  setVisible(next: boolean): void {
    this.visible = next;
    if (this.panelEl) this.panelEl.style.display = next ? 'flex' : 'none';
    this.toggleBtn?.classList.toggle('active', next);
    if (next) {
      this.seenCount = this.events.length;
      this.unreadDanger = false;
      this.syncToggleBadge();
      this.render();
    } else {
      this.renderGuard.clearPending();
    }
  }

  isVisible(): boolean {
    return this.visible;
  }

  reset(): void {
    this.events = [];
    this.seenCount = 0;
    this.lastSignature = '';
    this.unreadDanger = false;
    this.syncToggleBadge();
    if (this.visible) this.render();
  }

  /**
   * Updates the chronicle with the latest event list and returns any newly arrived
   * danger events (fires, plagues, ruins) so the HUD can surface an immediate toast.
   */
  update(events: readonly DiplomaticEvent[]): DiplomaticEvent[] {
    const prevLen = this.events.length;
    const prevLast = this.events[prevLen - 1];
    const nextLast = events[events.length - 1];
    const sig = `${events.length}:${nextLast?.tick ?? -1}:${nextLast?.text ?? ''}`;
    if (sig === this.lastSignature) return [];
    this.lastSignature = sig;

    const newlyAdded: DiplomaticEvent[] = [];
    if (events.length > prevLen) {
      for (let i = prevLen; i < events.length; i++) {
        const ev = events[i];
        if (ev) newlyAdded.push(ev);
      }
    } else if (nextLast && (!prevLast || nextLast.tick !== prevLast.tick || nextLast.text !== prevLast.text)) {
      newlyAdded.push(nextLast);
    }

    this.events = [...events];
    if (this.visible) {
      this.seenCount = this.events.length;
      this.unreadDanger = false;
      this.renderGuard.runOrDefer(() => {
        if (this.visible) this.render();
      });
    } else {
      if (this.seenCount > this.events.length) {
        this.seenCount = Math.max(0, this.events.length - newlyAdded.length);
      }
      if (newlyAdded.some((e) => e.kind === 'danger')) {
        this.unreadDanger = true;
      }
    }
    this.syncToggleBadge();
    return newlyAdded.filter((e) => e.kind === 'danger');
  }

  private syncToggleBadge(): void {
    if (!this.toggleBtn) return;
    const unread = Math.max(0, this.events.length - this.seenCount);
    this.toggleBtn.textContent = unread > 0 ? `📰 Chronik (${unread})` : '📰 Chronik';
    this.toggleBtn.classList.toggle('event-alert', this.unreadDanger && unread > 0);
  }

  private render(): void {
    if (!this.listEl) return;
    this.listEl.replaceChildren();

    if (this.events.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'diplo-meta';
      empty.textContent = 'Noch keine Ereignisse aufgezeichnet. Brände, Pest, Stufenaufstiege, Reparaturen und Diplomatie erscheinen hier.';
      this.listEl.appendChild(empty);
      return;
    }

    for (let i = this.events.length - 1; i >= 0; i--) {
      const ev = this.events[i];
      if (!ev) continue;
      const kind = ev.kind ?? (ev.text.includes('🔥') || ev.text.includes('☣') || ev.text.includes('🏚') ? 'danger' : ev.text.includes('🎉') || ev.text.includes('✅') || ev.text.includes('🚒') ? 'success' : 'info');

      const row = document.createElement('div');
      row.className = `event-entry kind-${kind}`;

      const body = document.createElement('div');
      body.className = 'event-entry-body';

      const time = document.createElement('span');
      time.className = 'event-time';
      time.textContent = formatSimTime(ev.tick);

      const text = document.createElement('span');
      text.textContent = ev.text;

      body.append(time, text);
      row.appendChild(body);

      if (ev.x !== undefined && ev.y !== undefined) {
        const jump = document.createElement('button');
        jump.type = 'button';
        jump.className = 'event-jump-btn';
        jump.title = `Kamera zu (${ev.x}, ${ev.y})`;
        jump.textContent = '⌖';
        const gx = ev.x;
        const gy = ev.y;
        jump.onclick = () => this.callbacks?.onFocusLocation(gx, gy);
        row.appendChild(jump);
      }

      this.listEl.appendChild(row);
    }
  }
}
