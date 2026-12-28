/**
 * Integration tests for Card Draw prediction cards: authoring a question with
 * choices and no correct answer, choosing the featured player in the lobby by
 * participant id, the two-choice submission, what stays hidden until Reveal,
 * scoring, voiding a card the featured player did not answer, and final
 * results.
 *
 * Run with:
 *   node --experimental-strip-types --test src/routes/cardDrawPrediction.test.ts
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
process.env.CARD_DRAW_SETUP_ENABLED = "true";
process.env.CARD_DRAW_LAUNCH_ENABLED = "true";

const { default: app } = await import("../../dist/app.mjs") as {
  default: import("express").Express;
};

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be set to run cardDrawPrediction.test.ts");
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

// ── Fixtures ─────────────────────────────────────────────────────────────────

const RUN = `${process.pid}_${Date.now()}`;
let codeCount = 0;
/** A room code unique to this run: letters and digits only. */
const roomCode = () => `CP${(codeCount++).toString(36).toUpperCase()}${String(Date.now()).slice(-6)}${String(process.pid % 1000).padStart(3, "0")}`.slice(0, 12);

// Four picnic spots. In the tests below they stand in for choices A to D.
const A = "Amber Cove";
const B = "Birch Hollow";
const C = "Cedar Ridge";
const D = "Dune Point";
const SPOTS = [A, B, C, D];
const LIGHTHOUSE_TOWN = "Quillhaven";

type Host = { id: number; token: string };
type Player = { userId: number; participantId: number; name: string; cookie: string[] };
type Game = { id: number; code: string; questionIdByCard: Map<number, number> };
type Card = { number: number; type: string; text: string; correct: string; options: object | null };

const predictionCard = (number: number): Card => ({
  number,
  type: "prediction",
  text: `Fictional picnic ${number}: which spot would the featured player pick?`,
  correct: "",
  options: { choices: SPOTS },
});
const LIGHTHOUSE_CARD: Card = {
  number: 2,
  type: "multiple_choice",
  text: "Which fictional town has the tallest lighthouse?",
  correct: LIGHTHOUSE_TOWN,
  options: { choices: ["Mossford", LIGHTHOUSE_TOWN, "Brindlewick", "Tarn Hollow"] },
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
    "INSERT INTO admin_accounts (email, email_verified) VALUES ($1, TRUE) RETURNING id",
    [`__test__card_predict_${label}_${RUN}@example.test`],
  );
  return { id: rows[0]!.id, token: adminToken(rows[0]!.id) };
}

const gameIds: number[] = [];

/** A game in the lobby, with its cards numbered, not started. */
async function seedGame(options: {
  ownerId: number;
  playMode?: "card_draw" | "self_paced";
  cards?: Card[];
}): Promise<Game> {
  const playMode = options.playMode ?? "card_draw";
  const cards = options.cards ?? [];
  const code = roomCode();
  const gameRes = await pool.query<{ id: number }>(
    `INSERT INTO games (topic, difficulty, question_count, status, access_code, created_by_admin, owner_admin_id, play_mode)
     VALUES ('Fictional card night', 'easy', $1, 'waiting', $2, TRUE, $3, $4)
     RETURNING id`,
    [cards.length, code, options.ownerId, playMode],
  );
  const gameId = gameRes.rows[0]!.id;
  gameIds.push(gameId);

  const questionIdByCard = new Map<number, number>();
  for (const [index, card] of cards.entries()) {
    const questionRes = await pool.query<{ id: number }>(
      `INSERT INTO questions (game_id, question_text, question_type, correct_answer, options, points, order_index)
       VALUES ($1, $2, $3, $4, $5::jsonb, 1, $6)
       RETURNING id`,
      [gameId, card.text, card.type, card.correct, card.options ? JSON.stringify(card.options) : null, index],
    );
    questionIdByCard.set(card.number, questionRes.rows[0]!.id);
    if (playMode === "card_draw") {
      await pool.query(
        "INSERT INTO card_draw_cards (game_id, card_number, question_id) VALUES ($1, $2, $3)",
        [gameId, card.number, questionRes.rows[0]!.id],
      );
    }
  }
  return { id: gameId, code, questionIdByCard };
}

