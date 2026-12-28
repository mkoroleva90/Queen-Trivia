-- Card Draw dare and story cards. Additive only: one new nullable column and
-- one new foreign key. Nothing is dropped, renamed or rewritten, and every
-- existing row keeps its meaning (the column starts empty). Safe to run more
-- than once.
--
-- Apply manually with psql / executeSql AFTER 0016 and BEFORE deploying code
-- that includes the matching schema file (lib/db/src/schema/cardDraw.ts).
-- Never apply with drizzle push.
BEGIN;

-- Who performed a dare or story card: the player who drew it, chosen by the
-- host when they award the card. Empty for every other kind of card.
ALTER TABLE card_draw_rounds
  ADD COLUMN IF NOT EXISTS performer_user_id INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'card_draw_rounds_performer_user_fk'
      AND conrelid = 'card_draw_rounds'::regclass
  ) THEN
    ALTER TABLE card_draw_rounds
      ADD CONSTRAINT card_draw_rounds_performer_user_fk
      FOREIGN KEY (performer_user_id) REFERENCES users (id) ON DELETE SET NULL;
  END IF;
END $$;

COMMIT;
