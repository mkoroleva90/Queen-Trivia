/**
 * Card Draw rules that need no database, kept apart from the routes so they
 * can be unit-tested on their own.
 */

import { decodeHtml } from "./decodeHtml.ts";
import { containsBannedContent } from "./contentFilter.ts";
import { gradeAnswer } from "./grading.ts";

/**
 * Question types a card can hold. Players see four kinds of card: trivia
 * (multiple choice when it has choices, short fill-in when it has none),
 * predict, dare and story.
 */
export const CARD_DRAW_QUESTION_TYPES = ["multiple_choice", "write_in", "prediction", "dare", "story"] as const;
export type CardDrawQuestionType = (typeof CARD_DRAW_QUESTION_TYPES)[number];

/**
 * Dare and story cards: the player who drew the card performs it, and the
 * host says who that was and awards one point or none. Nobody answers on a
 * phone, and there is no stored correct answer. They exist only in Card Draw
 * games.
 */
export const CARD_DRAW_PERFORMANCE_TYPES = ["dare", "story"] as const;
export type CardDrawPerformanceType = (typeof CARD_DRAW_PERFORMANCE_TYPES)[number];

export function isCardDrawPerformanceType(value: string): value is CardDrawPerformanceType {
  return (CARD_DRAW_PERFORMANCE_TYPES as readonly string[]).includes(value);
}

export function isCardDrawPerformance(question: { questionType: string }): boolean {
  return isCardDrawPerformanceType(question.questionType);
}

/**
 * A prediction card: choices to pick from and no stored correct answer. One
 * player is featured. Everyone else guesses what the featured player picks;
 * the featured player picks their own answer and predicts the most popular
 * guess. It exists only in Card Draw games.
 */
export const CARD_DRAW_PREDICTION_TYPE = "prediction";

export function isCardDrawPrediction(question: { questionType: string }): boolean {
  return question.questionType === CARD_DRAW_PREDICTION_TYPE;
}

/** Longest short fill-in answer, counted after trimming. */
export const CARD_DRAW_WRITE_IN_MAX_LENGTH = 200;

/** A pass is stored as an empty answer, like a skip in a self-paced game. */
export const CARD_DRAW_PASS = "";

/** A fully correct response scores this. Nothing else scores anything. */
export const CARD_DRAW_POINTS = 1;

/**
 * The most the host can give the player who drew a dare or story card. The
 * host gives a whole number from 0 (a pass) up to this.
 */
export const CARD_DRAW_PERFORMANCE_MAX_POINTS = 5;

/** Most cards a game can hold. Smaller decks are fine. */
export const CARD_DRAW_MAX_CARDS = 18;

/** Highest number that can be printed on a card. The lowest is 1. */
export const CARD_DRAW_MAX_CARD_NUMBER = 99;

/**
 * Whether Card Draw is switched on for this server. Both switches are off
 * unless the environment turns them on, so nothing reaches hosts by default.
 *
 *  - setup: hosts may opt a draft game in and number its cards
 *  - launch: a Card Draw game may be started. Needs setup as well.
 *
 * Read on every call, so a change of environment needs no restart of the
 * code that asks.
 */
export function cardDrawAvailability(
  env: Record<string, string | undefined> = process.env,
): { setup: boolean; launch: boolean } {
  const setup = env.CARD_DRAW_SETUP_ENABLED === "true";
  return { setup, launch: setup && env.CARD_DRAW_LAUNCH_ENABLED === "true" };
}

export type CardDrawDeckEntry = { cardNumber: number; questionId: number };

export type CardDrawDeckProblem =
  | { reason: "too_many_cards" }
  | { reason: "invalid_card_number"; cardNumbers: number[] }
  | { reason: "duplicate_card_number"; cardNumbers: number[] }
  | { reason: "duplicate_card_question"; questionIds: number[] };

function repeated(values: number[]): number[] {
  const seen = new Set<number>();
  const again = new Set<number>();
  for (const value of values) (seen.has(value) ? again : seen).add(value);
  return [...again].sort((a, b) => a - b);
}

/**
 * Check a deck as the host entered it: no more cards than a game can hold,
 * every number a whole number in range and printed on one card only, and
 * every question on one card only. Whether the questions exist and can be
 * played is for the caller, which has the database.
 */
