/**
 * Card Draw sync for the web app: keeps a host screen's or a player's view of
 * a Card Draw game in step with the server.
 *
 * The rules live in @workspace/card-draw-sync, shared with the mobile app.
 * This file only connects them to the browser: the game socket, the fetch
 * helper and the tab's visibility. The mobile twin is
 * artifacts/mobile/hooks/useCardDrawSync.ts — keep the two in step.
 *
 * The player hook drives the Card Draw player screen, and the host hook the
 * host's shared screen.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  customFetch,
  type CardDrawHostView,
  type CardDrawPlayerView,
  type CardDrawSubmissionAck,
} from "@workspace/api-client-react";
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
} from "@workspace/card-draw-sync";
import { useGameSocket } from "./useGameSocket";

type GameCallbacks = {
  onGameEnded?: (p: { gameId: number }) => void;
  onPlayerKicked?: (p: { gameId: number; userId: number }) => void;
};

/** The snapshot for one role, kept current. */
function useCardDrawSnapshot<S extends CardDrawSnapshot>(
  gameId: number | null,
  role: "host" | "player",
  callbacks: GameCallbacks,
) {
  const [snapshot, setSnapshot] = useState<S | null>(null);
  const [connected, setConnected] = useState(false);
  const syncRef = useRef<CardDrawSync<S> | null>(null);

  // Declared before the socket hook, so the sync exists by the time the
  // socket has anything to say.
  useEffect(() => {
    if (!gameId) return;
    const sync = createCardDrawSync<S>({
      gameId,
      fetchSnapshot: () => customFetch<S>(`/api/games/${gameId}/card-draw/${role}`),
      onSnapshot: setSnapshot,
    });
    syncRef.current = sync;
    sync.start();
    if (document.visibilityState === "hidden") sync.notifyBackground();
    return () => {
      sync.stop();
      syncRef.current = null;
      setSnapshot(null);
    };
  }, [gameId, role]);

  const { rejoin } = useGameSocket(gameId, {
    onConnect: () => {
      setConnected(true);
      syncRef.current?.notifyConnected();
    },
    onDisconnect: () => {
      setConnected(false);
      syncRef.current?.notifyDisconnected();
    },
    onJoined: (joined) => {
      if (joined) setConnected(true);
      syncRef.current?.notifyMembership(joined);
    },
    onRoundChanged: (p) => syncRef.current?.notifyChanged(p),
    onRoundProgress: (p) => syncRef.current?.notifyChanged(p),
    onGameEnded: (p) => callbacks.onGameEnded?.(p),
    onPlayerKicked: (p) => callbacks.onPlayerKicked?.(p),
  });

  // Back in view, back online or restored from the page cache: make sure the
  // socket is in the room again and look at the game afresh.
  useEffect(() => {
    if (!gameId) return;
    function resume() {
      syncRef.current?.notifyForeground();
      rejoin();
    }
    function onVisibility() {
      if (document.visibilityState === "visible") resume();
      else syncRef.current?.notifyBackground();
    }
    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted) resume();
    }
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", resume);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", resume);
      window.removeEventListener("pageshow", onPageShow);
    };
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
  callbacks: Pick<GameCallbacks, "onGameEnded"> = {},
) {
  const { snapshot, connected, syncRef, refresh } = useCardDrawSnapshot<CardDrawHostView>(gameId, "host", callbacks);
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
  const { snapshot, connected, syncRef, refresh } = useCardDrawSnapshot<CardDrawPlayerView>(gameId, "player", callbacks);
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
              { method: "POST", body: JSON.stringify(submission) },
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
      if (!submitter) throw new CardDrawSubmitRefused("no_round");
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
