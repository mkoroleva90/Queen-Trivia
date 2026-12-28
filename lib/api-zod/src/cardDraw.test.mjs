/**
 * Runtime checks for the Card Draw API shapes. No database or server needed:
 *   node --experimental-strip-types --test src/cardDraw.test.mjs
 * All names and content are fictional.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CARD_DRAW_REJOIN_CODE_LENGTH,
  CardDrawAwardBody,
  CardDrawDeckBody,
  CardDrawFeaturedPlayerBody,
  CardDrawFinishBody,
  CardDrawFinishResultSchema,
  CardDrawHostViewSchema,
  CardDrawImportBody,
  CardDrawLobbySchema,
  CardDrawLockBody,
  CardDrawOpenRoundBody,
  CardDrawPlayerViewSchema,
  CardDrawQuestionSchema,
  CardDrawRejoinCodeParams,
  CardDrawRejoinCodeSchema,
  CardDrawRoundParams,
  CardDrawSubmissionAckSchema,
  CardDrawSubmitBody,
} from './cardDraw.ts';
import { PlayerLoginBody } from './playerAuth.ts';

/** Every key at any depth of a parsed payload. */
function allKeys(value, found = new Set()) {
  if (Array.isArray(value)) {
    for (const item of value) allKeys(item, found);
  } else if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) {
      found.add(key);
      allKeys(inner, found);
    }
  }
  return found;
}

const SECRET_KEYS = ['correctAnswer', 'isCorrect', 'points', 'pointsEarned', 'totalScore', 'totalPoints', 'results', 'standings'];

const question = {
  questionText: 'Name the fictional capital.',
  questionType: 'write_in',
  options: null,
  imageUrl: null,
};

test('the submission acknowledgment drops points, correctness and the correct answer', () => {
  const ack = CardDrawSubmissionAckSchema.parse({
    gameId: 1,
    roundId: 10,
    cardNumber: 7,
    submittedAnswer: 'Mossford',
    predictedAnswer: null,
    submittedAt: '2026-01-01T00:00:00.000Z',
    // A careless server object: none of this may survive.
    isCorrect: false,
    pointsEarned: 0,
    points: 0,
    totalScore: 3,
    correctAnswer: 'Quillhaven',
  });
  assert.deepEqual(Object.keys(ack).sort(), ['cardNumber', 'gameId', 'predictedAnswer', 'roundId', 'submittedAnswer', 'submittedAt']);
});

test("the player view drops answers, ids and other players' responses at every level", () => {
  const view = CardDrawPlayerViewSchema.parse({
    finale: null,
    gameId: 1,
    revision: 4,
    phase: 'revealed',
    standings: [{ userId: 2, userName: 'Wren Fictional', totalPoints: 1, rank: 1 }],
    round: {
      roundId: 10,
      roundNumber: 1,
      cardNumber: 7,
      cardKind: 'question',
      question: { ...question, correctAnswer: 'Quillhaven', points: 1 },
      submittedAnswer: 'Mossford',
      predictedAnswer: null,
      prediction: null,
      performance: null,
      correctAnswer: 'Quillhaven',
      isCorrect: false,
      points: 0,
      results: [{ userId: 2, userName: 'Wren Fictional', submittedAnswer: 'Quillhaven', isCorrect: true, points: 1 }],
      // The player's own award and total, with extras that must not survive.
      result: { points: 0, totalScore: 3, isCorrect: false, correctAnswer: 'Quillhaven', rank: 2 },
      // The standings, with extras that must not survive: no id, and nothing anyone answered.
      standings: [
        { rank: 1, name: 'Wren Fictional', points: 1, isYou: false, userId: 2, userName: 'Wren Fictional', totalPoints: 1, submittedAnswer: 'Quillhaven', isCorrect: true },
        { rank: 2, name: 'Pip Fictional', points: 0, isYou: true, userId: 3, submittedAnswer: 'Mossford', isCorrect: false },
      ],
    },
  });
  // Only the player's own result may carry points, and nothing but points and a total.
  assert.deepEqual(view.round.result, { points: 0, totalScore: 3 });
  // A line of the standings is a rank, a name, a total and whether it is this phone's own.
  assert.deepEqual(view.round.standings, [
    { rank: 1, name: 'Wren Fictional', points: 1, isYou: false },
    { rank: 2, name: 'Pip Fictional', points: 0, isYou: true },
  ]);
  const { result: _result, standings: _standings, ...restOfRound } = view.round;
  const keys = allKeys({ ...view, round: restOfRound });
  for (const secret of SECRET_KEYS) {
    assert.equal(keys.has(secret), false, `player view must not carry ${secret}`);
  }
  assert.equal(view.round.submittedAnswer, 'Mossford');
});

