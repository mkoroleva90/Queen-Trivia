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
  round: { roundId: number; submittedAnswer: string | null; predictedAnswer?: string | null } | null;
};

/**
 * What a player may send: an answer, or a pass. On a prediction card the
 * featured player sends their own answer and their prediction together.
 */
export type CardDrawSubmission = { answer: string; predictedAnswer?: string } | { pass: true };

/**
 * What this device knows was recorded for a card. An empty answer is a pass.
 * `predictedAnswer` is there only for the featured player's second choice on
 * a prediction card.
 */
export type CardDrawRecorded = { roundId: number; submittedAnswer: string; predictedAnswer?: string };

/** A recorded answer, with the second choice only when there is one. */
function cardDrawRecorded(roundId: number, submittedAnswer: string, predictedAnswer: unknown): CardDrawRecorded {
  return typeof predictedAnswer === "string"
    ? { roundId, submittedAnswer, predictedAnswer }
    : { roundId, submittedAnswer };
}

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
  const { roundId, submittedAnswer, predictedAnswer } = receipt as {
    roundId?: unknown;
    submittedAnswer?: unknown;
    predictedAnswer?: unknown;
  };
  if (typeof roundId !== "number" || typeof submittedAnswer !== "string") return null;
  return cardDrawRecorded(roundId, submittedAnswer, predictedAnswer);
}

