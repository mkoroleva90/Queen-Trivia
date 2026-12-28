/**
 * Integration tests for the Card Draw import: saving a whole deck the host
 * read from a CSV and confirmed, into an empty draft.
 *
 * Run with:
 *   node --experimental-strip-types --test src/routes/cardDrawImport.test.ts
 * (Requires dist/app.mjs — run `pnpm run build` first — and a DATABASE_URL
 * pointing at a disposable database with every migration applied.)
 * All names and content are fictional.
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import request from "supertest";
import pg from "pg";
import {
  cardDrawImportCards,
  readCardDrawImport,
  type CardDrawImportCard,
} from "../../../../lib/card-draw-import/src/index.ts";
import { fixtureCsv } from "../../../../lib/card-draw-import/src/fixture.ts";

process.env.SESSION_SECRET = "test-secret-for-unit-tests-32chars!!";
process.env.CARD_DRAW_SETUP_ENABLED = "true";
process.env.CARD_DRAW_LAUNCH_ENABLED = "true";

const { default: app } = await import("../../dist/app.mjs") as {
  default: import("express").Express;
};

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be set to run cardDrawImport.test.ts");
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

// ── Fixtures ─────────────────────────────────────────────────────────────────

const RUN = `${process.pid}_${Date.now()}`;
let codeCount = 0;
/** A room code unique to this run: letters and digits only. */
const roomCode = () => `CI${(codeCount++).toString(36).toUpperCase()}${String(Date.now()).slice(-6)}${String(process.pid % 1000).padStart(3, "0")}`.slice(0, 12);

type Host = { id: number; token: string };
type Game = { id: number; code: string };
type Player = { userId: number; participantId: number; name: string; cookie: string[] };

/** The aliases the host types for card 02 while looking over the preview. */
const BAKER_ALIASES = ["Dessie Plumtree", "Odessa"];

/**
 * The cards a host would confirm for the fictional export: read from the
 * shuffled CSV as it is, with two aliases typed for the baker's card.
 */
function confirmedDeck(): CardDrawImportCard[] {
  const read = readCardDrawImport(fixtureCsv());
  assert.equal(read.ok, true);
  if (!read.ok) throw new Error("unreachable");
  const cards = cardDrawImportCards(read.rows);
  assert.ok(cards, "the fixture deck is complete");
  return cards.map((card) => (card.cardNumber === 2 ? { ...card, aliases: BAKER_ALIASES } : card));
}

/** The deck with one card changed. */
function deckWith(cardNumber: number, change: Partial<CardDrawImportCard>): CardDrawImportCard[] {
  return confirmedDeck().map((card) => (card.cardNumber === cardNumber ? { ...card, ...change } : card));
}

function adminToken(adminAccountId: number): string {
  const encoded = Buffer.from(JSON.stringify({
    role: "admin",
    adminAccountId,
    iat: Date.now(),
  })).toString("base64url");
  const signature = crypto
    .createHmac("sha256", process.env.SESSION_SECRET!)
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${signature}`;
}

async function seedHost(label: string): Promise<Host> {
  const { rows } = await pool.query<{ id: number }>(
    "INSERT INTO admin_accounts (email, email_verified, display_name) VALUES ($1, TRUE, $2) RETURNING id",
    [`__test__card_import_${label}_${RUN}@example.test`, `__test__cim_host_${label}`],
  );
  return { id: rows[0]!.id, token: adminToken(rows[0]!.id) };
}

const gameIds: number[] = [];

/** A draft with no questions, as "write your own" makes one. */
async function seedEmptyDraft(ownerId: number, status = "waiting"): Promise<Game> {
  const code = roomCode();
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO games (topic, difficulty, question_count, status, access_code, created_by_admin, owner_admin_id, play_mode, host_plays_along)
     VALUES ('Fictional birthday missions', 'easy', 0, $1, $2, TRUE, $3, 'self_paced', FALSE)
     RETURNING id`,
    [status, code, ownerId],
  );
  gameIds.push(rows[0]!.id);
  return { id: rows[0]!.id, code };
}

const asHost = (host: Host) => ({
  get: (path: string) => request(app).get(path).set("Authorization", `Bearer ${host.token}`),
  post: (path: string, body: object = {}) =>
    request(app).post(path).set("Authorization", `Bearer ${host.token}`).send(body),
  put: (path: string, body: object) =>
    request(app).put(path).set("Authorization", `Bearer ${host.token}`).send(body),
  patch: (path: string, body: object) =>
    request(app).patch(path).set("Authorization", `Bearer ${host.token}`).send(body),
});

