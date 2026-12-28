/**
 * Tests for the parts of Card Draw setup shared by web and mobile. No server
 * or database needed:
 *   node --experimental-strip-types --test src/cardDrawSetup.test.ts
 * All names and codes are fictional.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import jsQR from "jsqr";
import {
  JOIN_QR_QUIET_ZONE,
  buildJoinUrl,
  checkDeckDraft,
  draftFromCards,
  formatCardNumber,
  isDeckChanged,
  joinQr,
  joinSiteLabel,
  numberInOrder,
  CARD_DRAW_CARD_TYPES,
  isCardDrawPerformanceType,
  questionTypesOffered,
  questionPointsShown,
} from "./index.ts";

const LIMITS = { maxCards: 18, maxCardNumber: 99 };

/** Draw a QR path the way an SVG renderer would, and read it back with a scanner. */
function scan(qr: { size: number; path: string }, pixelsPerModule = 4): string | null {
  const side = qr.size * pixelsPerModule;
  const pixels = new Uint8ClampedArray(side * side * 4).fill(255);
  const runs = [...qr.path.matchAll(/M(\d+) (\d+)h(\d+)v1h-(\d+)z/g)];
  // Every character of the path belongs to one of those runs.
  assert.equal(runs.map((run) => run[0]).join(""), qr.path);
  for (const [, x, y, width, back] of runs) {
    assert.equal(width, back);
    for (let row = Number(y) * pixelsPerModule; row < (Number(y) + 1) * pixelsPerModule; row += 1) {
      for (let column = Number(x) * pixelsPerModule; column < (Number(x) + Number(width)) * pixelsPerModule; column += 1) {
        pixels.set([0, 0, 0, 255], (row * side + column) * 4);
      }
    }
  }
  return jsQR(pixels, side, side)?.data ?? null;
}

describe("card draw setup — the join link", () => {
  it("is the app's own address, the join page and the encoded code", () => {
    assert.equal(buildJoinUrl("https://trivia.example.test", "PLUM7QX2"), "https://trivia.example.test/join?code=PLUM7QX2");
    // A trailing slash or a base path on the origin does not double up.
    assert.equal(buildJoinUrl("https://trivia.example.test/", "PLUM7QX2"), "https://trivia.example.test/join?code=PLUM7QX2");
    assert.equal(buildJoinUrl("https://trivia.example.test/play/", "PLUM7QX2"), "https://trivia.example.test/play/join?code=PLUM7QX2");
    assert.equal(buildJoinUrl("http://localhost:5000", "  plum7qx2 "), "http://localhost:5000/join?code=plum7qx2");
  });

  it("encodes anything in a code that would break the link", () => {
    const url = buildJoinUrl("https://trivia.example.test", "A&B=C D#E?F/G+H");
    assert.equal(url, "https://trivia.example.test/join?code=A%26B%3DC%20D%23E%3FF%2FG%2BH");
    // The join page reads it back whole.
    assert.equal(new URL(url).searchParams.get("code"), "A&B=C D#E?F/G+H");
    assert.equal(new URL(url).pathname, "/join");
  });

  it("goes nowhere but the origin it was given", () => {
    for (const origin of ["https://trivia.example.test", "http://localhost:5000", "https://trivia.example.test/play"]) {
      const url = new URL(buildJoinUrl(origin, "PLUM7QX2"));
      assert.equal(url.origin, new URL(origin).origin);
    }
  });

  it("names the site players type without the scheme", () => {
    assert.equal(joinSiteLabel("https://trivia.example.test"), "trivia.example.test");
    assert.equal(joinSiteLabel("https://trivia.example.test/"), "trivia.example.test");
    assert.equal(joinSiteLabel("http://localhost:5000"), "localhost:5000");
  });
});

