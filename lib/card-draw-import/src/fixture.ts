/**
 * A made-up export in the shape of the birthday deck's sheet, for tests.
 * Every name, town and question here is fictional. This file is used only by
 * tests: it is not exported from the package and never part of a build.
 *
 * The shape it copies: a blank first column, a title and notes above the
 * header on row 5, missions in no particular order, a divider and a footer
 * among them, printed points and lap rules in columns of their own, and
 * blank rows at the end.
 */

import {
  editCardDrawImportRow,
  type CardDrawImportRow,
} from "./index.ts";

export type FixtureMission = {
  number: number;
  title: string;
  challenge: string;
  prompt: string;
  alternate?: string;
  choices?: string[];
};

export const FIXTURE_MISSIONS: FixtureMission[] = [
  { number: 1, title: "Lighthouse Row", challenge: "Quick Pick", prompt: "Which fictional town has the tallest lighthouse?", alternate: "Catch: answer in a whisper.", choices: ["Mossford", "Quillhaven", "Brindlewick"] },
  { number: 2, title: "Bakers' Lane", challenge: "Fill the Blank", prompt: "Who is the fictional baker of Brindlewick?" },
  { number: 3, title: "Festival Calendar", challenge: "Put in Order", prompt: "Put these fictional festivals in calendar order, earliest first.", choices: ["Frostlight Fair", "Thaw Parade", "Lantern Regatta"] },
  { number: 4, title: "Picnic Plans", challenge: "Predict the Guest", prompt: "Which fictional picnic spot would the guest of honour pick?", choices: ["Amber Cove", "Birch Hollow", "Cedar Ridge"] },
  { number: 5, title: "Childhood Myths", challenge: "Truth or Dare", prompt: "Truth: what is the silliest thing you believed as a child?", alternate: "Hop on one foot while naming three fictional towns." },
  { number: 6, title: "Picnic Disaster", challenge: "Story or Dare", prompt: "Tell the story of your most disastrous fictional picnic.", alternate: "Act out a lighthouse keeper spotting a ship, without words." },
  // A comma inside a prompt and inside a choice.
  { number: 7, title: "Order of the Day", challenge: "Quick Pick", prompt: "In Tarn Hollow, which comes first: breakfast, lunch, or the Lantern Regatta?", choices: ["Breakfast, obviously", "Lunch", "The Regatta"] },
  // A prompt over three lines.
  { number: 8, title: "Rhyme Time", challenge: "Fill the Blank", prompt: "Finish the rhyme:\nRoses are red,\nlanterns are ____" },
  // Curly quotes, a curly apostrophe and a long dash.
  { number: 9, title: "Baker\u2019s Proverb", challenge: "Quick Pick", prompt: "Who said \u201cthe tide waits for no baker\u201d \u2014 Odessa or Dessie?", choices: ["\u201cOdessa\u201d", "Dessie", "Neither \u2014 it\u2019s a proverb"] },
  { number: 10, title: "River Run", challenge: "Put in Order", prompt: "Put these fictional bridges in order from source to sea.", choices: ["Lark Bridge", "Pell Bridge", "Sable Bridge"] },
  { number: 11, title: "Campfire Vote", challenge: "Predict the Guest", prompt: "Which fictional campsite would the guest of honour choose?", choices: ["Dune Point", "Elm Landing", "Fern Gully"] },
  { number: 12, title: "Secret Snack", challenge: "Truth or Dare", prompt: "Truth: which snack do you hide from your family?", alternate: "Mime opening the world's stickiest jam jar." },
  { number: 13, title: "Clock Tower", challenge: "Fill the Blank", prompt: "Which fictional town has the clock tower?" },
  { number: 14, title: "Bridge Quiz", challenge: "Quick Pick", prompt: "Which fictional bridge crosses the Wend?", choices: ["Lark Bridge", "Orrin Bridge", "Sable Bridge"] },
  { number: 15, title: "Tall Tale", challenge: "Story or Dare", prompt: "Tell a tall tale about the Lantern Regatta.", alternate: "Row an invisible boat across the room." },
  { number: 16, title: "Bake Off", challenge: "Put in Order", prompt: "Put these fictional bakes in order, smallest first.", choices: ["Thimble Tart", "Harbour Loaf", "Regatta Cake"] },
  { number: 17, title: "Lookout Pick", challenge: "Predict the Guest", prompt: "Which fictional lookout would the guest of honour choose?", choices: ["Gull Rock", "Heron Point", "Ivy Tower"] },
  // Straight quotes inside a field.
  { number: 18, title: "Shop Signs", challenge: "Fill the Blank", prompt: "The sign says \"Closed for jam\". Which fictional shop is it?" },
];