const importPath = (game: Game) => `/api/games/${game.id}/card-draw/import`;
const importDeck = (host: Host, game: Game, cards: unknown, templateId = "birthday_18") =>
  asHost(host).post(importPath(game), { templateId, cards });

type StoredQuestion = {
  card_number: number;
  question_text: string;
  question_type: string;
  correct_answer: string;
  options: Record<string, unknown> | null;
  points: number;
  order_index: number;
};

/** The game's cards and the questions they hold, lowest number first. */
async function storedDeck(gameId: number): Promise<StoredQuestion[]> {
  const { rows } = await pool.query<StoredQuestion>(
    `SELECT c.card_number, q.question_text, q.question_type, q.correct_answer, q.options, q.points, q.order_index
       FROM card_draw_cards c JOIN questions q ON q.id = c.question_id
      WHERE c.game_id = $1 ORDER BY c.card_number`,
    [gameId],
  );
  return rows;
}

async function counts(gameId: number) {
  const { rows } = await pool.query<{ questions: number; cards: number; play_mode: string; question_count: number; host_plays_along: boolean }>(
    `SELECT (SELECT count(*)::int FROM questions WHERE game_id = g.id) AS questions,
            (SELECT count(*)::int FROM card_draw_cards WHERE game_id = g.id) AS cards,
            g.play_mode, g.question_count, g.host_plays_along
       FROM games g WHERE g.id = $1`,
    [gameId],
  );
  return rows[0]!;
}

/** Nothing of an import was kept: no question, no card, the game as it was. */
async function assertNothingSaved(game: Game): Promise<void> {
  assert.deepEqual(await counts(game.id), {
    questions: 0,
    cards: 0,
    play_mode: "self_paced",
    question_count: 0,
    host_plays_along: false,
  });
}

/** Every key at any depth of a payload. */
function allKeys(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) allKeys(item, found);
  } else if (value && typeof value === "object") {
    for (const [key, inner] of Object.entries(value)) {
      found.add(key);
      allKeys(inner, found);
    }
  }
  return found;
}

async function joinPlayer(game: Game, label: string): Promise<Player> {
  const name = `__test__cim_${label}`;
  const login = await request(app).post("/api/auth/login").send({ code: game.code, name });
  assert.equal(login.status, 200, `login failed: ${JSON.stringify(login.body)}`);
  const cookie = login.headers["set-cookie"] as unknown as string[];
  const join = await request(app).post(`/api/games/${game.id}/join`).set("Cookie", cookie);
  assert.equal(join.status, 201, `join failed: ${JSON.stringify(join.body)}`);
  const { rows } = await pool.query<{ id: number }>(
    "SELECT id FROM game_participants WHERE game_id = $1 AND user_id = $2",
    [game.id, login.body.id],
  );
  return { userId: login.body.id as number, participantId: rows[0]!.id, name, cookie };
}

let host: Host;
let otherHost: Host;

before(async () => {
  host = await seedHost("a");
  otherHost = await seedHost("b");
});

after(async () => {
  for (const id of gameIds) await pool.query("DELETE FROM games WHERE id = $1", [id]);
  await pool.query("DELETE FROM users WHERE name LIKE $1", ["__test__cim_%"]);
  await pool.query("DELETE FROM admin_accounts WHERE email LIKE $1", [`__test__card_import_%_${RUN}@example.test`]);
  await pool.end();
});

// ─── Saving a confirmed deck ─────────────────────────────────────────────────