test('the player view carries no result until one is given, and must say so', () => {
  const round = {
    roundId: 10, roundNumber: 1, cardNumber: 7, cardKind: 'question', question,
    submittedAnswer: null, predictedAnswer: null, prediction: null, performance: null,
  };
  const view = CardDrawPlayerViewSchema.parse({ gameId: 1, revision: 2, phase: 'open', finale: null, round: { ...round, result: null, standings: null } });
  assert.equal(view.round.result, null);
  assert.equal(view.round.standings, null);
  // A view that leaves either field out is refused rather than guessed at.
  assert.equal(CardDrawPlayerViewSchema.safeParse({ gameId: 1, revision: 2, phase: 'open', finale: null, round }).success, false);
  assert.equal(CardDrawPlayerViewSchema.safeParse({ gameId: 1, revision: 2, phase: 'open', finale: null, round: { ...round, result: null } }).success, false);
  assert.equal(CardDrawPlayerViewSchema.safeParse({ gameId: 1, revision: 2, phase: 'open', finale: null, round: { ...round, standings: null } }).success, false);
});

test('the player view has no round while waiting for a draw', () => {
  const view = CardDrawPlayerViewSchema.parse({ gameId: 1, revision: 0, phase: 'waiting_for_draw', finale: null, round: null });
  assert.equal(view.round, null);
});

test('question options with grading data are refused', () => {
  for (const options of [{ alternateAnswers: ['Quill Haven'] }, { rubric: 'Accept Quillhaven only.' }]) {
    assert.equal(CardDrawQuestionSchema.safeParse({ ...question, options }).success, false);
  }
  assert.equal(
    CardDrawQuestionSchema.safeParse({
      ...question,
      questionType: 'multiple_choice',
      options: { choices: ['Quillhaven', 'Mossford'] },
    }).success,
    true,
  );
});

test('question types outside the Card Draw set and unknown phases are refused', () => {
  assert.equal(CardDrawQuestionSchema.safeParse({ ...question, questionType: 'short_response' }).success, false);
  assert.equal(
    CardDrawPlayerViewSchema.safeParse({ gameId: 1, revision: 0, phase: 'active', finale: null, round: null }).success,
    false,
  );
});

test('the host view carries the reveal board only when the server puts it there', () => {
  const round = {
    roundId: 10,
    roundNumber: 1,
    cardNumber: 7,
    cardKind: 'question',
    question,
    openedAt: '2026-01-01T00:00:00.000Z',
    lockedAt: null,
    revealedAt: null,
    submissions: [{ userId: 2, userName: 'Wren Fictional', submittedAt: '2026-01-01T00:00:05.000Z', submittedAnswer: 'Quillhaven' }],
    prediction: null,
    performance: null,
  };
  const base = {
    gameId: 1,
    revision: 2,
    deckFrozenAt: '2026-01-01T00:00:00.000Z',
    cards: [{ cardNumber: 2, cardKind: 'question', played: false }, { cardNumber: 7, cardKind: 'question', played: true }],
    standings: [],
    finale: null,
  };

  const open = CardDrawHostViewSchema.parse({
    ...base,
    phase: 'open',
    round: { ...round, results: null },
  });
  assert.equal(open.round.results, null);
  // The list of who has submitted never carries what they submitted.
  assert.deepEqual(Object.keys(open.round.submissions[0]).sort(), ['submittedAt', 'userId', 'userName']);

  const revealed = CardDrawHostViewSchema.parse({
    ...base,
    phase: 'revealed',
    standings: [{ userId: 2, userName: 'Wren Fictional', totalPoints: 1, rank: 1 }],
    round: {
      ...round,
      lockedAt: '2026-01-01T00:01:00.000Z',
      revealedAt: '2026-01-01T00:01:05.000Z',
      correctAnswer: 'Quillhaven',
      results: [
        { userId: 2, userName: 'Wren Fictional', submittedAnswer: 'Quillhaven', predictedAnswer: null, isCorrect: true, points: 1 },
        { userId: 3, userName: 'Pip Fictional', submittedAnswer: null, predictedAnswer: null, isCorrect: null, points: 0 },
      ],
    },
  });
  assert.equal(revealed.round.results.length, 2);
  assert.equal(revealed.standings[0].rank, 1);
  // The official answer is for final results only: the host round has no
  // place for it, so one sent by mistake is dropped even after the reveal.
  assert.equal('correctAnswer' in revealed.round, false);
});

