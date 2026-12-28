/**
 * Integration tests for Card Draw's Reveal, Draw next and Finish: scoring
 * once, what the shared host screen and the phones see after a reveal, going
 * back to the numbers, ending the game, and final results.
 *
 * Opening, answering and locking are tested in cardDraw.test.ts.
 *
 * Run with:
 *   node --experimental-strip-types --test src/routes/cardDrawReveal.test.ts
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
  throw new Error("DATABASE_URL must be set to run cardDrawReveal.test.ts");
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

// ── Fixtures ─────────────────────────────────────────────────────────────────

const RUN = `${process.pid}_${Date.now()}`;
/** A room code unique to this run: letters and digits only. */
const roomCode = (tag: string) => `CR${tag}${String(Date.now()).slice(-6)}${String(process.pid % 1000).padStart(3, "0")}`.slice(0, 12);

const LIGHTHOUSE_TOWN = "Quillhaven";
const CORRECT_BAKER = "Odessa Plumtree";
const ALTERNATE_BAKER = "Dessa Plumtree";
const WRONG_BAKER = "Zanzibar Quellfeather";
const QUESTION_SOURCE = "Brindlewick Gazette baker profile";
const FIRST_FESTIVAL = "Frostlight";
/** A choice on the card that is not the right one. */
const LATER_FESTIVAL = "Petalfall";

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
const BAKER_CARD: Card = {
  number: 7,
  type: "write_in",
  text: "Who is the fictional baker of Brindlewick?",
  correct: CORRECT_BAKER,
  options: { alternateAnswers: [ALTERNATE_BAKER] },
};
const FESTIVAL_CARD: Card = {
  number: 18,
  type: "multiple_choice",
  text: "Which of these fictional festivals comes first in the year?",
  correct: FIRST_FESTIVAL,
  options: { choices: ["Emberwake", LATER_FESTIVAL, FIRST_FESTIVAL, "Duskmeet"] },
};
/** A fourth card that stays in the deck and is never drawn. */
const UNDRAWN_CARD: Card = {
  number: 11,
  type: "multiple_choice",
  text: "Which fictional river runs through Tarn Hollow?",
  correct: "The Silverwend",
  options: { choices: ["The Silverwend", "The Ashbrook"] },
};
const FOUR_CARDS = [LIGHTHOUSE_CARD, BAKER_CARD, FESTIVAL_CARD, UNDRAWN_CARD];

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
    [`__test__card_reveal_${label}_${RUN}@example.test`],
  );
  return { id: rows[0]!.id, token: adminToken(rows[0]!.id) };
}

const gameIds: number[] = [];

async function seedGame(options: {
  code: string;
  ownerId: number;
  playMode?: "card_draw" | "self_paced";
  cards?: Card[];
}): Promise<Game> {
  const playMode = options.playMode ?? "card_draw";
  const cards = options.cards ?? FOUR_CARDS;
  const gameRes = await pool.query<{ id: number }>(
    `INSERT INTO games (topic, difficulty, question_count, status, access_code, created_by_admin, owner_admin_id, play_mode)
     VALUES ('Fictional card night', 'easy', $1, 'active', $2, TRUE, $3, $4)
     RETURNING id`,
    [cards.length, options.code, options.ownerId, playMode],
  );
  const gameId = gameRes.rows[0]!.id;
  gameIds.push(gameId);

  const questionIdByCard = new Map<number, number>();
  for (const [index, card] of cards.entries()) {
    const questionRes = await pool.query<{ id: number }>(
      `INSERT INTO questions (game_id, question_text, question_type, correct_answer, options, points, order_index, source)
       VALUES ($1, $2, $3, $4, $5::jsonb, 1, $6, $7)
       RETURNING id`,
      [gameId, card.text, card.type, card.correct, card.options ? JSON.stringify(card.options) : null, index, QUESTION_SOURCE],
    );
    questionIdByCard.set(card.number, questionRes.rows[0]!.id);
    if (playMode === "card_draw") {
      await pool.query(
        "INSERT INTO card_draw_cards (game_id, card_number, question_id) VALUES ($1, $2, $3)",
        [gameId, card.number, questionRes.rows[0]!.id],
      );
    }
  }
  if (playMode === "card_draw") {
    await pool.query("INSERT INTO card_draw_games (game_id, deck_frozen_at) VALUES ($1, now())", [gameId]);
  }
  return { id: gameId, code: options.code, questionIdByCard };
}

