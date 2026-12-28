/**
 * @workspace/card-draw-setup
 *
 * The parts of Card Draw setup that the web and mobile apps must do the same
 * way: the join link and its QR code, how a card number is written, and
 * checking the card numbers a host has typed before they are saved.
 *
 * Nothing here talks to a server. In particular the QR code is worked out on
 * the device, so a room code is never sent to anyone to be drawn.
 *
 * The server checks a deck again when it is saved; its limits arrive with the
 * deck and are passed in here, so there is one set of numbers.
 */

import qrcode from "qrcode-generator";

// ── Card numbers as printed ──────────────────────────────────────────────────

/** A card number as it is printed on the card: at least two digits ("02"). */
export function formatCardNumber(cardNumber: number): string {
  return String(cardNumber).padStart(2, "0");
}

// ── The join link ────────────────────────────────────────────────────────────

/**
 * The link a phone opens to join: the app's own public address, the join
 * page, and the room code, encoded. `origin` may end with a slash or carry a
 * base path.
 */
export function buildJoinUrl(origin: string, code: string): string {
  return `${origin.replace(/\/+$/, "")}/join?code=${encodeURIComponent(code.trim())}`;
}

/** The address players type to reach the app, without "https://". */
export function joinSiteLabel(origin: string): string {
  return origin.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/\/+$/, "");
}

// ── The QR code ──────────────────────────────────────────────────────────────

/** Blank modules around the code, which a scanner needs to find it. */
export const JOIN_QR_QUIET_ZONE = 4;

export type JoinQr = {
  /** Modules along one side, quiet zone included. Use it as the viewBox size. */
  size: number;
  /** An SVG path of the dark modules, in module units. Fill it dark on a light square. */
  path: string;
};

/**
 * Work out the QR code for a link, here on the device. Dark modules are
 * drawn as one path of horizontal runs, which both apps can render as SVG.
 */
export function joinQr(url: string): JoinQr {
  const code = qrcode(0, "M");
  code.addData(url);
  code.make();
  const count = code.getModuleCount();

  let path = "";
  for (let row = 0; row < count; row += 1) {
    let column = 0;
    while (column < count) {
      if (!code.isDark(row, column)) {
        column += 1;
        continue;
      }
      const start = column;
      while (column < count && code.isDark(row, column)) column += 1;
      path += `M${start + JOIN_QR_QUIET_ZONE} ${row + JOIN_QR_QUIET_ZONE}h${column - start}v1h-${column - start}z`;
    }
  }
  return { size: count + JOIN_QR_QUIET_ZONE * 2, path };
}

// ── Card numbers as the host types them ──────────────────────────────────────

export type DeckCard = { cardNumber: number; questionId: number };

export type DeckLimits = { maxCards: number; maxCardNumber: number };

/** What the host has typed for each question, by question id. Blank means no card. */
export type CardNumberDraft = Record<number, string>;

export type CardNumberError =
  | { kind: "range" }
  | { kind: "duplicate"; cardNumber: number };

export type DeckDraftCheck = {
  /** The cards to save. Complete only when `ok` is true. */
  cards: DeckCard[];
  /** What is wrong with a question's number, by question id. */
  errors: Record<number, CardNumberError>;
  /** More questions have numbers than a game can hold. */
  tooMany: boolean;
  ok: boolean;
};

/** The draft that shows a saved deck. */
export function draftFromCards(cards: DeckCard[]): CardNumberDraft {
  const draft: CardNumberDraft = {};
  for (const card of cards) draft[card.questionId] = formatCardNumber(card.cardNumber);
  return draft;
}

function parseCardNumber(text: string, limits: DeckLimits): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= 1 && value <= limits.maxCardNumber ? value : null;
}

/**
 * Check what the host has typed: every number a whole number in range and on
 * one question only, and no more cards than a game can hold. `questionIds`
 * are the questions that can be cards, in the editor's order; anything typed
 * for another question is ignored.
 */
