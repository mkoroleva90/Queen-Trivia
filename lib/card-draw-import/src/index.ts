/**
 * @workspace/card-draw-import
 *
 * Reading a deck of printed cards from a CSV export into a Card Draw draft.
 * The web app, the mobile app and the server all use this, so the three agree
 * on what a row means and on when a deck may be saved.
 *
 * The file is read on the host's own device. It is never sent anywhere and
 * never logged: what reaches the server is only the cards the host has
 * looked over and confirmed, and the server checks those again with
 * checkCardDrawImport before saving all of them or none.
 *
 * Two rules run through everything here:
 *
 *  - There are exactly four kinds of card: trivia, dare, predict and story.
 *    A trivia card is multiple choice when the file gives it choices and a
 *    short fill-in when it gives none.
 *  - An answer key is never worked out. A trivia card's answer is read from
 *    the file's "Accepted answer" column, shown to the host and theirs to
 *    correct. A trivia card without one cannot be saved. Predict, dare and
 *    story cards have no answer key at all.
 */

// ── Reading CSV ──────────────────────────────────────────────────────────────

/**
 * A CSV reader that follows RFC 4180, the form spreadsheets export:
 *
 *  - fields are separated by commas, records by a line break (CRLF, LF or CR)
 *  - a field wrapped in straight double quotes may hold commas, line breaks
 *    and quotes, with a quote inside written twice ("")
 *  - only the straight double quote wraps a field: curly quotes, apostrophes
 *    and every other character are ordinary text
 *
 * Nothing is trimmed or guessed here. A blank line comes back as a record
 * with one empty field, so the caller decides what to skip.
 */

export type CsvResult =
  | { ok: true; records: string[][] }
  /** The text ends inside a quoted field that began on this line (counting from 1). */
  | { ok: false; problem: "unterminated_quote"; line: number };

export function parseCsv(text: string): CsvResult {
  // A byte-order mark is not part of the first field.
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  // Whether anything has been read for the record in hand, so that the line
  // break at the very end of the text does not add an empty record.
  let started = false;
  let line = 1;
  let i = 0;

  const endField = () => {
    record.push(field);
    field = "";
  };
  const endRecord = () => {
    endField();
    records.push(record);
    record = [];
    started = false;
  };

  while (i < input.length) {
    const char = input[i];

    if (char === '"' && field === "") {
      // A quoted field: read to the closing quote.
      const openedOn = line;
      started = true;
      i += 1;
      let closed = false;
      while (i < input.length) {
        const inner = input[i];
        if (inner === '"') {
          if (input[i + 1] === '"') {
            field += '"';
            i += 2;
            continue;
          }
          closed = true;
          i += 1;
          break;
        }
        if (inner === "\n" || (inner === "\r" && input[i + 1] !== "\n")) line += 1;
        field += inner;
        i += 1;
      }
      if (!closed) return { ok: false, problem: "unterminated_quote", line: openedOn };
      // Anything between the closing quote and the next comma is kept as text.
      continue;
    }

    if (char === ",") {
      started = true;
      endField();
      i += 1;
      continue;
    }

    if (char === "\r" || char === "\n") {
      endRecord();
      line += 1;
      i += char === "\r" && input[i + 1] === "\n" ? 2 : 1;
      continue;
    }

    started = true;
    field += char;
    i += 1;
  }

  if (started || field !== "" || record.length > 0) endRecord();
  return { ok: true, records };
}

// ── Formats ──────────────────────────────────────────────────────────────────

/**
 * The four kinds of card:
 *
 *  - trivia: a question with one right answer. Multiple choice when it has
 *    choices, a short fill-in when it has none.
 *  - dare: the player who drew the card performs it, and the host awards it.
 *  - predict: everyone guesses what the featured player picks.
 *  - story: the player who drew the card tells it, and the host awards it.
 */
export const CARD_DRAW_IMPORT_FORMATS = [
  "trivia",
  "dare",
  "predict",
  "story",
] as const;
export type CardDrawImportFormat = (typeof CARD_DRAW_IMPORT_FORMATS)[number];

export function isCardDrawImportFormat(value: unknown): value is CardDrawImportFormat {
  return typeof value === "string" && (CARD_DRAW_IMPORT_FORMATS as readonly string[]).includes(value);
}

