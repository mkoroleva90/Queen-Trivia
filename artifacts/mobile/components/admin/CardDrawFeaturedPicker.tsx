import React, { useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { COPY } from '@workspace/copy';
import type { CardDrawLobby } from '@workspace/api-client-react';
import { Text } from '@/components/ThemedText';
import { cardDrawErrorMessage, cardDrawLobbyKey, setCardDrawFeaturedPlayer } from '@/lib/cardDrawSetupApi';

type Props = {
  gameId: number;
  lobby: CardDrawLobby;
};

/**
 * The lobby's list of players when the deck holds a prediction card: the host
 * taps the player those cards are about. The choice is sent as that player's
 * participant id, and the server's answer replaces the lobby shown.
 * The web twin is artifacts/trivia-game/src/components/admin/CardDrawFeaturedPicker.tsx.
 */
export function CardDrawFeaturedPicker({ gameId, lobby }: Props) {
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);

  const choose = (participantId: number) => {
    if (saving || participantId === lobby.featuredParticipantId) return;
    setSaving(true);
    setCardDrawFeaturedPlayer(gameId, participantId)
      .then((next) => queryClient.setQueryData(cardDrawLobbyKey(gameId), next))
      .catch((err: unknown) =>
        Alert.alert(COPY.common.error, cardDrawErrorMessage(err, COPY.cardDrawSetup.featuredFailed)))
      .finally(() => setSaving(false));
  };

  return (
    <View style={s.root} testID="card-draw-featured-picker">
      <Text style={s.title}>{COPY.cardDrawSetup.featuredTitle.toUpperCase()}</Text>
      <Text style={s.help}>{COPY.cardDrawSetup.featuredHelp}</Text>
      <View style={s.players}>
        {lobby.players.map((player) => {
          const featured = player.participantId === lobby.featuredParticipantId;
          return (
            <Pressable
              key={player.participantId}
              accessibilityRole="button"
              accessibilityState={{ selected: featured, disabled: saving }}
              accessibilityLabel={featured
                ? COPY.cardDrawSetup.featuredSelectedLabel(player.name)
                : COPY.cardDrawSetup.featuredSelectLabel(player.name)}
              disabled={saving}
              onPress={() => choose(player.participantId)}
              style={[
                s.chip,
                featured ? s.chipFeatured : null,
                { opacity: saving ? 0.6 : 1 },
              ]}
            >
              {featured && <Ionicons name="star" size={16} color="#ffde17" />}
              <Text style={s.name}>{player.name}</Text>
              {featured && <Text style={s.tag}>{COPY.cardDrawSetup.featuredTag.toUpperCase()}</Text>}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  root: { marginTop: 16 },
  title: { fontSize: 14, letterSpacing: 1.7, fontFamily: 'Manrope_700Bold', color: '#ffde17' },
  help: { marginTop: 4, fontSize: 14, lineHeight: 20, color: '#9aa6bc' },
  players: { marginTop: 12, flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: '#2b3446',
    backgroundColor: '#0a1019',
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  chipFeatured: { borderColor: '#ffde17', backgroundColor: 'rgba(255,222,23,.12)' },
  name: { flexShrink: 1, fontSize: 18, fontFamily: 'Manrope_600SemiBold', color: '#ffffff' },
  tag: { fontSize: 12, letterSpacing: 1.2, fontFamily: 'Manrope_700Bold', color: '#ffde17' },
});
