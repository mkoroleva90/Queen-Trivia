/**
 * Unit tests for the grand finale in the shared Card Draw logic: what a
 * phone and the host screen show once every regular card has been played,
 * and once the host has started the finale.
 * Run with:  node --experimental-strip-types --test src/finale.test.ts
 * All names and content are fictional.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { cardDrawGridColumns, cardDrawHostScreen, cardDrawPlayerScreen } from "./index.ts";

const STANDINGS = [
  { userId: 11, userName: "Marigold", totalPoints: 14, rank: 1 },
  { userId: 12, userName: "Thaddeus", totalPoints: 9, rank: 2 },
];
const card = (cardNumber: number, played: boolean) => ({ cardNumber, played });
const STARTED = "2026-01-01T20:00:00.000Z";

describe("a phone and the finale", () => {
  const between = { phase: "waiting_for_draw", round: null };

  it("waits for the next card while the finale is not due", () => {
    assert.equal(cardDrawPlayerScreen({ ...between, finale: null }, "active").stage, "waiting");
    assert.equal(cardDrawPlayerScreen(between, "active").stage, "waiting");
  });

  it("says the finale is next once every regular card is done", () => {
    const screen = cardDrawPlayerScreen({ ...between, finale: { started: false } }, "active");
    assert.deepEqual(screen, { stage: "finale_ready", answer: null, result: null, standings: null });
  });

  it("shows the finale once the host has started it, with nothing to answer", () => {
    const screen = cardDrawPlayerScreen({ ...between, finale: { started: true } }, "active");
    assert.deepEqual(screen, { stage: "finale", answer: null, result: null, standings: null });
  });

  it("shows the end of the game over anything else", () => {
    assert.equal(cardDrawPlayerScreen({ ...between, finale: { started: true } }, "completed").stage, "completed");
  });

  it("stays on a card that is still in play", () => {
    const revealed = {
      phase: "revealed",
      round: { roundId: 5, submittedAnswer: "Quillhaven", result: { points: 1, totalScore: 14 } },
      finale: null,
    };
    assert.equal(cardDrawPlayerScreen(revealed, "active").stage, "revealed");
  });
});

describe("the host screen and the finale", () => {
  const base = { phase: "waiting_for_draw", round: null, standings: STANDINGS };

  it("has no finale number for a deck without one", () => {
    const screen = cardDrawHostScreen({ ...base, cards: [card(1, false), card(2, true)], finale: null });
    assert.equal(screen.stage, "draw");
    assert.equal(screen.finaleCardNumber, null);
    assert.equal(cardDrawHostScreen({ ...base, cards: [card(1, true)] }).stage, "draw");
    assert.equal(cardDrawHostScreen(null).finaleCardNumber, null);
  });

  it("keeps the finale apart from the cards to draw while some are unplayed", () => {
    const screen = cardDrawHostScreen({
      ...base,
      cards: [card(1, true), card(2, false)],
      finale: { cardNumber: 18, ready: false, startedAt: null },
    });
    assert.equal(screen.stage, "draw");
    assert.equal(screen.finaleCardNumber, 18);
    assert.deepEqual(screen.cards.map((entry) => entry.cardNumber), [1, 2]);
    assert.equal(screen.unplayedCards, 1);
  });

  it("offers the finale once every regular card is played and put away", () => {
    const screen = cardDrawHostScreen({
      ...base,
      cards: [card(1, true), card(2, true)],
      finale: { cardNumber: 18, ready: true, startedAt: null },
    });
    assert.equal(screen.stage, "finale_ready");
    assert.equal(screen.unplayedCards, 0);
    assert.equal(screen.board, null);
  });

  it("stays on the last card's results until the host moves on", () => {
    const screen = cardDrawHostScreen({
      phase: "revealed",
      round: {
        roundId: 9,
        cardNumber: 2,
        question: { questionType: "multiple_choice" },
        submissions: STANDINGS.map(({ userId, userName }) => ({ userId, userName, submittedAnswer: "Quillhaven" })),
        awards: STANDINGS.map(({ userId }) => ({ userId, points: 1 })),
      },
      cards: [card(1, true), card(2, true)],
      standings: STANDINGS,
      finale: { cardNumber: 18, ready: false, startedAt: null },
    });
    assert.equal(screen.stage, "revealed");
    assert.equal(screen.unplayedCards, 0);
    assert.equal(screen.finaleCardNumber, 18);
  });

  it("shows the finale once it has started, whatever else is said", () => {
    const screen = cardDrawHostScreen({
      ...base,
      cards: [card(1, true), card(2, true)],
      finale: { cardNumber: 18, ready: false, startedAt: STARTED },
    });
    assert.equal(screen.stage, "finale");
    assert.equal(screen.board, null);
  });

  it("gives the finale tile its own place on the grid", () => {
    // Fifteen regular cards and the finale: sixteen tiles.
    assert.equal(cardDrawGridColumns(16), cardDrawGridColumns(15 + 1));
    assert.ok([3, 4, 5].includes(cardDrawGridColumns(16)));
  });
});