// ── Templates ────────────────────────────────────────────────────────────────

/**
 * The numbers a deck's cards may carry: any from first to last, each at most
 * once. A deck need not use them all — a 15-card deck numbered within 01 to
 * 18 keeps the numbers printed on its cards.
 */
export type CardDrawImportTemplate = {
  id: string;
  firstCard: number;
  lastCard: number;
};

/** The birthday deck: missions 01 to 18. */
export const CARD_DRAW_BIRTHDAY_TEMPLATE: CardDrawImportTemplate = {
  id: "birthday_18",
  firstCard: 1,
  lastCard: 18,
};

export const CARD_DRAW_IMPORT_TEMPLATES: readonly CardDrawImportTemplate[] = [CARD_DRAW_BIRTHDAY_TEMPLATE];

export function cardDrawImportTemplate(id: string): CardDrawImportTemplate | null {
  return CARD_DRAW_IMPORT_TEMPLATES.find((template) => template.id === id) ?? null;
}

// ── Limits ───────────────────────────────────────────────────────────────────

export const CARD_DRAW_IMPORT_LIMITS = {
  /** Largest file read, in characters. A deck of printed cards is far smaller. */
  maxFileLength: 200_000,
  maxPromptLength: 600,
  maxTextLength: 160,
  minChoices: 2,
  maxChoices: 6,
  maxAliases: 8,
} as const;

// ── A card, as it is sent to be saved ────────────────────────────────────────

/**
 * One card the host has confirmed.
 *
 *  - trivia with choices: multiple choice, and `acceptedAnswer` is the right
 *    choice
 *  - trivia without choices: a short fill-in, `acceptedAnswer` is the
 *    accepted text and `aliases` are other accepted spellings
 *  - predict: `choices` only
 *  - dare and story: the prompt only
 */
export type CardDrawImportCard = {
  cardNumber: number;
  format: CardDrawImportFormat;
  /** What players see: the question, the dare, or what the story is about. */
  prompt: string;
  /** The choices of a multiple-choice trivia card or a predict card. */
  choices: string[];
  acceptedAnswer: string;
  aliases: string[];
  /**
   * The deck's grand finale: kept for the end of the game, answered aloud by
   * everyone and never scored. At most one card of a deck. Left out for
   * every other card.
   */
  finale?: boolean;
};

// ── A row, as it is shown and edited in the preview ──────────────────────────

export type CardDrawImportRow = {
  /** Stays the same while the row is edited. */
  id: string;
  /** Which record of the file this was, counting from 1. */
  sourceRow: number;
  /** Null once the host has cleared the number. */
  cardNumber: number | null;
  title: string;
  /** The challenge or type printed on the card, as it was in the file. */
  challenge: string;
  /** Null when the file did not say which of the four kinds this is. */
  format: CardDrawImportFormat | null;
  prompt: string;
  choices: string[];
  /** A trivia card's answer: read from the file's "Accepted answer" column, and the host's to change. */
  acceptedAnswer: string;
  /** As typed: accepted spellings separated by commas. */
  aliasesText: string;
  /** The deck's grand finale card: the file's Finale column said YES, or the host said so. Left out otherwise. */
  finale?: boolean;
};

// ── Reading the file ─────────────────────────────────────────────────────────

export type CardDrawImportRead =
  | { ok: true; rows: CardDrawImportRow[]; ignoredRows: number }
  | {
      ok: false;
      problem: "empty" | "too_large" | "unterminated_quote" | "no_header" | "no_cards";
      /** For an unterminated quote: the line the quoted text began on. */
      line?: number;
    };

