/**
 * Card Draw setup: opting a draft game in, numbering its cards, and the
 * lobby the host shows while players join.
 *
 *   GET /card-draw/availability            is setup switched on, and starting
 *   GET /games/:gameId/card-draw/deck      the game's cards, for its editor
 *   PUT /games/:gameId/card-draw/deck      opt in or out, and number the cards
 *   GET /games/:gameId/card-draw/lobby     room code, cards and who has joined
 *   PUT /games/:gameId/card-draw/featured-player   who prediction cards are about
 *   POST /games/:gameId/card-draw/players/:userId/rejoin-code   a one-time code for a player who lost their place
 *
 * All six are for the game's own host.
 *
 * Card Draw is off unless the server's environment switches it on:
 *   CARD_DRAW_SETUP_ENABLED=true    hosts may opt in and number cards
 *   CARD_DRAW_LAUNCH_ENABLED=true   a Card Draw game may be started
 * With setup off, nothing here changes a game. With launch off, a Card Draw
 * game stays a draft however it is asked to start.
 *
 * The deck is a mapping from the number printed on a physical card to one of
 * the game's questions. It can be changed freely while the game is a draft.
 * Starting the game fixes it for good (freezeCardDrawDeck, called from the
 * game update route), and from then on these routes refuse to change it.
 *
 * A Card Draw game is Host only: the host runs the cards and is never a
 * player, so only the phones that joined appear in the lobby and standings.
 *
 * A deck with a prediction card needs a featured player: one of the players
 * who joined, picked by participant id in the lobby. The game cannot start
 * without one, and the choice can change between cards, never during one.
 *
 * One card of the deck may be its grand finale: kept for the end of the
 * game, shown to everyone and never scored. It is not one of the lobby's
 * card numbers, and a prediction card there needs no featured player.
 *
 * Nothing here carries an answer key, a response or a score.
 */

import { Router, type IRouter } from "express";
import { and, asc, eq, inArray, notInArray, sql } from "drizzle-orm";
import {
  db,
  gamesTable,
  usersTable,
  questionsTable,
  gameParticipantsTable,
  cardDrawCardsTable,
  cardDrawGamesTable,
  cardDrawRejoinCodesTable,
} from "@workspace/db";
import {
  CardDrawGameParams,
  CardDrawDeckBody,
  CardDrawFeaturedPlayerBody,
  CardDrawDeckSchema,
  CardDrawLobbySchema,
  CardDrawAvailabilitySchema,
  CardDrawRejoinCodeParams,
  CardDrawRejoinCodeSchema,
  type CardDrawDeck,
  type CardDrawLobby,
} from "@workspace/api-zod";
import { COPY } from "@workspace/copy";
import { requireAdmin } from "../middleware/requireAdmin.ts";
import { assertGameOwnership } from "../lib/assertGameOwnership.ts";
import { decodeHtml } from "../lib/decodeHtml.ts";
import { CARD_DRAW_REJOIN_CODE_TTL_MS, hashRejoinCode, newRejoinCode } from "../lib/cardDrawRejoin.ts";
import {
  CARD_DRAW_MAX_CARDS,
  CARD_DRAW_MAX_CARD_NUMBER,
  CARD_DRAW_PERFORMANCE_TYPES,
  CARD_DRAW_PREDICTION_TYPE,
  cardDrawAvailability,
  checkCardDrawDeck,
  isPlayableCardDrawQuestion,
} from "../lib/cardDraw.ts";

const router: IRouter = Router();

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** A request that was understood and turned down, with the wording to show. */
export type CardDrawSetupRefusal = {
  cardDrawRefusal: true;
  status: number;
  code: string;
  error: string;
  extra?: Record<string, unknown>;
};

export function refuse(status: number, code: string, error: string, extra?: Record<string, unknown>): CardDrawSetupRefusal {
  return { cardDrawRefusal: true, status, code, error, ...(extra ? { extra } : {}) };
}

