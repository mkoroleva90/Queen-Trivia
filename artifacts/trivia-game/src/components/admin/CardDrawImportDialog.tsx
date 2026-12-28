import { useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, FileUp, Loader2, ShieldCheck } from "lucide-react";
import { COPY } from "@workspace/copy";
import type { CardDrawDeck } from "@workspace/api-client-react";
import {
  CARD_DRAW_BIRTHDAY_TEMPLATE,
  CARD_DRAW_IMPORT_LIMITS,
  cardDrawImportCards,
  cardDrawImportFormatCounts,
  setCardDrawImportFinale,
  cardDrawImportNumberLabel,
  checkCardDrawImportRows,
  readCardDrawImport,
  type CardDrawImportRead,
  type CardDrawImportRow,
} from "@workspace/card-draw-import";
import { cardDrawErrorMessage, importCardDrawDeck } from "@/lib/cardDrawSetupApi";
import { CardDrawImportRowEditor } from "./CardDrawImportRowEditor";

type Props = {
  gameId: number;
  onClose: () => void;
  /** The deck was saved: every card of it. */
  onImported: (deck: CardDrawDeck, cardCount: number) => void;
};

type FileProblem = Exclude<CardDrawImportRead, { ok: true }> | { problem: "unreadable" };

/**
 * Importing a deck from a CSV: choose or paste the file, check every card in
 * an editable preview, then confirm and save all of them at once.
 *
 * The file is read here, in the browser. It is never uploaded and never
 * logged: only the confirmed cards are sent. The mobile twin is
 * artifacts/mobile/components/admin/CardDrawImportModal.tsx.
 */
