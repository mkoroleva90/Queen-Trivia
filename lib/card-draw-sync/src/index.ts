/**
 * @workspace/card-draw-sync
 *
 * Keeps one device's view of a Card Draw game in step with the server. Pure
 * logic shared by the web app and the mobile app: no React, no sockets, no
 * fetch. Each app's hook feeds it what happens (socket connected, the server
 * said something changed, the app came back to the foreground) and supplies
 * the function that fetches the snapshot for its role.
 *
 * The server is the only source of truth. Socket events carry a game id and a
 * revision and nothing else; they are only ever a reason to refetch. So a
 * lost event costs nothing but time: the next poll catches up.
 *
 * What it guarantees:
 *  - one fetch at a time, with at most one more waiting behind it
 *  - a snapshot older than the one held is never shown
 *  - a refetch on first load, when the socket connects or reconnects, when
 *    the server confirms the device is in the game's room, when the server
 *    says the game changed, and when the app returns to the foreground
 *  - a poll as a fallback: slow while everything is connected and up to
 *    date, quicker while it is not, backing off when fetches fail, and
 *    stopped while the app is in the background
 *  - one answer per card from this device, however often it reconnects
 */

// ── Snapshots ────────────────────────────────────────────────────────────────

/** What every Card Draw snapshot has, whichever role it is for. */
export type CardDrawSnapshot = { gameId: number; revision: number };

/** What a round:changed or round:progress event carries. */
export type CardDrawRevisionEvent = { gameId: number; revision: number };

type TimerHandle = unknown;

export type CardDrawSyncOptions<S extends CardDrawSnapshot> = {
  gameId: number;
  /** Fetch this device's snapshot of the game. Rejects when it cannot. */
  fetchSnapshot: () => Promise<S>;
  /** Called with each snapshot that replaces the one held. */
  onSnapshot: (snapshot: S) => void;
  /** Called when a fetch fails. The next attempt is already scheduled. */
  onError?: (error: unknown) => void;
  /** Poll interval while connected, in the room and up to date. */
  livePollMs?: number;
  /** Poll interval while disconnected, not yet in the room, or behind. */
  catchUpPollMs?: number;
  /** The longest wait between attempts, however many have failed. */
  maxPollMs?: number;
  /** Timers, replaceable in tests. */
  setTimer?: (run: () => void, ms: number) => TimerHandle;
  clearTimer?: (handle: TimerHandle) => void;
};

export type CardDrawSync<S extends CardDrawSnapshot> = {
  /** First load. */
  start(): void;
  /** Stop for good: no more fetches, timers or snapshots. */
  stop(): void;
  /** Fetch now. Resolves once no fetch is running. */
  refresh(): Promise<void>;
  /**
   * Take a ticket before starting a request whose response will be offered
   * to `ingest`, so responses that arrive out of order can be told apart.
   */
  begin(): number;
  /**
   * Offer a snapshot from anywhere — a fetch, or the response to an action.
   * Returns whether it replaced the one held. Without a ticket it counts as
   * the newest request so far.
   */
  ingest(snapshot: S, ticket?: number): boolean;
  /** The server said the game changed. */
  notifyChanged(event: CardDrawRevisionEvent): void;
  /** The socket connected, for the first time or again. */
  notifyConnected(): void;
  notifyDisconnected(): void;
  /** The server answered whether this device is in the game's room. */
  notifyMembership(joined: boolean): void;
  /** The app or tab came back into view. */
  notifyForeground(): void;
  /** The app or tab went out of view. */
  notifyBackground(): void;
  getSnapshot(): S | null;
};

export const CARD_DRAW_LIVE_POLL_MS = 15_000;
export const CARD_DRAW_CATCH_UP_POLL_MS = 3_000;
export const CARD_DRAW_MAX_POLL_MS = 30_000;

