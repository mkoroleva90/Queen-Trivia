/**
 * Unit tests for prediction cards in the shared Card Draw logic: the
 * two-choice submission, what a phone shows, and what the host screen shows.
 * Run with:  node --experimental-strip-types --test src/prediction.test.ts
 * All names and content are fictional.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  cardDrawHostPrediction,
  cardDrawPlayerPrediction,
  cardDrawPredictionSubmission,
  cardDrawRecordedFromApiError,
  cardDrawRecordedFromReceipt,
  createCardDrawSubmitter,
  type CardDrawRecorded,
  type CardDrawSubmission,
} from "./index.ts";

const FEATURED_NAME = "Marigold Fictional";

describe("the featured player's two choices", () => {
  it("go together or not at all", () => {
    assert.equal(cardDrawPredictionSubmission(null, null), null);
    assert.equal(cardDrawPredictionSubmission("Cedar Ridge", null), null);
    assert.equal(cardDrawPredictionSubmission(null, "Birch Hollow"), null);
    assert.equal(cardDrawPredictionSubmission("", "Birch Hollow"), null);
    assert.deepEqual(
      cardDrawPredictionSubmission("Cedar Ridge", "Birch Hollow"),
      { answer: "Cedar Ridge", predictedAnswer: "Birch Hollow" },
    );
    // The same choice for both is allowed.
    assert.deepEqual(
      cardDrawPredictionSubmission("Cedar Ridge", "Cedar Ridge"),
      { answer: "Cedar Ridge", predictedAnswer: "Cedar Ridge" },
    );
  });

  it("are sent once, as one submission, and both are remembered", async () => {
    const sent: Array<[number, CardDrawSubmission]> = [];
    const submitter = createCardDrawSubmitter({
      getSnapshot: () => ({ phase: "open", round: { roundId: 7, submittedAnswer: null, predictedAnswer: null } }),
      send: async (roundId, submission): Promise<CardDrawRecorded> => {
        sent.push([roundId, submission]);
        return cardDrawRecordedFromReceipt({ roundId, submittedAnswer: "Cedar Ridge", predictedAnswer: "Birch Hollow" });
      },
    });
    const both = { answer: "Cedar Ridge", predictedAnswer: "Birch Hollow" };
    const expected = { roundId: 7, submittedAnswer: "Cedar Ridge", predictedAnswer: "Birch Hollow" };
    assert.deepEqual(await submitter.submit(both), expected);
    // A second tap sends nothing and gets the same two choices back.
    assert.deepEqual(await submitter.submit({ answer: "Amber Cove", predictedAnswer: "Dune Point" }), expected);
    assert.deepEqual(sent, [[7, both]]);
    assert.deepEqual(submitter.recorded(7), expected);
  });

  it("come back from the snapshot after a reload", () => {
    const submitter = createCardDrawSubmitter({
      getSnapshot: () => ({
        phase: "open",
        round: { roundId: 7, submittedAnswer: "Cedar Ridge", predictedAnswer: "Birch Hollow" },
      }),
      send: async () => { throw new Error("nothing should be sent"); },
    });
    assert.deepEqual(submitter.recorded(7), { roundId: 7, submittedAnswer: "Cedar Ridge", predictedAnswer: "Birch Hollow" });
    assert.equal(submitter.canSubmit(), false);
  });

  it("come back from the server's refusal of a repeat", () => {
    assert.deepEqual(
      cardDrawRecordedFromApiError({
        status: 409,
        data: {
          code: "already_submitted",
          receipt: { roundId: 7, submittedAnswer: "Cedar Ridge", predictedAnswer: "Birch Hollow" },
        },
      }),
      { roundId: 7, submittedAnswer: "Cedar Ridge", predictedAnswer: "Birch Hollow" },
    );
  });

  it("leave an ordinary answer exactly as it was", () => {
    assert.deepEqual(
      cardDrawRecordedFromReceipt({ roundId: 7, submittedAnswer: "Quillhaven", predictedAnswer: null }),
      { roundId: 7, submittedAnswer: "Quillhaven" },
    );
    assert.deepEqual(
      cardDrawRecordedFromApiError({
        status: 409,
        data: { code: "already_submitted", receipt: { roundId: 7, submittedAnswer: "Quillhaven", predictedAnswer: null } },
      }),
      { roundId: 7, submittedAnswer: "Quillhaven" },
    );
  });
});

describe("cardDrawPlayerPrediction — a prediction card on a phone", () => {
  const round = (role: string, predictedAnswer: string | null = null) => ({
    round: { roundId: 7, predictedAnswer, prediction: { role, featuredName: FEATURED_NAME } },
  });

  it("is null when there is no card, or the card is not a prediction card", () => {
    assert.equal(cardDrawPlayerPrediction(null), null);
    assert.equal(cardDrawPlayerPrediction({ round: null }), null);
    assert.equal(cardDrawPlayerPrediction({ round: { roundId: 7, prediction: null } }), null);
    assert.equal(cardDrawPlayerPrediction({ round: { roundId: 7 } }), null);
  });

  it("tells a guesser whose answer to guess, and never holds a second choice for them", () => {
    assert.deepEqual(
      cardDrawPlayerPrediction(round("guesser")),
      { role: "guesser", featuredName: FEATURED_NAME, predictedAnswer: null },
    );
    assert.equal(cardDrawPlayerPrediction(round("guesser", "Birch Hollow"))!.predictedAnswer, null);
    assert.equal(
      cardDrawPlayerPrediction(round("guesser"), { roundId: 7, submittedAnswer: "Cedar Ridge", predictedAnswer: "Birch Hollow" })!.predictedAnswer,
      null,
    );
    // A role this app does not know is treated as guessing.
    assert.equal(cardDrawPlayerPrediction(round("understudy"))!.role, "guesser");
  });

  it("gives the featured player their second choice from the snapshot or this device's receipt", () => {
    assert.deepEqual(
      cardDrawPlayerPrediction(round("featured")),
      { role: "featured", featuredName: FEATURED_NAME, predictedAnswer: null },
    );
    assert.equal(cardDrawPlayerPrediction(round("featured", "Birch Hollow"))!.predictedAnswer, "Birch Hollow");
    assert.equal(
      cardDrawPlayerPrediction(round("featured"), { roundId: 7, submittedAnswer: "Cedar Ridge", predictedAnswer: "Birch Hollow" })!.predictedAnswer,
      "Birch Hollow",
    );
    // A receipt for another card says nothing about this one.
    assert.equal(
      cardDrawPlayerPrediction(round("featured"), { roundId: 6, submittedAnswer: "Cedar Ridge", predictedAnswer: "Birch Hollow" })!.predictedAnswer,
      null,
    );
  });
});

describe("cardDrawHostPrediction — a prediction card on the host screen", () => {
  const hidden = {
    featuredUserId: 1,
    featuredName: FEATURED_NAME,
    featuredAnswered: false,
    voided: false,
    featuredAnswer: null,
    featuredPrediction: null,
    tally: null,
    topChoices: null,
  };
  const snapshot = (phase: string, prediction: object | null) => ({ phase, round: { prediction } }) as Parameters<typeof cardDrawHostPrediction>[0];

  it("is null when there is no card, or the card is not a prediction card", () => {
    assert.equal(cardDrawHostPrediction(null), null);
    assert.equal(cardDrawHostPrediction({ phase: "open", round: null }), null);
    assert.equal(cardDrawHostPrediction(snapshot("open", null)), null);
    assert.equal(cardDrawHostPrediction({ phase: "open", round: {} }), null);
    assert.equal(cardDrawHostPrediction(snapshot("waiting_for_draw", hidden)), null);
  });

  it("asks before locking while the featured player's answer is not in", () => {
    assert.deepEqual(cardDrawHostPrediction(snapshot("open", hidden)), {
      featuredUserId: 1,
      featuredName: FEATURED_NAME,
      lockNeedsVoid: true,
      outcome: null,
    });
    assert.equal(cardDrawHostPrediction(snapshot("open", { ...hidden, featuredAnswered: true }))!.lockNeedsVoid, false);
    // Once locked there is nothing left to ask.
    assert.equal(cardDrawHostPrediction(snapshot("locked", hidden))!.lockNeedsVoid, false);
  });

  it("shows nothing of the outcome before the card is revealed, whatever the snapshot holds", () => {
    const leaky = {
      ...hidden,
      featuredAnswered: true,
      featuredAnswer: "Cedar Ridge",
      featuredPrediction: "Birch Hollow",
      tally: [{ choice: "Cedar Ridge", count: 2 }],
      topChoices: ["Cedar Ridge"],
    };
    assert.equal(cardDrawHostPrediction(snapshot("open", leaky))!.outcome, null);
    assert.equal(cardDrawHostPrediction(snapshot("locked", leaky))!.outcome, null);
  });

  it("shows the featured player's answer, their prediction, the counts and every top guess once revealed", () => {
    const revealed = cardDrawHostPrediction(snapshot("revealed", {
      ...hidden,
      featuredAnswered: true,
      featuredAnswer: "Cedar Ridge",
      featuredPrediction: "Birch Hollow",
      tally: [
        { choice: "Amber Cove", count: 0 },
        { choice: "Birch Hollow", count: 2 },
        { choice: "Cedar Ridge", count: 2 },
        { choice: "Dune Point", count: 0 },
      ],
      topChoices: ["Birch Hollow", "Cedar Ridge"],
    }));
    assert.deepEqual(revealed!.outcome, {
      kind: "scored",
      featuredAnswer: "Cedar Ridge",
      featuredPrediction: "Birch Hollow",
      tally: [
        { choice: "Amber Cove", count: 0, top: false },
        { choice: "Birch Hollow", count: 2, top: true },
        { choice: "Cedar Ridge", count: 2, top: true },
        { choice: "Dune Point", count: 0, top: false },
      ],
      anyGuesses: true,
    });
  });

  it("says when nobody else guessed", () => {
    const revealed = cardDrawHostPrediction(snapshot("revealed", {
      ...hidden,
      featuredAnswered: true,
      featuredAnswer: "Cedar Ridge",
      featuredPrediction: "Birch Hollow",
      tally: [{ choice: "Birch Hollow", count: 0 }, { choice: "Cedar Ridge", count: 0 }],
      topChoices: [],
    }));
    assert.equal(revealed!.outcome!.kind, "scored");
    assert.equal(revealed!.outcome!.kind === "scored" && revealed!.outcome.anyGuesses, false);
    assert.equal(revealed!.outcome!.kind === "scored" && revealed!.outcome.tally.some((line) => line.top), false);
  });

  it("shows a voided card as voided", () => {
    assert.deepEqual(cardDrawHostPrediction(snapshot("revealed", { ...hidden, voided: true }))!.outcome, { kind: "voided" });
  });
});