export function isCardDrawSetupRefusal(value: unknown): value is CardDrawSetupRefusal {
  return typeof value === "object" && value !== null && (value as { cardDrawRefusal?: unknown }).cardDrawRefusal === true;
}

// One consistent picture of the game, however many reads it takes.
const SNAPSHOT = { isolationLevel: "repeatable read", accessMode: "read only" } as const;

// ── The deck ─────────────────────────────────────────────────────────────────

export async function isDeckFrozen(tx: Tx, gameId: number): Promise<boolean> {
  const [state] = await tx
    .select({ deckFrozenAt: cardDrawGamesTable.deckFrozenAt })
    .from(cardDrawGamesTable)
    .where(eq(cardDrawGamesTable.gameId, gameId));
  return state?.deckFrozenAt != null;
}

/**
 * The question kept for a game's grand finale, or null when its deck has
 * none. That question is never drawn, answered on a phone or scored, so it
 * is left out of results and statistics. Null for a game that is not a Card
 * Draw game.
 */
export async function readFinaleQuestionId(gameId: number): Promise<number | null> {
  const [card] = await db
    .select({ questionId: cardDrawCardsTable.questionId })
    .from(cardDrawCardsTable)
    .innerJoin(gamesTable, eq(gamesTable.id, cardDrawCardsTable.gameId))
    .where(and(
      eq(cardDrawCardsTable.gameId, gameId),
      eq(cardDrawCardsTable.isFinale, true),
      eq(gamesTable.playMode, "card_draw"),
    ));
  return card?.questionId ?? null;
}

/** The game's question cards, lowest number first. */
async function readCards(
  tx: Tx,
  gameId: number,
): Promise<Array<{ id: number; cardNumber: number; questionId: number; isFinale: boolean }>> {
  const cards = await tx
    .select({
      id: cardDrawCardsTable.id,
      cardNumber: cardDrawCardsTable.cardNumber,
      questionId: cardDrawCardsTable.questionId,
      isFinale: cardDrawCardsTable.isFinale,
    })
    .from(cardDrawCardsTable)
    .where(eq(cardDrawCardsTable.gameId, gameId))
    .orderBy(asc(cardDrawCardsTable.cardNumber));
  return cards.flatMap((card) => (card.questionId === null ? [] : [{ ...card, questionId: card.questionId }]));
}

/**
 * What the game's editor needs. The questions are listed, without their
 * answers, only while the deck can still be changed: once the game is live
 * its screen is shared with the room, and unplayed cards stay unseen.
 */
export async function readDeck(
  tx: Tx,
  game: { id: number; status: string; playMode: string },
): Promise<CardDrawDeck> {
  const editable = game.status === "waiting" && !(await isDeckFrozen(tx, game.id));
  const cards = await readCards(tx, game.id);
  const questions = editable
    ? await tx
        .select({
          id: questionsTable.id,
          questionText: questionsTable.questionText,
          questionType: questionsTable.questionType,
          options: questionsTable.options,
        })
        .from(questionsTable)
        .where(eq(questionsTable.gameId, game.id))
        .orderBy(asc(questionsTable.orderIndex), asc(questionsTable.id))
    : [];

  return CardDrawDeckSchema.parse({
    gameId: game.id,
    enabled: game.playMode === "card_draw",
    editable,
    maxCards: CARD_DRAW_MAX_CARDS,
    maxCardNumber: CARD_DRAW_MAX_CARD_NUMBER,
    cards: cards.map(({ cardNumber, questionId }) => ({ cardNumber, questionId })),
    finaleCardNumber: cards.find((card) => card.isFinale)?.cardNumber ?? null,
    questions: questions.map((question) => ({
      questionId: question.id,
      questionText: decodeHtml(question.questionText),
      questionType: question.questionType,
      playable: isPlayableCardDrawQuestion(question),
    })),
  });
}

/**
 * The game's featured player, by participant id: null when none is chosen or
 * the one chosen is no longer in this game.
 */
