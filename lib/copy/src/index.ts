/**
 * @workspace/copy — Shared UI terminology for Trivia Night
 *
 * Single source of truth for all user-facing strings that must stay
 * identical across the web app (artifacts/trivia-game) and the mobile
 * app (artifacts/mobile).
 *
 * RULES
 * ─────
 * 1. Core noun: the thing a host creates is a "game," never a "quiz."
 * 2. Sentence case for all labels, headings, and button text.
 *    e.g. "Save changes" not "Save Changes", "New game" not "New Game".
 * 3. Questions are always "questions" in full — never "Qs".
 * 4. Difficulty values: "Easy", "Medium", "Hard" (capitalized).
 *    On SELECTORS include point value: "Easy (5 pts)", "Medium (10 pts)", "Hard (15 pts)".
 *    On DISPLAY cards: just the capitalized word, no point value.
 * 5. Access codes: always "Trivia access code" and "Admin access code" in full.
 * 6. Question source database: always "Open Trivia Database" — never "OpenTDB".
 * 7. Status labels: "Draft", "Live", "Done".
 *
 * HOW TO USE
 * ──────────
 * import { COPY } from '@workspace/copy';
 * <Button>{COPY.btn.newGame}</Button>
 * <Badge>{COPY.source.openTriviaDatabase}</Badge>
 */

