import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  CARD_DRAW_BIRTHDAY_TEMPLATE,
  CARD_DRAW_IMPORT_FORMATS,
  CARD_DRAW_IMPORT_LIMITS,
  cardDrawImportCards,
  cardDrawImportFormatCounts,
  cardDrawImportCorrectChoice,
  cardDrawImportFormatOf,
  cardDrawImportQuestion,
  cardDrawImportTemplate,
  checkCardDrawImport,
  checkCardDrawImportRows,
  editCardDrawImportRow,
  isCardDrawImportFormat,
  isCardDrawImportMultipleChoice,
  parseCardDrawImportAliases,
  parseMissionNumber,
  readCardDrawImport,
  removeCardDrawImportChoice,
  type CardDrawImportCard,
  type CardDrawImportCheckable,
  type CardDrawImportRow,
} from "./index.ts";
import {
  FIXTURE_HEADER,
  FIXTURE_MISSIONS,
  FIXTURE_ORDER,
  fixtureCsv,
  missionLine,
} from "./fixture.ts";

function read(text: string): { rows: CardDrawImportRow[]; ignoredRows: number } {
  const result = readCardDrawImport(text);
  assert.equal(result.ok, true, JSON.stringify(result));
  if (!result.ok) throw new Error("unreachable");
  return result;
}

const byNumber = (rows: CardDrawImportRow[], number: number): CardDrawImportRow => {
  const row = rows.find((candidate) => candidate.cardNumber === number);
  assert.ok(row, `card ${number}`);
  return row;
};

const mission = (number: number) => FIXTURE_MISSIONS.find((candidate) => candidate.number === number)!;

/** A checkable card that is fine as it stands. */
const good = (cardNumber: number, change: Partial<CardDrawImportCheckable> = {}): CardDrawImportCheckable => ({
  cardNumber,
  format: "trivia",
  prompt: "Which fictional town has the clock tower?",
  choices: [],
  acceptedAnswer: "Brindlewick",
  aliases: [],
  ...change,
});

/** A preview row in the form that is checked. */
const cardDrawImportRowCheckableOf = (row: CardDrawImportRow): CardDrawImportCheckable => ({
  cardNumber: row.cardNumber,
  format: row.format,
  prompt: row.prompt,
  choices: row.choices,
  acceptedAnswer: row.acceptedAnswer,
  aliases: parseCardDrawImportAliases(row.aliasesText),
});

/** Eighteen good cards, with some replaced. */
const deck = (changes: Record<number, Partial<CardDrawImportCheckable>> = {}): CardDrawImportCheckable[] =>
  Array.from({ length: 18 }, (_, index) => good(index + 1, changes[index + 1]));

