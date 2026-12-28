import * as zod from "zod";
import type {
  CardDrawAvailability,
  CardDrawDeck,
  CardDrawDeckInput,
  CardDrawHostView,
  CardDrawImportInput,
  CardDrawLobby,
  CardDrawRejoinCode,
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
  questionType: zod.enum(["multiple_choice", "write_in", "prediction", "dare", "story"]),
  options: CardDrawQuestionOptionsSchema,
  imageUrl: zod.string().nullable(),
});

// ── Player ───────────────────────────────────────────────────────────────────

/** One player's own award for a revealed card, and their own total. */
export const CardDrawPlayerResultSchema = zod.object({
  points: zod.number(),
  totalScore: zod.number(),
});

/**
 * A prediction card as one player sees it: whether they are the featured
 * player or one of those guessing, and whose answer is being guessed.
 */
export const CardDrawPlayerPredictionSchema = zod.object({
  role: zod.enum(["featured", "guesser"]),
  featuredName: zod.string().nullable(),
});

/**
 * A dare or story card as one player sees it: who performed it, once the
 * host has said, and whether that is this player.
 */
export const CardDrawPlayerPerformanceSchema = zod.object({
  performerName: zod.string().nullable(),
  isPerformer: zod.boolean(),
  // What the host gave that player, from 0 to 5. Null until it is awarded.
  points: zod.number().int().min(0).max(5).nullable(),
});

/**
 * One line of the standings as a player's phone shows them once a card is
 * revealed: a name, a total and a rank. Never an id, and never anything
 * anyone answered.
 */
export const CardDrawPlayerStandingSchema = zod.object({
  rank: zod.number().int(),
  name: zod.string(),
  points: zod.number().int(),
  isYou: zod.boolean(),
});

export const CardDrawPlayerRoundSchema = zod.object({
  roundId: zod.number(),
  roundNumber: zod.number(),
  cardNumber: zod.number(),
  cardKind: CardDrawCardKindSchema,
  question: CardDrawQuestionSchema.nullable(),
  // null: nothing sent yet. Empty: the player passed, or sent nothing before
  // the host locked the card.
  submittedAnswer: zod.string().nullable(),
  // The featured player's own second choice on a prediction card: the answer
  // they think most of the others will guess. null for everyone else.
  predictedAnswer: zod.string().nullable(),
  // null unless the card is a prediction card.
  prediction: CardDrawPlayerPredictionSchema.nullable(),
  // null unless the card is a dare or story card.
  performance: CardDrawPlayerPerformanceSchema.nullable(),
  // null until the host reveals the card.
  result: CardDrawPlayerResultSchema.nullable(),
  // Everyone's name, total and rank, in rank order. null until the host
  // reveals the card.
  standings: zod.array(CardDrawPlayerStandingSchema).nullable(),
});

/**
 * The grand finale as a player sees it: one unscored card that everyone
 * answers aloud once every regular card has been played. The question is
 * null until the host starts the finale.
 */
export const CardDrawPlayerFinaleSchema = zod.object({
  started: zod.boolean(),
  question: CardDrawQuestionSchema.nullable(),
});

/** A player's view. The same shape before and after the reveal. */
export const CardDrawPlayerViewSchema = zod.object({
  gameId: zod.number(),
  revision: zod.number(),
  phase: CardDrawPhaseSchema,
  round: CardDrawPlayerRoundSchema.nullable(),
  // null until every regular card has been played, and for a deck with no finale card.
  finale: CardDrawPlayerFinaleSchema.nullable(),
});

/**
 * Confirms a submission was recorded. No points, correctness or correct
 * answer. An empty submittedAnswer means the player passed.
 */
