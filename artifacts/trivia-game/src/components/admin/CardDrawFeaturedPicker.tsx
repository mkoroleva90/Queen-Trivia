import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Star } from "lucide-react";
import { COPY } from "@workspace/copy";
import type { CardDrawLobby } from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { cardDrawErrorMessage, cardDrawLobbyKey, setCardDrawFeaturedPlayer } from "@/lib/cardDrawSetupApi";

type Props = {
  gameId: number;
  lobby: CardDrawLobby;
};

/**
 * The lobby's list of players when the deck holds a prediction card: the host
 * taps the player those cards are about. The choice is sent as that player's
 * participant id, and the server's answer replaces the lobby shown.
 * The mobile twin is artifacts/mobile/components/admin/CardDrawFeaturedPicker.tsx.
 */
export function CardDrawFeaturedPicker({ gameId, lobby }: Props) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);

  const choose = (participantId: number) => {
    if (saving || participantId === lobby.featuredParticipantId) return;
    setSaving(true);
    setCardDrawFeaturedPlayer(gameId, participantId)
      .then((next) => queryClient.setQueryData(cardDrawLobbyKey(gameId), next))
      .catch((err: unknown) =>
        toast({ variant: "destructive", title: cardDrawErrorMessage(err, COPY.cardDrawSetup.featuredFailed) }))
      .finally(() => setSaving(false));
  };

  return (
    <div className="mt-4" data-testid="card-draw-featured-picker">
      <p className="text-sm font-bold uppercase tracking-[0.12em] text-[#ffde17]">{COPY.cardDrawSetup.featuredTitle}</p>
      <p className="mt-1 text-sm text-[#9aa6bc]">{COPY.cardDrawSetup.featuredHelp}</p>
      <ul className="mt-3 flex flex-wrap gap-2">
        {lobby.players.map((player) => {
          const featured = player.participantId === lobby.featuredParticipantId;
          return (
            <li key={player.participantId} className="max-w-full">
              <button
                type="button"
                aria-pressed={featured}
                aria-label={featured
                  ? COPY.cardDrawSetup.featuredSelectedLabel(player.name)
                  : COPY.cardDrawSetup.featuredSelectLabel(player.name)}
                disabled={saving}
                onClick={() => choose(player.participantId)}
                className="flex max-w-full items-center gap-2 break-words rounded-full border px-4 py-2 text-left text-lg font-semibold transition disabled:opacity-60"
                style={{
                  borderColor: featured ? "#ffde17" : "#2b3446",
                  background: featured ? "rgba(255,222,23,.12)" : "#0a1019",
                  color: "#ffffff",
                  cursor: saving ? "default" : "pointer",
                }}
              >
                {featured && <Star className="h-4 w-4 shrink-0 fill-current text-[#ffde17]" aria-hidden />}
                <span className="min-w-0 break-words">{player.name}</span>
                {featured && (
                  <span className="shrink-0 text-xs font-bold uppercase tracking-[0.1em] text-[#ffde17]">
                    {COPY.cardDrawSetup.featuredTag}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
