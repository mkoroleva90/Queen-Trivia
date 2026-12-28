import { useState } from "react";
import { createPortal } from "react-dom";
import { Loader2 } from "lucide-react";
import { COPY } from "@workspace/copy";
import type { CardDrawRejoinCode } from "@workspace/api-client-react";
import { cardDrawHostErrorMessage } from "@workspace/card-draw-sync";
import { makeCardDrawRejoinCode } from "@/lib/cardDrawHostApi";

type Props = {
  gameId: number;
  /** Everyone who has joined from a phone. */
  players: Array<{ userId: number; name: string }>;
  onClose: () => void;
};

/**
 * Lets a player who lost their place back into a Card Draw game as
 * themselves. The host picks the player and is shown a one-time code to tell
 * them; the player types their name and that code on the join page. A name
 * alone never brings anyone back, so nobody can take a player over by typing
 * their name. No code is shown until the host asks for one, because this
 * screen is shared with the table.
 * The mobile twin is artifacts/mobile/components/admin/CardDrawRejoinDialog.tsx.
 */
export function CardDrawRejoinDialog({ gameId, players, onClose }: Props) {
  const [busyUserId, setBusyUserId] = useState<number | null>(null);
  const [made, setMade] = useState<CardDrawRejoinCode | null>(null);
  const [error, setError] = useState<string | null>(null);

  const make = (userId: number) => {
    if (busyUserId !== null) return;
    setBusyUserId(userId);
    setError(null);
    makeCardDrawRejoinCode(gameId, userId)
      .then(setMade)
      .catch((err: unknown) => setError(cardDrawHostErrorMessage(err) ?? COPY.cardDrawRejoin.failed))
      .finally(() => setBusyUserId(null));
  };

  // Drawn on the page itself, so it covers the whole screen whatever holds this one.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#060d17]/90 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="card-draw-rejoin-title"
        className="max-h-[90vh] w-full max-w-md space-y-4 overflow-y-auto rounded-2xl border border-[#1b2740] bg-[#0f1724] p-6"
        data-testid="card-draw-rejoin-dialog"
      >
        <p id="card-draw-rejoin-title" className="text-xl font-extrabold text-[#eef2f8]">
          {COPY.cardDrawRejoin.dialogTitle}
        </p>

        {made ? (
          <div className="space-y-4 text-center">
            <p className="text-sm font-bold uppercase tracking-[.16em] text-[#9aa6bc]" data-testid="card-draw-rejoin-for">
              {COPY.cardDrawRejoin.codeFor(made.name)}
            </p>
            <p
              className="rounded-2xl border-2 border-[#ffe500]/50 bg-[#ffe500]/10 py-5 font-mono text-5xl font-black tracking-[.3em] text-[#ffe500]"
              data-testid="card-draw-rejoin-code"
            >
              {made.code}
            </p>
            <p className="text-sm text-[#9aa6bc]">{COPY.cardDrawRejoin.codeNote}</p>
            <button
              type="button"
              onClick={() => setMade(null)}
              className="w-full rounded-xl border border-[#1b2740] py-3 text-base font-semibold text-[#9aa6bc] transition hover:brightness-110"
            >
              {COPY.cardDrawRejoin.anotherBtn}
            </button>
          </div>
        ) : (
          <>
            <p className="text-base leading-relaxed text-[#9aa6bc]">{COPY.cardDrawRejoin.dialogBody}</p>
            {players.length === 0 ? (
              <p className="text-sm text-[#66728a]">{COPY.cardDrawRejoin.noPlayers}</p>
            ) : (
              <ul className="space-y-2">
                {players.map((player) => (
                  <li key={player.userId}>
                    <button
                      type="button"
                      disabled={busyUserId !== null}
                      onClick={() => make(player.userId)}
                      aria-label={COPY.cardDrawRejoin.makeCodeLabel(player.name)}
                      data-testid="card-draw-rejoin-player"
                      className="flex w-full items-center gap-3 rounded-xl border border-[#1b2740] bg-[#0a1019] px-4 py-3 text-left text-lg font-semibold text-[#eef2f8] transition hover:border-[#ff0080]/60 disabled:opacity-60"
                    >
                      <span className="min-w-0 flex-1 truncate">{player.name}</span>
                      {busyUserId === player.userId && <Loader2 className="h-5 w-5 shrink-0 animate-spin text-[#9aa6bc]" />}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {busyUserId !== null && <p role="status" className="text-sm text-[#9aa6bc]">{COPY.cardDrawRejoin.making}</p>}
          </>
        )}

        {error && <p role="alert" className="text-sm font-semibold text-[#ffb3b3]">{error}</p>}

        <button
          type="button"
          onClick={onClose}
          data-testid="card-draw-rejoin-close"
          className="w-full rounded-xl bg-[#ff0080] py-3 text-base font-bold text-white transition hover:brightness-110"
        >
          {COPY.cardDrawRejoin.closeBtn}
        </button>
      </div>
    </div>,
    document.body,
  );
}
