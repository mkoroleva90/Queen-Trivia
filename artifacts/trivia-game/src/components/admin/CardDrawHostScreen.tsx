import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Crown, Hourglass, LifeBuoy, Loader2, Lock, PartyPopper, Sparkles, WifiOff, X } from "lucide-react";
import { COPY } from "@workspace/copy";
import { getListGamesQueryKey, type CardDrawHostView, type Game } from "@workspace/api-client-react";
import {
  CARD_DRAW_PERFORMANCE_PASS,
  CARD_DRAW_PERFORMANCE_SCORES,
  cardDrawGridColumns,
  cardDrawHostErrorMessage,
  cardDrawHostPerformance,
  cardDrawHostPrediction,
  cardDrawHostScreen,
  cardDrawPerformanceScoreColor,
  describeCardDrawAnswer,
  type CardDrawPerformancePoints,
} from "@workspace/card-draw-sync";
import { formatCardNumber } from "@workspace/card-draw-setup";
import { useCardDrawHostSync } from "@/hooks/useCardDrawSync";
import { getSafeImageUrl } from "@/pages/GamePlay";
import { CardDrawPredictionSummary } from "@/components/admin/CardDrawPredictionSummary";
import { CardDrawRejoinDialog } from "@/components/admin/CardDrawRejoinDialog";
import {
  awardCardDrawRound,
  drawNextCardDrawCard,
  finishCardDrawGame,
  lockCardDrawRound,
  openCardDrawCard,
  revealCardDrawRound,
  startCardDrawFinale,
} from "@/lib/cardDrawHostApi";

/** The fewer numbers on a row, the larger each one is drawn. */
const NUMBER_SIZE = { 3: "text-6xl sm:text-7xl", 4: "text-5xl sm:text-6xl", 5: "text-4xl sm:text-5xl" } as const;
/** Each number button is its own measuring box, so its digits can follow its width. */
const TILE_BOX = { containerType: "inline-size" } as const;
/** Digits that grow and shrink with their button. A browser that can't do this keeps NUMBER_SIZE. */
const TILE_DIGITS = { fontSize: "min(42cqw, 6rem)", lineHeight: 1 } as const;
/**
 * The grid is as wide as its panel, but never so wide that its rows run off the
 * bottom of the screen: the buttons are square, so its width sets its height.
 * 340px is the room the header and the panel's heading take above and below it.
 */
function gridMaxWidth(columns: number, tiles: number): string {
  const rows = Math.max(1, Math.ceil(tiles / columns));
  return `max(18rem, calc((100dvh - 340px - ${(rows - 1) * 12}px) / ${rows} * ${columns} + ${(columns - 1) * 12}px))`;
}

type Props = {
  game: Game;
  /** Called once the game is over, from this screen or any other. */
  onFinished: (gameId: number) => void;
};

const PANEL = "bg-[#0f1724] border border-[#1b2740] rounded-2xl";
const PRIMARY_BTN =
  "w-full rounded-2xl bg-[#ff0080] px-6 py-4 text-lg font-extrabold uppercase tracking-wider text-white transition hover:brightness-110 disabled:opacity-50";

/**
 * The host's shared screen for a live Card Draw game: the numbers to draw
 * from, the card in play with who has answered, then the results board.
 * Everything shown comes from the server's round, so a reload lands on the
 * same card and the same totals. It never shows what a player sent before
 * the reveal, and never the official answer.
 * A prediction card names its featured player, asks before locking without
 * their answer (keep waiting, or void the card), and once revealed shows
 * their answer, their prediction and how the others guessed.
 * A dare or story card is performed at the table: the host chooses who drew
 * it, taps a score from 1 to 5 (or Pass, for 0 points) and confirms the
 * player and the score before it is saved. Saving reveals the card, and the
 * award is shown above the board.
 * A deck may keep one card for a grand finale. It sits apart on the number
 * grid and says to save it for later if it is tapped early. Once every other
 * card has been played the scores are locked and the host starts the finale:
 * its question goes on every screen, everyone answers aloud, nothing is
 * scored, and the host reveals the final standings.
 * A player who lost their place gets a one-time rejoin code from here.
 * The mobile twin is artifacts/mobile/components/admin/CardDrawHostScreen.tsx.
 */
