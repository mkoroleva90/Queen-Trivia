-- Card Draw storage model. Additive only: one new column, one new unique
-- constraint and five new tables. Nothing is dropped, renamed or rewritten,
-- and no existing row changes meaning (every existing game stays
-- 'self_paced'). Safe to run more than once.
--
-- Apply manually with psql / executeSql BEFORE deploying code that includes
-- the matching schema files (lib/db/src/schema/games.ts selects play_mode).
-- Never apply with drizzle push.
BEGIN;

-- ── 1. Opt-in mode ───────────────────────────────────────────────────────────
-- Separate from games.status (waiting / active / completed), which keeps its
-- meaning for every mode.
ALTER TABLE games
  ADD COLUMN IF NOT EXISTS play_mode TEXT NOT NULL DEFAULT 'self_paced';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'games_play_mode_check'
      AND conrelid = 'games'::regclass
  ) THEN
    ALTER TABLE games
      ADD CONSTRAINT games_play_mode_check
      CHECK (play_mode IN ('self_paced', 'card_draw'));
  END IF;
END $$;

-- ── 2. Let a card prove its question belongs to the same game ───────────────
-- id is already unique, so this cannot reject any existing or future row. It
-- only gives card_draw_cards a (game_id, id) key to reference.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'questions_game_id_id_unique'
      AND conrelid = 'questions'::regclass
  ) THEN
    ALTER TABLE questions
      ADD CONSTRAINT questions_game_id_id_unique UNIQUE (game_id, id);
  END IF;
END $$;

-- ── 3. The deck: physical card number → content ─────────────────────────────
-- question_id is nullable so a future special card (no fixed answer) needs no
-- questions row; ordinary question cards must point at one.
CREATE TABLE IF NOT EXISTS card_draw_cards (
  id          SERIAL PRIMARY KEY,
  game_id     INTEGER NOT NULL,
  card_number INTEGER NOT NULL,
  card_kind   TEXT NOT NULL DEFAULT 'question',
  question_id INTEGER,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT card_draw_cards_game_id_games_id_fk
    FOREIGN KEY (game_id) REFERENCES games (id) ON DELETE CASCADE,
  CONSTRAINT card_draw_cards_game_question_fk
    FOREIGN KEY (game_id, question_id) REFERENCES questions (game_id, id),
  CONSTRAINT card_draw_cards_game_id_card_number_unique UNIQUE (game_id, card_number),
  CONSTRAINT card_draw_cards_game_id_question_id_unique UNIQUE (game_id, question_id),
  CONSTRAINT card_draw_cards_game_id_id_unique UNIQUE (game_id, id),
  CONSTRAINT card_draw_cards_card_number_check CHECK (card_number >= 1),
  CONSTRAINT card_draw_cards_question_card_check
    CHECK (card_kind <> 'question' OR question_id IS NOT NULL)
);

-- ── 4. Rounds: one row per drawn card, kept as history ──────────────────────
CREATE TABLE IF NOT EXISTS card_draw_rounds (
  id           SERIAL PRIMARY KEY,
  game_id      INTEGER NOT NULL,
  card_id      INTEGER NOT NULL,
  round_number INTEGER NOT NULL,
  opened_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_at    TIMESTAMPTZ,
  revealed_at  TIMESTAMPTZ,
  closed_at    TIMESTAMPTZ,
  CONSTRAINT card_draw_rounds_game_id_games_id_fk
    FOREIGN KEY (game_id) REFERENCES games (id) ON DELETE CASCADE,
  CONSTRAINT card_draw_rounds_game_card_fk
    FOREIGN KEY (game_id, card_id) REFERENCES card_draw_cards (game_id, id),
  -- One play per card.
  CONSTRAINT card_draw_rounds_game_id_card_id_unique UNIQUE (game_id, card_id),
  CONSTRAINT card_draw_rounds_game_id_round_number_unique UNIQUE (game_id, round_number),
  CONSTRAINT card_draw_rounds_game_id_id_unique UNIQUE (game_id, id),
  CONSTRAINT card_draw_rounds_round_number_check CHECK (round_number >= 1),
  -- open → locked → revealed → closed, never skipping a step.
  CONSTRAINT card_draw_rounds_reveal_after_lock_check
    CHECK (revealed_at IS NULL OR locked_at IS NOT NULL),
  CONSTRAINT card_draw_rounds_close_after_reveal_check
    CHECK (closed_at IS NULL OR revealed_at IS NOT NULL)
);

