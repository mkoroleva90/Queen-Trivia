import React, { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { COPY } from '@workspace/copy';
import { getListGamesQueryKey, useUpdateGame } from '@workspace/api-client-react';
import { buildJoinUrl, formatCardNumber, joinSiteLabel } from '@workspace/card-draw-setup';
import { Text } from '@/components/ThemedText';
import { JoinQr } from '@/components/JoinQr';
import { CardDrawFeaturedPicker } from '@/components/admin/CardDrawFeaturedPicker';
import { CardDrawRejoinDialog } from '@/components/admin/CardDrawRejoinDialog';
import { API_BASE_URL } from '@/lib/apiBase';
import {
  CARD_DRAW_LOBBY_REFRESH_MS,
  cardDrawErrorMessage,
  cardDrawLobbyKey,
  fetchCardDrawLobby,
} from '@/lib/cardDrawSetupApi';

type Props = {
  gameId: number;
  onClose: () => void;
  /** Called once the game has gone live. */
  onStarted: () => void;
};

/**
 * The Card Draw lobby, filling the screen so the room can see it: the room
 * code, a QR code that opens the join page with the code filled in, and the
 * names of the players as they join. Nothing about answers is shown. When the
 * deck holds a prediction card, the host also picks the featured player here.
 * A player who lost their place gets a one-time rejoin code from here.
 * The web twin is artifacts/trivia-game/src/components/admin/CardDrawLobby.tsx.
 */
export function CardDrawLobby({ gameId, onClose, onStarted }: Props) {
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const updateGame = useUpdateGame();
  // The list of players to make a rejoin code for.
  const [rejoinOpen, setRejoinOpen] = useState(false);

  const { data: lobby, isError } = useQuery({
    queryKey: cardDrawLobbyKey(gameId),
    queryFn: () => fetchCardDrawLobby(gameId),
    // Players appear as they join.
    refetchInterval: CARD_DRAW_LOBBY_REFRESH_MS,
    retry: false,
  });

  // The public site, where the join page lives.
  const origin = API_BASE_URL;
  const wide = width >= 768;
  const waiting = lobby?.status === 'waiting';
  // A deck with a prediction card is about one of the players who joined.
  const needsFeatured = lobby !== undefined && lobby.needsFeaturedPlayer && lobby.featuredParticipantId === null;
  const canStart = lobby !== undefined && waiting && lobby.launchAvailable && lobby.deckReady && !needsFeatured;
  const startDisabled = !canStart || updateGame.isPending;

  const start = () => {
    updateGame.mutate(
      { gameId, data: { status: 'active', hostPlaysAlong: false } },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getListGamesQueryKey() });
          queryClient.invalidateQueries({ queryKey: cardDrawLobbyKey(gameId) });
          onStarted();
        },
        onError: (err: unknown) =>
          Alert.alert(COPY.common.error, cardDrawErrorMessage(err, COPY.cardDrawSetup.startFailed)),
      },
    );
  };

  return (
    <ScrollView
      style={s.screen}
      contentContainerStyle={[s.body, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 24 }]}
    >
      <Pressable style={s.backBtn} onPress={onClose} hitSlop={10} accessibilityRole="button">
        <Ionicons name="arrow-back" size={18} color="#c5ccda" />
        <Text style={s.backText}>{COPY.common.back}</Text>
      </Pressable>

      <Text style={s.title}>{COPY.cardDrawSetup.lobbyTitle}</Text>
      {lobby && <Text style={s.topic}>{lobby.topic}</Text>}

      {!lobby ? (
        <Text style={[s.muted, { marginTop: 32 }]}>
          {isError ? COPY.cardDrawSetup.lobbyLoadFailed : COPY.common.loading}
        </Text>
      ) : (
        <View style={[s.columns, wide ? { flexDirection: 'row' } : null]}>
          {/* How to join */}
          <View style={[s.card, wide ? { flex: 1 } : null, { alignItems: 'center' }]}>
            {lobby.accessCode ? (
              <>
                <Text style={s.scan}>{COPY.cardDrawSetup.lobbyScan.toUpperCase()}</Text>
                <View style={s.qrFrame}>
                  <JoinQr
                    url={buildJoinUrl(origin, lobby.accessCode)}
                    size={wide ? 260 : 220}
                    label={COPY.cardDrawSetup.qrLabel}
                  />
                </View>
                <Text style={s.enterCode}>{COPY.cardDrawSetup.lobbyEnterCode(joinSiteLabel(origin))}</Text>
                <Text style={s.code} selectable>{lobby.accessCode}</Text>
              </>
            ) : (
              <Text style={s.muted}>{COPY.cardDrawSetup.lobbyNoCode}</Text>
            )}
          </View>

          {/* Who has joined */}
          <View style={[s.card, wide ? { flex: 1 } : null]}>
            <View style={s.playersHead}>
              <Text style={s.playersTitle}>{COPY.cardDrawSetup.lobbyPlayers}</Text>
              <Text style={s.playersCount}>{COPY.admin.playersCount(lobby.players.length)}</Text>
            </View>
            {lobby.players.length === 0 ? (
              <Text style={[s.muted, { marginTop: 16 }]}>{COPY.cardDrawSetup.lobbyNoPlayers}</Text>
            ) : lobby.needsFeaturedPlayer && lobby.status !== 'completed' ? (
              <CardDrawFeaturedPicker gameId={gameId} lobby={lobby} />
            ) : (
              <View style={s.players}>
                {lobby.players.map((player) => (
                  <View key={player.userId} style={s.playerChip}>
                    <Text style={s.playerName}>{player.name}</Text>
                  </View>
                ))}
              </View>
            )}
            {lobby.players.length > 0 && lobby.status !== 'completed' && (
              <Pressable
                accessibilityRole="button"
                onPress={() => setRejoinOpen(true)}
                hitSlop={8}
                testID="card-draw-rejoin-open"
                style={s.rejoinBtn}
              >
                <Ionicons name="help-buoy-outline" size={16} color="#9aa6bc" />
                <Text style={s.rejoinText}>{COPY.cardDrawRejoin.helpBtn}</Text>
              </Pressable>
            )}

            <View style={{ marginTop: 32 }}>
              {lobby.cardNumbers.length > 0 && (
                <Text style={[s.muted, { marginBottom: lobby.finaleCardNumber !== null ? 6 : 16 }]}>
                  {COPY.cardDrawSetup.cardList(lobby.cardNumbers.map(formatCardNumber).join(', '))}
                </Text>
              )}
              {lobby.finaleCardNumber !== null && (
                <Text style={s.finale} testID="card-draw-lobby-finale">
                  {COPY.cardDrawSetup.finaleCard(formatCardNumber(lobby.finaleCardNumber))}
                </Text>
              )}
              {waiting ? (
                <>
                  <Pressable
                    style={[s.startBtn, { opacity: startDisabled ? 0.4 : 1 }]}
                    disabled={startDisabled}
                    onPress={start}
                  >
                    {updateGame.isPending
                      ? <ActivityIndicator size="small" color="#fff" />
                      : <Ionicons name="play" size={18} color="#fff" />}
                    <Text style={s.startText}>
                      {updateGame.isPending ? COPY.cardDrawSetup.starting : COPY.cardDrawSetup.startBtn}
                    </Text>
                  </Pressable>
                  {!canStart && (
                    <Text style={[s.muted, { marginTop: 12, textAlign: 'center' }]}>
                      {!lobby.deckReady
                        ? COPY.cardDrawSetup.startNeedsCards
                        : !lobby.launchAvailable
                          ? COPY.cardDrawSetup.startUnavailable
                          : COPY.cardDrawSetup.startNeedsFeatured}
                    </Text>
                  )}
                </>
              ) : (
                lobby.status === 'active' && <Text style={s.live}>{COPY.cardDrawSetup.lobbyLive}</Text>
              )}
            </View>
          </View>
        </View>
      )}
      {rejoinOpen && lobby && (
        <CardDrawRejoinDialog
          gameId={gameId}
          players={lobby.players.map((player) => ({ userId: player.userId, name: player.name }))}
          onClose={() => setRejoinOpen(false)}
        />
      )}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0d0f15' },
  body: { paddingHorizontal: 20, width: '100%', maxWidth: 1100, alignSelf: 'center' },
  backBtn: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 4, marginBottom: 16 },
  backText: { color: '#c5ccda', fontSize: 14, fontFamily: 'Manrope_600SemiBold' },
  title: { fontSize: 32, lineHeight: 38, fontFamily: 'Manrope_700Bold', color: '#ffffff' },
  topic: { marginTop: 4, fontSize: 16, color: '#9aa6bc' },
  muted: { fontSize: 14, lineHeight: 20, color: '#9aa6bc' },
  columns: { marginTop: 32, gap: 24 },
  card: {
    borderWidth: 1,
    borderColor: '#1b2740',
    backgroundColor: '#0f1724',
    borderRadius: 24,
    paddingHorizontal: 24,
    paddingVertical: 32,
  },
  scan: { fontSize: 14, letterSpacing: 1.7, fontFamily: 'Manrope_700Bold', color: '#9aa6bc' },
  qrFrame: { marginTop: 16, backgroundColor: '#ffffff', borderRadius: 16, padding: 8 },
  enterCode: { marginTop: 24, fontSize: 16, lineHeight: 22, color: '#c5ccda', textAlign: 'center' },
  code: {
    marginTop: 8,
    fontSize: 44,
    lineHeight: 50,
    letterSpacing: 5,
    fontFamily: 'Manrope_700Bold',
    color: '#ffde17',
    textAlign: 'center',
  },
  playersHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 },
  playersTitle: { fontSize: 20, fontFamily: 'Manrope_700Bold', color: '#ffffff' },
  playersCount: { fontSize: 16, fontFamily: 'Manrope_600SemiBold', color: '#19d2ed' },
  players: { marginTop: 16, flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  playerChip: {
    maxWidth: '100%',
    borderWidth: 1,
    borderColor: '#2b3446',
    backgroundColor: '#0a1019',
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  playerName: { fontSize: 18, fontFamily: 'Manrope_600SemiBold', color: '#ffffff' },
  rejoinBtn: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 16 },
  rejoinText: { fontSize: 14, fontFamily: 'Manrope_600SemiBold', color: '#9aa6bc' },
  finale: { marginBottom: 16, fontSize: 14, lineHeight: 20, fontFamily: 'Manrope_600SemiBold', color: '#ffe500' },
  startBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#f5138c',
    borderRadius: 14,
    paddingVertical: 16,
  },
  startText: { fontSize: 18, fontFamily: 'Manrope_700Bold', color: '#ffffff' },
  live: { fontSize: 16, fontFamily: 'Manrope_600SemiBold', color: '#35d07f', textAlign: 'center' },
});
