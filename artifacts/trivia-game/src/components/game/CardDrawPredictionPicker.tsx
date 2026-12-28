import { useState } from "react";
import { COPY } from "@workspace/copy";
import { cardDrawPredictionSubmission, type CardDrawSubmission } from "@workspace/card-draw-sync";

type Props = {
  /** The card's choices, in the order they are written. */
  choices: string[];
  disabled: boolean;
  /** Sends both choices together, as one submission. */
  onSubmit: (submission: CardDrawSubmission) => void;
};

const OWN_TINT = "#ff0080";
const OTHERS_TINT = "#00ddff";

/**
 * The featured player's control for a prediction card: their own answer, and
 * the answer they think most of the others will guess. The two are picked
 * separately and sent together; there is no way to send only one.
 * The mobile twin is artifacts/mobile/components/game/CardDrawPredictionPicker.tsx.
 */
export function CardDrawPredictionPicker({ choices, disabled, onSubmit }: Props) {
  const [own, setOwn] = useState<string | null>(null);
  const [others, setOthers] = useState<string | null>(null);
  const submission = cardDrawPredictionSubmission(own, others);

  const group = (
    testId: string,
    title: string,
    hint: string,
    tint: string,
    selected: string | null,
    select: (choice: string) => void,
  ) => (
    <div className="space-y-2" data-testid={testId}>
      <p className="text-[11px] font-bold uppercase" style={{ letterSpacing: ".12em", color: tint }}>{title}</p>
      <p className="text-sm" style={{ color: "#a3aec2" }}>{hint}</p>
      <div role="radiogroup" aria-label={title} className="flex flex-col gap-[8px]">
        {choices.map((choice) => {
          const isSelected = selected === choice;
          return (
            <button
              key={choice}
              type="button"
              role="radio"
              aria-checked={isSelected}
              disabled={disabled}
              onClick={() => select(choice)}
              className="flex items-center gap-3 w-full text-left transition-colors duration-150 focus:outline-none disabled:opacity-60"
              style={{
                borderRadius: 14, padding: "13px 16px",
                background: isSelected ? `${tint}1f` : "rgba(255,255,255,.04)",
                border: `1px solid ${isSelected ? tint : "rgba(255,255,255,.12)"}`,
                cursor: disabled ? "default" : "pointer",
              }}
            >
              <span
                aria-hidden
                className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full"
                style={{ border: `1.5px solid ${isSelected ? tint : "rgba(255,255,255,.3)"}` }}
              >
                {isSelected && <span className="h-[10px] w-[10px] rounded-full" style={{ background: tint }} />}
              </span>
              <span className="flex-1 font-semibold text-[15px] leading-snug break-words text-white">{choice}</span>
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="space-y-5" data-testid="card-draw-prediction-picker">
      {group(
        "card-draw-predict-own",
        COPY.cardDrawPlay.predictOwnTitle,
        COPY.cardDrawPlay.predictOwnHint,
        OWN_TINT,
        own,
        setOwn,
      )}
      {group(
        "card-draw-predict-others",
        COPY.cardDrawPlay.predictOthersTitle,
        COPY.cardDrawPlay.predictOthersHint,
        OTHERS_TINT,
        others,
        setOthers,
      )}
      <button
        type="button"
        disabled={disabled || submission === null}
        onClick={() => submission && onSubmit(submission)}
        className="w-full font-extrabold uppercase text-[15px] disabled:opacity-50"
        style={{
          height: 58, borderRadius: 14, background: OWN_TINT, color: "#ffffff",
          letterSpacing: ".08em", border: "none",
          cursor: disabled || submission === null ? "not-allowed" : "pointer",
        }}
      >
        {disabled ? COPY.cardDrawPlay.sending : COPY.cardDrawPlay.predictSubmitBtn}
      </button>
    </div>
  );
}