async function readFeaturedParticipantId(tx: Tx, gameId: number): Promise<number | null> {
  const [featured] = await tx
    .select({ id: gameParticipantsTable.id })
    .from(cardDrawGamesTable)
    .innerJoin(gameParticipantsTable, and(
      eq(gameParticipantsTable.id, cardDrawGamesTable.featuredParticipantId),
      eq(gameParticipantsTable.gameId, cardDrawGamesTable.gameId),
    ))
    .where(eq(cardDrawGamesTable.gameId, gameId));
  return featured?.id ?? null;
}

/**
 * Fix a Card Draw game's deck as it starts. Called by the game update route
 * inside its transaction, with the game row locked, when a Card Draw game
 * goes live. Returns a refusal when the game cannot start; otherwise the
 * deck is frozen from here on.
 */
export async function freezeCardDrawDeck(tx: Tx, gameId: number): Promise<CardDrawSetupRefusal | null> {
  if (!cardDrawAvailability().launch) {
    return refuse(409, "card_draw_launch_unavailable", COPY.cardDraw.launchUnavailable);
  }

  const cards = await tx
    .select({
      cardNumber: cardDrawCardsTable.cardNumber,
      isFinale: cardDrawCardsTable.isFinale,
      questionType: questionsTable.questionType,
      options: questionsTable.options,
    })
    .from(cardDrawCardsTable)
    .leftJoin(questionsTable, eq(cardDrawCardsTable.questionId, questionsTable.id))
    .where(eq(cardDrawCardsTable.gameId, gameId))
    .orderBy(asc(cardDrawCardsTable.cardNumber));
  // The finale card is not drawn, so a deck needs a card besides it.
  if (cards.every((card) => card.isFinale)) return refuse(409, "card_draw_deck_empty", COPY.cardDraw.deckEmpty);

  const unplayable = cards
    .filter((card) => card.questionType === null
      || !isPlayableCardDrawQuestion({ questionType: card.questionType, options: card.options }))
    .map((card) => card.cardNumber);
  if (unplayable.length > 0) {
    return refuse(409, "card_type_not_supported", COPY.cardDraw.cardTypeNotSupported, { cardNumbers: unplayable });
  }

  // A deck with a prediction card is about one of the players who joined.
  // The finale is answered aloud and never scored, so it needs nobody.
  if (cards.some((card) => !card.isFinale && card.questionType === CARD_DRAW_PREDICTION_TYPE)
    && await readFeaturedParticipantId(tx, gameId) === null) {
    return refuse(409, "featured_player_required", COPY.cardDraw.featuredPlayerRequired);
  }

  // The first start sets the time; a later one leaves it as it was.
  await tx
    .insert(cardDrawGamesTable)
    .values({ gameId, deckFrozenAt: new Date() })
    .onConflictDoUpdate({
      target: cardDrawGamesTable.gameId,
      set: { deckFrozenAt: sql`COALESCE(${cardDrawGamesTable.deckFrozenAt}, now())` },
    });
  return null;
}

// ── Routes ───────────────────────────────────────────────────────────────────

router.get("/card-draw/availability", requireAdmin, (_req, res): void => {
  res.json(CardDrawAvailabilitySchema.parse(cardDrawAvailability()));
});

router.get("/games/:gameId/card-draw/deck", requireAdmin, async (req, res): Promise<void> => {
  const params = CardDrawGameParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const { gameId } = params.data;
  if (!await assertGameOwnership(req, res, gameId)) return;

  const deck = await db.transaction(async (tx) => {
    const [game] = await tx
      .select({ id: gamesTable.id, status: gamesTable.status, playMode: gamesTable.playMode })
      .from(gamesTable)
      .where(eq(gamesTable.id, gameId));
    if (!game) return null;
    // With setup off, only a game that already uses Card Draw has a deck.
    if (!cardDrawAvailability().setup && game.playMode !== "card_draw") return null;
    return readDeck(tx, game);
  }, SNAPSHOT);

  if (!deck) {
    res.status(404).json({ error: COPY.cardDraw.unavailable, code: "card_draw_unavailable" });
    return;
  }
  res.json(deck);
});