/** Join the way a real player does: room code, then join. */
async function joinPlayer(game: Game, label: string): Promise<Player> {
  const name = `__test__cdp_${label}`;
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

const asHost = (host: Host) => ({
  get: (path: string) => request(app).get(path).set("Authorization", `Bearer ${host.token}`),
  post: (path: string, body: object = {}) =>
    request(app).post(path).set("Authorization", `Bearer ${host.token}`).send(body),
  put: (path: string, body: object) =>
    request(app).put(path).set("Authorization", `Bearer ${host.token}`).send(body),
  patch: (path: string, body: object) =>
    request(app).patch(path).set("Authorization", `Bearer ${host.token}`).send(body),
  delete: (path: string) => request(app).delete(path).set("Authorization", `Bearer ${host.token}`),
});

const asPlayer = (player: Player) => ({
  get: (path: string) => request(app).get(path).set("Cookie", player.cookie),
  post: (path: string, body: object = {}) => request(app).post(path).set("Cookie", player.cookie).send(body),
  put: (path: string, body: object) => request(app).put(path).set("Cookie", player.cookie).send(body),
});

const round = (game: Game, roundId: number) => `/api/games/${game.id}/card-draw/rounds/${roundId}`;
const openCard = (host: Host, game: Game, cardNumber: number) =>
  asHost(host).post(`/api/games/${game.id}/card-draw/rounds`, { cardNumber });
const lockRound = (host: Host, game: Game, roundId: number, body: object = {}) =>
  asHost(host).post(`${round(game, roundId)}/lock`, body);
const revealRound = (host: Host, game: Game, roundId: number) => asHost(host).post(`${round(game, roundId)}/reveal`);
const drawNext = (host: Host, game: Game, roundId: number) => asHost(host).post(`${round(game, roundId)}/draw-next`);
const finish = (host: Host, game: Game, body: object = {}) =>
  asHost(host).post(`/api/games/${game.id}/card-draw/finish`, body);
const submit = (player: Player, game: Game, roundId: number, body: object) =>
  asPlayer(player).post(`${round(game, roundId)}/submissions`, body);
const hostView = (host: Host, game: Game) => asHost(host).get(`/api/games/${game.id}/card-draw/host`);
const playerView = (player: Player, game: Game) => asPlayer(player).get(`/api/games/${game.id}/card-draw/player`);
const getLobby = (host: Host, game: Game) => asHost(host).get(`/api/games/${game.id}/card-draw/lobby`);
const setFeatured = (host: Host, game: Game, participantId: number | null) =>
  asHost(host).put(`/api/games/${game.id}/card-draw/featured-player`, { participantId });
const goLive = (host: Host, game: Game) =>
  asHost(host).patch(`/api/games/${game.id}`, { status: "active", hostPlaysAlong: false });

/** Open a card and return its round id. */
async function open(host: Host, game: Game, cardNumber: number): Promise<number> {
  const opened = await openCard(host, game, cardNumber);
  assert.equal(opened.status, 201, JSON.stringify(opened.body));
  return opened.body.round.roundId as number;
}

/** Send each response and expect it to be recorded. */
async function send(game: Game, roundId: number, responses: Array<[Player, object]>): Promise<void> {
  for (const [player, body] of responses) {
    const sent = await submit(player, game, roundId, body);
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
  }
}

async function storedAwards(roundId: number) {
  const { rows } = await pool.query<{ user_id: number; points: number; is_correct: boolean | null }>(
    "SELECT user_id, points, is_correct FROM card_draw_awards WHERE round_id = $1 ORDER BY user_id",
    [roundId],
  );
  return rows;
}

async function storedTotals(gameId: number): Promise<Map<number, number>> {
  const { rows } = await pool.query<{ user_id: number; total_score: number }>(
    "SELECT user_id, total_score FROM game_participants WHERE game_id = $1",
    [gameId],
  );
  return new Map(rows.map((row) => [row.user_id, row.total_score]));
}

async function storedAnswers(gameId: number, questionId: number) {
  const { rows } = await pool.query<{ user_id: number; user_answer: string; is_correct: boolean; points_earned: number }>(
    "SELECT user_id, user_answer, is_correct, points_earned FROM answers WHERE game_id = $1 AND question_id = $2 ORDER BY user_id",
    [gameId, questionId],
  );
  return rows;
}

async function storedRound(roundId: number) {
  const { rows } = await pool.query<{ featured_user_id: number | null; voided_at: Date | null; revealed_at: Date | null; locked_at: Date | null }>(
    "SELECT featured_user_id, voided_at, revealed_at, locked_at FROM card_draw_rounds WHERE id = $1",
    [roundId],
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

/** The CSV export as rows of cells, header first. */
function parseCsv(text: string): string[][] {
  return text.split("\n").map((line) => line.slice(1, -1).split('","'));
}

after(async () => {
  for (const id of gameIds) await pool.query("DELETE FROM games WHERE id = $1", [id]);
  await pool.query("DELETE FROM users WHERE name LIKE $1", ["__test__cdp_%"]);
  await pool.query("DELETE FROM admin_accounts WHERE email LIKE $1", [`__test__card_predict_%_${RUN}@example.test`]);
  await pool.end();
});

// ─── Writing a prediction question ───────────────────────────────────────────

describe("Card Draw prediction — writing the question", () => {
  let owner: Host;
  let cardGame: Game;
  let ordinaryGame: Game;
  let predictionId: number;

  const questionsPath = (game: Game) => `/api/games/${game.id}/questions`;
  const draft = (overrides: object = {}) => ({
    questionText: "Which fictional picnic spot would the featured player pick?",
    questionType: "prediction",
    correctAnswer: "",
    options: { choices: SPOTS },
    points: 1,
    orderIndex: 0,
    ...overrides,
  });

  before(async () => {
    owner = await seedHost("author");
    cardGame = await seedGame({ ownerId: owner.id });
    ordinaryGame = await seedGame({ ownerId: owner.id, playMode: "self_paced" });
  });

  it("saves choices and never a correct answer", async () => {
    const res = await asHost(owner).post(questionsPath(cardGame), draft());
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.questionType, "prediction");
    assert.equal(res.body.correctAnswer, "");
    assert.deepEqual(res.body.options.choices, SPOTS);
    predictionId = res.body.id;

    // An answer sent anyway is not kept.
    const withAnswer = await asHost(owner).post(questionsPath(cardGame), draft({ correctAnswer: C, orderIndex: 1 }));
    assert.equal(withAnswer.status, 201, JSON.stringify(withAnswer.body));
    const { rows } = await pool.query<{ correct_answer: string }>(
      "SELECT correct_answer FROM questions WHERE id = ANY($1::int[])",
      [[predictionId, withAnswer.body.id]],
    );
    assert.deepEqual(rows.map((row) => row.correct_answer), ["", ""]);
  });

  it("needs at least two different choices", async () => {
    for (const options of [null, {}, { choices: [A] }, { choices: [A, A] }, { choices: [A, ""] }]) {
      const res = await asHost(owner).post(questionsPath(cardGame), draft({ options }));
      assert.equal(res.status, 400, JSON.stringify(options));
    }
  });

  it("is refused in a game that is not Card Draw", async () => {
    const res = await asHost(owner).post(questionsPath(ordinaryGame), draft());
    assert.equal(res.status, 400);
    const { rows } = await pool.query("SELECT 1 FROM questions WHERE game_id = $1", [ordinaryGame.id]);
    assert.equal(rows.length, 0);
  });

  it("every other question type still needs a correct answer", async () => {
    const multipleChoice = {
      questionText: "Which fictional town has the tallest lighthouse?",
      questionType: "multiple_choice",
      options: { choices: ["Mossford", LIGHTHOUSE_TOWN] },
      points: 1,
      orderIndex: 2,
    };
    for (const game of [cardGame, ordinaryGame]) {
      const empty = await asHost(owner).post(questionsPath(game), { ...multipleChoice, correctAnswer: "" });
      assert.equal(empty.status, 400);
      const missing = await asHost(owner).post(questionsPath(game), multipleChoice);
      assert.equal(missing.status, 400);
      const saved = await asHost(owner).post(questionsPath(game), { ...multipleChoice, correctAnswer: LIGHTHOUSE_TOWN });
      assert.equal(saved.status, 201, JSON.stringify(saved.body));

      const emptied = await asHost(owner).patch(`/api/questions/${saved.body.id}`, { correctAnswer: "" });
      assert.equal(emptied.status, 400);
    }
  });

  it("can be edited, and stays without an answer", async () => {
    const res = await asHost(owner).patch(`/api/questions/${predictionId}`, {
      options: { choices: [A, B, C] },
      correctAnswer: B,
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.correctAnswer, "");
    assert.deepEqual(res.body.options.choices, [A, B, C]);

    const tooFew = await asHost(owner).patch(`/api/questions/${predictionId}`, { options: { choices: [A] } });
    assert.equal(tooFew.status, 400);

    // Turned into another type, it has to be given an answer.
    const noAnswer = await asHost(owner).patch(`/api/questions/${predictionId}`, { questionType: "multiple_choice" });
    assert.equal(noAnswer.status, 400);
    const { rows } = await pool.query<{ question_type: string }>(
      "SELECT question_type FROM questions WHERE id = $1",
      [predictionId],
    );
    assert.equal(rows[0]!.question_type, "prediction");
  });

  it("an ordinary question cannot be turned into a prediction outside Card Draw", async () => {
    const { rows } = await pool.query<{ id: number }>(
      "SELECT id FROM questions WHERE game_id = $1 LIMIT 1",
      [ordinaryGame.id],
    );
    const res = await asHost(owner).patch(`/api/questions/${rows[0]!.id}`, {
      questionType: "prediction",
      options: { choices: SPOTS },
    });
    assert.equal(res.status, 400);
  });

  it("can be numbered as a card, and keeps the game a Card Draw game", async () => {
    const deck = await asHost(owner).put(`/api/games/${cardGame.id}/card-draw/deck`, {
      enabled: true,
      cards: [{ cardNumber: 12, questionId: predictionId }],
    });
    assert.equal(deck.status, 200, JSON.stringify(deck.body));

    const optOut = await asHost(owner).put(`/api/games/${cardGame.id}/card-draw/deck`, { enabled: false, cards: [] });
    assert.equal(optOut.status, 409);
    assert.equal(optOut.body.code, "card_draw_prediction_questions");
    const { rows } = await pool.query<{ play_mode: string }>("SELECT play_mode FROM games WHERE id = $1", [cardGame.id]);
    assert.equal(rows[0]!.play_mode, "card_draw");
  });
});

// ─── Choosing the featured player ────────────────────────────────────────────

describe("Card Draw prediction — the featured player is chosen in the lobby", () => {
  let owner: Host;
  let otherHost: Host;
  let game: Game;
  let otherGame: Game;
  let plainGame: Game;
  let marigold: Player;
  let thaddeus: Player;
  let stranger: Player;

  before(async () => {
    owner = await seedHost("lobby_owner");
    otherHost = await seedHost("lobby_other");
    game = await seedGame({ ownerId: owner.id, cards: [LIGHTHOUSE_CARD, predictionCard(12), predictionCard(14)] });
    otherGame = await seedGame({ ownerId: owner.id, cards: [predictionCard(12)] });
    plainGame = await seedGame({ ownerId: owner.id, cards: [LIGHTHOUSE_CARD] });
    marigold = await joinPlayer(game, "lobby_marigold");
    thaddeus = await joinPlayer(game, "lobby_thaddeus");
    stranger = await joinPlayer(otherGame, "lobby_stranger");
  });

  it("the lobby lists players by participant id and says a featured player is needed", async () => {
    const res = await getLobby(owner, game);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.needsFeaturedPlayer, true);
    assert.equal(res.body.featuredParticipantId, null);
    assert.deepEqual(res.body.players, [
      { participantId: marigold.participantId, userId: marigold.userId, name: marigold.name },
      { participantId: thaddeus.participantId, userId: thaddeus.userId, name: thaddeus.name },
    ]);
  });

  it("a deck without a prediction card needs nobody featured and starts as before", async () => {
    const lobby = await getLobby(owner, plainGame);
    assert.equal(lobby.body.needsFeaturedPlayer, false);
    const started = await goLive(owner, plainGame);
    assert.equal(started.status, 200, JSON.stringify(started.body));
  });

  it("the game cannot start until someone is featured", async () => {
    const res = await goLive(owner, game);
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "featured_player_required");
    const { rows } = await pool.query<{ status: string }>("SELECT status FROM games WHERE id = $1", [game.id]);
    assert.equal(rows[0]!.status, "waiting");
  });

  it("only this game's host can choose, and only from this game's players", async () => {
    const byOtherHost = await setFeatured(otherHost, game, marigold.participantId);
    assert.ok([403, 404].includes(byOtherHost.status), String(byOtherHost.status));
    const byPlayer = await asPlayer(marigold).put(`/api/games/${game.id}/card-draw/featured-player`, {
      participantId: marigold.participantId,
    });
    assert.ok([401, 403].includes(byPlayer.status), String(byPlayer.status));

    const fromAnotherGame = await setFeatured(owner, game, stranger.participantId);
    assert.equal(fromAnotherGame.status, 404);
    assert.equal(fromAnotherGame.body.code, "featured_player_not_found");
    const unknown = await setFeatured(owner, game, 2_000_000_000);
    assert.equal(unknown.status, 404);

    // The choice is a participant id: a name is not accepted.
    for (const body of [{ name: marigold.name }, { participantId: marigold.name }, { participantId: 1.5 }, {}]) {
      const res = await asHost(owner).put(`/api/games/${game.id}/card-draw/featured-player`, body);
      assert.equal(res.status, 400, JSON.stringify(body));
    }
    assert.equal((await getLobby(owner, game)).body.featuredParticipantId, null);
  });

  it("choosing a player is saved, can be changed, and lets the game start", async () => {
    const first = await setFeatured(owner, game, thaddeus.participantId);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.featuredParticipantId, thaddeus.participantId);

    const changed = await setFeatured(owner, game, marigold.participantId);
    assert.equal(changed.body.featuredParticipantId, marigold.participantId);
    assert.equal((await getLobby(owner, game)).body.featuredParticipantId, marigold.participantId);

    // Choosing before the start does not freeze the deck.
    const before = await pool.query<{ deck_frozen_at: Date | null }>(
      "SELECT deck_frozen_at FROM card_draw_games WHERE game_id = $1",
      [game.id],
    );
    assert.equal(before.rows[0]!.deck_frozen_at, null);

    const started = await goLive(owner, game);
    assert.equal(started.status, 200, JSON.stringify(started.body));
    const { rows } = await pool.query<{ deck_frozen_at: Date | null; featured_participant_id: number | null }>(
      "SELECT deck_frozen_at, featured_participant_id FROM card_draw_games WHERE game_id = $1",
      [game.id],
    );
    assert.ok(rows[0]!.deck_frozen_at);
    assert.equal(rows[0]!.featured_participant_id, marigold.participantId);
  });

  it("the choice can change between cards, never during one, and a card keeps who it was opened about", async () => {
    const roundId = await open(owner, game, 12);
    assert.equal((await storedRound(roundId)).featured_user_id, marigold.userId);

    const during = await setFeatured(owner, game, thaddeus.participantId);
    assert.equal(during.status, 409);
    assert.equal(during.body.code, "round_in_progress");

    await send(game, roundId, [[marigold, { answer: C, predictedAnswer: B }], [thaddeus, { answer: C }]]);
    assert.equal((await lockRound(owner, game, roundId)).status, 200);
    assert.equal((await setFeatured(owner, game, thaddeus.participantId)).status, 409);
    assert.equal((await revealRound(owner, game, roundId)).status, 200);
    assert.equal((await setFeatured(owner, game, thaddeus.participantId)).status, 409);
    assert.equal((await drawNext(owner, game, roundId)).status, 200);

    const between = await setFeatured(owner, game, thaddeus.participantId);
    assert.equal(between.status, 200, JSON.stringify(between.body));
    assert.equal((await storedRound(roundId)).featured_user_id, marigold.userId);

    const nextRoundId = await open(owner, game, 14);
    assert.equal((await storedRound(nextRoundId)).featured_user_id, thaddeus.userId);
    const view = await playerView(marigold, game);
    assert.deepEqual(view.body.round.prediction, { role: "guesser", featuredName: thaddeus.name });
  });
});

