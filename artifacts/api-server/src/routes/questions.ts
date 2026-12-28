
import { Router, type IRouter } from "express";
import { isAdminRequest } from "../lib/playerContext.ts";
import { createHmac } from "node:crypto";
import { and, eq, asc, count } from "drizzle-orm";
import { db, gamesTable, questionsTable, cardDrawGamesTable, cardDrawCardsTable } from "@workspace/db";
import {
 ListGameQuestionsParams,
 ListGameQuestionsResponse,
 CreateQuestionParams,
 CreateQuestionBody,
 CreateQuestionResponse,
 UpdateQuestionParams,
 UpdateQuestionBody,
 UpdateQuestionResponse,
 DeleteQuestionParams,
} from "@workspace/api-zod";
import { requireAdmin } from "../middleware/requireAdmin.ts";
import { requireAuth } from "../middleware/requireAuth.ts";
import { assertGameOwnership } from "../lib/assertGameOwnership.ts";
import { decodeQuestionFields } from "../lib/decodeHtml.ts";
import {
  anyContainsBannedContent,
  extractOptionTexts,
  logFlaggedContent,
} from "../lib/contentFilter.ts";
import { COPY } from "@workspace/copy";
import {
  CARD_DRAW_PERFORMANCE_MAX_POINTS,
  CARD_DRAW_PREDICTION_TYPE,
  isCardDrawPerformanceType,
  isPlayableCardDrawQuestion,
} from "../lib/cardDraw.ts";


const router: IRouter = Router();

/**
 * A prediction question has choices to pick from and no correct answer, and
 * can only be played as a Card Draw card. Returns why it cannot be saved, or
 * null when it can.
 */
function validatePredictionQuestion(playMode: string, options: unknown): string | null {
    if (playMode !== "card_draw") return COPY.cardDraw.predictionNeedsCardDraw;
    if (!isPlayableCardDrawQuestion({ questionType: CARD_DRAW_PREDICTION_TYPE, options })) {
        return COPY.cardDraw.predictionNeedsChoices;
    }
    return null;
}


/**
 * A dare or story question is performed by the player who drew the card and
 * awarded by the host: it has no choices and no correct answer, and can only
 * be played as a Card Draw card. Returns why it cannot be saved, or null when
 * it can.
 */
function validatePerformanceQuestion(playMode: string): string | null {
    return playMode !== "card_draw" ? COPY.cardDraw.performanceNeedsCardDraw : null;
}


async function syncQuestionCount(gameId: number): Promise<void> {
    const [row] = await db
        .select({ value: count() })
        .from(questionsTable)
        .where(eq(questionsTable.gameId, gameId));


    await db
        .update(gamesTable)
        .set({ questionCount: row?.value ?? 0 })
        .where(eq(gamesTable.id, gameId));
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value);
}

// Originals are served from upload.wikimedia.org; since 2026 Wikimedia serves
// thumbnails (the /thumb/ paths the Commons API returns) from thumb.wikimedia.org.
const WIKIMEDIA_IMAGE_HOSTNAMES = ["upload.wikimedia.org", "thumb.wikimedia.org"];
const WIKIMEDIA_IMAGE_PATH_PREFIX = "/wikipedia/commons/";
const WIKIMEDIA_THUMBNAIL_PATH_PREFIX = "/wikipedia/commons/thumb/";
// Wikimedia only renders thumbnails at these widths ($wgThumbnailSteps); any
// other width now fails with HTTP 400.
const WIKIMEDIA_THUMBNAIL_STEPS = [20, 40, 60, 120, 250, 330, 500, 960, 1280, 1920, 3840];

function isAllowedImageUrl(value: unknown): value is string {
    if (typeof value !== "string" || !value) return false;
    try {
        const url = new URL(value);
        return url.protocol === "https:"
            && WIKIMEDIA_IMAGE_HOSTNAMES.includes(url.hostname)
            && url.port === ""
            && !url.username
            && !url.password
            && url.pathname.startsWith(WIKIMEDIA_IMAGE_PATH_PREFIX);
    } catch {
        return false;
    }
}

/**
 * Questions stored before Wikimedia restricted thumbnail sizes point at widths
 * (e.g. 1000px) that no longer render. Round such widths down to the nearest
 * standard step so the stored image keeps loading without touching the row.
 */
