/**
 * Integration tests for what a player's phone is told in a Card Draw game:
 * one card at a time, the player's own answer or pass, and — only once the
 * host reveals the card — the player's own award and total. Two separate
 * player sessions play all three kinds of card.
 *
 * Run with:
 *   node --experimental-strip-types --test src/routes/cardDrawPlayer.test.ts
 * (Requires dist/app.mjs — run `pnpm run build` first — and a DATABASE_URL
 * pointing at a disposable database with every migration applied.)
 * All names and content are fictional.
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import request from "supertest";
import pg from "pg";
import { cardDrawPlayerScreen } from "../../../../lib/card-draw-sync/src/index.ts";
import { LOCAL_DECK, LOCAL_TRIVIA_CARDS, type LocalCard } from "../../scripts/cardDrawLocalDeck.ts";

process.env.SESSION_SECRET = "test-secret-for-unit-tests-32chars!!";
process.env.CARD_DRAW_SETUP_ENABLED = "true";
process.env.CARD_DRAW_LAUNCH_ENABLED = "true";

const { default: app } = await import("../../dist/app.mjs") as {
  default: import("express").Express;
};

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be set to run cardDrawPlayer.test.ts");
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

// ── Fixtures ─────────────────────────────────────────────────────────────────

const RUN = `${process.pid}_${Date.now()}`;
let codeCounter = 0;
function roomCode(): string {
  codeCounter += 1;
  return `CP${String(Date.now()).slice(-5)}${String(process.pid % 1000).padStart(3, "0")}${String(codeCounter).padStart(2, "0")}`.slice(0, 12);
}

type Host = { id: number; token: string };
type Player = { userId: number; name: string; cookie: string[] };
type Game = { id: number; code: string; questionIds: number[] };
type View = {
  gameId: number;
  revision: number;
  phase: string;
  round: null | {
    roundId: number;
    roundNumber: number;
    cardNumber: number;
    cardKind: string;
    question: null | { questionText: string; questionType: string; options: Record<string, unknown> | null; imageUrl: string | null };
    submittedAnswer: string | null;
    performance: null | { performerName: string | null; isPerformer: boolean; points: number | null };
    result: null | { points: number; totalScore: number };
    standings: null | Array<{ rank: number; name: string; points: number; isYou: boolean }>;
  };
};

type Trivia = typeof LOCAL_TRIVIA_CARDS[number];
const [LIGHTHOUSE, BAKER, FESTIVALS] = LOCAL_TRIVIA_CARDS as [Trivia, Trivia, Trivia];
const BAKER_ALIAS = (BAKER.options.alternateAnswers as string[])[0]!;
const FESTIVAL_CHOICES = FESTIVALS.options.choices as string[];
const FESTIVAL_WRONG = FESTIVAL_CHOICES.find((choice) => choice !== FESTIVALS.correctAnswer)!;
/** The deck's dare card: performed at the table and awarded by the host. */
const DARE = LOCAL_DECK.find((card) => card.questionType === "dare")!;

function adminToken(adminAccountId: number): string {
  const encoded = Buffer.from(JSON.stringify({ role: "admin", adminAccountId, iat: Date.now() })).toString("base64url");
  const signature = crypto.createHmac("sha256", process.env.SESSION_SECRET!).update(encoded).digest("base64url");
  return `${encoded}.${signature}`;
}

async function seedHost(): Promise<Host> {
  const { rows } = await pool.query<{ id: number }>(
    "INSERT INTO admin_accounts (email, email_verified, display_name) VALUES ($1, TRUE, $2) RETURNING id",
    [`__test__card_player_${RUN}@example.test`, "__test__cpl_host"],
  );
  return { id: rows[0]!.id, token: adminToken(rows[0]!.id) };
}

const gameIds: number[] = [];

async function seedDraft(ownerId: number, deck: LocalCard[]): Promise<Game> {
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
      [gameId, card.questionText, card.questionType, card.correctAnswer, card.options === null ? null : JSON.stringify(card.options), index],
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
  const name = `__test__cpl_${label}`;
  const login = await request(app).post("/api/auth/login").send({ code, name });
  assert.equal(login.status, 200, `login failed: ${JSON.stringify(login.body)}`);
  const cookie = login.headers["set-cookie"] as unknown as string[];
  const joined = await request(app).post(`/api/games/${login.body.gameId}/join`).set("Cookie", cookie);
  assert.ok([200, 201].includes(joined.status), `join failed: ${JSON.stringify(joined.body)}`);
  return { userId: login.body.id as number, name, cookie };
}

