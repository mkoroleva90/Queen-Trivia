/**
 * Card Draw: waiting for a draw → open → locked → revealed → waiting for a
 * draw, and the end of the game.
 *
 *   POST /games/:gameId/card-draw/rounds                       host opens a card
 *   POST /games/:gameId/card-draw/rounds/:roundId/submissions  player answers or passes
 *   POST /games/:gameId/card-draw/rounds/:roundId/lock         host locks answers
 *   POST /games/:gameId/card-draw/rounds/:roundId/reveal       host reveals and scores
 *   POST /games/:gameId/card-draw/rounds/:roundId/award        host awards a dare or story card
 *   POST /games/:gameId/card-draw/rounds/:roundId/draw-next    host goes back to the numbers
 *   POST /games/:gameId/card-draw/finale                       host starts the grand finale
 *   POST /games/:gameId/card-draw/finish                       host ends the game
 *   GET  /games/:gameId/card-draw/host                         the shared host screen
 *   GET  /games/:gameId/card-draw/player                       one player's screen
 *
 * Only games with play_mode = 'card_draw' are served here; every other game
 * gets a 404.
 *
 * What each side may see:
 *   - the host screen, while a card is open or locked: the prompt and who has
 *     responded. No answers, no points for this card.
 *   - the host screen, once the card is revealed: each player's name,
 *     response or pass, award, total and rank.
 *   - a player: the prompt and their own response. Never anyone else's.
 *   - nobody, here: the official answer. It is shown only in final results.
 *
 * Scoring happens once, at Reveal: one point for a fully correct response and
 * nothing otherwise. Awards, players' totals and the round's revealed mark are
 * written together, so a repeated Reveal finds the work done and changes
 * nothing.
 *
 * A prediction card has no official answer. One player is featured, fixed
 * when the card is opened. Everyone else guesses the featured player's own
 * answer; the featured player sends their own answer and their prediction of
 * the most popular guess together, as one submission. Nothing about either,
 * and no count of guesses, leaves the server before Reveal. A card whose
 * featured player gave no answer can only be locked to be voided, and then
 * nobody scores.
 *
 * A dare or story card is performed at the table by the player who drew it.
 * Nobody answers it on a phone and it is never locked: the host says who
 * performed it and gives 1 to 5 points, or 0 for a pass, which scores and
 * reveals the card in one step. A repeated award finds the work done and
 * changes nothing.
 *
 * A deck may keep one card for a grand finale. That card is never a round:
 * it is not on the number grid, opening its number early is refused without
 * showing its question, and once every other card has been played and put
 * away the host starts it. Its question then goes to every screen and
 * everyone answers aloud. Nothing about it is submitted, awarded or scored.
 *
 * Every write takes the same two row locks in the same order — the game row,
 * then the game's Card Draw state row (exclusive) — so the steps of a round
 * happen one at a time per game. An answer is either stored before the lock
 * or refused; it can never land after it.
 *
 * After a change is committed, connected devices are told that the game has
 * a new revision — the game's id and the revision, nothing else — and each
 * refetches the view for its own role:
 *   - round:changed, to everyone in the game: a card was opened, locked,
 *     revealed or put away.
 *   - round:progress, to the host only: a response was recorded.
 */