test('finishing takes an optional confirmation and reports cards played and left', () => {
  assert.deepEqual(CardDrawFinishBody.parse({}), {});
  assert.deepEqual(CardDrawFinishBody.parse({ confirmEarlyFinish: true }), { confirmEarlyFinish: true });
  assert.equal(CardDrawFinishBody.safeParse({ confirmEarlyFinish: 'yes' }).success, false);

  const result = { gameId: 1, status: 'completed', playedCards: 3, unplayedCards: 15 };
  assert.deepEqual(CardDrawFinishResultSchema.parse(result), result);
  assert.equal(CardDrawFinishResultSchema.safeParse({ ...result, status: 'active' }).success, false);
});

test('a submission is an answer or a pass, never both and never neither', () => {
  assert.deepEqual(CardDrawSubmitBody.parse({ answer: 'Quillhaven' }), { answer: 'Quillhaven' });
  assert.deepEqual(CardDrawSubmitBody.parse({ pass: true }), { pass: true });
  for (const body of [
    {},
    { pass: false },
    { answer: 'Quillhaven', pass: true },
    { answer: 7 },
    { answer: 'x'.repeat(2001) },
    { answer: 'Quillhaven', isCorrect: true },
  ]) {
    assert.equal(CardDrawSubmitBody.safeParse(body).success, false, JSON.stringify(body));
  }
});

test('the featured player sends two choices together; nothing else may ride along', () => {
  const both = { answer: 'Cedar Ridge', predictedAnswer: 'Birch Hollow' };
  assert.deepEqual(CardDrawSubmitBody.parse(both), both);
  for (const body of [
    { predictedAnswer: 'Birch Hollow' },
    { pass: true, predictedAnswer: 'Birch Hollow' },
    { answer: 'Cedar Ridge', predictedAnswer: 7 },
    { answer: 'Cedar Ridge', predictedAnswer: null },
    { answer: 'Cedar Ridge', predictedAnswer: 'x'.repeat(2001) },
    { answer: 'Cedar Ridge', predictedAnswer: 'Birch Hollow', featured: true },
  ]) {
    assert.equal(CardDrawSubmitBody.safeParse(body).success, false, JSON.stringify(body));
  }
});

test('a prediction card tells a phone its part and nothing about anyone else', () => {
  const view = CardDrawPlayerViewSchema.parse({
    finale: null,
    gameId: 1,
    revision: 4,
    phase: 'locked',
    round: {
      roundId: 10,
      roundNumber: 1,
      cardNumber: 12,
      cardKind: 'question',
      question: { ...question, questionType: 'prediction' },
      submittedAnswer: 'Cedar Ridge',
      predictedAnswer: null,
      // A careless server object: the featured player's picks and the counts must not survive.
      prediction: {
        role: 'guesser',
        featuredName: 'Marigold Fictional',
        featuredUserId: 2,
        featuredAnswer: 'Cedar Ridge',
        featuredPrediction: 'Birch Hollow',
        tally: [{ choice: 'Cedar Ridge', count: 2 }],
        topChoices: ['Cedar Ridge'],
      },
      performance: null,
      result: null,
      standings: null,
    },
  });
  assert.deepEqual(view.round.prediction, { role: 'guesser', featuredName: 'Marigold Fictional' });
  const keys = allKeys(view);
  for (const hidden of ['featuredAnswer', 'featuredPrediction', 'featuredUserId', 'tally', 'topChoices']) {
    assert.equal(keys.has(hidden), false, `player view must not carry ${hidden}`);
  }
  assert.equal(CardDrawPlayerViewSchema.safeParse({
    finale: null,
    ...view,
    round: { ...view.round, prediction: { role: 'host', featuredName: null } },
  }).success, false);
});

test('the host locks with or without the void flag, and picks the featured player by participant id', () => {
  assert.deepEqual(CardDrawLockBody.parse({}), {});
  assert.deepEqual(CardDrawLockBody.parse({ voidWithoutFeaturedAnswer: true }), { voidWithoutFeaturedAnswer: true });
  assert.equal(CardDrawLockBody.safeParse({ voidWithoutFeaturedAnswer: 'yes' }).success, false);

  assert.deepEqual(CardDrawFeaturedPlayerBody.parse({ participantId: 41 }), { participantId: 41 });
  assert.deepEqual(CardDrawFeaturedPlayerBody.parse({ participantId: null }), { participantId: null });
  for (const body of [
    {},
    { participantId: 0 },
    { participantId: 1.5 },
    { participantId: '41' },
    { name: 'Marigold Fictional' },
    { participantId: 41, name: 'Marigold Fictional' },
  ]) {
    assert.equal(CardDrawFeaturedPlayerBody.safeParse(body).success, false, JSON.stringify(body));
  }
});