router.put("/games/:gameId/card-draw/deck", requireAdmin, async (req, res): Promise<void> => {
  const params = CardDrawGameParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const { gameId } = params.data;
  if (!cardDrawAvailability().setup) {
    res.status(404).json({ error: COPY.cardDraw.unavailable, code: "card_draw_unavailable" });
    return;
  }
  const body = CardDrawDeckBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  if (!await assertGameOwnership(req, res, gameId)) return;

  const { enabled, cards, finaleCardNumber } = body.data;
  // The finale has to be one of the cards being saved.
  if (finaleCardNumber != null && !cards.some((card) => card.cardNumber === finaleCardNumber)) {
    res.status(400).json({ error: COPY.cardDraw.finaleNotInDeck, code: "finale_not_in_deck" });
    return;
  }
  const problem = checkCardDrawDeck(cards);
  if (problem) {
    const refusal = problem.reason === "too_many_cards"
      ? refuse(400, problem.reason, COPY.cardDraw.tooManyCards(CARD_DRAW_MAX_CARDS))
      : problem.reason === "invalid_card_number"
        ? refuse(400, problem.reason, COPY.cardDraw.invalidCardNumber(CARD_DRAW_MAX_CARD_NUMBER), { cardNumbers: problem.cardNumbers })
        : problem.reason === "duplicate_card_number"
          ? refuse(400, problem.reason, COPY.cardDraw.duplicateCardNumber, { cardNumbers: problem.cardNumbers })
          : refuse(400, problem.reason, COPY.cardDraw.duplicateCardQuestion, { questionIds: problem.questionIds });
    res.status(refusal.status).json({ error: refusal.error, code: refusal.code, ...refusal.extra });
    return;
  }

  const outcome = await db.transaction(async (tx) => {
    // The same lock that starting the game takes, so a deck is never changed
    // while the game goes live.
    const [game] = await tx
      .select({
        id: gamesTable.id,
        status: gamesTable.status,
        playMode: gamesTable.playMode,
        hostUserId: gamesTable.hostUserId,
      })
      .from(gamesTable)
      .where(eq(gamesTable.id, gameId))
      .for("update");
    if (!game) return refuse(404, "game_not_found", "Game not found");
    if (game.status !== "waiting" || await isDeckFrozen(tx, gameId)) {
      return refuse(409, "card_draw_deck_frozen", COPY.cardDraw.deckLocked);
    }
    if (enabled && game.hostUserId !== null) {
      return refuse(409, "card_draw_host_plays", COPY.cardDraw.hostAlreadyPlays);
    }
    // A prediction question can only be played as a card, so a game that
    // holds one stays a Card Draw game.
    if (!enabled) {
      const [prediction] = await tx
        .select({ id: questionsTable.id })
        .from(questionsTable)
        .where(and(eq(questionsTable.gameId, gameId), eq(questionsTable.questionType, CARD_DRAW_PREDICTION_TYPE)))
        .limit(1);
      if (prediction) return refuse(409, "card_draw_prediction_questions", COPY.cardDraw.predictionBlocksOptOut);
      // The same goes for dare and story questions.
      const [performance] = await tx
        .select({ id: questionsTable.id })
        .from(questionsTable)
        .where(and(eq(questionsTable.gameId, gameId), inArray(questionsTable.questionType, [...CARD_DRAW_PERFORMANCE_TYPES])))
        .limit(1);
      if (performance) return refuse(409, "card_draw_performance_questions", COPY.cardDraw.performanceBlocksOptOut);
    }

    const questionIds = cards.map((card) => card.questionId);
    const questions = questionIds.length > 0
      ? await tx
          .select({ id: questionsTable.id, questionType: questionsTable.questionType, options: questionsTable.options })
          .from(questionsTable)
          .where(and(eq(questionsTable.gameId, gameId), inArray(questionsTable.id, questionIds)))
      : [];
    const byId = new Map(questions.map((question) => [question.id, question]));
    const missing = questionIds.filter((id) => !byId.has(id));
    if (missing.length > 0) {
      return refuse(400, "card_question_not_found", COPY.cardDraw.cardQuestionNotFound, { questionIds: missing });
    }
    const unplayable = cards
      .filter((card) => !isPlayableCardDrawQuestion(byId.get(card.questionId)!))
      .map((card) => card.cardNumber);
    if (unplayable.length > 0) {
      return refuse(400, "card_type_not_supported", COPY.cardDraw.cardTypeNotSupported, { cardNumbers: unplayable });
    }

    // Cards that stay as they are keep their rows. Only cards that were
    // taken out or changed are removed, and only new ones are added: no round
    // can refer to a card of a game that has never started.
    const existing = await readCards(tx, gameId);
    const wanted = new Set(cards.map((card) => `${card.cardNumber}:${card.questionId}`));
    const kept = existing.filter((card) => wanted.has(`${card.cardNumber}:${card.questionId}`));
    const keptIds = kept.map((card) => card.id);
    await tx
      .delete(cardDrawCardsTable)
      .where(and(
        eq(cardDrawCardsTable.gameId, gameId),
        keptIds.length > 0 ? notInArray(cardDrawCardsTable.id, keptIds) : undefined,
      ));
    const have = new Set(kept.map((card) => `${card.cardNumber}:${card.questionId}`));
    const added = cards.filter((card) => !have.has(`${card.cardNumber}:${card.questionId}`));
    if (added.length > 0) {
      await tx.insert(cardDrawCardsTable).values(
        added.map((card) => ({ gameId, cardNumber: card.cardNumber, questionId: card.questionId })),
      );
    }

    // Which card is the grand finale. Left out of the request, the card that
    // is the finale stays the finale. Otherwise the old choice is cleared
    // first, so the deck never holds two.
    if (finaleCardNumber !== undefined) {
      await tx
        .update(cardDrawCardsTable)
        .set({ isFinale: false })
        .where(and(eq(cardDrawCardsTable.gameId, gameId), eq(cardDrawCardsTable.isFinale, true)));
      if (finaleCardNumber !== null) {
        await tx
          .update(cardDrawCardsTable)
          .set({ isFinale: true })
          .where(and(eq(cardDrawCardsTable.gameId, gameId), eq(cardDrawCardsTable.cardNumber, finaleCardNumber)));
      }
    }

    const playMode = enabled ? "card_draw" as const : "self_paced" as const;
    await tx
      .update(gamesTable)
      // A Card Draw game is Host only.
      .set(enabled ? { playMode, hostPlaysAlong: false } : { playMode })
      .where(eq(gamesTable.id, gameId));

    return readDeck(tx, { id: gameId, status: game.status, playMode });
  });

  if (isCardDrawSetupRefusal(outcome)) {
    res.status(outcome.status).json({ error: outcome.error, code: outcome.code, ...outcome.extra });
    return;
  }
  res.json(outcome);
});