export function CardDrawHostScreen({ game, onFinished }: Props) {
  const queryClient = useQueryClient();
  const finishedRef = useRef(false);
  const finished = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    queryClient.invalidateQueries({ queryKey: getListGamesQueryKey() });
    onFinished(game.id);
  };

  const { snapshot, connected, refresh, ingest } = useCardDrawHostSync(game.id, { onGameEnded: finished });
  const screen = cardDrawHostScreen(snapshot);
  const finaleNumber = screen.finaleCardNumber;
  const finaleLabel = finaleNumber === null ? "" : formatCardNumber(finaleNumber);
  // The finale card has its own place on the grid, after the regular cards.
  const columns = cardDrawGridColumns(screen.cards.length + (finaleNumber === null ? 0 : 1));
  const round = snapshot?.round ?? null;
  const roundId = round?.roundId ?? null;

  // One action at a time: a second tap does nothing until the first is answered.
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"lock" | "void" | "finish" | null>(null);
  // Set only while the card in play is a prediction card.
  const prediction = cardDrawHostPrediction(snapshot);
  const featuredName = prediction?.featuredName ?? COPY.cardDrawHost.featuredFallback;
  // Set only while the card in play is a dare or story card.
  const performance = cardDrawHostPerformance(snapshot);
  // The player the host has picked as the one who drew the card, before awarding it.
  const [performerId, setPerformerId] = useState<number | null>(null);
  // The score the host tapped for that player, waiting to be confirmed. Nothing is saved until then.
  const [pendingPoints, setPendingPoints] = useState<CardDrawPerformancePoints | null>(null);
  // The finale card was tapped before its time: say so, and show nothing of the card.
  const [finaleNotice, setFinaleNotice] = useState(false);
  // The list of players to make a rejoin code for.
  const [rejoinOpen, setRejoinOpen] = useState(false);
  // Only say "reconnecting" once there has been a connection to lose.
  const wasConnected = useRef(false);
  if (connected) wasConnected.current = true;

  // A question asked about one card does not carry over to the next.
  useEffect(() => {
    setConfirm(null);
    setPerformerId(null);
    setPendingPoints(null);
    setFinaleNotice(false);
  }, [roundId, screen.stage]);

  const failed = (err: unknown) => {
    setError(cardDrawHostErrorMessage(err) ?? COPY.cardDrawHost.actionFailed);
    // Whatever happened, show what the server now holds.
    void refresh();
  };

  const act = (action: () => Promise<CardDrawHostView>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setConfirm(null);
    action()
      .then((view) => { ingest(view); })
      .catch(failed)
      .finally(() => setBusy(false));
  };

  const finish = () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setConfirm(null);
    finishCardDrawGame(game.id, screen.unplayedCards > 0)
      .then(finished)
      .catch(failed)
      .finally(() => setBusy(false));
  };

  const lock = (voidCard = false) => {
    if (roundId === null) return;
    act(() => lockCardDrawRound(game.id, roundId, voidCard));
  };

  // What the question on screen asks, and what agreeing to it does.
  const asking = confirm === "void"
    ? {
        title: COPY.cardDrawHost.voidWarnTitle(featuredName),
        body: COPY.cardDrawHost.voidWarnBody,
        cancel: COPY.cardDrawHost.lockCancelBtn,
        agree: COPY.cardDrawHost.voidConfirmBtn,
        run: () => lock(true),
      }
    : confirm === "lock"
      ? {
          title: COPY.cardDrawHost.lockWarnTitle(screen.missingCount),
          body: COPY.cardDrawHost.lockWarnBody,
          cancel: COPY.cardDrawHost.lockCancelBtn,
          agree: COPY.cardDrawHost.lockConfirmBtn,
          run: () => lock(),
        }
      : confirm === "finish"
        ? {
            title: COPY.cardDrawHost.finishTitle,
            body: screen.unplayedCards > 0
              ? COPY.cardDrawHost.finishEarlyBody(screen.unplayedCards)
              : COPY.cardDrawHost.finishBody,
            cancel: COPY.cardDrawHost.finishCancelBtn,
            agree: COPY.cardDrawHost.finishConfirmBtn,
            run: finish,
          }
        : null;

  const cardLabel = screen.cardNumber === null ? "" : formatCardNumber(screen.cardNumber);
  // Once the finale is on screen, its own button ends the game.
  const canFinish = screen.stage === "draw" || screen.stage === "revealed" || screen.stage === "finale_ready";
  // The last regular card is on the board and a finale is waiting.
  const finaleIsNext = finaleNumber !== null && screen.unplayedCards === 0;
  const finaleQuestion = snapshot?.finale?.question ?? null;
  const finaleImageUrl = getSafeImageUrl(finaleQuestion?.imageUrl);
  const finaleListed = (finaleQuestion?.options as { choices?: string[] } | null | undefined)?.choices;
  const imageUrl = getSafeImageUrl(round?.question?.imageUrl);
  const options = round?.question?.options as { choices?: string[] } | null | undefined;
  const listed = options?.choices;

  const performerName = screen.players.find((player) => player.userId === performerId)?.userName ?? null;

  /** What an award is called: its score's own name, or a pass. */
  const awardName = (points: number) => (points === CARD_DRAW_PERFORMANCE_PASS
    ? COPY.cardDraw.performancePassLabel
    : COPY.cardDraw.performanceScoreLabels[points] ?? "");

  // Saves the score the host confirmed. One request at a time; the server
  // keeps the first award, so a repeat changes nothing.
  const saveAward = () => {
    if (busy || roundId === null || performerId === null || pendingPoints === null) return;
    setBusy(true);
    setError(null);
    awardCardDrawRound(game.id, roundId, performerId, pendingPoints)
      .then((view) => { ingest(view); })
      .catch((err: unknown) => {
        setPendingPoints(null);
        setError(cardDrawHostErrorMessage(err) ?? COPY.cardDrawHost.awardFailed);
        // Whatever happened, show what the server now holds.
        void refresh();
      })
      .finally(() => setBusy(false));
  };

  // ── The card in play: its number and prompt ──
  const prompt = round && (
    <div className={`${PANEL} p-6 sm:p-8 space-y-5`}>
      <span className="inline-block rounded-xl border border-[#ffe500]/30 bg-[#ffe500]/10 px-4 py-2 text-2xl font-black tabular-nums tracking-wider text-[#ffe500]">
        {COPY.cardDrawPlay.cardLabel(cardLabel)}
      </span>
      {round.question && (
        <h2 className="break-words text-3xl font-extrabold leading-tight text-[#eef2f8] sm:text-4xl">
          {round.question.questionText}
        </h2>
      )}
      {prediction && screen.stage !== "revealed" && (
        <p className="text-lg font-semibold text-[#ffe500]" data-testid="card-draw-prediction-about">
          {COPY.cardDrawHost.predictionAbout(featuredName)}
        </p>
      )}
      {performance && screen.stage !== "revealed" && (
        <p className="text-lg font-semibold text-[#ffe500]" data-testid="card-draw-perform-about">
          {COPY.cardDrawHost.performAbout[performance.kind]}
        </p>
      )}
      {imageUrl && (
        <div className="overflow-hidden rounded-xl border border-[#1b2740] bg-[#0a1019]">
          <img src={imageUrl} alt="" className="max-h-72 w-full object-contain" />
        </div>
      )}
      {screen.stage !== "revealed" && listed && listed.length > 0 && (
        <ul className="grid gap-2 sm:grid-cols-2">
          {listed.map((item) => (
            <li key={item} className="break-words rounded-xl border border-[#1b2740] bg-[#0a1019] px-4 py-3 text-lg font-semibold text-[#eef2f8]">
              {item}
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  // ── Who has answered: names and a count, never what they sent ──
  const answers = (
    <div className={`${PANEL} p-5 space-y-4`}>
      <p className="text-3xl font-black tabular-nums text-[#eef2f8]" role="status" data-testid="card-draw-answered">
        {COPY.cardDrawHost.answered(screen.answeredCount, screen.playerCount)}
      </p>
      {screen.players.length === 0 ? (
        <p className="text-sm text-[#9aa6bc]">{COPY.cardDrawHost.noPlayers}</p>
      ) : (
        <ul className="space-y-2">
          {screen.players.map((player) => (
            <li key={player.userId} className="flex items-center gap-3 rounded-xl border border-[#1b2740] bg-[#0a1019] px-4 py-2.5">
              {player.answered
                ? <Check className="h-5 w-5 shrink-0 text-[#35d07f]" />
                : <Hourglass className="h-5 w-5 shrink-0 text-[#66728a]" />}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-lg font-semibold text-[#eef2f8]">{player.userName}</span>
                {prediction?.featuredUserId === player.userId && (
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-[#ffe500]">
                    {COPY.cardDrawHost.featuredTag}
                  </span>
                )}
              </span>
              <span className={`shrink-0 text-xs font-bold uppercase tracking-wider ${player.answered ? "text-[#35d07f]" : "text-[#66728a]"}`}>
                {player.answered
                  ? COPY.cardDrawHost.answeredTag
                  : screen.stage === "locked" ? COPY.cardDrawHost.noAnswerTag : COPY.cardDrawHost.waitingTag}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  // ── Totals, as they stood after the last reveal ──
  const standings = snapshot && snapshot.standings.length > 0 && (
    <div className={`${PANEL} p-5 space-y-3`}>
      <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-[.2em] text-[#66728a]" data-testid="card-draw-standings-title">
        {(screen.stage === "finale_ready" || screen.stage === "finale") && <Lock className="h-3.5 w-3.5" />}
        {screen.stage === "finale_ready" || screen.stage === "finale" ? COPY.cardDrawHost.scoresLocked : COPY.cardDrawHost.standingsTitle}
      </p>
      <ol className="space-y-1.5">
        {snapshot.standings.map((standing) => (
          <li key={standing.userId} className="flex items-center gap-3 text-[#eef2f8]">
            <span className="w-7 shrink-0 text-center text-sm font-bold tabular-nums text-[#9aa6bc]">{standing.rank}</span>
            <span className="min-w-0 flex-1 truncate text-base font-semibold">{standing.userName}</span>
            <span className="shrink-0 text-base font-bold tabular-nums text-[#ffe500]">{COPY.cardDrawHost.points(standing.totalPoints)}</span>
          </li>
        ))}
      </ol>
    </div>
  );

  let body: ReactNode = null;
  switch (screen.stage) {
    case "loading":
      body = (
        <div className="flex items-center justify-center gap-2 py-24 text-[#9aa6bc]" role="status">
          <Loader2 className="h-5 w-5 animate-spin" /> {COPY.common.loading}
        </div>
      );
      break;

    case "draw":
      body = (
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
          <div className={`${PANEL} p-6 sm:p-8 space-y-5`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-3xl font-extrabold text-[#eef2f8]">
                  {screen.unplayedCards === 0 ? COPY.cardDrawHost.allPlayedTitle : COPY.cardDrawHost.drawTitle}
                </h2>
                <p className="mt-1 text-base text-[#9aa6bc]">
                  {screen.unplayedCards === 0 ? COPY.cardDrawHost.allPlayedBody : COPY.cardDrawHost.drawBody}
                </p>
              </div>
              <p
                className="shrink-0 rounded-full border border-[#ff0080]/50 bg-[#ff0080]/10 px-4 py-2 text-lg font-extrabold tabular-nums text-[#eef2f8]"
                data-testid="card-draw-cards-left"
              >
                {COPY.cardDrawHost.cardsLeft(screen.unplayedCards, screen.cards.length)}
              </p>
            </div>
            <div
              className="grid gap-3"
              style={{
                gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                maxWidth: gridMaxWidth(columns, screen.cards.length + (finaleNumber === null ? 0 : 1)),
              }}
              data-testid="card-draw-grid"
            >
              {screen.cards.map((card) => {
                const label = formatCardNumber(card.cardNumber);
                return (
                  <button
                    key={card.cardNumber}
                    type="button"
                    disabled={card.played || busy}
                    onClick={() => act(() => openCardDrawCard(game.id, card.cardNumber))}
                    aria-label={card.played ? COPY.cardDrawHost.playedCardLabel(label) : COPY.cardDrawHost.openCardLabel(label)}
                    style={TILE_BOX}
                    className={
                      card.played
                        ? "flex aspect-square flex-col items-center justify-center rounded-2xl border border-[#1b2740] bg-[#0a1019] text-[#3b475c]"
                        : "flex aspect-square flex-col items-center justify-center rounded-2xl border-2 border-[#ff0080]/60 bg-[#ff0080]/10 text-white transition hover:bg-[#ff0080]/25 disabled:opacity-60"
                    }
                  >
                    <span className={`${NUMBER_SIZE[columns]} font-black tabular-nums ${card.played ? "line-through" : ""}`} style={TILE_DIGITS}>{label}</span>
                    {card.played && (
                      <span className="mt-1 text-[10px] font-bold uppercase tracking-[.18em]">{COPY.cardDrawHost.playedTag}</span>
                    )}
                  </button>
                );
              })}
              {finaleNumber !== null && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setFinaleNotice(true)}
                  aria-label={COPY.cardDrawHost.finaleCardLabel(finaleLabel)}
                  data-testid="card-draw-finale-tile"
                  style={TILE_BOX}
                  className="flex aspect-square flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#ffe500]/60 bg-[#ffe500]/10 text-[#ffe500] transition hover:bg-[#ffe500]/20 disabled:opacity-60"
                >
                  <span className={`${NUMBER_SIZE[columns]} font-black tabular-nums`} style={TILE_DIGITS}>{finaleLabel}</span>
                  <span className="mt-1 flex items-center gap-1 text-[10px] font-bold uppercase tracking-[.18em]">
                    <Lock className="h-3 w-3" /> {COPY.cardDrawHost.finaleTag}
                  </span>
                </button>
              )}
            </div>
            {finaleNotice && (
              <p
                role="status"
                data-testid="card-draw-finale-early"
                className="flex items-center justify-center gap-3 rounded-2xl border-2 border-[#ffe500]/50 bg-[#ffe500]/10 px-5 py-4 text-center text-2xl font-extrabold text-[#ffe500]"
              >
                <PartyPopper className="h-7 w-7 shrink-0" /> {COPY.cardDraw.finaleTooEarly}
              </p>
            )}
          </div>
          {standings}
        </div>
      );
      break;

    case "finale_ready":
      body = (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="space-y-5 rounded-3xl border-2 border-[#ffe500]/50 bg-gradient-to-br from-[#ff0080]/20 via-[#0f1724] to-[#ffe500]/15 p-8 text-center sm:p-12">
            <PartyPopper className="mx-auto h-16 w-16 text-[#ffe500]" />
            <h2 className="text-4xl font-black text-[#eef2f8] sm:text-5xl">{COPY.cardDrawHost.finaleReadyTitle}</h2>
            <p className="text-xl text-[#c9d3e6]">{COPY.cardDrawHost.finaleReadyBody}</p>
            <button
              type="button"
              disabled={busy}
              onClick={() => act(() => startCardDrawFinale(game.id))}
              data-testid="card-draw-finale-start"
              className="mx-auto flex w-full max-w-xl items-center justify-center gap-3 rounded-2xl bg-gradient-to-r from-[#ff0080] to-[#ff7a00] px-8 py-6 text-2xl font-black uppercase tracking-wider text-white shadow-[0_0_40px_rgba(255,0,128,.45)] transition hover:brightness-110 disabled:opacity-50"
            >
              <Sparkles className="h-7 w-7" /> {busy ? COPY.cardDrawHost.finaleStarting : COPY.cardDrawHost.finaleStartBtn}
            </button>
          </div>
          {standings}
        </div>
      );
      break;

    case "finale":
      body = (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div
            className="relative space-y-4 overflow-hidden rounded-3xl border-2 border-[#ffe500]/60 bg-gradient-to-br from-[#ff0080]/25 via-[#0f1724] to-[#ffe500]/20 p-6 text-center shadow-[0_0_60px_rgba(255,0,128,.25)] sm:p-8"
            data-testid="card-draw-finale"
          >
            <Sparkles className="absolute left-5 top-5 h-7 w-7 animate-pulse text-[#ffe500]" aria-hidden="true" />
            <Sparkles className="absolute right-6 top-8 h-5 w-5 animate-pulse text-[#ff5aa8]" aria-hidden="true" />
            <Sparkles className="absolute bottom-1.5 left-3 h-4 w-4 animate-pulse text-[#ff5aa8]" aria-hidden="true" />
            <Sparkles className="absolute bottom-1.5 right-3 h-4 w-4 animate-pulse text-[#ffe500]" aria-hidden="true" />
            <div className="space-y-2">
              <PartyPopper className="mx-auto h-10 w-10 text-[#ffe500]" />
              <h2 className="bg-gradient-to-r from-[#ffe500] via-[#ff7a00] to-[#ff0080] bg-clip-text text-4xl font-black uppercase tracking-wide text-transparent xl:text-5xl">
                {COPY.cardDraw.finaleTitle}
              </h2>
              <p
                className="inline-block rounded-full border border-[#ffe500]/50 bg-[#ffe500]/15 px-5 py-2 text-base font-extrabold uppercase tracking-[.12em] text-[#ffe500]"
                data-testid="card-draw-finale-tagline"
              >
                {COPY.cardDraw.finaleTagline}
              </p>
            </div>
            {finaleQuestion && (
              <p className="break-words text-3xl font-extrabold leading-tight text-[#eef2f8] sm:text-4xl" data-testid="card-draw-finale-question">
                {finaleQuestion.questionText}
              </p>
            )}
            {finaleImageUrl && (
              <div className="overflow-hidden rounded-xl border border-[#1b2740] bg-[#0a1019]">
                <img src={finaleImageUrl} alt="" className="max-h-72 w-full object-contain" />
              </div>
            )}
            {finaleListed && finaleListed.length > 0 && (
              <ul className="grid gap-2 text-left sm:grid-cols-2">
                {finaleListed.map((item) => (
                  <li key={item} className="break-words rounded-xl border border-[#1b2740] bg-[#0a1019] px-4 py-3 text-lg font-semibold text-[#eef2f8]">
                    {item}
                  </li>
                ))}
              </ul>
            )}
            <p className="text-lg text-[#c9d3e6]">{COPY.cardDrawHost.finaleHostNote}</p>
            <button
              type="button"
              disabled={busy}
              onClick={finish}
              data-testid="card-draw-finale-reveal"
              className="mx-auto flex w-full max-w-xl items-center justify-center gap-3 rounded-2xl bg-gradient-to-r from-[#ff0080] to-[#ff7a00] px-6 py-5 text-xl font-black uppercase tracking-wider text-white shadow-[0_0_40px_rgba(255,0,128,.45)] transition hover:brightness-110 disabled:opacity-50"
            >
              <Crown className="h-7 w-7" /> {busy ? COPY.cardDrawHost.finaleRevealing : COPY.cardDrawHost.finaleRevealBtn}
            </button>
          </div>
          {standings}
        </div>
      );
      break;

    case "open":
    case "locked":
      body = (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
          {prompt}
          <div className="space-y-4">
            {screen.stage === "locked" && (
              <div className={`${PANEL} p-5 space-y-1`} role="status">
                <p className="flex items-center gap-2 text-xl font-extrabold text-[#ffe500]">
                  <Lock className="h-5 w-5" /> {COPY.cardDrawHost.lockedTitle}
                </p>
                <p className="text-sm text-[#9aa6bc]">{COPY.cardDrawHost.lockedBody}</p>
              </div>
            )}
            {answers}
            {screen.stage === "open" ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => (
                  // A prediction card cannot be scored without its featured player's answer.
                  prediction?.lockNeedsVoid ? setConfirm("void")
                    : screen.missingCount > 0 ? setConfirm("lock")
                      : lock()
                )}
                className={PRIMARY_BTN}
              >
                {COPY.cardDrawHost.lockBtn}
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => roundId !== null && act(() => revealCardDrawRound(game.id, roundId))}
                className={PRIMARY_BTN}
              >
                {COPY.cardDrawHost.revealBtn}
              </button>
            )}
          </div>
        </div>
      );
      break;

    case "performing":
      body = (
        <div className="space-y-4">
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
            {prompt}
            <div className={`${PANEL} p-5 space-y-4`} data-testid="card-draw-performer-picker">
              <div>
                <p className="text-2xl font-black text-[#eef2f8]">{COPY.cardDrawHost.performPickTitle}</p>
                <p className="mt-1 text-sm text-[#9aa6bc]">{COPY.cardDrawHost.performPickHint}</p>
              </div>
              {screen.players.length === 0 ? (
                <p className="text-sm text-[#9aa6bc]">{COPY.cardDrawHost.noPlayers}</p>
              ) : (
                <ul className="grid gap-2 sm:grid-cols-2">
                  {screen.players.map((player) => {
                    const picked = performerId === player.userId;
                    return (
                      <li key={player.userId}>
                        <button
                          type="button"
                          disabled={busy}
                          aria-pressed={picked}
                          aria-label={COPY.cardDrawHost.performPickLabel(player.userName)}
                          onClick={() => setPerformerId(player.userId)}
                          className={`flex w-full items-center gap-3 rounded-xl border-2 px-4 py-3 text-left transition disabled:opacity-60 ${
                            picked ? "border-[#ffe500] bg-[#ffe500]/10" : "border-[#1b2740] bg-[#0a1019] hover:border-[#33415c]"
                          }`}
                        >
                          {picked
                            ? <Check className="h-5 w-5 shrink-0 text-[#ffe500]" />
                            : <span className="h-5 w-5 shrink-0 rounded-full border-2 border-[#33415c]" />}
                          <span className="min-w-0 flex-1 truncate text-lg font-semibold text-[#eef2f8]">{player.userName}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
          {/* The full width of the screen, so each score button is large enough to tap from arm's length. */}
          <div className={`${PANEL} p-5 space-y-4`} data-testid="card-draw-score-panel">
            <p className="text-2xl font-black text-[#eef2f8]" data-testid="card-draw-score-title">
              {performerName === null ? COPY.cardDrawHost.scoreNeedsPlayer : COPY.cardDrawHost.scoreTitle(performerName)}
            </p>
            {/* Side by side on a tablet; one under another on a narrow screen, where five across would be too small. */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-5 sm:gap-3">
              {CARD_DRAW_PERFORMANCE_SCORES.map((points) => {
                const color = cardDrawPerformanceScoreColor(points);
                const label = COPY.cardDraw.performanceScoreLabels[points];
                return (
                  <button
                    key={points}
                    type="button"
                    disabled={busy || performerId === null}
                    aria-label={COPY.cardDrawHost.scoreBtnLabel(points, label)}
                    onClick={() => setPendingPoints(points)}
                    data-testid={`card-draw-score-${points}`}
                    style={{ borderColor: color, backgroundColor: `${color}1f`, boxShadow: `0 10px 28px -14px ${color}` }}
                    className="flex min-h-[72px] items-center gap-4 rounded-2xl border-2 px-5 py-3 transition hover:-translate-y-0.5 hover:brightness-125 active:translate-y-0 disabled:opacity-40 disabled:hover:translate-y-0 sm:min-h-[148px] sm:flex-col sm:justify-center sm:gap-2 sm:px-2 sm:py-4"
                  >
                    {points === 5
                      ? <Crown className="h-5 w-5" style={{ color }} aria-hidden="true" />
                      : <span className="hidden h-5 sm:block" aria-hidden="true" />}
                    <span className="text-5xl font-black leading-none tabular-nums sm:text-6xl" style={{ color }}>{points}</span>
                    <span className="text-sm font-extrabold uppercase leading-tight tracking-wide text-[#eef2f8] sm:text-center sm:text-[13px]">
                      {label}
                    </span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              disabled={busy || performerId === null}
              onClick={() => setPendingPoints(CARD_DRAW_PERFORMANCE_PASS)}
              data-testid="card-draw-score-pass"
              className="flex w-full items-baseline justify-center gap-2 rounded-2xl border-2 border-dashed border-[#33415c] bg-[#0a1019] px-4 py-3 transition hover:brightness-125 disabled:opacity-40"
            >
              <span className="text-lg font-extrabold uppercase tracking-wider text-[#eef2f8]">{COPY.cardDrawHost.passBtn}</span>
              <span className="text-sm font-semibold text-[#9aa6bc]">{COPY.cardDrawHost.passBtnNote}</span>
            </button>
          </div>
        </div>
      );
      break;

    case "revealed":
      body = (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          {prompt}
          <div className="space-y-4">
            {prediction && <CardDrawPredictionSummary prediction={prediction} />}
            {/* A dare or story card: who drew it and what the host gave, large enough to read across the room. */}
            {performance && performance.points !== null && (
              <div
                className="rounded-2xl border-2 p-6 text-center"
                style={{
                  borderColor: cardDrawPerformanceScoreColor(performance.points),
                  backgroundColor: `${cardDrawPerformanceScoreColor(performance.points)}1a`,
                }}
                role="status"
                data-testid="card-draw-award-banner"
              >
                <p className="break-words text-2xl font-extrabold text-[#eef2f8]">
                  {COPY.cardDrawHost.awardedTitle(performance.performerName ?? COPY.cardDrawHost.performedTag)}
                </p>
                <p
                  className="mt-1 text-7xl font-black leading-none tabular-nums"
                  style={{ color: cardDrawPerformanceScoreColor(performance.points) }}
                >
                  {performance.points}
                </p>
                <p className="mt-2 text-lg font-extrabold uppercase tracking-wider text-[#eef2f8]">
                  {COPY.cardDraw.performancePoints(performance.points)} · {awardName(performance.points)}
                </p>
              </div>
            )}
            <div className={`${PANEL} p-5 space-y-3`}>
              <p className="text-xs font-bold uppercase tracking-[.2em] text-[#66728a]">{COPY.cardDrawHost.boardTitle}</p>
              <div className="overflow-x-auto">
                <table className="w-full text-left" data-testid="card-draw-board">
                  <thead>
                    <tr className="text-[11px] font-bold uppercase tracking-wider text-[#66728a]">
                      <th className="py-2 pr-3">{COPY.cardDrawHost.colRank}</th>
                      <th className="py-2 pr-3">{COPY.cardDrawHost.colPlayer}</th>
                      <th className="py-2 pr-3">{COPY.cardDrawHost.colAnswer}</th>
                      <th className="py-2 pr-3 text-right">{COPY.cardDrawHost.colCard}</th>
                      <th className="py-2 text-right">{COPY.cardDrawHost.colTotal}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(screen.board ?? []).map((row) => {
                      const shown = describeCardDrawAnswer(row.answer);
                      // On a dare or story card nobody sent anything: the line says who drew it.
                      const performed = performance
                        ? (performance.performerUserId === row.userId
                            ? COPY.cardDrawHost.performedTag
                            : COPY.cardDrawHost.notPerformedMark)
                        : null;
                      // The featured player's line shows both of their choices.
                      const both = prediction?.outcome?.kind === "scored"
                        && prediction.featuredUserId === row.userId
                        && prediction.outcome.featuredPrediction !== null
                        ? COPY.cardDrawHost.predictionFeaturedAnswer(
                            prediction.outcome.featuredAnswer,
                            prediction.outcome.featuredPrediction,
                          )
                        : null;
                      return (
                        <tr key={row.userId} className="border-t border-[#1b2740] align-top text-[#eef2f8]">
                          <td className="py-3 pr-3 text-xl font-black tabular-nums text-[#9aa6bc]">{row.rank}</td>
                          <td className="py-3 pr-3 text-lg font-bold">{row.userName}</td>
                          <td className={`py-3 pr-3 text-base ${performed === null && shown.kind === "none" ? "text-[#66728a]" : ""}`}>
                            {performed ?? both ?? (shown.kind === "text" ? shown.text : COPY.cardDrawHost.noAnswer)}
                          </td>
                          <td className={`py-3 pr-3 text-right text-xl font-black tabular-nums ${row.points > 0 ? "text-[#35d07f]" : "text-[#66728a]"}`}>
                            {COPY.cardDrawHost.pointChange(row.points)}
                          </td>
                          <td className="py-3 text-right text-xl font-black tabular-nums text-[#ffe500]">{row.totalPoints}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {!prediction && !performance && <p className="text-xs text-[#66728a]">{COPY.cardDrawHost.keyNote}</p>}
            </div>
            <button
              type="button"
              disabled={busy || roundId === null}
              onClick={() => roundId !== null && act(() => drawNextCardDrawCard(game.id, roundId))}
              className={PRIMARY_BTN}
            >
              {finaleIsNext ? COPY.cardDrawHost.finaleContinueBtn : COPY.cardDrawHost.drawNextBtn}
            </button>
          </div>
        </div>
      );
      break;
  }

  // Drawn on the page itself, so it covers the whole screen whatever holds this one.
  const dialog = asking && createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#060d17]/90 p-4 backdrop-blur-sm">
      <div role="alertdialog" aria-modal="true" aria-labelledby="card-draw-confirm-title" className="w-full max-w-md space-y-4 rounded-2xl border border-[#1b2740] bg-[#0f1724] p-6">
        <p id="card-draw-confirm-title" className="text-xl font-extrabold text-[#eef2f8]">
          {asking.title}
        </p>
        <p className="text-base leading-relaxed text-[#9aa6bc]">{asking.body}</p>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={() => setConfirm(null)}
            className="flex-1 rounded-xl border border-[#1b2740] py-3 text-base font-semibold text-[#9aa6bc] transition hover:brightness-110"
          >
            {asking.cancel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={asking.run}
            className="flex-1 rounded-xl bg-[#ff0080] py-3 text-base font-bold text-white transition hover:brightness-110 disabled:opacity-50"
          >
            {asking.agree}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );

  // The award the host is about to save: who and how much, shown before anything is saved.
  const awardDialog = pendingPoints !== null && performerName !== null && createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#060d17]/90 p-4 backdrop-blur-sm">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="card-draw-award-confirm-title"
        className="w-full max-w-md space-y-5 rounded-2xl border border-[#1b2740] bg-[#0f1724] p-6 text-center"
        data-testid="card-draw-award-confirm"
      >
        <p id="card-draw-award-confirm-title" className="text-sm font-bold uppercase tracking-[.2em] text-[#9aa6bc]">
          {COPY.cardDrawHost.confirmTitle}
        </p>
        <p className="break-words text-3xl font-black text-[#eef2f8]" data-testid="card-draw-award-confirm-player">
          {performerName}
        </p>
        <div
          className="rounded-2xl border-2 px-4 py-5"
          style={{
            borderColor: cardDrawPerformanceScoreColor(pendingPoints),
            backgroundColor: `${cardDrawPerformanceScoreColor(pendingPoints)}1f`,
          }}
          data-testid="card-draw-award-confirm-score"
        >
          <p className="text-7xl font-black leading-none tabular-nums" style={{ color: cardDrawPerformanceScoreColor(pendingPoints) }}>
            {pendingPoints}
          </p>
          <p className="mt-2 text-base font-extrabold uppercase tracking-wider text-[#eef2f8]">
            {COPY.cardDraw.performancePoints(pendingPoints)} · {awardName(pendingPoints)}
          </p>
        </div>
        <div className="flex gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => setPendingPoints(null)}
            data-testid="card-draw-award-change"
            className="flex-1 rounded-xl border border-[#1b2740] py-4 text-base font-semibold text-[#9aa6bc] transition hover:brightness-110 disabled:opacity-50"
          >
            {COPY.cardDrawHost.confirmChangeBtn}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={saveAward}
            data-testid="card-draw-award-save"
            className="flex-1 rounded-xl bg-[#ff0080] py-4 text-base font-bold text-white transition hover:brightness-110 disabled:opacity-50"
          >
            {busy ? COPY.cardDrawHost.confirmSaving : COPY.cardDrawHost.confirmSaveBtn}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );

  return (
    // The extra padding clears the console's fixed bars on a tablet held upright.
    <div className="space-y-5 animate-in fade-in duration-300 md:pt-6 md:pb-10 lg:pt-0 lg:pb-0" data-card-draw-host-stage={screen.stage}>
      {dialog}
      {awardDialog}
      {rejoinOpen && (
        <CardDrawRejoinDialog
          gameId={game.id}
          players={(snapshot?.standings ?? []).map((standing) => ({ userId: standing.userId, name: standing.userName }))}
          onClose={() => setRejoinOpen(false)}
        />
      )}

      {/* ── Topbar: LIVE badge · title · room code · finish ── */}
      <div className="flex flex-wrap items-center gap-3 border-b border-[#16223a] pb-4">
        <div className="flex shrink-0 items-center gap-1.5 rounded-full border border-[#ff0080]/40 bg-[#ff0080]/15 px-2.5 py-1">
          <span className="h-[7px] w-[7px] animate-pulse rounded-full bg-[#ff0080]" />
          <span className="text-[9px] font-extrabold tracking-[.16em] text-[#ff5aa8]">{COPY.admin.livePill}</span>
        </div>
        <h1 className="min-w-0 truncate text-lg font-extrabold text-[#eef2f8]">{game.topic}</h1>
        <div className="ml-auto flex items-center gap-3">
          {game.accessCode && (
            <span className="flex items-center gap-1.5 rounded-md border border-[#1b2740] bg-[#0a1019] px-2.5 py-1 font-mono text-sm tracking-widest text-[#eef2f8]">
              <span className="font-sans text-[10px] font-bold uppercase tracking-wider text-[#66728a]">{COPY.cardDrawHost.roomCode}</span>
              {game.accessCode}
            </span>
          )}
          <button
            type="button"
            onClick={() => setRejoinOpen(true)}
            data-testid="card-draw-rejoin-open"
            className="flex items-center gap-1.5 rounded-lg border border-[#1b2740] px-3 py-2 text-xs font-bold text-[#9aa6bc] transition hover:brightness-125"
          >
            <LifeBuoy className="h-3.5 w-3.5" /> {COPY.cardDrawRejoin.helpBtn}
          </button>
          {canFinish && (
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirm("finish")}
              className="rounded-lg border border-[#ff6b6b]/30 bg-[#ff6b6b]/10 px-3.5 py-2 text-xs font-bold text-[#ff6b6b] transition hover:brightness-110 disabled:opacity-50"
            >
              {COPY.cardDrawHost.finishBtn}
            </button>
          )}
        </div>
      </div>

      {!connected && wasConnected.current && (
        <p role="status" className="flex items-center justify-center gap-2 rounded-xl border border-[#ffe500]/25 bg-[#ffe500]/10 py-2 text-sm font-semibold text-[#ffe500]">
          <WifiOff className="h-4 w-4" /> {COPY.cardDrawHost.reconnecting}
        </p>
      )}

      {error && (
        <div role="alert" className="flex items-start gap-3 rounded-xl border border-[#ff6b6b]/40 bg-[#ff6b6b]/10 px-4 py-3 text-[#ffb3b3]">
          <p className="flex-1 text-sm font-semibold">{error}</p>
          <button type="button" onClick={() => setError(null)} aria-label={COPY.common.close} className="shrink-0 p-0.5 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {body}
    </div>
  );
}
