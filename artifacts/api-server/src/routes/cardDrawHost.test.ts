/**
 * Integration tests for the host's shared Card Draw screen: what the server
 * hands it at each step, run through the same screen logic both apps use.
 * A table of five draws 15 before 02, the screen is refreshed mid-card,
 * Reveal is tapped twice, and the highest number never ends the game.
 *
 * Run with:
 *   node --experimental-strip-types --test src/routes/cardDrawHost.test.ts
 * (Requires dist/app.mjs — run `pnpm run build` first — and a DATABASE_URL
 * pointing at a disposable database with every migration applied.)
 * All names and content are fictional.
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import request from "supertest";
import pg from "pg";
import { cardDrawHostScreen } from "../../../../lib/card-draw-sync/src/index.ts";
import { LOCAL_TRIVIA_CARDS } from "../../scripts/cardDrawLocalDeck.ts";

process.env.SESSION_SECRET = "test-secret-for-unit-tests-32chars!!";
process.env.CARD_DRAW_SETUP_ENABLED = "true";
process.env.CARD_DRAW_LAUNCH_ENABLED = "true";

const { default: app } = await import("../../dist/app.mjs") as {
  default: import("express").Express;
};

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be set to run cardDrawHost.test.ts");
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

// ── Fixtures ─────────────────────────────────────────────────────────────────

const RUN = `${process.pid}_${Date.now()}`;
let codeCounter = 0;
function roomCode(): string {
  codeCounter += 1;
  return `CH${String(Date.now()).slice(-5)}${String(process.pid % 1000).padStart(3, "0")}${String(codeCounter).padStart(2, "0")}`.slice(0, 12);
}

type Host = { id: number; token: string };
type Player = { userId: number; name: string; cookie: string[] };
type Game = { id: number; code: string; questionIds: number[] };
const LOCAL_DECK = LOCAL_TRIVIA_CARDS;
const [LIGHTHOUSE, BAKER, FESTIVALS] = LOCAL_DECK as [typeof LOCAL_DECK[number], typeof LOCAL_DECK[number], typeof LOCAL_DECK[number]];
const BAKER_ALIAS = (BAKER.options.alternateAnswers as string[])[0]!;
const FESTIVAL_CHOICES = FESTIVALS.options.choices as string[];
const FESTIVAL_RIGHT = FESTIVALS.correctAnswer;
const FESTIVAL_WRONG = FESTIVAL_CHOICES.find((choice) => choice !== FESTIVAL_RIGHT)!;

function adminToken(adminAccountId: number): string {
  const encoded = Buffer.from(JSON.stringify({ role: "admin", adminAccountId, iat: Date.now() })).toString("base64url");
  const signature = crypto.createHmac("sha256", process.env.SESSION_SECRET!).update(encoded).digest("base64url");
  return `${encoded}.${signature}`;
}

async function seedHost(): Promise<Host> {
  const { rows } = await pool.query<{ id: number }>(
    "INSERT INTO admin_accounts (email, email_verified, display_name) VALUES ($1, TRUE, $2) RETURNING id",
    [`__test__card_host_${RUN}@example.test`, "__test__chs_host"],
  );
  return { id: rows[0]!.id, token: adminToken(rows[0]!.id) };
}

const gameIds: number[] = [];

async function seedDraft(ownerId: number, deck: typeof LOCAL_DECK): Promise<Game> {
  const code = roomCode();
  const gameRes = await pool.query<{ id: number }>(
    `INSERT INTO games (topic, difficulty, question_count, status, access_code, created_by_admin, owner_admin_id, play_mode, host_plays_along)
     VALUES ('Fictional card night', 'easy', $1, 'waiting', $2, TRUE, $3, 'self_paced', FALSE)
     RETURNING id`,
    [deck.length, code, ownerId],
  );
  const gameId = gameRes.rows[0]!.id;
  gameIds.push(gameId);
  const questionIds: number[] = [];
  for (const [index, card] of deck.entries()) {
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO questions (game_id, question_text, question_type, correct_answer, options, points, order_index)
       VALUES ($1, $2, $3, $4, $5::jsonb, 1, $6)
       RETURNING id`,
      [gameId, card.questionText, card.questionType, card.correctAnswer, JSON.stringify(card.options), index],
    );
    questionIds.push(rows[0]!.id);
  }
  return { id: gameId, code, questionIds };
}

const asHost = (host: Host) => ({
  get: (path: string) => request(app).get(path).set("Authorization", `Bearer ${host.token}`),
  put: (path: string, body: object) => request(app).put(path).set("Authorization", `Bearer ${host.token}`).send(body),
  post: (path: string, body: object = {}) => request(app).post(path).set("Authorization", `Bearer ${host.token}`).send(body),
  patch: (path: string, body: object) => request(app).patch(path).set("Authorization", `Bearer ${host.token}`).send(body),
});

// A phone marks every request as a player's, as both apps do.
const asPlayer = (player: Player) => ({
  get: (path: string) => request(app).get(path).set("Cookie", player.cookie).set("X-Trivia-Role", "player"),
  post: (path: string, body: object = {}) =>
    request(app).post(path).set("Cookie", player.cookie).set("X-Trivia-Role", "player").send(body),
});

async function join(code: string, label: string): Promise<Player> {
  const name = `__test__chs_${label}`;
  const login = await request(app).post("/api/auth/login").send({ code, name });
  assert.equal(login.status, 200, `login failed: ${JSON.stringify(login.body)}`);
  const cookie = login.headers["set-cookie"] as unknown as string[];
  const joined = await request(app).post(`/api/games/${login.body.gameId}/join`).set("Cookie", cookie);
  assert.ok([200, 201].includes(joined.status), `join failed: ${JSON.stringify(joined.body)}`);
  return { userId: login.body.id as number, name, cookie };
}

const roundPath = (game: Game, roundId: number) => `/api/games/${game.id}/card-draw/rounds/${roundId}`;
const send = (player: Player, game: Game, roundId: number, body: object) =>
  asPlayer(player).post(`${roundPath(game, roundId)}/submissions`, body);

async function openCard(host: Host, game: Game, cardNumber: number): Promise<number> {
  const res = await asHost(host).post(`/api/games/${game.id}/card-draw/rounds`, { cardNumber });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.round.roundId as number;
}
async function hostStep(host: Host, game: Game, roundId: number, step: "lock" | "reveal" | "draw-next"): Promise<void> {
  const res = await asHost(host).post(`${roundPath(game, roundId)}/${step}`);
  assert.equal(res.status, 200, `${step}: ${JSON.stringify(res.body)}`);
}

function allKeys(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const item of value) allKeys(item, found);
  else if (value && typeof value === "object") {
    for (const [key, inner] of Object.entries(value)) {
      found.add(key);
      allKeys(inner, found);
    }
  }
  return found;
}

type HostView = Parameters<typeof cardDrawHostScreen>[0] & {
  revision: number;
  round: null | { roundId: number; question: { questionText: string; options: Record<string, unknown> | null } | null; results: unknown };
};

/** What the host's screen is sent: a fresh load, as after a refresh. */
async function hostView(): Promise<NonNullable<HostView>> {
  const res = await asHost(host).get(`/api/games/${game.id}/card-draw/host`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
}
const openCardRes = (cardNumber: number) => asHost(host).post(`/api/games/${game.id}/card-draw/rounds`, { cardNumber });
const step = (roundId: number, name: "lock" | "reveal" | "draw-next") =>
  asHost(host).post(`${roundPath(game, roundId)}/${name}`);
const finish = (body: object = {}) => asHost(host).post(`/api/games/${game.id}/card-draw/finish`, body);

/** Nothing a player chose, and no score for the card, before the reveal. */
function assertNothingRevealed(view: NonNullable<HostView>, label: string): void {
  const keys = allKeys(view);
  for (const secret of ["submittedAnswer", "isCorrect", "points", "correctAnswer", "alternateAnswers", "userAnswer"]) {
    assert.equal(keys.has(secret), false, `${label}: "${secret}" reached the host screen before the reveal`);
  }
  assert.equal(view.round!.results, null, label);
}

let host: Host;
let game: Game;
let players: Player[];
const NAMES = ["marigold", "thaddeus", "juniper", "caspian", "ottoline"];

before(async () => {
  host = await seedHost();
  game = await seedDraft(host.id, LOCAL_DECK);
  const [a, b, c] = game.questionIds;
  const deck = await asHost(host).put(`/api/games/${game.id}/card-draw/deck`, {
    enabled: true,
    cards: [
      { cardNumber: LIGHTHOUSE.cardNumber, questionId: a },
      { cardNumber: BAKER.cardNumber, questionId: b },
      { cardNumber: FESTIVALS.cardNumber, questionId: c },
    ],
  });
  assert.equal(deck.status, 200, JSON.stringify(deck.body));
  players = [];
  for (const name of NAMES) players.push(await join(game.code, name));
  const live = await asHost(host).patch(`/api/games/${game.id}`, { status: "active", hostPlaysAlong: true });
  assert.equal(live.status, 200, JSON.stringify(live.body));
});

after(async () => {
  for (const id of gameIds) await pool.query("DELETE FROM games WHERE id = $1", [id]);
  await pool.query("DELETE FROM users WHERE name LIKE $1", ["__test__chs_%"]);
  await pool.query("DELETE FROM admin_accounts WHERE email = $1", [`__test__card_host_${RUN}@example.test`]);
  await pool.end();
});

describe("The host's Card Draw screen — the number grid", () => {
  it("starts on the grid: 02, 07 and 15, none played, five players and no host", async () => {
    const view = await hostView();
    const screen = cardDrawHostScreen(view);
    assert.equal(screen.stage, "draw");
    assert.deepEqual(screen.cards, [
      { cardNumber: 2, played: false }, { cardNumber: 7, played: false }, { cardNumber: 15, played: false },
    ]);
    assert.equal(screen.unplayedCards, 3);
    assert.deepEqual(screen.players.map((player) => player.userName).sort(), players.map((player) => player.name).sort());
    assert.equal(screen.playerCount, 5);
    // The grid carries numbers only: no prompt or answer is on the screen yet.
    const keys = allKeys(view);
    for (const secret of ["questionText", "correctAnswer", "options", "questionId"]) assert.equal(keys.has(secret), false, secret);
  });

  it("will not open a number that is not in the deck", async () => {
    const res = await openCardRes(9);
    assert.equal(res.status, 404);
    assert.equal(res.body.code, "card_not_found");
    assert.equal(cardDrawHostScreen(await hostView()).stage, "draw");
  });
});

describe("The host's Card Draw screen — 15 is drawn before 02", () => {
  let roundId: number;
  let beforeReveal: NonNullable<HostView>;

  it("opens 15 for everyone, though 02 and 07 have not been played", async () => {
    const res = await openCardRes(15);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    roundId = res.body.round.roundId;
    const screen = cardDrawHostScreen(res.body);
    assert.equal(screen.stage, "open");
    assert.equal(screen.cardNumber, 15);
    assert.equal(res.body.round.question.questionText, FESTIVALS.questionText);
    // The prompt is shown as the players get it: every choice, and nothing that marks the right one.
    assert.deepEqual([...res.body.round.question.options.choices].sort(), [...FESTIVAL_CHOICES].sort());
    assert.deepEqual(screen.cards.map((card) => [card.cardNumber, card.played]), [[2, false], [7, false], [15, true]]);
    assert.equal(screen.answeredCount, 0);
    assertNothingRevealed(res.body, "card 15 just opened");
    // Every phone has the same card.
    for (const player of players) {
      const phone = await asPlayer(player).get(`/api/games/${game.id}/card-draw/player`);
      assert.equal(phone.body.round.cardNumber, 15);
    }
  });

  it("refuses a second number while 15 is in play", async () => {
    const res = await openCardRes(2);
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "round_in_progress");
    assert.equal(cardDrawHostScreen(await hostView()).cardNumber, 15);
  });

  it("shows who has answered and the count — 4 of 5 — and nothing they chose", async () => {
    const [marigold, thaddeus, juniper, caspian] = players as [Player, Player, Player, Player, Player];
    const right = FESTIVAL_RIGHT;
    const wrong = FESTIVAL_WRONG;
    assert.equal((await send(marigold, game, roundId, { answer: right })).status, 201);
    assert.equal((await send(thaddeus, game, roundId, { answer: wrong })).status, 201);
    assert.equal((await send(juniper, game, roundId, { answer: right })).status, 201);
    assert.equal((await send(caspian, game, roundId, { pass: true })).status, 201);

    const view = await hostView();
    const screen = cardDrawHostScreen(view);
    assert.equal(screen.stage, "open");
    assert.equal(screen.answeredCount, 4);
    assert.equal(screen.playerCount, 5);
    assert.equal(screen.missingCount, 1);
    assert.deepEqual(
      screen.players.filter((player) => !player.answered).map((player) => player.userName),
      [players[4]!.name],
    );
    assertNothingRevealed(view, "card 15 open");
    // No new scores either: every total is still nought.
    assert.deepEqual(view.standings.map((standing) => standing.totalPoints), [0, 0, 0, 0, 0]);
    // The choice is printed on the card; beyond the card itself, nobody's pick is shown.
    assert.equal(JSON.stringify({ ...view, round: { ...view.round, question: null } }).includes(wrong), false);
  });

  it("comes back to the same card and the same count after a refresh", async () => {
    const first = await hostView();
    const again = await hostView();
    assert.deepEqual(again, first);
    const screen = cardDrawHostScreen(again);
    assert.equal(screen.cardNumber, 15);
    assert.equal(screen.answeredCount, 4);
  });

  it("refuses Reveal before Lock", async () => {
    const res = await step(roundId, "reveal");
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "round_not_locked");
  });

  it("locks with one answer missing, and still shows no answers or scores", async () => {
    const res = await step(roundId, "lock");
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const screen = cardDrawHostScreen(res.body);
    assert.equal(screen.stage, "locked");
    assert.equal(screen.cardNumber, 15);
    assert.equal(screen.answeredCount, 4);
    assert.equal(screen.missingCount, 1);
    assert.equal(screen.board, null);
    assertNothingRevealed(res.body, "card 15 locked");
    // The missing player is too late now.
    const late = await send(players[4]!, game, roundId, { answer: FESTIVAL_RIGHT });
    assert.equal(late.status, 409);
    assert.equal(late.body.code, "answers_locked");
    beforeReveal = await hostView();
    assert.equal(cardDrawHostScreen(beforeReveal).stage, "locked");
  });

  it("reveals name, response, points, total and rank together — and the same on a second tap", async () => {
    const first = await step(roundId, "reveal");
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const second = await step(roundId, "reveal");
    assert.equal(second.status, 200, JSON.stringify(second.body));
    assert.deepEqual(second.body, first.body);
    // Two more taps arriving together change nothing.
    const [third, fourth] = await Promise.all([step(roundId, "reveal"), step(roundId, "reveal")]);
    assert.deepEqual(third.body, first.body);
    assert.deepEqual(fourth.body, first.body);

    const screen = cardDrawHostScreen(first.body);
    assert.equal(screen.stage, "revealed");
    assert.equal(screen.cardNumber, 15);
    const [marigold, thaddeus, juniper, caspian, ottoline] = players as [Player, Player, Player, Player, Player];
    assert.deepEqual(screen.board, [
      { userId: marigold.userId, userName: marigold.name, answer: FESTIVAL_RIGHT, points: 1, totalPoints: 1, rank: 1 },
      { userId: juniper.userId, userName: juniper.name, answer: FESTIVAL_RIGHT, points: 1, totalPoints: 1, rank: 1 },
      { userId: thaddeus.userId, userName: thaddeus.name, answer: FESTIVAL_WRONG, points: 0, totalPoints: 0, rank: 3 },
      { userId: caspian.userId, userName: caspian.name, answer: null, points: 0, totalPoints: 0, rank: 3 },
      { userId: ottoline.userId, userName: ottoline.name, answer: null, points: 0, totalPoints: 0, rank: 3 },
    ]);
    // The official answer is kept for the final results.
    const keys = allKeys(first.body);
    for (const secret of ["correctAnswer", "alternateAnswers", "explanation"]) assert.equal(keys.has(secret), false, secret);
    assert.equal(first.body.revision, beforeReveal.revision + 1);
  });

  it("keeps the selected number and the totals after a refresh, with each point given once", async () => {
    const view = await hostView();
    const screen = cardDrawHostScreen(view);
    assert.equal(screen.stage, "revealed");
    assert.equal(screen.cardNumber, 15);
    assert.deepEqual(screen.board!.map((row) => [row.points, row.totalPoints]), [[1, 1], [1, 1], [0, 0], [0, 0], [0, 0]]);
    const { rows } = await pool.query<{ total: number; awards: number }>(
      `SELECT (SELECT coalesce(sum(total_score), 0)::int FROM game_participants WHERE game_id = $1) AS total,
              (SELECT count(*)::int FROM card_draw_awards WHERE round_id = $2) AS awards`,
      [game.id, roundId],
    );
    assert.deepEqual(rows[0], { total: 2, awards: 5 });
  });

  it("does not end the game because the highest number was played", async () => {
    const meta = await asHost(host).get(`/api/games/${game.id}`);
    assert.equal(meta.body.status, "active");
    const res = await step(roundId, "draw-next");
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const screen = cardDrawHostScreen(res.body);
    assert.equal(screen.stage, "draw");
    assert.deepEqual(screen.cards, [
      { cardNumber: 2, played: false }, { cardNumber: 7, played: false }, { cardNumber: 15, played: true },
    ]);
    assert.equal(screen.unplayedCards, 2);
    // Totals stay on the screen between cards.
    assert.deepEqual(res.body.standings.map((standing: { totalPoints: number }) => standing.totalPoints).sort(), [0, 0, 0, 1, 1]);
    assert.equal((await asHost(host).get(`/api/games/${game.id}`)).body.status, "active");
  });

  it("will not open 15 a second time", async () => {
    const res = await openCardRes(15);
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "card_already_played");
  });
});

