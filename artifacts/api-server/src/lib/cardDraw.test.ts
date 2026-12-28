/**
 * Unit tests for the Card Draw answer rules. No database or server needed.
 * Run with:  node --experimental-strip-types --test src/lib/cardDraw.test.ts
 * All names and content are fictional.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    CARD_DRAW_WRITE_IN_MAX_LENGTH,
    checkCardDrawAnswer,
    isPlayableCardDrawQuestion,
    rankCardDrawStandings,
} from "./cardDraw.ts";
import { RAW_SLURS } from "./slurList.ts";

const multipleChoice = {
    questionType: "multiple_choice",
    options: { choices: ["Mossford", "Quillhaven", "Tom &amp; Wren's Wharf"] },
};
const ordering = {
    questionType: "ordering",
    options: { items: ["Frostlight", "Petalfall", "Emberwake"] },
};
const writeIn = { questionType: "write_in", options: { alternateAnswers: ["Dessa Plumtree"] } };

describe("isPlayableCardDrawQuestion", () => {
    it("accepts the three card types with the options they need", () => {
        assert.equal(isPlayableCardDrawQuestion(multipleChoice), true);
        assert.equal(isPlayableCardDrawQuestion(ordering), true);
        assert.equal(isPlayableCardDrawQuestion(writeIn), true);
        assert.equal(isPlayableCardDrawQuestion({ questionType: "write_in", options: null }), true);
    });

    it("refuses other question types", () => {
        for (const questionType of ["true_false", "short_response", "matching", "slider", "multi_select"]) {
            assert.equal(isPlayableCardDrawQuestion({ questionType, options: null }), false, questionType);
        }
    });

    it("refuses a card whose options cannot be answered", () => {
        assert.equal(isPlayableCardDrawQuestion({ questionType: "multiple_choice", options: null }), false);
        assert.equal(isPlayableCardDrawQuestion({ questionType: "multiple_choice", options: { choices: ["Only one"] } }), false);
        assert.equal(isPlayableCardDrawQuestion({ questionType: "multiple_choice", options: { choices: ["Same", "Same"] } }), false);
        assert.equal(isPlayableCardDrawQuestion({ questionType: "ordering", options: { items: ["One", ""] } }), false);
        assert.equal(isPlayableCardDrawQuestion({ questionType: "ordering", options: {} }), false);
    });
});

describe("checkCardDrawAnswer", () => {
    it("accepts exactly one of a multiple-choice card's choices, as players see them", () => {
        assert.deepEqual(checkCardDrawAnswer(multipleChoice, " Quillhaven "), { ok: true, answer: "Quillhaven" });
        assert.deepEqual(
            checkCardDrawAnswer(multipleChoice, "Tom & Wren's Wharf"),
            { ok: true, answer: "Tom & Wren's Wharf" },
        );
        for (const answer of ["Brindlewick", "quillhaven", "Mossford|Quillhaven", "", "   "]) {
            assert.deepEqual(checkCardDrawAnswer(multipleChoice, answer), { ok: false, reason: "invalid" }, answer);
        }
    });

    it("accepts an ordering answer only when it lists every item once", () => {
        assert.deepEqual(
            checkCardDrawAnswer(ordering, "Emberwake | Frostlight|Petalfall"),
            { ok: true, answer: "Emberwake|Frostlight|Petalfall" },
        );
        for (const answer of [
            "Emberwake|Frostlight",
            "Emberwake|Frostlight|Frostlight",
            "Emberwake|Frostlight|Petalfall|Mossford",
            "Emberwake|Frostlight|Elsewhere",
        ]) {
            assert.deepEqual(checkCardDrawAnswer(ordering, answer), { ok: false, reason: "invalid" }, answer);
        }
    });

    it("accepts a short fill-in of any wording, right or wrong", () => {
        assert.deepEqual(checkCardDrawAnswer(writeIn, "  Odessa Plumtree "), { ok: true, answer: "Odessa Plumtree" });
        assert.deepEqual(checkCardDrawAnswer(writeIn, "no idea"), { ok: true, answer: "no idea" });
        assert.deepEqual(
            checkCardDrawAnswer(writeIn, "x".repeat(CARD_DRAW_WRITE_IN_MAX_LENGTH)).ok,
            true,
        );
    });

    it("refuses a blank or overlong fill-in", () => {
        assert.deepEqual(checkCardDrawAnswer(writeIn, "   "), { ok: false, reason: "invalid" });
        assert.deepEqual(
            checkCardDrawAnswer(writeIn, "x".repeat(CARD_DRAW_WRITE_IN_MAX_LENGTH + 1)),
            { ok: false, reason: "invalid" },
        );
    });

    it("sends a fill-in through the content filter", () => {
        // Taken from the server's own list so no such word is written here.
        assert.deepEqual(checkCardDrawAnswer(writeIn, RAW_SLURS[0]!), { ok: false, reason: "content_filtered" });
    });

    it("refuses any answer to a card type it does not know", () => {
        assert.deepEqual(
            checkCardDrawAnswer({ questionType: "true_false", options: null }, "true"),
            { ok: false, reason: "invalid" },
        );
    });
});

describe("rankCardDrawStandings", () => {
    it("shares a rank between level players and skips the next one", () => {
        const ranked = rankCardDrawStandings([
            { userName: "Pip Fictional", totalPoints: 1 },
            { userName: "Wren Fictional", totalPoints: 3 },
            { userName: "Odo Fictional", totalPoints: 1 },
            { userName: "Tamsin Fictional", totalPoints: 0 },
        ]);
        assert.deepEqual(
            ranked.map((player) => [player.userName, player.rank]),
            [["Wren Fictional", 1], ["Pip Fictional", 2], ["Odo Fictional", 2], ["Tamsin Fictional", 4]],
        );
    });

    it("ranks everyone first before any points exist", () => {
        const ranked = rankCardDrawStandings([
            { userName: "Pip Fictional", totalPoints: 0 },
            { userName: "Wren Fictional", totalPoints: 0 },
        ]);
        assert.deepEqual(ranked.map((player) => player.rank), [1, 1]);
        assert.deepEqual(ranked.map((player) => player.userName), ["Pip Fictional", "Wren Fictional"]);
    });
});
