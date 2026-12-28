import { COPY } from "@workspace/copy";
import type { CardDrawPlayerStandingLine } from "@workspace/card-draw-sync";

type Props = {
  /** Every player, in rank order. */
  lines: CardDrawPlayerStandingLine[];
};

const OWN_TINT = "#ffe500";

/**
 * The standings on a player's phone, under a revealed card: every player's
 * rank, name and total, with the player's own line picked out. Names and
 * totals only: nothing anyone answered.
 * The mobile twin is artifacts/mobile/components/game/CardDrawStandings.tsx.
 */
export function CardDrawStandings({ lines }: Props) {
  if (lines.length === 0) return null;
  return (
    <section
      className="rounded-[20px] p-5 space-y-3"
      style={{ background: "rgba(255,255,255,.04)", border: "1px solid rgba(255,255,255,.1)" }}
      aria-label={COPY.cardDrawPlay.standingsTitle}
      data-testid="card-draw-standings"
    >
      <h4 className="text-[11px] font-bold uppercase" style={{ letterSpacing: ".12em", color: "#a3aec2" }}>
        {COPY.cardDrawPlay.standingsTitle}
      </h4>
      <ol className="flex flex-col gap-[6px]">
        {lines.map((line, index) => (
          <li
            key={`${index}-${line.name}`}
            className="flex items-center gap-3"
            style={{
              borderRadius: 12,
              padding: "10px 12px",
              background: line.isYou ? `${OWN_TINT}14` : "rgba(255,255,255,.03)",
              border: `1px solid ${line.isYou ? `${OWN_TINT}66` : "rgba(255,255,255,.08)"}`,
            }}
            aria-label={COPY.cardDrawPlay.standingsLine(line.rank, line.name, line.points)}
            data-testid={line.isYou ? "card-draw-standing-you" : "card-draw-standing"}
          >
            <span className="w-6 shrink-0 text-center text-sm font-extrabold tabular-nums" style={{ color: "#a3aec2" }}>
              {line.rank}
            </span>
            <span className="min-w-0 flex-1 break-words text-[15px] font-semibold text-white">{line.name}</span>
            {line.isYou && (
              <span
                className="shrink-0 rounded-full px-2 py-[2px] text-[10px] font-extrabold uppercase"
                style={{ letterSpacing: ".08em", color: "#0c1116", background: OWN_TINT }}
              >
                {COPY.cardDrawPlay.standingsYou}
              </span>
            )}
            <span className="shrink-0 text-sm font-bold tabular-nums" style={{ color: line.isYou ? OWN_TINT : "#ffffff" }}>
              {COPY.cardDrawPlay.standingsPoints(line.points)}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
