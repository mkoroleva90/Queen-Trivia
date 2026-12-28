/**
 * Integration tests for Card Draw's dare and story cards: the player who
 * drew the card performs it at the table, nobody answers on a phone, and the
 * host says who it was and gives 1 to 5 points, or 0 for a pass.
 *
 * Run with:
 *   node --experimental-strip-types --test src/routes/cardDrawPerformance.test.ts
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
// Card Draw setup is switched on for the draft-game tests at the end.
process.env.CARD_DRAW_SETUP_ENABLED = "true";

const { default: app } = await import("../../dist/app.mjs") as {
  default: import("express").Express;
};

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be set to run cardDrawPerformance.test.ts");
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

// ── Fixtures ─────────────────────────────────────────────────────────────────

const RUN = `${process.pid}_${Date.now()}`;
/** A room code unique to this run: letters and digits only. */
const roomCode = (tag: string) => `CF${tag}${String(Date.now()).slice(-6)}${String(process.pid % 1000).padStart(3, "0")}`.slice(0, 12);

const LIGHTHOUSE_TOWN = "Quillhaven";
/** What is recorded as the answer of the player who performed a card. */
const PERFORMED = "Performed";

type Host = { id: number; token: string };
type Player = { userId: number; name: string; cookie: string[] };
type Game = { id: number; code: string; questionIdByCard: Map<number, number> };
type Card = { number: number; type: string; text: string; correct: string; options: object | null };

const LIGHTHOUSE_CARD: Card = {
  number: 2,
  type: "multiple_choice",
  text: "Which fictional town has the tallest lighthouse?",
  correct: LIGHTHOUSE_TOWN,
  options: { choices: ["Mossford", LIGHTHOUSE_TOWN, "Brindlewick", "Tarn Hollow"] },
};
const DARE_CARD: Card = {
  number: 9,
  type: "dare",
  text: "Hop on one foot while naming three fictional towns.",
  correct: "",
  options: null,
};
const STORY_CARD: Card = {
  number: 12,
  type: "story",
  text: "Tell the story of your most disastrous fictional picnic.",
  correct: "",
  options: null,
};
/** A second dare that stays in the deck and is never drawn. */
const UNDRAWN_CARD: Card = {
  number: 16,
  type: "dare",
  text: "Mime opening the world's stickiest jam jar.",
  correct: "",
  options: null,
};
const FOUR_CARDS = [LIGHTHOUSE_CARD, DARE_CARD, STORY_CARD, UNDRAWN_CARD];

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
    [`__test__card_perform_${label}_${RUN}@example.test`],
  );
  return { id: rows[0]!.id, token: adminToken(rows[0]!.id) };
}

const gameIds: number[] = [];

async function seedGame(options: {
  code: string;
  ownerId: number;
  playMode?: "card_draw" | "self_paced";
  status?: "active" | "waiting";
  cards?: Card[];
}): Promise<Game> {
  const playMode = options.playMode ?? "card_draw";
  const status = options.status ?? "active";
  const cards = options.cards ?? FOUR_CARDS;
  const gameRes = await pool.query<{ id: number }>(
    `INSERT INTO games (topic, difficulty, question_count, status, access_code, created_by_admin, owner_admin_id, play_mode)
     VALUES ('Fictional card night', 'easy', $1, $2, $3, TRUE, $4, $5)
     RETURNING id`,
    [cards.length, status, options.code, options.ownerId, playMode],
  );
  const gameId = gameRes.rows[0]!.id;
  gameIds.push(gameId);

  const questionIdByCard = new Map<number, number>();
  for (const [index, card] of cards.entries()) {
    const questionRes = await pool.query<{ id: number }>(
      `INSERT INTO questions (game_id, question_text, question_type, correct_answer, options, points, order_index)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
       RETURNING id`,
      [
        gameId, card.text, card.type, card.correct, card.options ? JSON.stringify(card.options) : null,
        // A dare or a story can earn up to five points; any other card, one.
        card.type === "dare" || card.type === "story" ? 5 : 1,
        index,
      ],
    );
    questionIdByCard.set(card.number, questionRes.rows[0]!.id);
    if (playMode === "card_draw" && status === "active") {
      await pool.query(
        "INSERT INTO card_draw_cards (game_id, card_number, question_id) VALUES ($1, $2, $3)",
        [gameId, card.number, questionRes.rows[0]!.id],
      );
    }
  }
  if (playMode === "card_draw" && status === "active") {
    await pool.query("INSERT INTO card_draw_games (game_id, deck_frozen_at) VALUES ($1, now())", [gameId]);
  }
  return { id: gameId, code: options.code, questionIdByCard };
}

/** Join the way a real player does: room code, then join. */
async function joinPlayer(game: Game, label: string): Promise<Player> {
  const name = `__test__cdf_${label}`;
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
  put: (path: string, body: object) =>
    request(app).put(path).set("Authorization", `Bearer ${host.token}`).send(body),
  patch: (path: string, body: object) =>
    request(app).patch(path).set("Authorization", `Bearer ${host.token}`).send(body),
});

// A phone marks every request as a player's, as both apps do.
const asPlayer = (player: Player) => ({
  get: (path: string) => request(app).get(path).set("Cookie", player.cookie).set("X-Trivia-Role", "player"),
  post: (path: string, body: object = {}) =>
    request(app).post(path).set("Cookie", player.cookie).set("X-Trivia-Role", "player").send(body),
});

