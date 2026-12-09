import { TICK_DURATION_MS } from '../shared/constants';
import {
  MP_HASH_INTERVAL_TURNS,
  MP_TURN_TICKS,
  type LockstepTurnBatch,
  type MultiplayerCommand,
} from '../shared/multiplayer';

export interface LockstepControllerHooks {
  submitTurn: (turn: number, commands: MultiplayerCommand[], stateHash?: number) => void;
  executeTurn: (turn: number, batches: LockstepTurnBatch[], ticksPerTurn: number) => void;
}

/**
 * Deterministic Lockstep Turn Coordinator.
 * - Buffers local gameplay commands and submits them at turn boundaries.
 * - Uses 1-turn pipelining (`lookahead = 1`) so normal internet RTT (~50–150 ms) is hidden
 *   smoothly behind each 250 ms turn (`MP_TURN_TICKS = 4` @ 16 Hz).
 * - Guarantees strict sequential execution (`turn 0, 1, 2, ...`) and attaches `stateHash`
 *   every `MP_HASH_INTERVAL_TURNS` turns for automatic desync detection.
 */
export class LockstepController {
  private readonly hooks: LockstepControllerHooks;
  private readonly lookahead: number;
  private readonly manualPacing: boolean;

  private running = false;
  private paused = false;
  private speedMultiplier: 1 | 2 | 4 = 1;

  private nextExecuteTurn = 0;
  private nextSubmitTurn = 0;
  private executingTurn: number | null = null;
  private lastKnownHash: number | undefined;

  private readonly outgoingQueue: MultiplayerCommand[] = [];
  private readonly committedQueue = new Map<number, LockstepTurnBatch[]>();
  private pacingTimer: ReturnType<typeof setTimeout> | null = null;
  private lastTurnStartedAtMs = 0;

  constructor(hooks: LockstepControllerHooks, opts?: { lookahead?: number; manualPacing?: boolean }) {
    this.hooks = hooks;
    this.lookahead = opts?.lookahead ?? 1;
    this.manualPacing = opts?.manualPacing ?? false;
  }

  start(startTurn = 0): void {
    this.stop();
    this.running = true;
    this.paused = false;
    this.nextExecuteTurn = startTurn;
    this.nextSubmitTurn = startTurn;
    this.executingTurn = null;
    this.committedQueue.clear();
    this.outgoingQueue.length = 0;
    this.lastKnownHash = undefined;
    this.submitUpToWindow();
  }

  stop(): void {
    this.running = false;
    this.executingTurn = null;
    if (this.pacingTimer !== null) {
      clearTimeout(this.pacingTimer);
      this.pacingTimer = null;
    }
    this.committedQueue.clear();
    this.outgoingQueue.length = 0;
  }

  resetToTurn(turn: number): void {
    if (!this.running) return;
    if (this.pacingTimer !== null) {
      clearTimeout(this.pacingTimer);
      this.pacingTimer = null;
    }
    this.nextExecuteTurn = turn;
    this.nextSubmitTurn = turn;
    this.executingTurn = null;
    this.committedQueue.clear();
    this.outgoingQueue.length = 0;
    this.lastKnownHash = undefined;
    this.submitUpToWindow();
  }

  getNextExecuteTurn(): number {
    return this.nextExecuteTurn;
  }

  enqueueCommand(cmd: MultiplayerCommand): void {
    if (!this.running) return;
    this.outgoingQueue.push(cmd);
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (!paused && this.running) {
      this.submitUpToWindow();
      this.tryExecuteNextTurn();
    }
  }

  setSpeedMultiplier(mult: 1 | 2 | 4): void {
    this.speedMultiplier = mult;
  }

  onCommitTurn(turn: number, batches: LockstepTurnBatch[]): void {
    if (!this.running || turn < this.nextExecuteTurn) return;
    this.committedQueue.set(turn, batches);
    this.tryExecuteNextTurn();
  }

  onTurnExecuted(turn: number, stateHash: number): void {
    if (!this.running) return;
    if (this.executingTurn === turn) {
      this.executingTurn = null;
    }
    this.lastKnownHash = stateHash;
    this.nextExecuteTurn = Math.max(this.nextExecuteTurn, turn + 1);
    this.submitUpToWindow();
    this.tryExecuteNextTurn();
  }

  private submitUpToWindow(): void {
    if (!this.running || this.paused) return;
    const maxSubmitTurn = this.nextExecuteTurn + this.lookahead;
    while (this.nextSubmitTurn <= maxSubmitTurn) {
      const turn = this.nextSubmitTurn++;
      const cmds = this.outgoingQueue.splice(0, this.outgoingQueue.length);
      const includeHash =
        turn > 0 && turn % MP_HASH_INTERVAL_TURNS === 0 ? this.lastKnownHash : undefined;
      this.hooks.submitTurn(turn, cmds, includeHash);
    }
  }

  private tryExecuteNextTurn(): void {
    if (!this.running || this.paused || this.executingTurn !== null) return;
    const batches = this.committedQueue.get(this.nextExecuteTurn);
    if (!batches) return;

    const turnDurationMs = (MP_TURN_TICKS * TICK_DURATION_MS) / this.speedMultiplier;
    if (!this.manualPacing && this.lastTurnStartedAtMs > 0) {
      const elapsed = Date.now() - this.lastTurnStartedAtMs;
      const waitMs = turnDurationMs - elapsed;
      if (waitMs > 4) {
        if (this.pacingTimer === null) {
          this.pacingTimer = setTimeout(() => {
            this.pacingTimer = null;
            this.tryExecuteNextTurn();
          }, waitMs);
        }
        return;
      }
    }

    const turn = this.nextExecuteTurn;
    this.committedQueue.delete(turn);
    this.executingTurn = turn;
    this.lastTurnStartedAtMs = Date.now();
    this.hooks.executeTurn(turn, batches, MP_TURN_TICKS);
  }
}