function normalizeWikimediaThumbnailWidth(value: string): string {
    const url = new URL(value);
    if (!url.pathname.startsWith(WIKIMEDIA_THUMBNAIL_PATH_PREFIX)) return value;
    const segments = url.pathname.split("/");
    const fileSegment = segments[segments.length - 1] ?? "";
    const match = fileSegment.match(/^(.*?)(\d+)px-(.+)$/);
    if (!match) return value;
    const width = Number(match[2]);
    if (WIKIMEDIA_THUMBNAIL_STEPS.includes(width)) return value;
    const step = [...WIKIMEDIA_THUMBNAIL_STEPS].reverse().find((s) => s <= width)
        ?? WIKIMEDIA_THUMBNAIL_STEPS[0]!;
    segments[segments.length - 1] = `${match[1]}${step}px-${match[3]}`;
    url.pathname = segments.join("/");
    return url.toString();
}

export function safePlayerImageUrl(value: string | null): string | null {
    if (value === null) return null;
    return isAllowedImageUrl(value) ? normalizeWikimediaThumbnailWidth(value) : null;
}

function displayOrder(items: string[], seed: string): string[] {
    if (items.length < 2) return [...items];
    const secret = process.env.SESSION_SECRET;
    if (!secret) throw new Error("SESSION_SECRET is required to order protected question displays");

    const ordered = [...items].sort((a, b) => {
        const rank = (item: string) => createHmac("sha256", secret).update(`${seed}:${item}`).digest("hex");
        return rank(a).localeCompare(rank(b));
    });
    // A display order must never be the grading order. The keyed ranking is
    // unrelated to the solution and stable across requests, so repeated reads
    // cannot reveal a missing permutation.
    if (ordered.every((item, index) => item === items[index])) {
        [ordered[0], ordered[1]] = [ordered[1]!, ordered[0]!];
    }
    return ordered;
}

/**
 * The host stores matching pairs and ordering items in their correct order for
 * grading. Players need the same values to interact with those question types,
 * but must never receive their correct associations or sequence.
 */
export function redactPlayerQuestion<T extends {
    id: number;
    correctAnswer: string;
    questionType: string;
    options: Record<string, unknown> | null;
    factCheckUrl: string | null;
    source: string | null;
}>(question: T): Omit<T, "correctAnswer"> {
    const { correctAnswer: _correctAnswer, ...safeQuestion } = question;
    // A fact-check URL is typically the answer's own reference page (e.g. its
    // Wikipedia article) and the source can name the answer outright. Both are
    // answer-revealing and must never reach an active player. Admin and
    // completed-game payloads bypass this function and keep them.
    safeQuestion.factCheckUrl = null;
    safeQuestion.source = null;
    const options = safeQuestion.options ? { ...safeQuestion.options } : null;

    if (!options) return safeQuestion;

    // The short_response rubric describes the accepted answer for grading, so
    // it is answer-revealing and must never be included in an active player's
    // payload.
    delete options.rubric;
    // Alternate answers are grading data for write-in and image-recognition
    // questions. They must never be included in an active player's payload.
    delete options.alternateAnswers;

    if (safeQuestion.questionType === "ordering") {
        const items = options.items;
        if (Array.isArray(items) && items.every((item): item is string => typeof item === "string")) {
            options.items = displayOrder(items, `${question.id}:ordering`);
        } else {
            delete options.items;
        }
    }

    if (safeQuestion.questionType === "matching") {
        const pairs = options.pairs;
        if (
            Array.isArray(pairs)
            && pairs.every((pair) =>
                isRecord(pair) && typeof pair.left === "string" && typeof pair.right === "string",
            )
        ) {
            const leftItems = pairs.map((pair) => pair.left as string);
            const rightItems = pairs.map((pair) => pair.right as string);
            // Do not return a pair-shaped structure to players: even a shuffled
            // pairing can be aggregated across responses to recover the answer.
            delete options.pairs;
            options.leftItems = displayOrder(leftItems, `${question.id}:matching-left`);
            options.rightItems = displayOrder(rightItems, `${question.id}:matching-right`);
        } else {
            delete options.pairs;
        }
    }

    return { ...safeQuestion, options };
}