export function createCardDrawSync<S extends CardDrawSnapshot>(
  options: CardDrawSyncOptions<S>,
): CardDrawSync<S> {
  const livePollMs = options.livePollMs ?? CARD_DRAW_LIVE_POLL_MS;
  const catchUpPollMs = options.catchUpPollMs ?? CARD_DRAW_CATCH_UP_POLL_MS;
  const maxPollMs = options.maxPollMs ?? CARD_DRAW_MAX_POLL_MS;
  const setTimer = options.setTimer ?? ((run, ms) => setTimeout(run, ms));
  const clearTimer = options.clearTimer
    ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));

  let stopped = false;
  let foreground = true;
  let connected = false;
  let member = false;

  let held: S | null = null;
  let heldTicket = 0;
  let nextTicket = 1;
  /** The highest revision the server has announced, seen or not. */
  let announcedRevision = -1;

  let running: Promise<void> | null = null;
  let another = false;
  let failures = 0;
  let timer: TimerHandle | null = null;

  function cancelTimer(): void {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
  }

  function upToDate(): boolean {
    return connected && member && held !== null && held.revision >= announcedRevision;
  }

  function schedule(): void {
    cancelTimer();
    if (stopped || !foreground || running) return;
    const delay = failures > 0
      ? Math.min(maxPollMs, catchUpPollMs * 2 ** failures)
      : upToDate() ? livePollMs : catchUpPollMs;
    timer = setTimer(() => {
      timer = null;
      void refresh();
    }, delay);
  }

  function begin(): number {
    return nextTicket++;
  }

  function ingest(snapshot: S, ticket: number = begin()): boolean {
    if (stopped || snapshot.gameId !== options.gameId) return false;
    if (held !== null) {
      // An older state of the game never replaces a newer one.
      if (snapshot.revision < held.revision) return false;
      // The same revision can still differ (a player joined or was removed),
      // so the later request wins and the earlier one is dropped.
      if (snapshot.revision === held.revision && ticket < heldTicket) return false;
    }
    held = snapshot;
    heldTicket = ticket;
    options.onSnapshot(snapshot);
    return true;
  }

  function refresh(): Promise<void> {
    if (stopped) return Promise.resolve();
    if (running) {
      // One fetch is under way and may have read the game before the change
      // that prompted this call, so one more runs straight after it.
      another = true;
      return running;
    }
    cancelTimer();

    const cycle = async (): Promise<void> => {
      do {
        another = false;
        const ticket = begin();
        try {
          const snapshot = await options.fetchSnapshot();
          failures = 0;
          ingest(snapshot, ticket);
        } catch (error) {
          failures += 1;
          if (!stopped) options.onError?.(error);
          // A failed fetch is retried by the timer, with backoff, not at once.
          another = false;
        }
      } while (another && !stopped);
    };

    running = cycle().finally(() => {
      running = null;
      schedule();
    });
    return running;
  }

  return {
    start() {
      void refresh();
    },
    stop() {
      stopped = true;
      cancelTimer();
    },
    refresh,
    begin,
    ingest,
    notifyChanged(event) {
      if (stopped || event.gameId !== options.gameId) return;
      announcedRevision = Math.max(announcedRevision, event.revision);
      // Already showing this revision, for instance from the response to the
      // host's own action: nothing to fetch.
      if (held !== null && held.revision >= event.revision) return;
      void refresh();
    },
    notifyConnected() {
      if (stopped) return;
      connected = true;
      // A new connection starts outside every room until the server says so.
      member = false;
      void refresh();
    },
    notifyDisconnected() {
      if (stopped) return;
      connected = false;
      member = false;
      schedule();
    },
    notifyMembership(joined) {
      if (stopped) return;
      member = joined;
      if (joined) {
        connected = true;
        // Anything announced before the join was not heard here.
        void refresh();
      } else {
        schedule();
      }
    },
    notifyForeground() {
      if (stopped) return;
      foreground = true;
      void refresh();
    },
    notifyBackground() {
      if (stopped) return;
      foreground = false;
      cancelTimer();
    },
    getSnapshot() {
      return held;
    },
  };
}

// ── Answering ────────────────────────────────────────────────────────────────

/** The part of a player's snapshot that decides whether they may answer. */
export type CardDrawAnswerableSnapshot = {
  phase: string;
  round: { roundId: number; submittedAnswer: string | null } | null;
};

/** What a player may send: an answer, or a pass. */
export type CardDrawSubmission = { answer: string } | { pass: true };

/** What this device knows was recorded for a card. An empty answer is a pass. */
export type CardDrawRecorded = { roundId: number; submittedAnswer: string };

export type CardDrawSubmitRefusal = "no_round" | "not_open";

/** Thrown when an answer is not sent because the snapshot already rules it out. */
export class CardDrawSubmitRefused extends Error {
  readonly name = "CardDrawSubmitRefused";
  readonly reason: CardDrawSubmitRefusal;

