/**
 * Integration tests for keeping devices in step with a Card Draw game: what
 * the server tells connected sockets, who it tells, and how a device that
 * missed something catches up.
 *
 * The rules a device follows once it hears something (refetch, ignore stale
 * answers, poll as a fallback, answer once) are tested without a server in
 * lib/card-draw-sync. Here the server's side is tested with real sockets.
 *
 * Run with:
 *   node --experimental-strip-types --test src/routes/cardDrawSync.test.ts
 * (Requires dist/app.mjs — run `pnpm run build` first — and a DATABASE_URL
 * pointing at a disposable database with every migration applied.)
 * All names and content are fictional.
 */

import { createServer } from "node:http";
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import request from "supertest";
import pg from "pg";
import {
  io as createClient,
  type Socket,
} from "../../../trivia-game/node_modules/socket.io-client/build/esm/index.js";

process.env.SESSION_SECRET = "test-secret-for-unit-tests-32chars!!";

const { default: app, initSocket } = await import("../../dist/app.mjs") as {
  default: import("express").Express;
  initSocket: (server: import("node:http").Server) => import("socket.io").Server;
};

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be set to run cardDrawSync.test.ts");
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

// ── Fixtures ─────────────────────────────────────────────────────────────────

const RUN = `${process.pid}_${Date.now()}`;
/** A room code unique to this run: letters and digits only. */
const roomCode = (tag: string) => `CS${tag}${String(Date.now()).slice(-6)}${String(process.pid % 1000).padStart(3, "0")}`.slice(0, 12);

const LIGHTHOUSE_TOWN = "Quillhaven";
const CORRECT_BAKER = "Odessa Plumtree";
const WRONG_BAKER = "Zanzibar Quellfeather";

type Host = { id: number; token: string };
type Player = { userId: number; name: string; cookie: string[] };
type Game = { id: number; code: string };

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
    [`__test__card_sync_${label}_${RUN}@example.test`],
  );
  return { id: rows[0]!.id, token: adminToken(rows[0]!.id) };
}

const gameIds: number[] = [];

/** A live Card Draw game with card 2 (multiple choice) and card 7 (fill-in). */
async function seedGame(code: string, ownerId: number): Promise<Game> {
  const gameRes = await pool.query<{ id: number }>(
    `INSERT INTO games (topic, difficulty, question_count, status, access_code, created_by_admin, owner_admin_id, play_mode)
     VALUES ('Fictional card night', 'easy', 2, 'active', $1, TRUE, $2, 'card_draw')
     RETURNING id`,
    [code, ownerId],
  );
  const gameId = gameRes.rows[0]!.id;
  gameIds.push(gameId);
  const cards = [
    { number: 2, type: "multiple_choice", text: "Which fictional town has the tallest lighthouse?", correct: LIGHTHOUSE_TOWN, options: { choices: ["Mossford", LIGHTHOUSE_TOWN] } },
    { number: 7, type: "write_in", text: "Who is the fictional baker of Brindlewick?", correct: CORRECT_BAKER, options: {} },
  ];
  for (const [index, card] of cards.entries()) {
    const questionRes = await pool.query<{ id: number }>(
      `INSERT INTO questions (game_id, question_text, question_type, correct_answer, options, points, order_index)
       VALUES ($1, $2, $3, $4, $5::jsonb, 1, $6)
       RETURNING id`,
      [gameId, card.text, card.type, card.correct, JSON.stringify(card.options), index],
    );
    await pool.query(
      "INSERT INTO card_draw_cards (game_id, card_number, question_id) VALUES ($1, $2, $3)",
      [gameId, card.number, questionRes.rows[0]!.id],
    );
  }
  await pool.query("INSERT INTO card_draw_games (game_id, deck_frozen_at) VALUES ($1, now())", [gameId]);
  return { id: gameId, code };
}