/** Join the way a real player does: room code, then join. */
async function joinPlayer(game: Game, label: string): Promise<Player> {
  const name = `__test__cdr_${label}`;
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

const round = (game: Game, roundId: number) => `/api/games/${game.id}/card-draw/rounds/${roundId}`;
const openCard = (host: Host, game: Game, cardNumber: number) =>
  asHost(host).post(`/api/games/${game.id}/card-draw/rounds`, { cardNumber });
const lockRound = (host: Host, game: Game, roundId: number) => asHost(host).post(`${round(game, roundId)}/lock`);
const revealRound = (host: Host, game: Game, roundId: number) => asHost(host).post(`${round(game, roundId)}/reveal`);
const drawNext = (host: Host, game: Game, roundId: number) => asHost(host).post(`${round(game, roundId)}/draw-next`);
const finish = (host: Host, game: Game, body: object = {}) =>
  asHost(host).post(`/api/games/${game.id}/card-draw/finish`, body);
const submit = (player: Player, game: Game, roundId: number, body: object) =>
  asPlayer(player).post(`${round(game, roundId)}/submissions`, body);
const hostView = (host: Host, game: Game) => asHost(host).get(`/api/games/${game.id}/card-draw/host`);
const playerView = (player: Player, game: Game) => asPlayer(player).get(`/api/games/${game.id}/card-draw/player`);

/** Open a card, send each listed response, and lock it. Returns the round id. */
async function playToLock(
  host: Host,
  game: Game,
  cardNumber: number,
  responses: Array<[Player, { answer: string } | { pass: true }]>,
): Promise<number> {
  const opened = await openCard(host, game, cardNumber);
  assert.equal(opened.status, 201, JSON.stringify(opened.body));
  const roundId = opened.body.round.roundId as number;
  for (const [player, body] of responses) {
    const sent = await submit(player, game, roundId, body);
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
  }
  const locked = await lockRound(host, game, roundId);
  assert.equal(locked.status, 200, JSON.stringify(locked.body));
  return roundId;
}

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

async function storedTotals(gameId: number): Promise<Map<number, number>> {
  const { rows } = await pool.query<{ user_id: number; total_score: number }>(
    "SELECT user_id, total_score FROM game_participants WHERE game_id = $1",
    [gameId],
  );
  return new Map(rows.map((row) => [row.user_id, row.total_score]));
}

async function storedGame(gameId: number) {
  const { rows } = await pool.query<{ status: string; access_code: string | null }>(
    "SELECT status, access_code FROM games WHERE id = $1",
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

/** The CSV export as rows of cells, header first. */
function parseCsv(text: string): string[][] {
  return text.split("\n").map((line) => line.slice(1, -1).split('","'));
}

after(async () => {
  for (const id of gameIds) await pool.query("DELETE FROM games WHERE id = $1", [id]);
  await pool.query("DELETE FROM users WHERE name LIKE $1", ["__test__cdr_%"]);
  await pool.query("DELETE FROM admin_accounts WHERE email LIKE $1", [`__test__card_reveal_%_${RUN}@example.test`]);
  await pool.end();
});

// ─── One game, start to finish ───────────────────────────────────────────────

describe("Card Draw — reveal, draw next and finish for a table of five", () => {
  let owner: Host;
  let otherHost: Host;
  let game: Game;
  // Five players, joined in this order. Marigold is the birthday guest.
  let marigold: Player;
  let thaddeus: Player;
  let juniper: Player;
  let caspian: Player;
  let ottoline: Player;
  let bakerRoundId: number;
  let festivalRoundId: number;
  let lighthouseRoundId: number;
  let firstReveal: Record<string, unknown>;

  const line = (player: Player, submittedAnswer: string, points: number) => ({
    userId: player.userId,
    userName: player.name,
    submittedAnswer,
    // Only a prediction card has a second choice.
    predictedAnswer: null,
    isCorrect: points > 0,
    points,
  });
  const standing = (player: Player, totalPoints: number, rank: number) => ({
    userId: player.userId,
    userName: player.name,
    totalPoints,
    rank,
  });

  before(async () => {
    owner = await seedHost("owner_a");
    otherHost = await seedHost("other_a");
    game = await seedGame({ code: roomCode("A"), ownerId: owner.id });
    marigold = await joinPlayer(game, "marigold");
    thaddeus = await joinPlayer(game, "thaddeus");
    juniper = await joinPlayer(game, "juniper");
    caspian = await joinPlayer(game, "caspian");
    ottoline = await joinPlayer(game, "ottoline");
  });

  it("refuses Reveal while players can still answer, and scores nothing", async () => {
    const opened = await openCard(owner, game, 7);
    assert.equal(opened.status, 201, JSON.stringify(opened.body));
    bakerRoundId = opened.body.round.roundId;

    // Marigold has it exactly, Thaddeus uses the accepted alias in his own
    // capitals, Juniper is wrong, Caspian passes and Ottoline sends nothing.
    assert.equal((await submit(marigold, game, bakerRoundId, { answer: CORRECT_BAKER })).status, 201);
    assert.equal((await submit(thaddeus, game, bakerRoundId, { answer: "  dessa plumtree " })).status, 201);
    assert.equal((await submit(juniper, game, bakerRoundId, { answer: WRONG_BAKER })).status, 201);
    assert.equal((await submit(caspian, game, bakerRoundId, { pass: true })).status, 201);

    const early = await revealRound(owner, game, bakerRoundId);
    assert.equal(early.status, 409, JSON.stringify(early.body));
    assert.equal(early.body.code, "round_not_locked");
    assert.equal((await storedState(game.id)).phase, "open");
    assert.deepEqual(await storedAwards(bakerRoundId), []);
  });

  it("refuses Draw next before the card is revealed", async () => {
    assert.equal((await drawNext(owner, game, bakerRoundId)).body.code, "round_not_revealed");
    assert.equal((await lockRound(owner, game, bakerRoundId)).status, 200);
    const locked = await drawNext(owner, game, bakerRoundId);
    assert.equal(locked.status, 409);
    assert.equal(locked.body.code, "round_not_revealed");
    assert.equal((await storedState(game.id)).phase, "locked");
  });

  it("lets only the owning host reveal, and only the card in play", async () => {
    assert.equal((await revealRound(otherHost, game, bakerRoundId)).status, 403);
    assert.equal((await asPlayer(marigold).post(`${round(game, bakerRoundId)}/reveal`)).status, 403);
    assert.equal((await request(app).post(`${round(game, bakerRoundId)}/reveal`)).status, 403);

    const wrongRound = await revealRound(owner, game, bakerRoundId + 100_000);
    assert.equal(wrongRound.status, 409, JSON.stringify(wrongRound.body));
    assert.equal(wrongRound.body.code, "round_not_current");
    assert.equal((await revealRound(owner, game, 0)).status, 400);

    assert.equal((await storedState(game.id)).phase, "locked");
    assert.deepEqual(await storedAwards(bakerRoundId), []);
  });

  it("reveals: names, responses or passes, awards, totals and ranks reach the host screen", async () => {
    const before = await hostView(owner, game);
    assert.equal(before.body.round.results, null);

    const res = await revealRound(owner, game, bakerRoundId);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    firstReveal = res.body;

    assert.equal(res.body.phase, "revealed");
    assert.equal(res.body.round.roundId, bakerRoundId);
    assert.equal(typeof res.body.round.revealedAt, "string");
    assert.deepEqual(res.body.round.results, [
      line(marigold, CORRECT_BAKER, 1),
      // The accepted alias counts, however it was typed.
      line(thaddeus, "dessa plumtree", 1),
      line(juniper, WRONG_BAKER, 0),
      // A pass and no response at all look the same: an empty response.
      line(caspian, "", 0),
      line(ottoline, "", 0),
    ]);
    assert.deepEqual(res.body.standings, [
      standing(marigold, 1, 1),
      standing(thaddeus, 1, 1),
      standing(juniper, 0, 3),
      standing(caspian, 0, 3),
      standing(ottoline, 0, 3),
    ]);
  });

  it("keeps the official answer off the host screen: that is for final results", async () => {
    const keys = allKeys(firstReveal);
    for (const secret of ["correctAnswer", "alternateAnswers", "source", "factCheckUrl", "rubric"]) {
      assert.equal(keys.has(secret), false, `revealed host screen must not carry ${secret}`);
    }
    const text = JSON.stringify(firstReveal);
    // The alias as the key spells it, and the source, appear nowhere. (The
    // answer itself is on screen only as what Marigold sent.)
    assert.equal(text.includes(ALTERNATE_BAKER), false);
    assert.equal(text.includes(QUESTION_SOURCE), false);
    assert.equal(text.split(CORRECT_BAKER).length - 1, 1);

    const list = await asHost(owner).get(`/api/games/${game.id}/questions`);
    assert.equal(allKeys(list.body).has("correctAnswer"), false);
  });

  it("saves the awards, updates each total once and marks the round revealed", async () => {
    assert.deepEqual(
      await storedAwards(bakerRoundId),
      [marigold, thaddeus, juniper, caspian, ottoline]
        .map((player) => ({
          user_id: player.userId,
          points: player === marigold || player === thaddeus ? 1 : 0,
          is_correct: player === marigold || player === thaddeus,
        }))
        .sort((a, b) => a.user_id - b.user_id),
    );
    const totals = await storedTotals(game.id);
    assert.deepEqual(
      [marigold, thaddeus, juniper, caspian, ottoline].map((player) => totals.get(player.userId)),
      [1, 1, 0, 0, 0],
    );
    const { rows } = await pool.query<{ locked_at: Date; revealed_at: Date | null; closed_at: Date | null }>(
      "SELECT locked_at, revealed_at, closed_at FROM card_draw_rounds WHERE id = $1",
      [bakerRoundId],
    );
    assert.ok(rows[0]!.revealed_at && rows[0]!.revealed_at >= rows[0]!.locked_at);
    assert.equal(rows[0]!.closed_at, null);
    const state = await storedState(game.id);
    assert.equal(state.phase, "revealed");
    assert.equal(state.active_round_id, bakerRoundId);
  });

  it("returns the same result when Reveal is retried, and scores nothing twice", async () => {
    const revision = (await storedState(game.id)).revision;
    for (let tap = 0; tap < 3; tap++) {
      const again = await revealRound(owner, game, bakerRoundId);
      assert.equal(again.status, 200, JSON.stringify(again.body));
      assert.deepEqual(again.body, firstReveal);
    }
    assert.deepEqual((await hostView(owner, game)).body, firstReveal);
    assert.equal((await storedState(game.id)).revision, revision);
    assert.equal((await storedAwards(bakerRoundId)).length, 5);
    const totals = await storedTotals(game.id);
    assert.equal(totals.get(marigold.userId), 1);
    assert.equal(totals.get(thaddeus.userId), 1);
  });

  it("never sends a phone anyone else's response, even after the reveal", async () => {
    const shared = (await asHost(owner).get(`/api/games/${game.id}/card-draw/host`)).body;
    for (const [player, own] of [[juniper, WRONG_BAKER], [ottoline, ""]] as Array<[Player, string]>) {
      const view = await playerView(player, game);
      assert.equal(view.status, 200, JSON.stringify(view.body));
      assert.equal(view.body.phase, "revealed");
      assert.equal(view.body.round.submittedAnswer, own);
      // Its own award for this card and its own total, as on the shared
      // screen, and nothing else about scores.
      assert.deepEqual(view.body.round.result, {
        points: shared.round.results.find((row: { userId: number }) => row.userId === player.userId).points,
        totalScore: shared.standings.find((row: { userId: number }) => row.userId === player.userId).totalPoints,
      });
      assert.equal(view.body.round.result.points, 0);
      const keys = allKeys(view.body);
      for (const secret of ["results", "submissions", "correctAnswer", "isCorrect", "totalPoints", "userId", "userName"]) {
        assert.equal(keys.has(secret), false, `player screen must not carry ${secret}`);
      }
      // The standings, as the shared screen has them: a rank, a name and a
      // total for each player, this phone's own line marked, and no ids.
      assert.deepEqual(
        view.body.round.standings,
        shared.standings.map((row: { userId: number; userName: string; totalPoints: number; rank: number }) => ({
          rank: row.rank,
          name: row.userName,
          points: row.totalPoints,
          isYou: row.userId === player.userId,
        })),
      );
      // Outside the standings, nothing names another player or says what anyone answered.
      const text = JSON.stringify({ ...view.body, round: { ...view.body.round, standings: null } });
      for (const other of [CORRECT_BAKER, "dessa plumtree", marigold.name, thaddeus.name]) {
        assert.equal(text.includes(other), false, `player screen must not contain "${other}"`);
      }

      // The other routes a phone can reach say no more than that.
      const history = await asPlayer(player).get(`/api/games/${game.id}/users/${player.userId}/answers`);
      assert.equal(history.status, 200);
      assert.deepEqual(history.body.map((row: { userId: number; userAnswer: string }) => [row.userId, row.userAnswer]), [[player.userId, own]]);
      assert.equal(allKeys(history.body).has("correctAnswer"), false);
      const others = await asPlayer(player).get(`/api/games/${game.id}/users/${marigold.userId}/answers`);
      assert.equal(others.status, 403);
      const participants = await asPlayer(player).get(`/api/games/${game.id}/participants`);
      assert.equal(allKeys(participants.body).has("totalScore"), false);
      assert.deepEqual((await asPlayer(player).get(`/api/games/${game.id}/questions`)).body, []);
      assert.equal((await asPlayer(player).get(`/api/games/${game.id}/results`)).status, 409);
      assert.equal((await asPlayer(player).get(`/api/games/${game.id}/card-draw/host`)).status, 403);
      assert.equal((await asPlayer(player).get(`/api/games/${game.id}/questions/stats`)).status, 403);
    }
  });

  it("refuses a new card and a late answer while the reveal is on screen", async () => {
    const another = await openCard(owner, game, 18);
    assert.equal(another.status, 409);
    assert.equal(another.body.code, "round_in_progress");
    const late = await submit(ottoline, game, bakerRoundId, { answer: CORRECT_BAKER });
    assert.equal(late.status, 409);
    assert.equal(late.body.code, "answers_locked");
    assert.equal((await lockRound(owner, game, bakerRoundId)).body.code, "answers_locked");
  });

  it("Draw next goes back to the available numbers and keeps the round as history", async () => {
    assert.equal((await drawNext(otherHost, game, bakerRoundId)).status, 403);

    const res = await drawNext(owner, game, bakerRoundId);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.phase, "waiting_for_draw");
    assert.equal(res.body.round, null);
    assert.deepEqual(
      res.body.cards.map((card: { cardNumber: number; played: boolean }) => [card.cardNumber, card.played]),
      [[2, false], [7, true], [11, false], [18, false]],
    );
    // Totals stay on screen between cards.
    assert.deepEqual(res.body.standings, firstReveal.standings);

    // A second tap changes nothing.
    const revision = (await storedState(game.id)).revision;
    const again = await drawNext(owner, game, bakerRoundId);
    assert.equal(again.status, 200);
    assert.deepEqual(again.body, res.body);
    assert.equal((await storedState(game.id)).revision, revision);
    assert.equal((await drawNext(owner, game, bakerRoundId + 100_000)).body.code, "round_not_current");

    // The round, its responses and its awards are all still there.
    const { rows } = await pool.query<{ round_number: number; closed_at: Date | null }>(
      "SELECT round_number, closed_at FROM card_draw_rounds WHERE id = $1",
      [bakerRoundId],
    );
    assert.equal(rows[0]!.round_number, 1);
    assert.ok(rows[0]!.closed_at);
    assert.equal((await storedAwards(bakerRoundId)).length, 5);
    const submissions = await pool.query("SELECT id FROM card_draw_submissions WHERE round_id = $1", [bakerRoundId]);
    assert.equal(submissions.rows.length, 4);

    // The card is spent, and a Reveal that arrives now is for no card in play.
    assert.equal((await openCard(owner, game, 7)).body.code, "card_already_played");
    assert.equal((await revealRound(owner, game, bakerRoundId)).body.code, "round_not_current");
    assert.equal((await playerView(juniper, game)).body.round, null);
  });

  it("gives a second multiple-choice card its point only for the right choice", async () => {
    festivalRoundId = await playToLock(owner, game, 18, [
      [marigold, { answer: FIRST_FESTIVAL }],
      [thaddeus, { answer: LATER_FESTIVAL }],
      [juniper, { answer: FIRST_FESTIVAL }],
    ]);
    const res = await revealRound(owner, game, festivalRoundId);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.round.results, [
      line(marigold, FIRST_FESTIVAL, 1),
      line(thaddeus, LATER_FESTIVAL, 0),
      line(juniper, FIRST_FESTIVAL, 1),
      line(caspian, "", 0),
      line(ottoline, "", 0),
    ]);
    assert.deepEqual(res.body.standings, [
      standing(marigold, 2, 1),
      standing(thaddeus, 1, 2),
      standing(juniper, 1, 2),
      standing(caspian, 0, 4),
      standing(ottoline, 0, 4),
    ]);
    assert.equal((await drawNext(owner, game, festivalRoundId)).status, 200);
  });

  it("scores once when several Reveals arrive together", async () => {
    lighthouseRoundId = await playToLock(owner, game, 2, [
      [marigold, { answer: "Mossford" }],
      [thaddeus, { answer: LIGHTHOUSE_TOWN }],
      [juniper, { answer: LIGHTHOUSE_TOWN }],
      [caspian, { answer: LIGHTHOUSE_TOWN }],
      [ottoline, { pass: true }],
    ]);
    const revision = (await storedState(game.id)).revision;

    const reveals = await Promise.all(
      Array.from({ length: 6 }, () => revealRound(owner, game, lighthouseRoundId).then((res) => res)),
    );
    for (const res of reveals) {
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.deepEqual(res.body, reveals[0]!.body);
    }
    assert.deepEqual(reveals[0]!.body.round.results, [
      line(marigold, "Mossford", 0),
      line(thaddeus, LIGHTHOUSE_TOWN, 1),
      line(juniper, LIGHTHOUSE_TOWN, 1),
      line(caspian, LIGHTHOUSE_TOWN, 1),
      line(ottoline, "", 0),
    ]);
    // Three players level at the top: all of them rank first.
    assert.deepEqual(reveals[0]!.body.standings, [
      standing(marigold, 2, 1),
      standing(thaddeus, 2, 1),
      standing(juniper, 2, 1),
      standing(caspian, 1, 4),
      standing(ottoline, 0, 5),
    ]);

    assert.equal((await storedAwards(lighthouseRoundId)).length, 5);
    const totals = await storedTotals(game.id);
    assert.deepEqual(
      [marigold, thaddeus, juniper, caspian, ottoline].map((player) => totals.get(player.userId)),
      [2, 2, 2, 1, 0],
    );
    // One change, not six.
    assert.equal((await storedState(game.id)).revision, revision + 1);
    const mirrored = await pool.query(
      "SELECT id FROM answers WHERE game_id = $1 AND question_id = $2",
      [game.id, game.questionIdByCard.get(2)],
    );
    assert.equal(mirrored.rows.length, 5);
  });

  it("refuses to end a live Card Draw game through the ordinary game update", async () => {
    const res = await asHost(owner).patch(`/api/games/${game.id}`, { status: "completed" });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.code, "card_draw_finish_required");
    const stored = await storedGame(game.id);
    assert.equal(stored.status, "active");
    assert.equal(stored.access_code, game.code);
    // Other changes to the game still go through.
    assert.equal((await asHost(owner).patch(`/api/games/${game.id}`, { topic: "Fictional card night, renamed" })).status, 200);
  });

  it("asks for confirmation before finishing with a card never played", async () => {
    assert.equal((await finish(otherHost, game, { confirmEarlyFinish: true })).status, 403);
    assert.equal((await asPlayer(marigold).post(`/api/games/${game.id}/card-draw/finish`, { confirmEarlyFinish: true })).status, 403);
    assert.equal((await finish(owner, game, { confirmEarlyFinish: "yes" })).status, 400);

    for (const body of [{}, { confirmEarlyFinish: false }]) {
      const res = await finish(owner, game, body);
      assert.equal(res.status, 409, JSON.stringify(res.body));
      assert.equal(res.body.code, "finish_needs_confirmation");
      assert.equal(res.body.unplayedCards, 1);
    }
    assert.equal((await storedGame(game.id)).status, "active");
    assert.equal((await storedState(game.id)).phase, "revealed");
  });

  it("finishes early once confirmed, straight from the reveal, and only once", async () => {
    const res = await finish(owner, game, { confirmEarlyFinish: true });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body, { gameId: game.id, status: "completed", playedCards: 3, unplayedCards: 1 });

    const stored = await storedGame(game.id);
    assert.equal(stored.status, "completed");
    // The room code is freed, as when any game ends.
    assert.equal(stored.access_code, null);
    // The revealed card was put away, so the game ended between rounds.
    const state = await storedState(game.id);
    assert.equal(state.phase, "waiting_for_draw");
    assert.equal(state.active_round_id, null);
    const open = await pool.query("SELECT id FROM card_draw_rounds WHERE game_id = $1 AND closed_at IS NULL", [game.id]);
    assert.equal(open.rows.length, 0);

    // A second tap gets the same answer, with or without the confirmation.
    assert.deepEqual((await finish(owner, game, { confirmEarlyFinish: true })).body, res.body);
    assert.deepEqual((await finish(owner, game)).body, res.body);

    // Nothing more can be played.
    assert.equal((await openCard(owner, game, 11)).body.code, "game_not_live");
    assert.equal((await revealRound(owner, game, lighthouseRoundId)).body.code, "game_not_live");
    assert.equal((await drawNext(owner, game, lighthouseRoundId)).body.code, "game_not_live");
  });

  it("final results count the three cards played, not the one left in the deck", async () => {
    for (const res of [
      await asHost(owner).get(`/api/games/${game.id}/results`),
      await asPlayer(caspian).get(`/api/games/${game.id}/results`),
    ]) {
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.totalQuestions, 3);
      assert.deepEqual(
        res.body.participants.map((row: Record<string, unknown>) => [row.userName, row.totalScore, row.rank, row.correctCount, row.totalAnswered]),
        [
          // Tied winners all rank first; the next player is fourth.
          [marigold.name, 2, 1, 2, 3],
          [thaddeus.name, 2, 1, 2, 3],
          [juniper.name, 2, 1, 2, 3],
          [caspian.name, 1, 4, 1, 3],
          [ottoline.name, 0, 5, 0, 3],
        ],
      );
      // Every card was one everyone answered, so every player is counted over all three.
      for (const row of res.body.participants) assert.equal(row.totalQuestions, 3);
    }
    const forPlayers = await asPlayer(caspian).get(`/api/games/${game.id}/participants`);
    assert.deepEqual(forPlayers.body.map((row: { totalScore: number }) => row.totalScore), [2, 2, 2, 1, 0]);
  });

  it("the CSV carries the same ranks, totals and accuracy over cards played", async () => {
    const res = await asHost(owner).get(`/api/games/${game.id}/results/export.csv`);
    assert.equal(res.status, 200);
    const [header, ...rows] = parseCsv(res.text);
    assert.deepEqual(header, ["Rank", "Player Name", "Total Score", "Correct", "Total Questions", "Accuracy %"]);
    assert.deepEqual(
      rows.sort((a, b) => a[1]!.localeCompare(b[1]!)),
      [
        ["4", caspian.name, "1", "1", "3", "33"],
        ["1", juniper.name, "2", "2", "3", "67"],
        ["1", marigold.name, "2", "2", "3", "67"],
        ["5", ottoline.name, "0", "0", "3", "0"],
        ["1", thaddeus.name, "2", "2", "3", "67"],
      ],
    );
  });

  it("the official answers come out with final results, for the cards played", async () => {
    const history = await asPlayer(juniper).get(`/api/games/${game.id}/users/${juniper.userId}/answers`);
    assert.equal(history.status, 200);
    assert.deepEqual(
      history.body.map((row: Record<string, unknown>) => [row.questionId, row.userAnswer, row.isCorrect, row.pointsEarned, row.correctAnswer]),
      [
        [game.questionIdByCard.get(7), WRONG_BAKER, false, 0, CORRECT_BAKER],
        [game.questionIdByCard.get(18), FIRST_FESTIVAL, true, 1, FIRST_FESTIVAL],
        [game.questionIdByCard.get(2), LIGHTHOUSE_TOWN, true, 1, LIGHTHOUSE_TOWN],
      ],
    );

    const stats = await asHost(owner).get(`/api/games/${game.id}/questions/stats`);
    assert.equal(stats.status, 200);
    const byId = new Map<number, Record<string, unknown>>(stats.body.map((row: { id: number }) => [row.id, row]));
    assert.equal(byId.get(game.questionIdByCard.get(7)!)!.correctCount, 2);
    assert.equal(byId.get(game.questionIdByCard.get(18)!)!.correctCount, 2);
    assert.equal(byId.get(game.questionIdByCard.get(2)!)!.correctCount, 3);
    // The card left in the deck has no responses and no percentage.
    const undrawn = byId.get(game.questionIdByCard.get(11)!)!;
    assert.equal(undrawn.totalAnswered, 0);
    assert.equal(undrawn.percentCorrect, null);
  });
});