describe("card draw setup — the QR code", () => {
  it("scans back to exactly the join link", () => {
    for (const [origin, code] of [
      ["https://trivia.example.test", "PLUM7QX2"],
      ["https://trivia.example.test", "ABCD"],
      ["https://trivia.example.test/play", "QUILLHAVEN12"],
      ["http://localhost:5000", "A&B=C D"],
    ] as const) {
      const url = buildJoinUrl(origin, code);
      assert.equal(scan(joinQr(url)), url);
      // And the code a phone reads out of that link is the room code.
      assert.equal(new URL(scan(joinQr(url))!).searchParams.get("code"), code);
    }
  });

  it("changes when the room code changes", () => {
    const before = joinQr(buildJoinUrl("https://trivia.example.test", "PLUM7QX2"));
    const after = joinQr(buildJoinUrl("https://trivia.example.test", "PLUM7QX3"));
    assert.notEqual(before.path, after.path);
    assert.equal(scan(after), "https://trivia.example.test/join?code=PLUM7QX3");
    // The same link always gives the same code.
    assert.deepEqual(joinQr(buildJoinUrl("https://trivia.example.test", "PLUM7QX2")), before);
  });

  it("keeps a blank margin all the way round", () => {
    const qr = joinQr(buildJoinUrl("https://trivia.example.test", "PLUM7QX2"));
    const runs = [...qr.path.matchAll(/M(\d+) (\d+)h(\d+)/g)].map(([, x, y, width]) => ({
      x: Number(x), y: Number(y), width: Number(width),
    }));
    assert.equal(Math.min(...runs.map((run) => run.x)), JOIN_QR_QUIET_ZONE);
    assert.equal(Math.min(...runs.map((run) => run.y)), JOIN_QR_QUIET_ZONE);
    assert.equal(Math.max(...runs.map((run) => run.x + run.width)), qr.size - JOIN_QR_QUIET_ZONE);
    assert.equal(Math.max(...runs.map((run) => run.y + 1)), qr.size - JOIN_QR_QUIET_ZONE);
  });
});

describe("card draw setup — card numbers", () => {
  it("writes a number as it is printed on the card", () => {
    assert.equal(formatCardNumber(2), "02");
    assert.equal(formatCardNumber(7), "07");
    assert.equal(formatCardNumber(15), "15");
    assert.equal(formatCardNumber(99), "99");
  });

  it("accepts the test deck: 02, 07 and 15", () => {
    const check = checkDeckDraft({ 101: "02", 102: "07", 103: "15" }, [101, 102, 103], LIMITS);
    assert.equal(check.ok, true);
    assert.deepEqual(check.cards, [
      { cardNumber: 2, questionId: 101 },
      { cardNumber: 7, questionId: 102 },
      { cardNumber: 15, questionId: 103 },
    ]);
    assert.deepEqual(check.errors, {});
  });

  it("reads 2, 02 and ' 2 ' as the same card, and leaves blanks without one", () => {
    for (const text of ["2", "02", " 2 ", "002"]) {
      assert.deepEqual(checkDeckDraft({ 101: text }, [101, 102], LIMITS).cards, [{ cardNumber: 2, questionId: 101 }]);
    }
    assert.deepEqual(checkDeckDraft({ 101: "", 102: "   " }, [101, 102], LIMITS), {
      cards: [], errors: {}, tooMany: false, ok: true,
    });
  });

  it("flags every question that shares a number", () => {
    const check = checkDeckDraft({ 101: "07", 102: "7", 103: "15" }, [101, 102, 103], LIMITS);
    assert.equal(check.ok, false);
    assert.deepEqual(check.errors, {
      101: { kind: "duplicate", cardNumber: 7 },
      102: { kind: "duplicate", cardNumber: 7 },
    });
  });

  it("flags numbers that are not whole numbers in range", () => {
    for (const text of ["0", "100", "-3", "2.5", "seven", "1e1", "７"]) {
      const check = checkDeckDraft({ 101: text }, [101], LIMITS);
      assert.equal(check.ok, false, text);
      assert.deepEqual(check.errors, { 101: { kind: "range" } }, text);
      assert.deepEqual(check.cards, [], text);
    }
    assert.equal(checkDeckDraft({ 101: "99" }, [101], LIMITS).ok, true);
    assert.equal(checkDeckDraft({ 101: "1" }, [101], LIMITS).ok, true);
  });

  it("allows 18 cards and no more", () => {
    const ids = Array.from({ length: 19 }, (_, index) => 200 + index);
    const draft = Object.fromEntries(ids.map((id, index) => [id, String(index + 1)]));
    const full = checkDeckDraft(draft, ids.slice(0, 18), LIMITS);
    assert.equal(full.ok, true);
    assert.equal(full.cards.length, 18);
    const over = checkDeckDraft(draft, ids, LIMITS);
    assert.equal(over.tooMany, true);
    assert.equal(over.ok, false);
  });

  it("ignores anything typed for a question that cannot be a card", () => {
    const check = checkDeckDraft({ 101: "02", 999: "02" }, [101], LIMITS);
    assert.equal(check.ok, true);
    assert.deepEqual(check.cards, [{ cardNumber: 2, questionId: 101 }]);
  });

  it("shows a saved deck as it is printed", () => {
    assert.deepEqual(
      draftFromCards([{ cardNumber: 2, questionId: 101 }, { cardNumber: 15, questionId: 103 }]),
      { 101: "02", 103: "15" },
    );
  });

  it("numbers the rest in order without touching what was typed", () => {
    assert.deepEqual(numberInOrder({ 102: "02" }, [101, 102, 103, 104], LIMITS), {
      101: "01", 102: "02", 103: "03", 104: "04",
    });
    // A number already in use further down is skipped, not reused.
    assert.deepEqual(numberInOrder({ 103: "01", 104: "03" }, [101, 102, 103, 104], LIMITS), {
      101: "02", 102: "04", 103: "01", 104: "03",
    });
    // An empty game gets 01 upward.
    assert.deepEqual(numberInOrder({}, [101, 102, 103], LIMITS), { 101: "01", 102: "02", 103: "03" });
  });

  it("stops numbering at the size of a deck", () => {
    const ids = Array.from({ length: 25 }, (_, index) => 300 + index);
    const draft = numberInOrder({}, ids, LIMITS);
    const check = checkDeckDraft(draft, ids, LIMITS);
    assert.equal(check.ok, true);
    assert.equal(check.cards.length, 18);
    assert.deepEqual(check.cards.map((card) => card.cardNumber), Array.from({ length: 18 }, (_, index) => index + 1));
  });

  it("knows whether there is anything to save", () => {
    const saved = [{ cardNumber: 2, questionId: 101 }, { cardNumber: 7, questionId: 102 }];
    assert.equal(isDeckChanged([...saved].reverse(), saved), false);
    assert.equal(isDeckChanged([saved[0]!], saved), true);
    assert.equal(isDeckChanged([{ cardNumber: 2, questionId: 102 }, { cardNumber: 7, questionId: 101 }], saved), true);
    assert.equal(isDeckChanged([], []), false);
  });
});