/**
 * The lobby: room code, cards and who has joined, in joining order. The host
 * is not a player in a Card Draw game and is never listed. Returns null for a
 * game that is not a Card Draw game.
 */
async function readLobby(tx: Tx, gameId: number): Promise<CardDrawLobby | null> {
  const [game] = await tx
    .select({
      id: gamesTable.id,
      topic: gamesTable.topic,
      status: gamesTable.status,
      accessCode: gamesTable.accessCode,
      playMode: gamesTable.playMode,
      hostUserId: gamesTable.hostUserId,
    })
    .from(gamesTable)
    .where(eq(gamesTable.id, gameId));
  if (!game || game.playMode !== "card_draw") return null;

  const cards = await tx
    .select({
      cardNumber: cardDrawCardsTable.cardNumber,
      isFinale: cardDrawCardsTable.isFinale,
      questionType: questionsTable.questionType,
      options: questionsTable.options,
    })
    .from(cardDrawCardsTable)
    .leftJoin(questionsTable, eq(cardDrawCardsTable.questionId, questionsTable.id))
    .where(eq(cardDrawCardsTable.gameId, gameId))
    .orderBy(asc(cardDrawCardsTable.cardNumber));

  // Everyone who joined from a phone, in the order they joined.
  const joined = await tx
    .select({
      participantId: gameParticipantsTable.id,
      userId: gameParticipantsTable.userId,
      name: usersTable.name,
    })
    .from(gameParticipantsTable)
    .innerJoin(usersTable, eq(gameParticipantsTable.userId, usersTable.id))
    .where(eq(gameParticipantsTable.gameId, gameId))
    .orderBy(asc(gameParticipantsTable.joinedAt), asc(gameParticipantsTable.id));
  const seen = new Set<number>();
  const players = joined.filter((player) => {
    if (player.userId === game.hostUserId || seen.has(player.userId)) return false;
    seen.add(player.userId);
    return true;
  });

  const featuredParticipantId = await readFeaturedParticipantId(tx, gameId);

  return CardDrawLobbySchema.parse({
    gameId: game.id,
    topic: decodeHtml(game.topic),
    status: game.status,
    accessCode: game.accessCode,
    cardNumbers: cards.filter((card) => !card.isFinale).map((card) => card.cardNumber),
    finaleCardNumber: cards.find((card) => card.isFinale)?.cardNumber ?? null,
    deckReady: cards.some((card) => !card.isFinale) && cards.every((card) => card.questionType !== null
      && isPlayableCardDrawQuestion({ questionType: card.questionType, options: card.options })),
    launchAvailable: cardDrawAvailability().launch,
    needsFeaturedPlayer: cards.some((card) => !card.isFinale && card.questionType === CARD_DRAW_PREDICTION_TYPE),
    featuredParticipantId: players.some((player) => player.participantId === featuredParticipantId)
      ? featuredParticipantId
      : null,
    players,
  });
}

