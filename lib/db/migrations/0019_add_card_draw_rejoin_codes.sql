-- Card Draw rejoin codes. Additive only: one new table. No existing table is
-- changed. Safe to run more than once.
--
-- Apply manually with psql / executeSql AFTER 0018 and BEFORE deploying code
-- that includes the matching schema file (lib/db/src/schema/cardDraw.ts).
-- Never apply with drizzle push.
BEGIN;

-- A short code the host gives to a player who lost their place (a new phone,
-- a cleared browser), so they come back as the same player instead of joining
-- again as a second one. Typing the player's name is never enough.
--
-- At most one code per player per game. Only a hash of the code is kept; it
-- works once, for a short time, and stops working after a few wrong tries.
CREATE TABLE IF NOT EXISTS card_draw_rejoin_codes (
  id              SERIAL PRIMARY KEY,
  game_id         INTEGER NOT NULL REFERENCES games (id) ON DELETE CASCADE,
  user_id         INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  code_hash       TEXT NOT NULL,
  expires_at      TIMESTAMPTZ NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  used_at         TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT card_draw_rejoin_codes_game_user_key UNIQUE (game_id, user_id),
  CONSTRAINT card_draw_rejoin_codes_failed_attempts_check CHECK (failed_attempts >= 0)
);

COMMIT;