describe("the question types an editor offers", () => {
  // Every type the editors know, in the order they list them.
  const ALL = [
    "multiple_choice", "true_false", "write_in", "numerical", "ordering",
    "short_response", "essay", "prediction", "dare", "story",
  ] as const;

  it("a Card Draw game offers only what a card can be: trivia two ways, predict, dare and story", () => {
    assert.deepEqual(
      questionTypesOffered(ALL, true, "multiple_choice"),
      ["multiple_choice", "write_in", "prediction", "dare", "story"],
    );
    assert.deepEqual([...CARD_DRAW_CARD_TYPES].sort(), questionTypesOffered(ALL, true, "write_in").sort());
  });

  it("a regular quiz keeps every type it had, and never offers predict, dare or story", () => {
    assert.deepEqual(
      questionTypesOffered(ALL, false, "multiple_choice"),
      ["multiple_choice", "true_false", "write_in", "numerical", "ordering", "short_response", "essay"],
    );
  });

  it("keeps the type a question already has on show, in its usual place", () => {
    assert.deepEqual(
      questionTypesOffered(ALL, true, "ordering"),
      ["multiple_choice", "write_in", "ordering", "prediction", "dare", "story"],
    );
    assert.deepEqual(questionTypesOffered(ALL, false, "dare").includes("dare"), true);
    assert.deepEqual(questionTypesOffered(ALL, false, "dare").includes("story"), false);
  });

  it("knows a dare and a story as the cards performed at the table", () => {
    assert.equal(isCardDrawPerformanceType("dare"), true);
    assert.equal(isCardDrawPerformanceType("story"), true);
    for (const type of ["multiple_choice", "write_in", "prediction", "ordering", "", "Dare"]) {
      assert.equal(isCardDrawPerformanceType(type), false, type);
    }
  });

  it("shows what a card is worth in Card Draw, whatever points the question was written with", () => {
    for (const type of ["multiple_choice", "write_in", "prediction"]) {
      assert.equal(questionPointsShown("card_draw", { questionType: type, points: 10 }), 1, type);
    }
    for (const type of ["dare", "story"]) {
      assert.equal(questionPointsShown("card_draw", { questionType: type, points: 10 }), 5, type);
    }
  });

  it("shows a question's own points in every other game", () => {
    for (const playMode of ["self_paced", undefined, null, ""]) {
      assert.equal(questionPointsShown(playMode, { questionType: "multiple_choice", points: 10 }), 10);
      assert.equal(questionPointsShown(playMode, { questionType: "ordering", points: 15 }), 15);
    }
  });
});
