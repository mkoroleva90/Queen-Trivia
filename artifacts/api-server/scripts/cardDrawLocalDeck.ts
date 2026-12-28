/**
 * A three-card Card Draw deck for local testing: one multiple choice, one
 * short fill-in with an accepted alias, one ordering.
 *
 * Everything here is fictional. This file is used only by the local seed
 * script and the tests. It is not imported by the server or either app, so
 * it is never part of a build.
 */

export type LocalCard = {
  /** The number printed on the physical card. */
  cardNumber: number;
  questionType: "multiple_choice" | "write_in" | "ordering";
  questionText: string;
  correctAnswer: string;
  options: Record<string, unknown>;
};

export const LOCAL_DECK_TOPIC = "Card Draw test deck (fictional)";

const FESTIVALS_IN_ORDER = ["Frostlight Fair", "Thaw Parade", "Lantern Regatta", "Harvest Hum"];

export const LOCAL_DECK: LocalCard[] = [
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
    questionType: "ordering",
    questionText: "Put these fictional festivals in calendar order, earliest first.",
    correctAnswer: FESTIVALS_IN_ORDER.join("|"),
    options: { items: FESTIVALS_IN_ORDER },
  },
];
