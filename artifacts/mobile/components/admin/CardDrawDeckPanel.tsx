import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Switch, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { COPY } from '@workspace/copy';
import {
  getListGameQuestionsQueryKey,
  getListGamesQueryKey,
  type CardDrawDeck,
} from '@workspace/api-client-react';
import {
  checkDeckDraft,
  draftFromCards,
  formatCardNumber,
  isDeckChanged,
  numberInOrder,
  type CardNumberDraft,
} from '@workspace/card-draw-setup';
import { Text } from '@/components/ThemedText';
import { TextInput } from '@/components/ThemedTextInput';
import {
  cardDrawDeckKey,
  cardDrawErrorMessage,
  fetchCardDrawDeck,
  saveCardDrawDeck,
  useCardDrawAvailability,
} from '@/lib/cardDrawSetupApi';
import { CardDrawImportModal } from './CardDrawImportModal';

/**
 * How many cards were just imported, by game. The editor draws this panel in
 * a different place once a game has questions, which starts it afresh, so the
 * confirmation is kept here until the host changes the cards.
 */
const justImported = new Map<number, number>();

type Props = {
  game: { id: number; playMode?: string };
  /** Changes whenever the game's questions do, so the list here follows the editor. */
  refreshKey: string;
  onOpenLobby: () => void;
};

/**
 * Card Draw in the game editor: the opt-in switch and the number printed on
 * each question's card. Shown only while Card Draw setup is switched on, or
 * for a game that already uses it. The web twin is
 * artifacts/trivia-game/src/components/admin/CardDrawDeckPanel.tsx.
 */
