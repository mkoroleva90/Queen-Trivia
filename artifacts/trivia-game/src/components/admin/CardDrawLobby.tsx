import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, LifeBuoy, Loader2, Play } from "lucide-react";
import { COPY } from "@workspace/copy";
import { getListGamesQueryKey, useUpdateGame } from "@workspace/api-client-react";
import { buildJoinUrl, formatCardNumber, joinSiteLabel } from "@workspace/card-draw-setup";
import { JoinQr } from "@/components/JoinQr";
import { CardDrawFeaturedPicker } from "@/components/admin/CardDrawFeaturedPicker";
import { CardDrawRejoinDialog } from "@/components/admin/CardDrawRejoinDialog";
import { useToast } from "@/hooks/use-toast";
import {
  CARD_DRAW_LOBBY_REFRESH_MS,
  cardDrawErrorMessage,
  cardDrawLobbyKey,
  fetchCardDrawLobby,
} from "@/lib/cardDrawSetupApi";

type Props = {
  gameId: number;
  onClose: () => void;
  /** Called once the game has gone live. */
  onStarted: () => void;
};

/** This app's own public address, base path included: where the join page lives. */
function publicOrigin(): string {
  return `${window.location.origin}${import.meta.env.BASE_URL}`;
}

/**
 * The Card Draw lobby, filling the screen so the room can see it: the room
 * code, a QR code that opens the join page with the code filled in, and the
 * names of the players as they join. Nothing about answers is shown. When the
 * deck holds a prediction card, the host also picks the featured player here.
 * A player who lost their place gets a one-time rejoin code from here.
 * The mobile twin is artifacts/mobile/components/admin/CardDrawLobby.tsx.
 */
