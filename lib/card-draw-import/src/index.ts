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
 *  - An answer key is never worked out. The export has no keys, so the host
 *    gives each one: the correct choice, the accepted text, the confirmed
 *    order. A row without its key cannot be saved.
 *  - Nothing asks for a long written answer or for players to judge each
 *    other. "Truth or Dare", "Story or Dare" and essay rows are flagged, and
 *    the host turns each into a volunteer scene or a supported question.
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

/** What an imported card can become. */
export const CARD_DRAW_IMPORT_FORMATS = [
  "multiple_choice",
  "write_in",
  "ordering",
  "prediction",
  "volunteer_scene",
] as const;
export type CardDrawImportFormat = (typeof CARD_DRAW_IMPORT_FORMATS)[number];

/**
 * Formats the import understands but Card Draw cannot play yet, so a deck
 * holding one cannot be saved. Empty once every format can be played.
 */
export const CARD_DRAW_IMPORT_UNAVAILABLE_FORMATS: readonly CardDrawImportFormat[] = ["volunteer_scene"];

export function isCardDrawImportFormat(value: unknown): value is CardDrawImportFormat {
  return typeof value === "string" && (CARD_DRAW_IMPORT_FORMATS as readonly string[]).includes(value);
}

export function isCardDrawImportFormatAvailable(format: CardDrawImportFormat): boolean {
  return !CARD_DRAW_IMPORT_UNAVAILABLE_FORMATS.includes(format);
}

/** The formats a host can choose from today, in the order they are offered. */
export function cardDrawImportFormatChoices(): CardDrawImportFormat[] {
  return CARD_DRAW_IMPORT_FORMATS.filter(isCardDrawImportFormatAvailable);
}

// ── Templates ────────────────────────────────────────────────────────────────

/** The numbering a deck must have: every number from first to last, once. */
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
  minOrderingItems: 3,
  maxAliases: 8,
} as const;

// ── A card, as it is sent to be saved ────────────────────────────────────────

/**
 * One card the host has confirmed. Every key in it was given by the host:
 * `correctChoice` is the position of the right choice, `acceptedAnswer` and
 * `aliases` are the accepted texts, and `orderConfirmed` says the choices
 * are listed in the correct order.
 */
export type CardDrawImportCard = {
  cardNumber: number;
  format: CardDrawImportFormat;
  /** The question players see. Not used by a volunteer scene. */
  prompt: string;
  /** The choices of a multiple-choice or prediction card, or the items of an ordering card. */
  choices: string[];
  correctChoice: number | null;
  acceptedAnswer: string;
  aliases: string[];
  orderConfirmed: boolean;
  /** What the volunteer is asked to do. Only used by a volunteer scene. */
  scene: string;
};

// ── A row, as it is shown and edited in the preview ──────────────────────────

/** What the row was on the printed card. */
export type CardDrawImportSourceKind = "truth_or_dare" | "story_or_dare" | "essay" | "standard";

export type CardDrawImportRow = {
  /** Stays the same while the row is edited. */
  id: string;
  /** Which record of the file this was, counting from 1. */
  sourceRow: number;
  /** Null once the host has cleared the number. */
  cardNumber: number | null;
  title: string;
  challenge: string;
  sourceKind: CardDrawImportSourceKind;
  /** The catch or alternate dare printed on the card, as it was in the file. */
  alternate: string;
  /** Null until a format is chosen. */
  format: CardDrawImportFormat | null;
  prompt: string;
  choices: string[];
  correctChoice: number | null;
  acceptedAnswer: string;
  /** As typed: accepted spellings separated by commas. */
  aliasesText: string;
  orderConfirmed: boolean;
  scene: string;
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
  title: number;
  challenge: number;
  prompt: number;
  alternate?: number;
  choices: number[];
};

const HEADER_NAMES = {
  mission: ["mission", "mission #", "mission no", "mission number"],
  title: ["card title", "title"],
  challenge: ["challenge", "challenge type"],
  prompt: ["prompt"],
};