/** Lower case, straight punctuation, single spaces: for matching labels only, never stored. */
function label(value: string): string {
  return value
    .replace(/[\u2018\u2019\u201a\u2032]/g, "'")
    .replace(/[\u201c\u201d\u201e\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/[:.]+$/, "");
}

/** A cell as text: its ends trimmed, everything inside it left as it was. */
function cell(record: string[], column: number | undefined): string {
  if (column === undefined) return "";
  return (record[column] ?? "").replace(/\r\n?/g, "\n").trim();
}

type Columns = {
  mission: number;
  prompt: number;
  title?: number;
  challenge?: number;
  type?: number;
  accepted?: number;
  finale?: number;
  choices: number[];
};

const HEADER_NAMES = {
  mission: ["mission", "mission #", "mission no", "mission number"],
  title: ["card title", "title"],
  challenge: ["challenge", "challenge type"],
  type: ["type", "card type", "question type"],
  prompt: ["prompt"],
  accepted: ["accepted answer", "accepted answers", "correct answer", "answer"],
  finale: ["finale", "grand finale"],
};

/**
 * The columns of a header row, or null when the row is not the header: it
 * has to hold Mission and Prompt, and Challenge or Type to say what kind of
 * card each row is.
 */
function readHeader(record: string[]): Columns | null {
  const labels = record.map(label);
  const find = (names: string[]) => labels.findIndex((text) => names.includes(text));
  const mission = find(HEADER_NAMES.mission);
  const prompt = find(HEADER_NAMES.prompt);
  const challenge = find(HEADER_NAMES.challenge);
  const type = find(HEADER_NAMES.type);
  if (mission < 0 || prompt < 0 || (challenge < 0 && type < 0)) return null;

  const title = find(HEADER_NAMES.title);
  const accepted = find(HEADER_NAMES.accepted);
  const finale = find(HEADER_NAMES.finale);
  const choices = ["a", "b", "c", "d", "e", "f"]
    .map((letter) => labels.findIndex((text) => text === `choice ${letter}` || text === `option ${letter}`))
    .filter((column) => column >= 0);
  return {
    mission,
    prompt,
    ...(title >= 0 ? { title } : {}),
    ...(challenge >= 0 ? { challenge } : {}),
    ...(type >= 0 ? { type } : {}),
    ...(accepted >= 0 ? { accepted } : {}),
    ...(finale >= 0 ? { finale } : {}),
    choices,
  };
}

/**
 * Whether a Finale cell marks its card as the grand finale: YES, in any
 * case, or one of the other ways a sheet says yes ("Y", "TRUE", "X", "1", a
 * tick). A blank cell, NO and anything else do not.
 */
export function cardDrawImportFinaleOf(value: string): boolean {
  return ["yes", "y", "true", "x", "1", "\u2713", "\u2714", "finale", "grand finale"].includes(label(value));
}

/**
 * The card number in a mission cell: 7 from "MISSION 07 / 18", "Mission 7",
 * "07/18" or "7". Null for anything else, such as a divider or a footer.
 */
export function parseMissionNumber(value: string): number | null {
  const match = /^(?:mission\s*)?#?\s*0*(\d{1,3})(?:\s*(?:\/|of)\s*\d{1,3})?$/.exec(label(value));
  if (!match) return null;
  const number = Number(match[1]);
  return Number.isInteger(number) && number >= 1 ? number : null;
}

/**
 * Which of the four kinds a printed label names: "TRIVIA", "Dare",
 * "Predict Alex", "STORY". A label that names both a story and a dare
 * ("Story or Dare") is a story: there are no alternative challenges. Null
 * when it names none of them.
 */
export function cardDrawImportFormatOf(printed: string): CardDrawImportFormat | null {
  const text = label(printed);
  if (/\bpredict/.test(text)) return "predict";
  if (/\bstor(y|ies)\b/.test(text)) return "story";
  if (/\bdares?\b/.test(text)) return "dare";
  if (/\btrivia\b/.test(text)) return "trivia";
  return null;
}

/**
 * Which choice an accepted answer names, by position: the choice with the
 * same text (whatever its case or punctuation marks), or else the choice a
 * lone letter points at ("B", "b)", "Choice B"). Null when it names none, so
 * a key is never guessed.
 */
export function cardDrawImportCorrectChoice(choices: string[], acceptedAnswer: string): number | null {
  const wanted = label(acceptedAnswer);
  if (wanted === "") return null;
  const byText = choices.findIndex((choice) => label(choice) === wanted);
  if (byText >= 0) return byText;
  const letter = /^(?:(?:choice|option)\s+)?\(?([a-f])\)?$/.exec(wanted);
  if (!letter) return null;
  const position = letter[1].charCodeAt(0) - "a".charCodeAt(0);
  return position < choices.length && choices[position].trim() !== "" ? position : null;
}

/**
 * Read an export into rows for the preview.
 *
 * The header is the first row holding Mission and Prompt with Challenge or
 * Type, wherever its columns are; everything above it (a title, notes) is
 * left out. Below it, a row is a card when its Mission cell holds a card
 * number. Blank rows, dividers, lap rules and footers hold none and are left
 * out. Printed points, alternate dares and any other column are not read at
 * all: what a card can score is decided by its kind, not by the file.
 *
 * A file may have a Finale column. A row whose Finale cell says YES is the
 * deck's grand finale card. A file without that column has none.
 *
 * What kind of card a row is comes from its Type cell, or else its Challenge
 * cell. A trivia card's answer comes from its Accepted answer cell; when the
 * card has choices and that cell holds a letter, the answer is the choice
 * the letter points at.
 *
 * Rows come back in card-number order, whatever order the file had them in.
 * Nothing is checked here beyond that: see checkCardDrawImport.
 */
export function readCardDrawImport(text: string): CardDrawImportRead {
  if (text.trim() === "") return { ok: false, problem: "empty" };
  if (text.length > CARD_DRAW_IMPORT_LIMITS.maxFileLength) return { ok: false, problem: "too_large" };

  const parsed = parseCsv(text);
  if (!parsed.ok) return { ok: false, problem: parsed.problem, line: parsed.line };

  const { records } = parsed;
  let columns: Columns | null = null;
  let headerAt = -1;
  for (let index = 0; index < records.length && !columns; index += 1) {
    columns = readHeader(records[index]);
    if (columns) headerAt = index;
  }
  if (!columns) return { ok: false, problem: "no_header" };

  const rows: CardDrawImportRow[] = [];
  let ignoredRows = 0;
  for (let index = headerAt + 1; index < records.length; index += 1) {
    const record = records[index];
    if (record.every((value) => value.trim() === "")) continue;

    const cardNumber = parseMissionNumber(cell(record, columns.mission));
    if (cardNumber === null) {
      ignoredRows += 1;
      continue;
    }

    const type = cell(record, columns.type);
    const challenge = cell(record, columns.challenge);
    const choices = columns.choices.map((column) => cell(record, column)).filter((choice) => choice !== "");
    const accepted = cell(record, columns.accepted);
    // Only a trivia card has an accepted answer, so a row that has one and
    // names no kind is taken to be trivia. Any other unnamed row is left
    // for the host to decide.
    const format = cardDrawImportFormatOf(type) ?? cardDrawImportFormatOf(challenge) ?? (accepted !== "" ? "trivia" : null);
    const named = choices.length > 0 ? cardDrawImportCorrectChoice(choices, accepted) : null;
    rows.push({
      id: `row-${index + 1}`,
      sourceRow: index + 1,
      cardNumber,
      title: cell(record, columns.title),
      challenge: type !== "" ? type : challenge,
      format,
      prompt: cell(record, columns.prompt),
      choices,
      acceptedAnswer: named !== null ? choices[named] : accepted,
      aliasesText: "",
      ...(cardDrawImportFinaleOf(cell(record, columns.finale)) ? { finale: true } : {}),
    });
  }
  if (rows.length === 0) return { ok: false, problem: "no_cards" };

  rows.sort((a, b) => (a.cardNumber ?? 0) - (b.cardNumber ?? 0) || a.sourceRow - b.sourceRow);
  return { ok: true, rows, ignoredRows };
}

// ── Checking ─────────────────────────────────────────────────────────────────

export type CardDrawImportProblem =
  | "number_missing"
  | "number_out_of_range"
  | "number_duplicate"
  /** The file did not say which of the four kinds this card is, and the host has not either. */
  | "format_missing"
  | "prompt_missing"
  | "text_too_long"
  | "choices_too_few"
  | "choices_too_many"
  | "choices_blank"
  | "choices_duplicate"
  /** A multiple-choice trivia card whose accepted answer is none of its choices. */
  | "correct_choice_missing"
  /** A fill-in trivia card with no accepted answer. */
  | "accepted_answer_missing"
  | "aliases_too_many"
  /** More than one card is marked as the grand finale: a deck has one at most. */
  | "finale_duplicate";

/** The parts of a row or a card that are checked. */
export type CardDrawImportCheckable = {
  cardNumber: number | null;
  format: CardDrawImportFormat | null;
  prompt: string;
  choices: string[];
  acceptedAnswer: string;
  aliases: string[];
  finale?: boolean;
};

export type CardDrawImportCheck = {
  /** What is wrong with each card, in the order the cards were given. Empty when nothing is. */
  problems: CardDrawImportProblem[][];
  /** Numbers of the template that no card has. Skipped numbers are allowed: this is only shown. */
  missingNumbers: number[];
  /** Numbers more than one card has. */
  duplicateNumbers: number[];
  /** Numbers of the cards marked as the grand finale. More than one is a problem. */
  finaleNumbers: number[];
  valid: boolean;
};

/** Accepted spellings as typed, split on commas, without blanks or repeats. */
export function parseCardDrawImportAliases(text: string): string[] {
  const seen = new Set<string>();
  const aliases: string[] = [];
  for (const part of text.split(",")) {
    const alias = part.trim();
    const key = alias.toLocaleLowerCase();
    if (alias === "" || seen.has(key)) continue;
    seen.add(key);
    aliases.push(alias);
  }
  return aliases;
}

/** Whether a trivia card is multiple choice: it is as soon as it has a choice. */
export function isCardDrawImportMultipleChoice(card: { format: CardDrawImportFormat | null; choices: string[] }): boolean {
  return card.format === "trivia" && card.choices.length > 0;
}

function checkOne(card: CardDrawImportCheckable): CardDrawImportProblem[] {
  const problems: CardDrawImportProblem[] = [];
  const limits = CARD_DRAW_IMPORT_LIMITS;
  const tooLong = (value: string, max: number) => value.trim().length > max;

  if (card.format === null) return ["format_missing"];

  if (card.prompt.trim() === "") problems.push("prompt_missing");
  let long = tooLong(card.prompt, limits.maxPromptLength);

  // A dare or a story is its prompt and nothing else.
  if (card.format === "dare" || card.format === "story") {
    if (long) problems.push("text_too_long");
    return problems;
  }

  const listed = card.format === "predict" || isCardDrawImportMultipleChoice(card);
  if (listed) {
    const choices = card.choices.map((choice) => choice.trim());
    if (choices.some((choice) => choice === "")) problems.push("choices_blank");
    const given = choices.filter((choice) => choice !== "");
    if (given.length < limits.minChoices) problems.push("choices_too_few");
    if (choices.length > limits.maxChoices) problems.push("choices_too_many");
    if (new Set(given.map(label)).size !== given.length) problems.push("choices_duplicate");
    long ||= choices.some((choice) => tooLong(choice, limits.maxTextLength));
    if (card.format === "trivia" && cardDrawImportCorrectChoice(choices, card.acceptedAnswer) === null) {
      problems.push("correct_choice_missing");
    }
  } else {
    if (card.acceptedAnswer.trim() === "") problems.push("accepted_answer_missing");
    if (card.aliases.length > limits.maxAliases) problems.push("aliases_too_many");
    long ||= tooLong(card.acceptedAnswer, limits.maxTextLength)
      || card.aliases.some((alias) => tooLong(alias, limits.maxTextLength));
  }

  if (long) problems.push("text_too_long");
  return problems;
}

/**
 * Check a whole deck against its template. The deck is valid only when every
 * card is, each number is one of the template's, used once, and no more
 * than one card is the grand finale. Numbers may be skipped.
 */
export function checkCardDrawImport(
  cards: CardDrawImportCheckable[],
  template: CardDrawImportTemplate = CARD_DRAW_BIRTHDAY_TEMPLATE,
): CardDrawImportCheck {
  const counts = new Map<number, number>();
  for (const card of cards) {
    if (card.cardNumber !== null) counts.set(card.cardNumber, (counts.get(card.cardNumber) ?? 0) + 1);
  }

  const finales = cards.filter((card) => card.finale === true);

  const problems = cards.map((card) => {
    const found: CardDrawImportProblem[] = [];
    const number = card.cardNumber;
    if (number === null || !Number.isInteger(number)) found.push("number_missing");
    else if (number < template.firstCard || number > template.lastCard) found.push("number_out_of_range");
    else if ((counts.get(number) ?? 0) > 1) found.push("number_duplicate");
    if (card.finale === true && finales.length > 1) found.push("finale_duplicate");
    return [...found, ...checkOne(card)];
  });

  const missingNumbers: number[] = [];
  for (let number = template.firstCard; number <= template.lastCard; number += 1) {
    if (!counts.has(number)) missingNumbers.push(number);
  }
  const duplicateNumbers = [...counts.entries()]
    .filter(([, count]) => count > 1)
    .map(([number]) => number)
    .sort((a, b) => a - b);

  return {
    problems,
    missingNumbers,
    duplicateNumbers,
    finaleNumbers: finales.flatMap((card) => (card.cardNumber === null ? [] : [card.cardNumber])).sort((a, b) => a - b),
    valid: cards.length > 0 && problems.every((found) => found.length === 0),
  };
}

// ── Showing a problem ────────────────────────────────────────────────────────

/** A card number as it is printed on the card: at least two digits ("07"). */
export function cardDrawImportNumberLabel(cardNumber: number): string {
  return String(cardNumber).padStart(2, "0");
}

/** The numbers and limits the wording of a problem may need. */
export type CardDrawImportProblemInfo = {
  /** The template's first and last numbers, as printed. */
  first: string;
  last: string;
  /** The card's own number as printed, or "" when it has none. */
  label: string;
  maxPrompt: number;
  maxText: number;
  minChoices: number;
  maxChoices: number;
  maxAliases: number;
};

export function cardDrawImportProblemInfo(
  cardNumber: number | null,
  template: CardDrawImportTemplate = CARD_DRAW_BIRTHDAY_TEMPLATE,
): CardDrawImportProblemInfo {
  return {
    first: cardDrawImportNumberLabel(template.firstCard),
    last: cardDrawImportNumberLabel(template.lastCard),
    label: cardNumber === null ? "" : cardDrawImportNumberLabel(cardNumber),
    maxPrompt: CARD_DRAW_IMPORT_LIMITS.maxPromptLength,
    maxText: CARD_DRAW_IMPORT_LIMITS.maxTextLength,
    minChoices: CARD_DRAW_IMPORT_LIMITS.minChoices,
    maxChoices: CARD_DRAW_IMPORT_LIMITS.maxChoices,
    maxAliases: CARD_DRAW_IMPORT_LIMITS.maxAliases,
  };
}

/** The card number typed into a field: a whole number, or null for anything else. */
export function parseCardDrawImportNumber(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,3}$/.test(trimmed)) return null;
  const number = Number(trimmed);
  return number >= 1 ? number : null;
}

