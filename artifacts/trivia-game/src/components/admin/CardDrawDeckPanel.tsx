import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Sparkles } from "lucide-react";
import { COPY } from "@workspace/copy";
import {
  getListGameQuestionsQueryKey,
  getListGamesQueryKey,
  type CardDrawDeck,
} from "@workspace/api-client-react";
import {
  checkDeckDraft,
  draftFromCards,
  formatCardNumber,
  isDeckChanged,
  numberInOrder,
  type CardNumberDraft,
} from "@workspace/card-draw-setup";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import {
  cardDrawDeckKey,
  cardDrawErrorMessage,
  fetchCardDrawDeck,
  saveCardDrawDeck,
  useCardDrawAvailability,
} from "@/lib/cardDrawSetupApi";
import { CardDrawImportDialog } from "./CardDrawImportDialog";

type Props = {
  game: { id: number; playMode?: string };
  /** Changes whenever the game's questions do, so the list here follows the editor. */
  refreshKey: string;
  onOpenLobby: () => void;
};

/**
 * Card Draw in the game editor: the opt-in switch and the number printed on
 * each question's card. Shown only while Card Draw setup is switched on, or
 * for a game that already uses it. One card can be marked as the grand
 * finale: it is kept for the end, answered aloud and never scored. The
 * mobile twin is
 * artifacts/mobile/components/admin/CardDrawDeckPanel.tsx.
 */