const round = (game: Game, roundId: number) => `/api/games/${game.id}/card-draw/rounds/${roundId}`;
const openCard = (host: Host, game: Game, cardNumber: number) =>
  asHost(host).post(`/api/games/${game.id}/card-draw/rounds`, { cardNumber });
const lockRound = (host: Host, game: Game, roundId: number) => asHost(host).post(`${round(game, roundId)}/lock`);
const revealRound = (host: Host, game: Game, roundId: number) => asHost(host).post(`${round(game, roundId)}/reveal`);
const drawNext = (host: Host, game: Game, roundId: number) => asHost(host).post(`${round(game, roundId)}/draw-next`);
const award = (host: Host, game: Game, roundId: number, body: object) =>
  asHost(host).post(`${round(game, roundId)}/award`, body);
const submit = (player: Player, game: Game, roundId: number, body: object) =>
  asPlayer(player).post(`${round(game, roundId)}/submissions`, body);
const hostView = (host: Host, game: Game) => asHost(host).get(`/api/games/${game.id}/card-draw/host`);
const playerView = (player: Player, game: Game) => asPlayer(player).get(`/api/games/${game.id}/card-draw/player`);

async function storedState(gameId: number) {
  const { rows } = await pool.query<{ phase: string; revision: number; active_round_id: number | null }>(
    "SELECT phase, revision, active_round_id FROM card_draw_games WHERE game_id = $1",
    [gameId],
  );
  return rows[0]!;
}

async function storedAwards(roundId: number) {
  const { rows } = await pool.query<{ user_id: number; points: number; is_correct: boolean | null }>(
    "SELECT user_id, points, is_correct FROM card_draw_awards WHERE round_id = $1 ORDER BY user_id",
    [roundId],
  );
  return rows;
}