describe("finding the cards in the export", () => {
  test("the header is found below a blank first column, a title and notes", () => {
    const { rows } = read(fixtureCsv());
    assert.equal(rows.length, 18);
    assert.equal(byNumber(rows, 1).title, "Lighthouse Row");
    assert.equal(byNumber(rows, 1).challenge, "TRIVIA");
    assert.equal(byNumber(rows, 1).prompt, "Which fictional town has the tallest lighthouse?");
  });

  test("a shuffled export comes back in card order, with every number read from its own cell", () => {
    assert.notDeepEqual(FIXTURE_ORDER, [...FIXTURE_ORDER].sort((a, b) => a - b));
    const { rows } = read(fixtureCsv());
    assert.deepEqual(rows.map((row) => row.cardNumber), Array.from({ length: 18 }, (_, index) => index + 1));
    for (const row of rows) assert.equal(row.title, mission(row.cardNumber!).title);
  });

  test("the same cards are read whatever order the rows are in", () => {
    const sorted = read(fixtureCsv({ missions: FIXTURE_MISSIONS })).rows;
    const reversed = read(fixtureCsv({ missions: [...FIXTURE_MISSIONS].reverse() })).rows;
    const strip = (rows: CardDrawImportRow[]) => rows.map(({ id, sourceRow, ...rest }) => rest);
    assert.deepEqual(strip(read(fixtureCsv()).rows), strip(sorted));
    assert.deepEqual(strip(reversed), strip(sorted));
  });

  test("dividers, footers, lap rules and trailing blank rows are left out", () => {
    const { rows, ignoredRows } = read(fixtureCsv());
    // The lap divider and the footer are below the header and hold no card number.
    assert.equal(ignoredRows, 2);
    const everything = JSON.stringify(rows);
    for (const leftOut of ["LAP 2", "Printed for", "Lap rule", "Notes:", "Lantern Hollow Birthday Missions"]) {
      assert.equal(everything.includes(leftOut), false, leftOut);
    }
  });

  test("printed points and lap columns are not read", () => {
    const everything = JSON.stringify(read(fixtureCsv()).rows);
    assert.equal(everything.includes("1 pt"), false);
    assert.equal(everything.includes("Lap 1"), false);
  });

  test("columns are found by name, in any position, with or without the blank first column", () => {
    const text = [
      "Choice C,Prompt,Accepted answer,Challenge,Choice A,Card title,Choice B,Mission,Catch or alternate dare",
      "Brindlewick,Which fictional town?,Mossford,Trivia,Mossford,Towns,Quillhaven,MISSION 03 / 18,Catch: whisper it.",
    ].join("\n");
    const [row] = read(text).rows;
    assert.equal(row.cardNumber, 3);
    assert.equal(row.title, "Towns");
    assert.equal(row.format, "trivia");
    assert.deepEqual(row.choices, ["Mossford", "Quillhaven", "Brindlewick"]);
    assert.equal(row.acceptedAnswer, "Mossford");
  });

  test("the card title is optional, and a Type column can stand in for Challenge", () => {
    const text = "Mission,Type,Prompt,Accepted answer\n4,Dare,Hop on one foot.,\n5,Trivia,Which fictional town?,Mossford";
    const rows = read(text).rows;
    assert.deepEqual(rows.map((row) => [row.cardNumber, row.title, row.format]), [[4, "", "dare"], [5, "", "trivia"]]);
    // When a sheet has both, Type says what the card is.
    const both = "Mission,Challenge,Type,Prompt\n4,Lap 1 special,Story,Tell a fictional tale.";
    assert.equal(read(both).rows[0].format, "story");
    assert.equal(read(both).rows[0].challenge, "Story");
  });

  test("header names match whatever their capitals, spacing or curly punctuation", () => {
    const text = " MISSION ,card  TITLE,Challenge:,PROMPT,Catch or alternate dare,CHOICE a, ACCEPTED  Answer \n7,x,Trivia,y,,z,z";
    assert.equal(read(text).rows[0].cardNumber, 7);
    assert.equal(read(text).rows[0].acceptedAnswer, "z");
  });

  test("Unix, Windows and old Mac line breaks read the same", () => {
    const strip = (rows: CardDrawImportRow[]) => rows.map(({ id, sourceRow, ...rest }) => rest);
    const windows = strip(read(fixtureCsv({ lineBreak: "\r\n" })).rows);
    // A line break inside a quoted prompt is written as the file writes its own.
    assert.deepEqual(strip(read(fixtureCsv({ lineBreak: "\n" })).rows), windows);
    assert.deepEqual(strip(read(`\ufeff${fixtureCsv()}`).rows), windows);
  });

  test("a file without Mission, Prompt and Challenge or Type in its header is refused", () => {
    assert.deepEqual(readCardDrawImport("Mission,Card title,Prompt\n1,x,y"), { ok: false, problem: "no_header" });
    assert.deepEqual(readCardDrawImport("Mission,Challenge\n1,Trivia"), { ok: false, problem: "no_header" });
    assert.deepEqual(readCardDrawImport("just,some,text\n1,2,3"), { ok: false, problem: "no_header" });
  });

  test("an empty file, a header with no cards, an open quote and an oversized file are refused", () => {
    assert.deepEqual(readCardDrawImport("  \n "), { ok: false, problem: "empty" });
    assert.deepEqual(readCardDrawImport(`${FIXTURE_HEADER}\n,,,,,\n,Footer,,,,`), { ok: false, problem: "no_cards" });
    assert.deepEqual(
      readCardDrawImport(`${FIXTURE_HEADER}\n,MISSION 01 / 18,Title,Trivia,"never closed`),
      { ok: false, problem: "unterminated_quote", line: 2 },
    );
    const huge = `${FIXTURE_HEADER}\n${"x".repeat(CARD_DRAW_IMPORT_LIMITS.maxFileLength)}`;
    assert.deepEqual(readCardDrawImport(huge), { ok: false, problem: "too_large" });
  });
});