describe("Card Draw import — a confirmed deck is saved whole", () => {
  let game: Game;
  let response: request.Response;

  before(async () => {
    game = await seedEmptyDraft(host.id);
    response = await importDeck(host, game, confirmedDeck());
  });

  it("answers with the deck: Card Draw on, cards 01 to 18", () => {
    assert.equal(response.status, 201, JSON.stringify(response.body));
    assert.equal(response.body.enabled, true);
    assert.equal(response.body.editable, true);
    assert.deepEqual(
      response.body.cards.map((card: { cardNumber: number }) => card.cardNumber),
      Array.from({ length: 18 }, (_, index) => index + 1),
    );
    assert.equal(response.body.questions.length, 18);
    assert.equal(response.body.questions.every((question: { playable: boolean }) => question.playable), true);
  });

  it("answers without any answer key", () => {
    const keys = allKeys(response.body);
    for (const key of ["correctAnswer", "correct_answer", "options", "alternateAnswers", "items", "choices", "acceptedAnswer", "aliases"]) {
      assert.equal(keys.has(key), false, key);
    }
  });

  it("makes the game a Host only Card Draw game with eighteen questions", async () => {
    assert.deepEqual(await counts(game.id), {
      questions: 18,
      cards: 18,
      play_mode: "card_draw",
      question_count: 18,
      host_plays_along: false,
    });
  });

  it("stores each card under its own number, in number order, worth one point", async () => {
    const deck = await storedDeck(game.id);
    assert.deepEqual(deck.map((card) => card.card_number), Array.from({ length: 18 }, (_, index) => index + 1));
    assert.deepEqual(deck.map((card) => card.order_index), Array.from({ length: 18 }, (_, index) => index));
    // A dare or a story can earn up to five points; every other card, one.
    assert.equal(deck.every((card) => card.points === (["dare", "story"].includes(card.question_type) ? 5 : 1)), true);
    assert.equal(deck.some((card) => card.points === 5), true);
  });

  it("stores trivia with choices as multiple choice, keyed by the Accepted answer column", async () => {
    const [lighthouse] = await storedDeck(game.id);
    assert.equal(lighthouse!.question_type, "multiple_choice");
    assert.equal(lighthouse!.question_text, "Which fictional town has the tallest lighthouse?");
    assert.deepEqual(lighthouse!.options, { choices: ["Mossford", "Quillhaven", "Brindlewick"] });
    assert.equal(lighthouse!.correct_answer, "Quillhaven");
  });

  it("stores trivia without choices as a fill-in, with the accepted text and aliases the host typed", async () => {
    const baker = (await storedDeck(game.id))[1]!;
    assert.equal(baker.question_type, "write_in");
    assert.equal(baker.correct_answer, "Odessa Plumtree");
    assert.deepEqual(baker.options, { alternateAnswers: ["Dessie Plumtree", "Odessa"] });
    // No aliases were given for card 13.
    assert.equal((await storedDeck(game.id))[12]!.options, null);
  });

  it("stores only the four kinds of card, each as the type the game plays", async () => {
    const deck = await storedDeck(game.id);
    assert.deepEqual(deck.map((card) => card.question_type), [
      "multiple_choice", "write_in", "story", "prediction", "dare", "story",
      "multiple_choice", "write_in", "multiple_choice", "dare", "prediction", "dare",
      "write_in", "multiple_choice", "story", "multiple_choice", "prediction", "write_in",
    ]);
  });

  it("stores a dare and a story as their text alone: no choices and no answer", async () => {
    const deck = await storedDeck(game.id);
    const dare = deck[4]!;
    assert.equal(dare.question_type, "dare");
    assert.equal(dare.question_text, "Hop on one foot while naming three fictional towns.");
    assert.equal(dare.options, null);
    assert.equal(dare.correct_answer, "");
    const story = deck[2]!;
    assert.equal(story.question_type, "story");
    assert.equal(story.question_text, "Tell the story of your best day at a fictional festival.");
    assert.equal(story.options, null);
    assert.equal(story.correct_answer, "");
    // A "Story or Dare" card is a story: the drawer tells it.
    assert.equal(deck[5]!.question_type, "story");
  });

  it("stores a prediction with its choices and no answer", async () => {
    const picnic = (await storedDeck(game.id))[3]!;
    assert.equal(picnic.question_type, "prediction");
    assert.deepEqual(picnic.options, { choices: ["Amber Cove", "Birch Hollow", "Cedar Ridge"] });
    assert.equal(picnic.correct_answer, "");
  });

  it("keeps a quoted comma, a prompt over several lines and curly punctuation exactly", async () => {
    const deck = await storedDeck(game.id);
    assert.equal(deck[6]!.question_text, "In Tarn Hollow, which comes first: breakfast, lunch, or the Lantern Regatta?");
    assert.deepEqual(deck[6]!.options, { choices: ["Breakfast, obviously", "Lunch", "The Regatta"] });
    assert.equal(deck[6]!.correct_answer, "Breakfast, obviously");
    assert.equal(deck[7]!.question_text, "Finish the rhyme:\nRoses are red,\nlanterns are ____");
    assert.equal(deck[8]!.question_text, "Who said \u201cthe tide waits for no baker\u201d \u2014 Odessa or Dessie?");
    // The sheet's Accepted answer was typed with plain punctuation; the choice's own text is what is stored.
    assert.equal(deck[8]!.correct_answer, "Neither \u2014 it\u2019s a proverb");
    assert.equal(deck[17]!.question_text, 'The sign says "Closed for jam". Which fictional shop is it?');
  });

  it("stores no alternative challenge and none of the sheet's other columns", async () => {
    const deck = await storedDeck(game.id);
    const everything = JSON.stringify(deck);
    // The "Catch or alternate dare" column is not read.
    assert.equal(everything.includes("silliest thing you believed"), false);
    assert.equal(everything.includes("Lap"), false);
    for (const type of ["ordering", "short_response", "essay", "true_false", "numerical"]) {
      assert.equal(deck.some((card) => card.question_type === type), false, type);
    }
  });

  it("is a one-time import: a second one is refused and changes nothing", async () => {
    const before = await storedDeck(game.id);
    const again = await importDeck(host, game, confirmedDeck());
    assert.equal(again.status, 409);
    assert.equal(again.body.code, "card_draw_import_not_empty");
    assert.deepEqual(await storedDeck(game.id), before);
    assert.equal((await counts(game.id)).questions, 18);
  });

  it("leaves a deck the editor can still read and renumber", async () => {
    const deck = await asHost(host).get(`/api/games/${game.id}/card-draw/deck`);
    assert.equal(deck.status, 200);
    assert.equal(deck.body.cards.length, 18);
    const questions = await asHost(host).get(`/api/games/${game.id}/questions`);
    assert.equal(questions.status, 200);
    assert.equal(questions.body.length, 18);
  });
});

