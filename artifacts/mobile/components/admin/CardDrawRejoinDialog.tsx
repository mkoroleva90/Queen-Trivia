import React, { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { COPY } from '@workspace/copy';
import type { CardDrawRejoinCode } from '@workspace/api-client-react';
import { cardDrawHostErrorMessage } from '@workspace/card-draw-sync';
import { Text } from '@/components/ThemedText';
import { makeCardDrawRejoinCode } from '@/lib/cardDrawHostApi';

type Props = {
  gameId: number;
  /** Everyone who has joined from a phone. */
  players: Array<{ userId: number; name: string }>;
  onClose: () => void;
};

/**
 * Lets a player who lost their place back into a Card Draw game as
 * themselves. The host picks the player and is shown a one-time code to tell
 * them; the player types their name and that code on the join screen. A name
 * alone never brings anyone back, so nobody can take a player over by typing
 * their name. No code is shown until the host asks for one, because this
 * screen is shared with the table.
 * The web twin is artifacts/trivia-game/src/components/admin/CardDrawRejoinDialog.tsx.
 */
export function CardDrawRejoinDialog({ gameId, players, onClose }: Props) {
  const [busyUserId, setBusyUserId] = useState<number | null>(null);
  const [made, setMade] = useState<CardDrawRejoinCode | null>(null);
  const [error, setError] = useState<string | null>(null);

  const make = (userId: number) => {
    if (busyUserId !== null) return;
    setBusyUserId(userId);
    setError(null);
    makeCardDrawRejoinCode(gameId, userId)
      .then(setMade)
      .catch((err: unknown) => setError(cardDrawHostErrorMessage(err) ?? COPY.cardDrawRejoin.failed))
      .finally(() => setBusyUserId(null));
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={s.overlay}>
        <View style={s.dialog} accessibilityViewIsModal testID="card-draw-rejoin-dialog">
          <Text style={s.title}>{COPY.cardDrawRejoin.dialogTitle}</Text>

          {made ? (
            <View style={s.made}>
              <Text style={s.codeFor} testID="card-draw-rejoin-for">{COPY.cardDrawRejoin.codeFor(made.name)}</Text>
              <View style={s.codeBox}>
                <Text style={s.code} selectable testID="card-draw-rejoin-code">{made.code}</Text>
              </View>
              <Text style={s.note}>{COPY.cardDrawRejoin.codeNote}</Text>
              <Pressable accessibilityRole="button" onPress={() => setMade(null)} style={s.secondaryBtn}>
                <Text style={s.secondaryBtnText}>{COPY.cardDrawRejoin.anotherBtn}</Text>
              </Pressable>
            </View>
          ) : (
            <>
              <Text style={s.body}>{COPY.cardDrawRejoin.dialogBody}</Text>
              {players.length === 0 ? (
                <Text style={s.empty}>{COPY.cardDrawRejoin.noPlayers}</Text>
              ) : (
                <ScrollView style={s.list} contentContainerStyle={s.listContent}>
                  {players.map((player) => (
                    <Pressable
                      key={player.userId}
                      accessibilityRole="button"
                      accessibilityLabel={COPY.cardDrawRejoin.makeCodeLabel(player.name)}
                      disabled={busyUserId !== null}
                      onPress={() => make(player.userId)}
                      testID="card-draw-rejoin-player"
                      style={[s.player, { opacity: busyUserId !== null ? 0.6 : 1 }]}
                    >
                      <Text style={s.playerName} numberOfLines={1}>{player.name}</Text>
                      {busyUserId === player.userId && <ActivityIndicator color="#9aa6bc" />}
                    </Pressable>
                  ))}
                </ScrollView>
              )}
              {busyUserId !== null && (
                <Text style={s.note} accessibilityLiveRegion="polite">{COPY.cardDrawRejoin.making}</Text>
              )}
            </>
          )}

          {error && <Text style={s.error} accessibilityRole="alert">{error}</Text>}

          <Pressable accessibilityRole="button" onPress={onClose} testID="card-draw-rejoin-close" style={s.primaryBtn}>
            <Text style={s.primaryBtnText}>{COPY.cardDrawRejoin.closeBtn}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  overlay: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16, backgroundColor: 'rgba(6,13,23,.9)' },
  dialog: {
    width: '100%', maxWidth: 448, maxHeight: '90%', borderRadius: 16, borderWidth: 1, padding: 24, gap: 16,
    backgroundColor: '#0f1724', borderColor: '#1b2740',
  },
  title: { fontSize: 20, fontWeight: '800', color: '#eef2f8' },
  body: { fontSize: 16, lineHeight: 24, color: '#9aa6bc' },
  empty: { fontSize: 14, color: '#66728a' },
  list: { flexGrow: 0 },
  listContent: { gap: 8 },
  player: {
    flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 12, borderWidth: 1,
    paddingHorizontal: 16, paddingVertical: 12, backgroundColor: '#0a1019', borderColor: '#1b2740',
  },
  playerName: { flex: 1, minWidth: 0, fontSize: 18, fontWeight: '600', color: '#eef2f8' },
  made: { gap: 16, alignItems: 'center' },
  codeFor: { fontSize: 14, fontWeight: '700', letterSpacing: 2.2, textTransform: 'uppercase', textAlign: 'center', color: '#9aa6bc' },
  codeBox: {
    alignSelf: 'stretch', alignItems: 'center', borderRadius: 16, borderWidth: 2, paddingVertical: 20,
    backgroundColor: 'rgba(255,229,0,.1)', borderColor: 'rgba(255,229,0,.5)',
  },
  code: { fontSize: 44, fontWeight: '900', letterSpacing: 12, color: '#ffe500', fontVariant: ['tabular-nums'] },
  note: { fontSize: 14, lineHeight: 20, textAlign: 'center', color: '#9aa6bc' },
  secondaryBtn: { alignSelf: 'stretch', borderRadius: 12, borderWidth: 1, paddingVertical: 12, alignItems: 'center', borderColor: '#1b2740' },
  secondaryBtnText: { fontSize: 16, fontWeight: '600', color: '#9aa6bc' },
  error: { fontSize: 14, fontWeight: '600', color: '#ffb3b3' },
  primaryBtn: { borderRadius: 12, paddingVertical: 12, alignItems: 'center', backgroundColor: '#ff0080' },
  primaryBtnText: { fontSize: 16, fontWeight: '700', color: '#ffffff' },
});