async function storedAnswers(gameId: number, questionId: number) {
  const { rows } = await pool.query<{ user_id: number; user_answer: string; is_correct: boolean; points_earned: number }>(
    "SELECT user_id, user_answer, is_correct, points_earned FROM answers WHERE game_id = $1 AND question_id = $2 ORDER BY user_id",
    [gameId, questionId],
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

async function storedPerformer(roundId: number): Promise<number | null> {
  const { rows } = await pool.query<{ performer_user_id: number | null }>(
    "SELECT performer_user_id FROM card_draw_rounds WHERE id = $1",
    [roundId],
  );
  return rows[0]!.performer_user_id;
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
  await pool.query("DELETE FROM users WHERE name LIKE $1", ["__test__cdf_%"]);
  await pool.query("DELETE FROM admin_accounts WHERE email LIKE $1", [`__test__card_perform_%_${RUN}@example.test`]);
  await pool.end();
});

// ─── One game, start to finish ───────────────────────────────────────────────

describe("Card Draw — dare and story cards for a table of five", () => {
  let owner: Host;
  let otherHost: Host;
  let game: Game;
  let elsewhere: Game;
  let stranger: Player;
  let marigold: Player;
  let thaddeus: Player;
  let juniper: Player;
  let caspian: Player;
  let ottoline: Player;
  let dareRoundId: number;
  let storyRoundId: number;
  let lighthouseRoundId: number;
  let dareBoard: Record<string, unknown>;

  /** A line of the board on a dare or story card: nobody sent anything. */
  const line = (player: Player, points: number, performer: boolean) => ({
    userId: player.userId,
    userName: player.name,
    submittedAnswer: "",
    predictedAnswer: null,
    // Only the player who performed was right or wrong.
    isCorrect: performer ? points > 0 : null,
    points,
  });
  const standing = (player: Player, totalPoints: number, rank: number) => ({
    userId: player.userId,
    userName: player.name,
    totalPoints,
    rank,
  });

  before(async () => {
    owner = await seedHost("owner");
    otherHost = await seedHost("other");
    game = await seedGame({ code: roomCode("A"), ownerId: owner.id });
    marigold = await joinPlayer(game, "marigold");
    thaddeus = await joinPlayer(game, "thaddeus");
    juniper = await joinPlayer(game, "juniper");
    caspian = await joinPlayer(game, "caspian");
    ottoline = await joinPlayer(game, "ottoline");
    // Somebody who is playing a different game.
    elsewhere = await seedGame({ code: roomCode("B"), ownerId: otherHost.id });
    stranger = await joinPlayer(elsewhere, "stranger");
  });

  it("opens a dare for everyone with nothing to answer and nobody chosen yet", async () => {
    const opened = await openCard(owner, game, 9);
    assert.equal(opened.status, 201, JSON.stringify(opened.body));
    dareRoundId = opened.body.round.roundId;
    assert.equal(opened.body.phase, "open");
    assert.equal(opened.body.round.question.questionType, "dare");
    assert.equal(opened.body.round.question.questionText, DARE_CARD.text);
    assert.equal(opened.body.round.question.options, null);
    assert.deepEqual(opened.body.round.performance, { performerUserId: null, performerName: null, points: null });
    assert.deepEqual(opened.body.round.submissions, []);
    assert.equal(opened.body.round.results, null);

    for (const player of [marigold, thaddeus, juniper, caspian, ottoline]) {
      const phone = await playerView(player, game);
      assert.equal(phone.status, 200, JSON.stringify(phone.body));
      assert.equal(phone.body.phase, "open");
      assert.equal(phone.body.round.cardNumber, 9);
      assert.equal(phone.body.round.question.questionText, DARE_CARD.text);
      assert.deepEqual(phone.body.round.performance, { performerName: null, isPerformer: false, points: null });
      assert.equal(phone.body.round.result, null);
    }
  });

  it("takes no answer and no pass from any phone", async () => {
    for (const body of [{ answer: PERFORMED }, { answer: "I did it" }, { pass: true }]) {
      const res = await submit(thaddeus, game, dareRoundId, body);
      assert.equal(res.status, 409, JSON.stringify(res.body));
      assert.equal(res.body.code, "no_answers_on_card");
    }
    const { rows } = await pool.query("SELECT 1 FROM card_draw_submissions WHERE round_id = $1", [dareRoundId]);
    assert.equal(rows.length, 0);
    assert.deepEqual((await hostView(owner, game)).body.round.submissions, []);
  });

  it("is never locked or revealed: it waits for the host's award", async () => {
    const locked = await lockRound(owner, game, dareRoundId);
    assert.equal(locked.status, 409, JSON.stringify(locked.body));
    assert.equal(locked.body.code, "award_required");
    const revealed = await revealRound(owner, game, dareRoundId);
    assert.equal(revealed.status, 409, JSON.stringify(revealed.body));
    assert.equal(revealed.body.code, "award_required");
    // And it cannot be put away unscored.
    assert.ok((await drawNext(owner, game, dareRoundId)).status >= 400);
    assert.equal((await storedState(game.id)).phase, "open");
    assert.deepEqual(await storedAwards(dareRoundId), []);
  });

  it("refuses an award that is not a whole number from 0 to 5 to one player in this game", async () => {
    const revision = (await storedState(game.id)).revision;
    for (const body of [
      {},
      { userId: thaddeus.userId },
      { points: 1 },
      { userId: thaddeus.userId, points: 6 },
      { userId: thaddeus.userId, points: 50 },
      { userId: thaddeus.userId, points: 2.5 },
      { userId: thaddeus.userId, points: null },
      { userId: thaddeus.userId, points: -1 },
      { userId: thaddeus.userId, points: "1" },
      { userId: thaddeus.userId, points: 1, bonus: 1 },
      { userIds: [thaddeus.userId, juniper.userId], points: 1 },
    ]) {
      const res = await award(owner, game, dareRoundId, body);
      assert.equal(res.status, 400, JSON.stringify(body));
    }
    // A player of another game, and an id nobody has.
    for (const userId of [stranger.userId, 2_000_000_000]) {
      const res = await award(owner, game, dareRoundId, { userId, points: 1 });
      assert.equal(res.status, 404, JSON.stringify(res.body));
      assert.equal(res.body.code, "performer_not_found");
    }
    // A round that is not the one in play.
    const stale = await award(owner, game, dareRoundId + 100_000, { userId: thaddeus.userId, points: 1 });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.code, "round_not_current");

    assert.deepEqual(await storedState(game.id), { phase: "open", revision, active_round_id: dareRoundId });
    assert.deepEqual(await storedAwards(dareRoundId), []);
    assert.equal(await storedPerformer(dareRoundId), null);
  });

  it("is awarded by this game's host only: not a player, another host or a visitor", async () => {
    const body = { userId: thaddeus.userId, points: 5 };
    const fromPlayer = await asPlayer(thaddeus).post(`${round(game, dareRoundId)}/award`, body);
    assert.ok([401, 403].includes(fromPlayer.status), `${fromPlayer.status}`);
    const fromOtherHost = await award(otherHost, game, dareRoundId, body);
    assert.ok([403, 404].includes(fromOtherHost.status), `${fromOtherHost.status}`);
    const fromNobody = await request(app).post(`${round(game, dareRoundId)}/award`).send(body);
    assert.ok([401, 403].includes(fromNobody.status), `${fromNobody.status}`);
    assert.deepEqual(await storedAwards(dareRoundId), []);
    assert.equal((await storedTotals(game.id)).get(thaddeus.userId), 0);
  });

  it("gives the player who drew the dare the 4 points the host chose, and shows the board at once", async () => {
    const res = await award(owner, game, dareRoundId, { userId: thaddeus.userId, points: 4 });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    dareBoard = res.body;
    assert.equal(res.body.phase, "revealed");
    assert.deepEqual(res.body.round.performance, { performerUserId: thaddeus.userId, performerName: thaddeus.name, points: 4 });
    assert.deepEqual(res.body.round.results, [
      line(marigold, 0, false),
      line(thaddeus, 4, true),
      line(juniper, 0, false),
      line(caspian, 0, false),
      line(ottoline, 0, false),
    ]);
    assert.deepEqual(res.body.standings, [
      standing(thaddeus, 4, 1),
      standing(marigold, 0, 2),
      standing(juniper, 0, 2),
      standing(caspian, 0, 2),
      standing(ottoline, 0, 2),
    ]);

    // One award line for every player, and the points given once.
    assert.deepEqual(
      (await storedAwards(dareRoundId)).map((row) => [row.user_id, row.points, row.is_correct]).sort(),
      [
        [marigold.userId, 0, null],
        [thaddeus.userId, 4, true],
        [juniper.userId, 0, null],
        [caspian.userId, 0, null],
        [ottoline.userId, 0, null],
      ].sort(),
    );
    assert.equal(await storedPerformer(dareRoundId), thaddeus.userId);
    const totals = await storedTotals(game.id);
    assert.equal(totals.get(thaddeus.userId), 4);
    for (const player of [marigold, juniper, caspian, ottoline]) assert.equal(totals.get(player.userId), 0);
    // Only the player who performed has an outcome on this card.
    assert.deepEqual(await storedAnswers(game.id, game.questionIdByCard.get(9)!), [
      { user_id: thaddeus.userId, user_answer: PERFORMED, is_correct: true, points_earned: 4 },
    ]);
  });

  it("scores once however many times the award is tapped, and never changes it afterwards", async () => {
    const again = await award(owner, game, dareRoundId, { userId: thaddeus.userId, points: 4 });
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.deepEqual(again.body, dareBoard);
    // A different player, a higher score or a pass: the first award stands.
    const other = await award(owner, game, dareRoundId, { userId: juniper.userId, points: 5 });
    assert.deepEqual(other.body, dareBoard);
    const more = await award(owner, game, dareRoundId, { userId: thaddeus.userId, points: 5 });
    assert.deepEqual(more.body, dareBoard);
    const none = await award(owner, game, dareRoundId, { userId: thaddeus.userId, points: 0 });
    assert.deepEqual(none.body, dareBoard);
    const together = await Promise.all([1, 2, 3].map(() => award(owner, game, dareRoundId, { userId: marigold.userId, points: 5 })));
    for (const res of together) assert.deepEqual(res.body, dareBoard);

    assert.equal((await storedAwards(dareRoundId)).length, 5);
    assert.equal((await storedAnswers(game.id, game.questionIdByCard.get(9)!)).length, 1);
    const totals = await storedTotals(game.id);
    assert.equal(totals.get(thaddeus.userId), 4);
    assert.equal(totals.get(juniper.userId), 0);
    assert.equal(totals.get(marigold.userId), 0);
    assert.equal(await storedPerformer(dareRoundId), thaddeus.userId);
    assert.equal((await storedState(game.id)).revision, dareBoard.revision);
  });

  it("shows every phone who drew the card and the points they were given", async () => {
    const forThaddeus = (await playerView(thaddeus, game)).body;
    assert.equal(forThaddeus.phase, "revealed");
    assert.deepEqual(forThaddeus.round.performance, { performerName: thaddeus.name, isPerformer: true, points: 4 });
    assert.deepEqual(forThaddeus.round.result, { points: 4, totalScore: 4 });
    // Nothing was sent from the phone, so there is no answer to show.
    assert.equal(forThaddeus.round.submittedAnswer, "");

    const forJuniper = (await playerView(juniper, game)).body;
    // Someone watching sees the award, and scored nothing themselves.
    assert.deepEqual(forJuniper.round.performance, { performerName: thaddeus.name, isPerformer: false, points: 4 });
    assert.deepEqual(forJuniper.round.result, { points: 0, totalScore: 0 });
    // Nothing else about another player — their id, total or rank — reaches a phone.
    const keys = allKeys(forJuniper);
    for (const hidden of ["performerUserId", "userId", "userName", "results", "totalPoints", "isCorrect", "correctAnswer"]) {
      assert.equal(keys.has(hidden), false, `"${hidden}" was sent to a phone`);
    }
    // Once the card is awarded every phone has the standings: names, totals and ranks.
    const lines = forJuniper.round.standings as Array<{ rank: number; name: string; points: number; isYou: boolean }>;
    assert.deepEqual(lines[0], { rank: 1, name: thaddeus.name, points: 4, isYou: false });
    assert.deepEqual(lines.filter((line) => line.isYou).map((line) => [line.name, line.points]), [[juniper.name, 0]]);
  });

  it("puts the dare away and will not open it again", async () => {
    const next = await drawNext(owner, game, dareRoundId);
    assert.equal(next.status, 200, JSON.stringify(next.body));
    assert.equal(next.body.phase, "waiting_for_draw");
    assert.equal(next.body.round, null);
    assert.deepEqual(
      next.body.cards.map((card: { cardNumber: number; played: boolean }) => [card.cardNumber, card.played]),
      [[2, false], [9, true], [12, false], [16, false]],
    );
    assert.equal((await openCard(owner, game, 9)).body.code, "card_already_played");
    // An award that arrives now is for no card in play.
    const late = await award(owner, game, dareRoundId, { userId: juniper.userId, points: 5 });
    assert.equal(late.status, 409);
    assert.equal(late.body.code, "round_not_current");
    assert.equal((await storedTotals(game.id)).get(juniper.userId), 0);
  });

  it("gives a story 0 points when the host taps Pass: nobody's total moves", async () => {
    const opened = await openCard(owner, game, 12);
    assert.equal(opened.status, 201, JSON.stringify(opened.body));
    storyRoundId = opened.body.round.roundId;
    assert.equal(opened.body.round.question.questionType, "story");
    assert.deepEqual(opened.body.round.performance, { performerUserId: null, performerName: null, points: null });

    const res = await award(owner, game, storyRoundId, { userId: juniper.userId, points: 0 });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.phase, "revealed");
    // A pass is an award of 0: it is shown, not left blank.
    assert.deepEqual(res.body.round.performance, { performerUserId: juniper.userId, performerName: juniper.name, points: 0 });
    assert.deepEqual(res.body.round.results, [
      line(marigold, 0, false),
      line(thaddeus, 0, false),
      line(juniper, 0, true),
      line(caspian, 0, false),
      line(ottoline, 0, false),
    ]);
    assert.deepEqual(res.body.standings[0], standing(thaddeus, 4, 1));
    assert.deepEqual(await storedAnswers(game.id, game.questionIdByCard.get(12)!), [
      { user_id: juniper.userId, user_answer: PERFORMED, is_correct: false, points_earned: 0 },
    ]);
    const totals = await storedTotals(game.id);
    assert.equal(totals.get(juniper.userId), 0);
    assert.equal(totals.get(thaddeus.userId), 4);

    const forJuniper = (await playerView(juniper, game)).body;
    assert.deepEqual(forJuniper.round.performance, { performerName: juniper.name, isPerformer: true, points: 0 });
    assert.deepEqual(forJuniper.round.result, { points: 0, totalScore: 0 });
    assert.equal((await drawNext(owner, game, storyRoundId)).status, 200);
  });

  it("will not award a trivia card: that is locked and revealed as before", async () => {
    const opened = await openCard(owner, game, 2);
    assert.equal(opened.status, 201, JSON.stringify(opened.body));
    lighthouseRoundId = opened.body.round.roundId;
    assert.equal(opened.body.round.performance, null);
    assert.equal((await playerView(marigold, game)).body.round.performance, null);

    const refused = await award(owner, game, lighthouseRoundId, { userId: marigold.userId, points: 1 });
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.equal(refused.body.code, "not_a_performance_card");
    assert.equal((await storedTotals(game.id)).get(marigold.userId), 0);

    assert.equal((await submit(marigold, game, lighthouseRoundId, { answer: LIGHTHOUSE_TOWN })).status, 201);
    assert.equal((await submit(thaddeus, game, lighthouseRoundId, { answer: "Mossford" })).status, 201);
    assert.equal((await lockRound(owner, game, lighthouseRoundId)).status, 200);
    // Still not after the lock.
    assert.equal((await award(owner, game, lighthouseRoundId, { userId: marigold.userId, points: 1 })).body.code, "not_a_performance_card");
    const revealed = await revealRound(owner, game, lighthouseRoundId);
    assert.equal(revealed.status, 200, JSON.stringify(revealed.body));
    assert.equal(revealed.body.round.performance, null);
    // A trivia card is still worth 1 point and no more.
    assert.deepEqual(revealed.body.standings.slice(0, 2), [standing(thaddeus, 4, 1), standing(marigold, 1, 2)]);
    assert.equal((await drawNext(owner, game, lighthouseRoundId)).status, 200);
  });

  it("finishes with a dare never drawn, and counts the three cards played", async () => {
    const asked = await asHost(owner).post(`/api/games/${game.id}/card-draw/finish`, {});
    assert.equal(asked.status, 409, JSON.stringify(asked.body));
    const finished = await asHost(owner).post(`/api/games/${game.id}/card-draw/finish`, { confirmEarlyFinish: true });
    assert.equal(finished.status, 200, JSON.stringify(finished.body));

    for (const res of [
      await asHost(owner).get(`/api/games/${game.id}/results`),
      await asPlayer(caspian).get(`/api/games/${game.id}/results`),
    ]) {
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.totalQuestions, 3);
      // The last figure is what each player's correct count is out of: the
      // trivia card for everyone, plus the dare or story that was their own.
      assert.deepEqual(
        res.body.participants
          .map((row: Record<string, unknown>) => [row.userName, row.totalScore, row.rank, row.correctCount, row.totalQuestions])
          .sort(),
        [
          [marigold.name, 1, 2, 1, 1],
          [thaddeus.name, 4, 1, 1, 2],
          [juniper.name, 0, 3, 0, 2],
          [caspian.name, 0, 3, 0, 1],
          [ottoline.name, 0, 3, 0, 1],
        ].sort(),
      );
    }
  });

  it("the CSV carries the same totals, and every award adds up to them", async () => {
    const res = await asHost(owner).get(`/api/games/${game.id}/results/export.csv`);
    assert.equal(res.status, 200);
    const [header, ...rows] = parseCsv(res.text);
    assert.deepEqual(header, ["Rank", "Player Name", "Total Score", "Correct", "Total Questions", "Accuracy %"]);
    const byName = new Map(rows.map((row) => [row[1]!, row]));
    // A dare or story card counts only for the player who drew it, so a
    // player who got everything they could is on 100%.
    assert.deepEqual(byName.get(thaddeus.name), ["1", thaddeus.name, "4", "1", "2", "50"]);
    assert.deepEqual(byName.get(marigold.name), ["2", marigold.name, "1", "1", "1", "100"]);
    assert.deepEqual(byName.get(juniper.name), ["3", juniper.name, "0", "0", "2", "0"]);
    assert.deepEqual(byName.get(caspian.name), ["3", caspian.name, "0", "0", "1", "0"]);

    const awarded = await pool.query<{ user_id: number; total: number }>(
      "SELECT user_id, sum(points)::int AS total FROM card_draw_awards WHERE game_id = $1 GROUP BY user_id",
      [game.id],
    );
    const totals = await storedTotals(game.id);
    assert.equal(awarded.rows.length, 5);
    for (const row of awarded.rows) assert.equal(row.total, totals.get(row.user_id));
  });

  it("final results show the player who drew a card its outcome, and nobody else one", async () => {
    const forThaddeus = await asPlayer(thaddeus).get(`/api/games/${game.id}/users/${thaddeus.userId}/answers`);
    assert.equal(forThaddeus.status, 200);
    assert.deepEqual(
      forThaddeus.body
        .map((row: Record<string, unknown>) => [row.questionId, row.userAnswer, row.isCorrect, row.pointsEarned])
        .sort(),
      [
        [game.questionIdByCard.get(9), PERFORMED, true, 4],
        [game.questionIdByCard.get(2), "Mossford", false, 0],
      ].sort(),
    );
    const forJuniper = await asPlayer(juniper).get(`/api/games/${game.id}/users/${juniper.userId}/answers`);
    const story = forJuniper.body.find((row: { questionId: number }) => row.questionId === game.questionIdByCard.get(12));
    assert.deepEqual([story.userAnswer, story.isCorrect, story.pointsEarned], [PERFORMED, false, 0]);
    // Juniper did not draw the dare, so has nothing recorded on it.
    assert.equal(forJuniper.body.some((row: { questionId: number }) => row.questionId === game.questionIdByCard.get(9)), false);
  });
});