// ─── A second game, and the edges of Finish ──────────────────────────────────

describe("Card Draw — a second game keeps its own totals", () => {
  let owner: Host;
  let first: Game;
  let second: Game;
  let firstPlayers: Player[];
  let wren: Player;
  let odo: Player;
  let pip: Player;

  before(async () => {
    owner = await seedHost("owner_b");
    first = await seedGame({ code: roomCode("B"), ownerId: owner.id });
    second = await seedGame({ code: roomCode("C"), ownerId: owner.id });
    firstPlayers = [await joinPlayer(first, "first_ada"), await joinPlayer(first, "first_bram")];
    wren = await joinPlayer(second, "second_wren");
    odo = await joinPlayer(second, "second_odo");
    pip = await joinPlayer(second, "second_pip");

    // The first game plays cards 7 and 2: Ada takes both, Bram takes one.
    const [ada, bram] = firstPlayers as [Player, Player];
    const bakerRound = await playToLock(owner, first, 7, [[ada, { answer: CORRECT_BAKER }], [bram, { answer: WRONG_BAKER }]]);
    assert.equal((await revealRound(owner, first, bakerRound)).status, 200);
    assert.equal((await drawNext(owner, first, bakerRound)).status, 200);
    const lighthouseRound = await playToLock(owner, first, 2, [[ada, { answer: LIGHTHOUSE_TOWN }], [bram, { answer: LIGHTHOUSE_TOWN }]]);
    assert.equal((await revealRound(owner, first, lighthouseRound)).status, 200);
  });

  it("refuses Finish while a card is open or locked, and loses no answer", async () => {
    const opened = await openCard(owner, second, 7);
    const roundId = opened.body.round.roundId as number;
    assert.equal((await submit(wren, second, roundId, { answer: WRONG_BAKER })).status, 201);
    assert.equal((await submit(odo, second, roundId, { answer: ALTERNATE_BAKER })).status, 201);
    assert.equal((await submit(pip, second, roundId, { answer: CORRECT_BAKER })).status, 201);

    const whileOpen = await finish(owner, second, { confirmEarlyFinish: true });
    assert.equal(whileOpen.status, 409, JSON.stringify(whileOpen.body));
    assert.equal(whileOpen.body.code, "round_in_progress");

    assert.equal((await lockRound(owner, second, roundId)).status, 200);
    const whileLocked = await finish(owner, second, { confirmEarlyFinish: true });
    assert.equal(whileLocked.status, 409);
    assert.equal(whileLocked.body.code, "round_in_progress");

    assert.equal((await storedGame(second.id)).status, "active");
    assert.equal((await storedState(second.id)).phase, "locked");
  });

  it("leaves a player removed before the reveal off the board and out of the scoring", async () => {
    const roundId = (await storedState(second.id)).active_round_id!;
    // Pip answered correctly, then the host removed Pip from the game.
    const removed = await asHost(owner).delete(`/api/games/${second.id}/participants/${pip.userId}`);
    assert.equal(removed.status, 200, JSON.stringify(removed.body));

    const locked = await hostView(owner, second);
    assert.deepEqual(
      locked.body.round.submissions.map((row: { userId: number }) => row.userId),
      [wren.userId, odo.userId],
    );

    const res = await revealRound(owner, second, roundId);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(
      res.body.round.results.map((row: Record<string, unknown>) => [row.userName, row.submittedAnswer, row.points]),
      [[wren.name, WRONG_BAKER, 0], [odo.name, ALTERNATE_BAKER, 1]],
    );
    assert.deepEqual(
      res.body.standings.map((row: Record<string, unknown>) => [row.userName, row.totalPoints, row.rank]),
      [[odo.name, 1, 1], [wren.name, 0, 2]],
    );
    assert.deepEqual((await storedAwards(roundId)).map((row) => row.user_id).sort(), [wren.userId, odo.userId].sort());
    // What Pip sent is still in the round's history.
    const kept = await pool.query("SELECT id FROM card_draw_submissions WHERE round_id = $1 AND user_id = $2", [roundId, pip.userId]);
    assert.equal(kept.rows.length, 1);
  });

  it("keeps each game's totals, results and CSV to itself", async () => {
    assert.equal((await finish(owner, first, { confirmEarlyFinish: true })).status, 200);
    assert.deepEqual(
      (await finish(owner, second, { confirmEarlyFinish: true })).body,
      { gameId: second.id, status: "completed", playedCards: 1, unplayedCards: 3 },
    );

    const [ada, bram] = firstPlayers as [Player, Player];
    const firstResults = await asHost(owner).get(`/api/games/${first.id}/results`);
    assert.equal(firstResults.body.totalQuestions, 2);
    assert.deepEqual(
      firstResults.body.participants.map((row: Record<string, unknown>) => [row.userName, row.totalScore, row.rank, row.correctCount]),
      [[ada.name, 2, 1, 2], [bram.name, 1, 2, 1]],
    );
    const secondResults = await asHost(owner).get(`/api/games/${second.id}/results`);
    assert.equal(secondResults.body.totalQuestions, 1);
    assert.deepEqual(
      secondResults.body.participants.map((row: Record<string, unknown>) => [row.userName, row.totalScore, row.rank, row.correctCount]),
      [[odo.name, 1, 1, 1], [wren.name, 0, 2, 0]],
    );

    const firstCsv = parseCsv((await asHost(owner).get(`/api/games/${first.id}/results/export.csv`)).text).slice(1);
    assert.deepEqual(firstCsv, [["1", ada.name, "2", "2", "2", "100"], ["2", bram.name, "1", "1", "2", "50"]]);
    const secondCsv = parseCsv((await asHost(owner).get(`/api/games/${second.id}/results/export.csv`)).text).slice(1);
    assert.deepEqual(secondCsv, [["1", odo.name, "1", "1", "1", "100"], ["2", wren.name, "0", "0", "1", "0"]]);

    // A player of one game cannot read the other's results.
    assert.equal((await asPlayer(wren).get(`/api/games/${first.id}/results`)).status, 403);
  });

  it("needs no confirmation when every card was played, and scores a table of none", async () => {
    const small = await seedGame({ code: roomCode("D"), ownerId: owner.id, cards: [LIGHTHOUSE_CARD] });
    const roundId = await playToLock(owner, small, 2, []);
    const revealed = await revealRound(owner, small, roundId);
    assert.equal(revealed.status, 200, JSON.stringify(revealed.body));
    assert.deepEqual(revealed.body.round.results, []);
    assert.deepEqual(revealed.body.standings, []);
    assert.equal((await drawNext(owner, small, roundId)).status, 200);

    const res = await finish(owner, small);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body, { gameId: small.id, status: "completed", playedCards: 1, unplayedCards: 0 });
  });
});