// ─── The card, start to finish ───────────────────────────────────────────────

describe("Card Draw prediction — featured player picks C and predicts B; the others guess B, C, B, C", () => {
  let owner: Host;
  let game: Game;
  // Five players, joined in this order. Marigold is the featured player.
  let marigold: Player;
  let thaddeus: Player;
  let juniper: Player;
  let caspian: Player;
  let ottoline: Player;
  let roundId: number;
  let firstReveal: Record<string, unknown>;

  const HIDDEN_KEYS = ["tally", "topChoices", "featuredAnswer", "featuredPrediction", "results", "isCorrect", "points", "totalScore", "correctAnswer", "rank"];

  before(async () => {
    owner = await seedHost("table");
    game = await seedGame({ ownerId: owner.id, cards: [LIGHTHOUSE_CARD, predictionCard(12)] });
    marigold = await joinPlayer(game, "table_marigold");
    thaddeus = await joinPlayer(game, "table_thaddeus");
    juniper = await joinPlayer(game, "table_juniper");
    caspian = await joinPlayer(game, "table_caspian");
    ottoline = await joinPlayer(game, "table_ottoline");
    assert.equal((await setFeatured(owner, game, marigold.participantId)).status, 200);
    assert.equal((await goLive(owner, game)).status, 200);
    roundId = await open(owner, game, 12);
  });

  it("each phone is told its part and whose answer is being guessed, and nothing else", async () => {
    const featured = await playerView(marigold, game);
    assert.equal(featured.status, 200, JSON.stringify(featured.body));
    assert.deepEqual(featured.body.round.prediction, { role: "featured", featuredName: marigold.name });
    assert.equal(featured.body.round.question.questionType, "prediction");
    assert.deepEqual(featured.body.round.question.options.choices, SPOTS);
    assert.equal(featured.body.round.submittedAnswer, null);
    assert.equal(featured.body.round.predictedAnswer, null);

    const guesser = await playerView(thaddeus, game);
    assert.deepEqual(guesser.body.round.prediction, { role: "guesser", featuredName: marigold.name });
    assert.equal(guesser.body.round.predictedAnswer, null);
  });

  it("the featured player sends two choices together, as one submission", async () => {
    const onlyOne = await submit(marigold, game, roundId, { answer: C });
    assert.equal(onlyOne.status, 400);
    assert.equal(onlyOne.body.code, "invalid_answer");
    const notAChoice = await submit(marigold, game, roundId, { answer: C, predictedAnswer: "Elm Bank" });
    assert.equal(notAChoice.status, 400);
    const stray = await submit(marigold, game, roundId, { answer: C, predictedAnswer: B, extra: true });
    assert.equal(stray.status, 400);

    const sent = await submit(marigold, game, roundId, { answer: C, predictedAnswer: B });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    assert.equal(sent.body.submittedAnswer, C);
    assert.equal(sent.body.predictedAnswer, B);
    assert.ok(!allKeys(sent.body).has("points"));

    const { rows } = await pool.query<{ submitted_answer: string; predicted_answer: string | null }>(
      "SELECT submitted_answer, predicted_answer FROM card_draw_submissions WHERE round_id = $1 AND user_id = $2",
      [roundId, marigold.userId],
    );
    assert.deepEqual(rows, [{ submitted_answer: C, predicted_answer: B }]);
  });

  it("everyone else sends one guess; a second choice from them is refused", async () => {
    const two = await submit(thaddeus, game, roundId, { answer: B, predictedAnswer: C });
    assert.equal(two.status, 400);
    await send(game, roundId, [
      [thaddeus, { answer: B }],
      [juniper, { answer: C }],
      [caspian, { answer: B }],
      [ottoline, { answer: C }],
    ]);
    const { rows } = await pool.query<{ predicted_answer: string | null }>(
      "SELECT predicted_answer FROM card_draw_submissions WHERE round_id = $1 AND user_id <> $2",
      [roundId, marigold.userId],
    );
    assert.deepEqual(rows.map((row) => row.predicted_answer), [null, null, null, null]);
  });

  it("a phone that reconnects gets the same two choices back, and cannot change them", async () => {
    const again = await playerView(marigold, game);
    assert.equal(again.body.round.submittedAnswer, C);
    assert.equal(again.body.round.predictedAnswer, B);
    assert.equal(again.body.round.result, null);

    // A retry after a dropped reply is told what was recorded the first time.
    const retry = await submit(marigold, game, roundId, { answer: A, predictedAnswer: D });
    assert.equal(retry.status, 409);
    assert.equal(retry.body.code, "already_submitted");
    assert.equal(retry.body.receipt.submittedAnswer, C);
    assert.equal(retry.body.receipt.predictedAnswer, B);

    const guesserRetry = await submit(juniper, game, roundId, { answer: A });
    assert.equal(guesserRetry.status, 409);
    assert.equal(guesserRetry.body.receipt.submittedAnswer, C);
    assert.equal(guesserRetry.body.receipt.predictedAnswer, null);
  });

  it("before Reveal nothing shows either choice or any count, on the host screen or a phone", async () => {
    for (const phase of ["open", "locked"]) {
      if (phase === "locked") {
        const locked = await lockRound(owner, game, roundId);
        assert.equal(locked.status, 200, JSON.stringify(locked.body));
      }
      const host = await hostView(owner, game);
      assert.equal(host.body.phase, phase);
      assert.equal(host.body.round.results, null);
      assert.deepEqual(host.body.round.prediction, {
        featuredUserId: marigold.userId,
        featuredName: marigold.name,
        featuredAnswered: true,
        voided: false,
        featuredAnswer: null,
        featuredPrediction: null,
        tally: null,
        topChoices: null,
      });
      // Who has answered, and nothing of what they answered.
      assert.deepEqual(Object.keys(host.body.round.submissions[0]).sort(), ["submittedAt", "userId", "userName"]);
      assert.deepEqual(host.body.standings.map((row: { totalPoints: number }) => row.totalPoints), [0, 0, 0, 0, 0]);

      for (const player of [marigold, thaddeus, juniper]) {
        const view = await playerView(player, game);
        const keys = allKeys(view.body);
        for (const hidden of HIDDEN_KEYS) {
          assert.ok(!keys.has(hidden), `${hidden} reached a phone while ${phase}`);
        }
        assert.equal(view.body.round.result, null);
        assert.equal(view.body.round.standings, null, `standings reached a phone while ${phase}`);
      }
      // A guesser's view holds their own guess and nothing of the featured player's.
      const guesser = await playerView(thaddeus, game);
      assert.equal(guesser.body.round.submittedAnswer, B);
      assert.equal(guesser.body.round.predictedAnswer, null);
    }
    assert.equal((await storedAwards(roundId)).length, 0);
  });

  it("Reveal gives the point to the featured player and to both who guessed C", async () => {
    const res = await revealRound(owner, game, roundId);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    firstReveal = res.body;

    assert.deepEqual(res.body.round.prediction, {
      featuredUserId: marigold.userId,
      featuredName: marigold.name,
      featuredAnswered: true,
      voided: false,
      featuredAnswer: C,
      featuredPrediction: B,
      tally: [
        { choice: A, count: 0 },
        { choice: B, count: 2 },
        { choice: C, count: 2 },
        { choice: D, count: 0 },
      ],
      // B and C are level at the top, so predicting either is right.
      topChoices: [B, C],
    });
    assert.deepEqual(res.body.round.results, [
      { userId: marigold.userId, userName: marigold.name, submittedAnswer: C, predictedAnswer: B, isCorrect: true, points: 1 },
      { userId: thaddeus.userId, userName: thaddeus.name, submittedAnswer: B, predictedAnswer: null, isCorrect: false, points: 0 },
      { userId: juniper.userId, userName: juniper.name, submittedAnswer: C, predictedAnswer: null, isCorrect: true, points: 1 },
      { userId: caspian.userId, userName: caspian.name, submittedAnswer: B, predictedAnswer: null, isCorrect: false, points: 0 },
      { userId: ottoline.userId, userName: ottoline.name, submittedAnswer: C, predictedAnswer: null, isCorrect: true, points: 1 },
    ]);
    assert.deepEqual(
      res.body.standings.map((row: Record<string, unknown>) => [row.userName, row.totalPoints, row.rank]),
      [
        [marigold.name, 1, 1],
        [juniper.name, 1, 1],
        [ottoline.name, 1, 1],
        [thaddeus.name, 0, 4],
        [caspian.name, 0, 4],
      ],
    );
  });

  it("revealing again changes nothing", async () => {
    const totals = await storedTotals(game.id);
    const [second, third] = await Promise.all([revealRound(owner, game, roundId), revealRound(owner, game, roundId)]);
    for (const res of [second, third]) {
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.deepEqual(res.body.round, firstReveal.round);
      assert.deepEqual(res.body.standings, firstReveal.standings);
    }
    assert.deepEqual(await storedTotals(game.id), totals);
    assert.deepEqual(
      (await storedAwards(roundId)).map((row) => [row.user_id, row.points]).sort(),
      [[marigold.userId, 1], [thaddeus.userId, 0], [juniper.userId, 1], [caspian.userId, 0], [ottoline.userId, 1]].sort(),
    );
    assert.equal((await storedAnswers(game.id, game.questionIdByCard.get(12)!)).length, 5);
  });

  it("each phone sees its own award and total, never another player's choice or the counts", async () => {
    for (const [player, points] of [[marigold, 1], [thaddeus, 0], [juniper, 1]] as Array<[Player, number]>) {
      const view = await playerView(player, game);
      assert.deepEqual(view.body.round.result, { points, totalScore: points });
      const keys = allKeys(view.body);
      for (const hidden of ["tally", "topChoices", "featuredAnswer", "featuredPrediction", "results", "userId", "userName", "totalPoints"]) {
        assert.ok(!keys.has(hidden), `${hidden} reached a phone after Reveal`);
      }
      // The standings reach every phone after Reveal: names, totals and ranks, and this phone's own line marked.
      const lines = view.body.round.standings as Array<{ rank: number; name: string; points: number; isYou: boolean }>;
      assert.deepEqual(lines.filter((line) => line.isYou).map((line) => [line.name, line.points]), [[player.name, points]]);
      assert.deepEqual(lines.map((line) => Object.keys(line).sort().join()), lines.map(() => "isYou,name,points,rank"));
    }
    assert.equal((await playerView(thaddeus, game)).body.round.predictedAnswer, null);
    assert.equal((await playerView(marigold, game)).body.round.predictedAnswer, B);
  });

  it("standings carry on through an ordinary card, and final results and the CSV agree", async () => {
    assert.equal((await drawNext(owner, game, roundId)).status, 200);
    const lighthouseRoundId = await open(owner, game, 2);
    await send(game, lighthouseRoundId, [
      [marigold, { answer: LIGHTHOUSE_TOWN }],
      [thaddeus, { answer: LIGHTHOUSE_TOWN }],
      [juniper, { answer: "Mossford" }],
      [caspian, { pass: true }],
    ]);
    assert.equal((await lockRound(owner, game, lighthouseRoundId)).status, 200);
    const revealed = await revealRound(owner, game, lighthouseRoundId);
    // An ordinary card has no prediction part.
    assert.equal(revealed.body.round.prediction, null);
    assert.deepEqual(
      revealed.body.standings.map((row: Record<string, unknown>) => [row.userName, row.totalPoints, row.rank]),
      [
        [marigold.name, 2, 1],
        [thaddeus.name, 1, 2],
        [juniper.name, 1, 2],
        [ottoline.name, 1, 2],
        [caspian.name, 0, 5],
      ],
    );
    assert.equal((await finish(owner, game)).status, 200);

    const results = await asHost(owner).get(`/api/games/${game.id}/results`);
    assert.equal(results.status, 200, JSON.stringify(results.body));
    assert.equal(results.body.totalQuestions, 2);
    assert.deepEqual(
      results.body.participants.map((row: Record<string, unknown>) => [row.userName, row.totalScore, row.rank, row.correctCount, row.totalAnswered]),
      [
        [marigold.name, 2, 1, 2, 2],
        [thaddeus.name, 1, 2, 1, 2],
        [juniper.name, 1, 2, 1, 2],
        [ottoline.name, 1, 2, 1, 2],
        [caspian.name, 0, 5, 0, 2],
      ],
    );

    const csv = await asHost(owner).get(`/api/games/${game.id}/results/export.csv`);
    assert.equal(csv.status, 200);
    const [header, ...rows] = parseCsv(csv.text);
    assert.deepEqual(header, ["Rank", "Player Name", "Total Score", "Correct", "Total Questions", "Accuracy %"]);
    assert.deepEqual(
      rows.sort((a, b) => a[1]!.localeCompare(b[1]!)),
      [
        ["5", caspian.name, "0", "0", "2", "0"],
        ["2", juniper.name, "1", "1", "2", "50"],
        ["1", marigold.name, "2", "2", "2", "100"],
        ["2", ottoline.name, "1", "1", "2", "50"],
        ["2", thaddeus.name, "1", "1", "2", "50"],
      ],
    );
  });

  it("the review after the game shows what each player was scored on, and no answer key for the card", async () => {
    const featured = await asPlayer(marigold).get(`/api/games/${game.id}/users/${marigold.userId}/answers`);
    assert.equal(featured.status, 200);
    const featuredLine = featured.body.find((row: { questionId: number }) => row.questionId === game.questionIdByCard.get(12));
    // The featured player is scored on their prediction.
    assert.deepEqual(
      [featuredLine.userAnswer, featuredLine.isCorrect, featuredLine.pointsEarned, featuredLine.correctAnswer],
      [B, true, 1, ""],
    );
    const guesser = await asPlayer(thaddeus).get(`/api/games/${game.id}/users/${thaddeus.userId}/answers`);
    const guesserLine = guesser.body.find((row: { questionId: number }) => row.questionId === game.questionIdByCard.get(12));
    assert.deepEqual(
      [guesserLine.userAnswer, guesserLine.isCorrect, guesserLine.pointsEarned, guesserLine.correctAnswer],
      [B, false, 0, ""],
    );
  });
});