// ─── A whole 15-card deck: the most anyone can earn ──────────────────────────

describe("Card Draw — a 15-card deck of five trivia, five predict, two dare and three story", () => {
  const CHOICES = ["Amber Cove", "Birch Hollow", "Cinder Ridge"];
  const RIGHT = CHOICES[1]!;
  // Fifteen cards that keep their printed numbers: 03, 08 and 14 are not in the deck.
  const TRIVIA_NUMBERS = [1, 5, 9, 12, 16];
  const PREDICT_NUMBERS = [2, 6, 10, 13, 17];
  const DARE_NUMBERS = [4, 11];
  const STORY_NUMBERS = [7, 15, 18];
  const PERFORMED_NUMBERS = [...DARE_NUMBERS, ...STORY_NUMBERS];
  const FIFTEEN: Card[] = [
    ...TRIVIA_NUMBERS.map((number): Card => ({
      number, type: "multiple_choice", text: `Which fictional harbour has lantern ${number}?`, correct: RIGHT, options: { choices: CHOICES },
    })),
    ...PREDICT_NUMBERS.map((number): Card => ({
      number, type: "prediction", text: `Which fictional picnic spot is best for kite ${number}?`, correct: "", options: { choices: CHOICES },
    })),
    ...DARE_NUMBERS.map((number): Card => ({
      number, type: "dare", text: `Balance fictional teacup ${number} on your head.`, correct: "", options: null,
    })),
    ...STORY_NUMBERS.map((number): Card => ({
      number, type: "story", text: `Tell the story of fictional parade ${number}.`, correct: "", options: null,
    })),
  ].sort((a, b) => a.number - b.number);
  // Drawn out of order, as cards are pulled from a pile.
  const DRAW_ORDER = [13, 4, 1, 18, 9, 6, 15, 16, 2, 11, 12, 17, 7, 5, 10];

  let owner: Host;
  let game: Game;
  let players: Player[];
  let featured: Player;
  /** What each player has been given so far, card by card. */
  const earned = new Map<number, number[]>();

  before(async () => {
    owner = await seedHost("fifteen");
    game = await seedGame({ code: roomCode("F"), ownerId: owner.id, cards: FIFTEEN });
    players = [];
    for (const label of ["fa", "fb", "fc", "fd", "fe"]) players.push(await joinPlayer(game, label));
    featured = players[0]!;
    for (const player of players) earned.set(player.userId, []);
    // Prediction cards are about the featured player.
    await pool.query(
      `UPDATE card_draw_games SET featured_participant_id =
         (SELECT id FROM game_participants WHERE game_id = $1 AND user_id = $2)
       WHERE game_id = $1`,
      [game.id, featured.userId],
    );
  });

  it("holds 15 cards with the numbers printed on them, skipping 03, 08 and 14", async () => {
    assert.equal(new Set(DRAW_ORDER).size, 15);
    const view = await hostView(owner, game);
    assert.equal(view.status, 200, JSON.stringify(view.body));
    assert.deepEqual(
      view.body.cards.map((card: { cardNumber: number }) => card.cardNumber),
      [1, 2, 4, 5, 6, 7, 9, 10, 11, 12, 13, 15, 16, 17, 18],
    );
    // A number that is not in the deck cannot be opened.
    for (const number of [3, 8, 14]) {
      const res = await openCard(owner, game, number);
      assert.ok(res.status >= 400, `card ${number}: ${res.status}`);
    }
    assert.equal((await storedState(game.id)).phase, "waiting_for_draw");
  });

  it("gives every player at most 1 point on a trivia or predict card and up to 5 on the one card they drew", async () => {
    // Each of the five dare and story cards is drawn by a different player.
    const drawer = new Map(PERFORMED_NUMBERS.map((number, index) => [number, players[index]!]));
    let expectedRevision = (await storedState(game.id)).revision;

    for (const number of DRAW_ORDER) {
      const opened = await openCard(owner, game, number);
      assert.equal(opened.status, 201, `card ${number}: ${JSON.stringify(opened.body)}`);
      const roundId = opened.body.round.roundId as number;
      let board: { round: { results: Array<{ userId: number; points: number }> }; standings: Array<{ userId: number; totalPoints: number }> };

      if (drawer.has(number)) {
        const performer = drawer.get(number)!;
        // More than five is never accepted, whoever it is for.
        assert.equal((await award(owner, game, roundId, { userId: performer.userId, points: 6 })).status, 400);
        const res = await award(owner, game, roundId, { userId: performer.userId, points: 5 });
        assert.equal(res.status, 200, `card ${number}: ${JSON.stringify(res.body)}`);
        assert.deepEqual(res.body.round.performance, {
          performerUserId: performer.userId, performerName: performer.name, points: 5,
        });
        // A second award, to the same player or another, adds nothing.
        const repeat = await award(owner, game, roundId, { userId: performer.userId, points: 5 });
        assert.deepEqual(repeat.body, res.body);
        const elsewhere = players.find((player) => player.userId !== performer.userId)!;
        assert.deepEqual((await award(owner, game, roundId, { userId: elsewhere.userId, points: 5 })).body, res.body);
        board = res.body;
        // Every phone is shown the award as soon as it is saved.
        for (const player of players) {
          const phone = (await playerView(player, game)).body;
          assert.deepEqual(phone.round.performance, {
            performerName: performer.name, isPerformer: player.userId === performer.userId, points: 5,
          });
        }
      } else {
        const predict = PREDICT_NUMBERS.includes(number);
        for (const player of players) {
          const body = predict && player.userId === featured.userId
            // The featured player's own choice, and what most of the others will guess.
            ? { answer: RIGHT, predictedAnswer: RIGHT }
            : { answer: RIGHT };
          const sent = await submit(player, game, roundId, body);
          assert.equal(sent.status, 201, `card ${number}: ${JSON.stringify(sent.body)}`);
        }
        assert.equal((await lockRound(owner, game, roundId)).status, 200);
        const res = await revealRound(owner, game, roundId);
        assert.equal(res.status, 200, `card ${number}: ${JSON.stringify(res.body)}`);
        // Revealing twice scores nothing more.
        assert.deepEqual((await revealRound(owner, game, roundId)).body, res.body);
        board = res.body;
      }

      // The board's points for this card, and the running totals on the leaderboard.
      for (const row of board.round.results) {
        const cap = drawer.has(number) ? 5 : 1;
        assert.ok(row.points >= 0 && row.points <= cap, `card ${number}: ${row.points} points`);
        earned.get(row.userId)!.push(row.points);
      }
      for (const standing of board.standings) {
        assert.equal(
          standing.totalPoints,
          earned.get(standing.userId)!.reduce((sum, points) => sum + points, 0),
          `card ${number}: the leaderboard is behind the awards`,
        );
      }
      assert.equal((await drawNext(owner, game, roundId)).status, 200);
      expectedRevision = (await storedState(game.id)).revision;
    }
    assert.ok(expectedRevision > 0);
  });

  it("leaves every player on exactly 15 points: 5 trivia, 5 predict and one card of their own", async () => {
    const totals = await storedTotals(game.id);
    for (const player of players) {
      assert.deepEqual(
        [...earned.get(player.userId)!].sort((a, b) => b - a),
        [5, ...Array.from({ length: 10 }, () => 1), 0, 0, 0, 0],
        player.name,
      );
      assert.equal(totals.get(player.userId), 15, player.name);
    }

    // Stored awards: none above the card's limit, and each player's sum is their total.
    const perCard = await pool.query<{ question_type: string; top: number }>(
      `SELECT q.question_type, max(a.points)::int AS top
         FROM card_draw_awards a
         JOIN card_draw_rounds r ON r.id = a.round_id
         JOIN card_draw_cards c ON c.id = r.card_id
         JOIN questions q ON q.id = c.question_id
        WHERE a.game_id = $1 GROUP BY q.question_type`,
      [game.id],
    );
    assert.deepEqual(
      Object.fromEntries(perCard.rows.map((row) => [row.question_type, row.top])),
      { multiple_choice: 1, prediction: 1, dare: 5, story: 5 },
    );
    const sums = await pool.query<{ user_id: number; total: number; lines: number }>(
      "SELECT user_id, sum(points)::int AS total, count(*)::int AS lines FROM card_draw_awards WHERE game_id = $1 GROUP BY user_id",
      [game.id],
    );
    assert.equal(sums.rows.length, 5);
    // One award line per player per card, never two.
    for (const row of sums.rows) assert.deepEqual([row.total, row.lines], [15, 15]);
  });

  it("final results and the CSV show the same 15 points for everyone", async () => {
    const finished = await asHost(owner).post(`/api/games/${game.id}/card-draw/finish`, {});
    assert.equal(finished.status, 200, JSON.stringify(finished.body));
    const results = await asHost(owner).get(`/api/games/${game.id}/results`);
    assert.equal(results.status, 200, JSON.stringify(results.body));
    assert.equal(results.body.totalQuestions, 15);
    assert.deepEqual(
      results.body.participants.map((row: { totalScore: number; rank: number }) => [row.totalScore, row.rank]),
      Array.from({ length: 5 }, () => [15, 1]),
    );
    // Each player got all eleven cards they could score on: ten for everyone
    // and the one they drew. The four cards other players drew are not theirs.
    assert.deepEqual(
      results.body.participants.map((row: { correctCount: number; totalQuestions: number }) => [row.correctCount, row.totalQuestions]),
      Array.from({ length: 5 }, () => [11, 11]),
    );
    const csv = await asHost(owner).get(`/api/games/${game.id}/results/export.csv`);
    const [, ...rows] = parseCsv(csv.text);
    assert.equal(rows.length, 5);
    for (const row of rows) assert.deepEqual([row[0], row[2]], ["1", "15"]);
    for (const row of rows) assert.deepEqual(row.slice(3), ["11", "11", "100"]);

    // The player's own review carries the five points of the card they drew.
    const mine = await asPlayer(players[0]!).get(`/api/games/${game.id}/users/${players[0]!.userId}/answers`);
    assert.equal(mine.status, 200);
    const performed = mine.body.filter((row: { userAnswer: string }) => row.userAnswer === PERFORMED);
    assert.deepEqual(performed.map((row: { pointsEarned: number; isCorrect: boolean }) => [row.pointsEarned, row.isCorrect]), [[5, true]]);
    assert.equal(mine.body.reduce((sum: number, row: { pointsEarned: number }) => sum + row.pointsEarned, 0), 15);
  });
});