// ─── Ordinary games ──────────────────────────────────────────────────────────

describe("Card Draw — ordinary games keep their results and their ending", () => {
  let owner: Host;
  let selfPaced: Game;
  let ada: Player;
  let bram: Player;

  before(async () => {
    owner = await seedHost("owner_c");
    selfPaced = await seedGame({ code: roomCode("E"), ownerId: owner.id, playMode: "self_paced" });
    ada = await joinPlayer(selfPaced, "plain_ada");
    bram = await joinPlayer(selfPaced, "plain_bram");
  });

  it("has no Reveal, Draw next or Finish", async () => {
    for (const res of [
      await revealRound(owner, selfPaced, 1),
      await drawNext(owner, selfPaced, 1),
      await finish(owner, selfPaced, { confirmEarlyFinish: true }),
    ]) {
      assert.equal(res.status, 404, JSON.stringify(res.body));
      assert.equal(res.body.code, "card_draw_not_enabled");
    }
    assert.equal((await storedGame(selfPaced.id)).status, "active");
  });

  it("still ends through the ordinary game update, and ranks by position over every question", async () => {
    // Both players answer the same one question correctly: level on points.
    const questionId = selfPaced.questionIdByCard.get(2)!;
    for (const player of [ada, bram]) {
      const res = await asPlayer(player).post(`/api/games/${selfPaced.id}/answers`, { questionId, userAnswer: LIGHTHOUSE_TOWN });
      assert.equal(res.status, 201, JSON.stringify(res.body));
    }
    const ended = await asHost(owner).patch(`/api/games/${selfPaced.id}`, { status: "completed" });
    assert.equal(ended.status, 200, JSON.stringify(ended.body));
    assert.equal((await storedGame(selfPaced.id)).status, "completed");

    const results = await asHost(owner).get(`/api/games/${selfPaced.id}/results`);
    assert.equal(results.status, 200);
    // All four questions count, and level scores keep their separate places.
    assert.equal(results.body.totalQuestions, 4);
    assert.deepEqual(results.body.participants.map((row: { totalQuestions: number }) => row.totalQuestions), [4, 4]);
    assert.deepEqual(results.body.participants.map((row: { rank: number }) => row.rank), [1, 2]);
    assert.equal(results.body.participants[0].totalScore, results.body.participants[1].totalScore);

    const [, ...rows] = parseCsv((await asHost(owner).get(`/api/games/${selfPaced.id}/results/export.csv`)).text);
    assert.deepEqual(rows.map((row) => [row[0], row[4]]), [["1", "4"], ["2", "4"]]);
  });
});
