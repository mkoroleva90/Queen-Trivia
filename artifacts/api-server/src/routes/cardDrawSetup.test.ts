/**
 * Integration tests for Card Draw setup: the switches that keep it away from
 * hosts, opting a draft game in, numbering its cards, the lobby, the roster
 * and starting the game.
 *
 * Run with:
 *   node --experimental-strip-types --test src/routes/cardDrawSetup.test.ts
 * (Requires dist/app.mjs — run `pnpm run build` first — and a DATABASE_URL
 * pointing at a disposable database with every migration applied.)
 * All names and content are fictional.
 */

import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import request from "supertest";
import pg from "pg";
import { buildJoinUrl } from "../../../../lib/card-draw-setup/src/index.ts";
import { LOCAL_DECK, LOCAL_DECK_TOPIC, LOCAL_TRIVIA_CARDS } from "../../scripts/cardDrawLocalDeck.ts";
import { assertLocalDatabase, seedCardDrawLocal } from "../../scripts/seedCardDrawLocal.ts";

process.env.SESSION_SECRET = "test-secret-for-unit-tests-32chars!!";
// Both switches start off, as they are on any server that has not set them.
delete process.env.CARD_DRAW_SETUP_ENABLED;
delete process.env.CARD_DRAW_LAUNCH_ENABLED;

const { default: app } = await import("../../dist/app.mjs") as {
  default: import("express").Express;
};

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be set to run cardDrawSetup.test.ts");
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

/** Turn the server's two Card Draw switches on or off. */
function switches({ setup, launch }: { setup: boolean; launch: boolean }): void {
  if (setup) process.env.CARD_DRAW_SETUP_ENABLED = "true";
  else delete process.env.CARD_DRAW_SETUP_ENABLED;
  if (launch) process.env.CARD_DRAW_LAUNCH_ENABLED = "true";
  else delete process.env.CARD_DRAW_LAUNCH_ENABLED;
}

// ── Fixtures ─────────────────────────────────────────────────────────────────

const RUN = `${process.pid}_${Date.now()}`;
let codeCounter = 0;
/** A room code unique to this run: letters and digits only. */
function roomCode(): string {
  codeCounter += 1;
  return `CU${String(Date.now()).slice(-5)}${String(process.pid % 1000).padStart(3, "0")}${String(codeCounter).padStart(2, "0")}`.slice(0, 12);
}

type Host = { id: number; token: string };
type Player = { userId: number; name: string; cookie: string[] };
type Game = { id: number; code: string; questionIds: number[] };
type QuestionSeed = { type: string; text: string; correct: string; options: Record<string, unknown> | null };

const [LIGHTHOUSE, BAKER, FESTIVALS] = LOCAL_TRIVIA_CARDS.map((card): QuestionSeed => ({
  type: card.questionType,
  text: card.questionText,
  correct: card.correctAnswer,
  options: card.options,
})) as [QuestionSeed, QuestionSeed, QuestionSeed];
const TRUE_FALSE: QuestionSeed = { type: "true_false", text: "Fictional true or false?", correct: "true", options: null };
const BAKER_ALIAS = (LOCAL_TRIVIA_CARDS[1]!.options.alternateAnswers as string[])[0]!;
/** An ordering question: fine in a regular quiz, and no longer a Card Draw card. */
const ORDERING: QuestionSeed = {
  type: "ordering",
  text: "Put these fictional festivals in calendar order.",
  correct: "Frostlight Fair|Thaw Parade|Lantern Regatta",
  options: { items: ["Frostlight Fair", "Thaw Parade", "Lantern Regatta"] },
};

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
    [`__test__card_setup_${label}_${RUN}@example.test`, `__test__csu_host_${label}`],
  );
  return { id: rows[0]!.id, token: adminToken(rows[0]!.id) };
}

const gameIds: number[] = [];

