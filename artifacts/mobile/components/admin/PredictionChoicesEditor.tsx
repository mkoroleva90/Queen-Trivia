import React from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COPY } from '@workspace/copy';
import { Text } from '@/components/ThemedText';
import { useColors } from '@/hooks/useColors';

type Props = {
  choices: string[];
  onChange: (choices: string[]) => void;
};

/**
 * The choices of a prediction question. There is no correct answer to mark:
 * players guess what the featured player picks, and the featured player
 * predicts the most popular guess.
 * The web twin is artifacts/trivia-game/src/components/admin/PredictionChoicesEditor.tsx.
 */
export function PredictionChoicesEditor({ choices, onChange }: Props) {
  const colors = useColors();
  return (
    <View style={s.wrap} testID="prediction-choices-editor">
      <Text style={[s.label, { color: colors.mutedForeground }]}>
        {COPY.questionEditor.specialist.prediction.choicesLabel}
      </Text>
      <Text style={[s.help, { color: colors.mutedForeground }]}>
        {COPY.questionEditor.specialist.prediction.help}
      </Text>
      {choices.map((choice, i) => {
        const letter = String.fromCharCode(65 + i);
        return (
          <View key={i} style={s.row}>
            <View style={[s.letter, { borderColor: colors.border }]}>
              <Text style={[s.letterText, { color: colors.muted }]}>{letter}</Text>
            </View>
            <TextInput
              style={[s.input, { backgroundColor: colors.card, color: colors.foreground, borderColor: colors.border }]}
              value={choice}
              onChangeText={(v) => onChange(choices.map((existing, j) => (j === i ? v : existing)))}
              placeholder={COPY.questionEditor.choicePlaceholder(letter)}
              placeholderTextColor={colors.mutedForeground}
            />
            {choices.length > 2 && (
              <Pressable
                onPress={() => onChange(choices.filter((_, j) => j !== i))}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={COPY.questionEditor.removeChoice}
              >
                <Ionicons name="close-circle" size={18} color={colors.mutedForeground} />
              </Pressable>
            )}
          </View>
        );
      })}
      {choices.length < 6 && (
        <Pressable
          accessibilityRole="button"
          style={[s.add, { borderColor: colors.border }]}
          onPress={() => onChange([...choices, ''])}
        >
          <Ionicons name="add" size={16} color={colors.primary} />
          <Text style={[s.addText, { color: colors.primary }]}>{COPY.questionEditor.addChoice}</Text>
        </Pressable>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { gap: 8 },
  label: { fontSize: 12, fontFamily: 'Manrope_600SemiBold', marginTop: 8 },
  help: { fontSize: 13, lineHeight: 18 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  letter: { width: 34, height: 34, borderRadius: 17, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  letterText: { fontSize: 13, fontFamily: 'Manrope_700Bold' },
  input: { flex: 1, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
  add: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    borderWidth: 1, borderStyle: 'dashed', borderRadius: 10, paddingVertical: 10,
  },
  addText: { fontSize: 13, fontFamily: 'Manrope_600SemiBold' },
});