// ─── Nothing is saved unless everything is ───────────────────────────────────

describe("Card Draw import — no partial import", () => {
  let game: Game;

  before(async () => {
    game = await seedEmptyDraft(host.id);
  });

  it("one trivia card without its key refuses the whole deck, and says which card", async () => {
    const res = await importDeck(host, game, deckWith(1, { acceptedAnswer: "" }));
    assert.equal(res.status, 400);
    assert.equal(res.body.code, "card_draw_import_invalid");
    assert.deepEqual(res.body.rows, [{ cardNumber: 1, problems: ["correct_choice_missing"] }]);
    await assertNothingSaved(game);
  });

  it("a fill-in without accepted text is refused", async () => {
    const noText = await importDeck(host, game, deckWith(2, { acceptedAnswer: "  " }));
    assert.equal(noText.status, 400);
    assert.deepEqual(noText.body.rows, [{ cardNumber: 2, problems: ["accepted_answer_missing"] }]);
    await assertNothingSaved(game);
  });

  it("an accepted answer that is not one of the choices is refused", async () => {
    for (const acceptedAnswer of ["Tarn Hollow", "D", "Quill"]) {
      const res = await importDeck(host, game, deckWith(1, { acceptedAnswer }));
      assert.equal(res.status, 400, acceptedAnswer);
      assert.deepEqual(res.body.rows, [{ cardNumber: 1, problems: ["correct_choice_missing"] }], acceptedAnswer);
    }
    await assertNothingSaved(game);
  });

  it("a dare, a story or a prediction without its prompt is refused", async () => {
    for (const cardNumber of [5, 3, 4]) {
      const res = await importDeck(host, game, deckWith(cardNumber, { prompt: " " }));
      assert.equal(res.status, 400, String(cardNumber));
      assert.deepEqual(res.body.rows, [{ cardNumber, problems: ["prompt_missing"] }], String(cardNumber));
    }
    await assertNothingSaved(game);
  });

  it("invalid choices are refused: one choice, a repeat, a blank", async () => {
    for (const [choices, problems] of [
      [["Quillhaven"], ["choices_too_few"]],
      [["Mossford", "mossford", "Quillhaven"], ["choices_duplicate"]],
      [["Mossford", "Quillhaven", " "], ["choices_blank"]],
    ] as Array<[string[], string[]]>) {
      const res = await importDeck(host, game, deckWith(1, { choices }));
      assert.equal(res.status, 400, JSON.stringify(choices));
      assert.deepEqual(res.body.rows, [{ cardNumber: 1, problems }], JSON.stringify(choices));
    }
    await assertNothingSaved(game);
  });

  it("a deck that skips numbers is saved with the numbers on its cards", async () => {
    const fresh = await seedEmptyDraft(host.id);
    const skipped = new Set([3, 8, 14]);
    const fifteen = confirmedDeck().filter((card) => !skipped.has(card.cardNumber));
    assert.equal(fifteen.length, 15);
    // Sent out of order: the cards are stored lowest number first.
    const res = await importDeck(host, fresh, [...fifteen].reverse());
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const numbers = [1, 2, 4, 5, 6, 7, 9, 10, 11, 12, 13, 15, 16, 17, 18];
    assert.deepEqual(res.body.cards.map((card: { cardNumber: number }) => card.cardNumber), numbers);
    const deck = await storedDeck(fresh.id);
    assert.deepEqual(deck.map((card) => card.card_number), numbers);
    assert.deepEqual(deck.map((card) => card.order_index), Array.from({ length: 15 }, (_, index) => index));
    const kept = await counts(fresh.id);
    assert.deepEqual([kept.questions, kept.cards, kept.question_count, kept.play_mode], [15, 15, 15, "card_draw"]);
    // A number the deck skipped is not a card: it cannot be opened later.
    assert.equal(deck.some((card) => skipped.has(card.card_number)), false);
  });

  it("a duplicate number is refused and named", async () => {
    const res = await importDeck(host, game, deckWith(9, { cardNumber: 4 }));
    assert.equal(res.status, 400);
    assert.deepEqual(res.body.duplicateNumbers, [4]);
    await assertNothingSaved(game);
  });

  it("a number outside 01 to 18 is refused", async () => {
    const res = await importDeck(host, game, [...confirmedDeck(), { ...confirmedDeck()[0]!, cardNumber: 19 }]);
    assert.equal(res.status, 400);
    assert.deepEqual(res.body.rows, [{ cardNumber: 19, problems: ["number_out_of_range"] }]);
    await assertNothingSaved(game);
  });

  it("every other format is refused: only trivia, dare, predict and story are cards", async () => {
    for (const format of [
      "multiple_choice", "short_blank", "ordering", "prediction", "volunteer_scene",
      "essay", "short_response", "true_false", "numerical", "truth", "Trivia", "",
    ]) {
      const res = await importDeck(host, game, deckWith(5, { format: format as CardDrawImportCard["format"] }));
      assert.equal(res.status, 400, format);
    }
    await assertNothingSaved(game);
  });

  it("an alternative challenge, a scene or an ordering key beside a card is refused", async () => {
    for (const extra of [
      { alternate: "Tell us the silliest thing you believed as a child." },
      { scene: "Hop on one foot while naming three fictional towns." },
      { orderConfirmed: true },
      { correctChoice: 1 },
    ]) {
      const withExtra = confirmedDeck().map((card) => (card.cardNumber === 5 ? { ...card, ...extra } : card));
      assert.equal((await importDeck(host, game, withExtra)).status, 400, JSON.stringify(extra));
    }
    await assertNothingSaved(game);
  });

  it("the CSV itself, or anything else beside the cards, is refused", async () => {
    const withCsv = await asHost(host).post(importPath(game), {
      templateId: "birthday_18",
      cards: confirmedDeck(),
      csv: fixtureCsv(),
    });
    assert.equal(withCsv.status, 400);
    // The refusal does not repeat what was sent.
    assert.equal(JSON.stringify(withCsv.body).includes("Lantern Hollow"), false);

    const withKey = await importDeck(host, game, deckWith(1, { correctAnswer: "Quillhaven" } as Partial<CardDrawImportCard>));
    assert.equal(withKey.status, 400);
    assert.equal((await importDeck(host, game, [])).status, 400);
    assert.equal((await importDeck(host, game, "MISSION 01 / 18")).status, 400);
    await assertNothingSaved(game);
  });

  it("an unknown template is refused", async () => {
    const res = await importDeck(host, game, confirmedDeck(), "some_other_deck");
    assert.equal(res.status, 400);
    assert.equal(res.body.code, "card_draw_import_template_unknown");
    await assertNothingSaved(game);
  });

  it("a failure while saving keeps nothing, and the answer carries no card text", async () => {
    // The database cannot store this character, so the save fails part-way.
    const res = await importDeck(host, game, deckWith(18, { acceptedAnswer: "The Preserve\u0000Room" }));
    assert.equal(res.status, 500);
    assert.equal(res.body.code, "card_draw_import_failed");
    assert.equal(JSON.stringify(res.body).includes("Preserve"), false);
    await assertNothingSaved(game);
  });

  it("after all of that, the same game still takes the complete deck", async () => {
    const res = await importDeck(host, game, confirmedDeck());
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal((await counts(game.id)).questions, 18);
  });
});

