/**
 * The host's Card Draw actions for the web app: open a card, lock answers,
 * reveal, draw the next card and finish the game. Each one answers with the
 * host's view of the game as it now stands. The mobile twin is
 * artifacts/mobile/lib/cardDrawHostApi.ts — keep the two in step.
 */
import { customFetch, type CardDrawHostView } from "@workspace/api-client-react";

const post = <T,>(path: string, body: object = {}) =>
  customFetch<T>(path, { method: "POST", body: JSON.stringify(body) });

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