describe("The host's Card Draw screen — 02 after 15, then finishing", () => {
  it("plays 02 with everyone answering, and adds to the totals from 15", async () => {
    const opened = await openCardRes(2);
    assert.equal(opened.status, 201, JSON.stringify(opened.body));
    const roundId = opened.body.round.roundId as number;
    assert.equal(cardDrawHostScreen(opened.body).cardNumber, 2);
    for (const [index, player] of players.entries()) {
      const answer = index === 0 || index === 1 ? LIGHTHOUSE.correctAnswer : "Mossford";
      assert.equal((await send(player, game, roundId, { answer })).status, 201);
    }
    const full = cardDrawHostScreen(await hostView());
    assert.equal(full.answeredCount, 5);
    assert.equal(full.missingCount, 0);

    assert.equal((await step(roundId, "lock")).status, 200);
    const revealed = await step(roundId, "reveal");
    const screen = cardDrawHostScreen(revealed.body);
    const [marigold, thaddeus, juniper] = players as [Player, Player, Player, Player, Player];
    assert.deepEqual(
      screen.board!.slice(0, 3).map((row) => [row.userName, row.answer, row.points, row.totalPoints, row.rank]),
      [
        [marigold.name, LIGHTHOUSE.correctAnswer, 1, 2, 1],
        [thaddeus.name, LIGHTHOUSE.correctAnswer, 1, 1, 2],
        [juniper.name, "Mossford", 0, 1, 2],
      ],
    );
    assert.equal(screen.unplayedCards, 1);
  });

  it("asks before finishing with a card never played, and can finish from the reveal", async () => {
    const unconfirmed = await finish();
    assert.equal(unconfirmed.status, 409, JSON.stringify(unconfirmed.body));
    assert.equal(unconfirmed.body.code, "finish_needs_confirmation");
    assert.equal(unconfirmed.body.unplayedCards, 1);
    assert.equal((await asHost(host).get(`/api/games/${game.id}`)).body.status, "active");
    assert.equal(cardDrawHostScreen(await hostView()).stage, "revealed");

    const confirmed = await finish({ confirmEarlyFinish: true });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    assert.deepEqual(confirmed.body, { gameId: game.id, status: "completed", playedCards: 2, unplayedCards: 1 });
    // A second tap on Finish gets the same answer.
    assert.deepEqual((await finish({ confirmEarlyFinish: true })).body, confirmed.body);
  });

  it("gives the host no score: five players in the results, and no player made for the host", async () => {
    const results = await asHost(host).get(`/api/games/${game.id}/results`);
    assert.equal(results.status, 200, JSON.stringify(results.body));
    assert.deepEqual(
      results.body.participants.map((row: { userName: string; totalScore: number; rank: number }) => [row.userName, row.totalScore, row.rank]),
      [
        [players[0]!.name, 2, 1],
        [players[1]!.name, 1, 2],
        [players[2]!.name, 1, 2],
        [players[3]!.name, 0, 4],
        [players[4]!.name, 0, 4],
      ],
    );
    const { rows } = await pool.query<{ host_user_id: number | null; host_plays_along: boolean; participants: number; awarded: number }>(
      `SELECT g.host_user_id, g.host_plays_along,
              (SELECT count(*)::int FROM game_participants p WHERE p.game_id = g.id) AS participants,
              (SELECT count(DISTINCT user_id)::int FROM card_draw_awards a WHERE a.game_id = g.id) AS awarded
       FROM games g WHERE g.id = $1`,
      [game.id],
    );
    assert.deepEqual(rows[0], { host_user_id: null, host_plays_along: false, participants: 5, awarded: 5 });
    // The host cannot answer along in a Card Draw game at all.
    const tried = await asHost(host).post(`/api/games/${game.id}/host-answer`, { questionId: game.questionIds[0], userAnswer: "Quillhaven" });
    assert.ok(tried.status >= 400, JSON.stringify(tried.body));
  });
});

