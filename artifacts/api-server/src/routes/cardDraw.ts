/**
 * Card Draw: from waiting for a draw, through an open card, to locked answers.
 *
 *   POST /games/:gameId/card-draw/rounds                       host opens a card
 *   POST /games/:gameId/card-draw/rounds/:roundId/submissions  player answers or passes
 *   POST /games/:gameId/card-draw/rounds/:roundId/lock         host locks answers
 *   GET  /games/:gameId/card-draw/host                         the shared host screen
 *   GET  /games/:gameId/card-draw/player                       one player's screen
 *
 * Only games with play_mode = 'card_draw' are served here; every other game
 * gets a 404. Revealing answers, scoring and closing a round are not here yet.
 *
 * What each side may see while a card is open or locked:
 *   - the host screen: the prompt and who has responded. No answers, no
 *     answer key, no points for this card.
 *   - a player: the prompt and their own response.
 *
 * Every write takes the same two row locks in the same order — the game row
 * (shared), then the game's Card Draw state row (exclusive) — so opening,
 * answering and locking happen one at a time per game. An answer is either
 * stored before the lock or refused; it can never land after it.
 */

import { Router, type IRouter, type Response } from "express";
import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import {
  db,
  gamesTable,
  usersTable,
  questionsTable,
  gameParticipantsTable,
  cardDrawCardsTable,
  cardDrawRoundsTable,
  cardDrawGamesTable,
  cardDrawSubmissionsTable,
  cardDrawAwardsTable,
  type CardDrawGame,
  type CardDrawSubmission,
} from "@workspace/db";
import {
  CardDrawGameParams,
  CardDrawRoundParams,
  CardDrawOpenRoundBody,
  CardDrawSubmitBody,
  CardDrawHostViewSchema,
  CardDrawPlayerViewSchema,
  CardDrawSubmissionAckSchema,
  type CardDrawHostView,
  type CardDrawPlayerView,
  type CardDrawQuestion,
  type CardDrawSubmissionAck,
} from "@workspace/api-zod";
import { COPY } from "@workspace/copy";
import { requireAdmin } from "../middleware/requireAdmin.ts";
import { requireUser } from "../middleware/requireUser.ts";
import { PgRateLimitStore } from "../middleware/pgRateLimitStore.ts";
import { assertGameOwnership } from "../lib/assertGameOwnership.ts";
import { decodeQuestionFields } from "../lib/decodeHtml.ts";
import { logFlaggedContent } from "../lib/contentFilter.ts";
import { toJsonSafe } from "../lib/serialize.ts";
import {
  CARD_DRAW_PASS,
  checkCardDrawAnswer,
  isPlayableCardDrawQuestion,
  rankCardDrawStandings,
} from "../lib/cardDraw.ts";
import { redactPlayerQuestion, safePlayerImageUrl } from "./questions.ts";

const router: IRouter = Router();

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Same budget as the self-paced answer route, counted per player.
const submissionRateLimit = rateLimit({
  windowMs: 60_000,
  limit: 60,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: COPY.gameplay.answerRateLimitError },
  store: new PgRateLimitStore(),
  keyGenerator: (req) =>
    req.session.userId != null
      ? `card-draw:user:${req.session.userId}`
      : `card-draw:ip:${ipKeyGenerator(req.ip ?? "0.0.0.0")}`,
});

// ── Refusals ─────────────────────────────────────────────────────────────────

type Refusal = {
  kind: "refused";
  status: number;
  code: string;
  error: string;
  extra?: Record<string, unknown>;
};

function refuse(status: number, code: string, error: string, extra?: Record<string, unknown>): Refusal {
  return { kind: "refused", status, code, error, ...(extra ? { extra } : {}) };
}