async function view(player: Player, game: Game): Promise<View> {
  const res = await asPlayer(player).get(`/api/games/${game.id}/card-draw/player`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body as View;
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

/** Everything a phone may ever be sent about a card, and nothing else. */
const VIEW_KEYS = ["gameId", "revision", "phase", "round", "finale"];
const ROUND_KEYS = ["roundId", "roundNumber", "cardNumber", "cardKind", "question", "submittedAnswer", "predictedAnswer", "prediction", "performance", "result", "standings"];
/** One line of the standings a phone is sent once a card is revealed: no id, and nothing anyone answered. */
const STANDING_KEYS = ["rank", "name", "points", "isYou"];
const NEVER_ON_A_PHONE = [
  "correctAnswer", "alternateAnswers", "rubric", "isCorrect", "results", "submissions",
  "userId", "userName", "totalPoints", "explanation", "factCheckUrl",
];

/** The stage both apps would show for this snapshot. */
const stage = (snapshot: View, status = "active") => cardDrawPlayerScreen(snapshot, status).stage;

function assertPhoneSafe(snapshot: View, label: string): void {
  assert.deepEqual(Object.keys(snapshot).sort(), [...VIEW_KEYS].sort(), label);
  if (snapshot.round) assert.deepEqual(Object.keys(snapshot.round).sort(), [...ROUND_KEYS].sort(), label);
  const keys = allKeys(snapshot);
  for (const key of NEVER_ON_A_PHONE) assert.equal(keys.has(key), false, `${label}: "${key}" was sent to a phone`);
  if (snapshot.round?.result) {
    assert.deepEqual(Object.keys(snapshot.round.result).sort(), ["points", "totalScore"], label);
    assert.equal(snapshot.phase, "revealed", `${label}: an award was sent before the reveal`);
  }
  // The standings: none before the reveal. After it, a rank, a name and a
  // total for each player, with this phone's own line marked, and no more.
  if (snapshot.round && snapshot.phase !== "revealed") {
    assert.equal(snapshot.round.standings, null, `${label}: standings were sent before the reveal`);
  }
  for (const line of snapshot.round?.standings ?? []) {
    assert.deepEqual(Object.keys(line).sort(), [...STANDING_KEYS].sort(), label);
  }
  if (snapshot.round?.standings) {
    assert.equal(snapshot.round.standings.filter((line) => line.isYou).length, 1, `${label}: exactly one line is this phone's own`);
  }
}

let host: Host;
let game: Game;
let wren: Player;
let tom: Player;

before(async () => {
  host = await seedHost();
  game = await seedDraft(host.id, [...LOCAL_TRIVIA_CARDS, DARE]);
  const [a, b, c, d] = game.questionIds;
  const deck = await asHost(host).put(`/api/games/${game.id}/card-draw/deck`, {
    enabled: true,
    cards: [
      { cardNumber: LIGHTHOUSE.cardNumber, questionId: a },
      { cardNumber: BAKER.cardNumber, questionId: b },
      { cardNumber: FESTIVALS.cardNumber, questionId: c },
      { cardNumber: DARE.cardNumber, questionId: d },
    ],
  });
  assert.equal(deck.status, 200, JSON.stringify(deck.body));
  // Two phones, two separate sessions.
  wren = await join(game.code, "wren");
  tom = await join(game.code, "tom");
  assert.notEqual(wren.userId, tom.userId);
});

after(async () => {
  for (const id of gameIds) await pool.query("DELETE FROM games WHERE id = $1", [id]);
  await pool.query("DELETE FROM users WHERE name LIKE $1", ["__test__cpl_%"]);
  await pool.query("DELETE FROM admin_accounts WHERE email = $1", [`__test__card_player_${RUN}@example.test`]);
  await pool.end();
});

describe("Card Draw on two phones — before the first card", () => {
  it("waits in the lobby with no card, no questions and no scores", async () => {
    for (const player of [wren, tom]) {
      const snapshot = await view(player, game);
      assertPhoneSafe(snapshot, "lobby");
      assert.equal(snapshot.phase, "waiting_for_draw");
      assert.equal(snapshot.round, null);
      assert.equal(stage(snapshot, "waiting"), "waiting");
    }
  });

  it("still waits once the host starts the game, and is never handed the deck", async () => {
    const live = await asHost(host).patch(`/api/games/${game.id}`, { status: "active", hostPlaysAlong: false });
    assert.equal(live.status, 200, JSON.stringify(live.body));
    assert.equal(live.body.playMode, "card_draw");

    for (const player of [wren, tom]) {
      const snapshot = await view(player, game);
      assert.equal(snapshot.round, null);
      assert.equal(stage(snapshot), "waiting");
      // The page tells the two kinds of game apart from the game itself.
      const meta = await asPlayer(player).get(`/api/games/${game.id}`);
      assert.equal(meta.status, 200);
      assert.equal(meta.body.playMode, "card_draw");
      assert.equal(meta.body.status, "active");
      // The self-paced question list is empty for a Card Draw player.
      const questions = await asPlayer(player).get(`/api/games/${game.id}/questions`);
      assert.equal(questions.status, 200);
      assert.deepEqual(questions.body, []);
    }
  });
});

describe("Card Draw on two phones — card 02, multiple choice", () => {
  let roundId: number;

  it("shows both phones the same card, with its choices and no answer key", async () => {
    roundId = await openCard(host, game, LIGHTHOUSE.cardNumber);
    for (const player of [wren, tom]) {
      const snapshot = await view(player, game);
      assertPhoneSafe(snapshot, "card 02 open");
      assert.equal(stage(snapshot), "open");
      assert.equal(snapshot.round!.roundId, roundId);
      assert.equal(snapshot.round!.cardNumber, 2);
      assert.equal(snapshot.round!.question!.questionType, "multiple_choice");
      assert.equal(snapshot.round!.question!.questionText, LIGHTHOUSE.questionText);
      assert.deepEqual(snapshot.round!.question!.options, { choices: LIGHTHOUSE.options.choices });
      assert.equal(snapshot.round!.submittedAnswer, null);
      assert.equal(snapshot.round!.result, null);
    }
  });

  it("refuses an answer that is not one of the choices, and takes a real one after", async () => {
    const refused = await send(tom, game, roundId, { answer: "Somewhere else entirely" });
    assert.equal(refused.status, 400, JSON.stringify(refused.body));
    assert.equal(refused.body.code, "invalid_answer");
    assert.equal(typeof refused.body.error, "string");
    assert.equal((await view(tom, game)).round!.submittedAnswer, null);
    assert.equal(stage(await view(tom, game)), "open");

    const sent = await send(tom, game, roundId, { answer: "Mossford" });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
  });

  it("gives a receipt and nothing more, and keeps the answer across a refresh", async () => {
    const sent = await send(wren, game, roundId, { answer: LIGHTHOUSE.correctAnswer });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    assert.deepEqual(Object.keys(sent.body).sort(), ["cardNumber", "gameId", "predictedAnswer", "roundId", "submittedAnswer", "submittedAt"]);
    assert.equal(sent.body.submittedAnswer, LIGHTHOUSE.correctAnswer);

    // Refresh, twice: the same receipt each time, and no award yet.
    for (let refresh = 0; refresh < 2; refresh += 1) {
      const snapshot = await view(wren, game);
      assertPhoneSafe(snapshot, "card 02 submitted");
      assert.equal(stage(snapshot), "submitted");
      assert.equal(snapshot.round!.submittedAnswer, LIGHTHOUSE.correctAnswer);
      assert.equal(snapshot.round!.result, null);
    }
    // Scanning the code again on the same phone is the same player with the same answer.
    const login = await request(app).post("/api/auth/login").set("Cookie", wren.cookie).send({ code: game.code });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    assert.equal(login.body.id, wren.userId);
    const rejoined = await request(app).post(`/api/games/${game.id}/join`).set("Cookie", wren.cookie);
    assert.equal(rejoined.body.userId, wren.userId);
    assert.equal((await view(wren, game)).round!.submittedAnswer, LIGHTHOUSE.correctAnswer);
    const { rows } = await pool.query("SELECT 1 FROM game_participants WHERE game_id = $1", [game.id]);
    assert.equal(rows.length, 2);
  });

  it("takes one answer only: a second tap or a changed mind comes back with the first", async () => {
    for (const body of [{ answer: "Brindlewick" }, { answer: LIGHTHOUSE.correctAnswer }, { pass: true }]) {
      const res = await send(wren, game, roundId, body);
      assert.equal(res.status, 409, JSON.stringify(res.body));
      assert.equal(res.body.code, "already_submitted");
      assert.equal(res.body.receipt.submittedAnswer, LIGHTHOUSE.correctAnswer);
    }
    assert.equal((await view(wren, game)).round!.submittedAnswer, LIGHTHOUSE.correctAnswer);
    const { rows } = await pool.query(
      "SELECT 1 FROM card_draw_submissions WHERE round_id = $1 AND user_id = $2",
      [roundId, wren.userId],
    );
    assert.equal(rows.length, 1);
  });

  it("keeps each phone's answer to itself", async () => {
    assert.equal((await view(tom, game)).round!.submittedAnswer, "Mossford");
    assert.equal((await view(wren, game)).round!.submittedAnswer, LIGHTHOUSE.correctAnswer);
  });

  it("locks without scores, then reveals each phone its own award, its total and the standings", async () => {
    await hostStep(host, game, roundId, "lock");
    for (const player of [wren, tom]) {
      const snapshot = await view(player, game);
      assertPhoneSafe(snapshot, "card 02 locked");
      assert.equal(stage(snapshot), "locked");
      assert.equal(snapshot.round!.result, null);
    }
    const late = await send(tom, game, roundId, { answer: LIGHTHOUSE.correctAnswer });
    assert.equal(late.status, 409);

    await hostStep(host, game, roundId, "reveal");
    const forWren = await view(wren, game);
    const forTom = await view(tom, game);
    for (const snapshot of [forWren, forTom]) {
      assertPhoneSafe(snapshot, "card 02 revealed");
      assert.equal(stage(snapshot), "revealed");
    }
    assert.deepEqual(forWren.round!.result, { points: 1, totalScore: 1 });
    assert.equal(forWren.round!.submittedAnswer, LIGHTHOUSE.correctAnswer);
    assert.deepEqual(forTom.round!.result, { points: 0, totalScore: 0 });
    assert.equal(forTom.round!.submittedAnswer, "Mossford");
    // Both phones get the same standings, each with its own line marked.
    assert.deepEqual(forWren.round!.standings, [
      { rank: 1, name: wren.name, points: 1, isYou: true },
      { rank: 2, name: tom.name, points: 0, isYou: false },
    ]);
    assert.deepEqual(forTom.round!.standings, [
      { rank: 1, name: wren.name, points: 1, isYou: false },
      { rank: 2, name: tom.name, points: 0, isYou: true },
    ]);
    // Outside the standings, nothing names the other player.
    const besidesStandings = (snapshot: View) => JSON.stringify({ ...snapshot, round: { ...snapshot.round, standings: null } });
    assert.equal(besidesStandings(forTom).includes(wren.name), false);
    assert.equal(besidesStandings(forWren).includes(tom.name), false);
    // A refresh after the reveal shows the same thing; the point is not given twice.
    assert.deepEqual(await view(wren, game), forWren);
  });

  it("waits for the host: the card stays up until the next draw", async () => {
    assert.equal(stage(await view(wren, game)), "revealed");
    await hostStep(host, game, roundId, "draw-next");
    for (const player of [wren, tom]) {
      const snapshot = await view(player, game);
      assertPhoneSafe(snapshot, "between cards");
      assert.equal(snapshot.round, null);
      assert.equal(stage(snapshot), "waiting");
    }
  });
});

describe("Card Draw on two phones — card 07, short fill-in, and a pass", () => {
  let roundId: number;

  it("opens a new card with nothing carried over from the last one", async () => {
    roundId = await openCard(host, game, BAKER.cardNumber);
    for (const player of [wren, tom]) {
      const snapshot = await view(player, game);
      assertPhoneSafe(snapshot, "card 07 open");
      assert.equal(stage(snapshot), "open");
      assert.equal(snapshot.round!.cardNumber, 7);
      assert.equal(snapshot.round!.question!.questionType, "write_in");
      assert.equal(snapshot.round!.submittedAnswer, null);
      assert.equal(snapshot.round!.result, null);
      // The accepted spellings stay on the server.
      assert.equal(JSON.stringify(snapshot).includes("Plumtree"), false);
    }
  });

  it("will not take an answer for the card that was just put away", async () => {
    const lastRound = roundId - 1;
    const res = await send(wren, game, lastRound, { answer: "Quillhaven" });
    assert.ok([404, 409].includes(res.status), JSON.stringify(res.body));
    assert.equal((await view(wren, game)).round!.submittedAnswer, null);
  });

  it("records a typed answer for one phone and a pass for the other", async () => {
    const typed = await send(wren, game, roundId, { answer: BAKER_ALIAS });
    assert.equal(typed.status, 201, JSON.stringify(typed.body));
    assert.equal(typed.body.submittedAnswer, BAKER_ALIAS);

    const passed = await send(tom, game, roundId, { pass: true });
    assert.equal(passed.status, 201, JSON.stringify(passed.body));
    assert.equal(passed.body.submittedAnswer, "");

    const forTom = await view(tom, game);
    assert.equal(stage(forTom), "submitted");
    assert.equal(forTom.round!.submittedAnswer, "");
    // A pass is final, like an answer.
    const changed = await send(tom, game, roundId, { answer: BAKER.correctAnswer });
    assert.equal(changed.status, 409);
    assert.equal(changed.body.code, "already_submitted");
    assert.equal(changed.body.receipt.submittedAnswer, "");
    // The other phone's typed answer is nowhere in this one's view.
    assert.equal(JSON.stringify(forTom).includes("Plumtree"), false);
  });

  it("reveals a point for the alias and none for the pass, with running totals", async () => {
    await hostStep(host, game, roundId, "lock");
    await hostStep(host, game, roundId, "reveal");
    const forWren = await view(wren, game);
    const forTom = await view(tom, game);
    assertPhoneSafe(forWren, "card 07 revealed");
    assertPhoneSafe(forTom, "card 07 revealed");
    assert.deepEqual(forWren.round!.result, { points: 1, totalScore: 2 });
    assert.deepEqual(forTom.round!.result, { points: 0, totalScore: 0 });
    assert.equal(forTom.round!.submittedAnswer, "");
    // The official answer is still not on a phone that did not type it.
    assert.equal(JSON.stringify(forTom).includes("Plumtree"), false);
    assert.equal(JSON.stringify(forWren).includes(BAKER.correctAnswer), false);
    await hostStep(host, game, roundId, "draw-next");
  });
});

describe("Card Draw on two phones — card 15, a second multiple choice", () => {
  let roundId: number;

  it("hands both phones the same choices and no answer key", async () => {
    roundId = await openCard(host, game, FESTIVALS.cardNumber);
    for (const player of [wren, tom]) {
      const snapshot = await view(player, game);
      assertPhoneSafe(snapshot, "card 15 open");
      assert.equal(snapshot.round!.question!.questionType, "multiple_choice");
      const choices = snapshot.round!.question!.options!.choices as string[];
      assert.deepEqual([...choices].sort(), [...FESTIVAL_CHOICES].sort());
      assert.equal(snapshot.round!.performance, null);
      assert.equal(snapshot.round!.submittedAnswer, null);
      assert.equal(snapshot.round!.result, null);
    }
  });

  it("gives the point for the right choice only, and never shows a phone the right one", async () => {
    assert.equal((await send(wren, game, roundId, { answer: FESTIVAL_WRONG })).status, 201);
    assert.equal((await send(tom, game, roundId, { answer: FESTIVALS.correctAnswer })).status, 201);
    assert.equal((await view(wren, game)).round!.submittedAnswer, FESTIVAL_WRONG);

    await hostStep(host, game, roundId, "lock");
    await hostStep(host, game, roundId, "reveal");
    const forWren = await view(wren, game);
    const forTom = await view(tom, game);
    assertPhoneSafe(forWren, "card 15 revealed");
    assertPhoneSafe(forTom, "card 15 revealed");
    assert.deepEqual(forWren.round!.result, { points: 0, totalScore: 2 });
    assert.deepEqual(forTom.round!.result, { points: 1, totalScore: 1 });
    // The phone that got it wrong is shown its own choice, and nothing marks the right one.
    assert.equal(forWren.round!.submittedAnswer, FESTIVAL_WRONG);
    await hostStep(host, game, roundId, "draw-next");
  });
});

describe("Card Draw on two phones — card 09, a dare", () => {
  let roundId: number;

  it("shows both phones the dare with nothing to answer", async () => {
    roundId = await openCard(host, game, DARE.cardNumber);
    for (const player of [wren, tom]) {
      const snapshot = await view(player, game);
      assertPhoneSafe(snapshot, "card 09 open");
      assert.equal(snapshot.round!.question!.questionType, "dare");
      assert.equal(snapshot.round!.question!.questionText, DARE.questionText);
      assert.equal(snapshot.round!.question!.options, null);
      assert.deepEqual(snapshot.round!.performance, { performerName: null, isPerformer: false, points: null });
      assert.equal(stage(snapshot), "performing");
    }
  });

  it("takes no answer and no pass from a phone", async () => {
    for (const body of [{ answer: "Performed" }, { answer: "done" }, { pass: true }]) {
      const res = await send(tom, game, roundId, body);
      assert.equal(res.status, 409, JSON.stringify(res.body));
      assert.equal(res.body.code, "no_answers_on_card");
    }
    assert.equal((await view(tom, game)).round!.submittedAnswer, null);
    const { rows } = await pool.query("SELECT 1 FROM card_draw_submissions WHERE round_id = $1", [roundId]);
    assert.equal(rows.length, 0);
  });

  it("cannot be awarded from a phone", async () => {
    const res = await asPlayer(tom).post(`${roundPath(game, roundId)}/award`, { userId: tom.userId, points: 5 });
    assert.ok([401, 403].includes(res.status), `${res.status} ${JSON.stringify(res.body)}`);
    assert.equal(stage(await view(tom, game)), "performing");
  });

  it("shows every phone who drew it and the points the host gave", async () => {
    const awarded = await asHost(host).post(`${roundPath(game, roundId)}/award`, { userId: tom.userId, points: 3 });
    assert.equal(awarded.status, 200, JSON.stringify(awarded.body));

    const forWren = await view(wren, game);
    const forTom = await view(tom, game);
    assertPhoneSafe(forWren, "card 09 awarded");
    assertPhoneSafe(forTom, "card 09 awarded");
    assert.equal(stage(forWren), "revealed");
    assert.deepEqual(forTom.round!.performance, { performerName: tom.name, isPerformer: true, points: 3 });
    assert.deepEqual(forTom.round!.result, { points: 3, totalScore: 4 });
    // Wren watched: the award is shown, and Wren's own total does not move.
    assert.deepEqual(forWren.round!.performance, { performerName: tom.name, isPerformer: false, points: 3 });
    assert.deepEqual(forWren.round!.result, { points: 0, totalScore: 2 });
  });
});

describe("Card Draw on two phones — the end of the game", () => {
  it("keeps results closed until the host finishes, then opens them as usual", async () => {
    assert.equal((await asPlayer(wren).get(`/api/games/${game.id}/results`)).status, 409);
    const roundId = (await view(wren, game)).round!.roundId;
    await hostStep(host, game, roundId, "draw-next");

    const finished = await asHost(host).post(`/api/games/${game.id}/card-draw/finish`);
    assert.equal(finished.status, 200, JSON.stringify(finished.body));

    for (const player of [wren, tom]) {
      const meta = await asPlayer(player).get(`/api/games/${game.id}`);
      assert.equal(meta.body.status, "completed");
      assert.equal(stage(await view(player, game), meta.body.status), "completed");
      const results = await asPlayer(player).get(`/api/games/${game.id}/results`);
      assert.equal(results.status, 200, JSON.stringify(results.body));
      assert.deepEqual(
        results.body.participants
          .map((row: { userName: string; totalScore: number; rank: number }) => [row.userName, row.totalScore, row.rank])
          .sort(),
        // Tom's dare was worth three points, which puts Tom first.
        [[wren.name, 2, 2], [tom.name, 4, 1]].sort(),
      );
    }
    // The game is over: nothing more can be sent.
    const late = await send(tom, game, roundId, { answer: "Mossford" });
    assert.ok(late.status >= 400);
  });
});

describe("An ordinary self-paced game beside it", () => {
  it("still hands a player every question at once and scores each answer straight away", async () => {
    const ordinary = await seedDraft(host.id, LOCAL_TRIVIA_CARDS);
    const live = await asHost(host).patch(`/api/games/${ordinary.id}`, { status: "active", hostPlaysAlong: false });
    assert.equal(live.status, 200, JSON.stringify(live.body));
    assert.equal(live.body.playMode, "self_paced");
    const player = await join(ordinary.code, "ordinary");

    const questions = await asPlayer(player).get(`/api/games/${ordinary.id}/questions`);
    assert.equal(questions.status, 200);
    assert.deepEqual(questions.body.map((q: { id: number }) => q.id), ordinary.questionIds);

    // Any order: the last question first, then the first.
    for (const [questionId, answer, points] of [
      [ordinary.questionIds[2]!, FESTIVALS.correctAnswer, true],
      [ordinary.questionIds[0]!, "Mossford", false],
    ] as Array<[number, string, boolean]>) {
      const res = await asPlayer(player).post(`/api/games/${ordinary.id}/answers`, { questionId, userAnswer: answer, timeTaken: 3 });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.equal(res.body.isCorrect, points);
    }
    // It has no Card Draw view at all.
    const none = await asPlayer(player).get(`/api/games/${ordinary.id}/card-draw/player`);
    assert.equal(none.status, 404);
    assert.equal(none.body.code, "card_draw_not_enabled");
  });
});
