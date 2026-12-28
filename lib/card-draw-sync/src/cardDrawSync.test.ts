/**
 * Tests for the Card Draw sync logic shared by the web and mobile apps.
 *
 * Run with:
 *   node --experimental-strip-types --test src/cardDrawSync.test.ts
 * No server, socket or database: the "server" here is a counter, and time is
 * moved by hand. All names and content are fictional.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CardDrawSubmitRefused,
  cardDrawRecordedFromApiError,
  createCardDrawSubmitter,
  createCardDrawSync,
  type CardDrawSubmission,
} from "./index.ts";

// ── A clock moved by hand ────────────────────────────────────────────────────

function fakeClock() {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; run: () => void }>();
  return {
    setTimer(run: () => void, ms: number) {
      const id = nextId++;
      timers.set(id, { at: now + ms, run });
      return id;
    },
    clearTimer(handle: unknown) {
      timers.delete(handle as number);
    },
    /** Move time forward, running every timer that comes due, in order. */
    async advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, timer]) => timer.at <= end)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].run();
        await settle();
      }
      now = end;
    },
    pending: () => timers.size,
  };
}

/** Let every promise that can finish, finish. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 20; turn++) await Promise.resolve();
}

// ── A device watching a game ─────────────────────────────────────────────────

type View = { gameId: number; revision: number; phase: string; note?: string };

function device(options: { gameId?: number } = {}) {
  const clock = fakeClock();
  /** What the server would answer right now. */
  const server = { view: { gameId: 7, revision: 0, phase: "waiting_for_draw" } as View, failing: false };
  const shown: View[] = [];
  const errors: unknown[] = [];
  let fetches = 0;
  /** When set, fetches wait here until released, each keeping what it read. */
  let held: Array<() => void> | null = null;

  const sync = createCardDrawSync<View>({
    gameId: options.gameId ?? 7,
    fetchSnapshot: async () => {
      fetches += 1;
      if (server.failing) throw new Error("network down");
      const read = { ...server.view };
      if (held) await new Promise<void>((release) => held!.push(release));
      return read;
    },
    onSnapshot: (view) => shown.push(view),
    onError: (error) => errors.push(error),
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });

  return {
    sync,
    clock,
    server,
    shown,
    errors,
    fetches: () => fetches,
    lastShown: () => shown[shown.length - 1],
    /** Make fetches wait until `release` is called. */
    holdResponses() {
      held = [];
    },
    async release() {
      const waiting = held ?? [];
      held = null;
      for (const go of waiting) go();
      await settle();
    },
    /** Connected, in the room and showing the server's current state. */
    async goLive() {
      sync.start();
      await settle();
      sync.notifyConnected();
      sync.notifyMembership(true);
      await settle();
    },
  };
}

// ─── Loading and refetching ──────────────────────────────────────────────────