describe("what a cell holds", () => {
  test("a quoted comma stays inside its field", () => {
    const row = byNumber(read(fixtureCsv()).rows, 7);
    assert.equal(row.prompt, "In Tarn Hollow, which comes first: breakfast, lunch, or the Lantern Regatta?");
    assert.deepEqual(row.choices, ["Breakfast, obviously", "Lunch", "The Regatta"]);
  });

  test("a prompt over several lines keeps its line breaks", () => {
    const row = byNumber(read(fixtureCsv()).rows, 8);
    assert.equal(row.prompt, "Finish the rhyme:\nRoses are red,\nlanterns are ____");
  });

  test("curly quotes, apostrophes and dashes are kept exactly", () => {
    const row = byNumber(read(fixtureCsv()).rows, 9);
    assert.equal(row.title, "Baker\u2019s Proverb");
    assert.equal(row.prompt, "Who said \u201cthe tide waits for no baker\u201d \u2014 Odessa or Dessie?");
    assert.deepEqual(row.choices, ["\u201cOdessa\u201d", "Dessie", "Neither \u2014 it\u2019s a proverb"]);
  });

  test("straight quotes written twice come back once", () => {
    assert.equal(byNumber(read(fixtureCsv()).rows, 18).prompt, 'The sign says "Closed for jam". Which fictional shop is it?');
  });

  test("choices A, B and C are mapped, and a card without them has none", () => {
    const rows = read(fixtureCsv()).rows;
    assert.deepEqual(byNumber(rows, 1).choices, ["Mossford", "Quillhaven", "Brindlewick"]);
    assert.deepEqual(byNumber(rows, 2).choices, []);
    assert.deepEqual(byNumber(rows, 5).choices, []);
  });

  test("the catch or alternate dare column is not read: there are no alternative challenges", () => {
    const everything = JSON.stringify(read(fixtureCsv()).rows);
    for (const leftOut of ["Catch: answer in a whisper.", "Or sing the jam song.", "Act out a lighthouse keeper spotting a ship, without words.\",\"alternate"]) {
      assert.equal(everything.includes(leftOut), false, leftOut);
    }
    assert.equal("alternate" in byNumber(read(fixtureCsv()).rows, 6), false);
  });
});

describe("the mission number", () => {
  test("is read from the cell, however it is written", () => {
    const cases: Array<[string, number | null]> = [
      ["MISSION 07 / 18", 7],
      ["mission 7/18", 7],
      ["Mission 07", 7],
      ["  MISSION   18 / 18 ", 18],
      ["Mission #3", 3],
      ["07 / 18", 7],
      ["7", 7],
      ["Mission 12 of 18", 12],
      ["MISSION 007 / 18", 7],
      ["MISSION / 18", null],
      ["MISSION 00 / 18", null],
      ["\u2014 LAP 2 \u2014", null],
      ["Lap 2", null],
      ["Printed for the party", null],
      ["Mission 7 bonus", null],
      ["", null],
    ];
    for (const [text, expected] of cases) assert.equal(parseMissionNumber(text), expected, text);
  });

  test("does not depend on the row's position", () => {
    const text = [FIXTURE_HEADER, missionLine(mission(13)), missionLine(mission(2)), missionLine(mission(8))].join("\n");
    assert.deepEqual(read(text).rows.map((row) => [row.cardNumber, row.title]), [
      [2, "Bakers' Lane"],
      [8, "Rhyme Time"],
      [13, "Clock Tower"],
    ]);
  });
});