export function CardDrawLobby({ gameId, onClose, onStarted }: Props) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const updateGame = useUpdateGame();
  // The list of players to make a rejoin code for.
  const [rejoinOpen, setRejoinOpen] = useState(false);

  const { data: lobby, isError } = useQuery({
    queryKey: cardDrawLobbyKey(gameId),
    queryFn: () => fetchCardDrawLobby(gameId),
    // Players appear as they join.
    refetchInterval: CARD_DRAW_LOBBY_REFRESH_MS,
    retry: false,
  });

  const origin = publicOrigin();
  const waiting = lobby?.status === "waiting";
  // A deck with a prediction card is about one of the players who joined.
  const needsFeatured = lobby !== undefined && lobby.needsFeaturedPlayer && lobby.featuredParticipantId === null;
  const canStart = lobby !== undefined && waiting && lobby.launchAvailable && lobby.deckReady && !needsFeatured;

  const start = () => {
    updateGame.mutate(
      { gameId, data: { status: "active", hostPlaysAlong: false } },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getListGamesQueryKey() });
          queryClient.invalidateQueries({ queryKey: cardDrawLobbyKey(gameId) });
          onStarted();
        },
        onError: (err: unknown) =>
          toast({ variant: "destructive", title: cardDrawErrorMessage(err, COPY.cardDrawSetup.startFailed) }),
      },
    );
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-[#0d0f15] text-white" role="dialog" aria-modal="true" aria-label={COPY.cardDrawSetup.lobbyTitle}>
      <div className="mx-auto flex min-h-full w-full max-w-[1100px] flex-col px-5 py-6 md:px-10 md:py-8">
        <button
          type="button"
          onClick={onClose}
          className="mb-4 flex items-center gap-1.5 self-start text-sm font-semibold text-[#c5ccda] transition hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          {COPY.common.back}
        </button>

        <h2 className="text-[32px] font-bold leading-tight">{COPY.cardDrawSetup.lobbyTitle}</h2>
        {lobby && <p className="mt-1 break-words text-base text-[#9aa6bc]">{lobby.topic}</p>}

        {!lobby ? (
          <p className="mt-10 text-base text-[#9aa6bc]">
            {isError ? COPY.cardDrawSetup.lobbyLoadFailed : COPY.common.loading}
          </p>
        ) : (
          <div className="mt-8 grid flex-1 grid-cols-1 gap-8 md:grid-cols-2">
            {/* How to join */}
            <section className="flex flex-col items-center rounded-[24px] border border-[#1b2740] bg-[#0f1724] px-6 py-8 text-center">
              {lobby.accessCode ? (
                <>
                  <p className="text-sm font-bold uppercase tracking-[0.12em] text-[#9aa6bc]">{COPY.cardDrawSetup.lobbyScan}</p>
                  <div className="mt-4 rounded-2xl bg-white p-2">
                    <JoinQr
                      url={buildJoinUrl(origin, lobby.accessCode)}
                      size={260}
                      label={COPY.cardDrawSetup.qrLabel}
                    />
                  </div>
                  <p className="mt-6 text-base text-[#c5ccda]">
                    {COPY.cardDrawSetup.lobbyEnterCode(joinSiteLabel(origin))}
                  </p>
                  <p className="mt-2 break-all text-[44px] font-bold leading-none tracking-[0.12em] text-[#ffde17]">
                    {lobby.accessCode}
                  </p>
                </>
              ) : (
                <p className="text-base text-[#9aa6bc]">{COPY.cardDrawSetup.lobbyNoCode}</p>
              )}
            </section>

            {/* Who has joined */}
            <section className="flex flex-col rounded-[24px] border border-[#1b2740] bg-[#0f1724] px-6 py-8">
              <div className="flex items-baseline justify-between gap-3">
                <h3 className="text-xl font-bold">{COPY.cardDrawSetup.lobbyPlayers}</h3>
                <span className="text-base font-semibold text-[#19d2ed]">
                  {COPY.admin.playersCount(lobby.players.length)}
                </span>
              </div>
              {lobby.players.length === 0 ? (
                <p className="mt-4 text-base text-[#9aa6bc]">{COPY.cardDrawSetup.lobbyNoPlayers}</p>
              ) : lobby.needsFeaturedPlayer && lobby.status !== "completed" ? (
                <CardDrawFeaturedPicker gameId={gameId} lobby={lobby} />
              ) : (
                <ul className="mt-4 flex flex-wrap gap-2">
                  {lobby.players.map((player) => (
                    <li
                      key={player.userId}
                      className="max-w-full break-words rounded-full border border-[#2b3446] bg-[#0a1019] px-4 py-2 text-lg font-semibold"
                    >
                      {player.name}
                    </li>
                  ))}
                </ul>
              )}
              {lobby.players.length > 0 && lobby.status !== "completed" && (
                <button
                  type="button"
                  onClick={() => setRejoinOpen(true)}
                  data-testid="card-draw-rejoin-open"
                  className="mt-4 flex items-center gap-1.5 self-start text-sm font-semibold text-[#9aa6bc] underline-offset-4 transition hover:text-white hover:underline"
                >
                  <LifeBuoy className="h-4 w-4" /> {COPY.cardDrawRejoin.helpBtn}
                </button>
              )}

              <div className="mt-auto pt-8">
                {lobby.cardNumbers.length > 0 && (
                  <p className="mb-4 text-sm text-[#9aa6bc]">
                    {COPY.cardDrawSetup.cardList(lobby.cardNumbers.map(formatCardNumber).join(", "))}
                  </p>
                )}
                {lobby.finaleCardNumber !== null && (
                  <p className="-mt-2 mb-4 text-sm font-semibold text-[#ffe500]" data-testid="card-draw-lobby-finale">
                    {COPY.cardDrawSetup.finaleCard(formatCardNumber(lobby.finaleCardNumber))}
                  </p>
                )}
                {waiting ? (
                  <>
                    <button
                      type="button"
                      disabled={!canStart || updateGame.isPending}
                      onClick={start}
                      className="flex w-full items-center justify-center gap-2 rounded-[14px] bg-[#f5138c] py-4 text-lg font-bold text-white transition hover:bg-[#ff2a9c] disabled:opacity-40 disabled:hover:bg-[#f5138c]"
                    >
                      {updateGame.isPending
                        ? <><Loader2 className="h-5 w-5 animate-spin" />{COPY.cardDrawSetup.starting}</>
                        : <><Play className="h-5 w-5 fill-current" />{COPY.cardDrawSetup.startBtn}</>}
                    </button>
                    {!canStart && (
                      <p className="mt-3 text-center text-sm text-[#9aa6bc]">
                        {!lobby.deckReady
                          ? COPY.cardDrawSetup.startNeedsCards
                          : !lobby.launchAvailable
                            ? COPY.cardDrawSetup.startUnavailable
                            : COPY.cardDrawSetup.startNeedsFeatured}
                      </p>
                    )}
                  </>
                ) : (
                  lobby.status === "active" && (
                    <p className="text-center text-base font-semibold text-[#35d07f]">{COPY.cardDrawSetup.lobbyLive}</p>
                  )
                )}
              </div>
            </section>
          </div>
        )}
      </div>
      {rejoinOpen && lobby && (
        <CardDrawRejoinDialog
          gameId={gameId}
          players={lobby.players.map((player) => ({ userId: player.userId, name: player.name }))}
          onClose={() => setRejoinOpen(false)}
        />
      )}
    </div>
  );
}