// ── Rows and cards ───────────────────────────────────────────────────────────

/** A preview row in the form that is checked. */
export function cardDrawImportRowCheckable(row: CardDrawImportRow): CardDrawImportCheckable {
  return {
    cardNumber: row.cardNumber,
    format: row.format,
    prompt: row.prompt,
    choices: row.choices,
    acceptedAnswer: row.acceptedAnswer,
    aliases: parseCardDrawImportAliases(row.aliasesText),
    ...(row.finale === true ? { finale: true } : {}),
  };
}

/** Check the rows of the preview. Problems come back in the rows' order. */
export function checkCardDrawImportRows(
  rows: CardDrawImportRow[],
  template: CardDrawImportTemplate = CARD_DRAW_BIRTHDAY_TEMPLATE,
): CardDrawImportCheck {
  return checkCardDrawImport(rows.map(cardDrawImportRowCheckable), template);
}

/**
 * The cards to send for saving, lowest number first, carrying only what each
 * kind uses. Null unless every row is valid: an unfinished deck is never
 * sent.
 */
export function cardDrawImportCards(
  rows: CardDrawImportRow[],
  template: CardDrawImportTemplate = CARD_DRAW_BIRTHDAY_TEMPLATE,
): CardDrawImportCard[] | null {
  if (!checkCardDrawImportRows(rows, template).valid) return null;
  return rows
    .map((row): CardDrawImportCard => {
      const format = row.format as CardDrawImportFormat;
      const choices = row.choices.map((choice) => choice.trim());
      const multipleChoice = isCardDrawImportMultipleChoice(row);
      const fillIn = format === "trivia" && !multipleChoice;
      return {
        cardNumber: row.cardNumber as number,
        format,
        prompt: row.prompt.trim(),
        choices: format === "predict" || multipleChoice ? choices : [],
        acceptedAnswer: multipleChoice
          ? choices[cardDrawImportCorrectChoice(choices, row.acceptedAnswer) as number]
          : fillIn ? row.acceptedAnswer.trim() : "",
        aliases: fillIn ? parseCardDrawImportAliases(row.aliasesText) : [],
        ...(row.finale === true ? { finale: true } : {}),
      };
    })
    .sort((a, b) => a.cardNumber - b.cardNumber);
}