// ─── Nobody guesses ──────────────────────────────────────────────────────────

describe("Card Draw prediction — nobody else guesses", () => {
  let owner: Host;
  let game: Game;
  let marigold: Player;
  let thaddeus: Player;
  let juniper: Player;
  let roundId: number;

  before(async () => {
    owner = await seedHost("silent");
    game = await seedGame({ ownerId: owner.id, cards: [predictionCard(12)] });
    marigold = await joinPlayer(game, "silent_marigold");
    thaddeus = await joinPlayer(game, "silent_thaddeus");
    juniper = await joinPlayer(game, "silent_juniper");
    assert.equal((await setFeatured(owner, game, marigold.participantId)).status, 200);
    assert.equal((await goLive(owner, game)).status, 200);
    roundId = await open(owner, game, 12);
  });

  it("the card locks and reveals, and the featured player gets no point", async () => {
    // One passes and one sends nothing at all.
    await send(game, roundId, [[marigold, { answer: C, predictedAnswer: B }], [thaddeus, { pass: true }]]);
    const locked = await lockRound(owner, game, roundId);
    assert.equal(locked.status, 200, JSON.stringify(locked.body));

    const res = await revealRound(owner, game, roundId);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.round.prediction.voided, false);
    assert.equal(res.body.round.prediction.featuredAnswer, C);
    assert.equal(res.body.round.prediction.featuredPrediction, B);
    assert.deepEqual(res.body.round.prediction.tally.map((line: { count: number }) => line.count), [0, 0, 0, 0]);
    assert.deepEqual(res.body.round.prediction.topChoices, []);
    assert.deepEqual(
      res.body.round.results.map((row: Record<string, unknown>) => [row.userName, row.submittedAnswer, row.isCorrect, row.points]),
      [
        [marigold.name, C, false, 0],
        [thaddeus.name, "", false, 0],
        [juniper.name, "", false, 0],
      ],
    );
    assert.deepEqual([...(await storedTotals(game.id)).values()], [0, 0, 0]);

    // It was played, so it counts as a card in final results.
    assert.equal((await finish(owner, game)).status, 200);
    const results = await asHost(owner).get(`/api/games/${game.id}/results`);
    assert.equal(results.body.totalQuestions, 1);
    assert.deepEqual(results.body.participants.map((row: { totalScore: number }) => row.totalScore), [0, 0, 0]);
  });
});

