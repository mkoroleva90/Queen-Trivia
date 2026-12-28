/**
 * Run with:
 *   node --experimental-strip-types --test src/playerScreen.test.ts
 * All content is fictional.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  cardDrawPendingRetry,
  cardDrawPlayerScreen,
  cardDrawSubmitErrorMessage,
  describeCardDrawAnswer,
  type CardDrawFailedAttempt,
  type CardDrawPlayerScreenSnapshot,
} from "./index.ts";

const snapshot = (
  phase: string,
  round: Partial<NonNullable<CardDrawPlayerScreenSnapshot["round"]>> | null,
): CardDrawPlayerScreenSnapshot => ({
  phase,
  round: round === null ? null : { roundId: 7, submittedAnswer: null, result: null, ...round },
});

describe("cardDrawPlayerScreen", () => {
  it("is loading until the first snapshot arrives", () => {
    assert.deepEqual(cardDrawPlayerScreen(null, "active"), { stage: "loading", answer: null, result: null, standings: null });
    assert.deepEqual(cardDrawPlayerScreen(null, undefined), { stage: "loading", answer: null, result: null, standings: null });
  });

  it("waits while no card is in play", () => {
    assert.equal(cardDrawPlayerScreen(snapshot("waiting_for_draw", null), "active").stage, "waiting");
    // Before the host has started the game, too.
    assert.equal(cardDrawPlayerScreen(snapshot("waiting_for_draw", null), "waiting").stage, "waiting");
  });

  it("offers the open card until an answer is recorded", () => {
    assert.deepEqual(
      cardDrawPlayerScreen(snapshot("open", {}), "active"),
      { stage: "open", answer: null, result: null, standings: null },
    );
    assert.deepEqual(
      cardDrawPlayerScreen(snapshot("open", { submittedAnswer: "Quillhaven" }), "active"),
      { stage: "submitted", answer: "Quillhaven", result: null, standings: null },
    );
  });

  it("treats a pass as an answer on record", () => {
    assert.deepEqual(
      cardDrawPlayerScreen(snapshot("open", { submittedAnswer: "" }), "active"),
      { stage: "submitted", answer: "", result: null, standings: null },
    );
  });

  it("shows the receipt at once, before the snapshot catches up", () => {
    const behind = snapshot("open", {});
    assert.deepEqual(
      cardDrawPlayerScreen(behind, "active", { roundId: 7, submittedAnswer: "Odessa Plumtree" }),
      { stage: "submitted", answer: "Odessa Plumtree", result: null, standings: null },
    );
    // A receipt for an earlier card says nothing about this one.
    assert.equal(cardDrawPlayerScreen(behind, "active", { roundId: 6, submittedAnswer: "Mossford" }).stage, "open");
    // Once the snapshot has the answer, the snapshot is what is shown.
    assert.equal(
      cardDrawPlayerScreen(snapshot("open", { submittedAnswer: "Quillhaven" }), "active", { roundId: 7, submittedAnswer: "Mossford" }).answer,
      "Quillhaven",
    );
  });

  it("is locked once the host locks, whatever was sent", () => {
    assert.deepEqual(
      cardDrawPlayerScreen(snapshot("locked", { submittedAnswer: "Quillhaven" }), "active"),
      { stage: "locked", answer: "Quillhaven", result: null, standings: null },
    );
    assert.deepEqual(
      cardDrawPlayerScreen(snapshot("locked", { submittedAnswer: "" }), "active"),
      { stage: "locked", answer: "", result: null, standings: null },
    );
  });

  it("never shows an award before the reveal, even if one were sent", () => {
    const early = { points: 1, totalScore: 3 };
    for (const phase of ["open", "locked", "waiting_for_draw"]) {
      assert.equal(
        cardDrawPlayerScreen(snapshot(phase, { submittedAnswer: "Quillhaven", result: early }), "active").result,
        null,
        phase,
      );
    }
  });

  it("shows the player's own award and total at the reveal", () => {
    assert.deepEqual(
      cardDrawPlayerScreen(snapshot("revealed", { submittedAnswer: "Quillhaven", result: { points: 1, totalScore: 2 } }), "active"),
      { stage: "revealed", answer: "Quillhaven", result: { points: 1, totalScore: 2 }, standings: null },
    );
    // Revealed, but this player was not scored (joined after the lock, say).
    assert.deepEqual(
      cardDrawPlayerScreen(snapshot("revealed", { submittedAnswer: "" }), "active"),
      { stage: "revealed", answer: "", result: null, standings: null },
    );
  });

  it("shows the standings only once the card is revealed", () => {
    const standings = [
      { rank: 1, name: "Marigold Fenwick", points: 3, isYou: false },
      { rank: 2, name: "Thaddeus Quill", points: 1, isYou: true },
    ];
    const revealed = cardDrawPlayerScreen(
      snapshot("revealed", { submittedAnswer: "Quillhaven", result: { points: 0, totalScore: 1 }, standings }),
      "active",
    );
    assert.deepEqual(revealed.standings, standings);
    // A snapshot that carries standings in any other phase never shows them.
    for (const phase of ["open", "locked", "waiting_for_draw"]) {
      assert.equal(cardDrawPlayerScreen(snapshot(phase, { submittedAnswer: "Quillhaven", standings }), "active").standings, null, phase);
    }
    assert.equal(cardDrawPlayerScreen(snapshot("revealed", { standings }), "completed").standings, null);
    // An older server sends none: the screen simply has no standings.
    assert.equal(cardDrawPlayerScreen(snapshot("revealed", { submittedAnswer: "" }), "active").standings, null);
  });

  it("goes back to waiting when the host draws the next card", () => {
    assert.deepEqual(
      cardDrawPlayerScreen(snapshot("waiting_for_draw", null), "active", { roundId: 7, submittedAnswer: "Quillhaven" }),
      { stage: "waiting", answer: null, result: null, standings: null },
    );
  });

  it("starts a new card with nothing carried over", () => {
    const next = snapshot("open", { roundId: 8 });
    assert.deepEqual(
      cardDrawPlayerScreen(next, "active", { roundId: 7, submittedAnswer: "Quillhaven" }),
      { stage: "open", answer: null, result: null, standings: null },
    );
  });

  it("is completed once the game is over, whatever the last snapshot said", () => {
    for (const held of [null, snapshot("revealed", { result: { points: 1, totalScore: 1 } }), snapshot("open", {})]) {
      assert.deepEqual(cardDrawPlayerScreen(held, "completed"), { stage: "completed", answer: null, result: null, standings: null });
    }
  });

  it("offers nothing to act on for a phase it does not know", () => {
    assert.equal(cardDrawPlayerScreen(snapshot("volunteer_scene", {}), "active").stage, "waiting");
  });
});

describe("describeCardDrawAnswer", () => {
  it("shows a pass, or nothing sent, as no answer", () => {
    assert.deepEqual(describeCardDrawAnswer(""), { kind: "none" });
    assert.deepEqual(describeCardDrawAnswer("  "), { kind: "none" });
    assert.deepEqual(describeCardDrawAnswer(null), { kind: "none" });
  });

  it("shows a choice or a typed answer as it was sent", () => {
    assert.deepEqual(describeCardDrawAnswer("Quillhaven"), { kind: "text", text: "Quillhaven" });
    assert.deepEqual(describeCardDrawAnswer("Dessie Plumtree"), { kind: "text", text: "Dessie Plumtree" });
    // A typed answer keeps any bar in it: nothing is split into a list.
    assert.deepEqual(describeCardDrawAnswer("Tom | Wren"), { kind: "text", text: "Tom | Wren" });
    assert.deepEqual(describeCardDrawAnswer("Thaw Parade|Frostlight Fair"), { kind: "text", text: "Thaw Parade|Frostlight Fair" });
  });
});

describe("cardDrawPendingRetry", () => {
  const failed: CardDrawFailedAttempt = { roundId: 7, submission: { answer: "Quillhaven" }, message: null };
  const retry = (held: CardDrawPlayerScreenSnapshot | null, status = "active") =>
    cardDrawPendingRetry(failed, held, cardDrawPlayerScreen(held, status));

  it("keeps offering the retry while the same card is open and unanswered", () => {
    assert.equal(retry(snapshot("open", {})), failed);
  });

  it("drops it once the answer turns out to be recorded", () => {
    assert.equal(retry(snapshot("open", { submittedAnswer: "Quillhaven" })), null);
  });

  it("drops it once the card is locked, revealed or put away", () => {
    assert.equal(retry(snapshot("locked", { submittedAnswer: "" })), null);
    assert.equal(retry(snapshot("revealed", { submittedAnswer: "" })), null);
    assert.equal(retry(snapshot("waiting_for_draw", null)), null);
  });

  it("never carries over to the next card", () => {
    assert.equal(retry(snapshot("open", { roundId: 8 })), null);
  });

  it("drops it when the game ends, and has nothing to offer without a failure", () => {
    assert.equal(retry(snapshot("open", {}), "completed"), null);
    const held = snapshot("open", {});
    assert.equal(cardDrawPendingRetry(null, held, cardDrawPlayerScreen(held, "active")), null);
  });
});

describe("cardDrawSubmitErrorMessage", () => {
  it("gives the server's wording for a refused answer", () => {
    assert.equal(
      cardDrawSubmitErrorMessage({ status: 400, data: { error: "That answer doesn't fit this card. Please try again.", code: "invalid_answer" } }),
      "That answer doesn't fit this card. Please try again.",
    );
    assert.equal(cardDrawSubmitErrorMessage({ status: 409, data: { error: "Answers are locked for this card." } }), "Answers are locked for this card.");
  });

  it("gives nothing when the request never got an answer, so it can be sent again", () => {
    assert.equal(cardDrawSubmitErrorMessage(new TypeError("Failed to fetch")), null);
    assert.equal(cardDrawSubmitErrorMessage(null), null);
    assert.equal(cardDrawSubmitErrorMessage("offline"), null);
  });

  it("gives nothing for a server fault or an empty refusal", () => {
    assert.equal(cardDrawSubmitErrorMessage({ status: 500, data: { error: "Internal error" } }), null);
    assert.equal(cardDrawSubmitErrorMessage({ status: 502, data: null }), null);
    assert.equal(cardDrawSubmitErrorMessage({ status: 400, data: {} }), null);
    assert.equal(cardDrawSubmitErrorMessage({ status: 400, data: { error: " " } }), null);
  });
});
