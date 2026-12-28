/**
 * Integration tests for Card Draw, from waiting for a draw through locked
 * answers: who may open and lock a card, what a player may send, what each
 * side sees, and what happens when requests arrive together.
 *
 * Revealing, scoring and finishing are tested in cardDrawReveal.test.ts.
 * Where a test here only needs a round out of the way, it closes one
 * directly in the database.
 *
 * Run with:
 *   node --experimental-strip-types --test src/routes/cardDraw.test.ts
 * (Requires dist/app.mjs — run `pnpm run build` first — and a DATABASE_URL
 * pointing at a disposable database with every migration applied.)
 * All names and content are fictional.
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import request from "supertest";
import pg from "pg";

process.env.SESSION_SECRET = "test-secret-for-unit-tests-32chars!!";

const { default: app } = await import("../../dist/app.mjs") as {
  default: import("express").Express;
};

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be set to run cardDraw.test.ts");
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

// ── Fixtures ─────────────────────────────────────────────────────────────────

const RUN = `${process.pid}_${Date.now()}`;
/** A room code unique to this run: letters and digits only, 11 characters. */
const roomCode = (tag: string) => `CD${tag}${String(Date.now()).slice(-6)}${String(process.pid % 1000).padStart(3, "0")}`.slice(0, 12);
const CORRECT_BAKER = "Odessa Plumtree";
const ALTERNATE_BAKER = "Dessa Plumtree";
const BAKER_SOURCE = "Brindlewick Gazette baker profile";
const FESTIVALS = ["Frostlight", "Petalfall", "Emberwake", "Duskmeet"];

type Host = { id: number; token: string };
type Player = { userId: number; name: string; cookie: string[] };
type Game = { id: number; code: string; questionIdByCard: Map<number, number> };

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
    "INSERT INTO admin_accounts (email, email_verified) VALUES ($1, TRUE) RETURNING id",
    [`__test__card_draw_${label}_${RUN}@example.test`],
  );
  return { id: rows[0]!.id, token: adminToken(rows[0]!.id) };
}

const STANDARD_CARDS = [
  {
    number: 2,
    type: "multiple_choice",
    text: "Which fictional town has the tallest lighthouse?",
    correct: "Quillhaven",
    options: { choices: ["Mossford", "Quillhaven", "Brindlewick", "Tarn Hollow"] },
  },
  {
    number: 7,
    type: "write_in",
    text: "Who is the fictional baker of Brindlewick?",
    correct: CORRECT_BAKER,
    options: { alternateAnswers: [ALTERNATE_BAKER] },
  },
  {
    number: 18,
    type: "multiple_choice",
    text: "Which of these fictional festivals comes first in the year?",
    correct: FESTIVALS[0],
    options: { choices: [FESTIVALS[2], FESTIVALS[0], FESTIVALS[3], FESTIVALS[1]] },
  },
  // Not a Card Draw type: this card can be in a deck but cannot be played.
  { number: 11, type: "true_false", text: "Fictional true or false?", correct: "true", options: null },
];

/** `count` multiple-choice cards numbered 1..count, for tests that play many rounds. */
function manyCards(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    number: index + 1,
    type: "multiple_choice",
    text: `Fictional question for card ${index + 1}?`,
    correct: "Quillhaven",
    options: { choices: ["Mossford", "Quillhaven"] },
  }));
}

async function seedGame(options: {
  code: string;
  ownerId: number | null;
  playMode?: "card_draw" | "self_paced";
  status?: "waiting" | "active" | "completed";
  cards?: typeof STANDARD_CARDS;
  /** false leaves the game without Card Draw state, as before launch. */
  launched?: boolean;
}): Promise<Game> {
  const playMode = options.playMode ?? "card_draw";
  const cards = options.cards ?? STANDARD_CARDS;
  const gameRes = await pool.query<{ id: number }>(
    `INSERT INTO games (topic, difficulty, question_count, status, access_code, created_by_admin, owner_admin_id, play_mode)
     VALUES ('Fictional card night', 'easy', $1, $2, $3, TRUE, $4, $5)
     RETURNING id`,
    [cards.length, options.status ?? "active", options.code, options.ownerId, playMode],
  );
  const gameId = gameRes.rows[0]!.id;

  const questionIdByCard = new Map<number, number>();
  for (const [index, card] of cards.entries()) {
    const questionRes = await pool.query<{ id: number }>(
      `INSERT INTO questions (game_id, question_text, question_type, correct_answer, options, points, order_index, source)
       VALUES ($1, $2, $3, $4, $5::jsonb, 1, $6, $7)
       RETURNING id`,
      [gameId, card.text, card.type, card.correct, card.options ? JSON.stringify(card.options) : null, index, BAKER_SOURCE],
    );
    questionIdByCard.set(card.number, questionRes.rows[0]!.id);
    if (playMode === "card_draw") {
      await pool.query(
        "INSERT INTO card_draw_cards (game_id, card_number, question_id) VALUES ($1, $2, $3)",
        [gameId, card.number, questionRes.rows[0]!.id],
      );
    }
  }
  if (playMode === "card_draw" && options.launched !== false) {
    await pool.query("INSERT INTO card_draw_games (game_id, deck_frozen_at) VALUES ($1, now())", [gameId]);
  }
  return { id: gameId, code: options.code, questionIdByCard };
}

/** Join the way a real player does: room code, then join. */
async function joinPlayer(game: Game, label: string): Promise<Player> {
  const name = `__test__cd_${label}`;
  const login = await request(app).post("/api/auth/login").send({ code: game.code, name });
  assert.equal(login.status, 200, `login failed: ${JSON.stringify(login.body)}`);
  const cookie = login.headers["set-cookie"] as unknown as string[];
  const join = await request(app).post(`/api/games/${game.id}/join`).set("Cookie", cookie);
  assert.equal(join.status, 201, `join failed: ${JSON.stringify(join.body)}`);
  return { userId: login.body.id as number, name, cookie };
}