export function CardDrawDeckPanel({ game, refreshKey, onOpenLobby }: Props) {
  const availability = useCardDrawAvailability();
  const visible = availability.setup || game.playMode === "card_draw";
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { data: deck, isError, refetch } = useQuery({
    queryKey: cardDrawDeckKey(game.id),
    queryFn: () => fetchCardDrawDeck(game.id),
    enabled: visible,
    retry: false,
  });

  const [draft, setDraft] = useState<CardNumberDraft>({});
  // The question whose card is the grand finale, as the host has it now. One at most.
  const [finaleQuestionId, setFinaleQuestionId] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  // A question was added, changed or removed in the editor.
  useEffect(() => {
    if (visible) void refetch();
  }, [refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Show the saved numbers, unless the host is part-way through typing.
  useEffect(() => {
    if (deck && !dirty) {
      setDraft(draftFromCards(deck.cards));
      setFinaleQuestionId(deck.cards.find((card) => card.cardNumber === deck.finaleCardNumber)?.questionId ?? null);
    }
  }, [deck, dirty]);

  const playableIds = useMemo(
    () => (deck?.questions ?? []).filter((question) => question.playable).map((question) => question.questionId),
    [deck],
  );

  if (!visible) return null;

  const frame = "rounded-2xl border border-[#1b2740] bg-[#0a1019] p-4 space-y-3";

  if (!deck) {
    return (
      <div className={frame}>
        <h4 className="font-bold text-white">{COPY.cardDrawSetup.panelTitle}</h4>
        <p className="text-sm text-[#9aa6bc]">{isError ? COPY.cardDrawSetup.loadFailed : COPY.common.loading}</p>
      </div>
    );
  }

  const limits = { maxCards: deck.maxCards, maxCardNumber: deck.maxCardNumber };
  const check = checkDeckDraft(draft, playableIds, limits);
  // The finale is a card of the deck: a question with no number cannot be it.
  const finaleCardNumber = check.cards.find((card) => card.questionId === finaleQuestionId)?.cardNumber ?? null;
  const changed = isDeckChanged(check.cards, deck.cards) || finaleCardNumber !== deck.finaleCardNumber;
  const savedLabels = deck.cards
    .filter((card) => card.cardNumber !== deck.finaleCardNumber)
    .map((card) => formatCardNumber(card.cardNumber))
    .join(", ");

  const save = async (
    next: { enabled: boolean; cards: CardDrawDeck["cards"]; finaleCardNumber?: number | null },
    keepDraft: boolean,
  ) => {
    setSaving(true);
    setError(null);
    try {
      const saved = await saveCardDrawDeck(game.id, next);
      queryClient.setQueryData(cardDrawDeckKey(game.id), saved);
      queryClient.invalidateQueries({ queryKey: getListGamesQueryKey() });
      if (!keepDraft) {
        setDirty(false);
        toast({ title: COPY.cardDrawSetup.saved });
      }
    } catch (err) {
      setError(cardDrawErrorMessage(err, COPY.cardDrawSetup.saveFailed));
    } finally {
      setSaving(false);
    }
  };

  const edit = (next: CardNumberDraft) => {
    setDraft(next);
    setDirty(true);
    setError(null);
  };

  return (
    <div className={frame}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h4 className="font-bold text-white">{COPY.cardDrawSetup.panelTitle}</h4>
          <p className="mt-0.5 text-sm text-[#9aa6bc]">
            {!deck.editable
              ? COPY.cardDrawSetup.lockedNote
              : deck.enabled
                ? COPY.cardDrawSetup.panelOn(deck.maxCards, deck.maxCardNumber)
                : COPY.cardDrawSetup.panelOff}
          </p>
        </div>
        {deck.editable && (
          <Switch
            checked={deck.enabled}
            disabled={saving || !availability.setup}
            // Turning it on or off keeps the numbers that are saved.
            onCheckedChange={(enabled) => void save({ enabled, cards: deck.cards }, true)}
            aria-label={COPY.cardDrawSetup.switchLabel}
          />
        )}
      </div>

      {/* A whole deck can be brought in once, while the draft has no questions yet. */}
      {deck.editable && availability.setup && deck.questions.length === 0 && deck.cards.length === 0 && (
        <div
          className="flex flex-wrap items-center gap-3 rounded-xl border border-[#1b2740] bg-[#0f1724] p-3"
          data-testid="card-draw-import-entry"
        >
          <div className="mr-auto min-w-0">
            <p className="text-sm font-bold text-white">{COPY.cardDrawImport.entryTitle}</p>
            <p className="text-sm text-[#9aa6bc]">{COPY.cardDrawImport.entryDesc}</p>
          </div>
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="rounded-lg border-[1.5px] border-[#19d2ed] px-4 py-2 text-sm font-bold text-[#19d2ed] transition hover:brightness-110"
          >
            {COPY.cardDrawImport.entryBtn}
          </button>
        </div>
      )}
      {importOpen && (
        <CardDrawImportDialog
          gameId={game.id}
          onClose={() => setImportOpen(false)}
          onImported={(saved, cardCount) => {
            queryClient.setQueryData(cardDrawDeckKey(game.id), saved);
            queryClient.invalidateQueries({ queryKey: getListGameQuestionsQueryKey(game.id) });
            queryClient.invalidateQueries({ queryKey: getListGamesQueryKey() });
            setDirty(false);
            setImportOpen(false);
            toast({ title: COPY.cardDrawImport.saved(cardCount) });
          }}
        />
      )}

      {deck.enabled && deck.editable && (
        <>
          <p className="text-sm text-[#c5ccda]">{COPY.cardDrawSetup.hostOnlyNote}</p>
          <p className="text-sm text-[#9aa6bc]">{COPY.cardDrawSetup.finaleNote}</p>

          <ul className="space-y-2">
            {deck.questions.map((question, index) => {
              const problem = check.errors[question.questionId];
              const typeLabel =
                (COPY.questionType as Record<string, string>)[question.questionType] ?? question.questionType;
              return (
                <li key={question.questionId} className="rounded-xl border border-[#1b2740] bg-[#0f1724] px-3 py-2">
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-white">
                        {index + 1}. {question.questionText}
                      </p>
                      <p className="text-xs text-[#66728a]">{typeLabel}</p>
                    </div>
                    {question.playable && (
                      <button
                        type="button"
                        aria-pressed={finaleQuestionId === question.questionId}
                        aria-label={finaleQuestionId === question.questionId
                          ? COPY.cardDrawSetup.finaleUnsetLabel(index + 1)
                          : COPY.cardDrawSetup.finaleSetLabel(index + 1)}
                        data-testid="card-draw-finale-toggle"
                        onClick={() => {
                          setFinaleQuestionId(finaleQuestionId === question.questionId ? null : question.questionId);
                          setDirty(true);
                          setError(null);
                        }}
                        className={`flex shrink-0 items-center gap-1 rounded-lg border-[1.5px] px-2.5 py-2 text-xs font-bold transition ${
                          finaleQuestionId === question.questionId
                            ? "border-[#ffe500] bg-[#ffe500]/15 text-[#ffe500]"
                            : "border-[#2b3446] text-[#66728a] hover:border-[#445067] hover:text-[#c5ccda]"
                        }`}
                      >
                        <Sparkles className="h-3.5 w-3.5" /> {COPY.cardDrawSetup.finaleBtn}
                      </button>
                    )}
                    {question.playable ? (
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={3}
                        value={draft[question.questionId] ?? ""}
                        placeholder={COPY.cardDrawSetup.cardNumberPlaceholder}
                        aria-label={COPY.cardDrawSetup.cardNumberLabel(index + 1)}
                        aria-invalid={problem !== undefined}
                        onChange={(event) => edit({ ...draft, [question.questionId]: event.target.value })}
                        className={`w-[88px] shrink-0 rounded-lg bg-[#0a1019] px-3 py-2 text-center text-base font-bold text-white focus:outline-none ${
                          problem ? "border-[1.5px] border-destructive" : "border-[1.5px] border-[#2b3446] focus:border-[#f5138c]"
                        }`}
                      />
                    ) : (
                      <span className="shrink-0 text-xs text-[#66728a]">{COPY.cardDrawSetup.notSupported}</span>
                    )}
                  </div>
                  {problem && (
                    <p className="mt-1 text-right text-xs text-destructive">
                      {problem.kind === "duplicate"
                        ? COPY.cardDrawSetup.errDuplicate(formatCardNumber(problem.cardNumber))
                        : COPY.cardDrawSetup.errRange(deck.maxCardNumber)}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>

          {check.tooMany && (
            <p className="text-sm text-destructive">{COPY.cardDrawSetup.errTooMany(deck.maxCards)}</p>
          )}
          {error && <p className="text-sm text-destructive">{error}</p>}

          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-auto text-sm font-semibold text-[#c5ccda]">
              {COPY.cardDrawSetup.cardCount(check.cards.length)}
            </span>
            <button
              type="button"
              onClick={() => edit(numberInOrder(draft, playableIds, limits))}
              className="rounded-lg border border-[#2b3446] px-3 py-2 text-sm font-semibold text-[#c5ccda] transition hover:border-[#445067]"
            >
              {COPY.cardDrawSetup.numberInOrder}
            </button>
            <button
              type="button"
              onClick={() => edit({})}
              className="rounded-lg border border-[#2b3446] px-3 py-2 text-sm font-semibold text-[#c5ccda] transition hover:border-[#445067]"
            >
              {COPY.cardDrawSetup.clearNumbers}
            </button>
            <button
              type="button"
              disabled={saving || !check.ok || !changed}
              onClick={() => void save({ enabled: true, cards: check.cards, finaleCardNumber }, false)}
              className="flex items-center gap-2 rounded-lg bg-[#f5138c] px-4 py-2 text-sm font-bold text-white transition hover:bg-[#ff2a9c] disabled:opacity-40 disabled:hover:bg-[#f5138c]"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {saving ? COPY.cardDrawSetup.saving : COPY.cardDrawSetup.saveBtn}
            </button>
          </div>
        </>
      )}

      {deck.enabled && (
        <div className="flex flex-wrap items-center gap-3 border-t border-[#1b2740] pt-3">
          <p className="mr-auto text-sm text-[#9aa6bc]">
            {changed && deck.editable
              ? COPY.cardDrawSetup.unsavedNote
              : savedLabels !== ""
                ? COPY.cardDrawSetup.cardList(savedLabels)
                : COPY.cardDrawSetup.startNeedsCards}
            {!(changed && deck.editable) && deck.finaleCardNumber !== null && (
              <span className="mt-0.5 block font-semibold text-[#ffe500]" data-testid="card-draw-deck-finale">
                {COPY.cardDrawSetup.finaleCard(formatCardNumber(deck.finaleCardNumber))}
              </span>
            )}
          </p>
          <button
            type="button"
            disabled={changed && deck.editable}
            onClick={onOpenLobby}
            className="rounded-lg border-[1.5px] border-[#19d2ed] px-4 py-2 text-sm font-bold text-[#19d2ed] transition hover:brightness-110 disabled:opacity-40"
          >
            {COPY.cardDrawSetup.openLobbyBtn}
          </button>
        </div>
      )}
    </div>
  );
}