/**
 * Once a Card Draw game goes live its cards are fixed: the question behind
 * each number must stay as it was when the deck was set. Games that are not
 * Card Draw games have no such row and are never affected.
 */
async function isCardDrawDeckFrozen(gameId: number): Promise<boolean> {
    const [state] = await db
        .select({ deckFrozenAt: cardDrawGamesTable.deckFrozenAt })
        .from(cardDrawGamesTable)
        .where(eq(cardDrawGamesTable.gameId, gameId))
        .limit(1);
    return state?.deckFrozenAt != null;
}

function validateSpecialistQuestion(
    questionType: string,
    correctAnswer: string | undefined,
    options: unknown,
): string | null {
    if (
        questionType !== "ordering"
        && questionType !== "multi_select"
        && questionType !== "slider"
        && questionType !== "short_response"
    ) {
        return null;
    }

    if (questionType === "ordering") {
        if (!isRecord(options) || !Array.isArray(options.items)) {
            return "ordering requires options.items to be an array";
        }

        const items = options.items.map((item) => typeof item === "string" ? item.trim() : "");
        if (items.length < 3) {
            return "ordering requires at least 3 items";
        }
        if (items.some((item) => !item)) {
            return "ordering items must be non-empty strings";
        }
        const normalizedItems = items.map((item) => item.toLocaleLowerCase());
        if (new Set(normalizedItems).size !== items.length) {
            return "ordering items must be unique";
        }
        if (typeof correctAnswer !== "string" || !correctAnswer.trim()) {
            return "ordering requires a non-empty pipe-delimited correctAnswer";
        }

        const answerParts = correctAnswer.split("|").map((part) => part.trim());
        if (
            answerParts.some((part) => !part)
            || answerParts.length !== items.length
            || new Set(answerParts).size !== answerParts.length
            || answerParts.some((part) => !items.includes(part))
        ) {
            return "ordering correctAnswer must list each item exactly once, pipe-delimited";
        }
        return null;
    }

    if (questionType === "multi_select") {
        if (!isRecord(options) || !Array.isArray(options.choices)) {
            return "multi_select requires options.choices to be an array";
        }

        const choices = options.choices.map((choice) => typeof choice === "string" ? choice.trim() : "");
        if (choices.length < 3) {
            return "multi_select requires at least 3 choices";
        }
        if (choices.some((choice) => !choice)) {
            return "multi_select choices must be non-empty strings";
        }
        const normalizedChoices = choices.map((choice) => choice.toLocaleLowerCase());
        if (new Set(normalizedChoices).size !== choices.length) {
            return "multi_select choices must be unique";
        }
        if (typeof correctAnswer !== "string" || !correctAnswer.trim()) {
            return "multi_select requires a non-empty pipe-delimited correctAnswer";
        }

        const correctChoices = correctAnswer.split("|").map((choice) => choice.trim());
        if (correctChoices.some((choice) => !choice)) {
            return "multi_select correctAnswer must contain non-empty pipe-delimited choices";
        }
        if (new Set(correctChoices).size !== correctChoices.length) {
            return "multi_select correctAnswer choices must be unique";
        }
        if (correctChoices.some((choice) => !choices.includes(choice))) {
            return "multi_select correctAnswer values must be present in choices";
        }
        if (correctChoices.length < 2 || correctChoices.length >= choices.length) {
            return "multi_select requires at least 2 correct and at least 1 incorrect choice";
        }
        return null;
    }

    if (questionType === "slider") {
        if (!isRecord(options)) {
            return "slider requires options with min, max, step, tolerance, and unit";
        }
        if (!isFiniteNumber(options.min) || !isFiniteNumber(options.max) || options.min >= options.max) {
            return "slider requires finite numeric min and max with min less than max";
        }
        if (!isFiniteNumber(options.step) || options.step <= 0) {
            return "slider requires a finite numeric step greater than 0";
        }
        if (!isFiniteNumber(options.tolerance) || options.tolerance < 0) {
            return "slider requires a finite numeric tolerance greater than or equal to 0";
        }
        if (typeof options.unit !== "string" || !options.unit.trim()) {
            return "slider requires a non-empty unit string";
        }
        if (typeof correctAnswer !== "string" || !correctAnswer.trim()) {
            return "slider requires a non-empty numeric correctAnswer";
        }
        const correctValue = Number(correctAnswer);
        if (!Number.isFinite(correctValue) || correctValue < options.min || correctValue > options.max) {
            return "slider correctAnswer must be a finite number within min and max";
        }
        return null;
    }

    if (!isRecord(options) || typeof options.rubric !== "string" || !options.rubric.trim()) {
        return "short_response requires a non-empty rubric";
    }
    if (options.maxWords !== undefined && (
        !isFiniteNumber(options.maxWords)
        || !Number.isInteger(options.maxWords)
        || options.maxWords <= 0
    )) {
        return "short_response maxWords must be a positive integer";
    }
    if (typeof correctAnswer !== "string" || !correctAnswer.trim()) {
        return "short_response requires a non-empty correctAnswer";
    }
    return null;
}