export const CardDrawSubmissionAckSchema = zod.object({
  gameId: zod.number(),
  roundId: zod.number(),
  cardNumber: zod.number(),
  submittedAnswer: zod.string(),
  // The featured player's second choice on a prediction card, else null.
  predictedAnswer: zod.string().nullable(),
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

/** One player's line on the reveal board. Empty submittedAnswer: passed or sent nothing. */
export const CardDrawHostResultSchema = zod.object({
  userId: zod.number(),
  userName: zod.string(),
  submittedAnswer: zod.string().nullable(),
  // The featured player's second choice on a prediction card, else null.
  predictedAnswer: zod.string().nullable(),
  isCorrect: zod.boolean().nullable(),
  points: zod.number(),
});

export const CardDrawHostStandingSchema = zod.object({
  userId: zod.number(),
  userName: zod.string(),
  totalPoints: zod.number(),
  rank: zod.number(),
});

/**
 * A prediction card on the host screen. Until the card is revealed it says
 * only who is featured and whether their answer is in. What they picked,
 * what they predicted and how the others guessed stay null until Reveal.
 */
export const CardDrawHostPredictionSchema = zod.object({
  featuredUserId: zod.number().nullable(),
  featuredName: zod.string().nullable(),
  featuredAnswered: zod.boolean(),
  // Revealed without an answer from the featured player: nobody scored.
  voided: zod.boolean(),
  featuredAnswer: zod.string().nullable(),
  featuredPrediction: zod.string().nullable(),
  tally: zod.array(zod.object({ choice: zod.string(), count: zod.number() })).nullable(),
  topChoices: zod.array(zod.string()).nullable(),
});

/**
 * A dare or story card on the host screen: who performed it, once the host
 * has awarded the card.
 */
export const CardDrawHostPerformanceSchema = zod.object({
  performerUserId: zod.number().nullable(),
  performerName: zod.string().nullable(),
  // What the host gave that player, from 0 to 5. Null until it is awarded.
  points: zod.number().int().min(0).max(5).nullable(),
});

/**
 * results stays null until the round is revealed. The answer key is never
 * here: it is shown only in final results.
 */
export const CardDrawHostRoundSchema = zod.object({
  roundId: zod.number(),
  roundNumber: zod.number(),
  cardNumber: zod.number(),
  cardKind: CardDrawCardKindSchema,
  question: CardDrawQuestionSchema.nullable(),
  openedAt: zod.string(),
  lockedAt: zod.string().nullable(),
  revealedAt: zod.string().nullable(),
  submissions: zod.array(CardDrawHostSubmissionSchema),
  results: zod.array(CardDrawHostResultSchema).nullable(),
  // null unless the card is a prediction card.
  prediction: CardDrawHostPredictionSchema.nullable(),
  // null unless the card is a dare or story card.
  performance: CardDrawHostPerformanceSchema.nullable(),
});

/**
 * The deck's grand finale card on the host screen. It is not one of `cards`:
 * it is never drawn or scored. `ready` once every regular card has been
 * played and none is in play. The question is null until the host starts
 * the finale, so opening it early shows nothing.
 */
export const CardDrawHostFinaleSchema = zod.object({
  cardNumber: zod.number(),
  ready: zod.boolean(),
  startedAt: zod.string().nullable(),
  question: CardDrawQuestionSchema.nullable(),
});

export const CardDrawHostViewSchema = zod.object({
  gameId: zod.number(),
  revision: zod.number(),
  phase: CardDrawPhaseSchema,
  deckFrozenAt: zod.string().nullable(),
  // The regular cards. The finale card is never among them.
  cards: zod.array(CardDrawHostCardSchema),
  round: CardDrawHostRoundSchema.nullable(),
  standings: zod.array(CardDrawHostStandingSchema),
  // null for a deck with no finale card.
  finale: CardDrawHostFinaleSchema.nullable(),
});

// ── Requests ─────────────────────────────────────────────────────────────────
// Hand-written, like the schemas above: these routes are not in the OpenAPI
// spec yet.

/** Path of every Card Draw route: /api/games/:gameId/card-draw/… */
export const CardDrawGameParams = zod.object({
  gameId: zod.coerce.number().int().positive(),
});

/** Path of the routes that act on one round. */
export const CardDrawRoundParams = zod.object({
  gameId: zod.coerce.number().int().positive(),
  roundId: zod.coerce.number().int().positive(),
});

/** POST /api/games/:gameId/card-draw/rounds — the host opens a card. */
export const CardDrawOpenRoundBody = zod.object({
  cardNumber: zod.number().int().min(1),
});

/**
 * POST /api/games/:gameId/card-draw/finish — the host ends the game. Cards
 * that were never played need an explicit confirmation.
 */
export const CardDrawFinishBody = zod.object({
  confirmEarlyFinish: zod.boolean().optional(),
});

/** What Finish returns. Final results come from the existing results routes. */
export const CardDrawFinishResultSchema = zod.object({
  gameId: zod.number().int(),
  status: zod.literal('completed'),
  playedCards: zod.number().int(),
  unplayedCards: zod.number().int(),
});
export type CardDrawFinishResult = zod.infer<typeof CardDrawFinishResultSchema>;

/** Longest answer a player may send, before any per-card rule applies. */
export const CARD_DRAW_ANSWER_MAX_LENGTH = 2000;

/**
 * POST /api/games/:gameId/card-draw/rounds/:roundId/submissions — a player
 * sends either an answer or a pass, never both. On a prediction card the
 * featured player sends their own answer and their prediction together, as
 * one submission.
 */
export const CardDrawSubmitBody = zod.union([
  zod.object({ answer: zod.string().max(CARD_DRAW_ANSWER_MAX_LENGTH) }).strict(),
  zod.object({
    answer: zod.string().max(CARD_DRAW_ANSWER_MAX_LENGTH),
    predictedAnswer: zod.string().max(CARD_DRAW_ANSWER_MAX_LENGTH),
  }).strict(),
  zod.object({ pass: zod.literal(true) }).strict(),
]);

/**
 * POST /api/games/:gameId/card-draw/rounds/:roundId/lock — the host locks
 * answers. A prediction card whose featured player has not answered is only
 * locked when the host says to void it: nobody will score.
 */
export const CardDrawLockBody = zod.object({
  voidWithoutFeaturedAnswer: zod.boolean().optional(),
});

/**
 * POST /api/games/:gameId/card-draw/rounds/:roundId/award — the host says
 * who performed a dare or story card and gives them 0 (a pass) to 5 points.
 */
export const CardDrawAwardBody = zod.object({
  userId: zod.number().int().positive(),
  points: zod.number().int().min(0).max(5),
}).strict();

/**
 * PUT /api/games/:gameId/card-draw/featured-player — the host picks, by
 * participant id, the joined player prediction cards are about. null clears
 * the choice.
 */
export const CardDrawFeaturedPlayerBody = zod.object({
  participantId: zod.number().int().positive().nullable(),
}).strict();

// ── Setup: availability, the deck and the lobby ─────────────────────────────

/** GET /api/card-draw/availability */
export const CardDrawAvailabilitySchema = zod.object({
  setup: zod.boolean(),
  launch: zod.boolean(),
});

/** One physical card: the number printed on it and the question it holds. */
export const CardDrawDeckCardSchema = zod.object({
  cardNumber: zod.number().int(),
  questionId: zod.number().int(),
});

/** A question that may be given a card number. Never its answer key. */
export const CardDrawDeckQuestionSchema = zod.object({
  questionId: zod.number().int(),
  questionText: zod.string(),
  questionType: zod.string(),
  playable: zod.boolean(),
});

/** GET and PUT /api/games/:gameId/card-draw/deck — what the host's editor gets. */
export const CardDrawDeckSchema = zod.object({
  gameId: zod.number().int(),
  enabled: zod.boolean(),
  editable: zod.boolean(),
  maxCards: zod.number().int(),
  maxCardNumber: zod.number().int(),
  cards: zod.array(CardDrawDeckCardSchema),
  // The number of the grand finale card, one of `cards`, or null when the deck has none.
  finaleCardNumber: zod.number().int().nullable(),
  questions: zod.array(CardDrawDeckQuestionSchema),
});

/** Most entries a deck request may carry, before the game's own limit applies. */
export const CARD_DRAW_DECK_BODY_MAX_CARDS = 200;

/**
 * PUT /api/games/:gameId/card-draw/deck — turn Card Draw on or off for a
 * draft game and replace its card numbers. Whether the numbers are in range
 * and used once is decided by the server's deck rules, not here.
 */
export const CardDrawDeckBody = zod.object({
  enabled: zod.boolean(),
  cards: zod.array(zod.object({
    cardNumber: zod.number().int(),
    questionId: zod.number().int().positive(),
  }).strict()).max(CARD_DRAW_DECK_BODY_MAX_CARDS),
  // Which of `cards` is the grand finale: its number, or null for none. Left
  // out, the card that is the finale now stays the finale.
  finaleCardNumber: zod.number().int().nullable().optional(),
}).strict();

/** Longest text, and most choices or aliases, an import request may carry for one card. */
export const CARD_DRAW_IMPORT_BODY_MAX_TEXT = 2000;
export const CARD_DRAW_IMPORT_BODY_MAX_LIST = 20;

/**
 * POST /api/games/:gameId/card-draw/import — a whole deck the host read from
 * a CSV on their own device and confirmed, for a draft game with no questions
 * yet. The file is never sent: only these cards are.
 *
 * The limits here only keep the request a sensible size. Whether each card
 * has what its format needs, and whether the numbers are the template's, is
 * decided by the shared import rules (@workspace/card-draw-import), which the
 * server runs on every card before saving all of them or none.
 */
export const CardDrawImportBody = zod.object({
  templateId: zod.string().min(1).max(64),
  cards: zod.array(zod.object({
    cardNumber: zod.number().int(),
    format: zod.enum(["trivia", "dare", "predict", "story"]),
    prompt: zod.string().max(CARD_DRAW_IMPORT_BODY_MAX_TEXT),
    choices: zod.array(zod.string().max(CARD_DRAW_IMPORT_BODY_MAX_TEXT)).max(CARD_DRAW_IMPORT_BODY_MAX_LIST),
    acceptedAnswer: zod.string().max(CARD_DRAW_IMPORT_BODY_MAX_TEXT),
    aliases: zod.array(zod.string().max(CARD_DRAW_IMPORT_BODY_MAX_TEXT)).max(CARD_DRAW_IMPORT_BODY_MAX_LIST),
    // The deck's grand finale card. At most one card may say so.
    finale: zod.boolean().optional(),
  }).strict()).min(1).max(CARD_DRAW_DECK_BODY_MAX_CARDS),
}).strict();

/** GET /api/games/:gameId/card-draw/lobby — who has joined, and no answers. */
export const CardDrawLobbySchema = zod.object({
  gameId: zod.number().int(),
  topic: zod.string(),
  status: zod.enum(["waiting", "active", "completed"]),
  accessCode: zod.string().nullable(),
  // The regular cards' numbers. The finale card is not among them.
  cardNumbers: zod.array(zod.number().int()),
  // The grand finale card's number, or null when the deck has none.
  finaleCardNumber: zod.number().int().nullable(),
  deckReady: zod.boolean(),
  launchAvailable: zod.boolean(),
  // The deck holds a prediction card, so a featured player must be chosen.
  needsFeaturedPlayer: zod.boolean(),
  featuredParticipantId: zod.number().int().nullable(),
  players: zod.array(zod.object({
    participantId: zod.number().int(),
    userId: zod.number().int(),
    name: zod.string(),
  })),
});

// ── Rejoining ────────────────────────────────────────────────────────────────

/** How many digits a rejoin code has. */
export const CARD_DRAW_REJOIN_CODE_LENGTH = 6;

/** Path of POST /api/games/:gameId/card-draw/players/:userId/rejoin-code. */
export const CardDrawRejoinCodeParams = zod.object({
  gameId: zod.coerce.number().int().positive(),
  userId: zod.coerce.number().int().positive(),
});

/**
 * What the host gets when they make a rejoin code for a player who lost
 * their place. The code is shown once, here, and only to the host.
 */
export const CardDrawRejoinCodeSchema = zod.object({
  gameId: zod.number().int(),
  userId: zod.number().int(),
  name: zod.string(),
  code: zod.string(),
  expiresAt: zod.string(),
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
const availabilityMatchesGeneratedType: Same<
  zod.infer<typeof CardDrawAvailabilitySchema>,
  CardDrawAvailability
> = true;
const deckMatchesGeneratedType: Same<zod.infer<typeof CardDrawDeckSchema>, CardDrawDeck> = true;
const deckBodyMatchesGeneratedType: Same<zod.infer<typeof CardDrawDeckBody>, CardDrawDeckInput> = true;
const importBodyMatchesGeneratedType: Same<zod.infer<typeof CardDrawImportBody>, CardDrawImportInput> = true;
const lobbyMatchesGeneratedType: Same<zod.infer<typeof CardDrawLobbySchema>, CardDrawLobby> = true;
const rejoinCodeMatchesGeneratedType: Same<zod.infer<typeof CardDrawRejoinCodeSchema>, CardDrawRejoinCode> = true;
void availabilityMatchesGeneratedType;
void deckMatchesGeneratedType;
void deckBodyMatchesGeneratedType;
void importBodyMatchesGeneratedType;
void lobbyMatchesGeneratedType;
void rejoinCodeMatchesGeneratedType;
void playerViewMatchesGeneratedType;
void submissionAckMatchesGeneratedType;
void hostViewMatchesGeneratedType;