// ─── Who may import, and into what ───────────────────────────────────────────

describe("Card Draw import — only the host, only into an empty draft", () => {
  it("needs a signed-in host", async () => {
    const game = await seedEmptyDraft(host.id);
    const res = await request(app).post(importPath(game)).send({ templateId: "birthday_18", cards: confirmedDeck() });
    assert.ok(res.status === 401 || res.status === 403, String(res.status));
    await assertNothingSaved(game);
  });

  it("is refused for another host's game", async () => {
    const game = await seedEmptyDraft(host.id);
    const res = await importDeck(otherHost, game, confirmedDeck());
    assert.ok(res.status === 403 || res.status === 404, String(res.status));
    await assertNothingSaved(game);
  });

  it("is refused while Card Draw setup is switched off", async () => {
    const game = await seedEmptyDraft(host.id);
    delete process.env.CARD_DRAW_SETUP_ENABLED;
    try {
      const res = await importDeck(host, game, confirmedDeck());
      assert.equal(res.status, 404);
      assert.equal(res.body.code, "card_draw_unavailable");
    } finally {
      process.env.CARD_DRAW_SETUP_ENABLED = "true";
    }
    await assertNothingSaved(game);
  });

  it("is refused for a game that already has a question, which is left as it was", async () => {
    const game = await seedEmptyDraft(host.id);
    await pool.query(
      `INSERT INTO questions (game_id, question_text, question_type, correct_answer, options, points, order_index)
       VALUES ($1, 'Fictional true or false?', 'true_false', 'true', NULL, 10, 0)`,
      [game.id],
    );
    const res = await importDeck(host, game, confirmedDeck());
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "card_draw_import_not_empty");
    const after = await counts(game.id);
    assert.equal(after.questions, 1);
    assert.equal(after.cards, 0);
    assert.equal(after.play_mode, "self_paced");
  });

  it("is refused for a game that is live or over", async () => {
    for (const status of ["active", "completed"]) {
      const game = await seedEmptyDraft(host.id, status);
      const res = await importDeck(host, game, confirmedDeck());
      assert.equal(res.status, 409, status);
      assert.equal(res.body.code, "card_draw_deck_frozen", status);
      await assertNothingSaved(game);
    }
  });

  it("is refused for a game whose host already plays", async () => {
    const game = await seedEmptyDraft(host.id);
    const { rows } = await pool.query<{ id: number }>(
      "INSERT INTO users (name) VALUES ($1) RETURNING id",
      ["__test__cim_playing_host"],
    );
    await pool.query("UPDATE games SET host_user_id = $1 WHERE id = $2", [rows[0]!.id, game.id]);
    const res = await importDeck(host, game, confirmedDeck());
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "card_draw_host_plays");
    await assertNothingSaved(game);
  });

  it("two imports at once save one deck, not two", async () => {
    const game = await seedEmptyDraft(host.id);
    const results = await Promise.all([
      importDeck(host, game, confirmedDeck()),
      importDeck(host, game, confirmedDeck()),
    ]);
    assert.deepEqual(results.map((res) => res.status).sort(), [201, 409]);
    const after = await counts(game.id);
    assert.equal(after.questions, 18);
    assert.equal(after.cards, 18);
  });
});