const asHost = (host: Host) => ({
  get: (path: string) => request(app).get(path).set("Authorization", `Bearer ${host.token}`),
  post: (path: string, body: object = {}) =>
    request(app).post(path).set("Authorization", `Bearer ${host.token}`).send(body),
  patch: (path: string, body: object) =>
    request(app).patch(path).set("Authorization", `Bearer ${host.token}`).send(body),
  delete: (path: string) => request(app).delete(path).set("Authorization", `Bearer ${host.token}`),
});

const asPlayer = (player: Player) => ({
  get: (path: string) => request(app).get(path).set("Cookie", player.cookie),
  post: (path: string, body: object = {}) => request(app).post(path).set("Cookie", player.cookie).send(body),
});

const openCard = (host: Host, game: Game, cardNumber: number) =>
  asHost(host).post(`/api/games/${game.id}/card-draw/rounds`, { cardNumber });
const lockRound = (host: Host, game: Game, roundId: number) =>
  asHost(host).post(`/api/games/${game.id}/card-draw/rounds/${roundId}/lock`);
const submit = (player: Player, game: Game, roundId: number, body: object) =>
  asPlayer(player).post(`/api/games/${game.id}/card-draw/rounds/${roundId}/submissions`, body);
const revealRound = (host: Host, game: Game, roundId: number) =>
  asHost(host).post(`/api/games/${game.id}/card-draw/rounds/${roundId}/reveal`);
const drawNext = (host: Host, game: Game, roundId: number) =>
  asHost(host).post(`/api/games/${game.id}/card-draw/rounds/${roundId}/draw-next`);
const hostView = (host: Host, game: Game) => asHost(host).get(`/api/games/${game.id}/card-draw/host`);
const playerView = (player: Player, game: Game) => asPlayer(player).get(`/api/games/${game.id}/card-draw/player`);

/**
 * Put the round in play out of the way without scoring it, so the game is
 * waiting for a draw again.
 */
async function closeRoundInPlay(gameId: number): Promise<void> {
  await pool.query(
    `UPDATE card_draw_games SET phase = 'waiting_for_draw', active_round_id = NULL, revision = revision + 1
     WHERE game_id = $1`,
    [gameId],
  );
  await pool.query(
    `UPDATE card_draw_rounds
     SET locked_at = coalesce(locked_at, now()), revealed_at = now(), closed_at = now()
     WHERE game_id = $1 AND closed_at IS NULL`,
    [gameId],
  );
}

async function storedSubmissions(roundId: number) {
  const { rows } = await pool.query<{ user_id: number; submitted_answer: string }>(
    "SELECT user_id, submitted_answer FROM card_draw_submissions WHERE round_id = $1 ORDER BY id",
    [roundId],
  );
  return rows;
}

async function storedState(gameId: number) {
  const { rows } = await pool.query<{ phase: string; revision: number; active_round_id: number | null }>(
    "SELECT phase, revision, active_round_id FROM card_draw_games WHERE game_id = $1",
    [gameId],
  );
  return rows[0]!;
}

/** Every key at any depth of a response body. */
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

const gameIds: number[] = [];
async function track(game: Promise<Game>): Promise<Game> {
  const seeded = await game;
  gameIds.push(seeded.id);
  return seeded;
}

after(async () => {
  for (const id of gameIds) await pool.query("DELETE FROM games WHERE id = $1", [id]);
  await pool.query("DELETE FROM users WHERE name LIKE $1", ["__test__%"]);
  await pool.query("DELETE FROM admin_accounts WHERE email LIKE $1", [`__test__card_draw_%_${RUN}@example.test`]);
  await pool.end();
});

// ─── Who may open and lock ───────────────────────────────────────────────────