describe("card draw sync — when a device refetches", () => {
  it("loads the snapshot once on start", async () => {
    const d = device();
    d.sync.start();
    await settle();
    assert.equal(d.fetches(), 1);
    assert.deepEqual(d.shown, [{ gameId: 7, revision: 0, phase: "waiting_for_draw" }]);
    assert.deepEqual(d.sync.getSnapshot(), d.shown[0]);
  });

  it("refetches when the server says the game changed", async () => {
    const d = device();
    await d.goLive();
    const before = d.fetches();

    d.server.view = { gameId: 7, revision: 1, phase: "open" };
    d.sync.notifyChanged({ gameId: 7, revision: 1 });
    await settle();

    assert.equal(d.fetches(), before + 1);
    assert.equal(d.lastShown()!.phase, "open");
  });

  it("does not refetch for a revision it is already showing", async () => {
    const d = device();
    await d.goLive();
    // The host's own action came back with the new view before the event did.
    assert.equal(d.sync.ingest({ gameId: 7, revision: 1, phase: "open" }), true);
    const before = d.fetches();

    d.sync.notifyChanged({ gameId: 7, revision: 1 });
    await settle();
    assert.equal(d.fetches(), before);
  });

  it("ignores events and snapshots that belong to another game", async () => {
    const d = device();
    await d.goLive();
    const before = d.fetches();

    d.sync.notifyChanged({ gameId: 8, revision: 99 });
    await settle();
    assert.equal(d.fetches(), before);
    assert.equal(d.sync.ingest({ gameId: 8, revision: 99, phase: "revealed" }), false);
    assert.equal(d.lastShown()!.gameId, 7);
  });

  it("refetches on connect, again when the server confirms the room, and on reconnect", async () => {
    const d = device();
    d.sync.start();
    await settle();
    assert.equal(d.fetches(), 1);

    d.sync.notifyConnected();
    await settle();
    assert.equal(d.fetches(), 2);

    // Anything announced before the join was not heard, so the confirmation
    // is a reason to look again.
    d.server.view = { gameId: 7, revision: 1, phase: "open" };
    d.sync.notifyMembership(true);
    await settle();
    assert.equal(d.fetches(), 3);
    assert.equal(d.lastShown()!.phase, "open");

    d.sync.notifyDisconnected();
    d.server.view = { gameId: 7, revision: 2, phase: "locked" };
    d.sync.notifyConnected();
    await settle();
    assert.equal(d.fetches(), 4);
    assert.equal(d.lastShown()!.phase, "locked");
  });

  it("runs one fetch at a time, with one more behind it however many events arrive", async () => {
    const d = device();
    await d.goLive();
    const before = d.fetches();

    d.holdResponses();
    d.server.view = { gameId: 7, revision: 1, phase: "open" };
    d.sync.notifyChanged({ gameId: 7, revision: 1 });
    await settle();
    assert.equal(d.fetches(), before + 1);

    // Three more changes land while that fetch is still out.
    d.server.view = { gameId: 7, revision: 4, phase: "revealed" };
    for (const revision of [2, 3, 4]) d.sync.notifyChanged({ gameId: 7, revision });
    await settle();
    assert.equal(d.fetches(), before + 1);

    await d.release();
    // The first fetch read revision 1; exactly one follow-up reads the rest.
    assert.equal(d.fetches(), before + 2);
    assert.deepEqual(d.shown.slice(-2).map((view) => view.revision), [1, 4]);
  });
});

// ─── A dropped event ─────────────────────────────────────────────────────────