export function CardDrawImportDialog({ gameId, onClose, onImported }: Props) {
  const copy = COPY.cardDrawImport;
  const template = CARD_DRAW_BIRTHDAY_TEMPLATE;
  const fileInput = useRef<HTMLInputElement>(null);

  const [pasted, setPasted] = useState("");
  const [fileProblem, setFileProblem] = useState<FileProblem | null>(null);
  const [rows, setRows] = useState<CardDrawImportRow[] | null>(null);
  const [ignoredRows, setIgnoredRows] = useState(0);
  const [edited, setEdited] = useState(false);
  const [confirm, setConfirm] = useState<"save" | "close" | "back" | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const check = useMemo(() => (rows ? checkCardDrawImportRows(rows, template) : null), [rows, template]);
  const needAttention = check ? check.problems.filter((problems) => problems.length > 0).length : 0;
  const labels = (numbers: number[]) => numbers.map(cardDrawImportNumberLabel).join(", ");
  const first = cardDrawImportNumberLabel(template.firstCard);
  const last = cardDrawImportNumberLabel(template.lastCard);

  const read = (text: string) => {
    const result = readCardDrawImport(text);
    if (!result.ok) {
      setFileProblem(result);
      return;
    }
    setFileProblem(null);
    setRows(result.rows);
    setIgnoredRows(result.ignoredRows);
    setEdited(false);
    setSaveError(null);
    setPasted("");
  };

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    // Far larger than any deck: not worth reading into memory.
    if (file.size > CARD_DRAW_IMPORT_LIMITS.maxFileLength * 4) {
      setFileProblem({ ok: false, problem: "too_large" });
      return;
    }
    try {
      read(await file.text());
    } catch {
      setFileProblem({ problem: "unreadable" });
    }
  };

  const changeRow = (next: CardDrawImportRow) => {
    setRows((current) => {
      if (!current) return null;
      const replaced = current.map((row) => (row.id === next.id ? next : row));
      // A deck has one grand finale: ticking a card takes the tick off any other.
      return next.finale === true ? setCardDrawImportFinale(replaced, next.id, true) : replaced;
    });
    setEdited(true);
    setSaveError(null);
  };

  const backToFile = () => {
    setRows(null);
    setEdited(false);
    setSaveError(null);
    setConfirm(null);
  };

  const save = async () => {
    const cards = rows ? cardDrawImportCards(rows, template) : null;
    if (!cards) {
      setConfirm(null);
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const deck = await importCardDrawDeck(gameId, { templateId: template.id, cards });
      onImported(deck, cards.length);
    } catch (err) {
      // Nothing was saved: the preview stays as it is.
      setSaveError(cardDrawErrorMessage(err, copy.saveFailed));
    } finally {
      setSaving(false);
      setConfirm(null);
    }
  };

  const fileProblemText = fileProblem
    ? fileProblem.problem === "unterminated_quote"
      ? copy.fileErrors.unterminated_quote(("line" in fileProblem ? fileProblem.line : undefined) ?? 1)
      : copy.fileErrors[fileProblem.problem]
    : null;

  const asking = confirm === "save"
    ? {
        title: copy.confirmTitle(rows?.length ?? 0),
        // The numbers as they are on the cards, lowest first: they need not run on from one another.
        body: copy.confirmBody(labels(
          (rows ?? [])
            .flatMap((row) => (row.cardNumber === null ? [] : [row.cardNumber]))
            .sort((a, b) => a - b),
        )),
        cancel: copy.confirmCancel,
        agree: saving ? copy.saving : copy.confirmSave,
        run: () => void save(),
      }
    : confirm === "close" || confirm === "back"
      ? {
          title: copy.discardTitle,
          body: copy.discardBody,
          cancel: copy.discardCancel,
          agree: copy.discardAgree,
          run: confirm === "close" ? onClose : backToFile,
        }
      : null;

  const leave = (how: "close" | "back") => {
    if (rows && edited) setConfirm(how);
    else if (how === "close") onClose();
    else backToFile();
  };

  return createPortal(
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-[#0d0f15] text-white"
      role="dialog"
      aria-modal="true"
      aria-label={copy.title}
      data-testid="card-draw-import"
      data-import-step={rows ? "preview" : "file"}
    >
      <div className="mx-auto flex min-h-full w-full max-w-[900px] flex-col px-5 py-6 md:px-10 md:py-8">
        <button
          type="button"
          onClick={() => leave("close")}
          className="mb-4 flex items-center gap-1.5 self-start text-sm font-semibold text-[#c5ccda] transition hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          {COPY.common.back}
        </button>

        <h2 className="text-[28px] font-bold leading-tight">{rows ? copy.previewTitle : copy.title}</h2>

        {!rows ? (
          <div className="mt-5 space-y-5">
            <p className="flex items-start gap-2 rounded-xl border border-[#1b2740] bg-[#0f1724] p-3 text-sm text-[#c5ccda]">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#19d2ed]" />
              {copy.privacyNote}
            </p>
            <p className="text-sm text-[#9aa6bc]">{copy.columnsNote}</p>

            <input
              ref={fileInput}
              type="file"
              accept=".csv,text/csv,text/plain"
              className="hidden"
              data-testid="card-draw-import-file"
              onChange={(event) => {
                const file = event.target.files?.[0];
                // The same file can be chosen again after a fix.
                event.target.value = "";
                void readFile(file);
              }}
            />
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              className="flex items-center gap-2 rounded-lg bg-[#f5138c] px-4 py-2.5 text-sm font-bold text-white transition hover:bg-[#ff2a9c]"
            >
              <FileUp className="h-4 w-4" />
              {copy.chooseFileBtn}
            </button>

            <label className="block">
              <span className="block text-sm font-semibold text-[#c5ccda]">{copy.pasteLabel}</span>
              <textarea
                rows={6}
                value={pasted}
                placeholder={copy.pastePlaceholder}
                spellCheck={false}
                autoComplete="off"
                onChange={(event) => {
                  setPasted(event.target.value);
                  setFileProblem(null);
                }}
                className="mt-1.5 w-full resize-y rounded-lg border-[1.5px] border-[#2b3446] bg-[#0a1019] px-3 py-2 font-mono text-xs text-white placeholder:text-[#66728a] focus:border-[#f5138c] focus:outline-none"
              />
            </label>
            <button
              type="button"
              disabled={pasted.trim() === ""}
              onClick={() => read(pasted)}
              className="rounded-lg border-[1.5px] border-[#19d2ed] px-4 py-2 text-sm font-bold text-[#19d2ed] transition hover:brightness-110 disabled:opacity-40"
            >
              {copy.readBtn}
            </button>

            {fileProblemText && (
              <p className="text-sm text-destructive" role="alert" data-testid="card-draw-import-file-error">
                {fileProblemText}
              </p>
            )}
          </div>
        ) : (
          <div className="mt-2 space-y-4">
            <p className="text-sm text-[#9aa6bc]">{copy.previewIntro}</p>

            <div className="space-y-1 rounded-xl border border-[#1b2740] bg-[#0f1724] p-3 text-sm" data-testid="card-draw-import-summary">
              <p className="font-semibold text-white">
                {copy.summaryFound(rows.length)}
                {ignoredRows > 0 ? ` · ${copy.summaryIgnored(ignoredRows)}` : ""}
              </p>
              <p className="font-semibold text-white" data-testid="card-draw-import-kinds">
                {copy.summaryKinds(cardDrawImportFormatCounts(rows))}
              </p>
              {check && check.finaleNumbers.length === 1 && (
                <p className="font-semibold text-[#ffe500]" data-testid="card-draw-import-finale-line">
                  {copy.summaryFinale(cardDrawImportNumberLabel(check.finaleNumbers[0]))}
                </p>
              )}
              <p className="text-[#9aa6bc]">{copy.templateNote(first, last)}</p>
              {/* Skipped numbers are fine: this only says which ones the deck does not use. */}
              {check && check.missingNumbers.length > 0 && (
                <p className="text-[#9aa6bc]" data-testid="card-draw-import-missing">
                  {copy.missingNumbers(labels(check.missingNumbers))}
                </p>
              )}
              {check && check.duplicateNumbers.length > 0 && (
                <p className="text-destructive" data-testid="card-draw-import-duplicates">
                  {copy.duplicateNumbers(labels(check.duplicateNumbers))}
                </p>
              )}
              <p className={needAttention === 0 ? "text-[#19d2ed]" : "text-destructive"} data-testid="card-draw-import-status">
                {needAttention === 0 ? copy.summaryReady : copy.summaryNeeds(needAttention)}
              </p>
            </div>

            <ul className="space-y-3">
              {rows.map((row, index) => (
                <CardDrawImportRowEditor
                  key={row.id}
                  row={row}
                  problems={check?.problems[index] ?? []}
                  template={template}
                  onChange={changeRow}
                />
              ))}
            </ul>

            {saveError && (
              <p className="text-sm text-destructive" role="alert" data-testid="card-draw-import-save-error">
                {saveError}
              </p>
            )}

            <div className="sticky bottom-0 -mx-5 flex flex-wrap items-center gap-3 border-t border-[#1b2740] bg-[#0d0f15] px-5 py-3 md:-mx-10 md:px-10">
              <button
                type="button"
                onClick={() => leave("back")}
                className="rounded-lg border border-[#2b3446] px-3 py-2 text-sm font-semibold text-[#c5ccda] transition hover:border-[#445067]"
              >
                {copy.backBtn}
              </button>
              <p className="mr-auto text-sm text-[#9aa6bc]">{check?.valid ? "" : copy.saveBlocked}</p>
              <button
                type="button"
                disabled={!check?.valid || saving}
                onClick={() => setConfirm("save")}
                className="flex items-center gap-2 rounded-lg bg-[#f5138c] px-4 py-2 text-sm font-bold text-white transition hover:bg-[#ff2a9c] disabled:opacity-40 disabled:hover:bg-[#f5138c]"
                data-testid="card-draw-import-save"
              >
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                {saving ? copy.saving : copy.saveBtn(rows.length)}
              </button>
            </div>
          </div>
        )}
      </div>

      {asking && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#060d17]/90 p-4 backdrop-blur-sm">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="card-draw-import-confirm-title"
            className="w-full max-w-md space-y-4 rounded-2xl border border-[#1b2740] bg-[#0f1724] p-6"
            data-testid="card-draw-import-confirm"
          >
            <p id="card-draw-import-confirm-title" className="text-xl font-extrabold text-[#eef2f8]">
              {asking.title}
            </p>
            <p className="text-base leading-relaxed text-[#9aa6bc]">{asking.body}</p>
            <div className="flex gap-3">
              <button
                type="button"
                disabled={saving}
                onClick={() => setConfirm(null)}
                className="flex-1 rounded-xl border border-[#1b2740] py-3 text-base font-semibold text-[#9aa6bc] transition hover:brightness-110 disabled:opacity-50"
              >
                {asking.cancel}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={asking.run}
                className="flex-1 rounded-xl bg-[#ff0080] py-3 text-base font-bold text-white transition hover:brightness-110 disabled:opacity-50"
              >
                {asking.agree}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
