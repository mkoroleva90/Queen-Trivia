/**
 * Card Draw import: saving a whole deck the host read from a CSV.
 *
 *   POST /games/:gameId/card-draw/import   save the confirmed cards of a deck
 *
 * For the game's own host, while Card Draw setup is switched on.
 *
 * The CSV is read on the host's device and never reaches this server. What
 * arrives is the cards the host looked over and confirmed, each with the key
 * the host gave it. Nothing here works out an answer: a card without its key
 * is refused.
 *
 * It is a one-time import into an empty draft: a game that has not started
 * and has no questions or cards yet. Nothing that exists is ever replaced.
 *
 * Every card is checked again here with the same rules the preview uses, and
 * the deck is saved in one transaction: all of its cards, or none of them.
 *
 * Card text is never logged, here or anywhere on the way in.
 */

import { Router, type IRouter } from "express";
import { count, eq } from "drizzle-orm";
import {
  db,
  gamesTable,
  questionsTable,
  cardDrawCardsTable,
} from "@workspace/db";
import { CardDrawGameParams, CardDrawImportBody } from "@workspace/api-zod";
import {
  cardDrawImportQuestion,
  cardDrawImportTemplate,
  checkCardDrawImport,
  type CardDrawImportCard,
} from "@workspace/card-draw-import";
import { COPY } from "@workspace/copy";
import { requireAdmin } from "../middleware/requireAdmin.ts";
import { logger } from "../lib/logger.ts";
import { assertGameOwnership } from "../lib/assertGameOwnership.ts";
import {
  anyContainsBannedContent,
  extractOptionTexts,
  logFlaggedContent,
} from "../lib/contentFilter.ts";
import {
  CARD_DRAW_MAX_CARDS,
  CARD_DRAW_MAX_CARD_NUMBER,
  CARD_DRAW_PERFORMANCE_MAX_POINTS,
  CARD_DRAW_POINTS,
  isCardDrawPerformanceType,
  cardDrawAvailability,
  isCardDrawQuestionType,
  isPlayableCardDrawQuestion,
} from "../lib/cardDraw.ts";
import { isCardDrawSetupRefusal, isDeckFrozen, readDeck, refuse } from "./cardDrawSetup.ts";

const router: IRouter = Router();

/** The database's own code for an error ("22021"), wherever it is wrapped. */
function databaseErrorCode(err: unknown): string | null {
  for (let at: unknown = err, depth = 0; at && typeof at === "object" && depth < 4; depth += 1) {
    const code = (at as { code?: unknown }).code;
    if (typeof code === "string") return code;
    at = (at as { cause?: unknown }).cause;
  }
  return null;
}

