/**
 * Unit tests for the Card Draw answer rules. No database or server needed.
 * Run with:  node --experimental-strip-types --test src/lib/cardDraw.test.ts
 * All names and content are fictional.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    CARD_DRAW_MAX_CARD_NUMBER,
    CARD_DRAW_MAX_CARDS,
    CARD_DRAW_WRITE_IN_MAX_LENGTH,
    cardDrawAvailability,
    CARD_DRAW_QUESTION_TYPES,
    checkCardDrawAnswer,
    checkCardDrawDeck,
    isCardDrawAnswerCorrect,
    isCardDrawPerformance,
    isCardDrawPerformanceType,
    isCardDrawQuestionType,
    isPlayableCardDrawQuestion,
    rankCardDrawStandings,
    scoreCardDrawPrediction,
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
    it("accepts the trivia card types with the options they need", () => {
        assert.equal(isPlayableCardDrawQuestion(multipleChoice), true);
        assert.equal(isPlayableCardDrawQuestion(writeIn), true);
        assert.equal(isPlayableCardDrawQuestion({ questionType: "write_in", options: null }), true);
    });

    it("no longer accepts an ordering card", () => {
        assert.equal(isPlayableCardDrawQuestion(ordering), false);
        assert.equal(isCardDrawQuestionType("ordering"), false);
        assert.deepEqual([...CARD_DRAW_QUESTION_TYPES], ["multiple_choice", "write_in", "prediction", "dare", "story"]);
    });

    it("refuses other question types", () => {
        for (const questionType of ["true_false", "short_response", "matching", "slider", "multi_select", "ordering"]) {
            assert.equal(isPlayableCardDrawQuestion({ questionType, options: null }), false, questionType);
        }
    });

    it("refuses a card whose options cannot be answered", () => {
        assert.equal(isPlayableCardDrawQuestion({ questionType: "multiple_choice", options: null }), false);
        assert.equal(isPlayableCardDrawQuestion({ questionType: "multiple_choice", options: { choices: ["Only one"] } }), false);
        assert.equal(isPlayableCardDrawQuestion({ questionType: "multiple_choice", options: { choices: ["Same", "Same"] } }), false);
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

    it("refuses every answer to an ordering card, even the right sequence", () => {
        for (const answer of ["Frostlight|Petalfall|Emberwake", "Emberwake | Frostlight|Petalfall", "Frostlight"]) {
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

describe("isCardDrawAnswerCorrect", () => {
    const baker = {
        questionType: "write_in",
        questionText: "Who is the fictional baker of Brindlewick?",
        correctAnswer: "Odessa Plumtree",
        options: { alternateAnswers: ["Dessa Plumtree"] },
    };
    const festivals = {
        questionType: "ordering",
        questionText: "Put these fictional festivals in calendar order.",
        correctAnswer: "Frostlight|Petalfall|Emberwake|Duskmeet",
        options: { items: ["Frostlight", "Petalfall", "Emberwake", "Duskmeet"] },
    };
    const lighthouse = {
        questionType: "multiple_choice",
        questionText: "Which fictional town has the tallest lighthouse?",
        correctAnswer: "Tom &amp; Wren's Wharf",
        options: { choices: ["Mossford", "Tom &amp; Wren's Wharf"] },
    };

    it("accepts the answer and its accepted alternates, however they are typed", async () => {
        for (const answer of ["Odessa Plumtree", "odessa plumtree.", "  ODESSA   PLUMTREE ", "Dessa Plumtree", "dessa plumtree"]) {
            assert.equal(await isCardDrawAnswerCorrect(baker, answer), true, answer);
        }
        assert.equal(await isCardDrawAnswerCorrect(baker, "Zanzibar Quellfeather"), false);
    });

    it("never grades an ordering question: it is not a Card Draw card", async () => {
        assert.equal(await isCardDrawAnswerCorrect(festivals, "Frostlight|Petalfall|Emberwake|Duskmeet"), false);
    });

    it("grades a multiple-choice answer as players saw it", async () => {
        assert.equal(await isCardDrawAnswerCorrect(lighthouse, "Tom & Wren's Wharf"), true);
        assert.equal(await isCardDrawAnswerCorrect(lighthouse, "Mossford"), false);
    });

    it("gives the point for the marked choice only, however alike the other choices look", async () => {
        const decks: Array<[string[], string]> = [
            [["100%", "100", "#100", "100!"], "100%"],
            [["C", "C++", "C#", "Objective-C"], "C++"],
            [["A lantern", "The lantern", "An old lantern", "Lantern"], "The lantern"],
            [["Квилхейвен", "Моссфорд", "Сидар-Ридж", "Элм"], "Моссфорд"],
        ];
        for (const [choices, correctAnswer] of decks) {
            const card = { questionType: "multiple_choice", questionText: "Which one?", correctAnswer, options: { choices } };
            for (const choice of choices) {
                const sent = checkCardDrawAnswer(card, choice);
                assert.equal(sent.ok, true, choice);
                if (!sent.ok) continue;
                assert.equal(await isCardDrawAnswerCorrect(card, sent.answer), choice === correctAnswer, `${choice} for ${correctAnswer}`);
            }
        }
    });

    it("never counts a pass as correct", async () => {
        for (const question of [baker, festivals, lighthouse]) {
            assert.equal(await isCardDrawAnswerCorrect(question, ""), false);
        }
    });

    it("never grades a question type outside Card Draw, so nothing reaches AI grading", async () => {
        const essay = {
            questionType: "short_response",
            questionText: "Describe the fictional lighthouse.",
            correctAnswer: "Tall",
            options: { rubric: "Accept tall." },
        };
        // An exact match would be correct under self-paced grading; here the type is refused outright.
        assert.equal(await isCardDrawAnswerCorrect(essay, "Tall"), false);
    });
});

describe("cardDrawAvailability", () => {
    it("is off unless the server says otherwise", () => {
        assert.deepEqual(cardDrawAvailability({}), { setup: false, launch: false });
    });

    it("turns setup on by itself, and starting only together with setup", () => {
        assert.deepEqual(cardDrawAvailability({ CARD_DRAW_SETUP_ENABLED: "true" }), { setup: true, launch: false });
        assert.deepEqual(cardDrawAvailability({ CARD_DRAW_LAUNCH_ENABLED: "true" }), { setup: false, launch: false });
        assert.deepEqual(
            cardDrawAvailability({ CARD_DRAW_SETUP_ENABLED: "true", CARD_DRAW_LAUNCH_ENABLED: "true" }),
            { setup: true, launch: true },
        );
    });

    it("takes nothing but the word true", () => {
        for (const value of ["1", "yes", "TRUE", "on", " true", ""]) {
            assert.deepEqual(
                cardDrawAvailability({ CARD_DRAW_SETUP_ENABLED: value, CARD_DRAW_LAUNCH_ENABLED: value }),
                { setup: false, launch: false },
                JSON.stringify(value),
            );
        }
    });
});

describe("checkCardDrawDeck", () => {
    const deck = (...cards: Array<[number, number]>) => cards.map(([cardNumber, questionId]) => ({ cardNumber, questionId }));

    it("accepts the test deck: 02, 07 and 15", () => {
        assert.equal(checkCardDrawDeck(deck([2, 101], [7, 102], [15, 103])), null);
        // In any order, and with no cards at all.
        assert.equal(checkCardDrawDeck(deck([15, 103], [2, 101], [7, 102])), null);
        assert.equal(checkCardDrawDeck([]), null);
    });

    it("holds 18 cards and no more", () => {
        assert.equal(CARD_DRAW_MAX_CARDS, 18);
        const cards = Array.from({ length: 19 }, (_, index): [number, number] => [index + 1, 200 + index]);
        assert.equal(checkCardDrawDeck(deck(...cards.slice(0, 18))), null);
        assert.deepEqual(checkCardDrawDeck(deck(...cards)), { reason: "too_many_cards" });
    });

    it("refuses a number that is used twice, naming it once", () => {
        assert.deepEqual(
            checkCardDrawDeck(deck([7, 101], [2, 102], [7, 103], [7, 104], [2, 105])),
            { reason: "duplicate_card_number", cardNumbers: [2, 7] },
        );
    });

    it("refuses one question on two cards", () => {
        assert.deepEqual(
            checkCardDrawDeck(deck([2, 101], [7, 101])),
            { reason: "duplicate_card_question", questionIds: [101] },
        );
    });

    it("refuses numbers that are not whole or not from 1 to 99", () => {
        assert.equal(CARD_DRAW_MAX_CARD_NUMBER, 99);
        assert.equal(checkCardDrawDeck(deck([1, 101], [99, 102])), null);
        assert.deepEqual(
            checkCardDrawDeck(deck([0, 101], [7, 102], [100, 103], [2.5, 104], [-3, 105])),
            { reason: "invalid_card_number", cardNumbers: [0, 100, 2.5, -3] },
        );
        assert.deepEqual(checkCardDrawDeck(deck([Number.NaN, 101])).reason, "invalid_card_number");
    });

    it("reports a bad number before a repeated one", () => {
        assert.deepEqual(
            checkCardDrawDeck(deck([7, 101], [7, 102], [0, 103])),
            { reason: "invalid_card_number", cardNumbers: [0] },
        );
    });
});

// ── Prediction cards ─────────────────────────────────────────────────────────

const prediction = {
    questionType: "prediction",
    options: { choices: ["Amber", "Birch", "Cedar", "Dune"] },
};
// The featured player is 1; players 2 to 5 guess.
const FEATURED = 1;
const everyone = [1, 2, 3, 4, 5];
const sent = (userId: number, answer: string, predictedAnswer: string | null = null) =>
    ({ userId, answer, predictedAnswer });
const score = (
    submissions: Array<ReturnType<typeof sent>>,
    playerIds: number[] = everyone,
    featuredUserId: number | null = FEATURED,
) => scoreCardDrawPrediction({
    choices: prediction.options.choices,
    featuredUserId,
    playerIds,
    submissions,
});
const winners = (outcome: ReturnType<typeof score>) => [...outcome.winners].sort((a, b) => a - b);

describe("dare and story cards", () => {
    const dare = { questionType: "dare", questionText: "Hop on one foot while naming three fictional towns.", correctAnswer: "", options: null };
    const story = { questionType: "story", questionText: "Tell a tall tale about the Lantern Regatta.", correctAnswer: "", options: null };

    it("are the two performed types, and nothing else is", () => {
        assert.equal(isCardDrawPerformanceType("dare"), true);
        assert.equal(isCardDrawPerformanceType("story"), true);
        for (const other of ["multiple_choice", "write_in", "prediction", "ordering", "short_response", "", null, 7]) {
            assert.equal(isCardDrawPerformanceType(other), false, String(other));
        }
        assert.equal(isCardDrawPerformance(dare), true);
        assert.equal(isCardDrawPerformance(story), true);
        assert.equal(isCardDrawPerformance(multipleChoice), false);
    });

    it("are playable with nothing but their text", () => {
        assert.equal(isPlayableCardDrawQuestion({ questionType: "dare", options: null }), true);
        assert.equal(isPlayableCardDrawQuestion({ questionType: "story", options: null }), true);
        assert.equal(isPlayableCardDrawQuestion({ questionType: "story", options: {} }), true);
    });

    it("take no answer from a phone, whatever is sent", () => {
        for (const question of [dare, story]) {
            for (const answer of ["Performed", "done", "1", ""]) {
                assert.deepEqual(checkCardDrawAnswer(question, answer), { ok: false, reason: "invalid" }, answer);
            }
        }
    });

    it("are never graded from an answer: only the host's award scores them", async () => {
        for (const question of [dare, story]) {
            assert.equal(await isCardDrawAnswerCorrect(question, "Performed"), false);
            assert.equal(await isCardDrawAnswerCorrect(question, ""), false);
        }
    });
});

describe("prediction cards", () => {
    it("are playable with two or more different choices and need no answer key", () => {
        assert.equal(isPlayableCardDrawQuestion(prediction), true);
        assert.equal(isPlayableCardDrawQuestion({ questionType: "prediction", options: { choices: ["Amber"] } }), false);
        assert.equal(isPlayableCardDrawQuestion({ questionType: "prediction", options: { choices: ["Amber", "Amber"] } }), false);
        assert.equal(isPlayableCardDrawQuestion({ questionType: "prediction", options: null }), false);
    });

    it("accept exactly one of the choices as an answer", () => {
        assert.deepEqual(checkCardDrawAnswer(prediction, "Cedar"), { ok: true, answer: "Cedar" });
        assert.deepEqual(checkCardDrawAnswer(prediction, "Elm"), { ok: false, reason: "invalid" });
        assert.deepEqual(checkCardDrawAnswer(prediction, ""), { ok: false, reason: "invalid" });
    });

    it("are never graded against a stored answer", async () => {
        assert.equal(await isCardDrawAnswerCorrect({ ...prediction, correctAnswer: "" }, "Cedar"), false);
        assert.equal(await isCardDrawAnswerCorrect({ ...prediction, correctAnswer: "Cedar" }, "Cedar"), false);
    });

    it("give the point to each guess of the featured answer and to a predicted top guess", () => {
        // Featured picks Cedar and predicts Birch; the others guess Birch, Cedar, Birch, Cedar.
        const outcome = score([
            sent(1, "Cedar", "Birch"),
            sent(2, "Birch"), sent(3, "Cedar"), sent(4, "Birch"), sent(5, "Cedar"),
        ]);
        assert.equal(outcome.voided, false);
        assert.equal(outcome.featuredAnswer, "Cedar");
        assert.equal(outcome.featuredPrediction, "Birch");
        assert.deepEqual(outcome.tally, [
            { choice: "Amber", count: 0 }, { choice: "Birch", count: 2 },
            { choice: "Cedar", count: 2 }, { choice: "Dune", count: 0 },
        ]);
        // Birch and Cedar are level at the top: predicting either earns the point.
        assert.deepEqual(outcome.topChoices, ["Birch", "Cedar"]);
        assert.deepEqual(winners(outcome), [1, 3, 5]);
    });

    it("give the featured player nothing for a prediction that is not a top guess", () => {
        const outcome = score([
            sent(1, "Cedar", "Dune"),
            sent(2, "Birch"), sent(3, "Cedar"), sent(4, "Birch"), sent(5, "Birch"),
        ]);
        assert.deepEqual(outcome.topChoices, ["Birch"]);
        assert.deepEqual(winners(outcome), [3]);
    });

    it("leave the featured player's own picks out of the count", () => {
        // Without the featured player's Cedar, Birch alone is on top.
        const outcome = score([sent(1, "Cedar", "Cedar"), sent(2, "Birch"), sent(3, "Cedar"), sent(4, "Birch")]);
        assert.deepEqual(outcome.tally.find((line) => line.choice === "Cedar"), { choice: "Cedar", count: 1 });
        assert.deepEqual(outcome.topChoices, ["Birch"]);
        assert.deepEqual(winners(outcome), [3]);
    });

    it("leave passes and missing players out of the count", () => {
        const outcome = score([sent(1, "Cedar", "Amber"), sent(2, ""), sent(3, "Amber")]);
        assert.deepEqual(outcome.tally.map((line) => line.count), [1, 0, 0, 0]);
        assert.deepEqual(outcome.topChoices, ["Amber"]);
        assert.deepEqual(winners(outcome), [1]);
    });

    it("give the featured player nothing when nobody guessed", () => {
        const outcome = score([sent(1, "Cedar", "Birch"), sent(2, ""), sent(3, "")]);
        assert.equal(outcome.voided, false);
        assert.deepEqual(outcome.topChoices, []);
        assert.deepEqual(outcome.tally.map((line) => line.count), [0, 0, 0, 0]);
        assert.deepEqual(winners(outcome), []);
    });

    it("void the card when the featured player sent nothing, passed, or is not known", () => {
        const guesses = [sent(2, "Cedar"), sent(3, "Birch"), sent(4, "Cedar"), sent(5, "Cedar")];
        for (const outcome of [
            score(guesses),
            score([sent(1, "", null), ...guesses]),
            score(guesses, everyone, null),
        ]) {
            assert.equal(outcome.voided, true);
            assert.equal(outcome.featuredAnswer, null);
            assert.equal(outcome.featuredPrediction, null);
            assert.deepEqual(outcome.tally, []);
            assert.deepEqual(outcome.topChoices, []);
            assert.deepEqual(winners(outcome), []);
        }
    });

    it("score only the players in the game at Reveal", () => {
        // Player 5 guessed and then left: their guess neither scores nor counts.
        const outcome = score(
            [sent(1, "Cedar", "Cedar"), sent(2, "Birch"), sent(5, "Cedar")],
            [1, 2],
        );
        assert.deepEqual(outcome.topChoices, ["Birch"]);
        assert.deepEqual(winners(outcome), []);
    });

    it("ignore anything that is not one of the choices", () => {
        const outcome = score([sent(1, "Cedar", "Elm"), sent(2, "Elm"), sent(3, "Cedar")]);
        assert.equal(outcome.featuredPrediction, null);
        assert.deepEqual(outcome.topChoices, ["Cedar"]);
        assert.deepEqual(winners(outcome), [3]);
    });
});