const REFUSED = {
  notEnabled: refuse(404, "card_draw_not_enabled", COPY.cardDraw.notEnabled),
  gameNotLive: refuse(409, "game_not_live", COPY.cardDraw.gameNotLive),
  deckNotReady: refuse(409, "deck_not_ready", COPY.cardDraw.deckNotReady),
  roundInProgress: refuse(409, "round_in_progress", COPY.cardDraw.roundInProgress),
  cardNotFound: refuse(404, "card_not_found", COPY.cardDraw.cardNotFound),
  cardAlreadyPlayed: refuse(409, "card_already_played", COPY.cardDraw.cardAlreadyPlayed),
  cardNotPlayable: refuse(409, "card_not_playable", COPY.cardDraw.cardNotPlayable),
  roundNotCurrent: refuse(409, "round_not_current", COPY.cardDraw.roundNotCurrent),
  answersLocked: refuse(409, "answers_locked", COPY.cardDraw.answersLocked),
  invalidAnswer: refuse(400, "invalid_answer", COPY.cardDraw.invalidAnswer),
  contentFiltered: refuse(422, "content_filtered", COPY.contentFilter.playerAnswer),
  notJoined: refuse(403, "not_joined", COPY.cardDraw.notJoined),
} as const;

function sendRefusal(res: Response, refusal: Refusal): void {
  res.status(refusal.status).json({ error: refusal.error, code: refusal.code, ...refusal.extra });
}

// ── Locks ────────────────────────────────────────────────────────────────────

/**
 * Take a shared lock on the game row. Joining, removing a player and changing
 * the game's status all take it exclusively, so none of them can interleave
 * with a Card Draw write.
 */
async function lockGame(tx: Tx, gameId: number) {
  const [game] = await tx
    .select({ status: gamesTable.status, playMode: gamesTable.playMode })
    .from(gamesTable)
    .where(eq(gamesTable.id, gameId))
    .for("share");
  return game;
}

/**
 * Take the exclusive lock that puts this game's Card Draw writes in a single
 * line, and return the state they all act on.
 */
async function lockLiveState(
  tx: Tx,
  gameId: number,
  game: { status: string; playMode: string },
): Promise<Refusal | { kind: "ok"; state: CardDrawGame }> {
  if (game.playMode !== "card_draw") return REFUSED.notEnabled;
  if (game.status !== "active") return REFUSED.gameNotLive;

  const [state] = await tx
    .select()
    .from(cardDrawGamesTable)
    .where(eq(cardDrawGamesTable.gameId, gameId))
    .for("update");
  if (!state || !state.deckFrozenAt) return REFUSED.deckNotReady;
  return { kind: "ok", state };
}

/** Record a change: every one raises the revision, so a client can drop a stale view. */
async function saveState(
  tx: Tx,
  gameId: number,
  changes: Partial<Pick<CardDrawGame, "phase" | "activeRoundId">>,
): Promise<void> {
  await tx
    .update(cardDrawGamesTable)
    .set({
      ...changes,
      revision: sql`${cardDrawGamesTable.revision} + 1`,
      updatedAt: sql`clock_timestamp()`,
    })
    .where(eq(cardDrawGamesTable.gameId, gameId));
}

// ── Reading a round ──────────────────────────────────────────────────────────

async function loadRound(tx: Tx, gameId: number, roundId: number) {
  const [row] = await tx
    .select({
      round: cardDrawRoundsTable,
      card: cardDrawCardsTable,
      question: questionsTable,
    })
    .from(cardDrawRoundsTable)
    .innerJoin(cardDrawCardsTable, eq(cardDrawRoundsTable.cardId, cardDrawCardsTable.id))
    .leftJoin(questionsTable, eq(cardDrawCardsTable.questionId, questionsTable.id))
    .where(and(eq(cardDrawRoundsTable.id, roundId), eq(cardDrawRoundsTable.gameId, gameId)));
  return row;
}

type LoadedRound = NonNullable<Awaited<ReturnType<typeof loadRound>>>;

