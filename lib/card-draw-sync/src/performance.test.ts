/**
 * Unit tests for dare and story cards in the shared Card Draw logic: what a
 * phone shows and what the host screen shows while one is performed and once
 * the host has awarded it.
 * Run with:  node --experimental-strip-types --test src/performance.test.ts
 * All names and content are fictional.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CARD_DRAW_PERFORMANCE_PASS,
  CARD_DRAW_PERFORMANCE_SCORES,
  cardDrawHostPerformance,
  cardDrawHostScreen,
  cardDrawPerformanceKind,
  cardDrawPerformanceScoreColor,
  cardDrawPlayerPerformance,
  cardDrawPlayerScreen,
  isCardDrawPerformancePoints,
} from "./index.ts";

const PLAYERS = [
  { userId: 11, userName: "Marigold" },
  { userId: 12, userName: "Thaddeus" },
  { userId: 13, userName: "Juniper" },
];
const standings = (totals: number[]) =>
  PLAYERS.map((player, index) => ({ ...player, totalPoints: totals[index]!, rank: 1 }));
const question = (questionType: string) => ({ questionType });

describe("which cards are performed", () => {
  it("dare and story are, and nothing else is", () => {
    assert.equal(cardDrawPerformanceKind("dare"), "dare");
    assert.equal(cardDrawPerformanceKind("story"), "story");
    for (const other of ["multiple_choice", "write_in", "prediction", "ordering", "", null, undefined]) {
      assert.equal(cardDrawPerformanceKind(other), null, String(other));
    }
  });
});

describe("what the host can give for a dare or story card", () => {
  it("is a score from 1 to 5, or a pass worth 0", () => {
    assert.deepEqual([...CARD_DRAW_PERFORMANCE_SCORES], [1, 2, 3, 4, 5]);
    assert.equal(CARD_DRAW_PERFORMANCE_PASS, 0);
    for (const points of [0, 1, 2, 3, 4, 5]) assert.equal(isCardDrawPerformancePoints(points), true, String(points));
    for (const other of [6, -1, 2.5, "3", null, undefined, true]) {
      assert.equal(isCardDrawPerformancePoints(other), false, String(other));
    }
  });

  it("draws each award in its own colour, and anything else as a pass", () => {
    const colors = [0, 1, 2, 3, 4, 5].map((points) => cardDrawPerformanceScoreColor(points));
    assert.equal(new Set(colors).size, 6);
    for (const color of colors) assert.match(color, /^#[0-9a-f]{6}$/);
    assert.equal(cardDrawPerformanceScoreColor(null), colors[0]);
    assert.equal(cardDrawPerformanceScoreColor(9), colors[0]);
  });
});

describe("a dare or story card on a phone", () => {
  const open = {
    phase: "open",
    round: {
      roundId: 7,
      submittedAnswer: null,
      result: null,
      question: question("dare"),
      performance: { performerName: null, isPerformer: false, points: null },
    },
  };

  it("has nothing to answer: the phone watches the table", () => {
    assert.deepEqual(cardDrawPlayerScreen(open, "active"), { stage: "performing", answer: null, result: null, standings: null });
    assert.deepEqual(cardDrawPlayerPerformance(open), { kind: "dare", performerName: null, isPerformer: false, points: null });
  });

  it("never offers an answer control, even with a stale receipt", () => {
    const screen = cardDrawPlayerScreen(open, "active", { roundId: 7, submittedAnswer: "Quillhaven" });
    assert.equal(screen.stage, "performing");
    assert.equal(screen.answer, null);
  });

  it("shows who drew the card, and the award, once the host has given it", () => {
    const watcher = {
      phase: "revealed",
      round: {
        roundId: 7,
        submittedAnswer: null,
        result: { points: 0, totalScore: 3 },
        question: question("story"),
        performance: { performerName: "Thaddeus", isPerformer: false, points: 4 },
      },
    };
    assert.deepEqual(cardDrawPlayerScreen(watcher, "active"), {
      stage: "revealed",
      answer: null,
      result: { points: 0, totalScore: 3 },
      standings: null,
    });
    // Someone watching scored nothing themselves, and still sees what the performer was given.
    assert.deepEqual(cardDrawPlayerPerformance(watcher), { kind: "story", performerName: "Thaddeus", isPerformer: false, points: 4 });

    const performer = {
      phase: "revealed",
      round: {
        ...watcher.round,
        result: { points: 4, totalScore: 8 },
        performance: { performerName: "Thaddeus", isPerformer: true, points: 4 },
      },
    };
    assert.deepEqual(cardDrawPlayerScreen(performer, "active").result, { points: 4, totalScore: 8 });
    assert.equal(cardDrawPlayerPerformance(performer)?.isPerformer, true);
    assert.equal(cardDrawPlayerPerformance(performer)?.points, 4);

    // A pass is an award of 0, not a missing one.
    const passed = { phase: "revealed", round: { ...watcher.round, performance: { performerName: "Thaddeus", isPerformer: false, points: 0 } } };
    assert.equal(cardDrawPlayerPerformance(passed)?.points, 0);
  });

  it("is not a performed card when the card in play is a question", () => {
    const trivia = {
      phase: "open",
      round: { roundId: 7, submittedAnswer: null, result: null, question: question("multiple_choice"), performance: null },
    };
    assert.equal(cardDrawPlayerScreen(trivia, "active").stage, "open");
    assert.equal(cardDrawPlayerPerformance(trivia), null);
    assert.equal(cardDrawPlayerPerformance(null), null);
    assert.equal(cardDrawPlayerPerformance({ round: null }), null);
  });

  it("goes back to waiting when the card is put away, and to the end when the game is over", () => {
    assert.equal(cardDrawPlayerScreen({ phase: "waiting_for_draw", round: null }, "active").stage, "waiting");
    assert.equal(cardDrawPlayerScreen(open, "completed").stage, "completed");
  });
});

describe("a dare or story card on the host screen", () => {
  const cards = [{ cardNumber: 5, played: true }, { cardNumber: 2, played: false }];
  const open = {
    phase: "open",
    cards,
    standings: standings([2, 2, 1]),
    round: {
      roundId: 40,
      cardNumber: 5,
      submissions: [],
      results: null,
      question: question("dare"),
      performance: { performerUserId: null, performerName: null, points: null },
    },
  };

  it("asks who drew the card instead of waiting for answers", () => {
    const screen = cardDrawHostScreen(open);
    assert.equal(screen.stage, "performing");
    assert.equal(screen.cardNumber, 5);
    // Every player is listed to choose from.
    assert.deepEqual(screen.players.map((player) => player.userName), ["Marigold", "Thaddeus", "Juniper"]);
    assert.equal(screen.board, null);
    assert.deepEqual(cardDrawHostPerformance(open), { kind: "dare", performerUserId: null, performerName: null, points: null });
  });

  it("shows the board once the award is given, with the points on the player who drew it", () => {
    const revealed = {
      ...open,
      phase: "revealed",
      standings: standings([2, 7, 1]),
      round: {
        ...open.round,
        results: [
          { userId: 11, userName: "Marigold", submittedAnswer: null, points: 0 },
          { userId: 12, userName: "Thaddeus", submittedAnswer: null, points: 5 },
          { userId: 13, userName: "Juniper", submittedAnswer: null, points: 0 },
        ],
        performance: { performerUserId: 12, performerName: "Thaddeus", points: 5 },
      },
    };
    const screen = cardDrawHostScreen(revealed);
    assert.equal(screen.stage, "revealed");
    assert.deepEqual(
      (screen.board ?? []).map((row) => [row.userName, row.points, row.totalPoints]).sort(),
      [["Juniper", 0, 1], ["Marigold", 0, 2], ["Thaddeus", 5, 7]],
    );
    assert.deepEqual(cardDrawHostPerformance(revealed), { kind: "dare", performerUserId: 12, performerName: "Thaddeus", points: 5 });
  });

  it("is not a performed card for a question, or when no card is in play", () => {
    const trivia = { ...open, round: { ...open.round, question: question("write_in"), performance: null } };
    assert.equal(cardDrawHostScreen(trivia).stage, "open");
    assert.equal(cardDrawHostPerformance(trivia), null);
    assert.equal(cardDrawHostPerformance(null), null);
    assert.equal(cardDrawHostPerformance({ ...open, phase: "waiting_for_draw" }), null);
  });
});