router.get("/games/:gameId/card-draw/lobby", requireAdmin, async (req, res): Promise<void> => {
  const params = CardDrawGameParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const { gameId } = params.data;
  if (!await assertGameOwnership(req, res, gameId)) return;

  const lobby = await db.transaction((tx) => readLobby(tx, gameId), SNAPSHOT);

  if (!lobby) {
    res.status(404).json({ error: COPY.cardDraw.notEnabled, code: "card_draw_not_enabled" });
    return;
  }
  res.json(lobby);
});

// ── Rejoin codes ─────────────────────────────────────────────────────────────

/**
 * The host makes a rejoin code for a player who lost their place. The code
 * is returned once, here, and only a hash of it is stored. A new code
 * replaces the player's old one. See lib/cardDrawRejoin.ts.
 */
router.post("/games/:gameId/card-draw/players/:userId/rejoin-code", requireAdmin, async (req, res): Promise<void> => {
  const params = CardDrawRejoinCodeParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const { gameId, userId } = params.data;
  if (!await assertGameOwnership(req, res, gameId)) return;

  const outcome = await db.transaction(async (tx) => {
    const [game] = await tx
      .select({ status: gamesTable.status, playMode: gamesTable.playMode, hostUserId: gamesTable.hostUserId })
      .from(gamesTable)
      .where(eq(gamesTable.id, gameId))
      .for("share");
    if (!game || game.playMode !== "card_draw") {
      return refuse(404, "card_draw_not_enabled", COPY.cardDraw.notEnabled);
    }
    if (game.status === "completed") return refuse(409, "game_not_live", COPY.cardDrawRejoin.gameOver);

    const [player] = await tx
      .select({ name: usersTable.name })
      .from(gameParticipantsTable)
      .innerJoin(usersTable, eq(gameParticipantsTable.userId, usersTable.id))
      .where(and(eq(gameParticipantsTable.gameId, gameId), eq(gameParticipantsTable.userId, userId)));
    if (!player || userId === game.hostUserId) {
      return refuse(404, "player_not_found", COPY.cardDrawRejoin.playerNotFound);
    }

    const code = newRejoinCode();
    const expiresAt = new Date(Date.now() + CARD_DRAW_REJOIN_CODE_TTL_MS);
    const fresh = { codeHash: hashRejoinCode(gameId, userId, code), expiresAt, failedAttempts: 0, usedAt: null };
    await tx
      .insert(cardDrawRejoinCodesTable)
      .values({ gameId, userId, ...fresh })
      .onConflictDoUpdate({
        target: [cardDrawRejoinCodesTable.gameId, cardDrawRejoinCodesTable.userId],
        set: { ...fresh, createdAt: sql`now()` },
      });
    return CardDrawRejoinCodeSchema.parse({
      gameId,
      userId,
      name: decodeHtml(player.name),
      code,
      expiresAt: expiresAt.toISOString(),
    });
  });

  if (isCardDrawSetupRefusal(outcome)) {
    res.status(outcome.status).json({ error: outcome.error, code: outcome.code, ...outcome.extra });
    return;
  }
  // The code must not be kept by anything between here and the host's screen.
  res.setHeader("Cache-Control", "no-store");
  res.status(201).json(outcome);
});