describe("The host's Card Draw screen — every card played", () => {
  it("stays live on the grid until Finish is tapped, then needs no confirmation", async () => {
    const small = await seedDraft(host.id, LOCAL_DECK.slice(0, 1));
    const deck = await asHost(host).put(`/api/games/${small.id}/card-draw/deck`, {
      enabled: true,
      cards: [{ cardNumber: 18, questionId: small.questionIds[0] }],
    });
    assert.equal(deck.status, 200, JSON.stringify(deck.body));
    const solo = await join(small.code, "solo");
    assert.equal((await asHost(host).patch(`/api/games/${small.id}`, { status: "active", hostPlaysAlong: false })).status, 200);

    const base = `/api/games/${small.id}/card-draw`;
    const opened = await asHost(host).post(`${base}/rounds`, { cardNumber: 18 });
    const roundId = opened.body.round.roundId as number;
    assert.equal((await send(solo, small, roundId, { answer: LIGHTHOUSE.correctAnswer })).status, 201);
    assert.equal((await asHost(host).post(`${base}/rounds/${roundId}/lock`)).status, 200);
    assert.equal((await asHost(host).post(`${base}/rounds/${roundId}/reveal`)).status, 200);
    const away = await asHost(host).post(`${base}/rounds/${roundId}/draw-next`);

    const screen = cardDrawHostScreen(away.body);
    assert.equal(screen.stage, "draw");
    assert.equal(screen.unplayedCards, 0);
    assert.deepEqual(screen.cards, [{ cardNumber: 18, played: true }]);
    assert.equal((await asHost(host).get(`/api/games/${small.id}`)).body.status, "active");

    const done = await asHost(host).post(`${base}/finish`);
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.deepEqual(done.body, { gameId: small.id, status: "completed", playedCards: 1, unplayedCards: 0 });
  });
});

