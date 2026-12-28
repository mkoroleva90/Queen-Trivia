import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { COPY } from "@workspace/copy";
import {
  CARD_DRAW_IMPORT_FORMATS,
  CARD_DRAW_IMPORT_LIMITS,
  cardDrawImportNumberLabel,
  cardDrawImportProblemInfo,
  editCardDrawImportRow,
  moveCardDrawImportChoice,
  parseCardDrawImportNumber,
  removeCardDrawImportChoice,
  type CardDrawImportProblem,
  type CardDrawImportRow,
  type CardDrawImportTemplate,
} from "@workspace/card-draw-import";

type Props = {
  row: CardDrawImportRow;
  problems: CardDrawImportProblem[];
  template: CardDrawImportTemplate;
  onChange: (row: CardDrawImportRow) => void;
};

const field =
  "w-full rounded-lg border-[1.5px] border-[#2b3446] bg-[#0a1019] px-3 py-2 text-sm text-white placeholder:text-[#66728a] focus:border-[#f5138c] focus:outline-none";
const label = "block text-xs font-bold uppercase tracking-[0.08em] text-[#9aa6bc]";
const iconBtn =
  "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#2b3446] text-[#c5ccda] transition hover:border-[#445067] disabled:opacity-30";

/**
 * One card of an import preview: its number, what it becomes, and the answer
 * the host gives it. Nothing here fills in an answer. The mobile twin is
 * artifacts/mobile/components/admin/CardDrawImportRowEditor.tsx.
 */
