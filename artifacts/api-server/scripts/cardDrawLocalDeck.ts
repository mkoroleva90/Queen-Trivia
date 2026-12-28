/**
 * A six-card Card Draw deck for local testing, with every kind of card:
 * trivia as multiple choice (02 and 15) and as a short fill-in with an
 * accepted alias (07), one predict card (04), one dare (09) and one story
 * (12). A seventh card, 18, is kept apart as the deck's grand finale.
 *
 * Everything here is fictional. This file is used only by the local seed
 * script and the tests. It is not imported by the server or either app, so
 * it is never part of a build.
 */

export type LocalCard = {
  /** The number printed on the physical card. */
  cardNumber: number;
  questionType: "multiple_choice" | "write_in" | "prediction" | "dare" | "story";
  questionText: string;
  /** Empty for a predict, dare or story card: they have no answer key. */
  correctAnswer: string;
  options: Record<string, unknown> | null;
};

/** A trivia card: it always has options and an answer key. */
export type LocalTriviaCard = LocalCard & { options: Record<string, unknown> };

export const LOCAL_DECK_TOPIC = "Card Draw test deck (fictional)";

/** The three trivia cards on their own: 02, 07 and 15. */
export const LOCAL_TRIVIA_CARDS: LocalTriviaCard[] = [
  {
    cardNumber: 2,
    questionType: "multiple_choice",
    questionText: "Which fictional town has the tallest lighthouse?",
    correctAnswer: "Quillhaven",
    options: { choices: ["Mossford", "Quillhaven", "Brindlewick", "Tarn Hollow"] },
  },
  {
    cardNumber: 7,
    questionType: "write_in",
    questionText: "Who is the fictional baker of Brindlewick?",
    correctAnswer: "Odessa Plumtree",
    options: { alternateAnswers: ["Dessie Plumtree"] },
  },
  {
    cardNumber: 15,
    questionType: "multiple_choice",
    questionText: "Which of these fictional festivals comes first in the year?",
    correctAnswer: "Frostlight Fair",
    options: { choices: ["Thaw Parade", "Harvest Hum", "Frostlight Fair", "Lantern Regatta"] },
  },
];

/** The whole deck, lowest number first. */
export const LOCAL_DECK: LocalCard[] = [
  ...LOCAL_TRIVIA_CARDS,
  {
    cardNumber: 4,
    questionType: "prediction",
    questionText: "Which fictional picnic spot would the featured player pick?",
    correctAnswer: "",
    options: { choices: ["Amber Cove", "Birch Hollow", "Cedar Ridge"] },
  },
  {
    cardNumber: 9,
    questionType: "dare",
    questionText: "Hop on one foot while naming three fictional towns.",
    correctAnswer: "",
    options: null,
  },
  {
    cardNumber: 12,
    questionType: "story",
    questionText: "Tell the story of your most disastrous fictional picnic.",
    correctAnswer: "",
    options: null,
  },
].sort((a, b) => a.cardNumber - b.cardNumber) as LocalCard[];

/**
 * The deck's grand finale: kept for the end, answered aloud by everyone and
 * never scored. It is not one of the six cards that are drawn.
 */
export const LOCAL_FINALE_CARD: LocalCard = {
  cardNumber: 18,
  questionType: "story",
  questionText: "Tell the table your favourite memory of a fictional seaside holiday.",
  correctAnswer: "",
  options: null,
};