describe("card draw sync — the polling fallback", () => {
  it("catches a change whose event never arrived", async () => {
    const d = device();
    await d.goLive();
    const before = d.fetches();

    // The host locked the card, and this phone never heard about it.
    d.server.view = { gameId: 7, revision: 3, phase: "locked" };
    await d.clock.advance(14_999);
    assert.equal(d.fetches(), before);
    assert.equal(d.lastShown()!.phase, "waiting_for_draw");

    await d.clock.advance(1);
    assert.equal(d.fetches(), before + 1);
    assert.equal(d.lastShown()!.phase, "locked");
  });

  it("polls slowly while live and more often while disconnected", async () => {
    const d = device();
    await d.goLive();
    let before = d.fetches();
    await d.clock.advance(60_000);
    assert.equal(d.fetches() - before, 4);

    d.sync.notifyDisconnected();
    before = d.fetches();
    await d.clock.advance(30_000);
    assert.equal(d.fetches() - before, 10);
  });

  it("polls more often until the server confirms the room", async () => {
    const d = device();
    d.sync.start();
    d.sync.notifyConnected();
    d.sync.notifyMembership(false);
    await settle();
    const before = d.fetches();
    await d.clock.advance(9_000);
    assert.equal(d.fetches() - before, 3);

    d.sync.notifyMembership(true);
    await settle();
    const live = d.fetches();
    await d.clock.advance(14_000);
    assert.equal(d.fetches(), live);
  });

  it("keeps looking when an announced revision has not shown up yet", async () => {
    const d = device();
    await d.goLive();
    // The event says revision 2, but the fetch still reads revision 0.
    d.sync.notifyChanged({ gameId: 7, revision: 2 });
    await settle();
    const before = d.fetches();
    assert.equal(d.lastShown()!.revision, 0);

    d.server.view = { gameId: 7, revision: 2, phase: "locked" };
    await d.clock.advance(3_000);
    assert.equal(d.fetches(), before + 1);
    assert.equal(d.lastShown()!.revision, 2);
  });

  it("backs off when fetches fail, never past the limit, and recovers", async () => {
    const d = device();
    await d.goLive();
    d.server.failing = true;
    const before = d.fetches();

    // After a failure the waits are 6s, 12s, 24s, then 30s at most.
    await d.clock.advance(15_000);
    assert.equal(d.fetches() - before, 1);
    await d.clock.advance(5_999);
    assert.equal(d.fetches() - before, 1);
    await d.clock.advance(1);
    assert.equal(d.fetches() - before, 2);
    await d.clock.advance(12_000);
    assert.equal(d.fetches() - before, 3);
    await d.clock.advance(24_000);
    assert.equal(d.fetches() - before, 4);
    await d.clock.advance(30_000);
    assert.equal(d.fetches() - before, 5);
    await d.clock.advance(30_000);
    assert.equal(d.fetches() - before, 6);
    assert.equal(d.errors.length, 6);
    // What was on screen stays on screen meanwhile.
    assert.equal(d.lastShown()!.revision, 0);

    d.server.failing = false;
    d.server.view = { gameId: 7, revision: 5, phase: "revealed" };
    await d.clock.advance(30_000);
    assert.equal(d.lastShown()!.revision, 5);
    const recovered = d.fetches();
    await d.clock.advance(15_000);
    assert.equal(d.fetches(), recovered + 1);
  });

  it("does not poll in the background, and looks at once on return", async () => {
    const d = device();
    await d.goLive();
    const before = d.fetches();

    d.sync.notifyBackground();
    d.server.view = { gameId: 7, revision: 2, phase: "locked" };
    await d.clock.advance(10 * 60_000);
    assert.equal(d.fetches(), before);
    assert.equal(d.clock.pending(), 0);

    d.sync.notifyForeground();
    await settle();
    assert.equal(d.fetches(), before + 1);
    assert.equal(d.lastShown()!.phase, "locked");
    assert.equal(d.clock.pending(), 1);
  });

  it("does not start polling again when a fetch lands after the app has gone to the background", async () => {
    const d = device();
    await d.goLive();
    d.holdResponses();
    d.server.view = { gameId: 7, revision: 1, phase: "open" };
    d.sync.notifyChanged({ gameId: 7, revision: 1 });
    await settle();

    // The phone is pocketed while that fetch is still out.
    d.sync.notifyBackground();
    await d.release();
    // What it fetched is kept, but no timer is armed behind it.
    assert.equal(d.lastShown()!.phase, "open");
    assert.equal(d.clock.pending(), 0);
    const before = d.fetches();
    await d.clock.advance(10 * 60_000);
    assert.equal(d.fetches(), before);
  });

  it("stops for good: no timers, no fetches, and a late response is dropped", async () => {
    const d = device();
    await d.goLive();
    d.holdResponses();
    d.server.view = { gameId: 7, revision: 1, phase: "open" };
    d.sync.notifyChanged({ gameId: 7, revision: 1 });
    await settle();
    const shown = d.shown.length;
    const fetches = d.fetches();

    d.sync.stop();
    await d.release();
    await d.clock.advance(5 * 60_000);
    d.sync.notifyChanged({ gameId: 7, revision: 2 });
    d.sync.notifyConnected();
    d.sync.notifyMembership(true);
    d.sync.notifyForeground();
    await settle();

    assert.equal(d.shown.length, shown);
    assert.equal(d.fetches(), fetches);
    assert.equal(d.clock.pending(), 0);
    assert.equal(d.sync.ingest({ gameId: 7, revision: 9, phase: "revealed" }), false);
  });
});

// ─── Responses out of order ──────────────────────────────────────────────────