/** The columns of a header row, or null when the row is not the header. */
function readHeader(record: string[]): Columns | null {
  const labels = record.map(label);
  const find = (names: string[]) => labels.findIndex((text) => names.includes(text));
  const mission = find(HEADER_NAMES.mission);
  const title = find(HEADER_NAMES.title);
  const challenge = find(HEADER_NAMES.challenge);
  const prompt = find(HEADER_NAMES.prompt);
  if (mission < 0 || title < 0 || challenge < 0 || prompt < 0) return null;

  const alternate = labels.findIndex((text) => text.includes("alternate dare") || text.startsWith("catch"));
  const choices = ["a", "b", "c", "d", "e", "f"]
    .map((letter) => labels.findIndex((text) => text === `choice ${letter}` || text === `option ${letter}`))
    .filter((column) => column >= 0);
  return { mission, title, challenge, prompt, ...(alternate >= 0 ? { alternate } : {}), choices };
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

/** What the printed challenge is, from its label. */
export function cardDrawImportSourceKind(challenge: string): CardDrawImportSourceKind {
  const text = label(challenge);
  if (/\btruth\s*(or|\/|&|and)\s*dare\b/.test(text)) return "truth_or_dare";
  if (/\bstory\s*(or|\/|&|and)\s*dare\b/.test(text)) return "story_or_dare";
  if (/\bessay\b/.test(text)) return "essay";
  return "standard";
}

/**
 * The format a row starts with. This only saves the host a tap: every format
 * still needs its key from the host, and the host can change it. A flagged
 * row starts with none, so the host has to decide what it becomes.
 */
function startingFormat(kind: CardDrawImportSourceKind, challenge: string, choices: string[]): CardDrawImportFormat | null {
  if (kind !== "standard") return null;
  const text = label(challenge);
  if (/\bpredict/.test(text)) return "prediction";
  if (/\b(order|rank|sequence|sort)/.test(text) && choices.length >= CARD_DRAW_IMPORT_LIMITS.minOrderingItems) return "ordering";
  return choices.length >= CARD_DRAW_IMPORT_LIMITS.minChoices ? "multiple_choice" : "write_in";
}

/**
 * Read an export into rows for the preview.
 *
 * The header is the first row holding Mission, Card title, Challenge and
 * Prompt, wherever its columns are; everything above it (a title, notes) is
 * left out. Below it, a row is a card when its Mission cell holds a card
 * number. Blank rows, dividers, lap rules and footers hold none and are left
 * out. Printed points and any other column are not read at all.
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

    const challenge = cell(record, columns.challenge);
    const sourceKind = cardDrawImportSourceKind(challenge);
    const choices = columns.choices.map((column) => cell(record, column)).filter((choice) => choice !== "");
    const alternate = cell(record, columns.alternate);
    rows.push({
      id: `row-${index + 1}`,
      sourceRow: index + 1,
      cardNumber,
      title: cell(record, columns.title),
      challenge,
      sourceKind,
      alternate,
      format: startingFormat(sourceKind, challenge, choices),
      prompt: cell(record, columns.prompt),
      choices,
      correctChoice: null,
      acceptedAnswer: "",
      aliasesText: "",
      orderConfirmed: false,
      scene: alternate,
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
  /** A flagged row whose host has not yet said what it becomes. */
  | "needs_conversion"
  | "format_missing"
  | "format_unavailable"
  | "prompt_missing"
  | "text_too_long"
  | "choices_too_few"
  | "choices_too_many"
  | "choices_blank"
  | "choices_duplicate"
  | "correct_choice_missing"
  | "accepted_answer_missing"
  | "aliases_too_many"
  | "items_too_few"
  | "items_separator"
  | "order_unconfirmed"
  | "scene_missing";

/** The parts of a row or a card that are checked. */
export type CardDrawImportCheckable = {
  cardNumber: number | null;
  format: CardDrawImportFormat | null;
  sourceKind?: CardDrawImportSourceKind;
  prompt: string;
  choices: string[];
  correctChoice: number | null;
  acceptedAnswer: string;
  aliases: string[];
  orderConfirmed: boolean;
  scene: string;
};

export type CardDrawImportCheck = {
  /** One list per card, in the order the cards were given. Empty when the card is fine. */
  problems: CardDrawImportProblem[][];
  /** Numbers the template needs that no card has. */
  missingNumbers: number[];
  /** Numbers more than one card has. */
  duplicateNumbers: number[];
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

function checkOne(card: CardDrawImportCheckable): CardDrawImportProblem[] {
  const problems: CardDrawImportProblem[] = [];
  const limits = CARD_DRAW_IMPORT_LIMITS;
  const tooLong = (value: string, max: number) => value.trim().length > max;

  if (card.format === null) {
    problems.push(card.sourceKind && card.sourceKind !== "standard" ? "needs_conversion" : "format_missing");
    return problems;
  }
  if (!isCardDrawImportFormatAvailable(card.format)) problems.push("format_unavailable");

  if (card.format === "volunteer_scene") {
    if (card.scene.trim() === "") problems.push("scene_missing");
    if (tooLong(card.scene, limits.maxPromptLength)) problems.push("text_too_long");
    return problems;
  }

  if (card.prompt.trim() === "") problems.push("prompt_missing");
  let long = tooLong(card.prompt, limits.maxPromptLength);

  if (card.format === "write_in") {
    if (card.acceptedAnswer.trim() === "") problems.push("accepted_answer_missing");
    if (card.aliases.length > limits.maxAliases) problems.push("aliases_too_many");
    long ||= tooLong(card.acceptedAnswer, limits.maxTextLength)
      || card.aliases.some((alias) => tooLong(alias, limits.maxTextLength));
  } else {
    const choices = card.choices.map((choice) => choice.trim());
    const ordering = card.format === "ordering";
    const fewest = ordering ? limits.minOrderingItems : limits.minChoices;
    if (choices.length < fewest) problems.push(ordering ? "items_too_few" : "choices_too_few");
    if (choices.length > limits.maxChoices) problems.push("choices_too_many");
    if (choices.some((choice) => choice === "")) problems.push("choices_blank");
    const filled = choices.filter((choice) => choice !== "").map((choice) => choice.toLocaleLowerCase());
    if (new Set(filled).size !== filled.length) problems.push("choices_duplicate");
    long ||= choices.some((choice) => tooLong(choice, limits.maxTextLength));

    if (card.format === "multiple_choice") {
      const picked = card.correctChoice;
      const given = picked !== null && Number.isInteger(picked) && picked >= 0 && picked < choices.length && choices[picked] !== "";
      if (!given) problems.push("correct_choice_missing");
    }
    if (ordering) {
      // The stored order is written with "|" between the items.
      if (choices.some((choice) => choice.includes("|"))) problems.push("items_separator");
      if (!card.orderConfirmed) problems.push("order_unconfirmed");
    }
  }

  if (long) problems.push("text_too_long");
  return problems;
}

/**
 * Check a whole deck against its template. The deck is valid only when every
 * card is, and the numbers are exactly the template's: each once, none
 * missing, none outside it.
 */
export function checkCardDrawImport(
  cards: CardDrawImportCheckable[],
  template: CardDrawImportTemplate = CARD_DRAW_BIRTHDAY_TEMPLATE,
): CardDrawImportCheck {
  const counts = new Map<number, number>();
  for (const card of cards) {
    if (card.cardNumber !== null) counts.set(card.cardNumber, (counts.get(card.cardNumber) ?? 0) + 1);
  }

  const problems = cards.map((card) => {
    const found: CardDrawImportProblem[] = [];
    const number = card.cardNumber;
    if (number === null || !Number.isInteger(number)) found.push("number_missing");
    else if (number < template.firstCard || number > template.lastCard) found.push("number_out_of_range");
    else if ((counts.get(number) ?? 0) > 1) found.push("number_duplicate");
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
    valid: cards.length > 0 && missingNumbers.length === 0 && problems.every((found) => found.length === 0),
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
  minItems: number;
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
    minItems: CARD_DRAW_IMPORT_LIMITS.minOrderingItems,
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
    sourceKind: row.sourceKind,
    prompt: row.prompt,
    choices: row.choices,
    correctChoice: row.correctChoice,
    acceptedAnswer: row.acceptedAnswer,
    aliases: parseCardDrawImportAliases(row.aliasesText),
    orderConfirmed: row.orderConfirmed,
    scene: row.scene,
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
 * format uses. Null unless every row is valid: an unfinished deck is never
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
      const scene = format === "volunteer_scene";
      const listed = format === "multiple_choice" || format === "prediction" || format === "ordering";
      return {
        cardNumber: row.cardNumber as number,
        format,
        prompt: scene ? "" : row.prompt.trim(),
        choices: listed ? row.choices.map((choice) => choice.trim()) : [],
        correctChoice: format === "multiple_choice" ? row.correctChoice : null,
        acceptedAnswer: format === "write_in" ? row.acceptedAnswer.trim() : "",
        aliases: format === "write_in" ? parseCardDrawImportAliases(row.aliasesText) : [],
        orderConfirmed: format === "ordering" ? row.orderConfirmed : false,
        scene: scene ? row.scene.trim() : "",
      };
    })
    .sort((a, b) => a.cardNumber - b.cardNumber);
}

// ── Editing a row ────────────────────────────────────────────────────────────

/**
 * A row with some of its fields changed. Changing the choices of an ordering
 * card takes back the confirmation of their order, and changing the format
 * clears the key given for the old one, so no key outlives what it was for.
 */
export function editCardDrawImportRow(row: CardDrawImportRow, change: Partial<CardDrawImportRow>): CardDrawImportRow {
  const next = { ...row, ...change };
  if (change.format !== undefined && change.format !== row.format) {
    next.correctChoice = null;
    next.orderConfirmed = false;
  }
  if (change.choices !== undefined && change.orderConfirmed === undefined) {
    const same = change.choices.length === row.choices.length
      && change.choices.every((choice, index) => choice === row.choices[index]);
    if (!same) next.orderConfirmed = false;
  }
  if (next.correctChoice !== null && next.correctChoice >= next.choices.length) next.correctChoice = null;
  return next;
}

/** The row's choices with one taken out, keeping the correct choice on the same text. */
export function removeCardDrawImportChoice(row: CardDrawImportRow, index: number): CardDrawImportRow {
  const choices = row.choices.filter((_, position) => position !== index);
  const picked = row.correctChoice;
  const correctChoice = picked === null || picked === index ? null : picked > index ? picked - 1 : picked;
  return editCardDrawImportRow({ ...row, correctChoice }, { choices });
}

/** The row's choices with one moved up (-1) or down (+1). */
export function moveCardDrawImportChoice(row: CardDrawImportRow, index: number, by: -1 | 1): CardDrawImportRow {
  const target = index + by;
  if (target < 0 || target >= row.choices.length) return row;
  const choices = [...row.choices];
  [choices[index], choices[target]] = [choices[target], choices[index]];
  const picked = row.correctChoice;
  const correctChoice = picked === index ? target : picked === target ? index : picked;
  return editCardDrawImportRow({ ...row, correctChoice }, { choices });
}

// ── What is saved ────────────────────────────────────────────────────────────

/** A confirmed card as the question it is stored as. */
export type CardDrawImportQuestion = {
  cardNumber: number;
  questionType: CardDrawImportFormat;
  questionText: string;
  correctAnswer: string;
  options: Record<string, unknown> | null;
};

/**
 * Turn a checked card into its stored question. Call only for a card that
 * passed checkCardDrawImport: the key is copied from what the host gave and
 * never filled in.
 */
export function cardDrawImportQuestion(card: CardDrawImportCard): CardDrawImportQuestion {
  const choices = card.choices.map((choice) => choice.trim());
  const base = { cardNumber: card.cardNumber, questionType: card.format, questionText: card.prompt.trim() };
  switch (card.format) {
    case "multiple_choice":
      return { ...base, correctAnswer: choices[card.correctChoice as number], options: { choices } };
    case "prediction":
      return { ...base, correctAnswer: "", options: { choices } };
    case "ordering":
      return { ...base, correctAnswer: choices.join("|"), options: { items: choices } };
    case "write_in": {
      const alternateAnswers = card.aliases.map((alias) => alias.trim()).filter((alias) => alias !== "");
      return {
        ...base,
        correctAnswer: card.acceptedAnswer.trim(),
        options: alternateAnswers.length > 0 ? { alternateAnswers } : null,
      };
    }
    case "volunteer_scene":
      return { ...base, questionText: card.scene.trim(), correctAnswer: "", options: null };
  }
}