/** A draft game, self-paced unless said otherwise, with the questions given. */
async function seedDraft(
  ownerId: number,
  questions: QuestionSeed[],
  { playMode = "self_paced", hostPlaysAlong = false }: { playMode?: string; hostPlaysAlong?: boolean } = {},
): Promise<Game> {
  const code = roomCode();
  const gameRes = await pool.query<{ id: number }>(
    `INSERT INTO games (topic, difficulty, question_count, status, access_code, created_by_admin, owner_admin_id, play_mode, host_plays_along)
     VALUES ('Fictional card night', 'easy', $1, 'waiting', $2, TRUE, $3, $4, $5)
     RETURNING id`,
    [questions.length, code, ownerId, playMode, hostPlaysAlong],
  );
  const gameId = gameRes.rows[0]!.id;
  gameIds.push(gameId);
  const questionIds: number[] = [];
  for (const [index, question] of questions.entries()) {
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO questions (game_id, question_text, question_type, correct_answer, options, points, order_index)
       VALUES ($1, $2, $3, $4, $5::jsonb, 1, $6)
       RETURNING id`,
      [gameId, question.text, question.type, question.correct, JSON.stringify(question.options), index],
    );
    questionIds.push(rows[0]!.id);
  }
  return { id: gameId, code, questionIds };
}

const asHost = (host: Host) => ({
  get: (path: string) => request(app).get(path).set("Authorization", `Bearer ${host.token}`),
  put: (path: string, body: object) =>
    request(app).put(path).set("Authorization", `Bearer ${host.token}`).send(body),
  post: (path: string, body: object = {}) =>
    request(app).post(path).set("Authorization", `Bearer ${host.token}`).send(body),
  patch: (path: string, body: object) =>
    request(app).patch(path).set("Authorization", `Bearer ${host.token}`).send(body),
  delete: (path: string) => request(app).delete(path).set("Authorization", `Bearer ${host.token}`),
});

const deckPath = (game: { id: number }) => `/api/games/${game.id}/card-draw/deck`;
const lobbyPath = (game: { id: number }) => `/api/games/${game.id}/card-draw/lobby`;
const getDeck = (host: Host, game: { id: number }) => asHost(host).get(deckPath(game));
const putDeck = (host: Host, game: { id: number }, enabled: boolean, cards: Array<[number, number]>) =>
  asHost(host).put(deckPath(game), {
    enabled,
    cards: cards.map(([cardNumber, questionId]) => ({ cardNumber, questionId })),
  });
const getLobby = (host: Host, game: { id: number }) => asHost(host).get(lobbyPath(game));
const goLive = (host: Host, game: { id: number }, hostPlaysAlong = false) =>
  asHost(host).patch(`/api/games/${game.id}`, { status: "active", hostPlaysAlong });

/** Type the code on the join screen: check it, then give a name. */
async function joinByCode(typedCode: string, label: string): Promise<Player & { gameId: number }> {
  const name = `__test__csu_${label}`;
  const check = await request(app).post("/api/auth/verify").send({ code: typedCode });
  assert.equal(check.status, 200);
  assert.equal(check.body.valid, true, `the code was not accepted: ${JSON.stringify(check.body)}`);
  const login = await request(app).post("/api/auth/login").send({ code: typedCode, name });
  assert.equal(login.status, 200, `login failed: ${JSON.stringify(login.body)}`);
  const cookie = login.headers["set-cookie"] as unknown as string[];
  const gameId = login.body.gameId as number;
  const join = await request(app).post(`/api/games/${gameId}/join`).set("Cookie", cookie);
  assert.equal(join.status, 201, `join failed: ${JSON.stringify(join.body)}`);
  return { userId: login.body.id as number, name, cookie, gameId };
}

/** Scan the lobby's QR code: the join page takes the code from the link. */
function joinByLink(link: string, label: string): Promise<Player & { gameId: number }> {
  const url = new URL(link);
  assert.equal(url.pathname, "/join");
  // The join page upper-cases what it reads from the link.
  return joinByCode(url.searchParams.get("code")!.toUpperCase(), label);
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

const ANSWER_KEYS = ["correctAnswer", "correct_answer", "options", "alternateAnswers", "items", "choices", "isCorrect", "points", "totalScore", "submittedAnswer", "explanation"];

async function gameRow(gameId: number) {
  const { rows } = await pool.query<{
    status: string; play_mode: string; host_plays_along: boolean; host_user_id: number | null; access_code: string | null;
  }>("SELECT status, play_mode, host_plays_along, host_user_id, access_code FROM games WHERE id = $1", [gameId]);
  return rows[0]!;
}

async function cardRows(gameId: number) {
  const { rows } = await pool.query<{ id: number; card_number: number; question_id: number }>(
    "SELECT id, card_number, question_id FROM card_draw_cards WHERE game_id = $1 ORDER BY card_number",
    [gameId],
  );
  return rows;
}

async function stateRows(gameId: number) {
  const { rows } = await pool.query<{ phase: string; revision: number; frozen: boolean }>(
    "SELECT phase, revision, deck_frozen_at IS NOT NULL AS frozen FROM card_draw_games WHERE game_id = $1",
    [gameId],
  );
  return rows;
}

let host: Host;
let otherHost: Host;

before(async () => {
  host = await seedHost("a");
  otherHost = await seedHost("b");
});

after(async () => {
  for (const id of gameIds) await pool.query("DELETE FROM games WHERE id = $1", [id]);
  await pool.query("DELETE FROM users WHERE name LIKE $1", ["__test__csu_%"]);
  await pool.query("DELETE FROM admin_accounts WHERE email LIKE $1", [`__test__card_setup_%_${RUN}@example.test`]);
  await pool.query("DELETE FROM admin_accounts WHERE email = $1", [`__test__card_seed_${RUN}@example.test`]);
  await pool.end();
});

// ─── Switched off ────────────────────────────────────────────────────────────

describe("Card Draw setup — switched off, as it is by default", () => {
  let regular: Game;
  let cardDraft: Game;

  before(async () => {
    switches({ setup: false, launch: false });
    regular = await seedDraft(host.id, [LIGHTHOUSE, BAKER, FESTIVALS]);
    // A Card Draw draft that exists anyway, as if made while setup was on.
    cardDraft = await seedDraft(host.id, [LIGHTHOUSE, BAKER, FESTIVALS], { playMode: "card_draw" });
    await pool.query(
      "INSERT INTO card_draw_cards (game_id, card_number, question_id) VALUES ($1, 2, $2), ($1, 7, $3), ($1, 15, $4)",
      [cardDraft.id, ...cardDraft.questionIds],
    );
  });

  it("tells a host that neither setup nor starting is available", async () => {
    const res = await asHost(host).get("/api/card-draw/availability");
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { setup: false, launch: false });

    // Starting needs setup: the launch switch alone does nothing.
    switches({ setup: false, launch: true });
    assert.deepEqual((await asHost(host).get("/api/card-draw/availability")).body, { setup: false, launch: false });
    switches({ setup: false, launch: false });

    // It is a host's question: nobody else is told.
    assert.equal((await request(app).get("/api/card-draw/availability")).status, 403);
  });

  it("will not opt a game in or number its cards", async () => {
    const res = await putDeck(host, regular, true, [[2, regular.questionIds[0]!]]);
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.equal(res.body.code, "card_draw_unavailable");
    assert.equal((await gameRow(regular.id)).play_mode, "self_paced");
    assert.deepEqual(await cardRows(regular.id), []);

    // An ordinary game has no deck to look at either.
    assert.equal((await getDeck(host, regular)).status, 404);
    assert.equal((await getLobby(host, regular)).status, 404);
  });

  it("will not start a Card Draw game, however it is asked", async () => {
    for (const hostPlaysAlong of [false, true]) {
      const res = await goLive(host, cardDraft, hostPlaysAlong);
      assert.equal(res.status, 409, JSON.stringify(res.body));
      assert.equal(res.body.code, "card_draw_launch_unavailable");
    }
    // Setup on its own is not enough to start one.
    switches({ setup: true, launch: false });
    assert.equal((await goLive(host, cardDraft)).body.code, "card_draw_launch_unavailable");
    switches({ setup: false, launch: false });

    const game = await gameRow(cardDraft.id);
    assert.equal(game.status, "waiting");
    assert.equal(game.host_user_id, null);
    assert.deepEqual(await stateRows(cardDraft.id), []);
    assert.equal((await cardRows(cardDraft.id)).length, 3);
  });

  it("leaves ordinary games exactly as they were, Host & play included", async () => {
    const res = await goLive(host, regular, true);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.status, "active");
    assert.equal(res.body.hostPlaysAlong, true);
    assert.equal(typeof res.body.hostUserId, "number");
    assert.equal(res.body.participantCount, 1);

    const game = await gameRow(regular.id);
    assert.equal(game.play_mode, "self_paced");
    assert.equal(game.host_plays_along, true);
    assert.deepEqual(await stateRows(regular.id), []);
  });
});

// ─── The deck ────────────────────────────────────────────────────────────────

describe("Card Draw setup — numbering the cards", () => {
  let game: Game;
  let [lighthouseId, bakerId, festivalsId, trueFalseId]: number[] = [];

  before(async () => {
    switches({ setup: true, launch: false });
    // The host had ticked Host & play before choosing Card Draw.
    game = await seedDraft(host.id, [LIGHTHOUSE, BAKER, FESTIVALS, TRUE_FALSE], { hostPlaysAlong: true });
    [lighthouseId, bakerId, festivalsId, trueFalseId] = game.questionIds;
  });

  beforeEach(() => switches({ setup: true, launch: false }));

  it("tells a host that setup is available and starting is not", async () => {
    assert.deepEqual((await asHost(host).get("/api/card-draw/availability")).body, { setup: true, launch: false });
  });

  it("opts a draft game in, as Host only, and lists what can be a card", async () => {
    const before = await getDeck(host, game);
    assert.equal(before.status, 200);
    assert.equal(before.body.enabled, false);

    const res = await putDeck(host, game, true, []);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body, {
      gameId: game.id,
      enabled: true,
      editable: true,
      maxCards: 18,
      maxCardNumber: 99,
      cards: [],
      finaleCardNumber: null,
      questions: [
        { questionId: lighthouseId, questionText: LIGHTHOUSE.text, questionType: "multiple_choice", playable: true },
        { questionId: bakerId, questionText: BAKER.text, questionType: "write_in", playable: true },
        { questionId: festivalsId, questionText: FESTIVALS.text, questionType: "multiple_choice", playable: true },
        { questionId: trueFalseId, questionText: TRUE_FALSE.text, questionType: "true_false", playable: false },
      ],
    });
    // Nothing in it gives an answer away.
    for (const key of ANSWER_KEYS) assert.equal(allKeys(res.body).has(key), false, key);
    assert.equal(JSON.stringify(res.body).includes(BAKER.correct), false);

    const row = await gameRow(game.id);
    assert.equal(row.play_mode, "card_draw");
    // Card Draw is Host only: the earlier Host & play tick is gone.
    assert.equal(row.host_plays_along, false);
    assert.equal(row.status, "waiting");
  });

  it("saves the numbers printed on the cards: 02, 07 and 15, in any order", async () => {
    const res = await putDeck(host, game, true, [[15, festivalsId!], [2, lighthouseId!], [7, bakerId!]]);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.cards, [
      { cardNumber: 2, questionId: lighthouseId },
      { cardNumber: 7, questionId: bakerId },
      { cardNumber: 15, questionId: festivalsId },
    ]);
    // Read again, it is the same.
    assert.deepEqual((await getDeck(host, game)).body, res.body);
    assert.deepEqual(
      (await cardRows(game.id)).map((card) => [card.card_number, card.question_id]),
      [[2, lighthouseId], [7, bakerId], [15, festivalsId]],
    );
  });

  it("refuses two cards with the same number and keeps what was saved", async () => {
    const saved = await cardRows(game.id);
    const res = await putDeck(host, game, true, [[7, lighthouseId!], [7, bakerId!], [15, festivalsId!]]);
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(res.body.code, "duplicate_card_number");
    assert.deepEqual(res.body.cardNumbers, [7]);
    assert.deepEqual(await cardRows(game.id), saved);
  });

  it("refuses one question on two cards", async () => {
    const saved = await cardRows(game.id);
    const res = await putDeck(host, game, true, [[2, bakerId!], [7, bakerId!]]);
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(res.body.code, "duplicate_card_question");
    assert.deepEqual(res.body.questionIds, [bakerId]);
    assert.deepEqual(await cardRows(game.id), saved);
  });

  it("refuses numbers that could not be printed on a card", async () => {
    const saved = await cardRows(game.id);
    for (const number of [0, -2, 100]) {
      const res = await putDeck(host, game, true, [[number, bakerId!]]);
      assert.equal(res.status, 400, `${number}: ${JSON.stringify(res.body)}`);
      assert.equal(res.body.code, "invalid_card_number");
      assert.deepEqual(res.body.cardNumbers, [number]);
    }
    // Not a whole number, or not a number at all.
    for (const cardNumber of [2.5, "7", null]) {
      const res = await asHost(host).put(deckPath(game), { enabled: true, cards: [{ cardNumber, questionId: bakerId }] });
      assert.equal(res.status, 400, JSON.stringify(cardNumber));
    }
    // The lowest and highest numbers are fine.
    const edges = await putDeck(host, game, true, [[1, lighthouseId!], [99, bakerId!]]);
    assert.equal(edges.status, 200, JSON.stringify(edges.body));
    // Put the saved deck back.
    assert.equal((await putDeck(host, game, true, saved.map((card) => [card.card_number, card.question_id]))).status, 200);
  });

  it("refuses a question that cannot be a card, or is not in this game", async () => {
    const saved = await cardRows(game.id);
    const unsupported = await putDeck(host, game, true, [[2, lighthouseId!], [11, trueFalseId!]]);
    assert.equal(unsupported.status, 400, JSON.stringify(unsupported.body));
    assert.equal(unsupported.body.code, "card_type_not_supported");
    assert.deepEqual(unsupported.body.cardNumbers, [11]);

    const elsewhere = await seedDraft(host.id, [LIGHTHOUSE]);
    const foreign = await putDeck(host, game, true, [[2, elsewhere.questionIds[0]!]]);
    assert.equal(foreign.status, 400, JSON.stringify(foreign.body));
    assert.equal(foreign.body.code, "card_question_not_found");
    assert.deepEqual(foreign.body.questionIds, elsewhere.questionIds);
    assert.deepEqual(await cardRows(game.id), saved);
  });

  it("lists an ordering question as not playable, and will not put it on a card", async () => {
    const spare = await seedDraft(host.id, [LIGHTHOUSE, BAKER, ORDERING]);
    const [first, , orderingId] = spare.questionIds;
    const opted = await putDeck(host, spare, true, []);
    assert.equal(opted.status, 200, JSON.stringify(opted.body));
    assert.deepEqual(
      opted.body.questions.map((question: { questionType: string; playable: boolean }) => [question.questionType, question.playable]),
      [["multiple_choice", true], ["write_in", true], ["ordering", false]],
    );
    const refused = await putDeck(host, spare, true, [[2, first!], [15, orderingId!]]);
    assert.equal(refused.status, 400, JSON.stringify(refused.body));
    assert.equal(refused.body.code, "card_type_not_supported");
    assert.deepEqual(refused.body.cardNumbers, [15]);
    assert.deepEqual(await cardRows(spare.id), []);
  });

  it("keeps a card's row when only other cards change, and can swap two numbers", async () => {
    const before = await cardRows(game.id);
    const idOf = (rows: typeof before, number: number) => rows.find((card) => card.card_number === number)!.id;

    // Card 07 moves to 09; 02 and 15 are untouched.
    assert.equal((await putDeck(host, game, true, [[2, lighthouseId!], [9, bakerId!], [15, festivalsId!]])).status, 200);
    const moved = await cardRows(game.id);
    assert.equal(idOf(moved, 2), idOf(before, 2));
    assert.equal(idOf(moved, 15), idOf(before, 15));
    assert.deepEqual(moved.map((card) => card.card_number), [2, 9, 15]);

    // 02 and 15 trade questions in one save.
    const swapped = await putDeck(host, game, true, [[15, lighthouseId!], [9, bakerId!], [2, festivalsId!]]);
    assert.equal(swapped.status, 200, JSON.stringify(swapped.body));
    assert.deepEqual(swapped.body.cards, [
      { cardNumber: 2, questionId: festivalsId },
      { cardNumber: 9, questionId: bakerId },
      { cardNumber: 15, questionId: lighthouseId },
    ]);
    assert.equal(idOf(await cardRows(game.id), 9), idOf(moved, 9));

    // Back to 02, 07 and 15.
    assert.equal((await putDeck(host, game, true, [[2, lighthouseId!], [7, bakerId!], [15, festivalsId!]])).status, 200);
  });

  it("lets two games use the same numbers, each for its own questions", async () => {
    const second = await seedDraft(otherHost.id, [BAKER, LIGHTHOUSE]);
    const res = await putDeck(otherHost, second, true, [[7, second.questionIds[1]!], [2, second.questionIds[0]!]]);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.cards, [
      { cardNumber: 2, questionId: second.questionIds[0] },
      { cardNumber: 7, questionId: second.questionIds[1] },
    ]);
    // The first game's cards are as they were.
    assert.deepEqual(
      (await cardRows(game.id)).map((card) => [card.card_number, card.question_id]),
      [[2, lighthouseId], [7, bakerId], [15, festivalsId]],
    );
  });

  it("is for the game's own host only", async () => {
    assert.equal((await getDeck(otherHost, game)).status, 403);
    assert.equal((await putDeck(otherHost, game, false, [])).status, 403);
    assert.equal((await getLobby(otherHost, game)).status, 403);
    assert.equal((await request(app).get(deckPath(game))).status, 403);
    assert.equal((await request(app).put(deckPath(game)).send({ enabled: false, cards: [] })).status, 403);
    assert.equal((await request(app).get(lobbyPath(game))).status, 403);
    assert.equal((await gameRow(game.id)).play_mode, "card_draw");
    assert.equal((await cardRows(game.id)).length, 3);
  });

  it("holds 18 cards and no more", async () => {
    const big = await seedDraft(host.id, Array.from({ length: 19 }, (_, index) => ({
      ...LIGHTHOUSE,
      text: `Fictional lighthouse question ${index + 1}?`,
    })));
    const numbered = big.questionIds.map((id, index): [number, number] => [index + 1, id]);

    const over = await putDeck(host, big, true, numbered);
    assert.equal(over.status, 400, JSON.stringify(over.body));
    assert.equal(over.body.code, "too_many_cards");
    assert.deepEqual(await cardRows(big.id), []);

    const full = await putDeck(host, big, true, numbered.slice(0, 18));
    assert.equal(full.status, 200, JSON.stringify(full.body));
    assert.equal(full.body.cards.length, 18);
    assert.equal((await getLobby(host, big)).body.cardNumbers.length, 18);
  });

  it("takes a deleted question's card with it and leaves the other numbers alone", async () => {
    const spare = await seedDraft(host.id, [LIGHTHOUSE, BAKER, FESTIVALS]);
    const [a, b, c] = spare.questionIds;
    assert.equal((await putDeck(host, spare, true, [[2, a!], [7, b!], [15, c!]])).status, 200);

    const deleted = await asHost(host).delete(`/api/questions/${b}`);
    assert.equal(deleted.status, 204, JSON.stringify(deleted.body));
    assert.deepEqual(
      (await cardRows(spare.id)).map((card) => [card.card_number, card.question_id]),
      [[2, a], [15, c]],
    );
    const deck = await getDeck(host, spare);
    assert.deepEqual(deck.body.cards.map((card: { cardNumber: number }) => card.cardNumber), [2, 15]);
    assert.equal(deck.body.questions.length, 2);

    // A whole draft game can still be deleted, cards and all.
    assert.equal((await asHost(host).delete(`/api/games/${spare.id}`)).status, 204);
    assert.deepEqual(await cardRows(spare.id), []);
  });

  it("opts a game back out, keeping its numbers for later", async () => {
    const spare = await seedDraft(host.id, [LIGHTHOUSE, BAKER]);
    const [a, b] = spare.questionIds;
    assert.equal((await putDeck(host, spare, true, [[2, a!], [7, b!]])).status, 200);

    const off = await putDeck(host, spare, false, [[2, a!], [7, b!]]);
    assert.equal(off.status, 200, JSON.stringify(off.body));
    assert.equal(off.body.enabled, false);
    assert.equal(off.body.cards.length, 2);
    assert.equal((await gameRow(spare.id)).play_mode, "self_paced");
    // It has no lobby, and it starts as an ordinary game with Host & play.
    assert.equal((await getLobby(host, spare)).status, 404);
    const live = await goLive(host, spare, true);
    assert.equal(live.status, 200, JSON.stringify(live.body));
    assert.equal(typeof live.body.hostUserId, "number");
    assert.deepEqual(await stateRows(spare.id), []);
  });

  it("will not turn Card Draw on for a game its host already plays in", async () => {
    const played = await seedDraft(host.id, [LIGHTHOUSE], { hostPlaysAlong: true });
    assert.equal((await goLive(host, played, true)).status, 200);
    assert.equal((await asHost(host).patch(`/api/games/${played.id}`, { status: "waiting" })).status, 200);
    assert.notEqual((await gameRow(played.id)).host_user_id, null);

    const res = await putDeck(host, played, true, [[2, played.questionIds[0]!]]);
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.code, "card_draw_host_plays");
    assert.equal((await gameRow(played.id)).play_mode, "self_paced");
  });
});

// ─── The lobby, the roster and starting ──────────────────────────────────────

describe("Card Draw setup — lobby, roster and starting", () => {
  let game: Game;
  let players: Array<Player & { gameId: number }>;
  const ORIGIN = "https://trivia.example.test";

  before(async () => {
    switches({ setup: true, launch: false });
    game = await seedDraft(host.id, [LIGHTHOUSE, BAKER, FESTIVALS], { hostPlaysAlong: true });
    const [a, b, c] = game.questionIds;
    assert.equal((await putDeck(host, game, true, [[2, a!], [7, b!], [15, c!]])).status, 200);
  });

  beforeEach(() => switches({ setup: true, launch: false }));

  it("shows the room code and the cards before anyone has joined", async () => {
    const res = await getLobby(host, game);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body, {
      gameId: game.id,
      topic: "Fictional card night",
      status: "waiting",
      accessCode: game.code,
      cardNumbers: [2, 7, 15],
      finaleCardNumber: null,
      deckReady: true,
      launchAvailable: false,
      // No prediction card in this deck, so nobody needs to be featured.
      needsFeaturedPlayer: false,
      featuredParticipantId: null,
      players: [],
    });
  });

  it("lets phones in by typed code and by the lobby's link, and lists them by name", async () => {
    const link = buildJoinUrl(ORIGIN, game.code);
    assert.equal(link, `${ORIGIN}/join?code=${game.code}`);
    players = [
      await joinByCode(game.code, "wren"),
      // Typed in lower case, with a stray space.
      await joinByCode(` ${game.code.toLowerCase()} `, "odo"),
      await joinByLink(link, "pip"),
      await joinByLink(link, "marigold"),
      // The birthday guest is a player like any other.
      await joinByLink(buildJoinUrl(`${ORIGIN}/`, game.code.toLowerCase()), "thaddeus"),
    ];
    for (const player of players) assert.equal(player.gameId, game.id);

    const res = await getLobby(host, game);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(
      res.body.players.map(({ userId, name }: { userId: number; name: string }) => ({ userId, name })),
      players.map(({ userId, name }) => ({ userId, name })),
    );
    assert.equal(res.body.players.length, 5);
    assert.deepEqual(Object.keys(res.body.players[0]).sort(), ["name", "participantId", "userId"]);
    // Names and a count, and nothing about answers or scores.
    for (const key of ANSWER_KEYS) assert.equal(allKeys(res.body).has(key), false, key);
    for (const secret of [LIGHTHOUSE.correct, BAKER.correct, BAKER_ALIAS, LIGHTHOUSE.text]) {
      assert.equal(JSON.stringify(res.body).includes(secret), false, secret);
    }
  });

  it("brings a returning player back as the same player", async () => {
    const wren = players[0]!;
    // Scanning the code again on the same phone: the join page signs the
    // stored player in with just the code, then joins.
    for (const code of [game.code, game.code.toLowerCase()]) {
      const login = await request(app).post("/api/auth/login").set("Cookie", wren.cookie).send({ code });
      assert.equal(login.status, 200, JSON.stringify(login.body));
      assert.equal(login.body.id, wren.userId);
      assert.equal(login.body.name, wren.name);
      assert.equal(login.body.gameId, game.id);
      const join = await request(app).post(`/api/games/${game.id}/join`).set("Cookie", wren.cookie);
      assert.equal(join.status, 201, JSON.stringify(join.body));
      assert.equal(join.body.userId, wren.userId);
    }

    const lobby = await getLobby(host, game);
    assert.deepEqual(
      lobby.body.players.map(({ userId, name }: { userId: number; name: string }) => ({ userId, name })),
      players.map(({ userId, name }) => ({ userId, name })),
    );
    const rows = await pool.query("SELECT id FROM game_participants WHERE game_id = $1 AND user_id = $2", [game.id, wren.userId]);
    assert.equal(rows.rows.length, 1);
  });

  it("refuses a wrong code, and a link to it", async () => {
    const wrong = "ZZZZ9999ZZ";
    const check = await request(app).post("/api/auth/verify").send({ code: wrong });
    assert.equal(check.body.valid, false);
    const login = await request(app).post("/api/auth/login").send({
      code: new URL(buildJoinUrl(ORIGIN, wrong)).searchParams.get("code"),
      name: "__test__csu_stranger",
    });
    assert.equal(login.status, 401);
    assert.equal((await getLobby(host, game)).body.players.length, 5);
  });

  it("follows the room code when the host changes it", async () => {
    const fresh = roomCode();
    assert.equal((await asHost(host).patch(`/api/games/${game.id}`, { accessCode: fresh })).status, 200);

    const lobby = await getLobby(host, game);
    assert.equal(lobby.body.accessCode, fresh);
    // Everyone who had joined is still there.
    assert.equal(lobby.body.players.length, 5);
    // The old link is dead and the new one works.
    assert.equal((await request(app).post("/api/auth/verify").send({ code: game.code })).body.valid, false);
    const check = await request(app).post("/api/auth/verify").send({
      code: new URL(buildJoinUrl(ORIGIN, lobby.body.accessCode)).searchParams.get("code"),
    });
    assert.equal(check.body.valid, true);
    assert.equal(check.body.gameId, game.id);
    game.code = fresh;
  });

  it("does not start while starting is switched off", async () => {
    const res = await goLive(host, game);
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.code, "card_draw_launch_unavailable");
    assert.equal((await gameRow(game.id)).status, "waiting");
    assert.deepEqual(await stateRows(game.id), []);
    // The deck can still be changed.
    assert.equal((await getDeck(host, game)).body.editable, true);
  });

  it("does not start with no cards, or with a card that cannot be played", async () => {
    switches({ setup: true, launch: true });
    const empty = await seedDraft(host.id, [LIGHTHOUSE]);
    assert.equal((await putDeck(host, empty, true, [])).status, 200);
    assert.equal((await getLobby(host, empty)).body.deckReady, false);
    const none = await goLive(host, empty);
    assert.equal(none.status, 409, JSON.stringify(none.body));
    assert.equal(none.body.code, "card_draw_deck_empty");

    // A numbered question is then changed into a type that cannot be a card.
    const changed = await seedDraft(host.id, [LIGHTHOUSE, BAKER]);
    const [a, b] = changed.questionIds;
    assert.equal((await putDeck(host, changed, true, [[2, a!], [7, b!]])).status, 200);
    await pool.query("UPDATE questions SET question_type = 'short_response' WHERE id = $1", [b]);
    assert.equal((await getLobby(host, changed)).body.deckReady, false);
    const bad = await goLive(host, changed);
    assert.equal(bad.status, 409, JSON.stringify(bad.body));
    assert.equal(bad.body.code, "card_type_not_supported");
    assert.deepEqual(bad.body.cardNumbers, [7]);

    for (const draft of [empty, changed]) {
      assert.equal((await gameRow(draft.id)).status, "waiting");
      assert.deepEqual(await stateRows(draft.id), []);
    }
  });

  it("starts with one host and five players, and the host is never a sixth", async () => {
    switches({ setup: true, launch: true });
    assert.deepEqual((await asHost(host).get("/api/card-draw/availability")).body, { setup: true, launch: true });
    assert.equal((await getLobby(host, game)).body.launchAvailable, true);

    // Even asked to play along, a Card Draw host does not.
    const res = await goLive(host, game, true);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.status, "active");
    assert.equal(res.body.playMode, "card_draw");
    assert.equal(res.body.hostPlaysAlong, false);
    assert.equal(res.body.hostUserId ?? null, null);
    assert.equal(res.body.participantCount, 5);

    const row = await gameRow(game.id);
    assert.equal(row.host_plays_along, false);
    assert.equal(row.host_user_id, null);
    const participants = await pool.query<{ user_id: number }>(
      "SELECT user_id FROM game_participants WHERE game_id = $1 ORDER BY id",
      [game.id],
    );
    assert.deepEqual(participants.rows.map((p) => p.user_id), players.map((p) => p.userId));
    // No player was made for the host: nobody in this game carries its name.
    const hostNamed = await pool.query(
      `SELECT u.id FROM game_participants p JOIN users u ON u.id = p.user_id
       WHERE p.game_id = $1 AND u.name LIKE '__test__csu_host_%'`,
      [game.id],
    );
    assert.equal(hostNamed.rows.length, 0);

    // The deck is fixed and the game is waiting for its first draw.
    assert.deepEqual(await stateRows(game.id), [{ phase: "waiting_for_draw", revision: 0, frozen: true }]);

    // The lobby still shows the same five, now live.
    const lobby = await getLobby(host, game);
    assert.equal(lobby.body.status, "active");
    assert.equal(lobby.body.accessCode, game.code);
    assert.deepEqual(
      lobby.body.players.map(({ userId, name }: { userId: number; name: string }) => ({ userId, name })),
      players.map(({ userId, name }) => ({ userId, name })),
    );

    // And so does the host's game screen: five in the standings.
    const view = await asHost(host).get(`/api/games/${game.id}/card-draw/host`);
    assert.equal(view.status, 200, JSON.stringify(view.body));
    assert.equal(view.body.phase, "waiting_for_draw");
    assert.deepEqual(view.body.cards.map((card: { cardNumber: number; played: boolean }) => [card.cardNumber, card.played]), [[2, false], [7, false], [15, false]]);
    assert.deepEqual(
      view.body.standings.map((s: { userId: number }) => s.userId).sort(),
      players.map((p) => p.userId).sort(),
    );
  });

  it("will not change the cards once the game is live", async () => {
    switches({ setup: true, launch: true });
    const saved = await cardRows(game.id);
    const [a, b, c] = game.questionIds;
    for (const [enabled, cards] of [
      [true, [[3, a!], [7, b!], [15, c!]]],
      [true, []],
      [false, [[2, a!], [7, b!], [15, c!]]],
    ] as Array<[boolean, Array<[number, number]>]>) {
      const res = await putDeck(host, game, enabled, cards);
      assert.equal(res.status, 409, JSON.stringify(res.body));
      assert.equal(res.body.code, "card_draw_deck_frozen");
    }
    assert.deepEqual(await cardRows(game.id), saved);
    assert.equal((await gameRow(game.id)).play_mode, "card_draw");

    // The editor is told the deck is set, and is not shown the prompts: its
    // screen is the one the room is looking at.
    const deck = await getDeck(host, game);
    assert.equal(deck.status, 200);
    assert.equal(deck.body.editable, false);
    assert.deepEqual(deck.body.cards.map((card: { cardNumber: number }) => card.cardNumber), [2, 7, 15]);
    assert.deepEqual(deck.body.questions, []);
    // A numbered question can no longer be deleted either.
    assert.equal((await asHost(host).delete(`/api/questions/${b}`)).status, 409);
  });

  it("plays the card that was numbered: 07 takes its alias, once, for one point", async () => {
    const opened = await asHost(host).post(`/api/games/${game.id}/card-draw/rounds`, { cardNumber: 7 });
    assert.equal(opened.status, 201, JSON.stringify(opened.body));
    assert.equal(opened.body.round.question.questionText, BAKER.text);
    const roundPath = `/api/games/${game.id}/card-draw/rounds/${opened.body.round.roundId}`;

    const wren = players[0]!;
    const sent = await request(app).post(`${roundPath}/submissions`).set("Cookie", wren.cookie).send({ answer: BAKER_ALIAS });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    assert.equal((await asHost(host).post(`${roundPath}/lock`)).status, 200);
    const revealed = await asHost(host).post(`${roundPath}/reveal`);
    assert.equal(revealed.status, 200, JSON.stringify(revealed.body));
    assert.equal(revealed.body.round.results.length, 5);
    assert.deepEqual(
      revealed.body.round.results.filter((row: { points: number }) => row.points > 0).map((row: { userId: number }) => row.userId),
      [wren.userId],
    );
    // A card that is not in the deck cannot be opened.
    assert.equal((await asHost(host).post(`${roundPath}/draw-next`)).status, 200);
    const missing = await asHost(host).post(`/api/games/${game.id}/card-draw/rounds`, { cardNumber: 9 });
    assert.equal(missing.status, 404);
    assert.equal(missing.body.code, "card_not_found");
  });
});

// ─── The local test deck ─────────────────────────────────────────────────────

describe("Card Draw setup — the local test deck", () => {
  const LOCAL = "postgresql://someone@localhost:5432/trivia";

  it("only ever runs against a developer's own database", () => {
    assert.doesNotThrow(() => assertLocalDatabase(LOCAL, {}));
    assert.doesNotThrow(() => assertLocalDatabase("postgresql://someone@127.0.0.1:54329/trivia", { NODE_ENV: "development" }));
    assert.throws(() => assertLocalDatabase(LOCAL, { NODE_ENV: "production" }), /local testing only/);
    assert.throws(() => assertLocalDatabase("postgresql://someone@db.example.test:5432/trivia", {}), /local testing only/);
    assert.throws(() => assertLocalDatabase("postgresql://someone@localhost.example.test/trivia", {}), /local testing only/);
    assert.throws(() => assertLocalDatabase(undefined, {}), /DATABASE_URL/);
    assert.throws(() => assertLocalDatabase("not an address", {}), /DATABASE_URL/);
  });

  it("has every kind of card: trivia as multiple choice and as a fill-in with an alias, predict, dare and story", () => {
    assert.deepEqual(LOCAL_DECK.map((card) => [card.cardNumber, card.questionType]), [
      [2, "multiple_choice"],
      [4, "prediction"],
      [7, "write_in"],
      [9, "dare"],
      [12, "story"],
      [15, "multiple_choice"],
    ]);
    assert.equal((LOCAL_TRIVIA_CARDS[1]!.options.alternateAnswers as string[]).length, 1);
    // A dare or a story is its text alone: no choices and no answer key.
    for (const card of LOCAL_DECK.filter((entry) => entry.questionType === "dare" || entry.questionType === "story")) {
      assert.equal(card.options, null);
      assert.equal(card.correctAnswer, "");
    }
  });

  it("adds a draft Card Draw game that the editor and lobby accept as it is", async () => {
    switches({ setup: true, launch: false });
    const email = `__test__card_seed_${RUN}@example.test`;
    // Without an account, and without a password to make one, nothing is added.
    await assert.rejects(seedCardDrawLocal(pool, { hostEmail: email }), /No host account/);
    assert.equal((await pool.query("SELECT id FROM admin_accounts WHERE email = $1", [email])).rows.length, 0);

    const seeded = await seedCardDrawLocal(pool, { hostEmail: email, hostPassword: "fictional-local-password" });
    gameIds.push(seeded.gameId);
    assert.equal(seeded.createdHost, true);
    const seedHostAccount: Host = { id: seeded.hostAccountId, token: adminToken(seeded.hostAccountId) };

    const row = await gameRow(seeded.gameId);
    assert.equal(row.status, "waiting");
    assert.equal(row.play_mode, "card_draw");
    assert.equal(row.host_plays_along, false);
    assert.match(row.access_code!, /^[A-Z0-9]{10}$/);

    const deck = await getDeck(seedHostAccount, { id: seeded.gameId });
    assert.equal(deck.status, 200, JSON.stringify(deck.body));
    assert.equal(deck.body.enabled, true);
    assert.equal(deck.body.editable, true);
    assert.deepEqual(deck.body.cards.map((card: { cardNumber: number }) => card.cardNumber), [2, 4, 7, 9, 12, 15, 18]);
    // Card 18 is kept apart as the grand finale.
    assert.equal(deck.body.finaleCardNumber, 18);
    assert.equal(deck.body.questions.every((question: { playable: boolean }) => question.playable), true);
    // Saving it back unchanged is accepted.
    assert.equal((await asHost(seedHostAccount).put(deckPath({ id: seeded.gameId }), { enabled: true, cards: deck.body.cards })).status, 200);

    const lobby = await getLobby(seedHostAccount, { id: seeded.gameId });
    assert.equal(lobby.body.topic, LOCAL_DECK_TOPIC);
    assert.equal(lobby.body.deckReady, true);
    assert.deepEqual(lobby.body.cardNumbers, [2, 4, 7, 9, 12, 15]);

    // A second run uses the same account and adds another game.
    const again = await seedCardDrawLocal(pool, { hostEmail: email.toUpperCase() });
    gameIds.push(again.gameId);
    assert.equal(again.createdHost, false);
    assert.equal(again.hostAccountId, seeded.hostAccountId);
    assert.notEqual(again.gameId, seeded.gameId);
  });
});