test('a dare or story card tells a phone who drew it, and the host who to award', () => {
  const round = {
    roundId: 10,
    roundNumber: 1,
    cardNumber: 5,
    cardKind: 'question',
    question: { ...question, questionType: 'dare' },
    submittedAnswer: null,
    predictedAnswer: null,
    prediction: null,
    standings: null,
  };
  const open = CardDrawPlayerViewSchema.parse({
    finale: null,
    gameId: 1,
    revision: 4,
    phase: 'open',
    // A careless server object: who performed is a name only, never an id.
    round: { ...round, performance: { performerName: null, isPerformer: false, points: null, performerUserId: 3 }, result: null },
  });
  assert.deepEqual(open.round.performance, { performerName: null, isPerformer: false, points: null });

  const revealed = CardDrawPlayerViewSchema.parse({
    finale: null,
    gameId: 1,
    revision: 5,
    phase: 'revealed',
    round: { ...round, performance: { performerName: 'Pip Fictional', isPerformer: true, points: 4 }, result: { points: 4, totalScore: 7 } },
  });
  // Every phone is told what the host gave the player who drew the card.
  assert.deepEqual(revealed.round.performance, { performerName: 'Pip Fictional', isPerformer: true, points: 4 });
  // The award is a whole number from 0 to 5, and is never left out.
  for (const points of [6, -1, 2.5, '3', undefined]) {
    assert.equal(CardDrawPlayerViewSchema.safeParse({
      finale: null,
      gameId: 1, revision: 5, phase: 'revealed',
      round: { ...round, performance: { performerName: 'Pip Fictional', isPerformer: true, points }, result: null },
    }).success, false, String(points));
  }
  // A view that leaves the field out is refused rather than guessed at.
  assert.equal(CardDrawPlayerViewSchema.safeParse({ gameId: 1, revision: 4, phase: 'open', finale: null, round: { ...round, result: null } }).success, false);

  for (const questionType of ['dare', 'story']) {
    assert.equal(CardDrawQuestionSchema.safeParse({ ...question, questionType }).success, true, questionType);
  }
  // Ordering is no longer a Card Draw card.
  assert.equal(CardDrawQuestionSchema.safeParse({ ...question, questionType: 'ordering' }).success, false);
});

test('the host awards a dare or story card to one player, with 0 to 5 points', () => {
  for (const points of [0, 1, 2, 3, 4, 5]) {
    assert.deepEqual(CardDrawAwardBody.parse({ userId: 3, points }), { userId: 3, points });
  }
  for (const body of [
    {},
    { userId: 3 },
    { points: 1 },
    { userId: 3, points: 6 },
    { userId: 3, points: 100 },
    { userId: 3, points: -1 },
    { userId: 3, points: 0.5 },
    { userId: 3, points: '1' },
    { userId: 3, points: true },
    { userId: 0, points: 1 },
    { userId: 3.5, points: 1 },
    { userId: '3', points: 1 },
    { userId: 3, points: 1, bonus: 2 },
    { userIds: [3, 4], points: 1 },
  ]) {
    assert.equal(CardDrawAwardBody.safeParse(body).success, false, JSON.stringify(body));
  }
});