/**
 * The prompt of a card as it may be shown during play, on the host screen and
 * on players' phones alike: no correct answer, no grading data, and ordering
 * items out of their stored (correct) order.
 */
function cardDrawPrompt(question: LoadedRound["question"]): CardDrawQuestion | null {
  if (!question || !isPlayableCardDrawQuestion(question)) return null;
  const decoded = decodeQuestionFields(question);
  const safe = redactPlayerQuestion({ ...decoded, imageUrl: safePlayerImageUrl(decoded.imageUrl) });
  return {
    questionText: safe.questionText,
    questionType: safe.questionType as CardDrawQuestion["questionType"],
    options: safe.options,
    imageUrl: safe.imageUrl,
  };
}

function toReceipt(active: LoadedRound, submission: CardDrawSubmission): CardDrawSubmissionAck {
  return CardDrawSubmissionAckSchema.parse(toJsonSafe({
    gameId: submission.gameId,
    roundId: submission.roundId,
    cardNumber: active.card.cardNumber,
    submittedAnswer: submission.submittedAnswer,
    submittedAt: submission.submittedAt,
  }));
}

// ── Views ────────────────────────────────────────────────────────────────────

/**
 * The shared host screen. While a card is open or locked it carries the
 * prompt and who has responded — never what anyone answered, the correct
 * answer or points for this card. Standings count revealed rounds only, so
 * they do not move while a card is in play.
 */
async function buildHostView(tx: Tx, gameId: number): Promise<CardDrawHostView> {
  const [state] = await tx
    .select()
    .from(cardDrawGamesTable)
    .where(eq(cardDrawGamesTable.gameId, gameId));

  const cards = await tx
    .select({
      cardNumber: cardDrawCardsTable.cardNumber,
      cardKind: cardDrawCardsTable.cardKind,
      playedRoundId: cardDrawRoundsTable.id,
    })
    .from(cardDrawCardsTable)
    .leftJoin(cardDrawRoundsTable, eq(cardDrawRoundsTable.cardId, cardDrawCardsTable.id))
    .where(eq(cardDrawCardsTable.gameId, gameId))
    .orderBy(asc(cardDrawCardsTable.cardNumber));

  const active = state?.activeRoundId != null
    ? await loadRound(tx, gameId, state.activeRoundId)
    : undefined;

  const submissions = active
    ? await tx
        .select({
          userId: cardDrawSubmissionsTable.userId,
          userName: usersTable.name,
          submittedAt: cardDrawSubmissionsTable.submittedAt,
        })
        .from(cardDrawSubmissionsTable)
        .innerJoin(usersTable, eq(cardDrawSubmissionsTable.userId, usersTable.id))
        .where(eq(cardDrawSubmissionsTable.roundId, active.round.id))
        .orderBy(asc(cardDrawSubmissionsTable.submittedAt), asc(cardDrawSubmissionsTable.id))
    : [];

  const participants = await tx
    .select({ userId: gameParticipantsTable.userId, userName: usersTable.name })
    .from(gameParticipantsTable)
    .innerJoin(usersTable, eq(gameParticipantsTable.userId, usersTable.id))
    .where(eq(gameParticipantsTable.gameId, gameId))
    .orderBy(asc(gameParticipantsTable.joinedAt), asc(gameParticipantsTable.id));

  const revealedTotals = await tx
    .select({
      userId: cardDrawAwardsTable.userId,
      totalPoints: sql<number>`sum(${cardDrawAwardsTable.points})::int`,
    })
    .from(cardDrawAwardsTable)
    .innerJoin(cardDrawRoundsTable, eq(cardDrawAwardsTable.roundId, cardDrawRoundsTable.id))
    .where(and(eq(cardDrawAwardsTable.gameId, gameId), isNotNull(cardDrawRoundsTable.revealedAt)))
    .groupBy(cardDrawAwardsTable.userId);
  const totalByUser = new Map(revealedTotals.map((row) => [row.userId, row.totalPoints]));

  return CardDrawHostViewSchema.parse(toJsonSafe({
    gameId,
    revision: state?.revision ?? 0,
    phase: state?.phase ?? "waiting_for_draw",
    deckFrozenAt: state?.deckFrozenAt ?? null,
    cards: cards.map((card) => ({
      cardNumber: card.cardNumber,
      cardKind: card.cardKind,
      played: card.playedRoundId !== null,
    })),
    round: active
      ? {
          roundId: active.round.id,
          roundNumber: active.round.roundNumber,
          cardNumber: active.card.cardNumber,
          cardKind: active.card.cardKind,
          question: cardDrawPrompt(active.question),
          // Filled in by the reveal step. Until then nothing here says what
          // the answer is or what anyone answered.
          correctAnswer: null,
          openedAt: active.round.openedAt,
          lockedAt: active.round.lockedAt,
          revealedAt: active.round.revealedAt,
          submissions,
          results: null,
        }
      : null,
    standings: rankCardDrawStandings(
      participants.map((participant) => ({
        userId: participant.userId,
        userName: participant.userName,
        totalPoints: totalByUser.get(participant.userId) ?? 0,
      })),
    ),
  }));
}