// ─── The imported deck plays ─────────────────────────────────────────────────

describe("Card Draw import — the saved keys are the ones that score", () => {
  let game: Game;
  let marigold: Player;
  let thaddeus: Player;

  const asPlayer = (player: Player) => ({
    post: (path: string, body: object = {}) => request(app).post(path).set("Cookie", player.cookie).send(body),
  });
  const round = (roundId: number) => `/api/games/${game.id}/card-draw/rounds/${roundId}`;

  /** Open a card, take both answers, lock and reveal. Returns each player's points. */
  async function play(cardNumber: number, answers: [string, string]): Promise<number[]> {
    const opened = await asHost(host).post(`/api/games/${game.id}/card-draw/rounds`, { cardNumber });
    assert.equal(opened.status, 201, JSON.stringify(opened.body));
    const roundId = opened.body.round.roundId as number;
    for (const [player, answer] of [[marigold, answers[0]], [thaddeus, answers[1]]] as Array<[Player, string]>) {
      const sent = await asPlayer(player).post(`${round(roundId)}/submissions`, { answer });
      assert.equal(sent.status, 201, JSON.stringify(sent.body));
    }
    assert.equal((await asHost(host).post(`${round(roundId)}/lock`)).status, 200);
    const revealed = await asHost(host).post(`${round(roundId)}/reveal`);
    assert.equal(revealed.status, 200, JSON.stringify(revealed.body));
    const points = [marigold, thaddeus].map((player) =>
      (revealed.body.round.results as Array<{ userId: number; points: number }>)
        .find((row) => row.userId === player.userId)!.points);
    assert.equal((await asHost(host).post(`${round(roundId)}/draw-next`)).status, 200);
    return points;
  }

  before(async () => {
    game = await seedEmptyDraft(host.id);
    assert.equal((await importDeck(host, game, confirmedDeck())).status, 201);
    marigold = await joinPlayer(game, "marigold");
    thaddeus = await joinPlayer(game, "thaddeus");
    // The deck has prediction cards, so it needs a featured player to start.
    const featured = await asHost(host).put(`/api/games/${game.id}/card-draw/featured-player`, {
      participantId: marigold.participantId,
    });
    assert.equal(featured.status, 200, JSON.stringify(featured.body));
    const live = await asHost(host).patch(`/api/games/${game.id}`, { status: "active", hostPlaysAlong: false });
    assert.equal(live.status, 200, JSON.stringify(live.body));
  });

  it("multiple choice: the marked choice scores, another does not", async () => {
    assert.deepEqual(await play(1, ["Quillhaven", "Mossford"]), [1, 0]);
  });

  it("fill-in: the accepted text and a typed alias both score", async () => {
    assert.deepEqual(await play(2, ["odessa plumtree", "Dessie Plumtree"]), [1, 1]);
  });

  it("a choice that holds a comma is matched whole", async () => {
    assert.deepEqual(await play(7, ["Breakfast, obviously", "Lunch"]), [1, 0]);
  });

  it("a dare takes no answer from a phone: the host gives the points", async () => {
    const opened = await asHost(host).post(`/api/games/${game.id}/card-draw/rounds`, { cardNumber: 5 });
    assert.equal(opened.status, 201, JSON.stringify(opened.body));
    const roundId = opened.body.round.roundId as number;
    assert.equal(opened.body.round.question.questionType, "dare");
    const sent = await asPlayer(thaddeus).post(`${round(roundId)}/submissions`, { answer: "done" });
    assert.equal(sent.status, 409);
    assert.equal(sent.body.code, "no_answers_on_card");
    const awarded = await asHost(host).post(`${round(roundId)}/award`, { userId: thaddeus.userId, points: 3 });
    assert.equal(awarded.status, 200, JSON.stringify(awarded.body));
    const points = [marigold, thaddeus].map((player) =>
      (awarded.body.round.results as Array<{ userId: number; points: number }>)
        .find((row) => row.userId === player.userId)!.points);
    assert.deepEqual(points, [0, 3]);
    assert.equal((await asHost(host).post(`${round(roundId)}/draw-next`)).status, 200);
  });

  it("a story is awarded the same way, and 0 points changes no total", async () => {
    const opened = await asHost(host).post(`/api/games/${game.id}/card-draw/rounds`, { cardNumber: 6 });
    assert.equal(opened.status, 201, JSON.stringify(opened.body));
    const roundId = opened.body.round.roundId as number;
    assert.equal(opened.body.round.question.questionType, "story");
    const awarded = await asHost(host).post(`${round(roundId)}/award`, { userId: marigold.userId, points: 0 });
    assert.equal(awarded.status, 200, JSON.stringify(awarded.body));
    assert.equal((awarded.body.round.results as Array<{ points: number }>).every((row) => row.points === 0), true);
  });
});
