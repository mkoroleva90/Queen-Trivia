/**
 * Integration tests for two things a Card Draw table needs at the end of the
 * night and when a phone goes missing:
 *
 *   - the grand finale: one card of the deck kept for the end, shown to
 *     everyone, answered aloud and never scored;
 *   - coming back as the same player: a name that is already in the game is
 *     not given to a second player, and only a code the host makes brings
 *     the first one back.
 *
 * Run with:
 *   node --experimental-strip-types --test src/routes/cardDrawFinale.test.ts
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
  throw new Error("DATABASE_URL must be set to run cardDrawFinale.test.ts");
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

// ── Fixtures ─────────────────────────────────────────────────────────────────

const RUN = `${process.pid}_${Date.now()}`;
let codeCount = 0;
/** A room code unique to this run: letters and digits only. */
const roomCode = () => `CG${(codeCount++).toString(36).toUpperCase()}${String(Date.now()).slice(-6)}${String(process.pid % 1000).padStart(3, "0")}`.slice(0, 12);

const TOO_EARLY = "Save this one for the grand finale!";
const LIGHTHOUSE_TOWN = "Quillhaven";
const FINALE_TEXT = "Tell the table your favourite memory of a fictional seaside holiday.";

type Host = { id: number; token: string };
type Player = { userId: number; name: string; cookie: string[] };
type Game = { id: number; code: string };

type ImportCard = {
  cardNumber: number;
  format: "trivia" | "dare" | "predict" | "story";
  prompt: string;
  choices: string[];
  acceptedAnswer: string;
  aliases: string[];
  finale?: boolean;
};

/** Three regular cards with skipped numbers, and a story kept for the end on card 18. */
const DECK: ImportCard[] = [
  {
    cardNumber: 2,
    format: "trivia",
    prompt: "Which fictional town has the tallest lighthouse?",
    choices: ["Mossford", LIGHTHOUSE_TOWN, "Brindlewick"],
    acceptedAnswer: LIGHTHOUSE_TOWN,
    aliases: [],
  },
  {
    cardNumber: 5,
    format: "trivia",
    prompt: "Name the fictional river that runs through Mossford.",
    choices: [],
    acceptedAnswer: "Tarn",
    aliases: [],
  },
  {
    cardNumber: 9,
    format: "dare",
    prompt: "Hop on one foot while naming three fictional towns.",
    choices: [],
    acceptedAnswer: "",
    aliases: [],
  },
  {
    cardNumber: 18,
    format: "story",
    prompt: FINALE_TEXT,
    choices: [],
    acceptedAnswer: "",
    aliases: [],
    finale: true,
  },
];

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
    [`__test__card_finale_${label}_${RUN}@example.test`],
  );
  return { id: rows[0]!.id, token: adminToken(rows[0]!.id) };
}

const gameIds: number[] = [];

/** A draft with no questions, as "write your own" makes one. */
async function seedEmptyDraft(ownerId: number): Promise<Game> {
  const code = roomCode();
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO games (topic, difficulty, question_count, status, access_code, created_by_admin, owner_admin_id, play_mode, host_plays_along)
     VALUES ('Fictional finale night', 'easy', 0, 'waiting', $1, TRUE, $2, 'self_paced', FALSE)
     RETURNING id`,
    [code, ownerId],
  );
  gameIds.push(rows[0]!.id);
  return { id: rows[0]!.id, code };
}

/** A game that is already being played, with one trivia card per number given. */
async function seedLiveGame(ownerId: number, playMode: "card_draw" | "self_paced", cardNumbers: number[]): Promise<Game> {
  const code = roomCode();
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO games (topic, difficulty, question_count, status, access_code, created_by_admin, owner_admin_id, play_mode)
     VALUES ('Fictional card night', 'easy', $1, 'active', $2, TRUE, $3, $4)
     RETURNING id`,
    [cardNumbers.length, code, ownerId, playMode],
  );
  const gameId = rows[0]!.id;
  gameIds.push(gameId);
  for (const [index, cardNumber] of cardNumbers.entries()) {
    const question = await pool.query<{ id: number }>(
      `INSERT INTO questions (game_id, question_text, question_type, correct_answer, options, points, order_index)
       VALUES ($1, $2, 'multiple_choice', $3, $4::jsonb, 1, $5)
       RETURNING id`,
      [
        gameId, `Which fictional town is number ${cardNumber} on the map?`, LIGHTHOUSE_TOWN,
        JSON.stringify({ choices: ["Mossford", LIGHTHOUSE_TOWN, "Brindlewick"] }), index,
      ],
    );
    if (playMode === "card_draw") {
      await pool.query(
        "INSERT INTO card_draw_cards (game_id, card_number, question_id) VALUES ($1, $2, $3)",
        [gameId, cardNumber, question.rows[0]!.id],
      );
    }
  }
  if (playMode === "card_draw") {
    await pool.query("INSERT INTO card_draw_games (game_id, deck_frozen_at) VALUES ($1, now())", [gameId]);
  }
  return { id: gameId, code };
}

