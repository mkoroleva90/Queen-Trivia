/**
 * The host's Card Draw actions for the mobile app: open a card, lock answers,
 * reveal, draw the next card and finish the game. Each one answers with the
 * host's view of the game as it now stands. The web twin is
 * artifacts/trivia-game/src/lib/cardDrawHostApi.ts — keep the two in step.
 */
import { customFetch, type CardDrawHostView, type CardDrawRejoinCode } from '@workspace/api-client-react';
import type { CardDrawPerformancePoints } from '@workspace/card-draw-sync';
import * as storage from '@/lib/storage';
import { ADMIN_TOKEN_KEY } from '@/context/AdminAuthContext';

/** The host's own token: a phone can hold a player session as well. */
async function hostHeaders(): Promise<Record<string, string>> {
  const token = await storage.getItem(ADMIN_TOKEN_KEY).catch(() => null);
  return token ? { authorization: `Bearer ${token}` } : {};
}

async function post<T>(path: string, body: object = {}): Promise<T> {
  return customFetch<T>(path, { method: 'POST', body: JSON.stringify(body), headers: await hostHeaders() });
}

/** Open the card with this number for everyone. */
export function openCardDrawCard(gameId: number, cardNumber: number): Promise<CardDrawHostView> {
  return post<CardDrawHostView>(`/api/games/${gameId}/card-draw/rounds`, { cardNumber });
}

/**
 * Stop answers for the card in play. `voidWithoutFeaturedAnswer` says the
 * host agreed to void a prediction card its featured player has not answered.
 */
export function lockCardDrawRound(
  gameId: number,
  roundId: number,
  voidWithoutFeaturedAnswer = false,
): Promise<CardDrawHostView> {
  return post<CardDrawHostView>(
    `/api/games/${gameId}/card-draw/rounds/${roundId}/lock`,
    voidWithoutFeaturedAnswer ? { voidWithoutFeaturedAnswer: true } : {},
  );
}

/** Score the locked card and show every answer. Safe to send twice. */
export function revealCardDrawRound(gameId: number, roundId: number): Promise<CardDrawHostView> {
  return post<CardDrawHostView>(`/api/games/${gameId}/card-draw/rounds/${roundId}/reveal`);
}

/**
 * Say who performed the dare or story card in play and give them 1 to 5
 * points, or 0 for a pass. This scores and reveals the card in one step.
 * Safe to send twice: the first award stands.
 */
export function awardCardDrawRound(
  gameId: number,
  roundId: number,
  userId: number,
  points: CardDrawPerformancePoints,
): Promise<CardDrawHostView> {
  return post<CardDrawHostView>(`/api/games/${gameId}/card-draw/rounds/${roundId}/award`, { userId, points });
}

/** Put the revealed card away and go back to the numbers. */
export function drawNextCardDrawCard(gameId: number, roundId: number): Promise<CardDrawHostView> {
  return post<CardDrawHostView>(`/api/games/${gameId}/card-draw/rounds/${roundId}/draw-next`);
}

/**
 * End the game. `confirmEarlyFinish` says the host agreed to finish while
 * some cards were never played.
 */
export async function finishCardDrawGame(gameId: number, confirmEarlyFinish: boolean): Promise<void> {
  await post<unknown>(`/api/games/${gameId}/card-draw/finish`, { confirmEarlyFinish });
}

/**
 * Start the grand finale: the deck's one unscored card, shown to everyone.
 * Refused until every other card has been played and put away. Safe to send
 * twice.
 */
export function startCardDrawFinale(gameId: number): Promise<CardDrawHostView> {
  return post<CardDrawHostView>(`/api/games/${gameId}/card-draw/finale`);
}

/**
 * Make a one-time rejoin code for a player who lost their place. The code is
 * returned once and is only ever shown on the host's screen.
 */
export function makeCardDrawRejoinCode(gameId: number, userId: number): Promise<CardDrawRejoinCode> {
  return post<CardDrawRejoinCode>(`/api/games/${gameId}/card-draw/players/${userId}/rejoin-code`);
}
