import { TICK_DURATION_MS } from '../shared/constants';
import {
  MP_HASH_INTERVAL_TURNS,
  MP_TURN_TICKS,
  type LockstepTurnBatch,
  type MultiplayerCommand,
} from '../shared/multiplayer';

export interface LockstepControllerHooks {
  submitTurn: (
    turn: number,
    commands: MultiplayerCommand[],
    stateHash?: number,
    stateHashTurn?: number,
  ) => void;
  executeTurn: (turn: number, batches: LockstepTurnBatch[], ticksPerTurn: number) => void;
}

/**
 * Deterministic Lockstep Turn Coordinator.
 * - Buffers local gameplay commands and submits them at turn boundaries.
 * - Uses 1-turn pipelining (`lookahead = 1`) so normal internet RTT (~30–100 ms) is hidden
 *   smoothly behind each 125 ms turn (`MP_TURN_TICKS = 2` @ 16 Hz).
 * - Guarantees strict sequential execution (`turn 0, 1, 2, ...`) and attaches each
 *   `MP_HASH_INTERVAL_TURNS` checkpoint hash tagged with its exact `stateHashTurn`,
 *   preventing timing-induced false-positive desyncs across peers.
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
  private lastReportedHashTurn = -1;

  private readonly outgoingQueue: MultiplayerCommand[] = [];
  private readonly committedQueue = new Map<number, LockstepTurnBatch[]>();
  private readonly hashesByTurn = new Map<number, number>();
  private pacingTimer: ReturnType<typeof setTimeout> | null = null;
  private nextTurnDueAtMs = 0;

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
    this.hashesByTurn.clear();
    this.outgoingQueue.length = 0;
    this.lastReportedHashTurn = startTurn - 1;
    this.nextTurnDueAtMs = 0;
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
    this.hashesByTurn.clear();
    this.outgoingQueue.length = 0;
    this.nextTurnDueAtMs = 0;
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
    this.hashesByTurn.clear();
    this.outgoingQueue.length = 0;
    this.lastReportedHashTurn = turn - 1;
    this.nextTurnDueAtMs = 0;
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
    if (paused) {
      this.nextTurnDueAtMs = 0;
      if (this.pacingTimer !== null) {
        clearTimeout(this.pacingTimer);
        this.pacingTimer = null;
      }
    } else if (this.running) {
      this.nextTurnDueAtMs = 0;
      this.submitUpToWindow();
      this.tryExecuteNextTurn();
    }
  }

  setSpeedMultiplier(mult: 1 | 2 | 4): void {
    if (this.speedMultiplier !== mult) {
      this.speedMultiplier = mult;
      this.nextTurnDueAtMs = 0;
    }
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
    this.hashesByTurn.set(turn, stateHash);
    if (this.hashesByTurn.size > 96) {
      const cutoff = turn - 64;
      for (const k of this.hashesByTurn.keys()) {
        if (k < cutoff) this.hashesByTurn.delete(k);
      }
    }
    this.nextExecuteTurn = Math.max(this.nextExecuteTurn, turn + 1);
    this.submitUpToWindow();
    this.tryExecuteNextTurn();
  }

  private pickNextCheckpointHash(): { hash: number; hashTurn: number } | null {
    const latestCompleted = this.nextExecuteTurn - 1;
    if (latestCompleted < MP_HASH_INTERVAL_TURNS) return null;
    const checkpointTurn = Math.floor(latestCompleted / MP_HASH_INTERVAL_TURNS) * MP_HASH_INTERVAL_TURNS;
    if (checkpointTurn <= 0 || checkpointTurn <= this.lastReportedHashTurn) return null;
    const hash = this.hashesByTurn.get(checkpointTurn);
    if (hash === undefined) return null;
    this.lastReportedHashTurn = checkpointTurn;
    return { hash, hashTurn: checkpointTurn };
  }

  private submitUpToWindow(): void {
    if (!this.running || this.paused) return;
    const maxSubmitTurn = this.nextExecuteTurn + this.lookahead;
    while (this.nextSubmitTurn <= maxSubmitTurn) {
      const turn = this.nextSubmitTurn++;
      const cmds = this.outgoingQueue.splice(0, this.outgoingQueue.length);
      const checkpoint = this.pickNextCheckpointHash();
      this.hooks.submitTurn(turn, cmds, checkpoint?.hash, checkpoint?.hashTurn);
    }
  }

  private tryExecuteNextTurn(): void {
    if (!this.running || this.paused || this.executingTurn !== null) return;
    const batches = this.committedQueue.get(this.nextExecuteTurn);
    if (!batches) return;

    const turnDurationMs = (MP_TURN_TICKS * TICK_DURATION_MS) / this.speedMultiplier;
    const now = Date.now();
    if (!this.manualPacing && this.nextTurnDueAtMs > 0) {
      const waitMs = this.nextTurnDueAtMs - now;
      if (waitMs > 3) {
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
    if (!this.manualPacing) {
      if (this.nextTurnDueAtMs === 0 || now - this.nextTurnDueAtMs > turnDurationMs * 2) {
        this.nextTurnDueAtMs = now + turnDurationMs;
      } else {
        this.nextTurnDueAtMs += turnDurationMs;
      }
    }
    this.hooks.executeTurn(turn, batches, MP_TURN_TICKS);
  }
}