// ── The featured player ──────────────────────────────────────────────────────

router.put("/games/:gameId/card-draw/featured-player", requireAdmin, async (req, res): Promise<void> => {
  const params = CardDrawGameParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const body = CardDrawFeaturedPlayerBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  const { gameId } = params.data;
  const { participantId } = body.data;
  if (!await assertGameOwnership(req, res, gameId)) return;

  const outcome = await db.transaction(async (tx) => {
    // The game row first, exclusively, like starting the game and removing a
    // player: neither can interleave with this choice.
    const [game] = await tx
      .select({ status: gamesTable.status, playMode: gamesTable.playMode, hostUserId: gamesTable.hostUserId })
      .from(gamesTable)
      .where(eq(gamesTable.id, gameId))
      .for("update");
    if (!game || game.playMode !== "card_draw") {
      return refuse(404, "card_draw_not_enabled", COPY.cardDraw.notEnabled);
    }
    if (game.status === "completed") {
      return refuse(409, "game_not_live", COPY.cardDraw.featuredPlayerGameOver);
    }

    // Never during a card: the card in play keeps who it was opened about.
    const [state] = await tx
      .select({ phase: cardDrawGamesTable.phase })
      .from(cardDrawGamesTable)
      .where(eq(cardDrawGamesTable.gameId, gameId))
      .for("update");
    if (state && state.phase !== "waiting_for_draw") {
      return refuse(409, "round_in_progress", COPY.cardDraw.featuredPlayerRoundInPlay);
    }

    if (participantId !== null) {
      const [participant] = await tx
        .select({ userId: gameParticipantsTable.userId })
        .from(gameParticipantsTable)
        .where(and(eq(gameParticipantsTable.id, participantId), eq(gameParticipantsTable.gameId, gameId)));
      // The host runs the cards and is never the one they are about.
      if (!participant || participant.userId === game.hostUserId) {
        return refuse(404, "featured_player_not_found", COPY.cardDraw.featuredPlayerNotFound);
      }
    }

    // The game's Card Draw row can exist before the game starts, to hold this
    // choice. Its deck stays unfrozen until the game goes live.
    await tx
      .insert(cardDrawGamesTable)
      .values({ gameId, featuredParticipantId: participantId })
      .onConflictDoUpdate({
        target: cardDrawGamesTable.gameId,
        set: { featuredParticipantId: participantId, updatedAt: sql`now()` },
      });

    return readLobby(tx, gameId);
  });

  if (isCardDrawSetupRefusal(outcome)) {
    res.status(outcome.status).json({ error: outcome.error, code: outcome.code, ...outcome.extra });
    return;
  }
  if (!outcome) {
    res.status(404).json({ error: COPY.cardDraw.notEnabled, code: "card_draw_not_enabled" });
    return;
  }
  res.json(outcome);
});

export default router;
