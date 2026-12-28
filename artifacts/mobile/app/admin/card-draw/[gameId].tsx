import React from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { CardDrawLobby } from '@/components/admin/CardDrawLobby';

/** The Card Draw lobby for one game, on a screen of its own. */
export default function CardDrawLobbyScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ gameId: string }>();
  const gameId = Number(params.gameId);

  if (!Number.isInteger(gameId) || gameId <= 0) return null;

  return (
    <CardDrawLobby
      gameId={gameId}
      onClose={() => router.back()}
      onStarted={() => router.replace(`/admin/live/${gameId}`)}
    />
  );
}