export function checkCardDrawDeck(cards: CardDrawDeckEntry[]): CardDrawDeckProblem | null {
  if (cards.length > CARD_DRAW_MAX_CARDS) return { reason: "too_many_cards" };

  const outOfRange = cards
    .map((card) => card.cardNumber)
    .filter((number) => !Number.isInteger(number) || number < 1 || number > CARD_DRAW_MAX_CARD_NUMBER);
  if (outOfRange.length > 0) return { reason: "invalid_card_number", cardNumbers: outOfRange };

  const sameNumber = repeated(cards.map((card) => card.cardNumber));
  if (sameNumber.length > 0) return { reason: "duplicate_card_number", cardNumbers: sameNumber };

  const sameQuestion = repeated(cards.map((card) => card.questionId));
  if (sameQuestion.length > 0) return { reason: "duplicate_card_question", questionIds: sameQuestion };

  return null;
}

type StoredQuestion = {
  questionType: string;
  options: unknown;
};

function stringList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const items = value.map((item) => (typeof item === "string" ? item.trim() : ""));
  return items.every((item) => item.length > 0) ? items : null;
}

function optionsOf(question: StoredQuestion): Record<string, unknown> {
  return typeof question.options === "object" && question.options !== null && !Array.isArray(question.options)
    ? (question.options as Record<string, unknown>)
    : {};
}

/** The choices of a multiple-choice or prediction card, as players see them. */
function choicesOf(question: StoredQuestion): string[] | null {
  const choices = stringList(optionsOf(question).choices);
  return choices ? choices.map((choice) => decodeHtml(choice).trim()) : null;
}

/** The choices of a prediction card, in the order they are shown and counted. */
export function cardDrawPredictionChoices(question: StoredQuestion): string[] {
  return choicesOf(question) ?? [];
}

export function isCardDrawQuestionType(value: string): value is CardDrawQuestionType {
  return (CARD_DRAW_QUESTION_TYPES as readonly string[]).includes(value);
}

/**
 * Whether a question can be put in front of players as a card: a supported
 * type with the options that type needs.
 */
export function isPlayableCardDrawQuestion(question: StoredQuestion): boolean {
  if (!isCardDrawQuestionType(question.questionType)) return false;
  if (question.questionType === "multiple_choice" || question.questionType === CARD_DRAW_PREDICTION_TYPE) {
    const choices = choicesOf(question);
    return choices !== null && choices.length >= 2 && new Set(choices).size === choices.length;
  }
  return true;
}

export type CardDrawAnswerCheck =
  | { ok: true; answer: string }
  | { ok: false; reason: "invalid" | "content_filtered" };

/**
 * Check a player's answer against the shape of the card, and return it in the
 * form that is stored. This says nothing about whether the answer is right.
 *
 *  - multiple choice and prediction: exactly one of the card's choices
 *  - short fill-in: some text, up to CARD_DRAW_WRITE_IN_MAX_LENGTH characters
 *  - dare and story: nothing is ever accepted, because nobody answers them
 */
export function checkCardDrawAnswer(question: StoredQuestion, rawAnswer: string): CardDrawAnswerCheck {
  const answer = rawAnswer.trim();
  if (!answer) return { ok: false, reason: "invalid" };

  if (question.questionType === "multiple_choice" || question.questionType === CARD_DRAW_PREDICTION_TYPE) {
    const choices = choicesOf(question);
    return choices?.includes(answer) ? { ok: true, answer } : { ok: false, reason: "invalid" };
  }

  if (question.questionType === "write_in") {
    if (answer.length > CARD_DRAW_WRITE_IN_MAX_LENGTH) return { ok: false, reason: "invalid" };
    if (containsBannedContent(answer)) return { ok: false, reason: "content_filtered" };
    return { ok: true, answer };
  }

  return { ok: false, reason: "invalid" };
}

/**
 * Whether a stored response is fully correct, using the same grading helper
 * as self-paced games:
 *
 *  - multiple choice and short fill-in: the answer, or one of the question's
 *    accepted alternates, compared without case, accents or punctuation
 *
 * A pass is never correct. Any other question type is never graded here, so
 * this cannot reach AI grading or leave anything for manual review. A
 * prediction card has no answer to grade against: it is scored by
 * scoreCardDrawPrediction instead. A dare or story card is awarded by the
 * host and never graded.
 */