export const COPY = {
  /** The singular and plural noun for the thing a host creates. */
  entity: {
    singular: 'game',
    plural: 'games',
    /** Capitalised for headings */
    singularCap: 'Game',
    pluralCap: 'Games',
  },

  /** Difficulty values and their point weights. */
  difficulty: {
    /** For selectors — includes point value */
    selector: {
      easy:   'Easy (5 pts)',
      medium: 'Medium (10 pts)',
      hard:   'Hard (15 pts)',
    },
    /** For display-only labels on cards */
    display: {
      easy:   'Easy',
      medium: 'Medium',
      hard:   'Hard',
    },
    /** Point values keyed by difficulty slug */
    points: {
      easy:   5,
      medium: 10,
      hard:   15,
    } as Record<string, number>,
  },

  /** Game status labels shown in chips and badges. */
  status: {
    waiting:   'Draft',
    active:    'Live',
    completed: 'Done',
  } as Record<string, string>,

  /** Access code terminology — always use the full term. */
  accessCode: {
    trivia: 'Trivia access code',
    /** Card / section heading */
    sectionTitle: 'Access codes',
    /** Validation errors */
    validationTrivia: 'Trivia access code must be at least 4 characters',
  },

  /** Question-source labels. */
  source: {
    /** Always use this exact string — never "OpenTDB" */
    openTriviaDatabase: 'Open Trivia Database',
    ai:                 'AI Generated',
    manual:             'Manual',
    /**
     * Name of the AI question source as shown in host-facing summaries
     * (e.g. the "Ready to go live" source line). Both platforms.
     */
    geminiAi:           'Gemini AI',
    /**
     * Compact badge forms shown on question cards in the mobile game editor,
     * where the full source name does not fit beside the type tag.
     */
    aiTag:              'AI',
    openTriviaDatabaseTag: 'OpenTDB',
  },

  /** Helper text shown under source-specific input fields. */
  sourceHelper: {
    /** Shown under the "Topic" field that feeds Gemini AI generation. */
    topic:    'Gemini AI generates questions based on this topic.',
    /** Shown under the "Category" field that feeds Open Trivia Database import. */
    category: 'Questions are pulled from Open Trivia Database.',
    /** Shown under the "Category" field when the host writes every question by hand. */
    manual:   'Start with a blank quiz and write every question yourself.',
  },

  /** Open Trivia Database question-mix selector labels. */
  openTdbQuestionMix: {
    title:    'Question mix',
    standard: 'Multiple choice & true/false only',
    extended: 'Multiple choice, true/false, write-in, ordering & multi-select',
    surprise: 'Surprise me',
    hint:     'Choose a question mix',
  },

  /** Common button labels. */
  btn: {
    newGame:       'New game',
    createGame:    'Create game',
    /** Setup-form submit when questions come from Open Trivia Database. */
    saveGame:      'Save game',
    saveChanges:   'Save changes',
    addQuestion:   'Add question',
    saveQuestion:  'Save changes',
    deleteAccount: 'Delete account',
  },

  /** Common headings and empty-state copy. */
  heading: {
    yourGames:       'Your games',
    createNewGame:   'Create a new game',
    createNewGame2:  'Create new game',   // for the dashed tile
    buildAGame:      'Build a game',
    importFromOtdb:  'Import from Open Trivia Database',
    generateWithAi:  'Generate with AI',
    accessCodes:     'Access codes',
    dangerZone:      'Danger zone',
  },

  /** Navigation labels. */
  nav: {
    games:   'Games',
    live:    'Live',
    build:   'Build a game',
    /**
     * Short form of `build` for bottom tab bars (web mobile-width nav and
     * the native AdminTabBar), where the full label does not fit.
     */
    buildShort: 'Build',
    results: 'Results',
    rooms:   'Account',
  },

  /**
   * Create-game (build) form strings — the setup form where a host names a
   * new quiz (web Admin.tsx create form; mobile BuildTab.tsx setup form).
   * Both platforms must use these keys so wording stays in sync.
   */
  build: {
    /** Placeholder for the quiz title / topic input, which starts blank. */
    titlePlaceholder: 'Name your quiz',
    /** Step labels on the Build tab (mobile step indicator; web sub-tabs). */
    stepSetup:     'Setup',
    stepQuestions: 'Questions',
    stepReview:    'Review',
    /** Validation error when the AI topic field is blank (mobile setup form). */
    enterTopic: 'Enter a topic',
    /** Category selector option that switches the source to Gemini AI. Both platforms. */
    customTopicOption: 'Custom topic — Gemini AI generates questions',
    writeOwnOption: 'Write my own questions',
    quizTitleLabel: 'Quiz title',
    enterQuizTitle: 'Enter a quiz title',
    /** Category selector placeholder before a category is chosen. Both platforms. */
    selectCategory: 'Select a category',
    /** Accessibility labels for the Build tab back buttons (mobile). */
    backToGameMode:    'Back to game mode',
    backToJoinCode:    'Back to join code',
    backToReadyScreen: 'Back to ready screen',
    backToSetup:       'Back to setup',
    /**
     * Fallback error messages for the Build flow, used when the API response
     * carries no message of its own.
     */
    error: {
      /** Both platforms. */
      fetchOpenTdb:    'Could not fetch questions from Open Trivia Database',
      /** Setup / review flow. Both platforms. */
      goLive:          'Could not go live — please retry',
      importQuestions: 'Could not import questions — please retry',
      createGame:      'Failed to create game — please retry',
      generate:        'Generation failed — try again or add questions manually',
      /** Gemini quota / rate-limit states surfaced after a game is created. Both platforms. */
      dailyQuota:      'Gemini daily quota exhausted — resets at midnight Pacific',
      rateLimitedRetry: (seconds: number) => `Rate limited — retry unlocks in ${seconds} s`,
      rateLimitedShort: 'rate limited by Gemini AI',
      regenerate:      'Regeneration failed — try again',
      saveRegenerated: 'Could not save regenerated question',
      enhance:         'Enhancement failed — try again',
      saveEnhanced:    'Could not save enhanced question',
    },
    /** Setup-form working labels shown on the submit button while a request is in flight. */
    working: {
      creating:  'Creating game…',
      generating: 'Generating questions…',
      importing: 'Importing questions…',
      retrying:  'Retrying AI question generation… This may take up to 30 seconds',
      hint:      'This may take a few seconds…',
      default:   'Working…',
    },
    /** Success toasts after the setup form imports or generates questions (web). */
    importedToast:  (n: number) => `${n} question${n === 1 ? '' : 's'} imported from Open Trivia Database`,
    generatedToast: (n: number) => `${n} question${n === 1 ? '' : 's'} generated`,
    /**
     * "Game created" card shown when the game row exists but the question
     * import / generation failed (web). Both platforms use the same actions.
     */
    createdTitle:      'Game created',
    /** "{topic} is ready, but {source} hit a snag: {error}" */
    createdSnag:       (topic: string, source: string) => `${topic} is ready, but ${source} hit a snag:`,
    retryBtn:          'Retry generation',
    retryIn:           (seconds: number) => `Retry in ${seconds}s`,
    retrying:          'Retrying…',
    addManuallyBtn:    'Add questions manually',
    createAnotherBtn:  'Create another',
    /** Go-live button label while the status PATCH is in flight. Both platforms. */
    goingLive:        'Going live…',
    /** Setup-form field labels. Both platforms. */
    categoryLabel:    'Category',
    topicLabel:       'Topic',
    briefLabel:       'Brief',
    /** Placeholder for the optional AI brief. Both platforms. */
    briefPlaceholder: 'e.g. Focus on the 1990s. Players are experts — skip the obvious. No chart position questions.',
    difficultyLabel:  'Difficulty',
    amountLabel:      'Number of questions',
    /** Accessibility label for the run-mode screen back button. Both platforms. */
    backToGames:      'Back to games',
    /** Questions step (web sub-tab). */
    addQuestionsHeading:  'Add questions',
    addQuestionsSub:      'Select a game and build its question set.',
    noActiveGamesTitle:   'No active games',
    noActiveGamesBody:    'Create a new game first. Completed games are archived and cannot be edited.',
    selectGamePlaceholder: 'Choose a game…',
    selectGameHint:       'Select a game above.',
    /** Review step. Both platforms. */
    reviewHeading:        'Review questions',
    reviewSub:            'Edit and manage questions across all games.',
    regenAllBtn:          'Regen all',
    nothingToReviewTitle: 'Nothing to review',
    nothingToReviewBody:  'Create a game and add questions first.',
    selectGameLabel:      'Select game',
    noQuestionsHint:      'No questions yet — add some from the game detail screen.',
    addQuestionsBtn:      'Add questions',
    liveBanner:           'This game is live — changes save instantly',
    publishBtn:           'Publish & go live',
    /** "{n} question(s) · {pts} pts total" summary line on the review step. */
    summaryQuestions:     (n: number, pts: number) => `${n} question${n === 1 ? '' : 's'} · ${pts} pts total`,
    /** Suffixes appended to the question meta line ("{type} · {pts} pts{suffix}"). */
    metaAiSuffix:         ' · AI',
    metaOpenTdbSuffix:    ' · Open Trivia Database',
    /** Amount stepper hint ("questions (max 20)"). */
    stepperHint:          (max: number) => `questions (max ${max})`,
    /** Generate-with-AI sheet on the review step (mobile). */
    aiSheet: {
      title:           'Generate with AI',
      generatedResult: (n: number) => `${n} question${n === 1 ? '' : 's'} generated`,
      generateMore:    'Generate more',
      topicLine:       (topic: string, difficulty: string) => `Topic: ${topic} · ${difficulty}`,
      howManyLabel:    'How many',
      briefLabel:      'Brief (optional)',
      briefPlaceholder: 'Extra guidance for the AI',
      generating:      'Generating questions…',
      generateBtn:     (n: number) => `Generate ${n} questions`,
    },
    /** Import-from-Open-Trivia-Database sheet on the review step (mobile). */
    tdbSheet: {
      importedResult: (n: number) => `${n} question${n === 1 ? '' : 's'} imported`,
      importMore:     'Import more',
      categoryLabel:  'Category',
      difficultyLabel: 'Difficulty',
      howManyLabel:   'How many',
      importBtn:      (n: number) => `Import ${n} questions`,
    },
    /** Regenerate-question sheet (mobile review step). */
    regenSheet: {
      title:            'Regenerate question',
      newQuestionLabel: 'New question',
      answerLabel:      'Answer',
      acceptBtn:        'Accept',
      generateBtn:      'Generate',
    },
    /** Enhance-question sheet (mobile review step). */
    enhanceSheet: {
      title:                'Enhance question',
      improvedQuestionLabel: 'Improved question',
      improvedOptionsLabel: 'Improved options',
      applyBtn:             'Apply improvements',
      keepOriginalBtn:      'Keep original',
      enhanceBtn:           'Enhance with AI',
    },
    /** Regenerate-all confirmation sheet (mobile review step). */
    regenAll: {
      title:      'Regenerate all AI questions?',
      body:       (n: number) => `All ${n} AI-generated questions will be deleted and new ones generated for this game.`,
      confirmBtn: 'Regenerate all',
    },
  },

  /**
   * Admin games-list strings — host-facing labels on the games list screen
   * (web Admin.tsx GamesView and mobile GamesTab.tsx).
   * Both platforms must use these keys so wording stays in sync.
   */
  admin: {
    /** Label for the filter tab that shows all games regardless of status. */
    filterAll: 'All',
    /** Filter tab that shows only live games. */
    filterLive: 'Live',
    /** Filter tab that shows only draft (waiting) games. */
    filterDrafts: 'Drafts',
    /**
     * Rename-quiz flow — host-facing labels, errors and success messages.
     * Used in web GamesView + LiveGameView (Admin.tsx) and mobile GamesTab.tsx
     * + app/admin/live/[gameId].tsx. The host can rename a quiz at any point,
     * including from the live-control screen after it has gone live.
     * Both platforms must use these keys so wording stays in sync.
     */
    /** Accessibility label on the pencil that opens the inline rename. */
    renameLabel:    'Rename quiz',
    /** Accessibility label on the confirm (check) button of the inline rename. */
    renameSaveLabel: 'Save quiz name',
    /** Accessibility label on the cancel (X) button of the inline rename. */
    renameCancelLabel: 'Cancel renaming',
    renameEmpty:    'Name cannot be empty',
    renameFailed:   'Failed to rename quiz',
    /** Toast shown when a quiz is renamed successfully. */
    renamed:        (name: string) => `Quiz renamed to "${name}"`,
    /** Dynamic toast shown when a join code is saved successfully. */
    codeUpdated:    (code: string) => `Room code updated to ${code}`,
    /** Toast / alert shown when the clipboard write fails. Both platforms. */
    copyCodeFailed: "Couldn't copy code",
    /** Confirmation after the join code is copied (mobile alert). */
    codeCopied:     'Code copied',
    /** Join-code controls on a game card. Both platforms. */
    codeHeading:     'CODE',
    codeInputLabel:  'Room code',
    codeSaveLabel:   'Save room code',
    codeCancelLabel: 'Cancel editing room code',
    codeCopyLabel:   'Copy room code',
    codeEditLabel:   'Edit room code',
    setCodeBtn:      'Set room code',
    /** Shown when the host's session is no longer valid. Both platforms. */
    sessionExpiredTitle: 'Session expired',
    sessionExpiredBody:  'Please sign in again.',
    /** Sub-text on the dashed empty-state tile (mobile GamesTab). */
    emptyCardSub:   'Tap to set up your first trivia game',
    /** Error state when the games list fails to load (mobile GamesTab). */
    loadFailedTitle: "Couldn't load games",
    loadFailedBody:  'Something went wrong. Check your connection and try again.',
    /** Empty state when a filter tab has no games (mobile GamesTab). */
    noneRightNow:   (what: string) => `No ${what} right now`,
    liveGamesNoun:  'live games',
    draftsNoun:     'drafts',
    /** "{n} question(s)" meta on game cards / pickers. Both platforms. */
    questionsCount: (n: number) => `${n} question${n === 1 ? '' : 's'}`,
    /** "{n} player(s)" meta on completed game cards (mobile ResultsTab). */
    playersCount:   (n: number) => `${n} player${n === 1 ? '' : 's'}`,
    /** Start-game confirmation (web GamesView dialog and mobile GamesTab sheet). */
    startGameTitle: 'Start game?',
    startGameBody:  (topic: string) => `"${topic}" will be visible to players immediately.`,
    goLiveBtn:      'Go live',
    /** Toast after a game goes live (web); mobile navigates to live control instead. */
    nowLive:        (topic: string) => `"${topic}" is now live!`,
    startFailed:    'Failed to start the game. Please try again.',
    /** Per-game action chips (mobile GamesTab and game editor header). */
    startBtn:       'Start',
    liveBtn:        'Live',
    endBtn:         'End',
    resultsBtn:     'Results',
    /** Pill shown beside the header title while a game is live. Both platforms. */
    livePill:       'LIVE',
    /** Sub-label under the wordmark in the web sidebar. */
    hostConsole:    'HOST CONSOLE',
    /**
     * Delete-game confirmation and result messages (web GamesView and mobile
     * GamesTab). Both platforms confirm before deleting.
     */
    deleteGameLabel:   'Delete game',
    deleteGameTitle:   'Delete game?',
    deleteGameBody:    (topic: string) => `Delete "${topic}" and all its questions? This can't be undone.`,
    deleteGameConfirm: 'Delete',
    deleted:           (topic: string) => `Deleted "${topic}"`,
    deleteFailed:      'Failed to delete game',
  },

  /**
   * Host play-along strings — shown on the host's live control screen (web
   * admin panel and mobile live tab) when the host is playing along with their
   * own game.  Both platforms must use these keys so wording stays in sync.
   */
  hostPlayAlong: {
    /** Button that skips the current question — records a zero-point blank answer so the host can move on. */
    skipBtn:            'Skip for now',
    /** CTA shown after answering when there are more questions to go. */
    nextQuestionBtn:    'Next question →',
    /** CTA shown after answering the last question. */
    seeResultsBtn:      'See results →',
    /** Primary CTA on the last question — ends the game, since there is nothing left to advance to (web and mobile). */
    endGameBtn:         'End game',
    /** Shown when the host has answered every question. */
    allAnsweredMsg:     "You've answered every question! End the game when your players are done.",
    /** Shown in place of the answer form when the server already has the host's answer for the current question (e.g. the screen reloaded mid-game). */
    alreadyAnsweredMsg: 'You already answered this question — your saved answer counts.',
    /** Heading of the play-along toggle shown on every go-live screen (web and mobile). */
    playAlongLabel:     'Play along',
    /** Description beneath the play-along toggle heading. */
    playAlongDesc:      "Answer questions from this screen — you'll appear in the standings alongside your players",
    /**
     * Heading of the advance popup when there is no answer result to show — a
     * playing host whose answer the server holds without feedback. When the
     * host has just answered or skipped a question the popup shows the result
     * instead: gameplay.feedbackCorrect / gameplay.feedbackWrongHeading /
     * results.skipped as the heading, the points line
     * (gameplay.scorePtsSuffix + gameplay.feedbackTotalLabel), any AI feedback,
     * then nextQuestionBtn / endGameBtn (web and mobile).
     */
    nextPromptTitle:    'Ready for the next question?',
    /** Secondary button on that popup — closes it without advancing; the host can reopen it from the small next-question button in the question card. */
    nextPromptDismiss:  'Not yet',
    /** Banner on the host's live screen while they look back at a question before their own progress (web and mobile). */
    viewingEarlier:     'Viewing an earlier question',
    /** Link in that banner — jumps the view back to the host's first unanswered question. */
    backToCurrent:      'Back to current question',
    /** Screen-reader label for the chevron that steps the view back one question (host live screen and player screen). */
    viewBackLabel:      'Back',
    /** Screen-reader label for the chevron that steps the view forward one question (host live screen and player screen). */
    viewForwardLabel:   'Forward',
    /** Shown when the host's own play-along answer fails to submit. Both platforms. */
    submitAnswerError:  'Could not submit your answer — please retry',
  },

  /**
   * Run-mode choice screen — shown immediately after a host creates a game,
   * before the "Ready to Go!" success screen, on BOTH web and mobile.
   * Replaces the old "Play along" checkbox on that screen; the chosen mode
   * feeds the same host-plays-along flag the checkbox used to set.
   * Wording must be identical on both platforms — always read these keys.
   */
  runMode: {
    /** Screen title. */
    title:        'How do you want to run this game?',
    /** Subtitle beneath the title. */
    subtitle:     "Pick a mode, then continue. You can't change this once the game is live.",
    /** Label of the host-only option. */
    hostOnlyLabel: 'Host only',
    /** Description of the host-only option. */
    hostOnlyDesc:  'You run the game. Players answer on their phones.',
    /** Label of the host-and-play option. */
    hostPlayLabel: 'Host & play',
    /** Description of the host-and-play option. */
    hostPlayDesc:  "You run the game AND answer along from your own screen. You'll appear in the standings with your players.",
    /** Continue button — disabled until an option is selected. */
    continueBtn:   'Continue',
  },

  /**
   * Card Draw — an optional play mode where the host opens one numbered card
   * at a time and every player answers it together.
   *
   * These are the messages the server sends back when a Card Draw action is
   * refused. Web and mobile must show them exactly as written here.
   */
  cardDraw: {
    /** A Card Draw action was sent to a game that is not a Card Draw game. */
    notEnabled:        "This game doesn't use Card Draw.",
    /** The game is still a draft, or it has ended. */
    gameNotLive:       'Card Draw only runs while the game is live.',
    /** The game's cards have not been set up yet. */
    deckNotReady:      "This game's cards aren't set up yet.",
    /** The host tried to open a card while another card is still in play. */
    roundInProgress:   'Finish the card in play before opening another.',
    /** The host entered a number that is not on any card in this game. */
    cardNotFound:      "That card number isn't in this game.",
    /** The host entered a number that was already drawn in this game. */
    cardAlreadyPlayed: 'That card has already been played.',
    /** The card exists but holds something Card Draw cannot run yet. */
    cardNotPlayable:   "That card can't be played yet.",
    /** An answer or a lock was sent for a card that is not the one in play. */
    roundNotCurrent:   "That card isn't the one in play.",
    /** A player tried to answer after the host locked answers. */
    answersLocked:     'Answers are locked for this card.',
    /** A player tried to answer the same card twice. */
    alreadySubmitted:  "You've already answered this card.",
    /** The answer is blank, too long or not one of the card's options. */
    invalidAnswer:     "That answer doesn't fit this card. Please try again.",
    /** Someone who has not joined the game tried to answer or view a card. */
    notJoined:         'Join the game before answering.',
    /** A player used the self-paced answer route in a Card Draw game. */
    answerInPlayOnly:  'This game uses Card Draw. Answer the card in play.',
    /** The host tried to answer along in a Card Draw game. */
    hostDoesNotPlay:   "The host doesn't answer in a Card Draw game.",
    /** The host tried to edit or delete a question after the game went live. */
    deckFrozen:        "This game's cards are set. Questions can't be changed now.",
    /** The host tried to reveal a card while players can still answer it. */
    roundNotLocked:    'Lock answers before revealing them.',
    /** The host tried to draw the next card before revealing this one. */
    roundNotRevealed:  'Reveal this card before drawing the next one.',
    /** The host tried to finish while a card is open or locked. */
    finishRoundInPlay: 'Reveal the card in play before finishing the game.',
    /** The host tried to finish while some cards were never played. */
    finishNeedsConfirmation: "Some cards haven't been played. Confirm to finish the game now.",
    /** The host tried to end a live Card Draw game any other way than Finish. */
    finishWithFinish:  'Use Finish to end a Card Draw game.',
    /** Card Draw setup is switched off on this server. */
    unavailable:       "Card Draw isn't available yet.",
    /** The host tried to start a Card Draw game while starting is switched off. */
    launchUnavailable: "Card Draw games can't be started yet.",
    /** The host tried to change card numbers after the game went live. */
    deckLocked:        "This game's cards are set. Card numbers can't be changed now.",
    /** Two cards were given the same number. */
    duplicateCardNumber:   'Each card needs its own number.',
    /** One question was put on two cards. */
    duplicateCardQuestion: 'A question can only be on one card.',
    /** A card number is not a whole number in range. */
    invalidCardNumber: (max: number) => `Card numbers are whole numbers from 1 to ${max}.`,
    /** The deck holds more cards than a game can have. */
    tooManyCards:      (max: number) => `A game can have up to ${max} cards.`,
    /** A card points at a question that is not in this game. */
    cardQuestionNotFound: "That question isn't in this game.",
    /** A card holds a question type Card Draw cannot run. */
    cardTypeNotSupported: 'Cards can be trivia (multiple choice or fill-in), predict, dare or story questions.',
    /** The host tried to start a Card Draw game that has no cards. */
    deckEmpty:         'Give at least one question a card number before starting.',
    /** The host tried to turn on Card Draw for a game the host already plays in. */
    hostAlreadyPlays:  "This game already has its host as a player, so it can't use Card Draw.",
    // ── Prediction cards ──
    /** The host tried to start a game, or open a prediction card, with no featured player chosen. */
    featuredPlayerRequired: 'Choose the featured player before playing a prediction card.',
    /** The host picked a featured player who is not in this game. */
    featuredPlayerNotFound: "That player isn't in this game.",
    /** The host tried to change the featured player while a card is in play. */
    featuredPlayerRoundInPlay: 'Finish the card in play before changing the featured player.',
    /** The host tried to change the featured player of a game that has ended. */
    featuredPlayerGameOver: 'This game has ended.',
    /** The host tried to lock a prediction card before the featured player answered. */
    featuredAnswerMissing: "The featured player hasn't answered. Keep waiting, or void this card.",
    /** The featured player sent one choice instead of two. */
    predictionNeedsBoth: 'Pick your own answer and your prediction, then send both together.',
    /** The host tried to add a prediction question to a game that does not use Card Draw. */
    predictionNeedsCardDraw: 'Prediction questions only work in a Card Draw game.',
    /** A prediction question was saved without enough choices. */
    predictionNeedsChoices: 'A prediction question needs at least 2 different choices.',
    /** The host tried to turn off Card Draw while the game holds prediction questions. */
    predictionBlocksOptOut: "Remove this game's prediction questions before turning off Card Draw.",
    /** A question that is graded against an answer was saved without one. */
    correctAnswerRequired: 'This question needs a correct answer.',
    // ── Dare and story cards ──
    /** The host tried to add a dare or story question to a game that does not use Card Draw. */
    performanceNeedsCardDraw: 'Dare and story questions only work in a Card Draw game.',
    /** The host tried to turn off Card Draw while the game holds dare or story questions. */
    performanceBlocksOptOut: "Remove this game's dare and story questions before turning off Card Draw.",
    /** A player tried to answer a dare or story card on their phone. */
    performanceNoAnswers: 'Nobody answers this card on a phone. The host awards the points.',
    /** The host tried to lock or reveal a dare or story card without awarding it. */
    performanceAwardRequired: 'Choose who drew this card, then give 1 to 5 points, or Pass for 0.',
    /** The host tried to award a card that is not a dare or story card. */
    performanceNotThisCard: 'Only a dare or story card is awarded by the host.',
    /** The host awarded a card to someone who is not a player in this game. */
    performerNotFound: "That player isn't in this game.",
    /**
     * What each score on a dare or story card stands for. The host's five
     * score buttons and every screen that shows the award read these.
     */
    performanceScoreLabels: {
      1: 'Bare minimum',
      2: 'Decent effort',
      3: 'Solid performance',
      4: 'Highly entertaining',
      5: 'Legendary',
    } as Record<number, string>,
    /** What a pass on a dare or story card is called: 0 points. */
    performancePassLabel: 'Pass',
    /** The points the host gave for a dare or story card. */
    performancePoints: (points: number) => `${points} ${points === 1 ? 'point' : 'points'}`,
    /** What is recorded as the answer of the player who performed a dare or story card. */
    performedAnswer: 'Performed',
    // ── The grand finale: one unscored card kept for the end ──
    /** Heading of the finale on every screen. */
    finaleTitle:     'Grand Finale',
    /** Under the heading, on the host screen and every phone. */
    finaleTagline:   'Everyone answers • No points',
    /** The finale card was opened before every other card had been played. Its question is not shown. */
    finaleTooEarly:  'Save this one for the grand finale!',
    /** The host tried to start a finale in a game whose deck has none. */
    finaleMissing:   'This deck has no grand finale card.',
    /** The card named as the finale is not one of the deck's cards. */
    finaleNotInDeck: 'The grand finale has to be one of the cards in the deck.',
  },

  /**
   * Card Draw setup — the opt-in on the run-mode screen, the card numbers in
   * the game editor and the lobby, on BOTH web and mobile. Shown only while
   * Card Draw setup is switched on for the server.
   * Wording must be identical on both platforms — always read these keys.
   */
  cardDrawSetup: {
    // ── Run-mode screen ──
    /** Label of the Card Draw switch under the run-mode options. */
    optInLabel:      'Card Draw',
    /** What the Card Draw switch does. */
    optInDesc:       'Someone draws a numbered card. You tap its number and everyone answers that card together.',
    /** Shown once Card Draw is switched on: why Host & play is not offered. */
    hostOnlyNote:    "Card Draw is Host only. You run the cards and don't appear in the standings.",
    // ── Ready-to-go-live screen ──
    /** Mode description on the ready screen for a Card Draw game. */
    readyDesc:       'Card Draw. Give your questions card numbers, then open the lobby.',
    /** Primary button on the ready screen for a Card Draw game. */
    setUpCardsBtn:   'Set up cards',
    /** Card Draw could not be switched on for the game just created. */
    enableFailed:    "Couldn't turn on Card Draw for this game. Please try again from the game editor.",
    // ── Card numbers (game editor) ──
    /** Heading of the Card Draw panel in the game editor. */
    panelTitle:      'Card Draw',
    /** Under the heading while Card Draw is off. */
    panelOff:        'Turn this on to run the game with numbered cards.',
    /** Under the heading while Card Draw is on. */
    panelOn:         (maxCards: number, maxNumber: number) =>
                       `Match each question to the number printed on its card. Up to ${maxCards} cards, numbered 1 to ${maxNumber}.`,
    /** Accessible name of the on/off switch. */
    switchLabel:     'Use Card Draw for this game',
    /** Accessible name of one question's card-number field. `n` is the question's position. */
    cardNumberLabel: (n: number) => `Card number for question ${n}`,
    /** Placeholder of an empty card-number field. */
    cardNumberPlaceholder: 'No card',
    /** In place of the number field for a question type that cannot be a card. */
    notSupported:    "Can't be a card",
    /** Fills the next free numbers into every question that has none. */
    numberInOrder:   'Number the rest',
    /** Empties every card-number field. */
    clearNumbers:    'Clear numbers',
    /** How many questions have a card number. */
    cardCount:       (n: number) => `${n} card${n === 1 ? '' : 's'}`,
    /** Under a number that is on more than one question. `label` is the number as printed, e.g. "07". */
    errDuplicate:    (label: string) => `Card ${label} is used more than once.`,
    /** Under a number that is out of range or not a whole number. */
    errRange:        (max: number) => `Use a whole number from 1 to ${max}.`,
    /** Shown when more questions have numbers than a game can hold. */
    errTooMany:      (max: number) => `A game can have up to ${max} cards.`,
    /** Save button. */
    saveBtn:         'Save cards',
    /** Save button while the request is in flight. */
    saving:          'Saving…',
    /** Confirmation once the cards are saved. */
    saved:           'Cards saved',
    /** The cards could not be saved, and the server gave no reason. */
    saveFailed:      "Couldn't save the cards. Please try again.",
    /** The cards could not be loaded. */
    loadFailed:      "Couldn't load the cards. Please try again.",
    /** Shown in place of the number fields once the game is live. */
    lockedNote:      "This game's cards are set. Card numbers can't be changed now.",
    /** Lists the saved card numbers, e.g. "Cards: 02, 07, 15". */
    cardList:        (labels: string) => `Cards: ${labels}`,
    /** Opens the lobby. */
    openLobbyBtn:    'Open lobby',
    /** Shown next to Open lobby while there are unsaved changes. */
    unsavedNote:     'Save your cards before opening the lobby.',
    // ── Lobby ──
    /** Screen title. */
    lobbyTitle:      'Lobby',
    /** Above the QR code. */
    lobbyScan:       'Scan to join',
    /** Above the room code. `site` is the address players type, e.g. "queen-trivia.com". */
    lobbyEnterCode:  (site: string) => `Or go to ${site} and enter this code`,
    /** Accessible description of the QR code. */
    qrLabel:         'QR code that opens the join page for this game',
    /** Heading of the list of players who have joined. */
    lobbyPlayers:    'Players',
    /** In place of the list while nobody has joined. */
    lobbyNoPlayers:  'Waiting for players to join…',
    /** The lobby could not be loaded. */
    lobbyLoadFailed: "Couldn't load the lobby. Please try again.",
    /** In place of the code and QR when the game has no room code. */
    lobbyNoCode:     'This game has no room code.',
    /** Start button. */
    startBtn:        'Start Card Draw',
    /** Start button while the request is in flight. */
    starting:        'Starting…',
    /** Under the Start button while starting is switched off. */
    startUnavailable: "Card Draw games can't be started yet.",
    /** Under the Start button while the game has no usable cards. */
    startNeedsCards: 'Give at least one question a card number before starting.',
    /** The game could not be started, and the server gave no reason. */
    startFailed:     "Couldn't start the game. Please try again.",
    /** Under the title once the game is live. */
    lobbyLive:       'This game is live.',
    // ── Featured player (lobby, only when the deck has a prediction card) ──
    /** Heading above the choice of featured player. */
    featuredTitle:   'Featured player',
    /** Under the heading: what the choice is for. */
    featuredHelp:    'Prediction cards are about one player. Tap their name.',
    /** Small tag on the chosen player's name. */
    featuredTag:     'Featured',
    /** Accessible name of a player's button. */
    featuredSelectLabel: (name: string) => `Make ${name} the featured player`,
    /** Accessible name of the chosen player's button. */
    featuredSelectedLabel: (name: string) => `${name} is the featured player`,
    /** Under the Start button while no featured player is chosen. */
    startNeedsFeatured: 'Choose the featured player before starting.',
    /** The choice could not be saved, and the server gave no reason. */
    featuredFailed:  "Couldn't set the featured player. Please try again.",
    // ── The grand finale card ──
    /** Above the card list in the editor. */
    finaleNote:      'One card can be the grand finale: everyone answers it out loud at the end, for no points. It is not drawn with the other cards.',
    /** The button on a question's row that makes its card the finale, and its tag once it is. */
    finaleBtn:       'Grand finale',
    /** Accessible names of that button. `n` is the question's place in the list. */
    finaleSetLabel:  (n: number) => `Make question ${n} the grand finale`,
    finaleUnsetLabel: (n: number) => `Question ${n} is the grand finale. Tap to make it a regular card.`,
    /** Under the saved numbers and in the lobby. `label` is the number as printed, e.g. "18". */
    finaleCard:      (label: string) => `Grand finale: card ${label}`,
    /** In a list of a game's questions, where the points of any other question are shown. */
    finaleNoPoints:  'Grand finale · no points',
  },

  /**
   * Importing a deck of printed cards from a CSV into a Card Draw draft.
   * Web components/admin/CardDrawImportDialog.tsx and CardDrawImportRowEditor.tsx,
   * their mobile twins, and the server's refusals for
   * POST /games/:gameId/card-draw/import. Both platforms must use these keys.
   */
  cardDrawImport: {
    // ── Entry (Card Draw panel of a draft with no questions yet) ──
    /** Heading of the import section. */
    entryTitle:      'Import a deck',
    /** Under the heading: what importing does. */
    entryDesc:       'Have your cards in a spreadsheet? Export it as a CSV and bring the whole deck in at once.',
    /** Opens the import screen. */
    entryBtn:        'Import from CSV',
    // ── Step 1: the file ──
    /** Screen title. */
    title:           'Import cards from a CSV',
    /** Where the file goes: nowhere. */
    privacyNote:     'The file is read on this device and is never uploaded. Only the cards you check and confirm are saved to this game.',
    /** What the file has to look like. */
    columnsNote:     'It needs a header row with Mission, Challenge and Prompt. Challenge says what each card is: Trivia, Dare, Predict or Story. Card title, Choice A, B and C and Accepted answer are read when they are there. Anything above the header, and any divider or footer rows, are left out.',
    /** Opens the device's file picker. */
    chooseFileBtn:   'Choose a CSV file',
    /** Label of the paste box. */
    pasteLabel:      'Or paste the CSV text',
    /** Placeholder of the paste box. */
    pastePlaceholder: 'Paste the exported CSV here',
    /** Reads what was pasted. */
    readBtn:         'Read cards',
    /** Why a file or pasted text could not be used. */
    fileErrors: {
      empty:              'There is nothing in that file.',
      too_large:          'That file is too large to be a deck of cards.',
      unterminated_quote: (line: number) =>
                            `A quotation mark that opens on line ${line} is never closed. Export the sheet again and try once more.`,
      no_header:          "Couldn't find the header row. It needs columns named Mission, Challenge and Prompt.",
      no_cards:           'No cards were found under the header row. Each card needs a mission number, like "MISSION 07 / 18".',
      unreadable:         "Couldn't read that file. Try again, or paste the CSV text instead.",
      pickerUnavailable:  "Couldn't open the file picker on this device. Paste the CSV text instead.",
    },
    // ── Step 2: the preview ──
    /** Heading of the preview. */
    previewTitle:    'Check each card',
    /** Under the heading. */
    previewIntro:    'Nothing is saved yet. Check each card: its type, its wording and, for trivia, the answer read from the Accepted answer column. Then save the deck.',
    /** What numbers the deck must have. `first` and `last` are as printed, e.g. "01" and "18". */
    templateNote:    (first: string, last: string) => `Each card keeps its own number, from ${first} to ${last}. A number can be used once, and numbers can be skipped.`,
    /** How many cards the file held. */
    summaryFound:    (n: number) => `${n} card${n === 1 ? '' : 's'} found`,
    /** How many rows under the header were not cards. */
    summaryIgnored:  (n: number) => `${n} other row${n === 1 ? '' : 's'} left out (dividers, notes and footers)`,
    /** Every card can be saved. */
    summaryReady:    'Every card is ready.',
    /** How many cards still have something to fix. */
    summaryNeeds:    (n: number) => `${n} card${n === 1 ? ' needs' : 's need'} attention`,
    /** How many cards there are of each type, e.g. "5 Trivia · 5 Predict · 2 Dare · 3 Story". */
    summaryKinds:    (counts: { trivia: number; predict: number; dare: number; story: number }) =>
                       `${counts.trivia} Trivia · ${counts.predict} Predict · ${counts.dare} Dare · ${counts.story} Story`,
    /** The deck's grand finale card, under the counts. `label` is its number as printed, e.g. "18". */
    summaryFinale:   (label: string) => `Grand finale: card ${label} • Everyone answers • No points`,
    /** The tick box on a card that makes it the grand finale. */
    finaleLabel:     'Grand finale card',
    finaleHelp:      'Kept for the end of the game. Everyone answers out loud and nobody scores. A deck can have one.',
    /** Tag on the card that is the grand finale. */
    rowFinale:       'Grand finale',
    /** Numbers no card has: skipped, which is fine. `labels` is e.g. "06, 17". */
    missingNumbers:  (labels: string) => `Numbers not in this deck: ${labels}`,
    /** Numbers more than one card has. */
    duplicateNumbers: (labels: string) => `Used more than once: ${labels}`,
    /** Heading of one card. `label` is the number as printed, e.g. "07". */
    rowHeading:      (label: string) => `Card ${label}`,
    /** Heading of a card whose number was cleared. */
    rowNoNumber:     'Card with no number',
    /** Tag on a card with nothing left to fix. */
    rowReady:        'Ready',
    /** Tag on a card with something to fix. */
    rowNeeds:        'Needs attention',
    /** Label of the card-number field. */
    numberLabel:     'Card number',
    /** Label of the format choice. */
    formatLabel:     'Type',
    /** The formats a card can take. */
    formats: {
      trivia:  'Trivia',
      dare:    'Dare',
      predict: 'Predict',
      story:   'Story',
    },
    /** Label of the card's own text, by type. */
    promptLabels: {
      trivia:  'Question',
      predict: 'Question',
      dare:    'The dare',
      story:   'What the story is about',
    },
    /** Label above the choices of a multiple-choice or prediction card. */
    choicesLabel:    'Choices',
    /** Accessible name of one choice's text field. */
    choiceLabel:     (n: number) => `Choice ${n}`,
    /** Next to the choice marked as the right answer. */
    correctTag:      'Correct',
    /** Accessible name of the control that marks a choice as correct. */
    markCorrectLabel: (n: number) => `Mark choice ${n} as the correct answer`,
    /** Adds an empty choice. */
    addChoice:       'Add a choice',
    /** Accessible name of the control that removes a choice or item. */
    removeLabel:     (n: number) => `Remove number ${n}`,
    /** Label of the accepted answer of a fill-in card. */
    acceptedLabel:   'Accepted answer',
    /** Label of the other accepted spellings. */
    aliasesLabel:    'Other accepted spellings (optional)',
    /** Under the other accepted spellings. */
    aliasesHelp:     'Separate them with commas.',
    /** Under the choices of a prediction card. */
    predictionNote:  'No answer to give. Players guess what the featured player will pick.',
    /** Under the choices of a trivia card, saying which of its two forms it is. */
    triviaChoiceNote: 'This card has choices, so it is multiple choice. Remove every choice to make it a fill-in-the-blank card.',
    triviaFillInNote: 'This card has no choices, so it is a fill-in-the-blank card. Add choices to make it multiple choice.',
    /** Under a dare or story card: who does it and how it is scored. */
    performanceNotes: {
      dare:  'The player who draws this card does the dare. During the game you choose who that was and give from 1 to 5 points, or Pass for 0.',
      story: 'The player who draws this card tells the story. During the game you choose who that was and give from 1 to 5 points, or Pass for 0.',
    },
    /** What is wrong with one card. `first`, `last` and `label` are numbers as printed. */
    problems: {
      number_missing:          () => 'Give this card a number.',
      number_out_of_range:     (info: { first: string; last: string }) => `Use a number from ${info.first} to ${info.last}.`,
      number_duplicate:        (info: { label: string }) => `Card ${info.label} is used more than once.`,
      format_missing:          () => 'Choose what this card is: Trivia, Dare, Predict or Story.',
      prompt_missing:          () => 'Add the wording of this card.',
      text_too_long:           (info: { maxPrompt: number; maxText: number }) =>
                                 `Shorten the text. A card can have up to ${info.maxPrompt} characters, and an answer or a choice up to ${info.maxText}.`,
      choices_too_few:         (info: { minChoices: number }) => `Add at least ${info.minChoices} choices.`,
      choices_too_many:        (info: { maxChoices: number }) => `Keep it to ${info.maxChoices} or fewer.`,
      choices_blank:           () => 'Fill in or remove the empty one.',
      choices_duplicate:       () => 'Each one must be different.',
      correct_choice_missing:  () => 'Mark the correct choice. The accepted answer has to be one of the choices.',
      accepted_answer_missing: () => 'Type the accepted answer.',
      aliases_too_many:        (info: { maxAliases: number }) => `Use up to ${info.maxAliases} other spellings.`,
      finale_duplicate:        () => 'Only one card can be the grand finale. Untick the others.',
    },
    // ── Actions ──
    /** Goes back to step 1. */
    backBtn:         'Choose another file',
    /** Save button. */
    saveBtn:         (n: number) => `Save ${n} card${n === 1 ? '' : 's'}`,
    /** Next to the Save button while a card still has something to fix. */
    saveBlocked:     'Fix the cards marked above to save the deck.',
    /** Confirm dialog before saving. */
    confirmTitle:    (n: number) => `Save these ${n} card${n === 1 ? '' : 's'}?`,
    confirmBody:     (labels: string) =>
                       `This adds cards ${labels} to this game, each with its own number, and turns on Card Draw. A deck can only be imported once into a game. You can still edit each question afterwards.`,
    confirmCancel:   'Keep checking',
    confirmSave:     'Save cards',
    /** Save button while the request is in flight. */
    saving:          'Saving…',
    /** Confirmation once the deck is saved. */
    saved:           (n: number) => `${n} card${n === 1 ? '' : 's'} imported`,
    /** The deck could not be saved, and the server gave no reason. */
    saveFailed:      "Couldn't save the cards. Nothing was saved. Please try again.",
    /** Confirm dialog before leaving a preview. */
    discardTitle:    'Discard this import?',
    discardBody:     'The changes you made here will be lost. Nothing has been saved.',
    discardCancel:   'Keep editing',
    discardAgree:    'Discard',
    /** Server refusals. */
    refused: {
      /** A card is missing something, or the numbers are not the deck's. */
      invalid:  "Some cards aren't ready, so nothing was saved. Check each card and try again.",
      /** The game already has questions or cards. */
      notEmpty: 'This game already has questions, so nothing was saved. A deck can only be imported into a new game with no questions.',
    },
  },

  /**
   * Card Draw on a player's phone — the web player page (GamePlay.tsx) and
   * the mobile player screen (app/game/[id].tsx). One card at a time, driven
   * by the host. Nothing here ever states a correct answer.
   * Wording must be identical on both platforms — always read these keys.
   */
  cardDrawPlay: {
    /** The player has joined and the host has not started the game. */
    lobbyTitle:      "You're in",
    lobbyBody:       'The game will begin when the host starts it.',
    /** The game is live and no card is in play. */
    waitingTitle:    'Waiting for the next card',
    waitingBody:     'The host is drawing a card. The question will appear here.',
    /** Above the question: the number printed on the card in play. `label` is two digits, e.g. "07". */
    cardLabel:       (label: string) => `Card ${label}`,
    /** Under the answer controls of an open card. */
    passBtn:         'Pass on this card',
    /** Asked before a pass is sent: it cannot be taken back. */
    passConfirm:     "Pass on this card? You can't answer it afterwards.",
    passConfirmBtn:  'Yes, pass',
    passCancelBtn:   'Keep answering',
    /** The answer is on its way to the server. */
    sending:         'Sending…',
    /** The receipt: the player's answer is recorded and the card is still open. */
    sentTitle:       'Answer sent',
    sentBody:        'Waiting for everyone else. The host will lock answers soon.',
    /** The receipt for a pass. */
    passedTitle:     'You passed',
    /** The host locked answers. */
    lockedTitle:     'Answers are locked',
    lockedBody:      'Waiting for the host to reveal this card.',
    /** Label above what the player sent. */
    yourAnswer:      'Your answer',
    /** Shown in place of an answer when the player passed or sent nothing in time. */
    noAnswer:        'No answer sent',
    /** The host revealed the card: the player's own award for it. */
    awardPoints:     (points: number) => `+${points} ${points === 1 ? 'point' : 'points'}`,
    awardNone:       'No point for this card',
    /**
     * The player's own running total, shown only once a card is revealed. It
     * says "so far" so it is not read as what this one card was worth.
     */
    total:           (points: number) => `Your total so far: ${points} ${points === 1 ? 'point' : 'points'}`,
    revealedBody:    'Waiting for the host to draw the next card.',
    // ── Standings, under a revealed card ──
    /** Heading of the standings on a player's phone. */
    standingsTitle:  'Standings',
    /** A player's total in the standings. */
    standingsPoints: (points: number) => `${points} ${points === 1 ? 'pt' : 'pts'}`,
    /** Beside the player's own name in the standings. */
    standingsYou:    'You',
    /** Read aloud for one line of the standings. */
    standingsLine:   (rank: number, name: string, points: number) =>
                       `${rank}. ${name}, ${points} ${points === 1 ? 'point' : 'points'}`,
    /** The answer did not reach the server. */
    sendFailedTitle: "Your answer wasn't sent",
    sendFailedBody:  'Check your connection, then try again.',
    retryBtn:        'Try again',
    /** The phone has lost its live connection to the game. */
    reconnecting:    'Reconnecting…',
    /** The host finished the game; the results page is about to open. */
    finishedTitle:   'Game over',
    finishedBody:    'Opening the results…',
    // ── Prediction cards ──
    /** Stands in for the featured player's name when it cannot be shown. */
    featuredFallback: 'the featured player',
    /** Above the choices, for everyone except the featured player. */
    predictGuessHint: (name: string) => `What will ${name} pick? Choose one.`,
    /** The featured player's first choice. */
    predictOwnTitle:  'Your answer',
    predictOwnHint:   'Pick your own answer.',
    /** The featured player's second choice. */
    predictOthersTitle: 'Your prediction',
    predictOthersHint:  'Which answer will most of the others guess?',
    /** Sends the featured player's two choices together. */
    predictSubmitBtn: 'Lock in both',
    /** Label above the featured player's second choice once it is sent. */
    yourPrediction:   'Your prediction',
    /** Under a revealed prediction card: how the featured player scores on it. */
    predictScoreFeatured: 'You score on this card when your prediction is the most popular guess among the other players.',
    /** Under a revealed prediction card: how everyone else scores on it. */
    predictScoreGuesser: (name: string) => `You score on this card when your guess matches ${name}'s own answer.`,
    // ── Dare and story cards ──
    /** Under the card's text while it is being performed: nothing to do on the phone. */
    performHints: {
      dare:  'The player who drew this card does the dare. Nothing to answer on your phone.',
      story: 'The player who drew this card tells the story. Nothing to answer on your phone.',
    },
    performWaitingTitle: 'Watch the table',
    performWaitingBody:  'The host scores it from 1 to 5 when it is done.',
    /** Once the host has awarded the card: who performed it. */
    performedBy:     (name: string) => `${name} drew this card.`,
    performedByYou:  'You drew this card.',
    // ── The grand finale ──
    /** Every regular card is done and the host has not started the finale yet. */
    finaleSoonTitle: 'Every card has been played',
    finaleSoonBody:  'Scores are locked. The grand finale is next.',
    /** Under the finale question: nothing to do on the phone. */
    finaleBody:      'Answer out loud. Nothing to send from your phone.',
  },

  /**
   * Card Draw on the host's shared screen — the web admin live view and the
   * mobile admin live screen. Everything shown follows the server's round:
   * the number grid, the card in play, who has answered, then the results
   * board. Nothing here ever states a correct answer.
   * Wording must be identical on both platforms — always read these keys.
   */
  cardDrawHost: {
    /** No card is in play: above the number grid. */
    drawTitle:       'Draw a card',
    drawBody:        'Tap the number on the card to open it for everyone.',
    /** Every card has been played. The game still waits for Finish. */
    allPlayedTitle:  'Every card has been played',
    allPlayedBody:   'Finish the game to show the final results.',
    /** Accessible names of a number in the grid. `label` is two digits, e.g. "07". */
    openCardLabel:   (label: string) => `Open card ${label}`,
    playedCardLabel: (label: string) => `Card ${label}, already played`,
    /** Small tag on a number that has been played. */
    playedTag:       'Played',
    /** Beside the grid's heading: how many of the cards that are drawn are still to play. */
    cardsLeft:       (left: number, total: number) => `${left} of ${total} ${total === 1 ? 'card' : 'cards'} left`,
    /** The room code, for a player who needs to get back in. */
    roomCode:        'Room code',
    /** How many players have answered the card in play, e.g. "4 of 5 answered". */
    answered:        (count: number, players: number) => `${count} of ${players} answered`,
    /** Beside a player's name while a card is open or locked. */
    answeredTag:     'Answered',
    waitingTag:      'Waiting',
    /** Beside a player's name once answers are locked and they sent nothing. */
    noAnswerTag:     'No answer',
    noPlayers:       'No players have joined yet.',
    /** Stops answers for the card in play. */
    lockBtn:         'Lock answers',
    /** Shown before locking while some players have not answered. */
    lockWarnTitle:   (missing: number) =>
      `${missing} ${missing === 1 ? "player hasn't" : "players haven't"} answered`,
    lockWarnBody:    "Locking now counts them as passes. It can't be undone.",
    lockConfirmBtn:  'Lock anyway',
    lockCancelBtn:   'Keep waiting',
    /** Answers are locked and not yet shown. */
    lockedTitle:     'Answers are locked',
    lockedBody:      'Reveal when everyone is ready to see the answers.',
    /** Shows every answer and the points for this card. */
    revealBtn:       'Reveal',
    /** The results board for a revealed card. */
    boardTitle:      'Results for this card',
    colRank:         'Rank',
    colPlayer:       'Player',
    colAnswer:       'Answer',
    colCard:         'This card',
    colTotal:        'Total',
    /** In the Answer column when the player passed or sent nothing in time. */
    noAnswer:        'No answer',
    /** Points for this card, e.g. "+1" or "0". */
    pointChange:     (points: number) => (points > 0 ? `+${points}` : '0'),
    /** Under the board: the official answers are kept for the end of the game. */
    keyNote:         'Correct answers are shown in the final results.',
    /** Puts the revealed card away and goes back to the numbers. */
    drawNextBtn:     'Draw next',
    /** Heading of the totals shown beside the number grid. */
    standingsTitle:  'Standings',
    points:          (points: number) => `${points} ${points === 1 ? 'pt' : 'pts'}`,
    /** Ends the game. Offered between cards and on a revealed card. */
    finishBtn:       'Finish game',
    finishTitle:     'Finish the game?',
    finishBody:      "Players will see the final results. It can't be undone.",
    /** Finishing while some cards were never played. */
    finishEarlyBody: (unplayed: number) =>
      `${unplayed} ${unplayed === 1 ? "card hasn't" : "cards haven't"} been played. Players will see the final results now. It can't be undone.`,
    finishConfirmBtn: 'Finish game',
    finishCancelBtn:  'Keep playing',
    /** A host action got no answer from the server. */
    actionFailed:    "That didn't go through. Check the connection and try again.",
    /** The screen has lost its live connection to the game. */
    reconnecting:    'Reconnecting…',
    // ── Prediction cards ──
    /** Stands in for the featured player's name when it cannot be shown. */
    featuredFallback: 'The featured player',
    /** Under the prompt while a prediction card is open or locked. */
    predictionAbout: (name: string) => `Everyone is guessing ${name}'s answer. ${name} also predicts the top guess.`,
    /** Beside the featured player's name in the list of who has answered. */
    featuredTag:     'Featured',
    /** Shown before locking a prediction card the featured player has not answered. */
    voidWarnTitle:   (name: string) => `${name} hasn't answered`,
    voidWarnBody:    "This card can't be scored without their answer. Keep waiting, or void the card: nobody gets a point. It can't be undone.",
    voidConfirmBtn:  'Void card',
    /** The results of a voided prediction card. */
    voidedTitle:     'Card voided',
    voidedBody:      (name: string) => `${name} didn't answer, so nobody scores on this card.`,
    /** The featured player's own answer, shown once the card is revealed. */
    predictionChose: (name: string) => `${name} chose`,
    /** The featured player's prediction of the top guess. */
    predictionPredicted: (name: string) => `${name} predicted the group would say`,
    /** How the other players guessed. */
    predictionTallyTitle: 'What the group guessed',
    /** Small tag on the most guessed choice, or on each choice level at the top. */
    predictionTopTag: 'Top guess',
    /** In place of the counts when no other player guessed. */
    predictionNoGuesses: 'Nobody else guessed.',
    /** The Answer column on the featured player's line. */
    predictionFeaturedAnswer: (answer: string, predicted: string) => `Chose ${answer} · predicted ${predicted}`,
    // ── Dare and story cards ──
    /** Under the card's text: who performs it. */
    performAbout: {
      dare:  'The player who drew this card does the dare.',
      story: 'The player who drew this card tells the story.',
    },
    performPickTitle: 'Who drew this card?',
    performPickHint:  'Choose the player, then score the performance.',
    /** Accessible name of one player's button in that list. */
    performPickLabel: (name: string) => `${name} drew this card`,
    /** Heading above the five score buttons. `name` is the chosen player. */
    scoreTitle:      (name: string) => `Score ${name}`,
    /** Above the score buttons before a player is chosen. */
    scoreNeedsPlayer: 'Choose who drew this card first.',
    /** Accessible name of one score button, e.g. "4 points, Highly entertaining". */
    scoreBtnLabel:   (points: number, label: string) => `${points} ${points === 1 ? 'point' : 'points'}, ${label}`,
    /** The separate button for a player who passes on the card. */
    passBtn:         'Pass',
    passBtnNote:     '0 points',
    /** The confirmation shown before an award is saved. */
    confirmTitle:    'Save this score?',
    confirmSaveBtn:  'Save score',
    confirmChangeBtn: 'Change',
    /** Save button while the request is in flight. */
    confirmSaving:   'Saving…',
    /** The award could not be saved, and the server gave no reason. */
    awardFailed:     "Couldn't save the score. Nothing was saved. Please try again.",
    /** Heading of the award shown on the board once it is saved. */
    awardedTitle:    (name: string) => `${name} scored`,
    /** On the results board, in the answer column of the player who performed the card. */
    performedTag:    'Drew this card',
    /** On the results board, in the answer column of everyone else. */
    notPerformedMark: '—',
    // ── The grand finale ──
    /** The finale card's place on the number grid. `label` is two digits, e.g. "18". */
    finaleCardLabel: (label: string) => `Card ${label}, the grand finale. Locked until every other card is played.`,
    /** Small tag on that number. */
    finaleTag:       'Finale',
    /** Replaces "Draw next" on the last regular card when the deck has a finale. */
    finaleContinueBtn: 'Continue to the grand finale',
    /** Every regular card has been played and put away. */
    finaleReadyTitle: 'Every card has been played',
    finaleReadyBody: 'Scores are locked. Start the grand finale when everyone is ready.',
    /** Above the standings once scores are locked. */
    scoresLocked:    'Scores are locked',
    finaleStartBtn:  'Start Grand Finale',
    finaleStarting:  'Starting…',
    /** The finale could not be started, and the server gave no reason. */
    finaleStartFailed: "Couldn't start the grand finale. Please try again.",
    /** Under the finale question on the host screen. */
    finaleHostNote:  'Everyone answers out loud, the host too. Nothing is scored.',
    finaleRevealBtn: 'Reveal Final Standings',
    finaleRevealing: 'Revealing…',
  },

  /**
   * Coming back to a Card Draw game as the same player — the join screens on
   * web and mobile, the host's lobby and live screen on both, and the
   * server's refusals. A name alone never brings a player back: it takes a
   * code that only the host can make.
   * Wording must be identical on both platforms — always read these keys.
   */
  cardDrawRejoin: {
    // ── Server refusals ──
    /** Someone typed a name a player of this game already has, with no code. */
    nameInUse:       'That name is already in this game. If it is you, ask the host for a rejoin code. If not, go back and choose a different name.',
    /** The code was wrong, already used, too old, or tried too many times. */
    codeRefused:     "That rejoin code didn't work. Ask the host for a new one.",
    gameOver:        'This game is over.',
    playerNotFound:  "That player isn't in this game.",
    // ── The join screen ──
    /** Heading once a taken name was typed. */
    title:           'Already in this game?',
    /** Label and placeholder of the code field. */
    codeLabel:       'Rejoin code',
    codePlaceholder: '6-digit code',
    /** Sends the name and the code. */
    rejoinBtn:       'Rejoin',
    rejoining:       'Rejoining…',
    /** Nothing typed in the code field. */
    enterCode:       'Enter the rejoin code from the host.',
    // ── The host's screen ──
    /** Opens the list of players. */
    helpBtn:         'Player lost their place?',
    dialogTitle:     'Let a player back in',
    dialogBody:      'Choose the player. On their phone they open the join page, type the same name, and enter the code shown here.',
    /** Accessible name of a player's button. */
    makeCodeLabel:   (name: string) => `Make a rejoin code for ${name}`,
    /** Above the code. */
    codeFor:         (name: string) => `Rejoin code for ${name}`,
    codeNote:        'Works once, for 10 minutes. Tell only that player.',
    /** Goes back to the list of players. */
    anotherBtn:      'Choose another player',
    closeBtn:        'Done',
    making:          'Making a code…',
    /** The code could not be made, and the server gave no reason. */
    failed:          "Couldn't make a rejoin code. Please try again.",
    noPlayers:       'Nobody has joined yet.',
  },

  /**
   * Join-code choice step — shown after the run-mode screen and before the
   * "Ready to Go!" success screen, on BOTH web and mobile. The code input
   * starts blank — leaving it blank keeps the game's auto-assigned code;
   * a typed code is saved via the existing PATCH /games/:id.
   * Also carries a "Quiz title" field (pre-filled with the game's topic) so the
   * host can rename the quiz in the same PATCH. Blocked-content errors reuse
   * COPY.contentFilter.accessCode (code) and COPY.contentFilter.gameTopic
   * (title); an empty title reuses COPY.admin.renameEmpty.
   * Wording must be identical on both platforms — always read these keys.
   */
  joinCode: {
    /** Screen title. */
    title:        'Choose your join code',
    /** Subtitle beneath the title. */
    subtitle:     "Players type this code to join your game. Pick something they'll remember.",
    /** Label above the quiz-title input, shown above the code input. */
    titleLabel:   'Quiz title',
    /** Label above the code input. */
    inputLabel:   'Player join code',
    /** Helper text beneath the input once the host starts typing a code. */
    helper:       '4–12 letters or numbers. No spaces.',
    /** Helper text beneath the input while it is empty — names the auto-assigned code that will be kept. */
    blankHelper:  (code: string) => `Leave blank to use ${code}`,
    /** Continue button. */
    continueBtn:  'Continue',
    /** Field-level error for a code that fails the 4–12 A–Z 0–9 format. */
    invalidError: 'Use 4–12 letters and numbers only.',
    /** Field-level error when another game already uses the code (409 code_taken). */
    takenError:   "That code's taken — try another.",
  },

  /**
   * "Ready to go live" confirmation — the final screen before a host starts
   * the game, on BOTH web and mobile. Replaces the old "Ready to Go!" success
   * screen. Title and button labels are identical on both platforms; only the
   * host-and-play mode description differs (web mentions the standings).
   */
  readyToGoLive: {
    /** Screen title — identical on web and mobile. */
    title:            'Ready to go live',
    /**
     * Dynamic subtitle: `{category} — {n} questions imported from {source}.`
     * `source` is a display name, e.g. "Gemini AI" or "Open Trivia Database".
     */
    subtitle:         (category: string, count: number, source: string) =>
                        `${category} — ${count} question${count === 1 ? '' : 's'} imported from ${source}.`,
    /** Label above the join-code value in the summary row. */
    joinLabel:        'Players join with',
    /** Link that returns to the Choose-join-code step. */
    editLink:         'Edit',
    /** Link that returns to the run-mode choice step. */
    changeLink:       'Change',
    /** Host & play mode description — both platforms. */
    hostPlayDesc:     "You'll answer from your own screen and appear in the standings.",
    /** Host-only mode description — both platforms. */
    hostOnlyDesc:     "You won't appear in the standings.",
    /** Secondary button — opens the question list. */
    reviewBtn:        'Review questions',
    /** Primary button — starts the game. Identical on both platforms. */
    goLiveBtn:        'Go Live',
  },

  /**
   * Player gameplay strings — shown to players while they answer questions.
   * Both platforms must use these keys so wording stays in sync.
   *
   * Notes on capitalisation:
   *   • Web hint labels are wrapped in CSS `uppercase` — sentence-case values
   *     here display correctly on both platforms.
   *   • Mobile hint labels use `textTransform: 'uppercase'` in StyleSheet —
   *     same rule applies.
   *   • Web action buttons marked with ↑ use CSS `uppercase`; raw string is
   *     sentence-case so web display is unchanged.
   */
  gameplay: {
    // ── Instructional hint labels ──────────────────────────────────────────
    /** Shown above multi-select choices. */
    hintSelectAll:   'Select all that apply',
    /** Shown above ordering items before submission. */
    hintArrangeOrder: 'Drag to put in the correct order',
    /** Shown above image-recognition text input. */
    hintTypeBelow:   'Type your answer below',
    /** Shown beneath an image when its Commons licence requires attribution. */
    imageCredit:     'Image credit: {credit} · {license}',
    /** Shown inside the image-hotspot tappable area before the player taps. */
    hintTapImage:    'Tap to mark your answer',
    /**
     * Shown above the mobile matching board (two-column tap UI).
     * The web matching UI uses a dropdown and shows hintMatchBoard instead.
     */
    hintMatchPairs:  'TAP LEFT THEN RIGHT TO MATCH',
    /** Shown as helper text inside the web matching board (dropdown UI). */
    hintMatchBoard:  'Match each item on the left with its answer on the right.',

    // ── Submit / confirm buttons ───────────────────────────────────────────
    /** Write-in and image-recognition answer submit button. */
    btnLockItIn:        'Lock It In',
    /** Short-response (AI-graded) submit button. */
    btnSubmitAnswer:    'Submit answer →',
    /** Ordering question submit button. */
    btnLockInOrder:     'Lock in order →',
    /** Matching question submit button. */
    btnLockInMatches:   'Lock In Matches',
    /** Image-hotspot confirm-location button. */
    btnConfirmLocation: 'Confirm location →',

    // ── Loading / pending states ───────────────────────────────────────────
    /** Spinner label while a standard answer is being submitted. */
    pendingSubmitting: 'Submitting…',
    /** Spinner label while a short-response answer is being AI-graded. */
    pendingGrading:    'Grading with AI…',
    /**
     * Heading shown when the player is in the game but the host has not yet
     * added any questions. The screen polls automatically (10 s refetch).
     * Both platforms must use this key.
     */
    noQuestionsTitle: 'Questions loading soon',
    /**
     * Body text shown beneath noQuestionsTitle.
     * Both platforms must use this key.
     */
    noQuestionsBody:  "The host hasn't added questions yet — this page checks automatically.",

    /**
     * Error card shown when the game cannot be loaded (the game was ended or
     * removed, or the session is no longer valid). Distinct from noQuestions,
     * which is the "waiting for the host" state. Both platforms must use these.
     */
    errorLoadTitle: "Couldn't load this game",
    errorLoadBody:  'This game may have ended or is no longer available. Head back and try joining again.',

    /** Shown when the player submits answers too quickly (server 429). Both platforms. */
    answerRateLimitError: 'Too many answer submissions. Please slow down.',

    // ── True/False button labels ───────────────────────────────────────────
    /** Label on the True button. Sentence-case; platforms apply styling. */
    tfTrue:  'True',
    /** Label on the False button. Sentence-case; platforms apply styling. */
    tfFalse: 'False',

    // ── Post-answer feedback ───────────────────────────────────────────────
    /** Shown when the player answered correctly. */
    feedbackCorrect: 'Correct!',
    /**
     * Shown when the player answered incorrectly.
     * Web: used inline, immediately followed by the points value on the same line
     *      (e.g. "Not quite — 0 pts").  The trailing em dash is intentional.
     * Mobile: used as a standalone FeedbackCard title; the trailing em dash is
     *         a known structural difference flagged for review.
     */
    feedbackWrong:   'Not quite —',
    /**
     * Standalone-heading form of feedbackWrong, without the trailing em dash.
     * Used as the wrong-answer heading of the host result popup on web
     * (NextQuestionPrompt) and mobile (admin live screen). Inline feedback
     * keeps using feedbackWrong.
     */
    feedbackWrongHeading: 'Not quite',
    /**
     * Neutral replacement for AI grader feedback. The API server substitutes
     * this for the grader's sentence whenever that sentence would reveal the
     * correct answer during an active game. Web and mobile render whatever
     * `feedback` the submit-answer response carries, so both platforms show
     * this text verbatim when the substitution happens.
     */
    feedbackNeutral: 'Your answer has been graded.',
    /**
     * "Next question" navigation button text.
     * Web button has CSS `uppercase` — sentence-case value displays correctly.
     */
    feedbackNext:       'Next →',
    /**
     * "See results" navigation button text (last question).
     * Web button has CSS `uppercase` — sentence-case value displays correctly.
     */
    feedbackSeeResults: 'See results →',
    /**
     * Suffix appended directly to the time-taken value in post-answer feedback
     * (e.g. "8.2s"). No leading space.
     */
    feedbackSecondsSuffix: 's',
    /**
     * Label preceding the player's running total in post-answer feedback
     * (e.g. "Total: 340").
     */
    feedbackTotalLabel: 'Total:',
    /** Pulsing hint shown below the question while waiting for the player to answer. */
    clockHint: "Tap your answer — the clock's ticking",
    /** Placeholder for the single-line write-in answer input. Both platforms. */
    answerPlaceholder: 'Type your answer',
    /** Placeholder for the multi-line short-response answer input (mobile). */
    answerPlaceholderMultiline: 'Your answer...',
    /** Alt text / accessibility labels for question images. Both platforms. */
    imageAlt:         'Question image',
    hotspotImageAlt:  'Tap the correct location',
    /** Link to the fact-check source shown in post-answer feedback (web). */
    sourceLink:       'Source ↗',
    /** Placeholder of the right-hand dropdown on the web matching board. */
    matchWithPlaceholder: 'Match with…',
    /** Lines on the all-done card. */
    allDoneScore:     (score: number) => `You finished with ${score} points`,
    allDoneRank:      (rank: number) => ` · Rank #${rank}`,
    /** Alert title when the content filter rejects a typed answer (mobile). */
    answerRejectedTitle: 'Answer not submitted',
    /**
     * Suffix appended after the player's score in the compact gameplay header
     * (e.g. "4/10 · 150 pts"). Used on both web and mobile.
     */
    scorePtsSuffix: 'pts',

    // ── All-questions-answered state ───────────────────────────────────────
    /**
     * Heading shown when the player has answered all questions.
     * Stored in all-caps as on web (no CSS transform on that element).
     */
    allDoneTitle: "THAT'S A WRAP!",
    /** Sub-text shown while waiting for other players to finish. */
    allDoneSub:   'Watch the leaderboard — other players are still answering.',
    /**
     * Primary CTA button in the all-done state.
     * Web button has CSS `uppercase` — sentence-case value displays correctly.
     */
    allDoneViewResults: 'View results',
    /** Secondary CTA button in the all-done state (web). */
    allDoneBackToLobby: 'Back to Lobby',

    // ── Skip (defer) a question ───────────────────────────────────────────────
    /** Inline button to defer the current question to the end of the queue. */
    skipBtn:          'Skip this question',
    /** Title of the player skip-confirmation dialog. */
    skipDialogTitle:  'Skip this question?',
    /** Body of the player skip-confirmation dialog. */
    skipDialogBody:   'You can come back and answer it with the Back button while the game is live.',
    /** Cancel action in the player skip dialog. */
    skipDialogGoBack:    'Go back',
    /** Confirm action in the player skip dialog. */
    skipDialogConfirm:   'Skip for now',

    // ── Moving between questions ──────────────────────────────────────────
    /**
     * "Q3 of 10" indicator beside the Back/Forward chevrons on the player
     * screen (web and mobile). n is 1-based; total is the game's question count.
     */
    questionIndicator: (n: number, total: number) => `Q${n} of ${total}`,
    /** Label above a previously skipped question the player has come back to; it is answerable again. */
    skippedEarlier:    'You skipped this earlier — you can still answer it',
    /** Title of the error shown when an answer cannot be submitted (toast on web, alert on mobile). */
    submitErrorTitle:  'Could not submit answer',
    /** Body of that error. */
    submitErrorBody:   'Please try again.',

    // ── Mobile answer controls ─────────────────────────────────────────────
    /** Multiple-choice confirm button ("Confirm: Paris"). */
    confirmSelected:   (choice: string) => `Confirm: ${choice}`,
    /** Multi-select confirm button ("Confirm 2 selections"). */
    confirmSelections: (n: number) => `Confirm ${n} selection${n === 1 ? '' : 's'}`,
    /** Slider submit button ("Submit: 42km"). `unit` is appended as-is (no separator). */
    submitValue:       (value: string | number, unit: string) => `Submit: ${value}${unit}`,
    /** Placeholder for the write-in input (mobile) and web answer input. */
    answerPlaceholderShort: 'Your answer…',
    /** "+{n} pts" line in post-answer feedback (mobile). */
    feedbackPointsLine: (earned: number) => `+${earned} pts`,
    /** " · 8.2s" time-taken suffix in post-answer feedback (mobile). */
    timeTakenSuffix:   (seconds: string | number) => ` · ${seconds}s`,
    /** "{n} pts" question meta line (mobile player and host screens). */
    ptsLine:           (pts: number | null | undefined) => `${pts} pts`,
    /** Leave-game confirmation (mobile). */
    leaveTitle:        'Leave game?',
    leaveBody:         "You'll lose your progress on the current question. You can rejoin with a room code.",
    leaveStay:         'Stay',
    leaveConfirm:      'Leave',
    /** Shown while the game has no questions to play yet (it has not started). Both platforms. */
    waitingHostTitle:  'Waiting for the host',
    waitingHostBody:   'The quiz will appear here when the host starts the game.',
    /** Quiz-complete modal (mobile). */
    quizCompleteTitle: 'Quiz complete!',
    quizCompleteBody:  "You've reached the end of the game and answered all the questions in this quiz.",
  },

  /**
   * AI question generation strings — host-facing.
   * Both platforms must use these keys so wording stays in sync.
   */
  aiGenerate: {
    /** Validation error when the topic field is blank (mobile generate panel). */
    topicRequired: 'Topic is required',
    /** Validation error for the question-count field (mobile generate panel). */
    amountRange: 'Enter a number between 1 and 20',
    /** Bulk-generate dialog / sheet. Both platforms. */
    title:              'Generate Questions with AI',
    topicLabel:         'Topic',
    topicPlaceholder:   'e.g. 90s Pop Music',
    difficultyLabel:    'Difficulty',
    amountLabel:        'Number of questions (1–20)',
    generatingLong:     'Generating… this may take a moment',
    generateBtn:        'Generate',
    /** Result lines after a bulk generation (mobile). */
    addedResult:        (n: number) => `${n} question${n === 1 ? '' : 's'} added`,
    discardedResult:    (n: number) => `${n} discarded (invalid or duplicate)`,
    /** Fallback errors when the API response carries no message (mobile). */
    failed:             'Generation failed',
    formFailed:         'AI generation failed — try again',
    rateLimited:        'AI rate limit reached — wait a moment and try again.',
    requestFailed:      'Request failed',
    requestRateLimited: 'Rate limit reached — wait a moment and try again.',
    importFailed:       'Import failed',
    /**
     * Shown to the host when Gemini's built-in safety filter blocks the
     * requested topic entirely (finishReason === "SAFETY" or promptFeedback
     * blockReason set). The topic is not repeated in the message because it
     * may itself be the reason for the block.
     */
    safetyBlock: "This topic couldn't be generated — it may contain content that can't appear in a trivia game. Please try a different topic or rephrase it.",

    /**
     * Shown when EVERY question in a Gemini batch was removed by the content
     * filter before saving. Returned as HTTP 422 with code "content_filtered_all".
     * Tone is neutral — the host did nothing wrong, the AI produced the content.
     * Displayed as a destructive toast on web and as setAiError/setSetupError on mobile.
     */
    contentFilteredAll:
      "None of the questions could be saved — they contained content that can't be used in a trivia game. Please try a different topic.",

    /**
     * Shown when SOME (but not all) questions in a Gemini batch were removed
     * by the content filter. The server calls this function and embeds the
     * formatted string in the "contentFilteredMessage" field of the success
     * response body so both clients read a pre-formatted string from the API.
     * Displayed as a destructive toast on web and alongside the success count on mobile.
     */
    contentFilteredPartial: (saved: number, removed: number): string =>
      `${removed} of ${saved + removed} question${(saved + removed) === 1 ? '' : 's'} were removed because they contained content that can't be used. ${saved} question${saved === 1 ? '' : 's'} saved.`,
  },

  /**
   * Content filtering strings — shown when a user-submitted field is blocked
   * because it contains a slur or hate-speech term.
   *
   * IMPORTANT: both platforms must surface these strings from the server
   * response body (err.data.error / res.json().error), not from a raw thrown
   * error or its message property.  The server always sends the exact string
   * from this object so phrasing stays consistent across web and mobile.
   *
   * Each message tells the user their text cannot be used and to try different
   * wording.  It does NOT quote the flagged word, does NOT identify which word
   * triggered the filter, and uses neutral tone so an innocent false-positive
   * does not feel like an accusation.
   */
  contentFilter: {
    /**
     * Shown when a player's chosen display name is blocked at login.
     * Set as an inline field-level error beneath the name input — do not use
     * a toast for this case (the user needs to correct the field directly).
     */
    playerName:
      "This name can't be used here. Please choose a different name.",
    /**
     * Shown when a host's question text or answer options are blocked on
     * create or edit.  Displayed as a destructive toast on both platforms.
     */
    questionContent:
      "One or more fields contain text that can't be used in a question. Please change your wording and try again.",
    /**
     * Shown when a host's game title (topic) is blocked on create or update.
     * Displayed as a destructive toast on both platforms, and as the
     * field-level error under the title input on the join-code step.
     */
    gameTopic:
      "This game title can't be used. Please choose a different title.",
    /**
     * Shown when a host's custom player join code is blocked on game create
     * or update. Displayed wherever the host edits the code.
     */
    accessCode:
      "This join code can't be used. Please choose a different code.",
    /**
     * Shown when a player's free-text answer is blocked on submission.
     * Displayed as a destructive toast on web and an Alert on mobile.
     */
    playerAnswer:
      "This answer can't be submitted. Please try different wording.",
    /**
     * Shown when the optional free-text note in a content report is blocked.
     * Displayed inline in the report form on both platforms.
     */
    reportNote:
      "Your note contains content that can't be submitted. Please change your wording.",
  },

  /**
   * Player results-screen strings — shown after the game ends.
   * Both platforms must use these keys so wording stays in sync.
   */
  results: {
    /**
     * Page header label above the game topic.
     * Both platforms apply `textTransform: 'uppercase'` via CSS / StyleSheet,
     * so the sentence-case value here renders correctly on both.
     */
    headerLabel: 'Final Scores',
    /** Title of the collapsible question-breakdown section. */
    breakdown:   'Question-by-Question Breakdown',
    /** Player sign-out confirmation on the results screen (mobile). */
    signOutTitle:   'Sign out?',
    signOutBody:    "You'll need to rejoin with a room code to play again.",
    signOutConfirm: 'Sign out',
    signOutCancel:  'Cancel',
    /** Numbered pill at the top-left of each question card in the breakdown ("Q1", "Q2", …). */
    questionBadge: (n: number) => `Q${n}`,
    /**
     * "Your answer" label in the per-question answer detail.
     * Both platforms apply `textTransform: 'uppercase'` via CSS / StyleSheet.
     */
    yourAnswer:    'Your answer',
    /**
     * "Correct answer" label in the per-question answer detail.
     * Both platforms apply `textTransform: 'uppercase'` via CSS / StyleSheet.
     */
    correctAnswer: 'Correct answer',
    /** Shown in place of an answer detail when the player skipped a question. */
    unanswered:    "You didn't answer this question.",
    /** Shown in its place for a Card Draw card nobody was scored on: one that was voided, or never drawn. */
    cardNotScored: "This card wasn't scored.",
    /** Shown in its place for a dare or story card this player did not draw. */
    cardPerformedByOther: 'Only the player who drew this card could score on it.',
    /** Shown for a dare or story card this player drew and passed on. */
    cardPerformedNoPoint: 'You drew this card. Pass: 0 points.',
    /** Shown for a dare or story card this player drew: what the host gave. `label` is what that score stands for. */
    cardPerformedPoints: (points: number, label: string) =>
      `You drew this card. The host gave you ${points} ${points === 1 ? 'point' : 'points'}: ${label}.`,
    /** Status label shown in the per-question breakdown when the player skipped a question (blank answer recorded). */
    skipped:       'Skipped',
    /**
     * Primary footer action button.
     * Web: "Play again" (navigates to lobby).
     * Mobile was "Back to Lobby" — aligned to web text in this pass.
     */
    playAgain:   'Play again',
    /** Generic "back to lobby" label — used in gameplay all-done and wherever needed. */
    backToLobby: 'Back to Lobby',
    /** Loading spinner label while results fetch is in flight. */
    loadingResults: 'Loading results…',
    /** Error state message when results cannot be fetched. */
    couldNotLoad:   'Could not load results.',
    /** Retry link text in the error state. */
    tryAgain:       'Try again',
    /**
     * Bridge button shown on mobile results when the same host has another game
     * that is live or waiting. Tapping it takes the player directly into that game.
     */
    nextGameLive:   'Next game is live — join →',
    /** Sub-text under couldNotLoad (mobile). */
    loadFailedBody: 'Something went wrong fetching the game results.',
    /** "{q} question(s) · {p} player(s)" header meta (mobile). */
    headerMeta:     (questions: number, players: number) =>
                      `${questions} question${questions === 1 ? '' : 's'} · ${players} player${players === 1 ? '' : 's'}`,
    /** Host summary banner (mobile, admins only). */
    hostSummaryLabel: 'HOST SUMMARY',
    playersLabel:   'players',
    avgScoreLabel:  'avg score',
    hardestLabel:   (pct: number | null) => `hardest · ${pct}% correct`,
    /** "{correct}/{total} correct" accuracy line. */
    correctOf:      (correct: number, total: number) => `${correct}/${total} correct`,
    /** Empty leaderboard (mobile). */
    noScores:       'No scores to show yet',
    /** Tag appended after the current player's own name on the leaderboard. Both platforms. */
    youTag:         '(you)',
    /** " · 62% got it right" suffix on the per-question meta line. Both platforms. */
    gotItRightSuffix: (pct: number) => ` · ${pct}% got it right`,
    /** Share button and share-sheet text. */
    shareBtn:       'Share results',
    /** Share text when the viewer did not play. Both platforms. */
    shareFallback:  (topic: string) => `Check out the results for "${topic}" trivia!`,
    copyFailed:     'Could not copy to clipboard',
    copiedTitle:    'Copied!',
    copiedBody:     'Your results were copied to the clipboard.',
    shareTitle:     'Share',
  },
  /**
   * Content reporting flow — available to players on in-game and results screens.
   * Apple App Store guideline 1.2 requires a visible report mechanism plus a
   * stated review commitment; confirmBody fulfils the commitment requirement.
   * Both platforms must use these keys — do not inline strings in screens.
   */
  report: {
    /** Label on the trigger button shown to players. */
    button: 'Report',
    /** Title of the report form dialog / modal. */
    title: 'Report content',
    /** Instructional subtitle above the reason selector. */
    subtitle: "What's the problem?",
    /** Placeholder for the optional free-text note field. */
    notePlaceholder: 'Add details (optional)',
    /** Primary submit button label. */
    submit: 'Submit report',
    /** Submit button while the report is being sent. */
    submitting: 'Submitting…',
    /** Cancel / close button label. */
    cancel: 'Cancel',
    /** Heading shown after a successful submission. */
    confirmTitle: 'Report received',
    /**
     * Body shown after a successful submission.
     * The "24 hours" commitment is what Apple's guideline 1.2 looks for — do not remove it.
     */
    confirmBody:
      'Thank you. We review all reports and will take action within 24 hours if the content violates our guidelines.',
    /** Generic submission error shown when the server call fails. */
    submitError: 'Something went wrong submitting your report. Please try again.',
    /**
     * Reason options shown to the player in the order they appear.
     * Values correspond to the `reason` enum in the API schema.
     */
    reasons: {
      hateful:    'Hateful or offensive content',
      sexual:     'Sexual content',
      harassment: 'Harassment',
      spam:       'Spam or misleading',
      other:      'Other',
    },
  },

  /**
   * Host-initiated player removal flow.
   * Apple App Store guideline 1.2 requires the ability to block abusive users.
   * All wording here must match exactly between web and mobile — do not inline.
   */
  kick: {
    /** Label on the remove button shown beside each player in the host screen. */
    button: 'Remove',
    /** Confirmation dialog / alert title shown to the host before removing. */
    confirmTitle: 'Remove player?',
    /**
     * Confirmation body. The player name is displayed separately above this line
     * so the host can see exactly who they are removing before confirming.
     */
    confirmBody: 'will be removed from the game immediately and will not be able to rejoin.',
    /** Destructive action button in the confirmation. */
    confirmRemove: 'Remove',
    /** Cancel button in the confirmation. */
    confirmCancel: 'Cancel',
    /** Heading shown on the removed player's screen after they are kicked. */
    removedTitle: 'Removed from game',
    /** Body shown on the removed player's screen after they are kicked. */
    removedBody: 'The host has removed you from this game.',
    /** Error returned and shown when a removed player tries to rejoin the same game. */
    rejoinBlocked: 'You have been removed from this game and cannot rejoin.',
    /** Generic error shown to the host if the removal API call fails. */
    removeError: 'Could not remove player. Please try again.',
    /** Tooltip / accessibility label on a player chip that opens the remove dialog. */
    removeLabel: (name: string) => `Remove ${name}`,
  },

  /**
   * Player join flow — all user-facing strings on the landing/code/name
   * entry screens on web (Home.tsx, Gate.tsx) and mobile (app/index.tsx).
   * Both platforms must use these keys; web wording is the canonical form
   * where the platforms previously differed.
   */
  join: {
    /** Section label above the code-entry card. Platforms apply uppercase styling. */
    heading:         'JOIN A GAME',
    /** Tagline on the welcome screen. */
    tagline:         'Enter the code. Answer fast. Take the throne.',
    /** Welcome-screen button that opens host login. Both platforms. */
    hostAGame:       'HOST A GAME',
    /** Placeholder for the game-code input. Web Home and Gate step 2; mobile step 2. */
    codePlaceholder: 'CODE',
    /** Aria-label for the code input (web). */
    codeAriaLabel:   'Game code',
    /** Label above the code tile on the Gate welcome screen (web). Styled uppercase. */
    enterRoomCode:   'ENTER ROOM CODE',
    /** Example code shown in the welcome-step preview tile (web Gate step 0). */
    codeExample:     'A1B2…',
    /** Primary CTA on the welcome step. */
    letsPlay:        'JOIN A GAME',
    /** Button on the "how it works" step (web). */
    gotIt:           'Got it →',
    /** Button on the code-entry step. */
    checkIt:         'Check it →',
    /** Pending label while code is being verified. */
    checking:        'Checking…',
    /** Button on the name-entry step (web + mobile). */
    enterLobby:      'Enter the lobby →',
    /** Pending label while the player is joining. */
    joining:         'Joining…',
    /** Heading on the name-entry step. */
    youreIn:         "You're in!",
    /** Sub-heading on the name-entry step. */
    whatsYourName:   "What's your name?",
    /** Placeholder for the display-name input. Platforms apply uppercase styling. */
    yourName:        'YOUR NAME',
    /** Heading on the code-entry step. */
    magicWord:       'Magic word?',
    /** Sub-heading on the code-entry step. */
    punchIn:         "Punch in tonight's access code.",
    /** Heading of the "how it works" screen (web Gate step 1). */
    heresDeal:       "Here's the deal",
    /** Step 1 title in the "how it works" list. */
    howStep1Title:   '1 · Enter the code',
    /** Step 1 subtitle. */
    howStep1Sub:     'Your host shares it at the door.',
    /** Step 2 title. */
    howStep2Title:   '2 · Grab a name',
    /** Step 2 subtitle. */
    howStep2Sub:     "Make it one they'll fear.",
    /** Step 3 title. */
    howStep3Title:   '3 · Go fast',
    /** Step 3 subtitle. */
    howStep3Sub:     'Speed = bonus points.',
    /** Text prompt before the admin login link. */
    hostingTonight:  'Hosting tonight?',
    /** Admin login link text. Web wording is canonical. */
    adminLink:       'Admin login →',
    /** Admin-create link text shown in the Gate footer (web). */
    createGameFree:  'Create a game free →',
    /** Aria-label for the back chevron button. */
    goBack:          'Go back',
    error: {
      /** Blank-code validation error. Web wording is canonical. */
      enterCode:       'Enter your game code',
      /** Invalid-code error. */
      wrongCode:       "That code isn't right — try again",
      /** Expired-code error; shown on code step when name submit returns 401. Web wording. */
      codeExpired:     'Code expired — please re-enter it',
      /** Game-join failure. Web wording is canonical. */
      couldNotJoin:    'Could not join game — please try again',
      /** Blank-name validation error. */
      enterName:       'Enter your display name',
      /** Name-too-long validation error. */
      nameTooLong:     'Name must be 50 characters or fewer',
      /** Unexpected server error on name or code submit. */
      somethingWrong:  'Something went wrong — please retry',
      /** Network failure on code or name submit. */
      connectionError: 'Connection error — please retry',
      /** Shown on mobile when the code belongs to an admin account. */
      adminCode:       'Use the admin app to manage games',
      /** Shown when the join-code check is rate-limited (server 429). Both platforms. */
      tooManyAttempts: 'Too many attempts — please wait a moment and try again',
    },
  },

  /**
   * Host login flow — all user-facing strings on the admin sign-in screen
   * on web (AdminLogin.tsx) and mobile (app/admin-login.tsx).
   * Web wording is canonical where the platforms previously differed.
   */
  hostLogin: {
    /** Main heading on the host-login page. Both platforms. */
    heading:                  'HOST SIGN IN',
    /** Card heading inside the login form (web). */
    cardHeading:              'Sign In',
    /** Helper text beneath the heading. Both platforms. */
    helper:                   'Sign in to manage your trivia games',
    /** Email field label. Platforms apply uppercase styling. */
    emailLabel:               'EMAIL',
    /** Email field placeholder. Both platforms. */
    emailPlaceholder:         'you@example.com',
    /** Password field label. Platforms apply uppercase styling. */
    passwordLabel:            'PASSWORD',
    /** Password field placeholder. Both platforms. */
    passwordPlaceholder:      'Password',
    /** Screen-reader labels for the show / hide password toggle. Both platforms. */
    showPassword:             'Show password',
    hidePassword:             'Hide password',
    /** Remember-me checkbox label (web). */
    rememberMe:               'Remember me for 30 days',
    /**
     * Sign-in button label. Sentence case is canonical for both platforms.
     * Previously mobile showed all-caps 'SIGN IN'.
     */
    signInBtn:                'Sign in',
    /** Pending label while signing in (web). */
    signingIn:                'Signing in…',
    /** Back link on the web login page. */
    backToPlayer:             'Back to player login',
    /** Create-account link. */
    createAccount:            'Create account',
    /** Forgot-password link. */
    forgotPassword:           'Forgot password?',
    /**
     * Shown under the unverified-account error. Web re-sends the verification
     * link; mobile re-sends the code and opens the verify step. Both platforms.
     */
    resendVerification:       'Resend verification email',
    verificationResent:       'A new email is on its way.',
    /** Google SSO button label (web + mobile). */
    continueWithGoogle:       'Continue with Google',
    /** Apple SSO button label (web + mobile, iOS-only on mobile). */
    continueWithApple:        'Continue with Apple',
    /** Divider text between the email form and the SSO buttons. */
    orDivider:                'or',
    /** Back button label (mobile). */
    back:                     'Back',
    /** Prompt above the create-account link (mobile). */
    noAccount:                "Don't have an account?",
    /** Create-account link (mobile). */
    createOne:                'Create one →',
    error: {
      /** Shown when the email field is empty. Both platforms. */
      enterEmail:         'Enter your email address',
      /** Shown when the password field is empty. Both platforms. */
      enterPassword:      'Enter your password',
      /**
       * Shown on unverified-account (403) responses. Mechanism-neutral: web
       * verifies by link, mobile by code; both offer resendVerification below.
       */
      verifyEmail:        'Please verify your email address before signing in.',
      /** Shown on wrong-credentials responses. Web wording is canonical. */
      invalidCredentials: 'Invalid email or password',
      /** Shown on unexpected server errors. */
      somethingWrong:     'Something went wrong — please retry',
      /** Shown on network failure. */
      connectionError:    'Connection error — please retry',
    },
  },

  /**
   * Forgot-password and reset-password screens. Both platforms share these
   * strings; the mechanism differs (web emails a link, mobile a 6-digit code)
   * so a few keys exist in a link and a code variant.
   */
  hostForgotPassword: {
    /** Main heading on the request screen. */
    heading:              'FORGOT PASSWORD',
    /** Helper text beneath the heading (mobile — code flow). */
    helper:               "Enter your email and we'll send a 6-digit reset code",
    /** Helper text beneath the heading (web — link flow). */
    helperLink:           "Enter your email and we'll send you a reset link",
    /** Email field label. */
    emailLabel:           'EMAIL ADDRESS',
    /** Email field placeholder. */
    emailPlaceholder:     'you@example.com',
    /** Submit button while idle (mobile — code flow). */
    sendBtn:              'SEND CODE',
    /** Submit button while idle (web — link flow). */
    sendLinkBtn:          'SEND RESET LINK',
    /** Submit button while request is in flight. */
    sending:              'Sending…',
    /** Confirmation screen after a reset link is requested (web — link flow). */
    sentHeading:          'CHECK YOUR EMAIL',
    /** Rendered as "{sentBodyPrefix} {email} {sentBodySuffix}". */
    sentBodyPrefix:       'If',
    sentBodySuffix:       "is registered, a password reset link is on its way. Check your spam folder if you don't see it within a minute.",
    backToSignIn:         'Back to sign in',
    /** Back button label. */
    back:                 'Back',
    /** Footer prompt on the request-code screen. */
    rememberedIt:         'Remembered it?',
    /** Footer sign-in link on the request-code screen. */
    signIn:               'Sign in →',

    /** Main heading on the enter-code + new-password screen. */
    resetHeading:         'RESET PASSWORD',
    /** Helper text beneath the reset heading (mobile — code flow). */
    resetHelper:          'Enter the 6-digit code from your email and choose a new password',
    /** Helper text beneath the reset heading (web — link flow). */
    resetHelperLink:      'Choose a new password for your account',
    /** Code field label. */
    codeLabel:            'RESET CODE',
    /** Code field placeholder. */
    codePlaceholder:      '6-digit code',
    /** New-password field label. */
    newPasswordLabel:     'NEW PASSWORD',
    /** New-password field placeholder. */
    newPasswordPlaceholder: 'At least 8 characters',
    /** Confirm-password field label. */
    confirmLabel:         'CONFIRM PASSWORD',
    /** Confirm-password field placeholder. */
    confirmPlaceholder:   'Repeat your password',
    /** Submit button while idle. */
    submitBtn:            'SET NEW PASSWORD',
    /** Submit button while request is in flight. */
    submitting:           'Saving…',

    /** "Resend code" affordance on the reset-code screen (re-requests a code). */
    resendPrompt:         "Didn't get the code?",
    resendLink:           'Resend',
    resent:               'A new code is on its way.',
    /** Invalid / expired reset link screen (web — link flow). */
    requestNewLink:       'Request a new link',

    error: {
      /** Email field is empty. */
      enterEmail:        'Enter your email address',
      /** Email service returned 503. */
      emailServiceDown:  'Email service unavailable — try again later',
      /** Network failure. */
      connectionError:   'Connection error — please retry',
      /** Code field is empty. */
      enterCode:         'Enter the 6-digit code from your email',
      /** Code is not exactly 6 digits. */
      codeLength:        'The code must be exactly 6 digits',
      /** New-password field is empty. */
      enterNewPassword:  'Enter your new password',
      /** Password does not meet the 8-character minimum. */
      passwordTooShort:  'Password must be at least 8 characters',
      /** Confirm-password does not match. */
      passwordsNoMatch:  'Passwords do not match',
      /** API rejected the code (wrong or expired). */
      invalidCode:       'That code is invalid or has expired — request a new one',
      /** Reset link is missing, wrong or expired (web — link flow). */
      invalidLink:       'This reset link is invalid or has expired — request a new one',
      /** Unexpected server error. */
      somethingWrong:    'Something went wrong — please retry',
    },
  },

  /**
   * Host leaderboard name — suffix appended to the resolved name, and the
   * generic fallback used when no name can be derived. The API server reads
   * these at name-generation time; both clients read them if they ever need
   * to display or regenerate the label. Keep them here so the wording is
   * identical everywhere.
   */
  hostName: {
    /** Appended after the resolved name (note the leading space). e.g. "Alice (Host)" */
    suffix:  ' (Host)',
    /** Used when no usable name can be derived. Suffix is NOT appended. */
    generic: 'Host',
  },

  /**
   * Account screen — display name management card.
   * Shown on both the web Account screen (trivia-game) and the mobile
   * Account tab (mobile/components/admin/RoomsTab.tsx).
   * Both platforms must use these keys so wording is identical.
   */
  account: {
    /**
     * Account screen header. Title is nav.rooms; this is the line beneath it.
     * Web AdminSettings.tsx and mobile app/admin/account.tsx.
     */
    subtitle: 'Manage your password and account.',
    /**
     * Sign-out card, shown between the change-password and danger-zone cards
     * on both platforms.
     */
    signOut: {
      sectionTitle: 'Sign out',
      description:  "You'll need to sign in again to manage your games.",
      btn:          'Sign out',
    },
    /**
     * Delete-account confirmation. Web AdminSettings.tsx dialog and mobile
     * app/admin/account.tsx alert. Both platforms must use these keys.
     */
    deleteAccount: {
      confirmTitle:    'Delete account',
      confirmBody:     'This will permanently delete your account and all your games. This cannot be undone.',
      confirmQuestion: 'Are you sure?',
      confirmCancel:   'Cancel',
      confirmAction:   'Delete my account',
      failed:          'Failed to delete account. Please try again.',
    },
    /** Network failure on the account screen (password change, deletion). Both platforms. */
    connectionError: 'Connection error — please retry.',
    /**
     * Change-password card. Web AdminSettings.tsx and mobile
     * app/admin/account.tsx. Shown only for accounts that have a password
     * (GET /api/account/profile → hasPassword). Both platforms must use these keys.
     */
    changePassword: {
      sectionTitle:        'Change password',
      description:         'Enter your current password and choose a new one (at least 8 characters).',
      currentLabel:        'Current password',
      currentPlaceholder:  'Current password',
      newLabel:            'New password',
      newPlaceholder:      'New password (min. 8 characters)',
      confirmLabel:        'Confirm new password',
      confirmPlaceholder:  'Confirm new password',
      mismatch:            'Passwords do not match.',
      submitBtn:           'Change password',
      errorCurrentRequired: 'Please enter your current password.',
      errorTooShort:       'New password must be at least 8 characters.',
      errorNoMatch:        'New passwords do not match.',
      success:             'Password changed successfully.',
    },
    /** Body text of the danger-zone card. Both platforms. */
    dangerZoneBody: 'Deleting your account is permanent and cannot be undone. Your account and all associated games will be removed immediately.',
    /** Heading of the legal-links card. Both platforms. */
    legalTitle:     'Legal',
    displayName: {
      /** Card / section heading. */
      sectionTitle:  'Display name',
      /** One-line description beneath the heading. */
      description:   'This is the name players see next to your score on the leaderboard.',
      /** Input placeholder when no display name has been set yet. */
      placeholder:   'Enter your display name',
      /** Save button label. */
      saveBtn:       'Save display name',
      /** Inline success message shown after a successful save. */
      saved:         'Display name saved.',
      /** Validation error: value is empty after trimming. */
      errorEmpty:    'Display name cannot be empty.',
      /** Validation error: value exceeds the maximum length. */
      errorTooLong:  'Display name must be 64 characters or fewer.',
      /** Validation error: content filter blocked the value. */
      errorBlocked:  'That display name is not allowed. Please choose a different one.',
      /** Generic failure (network error or unexpected server response). */
      errorFailed:   'Failed to save display name — please retry.',
      /** Label prefix for the live leaderboard-name preview shown beneath the field. */
      previewLabel:  'Players will see:',
    },
  },

  /**
   * Question editor field labels — host-facing, shown in the create/edit
   * question form and the AI generation panel. Both platforms must use
   * these keys so labels stay in sync.
   */
  questionEditor: {
    /** Create/edit dialog titles. Both platforms. */
    newTitle:  'New Question',
    editTitle: 'Edit Question',
    /** Generic choice-list buttons (multi-select uses specialist.multiSelect). Both platforms. */
    addChoice:    'Add choice',
    removeChoice: 'Remove choice',
    /** Delete-question confirmation (mobile alert). */
    deleteTitle:   'Delete question?',
    deleteBody:    'This cannot be undone.',
    deleteConfirm: 'Delete',
    deleteCancel:  'Cancel',
    /** Result messages after deleting (toast on web). */
    deleted:       'Question deleted',
    deleteFailed:  'Failed to delete question',
    /** Bulk delete of the selected questions (web review). */
    deleteSelectedBody: (n: number) => `Delete ${n} selected question${n === 1 ? '' : 's'}? This cannot be undone.`,
    deletedCount:  (n: number) => `Deleted ${n} question${n === 1 ? '' : 's'}`,
    /** Form validation errors shared by both platforms' validateForm. */
    validation: {
      questionTextRequired:  'Question text is required',
      addTwoChoices:         'Add at least two choices',
      selectCorrectAnswer:   'Select the correct answer',
      answerMustBeChoice:    'Correct answer must be one of the choices',
      addTwoPairs:           'Add at least two complete pairs',
      imageUrlRequired:      'Image URL is required',
      correctAnswerRequired: 'Correct answer is required',
      /** Client-side check mirroring the server's Wikimedia-only image rule. Both platforms. */
      imageUrlWikimedia:     'Image URL must be a Wikimedia Commons image link (https://upload.wikimedia.org/wikipedia/commons/… or https://thumb.wikimedia.org/wikipedia/commons/…)',
      /** True/false question with no answer picked. Both platforms. */
      pickTrueFalse:         'Pick true or false',
    },
    /** Field labels and placeholders in the question form. Both platforms. */
    typeLabel:                'Question type',
    questionLabel:            'Question',
    /** Both platforms. */
    questionPlaceholder:      'Type the question players will see...',
    choicesLabel:             'Choices (tap to mark correct)',
    choicePlaceholder:        (letter: string) => `Choice ${letter}`,
    /** Screen-reader label on the letter button that marks a choice correct. */
    markCorrectLabel:         'Mark as correct',
    correctAnswerLabel:       'Correct answer',
    tfTrue:                   'TRUE ✓',
    tfFalse:                  'FALSE ✗',
    writeInPlaceholder:       'The exact correct answer',
    alternateAnswersLabel:    'Alternate answers (comma-separated)',
    alternateAnswersPlaceholder: 'e.g. NYC, The Big Apple',
    matchingPairsLabel:       'Matching pairs',
    pairLeftPlaceholder:      'Left',
    pairRightPlaceholder:     'Right',
    /** Both platforms. */
    addPair:                  'Add pair',
    removePair:               'Remove pair',
    /** Alt text of the image preview in the form (web). */
    imagePreviewAlt:          'Image preview',
    /** Both platforms. */
    imageUrlLabel:            'Image URL',
    imageUrlPlaceholder:      'https://upload.wikimedia.org/wikipedia/commons/…',
    imageAnswerPlaceholder:   'What is in the image?',
    imageAltPlaceholder:      'Alternate accepted answers',
    hotspotLabel:             'Tap image to set hotspot',
    hotspotHint:              'Enter an image URL above to set the hotspot location.',
    pointsLabel:              'Points',
    /** In place of the points box in a Card Draw game, where what a card is worth is fixed. `max` is 1, or 5 for a dare or story. */
    cardDrawPointsNote:       (max: number) => max === 1 ? 'Worth 1 point in Card Draw.' : `Worth up to ${max} points in Card Draw. You give them during the game.`,
    sourceLabel:              'Source (optional)',
    sourcePlaceholder:        'e.g. Wikipedia — Capital cities',
    saveQuestionBtn:          'Save Question',
    /** Submit button while the question is being saved. Both platforms. */
    saving:                   'Saving…',
    /** Fallback shown when saving a question fails and the server gave no specific message. Both platforms. */
    saveFailed:               'Could not save the question. Please try again.',
    /** Fill-with-AI button. Both platforms; mobile appends the game topic. */
    fillWithAi:               'Fill with AI',
    fillWithAiTopic:          (topic: string) => `Fill with AI (${topic})`,
    generating:               'Generating…',
    /** Label for the optional fact-check source URL field. */
    factCheckUrl: 'Fact-check URL',
    /** Placeholder for the fact-check URL input. */
    factCheckUrlPlaceholder: 'https://en.wikipedia.org/wiki/…',
    /** Label for the avoid-duplicates toggle in the AI generation panel. */
    avoidDuplicates: 'Avoid duplicating existing questions',
    /** Dedicated host-built fields for specialist question types. */
    specialist: {
      ordering: {
        itemsLabel: 'Items in correct order',
        itemLabel: 'Item',
        itemPlaceholder: 'Enter an item',
        help: 'Arrange the items from first to last. This order is the correct answer.',
        addItem: 'Add item',
        removeItem: 'Remove item',
        moveUp: 'Move item up',
        moveDown: 'Move item down',
        minError: 'Add at least 3 items',
        emptyError: 'Every ordering item must be non-empty',
        uniqueError: 'Ordering items must be unique',
      },
      /** A Card Draw prediction question: choices only, no correct answer. Both platforms. */
      prediction: {
        choicesLabel: 'Choices',
        help: 'There is no correct answer to mark. Everyone guesses what the featured player picks, and the featured player predicts the most popular guess.',
        minError: 'Add at least 2 choices',
        uniqueError: 'Choices must be different',
      },
      /** Dare and story questions (Card Draw): the text is the whole card. */
      performance: {
        dare:  'There is no answer to give. The player who draws this card does the dare, and during the game you choose who that was and give from 1 to 5 points, or Pass for 0.',
        story: 'There is no answer to give. The player who draws this card tells the story, and during the game you choose who that was and give from 1 to 5 points, or Pass for 0.',
      },
      multiSelect: {
        choicesLabel: 'Choices',
        choiceLabel: 'Choice',
        choicePlaceholder: 'Enter a choice',
        help: 'Mark at least 2 choices as correct and leave at least 1 choice incorrect.',
        correctLabel: 'Correct',
        incorrectLabel: 'Incorrect',
        addChoice: 'Add choice',
        removeChoice: 'Remove choice',
        minError: 'Add at least 3 choices',
        emptyError: 'Every choice must be non-empty',
        uniqueError: 'Choices must be unique',
        correctnessError: 'Choose at least 2 correct choices and leave at least 1 incorrect choice',
      },
      slider: {
        settingsLabel: 'Slider settings',
        help: 'Set the numeric range, increment, unit, and accepted tolerance.',
        minLabel: 'Minimum',
        maxLabel: 'Maximum',
        stepLabel: 'Step',
        unitLabel: 'Unit',
        unitPlaceholder: 'e.g. km, %, years',
        toleranceLabel: 'Tolerance',
        answerLabel: 'Correct answer',
        rangeError: 'Minimum must be less than maximum',
        stepError: 'Step must be greater than 0',
        toleranceError: 'Tolerance must be 0 or greater',
        unitError: 'Unit is required',
        answerError: 'Correct answer must be within the minimum and maximum',
      },
      shortResponse: {
        answerLabel: 'Canonical correct answer',
        answerPlaceholder: 'Enter the ideal answer',
        rubricLabel: 'Grading rubric',
        rubricPlaceholder: 'Describe the essential facts needed for full credit',
        maxWordsLabel: 'Maximum words',
        maxWordsPlaceholder: 'e.g. 30',
        optionalLabel: 'optional',
        answerError: 'Correct answer is required',
        rubricError: 'A grading rubric is required',
        maxWordsError: 'Maximum words must be a positive integer',
      },
    },
  },

  /**
   * Host registration validation. Mobile app/admin-register.tsx; web
   * Register.tsx reuses passwordsNoMatch / passwordTooShort from
   * hostForgotPassword.error. Email / password presence is enforced by the
   * browser on web.
   */
  hostRegister: {
    /**
     * Verify step shown after the registration form submits. Mobile emails a
     * 6-digit code (POST /auth/email/mobile-register) that the host types here;
     * web emails a link (POST /auth/email/register) that opens /verify-email.
     */
    verify: {
      heading:        'VERIFY YOUR EMAIL',
      /** Rendered as "{helperPrefix} {email}." (mobile — code flow). */
      helperPrefix:   'Enter the 6-digit code we sent to',
      /** Rendered as "{linkHelperPrefix} {email}. {linkHelperSuffix}" (web — link flow). */
      linkHelperPrefix: "We've sent a verification link to",
      linkHelperSuffix: 'Open the link in that email to activate your account.',
      /** /verify-email page states (web — link flow). */
      verifying:      'Verifying your email…',
      verifiedHeading: 'EMAIL VERIFIED',
      verifiedBody:   'Your email has been verified. Taking you to your games…',
      failedHeading:  'VERIFICATION FAILED',
      registerAgain:  'Register again',
      codeLabel:      'VERIFICATION CODE',
      codePlaceholder: '6-digit code',
      submitBtn:      'VERIFY EMAIL',
      submitting:     'Verifying…',
      /** Footer prompt + link that returns to the registration form. */
      wrongEmail:     'Wrong email?',
      startOver:      'Start over',
      /** "Resend" affordance on the verify step. Both platforms (web resends the link, mobile the code). */
      resendPrompt:   "Didn't get the email?",
      resendLink:     'Resend',
      resending:      'Sending…',
      resent:         'A new email is on its way.',
    },
    /** Form. Both platforms. */
    heading:         'CREATE ACCOUNT',
    helper:          'Register as a host to create and manage trivia games',
    /** Both platforms. */
    passwordPlaceholder: 'At least 8 characters',
    /** Both platforms. */
    legalPrefix:     'By creating an account you agree to our',
    legalAnd:        'and',
    submitBtn:       'CREATE ACCOUNT',
    /** Both platforms. */
    haveAccount:     'Already have an account?',
    signInLink:      'Sign in →',
    error: {
      enterPassword: 'Enter a password',
      /** Server rejected the verification code (400). */
      invalidCode:   'That code is invalid or has expired',
      /** Verification link is missing, wrong or expired (web — link flow). */
      invalidLink:   'This verification link is invalid or has expired',
      /** Per-account attempt limit or IP limit hit (429). */
      tooManyAttempts: 'Too many attempts — please wait a while and try again',
    },
  },

  /**
   * Question-type display labels, keyed by the API questionType value.
   * Web Admin.tsx TYPE_META / Results.tsx and mobile BuildTab, game editor and
   * results screens. Both platforms must use these keys.
   */
  questionType: {
    multiple_choice:   'Multiple Choice',
    multi_select:      'Multi-Select',
    true_false:        'True / False',
    write_in:          'Write-In',
    short_response:    'Short Response',
    ordering:          'Ordering',
    slider:            'Slider',
    image_recognition: 'Image',
    image_hotspot:     'Image Hotspot',
    matching:          'Matching',
    prediction:        'Prediction',
    dare:              'Dare',
    story:             'Story',
  },

  /**
   * Open Trivia Database category picker entries (id = OpenTDB category id).
   * Web Admin.tsx and mobile BuildTab / game editor. Both platforms.
   */
  openTdbCategories: [
    { id: 9, name: 'General Knowledge' },
    { id: 10, name: 'Books' },
    { id: 11, name: 'Film' },
    { id: 12, name: 'Music' },
    { id: 14, name: 'Television' },
    { id: 15, name: 'Video Games' },
    { id: 17, name: 'Science & Nature' },
    { id: 21, name: 'Sports' },
    { id: 22, name: 'Geography' },
    { id: 23, name: 'History' },
    { id: 25, name: 'Art' },
    { id: 26, name: 'Celebrities' },
    { id: 27, name: 'Animals' },
    { id: 28, name: 'Vehicles' },
  ],

  /**
   * Admin results screen alerts (mobile app/admin/results/[gameId].tsx and
   * live/[gameId].tsx). Web downloads the CSV directly and has no equivalent.
   */
  adminResults: {
    reviewSaveErrorTitle:    'Could not save review',
    reviewSaveErrorBody:     'Please check your connection and try again.',
    exportDialogTitle:       'Export results CSV',
    sharingUnavailableTitle: 'Sharing unavailable',
    sharingUnavailableBody:  'File sharing is not available on this device.',
    exportFailedTitle:       'Export failed',
    exportFailedBody:        'Could not export results.',
    /** Error / empty states. */
    loadFailed:              'Could not load results. Check your connection and try again.',
    loading:                 'Loading results…',
    backToGames:             '← Back to games',
    /** Back link from a game's results to the results list (web). */
    allResults:              'All results',
    /** CSV export button label (web) / accessibility label (mobile). */
    exportBtn:               'Export CSV',
    noParticipants:          'No participants recorded.',
    /** Summary card labels. */
    playersLabel:            'Players',
    avgScoreLabel:           'Avg Score',
    topScoreLabel:           'Top Score',
    hardestLabel:            (pct: number | null) => `HARDEST · ${pct}% correct`,
    leaderboardLabel:        'LEADERBOARD',
    /** "{c}/{t} correct" line under each player. */
    correctOf:               (correct: number, total: number) => `${correct}/${total} correct`,
    pctSuffix:               (pct: number) => ` · ${pct}%`,
    unansweredSuffix:        (n: number) => ` · ${n} unanswered`,
    needingReviewLabel:      (n: number) => `ANSWERS NEEDING REVIEW · ${n}`,
    /** Per-question breakdown. */
    breakdownToggle:         'Question Breakdown',
    breakdownLoadFailed:     'Could not load question breakdown.',
    /** "Q{n}" chip on each breakdown card (host results and live results). */
    questionNumber:          (n: number) => `Q${n}`,
    correctLabel:            'correct',
    correctAnswerLabel:      'CORRECT ANSWER',
  },

  /**
   * Bullet lists on the legal / support pages that both platforms render
   * item-by-item. Web Support.tsx / Terms.tsx / Privacy.tsx and the mobile
   * support / terms / privacy screens.
   */
  legal: {
    /** "Last updated" line on the terms and privacy pages. Both platforms. */
    lastUpdated: 'Last updated: August 11, 2026',
    support: {
      tagline:      "We're here to help",
      contactTitle: 'Contact Us',
      contactBody:  'For any questions, issues, or feedback about Queen Trivia, reach out to us directly by email. We aim to respond within one business day.',
      email:        'support@queen-trivia.com',
      reportTitle:  'How to Report a Problem',
      reportBody:   "If you've encountered a bug, an unexpected error, or inappropriate content in a game, please include the following in your message so we can investigate quickly:",
      hostAccountsTitle: 'Host Accounts',
      /** Rendered as "{prefix} {email} {suffix}". */
      hostAccountsPrefix: "If you're having trouble with your host account — such as a missing verification email, a password reset that didn't arrive, or difficulty signing in — email us at",
      hostAccountsSuffix: "with your registered email address and we'll get you sorted.",
      contentTitle: 'Content Concerns',
      /** Rendered as "{prefix} {email} {suffix}". */
      contentPrefix: 'Queen Trivia includes a content filter to prevent offensive material from appearing in games. If you see something that slipped through, please report it to',
      contentSuffix: "and we'll review it promptly.",
      reportChecklist: [
        'A brief description of what happened and what you expected to happen',
        'The game code or topic name, if relevant',
        'The device and browser (or app version) you were using',
        'Any error messages you saw on screen',
      ],
    },
    terms: {
      s1Title: '1. Acceptance of Terms',
      s1Body:  'By creating an account or using Queen Trivia (the "Service"), you agree to be bound by these Terms of Service ("Terms"). If you do not agree, do not use the Service. These Terms apply to all hosts, players, and visitors.',
      s2Title: '2. The Service',
      s2Body:  'Queen Trivia provides a platform for creating and hosting live trivia games. Hosts create quizzes and manage game sessions; players join using a room code and participate via their device. We reserve the right to modify or discontinue the Service at any time with reasonable notice.',
      s3Title: '3. Accounts',
      accounts: [
        'You must provide a valid email address when registering and verify it before signing in.',
        'You are responsible for maintaining the confidentiality of your password and for all activity that occurs under your account.',
        'You must notify us immediately of any unauthorized use of your account.',
        'You must be at least 13 years old to create an account.',
      ],
      s4Title: '4. Acceptable Use',
      s4Intro: 'You agree not to use the Service to:',
      s5Title: '5. Content',
      s5Body:  'You retain ownership of any quiz content you create. By submitting content to the Service, you grant us a non-exclusive, royalty-free license to store, display, and deliver that content as necessary to operate the Service. You are solely responsible for ensuring your content does not infringe third-party intellectual property rights or violate applicable laws.',
      s6Title: '6. Termination',
      s6Body:  'We may suspend or terminate your account at any time for violations of these Terms or for any other reason at our discretion. You may delete your account at any time by contacting us. Provisions of these Terms that by their nature should survive termination shall survive.',
      s7Title: '7. Disclaimer of Warranties',
      s7Body:  'THE SERVICE IS PROVIDED "AS IS" AND "AS AVAILABLE" WITHOUT WARRANTIES OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, OR NON-INFRINGEMENT. WE DO NOT WARRANT THAT THE SERVICE WILL BE UNINTERRUPTED, ERROR-FREE, OR FREE OF HARMFUL COMPONENTS.',
      s8Title: '8. Limitation of Liability',
      s8Body:  'TO THE MAXIMUM EXTENT PERMITTED BY LAW, WE SHALL NOT BE LIABLE FOR ANY INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, OR PUNITIVE DAMAGES ARISING OUT OF OR RELATED TO YOUR USE OF THE SERVICE, EVEN IF WE HAVE BEEN ADVISED OF THE POSSIBILITY OF SUCH DAMAGES.',
      s9Title: '9. Governing Law',
      s9Body:  'These Terms are governed by and construed in accordance with applicable law. Any disputes arising under these Terms shall be resolved through binding arbitration or in a court of competent jurisdiction.',
      s10Title: '10. Changes to These Terms',
      s10Body: 'We may update these Terms from time to time. We will notify registered hosts by email or in-app notice of material changes. Continued use of the Service after changes take effect constitutes acceptance of the updated Terms.',
      s11Title: '11. Contact Us',
      /** Rendered as "{prefix} {email}." */
      s11Prefix: 'Questions about these Terms? Contact us at',
      email:   'legal@queen-trivia.com',
      acceptableUse: [
        'Post or transmit content that is unlawful, harmful, threatening, abusive, defamatory, or otherwise objectionable',
        'Harass, intimidate, or discriminate against any person or group',
        'Violate any applicable law or regulation',
        'Interfere with or disrupt the integrity or performance of the Service',
        'Attempt to gain unauthorized access to any part of the Service',
        'Use automated tools to scrape, crawl, or otherwise extract data from the Service without our consent',
      ],
    },
    privacy: {
      s1Title: '1. Introduction',
      s1Body:  'Queen Trivia ("we", "us", or "our") operates the Queen Trivia mobile and web application (the "Service"). This Privacy Policy describes how we collect, use, and share information when you use our Service, and your choices regarding that information.',
      s2Title: '2. Information We Collect',
      s2Intro: 'We collect the following types of information:',
      /** Bullets rendered as "<strong>{label}</strong> {body}". */
      collect: [
        { label: 'Account information:', body: 'When you register as a host, we collect your email address and a hashed version of your password. We never store your password in plain text.' },
        { label: 'Game data:',           body: 'Quizzes, questions, and game sessions you create or participate in, including player nicknames and answers submitted during games.' },
        { label: 'Usage data:',          body: 'Basic technical information such as device type, operating system version, and error logs to help us maintain and improve the Service.' },
      ],
      s3Title: '3. How We Use Your Information',
      s3Intro: 'We use the information we collect to:',
      s4Title: '4. Information Sharing',
      s4Intro: 'We do not sell your personal information. We may share your information only in these limited circumstances:',
      sharing: [
        { label: 'Service providers:',  body: 'Third-party vendors who help us operate the Service (e.g. transactional email delivery), subject to confidentiality obligations.' },
        { label: 'Legal requirements:', body: 'When required by law or to protect the rights and safety of our users or the public.' },
      ],
      s4Note:  'Player nicknames and scores entered during a live game session are visible to other participants in that same game session.',
      s5Title: '5. Data Retention',
      s5Body:  'We retain your account information for as long as your account is active. Game session data may be retained to provide score history and analytics to hosts. You may request deletion of your account and associated data by contacting us at the address below.',
      s6Title: "6. Children's Privacy",
      s6Body:  'The Service is not directed to children under the age of 13. We do not knowingly collect personal information from children under 13. If you believe a child has provided us personal information, please contact us so we can delete it.',
      s7Title: '7. Security',
      s7Body:  'We take reasonable technical and organizational measures to protect your information. Passwords are stored using industry-standard one-way hashing. However, no method of transmission or storage is 100% secure, and we cannot guarantee absolute security.',
      s8Title: '8. Your Rights',
      s8Body:  'Depending on your location, you may have the right to access, correct, or delete your personal information. To exercise any of these rights, contact us at:',
      email:   'privacy@queen-trivia.com',
      s9Title: '9. Changes to This Policy',
      s9Body:  'We may update this Privacy Policy from time to time. We will notify registered hosts by email or in-app notice when we make material changes. Continued use of the Service after changes take effect constitutes acceptance of the updated policy.',
      s10Title: '10. Contact Us',
      /** Rendered as "{prefix} {email}." */
      s10Prefix: 'If you have questions about this Privacy Policy, please contact us at',
      informationUse: [
        'Provide, operate, and maintain the Service',
        'Create and manage your host account',
        'Send account-related emails (verification, password reset)',
        'Diagnose technical issues and improve the Service',
        'Comply with legal obligations',
      ],
    },
  },

  /**
   * Footer link labels — shown in the shared web Footer and the mobile
   * privacy/terms/support link rows. Both platforms must use these keys.
   */
  footer: {
    /** Link to the privacy policy page. */
    privacyPolicy:  'Privacy Policy',
    /** Link to the terms of service page. */
    termsOfService: 'Terms of Service',
    /** Link to the support page. */
    support:        'Support',
  },

  /**
   * Generic single-word actions and labels shared across many screens.
   * Prefer a screen-specific key when the wording carries extra meaning
   * (e.g. kick.confirmCancel); use these for plain buttons and chips.
   */
  common: {
    cancel:   'Cancel',
    save:     'Save',
    done:     'Done',
    retry:    'Retry',
    back:     'Back',
    edit:     'Edit',
    add:      'Add',
    close:    'Close',
    gotIt:    'Got it',
    dismiss:  'Dismiss',
    discard:  'Discard',
    apply:    'Apply',
    /** Muted "(optional)" suffix after a field label. */
    optional: '(optional)',
    /** Generic alert title. */
    error:    'Error',
    /** Generic inline loading label. */
    loading:  'Loading…',
  },

  /**
   * Free-tier usage limit. The API server prefixes its 429 message with
   * `title`; both clients match on it to show the limit card instead of a
   * plain error, and use `title` as the card heading.
   */
  usageLimit: {
    title:      'Monthly limit reached',
    resetsNote: 'This resets at the start of next month. You can still add questions manually in the meantime.',
  },

  /**
   * Brand wordmark. Web Brand.tsx and the mobile welcome / about screens.
   */
  brand: {
    queen:  'QUEEN',
    trivia: 'TRIVIA',
  },

  /**
   * Per-question AI tools sheet (mobile game editor).
   */
  aiTools: {
    title: 'AI Tools',
    regenerate: {
      label:   'Regenerate',
      desc:    'Replace with a new AI-written question on the same topic',
      loading: 'Generating new question…',
    },
    enhance: {
      label:   'Enhance',
      desc:    'Improve wording, fix options, add a source suggestion',
      loading: 'Enhancing question…',
    },
    factCheck: {
      label:   'Fact-Check',
      desc:    'Verify the question and correct answer with AI',
      loading: 'Fact-checking…',
    },
    applyFailed:          'Failed to apply — please retry.',
    /** Preview-card section labels. Stored upper-case as displayed. */
    newQuestionLabel:     'NEW QUESTION',
    correctAnswerLabel:   'Correct answer',
    optionsLabel:         'OPTIONS',
    improvedQuestionLabel: 'IMPROVED QUESTION',
    improvedOptionsLabel: 'IMPROVED OPTIONS',
    notesLabel:           'NOTES',
    suggestedSourceLabel: 'SUGGESTED SOURCE',
    explanationLabel:     'EXPLANATION',
    correctAnswerShouldBeLabel: 'CORRECT ANSWER SHOULD BE',
    sourceLabel:          'SOURCE',
    /** "{level} confidence" beside the fact-check verdict. */
    confidence:           (level: string) => `${level} confidence`,
  },

  /**
   * Import-from-Open-Trivia-Database sheet (mobile game editor).
   */
  openTdbImport: {
    categoryLabel:     'Category',
    selectPlaceholder: 'Select…',
    difficultyLabel:   'Difficulty',
    amountLabel:       'Number of questions (1–50)',
    amountError:       'Enter a number between 1 and 50',
    importing:         'Importing…',
    importBtn:         'Import',
    importedResult:    (n: number) => `${n} question${n === 1 ? '' : 's'} imported`,
    errorNetwork:      'No internet connection — check your network and try again.',
    errorRateLimit:    'Open Trivia DB rate limit reached — wait a few seconds and try again.',
    errorNoQuestions:  'No questions available for this combination — try a different difficulty.',
  },

  /**
   * Game editor screen (mobile app/admin/[gameId].tsx).
   */
  gameEditor: {
    /** Placeholder / aria-label of the inline quiz-title input. Both platforms. */
    quizNamePlaceholder: 'Quiz name',
    /** "{n} Question(s)" list title above the toolbar. */
    questionCountTitle: (n: number) => `${n} Question${n === 1 ? '' : 's'}`,
    /** "{pts} pts total" beside the question count. Both platforms. */
    totalPoints:       (pts: number) => `${pts} pts total`,
    aiGenerateBtn:     'AI Generate',
    /** Both platforms. */
    emptyTitle:        'No questions yet',
    emptyBody:         'Add questions one at a time, or let AI generate a full set.',
    addManuallyBtn:    'Add manually',
    /** Reorder hints differ only by gesture: long-press (mobile) vs drag handle (web). */
    dragHint:          'Long-press any question card to drag and reorder',
    dragHintWeb:       'Drag the handle to reorder',
    dragHandleLabel:   'Drag to reorder',
    reorderFailed:     'Could not reorder questions',
    noFilterMatch:     'No questions match this filter',
    /** Review list (web): sort control, bulk selection, per-card labels. */
    sortBy:            'Sort by',
    sortOrder:         'Question order',
    sortDate:          'Date added (newest first)',
    sortType:          'Question type',
    selectedCount:     (n: number) => `${n} selected`,
    deleteSelectedBtn: 'Delete selected',
    selectAll:         (n: number) => `Select all ${n}`,
    deselectAll:       'Deselect all',
    clearSelection:    'Clear selection',
    answerPrefix:      'Answer',
    sourcePrefix:      'Source',
    /** Toasts after saving a question (web). */
    questionAdded:     'Question added',
    questionUpdated:   'Question updated',
  },

  /**
   * Admin results list tab (mobile ResultsTab.tsx).
   */
  adminResultsList: {
    heading:           'Game results',
    subheading:        'Leaderboards and question analytics for completed games.',
    loadFailed:        'Could not load games. Check your connection.',
    emptyTitle:        'No completed games yet',
    emptyBody:         'Finish a game to see its leaderboard and score history here.',
    statGames:         'Games',
    statPlayerSessions: 'Player sessions',
    statQuestionsAsked: 'Questions asked',
  },

  /**
   * Host live-control screen (mobile app/admin/live/[gameId].tsx).
   */
  adminLive: {
    notFoundTitle:      'Game not found',
    notFoundBody:       'This game may have ended or is no longer available.',
    goBack:             'Go back',
    /** Web live section when no game is live. */
    noLiveTitle:        'No game is live right now',
    noLiveBody:         'Go to Games to start one',
    /** "QUESTION {n} / {total}" above the monitored / played question. Both platforms. */
    questionHeader:     (n: number, total: number | string) => `QUESTION ${n} / ${total}`,
    /** Shown in place of the question text before the first question loads. */
    waitingToStart:     'Waiting for the game to start…',
    /** Tooltip on the answered-percentage ring. */
    answeredOf:         (n: number, total: number) => `${n} of ${total} answered`,
    answerProgressLabel: 'ANSWER PROGRESS',
    noQuestions:        'No questions in this game.',
    answeredCount:      (n: number, total: number) => `${n}/${total} answered`,
    correctCount:       (n: number) => `${n} correct`,
    needsReviewLabel:   (n: number) => `NEEDS REVIEW · ${n}`,
    endGameBtn:         'End game',
    /** End-game confirmation shown before any end-game action on both platforms. */
    endGameTitle:       'End game?',
    endGameBody:        'Players will no longer be able to answer and the results will be final.',
    endGameConfirm:     'End game',
    endGameError:       'Failed to end the game. Please try again.',
    /** "+{earned} pts · total {total}" under the host's own answer feedback. */
    feedbackPts:        (earned: number, total: number) => `+${earned} pts · total ${total}`,
  },

  /**
   * Live results on the host's live screen (web LiveGameView in Admin.tsx and
   * mobile app/admin/live/[gameId].tsx). Shown while the host monitors the
   * game (not while playing along) and refreshed as players answer. The
   * answer distribution is always live; which answer is correct (and the
   * correct count) stays hidden on each question until the host taps
   * showAnswerBtn for it.
   * Both platforms must use these keys so wording stays in sync.
   */
  liveResults: {
    /** Section heading above the ranked players. */
    standingsLabel:     'LIVE STANDINGS',
    /** Section heading above the per-question answer breakdown. */
    breakdownLabel:     'LIVE RESULTS',
    /** Hint under the headings — the panels update on their own. */
    updatesHint:        'Updates as players answer',
    /** Empty state for the standings before anyone joins. */
    noPlayers:          'No players yet',
    /** Empty state for a question nobody has answered yet. */
    noAnswersYet:       'No answers yet',
    /** "{correct} correct · {pct}%" line on a question card once someone has answered. */
    correctPct:         (correct: number, pct: number) => `${correct} correct · ${pct}%`,
    /** "{correct} correct · {answered}/{total} answered" under each player in the standings. */
    playerLine:         (correct: number, answered: number, total: number) => `${correct} correct · ${answered}/${total} answered`,
    /** Player count next to an answer row in the breakdown. */
    answerCount:        (n: number) => `${n}`,
    /** Screen-reader / tooltip label for the correct answer row (once revealed). */
    correctAnswerLabel: 'Correct answer',
    /** Per-question toggle — reveals the correct answer and the correct count in the live breakdown. */
    showAnswerBtn:      'Show answer',
    /** The same toggle once the answer is revealed — hides it again. */
    hideAnswerBtn:      'Hide answer',
    /** Per-question toggle that expands the list of what each player answered. */
    playerAnswersLabel: 'Player answers',
    /** Shown next to a player who has not answered the question yet. */
    notAnsweredYet:     'Not answered yet',
    /** Screen-reader labels for a player's answer once the correct answer is revealed. */
    playerCorrectLabel:   'Correct',
    playerIncorrectLabel: 'Incorrect',
  },

  /**
   * Manual answer-review card shown when AI grading was unavailable
   * (mobile host live and admin results screens).
   */
  answerReview: {
    aiUnavailable:     'AI UNAVAILABLE',
    playerAnswerLabel: 'PLAYER ANSWER',
    rubricLabel:       'RUBRIC',
    suggested:         (earned: number, points: number) => `Suggested score: ${earned}/${points} points · awaiting your decision`,
    denyBtn:           'Deny',
    awardBtn:          (points: number) => `Award ${points} pts`,
  },

  /**
   * Crash screen (mobile ErrorFallback.tsx).
   */
  errorFallback: {
    title:        'Something went wrong',
    body:         'Please reload the app to continue.',
    tryAgain:     'Try Again',
    detailsTitle: 'Error Details',
    viewDetails:  'View error details',
    closeDetails: 'Close error details',
  },

  /**
   * Unmatched-route screen (mobile app/+not-found.tsx).
   */
  notFound: {
    title: 'Oops!',
    body:  "This screen doesn't exist.",
    link:  'Go to home screen!',
  },

  /**
   * About screen (mobile app/about.tsx).
   */
  about: {
    title:             'About',
    legalSupportLabel: 'LEGAL & SUPPORT',
    privacySub:        'How we handle your data',
    termsSub:          'Our rules and your rights',
    supportSub:        'Get help or report an issue',
  },
} as const;

/**
 * Build the player results share message.
 * Both platforms must call this so the wording stays in sync.
 * Matches the mobile format: rank, score, topic, correct count.
 */
export function buildShareText(params: {
  score: number;
  rank: number;
  playerCount: number;
  topic: string;
  correct: number;
  questions: number;
}): string {
  return `I scored ${params.score} points (#${params.rank} of ${params.playerCount}) in "${params.topic}" trivia — ${params.correct}/${params.questions} correct! 🎯`;
}
