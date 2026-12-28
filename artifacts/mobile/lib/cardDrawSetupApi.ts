/**
 * Card Draw setup requests for the mobile app: whether setup is switched on,
 * a game's cards, and its lobby. The web twin is
 * artifacts/trivia-game/src/lib/cardDrawSetupApi.ts — keep the two in step.
 */
import { useQuery } from '@tanstack/react-query';
import {
  customFetch,
  type CardDrawAvailability,
  type CardDrawDeck,
  type CardDrawDeckInput,
  type CardDrawImportInput,
  type CardDrawLobby,
} from '@workspace/api-client-react';
import * as storage from '@/lib/storage';
import { ADMIN_TOKEN_KEY } from '@/context/AdminAuthContext';

export const cardDrawAvailabilityKey = ['card-draw', 'availability'] as const;
export const cardDrawDeckKey = (gameId: number) => ['card-draw', 'deck', gameId] as const;
export const cardDrawLobbyKey = (gameId: number) => ['card-draw', 'lobby', gameId] as const;

/** How often the lobby looks for players who have just joined. */
export const CARD_DRAW_LOBBY_REFRESH_MS = 3_000;

/** The host's own token: a phone can hold a player session as well. */
async function hostHeaders(): Promise<Record<string, string>> {
  const token = await storage.getItem(ADMIN_TOKEN_KEY).catch(() => null);
  return token ? { authorization: `Bearer ${token}` } : {};
}

export async function fetchCardDrawAvailability(): Promise<CardDrawAvailability> {
  return customFetch<CardDrawAvailability>('/api/card-draw/availability', { headers: await hostHeaders() });
}

export async function fetchCardDrawDeck(gameId: number): Promise<CardDrawDeck> {
  return customFetch<CardDrawDeck>(`/api/games/${gameId}/card-draw/deck`, { headers: await hostHeaders() });
}

export async function saveCardDrawDeck(gameId: number, deck: CardDrawDeckInput): Promise<CardDrawDeck> {
  return customFetch<CardDrawDeck>(`/api/games/${gameId}/card-draw/deck`, {
    method: 'PUT',
    headers: await hostHeaders(),
    body: JSON.stringify(deck),
  });
}

/**
 * Save a whole deck the host read from a CSV and confirmed. Only the cards
 * are sent, never the file. The server saves all of them or none.
 */
export async function importCardDrawDeck(gameId: number, body: CardDrawImportInput): Promise<CardDrawDeck> {
  return customFetch<CardDrawDeck>(`/api/games/${gameId}/card-draw/import`, {
    method: 'POST',
    headers: await hostHeaders(),
    body: JSON.stringify(body),
  });
}

export async function fetchCardDrawLobby(gameId: number): Promise<CardDrawLobby> {
  return customFetch<CardDrawLobby>(`/api/games/${gameId}/card-draw/lobby`, { headers: await hostHeaders() });
}

/**
 * Choose the player prediction cards are about, by their participant id.
 * Answers with the lobby as it now stands.
 */
export async function setCardDrawFeaturedPlayer(gameId: number, participantId: number | null): Promise<CardDrawLobby> {
  return customFetch<CardDrawLobby>(`/api/games/${gameId}/card-draw/featured-player`, {
    method: 'PUT',
    headers: await hostHeaders(),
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
  const enabled = game?.playMode === 'card_draw';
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
  const data = err && typeof err === 'object' && 'data' in err ? (err as { data: unknown }).data : null;
  const message = data && typeof data === 'object' && 'error' in data ? (data as { error: unknown }).error : null;
  return typeof message === 'string' && message.trim() !== '' ? message : fallback;
}
