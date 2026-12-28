import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  CARD_DRAW_BIRTHDAY_TEMPLATE,
  CARD_DRAW_IMPORT_FORMATS,
  CARD_DRAW_IMPORT_LIMITS,
  cardDrawImportCards,
  cardDrawImportFormatChoices,
  cardDrawImportQuestion,
  cardDrawImportSourceKind,
  cardDrawImportTemplate,
  checkCardDrawImport,
  checkCardDrawImportRows,
  editCardDrawImportRow,
  isCardDrawImportFormatAvailable,
  moveCardDrawImportChoice,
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
  completeFixtureRows,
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
  format: "write_in",
  prompt: "Which fictional town has the clock tower?",
  choices: [],
  correctChoice: null,
  acceptedAnswer: "Brindlewick",
  aliases: [],
  orderConfirmed: false,
  scene: "",
  ...change,
});

/** Eighteen good cards, with some replaced. */
const deck = (changes: Record<number, Partial<CardDrawImportCheckable>> = {}): CardDrawImportCheckable[] =>
  Array.from({ length: 18 }, (_, index) => good(index + 1, changes[index + 1]));

describe("finding the cards in the export", () => {
  test("the header is found below a blank first column, a title and notes", () => {
    const { rows } = read(fixtureCsv());
    assert.equal(rows.length, 18);
    assert.equal(byNumber(rows, 1).title, "Lighthouse Row");
    assert.equal(byNumber(rows, 1).challenge, "Quick Pick");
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
      "Choice C,Prompt,Challenge,Choice A,Card title,Choice B,Mission,Catch or alternate dare",
      "Brindlewick,Which fictional town?,Quick Pick,Mossford,Towns,Quillhaven,MISSION 03 / 18,Catch: whisper it.",
    ].join("\n");
    const [row] = read(text).rows;
    assert.equal(row.cardNumber, 3);
    assert.equal(row.title, "Towns");
    assert.deepEqual(row.choices, ["Mossford", "Quillhaven", "Brindlewick"]);
    assert.equal(row.alternate, "Catch: whisper it.");
  });

  test("header names match whatever their capitals, spacing or curly punctuation", () => {
    const text = " MISSION ,card  TITLE,Challenge:,PROMPT,Catch or alternate dare,CHOICE a\n7,x,Quick Pick,y,,z";
    assert.equal(read(text).rows[0].cardNumber, 7);
  });

  test("Unix, Windows and old Mac line breaks read the same", () => {
    const strip = (rows: CardDrawImportRow[]) => rows.map(({ id, sourceRow, ...rest }) => rest);
    const windows = strip(read(fixtureCsv({ lineBreak: "\r\n" })).rows);
    // A line break inside a quoted prompt is written as the file writes its own.
    assert.deepEqual(strip(read(fixtureCsv({ lineBreak: "\n" })).rows), windows);
    assert.deepEqual(strip(read(`\ufeff${fixtureCsv()}`).rows), windows);
  });

  test("a file without the four header names is refused", () => {
    assert.deepEqual(readCardDrawImport("Mission,Card title,Prompt\n1,x,y"), { ok: false, problem: "no_header" });
    assert.deepEqual(readCardDrawImport("just,some,text\n1,2,3"), { ok: false, problem: "no_header" });
  });

  test("an empty file, a header with no cards, an open quote and an oversized file are refused", () => {
    assert.deepEqual(readCardDrawImport("  \n "), { ok: false, problem: "empty" });
    assert.deepEqual(readCardDrawImport(`${FIXTURE_HEADER}\n,,,,,\n,Footer,,,,`), { ok: false, problem: "no_cards" });
    assert.deepEqual(
      readCardDrawImport(`${FIXTURE_HEADER}\n,MISSION 01 / 18,Title,Quick Pick,"never closed`),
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

  test("the catch or alternate dare and choices A, B and C are mapped", () => {
    const rows = read(fixtureCsv()).rows;
    assert.equal(byNumber(rows, 1).alternate, "Catch: answer in a whisper.");
    assert.deepEqual(byNumber(rows, 1).choices, ["Mossford", "Quillhaven", "Brindlewick"]);
    assert.equal(byNumber(rows, 5).alternate, "Hop on one foot while naming three fictional towns.");
    assert.deepEqual(byNumber(rows, 2).choices, []);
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
    const rows = completeFixtureRows(read(fixtureCsv({ missions })).rows);
    const check = checkCardDrawImportRows(rows);
    assert.equal(check.valid, false);
    assert.deepEqual(check.duplicateNumbers, [4]);
    assert.deepEqual(check.missingNumbers, [9]);
    const flagged = rows.filter((_, index) => check.problems[index].includes("number_duplicate"));
    assert.deepEqual(flagged.map((row) => row.title).sort(), ["Baker\u2019s Proverb", "Picnic Plans"]);
    assert.equal(cardDrawImportCards(rows), null);
  });

  test("missing numbers are listed", () => {
    const missions = FIXTURE_MISSIONS.filter((entry) => entry.number !== 6 && entry.number !== 17);
    const rows = completeFixtureRows(read(fixtureCsv({ missions })).rows);
    const check = checkCardDrawImportRows(rows);
    assert.equal(check.valid, false);
    assert.deepEqual(check.missingNumbers, [6, 17]);
    assert.equal(check.problems.every((problems) => problems.length === 0), true);
    assert.equal(cardDrawImportCards(rows), null);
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

describe("answer keys are never guessed", () => {
  test("no row comes out of the file with a key", () => {
    for (const row of read(fixtureCsv()).rows) {
      assert.equal(row.correctChoice, null, `card ${row.cardNumber}`);
      assert.equal(row.acceptedAnswer, "", `card ${row.cardNumber}`);
      assert.equal(row.aliasesText, "", `card ${row.cardNumber}`);
      assert.equal(row.orderConfirmed, false, `card ${row.cardNumber}`);
    }
  });

  test("an untouched import is not valid, and each row says which key it lacks", () => {
    const rows = read(fixtureCsv()).rows;
    const check = checkCardDrawImportRows(rows);
    assert.equal(check.valid, false);
    const problemsOf = (number: number) => check.problems[rows.indexOf(byNumber(rows, number))];
    assert.deepEqual(problemsOf(1), ["correct_choice_missing"]);
    assert.deepEqual(problemsOf(2), ["accepted_answer_missing"]);
    assert.deepEqual(problemsOf(3), ["order_unconfirmed"]);
    // A prediction card has no key to give.
    assert.deepEqual(problemsOf(4), []);
    assert.deepEqual(problemsOf(5), ["needs_conversion"]);
    assert.deepEqual(problemsOf(6), ["needs_conversion"]);
    assert.equal(cardDrawImportCards(rows), null);
  });

  test("multiple choice needs a correct choice that is one of its choices", () => {
    const base = { format: "multiple_choice" as const, choices: ["Mossford", "Quillhaven"] };
    assert.deepEqual(checkCardDrawImport(deck({ 1: { ...base, correctChoice: null } })).problems[0], ["correct_choice_missing"]);
    assert.deepEqual(checkCardDrawImport(deck({ 1: { ...base, correctChoice: 2 } })).problems[0], ["correct_choice_missing"]);
    assert.deepEqual(checkCardDrawImport(deck({ 1: { ...base, correctChoice: -1 } })).problems[0], ["correct_choice_missing"]);
    assert.deepEqual(checkCardDrawImport(deck({ 1: { ...base, correctChoice: 0.5 } })).problems[0], ["correct_choice_missing"]);
    assert.deepEqual(checkCardDrawImport(deck({ 1: { ...base, correctChoice: 1 } })).problems[0], []);
  });

  test("a fill-in needs accepted text; aliases are optional and limited", () => {
    assert.deepEqual(checkCardDrawImport(deck({ 1: { acceptedAnswer: "   " } })).problems[0], ["accepted_answer_missing"]);
    assert.deepEqual(checkCardDrawImport(deck({ 1: { aliases: ["Dessie"] } })).problems[0], []);
    const many = Array.from({ length: CARD_DRAW_IMPORT_LIMITS.maxAliases + 1 }, (_, index) => `Alias ${index}`);
    assert.deepEqual(checkCardDrawImport(deck({ 1: { aliases: many } })).problems[0], ["aliases_too_many"]);
  });

  test("ordering needs its order confirmed, and editing the items takes the confirmation back", () => {
    const rows = read(fixtureCsv()).rows;
    const row = byNumber(rows, 3);
    const confirmed = editCardDrawImportRow(row, { orderConfirmed: true });
    assert.equal(confirmed.orderConfirmed, true);
    assert.equal(moveCardDrawImportChoice(confirmed, 0, 1).orderConfirmed, false);
    assert.equal(removeCardDrawImportChoice(confirmed, 0).orderConfirmed, false);
    assert.equal(editCardDrawImportRow(confirmed, { choices: [...confirmed.choices, "Harvest Hop"] }).orderConfirmed, false);
    // Typing the same items again changes nothing.
    assert.equal(editCardDrawImportRow(confirmed, { choices: [...confirmed.choices] }).orderConfirmed, true);
  });

  test("changing the format clears the key given for the old one", () => {
    const row = editCardDrawImportRow(byNumber(read(fixtureCsv()).rows, 1), { correctChoice: 1 });
    const asOrdering = editCardDrawImportRow(row, { format: "ordering" });
    assert.equal(asOrdering.correctChoice, null);
    const back = editCardDrawImportRow(editCardDrawImportRow(asOrdering, { orderConfirmed: true }), { format: "multiple_choice" });
    assert.equal(back.orderConfirmed, false);
    assert.equal(back.correctChoice, null);
  });

  test("moving or removing a choice keeps the correct choice on the same text", () => {
    const row = editCardDrawImportRow(byNumber(read(fixtureCsv()).rows, 1), { correctChoice: 1 });
    const moved = moveCardDrawImportChoice(row, 1, 1);
    assert.equal(moved.choices[moved.correctChoice!], "Quillhaven");
    const removedBefore = removeCardDrawImportChoice(row, 0);
    assert.equal(removedBefore.choices[removedBefore.correctChoice!], "Quillhaven");
    assert.equal(removeCardDrawImportChoice(row, 1).correctChoice, null);
    assert.equal(moveCardDrawImportChoice(row, 0, -1), row);
  });
});

describe("invalid choices", () => {
  const mc = (choices: string[], correctChoice: number | null = 0) =>
    checkCardDrawImport(deck({ 1: { format: "multiple_choice", choices, correctChoice } })).problems[0];

  test("too few, too many, blank and repeated choices are flagged", () => {
    assert.deepEqual(mc(["Mossford"]), ["choices_too_few"]);
    assert.deepEqual(mc([], null), ["choices_too_few", "correct_choice_missing"]);
    assert.deepEqual(mc(["a", "b", "c", "d", "e", "f", "g"]), ["choices_too_many"]);
    assert.deepEqual(mc(["Mossford", "  ", "Quillhaven"]), ["choices_blank"]);
    assert.deepEqual(mc(["Mossford", "mossford "]), ["choices_duplicate"]);
    assert.deepEqual(mc(["Mossford", "Quillhaven"]), []);
  });

  test("a blank choice cannot be the correct one", () => {
    assert.deepEqual(mc(["Mossford", ""], 1), ["choices_blank", "correct_choice_missing"]);
  });

  test("a row whose file had one choice is flagged as it arrives", () => {
    const missions = FIXTURE_MISSIONS.map((entry) => (entry.number === 14 ? { ...entry, choices: ["Lark Bridge"] } : entry));
    const rows = read(fixtureCsv({ missions })).rows;
    // With one choice the row starts as a fill-in; the host makes it multiple choice and marks the choice.
    assert.equal(byNumber(rows, 14).format, "write_in");
    const row = editCardDrawImportRow(editCardDrawImportRow(byNumber(rows, 14), { format: "multiple_choice" }), { correctChoice: 0 });
    const check = checkCardDrawImportRows(rows.map((candidate) => (candidate.id === row.id ? row : candidate)));
    assert.deepEqual(check.problems[rows.indexOf(byNumber(rows, 14))], ["choices_too_few"]);
  });

  test("ordering needs three items, none holding the separator", () => {
    const ordering = (choices: string[]) =>
      checkCardDrawImport(deck({ 1: { format: "ordering", choices, orderConfirmed: true } })).problems[0];
    assert.deepEqual(ordering(["First", "Second"]), ["items_too_few"]);
    assert.deepEqual(ordering(["First", "Second|Third", "Fourth"]), ["items_separator"]);
    assert.deepEqual(ordering(["First", "Second", "Third"]), []);
  });

  test("prediction needs two different choices and takes no key", () => {
    const prediction = (choices: string[]) =>
      checkCardDrawImport(deck({ 1: { format: "prediction", choices } })).problems[0];
    assert.deepEqual(prediction(["Amber Cove"]), ["choices_too_few"]);
    assert.deepEqual(prediction(["Amber Cove", "Amber Cove"]), ["choices_duplicate"]);
    assert.deepEqual(prediction(["Amber Cove", "Birch Hollow"]), []);
  });

  test("a missing prompt and over-long text are flagged", () => {
    assert.deepEqual(checkCardDrawImport(deck({ 1: { prompt: " " } })).problems[0], ["prompt_missing"]);
    const long = "x".repeat(CARD_DRAW_IMPORT_LIMITS.maxPromptLength + 1);
    assert.deepEqual(checkCardDrawImport(deck({ 1: { prompt: long } })).problems[0], ["text_too_long"]);
    const longAnswer = "x".repeat(CARD_DRAW_IMPORT_LIMITS.maxTextLength + 1);
    assert.deepEqual(checkCardDrawImport(deck({ 1: { acceptedAnswer: longAnswer } })).problems[0], ["text_too_long"]);
  });
});

describe("Truth or Dare, Story or Dare and essays", () => {
  test("the challenge label says what the printed card was", () => {
    assert.equal(cardDrawImportSourceKind("Truth or Dare"), "truth_or_dare");
    assert.equal(cardDrawImportSourceKind("TRUTH / DARE"), "truth_or_dare");
    assert.equal(cardDrawImportSourceKind("Story or Dare"), "story_or_dare");
    assert.equal(cardDrawImportSourceKind("story & dare"), "story_or_dare");
    assert.equal(cardDrawImportSourceKind("Essay"), "essay");
    assert.equal(cardDrawImportSourceKind("Mini essay round"), "essay");
    assert.equal(cardDrawImportSourceKind("Quick Pick"), "standard");
  });

  test("flagged rows arrive with no format, and the alternate text ready as the scene", () => {
    const rows = read(fixtureCsv()).rows;
    for (const number of [5, 12]) {
      assert.equal(byNumber(rows, number).sourceKind, "truth_or_dare");
      assert.equal(byNumber(rows, number).format, null);
    }
    for (const number of [6, 15]) {
      assert.equal(byNumber(rows, number).sourceKind, "story_or_dare");
      assert.equal(byNumber(rows, number).format, null);
    }
    assert.equal(byNumber(rows, 5).scene, "Hop on one foot while naming three fictional towns.");
    assert.equal(byNumber(rows, 6).scene, "Act out a lighthouse keeper spotting a ship, without words.");
  });

  test("an essay row is flagged and no format accepts a long written answer", () => {
    const missions = FIXTURE_MISSIONS.map((entry) => (entry.number === 13
      ? { ...entry, challenge: "Essay", prompt: "Write a paragraph about a fictional town." }
      : entry));
    const rows = read(fixtureCsv({ missions })).rows;
    const row = byNumber(rows, 13);
    assert.equal(row.sourceKind, "essay");
    assert.equal(row.format, null);
    assert.deepEqual(checkCardDrawImportRows(rows).problems[rows.indexOf(row)], ["needs_conversion"]);
    for (const format of CARD_DRAW_IMPORT_FORMATS) {
      assert.equal(/essay|short_response|long/.test(format), false, format);
    }
    assert.equal(cardDrawImportCards(completeFixtureRows(rows)), null);
  });

  test("a flagged row becomes valid once it is replaced with a supported question and its key", () => {
    const rows = completeFixtureRows(read(fixtureCsv()).rows);
    const check = checkCardDrawImportRows(rows);
    assert.deepEqual(check.problems.filter((problems) => problems.length > 0), []);
    assert.equal(check.valid, true);
    assert.equal(byNumber(rows, 5).format, "write_in");
    assert.equal(byNumber(rows, 6).format, "multiple_choice");
    assert.equal(byNumber(rows, 12).format, "prediction");
    assert.equal(byNumber(rows, 15).format, "ordering");
  });

  test("a volunteer scene needs its scene text and no key or prompt", () => {
    const scene = (text: string) =>
      checkCardDrawImport(deck({ 5: { format: "volunteer_scene", prompt: "", acceptedAnswer: "", scene: text } })).problems[4];
    assert.deepEqual(scene("").includes("scene_missing"), true);
    assert.deepEqual(scene("Row an invisible boat across the room.").includes("scene_missing"), false);
    assert.deepEqual(scene("Row an invisible boat across the room.").includes("prompt_missing"), false);
  });

  test("a volunteer scene cannot be saved until Card Draw can play one", () => {
    assert.equal(isCardDrawImportFormatAvailable("volunteer_scene"), false);
    assert.deepEqual(cardDrawImportFormatChoices(), ["multiple_choice", "write_in", "ordering", "prediction"]);
    const rows = completeFixtureRows(read(fixtureCsv()).rows).map((row) => (row.cardNumber === 5
      ? editCardDrawImportRow(row, { format: "volunteer_scene", scene: row.alternate })
      : row));
    const check = checkCardDrawImportRows(rows);
    assert.deepEqual(check.problems[4], ["format_unavailable"]);
    assert.equal(check.valid, false);
    assert.equal(cardDrawImportCards(rows), null);
  });
});

describe("all five formats", () => {
  test("the five formats are multiple choice, fill-in, ordering, prediction and volunteer scene", () => {
    assert.deepEqual([...CARD_DRAW_IMPORT_FORMATS], ["multiple_choice", "write_in", "ordering", "prediction", "volunteer_scene"]);
  });

  test("the starting format follows the row, and never carries a key", () => {
    const rows = read(fixtureCsv()).rows;
    assert.equal(byNumber(rows, 1).format, "multiple_choice");
    assert.equal(byNumber(rows, 2).format, "write_in");
    assert.equal(byNumber(rows, 3).format, "ordering");
    assert.equal(byNumber(rows, 4).format, "prediction");
    assert.equal(byNumber(rows, 5).format, null);
  });

  test("a completed deck becomes eighteen cards, lowest number first, each carrying only what its format uses", () => {
    const cards = cardDrawImportCards(completeFixtureRows(read(fixtureCsv()).rows));
    assert.ok(cards);
    assert.deepEqual(cards.map((card) => card.cardNumber), Array.from({ length: 18 }, (_, index) => index + 1));
    assert.deepEqual(cards[0], {
      cardNumber: 1,
      format: "multiple_choice",
      prompt: "Which fictional town has the tallest lighthouse?",
      choices: ["Mossford", "Quillhaven", "Brindlewick"],
      correctChoice: 1,
      acceptedAnswer: "",
      aliases: [],
      orderConfirmed: false,
      scene: "",
    });
    assert.deepEqual(cards[1], {
      cardNumber: 2,
      format: "write_in",
      prompt: "Who is the fictional baker of Brindlewick?",
      choices: [],
      correctChoice: null,
      acceptedAnswer: "Odessa Plumtree",
      aliases: ["Dessie Plumtree", "Odessa"],
      orderConfirmed: false,
      scene: "",
    });
    assert.equal(cards[2].format, "ordering");
    assert.equal(cards[2].orderConfirmed, true);
    assert.equal(cards[3].format, "prediction");
    assert.equal(cards[3].correctChoice, null);
    // The sent cards pass the same check the server runs.
    assert.equal(checkCardDrawImport(cards).valid, true);
  });

  const card = (change: Partial<CardDrawImportCard>): CardDrawImportCard => ({
    cardNumber: 1,
    format: "write_in",
    prompt: "Which fictional town?",
    choices: [],
    correctChoice: null,
    acceptedAnswer: "",
    aliases: [],
    orderConfirmed: false,
    scene: "",
    ...change,
  });

  test("multiple choice is stored with the chosen text as its answer", () => {
    assert.deepEqual(
      cardDrawImportQuestion(card({ format: "multiple_choice", choices: [" Mossford ", "Quillhaven"], correctChoice: 1 })),
      { cardNumber: 1, questionType: "multiple_choice", questionText: "Which fictional town?", correctAnswer: "Quillhaven", options: { choices: ["Mossford", "Quillhaven"] } },
    );
  });

  test("a fill-in is stored with its accepted text and aliases", () => {
    assert.deepEqual(
      cardDrawImportQuestion(card({ acceptedAnswer: " Odessa Plumtree ", aliases: ["Dessie Plumtree"] })),
      { cardNumber: 1, questionType: "write_in", questionText: "Which fictional town?", correctAnswer: "Odessa Plumtree", options: { alternateAnswers: ["Dessie Plumtree"] } },
    );
    assert.equal(cardDrawImportQuestion(card({ acceptedAnswer: "Mossford" })).options, null);
  });

  test("ordering is stored with its items in the confirmed order", () => {
    assert.deepEqual(
      cardDrawImportQuestion(card({ format: "ordering", choices: ["Frostlight Fair", "Thaw Parade", "Lantern Regatta"], orderConfirmed: true })),
      { cardNumber: 1, questionType: "ordering", questionText: "Which fictional town?", correctAnswer: "Frostlight Fair|Thaw Parade|Lantern Regatta", options: { items: ["Frostlight Fair", "Thaw Parade", "Lantern Regatta"] } },
    );
  });

  test("a prediction is stored without an answer, whatever was sent", () => {
    assert.deepEqual(
      cardDrawImportQuestion(card({ format: "prediction", choices: ["Amber Cove", "Birch Hollow"], correctChoice: 1, acceptedAnswer: "Birch Hollow" })),
      { cardNumber: 1, questionType: "prediction", questionText: "Which fictional town?", correctAnswer: "", options: { choices: ["Amber Cove", "Birch Hollow"] } },
    );
  });

  test("a volunteer scene is stored as its scene, without an answer", () => {
    assert.deepEqual(
      cardDrawImportQuestion(card({ format: "volunteer_scene", prompt: "", scene: " Row an invisible boat. " })),
      { cardNumber: 1, questionType: "volunteer_scene", questionText: "Row an invisible boat.", correctAnswer: "", options: null },
    );
  });
});

describe("aliases as typed", () => {
  test("are split on commas, trimmed, and listed once", () => {
    assert.deepEqual(parseCardDrawImportAliases(" Dessie Plumtree , Odessa,, dessie plumtree ,"), ["Dessie Plumtree", "Odessa"]);
    assert.deepEqual(parseCardDrawImportAliases(""), []);
  });
});
