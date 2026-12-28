import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { CARD_DRAW_REJOIN_CODE_LENGTH } from "@workspace/api-zod";

/**
 * Rejoin codes for Card Draw.
 *
 * A player who lost their place (a new phone, a cleared browser) would
 * otherwise join again under the same name and become a second player. A
 * name is a label, not proof of who is typing it, so the name alone never
 * brings anyone back: the host makes a short code for that player on their
 * own screen and tells them. The code works once, for a few minutes, and
 * stops working after a few wrong tries. Only a hash of it is stored.
 */

/** How long a code works for. */
export const CARD_DRAW_REJOIN_CODE_TTL_MS = 10 * 60 * 1000;

/** Wrong tries after which a code stops working and the host makes a new one. */
export const CARD_DRAW_REJOIN_MAX_FAILED_ATTEMPTS = 5;

/** A name as it is compared: its ends trimmed, single spaces, any case. Never stored. */
export function comparablePlayerName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

/** A fresh code: digits only, so it is easy to read out. */
export function newRejoinCode(): string {
  let code = "";
  for (let index = 0; index < CARD_DRAW_REJOIN_CODE_LENGTH; index += 1) code += String(randomInt(10));
  return code;
}

/** A code as typed, with the spaces and dashes people add taken out. */
export function typedRejoinCode(typed: string): string {
  return typed.replace(/[\s-]/g, "");
}

/** What is stored for a code. Tied to its game and player, so a hash is no use anywhere else. */
export function hashRejoinCode(gameId: number, userId: number, code: string): string {
  return createHash("sha256").update(`card-draw-rejoin:${gameId}:${userId}:${code}`).digest("hex");
}

/** Whether a typed code is the one that was stored, compared in constant time. */
export function rejoinCodeMatches(gameId: number, userId: number, typed: string, storedHash: string): boolean {
  const given = Buffer.from(hashRejoinCode(gameId, userId, typedRejoinCode(typed)), "hex");
  const stored = Buffer.from(storedHash, "hex");
  return given.length === stored.length && timingSafeEqual(given, stored);
}