/** A field as a spreadsheet writes it: quoted when it has to be, quotes doubled. */
export function csvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function csvLine(fields: string[]): string {
  return fields.map(csvField).join(",");
}

export function missionLine(mission: FixtureMission, missionCell?: string): string {
  const [a = "", b = "", c = ""] = mission.choices ?? [];
  return csvLine([
    "",
    missionCell ?? `MISSION ${String(mission.number).padStart(2, "0")} / 18`,
    mission.title,
    mission.challenge,
    mission.prompt,
    mission.alternate ?? "",
    a,
    b,
    c,
    "1 pt",
    mission.number <= 9 ? "Lap 1" : "Lap 2",
  ]);
}

export const FIXTURE_HEADER = ",Mission,Card title,Challenge,Prompt,Catch or alternate dare,Choice A,Choice B,Choice C,Points,Lap";

/** The order the missions are written in: shuffled, as a re-sorted sheet would be. */
export const FIXTURE_ORDER = [11, 3, 18, 7, 1, 14, 9, 5, 16, 2, 12, 8, 17, 4, 15, 10, 6, 13];

/**
 * The whole export. `missions` replaces the list of missions written, in the
 * order given; `lineBreak` is "\r\n" as spreadsheets write it unless told.
 */
export function fixtureCsv(options: { missions?: FixtureMission[]; lineBreak?: string } = {}): string {
  const missions = options.missions
    ?? FIXTURE_ORDER.map((number) => FIXTURE_MISSIONS.find((mission) => mission.number === number)!);
  const half = Math.ceil(missions.length / 2);
  const lines = [
    ",Lantern Hollow Birthday Missions (fictional),,,,,,,,,",
    csvLine(["", "Notes: print double-sided, cut along the lines, and keep the cards face down."]) + ",,,,,,,,,",
    ",,,,,,,,,,",
    csvLine(["", "Lap rule: after mission 9, everyone swaps seats."]) + ",,,,,,,,,",
    FIXTURE_HEADER,
    ...missions.slice(0, half).map((mission) => missionLine(mission)),
    ",\u2014 LAP 2 \u2014,,,,,,,,,",
    ...missions.slice(half).map((mission) => missionLine(mission)),
    ",Printed for the fictional Lantern Hollow party,,,,,,,,,",
    ",,,,,,,,,,",
    ",,,,,,,,,,",
    "",
  ];
  return lines.join(options.lineBreak ?? "\r\n");
}

/** The keys a host would give for the fixture, by card number. All fictional. */
export const FIXTURE_KEYS: Record<number, Partial<CardDrawImportRow>> = {
  1: { correctChoice: 1 },
  2: { acceptedAnswer: "Odessa Plumtree", aliasesText: "Dessie Plumtree, Odessa" },
  3: { orderConfirmed: true },
  4: {},
  5: { format: "write_in", prompt: "Which fictional town is known for its jam?", acceptedAnswer: "Mossford" },
  6: { format: "multiple_choice", prompt: "Which fictional picnic spot floods at high tide?", choices: ["Amber Cove", "Birch Hollow"], correctChoice: 0 },
  7: { correctChoice: 0 },
  8: { acceptedAnswer: "bright" },
  9: { correctChoice: 2 },
  10: { orderConfirmed: true },
  11: {},
  12: { format: "prediction", prompt: "Which fictional snack would the guest of honour hide?", choices: ["Thimble Tart", "Harbour Loaf", "Regatta Cake"] },
  13: { acceptedAnswer: "Brindlewick" },
  14: { correctChoice: 0 },
  15: { format: "ordering", prompt: "Put these fictional boats in order, smallest first.", choices: ["Skiff", "Sloop", "Schooner"], orderConfirmed: true },
  16: { orderConfirmed: true },
  17: {},
  18: { acceptedAnswer: "The Preserve Room", aliasesText: "Preserve Room" },
};

/** The rows as a host would leave them: every key given, every flagged row replaced. */
export function completeFixtureRows(rows: CardDrawImportRow[]): CardDrawImportRow[] {
  return rows.map((row) => {
    const key = row.cardNumber === null ? undefined : FIXTURE_KEYS[row.cardNumber];
    if (!key) return row;
    const { format, ...rest } = key;
    // The format first, as a host would choose it, then the key for it.
    const formatted = format === undefined ? row : editCardDrawImportRow(row, { format });
    return editCardDrawImportRow(formatted, rest);
  });
}