export function CardDrawDeckPanel({ game, refreshKey, onOpenLobby }: Props) {
  const availability = useCardDrawAvailability();
  const visible = availability.setup || game.playMode === 'card_draw';
  const queryClient = useQueryClient();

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
  const [justSaved, setJustSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importedCount, setImportedCount] = useState<number | null>(() => justImported.get(game.id) ?? null);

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

  if (!deck) {
    return (
      <View style={s.frame}>
        <Text style={s.title}>{COPY.cardDrawSetup.panelTitle}</Text>
        <Text style={s.muted}>{isError ? COPY.cardDrawSetup.loadFailed : COPY.common.loading}</Text>
      </View>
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
    .join(', ');
  const saveDisabled = saving || !check.ok || !changed;
  const lobbyDisabled = changed && deck.editable;

  const save = async (
    next: { enabled: boolean; cards: CardDrawDeck['cards']; finaleCardNumber?: number | null },
    keepDraft: boolean,
  ) => {
    setSaving(true);
    setError(null);
    setJustSaved(false);
    try {
      const saved = await saveCardDrawDeck(game.id, next);
      queryClient.setQueryData(cardDrawDeckKey(game.id), saved);
      queryClient.invalidateQueries({ queryKey: getListGamesQueryKey() });
      if (!keepDraft) {
        setDirty(false);
        setJustSaved(true);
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
    setJustSaved(false);
    justImported.delete(game.id);
    setImportedCount(null);
    setError(null);
  };

  return (
    <View style={s.frame}>
      <View style={s.headRow}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={s.title}>{COPY.cardDrawSetup.panelTitle}</Text>
          <Text style={s.muted}>
            {!deck.editable
              ? COPY.cardDrawSetup.lockedNote
              : deck.enabled
                ? COPY.cardDrawSetup.panelOn(deck.maxCards, deck.maxCardNumber)
                : COPY.cardDrawSetup.panelOff}
          </Text>
        </View>
        {deck.editable && (
          <Switch
            value={deck.enabled}
            disabled={saving || !availability.setup}
            // Turning it on or off keeps the numbers that are saved.
            onValueChange={(enabled) => void save({ enabled, cards: deck.cards }, true)}
            accessibilityLabel={COPY.cardDrawSetup.switchLabel}
            trackColor={{ false: '#2b3446', true: 'rgba(245,19,140,0.6)' }}
            thumbColor={deck.enabled ? '#f5138c' : '#9aa6bc'}
          />
        )}
      </View>

      {/* A whole deck can be brought in once, while the draft has no questions yet. */}
      {deck.editable && availability.setup && deck.questions.length === 0 && deck.cards.length === 0 && (
        <View style={s.importEntry} testID="card-draw-import-entry">
          <View style={{ gap: 2 }}>
            <Text style={s.importTitle}>{COPY.cardDrawImport.entryTitle}</Text>
            <Text style={s.muted}>{COPY.cardDrawImport.entryDesc}</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => setImportOpen(true)}
            style={[s.lobbyBtn, { alignSelf: 'flex-start' }]}
          >
            <Text style={s.lobbyBtnText}>{COPY.cardDrawImport.entryBtn}</Text>
          </Pressable>
        </View>
      )}
      {importedCount !== null && (
        <Text style={s.savedText} testID="card-draw-import-saved">{COPY.cardDrawImport.saved(importedCount)}</Text>
      )}
      {importOpen && (
        <CardDrawImportModal
          gameId={game.id}
          onClose={() => setImportOpen(false)}
          onImported={(saved, cardCount) => {
            queryClient.setQueryData(cardDrawDeckKey(game.id), saved);
            queryClient.invalidateQueries({ queryKey: getListGameQuestionsQueryKey(game.id) });
            queryClient.invalidateQueries({ queryKey: getListGamesQueryKey() });
            setDirty(false);
            setImportOpen(false);
            justImported.set(game.id, cardCount);
            setImportedCount(cardCount);
          }}
        />
      )}

      {deck.enabled && deck.editable && (
        <>
          <Text style={s.note}>{COPY.cardDrawSetup.hostOnlyNote}</Text>
          <Text style={s.muted}>{COPY.cardDrawSetup.finaleNote}</Text>

          <View style={{ gap: 8 }}>
            {deck.questions.map((question, index) => {
              const problem = check.errors[question.questionId];
              const typeLabel =
                (COPY.questionType as Record<string, string>)[question.questionType] ?? question.questionType;
              return (
                <View key={question.questionId} style={s.row}>
                  <View style={s.rowMain}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={s.rowText} numberOfLines={2}>
                        {index + 1}. {question.questionText}
                      </Text>
                      <Text style={s.rowType}>{typeLabel}</Text>
                    </View>
                    {question.playable && (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ selected: finaleQuestionId === question.questionId }}
                        accessibilityLabel={finaleQuestionId === question.questionId
                          ? COPY.cardDrawSetup.finaleUnsetLabel(index + 1)
                          : COPY.cardDrawSetup.finaleSetLabel(index + 1)}
                        testID={`card-draw-finale-toggle-${index + 1}`}
                        hitSlop={6}
                        onPress={() => {
                          setFinaleQuestionId(finaleQuestionId === question.questionId ? null : question.questionId);
                          setDirty(true);
                          setJustSaved(false);
                          justImported.delete(game.id);
                          setImportedCount(null);
                          setError(null);
                        }}
                        style={[s.finaleBtn, finaleQuestionId === question.questionId ? s.finaleBtnOn : null]}
                      >
                        <Ionicons
                          name="sparkles"
                          size={13}
                          color={finaleQuestionId === question.questionId ? '#ffe500' : '#66728a'}
                        />
                        <Text style={[s.finaleBtnText, finaleQuestionId === question.questionId ? { color: '#ffe500' } : null]}>
                          {COPY.cardDrawSetup.finaleBtn}
                        </Text>
                      </Pressable>
                    )}
                    {question.playable ? (
                      <TextInput
                        style={[s.numberInput, problem ? s.numberInputError : null]}
                        value={draft[question.questionId] ?? ''}
                        onChangeText={(value) => edit({ ...draft, [question.questionId]: value })}
                        keyboardType="number-pad"
                        maxLength={3}
                        placeholder={COPY.cardDrawSetup.cardNumberPlaceholder}
                        placeholderTextColor="#66728a"
                        accessibilityLabel={COPY.cardDrawSetup.cardNumberLabel(index + 1)}
                      />
                    ) : (
                      <Text style={s.rowType}>{COPY.cardDrawSetup.notSupported}</Text>
                    )}
                  </View>
                  {problem && (
                    <Text style={[s.errorText, { textAlign: 'right' }]}>
                      {problem.kind === 'duplicate'
                        ? COPY.cardDrawSetup.errDuplicate(formatCardNumber(problem.cardNumber))
                        : COPY.cardDrawSetup.errRange(deck.maxCardNumber)}
                    </Text>
                  )}
                </View>
              );
            })}
          </View>

          {check.tooMany && <Text style={s.errorText}>{COPY.cardDrawSetup.errTooMany(deck.maxCards)}</Text>}
          {error && <Text style={s.errorText}>{error}</Text>}
          {justSaved && <Text style={s.savedText}>{COPY.cardDrawSetup.saved}</Text>}

          <Text style={s.count}>{COPY.cardDrawSetup.cardCount(check.cards.length)}</Text>
          <View style={s.actions}>
            <Pressable style={s.outlineBtn} onPress={() => edit(numberInOrder(draft, playableIds, limits))}>
              <Text style={s.outlineBtnText}>{COPY.cardDrawSetup.numberInOrder}</Text>
            </Pressable>
            <Pressable style={s.outlineBtn} onPress={() => edit({})}>
              <Text style={s.outlineBtnText}>{COPY.cardDrawSetup.clearNumbers}</Text>
            </Pressable>
            <Pressable
              style={[s.saveBtn, { opacity: saveDisabled ? 0.4 : 1 }]}
              disabled={saveDisabled}
              onPress={() => void save({ enabled: true, cards: check.cards, finaleCardNumber }, false)}
            >
              {saving && <ActivityIndicator size="small" color="#fff" />}
              <Text style={s.saveBtnText}>{saving ? COPY.cardDrawSetup.saving : COPY.cardDrawSetup.saveBtn}</Text>
            </Pressable>
          </View>
        </>
      )}

      {deck.enabled && (
        <View style={s.footer}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={s.muted}>
              {changed && deck.editable
                ? COPY.cardDrawSetup.unsavedNote
                : savedLabels !== ''
                  ? COPY.cardDrawSetup.cardList(savedLabels)
                  : COPY.cardDrawSetup.startNeedsCards}
            </Text>
            {!(changed && deck.editable) && deck.finaleCardNumber !== null && (
              <Text style={s.finaleLine} testID="card-draw-deck-finale">
                {COPY.cardDrawSetup.finaleCard(formatCardNumber(deck.finaleCardNumber))}
              </Text>
            )}
          </View>
          <Pressable
            style={[s.lobbyBtn, { opacity: lobbyDisabled ? 0.4 : 1 }]}
            disabled={lobbyDisabled}
            onPress={onOpenLobby}
          >
            <Text style={s.lobbyBtnText}>{COPY.cardDrawSetup.openLobbyBtn}</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  frame: {
    borderWidth: 1,
    borderColor: '#1b2740',
    backgroundColor: '#0a1019',
    borderRadius: 16,
    padding: 16,
    gap: 12,
  },
  headRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  title: { fontSize: 16, fontFamily: 'Manrope_700Bold', color: '#ffffff' },
  muted: { fontSize: 13, lineHeight: 18, color: '#9aa6bc' },
  note: { fontSize: 13, lineHeight: 18, color: '#c5ccda' },
  finaleBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 8, borderWidth: 1.5,
    paddingHorizontal: 10, paddingVertical: 8, borderColor: '#2b3446',
  },
  finaleBtnOn: { borderColor: '#ffe500', backgroundColor: 'rgba(255,229,0,.15)' },
  finaleBtnText: { fontSize: 12, fontFamily: 'Manrope_700Bold', color: '#66728a' },
  finaleLine: { fontSize: 13, lineHeight: 18, fontFamily: 'Manrope_600SemiBold', color: '#ffe500' },
  importEntry: {
    borderWidth: 1,
    borderColor: '#1b2740',
    backgroundColor: '#0f1724',
    borderRadius: 12,
    padding: 12,
    gap: 10,
  },
  importTitle: { fontSize: 14, fontFamily: 'Manrope_700Bold', color: '#ffffff' },
  row: {
    borderWidth: 1,
    borderColor: '#1b2740',
    backgroundColor: '#0f1724',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 4,
  },
  rowMain: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowText: { fontSize: 14, fontFamily: 'Manrope_600SemiBold', color: '#ffffff' },
  rowType: { fontSize: 12, color: '#66728a' },
  numberInput: {
    width: 88,
    borderWidth: 1.5,
    borderColor: '#2b3446',
    backgroundColor: '#0a1019',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    textAlign: 'center',
    fontSize: 16,
    fontFamily: 'Manrope_700Bold',
    color: '#ffffff',
  },
  numberInputError: { borderColor: '#ef4444' },
  errorText: { fontSize: 12, color: '#ef4444' },
  savedText: { fontSize: 13, color: '#35d07f' },
  count: { fontSize: 14, fontFamily: 'Manrope_600SemiBold', color: '#c5ccda' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  outlineBtn: {
    borderWidth: 1,
    borderColor: '#2b3446',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  outlineBtnText: { fontSize: 14, fontFamily: 'Manrope_600SemiBold', color: '#c5ccda' },
  saveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#f5138c',
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  saveBtnText: { fontSize: 14, fontFamily: 'Manrope_700Bold', color: '#ffffff' },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderTopWidth: 1,
    borderTopColor: '#1b2740',
    paddingTop: 12,
  },
  lobbyBtn: {
    borderWidth: 1.5,
    borderColor: '#19d2ed',
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  lobbyBtnText: { fontSize: 14, fontFamily: 'Manrope_700Bold', color: '#19d2ed' },
});
