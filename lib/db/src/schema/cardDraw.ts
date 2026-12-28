import {
  pgTable,
  text,
  serial,
  integer,
  boolean,
  timestamp,
  unique,
  uniqueIndex,
  index,
  check,
  foreignKey,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { gamesTable } from "./games";
import { questionsTable } from "./questions";
import { usersTable } from "./users";
import { gameParticipantsTable } from "./gameParticipants";

/**
 * Card Draw storage (migrations 0015 to 0019).
 *
 * A game opts in with games.play_mode = 'card_draw'. Everything below is
 * unused by self-paced games, including Host & play.
 *
 * games.status (waiting / active / completed) keeps its meaning. The Card
 * Draw cycle is a separate phase stored in card_draw_games:
 *
 *   waiting_for_draw → open → locked → revealed → waiting_for_draw
 *
 * games.current_question_id is deliberately not used: it has no phase, no
 * history and no foreign key, and a special card has no question to point at.
 *
 * Rows are removed only when their game (or player) is deleted.
 */

/** Live phases of a Card Draw game. Independent of the game's status. */
export const CARD_DRAW_PHASES = [
  "waiting_for_draw",
  "open",
  "locked",
  "revealed",
] as const;
export type CardDrawPhase = (typeof CARD_DRAW_PHASES)[number];

/**
 * Kinds of card. Only 'question' exists today. The column has no database
 * value list, so a later special kind (no fixed answer) is a code-only change.
 */
export const CARD_DRAW_CARD_KINDS = ["question"] as const;
export type CardDrawCardKind = (typeof CARD_DRAW_CARD_KINDS)[number];

/**
 * The deck: physical card number → content, per game.
 *
 * Numbers are unique within a game and free to repeat across games. A
 * question card must point at a question of the same game; any other kind may
 * leave question_id empty. The mapping is written at launch and must not
 * change once card_draw_games.deck_frozen_at is set (enforced by the server).
 */
export const cardDrawCardsTable = pgTable(
  "card_draw_cards",
  {
    id: serial("id").primaryKey(),
    gameId: integer("game_id")
      .notNull()
      .references(() => gamesTable.id, { onDelete: "cascade" }),
    cardNumber: integer("card_number").notNull(),
    cardKind: text("card_kind", { enum: CARD_DRAW_CARD_KINDS })
      .notNull()
      .default("question"),
    questionId: integer("question_id"),
    // The deck's grand finale card: kept for the end of the game, answered
    // aloud by everyone and never scored. It is not drawn as a regular card.
    isFinale: boolean("is_finale").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "card_draw_cards_game_question_fk",
      columns: [t.gameId, t.questionId],
      foreignColumns: [questionsTable.gameId, questionsTable.id],
    }),
    unique().on(t.gameId, t.cardNumber),
    unique().on(t.gameId, t.questionId),
    unique().on(t.gameId, t.id),
    check("card_draw_cards_card_number_check", sql`${t.cardNumber} >= 1`),
    check(
      "card_draw_cards_question_card_check",
      sql`${t.cardKind} <> 'question' OR ${t.questionId} IS NOT NULL`,
    ),
    // A deck has at most one finale card.
    uniqueIndex("card_draw_cards_one_finale_per_game")
      .on(t.gameId)
      .where(sql`${t.isFinale}`),
  ],
);

/**
 * One row per drawn card, kept as the game's history. round_number is the
 * order of play, which need not follow card numbers.
 *
 * A card can be played once per game, and a game has at most one round that
 * is not yet closed.
 */