describe("the birthday template: 01 to 18, each once", () => {
  test("the template is 1 to 18 and can be looked up by its id", () => {
    assert.deepEqual(cardDrawImportTemplate("birthday_18"), { id: "birthday_18", firstCard: 1, lastCard: 18 });
    assert.equal(cardDrawImportTemplate("something_else"), null);
  });

  test("a complete deck is valid", () => {
    const check = checkCardDrawImport(deck());
    assert.equal(check.valid, true);
    assert.deepEqual(check.missingNumbers, []);
    assert.deepEqual(check.duplicateNumbers, []);
  });

  test("a duplicate number is flagged on each row that has it, and the number it displaced is missing", () => {
    const missions = FIXTURE_MISSIONS.map((entry) => (entry.number === 9 ? { ...entry, number: 4 } : entry));
    const rows = read(fixtureCsv({ missions })).rows;
    const check = checkCardDrawImportRows(rows);
    assert.equal(check.valid, false);
    assert.deepEqual(check.duplicateNumbers, [4]);
    assert.deepEqual(check.missingNumbers, [9]);
    const flagged = rows.filter((_, index) => check.problems[index].includes("number_duplicate"));
    assert.deepEqual(flagged.map((row) => row.title).sort(), ["Baker\u2019s Proverb", "Picnic Plans"]);
    assert.equal(cardDrawImportCards(rows), null);
  });

  test("numbers can be skipped: a deck keeps the numbers printed on its cards", () => {
    const missions = FIXTURE_MISSIONS.filter((entry) => entry.number !== 6 && entry.number !== 17);
    const rows = read(fixtureCsv({ missions })).rows;
    const check = checkCardDrawImportRows(rows);
    assert.equal(check.valid, true);
    // Listed so the host can see which numbers the deck does not use.
    assert.deepEqual(check.missingNumbers, [6, 17]);
    assert.equal(check.problems.every((problems) => problems.length === 0), true);
    const cards = cardDrawImportCards(rows);
    assert.equal(cards?.length, 16);
    assert.deepEqual(cards?.map((card) => card.cardNumber), [1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18]);
  });

  test("a 15-card deck numbered within 01 to 18 is valid, lowest number first", () => {
    const skipped = new Set([3, 8, 14]);
    const missions = FIXTURE_MISSIONS.filter((entry) => !skipped.has(entry.number));
    // The rows are read in the order of the file, whatever that is.
    const rows = read(fixtureCsv({ missions: [...missions].reverse() })).rows;
    assert.equal(rows.length, 15);
    const check = checkCardDrawImportRows(rows);
    assert.equal(check.valid, true);
    assert.deepEqual(check.missingNumbers, [3, 8, 14]);
    assert.deepEqual(check.duplicateNumbers, []);
    assert.deepEqual(
      cardDrawImportCards(rows)?.map((card) => card.cardNumber),
      [1, 2, 4, 5, 6, 7, 9, 10, 11, 12, 13, 15, 16, 17, 18],
    );
  });

  test("a single card is a deck: only a number used twice or out of range is refused", () => {
    assert.equal(checkCardDrawImport([good(11)]).valid, true);
    assert.equal(checkCardDrawImport([good(11), good(11)]).valid, false);
    assert.equal(checkCardDrawImport([good(0)]).valid, false);
    assert.equal(checkCardDrawImport([good(19)]).valid, false);
  });

  test("counts the cards of each type", () => {
    const rows = read(fixtureCsv()).rows;
    const counts = cardDrawImportFormatCounts(rows);
    assert.equal(counts.trivia + counts.predict + counts.dare + counts.story, 18);
    assert.deepEqual(
      cardDrawImportFormatCounts([{ format: "trivia" }, { format: "story" }, { format: null }, { format: "story" }]),
      { trivia: 1, dare: 0, predict: 0, story: 2 },
    );
  });

  test("a number outside the template is flagged", () => {
    const check = checkCardDrawImport([...deck(), good(19)]);
    assert.equal(check.valid, false);
    assert.deepEqual(check.problems[18], ["number_out_of_range"]);
  });

  test("a row whose number was cleared is flagged", () => {
    const check = checkCardDrawImport(deck({ 5: { cardNumber: null } }));
    assert.deepEqual(check.problems[4], ["number_missing"]);
    assert.deepEqual(check.missingNumbers, [5]);
  });

  test("an empty deck is never valid", () => {
    assert.equal(checkCardDrawImport([]).valid, false);
  });

  test("another template can be checked with the same rules", () => {
    const three = { id: "three", firstCard: 1, lastCard: 3 };
    assert.equal(checkCardDrawImport([good(1), good(2), good(3)], three).valid, true);
    assert.deepEqual(checkCardDrawImport([good(1), good(3)], three).missingNumbers, [2]);
    assert.equal(CARD_DRAW_BIRTHDAY_TEMPLATE.lastCard, 18);
  });
});

describe("the four types", () => {
  test("there are exactly four: trivia, dare, predict and story", () => {
    assert.deepEqual([...CARD_DRAW_IMPORT_FORMATS], ["trivia", "dare", "predict", "story"]);
    for (const format of CARD_DRAW_IMPORT_FORMATS) assert.equal(isCardDrawImportFormat(format), true);
    for (const gone of ["multiple_choice", "write_in", "ordering", "prediction", "volunteer_scene", "essay", "", null, 3]) {
      assert.equal(isCardDrawImportFormat(gone), false, String(gone));
    }
  });

  test("the printed label says which type a card is", () => {
    const cases: Array<[string, string | null]> = [
      ["TRIVIA", "trivia"],
      ["Trivia:", "trivia"],
      ["DARE", "dare"],
      ["Dares", "dare"],
      ["PREDICT", "predict"],
      ["Predict the Guest", "predict"],
      ["Prediction", "predict"],
      ["STORY", "story"],
      ["Story time", "story"],
      // No alternative challenges: a card that names both is a story.
      ["Story or Dare", "story"],
      ["Truth or Dare", "dare"],
      ["Quick Pick", null],
      ["Essay", null],
      ["History", null],
      ["", null],
    ];
    for (const [printed, expected] of cases) assert.equal(cardDrawImportFormatOf(printed), expected, printed);
  });

  test("every card of the export arrives as one of the four", () => {
    const rows = read(fixtureCsv()).rows;
    const formats = Object.fromEntries(rows.map((row) => [row.cardNumber, row.format]));
    assert.deepEqual(formats, {
      1: "trivia", 2: "trivia", 3: "story", 4: "predict", 5: "dare", 6: "story",
      7: "trivia", 8: "trivia", 9: "trivia", 10: "dare", 11: "predict", 12: "dare",
      13: "trivia", 14: "trivia", 15: "story", 16: "trivia", 17: "predict", 18: "trivia",
    });
  });

  test("a row that names no type is trivia when it has an accepted answer, and otherwise left for the host", () => {
    const text = [
      "Mission,Challenge,Prompt,Choice A,Choice B,Accepted answer",
      "1,Quick Pick,Which fictional town?,Mossford,Quillhaven,Mossford",
      "2,Lap special,Which fictional baker?,,,Odessa Plumtree",
      "3,Lap special,Do something fictional.,,,",
    ].join("\n");
    const rows = read(text).rows;
    assert.deepEqual(rows.map((row) => row.format), ["trivia", "trivia", null]);
    const check = checkCardDrawImportRows(rows, { id: "three", firstCard: 1, lastCard: 3 });
    assert.deepEqual(check.problems, [[], [], ["format_missing"]]);
    // Once the host says what it is, the card is ready.
    const fixed = rows.map((row) => (row.cardNumber === 3 ? editCardDrawImportRow(row, { format: "dare" }) : row));
    assert.equal(checkCardDrawImportRows(fixed, { id: "three", firstCard: 1, lastCard: 3 }).valid, true);
  });
});