describe("Card Draw — opening and locking a card", () => {
  let owner: Host;
  let otherHost: Host;
  let game: Game;
  let player: Player;
  let firstRoundId: number;

  before(async () => {
    owner = await seedHost("owner_a");
    otherHost = await seedHost("other_a");
    game = await track(seedGame({ code: roomCode("A"), ownerId: owner.id }));
    player = await joinPlayer(game, "open_player");
  });

  it("starts out waiting for a draw, with the deck listed by number only", async () => {
    const res = await hostView(owner, game);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.phase, "waiting_for_draw");
    assert.equal(res.body.revision, 0);
    assert.equal(res.body.round, null);
    assert.deepEqual(
      res.body.cards,
      [2, 7, 11, 18].map((cardNumber) => ({ cardNumber, cardKind: "question", played: false })),
    );
    assert.deepEqual(res.body.standings, [{ userId: player.userId, userName: player.name, totalPoints: 0, rank: 1 }]);
  });

  it("refuses a player, another host and a signed-out visitor", async () => {
    const byPlayer = await asPlayer(player).post(`/api/games/${game.id}/card-draw/rounds`, { cardNumber: 7 });
    assert.equal(byPlayer.status, 403);
    const byOtherHost = await openCard(otherHost, game, 7);
    assert.equal(byOtherHost.status, 403);
    const signedOut = await request(app).post(`/api/games/${game.id}/card-draw/rounds`).send({ cardNumber: 7 });
    assert.equal(signedOut.status, 403);
    assert.equal((await storedState(game.id)).phase, "waiting_for_draw");
  });

  it("refuses a request that names no usable card number", async () => {
    for (const body of [{}, { cardNumber: "7" }, { cardNumber: 0 }, { cardNumber: 7.5 }]) {
      const res = await asHost(owner).post(`/api/games/${game.id}/card-draw/rounds`, body);
      assert.equal(res.status, 400, JSON.stringify(body));
    }
  });

  it("refuses a number that is not in the deck, and a card it cannot run", async () => {
    const unknown = await openCard(owner, game, 5);
    assert.equal(unknown.status, 404);
    assert.equal(unknown.body.code, "card_not_found");
    const unplayable = await openCard(owner, game, 11);
    assert.equal(unplayable.status, 409);
    assert.equal(unplayable.body.code, "card_not_playable");
    assert.equal((await storedState(game.id)).revision, 0);
  });

  it("lets the owning host open any unused number, in any order", async () => {
    const res = await openCard(owner, game, 7);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.phase, "open");
    assert.equal(res.body.revision, 1);
    assert.equal(res.body.round.cardNumber, 7);
    assert.equal(res.body.round.roundNumber, 1);
    assert.equal(res.body.round.lockedAt, null);
    assert.equal(res.body.round.question.questionText, "Who is the fictional baker of Brindlewick?");
    assert.deepEqual(res.body.round.submissions, []);
    assert.equal(res.body.cards.find((card: { cardNumber: number }) => card.cardNumber === 7).played, true);
    firstRoundId = res.body.round.roundId;
  });

  it("refuses a second card while one is in play", async () => {
    const res = await openCard(owner, game, 2);
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "round_in_progress");
    const { rows } = await pool.query("SELECT id FROM card_draw_rounds WHERE game_id = $1", [game.id]);
    assert.equal(rows.length, 1);
  });

  it("lets only the owning host lock, and only the card in play", async () => {
    const lockPath = `/api/games/${game.id}/card-draw/rounds/${firstRoundId}/lock`;
    assert.equal((await asPlayer(player).post(lockPath)).status, 403);
    assert.equal((await lockRound(otherHost, game, firstRoundId)).status, 403);

    const wrongRound = await lockRound(owner, game, firstRoundId + 100_000);
    assert.equal(wrongRound.status, 409);
    assert.equal(wrongRound.body.code, "round_not_current");
    assert.equal((await storedState(game.id)).phase, "open");

    const res = await lockRound(owner, game, firstRoundId);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.phase, "locked");
    assert.equal(res.body.revision, 2);
    assert.ok(res.body.round.lockedAt);
    assert.equal(res.body.round.revealedAt, null);
  });

  it("treats a repeated lock as already done", async () => {
    const res = await lockRound(owner, game, firstRoundId);
    assert.equal(res.status, 200);
    assert.equal(res.body.phase, "locked");
    assert.equal(res.body.revision, 2, "a repeated lock must not change anything");
  });

  it("never opens the same number twice", async () => {
    await closeRoundInPlay(game.id);
    const replay = await openCard(owner, game, 7);
    assert.equal(replay.status, 409);
    assert.equal(replay.body.code, "card_already_played");

    const next = await openCard(owner, game, 2);
    assert.equal(next.status, 201, JSON.stringify(next.body));
    assert.equal(next.body.round.roundNumber, 2);

    const earlierRound = await lockRound(owner, game, firstRoundId);
    assert.equal(earlierRound.status, 409);
    assert.equal(earlierRound.body.code, "round_not_current");
  });

  it("runs only while the game is live", async () => {
    for (const status of ["waiting", "completed"]) {
      const idle = await track(seedGame({
        code: roomCode(status === "waiting" ? "W" : "X"),
        ownerId: owner.id,
        status: status as "waiting" | "completed",
      }));
      const res = await openCard(owner, idle, 7);
      assert.equal(res.status, 409, status);
      assert.equal(res.body.code, "game_not_live");
    }
  });

  it("refuses to open a card before the deck is set", async () => {
    const unlaunched = await track(seedGame({ code: roomCode("U"), ownerId: owner.id, launched: false }));
    const res = await openCard(owner, unlaunched, 7);
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "deck_not_ready");
    const view = await hostView(owner, unlaunched);
    assert.equal(view.status, 200);
    assert.equal(view.body.phase, "waiting_for_draw");
    assert.equal(view.body.deckFrozenAt, null);
  });

  it("keeps the retired advance endpoint retired", async () => {
    const res = await asHost(owner).post(`/api/games/${game.id}/advance-question`);
    assert.equal(res.status, 410);
  });
});

// ─── What a player may send ──────────────────────────────────────────────────

