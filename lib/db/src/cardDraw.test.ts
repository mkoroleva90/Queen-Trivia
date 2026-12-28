/**
 * Database-level rules of the Card Draw storage model (migration 0015).
 *
 * Needs a DISPOSABLE database that already has every migration applied:
 *   DATABASE_URL=postgres://… node --experimental-strip-types --test src/cardDraw.test.ts
 *
 * Every test runs inside a transaction that is rolled back, so the suite
 * leaves no rows behind. All names and content are fictional.
 */

import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must point at a disposable database to run cardDraw.test.ts");
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
let client: pg.PoolClient;

before(async () => {
  client = await pool.connect();
});

after(async () => {
  client.release();
  await pool.end();
});

beforeEach(async () => {
  await client.query("BEGIN");
});

afterEach(async () => {
  await client.query("ROLLBACK");
});

// ── Helpers ──────────────────────────────────────────────────────────────────

async function one<T extends pg.QueryResultRow>(sql: string, params: unknown[] = []): Promise<T> {
  const result = await client.query<T>(sql, params);
  assert.equal(result.rows.length, 1, `expected one row from: ${sql}`);
  return result.rows[0]!;
}

/** Runs a statement that must be refused by the named constraint. */
async function refusedBy(constraint: string, sql: string, params: unknown[] = []): Promise<void> {
  await client.query("SAVEPOINT refused");
  let refused: { constraint?: string; message?: string } | null = null;
  try {
    await client.query(sql, params);
  } catch (err) {
    refused = err as { constraint?: string; message?: string };
  }
  await client.query("ROLLBACK TO SAVEPOINT refused");
  assert.ok(refused, `statement was accepted but ${constraint} should refuse it: ${sql}`);
  assert.equal(refused.constraint, constraint, refused.message);
}

async function insertGame(topic: string, extra = ""): Promise<number> {
  const row = await one<{ id: number }>(
    `INSERT INTO games (topic, difficulty, status${extra ? ", play_mode" : ""})
     VALUES ($1, 'easy', 'active'${extra ? ", $2" : ""}) RETURNING id`,
    extra ? [topic, extra] : [topic],
  );
  return row.id;
}

async function insertQuestion(gameId: number, text: string): Promise<number> {
  const row = await one<{ id: number }>(
    `INSERT INTO questions (game_id, question_text, question_type, correct_answer)
     VALUES ($1, $2, 'write_in', 'Quillhaven') RETURNING id`,
    [gameId, text],
  );
  return row.id;
}

async function insertPlayer(name: string): Promise<number> {
  const row = await one<{ id: number }>("INSERT INTO users (name) VALUES ($1) RETURNING id", [name]);
  return row.id;
}

async function insertCard(gameId: number, cardNumber: number, questionId: number): Promise<number> {
  const row = await one<{ id: number }>(
    `INSERT INTO card_draw_cards (game_id, card_number, question_id)
     VALUES ($1, $2, $3) RETURNING id`,
    [gameId, cardNumber, questionId],
  );
  return row.id;
}

async function openRound(gameId: number, cardId: number, roundNumber: number): Promise<number> {
  const row = await one<{ id: number }>(
    `INSERT INTO card_draw_rounds (game_id, card_id, round_number)
     VALUES ($1, $2, $3) RETURNING id`,
    [gameId, cardId, roundNumber],
  );
  return row.id;
}

async function finishRound(roundId: number): Promise<void> {
  await client.query(
    `UPDATE card_draw_rounds
     SET locked_at = NOW(), revealed_at = NOW(), closed_at = NOW()
     WHERE id = $1`,
    [roundId],
  );
}

/** A launched Card Draw game with a frozen deck on the given card numbers. */
async function seedCardDrawGame(topic: string, cardNumbers: number[]) {
  const gameId = await insertGame(topic, "card_draw");
  const cards = new Map<number, number>();
  const questions = new Map<number, number>();
  for (const cardNumber of cardNumbers) {
    const questionId = await insertQuestion(gameId, `${topic} card ${cardNumber}?`);
    questions.set(cardNumber, questionId);
    cards.set(cardNumber, await insertCard(gameId, cardNumber, questionId));
  }
  await client.query(
    "INSERT INTO card_draw_games (game_id, deck_frozen_at) VALUES ($1, NOW())",
    [gameId],
  );
  return { gameId, cards, questions };
}

