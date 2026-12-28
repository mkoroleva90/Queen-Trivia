/**
 * Unit tests for the grand finale in a Card Draw import: the optional Finale
 * column, the one-finale rule, and what is counted and saved.
 * Run with:  node --experimental-strip-types --test src/finale.test.ts
 * All names and content are fictional.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  cardDrawImportCards,
  cardDrawImportFinaleOf,
  cardDrawImportFormatCounts,
  checkCardDrawImport,
  checkCardDrawImportRows,
  editCardDrawImportRow,
  readCardDrawImport,
  setCardDrawImportFinale,
  type CardDrawImportRow,
} from "./index.ts";
import { FIXTURE_HEADER, FIXTURE_MISSIONS, fixtureCsv, missionLine } from "./fixture.ts";

/** The fictional export with a Finale column: `marks` says what each mission's cell holds. */
function csvWithFinale(marks: Record<number, string>, numbers = FIXTURE_MISSIONS.map((mission) => mission.number)): string {
  return [
    `${FIXTURE_HEADER},Finale`,
    ...numbers.map((number) => {
      const mission = FIXTURE_MISSIONS.find((candidate) => candidate.number === number)!;
      return `${missionLine(mission)},${marks[number] ?? ""}`;
    }),
    "",
  ].join("\r\n");
}

function rowsOf(text: string): CardDrawImportRow[] {
  const result = readCardDrawImport(text);
  assert.equal(result.ok, true, JSON.stringify(result));
  if (!result.ok) throw new Error("unreachable");
  return result.rows;
}

const finaleNumbers = (rows: CardDrawImportRow[]) =>
  rows.filter((row) => row.finale === true).map((row) => row.cardNumber);

describe("the Finale column", () => {
  it("reads YES in any case, and a few other ways a sheet says yes", () => {
    for (const yes of ["YES", "yes", " Yes ", "Y", "TRUE", "x", "1", "\u2713", "Finale"]) {
      assert.equal(cardDrawImportFinaleOf(yes), true, yes);
    }
    for (const no of ["", "  ", "NO", "no", "N", "false", "0", "maybe", "5 pts"]) {
      assert.equal(cardDrawImportFinaleOf(no), false, no);
    }
  });

  it("marks the card whose cell says YES, and no other", () => {
    const rows = rowsOf(csvWithFinale({ 15: "YES", 3: "NO", 6: "" }));
    assert.equal(rows.length, 18);
    assert.deepEqual(finaleNumbers(rows), [15]);
    // Nothing else about the card changes: it is still a story.
    const finale = rows.find((row) => row.cardNumber === 15)!;
    assert.equal(finale.format, "story");
    assert.equal(finale.prompt, "Tell a tall tale about the Lantern Regatta.");
  });

  it("is optional: a file without it has no finale and reads as before", () => {
    const rows = rowsOf(fixtureCsv());
    assert.equal(rows.length, 18);
    assert.deepEqual(finaleNumbers(rows), []);
    assert.ok(rows.every((row) => !("finale" in row)));
    const check = checkCardDrawImportRows(rows);
    assert.equal(check.valid, true);
    assert.deepEqual(check.finaleNumbers, []);
    assert.ok(cardDrawImportCards(rows)!.every((card) => !("finale" in card)));
  });

  it("is found whatever the header's case, and beside a Points column that is not read", () => {
    const text = csvWithFinale({ 18: "yes" }).replace(",Finale", ",FINALE");
    assert.deepEqual(finaleNumbers(rowsOf(text)), [18]);
  });
});

describe("one finale per deck", () => {
  it("accepts a deck with one, and names its number", () => {
    const rows = rowsOf(csvWithFinale({ 15: "YES" }));
    const check = checkCardDrawImportRows(rows);
    assert.equal(check.valid, true, JSON.stringify(check.problems));
    assert.deepEqual(check.finaleNumbers, [15]);
  });

  it("flags every card marked when there is more than one, and saves nothing", () => {
    const rows = rowsOf(csvWithFinale({ 15: "YES", 3: "YES" }));
    const check = checkCardDrawImportRows(rows);
    assert.equal(check.valid, false);
    assert.deepEqual(check.finaleNumbers, [3, 15]);
    for (const [index, row] of rows.entries()) {
      assert.deepEqual(
        check.problems[index],
        row.cardNumber === 3 || row.cardNumber === 15 ? ["finale_duplicate"] : [],
        `card ${row.cardNumber}`,
      );
    }
    assert.equal(cardDrawImportCards(rows), null);
  });

  it("is fixed by choosing one card: the mark comes off every other", () => {
    const rows = rowsOf(csvWithFinale({ 15: "YES", 3: "YES" }));
    const chosen = setCardDrawImportFinale(rows, rows.find((row) => row.cardNumber === 3)!.id, true);
    assert.deepEqual(finaleNumbers(chosen), [3]);
    assert.equal(checkCardDrawImportRows(chosen).valid, true);

    const none = setCardDrawImportFinale(chosen, chosen.find((row) => row.cardNumber === 3)!.id, false);
    assert.deepEqual(finaleNumbers(none), []);
    assert.equal(checkCardDrawImportRows(none).valid, true);
  });

  it("can be unticked on a card in the preview", () => {
    const rows = rowsOf(csvWithFinale({ 15: "YES" }));
    const row = rows.find((candidate) => candidate.cardNumber === 15)!;
    const edited = editCardDrawImportRow(row, { finale: false });
    assert.equal(edited.finale, false);
    const next = rows.map((candidate) => (candidate.id === row.id ? edited : candidate));
    assert.deepEqual(checkCardDrawImportRows(next).finaleNumbers, []);
    assert.ok(cardDrawImportCards(next)!.every((card) => card.finale !== true));
  });

  it("is checked the same way for the cards a client sends", () => {
    const cards = cardDrawImportCards(rowsOf(csvWithFinale({ 15: "YES" })))!;
    assert.equal(checkCardDrawImport(cards).valid, true);
    const twice = cards.map((card) => (card.cardNumber === 3 ? { ...card, finale: true } : card));
    const check = checkCardDrawImport(twice);
    assert.equal(check.valid, false);
    assert.deepEqual(check.finaleNumbers, [3, 15]);
  });
});

describe("what is counted and saved", () => {
  // Fifteen regular cards and a story finale on card 18: numbers 03, 08 and 14 are not used.
  const NUMBERS = [1, 2, 4, 5, 6, 7, 9, 10, 11, 12, 13, 15, 16, 17, 18];

  it("leaves the finale out of the count of each type", () => {
    const all = rowsOf(csvWithFinale({}));
    const withFinale = rowsOf(csvWithFinale({ 15: "YES" }));
    const before = cardDrawImportFormatCounts(all);
    const after = cardDrawImportFormatCounts(withFinale);
    assert.equal(after.story, before.story - 1);
    assert.deepEqual({ ...after, story: before.story }, before);
  });

  it("sends the finale flag on its card only", () => {
    const rows = rowsOf(csvWithFinale({ 15: "YES" }, NUMBERS));
    const check = checkCardDrawImportRows(rows);
    assert.equal(check.valid, true, JSON.stringify(check.problems));
    assert.deepEqual(check.missingNumbers, [3, 8, 14]);
    const cards = cardDrawImportCards(rows)!;
    assert.equal(cards.length, 15);
    assert.deepEqual(cards.filter((card) => card.finale === true).map((card) => card.cardNumber), [15]);
    assert.ok(cards.filter((card) => card.cardNumber !== 15).every((card) => !("finale" in card)));
  });
});