describe("Host & play beside it", () => {
  it("still makes the host a player in an ordinary game, with a score of their own", async () => {
    const ordinary = await seedDraft(host.id, LOCAL_DECK);
    const live = await asHost(host).patch(`/api/games/${ordinary.id}`, { status: "active", hostPlaysAlong: true });
    assert.equal(live.status, 200, JSON.stringify(live.body));
    assert.equal(live.body.playMode, "self_paced");
    assert.equal(live.body.hostPlaysAlong, true);
    assert.equal(typeof live.body.hostUserId, "number");
    assert.equal(live.body.participantCount, 1);

    const answered = await asHost(host).post(`/api/games/${ordinary.id}/host-answer`, {
      questionId: ordinary.questionIds[0], userAnswer: LIGHTHOUSE.correctAnswer,
    });
    assert.ok([200, 201].includes(answered.status), JSON.stringify(answered.body));
    assert.equal(answered.body.isCorrect, true);
    assert.ok(answered.body.totalScore > 0);

    // It is not a Card Draw game: none of the Card Draw host actions apply.
    const none = await asHost(host).get(`/api/games/${ordinary.id}/card-draw/host`);
    assert.equal(none.status, 404);
    assert.equal(none.body.code, "card_draw_not_enabled");
    // And it still ends the ordinary way.
    const ended = await asHost(host).patch(`/api/games/${ordinary.id}`, { status: "completed" });
    assert.equal(ended.status, 200, JSON.stringify(ended.body));
    await pool.query("DELETE FROM users WHERE id = $1", [live.body.hostUserId]);
  });
});