export function checkDeckDraft(
  draft: CardNumberDraft,
  questionIds: number[],
  limits: DeckLimits,
): DeckDraftCheck {
  const cards: DeckCard[] = [];
  const errors: Record<number, CardNumberError> = {};

  for (const questionId of questionIds) {
    const text = draft[questionId] ?? "";
    if (text.trim() === "") continue;
    const cardNumber = parseCardNumber(text, limits);
    if (cardNumber === null) errors[questionId] = { kind: "range" };
    else cards.push({ cardNumber, questionId });
  }

  const uses = new Map<number, number>();
  for (const card of cards) uses.set(card.cardNumber, (uses.get(card.cardNumber) ?? 0) + 1);
  for (const card of cards) {
    if ((uses.get(card.cardNumber) ?? 0) > 1) {
      errors[card.questionId] = { kind: "duplicate", cardNumber: card.cardNumber };
    }
  }

  const tooMany = cards.length > limits.maxCards;
  return { cards, errors, tooMany, ok: Object.keys(errors).length === 0 && !tooMany };
}

/**
 * Give every question that has no number the lowest number not yet used,
 * going down the list. Numbers already typed are left alone, and no more
 * questions are numbered than a game can hold.
 */
export function numberInOrder(
  draft: CardNumberDraft,
  questionIds: number[],
  limits: DeckLimits,
): CardNumberDraft {
  const next: CardNumberDraft = { ...draft };
  const used = new Set<number>();
  let numbered = 0;
  for (const questionId of questionIds) {
    const text = next[questionId] ?? "";
    if (text.trim() === "") continue;
    numbered += 1;
    const cardNumber = parseCardNumber(text, limits);
    if (cardNumber !== null) used.add(cardNumber);
  }

  let candidate = 1;
  for (const questionId of questionIds) {
    if ((next[questionId] ?? "").trim() !== "") continue;
    if (numbered >= limits.maxCards) break;
    while (used.has(candidate)) candidate += 1;
    if (candidate > limits.maxCardNumber) break;
    next[questionId] = formatCardNumber(candidate);
    used.add(candidate);
    numbered += 1;
  }
  return next;
}

/** Whether the cards to save differ from the cards that are saved. */
export function isDeckChanged(cards: DeckCard[], saved: DeckCard[]): boolean {
  if (cards.length !== saved.length) return true;
  const key = (card: DeckCard) => `${card.cardNumber}:${card.questionId}`;
  const have = new Set(saved.map(key));
  return cards.some((card) => !have.has(key(card)));
}

// ── Question types ───────────────────────────────────────────────────────────

/**
 * The question types a Card Draw card can be, as they are stored: trivia is
 * multiple choice or a write-in, and then predict, dare and story.
 */
export const CARD_DRAW_CARD_TYPES: readonly string[] = ["multiple_choice", "write_in", "prediction", "dare", "story"];

/** The types only a Card Draw game can play. */
export const CARD_DRAW_ONLY_TYPES: readonly string[] = ["prediction", "dare", "story"];

/** Whether a type is a dare or a story: performed at the table and awarded by the host, with no answer. */
export function isCardDrawPerformanceType(type: string): type is "dare" | "story" {
  return type === "dare" || type === "story";
}

/**
 * The types a question editor offers, in the order given. A Card Draw game
 * offers only the types a card can be; any other game offers everything
 * except the Card Draw-only types. The type a question already has is always
 * kept on show.
 */
export function questionTypesOffered<T extends string>(all: readonly T[], cardDraw: boolean, current: T): T[] {
  return all.filter((type) => type === current
    || (cardDraw ? CARD_DRAW_CARD_TYPES.includes(type) : !CARD_DRAW_ONLY_TYPES.includes(type)));
}

// ── Points ───────────────────────────────────────────────────────────────────

/** What a trivia or predict card scores in a Card Draw game. */
export const CARD_DRAW_CARD_POINTS = 1;

/** The most a dare or story card can earn in a Card Draw game: the host gives from 0 to this. */
export const CARD_DRAW_PERFORMANCE_CARD_POINTS = 5;

/**
 * The points to show for a question. A Card Draw game scores every card its
 * own way (one point, or up to five for a dare or a story), whatever points
 * the question was written with. Any other game shows the question's own.
 */
export function questionPointsShown(
  playMode: string | null | undefined,
  question: { questionType: string; points: number },
): number {
  if (playMode !== "card_draw") return question.points;
  return isCardDrawPerformanceType(question.questionType) ? CARD_DRAW_PERFORMANCE_CARD_POINTS : CARD_DRAW_CARD_POINTS;
}