// ─── The featured player does not answer ─────────────────────────────────────

describe("Card Draw prediction — the featured player does not answer", () => {
  let owner: Host;
  let game: Game;
  let marigold: Player;
  let thaddeus: Player;
  let juniper: Player;
  let caspian: Player;

  before(async () => {
    owner = await seedHost("absent");
    game = await seedGame({
      ownerId: owner.id,
      cards: [LIGHTHOUSE_CARD, predictionCard(12), predictionCard(14), predictionCard(16), predictionCard(17)],
    });
    marigold = await joinPlayer(game, "absent_marigold");
    thaddeus = await joinPlayer(game, "absent_thaddeus");
    juniper = await joinPlayer(game, "absent_juniper");
    caspian = await joinPlayer(game, "absent_caspian");
    assert.equal((await setFeatured(owner, game, marigold.participantId)).status, 200);
    assert.equal((await goLive(owner, game)).status, 200);
  });

  it("the host can keep waiting: the card stays open until the answer is in", async () => {
    const roundId = await open(owner, game, 12);
    await send(game, roundId, [[thaddeus, { answer: C }], [juniper, { answer: B }]]);
    assert.equal((await hostView(owner, game)).body.round.prediction.featuredAnswered, false);

    const refused = await lockRound(owner, game, roundId);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, "featured_answer_missing");
    // Saying false is the same as not saying.
    assert.equal((await lockRound(owner, game, roundId, { voidWithoutFeaturedAnswer: false })).status, 409);
    assert.equal((await hostView(owner, game)).body.phase, "open");
    assert.equal((await storedRound(roundId)).locked_at, null);

    // The answer arrives, and the card locks and scores as usual.
    await send(game, roundId, [[marigold, { answer: C, predictedAnswer: C }]]);
    assert.equal((await hostView(owner, game)).body.round.prediction.featuredAnswered, true);
    const locked = await lockRound(owner, game, roundId);
    assert.equal(locked.status, 200, JSON.stringify(locked.body));
    const revealed = await revealRound(owner, game, roundId);
    assert.equal(revealed.body.round.prediction.voided, false);
    // C and B are level at one guess each, so predicting C is right.
    assert.deepEqual(
      revealed.body.round.results.map((row: Record<string, unknown>) => [row.userName, row.points]),
      [[marigold.name, 1], [thaddeus.name, 1], [juniper.name, 0], [caspian.name, 0]],
    );
    assert.equal((await drawNext(owner, game, roundId)).status, 200);
  });

  it("or void the card: it locks, nobody scores, and nothing is counted", async () => {
    const before = await storedTotals(game.id);
    const roundId = await open(owner, game, 14);
    await send(game, roundId, [[thaddeus, { answer: C }], [juniper, { answer: C }], [caspian, { answer: A }]]);

    assert.equal((await lockRound(owner, game, roundId)).body.code, "featured_answer_missing");
    const voided = await lockRound(owner, game, roundId, { voidWithoutFeaturedAnswer: true });
    assert.equal(voided.status, 200, JSON.stringify(voided.body));
    assert.equal(voided.body.phase, "locked");
    assert.equal(voided.body.round.results, null);
    assert.equal(voided.body.round.prediction.tally, null);

    // Too late for the featured player to answer now.
    const late = await submit(marigold, game, roundId, { answer: C, predictedAnswer: C });
    assert.equal(late.status, 409);

    const res = await revealRound(owner, game, roundId);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.round.prediction, {
      featuredUserId: marigold.userId,
      featuredName: marigold.name,
      featuredAnswered: false,
      voided: true,
      featuredAnswer: null,
      featuredPrediction: null,
      tally: null,
      topChoices: null,
    });
    assert.deepEqual(
      res.body.round.results.map((row: Record<string, unknown>) => [row.userName, row.submittedAnswer, row.isCorrect, row.points]),
      [
        [marigold.name, "", null, 0],
        [thaddeus.name, C, null, 0],
        [juniper.name, C, null, 0],
        [caspian.name, A, null, 0],
      ],
    );

    // Revealing again changes nothing.
    const again = await revealRound(owner, game, roundId);
    assert.deepEqual(again.body.round, res.body.round);
    assert.deepEqual(again.body.standings, res.body.standings);

    assert.deepEqual(await storedTotals(game.id), before);
    assert.deepEqual((await storedAwards(roundId)).map((row) => [row.points, row.is_correct]), [[0, null], [0, null], [0, null], [0, null]]);
    assert.equal((await storedAnswers(game.id, game.questionIdByCard.get(14)!)).length, 0);
    assert.ok((await storedRound(roundId)).voided_at);

    for (const player of [marigold, thaddeus]) {
      const view = await playerView(player, game);
      assert.equal(view.body.round.result.points, 0);
    }
    assert.equal((await drawNext(owner, game, roundId)).status, 200);
  });

  it("a featured player who passes has not answered either", async () => {
    const roundId = await open(owner, game, 16);
    await send(game, roundId, [[marigold, { pass: true }], [thaddeus, { answer: D }]]);
    const host = await hostView(owner, game);
    assert.equal(host.body.round.prediction.featuredAnswered, false);
    assert.equal((await lockRound(owner, game, roundId)).body.code, "featured_answer_missing");
    assert.equal((await lockRound(owner, game, roundId, { voidWithoutFeaturedAnswer: true })).status, 200);
    const res = await revealRound(owner, game, roundId);
    assert.equal(res.body.round.prediction.voided, true);
    assert.deepEqual(res.body.round.results.map((row: { points: number }) => row.points), [0, 0, 0, 0]);
    assert.equal((await drawNext(owner, game, roundId)).status, 200);
  });

  it("an ordinary card never needs the void flag, and ignores it", async () => {
    const roundId = await open(owner, game, 2);
    await send(game, roundId, [[thaddeus, { answer: LIGHTHOUSE_TOWN }]]);
    assert.equal((await lockRound(owner, game, roundId, { voidWithoutFeaturedAnswer: true })).status, 200);
    const res = await revealRound(owner, game, roundId);
    assert.equal(res.body.round.prediction, null);
    assert.deepEqual(
      res.body.round.results.map((row: Record<string, unknown>) => [row.userName, row.isCorrect, row.points]),
      [[marigold.name, false, 0], [thaddeus.name, true, 1], [juniper.name, false, 0], [caspian.name, false, 0]],
    );
    assert.equal((await drawNext(owner, game, roundId)).status, 200);
  });

  it("once the featured player has left the game, no prediction card opens until another is chosen", async () => {
    const removed = await asHost(owner).delete(`/api/games/${game.id}/participants/${marigold.userId}`);
    assert.ok(removed.status < 300, JSON.stringify(removed.body));
    const lobby = await getLobby(owner, game);
    assert.equal(lobby.body.featuredParticipantId, null);

    const refused = await openCard(owner, game, 17);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, "featured_player_required");
    assert.equal((await hostView(owner, game)).body.phase, "waiting_for_draw");

    assert.equal((await setFeatured(owner, game, thaddeus.participantId)).status, 200);
    const roundId = await open(owner, game, 17);
    assert.equal((await storedRound(roundId)).featured_user_id, thaddeus.userId);

    // The card is now about the new featured player.
    await send(game, roundId, [[thaddeus, { answer: A, predictedAnswer: A }], [juniper, { answer: A }]]);
    assert.equal((await lockRound(owner, game, roundId)).status, 200);
    const res = await revealRound(owner, game, roundId);
    assert.deepEqual(
      res.body.round.results.map((row: Record<string, unknown>) => [row.userName, row.points]),
      [[thaddeus.name, 1], [juniper.name, 1], [caspian.name, 0]],
    );
    assert.equal((await drawNext(owner, game, roundId)).status, 200);
  });

  it("final results leave the voided cards out of the count", async () => {
    const finished = await finish(owner, game);
    assert.equal(finished.status, 200, JSON.stringify(finished.body));
    const results = await asHost(owner).get(`/api/games/${game.id}/results`);
    assert.equal(results.status, 200, JSON.stringify(results.body));
    // Cards 12, 17 and the lighthouse card were scored; 14 and 16 were voided.
    assert.equal(results.body.totalQuestions, 3);
    assert.deepEqual(
      results.body.participants.map((row: Record<string, unknown>) => [row.userName, row.totalScore, row.rank]),
      [[thaddeus.name, 3, 1], [juniper.name, 1, 2], [caspian.name, 0, 3]],
    );
    const csv = await asHost(owner).get(`/api/games/${game.id}/results/export.csv`);
    const rows = parseCsv(csv.text).slice(1).sort((a, b) => a[1]!.localeCompare(b[1]!));
    assert.deepEqual(rows, [
      ["3", caspian.name, "0", "0", "3", "0"],
      ["2", juniper.name, "1", "1", "3", "33"],
      ["1", thaddeus.name, "3", "3", "3", "100"],
    ]);
  });
});