const playerName = (label: string) => `__test__cdg_${label}`;

/** The first step of joining, from a phone that has never been in the game. */
const login = (game: Game, name: string, rejoinCode?: string) =>
  request(app).post("/api/auth/login").send({ code: game.code, name, ...(rejoinCode === undefined ? {} : { rejoinCode }) });

/** Join the way a real player does: room code and name, then join. */
async function joinPlayer(game: Game, label: string): Promise<Player> {
  const name = playerName(label);
  const signedIn = await login(game, name);
  assert.equal(signedIn.status, 200, `login failed: ${JSON.stringify(signedIn.body)}`);
  const cookie = signedIn.headers["set-cookie"] as unknown as string[];
  const join = await request(app).post(`/api/games/${game.id}/join`).set("Cookie", cookie);
  assert.equal(join.status, 201, `join failed: ${JSON.stringify(join.body)}`);
  return { userId: signedIn.body.id as number, name, cookie };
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
const asPlayer = (player: { cookie: string[] }) => ({
  get: (path: string) => request(app).get(path).set("Cookie", player.cookie).set("X-Trivia-Role", "player"),
  post: (path: string, body: object = {}) =>
    request(app).post(path).set("Cookie", player.cookie).set("X-Trivia-Role", "player").send(body),
});

const base = (game: Game) => `/api/games/${game.id}/card-draw`;
const round = (game: Game, roundId: number) => `${base(game)}/rounds/${roundId}`;
const openCard = (host: Host, game: Game, cardNumber: number) => asHost(host).post(`${base(game)}/rounds`, { cardNumber });
const startFinale = (host: Host, game: Game) => asHost(host).post(`${base(game)}/finale`);
const hostView = (host: Host, game: Game) => asHost(host).get(`${base(game)}/host`);
const playerView = (player: Player, game: Game) => asPlayer(player).get(`${base(game)}/player`);
const rejoinCodeFor = (host: Host, game: Game, userId: number) =>
  asHost(host).post(`${base(game)}/players/${userId}/rejoin-code`);

/** Everything that scoring writes for a game, to compare before and after. */
async function scoreSnapshot(gameId: number) {
  const one = async (sql: string) => (await pool.query(sql, [gameId])).rows;
  return {
    totals: await one("SELECT user_id, total_score FROM game_participants WHERE game_id = $1 ORDER BY user_id"),
    awards: await one(
      `SELECT a.round_id, a.user_id, a.points, a.is_correct FROM card_draw_awards a
         JOIN card_draw_rounds r ON r.id = a.round_id WHERE r.game_id = $1 ORDER BY a.round_id, a.user_id`,
    ),
    answers: await one(
      "SELECT question_id, user_id, user_answer, is_correct, points_earned FROM answers WHERE game_id = $1 ORDER BY question_id, user_id",
    ),
    rounds: await one("SELECT id, card_id, revealed_at IS NOT NULL AS revealed FROM card_draw_rounds WHERE game_id = $1 ORDER BY id"),
    submissions: await one(
      `SELECT s.round_id, s.user_id FROM card_draw_submissions s
         JOIN card_draw_rounds r ON r.id = s.round_id WHERE r.game_id = $1 ORDER BY s.round_id, s.user_id`,
    ),
  };
}

async function playerCount(gameId: number): Promise<number> {
  const { rows } = await pool.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM game_participants WHERE game_id = $1",
    [gameId],
  );
  return rows[0]!.count;
}

async function usersNamed(name: string): Promise<number> {
  const { rows } = await pool.query<{ count: number }>("SELECT count(*)::int AS count FROM users WHERE name = $1", [name]);
  return rows[0]!.count;
}

