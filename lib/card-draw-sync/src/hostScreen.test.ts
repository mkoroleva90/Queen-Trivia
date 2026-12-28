/**
 * Run with:
 *   node --experimental-strip-types --test src/hostScreen.test.ts
 * All content is fictional.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { cardDrawGridColumns, cardDrawHostErrorMessage, cardDrawHostScreen, type CardDrawHostScreenSnapshot } from "./index.ts";

const PLAYERS = [
  { userId: 11, userName: "Marigold" },
  { userId: 12, userName: "Thaddeus" },
  { userId: 13, userName: "Juniper" },
  { userId: 14, userName: "Caspian" },
  { userId: 15, userName: "Ottoline" },
];
const standings = (totals: number[], ranks: number[]) =>
  PLAYERS.map((player, index) => ({ ...player, totalPoints: totals[index]!, rank: ranks[index]! }));
const DECK = [{ cardNumber: 15, played: false }, { cardNumber: 2, played: false }, { cardNumber: 7, played: false }];

const snapshot = (over: Partial<CardDrawHostScreenSnapshot>): CardDrawHostScreenSnapshot => ({
  phase: "waiting_for_draw",
  cards: DECK,
  round: null,
  standings: standings([0, 0, 0, 0, 0], [1, 1, 1, 1, 1]),
  ...over,
});
const round = (cardNumber: number, answeredBy: number[], results: NonNullable<CardDrawHostScreenSnapshot["round"]>["results"] = null) => ({
  roundId: 40,
  cardNumber,
  submissions: answeredBy.map((userId) => ({ userId })),
  results,
});

describe("cardDrawHostScreen", () => {
  it("is loading until the first snapshot arrives", () => {
    const screen = cardDrawHostScreen(null);
    assert.equal(screen.stage, "loading");
    assert.deepEqual(screen.cards, []);
    assert.equal(screen.board, null);
  });

  it("shows the whole deck, lowest number first, before any card is drawn", () => {
    const screen = cardDrawHostScreen(snapshot({}));
    assert.equal(screen.stage, "draw");
    assert.deepEqual(screen.cards.map((card) => card.cardNumber), [2, 7, 15]);
    assert.equal(screen.unplayedCards, 3);
    assert.equal(screen.cardNumber, null);
    assert.equal(screen.playerCount, 5);
    assert.equal(screen.board, null);
  });

  it("counts who has answered the open card, by name, without what they sent", () => {
    const screen = cardDrawHostScreen(snapshot({
      phase: "open",
      cards: [{ cardNumber: 15, played: true }, { cardNumber: 2, played: false }, { cardNumber: 7, played: false }],
      round: round(15, [13, 11, 14, 12]),
    }));
    assert.equal(screen.stage, "open");
    assert.equal(screen.cardNumber, 15);
    assert.equal(screen.answeredCount, 4);
    assert.equal(screen.playerCount, 5);
    assert.equal(screen.missingCount, 1);
    assert.deepEqual(
      screen.players.map((player) => [player.userName, player.answered]),
      [["Marigold", true], ["Thaddeus", true], ["Juniper", true], ["Caspian", true], ["Ottoline", false]],
    );
    assert.equal(screen.board, null);
    assert.equal(JSON.stringify(screen).includes("submittedAnswer"), false);
  });

  it("does not count an answer from someone who is no longer in the game", () => {
    const screen = cardDrawHostScreen(snapshot({ phase: "open", round: round(15, [11, 99]) }));
    assert.equal(screen.answeredCount, 1);
    assert.equal(screen.missingCount, 4);
  });

  it("keeps the count and shows no board while locked", () => {
    const screen = cardDrawHostScreen(snapshot({ phase: "locked", round: round(15, [11, 12, 13, 14]) }));
    assert.equal(screen.stage, "locked");
    assert.equal(screen.answeredCount, 4);
    assert.equal(screen.missingCount, 1);
    assert.equal(screen.board, null);
  });

  it("never builds a board before the reveal, even if results were sent early", () => {
    const early = PLAYERS.map((player) => ({ ...player, submittedAnswer: "Quillhaven", points: 1 }));
    for (const phase of ["open", "locked", "waiting_for_draw"]) {
      assert.equal(cardDrawHostScreen(snapshot({ phase, round: round(15, [11], early) })).board, null, phase);
    }
  });

  it("puts name, response, points, total and rank together at the reveal, best first", () => {
    const screen = cardDrawHostScreen(snapshot({
      phase: "revealed",
      cards: [{ cardNumber: 15, played: true }, { cardNumber: 2, played: true }, { cardNumber: 7, played: false }],
      round: round(2, [11, 12, 13, 14], [
        { ...PLAYERS[0]!, submittedAnswer: "Mossford", points: 0 },
        { ...PLAYERS[1]!, submittedAnswer: "Quillhaven", points: 1 },
        { ...PLAYERS[2]!, submittedAnswer: "Quillhaven", points: 1 },
        { ...PLAYERS[3]!, submittedAnswer: "", points: 0 },
        { ...PLAYERS[4]!, submittedAnswer: null, points: 0 },
      ]),
      standings: standings([1, 2, 1, 0, 0], [2, 1, 2, 4, 4]),
    }));
    assert.equal(screen.stage, "revealed");
    assert.equal(screen.unplayedCards, 1);
    assert.deepEqual(screen.board, [
      { userId: 12, userName: "Thaddeus", answer: "Quillhaven", points: 1, totalPoints: 2, rank: 1 },
      // Tied players keep the server's order.
      { userId: 11, userName: "Marigold", answer: "Mossford", points: 0, totalPoints: 1, rank: 2 },
      { userId: 13, userName: "Juniper", answer: "Quillhaven", points: 1, totalPoints: 1, rank: 2 },
      // A pass and nothing sent both read as no answer.
      { userId: 14, userName: "Caspian", answer: null, points: 0, totalPoints: 0, rank: 4 },
      { userId: 15, userName: "Ottoline", answer: null, points: 0, totalPoints: 0, rank: 4 },
    ]);
  });

  it("leaves someone who joined after the card was scored off its board", () => {
    const screen = cardDrawHostScreen(snapshot({
      phase: "revealed",
      round: round(2, [11], [{ ...PLAYERS[0]!, submittedAnswer: "Quillhaven", points: 1 }]),
      standings: [...standings([1, 0, 0, 0, 0], [1, 2, 2, 2, 2]), { userId: 16, userName: "Latecomer", totalPoints: 0, rank: 2 }],
    }));
    assert.deepEqual(screen.board!.map((row) => row.userName), ["Marigold"]);
    assert.equal(screen.playerCount, 6);
  });

  it("goes back to the grid after Draw next, with played numbers marked and totals kept", () => {
    const screen = cardDrawHostScreen(snapshot({
      cards: [{ cardNumber: 15, played: true }, { cardNumber: 2, played: true }, { cardNumber: 7, played: false }],
      standings: standings([1, 2, 1, 0, 0], [2, 1, 2, 4, 4]),
    }));
    assert.equal(screen.stage, "draw");
    assert.deepEqual(screen.cards, [
      { cardNumber: 2, played: true }, { cardNumber: 7, played: false }, { cardNumber: 15, played: true },
    ]);
    assert.equal(screen.unplayedCards, 1);
    assert.equal(screen.board, null);
    assert.equal(screen.answeredCount, 0);
  });

  it("stays on the grid when every card, the highest included, has been played", () => {
    const screen = cardDrawHostScreen(snapshot({ cards: DECK.map((card) => ({ ...card, played: true })) }));
    assert.equal(screen.stage, "draw");
    assert.equal(screen.unplayedCards, 0);
  });

  it("offers nothing to act on for a phase it does not know", () => {
    assert.equal(cardDrawHostScreen(snapshot({ phase: "volunteer_scene", round: round(15, []) })).stage, "loading");
  });
});

describe("cardDrawHostErrorMessage", () => {
  it("gives the server's wording for a refused action, and nothing for a dropped connection", () => {
    assert.equal(
      cardDrawHostErrorMessage({ status: 409, data: { error: "That card has already been played.", code: "card_already_played" } }),
      "That card has already been played.",
    );
    assert.equal(cardDrawHostErrorMessage(new TypeError("Failed to fetch")), null);
    assert.equal(cardDrawHostErrorMessage({ status: 500, data: { error: "Internal error" } }), null);
  });
});

describe("cardDrawGridColumns — how many numbers go on a row", () => {
  it("gives a small deck fewer, larger numbers and a full deck of 18 five to a row", () => {
    assert.deepEqual([1, 3, 6].map(cardDrawGridColumns), [3, 3, 3]);
    assert.deepEqual([7, 12].map(cardDrawGridColumns), [4, 4]);
    assert.deepEqual([13, 18].map(cardDrawGridColumns), [5, 5]);
  });
});