describe("trivia: multiple choice with choices, fill-in without", () => {
  test("a trivia card is multiple choice as soon as it has a choice", () => {
    assert.equal(isCardDrawImportMultipleChoice({ format: "trivia", choices: ["Mossford"] }), true);
    assert.equal(isCardDrawImportMultipleChoice({ format: "trivia", choices: [] }), false);
    assert.equal(isCardDrawImportMultipleChoice({ format: "predict", choices: ["Mossford", "Quillhaven"] }), false);
    assert.equal(isCardDrawImportMultipleChoice({ format: null, choices: ["Mossford", "Quillhaven"] }), false);
  });

  test("the answer is read from the Accepted answer column for both forms", () => {
    const rows = read(fixtureCsv()).rows;
    // Multiple choice.
    assert.equal(byNumber(rows, 1).acceptedAnswer, "Quillhaven");
    assert.equal(byNumber(rows, 14).acceptedAnswer, "Lark Bridge");
    // Fill-in.
    assert.equal(byNumber(rows, 2).acceptedAnswer, "Odessa Plumtree");
    assert.equal(byNumber(rows, 8).acceptedAnswer, "bright");
    assert.equal(byNumber(rows, 18).acceptedAnswer, "The Preserve Room");
    // No other type has one.
    for (const number of [3, 4, 5, 6, 10, 11, 12, 15, 17]) assert.equal(byNumber(rows, number).acceptedAnswer, "", `card ${number}`);
  });

  test("a letter in the Accepted answer column names that choice", () => {
    const row = byNumber(read(fixtureCsv()).rows, 7);
    assert.equal(row.acceptedAnswer, "Breakfast, obviously");
    assert.equal(cardDrawImportCorrectChoice(["Mossford", "Quillhaven", "Brindlewick"], "b"), 1);
    assert.equal(cardDrawImportCorrectChoice(["Mossford", "Quillhaven", "Brindlewick"], "(C)"), 2);
    assert.equal(cardDrawImportCorrectChoice(["Mossford", "Quillhaven", "Brindlewick"], "Choice A"), 0);
    // A letter past the last choice names nothing.
    assert.equal(cardDrawImportCorrectChoice(["Mossford", "Quillhaven"], "C"), null);
    // The text of a choice wins over a letter.
    assert.equal(cardDrawImportCorrectChoice(["B", "A"], "A"), 1);
  });

  test("the accepted answer matches its choice whatever its capitals or curly punctuation", () => {
    const row = byNumber(read(fixtureCsv()).rows, 9);
    // The sheet's own wording of the choice is what is kept.
    assert.equal(row.acceptedAnswer, "Neither \u2014 it\u2019s a proverb");
    assert.equal(cardDrawImportCorrectChoice(["Mossford", "Quillhaven"], "  QUILLHAVEN "), 1);
  });

  test("an accepted answer that is none of the choices is never guessed", () => {
    assert.equal(cardDrawImportCorrectChoice(["Mossford", "Quillhaven"], "Brindlewick"), null);
    assert.equal(cardDrawImportCorrectChoice(["Mossford", "Quillhaven"], ""), null);
    assert.equal(cardDrawImportCorrectChoice(["Mossford", "Quillhaven"], "Moss"), null);
    const base = { format: "trivia" as const, choices: ["Mossford", "Quillhaven"] };
    assert.deepEqual(checkCardDrawImport(deck({ 1: { ...base, acceptedAnswer: "Brindlewick" } })).problems[0], ["correct_choice_missing"]);
    assert.deepEqual(checkCardDrawImport(deck({ 1: { ...base, acceptedAnswer: "" } })).problems[0], ["correct_choice_missing"]);
    assert.deepEqual(checkCardDrawImport(deck({ 1: { ...base, acceptedAnswer: "Quillhaven" } })).problems[0], []);
  });

  test("a trivia card whose file has choices and no usable answer arrives flagged, and is ready once the host marks one", () => {
    const missions = FIXTURE_MISSIONS.map((entry) => (
      entry.number === 1 ? { ...entry, accepted: "" } : entry.number === 14 ? { ...entry, accepted: "Wend Bridge" } : entry
    ));
    const rows = read(fixtureCsv({ missions })).rows;
    const check = checkCardDrawImportRows(rows);
    assert.equal(check.valid, false);
    assert.deepEqual(check.problems[0], ["correct_choice_missing"]);
    assert.deepEqual(check.problems[13], ["correct_choice_missing"]);
    // What the file said stays on show for the host to read.
    assert.equal(byNumber(rows, 14).acceptedAnswer, "Wend Bridge");
    assert.equal(cardDrawImportCards(rows), null);
    const marked = rows.map((row) => (
      row.cardNumber === 1 ? editCardDrawImportRow(row, { acceptedAnswer: "Quillhaven" })
        : row.cardNumber === 14 ? editCardDrawImportRow(row, { acceptedAnswer: "Lark Bridge" }) : row
    ));
    assert.equal(checkCardDrawImportRows(marked).valid, true);
  });

  test("a fill-in needs accepted text; other spellings are optional and limited", () => {
    assert.deepEqual(checkCardDrawImport(deck({ 1: { acceptedAnswer: "   " } })).problems[0], ["accepted_answer_missing"]);
    assert.deepEqual(checkCardDrawImport(deck({ 1: { aliases: ["Brindle", "The Wick"] } })).problems[0], []);
    const many = Array.from({ length: CARD_DRAW_IMPORT_LIMITS.maxAliases + 1 }, (_, index) => `Spelling ${index}`);
    assert.deepEqual(checkCardDrawImport(deck({ 1: { aliases: many } })).problems[0], ["aliases_too_many"]);
  });

  test("a fill-in trivia card with no accepted answer in the file arrives flagged", () => {
    const missions = FIXTURE_MISSIONS.map((entry) => (entry.number === 13 ? { ...entry, accepted: "" } : entry));
    const rows = read(fixtureCsv({ missions })).rows;
    assert.deepEqual(checkCardDrawImportRows(rows).problems[12], ["accepted_answer_missing"]);
    assert.equal(cardDrawImportCards(rows), null);
  });

  test("rewording the marked choice keeps it marked; removing every choice leaves a fill-in", () => {
    const row = byNumber(read(fixtureCsv()).rows, 1);
    const reworded = editCardDrawImportRow(row, { choices: ["Mossford", "Quillhaven-on-Sea", "Brindlewick"] });
    assert.equal(reworded.acceptedAnswer, "Quillhaven-on-Sea");
    assert.equal(cardDrawImportCorrectChoice(reworded.choices, reworded.acceptedAnswer), 1);
    // Rewording another choice leaves the answer alone.
    assert.equal(editCardDrawImportRow(row, { choices: ["Mossford Magna", "Quillhaven", "Brindlewick"] }).acceptedAnswer, "Quillhaven");
    // Taking out an unmarked choice keeps the mark on the same text.
    const fewer = removeCardDrawImportChoice(row, 0);
    assert.deepEqual(fewer.choices, ["Quillhaven", "Brindlewick"]);
    assert.equal(cardDrawImportCorrectChoice(fewer.choices, fewer.acceptedAnswer), 0);
    // With no choices left it is a fill-in with the same accepted answer.
    const none = removeCardDrawImportChoice(removeCardDrawImportChoice(fewer, 0), 0);
    assert.equal(isCardDrawImportMultipleChoice(none), false);
    assert.equal(none.acceptedAnswer, "Quillhaven");
    assert.deepEqual(checkCardDrawImport([{ ...none, aliases: [] }], { id: "one", firstCard: 1, lastCard: 1 }).problems[0], []);
  });
});

