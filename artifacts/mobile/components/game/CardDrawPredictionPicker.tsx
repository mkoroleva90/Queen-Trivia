import React, { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { COPY } from '@workspace/copy';
import { cardDrawPredictionSubmission, type CardDrawSubmission } from '@workspace/card-draw-sync';
import { Text } from '@/components/ThemedText';
import { useColors } from '@/hooks/useColors';

type Props = {
  /** The card's choices, in the order they are written. */
  choices: string[];
  disabled: boolean;
  /** Sends both choices together, as one submission. */
  onSubmit: (submission: CardDrawSubmission) => void;
};

const OWN_TINT = '#ff0080';
const OTHERS_TINT = '#00ddff';

/**
 * The featured player's control for a prediction card: their own answer, and
 * the answer they think most of the others will guess. The two are picked
 * separately and sent together; there is no way to send only one.
 * The web twin is artifacts/trivia-game/src/components/game/CardDrawPredictionPicker.tsx.
 */
export function CardDrawPredictionPicker({ choices, disabled, onSubmit }: Props) {
  const colors = useColors();
  const [own, setOwn] = useState<string | null>(null);
  const [others, setOthers] = useState<string | null>(null);
  const submission = cardDrawPredictionSubmission(own, others);

  const group = (
    testID: string,
    title: string,
    hint: string,
    tint: string,
    selected: string | null,
    select: (choice: string) => void,
  ) => (
    <View style={styles.group} testID={testID}>
      <Text style={[styles.groupTitle, { color: tint }]}>{title}</Text>
      <Text style={[styles.groupHint, { color: colors.mutedForeground }]}>{hint}</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={title} style={styles.choices}>
        {choices.map((choice) => {
          const isSelected = selected === choice;
          return (
            <Pressable
              key={choice}
              accessibilityRole="radio"
              accessibilityState={{ checked: isSelected, disabled }}
              disabled={disabled}
              onPress={() => select(choice)}
              style={[
                styles.choice,
                {
                  backgroundColor: isSelected ? `${tint}1f` : 'rgba(255,255,255,.04)',
                  borderColor: isSelected ? tint : 'rgba(255,255,255,.12)',
                  opacity: disabled ? 0.6 : 1,
                },
              ]}
            >
              <View style={[styles.dotRing, { borderColor: isSelected ? tint : 'rgba(255,255,255,.3)' }]}>
                {isSelected && <View style={[styles.dot, { backgroundColor: tint }]} />}
              </View>
              <Text style={[styles.choiceText, { color: colors.foreground }]}>{choice}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );

  const blocked = disabled || submission === null;

  return (
    <View style={styles.root} testID="card-draw-prediction-picker">
      {group(
        'card-draw-predict-own',
        COPY.cardDrawPlay.predictOwnTitle,
        COPY.cardDrawPlay.predictOwnHint,
        OWN_TINT,
        own,
        setOwn,
      )}
      {group(
        'card-draw-predict-others',
        COPY.cardDrawPlay.predictOthersTitle,
        COPY.cardDrawPlay.predictOthersHint,
        OTHERS_TINT,
        others,
        setOthers,
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: blocked }}
        disabled={blocked}
        onPress={() => submission && onSubmit(submission)}
        style={[styles.submit, { opacity: blocked ? 0.5 : 1 }]}
      >
        <Text style={styles.submitText}>
          {disabled ? COPY.cardDrawPlay.sending : COPY.cardDrawPlay.predictSubmitBtn}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 20 },
  group: { gap: 8 },
  groupTitle: { fontSize: 11, fontWeight: '700', letterSpacing: 1.5, textTransform: 'uppercase' },
  groupHint: { fontSize: 14, fontWeight: '500', lineHeight: 20 },
  choices: { gap: 8 },
  choice: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    borderRadius: 14, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 13,
  },
  dotRing: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 10, height: 10, borderRadius: 5 },
  choiceText: { flex: 1, fontSize: 15, fontWeight: '600', lineHeight: 21 },
  submit: { height: 58, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: OWN_TINT },
  submitText: { fontSize: 15, fontWeight: '800', letterSpacing: 1.2, textTransform: 'uppercase', color: '#ffffff' },
});