/**
 * One player's screen: the prompt and their own response, nothing about
 * anyone else. A player who sent nothing before the lock is shown as having
 * passed.
 */
async function buildPlayerView(tx: Tx, gameId: number, userId: number): Promise<CardDrawPlayerView> {
  const [state] = await tx
    .select()
    .from(cardDrawGamesTable)
    .where(eq(cardDrawGamesTable.gameId, gameId));

  const active = state?.activeRoundId != null
    ? await loadRound(tx, gameId, state.activeRoundId)
    : undefined;

  const [own] = active
    ? await tx
        .select({ submittedAnswer: cardDrawSubmissionsTable.submittedAnswer })
        .from(cardDrawSubmissionsTable)
        .where(and(
          eq(cardDrawSubmissionsTable.roundId, active.round.id),
          eq(cardDrawSubmissionsTable.userId, userId),
        ))
    : [];

  return CardDrawPlayerViewSchema.parse(toJsonSafe({
    gameId,
    revision: state?.revision ?? 0,
    phase: state?.phase ?? "waiting_for_draw",
    round: active
      ? {
          roundId: active.round.id,
          roundNumber: active.round.roundNumber,
          cardNumber: active.card.cardNumber,
          cardKind: active.card.cardKind,
          question: cardDrawPrompt(active.question),
          submittedAnswer: own
            ? own.submittedAnswer
            : active.round.lockedAt ? CARD_DRAW_PASS : null,
        }
      : null,
  }));
}

// A view is read at a single point in time, so it can never mix one
// revision's phase with another revision's responses.
const SNAPSHOT = { isolationLevel: "repeatable read", accessMode: "read only" } as const;

// ── Host: open a card ────────────────────────────────────────────────────────

