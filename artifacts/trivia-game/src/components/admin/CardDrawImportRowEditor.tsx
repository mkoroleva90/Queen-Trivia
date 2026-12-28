import { Plus, X } from "lucide-react";
import { COPY } from "@workspace/copy";
import {
  CARD_DRAW_IMPORT_FORMATS,
  CARD_DRAW_IMPORT_LIMITS,
  cardDrawImportCorrectChoice,
  cardDrawImportNumberLabel,
  cardDrawImportProblemInfo,
  editCardDrawImportRow,
  isCardDrawImportMultipleChoice,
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
 * One card of an import preview: its number, which of the four types it is
 * (trivia, dare, predict or story), its wording and, for trivia, its answer.
 * A trivia card with choices is multiple choice; with none it is a fill-in.
 * The answer shown is the one read from the file's Accepted answer column,
 * and the host can change it. One card of the deck can be ticked as the
 * grand finale. The mobile twin is
 * artifacts/mobile/components/admin/CardDrawImportRowEditor.tsx.
 */
export function CardDrawImportRowEditor({ row, problems, template, onChange }: Props) {
  const copy = COPY.cardDrawImport;
  const info = cardDrawImportProblemInfo(row.cardNumber, template);
  const ready = problems.length === 0;
  const edit = (change: Partial<CardDrawImportRow>) => onChange(editCardDrawImportRow(row, change));
  const setChoice = (index: number, text: string) =>
    edit({ choices: row.choices.map((choice, position) => (position === index ? text : choice)) });

  const trivia = row.format === "trivia";
  const multipleChoice = isCardDrawImportMultipleChoice(row);
  // A trivia card can always be given choices; a predict card always has them.
  const listed = trivia || row.format === "predict";
  const performed = row.format === "dare" || row.format === "story" ? row.format : null;
  // Which choice the accepted answer names, if any.
  const correctChoice = multipleChoice ? cardDrawImportCorrectChoice(row.choices, row.acceptedAnswer) : null;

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
        {row.finale === true && (
          <span
            className="shrink-0 rounded-full bg-[#ffe500]/15 px-2.5 py-1 text-xs font-bold text-[#ffe500]"
            data-testid="card-draw-import-row-finale"
          >
            {copy.rowFinale}
          </span>
        )}
        <span
          className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${
            ready ? "bg-[#19d2ed]/15 text-[#19d2ed]" : "bg-destructive/15 text-destructive"
          }`}
        >
          {ready ? copy.rowReady : copy.rowNeeds}
        </span>
      </div>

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
                onClick={() => edit({ format })}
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

      <label className="flex cursor-pointer items-start gap-2.5">
        <input
          type="checkbox"
          checked={row.finale === true}
          onChange={(event) => edit({ finale: event.target.checked })}
          data-testid="card-draw-import-finale"
          className="mt-0.5 h-4 w-4 shrink-0 accent-[#ffe500]"
        />
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-white">{copy.finaleLabel}</span>
          <span className="block text-xs text-[#66728a]">{copy.finaleHelp}</span>
        </span>
      </label>

      {row.format !== null && (
        <label className="block">
          <span className={label}>{copy.promptLabels[row.format]}</span>
          <textarea
            rows={3}
            value={row.prompt}
            aria-label={copy.promptLabels[row.format]}
            maxLength={CARD_DRAW_IMPORT_LIMITS.maxPromptLength * 2}
            onChange={(event) => edit({ prompt: event.target.value })}
            className={`${field} mt-1.5 resize-y`}
          />
        </label>
      )}

      {listed && (
        <div>
          <p className={label}>{copy.choicesLabel}</p>
          <ul className="mt-1.5 space-y-2">
            {row.choices.map((choice, index) => (
              <li key={index} className="flex items-center gap-2">
                {trivia && (
                  <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-xs font-semibold text-[#c5ccda]">
                    <input
                      type="radio"
                      name={`correct-${row.id}`}
                      checked={correctChoice === index}
                      disabled={choice.trim() === ""}
                      aria-label={copy.markCorrectLabel(index + 1)}
                      onChange={() => edit({ acceptedAnswer: choice })}
                      className="h-4 w-4 accent-[#19d2ed]"
                    />
                    {correctChoice === index && <span className="text-[#19d2ed]">{copy.correctTag}</span>}
                  </label>
                )}
                <input
                  type="text"
                  value={choice}
                  aria-label={copy.choiceLabel(index + 1)}
                  onChange={(event) => setChoice(index, event.target.value)}
                  className={field}
                />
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
              {copy.addChoice}
            </button>
          )}
          {row.format === "predict" && <p className="mt-2 text-sm text-[#9aa6bc]">{copy.predictionNote}</p>}
          {trivia && (
            <p className="mt-2 text-sm text-[#9aa6bc]" data-testid="card-draw-import-trivia-note">
              {multipleChoice ? copy.triviaChoiceNote : copy.triviaFillInNote}
            </p>
          )}
        </div>
      )}

      {performed && (
        <p className="text-sm text-[#9aa6bc]" data-testid="card-draw-import-performance-note">
          {copy.performanceNotes[performed]}
        </p>
      )}

      {trivia && (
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
          {/* Other spellings only count on a fill-in card. */}
          {!multipleChoice && (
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
          )}
        </div>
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
