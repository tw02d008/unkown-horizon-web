export type LoadStageId = 'engine' | 'data' | 'atlases' | 'map' | 'sim';
export type LoadStageStatus = 'pending' | 'active' | 'done';

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Controls the startup loading screen overlay showing progress bar,
 * asset download details, transfer size, and live stage checklist.
 */
export class LoadingOverlay {
  private readonly root = document.getElementById('loading-overlay');
  private readonly barFill = document.getElementById('loading-bar-fill');
  private readonly percentEl = document.getElementById('loading-percent');
  private readonly phaseEl = document.getElementById('loading-phase');
  private readonly detailEl = document.getElementById('loading-detail');
  private readonly statsEl = document.getElementById('loading-stats');
  private readonly logEl = document.getElementById('loading-asset-log');
  private readonly errorBox = document.getElementById('loading-error');
  private readonly logLines: string[] = [];

  setProgress(percent: number, phase: string, detail?: string): void {
    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    if (this.barFill) this.barFill.style.width = `${clamped}%`;
    if (this.percentEl) this.percentEl.textContent = `${clamped}%`;
    if (this.phaseEl) this.phaseEl.textContent = phase;
    if (this.detailEl && detail !== undefined) this.detailEl.textContent = detail;
  }

  setTransferStats(loadedCount: number, totalCount: number, networkBytesLoaded: number, cacheHits = 0): void {
    if (!this.statsEl) return;
    let suffix = '';
    if (networkBytesLoaded > 0 && cacheHits > 0) {
      suffix = ` · ${formatBytes(networkBytesLoaded)} geladen · ⚡ ${cacheHits} aus Cache`;
    } else if (networkBytesLoaded > 0) {
      suffix = ` · ${formatBytes(networkBytesLoaded)} geladen`;
    } else if (cacheHits > 0) {
      suffix = ` · ⚡ Aus lokalem Cache (0 KB Download)`;
    }
    this.statsEl.textContent = `${loadedCount} / ${totalCount} Assets${suffix}`;
  }

  setStage(stage: LoadStageId, status: LoadStageStatus): void {
    const el = document.querySelector<HTMLElement>(`[data-load-stage="${stage}"]`);
    if (!el) return;
    el.dataset['status'] = status;
    const icon = el.querySelector<HTMLElement>('.load-stage-icon');
    if (icon) {
      icon.textContent = status === 'done' ? '✓' : status === 'active' ? '⟳' : '○';
    }
  }

  pushLog(text: string): void {
    this.logLines.push(text);
    if (this.logLines.length > 5) this.logLines.shift();
    if (!this.logEl) return;
    this.logEl.replaceChildren();
    for (let i = 0; i < this.logLines.length; i++) {
      const row = document.createElement('div');
      row.className = 'loading-log-row';
      row.textContent = this.logLines[i] ?? '';
      this.logEl.appendChild(row);
    }
  }

  showError(message: string): void {
    if (this.errorBox) {
      this.errorBox.style.display = 'flex';
      this.errorBox.replaceChildren();
      const msg = document.createElement('div');
      msg.textContent = `Fehler beim Laden: ${message}`;
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'start-secondary';
      retry.textContent = '↻ Seite neu laden';
      retry.onclick = () => window.location.reload();
      this.errorBox.append(msg, retry);
    }
    this.setProgress(0, 'Initialisierung fehlgeschlagen', message);
  }

  hide(): void {
    if (!this.root) return;
    this.root.classList.add('loading-hidden');
    window.setTimeout(() => {
      if (this.root) this.root.style.display = 'none';
    }, 280);
  }
}