test('an import carries a template and whole cards of the four types, and nothing else', () => {
  const card = {
    cardNumber: 7,
    format: 'trivia',
    prompt: 'Who is the fictional baker of Brindlewick?',
    choices: [],
    acceptedAnswer: 'Odessa Plumtree',
    aliases: ['Dessie Plumtree'],
  };
  const body = { templateId: 'birthday_18', cards: [card] };
  assert.deepEqual(CardDrawImportBody.parse(body), body);
  for (const format of ['trivia', 'dare', 'predict', 'story']) {
    assert.equal(CardDrawImportBody.safeParse({ ...body, cards: [{ ...card, format }] }).success, true, format);
  }
  // Every other kind of card is gone.
  for (const format of ['multiple_choice', 'write_in', 'ordering', 'prediction', 'volunteer_scene', 'essay', 'short_response', 'truth_or_dare']) {
    assert.equal(CardDrawImportBody.safeParse({ ...body, cards: [{ ...card, format }] }).success, false, format);
  }
  assert.equal(CardDrawImportBody.safeParse({ ...body, cards: [{ ...card, scene: 'Row an invisible boat.' }] }).success, false);
  assert.equal(CardDrawImportBody.safeParse({ ...body, cards: [{ ...card, alternate: 'Row an invisible boat.' }] }).success, false);

  const { acceptedAnswer, ...withoutAnswer } = card;
  for (const bad of [
    {},
    { cards: [card] },
    { templateId: 'birthday_18' },
    { templateId: 'birthday_18', cards: [] },
    { templateId: '', cards: [card] },
    // The CSV itself is never accepted.
    { ...body, csv: 'Mission,Card title,Challenge,Prompt' },
    { ...body, cards: [{ ...card, cardNumber: 7.5 }] },
    { ...body, cards: [{ ...card, cardNumber: '07' }] },
    { ...body, cards: [{ ...card, correctChoice: 0 }] },
    { ...body, cards: [{ ...card, orderConfirmed: true }] },
    { ...body, cards: [{ ...card, correctAnswer: 'Odessa Plumtree' }] },
    { ...body, cards: [withoutAnswer] },
    { ...body, cards: [{ ...card, prompt: 'x'.repeat(2001) }] },
    { ...body, cards: [{ ...card, choices: Array.from({ length: 21 }, (_, index) => `Choice ${index}`) }] },
    { ...body, cards: Array.from({ length: 201 }, () => card) },
  ]) {
    assert.equal(CardDrawImportBody.safeParse(bad).success, false, JSON.stringify(bad).slice(0, 120));
  }
});

test('the lobby lists players by participant id and says who is featured', () => {
  const lobby = {
    gameId: 1,
    topic: 'Fictional card night',
    status: 'waiting',
    accessCode: 'FICTION1',
    cardNumbers: [2, 12],
    finaleCardNumber: 18,
    deckReady: true,
    launchAvailable: true,
    needsFeaturedPlayer: true,
    featuredParticipantId: 41,
    players: [{ participantId: 41, userId: 2, name: 'Marigold Fictional' }],
  };
  assert.deepEqual(CardDrawLobbySchema.parse(lobby), lobby);
  assert.equal(CardDrawLobbySchema.safeParse({ ...lobby, featuredParticipantId: undefined }).success, false);
  assert.equal(CardDrawLobbySchema.safeParse({ ...lobby, players: [{ userId: 2, name: 'Marigold Fictional' }] }).success, false);
  // A deck with no grand finale says so.
  assert.equal(CardDrawLobbySchema.parse({ ...lobby, finaleCardNumber: null }).finaleCardNumber, null);
  assert.equal(CardDrawLobbySchema.safeParse({ ...lobby, finaleCardNumber: undefined }).success, false);
});

test('the grand finale reaches a phone with its question only, and only once it has started', () => {
  const question = { questionText: 'Tell the table a fictional seaside memory.', questionType: 'story', options: null, imageUrl: null };
  const waiting = { gameId: 1, revision: 30, phase: 'waiting_for_draw', round: null };

  // Every regular card is done and the host has not started it: no question.
  const soon = CardDrawPlayerViewSchema.parse({ ...waiting, finale: { started: false, question: null } });
  assert.deepEqual(soon.finale, { started: false, question: null });

  // Started: the question, and nothing about answers, points or other players.
  const started = CardDrawPlayerViewSchema.parse({
    ...waiting,
    finale: {
      started: true,
      question: { ...question, correctAnswer: 'x', points: 5 },
      standings: [{ userId: 2, userName: 'Wren Fictional', totalPoints: 14, rank: 1 }],
      cardNumber: 18,
    },
  });
  assert.deepEqual(started.finale, { started: true, question });
  for (const key of SECRET_KEYS) assert.equal(allKeys(started).has(key), false, key);
  // A view has to say whether there is a finale.
  assert.equal(CardDrawPlayerViewSchema.safeParse(waiting).success, false);

  // The host's copy names the card and says whether it can be started.
  const host = {
    ...waiting,
    deckFrozenAt: '2026-01-01T00:00:00.000Z',
    cards: [{ cardNumber: 2, cardKind: 'question', played: true }],
    standings: [{ userId: 2, userName: 'Wren Fictional', totalPoints: 14, rank: 1 }],
  };
  const ready = CardDrawHostViewSchema.parse({ ...host, finale: { cardNumber: 18, ready: true, startedAt: null, question: null } });
  assert.deepEqual(ready.finale, { cardNumber: 18, ready: true, startedAt: null, question: null });
  const running = CardDrawHostViewSchema.parse({
    ...host,
    finale: { cardNumber: 18, ready: false, startedAt: '2026-01-01T01:00:00.000Z', question: { ...question, correctAnswer: 'x' } },
  });
  assert.deepEqual(running.finale.question, question);
  assert.equal(CardDrawHostViewSchema.safeParse({ ...host, finale: { cardNumber: 18, ready: true } }).success, false);
});