describe("invalid choices", () => {
  const withChoices = (choices: string[], change: Partial<CardDrawImportCheckable> = {}) =>
    checkCardDrawImport(deck({ 1: { format: "trivia", choices, acceptedAnswer: choices[0] ?? "", ...change } })).problems[0];

  test("too few, too many, blank and repeated choices are flagged", () => {
    assert.deepEqual(withChoices(["Mossford"]), ["choices_too_few"]);
    assert.deepEqual(withChoices(["Mossford", "Quillhaven", ""]), ["choices_blank"]);
    assert.deepEqual(withChoices(["Mossford", "mossford "]), ["choices_duplicate"]);
    const seven = ["A1", "B2", "C3", "D4", "E5", "F6", "G7"];
    assert.deepEqual(withChoices(seven), ["choices_too_many"]);
  });

  test("a blank choice cannot be the correct one", () => {
    assert.deepEqual(withChoices(["", "Mossford", "Quillhaven"], { acceptedAnswer: "A" }), ["choices_blank", "correct_choice_missing"]);
  });

  test("a trivia row whose file had one choice is flagged as it arrives", () => {
    const missions = FIXTURE_MISSIONS.map((entry) => (entry.number === 1 ? { ...entry, choices: ["Quillhaven"] } : entry));
    const rows = read(fixtureCsv({ missions })).rows;
    assert.deepEqual(checkCardDrawImportRows(rows).problems[0], ["choices_too_few"]);
  });

  test("predict needs two different choices and takes no answer", () => {
    const predict = (choices: string[]) =>
      checkCardDrawImport(deck({ 1: { format: "predict", choices, acceptedAnswer: "" } })).problems[0];
    assert.deepEqual(predict(["Amber Cove", "Birch Hollow"]), []);
    assert.deepEqual(predict(["Amber Cove"]), ["choices_too_few"]);
    assert.deepEqual(predict([]), ["choices_too_few"]);
    assert.deepEqual(predict(["Amber Cove", "Amber Cove"]), ["choices_duplicate"]);
  });

  test("a missing prompt and over-long text are flagged", () => {
    assert.deepEqual(checkCardDrawImport(deck({ 1: { prompt: "  " } })).problems[0], ["prompt_missing"]);
    const long = "x".repeat(CARD_DRAW_IMPORT_LIMITS.maxPromptLength + 1);
    assert.deepEqual(checkCardDrawImport(deck({ 1: { prompt: long } })).problems[0], ["text_too_long"]);
    const longAnswer = "x".repeat(CARD_DRAW_IMPORT_LIMITS.maxTextLength + 1);
    assert.deepEqual(checkCardDrawImport(deck({ 1: { acceptedAnswer: longAnswer } })).problems[0], ["text_too_long"]);
  });
});