after(async () => {
  for (const id of gameIds) await pool.query("DELETE FROM games WHERE id = $1", [id]);
  await pool.query("DELETE FROM users WHERE name ILIKE $1", ["__test__cdg_%"]);
  await pool.query("DELETE FROM admin_accounts WHERE email LIKE $1", [`__test__card_finale_%_${RUN}@example.test`]);
  await pool.end();
});

// ─── The grand finale ────────────────────────────────────────────────────────

describe("Card Draw — the grand finale, from the import to the final standings", () => {
  let owner: Host;
  let otherHost: Host;
  let game: Game;
  let players: Player[];
  let finaleQuestionId: number;
  let beforeFinale: Awaited<ReturnType<typeof scoreSnapshot>>;
  let startedAt: string;

  before(async () => {
    owner = await seedHost("owner");
    otherHost = await seedHost("other");
    game = await seedEmptyDraft(owner.id);
  });

  it("will not import a deck with two finale cards", async () => {
    const draft = await seedEmptyDraft(owner.id);
    const twice = DECK.map((card) => (card.cardNumber === 9 ? { ...card, finale: true } : card));
    const res = await asHost(owner).post(`${base(draft)}/import`, { templateId: "birthday_18", cards: twice });
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(res.body.code, "card_draw_import_invalid");
    assert.deepEqual(
      (res.body.rows as Array<{ cardNumber: number; problems: string[] }>).map((row) => [row.cardNumber, row.problems]),
      [[9, ["finale_duplicate"]], [18, ["finale_duplicate"]]],
    );
    const { rows } = await pool.query("SELECT 1 FROM questions WHERE game_id = $1", [draft.id]);
    assert.equal(rows.length, 0, "nothing was saved");
  });

  it("imports the deck and keeps card 18 as its one finale", async () => {
    const res = await asHost(owner).post(`${base(game)}/import`, { templateId: "birthday_18", cards: DECK });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.finaleCardNumber, 18);
    assert.deepEqual((res.body.cards as Array<{ cardNumber: number }>).map((card) => card.cardNumber), [2, 5, 9, 18]);

    const stored = await pool.query<{ card_number: number; is_finale: boolean; question_id: number; points: number }>(
      `SELECT c.card_number, c.is_finale, c.question_id, q.points FROM card_draw_cards c
         JOIN questions q ON q.id = c.question_id WHERE c.game_id = $1 ORDER BY c.card_number`,
      [game.id],
    );
    assert.deepEqual(stored.rows.map((row) => [row.card_number, row.is_finale]), [[2, false], [5, false], [9, false], [18, true]]);
    finaleQuestionId = stored.rows[3]!.question_id;
  });

  it("lets the host move the finale, clear it and set it back, one card at a time", async () => {
    const deck = await asHost(owner).get(`${base(game)}/deck`);
    const cards = deck.body.cards as Array<{ cardNumber: number; questionId: number }>;
    const save = (extra: object) => asHost(owner).put(`${base(game)}/deck`, { enabled: true, cards, ...extra });
    const finales = async () => (await pool.query<{ card_number: number }>(
      "SELECT card_number FROM card_draw_cards WHERE game_id = $1 AND is_finale ORDER BY card_number",
      [game.id],
    )).rows.map((row) => row.card_number);

    // Left out of the request: the finale stays where it is.
    const kept = await save({});
    assert.equal(kept.status, 200, JSON.stringify(kept.body));
    assert.equal(kept.body.finaleCardNumber, 18);

    const moved = await save({ finaleCardNumber: 9 });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.equal(moved.body.finaleCardNumber, 9);
    assert.deepEqual(await finales(), [9], "the old finale was cleared");

    const cleared = await save({ finaleCardNumber: null });
    assert.equal(cleared.body.finaleCardNumber, null);
    assert.deepEqual(await finales(), []);

    const stray = await save({ finaleCardNumber: 11 });
    assert.equal(stray.status, 400);
    assert.equal(stray.body.code, "finale_not_in_deck");

    const back = await save({ finaleCardNumber: 18 });
    assert.equal(back.body.finaleCardNumber, 18);
    assert.deepEqual(await finales(), [18]);

    // The database itself refuses a second finale in one deck.
    await assert.rejects(
      pool.query("UPDATE card_draw_cards SET is_finale = TRUE WHERE game_id = $1 AND card_number = 9", [game.id]),
      /card_draw_cards_one_finale_per_game/,
    );
  });

  it("shows the lobby the regular cards and the finale's number apart", async () => {
    players = [];
    for (const label of ["marigold", "thaddeus", "juniper", "caspian", "ottoline"]) {
      players.push(await joinPlayer(game, label));
    }
    const lobby = await asHost(owner).get(`${base(game)}/lobby`);
    assert.equal(lobby.status, 200, JSON.stringify(lobby.body));
    assert.deepEqual(lobby.body.cardNumbers, [2, 5, 9]);

    // Before the game starts the host can open and edit the finale's question.
    const editor = await asHost(owner).get(`/api/games/${game.id}/questions`);
    assert.equal((editor.body as Array<{ id: number }>).some((question) => question.id === finaleQuestionId), true);
    assert.equal(lobby.body.finaleCardNumber, 18);
    assert.equal(lobby.body.deckReady, true);
    assert.equal(JSON.stringify(lobby.body).includes(FINALE_TEXT), false);
  });

  it("starts the game with the finale off the grid and nothing about it on a phone", async () => {
    const started = await asHost(owner).patch(`/api/games/${game.id}`, { status: "active", hostPlaysAlong: false });
    assert.equal(started.status, 200, JSON.stringify(started.body));

    const host = await hostView(owner, game);
    assert.equal(host.status, 200, JSON.stringify(host.body));
    assert.deepEqual((host.body.cards as Array<{ cardNumber: number }>).map((card) => card.cardNumber), [2, 5, 9]);
    assert.deepEqual(host.body.finale, { cardNumber: 18, ready: false, startedAt: null, question: null });

    const phone = await playerView(players[0]!, game);
    assert.equal(phone.body.finale, null);
    assert.equal(JSON.stringify([host.body, phone.body]).includes(FINALE_TEXT), false);
  });

  it("says to save the finale for later when its number is opened early, and shows no question", async () => {
    const early = await openCard(owner, game, 18);
    assert.equal(early.status, 409, JSON.stringify(early.body));
    assert.deepEqual(early.body, { error: TOO_EARLY, code: "finale_too_early" });

    const button = await startFinale(owner, game);
    assert.equal(button.status, 409);
    assert.deepEqual(button.body, { error: TOO_EARLY, code: "finale_too_early" });

    const { rows } = await pool.query("SELECT 1 FROM card_draw_rounds WHERE game_id = $1", [game.id]);
    assert.equal(rows.length, 0, "no round was opened");
    const state = await pool.query<{ finale_started_at: Date | null; phase: string }>(
      "SELECT finale_started_at, phase FROM card_draw_games WHERE game_id = $1",
      [game.id],
    );
    assert.equal(state.rows[0]!.finale_started_at, null);
    assert.equal(state.rows[0]!.phase, "waiting_for_draw");
  });

  it("is for the game's host only", async () => {
    assert.equal((await asPlayer(players[0]!).post(`${base(game)}/finale`)).status, 403);
    assert.equal((await request(app).post(`${base(game)}/finale`)).status, 403);
    const stranger = await startFinale(otherHost, game);
    assert.ok([403, 404].includes(stranger.status), `another host got ${stranger.status}`);
  });

  it("plays every regular card, and only then offers the finale", async () => {
    // Card 02: everyone picks the right town. Card 05: everyone types the river.
    for (const [cardNumber, answer] of [[2, LIGHTHOUSE_TOWN], [5, "Tarn"]] as const) {
      const opened = await openCard(owner, game, cardNumber);
      assert.equal(opened.status, 201, JSON.stringify(opened.body));
      const roundId = opened.body.round.roundId as number;
      for (const player of players) {
        const sent = await asPlayer(player).post(`${round(game, roundId)}/submissions`, { answer });
        assert.equal(sent.status, 201, JSON.stringify(sent.body));
      }
      assert.equal((await asHost(owner).post(`${round(game, roundId)}/lock`)).status, 200);
      assert.equal((await asHost(owner).post(`${round(game, roundId)}/reveal`)).status, 200);
      assert.equal((await asHost(owner).post(`${round(game, roundId)}/draw-next`)).status, 200);
      assert.equal((await hostView(owner, game)).body.finale.ready, false, `after card ${cardNumber}`);
    }

    // Card 09, the last regular card: the first player does the dare for five.
    const dare = await openCard(owner, game, 9);
    const dareRoundId = dare.body.round.roundId as number;
    const awarded = await asHost(owner).post(`${round(game, dareRoundId)}/award`, { userId: players[0]!.userId, points: 5 });
    assert.equal(awarded.status, 200, JSON.stringify(awarded.body));

    // Its results are still on the screen: the finale waits for "next".
    const showing = await hostView(owner, game);
    assert.equal(showing.body.phase, "revealed");
    assert.equal(showing.body.finale.ready, false);
    assert.equal((await playerView(players[1]!, game)).body.finale, null);
    assert.equal((await startFinale(owner, game)).status, 409);

    assert.equal((await asHost(owner).post(`${round(game, dareRoundId)}/draw-next`)).status, 200);
    const ready = await hostView(owner, game);
    assert.deepEqual(ready.body.finale, { cardNumber: 18, ready: true, startedAt: null, question: null });
    assert.equal(ready.body.phase, "waiting_for_draw");
    assert.equal(ready.body.round, null);

    // Phones are told the finale is next, and nothing about what it asks.
    for (const player of players) {
      const phone = await playerView(player, game);
      assert.deepEqual(phone.body.finale, { started: false, question: null });
    }

    // The game has not ended by itself.
    const stored = await pool.query<{ status: string }>("SELECT status FROM games WHERE id = $1", [game.id]);
    assert.equal(stored.rows[0]!.status, "active");

    beforeFinale = await scoreSnapshot(game.id);
    assert.deepEqual(
      beforeFinale.totals.map((row) => row.total_score),
      players.map((player, index) => (index === 0 ? 7 : 2)),
    );
    assert.equal(beforeFinale.rounds.length, 3);
  });

  it("starts the finale for everyone, with the question and nothing to answer or score", async () => {
    const started = await startFinale(owner, game);
    assert.equal(started.status, 200, JSON.stringify(started.body));
    startedAt = started.body.finale.startedAt as string;
    assert.ok(startedAt);
    assert.equal(started.body.finale.ready, false);
    assert.equal(started.body.finale.cardNumber, 18);
    assert.equal(started.body.finale.question.questionText, FINALE_TEXT);
    assert.equal(started.body.phase, "waiting_for_draw");
    assert.equal(started.body.round, null);
    assert.deepEqual((started.body.cards as Array<{ cardNumber: number }>).map((card) => card.cardNumber), [2, 5, 9]);

    for (const player of players) {
      const phone = await playerView(player, game);
      assert.equal(phone.status, 200);
      assert.equal(phone.body.finale.started, true);
      assert.equal(phone.body.finale.question.questionText, FINALE_TEXT);
      assert.equal(phone.body.round, null);
      assert.equal(phone.body.phase, "waiting_for_draw");
      assert.equal("correctAnswer" in phone.body.finale.question, false);
    }
  });

  it("changes nothing when the finale is started again, by the button or by its number", async () => {
    const again = await startFinale(owner, game);
    assert.equal(again.status, 200);
    assert.equal(again.body.finale.startedAt, startedAt);

    const byNumber = await openCard(owner, game, 18);
    assert.equal(byNumber.status, 201, JSON.stringify(byNumber.body));
    assert.equal(byNumber.body.finale.startedAt, startedAt);
    assert.equal(byNumber.body.round, null);
  });

  it("opens no round for the finale, so nothing can be sent, awarded or scored", async () => {
    assert.deepEqual(await scoreSnapshot(game.id), beforeFinale);
    const finaleRounds = await pool.query(
      `SELECT 1 FROM card_draw_rounds r JOIN card_draw_cards c ON c.id = r.card_id
        WHERE r.game_id = $1 AND c.is_finale`,
      [game.id],
    );
    assert.equal(finaleRounds.rows.length, 0);

    // The rounds that were played are closed: an answer or an award for one
    // of them is refused, and there is no other round to aim at.
    const lastRoundId = beforeFinale.rounds[2]!.id as number;
    const sent = await asPlayer(players[1]!).post(`${round(game, lastRoundId)}/submissions`, { answer: "anything" });
    assert.ok(sent.status >= 400, `a late answer got ${sent.status}`);
    const awarded = await asHost(owner).post(`${round(game, lastRoundId)}/award`, { userId: players[1]!.userId, points: 5 });
    assert.ok(awarded.status >= 400 || awarded.body.finale, `a second award got ${awarded.status}`);
    assert.deepEqual(await scoreSnapshot(game.id), beforeFinale);
  });

  it("lets a phone that joins during the finale land on it, without a score", async () => {
    const late = await joinPlayer(game, "peregrine");
    const phone = await playerView(late, game);
    assert.equal(phone.status, 200, JSON.stringify(phone.body));
    assert.equal(phone.body.finale.started, true);
    assert.equal(phone.body.finale.question.questionText, FINALE_TEXT);
    const totals = (await scoreSnapshot(game.id)).totals;
    assert.deepEqual(totals.filter((row) => row.user_id !== late.userId), beforeFinale.totals);
    assert.equal(totals.find((row) => row.user_id === late.userId)!.total_score, 0);
  });

  it("reveals final standings that the finale has not touched", async () => {
    const finished = await asHost(owner).post(`${base(game)}/finish`, {});
    assert.equal(finished.status, 200, JSON.stringify(finished.body));

    const after = await scoreSnapshot(game.id);
    assert.deepEqual(after.awards, beforeFinale.awards);
    assert.deepEqual(after.answers, beforeFinale.answers);
    assert.deepEqual(after.rounds, beforeFinale.rounds);

    const results = await asHost(owner).get(`/api/games/${game.id}/results`);
    assert.equal(results.status, 200, JSON.stringify(results.body));
    // Three cards were played. The finale is not a fourth.
    assert.equal(results.body.totalQuestions, 3);
    const byUser = new Map((results.body.participants as Array<{ userId: number; totalScore: number; rank: number }>)
      .map((row) => [row.userId, row]));
    assert.equal(byUser.get(players[0]!.userId)!.totalScore, 7);
    assert.equal(byUser.get(players[0]!.userId)!.rank, 1);
    for (const player of players.slice(1)) {
      assert.equal(byUser.get(player.userId)!.totalScore, 2);
      assert.equal(byUser.get(player.userId)!.rank, 2);
    }
  });

  it("leaves the finale out of a player's review, the question statistics and the export", async () => {
    const review = await asPlayer(players[1]!).get(`/api/games/${game.id}/questions`);
    assert.equal(review.status, 200, JSON.stringify(review.body));
    const reviewed = (review.body as Array<{ id: number }>).map((question) => question.id);
    assert.equal(reviewed.length, 3);
    assert.equal(reviewed.includes(finaleQuestionId), false);

    const stats = await asHost(owner).get(`/api/games/${game.id}/questions/stats`);
    assert.equal(stats.status, 200, JSON.stringify(stats.body));
    assert.equal((stats.body as Array<{ id: number }>).length, 3);
    assert.equal((stats.body as Array<{ id: number }>).some((question) => question.id === finaleQuestionId), false);

    const csv = await asHost(owner).get(`/api/games/${game.id}/results/export.csv`);
    assert.equal(csv.status, 200);
    assert.equal(csv.text.includes(FINALE_TEXT), false);

    // The host's own review of the finished game leaves it out too.
    const hostReview = await asHost(owner).get(`/api/games/${game.id}/questions`);
    assert.equal(hostReview.status, 200);
    assert.equal((hostReview.body as Array<{ id: number }>).length, 3);
    assert.equal((hostReview.body as Array<{ id: number }>).some((question) => question.id === finaleQuestionId), false);
  });
});