import { Router, type IRouter, type Response } from "express";
import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  db,
  gamesTable,
  usersTable,
  questionsTable,
  answersTable,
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
  CardDrawLockBody,
  CardDrawAwardBody,
  CardDrawFinishBody,
  CardDrawFinishResultSchema,
  CardDrawHostViewSchema,
  CardDrawPlayerViewSchema,
  CardDrawSubmissionAckSchema,
  type CardDrawFinishResult,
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
import { safeEmit } from "../lib/socket.ts";
import {
  CARD_DRAW_PASS,
  CARD_DRAW_POINTS,
  cardDrawPredictionChoices,
  checkCardDrawAnswer,
  isCardDrawAnswerCorrect,
  isCardDrawPerformance,
  isCardDrawPrediction,
  isPlayableCardDrawQuestion,
  rankCardDrawStandings,
  scoreCardDrawPrediction,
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
  roundNotLocked: refuse(409, "round_not_locked", COPY.cardDraw.roundNotLocked),
  roundNotRevealed: refuse(409, "round_not_revealed", COPY.cardDraw.roundNotRevealed),
  finishRoundInPlay: refuse(409, "round_in_progress", COPY.cardDraw.finishRoundInPlay),
  invalidAnswer: refuse(400, "invalid_answer", COPY.cardDraw.invalidAnswer),
  contentFiltered: refuse(422, "content_filtered", COPY.contentFilter.playerAnswer),
  notJoined: refuse(403, "not_joined", COPY.cardDraw.notJoined),
  featuredPlayerRequired: refuse(409, "featured_player_required", COPY.cardDraw.featuredPlayerRequired),
  featuredAnswerMissing: refuse(409, "featured_answer_missing", COPY.cardDraw.featuredAnswerMissing),
  predictionNeedsBoth: refuse(400, "invalid_answer", COPY.cardDraw.predictionNeedsBoth),
  performanceNoAnswers: refuse(409, "no_answers_on_card", COPY.cardDraw.performanceNoAnswers),
  performanceAwardRequired: refuse(409, "award_required", COPY.cardDraw.performanceAwardRequired),
  performanceNotThisCard: refuse(409, "not_a_performance_card", COPY.cardDraw.performanceNotThisCard),
  performerNotFound: refuse(404, "performer_not_found", COPY.cardDraw.performerNotFound),
  finaleTooEarly: refuse(409, "finale_too_early", COPY.cardDraw.finaleTooEarly),
  finaleMissing: refuse(404, "finale_not_found", COPY.cardDraw.finaleMissing),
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

/**
 * Record a change: every one raises the revision, so a client can drop a
 * stale view. Returns the new revision.
 */
async function saveState(
  tx: Tx,
  gameId: number,
  changes: Partial<Pick<CardDrawGame, "phase" | "activeRoundId">>,
): Promise<number> {
  const [saved] = await tx
    .update(cardDrawGamesTable)
    .set({
      ...changes,
      revision: sql`${cardDrawGamesTable.revision} + 1`,
      updatedAt: sql`clock_timestamp()`,
    })
    .where(eq(cardDrawGamesTable.gameId, gameId))
    .returning({ revision: cardDrawGamesTable.revision });
  return saved!.revision;
}

// ── Telling connected devices ────────────────────────────────────────────────
// Called only after the transaction has committed, so a device that refetches
// on the signal always finds at least this revision.

/** A card was opened, locked, revealed or put away: everyone in the game refetches. */
function announceRoundChanged(gameId: number, revision: number): void {
  safeEmit(`game:${gameId}`, "round:changed", { gameId, revision });
}

/** A response was recorded: the host screen refetches. Players are not told. */
function announceRoundProgress(gameId: number, revision: number): void {
  safeEmit(`game:host:${gameId}`, "round:progress", { gameId, revision });
}

/** Put a revealed card away: the game goes back to waiting for a draw. Returns the new revision. */
async function closeRound(tx: Tx, gameId: number, roundId: number): Promise<number> {
  await tx
    .update(cardDrawRoundsTable)
    .set({ closedAt: sql`clock_timestamp()` })
    .where(and(eq(cardDrawRoundsTable.id, roundId), eq(cardDrawRoundsTable.gameId, gameId)));
  return saveState(tx, gameId, { phase: "waiting_for_draw", activeRoundId: null });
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
    predictedAnswer: submission.predictedAnswer,
    submittedAt: submission.submittedAt,
  }));
}

// ── Prediction cards ─────────────────────────────────────────────────────────

/** The name of the player a prediction round is about, for the screens. */
async function featuredNameOf(tx: Tx, round: LoadedRound["round"]): Promise<string | null> {
  if (round.featuredUserId === null) return null;
  const [user] = await tx
    .select({ name: usersTable.name })
    .from(usersTable)
    .where(eq(usersTable.id, round.featuredUserId));
  return user?.name ?? null;
}

/** Whether the featured player's own answer is in. A pass is not an answer. */
async function featuredAnswerIsIn(tx: Tx, round: LoadedRound["round"]): Promise<boolean> {
  if (round.featuredUserId === null) return false;
  const [own] = await tx
    .select({ submittedAnswer: cardDrawSubmissionsTable.submittedAnswer })
    .from(cardDrawSubmissionsTable)
    .where(and(
      eq(cardDrawSubmissionsTable.roundId, round.id),
      eq(cardDrawSubmissionsTable.userId, round.featuredUserId),
    ));
  return own !== undefined && own.submittedAnswer !== CARD_DRAW_PASS;
}

// ── Dare and story cards ─────────────────────────────────────────────────────

/** The name of the player who performed a dare or story card, once the host has said. */
async function performerNameOf(tx: Tx, round: LoadedRound["round"]): Promise<string | null> {
  if (round.performerUserId === null) return null;
  const [user] = await tx
    .select({ name: usersTable.name })
    .from(usersTable)
    .where(eq(usersTable.id, round.performerUserId));
  return user?.name ?? null;
}

/** What the host gave that player for the card, from 0 to 5. Null until it is awarded. */
async function performerPointsOf(tx: Tx, round: LoadedRound["round"]): Promise<number | null> {
  if (round.performerUserId === null) return null;
  const [award] = await tx
    .select({ points: cardDrawAwardsTable.points })
    .from(cardDrawAwardsTable)
    .where(and(
      eq(cardDrawAwardsTable.roundId, round.id),
      eq(cardDrawAwardsTable.userId, round.performerUserId),
    ));
  return award?.points ?? null;
}

// ── Views ────────────────────────────────────────────────────────────────────

// ── The grand finale ─────────────────────────────────────────────────────────
//
// A deck may keep one card for the end: everyone answers it aloud and nobody
// scores. It is never a round, so it has no submissions, no awards and no
// place in results. All that is stored is when the host started it.

