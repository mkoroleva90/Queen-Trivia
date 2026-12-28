import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Switch, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { COPY } from '@workspace/copy';
import { getListGamesQueryKey, type CardDrawDeck } from '@workspace/api-client-react';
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
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A question was added, changed or removed in the editor.
  useEffect(() => {
    if (visible) void refetch();
  }, [refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Show the saved numbers, unless the host is part-way through typing.
  useEffect(() => {
    if (deck && !dirty) setDraft(draftFromCards(deck.cards));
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
  const changed = isDeckChanged(check.cards, deck.cards);
  const savedLabels = deck.cards.map((card) => formatCardNumber(card.cardNumber)).join(', ');
  const saveDisabled = saving || !check.ok || !changed;
  const lobbyDisabled = changed && deck.editable;

  const save = async (next: { enabled: boolean; cards: CardDrawDeck['cards'] }, keepDraft: boolean) => {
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

      {deck.enabled && deck.editable && (
        <>
          <Text style={s.note}>{COPY.cardDrawSetup.hostOnlyNote}</Text>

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
              onPress={() => void save({ enabled: true, cards: check.cards }, false)}
            >
              {saving && <ActivityIndicator size="small" color="#fff" />}
              <Text style={s.saveBtnText}>{saving ? COPY.cardDrawSetup.saving : COPY.cardDrawSetup.saveBtn}</Text>
            </Pressable>
          </View>
        </>
      )}

      {deck.enabled && (
        <View style={s.footer}>
          <Text style={[s.muted, { flex: 1 }]}>
            {changed && deck.editable
              ? COPY.cardDrawSetup.unsavedNote
              : deck.cards.length > 0
                ? COPY.cardDrawSetup.cardList(savedLabels)
                : COPY.cardDrawSetup.startNeedsCards}
          </Text>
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
