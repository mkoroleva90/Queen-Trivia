import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { COPY } from '@workspace/copy';
import type { CardDrawDeck } from '@workspace/api-client-react';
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
} from '@workspace/card-draw-import';
import { Text } from '@/components/ThemedText';
import { TextInput } from '@/components/ThemedTextInput';
import { cardDrawErrorMessage, importCardDrawDeck } from '@/lib/cardDrawSetupApi';
import { pickCsvFile } from '@/lib/pickCsvFile';
import { CardDrawImportRowEditor } from './CardDrawImportRowEditor';

type Props = {
  gameId: number;
  onClose: () => void;
  /** The deck was saved: every card of it. */
  onImported: (deck: CardDrawDeck, cardCount: number) => void;
};

type FileProblem = Exclude<CardDrawImportRead, { ok: true }> | { problem: 'unreadable' | 'pickerUnavailable' };

/**
 * Importing a deck from a CSV: choose or paste the file, check every card in
 * an editable preview, then confirm and save all of them at once.
 *
 * The file is read here, on the device. It is never uploaded and never
 * logged: only the confirmed cards are sent. The web twin is
 * artifacts/trivia-game/src/components/admin/CardDrawImportDialog.tsx.
 */
export function CardDrawImportModal({ gameId, onClose, onImported }: Props) {
  const copy = COPY.cardDrawImport;
  const template = CARD_DRAW_BIRTHDAY_TEMPLATE;
  const insets = useSafeAreaInsets();

  const [pasted, setPasted] = useState('');
  const [fileProblem, setFileProblem] = useState<FileProblem | null>(null);
  const [rows, setRows] = useState<CardDrawImportRow[] | null>(null);
  const [ignoredRows, setIgnoredRows] = useState(0);
  const [edited, setEdited] = useState(false);
  const [confirm, setConfirm] = useState<'save' | 'close' | 'back' | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const check = useMemo(() => (rows ? checkCardDrawImportRows(rows, template) : null), [rows, template]);
  const needAttention = check ? check.problems.filter((problems) => problems.length > 0).length : 0;
  const labels = (numbers: number[]) => numbers.map(cardDrawImportNumberLabel).join(', ');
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
    setPasted('');
  };

  const chooseFile = async () => {
    // Far larger than any deck: not worth reading into memory.
    const picked = await pickCsvFile(CARD_DRAW_IMPORT_LIMITS.maxFileLength * 4);
    if (picked.ok) read(picked.text);
    else if (picked.reason === 'too_large') setFileProblem({ ok: false, problem: 'too_large' });
    else if (picked.reason === 'unreadable') setFileProblem({ problem: 'unreadable' });
    else if (picked.reason === 'unavailable') setFileProblem({ problem: 'pickerUnavailable' });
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
    ? fileProblem.problem === 'unterminated_quote'
      ? copy.fileErrors.unterminated_quote(('line' in fileProblem ? fileProblem.line : undefined) ?? 1)
      : copy.fileErrors[fileProblem.problem]
    : null;

  const asking = confirm === 'save'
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
    : confirm === 'close' || confirm === 'back'
      ? {
          title: copy.discardTitle,
          body: copy.discardBody,
          cancel: copy.discardCancel,
          agree: copy.discardAgree,
          run: confirm === 'close' ? onClose : backToFile,
        }
      : null;

  const leave = (how: 'close' | 'back') => {
    if (rows && edited) setConfirm(how);
    else if (how === 'close') onClose();
    else backToFile();
  };

  const canSave = check?.valid === true && !saving;

  return (
    <Modal visible animationType="slide" onRequestClose={() => leave('close')}>
      <KeyboardAvoidingView
        style={s.screen}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        testID={rows ? 'card-draw-import-preview' : 'card-draw-import-file-step'}
      >
        <View style={[s.header, { paddingTop: insets.top + 8 }]}>
          <Pressable accessibilityRole="button" onPress={() => leave('close')} hitSlop={12} style={s.backBtn}>
            <Ionicons name="chevron-back" size={20} color="#c5ccda" />
            <Text style={s.backText}>{COPY.common.back}</Text>
          </Pressable>
        </View>

        <ScrollView
          style={s.scroll}
          contentContainerStyle={s.content}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={s.title}>{rows ? copy.previewTitle : copy.title}</Text>

          {!rows ? (
            <>
              <View style={s.privacy}>
                <Ionicons name="shield-checkmark" size={16} color="#19d2ed" style={{ marginTop: 2 }} />
                <Text style={s.privacyText}>{copy.privacyNote}</Text>
              </View>
              <Text style={s.muted}>{copy.columnsNote}</Text>

              <Pressable accessibilityRole="button" onPress={() => void chooseFile()} style={s.primaryBtn}>
                <Ionicons name="document-attach" size={16} color="#ffffff" />
                <Text style={s.primaryBtnText}>{copy.chooseFileBtn}</Text>
              </Pressable>

              <View>
                <Text style={s.pasteLabel}>{copy.pasteLabel}</Text>
                <TextInput
                  value={pasted}
                  onChangeText={(text) => {
                    setPasted(text);
                    setFileProblem(null);
                  }}
                  placeholder={copy.pastePlaceholder}
                  placeholderTextColor="#66728a"
                  multiline
                  autoCapitalize="none"
                  autoCorrect={false}
                  spellCheck={false}
                  accessibilityLabel={copy.pasteLabel}
                  style={s.pasteInput}
                />
              </View>
              <Pressable
                accessibilityRole="button"
                disabled={pasted.trim() === ''}
                onPress={() => read(pasted)}
                style={[s.outlineBtn, pasted.trim() === '' && s.disabled]}
              >
                <Text style={s.outlineBtnText}>{copy.readBtn}</Text>
              </Pressable>

              {fileProblemText && (
                <Text style={s.errorText} accessibilityRole="alert" testID="card-draw-import-file-error">
                  {fileProblemText}
                </Text>
              )}
            </>
          ) : (
            <>
              <Text style={s.muted}>{copy.previewIntro}</Text>

              <View style={s.summary} testID="card-draw-import-summary">
                <Text style={s.summaryHead}>
                  {copy.summaryFound(rows.length)}
                  {ignoredRows > 0 ? ` · ${copy.summaryIgnored(ignoredRows)}` : ''}
                </Text>
                <Text style={s.summaryHead} testID="card-draw-import-kinds">
                  {copy.summaryKinds(cardDrawImportFormatCounts(rows))}
                </Text>
                {check && check.finaleNumbers.length === 1 && (
                  <Text style={[s.summaryHead, { color: '#ffe500' }]} testID="card-draw-import-finale-line">
                    {copy.summaryFinale(cardDrawImportNumberLabel(check.finaleNumbers[0]))}
                  </Text>
                )}
                <Text style={s.muted}>{copy.templateNote(first, last)}</Text>
                {/* Skipped numbers are fine: this only says which ones the deck does not use. */}
                {check && check.missingNumbers.length > 0 && (
                  <Text style={s.muted} testID="card-draw-import-missing">
                    {copy.missingNumbers(labels(check.missingNumbers))}
                  </Text>
                )}
                {check && check.duplicateNumbers.length > 0 && (
                  <Text style={s.errorText} testID="card-draw-import-duplicates">
                    {copy.duplicateNumbers(labels(check.duplicateNumbers))}
                  </Text>
                )}
                <Text style={needAttention === 0 ? s.readyText : s.errorText} testID="card-draw-import-status">
                  {needAttention === 0 ? copy.summaryReady : copy.summaryNeeds(needAttention)}
                </Text>
              </View>

              {rows.map((row, index) => (
                <CardDrawImportRowEditor
                  key={row.id}
                  row={row}
                  problems={check?.problems[index] ?? []}
                  template={template}
                  onChange={changeRow}
                />
              ))}

              {saveError && (
                <Text style={s.errorText} accessibilityRole="alert" testID="card-draw-import-save-error">
                  {saveError}
                </Text>
              )}
            </>
          )}
        </ScrollView>

        {rows && (
          <View style={[s.footer, { paddingBottom: insets.bottom + 12 }]}>
            {!check?.valid && <Text style={s.muted}>{copy.saveBlocked}</Text>}
            <View style={s.footerBtns}>
              <Pressable accessibilityRole="button" onPress={() => leave('back')} style={s.footerBack}>
                <Text style={s.footerBackText}>{copy.backBtn}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={!canSave}
                onPress={() => setConfirm('save')}
                style={[s.primaryBtn, s.footerSave, !canSave && s.disabled]}
                testID="card-draw-import-save"
              >
                {saving && <ActivityIndicator size="small" color="#ffffff" />}
                <Text style={s.primaryBtnText}>{saving ? copy.saving : copy.saveBtn(rows.length)}</Text>
              </Pressable>
            </View>
          </View>
        )}

        {asking && (
          <View style={s.overlay}>
            <View style={s.dialog} accessibilityViewIsModal accessibilityRole="alert" testID="card-draw-import-confirm">
              <Text style={s.dialogTitle}>{asking.title}</Text>
              <Text style={s.dialogBody}>{asking.body}</Text>
              <View style={s.dialogBtns}>
                <Pressable
                  accessibilityRole="button"
                  disabled={saving}
                  onPress={() => setConfirm(null)}
                  style={[s.dialogCancel, saving && s.disabled]}
                >
                  <Text style={s.dialogCancelText}>{asking.cancel}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={saving}
                  onPress={asking.run}
                  style={[s.dialogConfirm, saving && s.disabled]}
                >
                  <Text style={s.dialogConfirmText}>{asking.agree}</Text>
                </Pressable>
              </View>
            </View>
          </View>
        )}
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0d0f15' },
  header: { paddingHorizontal: 16, paddingBottom: 8 },
  backBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start' },
  backText: { fontSize: 14, fontFamily: 'Manrope_600SemiBold', color: '#c5ccda' },
  scroll: { flex: 1 },
  content: { paddingHorizontal: 16, paddingBottom: 24, gap: 14, width: '100%', maxWidth: 900, alignSelf: 'center' },
  title: { fontSize: 26, fontFamily: 'Manrope_700Bold', color: '#ffffff' },
  privacy: {
    flexDirection: 'row',
    gap: 8,
    borderWidth: 1,
    borderColor: '#1b2740',
    backgroundColor: '#0f1724',
    borderRadius: 12,
    padding: 12,
  },
  privacyText: { flex: 1, fontSize: 14, lineHeight: 20, color: '#c5ccda' },
  muted: { fontSize: 14, lineHeight: 20, color: '#9aa6bc' },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
    gap: 8,
    backgroundColor: '#f5138c',
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  primaryBtnText: { fontSize: 14, fontFamily: 'Manrope_700Bold', color: '#ffffff' },
  pasteLabel: { fontSize: 14, fontFamily: 'Manrope_600SemiBold', color: '#c5ccda', marginBottom: 6 },
  pasteInput: {
    minHeight: 120,
    borderWidth: 1.5,
    borderColor: '#2b3446',
    backgroundColor: '#0a1019',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 12,
    color: '#ffffff',
    textAlignVertical: 'top',
  },
  outlineBtn: {
    alignSelf: 'flex-start',
    borderWidth: 1.5,
    borderColor: '#19d2ed',
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  outlineBtnText: { fontSize: 14, fontFamily: 'Manrope_700Bold', color: '#19d2ed' },
  disabled: { opacity: 0.4 },
  errorText: { fontSize: 14, lineHeight: 20, color: '#ef4444' },
  readyText: { fontSize: 14, lineHeight: 20, color: '#19d2ed' },
  summary: {
    borderWidth: 1,
    borderColor: '#1b2740',
    backgroundColor: '#0f1724',
    borderRadius: 12,
    padding: 12,
    gap: 4,
  },
  summaryHead: { fontSize: 14, fontFamily: 'Manrope_600SemiBold', color: '#ffffff' },
  footer: {
    borderTopWidth: 1,
    borderTopColor: '#1b2740',
    backgroundColor: '#0d0f15',
    paddingHorizontal: 16,
    paddingTop: 12,
    gap: 8,
  },
  footerBtns: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  footerBack: {
    borderWidth: 1,
    borderColor: '#2b3446',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  footerBackText: { fontSize: 14, fontFamily: 'Manrope_600SemiBold', color: '#c5ccda' },
  footerSave: { marginLeft: 'auto' },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    backgroundColor: 'rgba(6,13,23,0.9)',
  },
  dialog: { width: '100%', maxWidth: 448, borderRadius: 16, borderWidth: 1, padding: 24, gap: 16, backgroundColor: '#0f1724', borderColor: '#1b2740' },
  dialogTitle: { fontSize: 20, fontWeight: '800', color: '#eef2f8' },
  dialogBody: { fontSize: 16, lineHeight: 24, color: '#9aa6bc' },
  dialogBtns: { flexDirection: 'row', gap: 12 },
  dialogCancel: { flex: 1, borderRadius: 12, borderWidth: 1, paddingVertical: 12, alignItems: 'center', borderColor: '#1b2740' },
  dialogCancelText: { fontSize: 16, fontWeight: '600', color: '#9aa6bc' },
  dialogConfirm: { flex: 1, borderRadius: 12, paddingVertical: 12, alignItems: 'center', backgroundColor: '#ff0080' },
  dialogConfirmText: { fontSize: 16, fontWeight: '700', color: '#ffffff' },
});