describe("Card Draw — answering the card in play", () => {
  let owner: Host;
  let game: Game;
  let otherGame: Game;
  let pip: Player;
  let wren: Player;
  let odo: Player;
  let outsider: Player;
  let roundId: number;
  let otherRoundId: number;

  before(async () => {
    owner = await seedHost("owner_b");
    game = await track(seedGame({ code: roomCode("B"), ownerId: owner.id }));
    otherGame = await track(seedGame({ code: roomCode("C"), ownerId: owner.id }));
    pip = await joinPlayer(game, "pip");
    wren = await joinPlayer(game, "wren");
    odo = await joinPlayer(game, "odo");
    outsider = await joinPlayer(otherGame, "outsider");

    const opened = await openCard(owner, game, 2);
    assert.equal(opened.status, 201, JSON.stringify(opened.body));
    roundId = opened.body.round.roundId;
    const openedOther = await openCard(owner, otherGame, 2);
    assert.equal(openedOther.status, 201, JSON.stringify(openedOther.body));
    otherRoundId = openedOther.body.round.roundId;
  });

  it("refuses a player from another game", async () => {
    const res = await submit(outsider, game, roundId, { answer: "Quillhaven" });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, "not_joined");
    assert.equal((await playerView(outsider, game)).status, 403);
    assert.equal((await request(app).get(`/api/games/${game.id}/card-draw/player`)).status, 401);
  });

  it("refuses an answer for any round that is not the one in play", async () => {
    for (const wrongRound of [otherRoundId, roundId + 100_000]) {
      const res = await submit(pip, game, wrongRound, { answer: "Quillhaven" });
      assert.equal(res.status, 409, `round ${wrongRound}`);
      assert.equal(res.body.code, "round_not_current");
    }
    assert.deepEqual(await storedSubmissions(roundId), []);
    assert.deepEqual(await storedSubmissions(otherRoundId), []);
  });

  it("refuses an answer that does not fit the card", async () => {
    for (const body of [
      { answer: "Elsewhere" },
      { answer: "" },
      { answer: "   " },
      { answer: "Mossford|Quillhaven" },
    ]) {
      const res = await submit(pip, game, roundId, body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(res.body.code, "invalid_answer");
    }
    for (const body of [{}, { pass: false }, { answer: "Quillhaven", pass: true }, { answer: 7 }]) {
      const res = await submit(pip, game, roundId, body);
      assert.equal(res.status, 400, JSON.stringify(body));
    }
    assert.deepEqual(await storedSubmissions(roundId), []);
  });

  it("returns a receipt and nothing else", async () => {
    const before = (await storedState(game.id)).revision;
    const res = await submit(pip, game, roundId, { answer: "Mossford" });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.deepEqual(
      Object.keys(res.body).sort(),
      ["cardNumber", "gameId", "predictedAnswer", "roundId", "submittedAnswer", "submittedAt"],
    );
    assert.equal(res.body.gameId, game.id);
    assert.equal(res.body.roundId, roundId);
    assert.equal(res.body.cardNumber, 2);
    assert.equal(res.body.submittedAnswer, "Mossford");
    assert.equal((await storedState(game.id)).revision, before + 1);
  });

  it("keeps the first answer when the same player answers again", async () => {
    const res = await submit(pip, game, roundId, { answer: "Quillhaven" });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "already_submitted");
    assert.equal(res.body.receipt.submittedAnswer, "Mossford");
    assert.deepEqual(
      Object.keys(res.body.receipt).sort(),
      ["cardNumber", "gameId", "predictedAnswer", "roundId", "submittedAnswer", "submittedAt"],
    );
    const pass = await submit(pip, game, roundId, { pass: true });
    assert.equal(pass.status, 409);
    assert.deepEqual(await storedSubmissions(roundId), [{ user_id: pip.userId, submitted_answer: "Mossford" }]);
  });

  it("stores one answer when the same player sends many at once", async () => {
    const responses = await Promise.all(
      ["Quillhaven", "Mossford", "Brindlewick", "Tarn Hollow", "Quillhaven", "Mossford"].map((answer) =>
        submit(wren, game, roundId, { answer }),
      ),
    );
    assert.equal(responses.filter((res) => res.status === 201).length, 1);
    assert.equal(responses.filter((res) => res.status === 409).length, 5);
    const accepted = responses.find((res) => res.status === 201)!;
    const stored = (await storedSubmissions(roundId)).filter((row) => row.user_id === wren.userId);
    assert.deepEqual(stored, [{ user_id: wren.userId, submitted_answer: accepted.body.submittedAnswer }]);
  });

  it("records a pass as a response with no answer", async () => {
    const res = await submit(odo, game, roundId, { pass: true });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.submittedAnswer, "");
    const view = await playerView(odo, game);
    assert.equal(view.body.round.submittedAnswer, "");
  });

  it("shows a returning player the card and their own answer", async () => {
    // A reconnect: the same player, with nothing kept on the device but the
    // session. One read brings back the round and what they sent.
    const view = await request(app).get(`/api/games/${game.id}/card-draw/player`).set("Cookie", pip.cookie);
    assert.equal(view.status, 200, JSON.stringify(view.body));
    assert.equal(view.body.phase, "open");
    assert.equal(view.body.round.roundId, roundId);
    assert.equal(view.body.round.cardNumber, 2);
    assert.equal(view.body.round.submittedAnswer, "Mossford");
    assert.equal(view.body.revision, (await storedState(game.id)).revision);

    const again = await submit(pip, game, roundId, { answer: "Mossford" });
    assert.equal(again.status, 409);
    assert.equal(again.body.receipt.submittedAnswer, "Mossford");
    assert.equal((await storedSubmissions(roundId)).filter((row) => row.user_id === pip.userId).length, 1);
  });

  it("checks a multiple-choice answer and a fill-in against their own cards", async () => {
    await closeRoundInPlay(game.id);
    const choice = await openCard(owner, game, 18);
    assert.equal(choice.status, 201, JSON.stringify(choice.body));
    const choiceRound = choice.body.round.roundId;

    const shown = choice.body.round.question.options.choices as string[];
    assert.deepEqual([...shown].sort(), [...FESTIVALS].sort());

    // Several choices in one answer, as an ordering card once took, is not an answer.
    const several = await submit(pip, game, choiceRound, { answer: FESTIVALS.join("|") });
    assert.equal(several.status, 400);
    const elsewhere = await submit(pip, game, choiceRound, { answer: "Quillhaven" });
    assert.equal(elsewhere.status, 400);
    const one = await submit(pip, game, choiceRound, { answer: FESTIVALS[3] });
    assert.equal(one.status, 201, JSON.stringify(one.body));
    assert.equal(one.body.submittedAnswer, FESTIVALS[3]);

    await closeRoundInPlay(game.id);
    const fillIn = await openCard(owner, game, 7);
    const fillInRound = fillIn.body.round.roundId;
    const tooLong = await submit(pip, game, fillInRound, { answer: "x".repeat(201) });
    assert.equal(tooLong.status, 400);
    const wrongButValid = await submit(pip, game, fillInRound, { answer: "  Zanzibar Quellfeather " });
    assert.equal(wrongButValid.status, 201, JSON.stringify(wrongButValid.body));
    assert.equal(wrongButValid.body.submittedAnswer, "Zanzibar Quellfeather");

    const staleRound = await submit(wren, game, roundId, { answer: "Quillhaven" });
    assert.equal(staleRound.status, 409);
    assert.equal(staleRound.body.code, "round_not_current");
  });
});

// ─── What each side sees, and what locking does ──────────────────────────────