// ─── Where dare and story questions may live ─────────────────────────────────

describe("Dare and story questions belong to Card Draw only", () => {
  let owner: Host;
  let regular: Game;
  let cardGame: Game;

  before(async () => {
    owner = await seedHost("editor");
    regular = await seedGame({ code: roomCode("C"), ownerId: owner.id, playMode: "self_paced", status: "waiting", cards: [LIGHTHOUSE_CARD] });
    cardGame = await seedGame({ code: roomCode("D"), ownerId: owner.id, status: "waiting", cards: [LIGHTHOUSE_CARD] });
  });

  // Whatever points are sent, a dare or a story is stored as worth up to five.
  const dare = { questionText: "Row an invisible boat across the room.", questionType: "dare", correctAnswer: "", options: null, points: 1, orderIndex: 5 };

  it("a regular quiz refuses them, and keeps every type it had", async () => {
    for (const questionType of ["dare", "story"]) {
      const res = await asHost(owner).post(`/api/games/${regular.id}/questions`, { ...dare, questionType });
      assert.equal(res.status, 400, `${questionType}: ${JSON.stringify(res.body)}`);
    }
    const ordering = await asHost(owner).post(`/api/games/${regular.id}/questions`, {
      questionText: "Put these fictional festivals in calendar order.",
      questionType: "ordering",
      correctAnswer: "Frostlight|Petalfall|Emberwake",
      options: { items: ["Frostlight", "Petalfall", "Emberwake"] },
      points: 15,
      orderIndex: 6,
    });
    assert.equal(ordering.status, 201, JSON.stringify(ordering.body));
    // And an existing question cannot be turned into one.
    const turned = await asHost(owner).patch(`/api/questions/${regular.questionIdByCard.get(2)}`, { questionType: "story", correctAnswer: "", options: null });
    assert.equal(turned.status, 400, JSON.stringify(turned.body));
  });

  it("a Card Draw game takes them with their text alone, and stores no answer", async () => {
    for (const questionType of ["dare", "story"]) {
      const res = await asHost(owner).post(`/api/games/${cardGame.id}/questions`, {
        ...dare,
        questionType,
        // Whatever is sent as an answer or options is not kept.
        correctAnswer: "something",
        options: { choices: ["Amber Cove", "Birch Hollow"] },
      });
      assert.equal(res.status, 201, `${questionType}: ${JSON.stringify(res.body)}`);
      const { rows } = await pool.query<{ question_type: string; correct_answer: string; options: unknown; points: number }>(
        "SELECT question_type, correct_answer, options, points FROM questions WHERE id = $1",
        [res.body.id],
      );
      assert.deepEqual(rows[0], { question_type: questionType, correct_answer: "", options: null, points: 5 });

      // Editing it cannot make it worth more or less.
      const edited = await asHost(owner).patch(`/api/questions/${res.body.id}`, { points: 100 });
      assert.equal(edited.status, 200, JSON.stringify(edited.body));
      const after = await pool.query<{ points: number }>("SELECT points FROM questions WHERE id = $1", [res.body.id]);
      assert.equal(after.rows[0]!.points, 5);
    }
  });

  it("Card Draw cannot be turned off while the game holds a dare or a story", async () => {
    const on = await asHost(owner).put(`/api/games/${cardGame.id}/card-draw/deck`, { enabled: true, cards: [] });
    assert.equal(on.status, 200, JSON.stringify(on.body));
    assert.deepEqual(
      on.body.questions.map((question: { questionType: string; playable: boolean }) => [question.questionType, question.playable]),
      [["multiple_choice", true], ["dare", true], ["story", true]],
    );
    const off = await asHost(owner).put(`/api/games/${cardGame.id}/card-draw/deck`, { enabled: false, cards: [] });
    assert.equal(off.status, 409, JSON.stringify(off.body));
    assert.equal(off.body.code, "card_draw_performance_questions");
    const { rows } = await pool.query<{ play_mode: string }>("SELECT play_mode FROM games WHERE id = $1", [cardGame.id]);
    assert.equal(rows[0]!.play_mode, "card_draw");
  });
});