export const cardDrawRoundsTable = pgTable(
  "card_draw_rounds",
  {
    id: serial("id").primaryKey(),
    gameId: integer("game_id")
      .notNull()
      .references(() => gamesTable.id, { onDelete: "cascade" }),
    cardId: integer("card_id").notNull(),
    roundNumber: integer("round_number").notNull(),
    openedAt: timestamp("opened_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    revealedAt: timestamp("revealed_at", { withTimezone: true }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    // Prediction cards only. Who the card is about, fixed when it is opened.
    featuredUserId: integer("featured_user_id"),
    // Set at Reveal when the featured player gave no answer: nobody scores.
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    // Dare and story cards only. The player who performed the card, chosen
    // by the host when they award it.
    performerUserId: integer("performer_user_id"),
  },
  (t) => [
    foreignKey({
      name: "card_draw_rounds_game_card_fk",
      columns: [t.gameId, t.cardId],
      foreignColumns: [cardDrawCardsTable.gameId, cardDrawCardsTable.id],
    }),
    foreignKey({
      name: "card_draw_rounds_featured_user_fk",
      columns: [t.featuredUserId],
      foreignColumns: [usersTable.id],
    }).onDelete("set null"),
    foreignKey({
      name: "card_draw_rounds_performer_user_fk",
      columns: [t.performerUserId],
      foreignColumns: [usersTable.id],
    }).onDelete("set null"),
    unique().on(t.gameId, t.cardId),
    unique().on(t.gameId, t.roundNumber),
    unique().on(t.gameId, t.id),
    check("card_draw_rounds_round_number_check", sql`${t.roundNumber} >= 1`),
    check(
      "card_draw_rounds_reveal_after_lock_check",
      sql`${t.revealedAt} IS NULL OR ${t.lockedAt} IS NOT NULL`,
    ),
    check(
      "card_draw_rounds_close_after_reveal_check",
      sql`${t.closedAt} IS NULL OR ${t.revealedAt} IS NOT NULL`,
    ),
    check(
      "card_draw_rounds_void_after_reveal_check",
      sql`${t.voidedAt} IS NULL OR ${t.revealedAt} IS NOT NULL`,
    ),
    uniqueIndex("card_draw_rounds_one_active_per_game")
      .on(t.gameId)
      .where(sql`${t.closedAt} IS NULL`),
  ],
);

/**
 * Live state of a Card Draw game: its phase, the active round and a revision
 * that goes up on every change so clients can tell a stale view from a fresh
 * one. There is no active round while waiting for a draw.
 */
export const cardDrawGamesTable = pgTable(
  "card_draw_games",
  {
    gameId: integer("game_id")
      .primaryKey()
      .references(() => gamesTable.id, { onDelete: "cascade" }),
    phase: text("phase", { enum: CARD_DRAW_PHASES })
      .notNull()
      .default("waiting_for_draw"),
    activeRoundId: integer("active_round_id"),
    revision: integer("revision").notNull().default(0),
    // Set at launch. From then on the deck in card_draw_cards is fixed.
    deckFrozenAt: timestamp("deck_frozen_at", { withTimezone: true }),
    // The player prediction cards are about, chosen by the host from those
    // who joined. Emptied when that player leaves the game. The row can
    // exist before launch to hold this choice; the deck is still not frozen.
    featuredParticipantId: integer("featured_participant_id"),
    // When the host started the grand finale. Null until then.
    finaleStartedAt: timestamp("finale_started_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "card_draw_games_active_round_fk",
      columns: [t.gameId, t.activeRoundId],
      foreignColumns: [cardDrawRoundsTable.gameId, cardDrawRoundsTable.id],
    }),
    foreignKey({
      name: "card_draw_games_featured_participant_fk",
      columns: [t.featuredParticipantId],
      foreignColumns: [gameParticipantsTable.id],
    }).onDelete("set null"),
    check(
      "card_draw_games_phase_check",
      sql`${t.phase} IN ('waiting_for_draw', 'open', 'locked', 'revealed')`,
    ),
    check("card_draw_games_revision_check", sql`${t.revision} >= 0`),
    check(
      "card_draw_games_phase_round_check",
      sql`(${t.phase} = 'waiting_for_draw' AND ${t.activeRoundId} IS NULL) OR (${t.phase} <> 'waiting_for_draw' AND ${t.activeRoundId} IS NOT NULL AND ${t.deckFrozenAt} IS NOT NULL)`,
    ),
  ],
);

/** What a player sent for a round. One per player per round. */
export const cardDrawSubmissionsTable = pgTable(
  "card_draw_submissions",
  {
    id: serial("id").primaryKey(),
    gameId: integer("game_id")
      .notNull()
      .references(() => gamesTable.id, { onDelete: "cascade" }),
    roundId: integer("round_id").notNull(),
    userId: integer("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    submittedAnswer: text("submitted_answer").notNull(),
    // Prediction cards only, and only from the featured player: their guess
    // at the most popular answer among the others.
    predictedAnswer: text("predicted_answer"),
    submittedAt: timestamp("submitted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "card_draw_submissions_game_round_fk",
      columns: [t.gameId, t.roundId],
      foreignColumns: [cardDrawRoundsTable.gameId, cardDrawRoundsTable.id],
    }),
    unique().on(t.roundId, t.userId),
  ],
);

/**
 * Points given to a player for a round. Separate from submissions so a
 * special card can award points without a fixed answer (isCorrect stays null)
 * or without any submission at all.
 */
export const cardDrawAwardsTable = pgTable(
  "card_draw_awards",
  {
    id: serial("id").primaryKey(),
    gameId: integer("game_id")
      .notNull()
      .references(() => gamesTable.id, { onDelete: "cascade" }),
    roundId: integer("round_id").notNull(),
    userId: integer("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    points: integer("points").notNull().default(0),
    isCorrect: boolean("is_correct"),
    awardedAt: timestamp("awarded_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "card_draw_awards_game_round_fk",
      columns: [t.gameId, t.roundId],
      foreignColumns: [cardDrawRoundsTable.gameId, cardDrawRoundsTable.id],
    }),
    unique().on(t.roundId, t.userId),
    check("card_draw_awards_points_check", sql`${t.points} >= 0`),
    index("idx_card_draw_awards_game_user").on(t.gameId, t.userId),
  ],
);

export type CardDrawCard = typeof cardDrawCardsTable.$inferSelect;
export type CardDrawRound = typeof cardDrawRoundsTable.$inferSelect;
export type CardDrawGame = typeof cardDrawGamesTable.$inferSelect;
export type CardDrawSubmission = typeof cardDrawSubmissionsTable.$inferSelect;
export type CardDrawAward = typeof cardDrawAwardsTable.$inferSelect;

/**
 * A short code the host gives to a player who lost their place, so they come
 * back as the same player instead of joining again as a second one. Only a
 * hash is kept. A code works once, for a short time, and stops working after
 * a few wrong tries. At most one per player per game.
 */
export const cardDrawRejoinCodesTable = pgTable(
  "card_draw_rejoin_codes",
  {
    id: serial("id").primaryKey(),
    gameId: integer("game_id")
      .notNull()
      .references(() => gamesTable.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    failedAttempts: integer("failed_attempts").notNull().default(0),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("card_draw_rejoin_codes_game_user_key").on(t.gameId, t.userId),
    check("card_draw_rejoin_codes_failed_attempts_check", sql`${t.failedAttempts} >= 0`),
  ],
);