describe("Card Draw — the shared screen, private answers and the lock", () => {
  let owner: Host;
  let game: Game;
  let pip: Player;
  let wren: Player;
  let odo: Player;
  let roundId: number;
  const WREN_ANSWER = "Zanzibar Quellfeather";
  const PLAY_SECRETS = ["correctAnswer", "isCorrect", "points", "pointsEarned", "totalScore", "source", "factCheckUrl", "alternateAnswers", "rubric"];

  before(async () => {
    owner = await seedHost("owner_d");
    game = await track(seedGame({ code: roomCode("D"), ownerId: owner.id }));
    pip = await joinPlayer(game, "screen_pip");
    wren = await joinPlayer(game, "screen_wren");
    odo = await joinPlayer(game, "screen_odo");

    // An earlier, finished round in which Pip scored: totals must not move
    // while a later card is in play.
    const earlier = await openCard(owner, game, 2);
    assert.equal(earlier.status, 201, JSON.stringify(earlier.body));
    const earlierRoundId = earlier.body.round.roundId as number;
    assert.equal((await submit(pip, game, earlierRoundId, { answer: "Quillhaven" })).status, 201);
    assert.equal((await lockRound(owner, game, earlierRoundId)).status, 200);
    assert.equal((await revealRound(owner, game, earlierRoundId)).status, 200);
    assert.equal((await drawNext(owner, game, earlierRoundId)).status, 200);

    const opened = await openCard(owner, game, 7);
    assert.equal(opened.status, 201, JSON.stringify(opened.body));
    roundId = opened.body.round.roundId;
    // Pip gets it right, Wren gets it wrong, Odo sends nothing at all.
    assert.equal((await submit(pip, game, roundId, { answer: CORRECT_BAKER })).status, 201);
    assert.equal((await submit(wren, game, roundId, { answer: WREN_ANSWER })).status, 201);
  });

  const expectedStandings = () => [
    { userId: pip.userId, userName: pip.name, totalPoints: 1, rank: 1 },
    { userId: wren.userId, userName: wren.name, totalPoints: 0, rank: 2 },
    { userId: odo.userId, userName: odo.name, totalPoints: 0, rank: 2 },
  ];

  function assertHostScreenIsSafe(body: Record<string, unknown>, phase: string) {
    const text = JSON.stringify(body);
    for (const secret of [CORRECT_BAKER, ALTERNATE_BAKER, WREN_ANSWER, BAKER_SOURCE]) {
      assert.equal(text.includes(secret), false, `${phase} host screen must not contain "${secret}"`);
    }
    const round = body.round as Record<string, unknown>;
    assert.equal("correctAnswer" in round, false);
    assert.equal(round.results, null);
    assert.deepEqual(
      (round.submissions as Array<Record<string, unknown>>).map((row) => Object.keys(row).sort()),
      [["submittedAt", "userId", "userName"], ["submittedAt", "userId", "userName"]],
    );
    assert.deepEqual(
      (round.submissions as Array<{ userId: number }>).map((row) => row.userId),
      [pip.userId, wren.userId],
    );
    const keys = allKeys(round.question);
    for (const secret of PLAY_SECRETS) {
      assert.equal(keys.has(secret), false, `${phase} prompt must not carry ${secret}`);
    }
    assert.deepEqual(body.standings, expectedStandings(), `${phase} totals must not move`);
  }

  it("shows the host the prompt and who has responded, never an answer", async () => {
    const res = await hostView(owner, game);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.phase, "open");
    assertHostScreenIsSafe(res.body, "open");
  });

  it("shows a player the prompt and their own response only", async () => {
    const [pipView, wrenView, odoView] = await Promise.all([
      playerView(pip, game), playerView(wren, game), playerView(odo, game),
    ]);
    assert.equal(pipView.body.round.submittedAnswer, CORRECT_BAKER);
    assert.equal(wrenView.body.round.submittedAnswer, WREN_ANSWER);
    assert.equal(odoView.body.round.submittedAnswer, null);

    for (const [view, others] of [
      [wrenView.body, [CORRECT_BAKER, ALTERNATE_BAKER, pip.name, odo.name]],
      [odoView.body, [CORRECT_BAKER, ALTERNATE_BAKER, WREN_ANSWER, pip.name, wren.name]],
    ] as const) {
      const text = JSON.stringify(view);
      for (const secret of others) assert.equal(text.includes(secret), false, `player view must not contain "${secret}"`);
      assert.deepEqual(Object.keys(view).sort(), ["finale", "gameId", "phase", "revision", "round"]);
      assert.deepEqual(
        Object.keys(view.round).sort(),
        ["cardKind", "cardNumber", "performance", "predictedAnswer", "prediction", "question", "result", "roundId", "roundNumber", "standings", "submittedAnswer"],
      );
      // The player's own award is only ever filled in at the reveal.
      assert.equal(view.round.result, null);
      // And so are the standings: before it, a phone is sent none.
      assert.equal(view.round.standings, null);
      const keys = allKeys(view);
      for (const secret of [...PLAY_SECRETS, "results", "submissions", "cards", "userId", "userName", "totalPoints", "rank"]) {
        assert.equal(keys.has(secret), false, `player view must not carry ${secret}`);
      }
    }
    assert.deepEqual(pipView.body.round.question, wrenView.body.round.question);
  });

  it("keeps the host screen for the host", async () => {
    assert.equal((await asPlayer(pip).get(`/api/games/${game.id}/card-draw/host`)).status, 403);
  });

  it("locks: the host screen still shows no answer and no change in points", async () => {
    const res = await lockRound(owner, game, roundId);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.phase, "locked");
    assertHostScreenIsSafe(res.body, "locked");

    const reread = await hostView(owner, game);
    assert.deepEqual(reread.body, res.body, "the snapshot must match what the lock returned");
  });

  it("counts a player who sent nothing as a pass once locked", async () => {
    const view = await playerView(odo, game);
    assert.equal(view.body.phase, "locked");
    assert.equal(view.body.round.submittedAnswer, "");

    const late = await submit(odo, game, roundId, { answer: CORRECT_BAKER });
    assert.equal(late.status, 409);
    assert.equal(late.body.code, "answers_locked");
    const latePass = await submit(odo, game, roundId, { pass: true });
    assert.equal(latePass.status, 409);

    assert.deepEqual(await storedSubmissions(roundId), [
      { user_id: pip.userId, submitted_answer: CORRECT_BAKER },
      { user_id: wren.userId, submitted_answer: WREN_ANSWER },
    ]);
  });

  it("does not let a locked answer be changed", async () => {
    const res = await submit(wren, game, roundId, { answer: CORRECT_BAKER });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "already_submitted");
    assert.equal(res.body.receipt.submittedAnswer, WREN_ANSWER);
    assert.equal((await playerView(wren, game)).body.round.submittedAnswer, WREN_ANSWER);
  });

  // ── The routes that existed before Card Draw ───────────────────────────────

  it("gives players no question list, and the host no answer key, while live", async () => {
    const forPlayer = await asPlayer(pip).get(`/api/games/${game.id}/questions`);
    assert.equal(forPlayer.status, 200);
    assert.deepEqual(forPlayer.body, []);

    const forHost = await asHost(owner).get(`/api/games/${game.id}/questions`);
    assert.equal(forHost.status, 200);
    assert.equal(forHost.body.length, 4);
    const text = JSON.stringify(forHost.body);
    for (const secret of [CORRECT_BAKER, ALTERNATE_BAKER, BAKER_SOURCE]) {
      assert.equal(text.includes(secret), false, `host question list must not contain "${secret}"`);
    }
    const keys = allKeys(forHost.body);
    assert.equal(keys.has("correctAnswer"), false);
    assert.equal(keys.has("alternateAnswers"), false);
  });

  it("refuses the self-paced answer routes, which would grade on the spot", async () => {
    const questionId = game.questionIdByCard.get(7)!;
    const standard = await asPlayer(odo).post(`/api/games/${game.id}/answers`, { questionId, userAnswer: CORRECT_BAKER });
    assert.equal(standard.status, 409, JSON.stringify(standard.body));
    assert.equal(standard.body.code, "card_draw_game");
    assert.deepEqual(Object.keys(standard.body).sort(), ["code", "error"]);

    const hostAnswer = await asHost(owner).post(`/api/games/${game.id}/host-answer`, { questionId, userAnswer: CORRECT_BAKER });
    assert.equal(hostAnswer.status, 409, JSON.stringify(hostAnswer.body));
    assert.equal(hostAnswer.body.code, "card_draw_game");

    // Only the earlier, revealed card has left anything behind.
    const { rows } = await pool.query(
      "SELECT id FROM answers WHERE game_id = $1 AND question_id <> $2",
      [game.id, game.questionIdByCard.get(2)],
    );
    assert.equal(rows.length, 0);
  });

  it("leaves player history, totals, live stats, review and results with nothing from the card in play", async () => {
    const earlierQuestionId = game.questionIdByCard.get(2)!;
    const history = await asPlayer(pip).get(`/api/games/${game.id}/users/${pip.userId}/answers`);
    assert.equal(history.status, 200);
    assert.deepEqual(history.body.map((row: { questionId: number }) => row.questionId), [earlierQuestionId]);
    assert.equal(allKeys(history.body).has("correctAnswer"), false);

    const forPlayer = await asPlayer(pip).get(`/api/games/${game.id}/participants`);
    assert.equal(forPlayer.status, 200);
    assert.equal(allKeys(forPlayer.body).has("totalScore"), false);

    const forHost = await asHost(owner).get(`/api/games/${game.id}/participants`);
    // Pip's point from the earlier card, and nothing from this one.
    assert.deepEqual(forHost.body.map((row: { totalScore: number }) => row.totalScore), [1, 0, 0]);

    const stats = await asHost(owner).get(`/api/games/${game.id}/questions/stats`);
    assert.equal(stats.status, 200);
    for (const question of stats.body) {
      if (question.id === earlierQuestionId) continue;
      assert.equal(question.totalAnswered, 0);
      assert.deepEqual(question.answeredBy, []);
      assert.deepEqual(question.playerAnswers, []);
      assert.deepEqual(question.answerBreakdown, []);
    }
    const statsText = JSON.stringify(stats.body);
    for (const secret of [CORRECT_BAKER, WREN_ANSWER]) assert.equal(statsText.includes(secret), false);

    const review = await asHost(owner).get(`/api/games/${game.id}/answers/pending-review`);
    assert.deepEqual(review.body, []);

    const playerResults = await asPlayer(pip).get(`/api/games/${game.id}/results`);
    assert.equal(playerResults.status, 409);
    const hostResults = await asHost(owner).get(`/api/games/${game.id}/results`);
    assert.equal(hostResults.status, 200);
    assert.equal(hostResults.body.totalQuestions, 1);
    for (const row of hostResults.body.participants) {
      assert.equal(row.totalScore, row.userId === pip.userId ? 1 : 0);
      assert.equal(row.totalAnswered, 1);
    }
    const resultsText = JSON.stringify(hostResults.body);
    for (const secret of [CORRECT_BAKER, WREN_ANSWER]) assert.equal(resultsText.includes(secret), false);
  });

  it("refuses to edit or delete a question once the cards are set", async () => {
    const questionId = game.questionIdByCard.get(7)!;
    const edit = await asHost(owner).patch(`/api/questions/${questionId}`, { correctAnswer: WREN_ANSWER });
    assert.equal(edit.status, 409, JSON.stringify(edit.body));
    assert.equal(edit.body.code, "card_draw_deck_frozen");
    const remove = await asHost(owner).delete(`/api/questions/${questionId}`);
    assert.equal(remove.status, 409, JSON.stringify(remove.body));
    assert.equal(remove.body.code, "card_draw_deck_frozen");

    const { rows } = await pool.query<{ correct_answer: string }>(
      "SELECT correct_answer FROM questions WHERE id = $1",
      [questionId],
    );
    assert.deepEqual(rows, [{ correct_answer: CORRECT_BAKER }]);
  });
});

