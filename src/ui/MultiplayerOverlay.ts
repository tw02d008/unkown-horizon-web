import { getGermanMapName } from '../shared/deNames';
import type {
  ChatMessageEntry,
  MultiplayerRoomSettings,
  MultiplayerRoomState,
} from '../shared/multiplayer';
import type { DifficultyLevel, MapIndexEntry } from '../shared/types';
import { RANDOM_MAP_ID, sortMapsForMenu } from './StartOverlay';

const STORAGE_NAME_KEY = 'uh_web_mp_name';
const STORAGE_SERVER_KEY = 'uh_web_mp_server_url';

export interface MultiplayerOverlayCallbacks {
  onCreateRoom: (serverUrl: string, playerName: string) => void;
  onJoinRoom: (serverUrl: string, roomCode: string, playerName: string) => void;
  onLeaveRoom: () => void;
  onToggleReady: (ready: boolean) => void;
  onUpdateSettings: (settings: MultiplayerRoomSettings) => void;
  onStartMatch: () => void;
  onSendChat: (text: string) => void;
  onForceAiTakeover: (targetPeerId: string) => void;
  onTogglePingMode: () => void;
}

export function getDefaultMultiplayerServerUrl(): string {
  const envUrl = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_MP_SERVER_URL;
  if (envUrl && envUrl.trim().length > 0) return envUrl.trim();
  try {
    const saved = globalThis.localStorage?.getItem(STORAGE_SERVER_KEY);
    if (saved && saved.trim().length > 0) return saved.trim();
  } catch {
    // ignore storage errors
  }
  return '';
}