export async function isCardDrawAnswerCorrect(
  question: StoredQuestion & { correctAnswer: string; questionText: string },
  answer: string,
): Promise<boolean> {
  if (answer === CARD_DRAW_PASS || !isCardDrawQuestionType(question.questionType)) return false;
  if (isCardDrawPrediction(question) || isCardDrawPerformance(question)) return false;
  const options = optionsOf(question);
  const alternates = Array.isArray(options.alternateAnswers)
    ? options.alternateAnswers.filter((alternate): alternate is string => typeof alternate === "string")
    : [];
  const grade = await gradeAnswer(
    question.questionType,
    answer,
    decodeHtml(question.correctAnswer),
    CARD_DRAW_POINTS,
    alternates,
    options,
    decodeHtml(question.questionText),
  );
  return grade.isCorrect;
}

// ── Prediction cards ─────────────────────────────────────────────────────────

/** What one player sent for a prediction card. An empty answer is a pass. */
export type CardDrawPredictionEntry = {
  userId: number;
  answer: string;
  /** Only the featured player sends one: their guess at the most popular answer among the others. */
  predictedAnswer: string | null;
};

export type CardDrawPredictionOutcome = {
  /** The featured player gave no answer, so nobody can score. */
  voided: boolean;
  /** What the featured player picked for themselves. Null when they passed or sent nothing. */
  featuredAnswer: string | null;
  /** What the featured player thought most of the others would guess. */
  featuredPrediction: string | null;
  /** How many of the other players guessed each choice, in the card's own order. Empty when voided. */
  tally: Array<{ choice: string; count: number }>;
  /** The most guessed choice, or every choice level at the top. Empty when nobody guessed. */
  topChoices: string[];
  /** Who earned the point. */
  winners: Set<number>;
};

/**
 * Score a prediction card. There is nothing to judge: the outcome follows
 * from what was sent.
 *
 *  - every other player earns the point for guessing the featured player's
 *    own answer
 *  - the featured player earns the point for predicting the most popular
 *    guess among the others — any of them, when several are level at the top
 *  - the featured player's own picks and every pass are left out of the count
 *  - when nobody guessed, there is no most popular guess and the featured
 *    player earns nothing
 *  - when the featured player gave no answer, the card is void: nobody scores
 *
 * Only `playerIds` are scored and counted: the players in the game at Reveal.
 */
export function scoreCardDrawPrediction(input: {
  choices: string[];
  featuredUserId: number | null;
  playerIds: number[];
  submissions: CardDrawPredictionEntry[];
}): CardDrawPredictionOutcome {
  const { choices, featuredUserId, playerIds } = input;
  const byUser = new Map(input.submissions.map((entry) => [entry.userId, entry]));
  const given = (answer: string | null | undefined): string | null =>
    answer != null && answer !== CARD_DRAW_PASS && choices.includes(answer) ? answer : null;

  const featured = featuredUserId === null ? undefined : byUser.get(featuredUserId);
  const featuredAnswer = given(featured?.answer);
  const featuredPrediction = featuredAnswer === null ? null : given(featured?.predictedAnswer);
  if (featuredAnswer === null) {
    return { voided: true, featuredAnswer, featuredPrediction, tally: [], topChoices: [], winners: new Set() };
  }

  const guessers = playerIds.filter((userId) => userId !== featuredUserId);
  const guessOf = new Map(guessers.map((userId) => [userId, given(byUser.get(userId)?.answer)] as const));
  const tally = choices.map((choice) => ({
    choice,
    count: guessers.filter((userId) => guessOf.get(userId) === choice).length,
  }));
  const most = Math.max(0, ...tally.map((line) => line.count));
  const topChoices = most === 0 ? [] : tally.filter((line) => line.count === most).map((line) => line.choice);

  const winners = new Set(guessers.filter((userId) => guessOf.get(userId) === featuredAnswer));
  if (
    featuredUserId !== null
    && playerIds.includes(featuredUserId)
    && featuredPrediction !== null
    && topChoices.includes(featuredPrediction)
  ) {
    winners.add(featuredUserId);
  }
  return { voided: false, featuredAnswer, featuredPrediction, tally, topChoices, winners };
}

/**
 * Rank players by points. Players level on points share a rank, and the next
 * rank skips accordingly (1, 1, 3). Ties keep the order they were given in.
 */
export function rankCardDrawStandings<T extends { totalPoints: number }>(
  players: T[],
): Array<T & { rank: number }> {
  return players
    .map((player, index) => ({ player, index }))
    .sort((a, b) => b.player.totalPoints - a.player.totalPoints || a.index - b.index)
    .map(({ player }) => ({
      ...player,
      rank: 1 + players.filter((other) => other.totalPoints > player.totalPoints).length,
    }));
}
