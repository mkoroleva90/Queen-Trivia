/**
 * Local test setup for Card Draw: adds one draft Card Draw game with six
 * fictional cards and an unscored grand finale on card 18 to a local
 * database.
 *
 *   DATABASE_URL=postgresql://…@localhost/… \
 *     pnpm --filter @workspace/api-server run seed:card-draw-local -- --host-email you@example.test
 *
 * The game belongs to the host account with that email. If there is no such
 * account, set CARD_DRAW_LOCAL_HOST_PASSWORD and one is created with that
 * password, already verified, so you can sign in locally.
 *
 * Then run the server with CARD_DRAW_SETUP_ENABLED=true, sign in as that
 * host and open the game: its cards are in the editor and its lobby shows
 * the room code.
 *
 * This is for a developer's own machine only. It refuses to run when
 * NODE_ENV is production or when the database is not on this machine, and it
 * never prints a room code or a password.
 */

import { randomInt } from "node:crypto";
import { pathToFileURL } from "node:url";
import pg from "pg";
import bcrypt from "bcryptjs";
import { LOCAL_DECK, LOCAL_DECK_TOPIC, LOCAL_FINALE_CARD } from "./cardDrawLocalDeck.ts";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** Throws unless this is plainly a developer's own database. */
export function assertLocalDatabase(
  databaseUrl: string | undefined,
  env: Record<string, string | undefined> = process.env,
): void {
  if (env.NODE_ENV === "production") {
    throw new Error("The Card Draw test deck is for local testing only: NODE_ENV is production.");
  }
  if (!databaseUrl) throw new Error("DATABASE_URL must be set.");
  let host: string;
  try {
    host = new URL(databaseUrl).hostname;
  } catch {
    throw new Error("DATABASE_URL is not a valid address.");
  }
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error("The Card Draw test deck is for local testing only: the database is not on this machine.");
  }
}

// The same unambiguous letters and digits the server uses for room codes.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

function randomRoomCode(): string {
  return Array.from({ length: 10 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
}

export type SeededGame = { gameId: number; hostAccountId: number; createdHost: boolean };

/**
 * Add the test game. Everything is written together or not at all.
 * `hostPassword` is used only to create the host account when it is missing.
 */
export async function seedCardDrawLocal(
  pool: pg.Pool,
  { hostEmail, hostPassword }: { hostEmail: string; hostPassword?: string },
): Promise<SeededGame> {
  const email = hostEmail.trim().toLowerCase();
  if (!email.includes("@")) throw new Error("Give the host's email with --host-email.");

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    let createdHost = false;
    let host = (await client.query<{ id: number }>(
      "SELECT id FROM admin_accounts WHERE lower(email) = $1",
      [email],
    )).rows[0];
    if (!host) {
      if (!hostPassword || hostPassword.length < 8) {
        throw new Error(
          "No host account has that email. Sign up locally first, or set CARD_DRAW_LOCAL_HOST_PASSWORD (8 characters or more) to create one.",
        );
      }
      host = (await client.query<{ id: number }>(
        "INSERT INTO admin_accounts (email, password_hash, email_verified) VALUES ($1, $2, TRUE) RETURNING id",
        [email, await bcrypt.hash(hostPassword, 12)],
      )).rows[0]!;
      createdHost = true;
    }

    const game = (await client.query<{ id: number }>(
      `INSERT INTO games (topic, difficulty, question_count, status, access_code, created_by_admin, owner_admin_id, play_mode, host_plays_along)
       VALUES ($1, 'easy', $2, 'waiting', $3, TRUE, $4, 'card_draw', FALSE)
       RETURNING id`,
      [LOCAL_DECK_TOPIC, LOCAL_DECK.length + 1, randomRoomCode(), host.id],
    )).rows[0]!;

    // The six cards that are drawn, then the one kept for the grand finale.
    for (const [index, card] of [...LOCAL_DECK, LOCAL_FINALE_CARD].entries()) {
      const question = (await client.query<{ id: number }>(
        `INSERT INTO questions (game_id, question_text, question_type, correct_answer, options, points, order_index)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
         RETURNING id`,
        [
          game.id, card.questionText, card.questionType, card.correctAnswer,
          card.options === null ? null : JSON.stringify(card.options),
          // A dare or a story can earn up to five points; any other card, one.
          card.questionType === "dare" || card.questionType === "story" ? 5 : 1,
          index,
        ],
      )).rows[0]!;
      await client.query(
        "INSERT INTO card_draw_cards (game_id, card_number, question_id, is_finale) VALUES ($1, $2, $3, $4)",
        [game.id, card.cardNumber, question.id, card === LOCAL_FINALE_CARD],
      );
    }

    await client.query("COMMIT");
    return { gameId: game.id, hostAccountId: host.id, createdHost };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function main(): Promise<void> {
  assertLocalDatabase(process.env.DATABASE_URL);
  const hostEmail = argument("--host-email");
  if (!hostEmail) throw new Error("Give the host's email with --host-email.");

  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const seeded = await seedCardDrawLocal(pool, {
      hostEmail,
      hostPassword: process.env.CARD_DRAW_LOCAL_HOST_PASSWORD,
    });
    const cards = LOCAL_DECK.map((card) => String(card.cardNumber).padStart(2, "0")).join(", ");
    const finale = String(LOCAL_FINALE_CARD.cardNumber).padStart(2, "0");
    console.log(`Added "${LOCAL_DECK_TOPIC}" (game ${seeded.gameId}) with cards ${cards} and the grand finale on card ${finale}.`);
    if (seeded.createdHost) console.log("Created a verified local host account for that email.");
    console.log("Run the server with CARD_DRAW_SETUP_ENABLED=true and open the game as that host.");
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
