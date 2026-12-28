import React from 'react';
import { StyleSheet, View } from 'react-native';
import { COPY } from '@workspace/copy';
import type { CardDrawPlayerStandingLine } from '@workspace/card-draw-sync';
import { Text } from '@/components/ThemedText';
import { useColors } from '@/hooks/useColors';

type Props = {
  /** Every player, in rank order. */
  lines: CardDrawPlayerStandingLine[];
};

const OWN_TINT = '#ffe500';

/**
 * The standings on a player's phone, under a revealed card: every player's
 * rank, name and total, with the player's own line picked out. Names and
 * totals only: nothing anyone answered.
 * The web twin is artifacts/trivia-game/src/components/game/CardDrawStandings.tsx.
 */
export function CardDrawStandings({ lines }: Props) {
  const colors = useColors();
  if (lines.length === 0) return null;
  return (
    <View
      style={[styles.box, { backgroundColor: colors.card, borderColor: colors.border }]}
      accessibilityLabel={COPY.cardDrawPlay.standingsTitle}
      testID="card-draw-standings"
    >
      <Text style={[styles.title, { color: colors.mutedForeground }]}>{COPY.cardDrawPlay.standingsTitle}</Text>
      {lines.map((line, index) => (
        <View
          key={`${index}-${line.name}`}
          style={[
            styles.line,
            line.isYou
              ? { backgroundColor: `${OWN_TINT}14`, borderColor: `${OWN_TINT}66` }
              : { backgroundColor: 'rgba(255,255,255,0.03)', borderColor: 'rgba(255,255,255,0.08)' },
          ]}
          accessible
          accessibilityLabel={COPY.cardDrawPlay.standingsLine(line.rank, line.name, line.points)}
          testID={line.isYou ? 'card-draw-standing-you' : 'card-draw-standing'}
        >
          <Text style={[styles.rank, { color: colors.mutedForeground }]}>{line.rank}</Text>
          <Text style={[styles.name, { color: colors.foreground }]}>{line.name}</Text>
          {line.isYou && (
            <View style={styles.youTag}>
              <Text style={styles.youTagText}>{COPY.cardDrawPlay.standingsYou}</Text>
            </View>
          )}
          <Text style={[styles.points, { color: line.isYou ? OWN_TINT : colors.foreground }]}>
            {COPY.cardDrawPlay.standingsPoints(line.points)}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: 20, borderWidth: 1, padding: 18, gap: 6 },
  title: { fontSize: 11, fontWeight: '700', letterSpacing: 1.3, textTransform: 'uppercase', marginBottom: 6 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 12, borderWidth: 1, paddingVertical: 10, paddingHorizontal: 12 },
  rank: { width: 24, textAlign: 'center', fontSize: 14, fontWeight: '800', fontVariant: ['tabular-nums'] },
  name: { flex: 1, fontSize: 15, fontWeight: '600' },
  youTag: { backgroundColor: OWN_TINT, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  youTagText: { color: '#0c1116', fontSize: 10, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase' },
  points: { fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
});