// ─── Requests that arrive together ───────────────────────────────────────────

describe("Card Draw — requests that arrive together", () => {
  let owner: Host;
  let game: Game;
  let players: Player[];
  let nextCard = 1;

  before(async () => {
    owner = await seedHost("owner_e");
    game = await track(seedGame({ code: roomCode("E"), ownerId: owner.id, cards: manyCards(18) as typeof STANDARD_CARDS }));
    players = [];
    for (const label of ["race_1", "race_2", "race_3", "race_4", "race_5"]) {
      players.push(await joinPlayer(game, label));
    }
  });

  /** Requests currently parked behind a row lock in this database. */
  async function waitForBlockedRequests(count: number): Promise<void> {
    for (let attempt = 0; attempt < 500; attempt++) {
      const { rows } = await pool.query<{ blocked: number }>(
        `SELECT count(*)::int AS blocked FROM pg_stat_activity
         WHERE datname = current_database() AND state = 'active' AND wait_event_type = 'Lock'`,
      );
      if (rows[0]!.blocked >= count) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`expected ${count} request(s) to be waiting on a lock`);
  }

  /**
   * Hold this game's Card Draw state so the given requests line up behind it
   * in the order they are given, then let them go.
   */
  async function inOrder<T>(...starts: Array<() => PromiseLike<T>>): Promise<T[]> {
    const holder = await pool.connect();
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT 1 FROM card_draw_games WHERE game_id = $1 FOR UPDATE", [game.id]);
      const pending: Promise<T>[] = [];
      for (const [index, start] of starts.entries()) {
        pending.push(Promise.resolve(start()));
        await waitForBlockedRequests(index + 1);
      }
      await holder.query("COMMIT");
      return await Promise.all(pending);
    } catch (error) {
      await holder.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      holder.release();
    }
  }

  it("opens exactly one card when several opens arrive at once", async () => {
    for (let attempt = 0; attempt < 4; attempt++) {
      const [first, second] = [nextCard, nextCard + 1];
      nextCard += 2;
      const roundsBefore = (await pool.query("SELECT id FROM card_draw_rounds WHERE game_id = $1", [game.id])).rows.length;

      const responses = await Promise.all(
        [first, second, first, second, first, second].map((cardNumber) => openCard(owner, game, cardNumber)),
      );
      const opened = responses.filter((res) => res.status === 201);
      const refused = responses.filter((res) => res.status === 409);
      assert.equal(opened.length, 1, `statuses: ${responses.map((res) => res.status).join(", ")}`);
      assert.equal(refused.length, 5);
      assert.ok(refused.every((res) => res.body.code === "round_in_progress"));

      const rounds = await pool.query<{ id: number }>("SELECT id FROM card_draw_rounds WHERE game_id = $1", [game.id]);
      assert.equal(rounds.rows.length, roundsBefore + 1);
      const state = await storedState(game.id);
      assert.equal(state.phase, "open");
      assert.equal(state.active_round_id, opened[0]!.body.round.roundId);
      assert.ok([first, second].includes(opened[0]!.body.round.cardNumber));

      await closeRoundInPlay(game.id);
    }
  });

  it("refuses an answer that reaches the server after the lock, however close", async () => {
    const opened = await openCard(owner, game, nextCard++);
    assert.equal(opened.status, 201, JSON.stringify(opened.body));
    const roundId = opened.body.round.roundId;

    const [locked, late] = await inOrder<request.Response>(
      () => lockRound(owner, game, roundId).then((res) => res),
      () => submit(players[0]!, game, roundId, { answer: "Quillhaven" }).then((res) => res),
    );
    assert.equal(locked!.status, 200, JSON.stringify(locked!.body));
    assert.equal(locked!.body.phase, "locked");
    assert.deepEqual(locked!.body.round.submissions, []);
    assert.equal(late!.status, 409, JSON.stringify(late!.body));
    assert.equal(late!.body.code, "answers_locked");
    assert.deepEqual(await storedSubmissions(roundId), []);
    assert.equal((await playerView(players[0]!, game)).body.round.submittedAnswer, "");

    await closeRoundInPlay(game.id);
  });

  it("keeps an answer that reaches the server just before the lock", async () => {
    const opened = await openCard(owner, game, nextCard++);
    assert.equal(opened.status, 201, JSON.stringify(opened.body));
    const roundId = opened.body.round.roundId;

    const [early, locked] = await inOrder<request.Response>(
      () => submit(players[0]!, game, roundId, { answer: "Quillhaven" }).then((res) => res),
      () => lockRound(owner, game, roundId).then((res) => res),
    );
    assert.equal(early!.status, 201, JSON.stringify(early!.body));
    assert.equal(locked!.status, 200, JSON.stringify(locked!.body));
    assert.deepEqual(
      locked!.body.round.submissions.map((row: { userId: number }) => row.userId),
      [players[0]!.userId],
    );
    assert.deepEqual(await storedSubmissions(roundId), [
      { user_id: players[0]!.userId, submitted_answer: "Quillhaven" },
    ]);

    await closeRoundInPlay(game.id);
  });

  it("settles every answer one way or the other when five players race the lock", async (t) => {
    const acceptedPerAttempt: number[] = [];
    for (let attempt = 0; attempt < 8; attempt++) {
      const opened = await openCard(owner, game, nextCard++);
      assert.equal(opened.status, 201, JSON.stringify(opened.body));
      const roundId = opened.body.round.roundId;
      const revisionAtOpen = opened.body.revision as number;

      // The lock is fired from a different place in the pack each time.
      const requests: Array<Promise<request.Response>> = [];
      let lockRequest!: Promise<request.Response>;
      const submitRequests = new Map<number, Promise<request.Response>>();
      for (let slot = 0; slot <= players.length; slot++) {
        if (slot === attempt % (players.length + 1)) {
          lockRequest = lockRound(owner, game, roundId).then((res) => res);
          requests.push(lockRequest);
        }
        const player = players[slot];
        if (player) {
          const pending = submit(player, game, roundId, slot % 2 === 0 ? { answer: "Quillhaven" } : { pass: true })
            .then((res) => res);
          submitRequests.set(player.userId, pending);
          requests.push(pending);
        }
      }
      await Promise.all(requests);

      const locked = await lockRequest;
      assert.equal(locked.status, 200, JSON.stringify(locked.body));
      const acceptedIds: number[] = [];
      for (const [userId, pending] of submitRequests) {
        const res = await pending;
        if (res.status === 201) {
          acceptedIds.push(userId);
        } else {
          assert.equal(res.status, 409, JSON.stringify(res.body));
          assert.equal(res.body.code, "answers_locked");
        }
      }

      // What the lock returned is the whole result: exactly the answers that
      // were accepted, no more and no fewer.
      const lockedIds = (locked.body.round.submissions as Array<{ userId: number }>).map((row) => row.userId);
      assert.deepEqual([...lockedIds].sort(), [...acceptedIds].sort());
      const stored = await storedSubmissions(roundId);
      assert.deepEqual(stored.map((row) => row.user_id).sort(), [...acceptedIds].sort());

      const afterLock = await pool.query(
        `SELECT s.id FROM card_draw_submissions s JOIN card_draw_rounds r ON r.id = s.round_id
         WHERE r.id = $1 AND s.submitted_at > r.locked_at`,
        [roundId],
      );
      assert.equal(afterLock.rows.length, 0, "no stored answer may be later than the lock");

      const state = await storedState(game.id);
      assert.equal(state.phase, "locked");
      assert.equal(state.revision, revisionAtOpen + acceptedIds.length + 1);

      // Everyone tries once more; nothing moves.
      const retries = await Promise.all(players.map((player) => submit(player, game, roundId, { answer: "Mossford" })));
      assert.ok(retries.every((res) => res.status === 409));
      assert.deepEqual(await storedSubmissions(roundId), stored);
      assert.equal((await storedState(game.id)).revision, state.revision);

      acceptedPerAttempt.push(acceptedIds.length);
      await closeRoundInPlay(game.id);
    }
    t.diagnostic(`answers accepted before the lock, per attempt: ${acceptedPerAttempt.join(", ")}`);
  });
});