/** Join the way a real player does: room code, then join. */
async function joinPlayer(game: Game, label: string): Promise<Player> {
  const name = `__test__cds_${label}`;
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
const submit = (player: Player, game: Game, roundId: number, body: object) =>
  asPlayer(player).post(`${round(game, roundId)}/submissions`, body);
const hostView = (host: Host, game: Game) => asHost(host).get(`/api/games/${game.id}/card-draw/host`);
const playerView = (player: Player, game: Game) => asPlayer(player).get(`/api/games/${game.id}/card-draw/player`);

// ── Sockets ──────────────────────────────────────────────────────────────────

type Heard = { event: string; payload: unknown };
/** A connected device and everything the server has sent it. */
type Device = { socket: Socket; heard: Heard[] };

let port: number;
const devices: Device[] = [];

function connectDevice(who: { cookie?: string[]; token?: string }): Promise<Device> {
  return new Promise((resolve, reject) => {
    const socket = createClient(`http://127.0.0.1:${port}`, {
      path: "/api/socket.io",
      transports: ["websocket"],
      extraHeaders: who.cookie ? { Cookie: who.cookie.map((part) => part.split(";")[0]).join("; ") } : undefined,
      auth: who.token ? { token: who.token } : undefined,
      reconnection: false,
      timeout: 2_000,
    });
    const device: Device = { socket, heard: [] };
    socket.onAny((event: string, payload: unknown) => device.heard.push({ event, payload }));
    socket.once("connect", () => {
      devices.push(device);
      resolve(device);
    });
    socket.once("connect_error", reject);
  });
}

/** Ask to join a game's room and wait for the server's answer. */
function joinRoom(device: Device, gameId: unknown): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("game:join was never acknowledged")), 2_000);
    device.socket.emit("game:join", gameId, (joined: boolean) => {
      clearTimeout(timer);
      resolve(joined);
    });
  });
}

async function waitFor(predicate: () => boolean, timeoutMs = 2_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return predicate();
}

/** Long enough for anything the server was going to send to have arrived. */
const quiet = () => new Promise((resolve) => setTimeout(resolve, 200));

const heardOf = (device: Device, event: string) =>
  device.heard.filter((entry) => entry.event === event).map((entry) => entry.payload);

/** Wait until the device has heard `count` of an event, then return them all. */
async function heardAtLeast(device: Device, event: string, count: number): Promise<unknown[]> {
  assert.equal(
    await waitFor(() => heardOf(device, event).length >= count),
    true,
    `expected ${count} × ${event}, heard ${JSON.stringify(device.heard)}`,
  );
  return heardOf(device, event);
}

let httpServer: import("node:http").Server;
let ioServer: import("socket.io").Server;

before(async () => {
  httpServer = createServer(app);
  ioServer = initSocket(httpServer);
  port = await new Promise<number>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(0, "127.0.0.1", () => {
      const address = httpServer.address();
      if (!address || typeof address === "string") reject(new Error("no TCP port"));
      else resolve(address.port);
    });
  });
});

after(async () => {
  for (const device of devices) device.socket.disconnect();
  await new Promise<void>((resolve) => ioServer.close(() => resolve()));
  await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  for (const id of gameIds) await pool.query("DELETE FROM games WHERE id = $1", [id]);
  await pool.query("DELETE FROM users WHERE name LIKE $1", ["__test__cds_%"]);
  await pool.query("DELETE FROM admin_accounts WHERE email LIKE $1", [`__test__card_sync_%_${RUN}@example.test`]);
  await pool.end();
});

// ─── What is announced, and to whom ──────────────────────────────────────────

