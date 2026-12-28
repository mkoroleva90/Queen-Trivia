-- Card Draw prediction cards. Additive only: four new nullable columns, two
-- new foreign keys and one new check. Nothing is dropped, renamed or
-- rewritten, and every existing row keeps its meaning (all four columns start
-- empty). Safe to run more than once.
--
-- Apply manually with psql / executeSql AFTER 0015 and BEFORE deploying code
-- that includes the matching schema file (lib/db/src/schema/cardDraw.ts).
-- Never apply with drizzle push.
BEGIN;

-- ── 1. The featured player of a game ────────────────────────────────────────
-- Chosen by the host from the players who joined. Cleared automatically when
-- that player leaves the game. The server checks the participant belongs to
-- the same game.
ALTER TABLE card_draw_games
  ADD COLUMN IF NOT EXISTS featured_participant_id INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'card_draw_games_featured_participant_fk'
      AND conrelid = 'card_draw_games'::regclass
  ) THEN
    ALTER TABLE card_draw_games
      ADD CONSTRAINT card_draw_games_featured_participant_fk
      FOREIGN KEY (featured_participant_id) REFERENCES game_participants (id) ON DELETE SET NULL;
  END IF;
END $$;

-- ── 2. Who a prediction round is about, and whether it was voided ───────────
-- featured_user_id is fixed when the card is opened, so a later change of
-- featured player never rewrites a card that was already played. voided_at is
-- set at Reveal when the featured player gave no answer: nobody scores.
ALTER TABLE card_draw_rounds
  ADD COLUMN IF NOT EXISTS featured_user_id INTEGER;

ALTER TABLE card_draw_rounds
  ADD COLUMN IF NOT EXISTS voided_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'card_draw_rounds_featured_user_fk'
      AND conrelid = 'card_draw_rounds'::regclass
  ) THEN
    ALTER TABLE card_draw_rounds
      ADD CONSTRAINT card_draw_rounds_featured_user_fk
      FOREIGN KEY (featured_user_id) REFERENCES users (id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'card_draw_rounds_void_after_reveal_check'
      AND conrelid = 'card_draw_rounds'::regclass
  ) THEN
    ALTER TABLE card_draw_rounds
      ADD CONSTRAINT card_draw_rounds_void_after_reveal_check
      CHECK (voided_at IS NULL OR revealed_at IS NOT NULL);
  END IF;
END $$;

-- ── 3. The featured player's second choice ──────────────────────────────────
-- Their prediction of the most popular guess among the other players, sent
-- together with their own answer as one submission. Empty for everyone else.
ALTER TABLE card_draw_submissions
  ADD COLUMN IF NOT EXISTS predicted_answer TEXT;

COMMIT;
