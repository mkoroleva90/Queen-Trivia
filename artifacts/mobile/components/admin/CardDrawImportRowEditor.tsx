import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COPY } from '@workspace/copy';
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
} from '@workspace/card-draw-import';
import { Text } from '@/components/ThemedText';
import { TextInput } from '@/components/ThemedTextInput';

type Props = {
  row: CardDrawImportRow;
  problems: CardDrawImportProblem[];
  template: CardDrawImportTemplate;
  onChange: (row: CardDrawImportRow) => void;
};

/**
 * One card of an import preview: its number, which of the four types it is
 * (trivia, dare, predict or story), its wording and, for trivia, its answer.
 * A trivia card with choices is multiple choice; with none it is a fill-in.
 * The answer shown is the one read from the file's Accepted answer column,
 * and the host can change it. One card of the deck can be ticked as the
 * grand finale. The web twin is
 * artifacts/trivia-game/src/components/admin/CardDrawImportRowEditor.tsx.
 */
export function CardDrawImportRowEditor({ row, problems, template, onChange }: Props) {
  const copy = COPY.cardDrawImport;
  const info = cardDrawImportProblemInfo(row.cardNumber, template);
  const ready = problems.length === 0;
  const edit = (change: Partial<CardDrawImportRow>) => onChange(editCardDrawImportRow(row, change));
  const setChoice = (index: number, text: string) =>
    edit({ choices: row.choices.map((choice, position) => (position === index ? text : choice)) });

  const trivia = row.format === 'trivia';
  const multipleChoice = isCardDrawImportMultipleChoice(row);
  // A trivia card can always be given choices; a predict card always has them.
  const listed = trivia || row.format === 'predict';
  const performed = row.format === 'dare' || row.format === 'story' ? row.format : null;
  // Which choice the accepted answer names, if any.
  const correctChoice = multipleChoice ? cardDrawImportCorrectChoice(row.choices, row.acceptedAnswer) : null;
  const tag = row.cardNumber === null ? 'none' : String(row.cardNumber);

  return (
    <View
      style={[s.card, !ready && s.cardNeeds]}
      testID={`card-draw-import-row-${tag}`}
      accessibilityLabel={row.cardNumber === null ? copy.rowNoNumber : copy.rowHeading(cardDrawImportNumberLabel(row.cardNumber))}
    >
      <View style={s.headRow}>
        <TextInput
          value={row.cardNumber === null ? '' : String(row.cardNumber)}
          onChangeText={(text) => edit({ cardNumber: parseCardDrawImportNumber(text) })}
          keyboardType="number-pad"
          maxLength={3}
          accessibilityLabel={copy.numberLabel}
          style={s.numberInput}
        />
        <View style={s.headText}>
          <Text style={s.heading}>
            {row.cardNumber === null ? copy.rowNoNumber : copy.rowHeading(cardDrawImportNumberLabel(row.cardNumber))}
            {row.title ? ` · ${row.title}` : ''}
          </Text>
          {row.challenge !== '' && <Text style={s.challenge}>{row.challenge}</Text>}
        </View>
        {row.finale === true && (
          <View style={[s.tag, s.tagFinale]} testID={`card-draw-import-row-${tag}-finale`}>
            <Text style={[s.tagText, { color: '#ffe500' }]}>{copy.rowFinale}</Text>
          </View>
        )}
        <View style={[s.tag, ready ? s.tagReady : s.tagNeeds]} testID={`card-draw-import-row-${tag}-${ready ? 'ready' : 'needs'}`}>
          <Text style={[s.tagText, { color: ready ? '#19d2ed' : '#ef4444' }]}>{ready ? copy.rowReady : copy.rowNeeds}</Text>
        </View>
      </View>

      <View>
        <Text style={s.label}>{copy.formatLabel}</Text>
        <View style={s.chips} accessibilityRole="radiogroup" accessibilityLabel={copy.formatLabel}>
          {CARD_DRAW_IMPORT_FORMATS.map((format) => {
            const chosen = row.format === format;
            return (
              <Pressable
                key={format}
                accessibilityRole="radio"
                accessibilityState={{ checked: chosen }}
                onPress={() => edit({ format })}
                style={[s.chip, chosen && s.chipChosen]}
              >
                <Text style={[s.chipText, chosen && s.chipTextChosen]}>{copy.formats[format]}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: row.finale === true }}
        accessibilityLabel={copy.finaleLabel}
        onPress={() => edit({ finale: row.finale !== true })}
        testID={`card-draw-import-finale-${tag}`}
        style={s.finaleRow}
      >
        <Ionicons
          name={row.finale === true ? 'checkbox' : 'square-outline'}
          size={20}
          color={row.finale === true ? '#ffe500' : '#66728a'}
        />
        <View style={s.finaleText}>
          <Text style={s.finaleLabel}>{copy.finaleLabel}</Text>
          <Text style={s.finaleHelp}>{copy.finaleHelp}</Text>
        </View>
      </Pressable>

      {row.format !== null && (
        <View>
          <Text style={s.label}>{copy.promptLabels[row.format]}</Text>
          <TextInput
            value={row.prompt}
            onChangeText={(text) => edit({ prompt: text })}
            multiline
            maxLength={CARD_DRAW_IMPORT_LIMITS.maxPromptLength * 2}
            accessibilityLabel={copy.promptLabels[row.format]}
            style={[s.input, s.multiline]}
          />
        </View>
      )}

      {listed && (
        <View>
          <Text style={s.label}>{copy.choicesLabel}</Text>
          <View style={s.list}>
            {row.choices.map((choice, index) => (
              <View key={index} style={s.listRow}>
                {trivia && (
                  <Pressable
                    accessibilityRole="radio"
                    accessibilityState={{ checked: correctChoice === index, disabled: choice.trim() === '' }}
                    accessibilityLabel={copy.markCorrectLabel(index + 1)}
                    disabled={choice.trim() === ''}
                    onPress={() => edit({ acceptedAnswer: choice })}
                    hitSlop={8}
                    style={[s.mark, choice.trim() === '' && s.disabled]}
                  >
                    <Ionicons
                      name={correctChoice === index ? 'radio-button-on' : 'radio-button-off'}
                      size={22}
                      color={correctChoice === index ? '#19d2ed' : '#66728a'}
                    />
                  </Pressable>
                )}
                <View style={s.listField}>
                  <TextInput
                    value={choice}
                    onChangeText={(text) => setChoice(index, text)}
                    accessibilityLabel={copy.choiceLabel(index + 1)}
                    style={s.input}
                  />
                  {trivia && correctChoice === index && (
                    <Text style={s.correctTag}>{copy.correctTag}</Text>
                  )}
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={copy.removeLabel(index + 1)}
                  onPress={() => onChange(removeCardDrawImportChoice(row, index))}
                  style={s.iconBtn}
                >
                  <Ionicons name="close" size={16} color="#c5ccda" />
                </Pressable>
              </View>
            ))}
          </View>
          {row.choices.length < CARD_DRAW_IMPORT_LIMITS.maxChoices && (
            <Pressable
              accessibilityRole="button"
              onPress={() => edit({ choices: [...row.choices, ''] })}
              style={s.addBtn}
            >
              <Ionicons name="add" size={16} color="#c5ccda" />
              <Text style={s.addBtnText}>{copy.addChoice}</Text>
            </Pressable>
          )}
          {row.format === 'predict' && <Text style={s.note}>{copy.predictionNote}</Text>}
          {trivia && (
            <Text style={s.note} testID={`card-draw-import-trivia-note-${tag}`}>
              {multipleChoice ? copy.triviaChoiceNote : copy.triviaFillInNote}
            </Text>
          )}
        </View>
      )}

      {performed && (
        <Text style={s.note} testID={`card-draw-import-performance-note-${tag}`}>
          {copy.performanceNotes[performed]}
        </Text>
      )}

      {trivia && (
        <>
          <View>
            <Text style={s.label}>{copy.acceptedLabel}</Text>
            <TextInput
              value={row.acceptedAnswer}
              onChangeText={(text) => edit({ acceptedAnswer: text })}
              accessibilityLabel={copy.acceptedLabel}
              style={s.input}
            />
          </View>
          {/* Other spellings only count on a fill-in card. */}
          {!multipleChoice && (
            <View>
              <Text style={s.label}>{copy.aliasesLabel}</Text>
              <TextInput
                value={row.aliasesText}
                onChangeText={(text) => edit({ aliasesText: text })}
                accessibilityLabel={copy.aliasesLabel}
                style={s.input}
              />
              <Text style={s.help}>{copy.aliasesHelp}</Text>
            </View>
          )}
        </>
      )}

      {problems.length > 0 && (
        <View style={s.problems} testID={`card-draw-import-row-${tag}-problems`}>
          {problems.map((problem) => (
            <Text key={problem} style={s.problem} testID={`card-draw-import-problem-${tag}-${problem}`}>
              {copy.problems[problem](info)}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderColor: '#1b2740',
    backgroundColor: '#0f1724',
    borderRadius: 16,
    padding: 14,
    gap: 12,
  },
  cardNeeds: { borderColor: 'rgba(239,68,68,0.6)' },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  headText: { flex: 1, minWidth: 0 },
  heading: { fontSize: 16, fontFamily: 'Manrope_700Bold', color: '#ffffff' },
  challenge: { fontSize: 12, color: '#66728a' },
  numberInput: {
    width: 60,
    borderWidth: 1.5,
    borderColor: '#2b3446',
    backgroundColor: '#0a1019',
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 8,
    textAlign: 'center',
    fontSize: 16,
    fontFamily: 'Manrope_700Bold',
    color: '#ffffff',
  },
  tag: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  tagReady: { backgroundColor: 'rgba(25,210,237,0.15)' },
  tagNeeds: { backgroundColor: 'rgba(239,68,68,0.15)' },
  tagFinale: { backgroundColor: 'rgba(255,229,0,0.15)' },
  finaleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  finaleText: { flex: 1, minWidth: 0, gap: 2 },
  finaleLabel: { fontSize: 14, fontFamily: 'Manrope_600SemiBold', color: '#ffffff' },
  finaleHelp: { fontSize: 12, lineHeight: 16, color: '#66728a' },
  tagText: { fontSize: 12, fontFamily: 'Manrope_700Bold' },
  label: {
    fontSize: 12,
    fontFamily: 'Manrope_700Bold',
    letterSpacing: 1,
    textTransform: 'uppercase',
    color: '#9aa6bc',
    marginBottom: 6,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    borderWidth: 1.5,
    borderColor: '#2b3446',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  chipChosen: { borderColor: '#f5138c', backgroundColor: 'rgba(245,19,140,0.15)' },
  chipText: { fontSize: 14, fontFamily: 'Manrope_600SemiBold', color: '#c5ccda' },
  chipTextChosen: { color: '#ffffff' },
  input: {
    borderWidth: 1.5,
    borderColor: '#2b3446',
    backgroundColor: '#0a1019',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#ffffff',
  },
  multiline: { minHeight: 76, textAlignVertical: 'top' },
  list: { gap: 8 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  listField: { flex: 1, minWidth: 0, gap: 2 },
  mark: { paddingVertical: 4 },
  correctTag: { fontSize: 12, fontFamily: 'Manrope_700Bold', color: '#19d2ed' },
  iconBtn: {
    width: 36,
    height: 36,
    borderWidth: 1,
    borderColor: '#2b3446',
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: { opacity: 0.3 },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    borderWidth: 1,
    borderColor: '#2b3446',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 8,
  },
  addBtnText: { fontSize: 14, fontFamily: 'Manrope_600SemiBold', color: '#c5ccda' },
  note: { fontSize: 13, lineHeight: 18, color: '#9aa6bc', marginTop: 8 },
  help: { fontSize: 12, color: '#66728a', marginTop: 4 },
  problems: { gap: 4 },
  problem: { fontSize: 14, lineHeight: 20, color: '#ef4444' },
});