// ── Mode ─────────────────────────────────────────────────────────────────────

describe("play mode", () => {
  it("defaults a game to self-paced and needs no Card Draw rows", async () => {
    const gameId = await insertGame("Fictional regular quiz");
    const game = await one<{ play_mode: string; status: string }>(
      "SELECT play_mode, status FROM games WHERE id = $1",
      [gameId],
    );
    assert.equal(game.play_mode, "self_paced");
    assert.equal(game.status, "active");
    const state = await client.query("SELECT 1 FROM card_draw_games WHERE game_id = $1", [gameId]);
    assert.equal(state.rows.length, 0);
  });

  it("refuses an unknown play mode", async () => {
    await refusedBy(
      "games_play_mode_check",
      "INSERT INTO games (topic, difficulty, play_mode) VALUES ('Fictional', 'easy', 'speed_round')",
    );
  });
});

// ── Deck ─────────────────────────────────────────────────────────────────────

describe("deck: card number → content", () => {
  it("refuses a duplicate card number within one game", async () => {
    const { gameId } = await seedCardDrawGame("Fictional deck", [1, 2, 3]);
    const extraQuestion = await insertQuestion(gameId, "A second card 2?");
    await refusedBy(
      "card_draw_cards_game_id_card_number_unique",
      "INSERT INTO card_draw_cards (game_id, card_number, question_id) VALUES ($1, 2, $2)",
      [gameId, extraQuestion],
    );
  });

  it("lets two games use the same card number for different content", async () => {
    const first = await seedCardDrawGame("Fictional birthday deck", [7]);
    const second = await seedCardDrawGame("Fictional picnic deck", [7]);
    const rows = await client.query<{ game_id: number; question_id: number }>(
      `SELECT game_id, question_id FROM card_draw_cards
       WHERE card_number = 7 AND game_id = ANY($1::int[]) ORDER BY game_id`,
      [[first.gameId, second.gameId]],
    );
    assert.deepEqual(
      rows.rows.map((row) => row.question_id),
      [first.questions.get(7), second.questions.get(7)],
    );
  });

  it("refuses the same question on two cards", async () => {
    const { gameId, questions } = await seedCardDrawGame("Fictional deck", [1]);
    await refusedBy(
      "card_draw_cards_game_id_question_id_unique",
      "INSERT INTO card_draw_cards (game_id, card_number, question_id) VALUES ($1, 2, $2)",
      [gameId, questions.get(1)],
    );
  });

  it("refuses a card that points at another game's question", async () => {
    const mine = await seedCardDrawGame("Fictional deck", [1]);
    const theirs = await seedCardDrawGame("Someone else's fictional deck", [1]);
    await refusedBy(
      "card_draw_cards_game_question_fk",
      "INSERT INTO card_draw_cards (game_id, card_number, question_id) VALUES ($1, 2, $2)",
      [mine.gameId, theirs.questions.get(1)],
    );
  });

  it("refuses card number zero and a question card with no question", async () => {
    const { gameId } = await seedCardDrawGame("Fictional deck", [1]);
    const question = await insertQuestion(gameId, "Card zero?");
    await refusedBy(
      "card_draw_cards_card_number_check",
      "INSERT INTO card_draw_cards (game_id, card_number, question_id) VALUES ($1, 0, $2)",
      [gameId, question],
    );
    await refusedBy(
      "card_draw_cards_question_card_check",
      "INSERT INTO card_draw_cards (game_id, card_number) VALUES ($1, 2)",
      [gameId],
    );
  });

  it("allows special cards that have no question or fixed answer", async () => {
    const { gameId } = await seedCardDrawGame("Fictional deck", [1]);
    await client.query(
      `INSERT INTO card_draw_cards (game_id, card_number, card_kind)
       VALUES ($1, 2, 'fictional_special'), ($1, 3, 'fictional_special')`,
      [gameId],
    );
    const count = await one<{ n: number }>(
      "SELECT count(*)::int AS n FROM card_draw_cards WHERE game_id = $1 AND question_id IS NULL",
      [gameId],
    );
    assert.equal(count.n, 2);
  });
});

// ── Rounds ───────────────────────────────────────────────────────────────────

