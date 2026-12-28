import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Eye, Hourglass, Loader2, Lock, Sparkles, Trophy, WifiOff } from "lucide-react";
import { COPY } from "@workspace/copy";
import type { CardDrawPlayerRound, CardDrawPlayerView } from "@workspace/api-client-react";
import {
  CardDrawSubmitRefused,
  cardDrawPendingRetry,
  cardDrawPerformanceScoreColor,
  cardDrawPlayerPerformance,
  cardDrawPlayerPrediction,
  cardDrawPlayerScreen,
  cardDrawSubmitErrorMessage,
  describeCardDrawAnswer,
  type CardDrawFailedAttempt,
  type CardDrawRecorded,
  type CardDrawSubmission,
} from "@workspace/card-draw-sync";
import { formatCardNumber } from "@workspace/card-draw-setup";
import { CardDrawPredictionPicker } from "./CardDrawPredictionPicker";

type Props = {
  /** The player's live view of the game, from useCardDrawPlayerSync. */
  sync: {
    snapshot: CardDrawPlayerView | null;
    submit: (submission: CardDrawSubmission) => Promise<CardDrawRecorded>;
    submitting: boolean;
    receipt: CardDrawRecorded | null;
    connected: boolean;
  };
  /** The game's own status: "waiting", "active" or "completed". */
  gameStatus: string | undefined;
  /** The picture on the card in play, already checked as safe to show. */
  imageUrl: string | null;
  /**
   * The answer control for the card in play — the player page's own multiple
   * choice and fill-in controls.
   */
  renderInput: (
    round: CardDrawPlayerRound,
    onAnswer: (answer: string) => void,
    disabled: boolean,
  ) => ReactNode;
};

const PANEL = {
  background: "rgba(255,255,255,.04)",
  border: "1px solid rgba(255,255,255,.1)",
} as const;

/**
 * A player's phone in a Card Draw game: one card at a time, as the host
 * opens, locks and reveals it. Everything shown comes from the server's
 * snapshot, so a refresh lands on the same state. It never shows another
 * player's answer or a correct answer, and shows the player's own award and
 * total only once the host has revealed the card.
 * On a prediction card the featured player picks two choices and sends them
 * together; everyone else guesses the featured player's answer.
 * A dare or story card is performed at the table by whoever drew it: there
 * is nothing to answer, and once the host has scored it every phone shows
 * who drew the card and the points they were given.
 * The mobile twin is artifacts/mobile/components/game/CardDrawPlayer.tsx.
 */