describe("card draw sync — responses that arrive out of order", () => {
  it("drops an older state of the game that arrives after a newer one", async () => {
    const d = device();
    await d.goLive();
    const first = d.sync.begin();
    const second = d.sync.begin();

    // The second request's answer comes back first.
    assert.equal(d.sync.ingest({ gameId: 7, revision: 6, phase: "revealed" }, second), true);
    assert.equal(d.sync.ingest({ gameId: 7, revision: 5, phase: "locked" }, first), false);
    assert.equal(d.lastShown()!.phase, "revealed");
    assert.equal(d.sync.getSnapshot()!.revision, 6);
  });

  it("at the same revision, keeps the answer to the later request", async () => {
    const d = device();
    await d.goLive();
    const first = d.sync.begin();
    const second = d.sync.begin();

    // A player joined between the two reads: same revision, different view.
    assert.equal(d.sync.ingest({ gameId: 7, revision: 0, phase: "waiting_for_draw", note: "five players" }, second), true);
    assert.equal(d.sync.ingest({ gameId: 7, revision: 0, phase: "waiting_for_draw", note: "four players" }, first), false);
    assert.equal(d.lastShown()!.note, "five players");
  });

  it("drops a fetch that read the game before the host's own action landed", async () => {
    const d = device();
    await d.goLive();
    d.server.view = { gameId: 7, revision: 5, phase: "locked" };
    d.holdResponses();
    void d.sync.refresh();
    await settle();

    // Reveal comes back while that fetch is still out.
    d.server.view = { gameId: 7, revision: 6, phase: "revealed" };
    assert.equal(d.sync.ingest({ gameId: 7, revision: 6, phase: "revealed" }), true);
    const shown = d.shown.length;

    await d.release();
    assert.equal(d.shown.length, shown);
    assert.equal(d.lastShown()!.phase, "revealed");
  });
});

// ─── Answering once ──────────────────────────────────────────────────────────

type PlayerView = { phase: string; round: { roundId: number; submittedAnswer: string | null } | null };

function phone(view: PlayerView) {
  const state = { view };
  const sent: Array<{ roundId: number; submission: CardDrawSubmission }> = [];
  /** What the server holds, by round. */
  const stored = new Map<number, string>();
  let dropNextResponse = false;

  const submitter = createCardDrawSubmitter({
    getSnapshot: () => state.view,
    send: async (roundId, submission) => {
      sent.push({ roundId, submission });
      await Promise.resolve();
      const already = stored.get(roundId);
      if (already !== undefined) {
        throw Object.assign(new Error("already submitted"), {
          status: 409,
          data: { code: "already_submitted", receipt: { roundId, submittedAnswer: already } },
        });
      }
      stored.set(roundId, "answer" in submission ? submission.answer : "");
      if (dropNextResponse) {
        dropNextResponse = false;
        throw new Error("connection lost");
      }
      return { roundId, submittedAnswer: stored.get(roundId)! };
    },
    recordedFromError: cardDrawRecordedFromApiError,
  });

  return {
    submitter,
    state,
    sent,
    stored,
    dropNextResponse() {
      dropNextResponse = true;
    },
  };
}

