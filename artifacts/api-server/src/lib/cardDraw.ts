/**
 * Card Draw rules that need no database, kept apart from the routes so they
 * can be unit-tested on their own.
 */

import { decodeHtml } from "./decodeHtml.ts";
import { containsBannedContent } from "./contentFilter.ts";
import { gradeAnswer } from "./grading.ts";

/** Question types a card can hold today. */
export const CARD_DRAW_QUESTION_TYPES = ["multiple_choice", "write_in", "ordering"] as const;
export type CardDrawQuestionType = (typeof CARD_DRAW_QUESTION_TYPES)[number];

/** Longest short fill-in answer, counted after trimming. */
export const CARD_DRAW_WRITE_IN_MAX_LENGTH = 200;

/** A pass is stored as an empty answer, like a skip in a self-paced game. */
export const CARD_DRAW_PASS = "";

/** A fully correct response scores this. Nothing else scores anything. */
export const CARD_DRAW_POINTS = 1;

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

/** The choices of a multiple-choice card, as players see them. */
function choicesOf(question: StoredQuestion): string[] | null {
  const choices = stringList(optionsOf(question).choices);
  return choices ? choices.map((choice) => decodeHtml(choice).trim()) : null;
}

/** The items of an ordering card. Their stored order is the answer key. */
function itemsOf(question: StoredQuestion): string[] | null {
  return stringList(optionsOf(question).items);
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
  if (question.questionType === "multiple_choice") {
    const choices = choicesOf(question);
    return choices !== null && choices.length >= 2 && new Set(choices).size === choices.length;
  }
  if (question.questionType === "ordering") {
    const items = itemsOf(question);
    return items !== null && items.length >= 2 && new Set(items).size === items.length;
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
 *  - multiple choice: exactly one of the card's choices
 *  - ordering: every item once, separated by "|"
 *  - short fill-in: some text, up to CARD_DRAW_WRITE_IN_MAX_LENGTH characters
 */
export function checkCardDrawAnswer(question: StoredQuestion, rawAnswer: string): CardDrawAnswerCheck {
  const answer = rawAnswer.trim();
  if (!answer) return { ok: false, reason: "invalid" };

  if (question.questionType === "multiple_choice") {
    const choices = choicesOf(question);
    return choices?.includes(answer) ? { ok: true, answer } : { ok: false, reason: "invalid" };
  }

  if (question.questionType === "ordering") {
    const items = itemsOf(question);
    const parts = answer.split("|").map((part) => part.trim());
    const complete = items !== null
      && parts.length === items.length
      && new Set(parts).size === parts.length
      && parts.every((part) => items.includes(part));
    return complete ? { ok: true, answer: parts.join("|") } : { ok: false, reason: "invalid" };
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
 *  - ordering: every item in its correct place
 *
 * A pass is never correct. Any other question type is never graded here, so
 * this cannot reach AI grading or leave anything for manual review.
 */
export async function isCardDrawAnswerCorrect(
  question: StoredQuestion & { correctAnswer: string; questionText: string },
  answer: string,
): Promise<boolean> {
  if (answer === CARD_DRAW_PASS || !isCardDrawQuestionType(question.questionType)) return false;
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