/**
 * The deck's finale card and how far the game is from it, or null when the
 * deck has none. `ready` once every regular card has been played and no card
 * is in play. The prompt is given only once the finale has started.
 */
async function readFinale(tx: Tx, gameId: number, state: CardDrawGame | undefined) {
  const [card] = await tx
    .select({ cardNumber: cardDrawCardsTable.cardNumber, question: questionsTable })
    .from(cardDrawCardsTable)
    .leftJoin(questionsTable, eq(cardDrawCardsTable.questionId, questionsTable.id))
    .where(and(eq(cardDrawCardsTable.gameId, gameId), eq(cardDrawCardsTable.isFinale, true)));
  if (!card) return null;

  const [unplayed] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(cardDrawCardsTable)
    .leftJoin(cardDrawRoundsTable, eq(cardDrawRoundsTable.cardId, cardDrawCardsTable.id))
    .where(and(
      eq(cardDrawCardsTable.gameId, gameId),
      eq(cardDrawCardsTable.isFinale, false),
      isNull(cardDrawRoundsTable.id),
    ));

  const startedAt = state?.finaleStartedAt ?? null;
  return {
    cardNumber: card.cardNumber,
    ready: startedAt === null
      && (unplayed?.count ?? 0) === 0
      && state?.deckFrozenAt != null
      && state.phase === "waiting_for_draw",
    startedAt,
    question: startedAt !== null ? cardDrawPrompt(card.question) : null,
  };
}

/**
 * Start the grand finale. Refused until every regular card has been played
 * and put away. Asked again once it has started, it changes nothing. Scores
 * are not touched: nothing about the finale is ever scored.
 */
async function startFinale(
  tx: Tx,
  gameId: number,
  state: CardDrawGame,
): Promise<Refusal | { kind: "ok"; view: CardDrawHostView }> {
  const finale = await readFinale(tx, gameId, state);
  if (!finale) return REFUSED.finaleMissing;
  if (finale.startedAt === null) {
    if (!finale.ready) return REFUSED.finaleTooEarly;
    await tx
      .update(cardDrawGamesTable)
      .set({ finaleStartedAt: sql`clock_timestamp()` })
      .where(eq(cardDrawGamesTable.gameId, gameId));
    await saveState(tx, gameId, {});
  }
  return { kind: "ok", view: await buildHostView(tx, gameId) };
}

