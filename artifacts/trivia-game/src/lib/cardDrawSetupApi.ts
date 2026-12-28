/**
 * Card Draw setup requests for the web app: whether setup is switched on, a
 * game's cards, and its lobby. The mobile twin is
 * artifacts/mobile/lib/cardDrawSetupApi.ts — keep the two in step.
 */
import { useQuery } from "@tanstack/react-query";
import {
  customFetch,
  type CardDrawAvailability,
  type CardDrawDeck,
  type CardDrawDeckInput,
  type CardDrawImportInput,
  type CardDrawLobby,
} from "@workspace/api-client-react";

export const cardDrawAvailabilityKey = ["card-draw", "availability"] as const;
export const cardDrawDeckKey = (gameId: number) => ["card-draw", "deck", gameId] as const;
export const cardDrawLobbyKey = (gameId: number) => ["card-draw", "lobby", gameId] as const;

/** How often the lobby looks for players who have just joined. */
export const CARD_DRAW_LOBBY_REFRESH_MS = 3_000;

export function fetchCardDrawAvailability(): Promise<CardDrawAvailability> {
  return customFetch<CardDrawAvailability>("/api/card-draw/availability");
}

export function fetchCardDrawDeck(gameId: number): Promise<CardDrawDeck> {
  return customFetch<CardDrawDeck>(`/api/games/${gameId}/card-draw/deck`);
}

export function saveCardDrawDeck(gameId: number, deck: CardDrawDeckInput): Promise<CardDrawDeck> {
  return customFetch<CardDrawDeck>(`/api/games/${gameId}/card-draw/deck`, {
    method: "PUT",
    body: JSON.stringify(deck),
  });
}

export function fetchCardDrawLobby(gameId: number): Promise<CardDrawLobby> {
  return customFetch<CardDrawLobby>(`/api/games/${gameId}/card-draw/lobby`);
}

/**
 * Choose the player prediction cards are about, by their participant id.
 * Answers with the lobby as it now stands.
 */
export function setCardDrawFeaturedPlayer(gameId: number, participantId: number | null): Promise<CardDrawLobby> {
  return customFetch<CardDrawLobby>(`/api/games/${gameId}/card-draw/featured-player`, {
    method: "PUT",
    body: JSON.stringify({ participantId }),
  });
}

/** Turn Card Draw on or off for a draft game, keeping the card numbers it has. */
export async function setCardDrawEnabled(gameId: number, enabled: boolean): Promise<CardDrawDeck> {
  const deck = await fetchCardDrawDeck(gameId);
  if (deck.enabled === enabled) return deck;
  return saveCardDrawDeck(gameId, { enabled, cards: deck.cards });
}

const UNAVAILABLE: CardDrawAvailability = { setup: false, launch: false };

/**
 * Whether Card Draw setup, and starting a Card Draw game, are switched on.
 * Both read as off until the server says otherwise, and if it cannot be asked.
 */
export function useCardDrawAvailability(): CardDrawAvailability {
  const { data } = useQuery({
    queryKey: cardDrawAvailabilityKey,
    queryFn: fetchCardDrawAvailability,
    staleTime: 60_000,
    retry: false,
  });
  return data ?? UNAVAILABLE;
}

/**
 * The question a Card Draw game keeps for its grand finale, by id. Null for a
 * game with no finale, and for any game that is not Card Draw. The finale is
 * never scored, so lists of a game's questions show it without points.
 */
export function useCardDrawFinaleQuestionId(game: { id: number; playMode?: string } | null | undefined): number | null {
  const enabled = game?.playMode === "card_draw";
  const { data: deck } = useQuery({
    queryKey: cardDrawDeckKey(game?.id ?? 0),
    queryFn: () => fetchCardDrawDeck(game?.id ?? 0),
    enabled,
    retry: false,
  });
  if (!enabled || !deck || deck.finaleCardNumber === null) return null;
  return deck.cards.find((card) => card.cardNumber === deck.finaleCardNumber)?.questionId ?? null;
}

/** The wording the server gave for a refusal, or the fallback when it gave none. */
export function cardDrawErrorMessage(err: unknown, fallback: string): string {
  const data = err && typeof err === "object" && "data" in err ? (err as { data: unknown }).data : null;
  const message = data && typeof data === "object" && "error" in data ? (data as { error: unknown }).error : null;
  return typeof message === "string" && message.trim() !== "" ? message : fallback;
}

/**
 * Save a whole deck the host read from a CSV and confirmed. Only the cards
 * are sent, never the file. The server saves all of them or none.
 */
export function importCardDrawDeck(gameId: number, body: CardDrawImportInput): Promise<CardDrawDeck> {
  return customFetch<CardDrawDeck>(`/api/games/${gameId}/card-draw/import`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}