router.get("/games/:gameId/questions", requireAuth, async (req, res): Promise<void> => {
    const params = ListGameQuestionsParams.safeParse(req.params);
    if (!params.success) {
        res.status(400).json({ error: params.error.message });
        return;
    }

    if (!await assertGameOwnership(req, res, params.data.gameId)) return;

    const [game, questions] = await Promise.all([
        db.select({
            status: gamesTable.status,
            playMode: gamesTable.playMode,
        })
            .from(gamesTable)
            .where(eq(gamesTable.id, params.data.gameId))
            .limit(1)
            .then((rows) => rows[0]),
        db.select()
            .from(questionsTable)
            .where(eq(questionsTable.gameId, params.data.gameId))
            // id breaks orderIndex ties so every player sees the same sequence.
            .orderBy(asc(questionsTable.orderIndex), asc(questionsTable.id)),
    ]);

    if (!game) {
        res.status(404).json({ error: "Game not found" });
        return;
    }

    const decoded = questions.map(decodeQuestionFields);
    // A host's own player screen (web shares one cookie session) must be
    // treated as a player: see lib/playerContext.ts.
    const isAdmin = isAdminRequest(req);
    // Never pass legacy or otherwise invalid image URLs to player clients.
    // Admins still receive the stored value so they can repair old questions.
    const playerSafeQuestions = decoded.map((question) => ({
        ...question,
        imageUrl: safePlayerImageUrl(question.imageUrl),
    }));
    // A live Card Draw game hands out one prompt at a time, through its own
    // routes, when the host opens a card. This list gives players nothing, and
    // gives the host no answer key, because the host's screen is shared with
    // the room.
    const cardDrawLive = game.playMode === "card_draw" && game.status === "active";
    // Players receive every question of an active or completed game — play is
    // self-paced, so nothing is held back for a host release. Waiting games
    // still expose nothing.
    // A Card Draw deck's grand finale is answered aloud and never scored, so
    // it has no place in a review of the game: a player never gets it here,
    // and the host gets it only while the game can still be edited or played.
    const [finaleCard] = (!isAdmin || game.status === "completed") && game.playMode === "card_draw"
        ? await db
            .select({ questionId: cardDrawCardsTable.questionId })
            .from(cardDrawCardsTable)
            .where(and(
                eq(cardDrawCardsTable.gameId, params.data.gameId),
                eq(cardDrawCardsTable.isFinale, true),
            ))
        : [];
    const visibleQuestions = isAdmin
        ? decoded.filter((question) => question.id !== finaleCard?.questionId)
        : (game.status === "completed" || game.status === "active") && !cardDrawLive
            ? playerSafeQuestions.filter((question) => question.id !== finaleCard?.questionId)
            : [];
    const response = (isAdmin && !cardDrawLive) || game.status === "completed"
        ? visibleQuestions
        : visibleQuestions.map(redactPlayerQuestion);


 res.json(ListGameQuestionsResponse.parse(response));
});