describe("rounds", () => {
  it("records nonsequential draws in the order they were played", async () => {
    const { gameId, cards } = await seedCardDrawGame("Fictional deck", [2, 7, 18]);
    let roundNumber = 0;
    for (const cardNumber of [7, 2, 18]) {
      roundNumber += 1;
      await finishRound(await openRound(gameId, cards.get(cardNumber)!, roundNumber));
    }
    const history = await client.query<{ round_number: number; card_number: number }>(
      `SELECT r.round_number, c.card_number
       FROM card_draw_rounds r JOIN card_draw_cards c ON c.id = r.card_id
       WHERE r.game_id = $1 ORDER BY r.round_number`,
      [gameId],
    );
    assert.deepEqual(history.rows, [
      { round_number: 1, card_number: 7 },
      { round_number: 2, card_number: 2 },
      { round_number: 3, card_number: 18 },
    ]);
  });

  it("refuses a second active round in the same game", async () => {
    const { gameId, cards } = await seedCardDrawGame("Fictional deck", [1, 2]);
    await openRound(gameId, cards.get(1)!, 1);
    await refusedBy(
      "card_draw_rounds_one_active_per_game",
      "INSERT INTO card_draw_rounds (game_id, card_id, round_number) VALUES ($1, $2, 2)",
      [gameId, cards.get(2)],
    );
  });

  it("lets two games each have an active round on the same card number", async () => {
    const first = await seedCardDrawGame("Fictional birthday deck", [7]);
    const second = await seedCardDrawGame("Fictional picnic deck", [7]);
    await openRound(first.gameId, first.cards.get(7)!, 1);
    await openRound(second.gameId, second.cards.get(7)!, 1);
    const active = await one<{ n: number }>(
      `SELECT count(*)::int AS n FROM card_draw_rounds
       WHERE closed_at IS NULL AND game_id = ANY($1::int[])`,
      [[first.gameId, second.gameId]],
    );
    assert.equal(active.n, 2);
  });

  it("refuses playing a card twice", async () => {
    const { gameId, cards } = await seedCardDrawGame("Fictional deck", [1, 2]);
    await finishRound(await openRound(gameId, cards.get(1)!, 1));
    await refusedBy(
      "card_draw_rounds_game_id_card_id_unique",
      "INSERT INTO card_draw_rounds (game_id, card_id, round_number) VALUES ($1, $2, 2)",
      [gameId, cards.get(1)],
    );
  });

  it("refuses a round on another game's card", async () => {
    const mine = await seedCardDrawGame("Fictional deck", [1]);
    const theirs = await seedCardDrawGame("Someone else's fictional deck", [1]);
    await refusedBy(
      "card_draw_rounds_game_card_fk",
      "INSERT INTO card_draw_rounds (game_id, card_id, round_number) VALUES ($1, $2, 1)",
      [mine.gameId, theirs.cards.get(1)],
    );
  });

  it("refuses revealing before locking and closing before revealing", async () => {
    const { gameId, cards } = await seedCardDrawGame("Fictional deck", [1]);
    const roundId = await openRound(gameId, cards.get(1)!, 1);
    await refusedBy(
      "card_draw_rounds_reveal_after_lock_check",
      "UPDATE card_draw_rounds SET revealed_at = NOW() WHERE id = $1",
      [roundId],
    );
    await refusedBy(
      "card_draw_rounds_close_after_reveal_check",
      "UPDATE card_draw_rounds SET locked_at = NOW(), closed_at = NOW() WHERE id = $1",
      [roundId],
    );
  });
});

// ── Live state ───────────────────────────────────────────────────────────────