/** What the server's receipt for a recorded answer says, in the form this device keeps. */
export function cardDrawRecordedFromReceipt(receipt: {
  roundId: number;
  submittedAnswer: string;
  predictedAnswer?: string | null;
}): CardDrawRecorded {
  return cardDrawRecorded(receipt.roundId, receipt.submittedAnswer, receipt.predictedAnswer);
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
      const fromSnapshot = cardDrawRecorded(roundId, round.submittedAnswer, round.predictedAnswer);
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

// ── The player's screen ──────────────────────────────────────────────────────
//
// What a player's phone shows in a Card Draw game, worked out from the
// server's snapshot. Shared by the web app and the mobile app, so both show
// the same thing at the same moment.

/** The part of a player's snapshot the screen is built from. */
export type CardDrawPlayerScreenSnapshot = {
  phase: string;
  round: {
    roundId: number;
    submittedAnswer: string | null;
    result: { points: number; totalScore: number } | null;
  } | null;
};

export type CardDrawPlayerStage =
  /** Nothing from the server yet. */
  | "loading"
  /** No card is in play: the host is about to draw one. */
  | "waiting"
  /** A card is open and this player has not answered it. */
  | "open"
  /** A card is open and this player's answer or pass is recorded. */
  | "submitted"
  /** The host locked answers. */
  | "locked"
  /** The host revealed the card. */
  | "revealed"
  /** The game is over. */
  | "completed";

export type CardDrawPlayerScreen = {
  stage: CardDrawPlayerStage;
  /**
   * What is recorded for this player on the card in play: null when nothing
   * is, an empty string for a pass.
   */
  answer: string | null;
  /** This player's own award and total. Only ever set once the card is revealed. */
  result: { points: number; totalScore: number } | null;
};

/**
 * @param snapshot   the player's latest snapshot, or null before the first one
 * @param gameStatus the game's own status ("waiting", "active", "completed")
 * @param receipt    what this device was told was recorded, which can arrive
 *                   a moment before the snapshot that shows it
 */
export function cardDrawPlayerScreen(
  snapshot: CardDrawPlayerScreenSnapshot | null,
  gameStatus: string | undefined,
  receipt: CardDrawRecorded | null = null,
): CardDrawPlayerScreen {
  if (gameStatus === "completed") return { stage: "completed", answer: null, result: null };
  if (!snapshot) return { stage: "loading", answer: null, result: null };

  const round = snapshot.round;
  if (!round || snapshot.phase === "waiting_for_draw") return { stage: "waiting", answer: null, result: null };

  const answer = round.submittedAnswer
    ?? (receipt && receipt.roundId === round.roundId ? receipt.submittedAnswer : null);

  if (snapshot.phase === "revealed") return { stage: "revealed", answer, result: round.result };
  if (snapshot.phase === "locked") return { stage: "locked", answer, result: null };
  if (snapshot.phase === "open") return { stage: answer === null ? "open" : "submitted", answer, result: null };
  // A phase this app does not know: show nothing that could be acted on.
  return { stage: "waiting", answer: null, result: null };
}

/** How a recorded answer is shown back to the player who sent it. */
export type CardDrawAnswerShown =
  /** A pass, or nothing sent before the lock. */
  | { kind: "none" }
  | { kind: "text"; text: string }
  /** An ordering answer, first to last. */
  | { kind: "list"; items: string[] };

export function describeCardDrawAnswer(
  answer: string | null,
  questionType: string | undefined,
): CardDrawAnswerShown {
  if (answer === null || answer.trim() === "") return { kind: "none" };
  if (questionType === "ordering") {
    const items = answer.split("|").map((item) => item.trim()).filter((item) => item !== "");
    if (items.length > 0) return { kind: "list", items };
  }
  return { kind: "text", text: answer };
}

/** An answer or pass that did not reach the server. */
export type CardDrawFailedAttempt = {
  roundId: number;
  submission: CardDrawSubmission;
  /**
   * The server's own words when it refused the answer. Null when the request
   * never got an answer at all, which is when sending it again can help.
   */
  message: string | null;
};

/**
 * The failed attempt the screen should still be offering to retry: only
 * while the same card is open and nothing is recorded for it. Once the card
 * has moved on, or the answer turned out to be recorded, there is nothing to
 * retry.
 */
export function cardDrawPendingRetry(
  failed: CardDrawFailedAttempt | null,
  snapshot: CardDrawPlayerScreenSnapshot | null,
  screen: CardDrawPlayerScreen,
): CardDrawFailedAttempt | null {
  if (!failed || screen.stage !== "open") return null;
  return snapshot?.round?.roundId === failed.roundId ? failed : null;
}

/**
 * The server's wording for a refused answer, read from the error the apps'
 * fetch helper throws. Null when there was no answer from the server (the
 * connection dropped) or it gave no wording.
 */
export function cardDrawSubmitErrorMessage(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null;
  const { status, data } = error as { status?: unknown; data?: unknown };
  if (typeof status !== "number" || status < 400 || status >= 500) return null;
  if (typeof data !== "object" || data === null) return null;
  const message = (data as { error?: unknown }).error;
  return typeof message === "string" && message.trim() !== "" ? message : null;
}

// ── Prediction cards on a phone ──────────────────────────────────────────────
//
// A prediction card is about one featured player. Everyone else guesses what
// the featured player picks; the featured player picks their own answer and
// predicts the most popular guess, and sends both together.

/** The part of a player's snapshot a prediction card is read from. */
export type CardDrawPlayerPredictionSnapshot = {
  round: {
    roundId: number;
    predictedAnswer?: string | null;
    prediction?: { role: string; featuredName: string | null } | null;
  } | null;
};

export type CardDrawPlayerPrediction = {
  /** Whether this player is the one the card is about, or one of those guessing. */
  role: "featured" | "guesser";
  /** The featured player's name, for the prompt the guessers see. */
  featuredName: string | null;
  /** The featured player's own second choice, once recorded. Always null for a guesser. */
  predictedAnswer: string | null;
};

/**
 * This player's part in the prediction card in play, or null when the card in
 * play is not a prediction card.
 *
 * @param receipt what this device was told was recorded, which can arrive a
 *                moment before the snapshot that shows it
 */
export function cardDrawPlayerPrediction(
  snapshot: CardDrawPlayerPredictionSnapshot | null,
  receipt: CardDrawRecorded | null = null,
): CardDrawPlayerPrediction | null {
  const round = snapshot?.round;
  if (!round?.prediction) return null;
  const role = round.prediction.role === "featured" ? "featured" : "guesser";
  const fromReceipt = receipt && receipt.roundId === round.roundId ? receipt.predictedAnswer ?? null : null;
  return {
    role,
    featuredName: round.prediction.featuredName,
    predictedAnswer: role === "featured" ? round.predictedAnswer ?? fromReceipt : null,
  };
}

/**
 * What the featured player sends: both choices, or nothing yet. Null until
 * both are picked, so the two can only ever go together.
 */
export function cardDrawPredictionSubmission(
  ownAnswer: string | null,
  predictedAnswer: string | null,
): CardDrawSubmission | null {
  if (!ownAnswer || !predictedAnswer) return null;
  return { answer: ownAnswer, predictedAnswer };
}

// ── The shared host screen ───────────────────────────────────────────────────
//
// What the host's screen shows in a Card Draw game, worked out from the
// server's snapshot. Shared by the web app and the mobile app. Nothing here is
// kept on the device: the card in play, who has answered and every total come
// from the snapshot, so a reload lands on the same screen.

/** The part of a host's snapshot the screen is built from. */
export type CardDrawHostScreenSnapshot = {
  phase: string;
  cards: Array<{ cardNumber: number; played: boolean }>;
  round: {
    roundId: number;
    cardNumber: number;
    submissions: Array<{ userId: number }>;
    results: Array<{ userId: number; userName: string; submittedAnswer: string | null; points: number }> | null;
  } | null;
  standings: Array<{ userId: number; userName: string; totalPoints: number; rank: number }>;
};

export type CardDrawHostStage =
  /** Nothing from the server yet. */
  | "loading"
  /** No card is in play: the number grid. */
  | "draw"
  /** A card is open and players are answering. */
  | "open"
  /** Answers are locked and not yet shown. */
  | "locked"
  /** The card is revealed: the results board. */
  | "revealed";

/** One line of the results board for a revealed card. */
export type CardDrawBoardRow = {
  userId: number;
  userName: string;
  /** What the player sent. Null when they passed or sent nothing in time. */
  answer: string | null;
  /** Points for this card. */
  points: number;
  /** The player's total after this card. */
  totalPoints: number;
  rank: number;
};

export type CardDrawHostScreen = {
  stage: CardDrawHostStage;
  /** Every card in the deck, lowest number first. */
  cards: Array<{ cardNumber: number; played: boolean }>;
  /** Cards that have not been opened yet. */
  unplayedCards: number;
  /** The number on the card in play, or null between cards. */
  cardNumber: number | null;
  /** Every player, in the order the server lists them, and whether they have answered the card in play. */
  players: Array<{ userId: number; userName: string; answered: boolean }>;
  answeredCount: number;
  playerCount: number;
  /** Players who have not answered the card in play. */
  missingCount: number;
  /** The results board. Only ever set once the card is revealed. */
  board: CardDrawBoardRow[] | null;
};

/**
 * How many numbers go on one row of the grid. A small deck gets fewer, larger
 * numbers; a full deck of 18 still fits a tablet without scrolling.
 */
export function cardDrawGridColumns(cardCount: number): 3 | 4 | 5 {
  if (cardCount <= 6) return 3;
  if (cardCount <= 12) return 4;
  return 5;
}

export function cardDrawHostScreen(snapshot: CardDrawHostScreenSnapshot | null): CardDrawHostScreen {
  if (!snapshot) {
    return {
      stage: "loading", cards: [], unplayedCards: 0, cardNumber: null,
      players: [], answeredCount: 0, playerCount: 0, missingCount: 0, board: null,
    };
  }

  const round = snapshot.round;
  const stage: CardDrawHostStage =
    !round || snapshot.phase === "waiting_for_draw" ? "draw"
      : snapshot.phase === "open" ? "open"
        : snapshot.phase === "locked" ? "locked"
          : snapshot.phase === "revealed" ? "revealed"
            // A phase this app does not know: offer nothing that could be acted on.
            : "loading";

  const cards = [...snapshot.cards]
    .map(({ cardNumber, played }) => ({ cardNumber, played }))
    .sort((a, b) => a.cardNumber - b.cardNumber);

  const inPlay = stage === "open" || stage === "locked" || stage === "revealed" ? round : null;
  const answeredIds = new Set((inPlay?.submissions ?? []).map((submission) => submission.userId));
  const players = snapshot.standings.map(({ userId, userName }) => ({
    userId,
    userName,
    answered: answeredIds.has(userId),
  }));
  const answeredCount = players.filter((player) => player.answered).length;

  // The board needs both halves: what was sent for this card, and the totals.
  let board: CardDrawBoardRow[] | null = null;
  if (stage === "revealed" && inPlay?.results) {
    const standingById = new Map(snapshot.standings.map((standing) => [standing.userId, standing] as const));
    board = inPlay.results
      .flatMap((result, order) => {
        const standing = standingById.get(result.userId);
        if (!standing) return [];
        const sent = result.submittedAnswer;
        return [{
          order,
          row: {
            userId: result.userId,
            userName: result.userName,
            answer: sent === null || sent.trim() === "" ? null : sent,
            points: result.points,
            totalPoints: standing.totalPoints,
            rank: standing.rank,
          },
        }];
      })
      .sort((a, b) => a.row.rank - b.row.rank || a.order - b.order)
      .map(({ row }) => row);
  }

  return {
    stage,
    cards,
    unplayedCards: cards.filter((card) => !card.played).length,
    cardNumber: inPlay?.cardNumber ?? null,
    players,
    answeredCount,
    playerCount: players.length,
    missingCount: players.length - answeredCount,
    board,
  };
}

/**
 * The server's wording for a host action it refused, read from the error the
 * apps' fetch helper throws. Null when there was no answer from the server.
 */
export function cardDrawHostErrorMessage(error: unknown): string | null {
  return cardDrawSubmitErrorMessage(error);
}

// ── Prediction cards on the host screen ──────────────────────────────────────

/** The part of a host's snapshot a prediction card is read from. */
export type CardDrawHostPredictionSnapshot = {
  phase: string;
  round: {
    prediction?: {
      featuredUserId: number | null;
      featuredName: string | null;
      featuredAnswered: boolean;
      voided: boolean;
      featuredAnswer: string | null;
      featuredPrediction: string | null;
      tally: Array<{ choice: string; count: number }> | null;
      topChoices: string[] | null;
    } | null;
  } | null;
};

/** What a revealed prediction card shows. */
export type CardDrawPredictionOutcome =
  /** The featured player gave no answer: nobody scored. */
  | { kind: "voided" }
  | {
      kind: "scored";
      /** What the featured player picked for themselves. */
      featuredAnswer: string;
      /** What the featured player thought most of the others would guess. */
      featuredPrediction: string | null;
      /** How the other players guessed, in the card's own order. */
      tally: Array<{ choice: string; count: number; top: boolean }>;
      /** False when no other player guessed: there is no top guess. */
      anyGuesses: boolean;
    };

export type CardDrawHostPrediction = {
  featuredUserId: number | null;
  featuredName: string | null;
  /**
   * The card is open and the featured player's answer is not in. Locking now
   * means voiding the card, so the host is asked first.
   */
  lockNeedsVoid: boolean;
  /** Null until the card is revealed: nothing is counted before then. */
  outcome: CardDrawPredictionOutcome | null;
};

/**
 * The prediction card in play as the host screen shows it, or null when the
 * card in play is not a prediction card.
 */
export function cardDrawHostPrediction(
  snapshot: CardDrawHostPredictionSnapshot | null,
): CardDrawHostPrediction | null {
  const prediction = snapshot?.round?.prediction;
  if (!snapshot || !prediction || snapshot.phase === "waiting_for_draw") return null;

  let outcome: CardDrawPredictionOutcome | null = null;
  if (snapshot.phase === "revealed") {
    if (prediction.voided || prediction.featuredAnswer === null) {
      outcome = { kind: "voided" };
    } else {
      const top = new Set(prediction.topChoices ?? []);
      const tally = (prediction.tally ?? []).map(({ choice, count }) => ({ choice, count, top: top.has(choice) }));
      outcome = {
        kind: "scored",
        featuredAnswer: prediction.featuredAnswer,
        featuredPrediction: prediction.featuredPrediction,
        tally,
        anyGuesses: tally.some((line) => line.count > 0),
      };
    }
  }

  return {
    featuredUserId: prediction.featuredUserId,
    featuredName: prediction.featuredName,
    lockNeedsVoid: snapshot.phase === "open" && !prediction.featuredAnswered,
    outcome,
  };
}