router.post("/games/:gameId/questions", requireAdmin, async (req, res): Promise<void> =>{
 const params = CreateQuestionParams.safeParse(req.params);
 if (!params.success) {
     res.status(400).json({ error: params.error.message });
     return;
 }


 const parsed = CreateQuestionBody.safeParse(req.body);
 if (!parsed.success) {
     res.status(400).json({ error: parsed.error.message });
     return;
}

 if (parsed.data.imageUrl !== undefined && parsed.data.imageUrl !== null && !isAllowedImageUrl(parsed.data.imageUrl)) {
     res.status(400).json({ error: "imageUrl must be a HTTPS Wikimedia Commons image URL" });
     return;
 }


const [game] = await db
    .select()
    .from(gamesTable)
    .where(eq(gamesTable.id, params.data.gameId));


if (!game) {
    res.status(404).json({ error: "Game not found" });
    return;
}

if (!await assertGameOwnership(req, res, params.data.gameId)) return;

 const isPrediction = parsed.data.questionType === CARD_DRAW_PREDICTION_TYPE;
 const isPerformance = isCardDrawPerformanceType(parsed.data.questionType);
 const answerError = isPrediction
     ? validatePredictionQuestion(game.playMode, parsed.data.options)
     : isPerformance
     ? validatePerformanceQuestion(game.playMode)
     // Every other type is graded against its correct answer.
     : parsed.data.correctAnswer.length < 1 ? COPY.cardDraw.correctAnswerRequired : null;
 if (answerError) {
     res.status(400).json({ error: answerError });
     return;
 }

 const specialistError = validateSpecialistQuestion(
     parsed.data.questionType,
     parsed.data.correctAnswer,
     parsed.data.options,
 );
 if (specialistError) {
     res.status(400).json({ error: specialistError });
     return;
 }

// Content filter: block slurs/hate speech in question text and answers
// before anything is written to the database.
{
  const textsToCheck: Array<string | null | undefined> = [
    parsed.data.questionText,
    parsed.data.correctAnswer,
    ...extractOptionTexts(parsed.data.options),
  ];
  if (anyContainsBannedContent(textsToCheck)) {
    logFlaggedContent('question_content_create');
    res.status(422).json({ error: COPY.contentFilter.questionContent, code: "content_filtered" });
    return;
  }
}

const [question] = await db
    .insert(questionsTable)
    .values({
     gameId: game.id,
     questionText: parsed.data.questionText,
     questionType: parsed.data.questionType,
     // A prediction, dare or story question never stores an answer, whatever was sent.
     correctAnswer: isPrediction || isPerformance ? "" : parsed.data.correctAnswer,
     // A dare or story question has nothing to choose from either.
     options: isPerformance ? null : parsed.data.options ?? null,
     imageUrl: parsed.data.imageUrl ?? null,
     // A dare or a story is always worth up to five points: the host gives 0 to 5.
     points: isPerformance ? CARD_DRAW_PERFORMANCE_MAX_POINTS : parsed.data.points,
     orderIndex: parsed.data.orderIndex,
    })
    .returning();
 await syncQuestionCount(game.id);


 res.status(201).json(CreateQuestionResponse.parse(question));
});