describe("Card Draw — a deck with no finale plays as before", () => {
  let owner: Host;
  let game: Game;
  let player: Player;

  before(async () => {
    owner = await seedHost("plain");
    game = await seedLiveGame(owner.id, "card_draw", [4]);
    player = await joinPlayer(game, "linnet");
  });

  it("has no finale on either screen and none to start", async () => {
    assert.equal((await hostView(owner, game)).body.finale, null);
    assert.equal((await playerView(player, game)).body.finale, null);
    const res = await startFinale(owner, game);
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.equal(res.body.code, "finale_not_found");
  });

  it("still has none once every card is played", async () => {
    const opened = await openCard(owner, game, 4);
    const roundId = opened.body.round.roundId as number;
    await asPlayer(player).post(`${round(game, roundId)}/submissions`, { answer: LIGHTHOUSE_TOWN });
    await asHost(owner).post(`${round(game, roundId)}/lock`);
    await asHost(owner).post(`${round(game, roundId)}/reveal`);
    assert.equal((await asHost(owner).post(`${round(game, roundId)}/draw-next`)).status, 200);
    assert.equal((await hostView(owner, game)).body.finale, null);
    assert.equal((await playerView(player, game)).body.finale, null);
    const finished = await asHost(owner).post(`${base(game)}/finish`, {});
    assert.equal(finished.status, 200, JSON.stringify(finished.body));
  });
});