test('a deck names its grand finale by card number, or leaves it as it is', () => {
  const deck = { enabled: true, cards: [{ cardNumber: 2, questionId: 10 }, { cardNumber: 18, questionId: 11 }] };
  assert.equal('finaleCardNumber' in CardDrawDeckBody.parse(deck), false);
  assert.equal(CardDrawDeckBody.parse({ ...deck, finaleCardNumber: 18 }).finaleCardNumber, 18);
  assert.equal(CardDrawDeckBody.parse({ ...deck, finaleCardNumber: null }).finaleCardNumber, null);
  for (const bad of [{ ...deck, finaleCardNumber: '18' }, { ...deck, finaleCardNumber: 1.5 }, { ...deck, finale: 18 }]) {
    assert.equal(CardDrawDeckBody.safeParse(bad).success, false, JSON.stringify(bad));
  }
  // An imported card may be marked as the finale, with a yes or a no only.
  const card = { cardNumber: 18, format: 'story', prompt: 'Tell a fictional tale.', choices: [], acceptedAnswer: '', aliases: [] };
  const body = { templateId: 'birthday_18', cards: [{ ...card, finale: true }] };
  assert.equal(CardDrawImportBody.parse(body).cards[0].finale, true);
  assert.equal(CardDrawImportBody.safeParse({ ...body, cards: [{ ...card, finale: 'YES' }] }).success, false);
});

test('a rejoin code goes to the host for one player, and a phone sends it with its name', () => {
  assert.equal(CARD_DRAW_REJOIN_CODE_LENGTH, 6);
  assert.deepEqual(CardDrawRejoinCodeParams.parse({ gameId: '12', userId: '34' }), { gameId: 12, userId: 34 });
  for (const params of [{ gameId: '12' }, { gameId: '12', userId: '0' }, { gameId: 'x', userId: '34' }]) {
    assert.equal(CardDrawRejoinCodeParams.safeParse(params).success, false, JSON.stringify(params));
  }
  const made = { gameId: 12, userId: 34, name: 'Marigold Fictional', code: '000000', expiresAt: '2026-01-01T00:10:00.000Z' };
  assert.deepEqual(CardDrawRejoinCodeSchema.parse({ ...made, codeHash: 'x', failedAttempts: 0 }), made);
  assert.equal(CardDrawRejoinCodeSchema.safeParse({ ...made, code: undefined }).success, false);

  // The join form: the code is optional, and never long.
  const login = { name: 'Marigold Fictional', code: 'FICTION1' };
  assert.equal(PlayerLoginBody.safeParse(login).success, true);
  assert.equal(PlayerLoginBody.parse({ ...login, rejoinCode: '000000' }).rejoinCode, '000000');
  assert.equal(PlayerLoginBody.safeParse({ ...login, rejoinCode: '0'.repeat(33) }).success, false);
  assert.equal(PlayerLoginBody.safeParse({ ...login, rejoinCode: 123456 }).success, false);
});

test('the host opens a card by a whole number from 1 up, and routes take numeric ids', () => {
  assert.deepEqual(CardDrawOpenRoundBody.parse({ cardNumber: 18 }), { cardNumber: 18 });
  for (const body of [{}, { cardNumber: 0 }, { cardNumber: 7.5 }, { cardNumber: '7' }]) {
    assert.equal(CardDrawOpenRoundBody.safeParse(body).success, false, JSON.stringify(body));
  }
  assert.deepEqual(CardDrawRoundParams.parse({ gameId: '12', roundId: '34' }), { gameId: 12, roundId: 34 });
  for (const params of [{ gameId: '12', roundId: 'abc' }, { gameId: '0', roundId: '34' }, { gameId: '12' }]) {
    assert.equal(CardDrawRoundParams.safeParse(params).success, false, JSON.stringify(params));
  }
});