describe("dare and story", () => {
  test("need only their wording: no choices, no answer", () => {
    for (const format of ["dare", "story"] as const) {
      const bare = { format, choices: [], acceptedAnswer: "", aliases: [] };
      assert.deepEqual(checkCardDrawImport(deck({ 1: bare })).problems[0], [], format);
      assert.deepEqual(checkCardDrawImport(deck({ 1: { ...bare, prompt: " " } })).problems[0], ["prompt_missing"], format);
      const long = "x".repeat(CARD_DRAW_IMPORT_LIMITS.maxPromptLength + 1);
      assert.deepEqual(checkCardDrawImport(deck({ 1: { ...bare, prompt: long } })).problems[0], ["text_too_long"], format);
    }
  });

  test("anything left in their choices or answer is not checked and not sent", () => {
    const row = editCardDrawImportRow(byNumber(read(fixtureCsv()).rows, 1), { format: "dare" });
    assert.deepEqual(checkCardDrawImport([cardDrawImportRowCheckableOf(row)], { id: "one", firstCard: 1, lastCard: 1 }).problems[0], []);
    const cards = cardDrawImportCards([row], { id: "one", firstCard: 1, lastCard: 1 });
    assert.deepEqual(cards, [{
      cardNumber: 1,
      format: "dare",
      prompt: "Which fictional town has the tallest lighthouse?",
      choices: [],
      acceptedAnswer: "",
      aliases: [],
    }]);
  });

  test("a Story or Dare card arrives as a story with its own wording, and nothing of the alternate dare", () => {
    const row = byNumber(read(fixtureCsv()).rows, 6);
    assert.equal(row.format, "story");
    assert.equal(row.prompt, "Tell the story of your most disastrous fictional picnic.");
    assert.equal(JSON.stringify(row).includes("lighthouse keeper"), false);
  });
});

