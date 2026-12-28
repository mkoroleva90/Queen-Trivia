-- Card Draw grand finale. Additive only: two new columns and one new index.
-- Nothing is dropped, renamed or rewritten, and every existing row keeps its
-- meaning (no existing card is a finale, and no game has started one). Safe
-- to run more than once.
--
-- Apply manually with psql / executeSql AFTER 0017 and BEFORE deploying code
-- that includes the matching schema file (lib/db/src/schema/cardDraw.ts).
-- Never apply with drizzle push.
BEGIN;

-- The one card of a deck that is kept for the end of the game: everyone
-- answers it aloud and nobody scores. It is never drawn as a regular card.
ALTER TABLE card_draw_cards
  ADD COLUMN IF NOT EXISTS is_finale BOOLEAN NOT NULL DEFAULT FALSE;

-- A deck has at most one finale card.
CREATE UNIQUE INDEX IF NOT EXISTS card_draw_cards_one_finale_per_game
  ON card_draw_cards (game_id)
  WHERE is_finale;

-- When the host started the grand finale. Empty until then, and for every
-- game whose deck has no finale card.
ALTER TABLE card_draw_games
  ADD COLUMN IF NOT EXISTS finale_started_at TIMESTAMPTZ;

COMMIT;