// ─── Coming back as the same player ──────────────────────────────────────────

describe("Card Draw — a name already in the game, and the host's rejoin code", () => {
  let owner: Host;
  let otherHost: Host;
  let game: Game;
  let marigold: Player;
  let thaddeus: Player;

  before(async () => {
    owner = await seedHost("rejoin");
    otherHost = await seedHost("rejoin_other");
    game = await seedLiveGame(owner.id, "card_draw", [3, 6]);
    marigold = await joinPlayer(game, "Marigold");
    thaddeus = await joinPlayer(game, "Thaddeus");
  });

  it("does not make a second player from the same name on another phone", async () => {
    for (const typed of [marigold.name, marigold.name.toUpperCase(), `  ${marigold.name.replace("_Marigold", "_marigold")}  `]) {
      const res = await login(game, typed);
      assert.equal(res.status, 409, `${typed}: ${JSON.stringify(res.body)}`);
      assert.equal(res.body.code, "name_in_use");
      assert.equal(res.headers["set-cookie"], undefined, "nobody was signed in");
    }
    assert.equal(await playerCount(game.id), 2);
    assert.equal(await usersNamed(marigold.name), 1);
  });

  it("never signs anyone in as that player on the name alone, or on a made-up code", async () => {
    for (const guess of ["000000", "123456", "", "      "]) {
      const res = await login(game, marigold.name, guess);
      assert.ok([403, 409].includes(res.status), `${guess}: ${res.status}`);
      assert.equal(res.headers["set-cookie"], undefined);
      assert.equal(res.body.id, undefined);
    }
    assert.equal(await playerCount(game.id), 2);
  });

  it("still lets a new name in, and the same phone back in as itself", async () => {
    const newcomer = await joinPlayer(game, "Juniper");
    assert.equal(await playerCount(game.id), 3);

    // The same phone, the same session: the same player, however often.
    const again = await request(app).post("/api/auth/login").set("Cookie", newcomer.cookie).send({ code: game.code, name: newcomer.name });
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.equal(again.body.id, newcomer.userId);
    const joined = await request(app).post(`/api/games/${game.id}/join`).set("Cookie", newcomer.cookie);
    assert.ok([200, 201].includes(joined.status));
    assert.equal(await playerCount(game.id), 3);
  });

  it("gives a rejoin code to the game's host only", async () => {
    assert.equal((await asPlayer(thaddeus).post(`${base(game)}/players/${marigold.userId}/rejoin-code`)).status, 403);
    assert.equal((await request(app).post(`${base(game)}/players/${marigold.userId}/rejoin-code`)).status, 403);
    const stranger = await rejoinCodeFor(otherHost, game, marigold.userId);
    assert.ok([403, 404].includes(stranger.status), `another host got ${stranger.status}`);
    const nobody = await rejoinCodeFor(owner, game, 2147483000);
    assert.equal(nobody.status, 404);
    assert.equal(nobody.body.code, "player_not_found");
    const { rows } = await pool.query("SELECT 1 FROM card_draw_rejoin_codes WHERE game_id = $1", [game.id]);
    assert.equal(rows.length, 0);
  });

  it("brings the player back with the host's code: the same player, the same score, once", async () => {
    await pool.query("UPDATE game_participants SET total_score = 4 WHERE game_id = $1 AND user_id = $2", [game.id, marigold.userId]);

    const made = await rejoinCodeFor(owner, game, marigold.userId);
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.match(made.body.code, /^\d{6}$/);
    assert.equal(made.body.name, marigold.name);
    assert.equal(made.body.userId, marigold.userId);
    assert.equal(made.headers["cache-control"], "no-store");

    // Only a hash is kept.
    const stored = await pool.query<{ code_hash: string }>(
      "SELECT code_hash FROM card_draw_rejoin_codes WHERE game_id = $1 AND user_id = $2",
      [game.id, marigold.userId],
    );
    assert.match(stored.rows[0]!.code_hash, /^[0-9a-f]{64}$/);
    assert.equal(stored.rows[0]!.code_hash.includes(made.body.code), false);

    // The code is for that player: it does nothing with another player's name.
    const wrongName = await login(game, thaddeus.name, made.body.code);
    assert.equal(wrongName.status, 403);

    // Typed with a space in the middle and the name in another case.
    const typed = `${made.body.code.slice(0, 3)} ${made.body.code.slice(3)}`;
    const back = await login(game, marigold.name.toLowerCase(), typed);
    assert.equal(back.status, 200, JSON.stringify(back.body));
    assert.equal(back.body.id, marigold.userId);
    assert.equal(back.body.name, marigold.name);
    const cookie = back.headers["set-cookie"] as unknown as string[];

    const joined = await request(app).post(`/api/games/${game.id}/join`).set("Cookie", cookie);
    assert.ok([200, 201].includes(joined.status), JSON.stringify(joined.body));
    assert.equal(await playerCount(game.id), 3, "no player was added");
    assert.equal(await usersNamed(marigold.name), 1);

    // The new phone sees the game as that player.
    const view = await asPlayer({ cookie }).get(`${base(game)}/player`);
    assert.equal(view.status, 200, JSON.stringify(view.body));
    const total = await pool.query<{ total_score: number }>(
      "SELECT total_score FROM game_participants WHERE game_id = $1 AND user_id = $2",
      [game.id, marigold.userId],
    );
    assert.equal(total.rows[0]!.total_score, 4);

    // A code works once.
    const reused = await login(game, marigold.name, made.body.code);
    assert.equal(reused.status, 403);
    assert.equal(reused.body.code, "rejoin_code_invalid");
  });

  it("refuses a code that is too old", async () => {
    const made = await rejoinCodeFor(owner, game, thaddeus.userId);
    await pool.query(
      "UPDATE card_draw_rejoin_codes SET expires_at = now() - interval '1 second' WHERE game_id = $1 AND user_id = $2",
      [game.id, thaddeus.userId],
    );
    const late = await login(game, thaddeus.name, made.body.code);
    assert.equal(late.status, 403);
    assert.equal(late.body.code, "rejoin_code_invalid");
  });

  it("stops a code after five wrong tries, and a new code replaces it", async () => {
    const made = await rejoinCodeFor(owner, game, thaddeus.userId);
    const wrong = made.body.code === "111111" ? "222222" : "111111";
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const res = await login(game, thaddeus.name, wrong);
      assert.equal(res.status, 403);
    }
    const tries = await pool.query<{ failed_attempts: number }>(
      "SELECT failed_attempts FROM card_draw_rejoin_codes WHERE game_id = $1 AND user_id = $2",
      [game.id, thaddeus.userId],
    );
    assert.equal(tries.rows[0]!.failed_attempts, 5);

    // Even the right code is now refused.
    const spent = await login(game, thaddeus.name, made.body.code);
    assert.equal(spent.status, 403);

    const fresh = await rejoinCodeFor(owner, game, thaddeus.userId);
    assert.equal(fresh.status, 201);
    const rows = await pool.query("SELECT 1 FROM card_draw_rejoin_codes WHERE game_id = $1 AND user_id = $2", [game.id, thaddeus.userId]);
    assert.equal(rows.rows.length, 1, "one code per player");
    const back = await login(game, thaddeus.name, fresh.body.code);
    assert.equal(back.status, 200, JSON.stringify(back.body));
    assert.equal(back.body.id, thaddeus.userId);
    assert.equal(await playerCount(game.id), 3);
  });

  it("makes no code once the game is over", async () => {
    await pool.query("UPDATE games SET status = 'completed' WHERE id = $1", [game.id]);
    const res = await rejoinCodeFor(owner, game, marigold.userId);
    assert.equal(res.status, 409, JSON.stringify(res.body));
  });
});

describe("A regular quiz — names are still only labels", () => {
  it("lets two phones use the same name, as before, and has no rejoin codes", async () => {
    const owner = await seedHost("regular");
    const game = await seedLiveGame(owner.id, "self_paced", [1]);
    const first = await login(game, playerName("Wren"));
    const second = await login(game, playerName("Wren"));
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(second.status, 200, JSON.stringify(second.body));
    assert.notEqual(first.body.id, second.body.id);

    const code = await rejoinCodeFor(owner, game, first.body.id as number);
    assert.equal(code.status, 404);
    assert.equal(code.body.code, "card_draw_not_enabled");
  });
});