router.post("/games/:gameId/card-draw/import", requireAdmin, async (req, res): Promise<void> => {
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
  const body = CardDrawImportBody.safeParse(req.body);
  if (!body.success) {
    // The request is described by its shape only: what was sent is not repeated back.
    res.status(400).json({ error: COPY.cardDrawImport.refused.invalid, code: "card_draw_import_invalid" });
    return;
  }
  if (!await assertGameOwnership(req, res, gameId)) return;

  const template = cardDrawImportTemplate(body.data.templateId);
  if (!template) {
    res.status(400).json({ error: COPY.cardDrawImport.refused.invalid, code: "card_draw_import_template_unknown" });
    return;
  }

  // The same rules as the preview, on every card: numbers and keys.
  const cards: CardDrawImportCard[] = body.data.cards;
  const check = checkCardDrawImport(cards, template);
  if (!check.valid) {
    res.status(400).json({
      error: COPY.cardDrawImport.refused.invalid,
      code: "card_draw_import_invalid",
      rows: cards.flatMap((card, index) => (check.problems[index].length > 0
        ? [{ cardNumber: card.cardNumber, problems: check.problems[index] }]
        : [])),
      missingNumbers: check.missingNumbers,
      duplicateNumbers: check.duplicateNumbers,
    });
    return;
  }

  // And the game's own rules: a number that can be printed, a card that can be played.
  const questions = cards.map(cardDrawImportQuestion);
  const outOfDeck = questions
    .filter((question) => question.cardNumber < 1 || question.cardNumber > CARD_DRAW_MAX_CARD_NUMBER)
    .map((question) => question.cardNumber);
  if (questions.length > CARD_DRAW_MAX_CARDS || outOfDeck.length > 0) {
    res.status(400).json({ error: COPY.cardDrawImport.refused.invalid, code: "card_draw_import_invalid" });
    return;
  }
  const playable = questions.flatMap((question) => (
    isCardDrawQuestionType(question.questionType) && isPlayableCardDrawQuestion(question)
      ? [{ ...question, questionType: question.questionType }]
      : []
  ));
  if (playable.length !== questions.length) {
    const kept = new Set(playable.map((question) => question.cardNumber));
    res.status(400).json({
      error: COPY.cardDraw.cardTypeNotSupported,
      code: "card_type_not_supported",
      cardNumbers: questions.map((question) => question.cardNumber).filter((number) => !kept.has(number)),
    });
    return;
  }

  // Content filter: the same check every question gets before it is stored.
  const texts = playable.flatMap((question) => [
    question.questionText,
    question.correctAnswer,
    ...extractOptionTexts(question.options),
  ]);
  if (anyContainsBannedContent(texts)) {
    logFlaggedContent("card_draw_import");
    res.status(422).json({ error: COPY.contentFilter.questionContent, code: "content_filtered" });
    return;
  }

  const outcome = await db.transaction(async (tx) => {
    // The same lock that starting the game takes.
    const [game] = await tx
      .select({
        id: gamesTable.id,
        status: gamesTable.status,
        hostUserId: gamesTable.hostUserId,
      })
      .from(gamesTable)
      .where(eq(gamesTable.id, gameId))
      .for("update");
    if (!game) return refuse(404, "game_not_found", "Game not found");
    if (game.status !== "waiting" || await isDeckFrozen(tx, gameId)) {
      return refuse(409, "card_draw_deck_frozen", COPY.cardDraw.deckLocked);
    }
    if (game.hostUserId !== null) {
      return refuse(409, "card_draw_host_plays", COPY.cardDraw.hostAlreadyPlays);
    }

    // One time, into an empty draft: nothing that exists is replaced.
    const [{ value: existingQuestions } = { value: 0 }] = await tx
      .select({ value: count() })
      .from(questionsTable)
      .where(eq(questionsTable.gameId, gameId));
    const [{ value: existingCards } = { value: 0 }] = await tx
      .select({ value: count() })
      .from(cardDrawCardsTable)
      .where(eq(cardDrawCardsTable.gameId, gameId));
    if (existingQuestions > 0 || existingCards > 0) {
      return refuse(409, "card_draw_import_not_empty", COPY.cardDrawImport.refused.notEmpty);
    }

    const ordered = [...playable].sort((a, b) => a.cardNumber - b.cardNumber);
    const saved = await tx
      .insert(questionsTable)
      .values(ordered.map((question, index) => ({
        gameId,
        questionText: question.questionText,
        questionType: question.questionType,
        correctAnswer: question.correctAnswer,
        options: question.options,
        // A dare or a story can earn up to five points; any other card, one.
        points: isCardDrawPerformanceType(question.questionType) ? CARD_DRAW_PERFORMANCE_MAX_POINTS : CARD_DRAW_POINTS,
        orderIndex: index,
      })))
      .returning({ id: questionsTable.id, orderIndex: questionsTable.orderIndex });
    if (saved.length !== ordered.length) throw new Error("card draw import: not every question was saved");

    const idAt = new Map(saved.map((question) => [question.orderIndex, question.id]));
    // The deck's grand finale card, when the file names one: the check above
    // allows no more than one.
    const finaleNumbers = new Set(cards.filter((card) => card.finale === true).map((card) => card.cardNumber));
    await tx.insert(cardDrawCardsTable).values(
      ordered.map((question, index) => ({
        gameId,
        cardNumber: question.cardNumber,
        questionId: idAt.get(index)!,
        isFinale: finaleNumbers.has(question.cardNumber),
      })),
    );

    // A Card Draw game is Host only.
    await tx
      .update(gamesTable)
      .set({ playMode: "card_draw", hostPlaysAlong: false, questionCount: ordered.length })
      .where(eq(gamesTable.id, gameId));

    return readDeck(tx, { id: gameId, status: game.status, playMode: "card_draw" });
  }).catch((err: unknown) => {
    // The transaction was rolled back: nothing was saved. A database error
    // carries the values of the query that failed, which here are the cards
    // and their answers, so only its code is logged and it is not rethrown.
    logger.error({ context: "card_draw_import", code: databaseErrorCode(err) }, "Card Draw import failed");
    return refuse(500, "card_draw_import_failed", COPY.cardDrawImport.saveFailed);
  });

  if (isCardDrawSetupRefusal(outcome)) {
    res.status(outcome.status).json({ error: outcome.error, code: outcome.code, ...outcome.extra });
    return;
  }
  res.status(201).json(outcome);
});

export default router;