router.post("/games/:gameId/card-draw/rounds", requireAdmin, async (req, res): Promise<void> => {
  const params = CardDrawGameParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const body = CardDrawOpenRoundBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  const { gameId } = params.data;
  if (!await assertGameOwnership(req, res, gameId)) return;

  const outcome = await db.transaction(async (tx) => {
    const game = await lockGame(tx, gameId);
    if (!game) return REFUSED.notEnabled;
    const locked = await lockLiveState(tx, gameId, game);
    if (locked.kind === "refused") return locked;
    if (locked.state.phase !== "waiting_for_draw") return REFUSED.roundInProgress;

    const [card] = await tx
      .select({
        id: cardDrawCardsTable.id,
        cardKind: cardDrawCardsTable.cardKind,
        question: questionsTable,
      })
      .from(cardDrawCardsTable)
      .leftJoin(questionsTable, eq(cardDrawCardsTable.questionId, questionsTable.id))
      .where(and(
        eq(cardDrawCardsTable.gameId, gameId),
        eq(cardDrawCardsTable.cardNumber, body.data.cardNumber),
      ));
    if (!card) return REFUSED.cardNotFound;

    const [played] = await tx
      .select({ id: cardDrawRoundsTable.id })
      .from(cardDrawRoundsTable)
      .where(and(
        eq(cardDrawRoundsTable.gameId, gameId),
        eq(cardDrawRoundsTable.cardId, card.id),
      ));
    if (played) return REFUSED.cardAlreadyPlayed;

    if (card.cardKind !== "question" || !card.question || !isPlayableCardDrawQuestion(card.question)) {
      return REFUSED.cardNotPlayable;
    }

    const [last] = await tx
      .select({ roundNumber: sql<number>`coalesce(max(${cardDrawRoundsTable.roundNumber}), 0)::int` })
      .from(cardDrawRoundsTable)
      .where(eq(cardDrawRoundsTable.gameId, gameId));

    const [round] = await tx
      .insert(cardDrawRoundsTable)
      .values({
        gameId,
        cardId: card.id,
        roundNumber: (last?.roundNumber ?? 0) + 1,
        openedAt: sql`clock_timestamp()`,
      })
      .returning({ id: cardDrawRoundsTable.id });

    await saveState(tx, gameId, { phase: "open", activeRoundId: round!.id });
    return { kind: "ok" as const, view: await buildHostView(tx, gameId) };
  });

  if (outcome.kind === "refused") {
    sendRefusal(res, outcome);
    return;
  }
  res.status(201).json(outcome.view);
});

// ── Player: answer or pass ───────────────────────────────────────────────────

router.post(
  "/games/:gameId/card-draw/rounds/:roundId/submissions",
  requireUser,
  submissionRateLimit,
  async (req, res): Promise<void> => {
    const params = CardDrawRoundParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const body = CardDrawSubmitBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }
    const { gameId, roundId } = params.data;
    const userId = req.session.userId!;

    const outcome = await db.transaction(async (tx) => {
      const game = await lockGame(tx, gameId);
      const [participant] = game
        ? await tx
            .select({ id: gameParticipantsTable.id })
            .from(gameParticipantsTable)
            .where(and(
              eq(gameParticipantsTable.gameId, gameId),
              eq(gameParticipantsTable.userId, userId),
            ))
        : [];
      // Someone outside the game learns nothing about it, not even its mode.
      if (!game || !participant) return REFUSED.notJoined;

      const locked = await lockLiveState(tx, gameId, game);
      if (locked.kind === "refused") return locked;
      const { state } = locked;

      // One answer for every round this is not: another game's round, an
      // earlier round, or a number that was never a round.
      if (state.activeRoundId !== roundId) return REFUSED.roundNotCurrent;
      const active = await loadRound(tx, gameId, roundId);
      if (!active) return REFUSED.roundNotCurrent;

      const [existing] = await tx
        .select()
        .from(cardDrawSubmissionsTable)
        .where(and(
          eq(cardDrawSubmissionsTable.roundId, roundId),
          eq(cardDrawSubmissionsTable.userId, userId),
        ));
      if (existing) {
        // Hand back the first receipt, so a retry after a dropped connection
        // can see what was recorded.
        return refuse(409, "already_submitted", COPY.cardDraw.alreadySubmitted, {
          receipt: toReceipt(active, existing),
        });
      }

      if (state.phase !== "open") return REFUSED.answersLocked;

      let submittedAnswer: string = CARD_DRAW_PASS;
      if ("answer" in body.data) {
        if (!active.question) return REFUSED.invalidAnswer;
        const check = checkCardDrawAnswer(active.question, body.data.answer);
        if (!check.ok) {
          return check.reason === "content_filtered" ? REFUSED.contentFiltered : REFUSED.invalidAnswer;
        }
        submittedAnswer = check.answer;
      }

      const [created] = await tx
        .insert(cardDrawSubmissionsTable)
        .values({
          gameId,
          roundId,
          userId,
          submittedAnswer,
          submittedAt: sql`clock_timestamp()`,
        })
        .returning();
      await saveState(tx, gameId, {});
      return { kind: "ok" as const, receipt: toReceipt(active, created!) };
    });

    if (outcome.kind === "refused") {
      if (outcome === REFUSED.contentFiltered) logFlaggedContent("card_draw_answer");
      sendRefusal(res, outcome);
      return;
    }
    // A receipt only: nothing here says whether the answer was right.
    res.status(201).json(outcome.receipt);
  },
);