describe("card draw sync — one answer per card from a device", () => {
  it("sends once however many times the button is tapped", async () => {
    const p = phone({ phase: "open", round: { roundId: 31, submittedAnswer: null } });
    assert.equal(p.submitter.canSubmit(), true);

    const taps = [
      p.submitter.submit({ answer: "Quillhaven" }),
      p.submitter.submit({ answer: "Quillhaven" }),
      p.submitter.submit({ answer: "Mossford" }),
    ];
    assert.equal(p.submitter.canSubmit(), false);
    const results = await Promise.all(taps);

    assert.equal(p.sent.length, 1);
    for (const result of results) assert.deepEqual(result, { roundId: 31, submittedAnswer: "Quillhaven" });

    // And again afterwards: answered, nothing sent.
    assert.deepEqual(await p.submitter.submit({ answer: "Mossford" }), { roundId: 31, submittedAnswer: "Quillhaven" });
    assert.equal(p.sent.length, 1);
    assert.equal(p.submitter.canSubmit(), false);
  });

  it("after a dropped connection, a retry gets the first answer back and adds no second", async () => {
    const p = phone({ phase: "open", round: { roundId: 31, submittedAnswer: null } });
    // The server stored the answer, but the reply never reached the phone.
    p.dropNextResponse();
    await assert.rejects(p.submitter.submit({ answer: "Quillhaven" }), /connection lost/);
    assert.equal(p.submitter.recorded(31), null);
    assert.equal(p.submitter.canSubmit(), true);

    // Reconnected, the player taps a different answer. The first one stands.
    const retried = await p.submitter.submit({ answer: "Mossford" });
    assert.deepEqual(retried, { roundId: 31, submittedAnswer: "Quillhaven" });
    assert.equal(p.stored.get(31), "Quillhaven");
    assert.equal(p.sent.length, 2);

    assert.deepEqual(await p.submitter.submit({ answer: "Tarn Hollow" }), retried);
    assert.equal(p.sent.length, 2);
  });

  it("after a reload, sees from the snapshot that it already answered and sends nothing", async () => {
    // A fresh page or app start: nothing remembered, but the server says so.
    const p = phone({ phase: "open", round: { roundId: 31, submittedAnswer: "Quillhaven" } });
    assert.equal(p.submitter.canSubmit(), false);
    assert.deepEqual(await p.submitter.submit({ answer: "Mossford" }), { roundId: 31, submittedAnswer: "Quillhaven" });
    assert.deepEqual(await p.submitter.submit({ pass: true }), { roundId: 31, submittedAnswer: "Quillhaven" });
    assert.equal(p.sent.length, 0);
  });

  it("a phone woken after the lock sends nothing", async () => {
    const p = phone({ phase: "open", round: { roundId: 31, submittedAnswer: null } });
    // The snapshot fetched on waking shows the card locked, and this player
    // down as having passed.
    p.state.view = { phase: "locked", round: { roundId: 31, submittedAnswer: "" } };
    assert.equal(p.submitter.canSubmit(), false);
    assert.deepEqual(await p.submitter.submit({ answer: "Quillhaven" }), { roundId: 31, submittedAnswer: "" });
    assert.equal(p.sent.length, 0);
  });

  it("refuses to send when the card is not open or there is no card", async () => {
    const locked = phone({ phase: "locked", round: { roundId: 31, submittedAnswer: null } });
    await assert.rejects(locked.submitter.submit({ answer: "Quillhaven" }), (error: unknown) =>
      error instanceof CardDrawSubmitRefused && error.reason === "not_open");
    const waiting = phone({ phase: "waiting_for_draw", round: null });
    await assert.rejects(waiting.submitter.submit({ pass: true }), (error: unknown) =>
      error instanceof CardDrawSubmitRefused && error.reason === "no_round");
    assert.equal(locked.sent.length + waiting.sent.length, 0);
    assert.equal(waiting.submitter.canSubmit(), false);
  });

  it("lets a failed send be tried again, and treats the next card as new", async () => {
    const p = phone({ phase: "open", round: { roundId: 31, submittedAnswer: null } });
    let failing = true;
    const flaky = createCardDrawSubmitter({
      getSnapshot: () => p.state.view,
      send: async (roundId, submission) => {
        if (failing) throw new Error("network down");
        return { roundId, submittedAnswer: "answer" in submission ? submission.answer : "" };
      },
    });
    await assert.rejects(flaky.submit({ answer: "Quillhaven" }), /network down/);
    assert.equal(flaky.canSubmit(), true);
    failing = false;
    assert.deepEqual(await flaky.submit({ pass: true }), { roundId: 31, submittedAnswer: "" });

    p.state.view = { phase: "open", round: { roundId: 32, submittedAnswer: null } };
    assert.equal(flaky.canSubmit(), true);
    assert.deepEqual(await flaky.submit({ answer: "Emberwake" }), { roundId: 32, submittedAnswer: "Emberwake" });
    assert.deepEqual(flaky.recorded(31), { roundId: 31, submittedAnswer: "" });
  });
});

describe("card draw sync — reading the server's refusals", () => {
  it("takes the first answer from an already-answered refusal, and nothing from any other error", () => {
    const receipt = { gameId: 7, roundId: 31, cardNumber: 2, submittedAnswer: "Quillhaven", submittedAt: "2026-01-01T00:00:05.000Z" };
    assert.deepEqual(
      cardDrawRecordedFromApiError({ status: 409, data: { code: "already_submitted", error: "…", receipt } }),
      { roundId: 31, submittedAnswer: "Quillhaven" },
    );
    for (const other of [
      null,
      undefined,
      "already_submitted",
      new Error("network down"),
      { status: 409, data: { code: "answers_locked" } },
      { status: 409, data: { code: "already_submitted" } },
      { status: 409, data: { code: "already_submitted", receipt: { roundId: "31", submittedAnswer: "Quillhaven" } } },
      { status: 500, data: { code: "already_submitted", receipt } },
      { status: 409, data: null },
    ]) {
      assert.equal(cardDrawRecordedFromApiError(other), null, JSON.stringify(other));
    }
  });
});