export function CardDrawImportRowEditor({ row, problems, template, onChange }: Props) {
  const copy = COPY.cardDrawImport;
  const info = cardDrawImportProblemInfo(row.cardNumber, template);
  const ready = problems.length === 0;
  const edit = (change: Partial<CardDrawImportRow>) => onChange(editCardDrawImportRow(row, change));
  const setChoice = (index: number, text: string) =>
    edit({ choices: row.choices.map((choice, position) => (position === index ? text : choice)) });

  const listed = row.format === "multiple_choice" || row.format === "prediction" || row.format === "ordering";
  const ordering = row.format === "ordering";
  const flagged = row.sourceKind !== "standard";

  return (
    <li
      className={`space-y-3 rounded-2xl border bg-[#0f1724] p-4 ${ready ? "border-[#1b2740]" : "border-destructive/60"}`}
      data-testid="card-draw-import-row"
      data-card-number={row.cardNumber ?? ""}
      data-row-ready={ready ? "true" : "false"}
    >
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="text"
          inputMode="numeric"
          maxLength={3}
          value={row.cardNumber === null ? "" : String(row.cardNumber)}
          aria-label={copy.numberLabel}
          onChange={(event) => edit({ cardNumber: parseCardDrawImportNumber(event.target.value) })}
          className="w-[72px] shrink-0 rounded-lg border-[1.5px] border-[#2b3446] bg-[#0a1019] px-2 py-2 text-center text-base font-bold text-white focus:border-[#f5138c] focus:outline-none"
        />
        <div className="min-w-0 flex-1">
          <p className="break-words text-base font-bold text-white">
            {row.cardNumber === null ? copy.rowNoNumber : copy.rowHeading(cardDrawImportNumberLabel(row.cardNumber))}
            {row.title ? ` · ${row.title}` : ""}
          </p>
          {row.challenge && <p className="break-words text-xs text-[#66728a]">{row.challenge}</p>}
        </div>
        <span
          className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${
            ready ? "bg-[#19d2ed]/15 text-[#19d2ed]" : "bg-destructive/15 text-destructive"
          }`}
        >
          {ready ? copy.rowReady : copy.rowNeeds}
        </span>
      </div>

      {flagged && (
        <div className="space-y-2 rounded-xl border border-[#ffde17]/40 bg-[#ffde17]/10 p-3" data-testid="card-draw-import-flag">
          <p className="text-sm text-[#ffde17]">{copy.flags[row.sourceKind as "truth_or_dare" | "story_or_dare" | "essay"]}</p>
          {row.sourceKind !== "essay" && row.alternate !== "" && (
            <button
              type="button"
              onClick={() => edit({ format: "volunteer_scene", scene: row.alternate })}
              className="rounded-lg border border-[#ffde17]/60 px-3 py-1.5 text-sm font-semibold text-[#ffde17] transition hover:brightness-110"
            >
              {copy.useSceneBtn}
            </button>
          )}
        </div>
      )}

      {row.alternate !== "" && (
        <div>
          <p className={label}>{copy.alternateLabel}</p>
          <p className="mt-1 whitespace-pre-wrap break-words text-sm text-[#c5ccda]">{row.alternate}</p>
        </div>
      )}

      <div>
        <p className={label}>{copy.formatLabel}</p>
        <div className="mt-1.5 flex flex-wrap gap-2" role="radiogroup" aria-label={copy.formatLabel}>
          {CARD_DRAW_IMPORT_FORMATS.map((format) => {
            const chosen = row.format === format;
            return (
              <button
                key={format}
                type="button"
                role="radio"
                aria-checked={chosen}
                onClick={() => edit(format === "volunteer_scene" && row.scene.trim() === ""
                  ? { format, scene: row.alternate }
                  : { format })}
                className={`rounded-full border-[1.5px] px-3 py-1.5 text-sm font-semibold transition ${
                  chosen ? "border-[#f5138c] bg-[#f5138c]/15 text-white" : "border-[#2b3446] text-[#c5ccda] hover:border-[#445067]"
                }`}
              >
                {copy.formats[format]}
              </button>
            );
          })}
        </div>
      </div>

      {row.format !== null && row.format !== "volunteer_scene" && (
        <label className="block">
          <span className={label}>{copy.promptLabel}</span>
          <textarea
            rows={3}
            value={row.prompt}
            aria-label={copy.promptLabel}
            maxLength={CARD_DRAW_IMPORT_LIMITS.maxPromptLength * 2}
            onChange={(event) => edit({ prompt: event.target.value })}
            className={`${field} mt-1.5 resize-y`}
          />
        </label>
      )}

      {listed && (
        <div>
          <p className={label}>{ordering ? copy.itemsLabel : copy.choicesLabel}</p>
          <ul className="mt-1.5 space-y-2">
            {row.choices.map((choice, index) => (
              <li key={index} className="flex items-center gap-2">
                {row.format === "multiple_choice" && (
                  <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-xs font-semibold text-[#c5ccda]">
                    <input
                      type="radio"
                      name={`correct-${row.id}`}
                      checked={row.correctChoice === index}
                      aria-label={copy.markCorrectLabel(index + 1)}
                      onChange={() => edit({ correctChoice: index })}
                      className="h-4 w-4 accent-[#19d2ed]"
                    />
                    {row.correctChoice === index && <span className="text-[#19d2ed]">{copy.correctTag}</span>}
                  </label>
                )}
                <input
                  type="text"
                  value={choice}
                  aria-label={ordering ? copy.itemLabel(index + 1) : copy.choiceLabel(index + 1)}
                  onChange={(event) => setChoice(index, event.target.value)}
                  className={field}
                />
                {ordering && (
                  <>
                    <button
                      type="button"
                      disabled={index === 0}
                      aria-label={copy.moveUpLabel(index + 1)}
                      onClick={() => onChange(moveCardDrawImportChoice(row, index, -1))}
                      className={iconBtn}
                    >
                      <ArrowUp className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      disabled={index === row.choices.length - 1}
                      aria-label={copy.moveDownLabel(index + 1)}
                      onClick={() => onChange(moveCardDrawImportChoice(row, index, 1))}
                      className={iconBtn}
                    >
                      <ArrowDown className="h-4 w-4" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  aria-label={copy.removeLabel(index + 1)}
                  onClick={() => onChange(removeCardDrawImportChoice(row, index))}
                  className={iconBtn}
                >
                  <X className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
          {row.choices.length < CARD_DRAW_IMPORT_LIMITS.maxChoices && (
            <button
              type="button"
              onClick={() => edit({ choices: [...row.choices, ""] })}
              className="mt-2 flex items-center gap-1.5 rounded-lg border border-[#2b3446] px-3 py-1.5 text-sm font-semibold text-[#c5ccda] transition hover:border-[#445067]"
            >
              <Plus className="h-4 w-4" />
              {ordering ? copy.addItem : copy.addChoice}
            </button>
          )}
          {ordering && (
            <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm font-semibold text-white">
              <input
                type="checkbox"
                checked={row.orderConfirmed}
                onChange={(event) => edit({ orderConfirmed: event.target.checked })}
                className="h-4 w-4 accent-[#19d2ed]"
              />
              {copy.orderConfirmLabel}
            </label>
          )}
          {row.format === "prediction" && <p className="mt-2 text-sm text-[#9aa6bc]">{copy.predictionNote}</p>}
        </div>
      )}

      {row.format === "write_in" && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <label className="block">
            <span className={label}>{copy.acceptedLabel}</span>
            <input
              type="text"
              value={row.acceptedAnswer}
              aria-label={copy.acceptedLabel}
              onChange={(event) => edit({ acceptedAnswer: event.target.value })}
              className={`${field} mt-1.5`}
            />
          </label>
          <label className="block">
            <span className={label}>{copy.aliasesLabel}</span>
            <input
              type="text"
              value={row.aliasesText}
              aria-label={copy.aliasesLabel}
              onChange={(event) => edit({ aliasesText: event.target.value })}
              className={`${field} mt-1.5`}
            />
            <span className="mt-1 block text-xs text-[#66728a]">{copy.aliasesHelp}</span>
          </label>
        </div>
      )}

      {row.format === "volunteer_scene" && (
        <label className="block">
          <span className={label}>{copy.sceneLabel}</span>
          <textarea
            rows={3}
            value={row.scene}
            aria-label={copy.sceneLabel}
            onChange={(event) => edit({ scene: event.target.value })}
            className={`${field} mt-1.5 resize-y`}
          />
        </label>
      )}

      {problems.length > 0 && (
        <ul className="space-y-1" data-testid="card-draw-import-row-problems">
          {problems.map((problem) => (
            <li key={problem} className="text-sm text-destructive" data-problem={problem}>
              {copy.problems[problem](info)}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