-- One active (not yet closed) round per game.
CREATE UNIQUE INDEX IF NOT EXISTS card_draw_rounds_one_active_per_game
  ON card_draw_rounds (game_id)
  WHERE closed_at IS NULL;

-- ── 5. Live state: one row per Card Draw game ───────────────────────────────
-- phase is the Card Draw cycle (waiting_for_draw → open → locked → revealed →
-- waiting_for_draw). It is independent of games.status.
CREATE TABLE IF NOT EXISTS card_draw_games (
  game_id         INTEGER PRIMARY KEY,
  phase           TEXT NOT NULL DEFAULT 'waiting_for_draw',
  active_round_id INTEGER,
  revision        INTEGER NOT NULL DEFAULT 0,
  deck_frozen_at  TIMESTAMPTZ,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT card_draw_games_game_id_games_id_fk
    FOREIGN KEY (game_id) REFERENCES games (id) ON DELETE CASCADE,
  CONSTRAINT card_draw_games_active_round_fk
    FOREIGN KEY (game_id, active_round_id) REFERENCES card_draw_rounds (game_id, id),
  CONSTRAINT card_draw_games_phase_check
    CHECK (phase IN ('waiting_for_draw', 'open', 'locked', 'revealed')),
  CONSTRAINT card_draw_games_revision_check CHECK (revision >= 0),
  -- No round while waiting for a draw; otherwise exactly one, and only once
  -- the deck is frozen.
  CONSTRAINT card_draw_games_phase_round_check
    CHECK (
      (phase = 'waiting_for_draw' AND active_round_id IS NULL)
      OR (phase <> 'waiting_for_draw'
          AND active_round_id IS NOT NULL
          AND deck_frozen_at IS NOT NULL)
    )
);

-- ── 6. Submissions: what each player sent for a round ───────────────────────
CREATE TABLE IF NOT EXISTS card_draw_submissions (
  id               SERIAL PRIMARY KEY,
  game_id          INTEGER NOT NULL,
  round_id         INTEGER NOT NULL,
  user_id          INTEGER NOT NULL,
  submitted_answer TEXT NOT NULL,
  submitted_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT card_draw_submissions_game_id_games_id_fk
    FOREIGN KEY (game_id) REFERENCES games (id) ON DELETE CASCADE,
  CONSTRAINT card_draw_submissions_game_round_fk
    FOREIGN KEY (game_id, round_id) REFERENCES card_draw_rounds (game_id, id),
  CONSTRAINT card_draw_submissions_user_id_users_id_fk
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  -- One submission per player per round.
  CONSTRAINT card_draw_submissions_round_id_user_id_unique UNIQUE (round_id, user_id)
);

-- ── 7. Awards: points given for a round ─────────────────────────────────────
-- Kept apart from submissions so a special card can award points without a
-- fixed answer (is_correct stays NULL) or without any submission.
CREATE TABLE IF NOT EXISTS card_draw_awards (
  id         SERIAL PRIMARY KEY,
  game_id    INTEGER NOT NULL,
  round_id   INTEGER NOT NULL,
  user_id    INTEGER NOT NULL,
  points     INTEGER NOT NULL DEFAULT 0,
  is_correct BOOLEAN,
  awarded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT card_draw_awards_game_id_games_id_fk
    FOREIGN KEY (game_id) REFERENCES games (id) ON DELETE CASCADE,
  CONSTRAINT card_draw_awards_game_round_fk
    FOREIGN KEY (game_id, round_id) REFERENCES card_draw_rounds (game_id, id),
  CONSTRAINT card_draw_awards_user_id_users_id_fk
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT card_draw_awards_round_id_user_id_unique UNIQUE (round_id, user_id),
  CONSTRAINT card_draw_awards_points_check CHECK (points >= 0)
);

CREATE INDEX IF NOT EXISTS idx_card_draw_awards_game_user
  ON card_draw_awards (game_id, user_id);

COMMIT;