// ─── Ordinary games ──────────────────────────────────────────────────────────

describe("Card Draw — ordinary games are untouched", () => {
  let owner: Host;
  let selfPaced: Game;
  let player: Player;

  before(async () => {
    owner = await seedHost("owner_f");
    selfPaced = await track(seedGame({ code: roomCode("F"), ownerId: owner.id, playMode: "self_paced" }));
    player = await joinPlayer(selfPaced, "self_paced_player");
  });

  it("serves no Card Draw route for a self-paced game", async () => {
    const responses = await Promise.all([
      hostView(owner, selfPaced),
      playerView(player, selfPaced),
      openCard(owner, selfPaced, 7),
      lockRound(owner, selfPaced, 1),
      submit(player, selfPaced, 1, { pass: true }),
    ]);
    for (const res of responses) {
      assert.equal(res.status, 404, JSON.stringify(res.body));
      assert.equal(res.body.code, "card_draw_not_enabled");
    }
    const { rows } = await pool.query("SELECT game_id FROM card_draw_games WHERE game_id = $1", [selfPaced.id]);
    assert.equal(rows.length, 0);
  });

  it("still lists questions and grades answers at once in a self-paced game", async () => {
    const list = await asPlayer(player).get(`/api/games/${selfPaced.id}/questions`);
    assert.equal(list.status, 200);
    assert.equal(list.body.length, 4);
    assert.equal(allKeys(list.body).has("correctAnswer"), false);

    const answer = await asPlayer(player).post(`/api/games/${selfPaced.id}/answers`, {
      questionId: selfPaced.questionIdByCard.get(2)!,
      userAnswer: "Quillhaven",
    });
    assert.equal(answer.status, 201, JSON.stringify(answer.body));
    assert.equal(answer.body.isCorrect, true);
    assert.equal(answer.body.totalScore, 1);

    const hostList = await asHost(owner).get(`/api/games/${selfPaced.id}/questions`);
    assert.equal(hostList.body.find((question: { questionType: string }) => question.questionType === "write_in").correctAnswer, CORRECT_BAKER);

    const edit = await asHost(owner).patch(`/api/questions/${selfPaced.questionIdByCard.get(11)!}`, { questionText: "Edited fictional true or false?" });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
  });

  it("makes a host player for Host & play, but never for Card Draw", async () => {
    const hostAndPlay = await track(seedGame({
      code: roomCode("G"), ownerId: owner.id, playMode: "self_paced", status: "waiting",
    }));
    // A draft whose cards can all be played: a deck with a card that cannot is not started.
    const cardDraw = await track(seedGame({
      code: roomCode("H"), ownerId: owner.id, status: "waiting", launched: false,
      cards: STANDARD_CARDS.filter((card) => ["multiple_choice", "write_in"].includes(card.type)),
    }));

    const regular = await asHost(owner).patch(`/api/games/${hostAndPlay.id}`, { status: "active", hostPlaysAlong: true });
    assert.equal(regular.status, 200, JSON.stringify(regular.body));
    assert.equal(typeof regular.body.hostUserId, "number");
    assert.equal(regular.body.participantCount, 1);

    // Starting a Card Draw game is switched off unless the server turns it on.
    const held = await asHost(owner).patch(`/api/games/${cardDraw.id}`, { status: "active", hostPlaysAlong: true });
    assert.equal(held.status, 409, JSON.stringify(held.body));
    assert.equal(held.body.code, "card_draw_launch_unavailable");

    process.env.CARD_DRAW_SETUP_ENABLED = "true";
    process.env.CARD_DRAW_LAUNCH_ENABLED = "true";
    try {
      const drawn = await asHost(owner).patch(`/api/games/${cardDraw.id}`, { status: "active", hostPlaysAlong: true });
      assert.equal(drawn.status, 200, JSON.stringify(drawn.body));
      assert.equal(drawn.body.hostUserId ?? null, null);
      assert.equal(drawn.body.hostPlaysAlong, false);
      assert.equal(drawn.body.participantCount, 0);
      assert.equal(drawn.body.playMode, "card_draw");
    } finally {
      delete process.env.CARD_DRAW_SETUP_ENABLED;
      delete process.env.CARD_DRAW_LAUNCH_ENABLED;
    }
  });
});