router.patch("/questions/:questionId", requireAdmin, async (req, res): Promise<void> => {
 const params = UpdateQuestionParams.safeParse(req.params);
 if (!params.success) {
     res.status(400).json({ error: params.error.message });
     return;
 }

 const parsed = UpdateQuestionBody.safeParse(req.body);
 if (!parsed.success) {
     res.status(400).json({ error: parsed.error.message });
     return;
 }

  if (parsed.data.imageUrl !== undefined && parsed.data.imageUrl !== null && !isAllowedImageUrl(parsed.data.imageUrl)) {
      res.status(400).json({ error: "imageUrl must be a HTTPS Wikimedia Commons image URL" });
      return;
  }

 // Resolve the question's parent game so we can enforce ownership before mutating.
  const [existing] = await db
      .select()
     .from(questionsTable)
     .where(eq(questionsTable.id, params.data.questionId))
     .limit(1);

 if (!existing) {
     res.status(404).json({ error: "Question not found" });
     return;
 }

 if (!await assertGameOwnership(req, res, existing.gameId)) return;

 if (await isCardDrawDeckFrozen(existing.gameId)) {
     res.status(409).json({ error: COPY.cardDraw.deckFrozen, code: "card_draw_deck_frozen" });
     return;
 }

  const nextType = parsed.data.questionType ?? existing.questionType;
  const isPrediction = nextType === CARD_DRAW_PREDICTION_TYPE;
  const isPerformance = isCardDrawPerformanceType(nextType);
  let answerError: string | null = null;
  if (isPrediction || isPerformance) {
      const [game] = await db
          .select({ playMode: gamesTable.playMode })
          .from(gamesTable)
          .where(eq(gamesTable.id, existing.gameId))
          .limit(1);
      answerError = isPerformance
          ? validatePerformanceQuestion(game?.playMode ?? "self_paced")
          : validatePredictionQuestion(
              game?.playMode ?? "self_paced",
              parsed.data.options !== undefined ? parsed.data.options : existing.options,
          );
  } else if (
      // Every other type is graded against its correct answer: an empty one
      // is never accepted, and a prediction question turned into another type
      // has to be given one.
      parsed.data.correctAnswer !== undefined
          ? parsed.data.correctAnswer.length < 1
          : existing.questionType === CARD_DRAW_PREDICTION_TYPE || isCardDrawPerformanceType(existing.questionType)
  ) {
      answerError = COPY.cardDraw.correctAnswerRequired;
  }
  if (answerError) {
      res.status(400).json({ error: answerError });
      return;
  }

  const specialistError = validateSpecialistQuestion(
      nextType,
      parsed.data.correctAnswer ?? existing.correctAnswer,
      parsed.data.options !== undefined ? parsed.data.options : existing.options,
  );
  if (specialistError) {
      res.status(400).json({ error: specialistError });
      return;
  }

 // Content filter: block slurs/hate speech in any updated field before
 // the database row is mutated. Only checks fields present in this request.
 {
   const textsToCheck: Array<string | null | undefined> = [];
   if (parsed.data.questionText) textsToCheck.push(parsed.data.questionText);
   if (parsed.data.correctAnswer) textsToCheck.push(parsed.data.correctAnswer);
   if (parsed.data.options) textsToCheck.push(...extractOptionTexts(parsed.data.options));
   if (anyContainsBannedContent(textsToCheck)) {
     logFlaggedContent('question_content_update');
     res.status(422).json({ error: COPY.contentFilter.questionContent, code: "content_filtered" });
     return;
   }
 }

 const [question] = await db
     .update(questionsTable)
     // A prediction, dare or story question never stores an answer, whatever was sent.
     .set(isPerformance
         ? { ...parsed.data, correctAnswer: "", options: null, points: CARD_DRAW_PERFORMANCE_MAX_POINTS }
         : isPrediction ? { ...parsed.data, correctAnswer: "" } : parsed.data)
     .where(eq(questionsTable.id, params.data.questionId))
     .returning();

 if (!question) {
     res.status(404).json({ error: "Question not found" });
     return;
 }

 res.json(UpdateQuestionResponse.parse(question));
});


router.delete("/questions/:questionId", requireAdmin, async (req, res): Promise<void> => {
 const params = DeleteQuestionParams.safeParse(req.params);
 if (!params.success) {
     res.status(400).json({ error: params.error.message });
     return;
 }

 // Resolve the question's parent game so we can enforce ownership before deleting.
 const [existing] = await db
     .select({ gameId: questionsTable.gameId })
     .from(questionsTable)
     .where(eq(questionsTable.id, params.data.questionId))
     .limit(1);

 if (!existing) {
     res.status(404).json({ error: "Question not found" });
     return;
 }

 if (!await assertGameOwnership(req, res, existing.gameId)) return;

 if (await isCardDrawDeckFrozen(existing.gameId)) {
     res.status(409).json({ error: COPY.cardDraw.deckFrozen, code: "card_draw_deck_frozen" });
     return;
 }

 // A draft game's question may have been given a Card Draw card number. The
 // card goes with its question; the other cards keep their numbers.
 const [question] = await db.transaction(async (tx) => {
     await tx
         .delete(cardDrawCardsTable)
         .where(and(
             eq(cardDrawCardsTable.gameId, existing.gameId),
             eq(cardDrawCardsTable.questionId, params.data.questionId),
         ));
     return tx
         .delete(questionsTable)
         .where(eq(questionsTable.id, params.data.questionId))
         .returning();
 });

 if (!question) {
     res.status(404).json({ error: "Question not found" });
     return;
 }

 await syncQuestionCount(question.gameId);

 res.sendStatus(204);
});


export default router;