describe("what is sent and stored", () => {
  test("the export is ready to save as it arrives: eighteen cards, lowest number first, each carrying only what its type uses", () => {
    const rows = read(fixtureCsv()).rows;
    assert.equal(checkCardDrawImportRows(rows).valid, true);
    const cards = cardDrawImportCards(rows);
    assert.ok(cards);
    assert.deepEqual(cards.map((card) => card.cardNumber), Array.from({ length: 18 }, (_, index) => index + 1));
    assert.deepEqual(cards[0], {
      cardNumber: 1,
      format: "trivia",
      prompt: "Which fictional town has the tallest lighthouse?",
      choices: ["Mossford", "Quillhaven", "Brindlewick"],
      acceptedAnswer: "Quillhaven",
      aliases: [],
    });
    assert.deepEqual(cards[1], {
      cardNumber: 2,
      format: "trivia",
      prompt: "Who is the fictional baker of Brindlewick?",
      choices: [],
      acceptedAnswer: "Odessa Plumtree",
      aliases: [],
    });
    assert.deepEqual(cards[2], {
      cardNumber: 3,
      format: "story",
      prompt: "Tell the story of your best day at a fictional festival.",
      choices: [],
      acceptedAnswer: "",
      aliases: [],
    });
    assert.deepEqual(cards[3], {
      cardNumber: 4,
      format: "predict",
      prompt: "Which fictional picnic spot would the guest of honour pick?",
      choices: ["Amber Cove", "Birch Hollow", "Cedar Ridge"],
      acceptedAnswer: "",
      aliases: [],
    });
    assert.equal(cards[4].format, "dare");
    // The sent cards pass the same check the server runs.
    assert.equal(checkCardDrawImport(cards).valid, true);
  });

  test("other spellings the host types are sent with a fill-in, and dropped from a multiple-choice card", () => {
    const rows = read(fixtureCsv()).rows.map((row) => (
      row.cardNumber === 2 || row.cardNumber === 1
        ? editCardDrawImportRow(row, { aliasesText: "Dessie Plumtree, Odessa" })
        : row
    ));
    const cards = cardDrawImportCards(rows);
    assert.ok(cards);
    assert.deepEqual(cards[1].aliases, ["Dessie Plumtree", "Odessa"]);
    assert.deepEqual(cards[0].aliases, []);
  });

  const card = (change: Partial<CardDrawImportCard>): CardDrawImportCard => ({
    cardNumber: 1,
    format: "trivia",
    prompt: "Which fictional town?",
    choices: [],
    acceptedAnswer: "",
    aliases: [],
    ...change,
  });

  test("trivia with choices is stored as multiple choice, with the accepted choice's text as its answer", () => {
    assert.deepEqual(
      cardDrawImportQuestion(card({ choices: [" Mossford ", "Quillhaven"], acceptedAnswer: "quillhaven" })),
      { cardNumber: 1, questionType: "multiple_choice", questionText: "Which fictional town?", correctAnswer: "Quillhaven", options: { choices: ["Mossford", "Quillhaven"] } },
    );
  });

  test("trivia without choices is stored as a write-in, with its accepted text and other spellings", () => {
    assert.deepEqual(
      cardDrawImportQuestion(card({ acceptedAnswer: " Odessa Plumtree ", aliases: ["Dessie Plumtree"] })),
      { cardNumber: 1, questionType: "write_in", questionText: "Which fictional town?", correctAnswer: "Odessa Plumtree", options: { alternateAnswers: ["Dessie Plumtree"] } },
    );
    assert.equal(cardDrawImportQuestion(card({ acceptedAnswer: "Mossford" })).options, null);
  });

  test("predict is stored without an answer, whatever was sent", () => {
    assert.deepEqual(
      cardDrawImportQuestion(card({ format: "predict", choices: ["Amber Cove", "Birch Hollow"], acceptedAnswer: "Birch Hollow" })),
      { cardNumber: 1, questionType: "prediction", questionText: "Which fictional town?", correctAnswer: "", options: { choices: ["Amber Cove", "Birch Hollow"] } },
    );
  });

  test("dare and story are stored as their wording alone, whatever was sent", () => {
    for (const format of ["dare", "story"] as const) {
      assert.deepEqual(
        cardDrawImportQuestion(card({ format, prompt: " Hop on one foot. ", choices: ["Amber Cove", "Birch Hollow"], acceptedAnswer: "Amber Cove", aliases: ["x"] })),
        { cardNumber: 1, questionType: format, questionText: "Hop on one foot.", correctAnswer: "", options: null },
      );
    }
  });
});

describe("aliases as typed", () => {
  test("are split on commas, trimmed, and listed once", () => {
    assert.deepEqual(parseCardDrawImportAliases(" Dessie Plumtree , Odessa,, dessie plumtree ,"), ["Dessie Plumtree", "Odessa"]);
    assert.deepEqual(parseCardDrawImportAliases(""), []);
  });
});
