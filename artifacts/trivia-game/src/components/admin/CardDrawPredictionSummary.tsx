import { COPY } from "@workspace/copy";
import type { CardDrawHostPrediction } from "@workspace/card-draw-sync";

type Props = {
  /** The prediction card in play, as worked out from the host's snapshot. */
  prediction: CardDrawHostPrediction;
};

const PANEL = "bg-[#0f1724] border border-[#1b2740] rounded-2xl";
const LABEL = "text-xs font-bold uppercase tracking-[.2em] text-[#66728a]";

/**
 * What a revealed prediction card shows on the host screen: the featured
 * player's own answer, their prediction, and how the others guessed — or
 * that the card was voided. Nothing is drawn before the card is revealed.
 * The mobile twin is artifacts/mobile/components/admin/CardDrawPredictionSummary.tsx.
 */
export function CardDrawPredictionSummary({ prediction }: Props) {
  const outcome = prediction.outcome;
  if (!outcome) return null;
  const name = prediction.featuredName ?? COPY.cardDrawHost.featuredFallback;

  if (outcome.kind === "voided") {
    return (
      <div className={`${PANEL} p-5 space-y-1`} role="status" data-testid="card-draw-prediction-voided">
        <p className="text-xl font-extrabold text-[#ffe500]">{COPY.cardDrawHost.voidedTitle}</p>
        <p className="text-base text-[#9aa6bc]">{COPY.cardDrawHost.voidedBody(name)}</p>
      </div>
    );
  }

  return (
    <div className={`${PANEL} p-5 space-y-5`} data-testid="card-draw-prediction-summary">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1" data-testid="card-draw-prediction-chose">
          <p className={LABEL}>{COPY.cardDrawHost.predictionChose(name)}</p>
          <p className="break-words text-2xl font-extrabold text-[#ff5aa8]">{outcome.featuredAnswer}</p>
        </div>
        <div className="space-y-1" data-testid="card-draw-prediction-predicted">
          <p className={LABEL}>{COPY.cardDrawHost.predictionPredicted(name)}</p>
          <p className="break-words text-2xl font-extrabold text-[#19d2ed]">
            {outcome.featuredPrediction ?? COPY.cardDrawHost.noAnswer}
          </p>
        </div>
      </div>

      <div className="space-y-2">
        <p className={LABEL}>{COPY.cardDrawHost.predictionTallyTitle}</p>
        {outcome.anyGuesses ? (
          <ul className="space-y-2" data-testid="card-draw-prediction-tally">
            {outcome.tally.map((line) => (
              <li
                key={line.choice}
                className="flex items-center gap-3 rounded-xl border px-4 py-2.5"
                style={{
                  borderColor: line.top ? "#ffe500" : "#1b2740",
                  background: line.top ? "rgba(255,229,0,.08)" : "#0a1019",
                }}
              >
                <span className="min-w-0 flex-1 break-words text-lg font-semibold text-[#eef2f8]">{line.choice}</span>
                {line.top && (
                  <span className="shrink-0 text-xs font-bold uppercase tracking-wider text-[#ffe500]">
                    {COPY.cardDrawHost.predictionTopTag}
                  </span>
                )}
                <span className={`shrink-0 text-xl font-black tabular-nums ${line.count > 0 ? "text-[#eef2f8]" : "text-[#66728a]"}`}>
                  {line.count}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-base text-[#9aa6bc]">{COPY.cardDrawHost.predictionNoGuesses}</p>
        )}
      </div>
    </div>
  );
}