export function parseInviteRoomCodeFromHash(
  hashOverride?: string,
  searchOverride?: string,
): string | null {
  try {
    const hash = hashOverride ?? globalThis.location?.hash ?? '';
    const hashMatch = hash.match(/(?:^|[#&?])(?:room|mp)=([A-Za-z0-9]{2,8})/i);
    if (hashMatch?.[1]) return hashMatch[1].toUpperCase();

    const search = searchOverride ?? globalThis.location?.search ?? '';
    const searchMatch = search.match(/(?:^|[?&])(?:room|mp)=([A-Za-z0-9]{2,8})/i);
    if (searchMatch?.[1]) return searchMatch[1].toUpperCase();

    return null;
  } catch {
    return null;
  }
}

export class MultiplayerOverlay {
  private readonly connectView = document.getElementById('mp-connect-view');
  private readonly lobbyView = document.getElementById('mp-lobby-view');
  private readonly nameInput = document.getElementById('mp-player-name') as HTMLInputElement | null;
  private readonly codeInput = document.getElementById('mp-room-code-input') as HTMLInputElement | null;
  private readonly serverUrlInput = document.getElementById('mp-server-url') as HTMLInputElement | null;
  private readonly serverSummary = document.getElementById('mp-server-summary');
  private readonly createBtn = document.getElementById('btn-mp-create') as HTMLButtonElement | null;
  private readonly joinBtn = document.getElementById('btn-mp-join') as HTMLButtonElement | null;
  private readonly statusLine = document.getElementById('mp-status-line');

  private readonly lobbyRoomCodeEl = document.getElementById('mp-lobby-room-code');
  private readonly copyLinkBtn = document.getElementById('btn-mp-copy-link') as HTMLButtonElement | null;
  private readonly leaveBtn = document.getElementById('btn-mp-leave') as HTMLButtonElement | null;
  private readonly playerListEl = document.getElementById('mp-player-list');
  private readonly mapSel = document.getElementById('mp-map-select') as HTMLSelectElement | null;
  private readonly diffSel = document.getElementById('mp-difficulty-select') as HTMLSelectElement | null;
  private readonly aiSel = document.getElementById('mp-ai-count') as HTMLSelectElement | null;
  private readonly piratesChk = document.getElementById('mp-pirates-chk') as HTMLInputElement | null;
  private readonly fogChk = document.getElementById('mp-fog-chk') as HTMLInputElement | null;
  private readonly coopChk = document.getElementById('mp-coop-chk') as HTMLInputElement | null;
  private readonly lobbyChatLog = document.getElementById('mp-lobby-chat-log');
  private readonly lobbyChatForm = document.getElementById('mp-lobby-chat-form') as HTMLFormElement | null;
  private readonly lobbyChatInput = document.getElementById('mp-lobby-chat-input') as HTMLInputElement | null;
  private readonly lobbyStatusEl = document.getElementById('mp-lobby-status');
  private readonly readyBtn = document.getElementById('btn-mp-ready') as HTMLButtonElement | null;
  private readonly startBtn = document.getElementById('btn-mp-start') as HTMLButtonElement | null;

  // In-game HUD & Disconnect Countdown Banner
  private readonly disconnectBanner = document.getElementById('mp-disconnect-banner');
  private readonly disconnectText = document.getElementById('mp-disconnect-text');
  private readonly forceAiBtn = document.getElementById('btn-mp-force-ai') as HTMLButtonElement | null;
  private readonly hudDock = document.getElementById('mp-hud-dock');
  private readonly hudTitle = document.getElementById('mp-hud-title');
  private readonly hudPingBtn = document.getElementById('btn-mp-ping') as HTMLButtonElement | null;
  private readonly hudToggleBtn = document.getElementById('btn-mp-hud-toggle') as HTMLButtonElement | null;
  private readonly hudPlayers = document.getElementById('mp-hud-players');
  private readonly hudChatLog = document.getElementById('mp-hud-chat-log');
  private readonly hudChatForm = document.getElementById('mp-hud-chat-form') as HTMLFormElement | null;
  private readonly hudChatInput = document.getElementById('mp-hud-chat-input') as HTMLInputElement | null;

  private localPeerId = '';
  private lastRoom: MultiplayerRoomState | null = null;
  private lastRttMs = 0;
  private maps: readonly MapIndexEntry[] = [];
  private countdownTimer: ReturnType<typeof setInterval> | null = null;
  private syncingSettings = false;

  bind(maps: readonly MapIndexEntry[], localPeerId: string, callbacks: MultiplayerOverlayCallbacks): void {
    this.maps = sortMapsForMenu(maps);
    this.localPeerId = localPeerId;

    // Populate saved name & server URL
    const defaultServer = getDefaultMultiplayerServerUrl();
    if (this.serverUrlInput) {
      this.serverUrlInput.value = defaultServer;
      this.serverUrlInput.onchange = () => {
        const val = this.serverUrlInput?.value.trim() ?? '';
        try {
          if (val) globalThis.localStorage?.setItem(STORAGE_SERVER_KEY, val);
        } catch {
          // ignore
        }
        this.refreshServerSummary();
      };
    }
    this.refreshServerSummary();

    if (this.nameInput) {
      try {
        const savedName = globalThis.localStorage?.getItem(STORAGE_NAME_KEY);
        if (savedName) this.nameInput.value = savedName;
      } catch {
        // ignore
      }
      if (!this.nameInput.value) {
        this.nameInput.value = `Kapitän ${Math.floor(10 + Math.random() * 89)}`;
      }
    }

    // Populate multi-island maps for Multiplayer
    if (this.mapSel) {
      this.mapSel.replaceChildren();
      const randOpt = document.createElement('option');
      randOpt.value = RANDOM_MAP_ID;
      randOpt.textContent = '🎲 Zufallskarte (4 Inseln)';
      this.mapSel.appendChild(randOpt);
      for (const m of this.maps) {
        if (m.islandCount < 2) continue;
        const opt = document.createElement('option');
        opt.value = m.id;
        opt.textContent = `${getGermanMapName(m.id, m.name)} (${m.islandCount} Inseln)`;
        this.mapSel.appendChild(opt);
      }
    }

    // Stop keyboard events inside inputs from triggering game hotkeys
    for (const input of [
      this.nameInput,
      this.codeInput,
      this.serverUrlInput,
      this.lobbyChatInput,
      this.hudChatInput,
    ]) {
      input?.addEventListener('keydown', (e) => e.stopPropagation());
    }

    if (this.createBtn) {
      this.createBtn.onclick = () => {
        const name = this.readAndSavePlayerName();
        const serverUrl = this.getServerUrl();
        if (!serverUrl) {
          this.setStatus('Bitte zuerst eine Multiplayer-Server-URL eintragen.', true);
          return;
        }
        this.setStatus('Erstelle Raum…', false);
        callbacks.onCreateRoom(serverUrl, name);
      };
    }

    if (this.joinBtn) {
      this.joinBtn.onclick = () => {
        const name = this.readAndSavePlayerName();
        const code = (this.codeInput?.value ?? '').trim().toUpperCase();
        const serverUrl = this.getServerUrl();
        if (!serverUrl) {
          this.setStatus('Bitte zuerst eine Multiplayer-Server-URL eintragen.', true);
          return;
        }
        if (code.length < 2) {
          this.setStatus('Bitte gültigen Raum-Code eingeben (z. B. ABCD).', true);
          return;
        }
        this.setStatus(`Verbinde mit Raum ${code}…`, false);
        callbacks.onJoinRoom(serverUrl, code, name);
      };
    }

    if (this.copyLinkBtn) {
      this.copyLinkBtn.onclick = () => {
        if (!this.lastRoom) return;
        const inviteUrl = `${globalThis.location.origin}${globalThis.location.pathname}#room=${this.lastRoom.roomCode}`;
        if (navigator.clipboard?.writeText) {
          void navigator.clipboard.writeText(inviteUrl).catch(() => {});
        }
        const prev = this.copyLinkBtn!.textContent;
        this.copyLinkBtn!.textContent = '✓ Kopiert!';
        setTimeout(() => {
          if (this.copyLinkBtn) this.copyLinkBtn.textContent = prev || '🔗 Link kopieren';
        }, 1500);
      };
    }

    if (this.leaveBtn) {
      this.leaveBtn.onclick = () => {
        this.showConnectView();
        callbacks.onLeaveRoom();
      };
    }

    if (this.readyBtn) {
      this.readyBtn.onclick = () => {
        const me = this.lastRoom?.players.find((p) => p.peerId === this.localPeerId);
        callbacks.onToggleReady(!(me?.ready ?? false));
      };
    }

    if (this.startBtn) {
      this.startBtn.onclick = () => callbacks.onStartMatch();
    }

    const emitHostSettings = () => {
      if (this.syncingSettings || !this.lastRoom || this.lastRoom.hostPeerId !== this.localPeerId) return;
      const chosenMap = this.mapSel?.value ?? RANDOM_MAP_ID;
      const mapLabel = this.mapSel?.selectedOptions[0]?.textContent ?? 'Zufallskarte';
      const diffRaw = this.diffSel?.value;
      const difficulty: DifficultyLevel = diffRaw === 'relaxed' || diffRaw === 'hard' ? diffRaw : 'normal';
      const aiRaw = Number.parseInt(this.aiSel?.value ?? '0', 10);
      const aiCount: 0 | 1 | 2 = aiRaw === 1 ? 1 : aiRaw >= 2 ? 2 : 0;
      const seed = this.lastRoom.settings.seed || Math.floor(1000 + Math.random() * 89999);
      const nextSettings: MultiplayerRoomSettings = {
        mapId: chosenMap,
        mapLabel,
        ...(chosenMap === RANDOM_MAP_ID
          ? { randomMap: { seed, size: 'medium', islandCount: 4, richness: 'normal' } }
          : {}),
        seed,
        difficulty,
        matchSettings: {
          aiCount,
          enablePirates: this.piratesChk?.checked ?? true,
          enableDisasters: true,
          enableFogOfWar: this.fogChk?.checked ?? true,
          coopTeamMode: this.coopChk?.checked ?? false,
          startResources: 'standard',
        },
      };
      callbacks.onUpdateSettings(nextSettings);
    };

    for (const ctrl of [this.mapSel, this.diffSel, this.aiSel, this.piratesChk, this.fogChk, this.coopChk]) {
      ctrl?.addEventListener('change', emitHostSettings);
    }

    const bindChatForm = (form: HTMLFormElement | null, input: HTMLInputElement | null) => {
      if (!form || !input) return;
      form.onsubmit = (e) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) return;
        input.value = '';
        callbacks.onSendChat(text);
      };
    };
    bindChatForm(this.lobbyChatForm, this.lobbyChatInput);
    bindChatForm(this.hudChatForm, this.hudChatInput);

    if (this.forceAiBtn) {
      this.forceAiBtn.onclick = () => {
        const waitingPeer = this.lastRoom?.waitingForPeerId;
        if (waitingPeer) callbacks.onForceAiTakeover(waitingPeer);
      };
    }

    if (this.hudPingBtn) {
      this.hudPingBtn.onclick = () => callbacks.onTogglePingMode();
    }

    if (this.hudToggleBtn && this.hudDock) {
      this.hudToggleBtn.onclick = () => {
        const collapsed = this.hudDock!.classList.toggle('collapsed');
        this.hudToggleBtn!.textContent = collapsed ? '▴' : '▾';
      };
    }
  }

  prefillRoomCode(code: string): void {
    const clean = code.trim().toUpperCase();
    if (!clean) return;
    if (this.lastRoom?.roomCode === clean) return;
    this.showConnectView();
    if (this.codeInput) this.codeInput.value = clean;
    this.setStatus(`🔗 Einladung zu Raum ${clean} — Name prüfen & „Beitreten“ klicken!`, false);
    if (this.joinBtn) {
      setTimeout(() => this.joinBtn?.focus(), 0);
    }
  }

  getServerUrl(): string {
    return (this.serverUrlInput?.value ?? '').trim() || getDefaultMultiplayerServerUrl();
  }

  private refreshServerSummary(): void {
    if (!this.serverSummary) return;
    const url = this.getServerUrl();
    if (!url) {
      this.serverSummary.textContent = 'Nicht konfiguriert';
    } else {
      try {
        this.serverSummary.textContent = new URL(url).host;
      } catch {
        this.serverSummary.textContent = url.slice(0, 28);
      }
    }
  }

  private readAndSavePlayerName(): string {
    const clean = (this.nameInput?.value ?? '').trim().slice(0, 24) || 'Kapitän';
    try {
      globalThis.localStorage?.setItem(STORAGE_NAME_KEY, clean);
    } catch {
      // ignore
    }
    return clean;
  }

  setStatus(text: string, isError = false): void {
    for (const el of [this.statusLine, this.lobbyStatusEl]) {
      if (!el) continue;
      el.textContent = text;
      el.classList.toggle('error', isError);
    }
  }

  setPingModeActive(active: boolean): void {
    this.hudPingBtn?.classList.toggle('active', active);
  }

  setRtt(rttMs: number): void {
    this.lastRttMs = rttMs;
    this.refreshHudHeader();
  }

  showConnectView(): void {
    this.lastRoom = null;
    if (this.connectView) this.connectView.style.display = 'flex';
    if (this.lobbyView) this.lobbyView.style.display = 'none';
    if (this.hudDock) this.hudDock.style.display = 'none';
    if (this.disconnectBanner) this.disconnectBanner.style.display = 'none';
    this.stopCountdownTimer();
  }

  updateRoomState(room: MultiplayerRoomState): void {
    this.lastRoom = room;
    const isHost = room.hostPeerId === this.localPeerId;
    const me = room.players.find((p) => p.peerId === this.localPeerId);

    if (room.phase === 'lobby') {
      if (this.connectView) this.connectView.style.display = 'none';
      if (this.lobbyView) this.lobbyView.style.display = 'flex';
      if (this.hudDock) this.hudDock.style.display = 'none';
      if (this.disconnectBanner) this.disconnectBanner.style.display = 'none';
      this.stopCountdownTimer();

      if (this.lobbyRoomCodeEl) this.lobbyRoomCodeEl.textContent = room.roomCode;

      if (this.playerListEl) {
        this.playerListEl.replaceChildren();
        for (const p of room.players) {
          const row = document.createElement('div');
          row.className = 'mp-player-row';

          const left = document.createElement('div');
          left.className = 'mp-player-left';
          const dot = document.createElement('span');
          dot.className = 'mp-color-dot';
          dot.style.background = p.color;
          const label = document.createElement('span');
          label.textContent = `${p.name}${p.isHost ? ' 👑' : ''}${p.peerId === this.localPeerId ? ' (Du)' : ''}`;
          left.append(dot, label);

          const badge = document.createElement('span');
          badge.className = p.ready || p.isHost ? 'mp-badge ready' : 'mp-badge';
          badge.textContent = p.isHost ? 'Host' : p.ready ? '✓ Bereit' : '⏳ Wartet';

          row.append(left, badge);
          this.playerListEl.appendChild(row);
        }
      }

      // Sync host settings controls
      this.syncingSettings = true;
      if (this.mapSel) {
        this.mapSel.value = room.settings.mapId === 'random' ? RANDOM_MAP_ID : room.settings.mapId;
        this.mapSel.disabled = !isHost;
      }
      if (this.diffSel) {
        this.diffSel.value = room.settings.difficulty;
        this.diffSel.disabled = !isHost;
      }
      if (this.aiSel) {
        this.aiSel.value = String(room.settings.matchSettings.aiCount);
        this.aiSel.disabled = !isHost;
      }
      if (this.piratesChk) {
        this.piratesChk.checked = room.settings.matchSettings.enablePirates;
        this.piratesChk.disabled = !isHost;
      }
      if (this.fogChk) {
        this.fogChk.checked = room.settings.matchSettings.enableFogOfWar ?? true;
        this.fogChk.disabled = !isHost;
      }
      if (this.coopChk) {
        this.coopChk.checked = Boolean(room.settings.matchSettings.coopTeamMode);
        this.coopChk.disabled = !isHost;
      }
      this.syncingSettings = false;

      if (this.readyBtn) {
        this.readyBtn.style.display = isHost ? 'none' : 'inline-block';
        this.readyBtn.textContent = me?.ready ? '✕ Nicht bereit' : '✓ Bereit';
      }
      if (this.startBtn) {
        this.startBtn.style.display = isHost ? 'inline-block' : 'none';
        const allGuestsReady = room.players.every((p) => p.isHost || p.ready);
        const canStart = room.players.length >= 2 && allGuestsReady;
        this.startBtn.disabled = !canStart;
        this.startBtn.title = canStart
          ? 'Multiplayer-Partie für alle starten'
          : 'Mindestens 2 bereite Spieler erforderlich';
      }
      this.setStatus(
        room.players.length < 2
          ? 'Teile den Link oder Raum-Code — warte auf mindestens 1 Mitspieler…'
          : room.players.every((p) => p.isHost || p.ready)
            ? isHost
              ? 'Alle bereit! Du kannst die Partie jetzt starten.'
              : 'Alle bereit — warte auf Start durch den Host…'
            : 'Warte darauf, dass alle Mitspieler auf „Bereit“ klicken…',
        false,
      );
      return;
    }

    // Playing phase: show compact in-game Multiplayer Dock & Disconnect Countdown Banner
    if (this.hudDock) this.hudDock.style.display = 'flex';
    this.refreshHudHeader();

    if (this.hudPlayers) {
      this.hudPlayers.replaceChildren();
      for (const p of room.players) {
        const pill = document.createElement('span');
        pill.className = p.connected ? 'mp-hud-pill' : 'mp-hud-pill offline';
        const dot = document.createElement('span');
        dot.className = 'mp-color-dot';
        dot.style.background = p.color;
        const txt = document.createElement('span');
        const suffix = p.aiTakeover ? ' 🤖' : !p.connected ? ' ⚠' : '';
        txt.textContent = `${p.name}${suffix}`;
        pill.append(dot, txt);
        this.hudPlayers.appendChild(pill);
      }
    }

    if (room.waitingForPeerId && room.waitingForName) {
      if (this.disconnectBanner) this.disconnectBanner.style.display = 'flex';
      if (this.forceAiBtn) this.forceAiBtn.style.display = isHost ? 'inline-block' : 'none';
      this.refreshDisconnectCountdown();
      this.startCountdownTimer();
    } else {
      if (this.disconnectBanner) this.disconnectBanner.style.display = 'none';
      this.stopCountdownTimer();
    }
  }

  appendChatMessage(entry: ChatMessageEntry): void {
    const appendTo = (container: HTMLElement | null) => {
      if (!container) return;
      const div = document.createElement('div');
      div.className = entry.isSystem ? 'mp-chat-msg system' : 'mp-chat-msg';
      if (entry.isSystem) {
        div.textContent = entry.text;
      } else {
        const sender = document.createElement('strong');
        sender.style.color = entry.color;
        sender.textContent = `${entry.senderName}: `;
        div.append(sender, document.createTextNode(entry.text));
      }
      container.appendChild(div);
      while (container.childElementCount > 40) {
        container.firstElementChild?.remove();
      }
      container.scrollTop = container.scrollHeight;
    };
    appendTo(this.lobbyChatLog);
    appendTo(this.hudChatLog);
  }

  private refreshHudHeader(): void {
    if (!this.hudTitle || !this.lastRoom) return;
    const rttPart = this.lastRttMs > 0 ? ` · ${this.lastRttMs} ms` : '';
    this.hudTitle.textContent = `🌐 Raum ${this.lastRoom.roomCode}${rttPart}`;
  }

  private refreshDisconnectCountdown(): void {
    if (!this.disconnectText || !this.lastRoom?.waitingForName) return;
    const deadline = this.lastRoom.disconnectDeadlineMs ?? Date.now();
    const secsLeft = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    this.disconnectText.textContent = `⚠ Warte auf ${this.lastRoom.waitingForName}… ${secsLeft}s (danach übernimmt automatisch die KI)`;
  }

  private startCountdownTimer(): void {
    if (this.countdownTimer !== null) return;
    this.countdownTimer = setInterval(() => this.refreshDisconnectCountdown(), 500);
  }

  private stopCountdownTimer(): void {
    if (this.countdownTimer !== null) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
  }
}
