/**
 * Unit tests for grading utilities.
 * Run with:  node --experimental-strip-types --test src/lib/grading.test.ts
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    normalize,
    surnameOf,
    gradeAnswer,
    redactAnswerFromFeedback,
} from "./grading.ts";
import { COPY } from "@workspace/copy";

// ─── normalize ────────────────────────────────────────────────────────────────

describe("normalize", () => {
    it("lowercases and trims", () => {
        assert.equal(normalize("  Newton  "), "newton");
    });

    it("collapses internal whitespace", () => {
        assert.equal(normalize("New   Coke"), "new coke");
    });

    it("strips trailing punctuation", () => {
        assert.equal(normalize("Newton."), "newton");
        assert.equal(normalize("Newton,"), "newton");
        assert.equal(normalize("R101!"), "r101");
    });

    it("strips mid-string punctuation", () => {
        assert.equal(normalize("My.MP3.com"), "mymp3com");
    });

    it("strips citation markers [1]", () => {
        assert.equal(normalize("Newton[1]"), "newton");
        assert.equal(normalize("Newton[i]"), "newton");
    });

    it("strips diacritics", () => {
        assert.equal(normalize("Renée"), "renee");
        assert.equal(normalize("café"), "cafe");
    });

    it("drops leading article 'the'", () => {
        assert.equal(normalize("the Zune"), "zune");
        assert.equal(normalize("The Zune"), "zune");
    });

    it("drops leading article 'a'", () => {
        assert.equal(normalize("a Newton"), "newton");
    });

    it("drops leading article 'an'", () => {
        assert.equal(normalize("an Apple"), "apple");
    });

    it("does not drop articles mid-string", () => {
        assert.equal(normalize("Athe Newton"), "athe newton");
    });
});

// ─── surnameOf ────────────────────────────────────────────────────────────────

describe("surnameOf", () => {
    it("returns null for single-word names", () => {
        assert.equal(surnameOf("newton"), null);
    });

    it("returns last word for multi-word names", () => {
        assert.equal(surnameOf("steve jobs"), "jobs");
        assert.equal(surnameOf("isaac newton"), "newton");
    });
});

// ─── gradeAnswer — write_in ───────────────────────────────────────────────────

describe("gradeAnswer write_in", () => {
    const grade = (user: string, correct: string, alts: string[] = []) =>
        gradeAnswer("write_in", user, correct, 15, alts);

    it("accepts exact match", async () => {
        assert.equal((await grade("Pippin", "Pippin")).isCorrect, true);
    });

    it("accepts case-insensitive match", async () => {
        assert.equal((await grade("pippin", "Pippin")).isCorrect, true);
        assert.equal((await grade("PIPPIN", "Pippin")).isCorrect, true);
    });

    it("accepts match with trailing punctuation", async () => {
        assert.equal((await grade("Newton.", "Newton")).isCorrect, true);
    });

    it("accepts match with leading article 'the'", async () => {
        assert.equal((await grade("the Zune", "Zune")).isCorrect, true);
    });

    it("accepts match with leading article 'a'", async () => {
        assert.equal((await grade("a Newton", "Newton")).isCorrect, true);
    });

    it("accepts match with accented input", async () => {
        // player types the accented form; correct answer has no accent
        assert.equal((await grade("Renée Fleming", "Renee Fleming")).isCorrect, true);
    });

    it("accepts match with citation marker", async () => {
        assert.equal((await grade("Newton[1]", "Newton")).isCorrect, true);
    });

    it("accepts surname alone when correct answer is full name", async () => {
        assert.equal((await grade("Jobs", "Steve Jobs")).isCorrect, true);
        assert.equal((await grade("jobs", "Steve Jobs")).isCorrect, true);
    });

    it("awards full points when correct", async () => {
        assert.equal((await grade("Pippin", "Pippin")).pointsEarned, 15);
    });

    it("rejects a wrong answer", async () => {
        assert.equal((await grade("Zune", "Pippin")).isCorrect, false);
        assert.equal((await grade("Zune", "Pippin")).pointsEarned, 0);
    });

    it("does not accept first name alone", async () => {
        assert.equal((await grade("Steve", "Steve Jobs")).isCorrect, false);
    });

    it("accepts a valid alternate answer", async () => {
        assert.equal((await grade("Apple Pippin", "Pippin", ["Apple Pippin", "Bandai Pippin"])).isCorrect, true);
    });

    it("accepts alternate with trailing punctuation", async () => {
        assert.equal((await grade("Apple Pippin.", "Pippin", ["Apple Pippin"])).isCorrect, true);
    });
});

// ─── gradeAnswer — short_response ────────────────────────────────────────────

describe("gradeAnswer short_response", () => {
    const options = {
        rubric: "Name the planet's largest moon.",
        maxWords: 5,
    };

    it("awards full points for an exact answer without AI grading", async () => {
        const result = await gradeAnswer(
            "short_response",
            "Titan",
            "Titan",
            10,
            [],
            options,
            "What is Saturn's largest moon?",
        );

        assert.deepEqual(result, {
            isCorrect: true,
            pointsEarned: 10,
            feedback: "Correct.",
        });
    });

    it("awards full points for a normalized exact answer", async () => {
        const result = await gradeAnswer(
            "short_response",
            "  titan.  ",
            "Titan",
            10,
            [],
            options,
            "What is Saturn's largest moon?",
        );

        assert.equal(result.isCorrect, true);
        assert.equal(result.pointsEarned, 10);
    });

    it("gives an unrelated answer zero when AI grading is unavailable", async () => {
        const previousApiKey = process.env.GOOGLE_API_KEY;
        delete process.env.GOOGLE_API_KEY;

        try {
            const result = await gradeAnswer(
                "short_response",
                "The Pacific Ocean",
                "Titan",
                10,
                [],
                options,
                "What is Saturn's largest moon?",
            );

            assert.equal(result.isCorrect, false);
            assert.equal(result.pointsEarned, 0);
            assert.equal(result.needsReview, true);
        } finally {
            if (previousApiKey === undefined) {
                delete process.env.GOOGLE_API_KEY;
            } else {
                process.env.GOOGLE_API_KEY = previousApiKey;
            }
        }
    });
});

describe("redactAnswerFromFeedback", () => {
    const neutral = COPY.gameplay.feedbackNeutral;

    it("redacts punctuation and spacing variants of the answer", () => {
        assert.equal(
            redactAnswerFromFeedback("The correct answer is Spider Man.", "Spider-Man"),
            neutral,
        );
        assert.equal(
            redactAnswerFromFeedback("It was O Connor.", "O'Connor"),
            neutral,
        );
    });

    it("redacts markup, citation, and Unicode presentation variants", () => {
        assert.equal(
            redactAnswerFromFeedback(
                "The answer is <strong>Spider</strong> [1] Man.",
                "Spider-Man",
            ),
            neutral,
        );
        assert.equal(
            redactAnswerFromFeedback("The answer is Ｓｐｉｄｅｒ‑Ｍａｎ.", "Spider-Man"),
            neutral,
        );
    });

    it("preserves feedback that does not contain the answer", () => {
        const feedback = "Close, but not accepted.";
        assert.equal(redactAnswerFromFeedback(feedback, "Spider-Man"), feedback);
    });
});

// ─── gradeAnswer — multiple_choice / true_false ──────────────────────────────

describe("gradeAnswer multiple_choice", () => {
    const grade = (user: string, correct: string) =>
        gradeAnswer("multiple_choice", user, correct, 10, []);

    it("accepts exact match", async () => {
        assert.equal((await grade("New Coke", "New Coke")).isCorrect, true);
    });

    it("rejects wrong answer", async () => {
        assert.equal((await grade("Coke II", "New Coke")).isCorrect, false);
    });

    it("is case-insensitive", async () => {
        assert.equal((await grade("new coke", "New Coke")).isCorrect, true);
    });
});

describe("gradeAnswer multiple_choice with its choices", () => {
    const grade = async (choices: string[], user: string, correct: string, alternates: string[] = []) =>
        (await gradeAnswer("multiple_choice", user, correct, 10, alternates, { choices })).isCorrect;

    it("scores the correct choice and no choice that only looks like it", async () => {
        const cases: Array<[string[], string]> = [
            [["100%", "100", "#100", "100!"], "100%"],
            [["$5", "$50", "$500", "5%"], "5%"],
            [["1.5", "15", "150", "1500"], "1.5"],
            [["C", "C++", "C#", "Objective-C"], "C++"],
            [["A dog", "The dog", "An old dog", "Dog"], "The dog"],
            [["Steve Jobs", "Jobs", "Steve Wozniak", "Wozniak"], "Steve Jobs"],
            [['She said "I do"', "She said 'I do'", "She said I don't", "She said nothing"], "She said 'I do'"],
            // Fictional place names in a non-Latin alphabet: normalised, every one is empty.
            [["Квилхейвен", "Моссфорд", "Сидар-Ридж", "Элм"], "Моссфорд"],
            [["🎂", "🎈", "🎁", "🎉"], "🎁"],
        ];
        for (const [choices, correct] of cases) {
            for (const choice of choices) {
                assert.equal(await grade(choices, choice, correct), choice === correct, `${choice} for ${correct}`);
            }
        }
    });

    it("still accepts the correct choice when only case, spacing or HTML encoding differ", async () => {
        const choices = ["New Coke", "Coke II", "Rock &amp; Roll", "Crystal Pepsi"];
        assert.equal(await grade(choices, "new coke", "New Coke"), true);
        assert.equal(await grade(choices, "  New Coke ", "New Coke"), true);
        assert.equal(await grade(choices, "Rock & Roll", "Rock &amp; Roll"), true);
        assert.equal(await grade(choices, "Rock &amp; Roll", "Rock & Roll"), true);
        assert.equal(await grade(choices, "Coke II", "New Coke"), false);
    });

    it("scores a choice listed as an alternate answer, and only that choice", async () => {
        const choices = ["Quillhaven", "Mossford", "Cedar Ridge", "Elm Landing"];
        assert.equal(await grade(choices, "Mossford", "Quillhaven", ["Mossford"]), true);
        assert.equal(await grade(choices, "Cedar Ridge", "Quillhaven", ["Mossford"]), false);
    });

    it("falls back to comparing text when the answer or the key is none of the choices", async () => {
        // The stored key is not among the choices: as before, text decides.
        assert.equal(await grade(["Quillhaven", "Mossford"], "Quillhaven", "Old Quillhaven"), true);
        assert.equal(await grade(["Quillhaven", "Mossford"], "Mossford", "Old Quillhaven"), false);
        // No list of choices at all.
        assert.equal((await gradeAnswer("multiple_choice", "new coke", "New Coke", 10, [], null)).isCorrect, true);
        assert.equal((await gradeAnswer("multiple_choice", "new coke", "New Coke", 10, [], { choices: ["New Coke"] })).isCorrect, true);
    });

    it("leaves other question types compared as text", async () => {
        assert.equal((await gradeAnswer("write_in", "100", "100%", 10, [], { choices: ["100%", "100"] })).isCorrect, true);
    });
});

// ─── gradeAnswer — matching ───────────────────────────────────────────────────

describe("gradeAnswer matching", () => {
    const correct = "France:Paris|Japan:Tokyo|Brazil:Brasilia";

    it("full match awards full points", async () => {
        const r = await gradeAnswer("matching", correct, correct, 20, []);
        assert.equal(r.isCorrect, true);
        assert.equal(r.pointsEarned, 20);
    });

    it("partial match awards partial points", async () => {
        const partial = "France:Paris|Japan:Tokyo|Brazil:WrongCity";
        const r = await gradeAnswer("matching", partial, correct, 20, []);
        assert.equal(r.isCorrect, false);
        assert.equal(r.pointsEarned, Math.floor((2 / 3) * 20));
    });

    it("matching is case-insensitive", async () => {
        const lower = "france:paris|japan:tokyo|brazil:brasilia";
        const r = await gradeAnswer("matching", lower, correct, 20, []);
        assert.equal(r.isCorrect, true);
    });

    it("matching tolerates punctuation in pair values", async () => {
        // e.g. a value with a hyphen stripped by normalize
        const c = "DMC-12:Automotive";
        const u = "DMC12:Automotive";
        const r = await gradeAnswer("matching", u, c, 20, []);
        assert.equal(r.isCorrect, true);
    });
});