describe("live state", () => {
  it("walks waiting → open → locked → revealed → waiting without touching game status", async () => {
    const { gameId, cards } = await seedCardDrawGame("Fictional deck", [4]);
    const roundId = await openRound(gameId, cards.get(4)!, 1);
    const step = (phase: string, activeRoundId: number | null) =>
      client.query(
        `UPDATE card_draw_games
         SET phase = $2, active_round_id = $3, revision = revision + 1
         WHERE game_id = $1`,
        [gameId, phase, activeRoundId],
      );

    await step("open", roundId);
    await client.query("UPDATE card_draw_rounds SET locked_at = NOW() WHERE id = $1", [roundId]);
    await step("locked", roundId);
    await client.query("UPDATE card_draw_rounds SET revealed_at = NOW() WHERE id = $1", [roundId]);
    await step("revealed", roundId);
    await client.query("UPDATE card_draw_rounds SET closed_at = NOW() WHERE id = $1", [roundId]);
    await step("waiting_for_draw", null);

    const state = await one<{ phase: string; active_round_id: number | null; revision: number }>(
      "SELECT phase, active_round_id, revision FROM card_draw_games WHERE game_id = $1",
      [gameId],
    );
    assert.deepEqual(state, { phase: "waiting_for_draw", active_round_id: null, revision: 4 });
    const game = await one<{ status: string }>("SELECT status FROM games WHERE id = $1", [gameId]);
    assert.equal(game.status, "active");
  });

  it("refuses a phase that disagrees with the active round", async () => {
    const { gameId, cards } = await seedCardDrawGame("Fictional deck", [1]);
    const roundId = await openRound(gameId, cards.get(1)!, 1);
    await refusedBy(
      "card_draw_games_phase_round_check",
      "UPDATE card_draw_games SET phase = 'open' WHERE game_id = $1",
      [gameId],
    );
    await refusedBy(
      "card_draw_games_phase_round_check",
      "UPDATE card_draw_games SET active_round_id = $2 WHERE game_id = $1",
      [gameId, roundId],
    );
    await refusedBy(
      "card_draw_games_phase_check",
      "UPDATE card_draw_games SET phase = 'paused' WHERE game_id = $1",
      [gameId],
    );
  });

  it("refuses opening a round before the deck is frozen", async () => {
    const { gameId, cards } = await seedCardDrawGame("Fictional deck", [1]);
    const roundId = await openRound(gameId, cards.get(1)!, 1);
    await client.query("UPDATE card_draw_games SET deck_frozen_at = NULL WHERE game_id = $1", [gameId]);
    await refusedBy(
      "card_draw_games_phase_round_check",
      "UPDATE card_draw_games SET phase = 'open', active_round_id = $2 WHERE game_id = $1",
      [gameId, roundId],
    );
  });

  it("refuses pointing a game at another game's round", async () => {
    const mine = await seedCardDrawGame("Fictional deck", [1]);
    const theirs = await seedCardDrawGame("Someone else's fictional deck", [1]);
    const theirRound = await openRound(theirs.gameId, theirs.cards.get(1)!, 1);
    await refusedBy(
      "card_draw_games_active_round_fk",
      "UPDATE card_draw_games SET phase = 'open', active_round_id = $2 WHERE game_id = $1",
      [mine.gameId, theirRound],
    );
  });
});

// ── Submissions and awards ───────────────────────────────────────────────────

