/**
 * A made-up export in the shape of the birthday deck's sheet, for tests.
 * Every name, town and question here is fictional. This file is used only by
 * tests: it is not exported from the package and never part of a build.
 *
 * The shape it copies: a blank first column, a title and notes above the
 * header on row 5, missions in no particular order, a divider and a footer
 * among them, an alternate-dare column the import does not read, printed
 * points and lap rules in columns of their own, and blank rows at the end.
 * Each card is one of the four types, and each trivia card has its answer in
 * the Accepted answer column.
 */

export type FixtureMission = {
  number: number;
  title: string;
  /** What the card is, as printed: Trivia, Dare, Predict or Story. */
  challenge: string;
  prompt: string;
  /** A column the sheet still has and the import does not read. */
  alternate?: string;
  choices?: string[];
  /** A trivia card's answer, as the sheet's "Accepted answer" column has it. */
  accepted?: string;
};

export const FIXTURE_MISSIONS: FixtureMission[] = [
  { number: 1, title: "Lighthouse Row", challenge: "TRIVIA", prompt: "Which fictional town has the tallest lighthouse?", alternate: "Catch: answer in a whisper.", choices: ["Mossford", "Quillhaven", "Brindlewick"], accepted: "Quillhaven" },
  { number: 2, title: "Bakers' Lane", challenge: "TRIVIA", prompt: "Who is the fictional baker of Brindlewick?", accepted: "Odessa Plumtree" },
  { number: 3, title: "Festival Day", challenge: "STORY", prompt: "Tell the story of your best day at a fictional festival." },
  { number: 4, title: "Picnic Plans", challenge: "Predict the Guest", prompt: "Which fictional picnic spot would the guest of honour pick?", choices: ["Amber Cove", "Birch Hollow", "Cedar Ridge"] },
  { number: 5, title: "Hop Along", challenge: "DARE", prompt: "Hop on one foot while naming three fictional towns." },
  // A label naming both: there are no alternative challenges, so it is a story.
  { number: 6, title: "Picnic Disaster", challenge: "Story or Dare", prompt: "Tell the story of your most disastrous fictional picnic.", alternate: "Act out a lighthouse keeper spotting a ship, without words." },
  // A comma inside a prompt and inside a choice; the answer given as a letter.
  { number: 7, title: "Order of the Day", challenge: "Trivia", prompt: "In Tarn Hollow, which comes first: breakfast, lunch, or the Lantern Regatta?", choices: ["Breakfast, obviously", "Lunch", "The Regatta"], accepted: "A" },
  // A prompt over three lines.
  { number: 8, title: "Rhyme Time", challenge: "TRIVIA", prompt: "Finish the rhyme:\nRoses are red,\nlanterns are ____", accepted: "bright" },
  // Curly quotes, a curly apostrophe and a long dash; the answer typed with straight ones.
  { number: 9, title: "Baker\u2019s Proverb", challenge: "TRIVIA", prompt: "Who said \u201cthe tide waits for no baker\u201d \u2014 Odessa or Dessie?", choices: ["\u201cOdessa\u201d", "Dessie", "Neither \u2014 it\u2019s a proverb"], accepted: "neither - it's a proverb" },
  { number: 10, title: "Keeper's Watch", challenge: "Dare", prompt: "Act out a lighthouse keeper spotting a ship, without words." },
  { number: 11, title: "Campfire Vote", challenge: "PREDICT", prompt: "Which fictional campsite would the guest of honour choose?", choices: ["Dune Point", "Elm Landing", "Fern Gully"] },
  { number: 12, title: "Jam Jar", challenge: "DARE", prompt: "Mime opening the world's stickiest jam jar.", alternate: "Or sing the jam song." },
  { number: 13, title: "Clock Tower", challenge: "TRIVIA", prompt: "Which fictional town has the clock tower?", accepted: "Brindlewick" },
  { number: 14, title: "Bridge Quiz", challenge: "TRIVIA", prompt: "Which fictional bridge crosses the Wend?", choices: ["Lark Bridge", "Orrin Bridge", "Sable Bridge"], accepted: "Lark Bridge" },
  { number: 15, title: "Tall Tale", challenge: "STORY", prompt: "Tell a tall tale about the Lantern Regatta." },
  { number: 16, title: "Bake Off", challenge: "TRIVIA", prompt: "Which fictional bake is the smallest?", choices: ["Thimble Tart", "Harbour Loaf", "Regatta Cake"], accepted: "Thimble Tart" },
  { number: 17, title: "Lookout Pick", challenge: "Predict", prompt: "Which fictional lookout would the guest of honour choose?", choices: ["Gull Rock", "Heron Point", "Ivy Tower"] },
  // Straight quotes inside a field.
  { number: 18, title: "Shop Signs", challenge: "TRIVIA", prompt: "The sign says \"Closed for jam\". Which fictional shop is it?", accepted: "The Preserve Room" },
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
    mission.accepted ?? "",
    "1 pt",
    mission.number <= 9 ? "Lap 1" : "Lap 2",
  ]);
}

export const FIXTURE_HEADER = ",Mission,Card title,Challenge,Prompt,Catch or alternate dare,Choice A,Choice B,Choice C,Accepted answer,Points,Lap";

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
    ",Lantern Hollow Birthday Missions (fictional),,,,,,,,,,",
    csvLine(["", "Notes: print double-sided, cut along the lines, and keep the cards face down."]) + ",,,,,,,,,,",
    ",,,,,,,,,,,",
    csvLine(["", "Lap rule: after mission 9, everyone swaps seats."]) + ",,,,,,,,,,",
    FIXTURE_HEADER,
    ...missions.slice(0, half).map((mission) => missionLine(mission)),
    ",\u2014 LAP 2 \u2014,,,,,,,,,,",
    ...missions.slice(half).map((mission) => missionLine(mission)),
    ",Printed for the fictional Lantern Hollow party,,,,,,,,,,",
    ",,,,,,,,,,,",
    ",,,,,,,,,,,",
    "",
  ];
  return lines.join(options.lineBreak ?? "\r\n");
}