/**
 * How many regular cards of each type the rows hold. A row with no type yet
 * is not counted, and neither is the grand finale card, which is not drawn.
 */
export function cardDrawImportFormatCounts(
  rows: ReadonlyArray<{ format: CardDrawImportFormat | null; finale?: boolean }>,
): Record<CardDrawImportFormat, number> {
  const counts: Record<CardDrawImportFormat, number> = { trivia: 0, dare: 0, predict: 0, story: 0 };
  for (const row of rows) {
    if (row.format !== null && row.finale !== true) counts[row.format] += 1;
  }
  return counts;
}

/**
 * The rows with one of them made the grand finale, or no longer the finale.
 * A deck has one at most, so choosing a row takes the mark off every other.
 */
export function setCardDrawImportFinale(rows: CardDrawImportRow[], rowId: string, finale: boolean): CardDrawImportRow[] {
  return rows.map((row) => {
    const { finale: _was, ...rest } = row;
    return row.id === rowId && finale ? { ...rest, finale: true } : rest;
  });
}

// ── Editing a row ────────────────────────────────────────────────────────────

/**
 * A row with some of its fields changed. When the wording of the choice that
 * is the accepted answer is edited, the accepted answer follows it, so the
 * card keeps the answer the host marked.
 */
export function editCardDrawImportRow(row: CardDrawImportRow, change: Partial<CardDrawImportRow>): CardDrawImportRow {
  const next = { ...row, ...change };
  if (
    change.choices !== undefined
    && change.acceptedAnswer === undefined
    && change.choices.length === row.choices.length
  ) {
    const marked = cardDrawImportCorrectChoice(row.choices, row.acceptedAnswer);
    if (marked !== null && change.choices[marked] !== row.choices[marked]) {
      next.acceptedAnswer = change.choices[marked];
    }
  }
  return next;
}

