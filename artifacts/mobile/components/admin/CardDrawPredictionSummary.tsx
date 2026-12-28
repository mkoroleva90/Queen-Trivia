import React from 'react';
import { StyleSheet, View } from 'react-native';
import { COPY } from '@workspace/copy';
import type { CardDrawHostPrediction } from '@workspace/card-draw-sync';
import { Text } from '@/components/ThemedText';

type Props = {
  /** The prediction card in play, as worked out from the host's snapshot. */
  prediction: CardDrawHostPrediction;
};

/**
 * What a revealed prediction card shows on the host screen: the featured
 * player's own answer, their prediction, and how the others guessed — or
 * that the card was voided. Nothing is drawn before the card is revealed.
 * The web twin is artifacts/trivia-game/src/components/admin/CardDrawPredictionSummary.tsx.
 */
export function CardDrawPredictionSummary({ prediction }: Props) {
  const outcome = prediction.outcome;
  if (!outcome) return null;
  const name = prediction.featuredName ?? COPY.cardDrawHost.featuredFallback;

  if (outcome.kind === 'voided') {
    return (
      <View style={s.panel} accessibilityLiveRegion="polite" testID="card-draw-prediction-voided">
        <Text style={s.voidedTitle}>{COPY.cardDrawHost.voidedTitle}</Text>
        <Text style={s.muted}>{COPY.cardDrawHost.voidedBody(name)}</Text>
      </View>
    );
  }

  return (
    <View style={s.panel} testID="card-draw-prediction-summary">
      <View style={s.picks}>
        <View style={s.pick} testID="card-draw-prediction-chose">
          <Text style={s.label}>{COPY.cardDrawHost.predictionChose(name)}</Text>
          <Text style={[s.pickValue, { color: '#ff5aa8' }]}>{outcome.featuredAnswer}</Text>
        </View>
        <View style={s.pick} testID="card-draw-prediction-predicted">
          <Text style={s.label}>{COPY.cardDrawHost.predictionPredicted(name)}</Text>
          <Text style={[s.pickValue, { color: '#19d2ed' }]}>
            {outcome.featuredPrediction ?? COPY.cardDrawHost.noAnswer}
          </Text>
        </View>
      </View>

      <Text style={s.label}>{COPY.cardDrawHost.predictionTallyTitle}</Text>
      {outcome.anyGuesses ? (
        <View style={s.tally} testID="card-draw-prediction-tally">
          {outcome.tally.map((line) => (
            <View key={line.choice} style={[s.tallyRow, line.top ? s.tallyRowTop : null]}>
              <Text style={s.tallyChoice}>{line.choice}</Text>
              {line.top && <Text style={s.topTag}>{COPY.cardDrawHost.predictionTopTag}</Text>}
              <Text style={[s.tallyCount, { color: line.count > 0 ? '#eef2f8' : '#66728a' }]}>{line.count}</Text>
            </View>
          ))}
        </View>
      ) : (
        <Text style={s.muted}>{COPY.cardDrawHost.predictionNoGuesses}</Text>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  panel: { borderRadius: 16, borderWidth: 1, padding: 20, gap: 12, backgroundColor: '#0f1724', borderColor: '#1b2740' },
  voidedTitle: { fontSize: 20, fontWeight: '800', color: '#ffe500' },
  muted: { fontSize: 15, lineHeight: 21, color: '#9aa6bc' },
  label: { fontSize: 12, fontWeight: '700', letterSpacing: 2.4, textTransform: 'uppercase', color: '#66728a' },
  picks: { flexDirection: 'row', flexWrap: 'wrap', gap: 16, marginBottom: 4 },
  pick: { flexGrow: 1, flexBasis: 200, gap: 4 },
  pickValue: { fontSize: 24, lineHeight: 30, fontWeight: '800', fontFamily: 'Manrope_800ExtraBold' },
  tally: { gap: 8 },
  tallyRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 12, borderWidth: 1,
    paddingHorizontal: 16, paddingVertical: 10, backgroundColor: '#0a1019', borderColor: '#1b2740',
  },
  tallyRowTop: { borderColor: '#ffe500', backgroundColor: 'rgba(255,229,0,.08)' },
  tallyChoice: { flex: 1, minWidth: 0, fontSize: 18, fontWeight: '600', color: '#eef2f8' },
  topTag: { fontSize: 12, fontWeight: '700', letterSpacing: 1, textTransform: 'uppercase', color: '#ffe500' },
  tallyCount: { fontSize: 20, fontWeight: '900', fontVariant: ['tabular-nums'] },
});
