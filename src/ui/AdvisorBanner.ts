export type AdvisorRole = 'governor' | 'admiral' | 'diplomat' | 'firechief' | 'treasurer';

export interface AdvisorMessage {
  readonly role: AdvisorRole;
  readonly title: string;
  readonly text: string;
  readonly severity?: 'info' | 'good' | 'warn' | 'danger';
  readonly x?: number;
  readonly y?: number;
}

const ROLE_META: Record<AdvisorRole, { icon: string; name: string }> = {
  governor: { icon: '🏛', name: 'Statthalter' },
  admiral: { icon: '⚔', name: 'Admiral' },
  diplomat: { icon: '⚖', name: 'Diplomat' },
  firechief: { icon: '🔥', name: 'Brandmeister' },
  treasurer: { icon: '📦', name: 'Schatzmeister' },
};

/**
 * Non-intrusive advisor banner showing milestone alerts, conquest announcements,
 * disaster warnings, and diplomatic news with optional jump-to-location button.
 */
export class AdvisorBanner {
  private readonly root = document.getElementById('advisor-banner');
  private readonly queue: AdvisorMessage[] = [];
  private current: AdvisorMessage | null = null;
  private hideTimer: number | null = null;
  private onJumpCb: ((x: number, y: number) => void) | null = null;

  bind(onJump: (x: number, y: number) => void): void {
    this.onJumpCb = onJump;
  }

  push(msg: AdvisorMessage): void {
    if (!this.root) return;
    // Deduplicate identical consecutive alerts
    if (this.current && this.current.title === msg.title && this.current.text === msg.text) {
      return;
    }
    const lastQueued = this.queue[this.queue.length - 1];
    if (lastQueued && lastQueued.title === msg.title && lastQueued.text === msg.text) {
      return;
    }
    if (this.queue.length >= 3) {
      this.queue.shift();
    }
    if (!this.current) {
      this.show(msg);
    } else {
      this.queue.push(msg);
    }
  }

  dismiss(): void {
    if (this.hideTimer !== null) {
      window.clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    this.current = null;
    const next = this.queue.shift();
    if (next) {
      this.show(next);
    } else if (this.root) {
      this.root.classList.remove('visible');
    }
  }

  private show(msg: AdvisorMessage): void {
    if (!this.root) return;
    this.current = msg;
    const meta = ROLE_META[msg.role];
    const sev = msg.severity ?? 'info';

    this.root.dataset['severity'] = sev;
    this.root.replaceChildren();

    const avatar = document.createElement('div');
    avatar.className = 'advisor-avatar';
    avatar.textContent = meta.icon;
    avatar.title = meta.name;

    const body = document.createElement('div');
    body.className = 'advisor-body';

    const head = document.createElement('div');
    head.className = 'advisor-head';
    head.textContent = `${meta.name} · ${msg.title}`;

    const text = document.createElement('div');
    text.className = 'advisor-text';
    text.textContent = msg.text;
    body.append(head, text);

    const actions = document.createElement('div');
    actions.className = 'advisor-actions';

    if (typeof msg.x === 'number' && typeof msg.y === 'number') {
      const jumpBtn = document.createElement('button');
      jumpBtn.type = 'button';
      jumpBtn.className = 'advisor-btn';
      jumpBtn.textContent = '⌖';
      jumpBtn.title = 'Kamera zum Ereignis bewegen';
      const tx = msg.x;
      const ty = msg.y;
      jumpBtn.onclick = () => {
        this.onJumpCb?.(tx, ty);
        this.dismiss();
      };
      actions.appendChild(jumpBtn);
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'advisor-btn';
    closeBtn.textContent = '✕';
    closeBtn.title = 'Meldung schließen';
    closeBtn.onclick = () => this.dismiss();
    actions.appendChild(closeBtn);

    this.root.append(avatar, body, actions);
    this.root.classList.add('visible');

    if (this.hideTimer !== null) window.clearTimeout(this.hideTimer);
    this.hideTimer = window.setTimeout(() => {
      this.dismiss();
    }, 5600);
  }
}