/** The row's choices with one taken out. */
export function removeCardDrawImportChoice(row: CardDrawImportRow, index: number): CardDrawImportRow {
  return { ...row, choices: row.choices.filter((_, position) => position !== index) };
}

// ── What is saved ────────────────────────────────────────────────────────────

/** A confirmed card as the question it is stored as. */
export type CardDrawImportQuestion = {
  cardNumber: number;
  questionType: "multiple_choice" | "write_in" | "prediction" | "dare" | "story";
  questionText: string;
  correctAnswer: string;
  options: Record<string, unknown> | null;
};

/**
 * Turn a checked card into its stored question. Call only for a card that
 * passed checkCardDrawImport: the key is copied from the card and never
 * filled in.
 */
export function cardDrawImportQuestion(card: CardDrawImportCard): CardDrawImportQuestion {
  const choices = card.choices.map((choice) => choice.trim());
  const base = { cardNumber: card.cardNumber, questionText: card.prompt.trim() };
  switch (card.format) {
    case "trivia": {
      if (choices.length > 0) {
        return {
          ...base,
          questionType: "multiple_choice",
          correctAnswer: choices[cardDrawImportCorrectChoice(choices, card.acceptedAnswer) as number],
          options: { choices },
        };
      }
      const alternateAnswers = card.aliases.map((alias) => alias.trim()).filter((alias) => alias !== "");
      return {
        ...base,
        questionType: "write_in",
        correctAnswer: card.acceptedAnswer.trim(),
        options: alternateAnswers.length > 0 ? { alternateAnswers } : null,
      };
    }
    case "predict":
      return { ...base, questionType: "prediction", correctAnswer: "", options: { choices } };
    case "dare":
      return { ...base, questionType: "dare", correctAnswer: "", options: null };
    case "story":
      return { ...base, questionType: "story", correctAnswer: "", options: null };
  }
}