export function CardDrawPlayer({ sync, gameStatus, imageUrl, renderInput }: Props) {
  const { snapshot, submit, submitting, receipt, connected } = sync;
  const [failed, setFailed] = useState<CardDrawFailedAttempt | null>(null);
  const [confirmPass, setConfirmPass] = useState(false);
  // Only say "reconnecting" once there has been a connection to lose.
  const wasConnected = useRef(false);
  if (connected) wasConnected.current = true;

  const screen = cardDrawPlayerScreen(snapshot, gameStatus, receipt);
  const round = snapshot?.round ?? null;
  const roundId = round?.roundId ?? null;
  const retry = cardDrawPendingRetry(failed, snapshot, screen);
  // Set only while the card in play is a prediction card.
  const prediction = cardDrawPlayerPrediction(snapshot, receipt);
  // Set only while the card in play is a dare or story card.
  const performance = cardDrawPlayerPerformance(snapshot);
  const predictionChoices = ((round?.question?.options as { choices?: unknown } | null)?.choices as unknown[] | undefined ?? [])
    .filter((choice): choice is string => typeof choice === "string");

  // A new card, or a card that moved on, starts with nothing pending.
  useEffect(() => {
    setConfirmPass(false);
  }, [roundId, screen.stage]);

  const send = (submission: CardDrawSubmission) => {
    if (roundId === null || submitting) return;
    setFailed(null);
    setConfirmPass(false);
    submit(submission).catch((error: unknown) => {
      // Not sent at all, because the card had already moved on.
      if (error instanceof CardDrawSubmitRefused) return;
      setFailed({ roundId, submission, message: cardDrawSubmitErrorMessage(error) });
    });
  };

  const shown = describeCardDrawAnswer(screen.answer);
  const yourAnswer = (
    <div className="space-y-1">
      <p className="text-[11px] font-bold uppercase" style={{ letterSpacing: ".12em", color: "#a3aec2" }}>
        {COPY.cardDrawPlay.yourAnswer}
      </p>
      <p className="break-words text-[15px] font-semibold" style={{ color: shown.kind === "none" ? "#a3aec2" : "#ffffff" }}>
        {shown.kind === "none" ? COPY.cardDrawPlay.noAnswer : shown.text}
      </p>
      {/* The featured player's second choice, sent together with the first. */}
      {prediction?.role === "featured" && shown.kind !== "none" && prediction.predictedAnswer && (
        <>
          <p className="pt-2 text-[11px] font-bold uppercase" style={{ letterSpacing: ".12em", color: "#a3aec2" }}>
            {COPY.cardDrawPlay.yourPrediction}
          </p>
          <p className="break-words text-[15px] font-semibold text-white" data-testid="card-draw-your-prediction">
            {prediction.predictedAnswer}
          </p>
        </>
      )}
    </div>
  );

  const prompt = round && (
    <>
      <span
        className="inline-block font-bold uppercase"
        style={{
          fontSize: 11, letterSpacing: ".12em",
          background: "rgba(255,229,0,.10)", color: "#ffe500",
          border: "1px solid rgba(255,229,0,.3)", borderRadius: 8, padding: "5px 10px",
        }}
      >
        {COPY.cardDrawPlay.cardLabel(formatCardNumber(round.cardNumber))}
      </span>
      {round.question && (
        <h2
          className="font-extrabold text-white break-words"
          style={{ fontSize: 22, lineHeight: 1.22, letterSpacing: "-.01em" }}
        >
          {round.question.questionText}
        </h2>
      )}
      {prediction?.role === "guesser" && (
        <p className="text-sm font-semibold" style={{ color: "#ffe500" }} data-testid="card-draw-predict-hint">
          {COPY.cardDrawPlay.predictGuessHint(prediction.featuredName ?? COPY.cardDrawPlay.featuredFallback)}
        </p>
      )}
      {performance && screen.stage === "performing" && (
        <p className="text-sm font-semibold" style={{ color: "#ffe500" }} data-testid="card-draw-perform-hint">
          {COPY.cardDrawPlay.performHints[performance.kind]}
        </p>
      )}
      {imageUrl && (
        <div className="overflow-hidden rounded-xl border border-border/50 bg-background/60">
          <img src={imageUrl} alt="" className="w-full max-h-60 object-contain" />
        </div>
      )}
    </>
  );

  const notice = (icon: ReactNode, title: string, body: string) => (
    <div className="rounded-[20px] p-10 text-center space-y-4" style={PANEL}>
      {icon}
      <h3 className="text-2xl font-bold">{title}</h3>
      <p className="text-muted-foreground max-w-md mx-auto text-sm">{body}</p>
    </div>
  );

  let body: ReactNode;
  switch (screen.stage) {
    case "loading":
      body = (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground" role="status">
          <Loader2 className="h-4 w-4 animate-spin" /> {COPY.common.loading}
        </div>
      );
      break;

    case "completed":
      body = notice(
        <Trophy className="mx-auto h-12 w-12" style={{ color: "#ffe500" }} />,
        COPY.cardDrawPlay.finishedTitle,
        COPY.cardDrawPlay.finishedBody,
      );
      break;

    case "waiting":
      body = gameStatus === "waiting"
        ? notice(
            <Sparkles className="mx-auto h-12 w-12" style={{ color: "rgba(255,0,128,.6)" }} />,
            COPY.cardDrawPlay.lobbyTitle,
            COPY.cardDrawPlay.lobbyBody,
          )
        : notice(
            <Hourglass className="mx-auto h-12 w-12" style={{ color: "rgba(0,221,255,.7)" }} />,
            COPY.cardDrawPlay.waitingTitle,
            COPY.cardDrawPlay.waitingBody,
          );
      break;

    case "open":
      body = round && (
        <div className="space-y-5">
          {prompt}

          {retry && (
            <div
              role="alert"
              className="rounded-[14px] p-4 space-y-3"
              style={{ background: "rgba(255,0,128,.10)", border: "1px solid rgba(255,0,128,.5)" }}
            >
              <p className="text-sm font-bold text-white">{COPY.cardDrawPlay.sendFailedTitle}</p>
              <p className="text-sm" style={{ color: "#e7c5d6" }}>
                {retry.message ?? COPY.cardDrawPlay.sendFailedBody}
              </p>
              {/* A refused answer would be refused again; only an answer that never arrived is sent again. */}
              {retry.message === null && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => send(retry.submission)}
                  className="w-full font-extrabold uppercase text-[14px] disabled:opacity-60"
                  style={{ height: 48, borderRadius: 12, background: "#ffffff", color: "#0a0510", letterSpacing: ".08em", border: "none", cursor: "pointer" }}
                >
                  {submitting ? COPY.cardDrawPlay.sending : COPY.cardDrawPlay.retryBtn}
                </button>
              )}
            </div>
          )}

          {prediction?.role === "featured" ? (
            <CardDrawPredictionPicker
              key={round.roundId}
              choices={predictionChoices}
              disabled={submitting}
              onSubmit={send}
            />
          ) : (
            renderInput(round, (answer) => send({ answer }), submitting)
          )}

          {confirmPass ? (
            <div className="rounded-[14px] p-4 space-y-3 text-center" style={PANEL}>
              <p className="text-sm text-white">{COPY.cardDrawPlay.passConfirm}</p>
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setConfirmPass(false)}
                  className="flex-1 font-bold text-[14px]"
                  style={{ height: 46, borderRadius: 12, background: "rgba(255,255,255,.08)", color: "#ffffff", border: "1px solid rgba(255,255,255,.14)", cursor: "pointer" }}
                >
                  {COPY.cardDrawPlay.passCancelBtn}
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => send({ pass: true })}
                  className="flex-1 font-bold text-[14px] disabled:opacity-60"
                  style={{ height: 46, borderRadius: 12, background: "#ffe500", color: "#0a0510", border: "none", cursor: "pointer" }}
                >
                  {COPY.cardDrawPlay.passConfirmBtn}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              disabled={submitting}
              onClick={() => setConfirmPass(true)}
              className="w-full text-center text-xs font-semibold transition hover:opacity-70 disabled:opacity-40"
              style={{ color: "#8b7ea3", paddingTop: 4, paddingBottom: 2, background: "none", border: "none", cursor: "pointer" }}
            >
              {COPY.cardDrawPlay.passBtn}
            </button>
          )}
        </div>
      );
      break;

    case "submitted":
    case "locked":
      body = round && (
        <div className="space-y-5">
          {prompt}
          <div className="rounded-[20px] p-6 text-center space-y-4" style={PANEL} role="status">
            {screen.stage === "locked"
              ? <Lock className="mx-auto h-9 w-9" style={{ color: "#ffe500" }} />
              : <Check className="mx-auto h-9 w-9" style={{ color: "#00ddff" }} />}
            <h3 className="text-xl font-bold">
              {screen.stage === "locked"
                ? COPY.cardDrawPlay.lockedTitle
                : shown.kind === "none" ? COPY.cardDrawPlay.passedTitle : COPY.cardDrawPlay.sentTitle}
            </h3>
            {yourAnswer}
            <p className="text-muted-foreground text-sm">
              {screen.stage === "locked" ? COPY.cardDrawPlay.lockedBody : COPY.cardDrawPlay.sentBody}
            </p>
          </div>
        </div>
      );
      break;

    case "performing":
      body = round && (
        <div className="space-y-5">
          {prompt}
          <div className="rounded-[20px] p-6 text-center space-y-4" style={PANEL} role="status">
            <Eye className="mx-auto h-9 w-9" style={{ color: "#00ddff" }} />
            <h3 className="text-xl font-bold">{COPY.cardDrawPlay.performWaitingTitle}</h3>
            <p className="text-muted-foreground text-sm">{COPY.cardDrawPlay.performWaitingBody}</p>
          </div>
        </div>
      );
      break;

    case "revealed":
      body = round && (
        <div className="space-y-5">
          {prompt}
          <div className="rounded-[20px] p-6 text-center space-y-4" style={PANEL} role="status">
            {screen.result && !performance && (
              <h3
                className="text-3xl font-extrabold"
                style={{ color: screen.result.points > 0 ? "#00ddff" : "#a3aec2" }}
              >
                {screen.result.points > 0
                  ? COPY.cardDrawPlay.awardPoints(screen.result.points)
                  : COPY.cardDrawPlay.awardNone}
              </h3>
            )}
            {/* A dare or story card: every phone shows who drew it and what the host gave them. */}
            {performance ? (
              <>
                <p className="break-words text-[15px] font-semibold text-white" data-testid="card-draw-performed-by">
                  {performance.isPerformer || performance.performerName === null
                    ? COPY.cardDrawPlay.performedByYou
                    : COPY.cardDrawPlay.performedBy(performance.performerName)}
                </p>
                {performance.points !== null && (
                  <div
                    className="rounded-2xl border-2 px-4 py-5"
                    style={{
                      borderColor: cardDrawPerformanceScoreColor(performance.points),
                      backgroundColor: `${cardDrawPerformanceScoreColor(performance.points)}1f`,
                    }}
                    data-testid="card-draw-performed-award"
                  >
                    <p
                      className="text-7xl font-black leading-none tabular-nums"
                      style={{ color: cardDrawPerformanceScoreColor(performance.points) }}
                    >
                      {performance.points}
                    </p>
                    <p className="mt-2 text-base font-extrabold uppercase tracking-wider text-white">
                      {COPY.cardDraw.performancePoints(performance.points)}
                      {" · "}
                      {performance.points === 0
                        ? COPY.cardDraw.performancePassLabel
                        : COPY.cardDraw.performanceScoreLabels[performance.points] ?? ""}
                    </p>
                  </div>
                )}
              </>
            ) : yourAnswer}
            {screen.result && (
              <p className="text-base font-bold" style={{ color: "#ffe500" }}>
                {COPY.cardDrawPlay.total(screen.result.totalScore)}
              </p>
            )}
            <p className="text-muted-foreground text-sm">{COPY.cardDrawPlay.revealedBody}</p>
          </div>
        </div>
      );
      break;
  }

  const offline = !connected && wasConnected.current && screen.stage !== "completed";

  return (
    <div className="space-y-5" data-card-draw-stage={screen.stage}>
      {offline && (
        <p
          role="status"
          className="flex items-center justify-center gap-2 rounded-[10px] py-2 text-xs font-semibold"
          style={{ background: "rgba(255,229,0,.08)", color: "#ffe500", border: "1px solid rgba(255,229,0,.25)" }}
        >
          <WifiOff className="h-3.5 w-3.5" /> {COPY.cardDrawPlay.reconnecting}
        </p>
      )}
      {body}
    </div>
  );
}