describe("submissions and awards", () => {
  it("keeps one submission per player per round", async () => {
    const { gameId, cards } = await seedCardDrawGame("Fictional deck", [1, 2]);
    const pip = await insertPlayer("Pip Fictional");
    const wren = await insertPlayer("Wren Fictional");
    const firstRound = await openRound(gameId, cards.get(1)!, 1);
    const submit = (roundId: number, userId: number, answer: string) =>
      client.query(
        `INSERT INTO card_draw_submissions (game_id, round_id, user_id, submitted_answer)
         VALUES ($1, $2, $3, $4)`,
        [gameId, roundId, userId, answer],
      );

    await submit(firstRound, pip, "Quillhaven");
    await submit(firstRound, wren, "Mossford");
    await refusedBy(
      "card_draw_submissions_round_id_user_id_unique",
      `INSERT INTO card_draw_submissions (game_id, round_id, user_id, submitted_answer)
       VALUES ($1, $2, $3, 'A second try')`,
      [gameId, firstRound, pip],
    );

    await finishRound(firstRound);
    const secondRound = await openRound(gameId, cards.get(2)!, 2);
    await submit(secondRound, pip, "Quillhaven");
    const count = await one<{ n: number }>(
      "SELECT count(*)::int AS n FROM card_draw_submissions WHERE game_id = $1",
      [gameId],
    );
    assert.equal(count.n, 3);
  });

  it("refuses a submission filed under the wrong game", async () => {
    const mine = await seedCardDrawGame("Fictional deck", [1]);
    const theirs = await seedCardDrawGame("Someone else's fictional deck", [1]);
    const pip = await insertPlayer("Pip Fictional");
    const theirRound = await openRound(theirs.gameId, theirs.cards.get(1)!, 1);
    await refusedBy(
      "card_draw_submissions_game_round_fk",
      `INSERT INTO card_draw_submissions (game_id, round_id, user_id, submitted_answer)
       VALUES ($1, $2, $3, 'Quillhaven')`,
      [mine.gameId, theirRound, pip],
    );
  });

  it("keeps one award per player per round and allows awards with no fixed answer", async () => {
    const { gameId, cards } = await seedCardDrawGame("Fictional deck", [1]);
    const pip = await insertPlayer("Pip Fictional");
    const wren = await insertPlayer("Wren Fictional");
    const roundId = await openRound(gameId, cards.get(1)!, 1);

    await client.query(
      `INSERT INTO card_draw_awards (game_id, round_id, user_id, points, is_correct)
       VALUES ($1, $2, $3, 1, true)`,
      [gameId, roundId, pip],
    );
    // No submission and no right-or-wrong: a host-given point on a special card.
    await client.query(
      "INSERT INTO card_draw_awards (game_id, round_id, user_id, points) VALUES ($1, $2, $3, 1)",
      [gameId, roundId, wren],
    );
    await refusedBy(
      "card_draw_awards_round_id_user_id_unique",
      "INSERT INTO card_draw_awards (game_id, round_id, user_id, points) VALUES ($1, $2, $3, 1)",
      [gameId, roundId, pip],
    );
    await refusedBy(
      "card_draw_awards_points_check",
      "UPDATE card_draw_awards SET points = -1 WHERE round_id = $1 AND user_id = $2",
      [roundId, pip],
    );

    const totals = await client.query<{ user_id: number; total: number }>(
      `SELECT user_id, sum(points)::int AS total FROM card_draw_awards
       WHERE game_id = $1 GROUP BY user_id ORDER BY user_id`,
      [gameId],
    );
    assert.deepEqual(totals.rows, [
      { user_id: pip, total: 1 },
      { user_id: wren, total: 1 },
    ]);
  });
});

// ── Deletion ─────────────────────────────────────────────────────────────────

describe("deletion", () => {
  it("refuses deleting a question that a card still points at", async () => {
    const { questions } = await seedCardDrawGame("Fictional deck", [1]);
    await refusedBy(
      "card_draw_cards_game_question_fk",
      "DELETE FROM questions WHERE id = $1",
      [questions.get(1)],
    );
  });

  it("removes every Card Draw row when the game is deleted mid-round", async () => {
    const { gameId, cards } = await seedCardDrawGame("Fictional deck", [1, 2]);
    const pip = await insertPlayer("Pip Fictional");
    const roundId = await openRound(gameId, cards.get(1)!, 1);
    await client.query(
      "UPDATE card_draw_games SET phase = 'open', active_round_id = $2 WHERE game_id = $1",
      [gameId, roundId],
    );
    await client.query(
      `INSERT INTO card_draw_submissions (game_id, round_id, user_id, submitted_answer)
       VALUES ($1, $2, $3, 'Quillhaven')`,
      [gameId, roundId, pip],
    );
    await client.query(
      "INSERT INTO card_draw_awards (game_id, round_id, user_id, points) VALUES ($1, $2, $3, 1)",
      [gameId, roundId, pip],
    );

    await client.query("DELETE FROM games WHERE id = $1", [gameId]);

    for (const table of [
      "card_draw_games",
      "card_draw_cards",
      "card_draw_rounds",
      "card_draw_submissions",
      "card_draw_awards",
      "questions",
    ]) {
      const left = await one<{ n: number }>(
        `SELECT count(*)::int AS n FROM ${table} WHERE game_id = $1`,
        [gameId],
      );
      assert.equal(left.n, 0, `${table} still has rows for the deleted game`);
    }
  });

  it("still deletes a regular game the way it always has", async () => {
    const gameId = await insertGame("Fictional regular quiz");
    await insertQuestion(gameId, "A regular question?");
    await client.query("DELETE FROM games WHERE id = $1", [gameId]);
    const left = await one<{ n: number }>(
      "SELECT count(*)::int AS n FROM questions WHERE game_id = $1",
      [gameId],
    );
    assert.equal(left.n, 0);
  });
});