describe("Card Draw sync — what the server tells connected devices", () => {
  let hostA: Host;
  let hostB: Host;
  let gameA: Game;
  let gameB: Game;
  let wren: Player;
  let odo: Player;
  let pip: Player;
  // Game A: the host screen and two phones. Game B: its host and one phone.
  let screenA: Device;
  let wrenPhone: Device;
  let odoPhone: Device;
  let screenB: Device;
  let pipPhone: Device;
  let roundA: number;

  const everyone = () => [screenA, wrenPhone, odoPhone, screenB, pipPhone];
  const roundEvents = (device: Device) =>
    device.heard.filter((entry) => entry.event.startsWith("round:"));

  before(async () => {
    hostA = await seedHost("host_a");
    hostB = await seedHost("host_b");
    gameA = await seedGame(roomCode("A"), hostA.id);
    gameB = await seedGame(roomCode("B"), hostB.id);
    wren = await joinPlayer(gameA, "wren");
    odo = await joinPlayer(gameA, "odo");
    pip = await joinPlayer(gameB, "pip");

    screenA = await connectDevice({ token: hostA.token });
    wrenPhone = await connectDevice({ cookie: wren.cookie });
    odoPhone = await connectDevice({ cookie: odo.cookie });
    screenB = await connectDevice({ token: hostB.token });
    pipPhone = await connectDevice({ cookie: pip.cookie });
  });

  it("confirms the room to those who belong in it, and to nobody else", async () => {
    assert.equal(await joinRoom(screenA, gameA.id), true);
    assert.equal(await joinRoom(wrenPhone, gameA.id), true);
    assert.equal(await joinRoom(odoPhone, gameA.id), true);
    assert.equal(await joinRoom(screenB, gameB.id), true);
    assert.equal(await joinRoom(pipPhone, gameB.id), true);

    // Another game's host and another game's player are told no.
    assert.equal(await joinRoom(screenB, gameA.id), false);
    assert.equal(await joinRoom(pipPhone, gameA.id), false);
    // Not a game at all.
    assert.equal(await joinRoom(wrenPhone, 0), false);
    assert.equal(await joinRoom(wrenPhone, "everything"), false);

    // Asking again — as a device does on waking — is answered yes at once.
    assert.equal(await joinRoom(wrenPhone, gameA.id), true);
    assert.equal(await joinRoom(screenA, gameA.id), true);

    // Two requests at once get the same answer, and one membership.
    const fresh = await connectDevice({ cookie: wren.cookie });
    assert.deepEqual(await Promise.all([joinRoom(fresh, gameA.id), joinRoom(fresh, gameA.id)]), [true, true]);
    fresh.socket.disconnect();

    // A join sent without asking for an answer still works, as it always has.
    const plain = await connectDevice({ cookie: odo.cookie });
    plain.socket.emit("game:join", gameA.id);
    assert.equal(await waitFor(() => ioServer.sockets.adapter.rooms.get(`game:${gameA.id}`)?.has(plain.socket.id!) ?? false), true);
    plain.socket.disconnect();
  });

  it("opening a card tells everyone in that game: game id and revision, nothing else", async () => {
    const opened = await openCard(hostA, gameA, 7);
    assert.equal(opened.status, 201, JSON.stringify(opened.body));
    roundA = opened.body.round.roundId;

    for (const device of [screenA, wrenPhone, odoPhone]) {
      assert.deepEqual(await heardAtLeast(device, "round:changed", 1), [{ gameId: gameA.id, revision: 1 }]);
    }
    await quiet();
    // The other game's devices hear nothing.
    assert.deepEqual(screenB.heard, []);
    assert.deepEqual(pipPhone.heard, []);
  });

  it("a response tells the host screen only, without saying whose or what", async () => {
    const sent = await submit(wren, gameA, roundA, { answer: CORRECT_BAKER });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));

    assert.deepEqual(await heardAtLeast(screenA, "round:progress", 1), [{ gameId: gameA.id, revision: 2 }]);
    await quiet();
    // The phones — the one that answered included — are told nothing.
    assert.deepEqual(roundEvents(wrenPhone).length, 1);
    assert.deepEqual(roundEvents(odoPhone).length, 1);
    // The self-paced submission event, which names the player, is not used.
    for (const device of everyone()) {
      assert.deepEqual(heardOf(device, "answer:submitted"), []);
      assert.deepEqual(heardOf(device, "answer:graded"), []);
    }
    assert.deepEqual(screenB.heard, []);
    assert.deepEqual(pipPhone.heard, []);
  });

  it("lock, reveal and draw next each announce once; a repeat announces nothing", async () => {
    const steps: Array<[() => Promise<{ status: number }>, number]> = [
      [() => lockRound(hostA, gameA, roundA).then((res) => res), 3],
      [() => revealRound(hostA, gameA, roundA).then((res) => res), 4],
      [() => drawNext(hostA, gameA, roundA).then((res) => res), 5],
    ];
    let announced = 1;
    for (const [step, revision] of steps) {
      assert.equal((await step()).status, 200);
      announced += 1;
      for (const device of [screenA, wrenPhone, odoPhone]) {
        const heard = await heardAtLeast(device, "round:changed", announced);
        assert.deepEqual(heard[heard.length - 1], { gameId: gameA.id, revision });
      }
      // The same tap again changes nothing, so nothing is announced.
      assert.equal((await step()).status, 200);
      await quiet();
      for (const device of [screenA, wrenPhone, odoPhone]) {
        assert.equal(heardOf(device, "round:changed").length, announced);
      }
    }
    assert.deepEqual(screenB.heard, []);
    assert.deepEqual(pipPhone.heard, []);
  });

  it("never puts an answer, a name, a key or an award on the wire", async () => {
    // A whole card has been played: opened, answered, locked, revealed, put away.
    for (const device of everyone()) {
      for (const { event, payload } of roundEvents(device)) {
        assert.deepEqual(Object.keys(payload as object).sort(), ["gameId", "revision"], `${event} carries more than it should`);
      }
      const text = JSON.stringify(device.heard);
      for (const secret of [CORRECT_BAKER, wren.name, odo.name, "points", "isCorrect", "submittedAnswer", "correctAnswer", "results", "standings"]) {
        assert.equal(text.includes(secret), false, `a socket heard "${secret}"`);
      }
    }
    // Only the host screen heard about the response at all.
    assert.equal(heardOf(screenA, "round:progress").length, 1);
    for (const device of [wrenPhone, odoPhone, screenB, pipPhone]) {
      assert.deepEqual(heardOf(device, "round:progress"), []);
    }
  });

  it("keeps two games played at once to their own rooms", async () => {
    const [openedA, openedB] = await Promise.all([
      openCard(hostA, gameA, 2).then((res) => res),
      openCard(hostB, gameB, 2).then((res) => res),
    ]);
    assert.equal(openedA.status, 201, JSON.stringify(openedA.body));
    assert.equal(openedB.status, 201, JSON.stringify(openedB.body));

    // Same card number, separate games, separate revisions.
    for (const device of [screenA, wrenPhone, odoPhone]) {
      const heard = await heardAtLeast(device, "round:changed", 5);
      assert.deepEqual(heard[heard.length - 1], { gameId: gameA.id, revision: 6 });
    }
    for (const device of [screenB, pipPhone]) {
      assert.deepEqual(await heardAtLeast(device, "round:changed", 1), [{ gameId: gameB.id, revision: 1 }]);
    }

    await Promise.all([
      submit(odo, gameA, openedA.body.round.roundId, { answer: LIGHTHOUSE_TOWN }).then((res) => assert.equal(res.status, 201)),
      submit(pip, gameB, openedB.body.round.roundId, { answer: "Mossford" }).then((res) => assert.equal(res.status, 201)),
    ]);
    const progressA = await heardAtLeast(screenA, "round:progress", 2);
    assert.deepEqual(progressA[progressA.length - 1], { gameId: gameA.id, revision: 7 });
    assert.deepEqual(await heardAtLeast(screenB, "round:progress", 1), [{ gameId: gameB.id, revision: 2 }]);

    await quiet();
    for (const device of [screenA, wrenPhone, odoPhone]) {
      assert.equal(device.heard.every((entry) => (entry.payload as { gameId: number }).gameId === gameA.id), true);
    }
    for (const device of [screenB, pipPhone]) {
      assert.equal(device.heard.every((entry) => (entry.payload as { gameId: number }).gameId === gameB.id), true);
    }
  });

  it("Finish puts the revealed card away and still sends the ordinary game-ended event", async () => {
    const roundId = (await hostView(hostA, gameA)).body.round.roundId as number;
    assert.equal((await lockRound(hostA, gameA, roundId)).status, 200);
    assert.equal((await revealRound(hostA, gameA, roundId)).status, 200);
    const before = heardOf(wrenPhone, "round:changed").length;

    const finished = await asHost(hostA).post(`/api/games/${gameA.id}/card-draw/finish`);
    assert.equal(finished.status, 200, JSON.stringify(finished.body));

    for (const device of [screenA, wrenPhone, odoPhone]) {
      assert.deepEqual(await heardAtLeast(device, "game:ended", 1), [{ gameId: gameA.id }]);
      const changed = heardOf(device, "round:changed");
      // Lock, reveal, and the card being put away by Finish.
      assert.equal(changed.length, before + 1);
      assert.deepEqual(changed[changed.length - 1], { gameId: gameA.id, revision: 10 });
    }
    // A second Finish announces nothing more.
    assert.equal((await asHost(hostA).post(`/api/games/${gameA.id}/card-draw/finish`)).status, 200);
    await quiet();
    assert.equal(heardOf(wrenPhone, "game:ended").length, 1);
    assert.deepEqual(heardOf(pipPhone, "game:ended"), []);
    assert.deepEqual(heardOf(screenB, "game:ended"), []);
  });
});