// ── Host: lock answers ───────────────────────────────────────────────────────

router.post(
  "/games/:gameId/card-draw/rounds/:roundId/lock",
  requireAdmin,
  async (req, res): Promise<void> => {
    const params = CardDrawRoundParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const { gameId, roundId } = params.data;
    if (!await assertGameOwnership(req, res, gameId)) return;

    const outcome = await db.transaction(async (tx) => {
      const game = await lockGame(tx, gameId);
      if (!game) return REFUSED.notEnabled;
      const locked = await lockLiveState(tx, gameId, game);
      if (locked.kind === "refused") return locked;
      const { state } = locked;

      if (state.activeRoundId !== roundId) return REFUSED.roundNotCurrent;

      if (state.phase === "open") {
        await tx
          .update(cardDrawRoundsTable)
          .set({ lockedAt: sql`clock_timestamp()` })
          .where(and(eq(cardDrawRoundsTable.id, roundId), eq(cardDrawRoundsTable.gameId, gameId)));
        await saveState(tx, gameId, { phase: "locked" });
      } else if (state.phase !== "locked") {
        // Past the lock already. Locking again is not a way back.
        return REFUSED.answersLocked;
      }
      // Locking a card that is already locked changes nothing and succeeds,
      // so a repeated tap is harmless.
      return { kind: "ok" as const, view: await buildHostView(tx, gameId) };
    });

    if (outcome.kind === "refused") {
      sendRefusal(res, outcome);
      return;
    }
    res.json(outcome.view);
  },
);

// ── Views ────────────────────────────────────────────────────────────────────

router.get("/games/:gameId/card-draw/host", requireAdmin, async (req, res): Promise<void> => {
  const params = CardDrawGameParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const { gameId } = params.data;
  if (!await assertGameOwnership(req, res, gameId)) return;

  const view = await db.transaction(async (tx) => {
    const [game] = await tx
      .select({ playMode: gamesTable.playMode })
      .from(gamesTable)
      .where(eq(gamesTable.id, gameId));
    if (!game || game.playMode !== "card_draw") return null;
    return buildHostView(tx, gameId);
  }, SNAPSHOT);

  if (!view) {
    sendRefusal(res, REFUSED.notEnabled);
    return;
  }
  res.json(view);
});

router.get("/games/:gameId/card-draw/player", requireUser, async (req, res): Promise<void> => {
  const params = CardDrawGameParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const { gameId } = params.data;
  const userId = req.session.userId!;

  const outcome = await db.transaction(async (tx) => {
    const [participant] = await tx
      .select({ playMode: gamesTable.playMode })
      .from(gameParticipantsTable)
      .innerJoin(gamesTable, eq(gameParticipantsTable.gameId, gamesTable.id))
      .where(and(
        eq(gameParticipantsTable.gameId, gameId),
        eq(gameParticipantsTable.userId, userId),
      ));
    if (!participant) return REFUSED.notJoined;
    if (participant.playMode !== "card_draw") return REFUSED.notEnabled;
    return { kind: "ok" as const, view: await buildPlayerView(tx, gameId, userId) };
  }, SNAPSHOT);

  if (outcome.kind === "refused") {
    sendRefusal(res, outcome);
    return;
  }
  res.json(outcome.view);
});

export default router;
