import * as zod from "zod";
import type {
  CardDrawHostView,
  CardDrawPlayerView,
  CardDrawSubmissionAck,
} from "./generated/types";

/**
 * Runtime validation for the Card Draw shapes in lib/api-spec/openapi.yaml.
 *
 * Hand-written because no Card Draw route exists yet, and code generation
 * only emits Zod schemas for routes. The checks at the bottom of this file
 * fail the typecheck if a schema here and its generated TypeScript type drift
 * apart.
 *
 * Parsing a payload through one of these drops every field that is not
 * listed, so a player view or an acknowledgment built from a wider server
 * object cannot leak points, correctness or a correct answer.
 */

export const CardDrawPhaseSchema = zod.enum(["waiting_for_draw", "open", "locked", "revealed"]);

export const CardDrawCardKindSchema = zod.enum(["question"]);

/**
 * Grading data that may sit in a stored question's options. It must be
 * removed before the question is shown on any screen during play.
 */
export const CARD_DRAW_GRADING_ONLY_OPTION_KEYS = ["alternateAnswers", "rubric"] as const;

const CardDrawQuestionOptionsSchema = zod
  .record(zod.string(), zod.unknown())
  .refine(
    (options) => CARD_DRAW_GRADING_ONLY_OPTION_KEYS.every((key) => !(key in options)),
    { message: "Card Draw question options must not include grading data" },
  )
  .nullable();

/** What a question card shows. Never the correct answer, points or grading data. */
export const CardDrawQuestionSchema = zod.object({
  questionText: zod.string(),
  questionType: zod.enum(["multiple_choice", "write_in", "ordering"]),
  options: CardDrawQuestionOptionsSchema,
  imageUrl: zod.string().nullable(),
});

// ── Player ───────────────────────────────────────────────────────────────────

export const CardDrawPlayerRoundSchema = zod.object({
  roundId: zod.number(),
  roundNumber: zod.number(),
  cardNumber: zod.number(),
  cardKind: CardDrawCardKindSchema,
  question: CardDrawQuestionSchema.nullable(),
  submittedAnswer: zod.string().nullable(),
});

/** A player's view. The same shape before and after the reveal. */
export const CardDrawPlayerViewSchema = zod.object({
  gameId: zod.number(),
  revision: zod.number(),
  phase: CardDrawPhaseSchema,
  round: CardDrawPlayerRoundSchema.nullable(),
});

/** Confirms a submission was recorded. No points, correctness or correct answer. */
export const CardDrawSubmissionAckSchema = zod.object({
  gameId: zod.number(),
  roundId: zod.number(),
  cardNumber: zod.number(),
  submittedAnswer: zod.string(),
  submittedAt: zod.string(),
});

// ── Host ─────────────────────────────────────────────────────────────────────

export const CardDrawHostCardSchema = zod.object({
  cardNumber: zod.number(),
  cardKind: CardDrawCardKindSchema,
  played: zod.boolean(),
});

/** Who has submitted in the active round. No answer content. */
export const CardDrawHostSubmissionSchema = zod.object({
  userId: zod.number(),
  userName: zod.string(),
  submittedAt: zod.string(),
});

export const CardDrawHostResultSchema = zod.object({
  userId: zod.number(),
  userName: zod.string(),
  submittedAnswer: zod.string().nullable(),
  isCorrect: zod.boolean().nullable(),
  points: zod.number(),
});

export const CardDrawHostStandingSchema = zod.object({
  userId: zod.number(),
  userName: zod.string(),
  totalPoints: zod.number(),
  rank: zod.number(),
});

/** correctAnswer and results stay null until the round is revealed. */
export const CardDrawHostRoundSchema = zod.object({
  roundId: zod.number(),
  roundNumber: zod.number(),
  cardNumber: zod.number(),
  cardKind: CardDrawCardKindSchema,
  question: CardDrawQuestionSchema.nullable(),
  correctAnswer: zod.string().nullable(),
  openedAt: zod.string(),
  lockedAt: zod.string().nullable(),
  revealedAt: zod.string().nullable(),
  submissions: zod.array(CardDrawHostSubmissionSchema),
  results: zod.array(CardDrawHostResultSchema).nullable(),
});

export const CardDrawHostViewSchema = zod.object({
  gameId: zod.number(),
  revision: zod.number(),
  phase: CardDrawPhaseSchema,
  deckFrozenAt: zod.string().nullable(),
  cards: zod.array(CardDrawHostCardSchema),
  round: CardDrawHostRoundSchema.nullable(),
  standings: zod.array(CardDrawHostStandingSchema),
});

// ── Keep runtime validation and the generated types in step ─────────────────

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

const playerViewMatchesGeneratedType: Same<
  zod.infer<typeof CardDrawPlayerViewSchema>,
  CardDrawPlayerView
> = true;
const submissionAckMatchesGeneratedType: Same<
  zod.infer<typeof CardDrawSubmissionAckSchema>,
  CardDrawSubmissionAck
> = true;
const hostViewMatchesGeneratedType: Same<
  zod.infer<typeof CardDrawHostViewSchema>,
  CardDrawHostView
> = true;
void playerViewMatchesGeneratedType;
void submissionAckMatchesGeneratedType;
void hostViewMatchesGeneratedType;