// ─── Missed events, sleeping phones and reconnects ───────────────────────────

describe("Card Draw sync — catching up after missing something", () => {
  let host: Host;
  let game: Game;
  let marigold: Player;
  let thaddeus: Player;
  let roundId: number;
  let revealed: Record<string, unknown>;

  before(async () => {
    host = await seedHost("host_c");
    game = await seedGame(roomCode("C"), host.id);
    marigold = await joinPlayer(game, "marigold");
    thaddeus = await joinPlayer(game, "thaddeus");
  });

  it("a phone that was offline for the lock finds it locked when it rejoins", async () => {
    const marigoldPhone = await connectDevice({ cookie: marigold.cookie });
    const thaddeusPhone = await connectDevice({ cookie: thaddeus.cookie });
    assert.equal(await joinRoom(marigoldPhone, game.id), true);
    assert.equal(await joinRoom(thaddeusPhone, game.id), true);

    const opened = await openCard(host, game, 7);
    roundId = opened.body.round.roundId;
    await heardAtLeast(marigoldPhone, "round:changed", 1);
    await heardAtLeast(thaddeusPhone, "round:changed", 1);

    // Marigold answers; Thaddeus has not. Then both phones drop off.
    const receipt = await submit(marigold, game, roundId, { answer: CORRECT_BAKER });
    assert.equal(receipt.status, 201, JSON.stringify(receipt.body));
    marigoldPhone.socket.disconnect();
    thaddeusPhone.socket.disconnect();
    assert.equal(await waitFor(() => (ioServer.sockets.adapter.rooms.get(`game:${game.id}`)?.size ?? 0) === 0), true);

    // The host locks while nobody is listening.
    assert.equal((await lockRound(host, game, roundId)).status, 200);
    await quiet();
    assert.equal(heardOf(marigoldPhone, "round:changed").length, 1);
    assert.equal(heardOf(thaddeusPhone, "round:changed").length, 1);

    // Back online: a new connection, the room confirmed, the snapshot fetched.
    const back = await connectDevice({ cookie: marigold.cookie });
    assert.equal(await joinRoom(back, game.id), true);
    const view = await playerView(marigold, game);
    assert.equal(view.status, 200);
    assert.equal(view.body.phase, "locked");
    // Opened (1), answered (2), locked (3): the event for 3 was never heard,
    // and the snapshot has it anyway.
    assert.equal(view.body.revision, 3);
    assert.equal(view.body.round.roundId, roundId);
    assert.equal(view.body.round.submittedAnswer, CORRECT_BAKER);
    assert.deepEqual(back.heard, []);
  });

  it("a phone woken after the lock sees it locked and cannot slip an answer in", async () => {
    const woken = await connectDevice({ cookie: thaddeus.cookie });
    assert.equal(await joinRoom(woken, game.id), true);

    const view = await playerView(thaddeus, game);
    assert.equal(view.body.phase, "locked");
    assert.equal(view.body.revision, 3);
    // Thaddeus sent nothing in time: down as a pass.
    assert.equal(view.body.round.submittedAnswer, "");

    // A tap from the screen it went to sleep on is refused and stores nothing.
    const late = await submit(thaddeus, game, roundId, { answer: CORRECT_BAKER });
    assert.equal(late.status, 409, JSON.stringify(late.body));
    assert.equal(late.body.code, "answers_locked");
    const stored = await pool.query("SELECT user_id FROM card_draw_submissions WHERE round_id = $1", [roundId]);
    assert.deepEqual(stored.rows.map((row) => row.user_id), [marigold.userId]);
    assert.equal((await playerView(thaddeus, game)).body.revision, 3);
  });

  it("a reconnect restores the same player, and their answer scores once", async () => {
    // Marigold's phone comes and goes twice more, retrying each time.
    for (const retry of [{ answer: WRONG_BAKER }, { pass: true }]) {
      const phone = await connectDevice({ cookie: marigold.cookie });
      assert.equal(await joinRoom(phone, game.id), true);

      // Still the same player, with the same answer on record.
      const view = await playerView(marigold, game);
      assert.equal(view.body.round.submittedAnswer, CORRECT_BAKER);
      const again = await submit(marigold, game, roundId, retry);
      assert.equal(again.status, 409, JSON.stringify(again.body));
      assert.equal(again.body.code, "already_submitted");
      assert.equal(again.body.receipt.submittedAnswer, CORRECT_BAKER);
      phone.socket.disconnect();
    }

    const res = await revealRound(host, game, roundId);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    revealed = res.body;
    assert.deepEqual(
      res.body.round.results.map((row: Record<string, unknown>) => [row.userId, row.submittedAnswer, row.points]),
      [[marigold.userId, CORRECT_BAKER, 1], [thaddeus.userId, "", 0]],
    );

    // One participant row, one award, one point — before and after yet
    // another reconnect and another Reveal.
    const phone = await connectDevice({ cookie: marigold.cookie });
    assert.equal(await joinRoom(phone, game.id), true);
    assert.equal((await revealRound(host, game, roundId)).status, 200);

    const participants = await pool.query<{ user_id: number; total_score: number }>(
      "SELECT user_id, total_score FROM game_participants WHERE game_id = $1 ORDER BY id",
      [game.id],
    );
    assert.deepEqual(participants.rows, [
      { user_id: marigold.userId, total_score: 1 },
      { user_id: thaddeus.userId, total_score: 0 },
    ]);
    const awards = await pool.query<{ points: number }>(
      "SELECT points FROM card_draw_awards WHERE round_id = $1 AND user_id = $2",
      [roundId, marigold.userId],
    );
    assert.deepEqual(awards.rows, [{ points: 1 }]);
    const mirrored = await pool.query("SELECT id FROM answers WHERE game_id = $1 AND user_id = $2", [game.id, marigold.userId]);
    assert.equal(mirrored.rows.length, 1);
  });

  it("a host screen refreshed after the reveal gets the same board back", async () => {
    // A refresh is a brand-new connection that has heard nothing.
    const refreshed = await connectDevice({ token: host.token });
    assert.equal(await joinRoom(refreshed, game.id), true);
    assert.deepEqual(refreshed.heard, []);

    const view = await hostView(host, game);
    assert.equal(view.status, 200);
    assert.deepEqual(view.body, revealed);
    assert.equal(view.body.phase, "revealed");
    assert.equal(view.body.round.results.length, 2);

    // And it is in the room for what comes next.
    assert.equal((await drawNext(host, game, roundId)).status, 200);
    const heard = await heardAtLeast(refreshed, "round:changed", 1);
    assert.deepEqual(heard, [{ gameId: game.id, revision: (revealed.revision as number) + 1 }]);
  });
});