/**
 * The shared host screen. While a card is open or locked it carries the
 * prompt and who has responded — never what anyone answered or points for
 * this card. Once the card is revealed it also carries each player's response
 * or pass and award. The official answer is never part of it.
 *
 * Standings are the players' existing totals, which change only at Reveal, so
 * they do not move while a card is in play and always match final results.
 * Players removed from the game are left out throughout.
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
    // The finale card is not drawn: it is not on the grid.
    .where(and(eq(cardDrawCardsTable.gameId, gameId), eq(cardDrawCardsTable.isFinale, false)))
    .orderBy(asc(cardDrawCardsTable.cardNumber));

  const active = state?.activeRoundId != null
    ? await loadRound(tx, gameId, state.activeRoundId)
    : undefined;

  const finale = await readFinale(tx, gameId, state);

  const submissions = active
    ? await tx
        .select({
          userId: cardDrawSubmissionsTable.userId,
          userName: usersTable.name,
          submittedAt: cardDrawSubmissionsTable.submittedAt,
        })
        .from(cardDrawSubmissionsTable)
        .innerJoin(usersTable, eq(cardDrawSubmissionsTable.userId, usersTable.id))
        .innerJoin(gameParticipantsTable, and(
          eq(gameParticipantsTable.gameId, cardDrawSubmissionsTable.gameId),
          eq(gameParticipantsTable.userId, cardDrawSubmissionsTable.userId),
        ))
        .where(eq(cardDrawSubmissionsTable.roundId, active.round.id))
        .orderBy(asc(cardDrawSubmissionsTable.submittedAt), asc(cardDrawSubmissionsTable.id))
    : [];

  // The reveal board: one line per player scored at Reveal, in joining order.
  const results = active?.round.revealedAt
    ? await tx
        .select({
          userId: cardDrawAwardsTable.userId,
          userName: usersTable.name,
          submittedAnswer: sql<string>`coalesce(${cardDrawSubmissionsTable.submittedAnswer}, ${CARD_DRAW_PASS})`,
          predictedAnswer: cardDrawSubmissionsTable.predictedAnswer,
          isCorrect: cardDrawAwardsTable.isCorrect,
          points: cardDrawAwardsTable.points,
        })
        .from(cardDrawAwardsTable)
        .innerJoin(usersTable, eq(cardDrawAwardsTable.userId, usersTable.id))
        .innerJoin(gameParticipantsTable, and(
          eq(gameParticipantsTable.gameId, cardDrawAwardsTable.gameId),
          eq(gameParticipantsTable.userId, cardDrawAwardsTable.userId),
        ))
        .leftJoin(cardDrawSubmissionsTable, and(
          eq(cardDrawSubmissionsTable.roundId, cardDrawAwardsTable.roundId),
          eq(cardDrawSubmissionsTable.userId, cardDrawAwardsTable.userId),
        ))
        .where(eq(cardDrawAwardsTable.roundId, active.round.id))
        .orderBy(asc(gameParticipantsTable.joinedAt), asc(gameParticipantsTable.id))
    : null;

  const participants = await tx
    .select({
      userId: gameParticipantsTable.userId,
      userName: usersTable.name,
      totalPoints: gameParticipantsTable.totalScore,
    })
    .from(gameParticipantsTable)
    .innerJoin(usersTable, eq(gameParticipantsTable.userId, usersTable.id))
    .where(eq(gameParticipantsTable.gameId, gameId))
    .orderBy(asc(gameParticipantsTable.joinedAt), asc(gameParticipantsTable.id));

  // A prediction card: who it is about and whether their answer is in. What
  // they picked, what they predicted and how the others guessed are worked
  // out only once the card is revealed, from the players scored at Reveal.
  let prediction = null;
  if (active?.question && isCardDrawPrediction(active.question)) {
    const voided = active.round.voidedAt !== null;
    let outcome = null;
    if (results && !voided) {
      const sent = await tx
        .select({
          userId: cardDrawSubmissionsTable.userId,
          answer: cardDrawSubmissionsTable.submittedAnswer,
          predictedAnswer: cardDrawSubmissionsTable.predictedAnswer,
        })
        .from(cardDrawSubmissionsTable)
        .where(eq(cardDrawSubmissionsTable.roundId, active.round.id));
      const scoredAtReveal = await tx
        .select({ userId: cardDrawAwardsTable.userId })
        .from(cardDrawAwardsTable)
        .where(eq(cardDrawAwardsTable.roundId, active.round.id));
      outcome = scoreCardDrawPrediction({
        choices: cardDrawPredictionChoices(active.question),
        featuredUserId: active.round.featuredUserId,
        playerIds: scoredAtReveal.map((row) => row.userId),
        submissions: sent,
      });
    }
    prediction = {
      featuredUserId: active.round.featuredUserId,
      featuredName: await featuredNameOf(tx, active.round),
      featuredAnswered: await featuredAnswerIsIn(tx, active.round),
      voided,
      featuredAnswer: outcome?.featuredAnswer ?? null,
      featuredPrediction: outcome?.featuredPrediction ?? null,
      tally: outcome?.tally ?? null,
      topChoices: outcome?.topChoices ?? null,
    };
  }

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
          openedAt: active.round.openedAt,
          lockedAt: active.round.lockedAt,
          revealedAt: active.round.revealedAt,
          submissions,
          // Null until Reveal: nothing here says what anyone answered.
          results,
          prediction,
          // A dare or story card: who performed it, once it is awarded.
          performance: active.question && isCardDrawPerformance(active.question)
            ? {
                performerUserId: active.round.performerUserId,
                performerName: await performerNameOf(tx, active.round),
                points: await performerPointsOf(tx, active.round),
              }
            : null,
        }
      : null,
    standings: rankCardDrawStandings(participants),
    finale: finale
      ? {
          cardNumber: finale.cardNumber,
          ready: finale.ready,
          startedAt: finale.startedAt,
          question: finale.question,
        }
      : null,
  }));
}

/**
 * One player's screen: the prompt and their own response, and nothing anyone
 * else sent. A player who sent nothing before the lock is shown as having
 * passed. Once the host has revealed the card it also carries the player's
 * own award for it, their own total, and the standings — every player's
 * name, total and rank, as on the shared screen. Never the official answer,
 * and never what another player answered.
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
        .select({
          submittedAnswer: cardDrawSubmissionsTable.submittedAnswer,
          predictedAnswer: cardDrawSubmissionsTable.predictedAnswer,
        })
        .from(cardDrawSubmissionsTable)
        .where(and(
          eq(cardDrawSubmissionsTable.roundId, active.round.id),
          eq(cardDrawSubmissionsTable.userId, userId),
        ))
    : [];

  // A prediction card: this player's part in it, and whose answer is guessed.
  const prediction = active?.question && isCardDrawPrediction(active.question)
    ? {
        role: active.round.featuredUserId === userId ? "featured" as const : "guesser" as const,
        featuredName: await featuredNameOf(tx, active.round),
      }
    : null;

  // A phone hears of the finale only once every regular card is done, and
  // gets its question only once the host has started it.
  const finale = await readFinale(tx, gameId, state);

  // Only after Reveal, and only this player's own line and total.
  const [award] = active?.round.revealedAt
    ? await tx
        .select({
          points: cardDrawAwardsTable.points,
          totalScore: gameParticipantsTable.totalScore,
        })
        .from(cardDrawAwardsTable)
        .innerJoin(gameParticipantsTable, and(
          eq(gameParticipantsTable.gameId, cardDrawAwardsTable.gameId),
          eq(gameParticipantsTable.userId, cardDrawAwardsTable.userId),
        ))
        .where(and(
          eq(cardDrawAwardsTable.roundId, active.round.id),
          eq(cardDrawAwardsTable.userId, userId),
        ))
    : [];

  // Only after Reveal: the standings, as the shared screen has them. A name,
  // a total and a rank for each player — no ids, and nothing anyone answered.
  const standings = active?.round.revealedAt
    ? rankCardDrawStandings(await tx
        .select({
          userId: gameParticipantsTable.userId,
          userName: usersTable.name,
          totalPoints: gameParticipantsTable.totalScore,
        })
        .from(gameParticipantsTable)
        .innerJoin(usersTable, eq(gameParticipantsTable.userId, usersTable.id))
        .where(eq(gameParticipantsTable.gameId, gameId))
        .orderBy(asc(gameParticipantsTable.joinedAt), asc(gameParticipantsTable.id)))
        .map((line) => ({
          rank: line.rank,
          name: line.userName,
          points: line.totalPoints,
          isYou: line.userId === userId,
        }))
    : null;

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
          predictedAnswer: own?.predictedAnswer ?? null,
          prediction,
          // A dare or story card: who performed it and what the host gave
          // them, once it is awarded. Every phone shows it.
          performance: active.question && isCardDrawPerformance(active.question)
            ? {
                performerName: await performerNameOf(tx, active.round),
                isPerformer: active.round.performerUserId === userId,
                points: await performerPointsOf(tx, active.round),
              }
            : null,
          result: award ? { points: award.points, totalScore: award.totalScore } : null,
          standings,
        }
      : null,
    finale: finale && (finale.ready || finale.startedAt !== null)
      ? { started: finale.startedAt !== null, question: finale.question }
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
        isFinale: cardDrawCardsTable.isFinale,
        question: questionsTable,
      })
      .from(cardDrawCardsTable)
      .leftJoin(questionsTable, eq(cardDrawCardsTable.questionId, questionsTable.id))
      .where(and(
        eq(cardDrawCardsTable.gameId, gameId),
        eq(cardDrawCardsTable.cardNumber, body.data.cardNumber),
      ));
    if (!card) return REFUSED.cardNotFound;

    // The finale card is never a round. Opened early it is refused, and its
    // question stays unseen; once every regular card is done, opening it
    // starts the finale, the same as the Start Grand Finale button.
    if (card.isFinale) return startFinale(tx, gameId, locked.state);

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

    // A prediction card is about the game's featured player as they are
    // right now. The round keeps that, whatever the host picks later.
    let featuredUserId: number | null = null;
    if (isCardDrawPrediction(card.question)) {
      const [featured] = locked.state.featuredParticipantId === null
        ? []
        : await tx
            .select({ userId: gameParticipantsTable.userId })
            .from(gameParticipantsTable)
            .where(and(
              eq(gameParticipantsTable.id, locked.state.featuredParticipantId),
              eq(gameParticipantsTable.gameId, gameId),
            ));
      if (!featured) return REFUSED.featuredPlayerRequired;
      featuredUserId = featured.userId;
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
        featuredUserId,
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
  announceRoundChanged(gameId, outcome.view.revision);
});

// ── Host: start the grand finale ─────────────────────────────────────────────

router.post("/games/:gameId/card-draw/finale", requireAdmin, async (req, res): Promise<void> => {
  const params = CardDrawGameParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const { gameId } = params.data;
  if (!await assertGameOwnership(req, res, gameId)) return;

  const outcome = await db.transaction(async (tx) => {
    const game = await lockGame(tx, gameId);
    if (!game) return REFUSED.notEnabled;
    const locked = await lockLiveState(tx, gameId, game);
    if (locked.kind === "refused") return locked;
    return startFinale(tx, gameId, locked.state);
  });

  if (outcome.kind === "refused") {
    sendRefusal(res, outcome);
    return;
  }
  res.json(outcome.view);
  announceRoundChanged(gameId, outcome.view.revision);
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
      // A dare or story card is performed at the table: no answer, no pass.
      if (active.question && isCardDrawPerformance(active.question)) return REFUSED.performanceNoAnswers;

      let submittedAnswer: string = CARD_DRAW_PASS;
      let predictedAnswer: string | null = null;
      if ("answer" in body.data) {
        if (!active.question) return REFUSED.invalidAnswer;
        const check = checkCardDrawAnswer(active.question, body.data.answer);
        if (!check.ok) {
          return check.reason === "content_filtered" ? REFUSED.contentFiltered : REFUSED.invalidAnswer;
        }
        submittedAnswer = check.answer;

        // On a prediction card the featured player sends two choices as one
        // submission. Nobody else sends a second choice, on any card.
        const second = "predictedAnswer" in body.data ? body.data.predictedAnswer : undefined;
        const featured = isCardDrawPrediction(active.question) && active.round.featuredUserId === userId;
        if (featured) {
          if (second === undefined) return REFUSED.predictionNeedsBoth;
          const secondCheck = checkCardDrawAnswer(active.question, second);
          if (!secondCheck.ok) return REFUSED.invalidAnswer;
          predictedAnswer = secondCheck.answer;
        } else if (second !== undefined) {
          return REFUSED.invalidAnswer;
        }
      }

      const [created] = await tx
        .insert(cardDrawSubmissionsTable)
        .values({
          gameId,
          roundId,
          userId,
          submittedAnswer,
          predictedAnswer,
          submittedAt: sql`clock_timestamp()`,
        })
        .returning();
      const revision = await saveState(tx, gameId, {});
      return { kind: "ok" as const, revision, receipt: toReceipt(active, created!) };
    });

    if (outcome.kind === "refused") {
      if (outcome === REFUSED.contentFiltered) logFlaggedContent("card_draw_answer");
      sendRefusal(res, outcome);
      return;
    }
    // A receipt only: nothing here says whether the answer was right.
    res.status(201).json(outcome.receipt);
    announceRoundProgress(gameId, outcome.revision);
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
    const body = CardDrawLockBody.safeParse(req.body ?? {});
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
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

      const changed = state.phase === "open";
      if (changed) {
        // A prediction card cannot be scored without the featured player's
        // own answer. The host either keeps waiting or says to void it.
        const active = await loadRound(tx, gameId, roundId);
        // A dare or story card is never locked: the host awards it instead.
        if (active?.question && isCardDrawPerformance(active.question)) return REFUSED.performanceAwardRequired;
        if (
          active?.question
          && isCardDrawPrediction(active.question)
          && body.data.voidWithoutFeaturedAnswer !== true
          && !await featuredAnswerIsIn(tx, active.round)
        ) {
          return REFUSED.featuredAnswerMissing;
        }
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
      return { kind: "ok" as const, changed, view: await buildHostView(tx, gameId) };
    });

    if (outcome.kind === "refused") {
      sendRefusal(res, outcome);
      return;
    }
    res.json(outcome.view);
    if (outcome.changed) announceRoundChanged(gameId, outcome.view.revision);
  },
);

// ── Host: reveal and score ───────────────────────────────────────────────────

router.post(
  "/games/:gameId/card-draw/rounds/:roundId/reveal",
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
        // A dare or a story is never locked: it waits for the host's award.
        const open = await loadRound(tx, gameId, roundId);
        if (open?.question && isCardDrawPerformance(open.question)) return REFUSED.performanceAwardRequired;
        return REFUSED.roundNotLocked;
      }

      // Only a locked card is scored. Once it is revealed the awards and
      // totals are in place, so a retry or a second tap skips straight to
      // the same board and scores nothing again.
      const changed = state.phase === "locked";
      if (changed) {
        const active = await loadRound(tx, gameId, roundId);
        if (!active) return REFUSED.roundNotCurrent;
        if (!active.question) return REFUSED.cardNotPlayable;
        if (isCardDrawPerformance(active.question)) return REFUSED.performanceAwardRequired;
        const question = active.question;

        // Everyone in the game right now is scored. The shared lock on the
        // game row keeps players from joining or being removed meanwhile.
        const players = await tx
          .select({ userId: gameParticipantsTable.userId })
          .from(gameParticipantsTable)
          .where(eq(gameParticipantsTable.gameId, gameId));
        const submissions = await tx
          .select({
            userId: cardDrawSubmissionsTable.userId,
            submittedAnswer: cardDrawSubmissionsTable.submittedAnswer,
            predictedAnswer: cardDrawSubmissionsTable.predictedAnswer,
            submittedAt: cardDrawSubmissionsTable.submittedAt,
          })
          .from(cardDrawSubmissionsTable)
          .where(eq(cardDrawSubmissionsTable.roundId, roundId));
        const submissionByUser = new Map(submissions.map((row) => [row.userId, row]));

        // A prediction card is scored from what was sent, with no answer key.
        const prediction = isCardDrawPrediction(question)
          ? scoreCardDrawPrediction({
              choices: cardDrawPredictionChoices(question),
              featuredUserId: active.round.featuredUserId,
              playerIds: players.map((player) => player.userId),
              submissions: submissions.map((row) => ({
                userId: row.userId,
                answer: row.submittedAnswer,
                predictedAnswer: row.predictedAnswer,
              })),
            })
          : null;
        const voided = prediction?.voided === true;

        // A player who sent nothing passed. One point for a fully correct
        // response, nothing for anything else.
        const scored: Array<{
          userId: number;
          answer: string;
          answeredAt: Date;
          isCorrect: boolean | null;
          points: number;
        }> = [];
        for (const player of players) {
          const submission = submissionByUser.get(player.userId);
          const sent = submission?.submittedAnswer ?? CARD_DRAW_PASS;
          const answeredAt = submission?.submittedAt ?? active.round.lockedAt!;
          if (prediction) {
            const earned = prediction.winners.has(player.userId);
            // What the featured player is scored on is their prediction, so
            // that is what their line in final results shows.
            const featured = player.userId === active.round.featuredUserId;
            scored.push({
              userId: player.userId,
              answer: featured && sent !== CARD_DRAW_PASS ? submission?.predictedAnswer ?? CARD_DRAW_PASS : sent,
              answeredAt,
              // On a voided card nobody was right or wrong.
              isCorrect: voided ? null : earned,
              points: earned ? CARD_DRAW_POINTS : 0,
            });
            continue;
          }
          const isCorrect = await isCardDrawAnswerCorrect(question, sent);
          scored.push({
            userId: player.userId,
            answer: sent,
            answeredAt,
            isCorrect,
            points: isCorrect ? CARD_DRAW_POINTS : 0,
          });
        }

        if (scored.length > 0) {
          await tx.insert(cardDrawAwardsTable).values(scored.map((line) => ({
            gameId,
            roundId,
            userId: line.userId,
            points: line.points,
            isCorrect: line.isCorrect,
            awardedAt: sql`clock_timestamp()`,
          })));

          // The same outcome in the form final results, question stats, the
          // player's review and the CSV already read, so those keep working
          // for a Card Draw game without a second way of counting. A voided
          // card is left out: it was never a question anyone could get right.
          if (!voided) {
            await tx.insert(answersTable).values(scored.map((line) => ({
              userId: line.userId,
              gameId,
              questionId: question.id,
              userAnswer: line.answer,
              isCorrect: line.isCorrect === true,
              pointsEarned: line.points,
              answeredAt: line.answeredAt,
            })));
          }

          const winners = scored.filter((line) => line.points > 0).map((line) => line.userId);
          if (winners.length > 0) {
            await tx
              .update(gameParticipantsTable)
              .set({ totalScore: sql`${gameParticipantsTable.totalScore} + ${CARD_DRAW_POINTS}` })
              .where(and(
                eq(gameParticipantsTable.gameId, gameId),
                inArray(gameParticipantsTable.userId, winners),
              ));
          }
        }

        await tx
          .update(cardDrawRoundsTable)
          .set(voided
            ? { revealedAt: sql`clock_timestamp()`, voidedAt: sql`clock_timestamp()` }
            : { revealedAt: sql`clock_timestamp()` })
          .where(and(eq(cardDrawRoundsTable.id, roundId), eq(cardDrawRoundsTable.gameId, gameId)));
        await saveState(tx, gameId, { phase: "revealed" });
      }
      return { kind: "ok" as const, changed, view: await buildHostView(tx, gameId) };
    });

    if (outcome.kind === "refused") {
      sendRefusal(res, outcome);
      return;
    }
    res.json(outcome.view);
    if (outcome.changed) announceRoundChanged(gameId, outcome.view.revision);
  },
);

// ── Host: award a dare or story card ─────────────────────────────────────────

router.post(
  "/games/:gameId/card-draw/rounds/:roundId/award",
  requireAdmin,
  async (req, res): Promise<void> => {
    const params = CardDrawRoundParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const body = CardDrawAwardBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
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
      const active = await loadRound(tx, gameId, roundId);
      if (!active) return REFUSED.roundNotCurrent;
      if (!active.question || !isCardDrawPerformance(active.question)) return REFUSED.performanceNotThisCard;
      const question = active.question;

      // Only an open card is awarded. Once it is revealed the award and the
      // total are in place, so a retry or a second tap — whatever it asks
      // for — gets the same board and scores nothing again.
      const changed = state.phase === "open";
      if (changed) {
        // The shared lock on the game row keeps players from joining or
        // being removed meanwhile.
        const players = await tx
          .select({ userId: gameParticipantsTable.userId })
          .from(gameParticipantsTable)
          .where(eq(gameParticipantsTable.gameId, gameId));
        const performerId = body.data.userId;
        if (!players.some((player) => player.userId === performerId)) return REFUSED.performerNotFound;
        // From 0 (a pass) to 5, as the host chose. The body is already checked.
        const points = body.data.points;

        // One line per player, so the board lists everyone: the performer
        // with what the host gave, and everyone else with nothing — they were
        // neither right nor wrong.
        await tx.insert(cardDrawAwardsTable).values(players.map((player) => ({
          gameId,
          roundId,
          userId: player.userId,
          points: player.userId === performerId ? points : 0,
          isCorrect: player.userId === performerId ? points > 0 : null,
          awardedAt: sql`clock_timestamp()`,
        })));

        // The performer's outcome in the form final results, question stats,
        // the player's review and the CSV already read. Nobody else has one:
        // the card was never theirs to score on.
        await tx.insert(answersTable).values({
          userId: performerId,
          gameId,
          questionId: question.id,
          userAnswer: COPY.cardDraw.performedAnswer,
          isCorrect: points > 0,
          pointsEarned: points,
          answeredAt: sql`clock_timestamp()`,
        });

        if (points > 0) {
          await tx
            .update(gameParticipantsTable)
            .set({ totalScore: sql`${gameParticipantsTable.totalScore} + ${points}` })
            .where(and(
              eq(gameParticipantsTable.gameId, gameId),
              eq(gameParticipantsTable.userId, performerId),
            ));
        }

        await tx
          .update(cardDrawRoundsTable)
          .set({
            performerUserId: performerId,
            lockedAt: sql`clock_timestamp()`,
            revealedAt: sql`clock_timestamp()`,
          })
          .where(and(eq(cardDrawRoundsTable.id, roundId), eq(cardDrawRoundsTable.gameId, gameId)));
        await saveState(tx, gameId, { phase: "revealed" });
      } else if (state.phase !== "revealed") {
        return REFUSED.roundNotCurrent;
      }
      return { kind: "ok" as const, changed, view: await buildHostView(tx, gameId) };
    });

    if (outcome.kind === "refused") {
      sendRefusal(res, outcome);
      return;
    }
    res.json(outcome.view);
    if (outcome.changed) announceRoundChanged(gameId, outcome.view.revision);
  },
);

// ── Host: draw next ──────────────────────────────────────────────────────────

router.post(
  "/games/:gameId/card-draw/rounds/:roundId/draw-next",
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

      const changed = state.activeRoundId === roundId;
      if (changed) {
        if (state.phase !== "revealed") return REFUSED.roundNotRevealed;
        await closeRound(tx, gameId, roundId);
      } else {
        // Not the card in play. If it is a card of this game that was already
        // put away, a repeated tap changes nothing and succeeds.
        const [round] = await tx
          .select({ closedAt: cardDrawRoundsTable.closedAt })
          .from(cardDrawRoundsTable)
          .where(and(eq(cardDrawRoundsTable.id, roundId), eq(cardDrawRoundsTable.gameId, gameId)));
        if (!round?.closedAt) return REFUSED.roundNotCurrent;
      }
      return { kind: "ok" as const, changed, view: await buildHostView(tx, gameId) };
    });

    if (outcome.kind === "refused") {
      sendRefusal(res, outcome);
      return;
    }
    res.json(outcome.view);
    if (outcome.changed) announceRoundChanged(gameId, outcome.view.revision);
  },
);

// ── Host: finish ─────────────────────────────────────────────────────────────

router.post("/games/:gameId/card-draw/finish", requireAdmin, async (req, res): Promise<void> => {
  const params = CardDrawGameParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const body = CardDrawFinishBody.safeParse(req.body ?? {});
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  const { gameId } = params.data;
  if (!await assertGameOwnership(req, res, gameId)) return;

  const outcome = await db.transaction(async (tx) => {
    // Ending the game changes the game row itself, so this takes it
    // exclusively — still before the state row, like every other write.
    const [game] = await tx
      .select({ status: gamesTable.status, playMode: gamesTable.playMode })
      .from(gamesTable)
      .where(eq(gamesTable.id, gameId))
      .for("update");
    if (!game || game.playMode !== "card_draw") return REFUSED.notEnabled;

    const [state] = await tx
      .select()
      .from(cardDrawGamesTable)
      .where(eq(cardDrawGamesTable.gameId, gameId))
      .for("update");

    const cardCounts = async () => {
      // The finale card is never drawn, so it is neither played nor unplayed.
      const [cards] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(cardDrawCardsTable)
        .where(and(eq(cardDrawCardsTable.gameId, gameId), eq(cardDrawCardsTable.isFinale, false)));
      const [played] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(cardDrawRoundsTable)
        .where(eq(cardDrawRoundsTable.gameId, gameId));
      const playedCards = played?.count ?? 0;
      return { playedCards, unplayedCards: (cards?.count ?? 0) - playedCards };
    };
    const finished = async (justNow: boolean, closedRevision: number | null = null) => ({
      kind: "ok" as const,
      justNow,
      // Set when finishing also put a revealed card away.
      closedRevision,
      result: CardDrawFinishResultSchema.parse({ gameId, status: "completed", ...(await cardCounts()) }),
    });

    // Finished already: a repeated tap gets the same answer.
    if (game.status === "completed") return finished(false);
    if (game.status !== "active") return REFUSED.gameNotLive;

    // A card that is open or locked has not been scored. It has to be
    // revealed first, so no answer is ever dropped by ending the game.
    if (state && (state.phase === "open" || state.phase === "locked")) return REFUSED.finishRoundInPlay;

    const { unplayedCards } = await cardCounts();
    if (unplayedCards > 0 && body.data.confirmEarlyFinish !== true) {
      return refuse(409, "finish_needs_confirmation", COPY.cardDraw.finishNeedsConfirmation, { unplayedCards });
    }

    // Put the revealed card away, so the game ends between rounds.
    const closedRevision = state?.phase === "revealed" && state.activeRoundId != null
      ? await closeRound(tx, gameId, state.activeRoundId)
      : null;

    // Same as ending any game: completed, and its room code freed for reuse.
    await tx
      .update(gamesTable)
      .set({ status: "completed", accessCode: null })
      .where(eq(gamesTable.id, gameId));
    return finished(true, closedRevision);
  });

  if (outcome.kind === "refused") {
    sendRefusal(res, outcome);
    return;
  }
  const result: CardDrawFinishResult = outcome.result;
  res.json(result);
  if (outcome.closedRevision !== null) announceRoundChanged(gameId, outcome.closedRevision);
  if (outcome.justNow) safeEmit(`game:${gameId}`, "game:ended", { gameId });
});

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
