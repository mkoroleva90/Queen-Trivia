/**
 * Card Draw sync for the mobile app: keeps a host screen's or a player's view
 * of a Card Draw game in step with the server.
 *
 * The rules live in @workspace/card-draw-sync, shared with the web app. This
 * file only connects them to the phone: the role's socket, the fetch helper
 * with the role's token, and the app coming back to the foreground. The web
 * twin is artifacts/trivia-game/src/hooks/useCardDrawSync.ts — keep the two
 * in step.
 *
 * The player hook drives the Card Draw player screen, and the host hook the
 * host's shared screen.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
  customFetch,
  type CardDrawHostView,
  type CardDrawPlayerView,
  type CardDrawSubmissionAck,
} from '@workspace/api-client-react';
import {
  CardDrawSubmitRefused,
  cardDrawRecordedFromApiError,
  cardDrawRecordedFromReceipt,
  createCardDrawSubmitter,
  createCardDrawSync,
  type CardDrawRecorded,
  type CardDrawSnapshot,
  type CardDrawSubmission,
  type CardDrawSync,
} from '@workspace/card-draw-sync';
import * as storage from '@/lib/storage';
import { PLAYER_TOKEN_KEY } from '@/context/AuthContext';
import { ADMIN_TOKEN_KEY } from '@/context/AdminAuthContext';
import { useAdminGameSocket, useGameSocket } from './useSocket';

type GameCallbacks = {
  onGameEnded?: (p: { gameId: number }) => void;
  onPlayerKicked?: (p: { gameId: number; userId: number }) => void;
};

/**
 * The role's own token, never the other role's: a phone can hold both a
 * player session and a host session.
 */
async function roleHeaders(role: 'host' | 'player'): Promise<Record<string, string>> {
  const token = await storage
    .getItem(role === 'host' ? ADMIN_TOKEN_KEY : PLAYER_TOKEN_KEY)
    .catch(() => null);
  return token ? { authorization: `Bearer ${token}` } : {};
}

/** The snapshot for one role, kept current. */
function useCardDrawSnapshot<S extends CardDrawSnapshot>(
  gameId: number | null,
  role: 'host' | 'player',
  callbacks: GameCallbacks,
) {
  const [snapshot, setSnapshot] = useState<S | null>(null);
  const [connected, setConnected] = useState(false);
  const syncRef = useRef<CardDrawSync<S> | null>(null);

  // Declared before the socket hooks, so the sync exists by the time the
  // socket has anything to say.
  useEffect(() => {
    if (!gameId) return;
    const sync = createCardDrawSync<S>({
      gameId,
      fetchSnapshot: async () =>
        customFetch<S>(`/api/games/${gameId}/card-draw/${role}`, { headers: await roleHeaders(role) }),
      onSnapshot: setSnapshot,
    });
    syncRef.current = sync;
    sync.start();
    if (AppState.currentState !== 'active') sync.notifyBackground();
    return () => {
      sync.stop();
      syncRef.current = null;
      setSnapshot(null);
    };
  }, [gameId, role]);

  const socketCallbacks = {
    onConnect: () => {
      setConnected(true);
      syncRef.current?.notifyConnected();
    },
    onDisconnect: () => {
      setConnected(false);
      syncRef.current?.notifyDisconnected();
    },
    onJoined: (joined: boolean) => {
      if (joined) setConnected(true);
      syncRef.current?.notifyMembership(joined);
    },
    onRoundChanged: (p: { gameId: number; revision: number }) => syncRef.current?.notifyChanged(p),
    onGameEnded: (p: { gameId: number }) => callbacks.onGameEnded?.(p),
  };
  // Each role has its own socket; only the one for this role is opened.
  const playerSocket = useGameSocket(role === 'player' ? gameId : null, {
    ...socketCallbacks,
    onPlayerKicked: (p) => callbacks.onPlayerKicked?.(p),
  });
  const hostSocket = useAdminGameSocket(role === 'host' ? gameId : null, {
    ...socketCallbacks,
    onRoundProgress: (p) => syncRef.current?.notifyChanged(p),
  });
  const rejoin = role === 'host' ? hostSocket.rejoin : playerSocket.rejoin;

  // Back in the foreground: make sure the socket is in the room again and
  // look at the game afresh.
  useEffect(() => {
    if (!gameId) return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        syncRef.current?.notifyForeground();
        rejoin();
      } else {
        syncRef.current?.notifyBackground();
      }
    });
    return () => subscription.remove();
  }, [gameId, rejoin]);

  const refresh = useCallback(() => syncRef.current?.refresh() ?? Promise.resolve(), []);

  return { snapshot, connected, syncRef, refresh };
}

/**
 * The shared host screen's view of a Card Draw game.
 *
 * `ingest` takes the view that a host action (open, lock, reveal, draw next)
 * returns, so the screen updates without waiting for a refetch.
 */
export function useCardDrawHostSync(
  gameId: number | null,
  callbacks: Pick<GameCallbacks, 'onGameEnded'> = {},
) {
  const { snapshot, connected, syncRef, refresh } = useCardDrawSnapshot<CardDrawHostView>(gameId, 'host', callbacks);
  const ingest = useCallback((view: CardDrawHostView) => syncRef.current?.ingest(view) ?? false, [syncRef]);
  return { snapshot, connected, refresh, ingest };
}

/**
 * One player's view of a Card Draw game, and the way to answer the card in
 * play. `submit` sends at most one answer per card from this device: a second
 * tap, a retry after a dropped connection or a reload all come back with the
 * answer that was recorded first.
 */
export function useCardDrawPlayerSync(gameId: number | null, callbacks: GameCallbacks = {}) {
  const { snapshot, connected, syncRef, refresh } = useCardDrawSnapshot<CardDrawPlayerView>(gameId, 'player', callbacks);
  const [submitting, setSubmitting] = useState(false);
  // What this device was last told was recorded. It can arrive a moment
  // before the snapshot that shows it.
  const [receipt, setReceipt] = useState<CardDrawRecorded | null>(null);

  const submitter = useMemo(
    () => gameId
      ? createCardDrawSubmitter({
          getSnapshot: () => syncRef.current?.getSnapshot() ?? null,
          send: async (roundId, submission): Promise<CardDrawRecorded> => {
            const receipt = await customFetch<CardDrawSubmissionAck>(
              `/api/games/${gameId}/card-draw/rounds/${roundId}/submissions`,
              { method: 'POST', body: JSON.stringify(submission), headers: await roleHeaders('player') },
            );
            // Both choices, when the featured player answered a prediction card.
            return cardDrawRecordedFromReceipt(receipt);
          },
          recordedFromError: cardDrawRecordedFromApiError,
        })
      : null,
    [gameId, syncRef],
  );

  const submit = useCallback(
    async (submission: CardDrawSubmission): Promise<CardDrawRecorded> => {
      if (!submitter) throw new CardDrawSubmitRefused('no_round');
      setSubmitting(true);
      try {
        const recorded = await submitter.submit(submission);
        setReceipt(recorded);
        return recorded;
      } finally {
        setSubmitting(false);
        // Whatever happened, show what the server now holds.
        void syncRef.current?.refresh();
      }
    },
    [submitter, syncRef],
  );

  // Read during render: it follows the snapshot, which is state.
  const canSubmit = snapshot !== null && !submitting && (submitter?.canSubmit() ?? false);

  return { snapshot, connected, refresh, submit, submitting, canSubmit, receipt };
}