  constructor(reason: CardDrawSubmitRefusal) {
    super(`Card Draw answer not sent: ${reason}`);
    Object.setPrototypeOf(this, new.target.prototype);
    this.reason = reason;
  }
}

export type CardDrawSubmitterOptions = {
  /** The player's latest snapshot. */
  getSnapshot: () => CardDrawAnswerableSnapshot | null;
  /** Send the answer for a round. Resolves with what the server recorded. */
  send: (roundId: number, submission: CardDrawSubmission) => Promise<CardDrawRecorded>;
  /**
   * When `send` fails because the server already holds an answer for this
   * round, return what it holds. Return null for any other failure.
   */
  recordedFromError?: (error: unknown) => CardDrawRecorded | null;
};

export type CardDrawSubmitter = {
  /**
   * Answer the card in play, at most once. If this device already answered
   * it — in this session, before a reconnect, or as the snapshot shows — the
   * recorded answer is returned and nothing is sent.
   */
  submit(submission: CardDrawSubmission): Promise<CardDrawRecorded>;
  /** What this device knows was recorded for a round, if anything. */
  recorded(roundId: number): CardDrawRecorded | null;
  /** Whether the card in play can still be answered from this device. */
  canSubmit(): boolean;
};

/**
 * Read the server's "you already answered this card" refusal: a 409 with code
 * already_submitted and the receipt of the first answer. Works on the error
 * the apps' fetch helper throws (status and parsed body as `data`). Returns
 * null for anything else.
 */
export function cardDrawRecordedFromApiError(error: unknown): CardDrawRecorded | null {
  if (typeof error !== "object" || error === null) return null;
  const { status, data } = error as { status?: unknown; data?: unknown };
  if (status !== 409 || typeof data !== "object" || data === null) return null;
  const { code, receipt } = data as { code?: unknown; receipt?: unknown };
  if (code !== "already_submitted" || typeof receipt !== "object" || receipt === null) return null;
  const { roundId, submittedAnswer } = receipt as { roundId?: unknown; submittedAnswer?: unknown };
  if (typeof roundId !== "number" || typeof submittedAnswer !== "string") return null;
  return { roundId, submittedAnswer };
}

export function createCardDrawSubmitter(options: CardDrawSubmitterOptions): CardDrawSubmitter {
  const recordedByRound = new Map<number, CardDrawRecorded>();
  const sending = new Map<number, Promise<CardDrawRecorded>>();

  function recorded(roundId: number): CardDrawRecorded | null {
    const known = recordedByRound.get(roundId);
    if (known) return known;
    // The snapshot is the server's word on it, and survives a reload.
    const round = options.getSnapshot()?.round;
    if (round && round.roundId === roundId && round.submittedAnswer !== null) {
      const fromSnapshot = { roundId, submittedAnswer: round.submittedAnswer };
      recordedByRound.set(roundId, fromSnapshot);
      return fromSnapshot;
    }
    return null;
  }

  return {
    recorded,
    canSubmit() {
      const snapshot = options.getSnapshot();
      if (!snapshot?.round || snapshot.phase !== "open") return false;
      const { roundId } = snapshot.round;
      return recorded(roundId) === null && !sending.has(roundId);
    },
    submit(submission) {
      const snapshot = options.getSnapshot();
      if (!snapshot?.round) return Promise.reject(new CardDrawSubmitRefused("no_round"));
      const { roundId } = snapshot.round;

      const already = recorded(roundId);
      if (already) return Promise.resolve(already);
      // A second tap while the first is on its way shares its outcome.
      const underWay = sending.get(roundId);
      if (underWay) return underWay;
      if (snapshot.phase !== "open") return Promise.reject(new CardDrawSubmitRefused("not_open"));

      const attempt = options.send(roundId, submission).then(
        (result) => {
          recordedByRound.set(roundId, result);
          return result;
        },
        (error: unknown) => {
          // The connection dropped after the server stored the answer, and
          // this is the retry: take what the server holds as the outcome.
          const held = options.recordedFromError?.(error) ?? null;
          if (held && held.roundId === roundId) {
            recordedByRound.set(roundId, held);
            return held;
          }
          throw error;
        },
      ).finally(() => {
        sending.delete(roundId);
      });
      sending.set(roundId, attempt);
      return attempt;
    },
  };
}
