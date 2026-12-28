import React, { useMemo, useState } from 'react';
import { COPY } from '@workspace/copy';
import { questionPointsShown } from '@workspace/card-draw-setup';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { Text } from '@/components/ThemedText';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { getListGameQuestionsQueryKey, useListGameQuestions } from '@workspace/api-client-react';
import { ADMIN_TOKEN_KEY } from '@/context/AdminAuthContext';
import { useColors } from '@/hooks/useColors';
import { API_BASE_URL } from '@/lib/apiBase';
import { getItem } from '@/lib/storage';
import type { PendingAnswerReview } from '@workspace/api-client-react';

type Participant = {
  id: number;
  userId: number;
  userName: string;
  totalScore: number;
  rank: number;
  correctCount: number;
  totalAnswered: number;
  /** What correctCount is out of. In Card Draw a dare or story card counts only for the player who drew it. */
  totalQuestions?: number;
};

type GameResults = {
  game: { id: number; topic: string; status: string; hostUserId?: number | null; playMode?: string };
  participants: Participant[];
  totalQuestions: number;
};

type QuestionStat = {
  id: number;
  questionText: string;
  questionType: string;
  points: number;
  orderIndex: number;
  totalAnswered: number;
  correctCount: number;
  percentCorrect: number | null;
  mostChosenWrong: { answer: string; count: number } | null;
};

const RANK_COLORS = ['#ffe500', '#aaaaaa', '#cd7f32'];

function formatCorrectAnswer(questionType: string, correctAnswer: string): string {
  if (!correctAnswer) return correctAnswer;
  if (questionType === 'image_hotspot') {
    const parts = correctAnswer.split(',').map((s) => parseFloat(s).toFixed(1));
    if (parts.length === 2) return `X: ${parts[0]}%, Y: ${parts[1]}%`;
  }
  if (questionType === 'ordering') {
    const items = correctAnswer.split('|').map((item) => item.trim()).filter(Boolean);
    if (items.length > 1) return items.map((item, i) => `${i + 1}. ${item}`).join('\n');
    try {
      const parsed = JSON.parse(correctAnswer) as string[];
      if (Array.isArray(parsed)) return parsed.map((item, i) => `${i + 1}. ${item}`).join('\n');
    } catch { /* fall through */ }
  }
  if (questionType === 'multi_select') {
    const choices = correctAnswer.split('|').map((choice) => choice.trim()).filter(Boolean);
    if (choices.length > 1) return choices.join(' · ');
  }
  if (questionType === 'matching') {
    const pairs = correctAnswer
      .split('|')
      .map((pair) => {
        const separator = pair.indexOf(':');
        return separator > 0
          ? [pair.slice(0, separator).trim(), pair.slice(separator + 1).trim()] as const
          : null;
      })
      .filter((pair): pair is readonly [string, string] => pair !== null);
    if (pairs.length > 0) return pairs.map(([left, right]) => `${left} → ${right}`).join('\n');
    try {
      const parsed = JSON.parse(correctAnswer) as [string, string][];
      if (Array.isArray(parsed)) return parsed.map(([a, b]) => `${a} → ${b}`).join('\n');
    } catch { /* fall through */ }
  }
  return correctAnswer;
}

async function fetchWithAdminToken(url: string) {
  const token = await getItem(ADMIN_TOKEN_KEY).catch(() => null);
  const r = await fetch(url, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

export default function AdminResultsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { gameId: gameIdStr } = useLocalSearchParams<{ gameId: string }>();
  const gameId = parseInt(gameIdStr ?? '', 10);

  const [showStats, setShowStats] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [reviewingAnswerId, setReviewingAnswerId] = useState<number | null>(null);

  const baseUrl = API_BASE_URL;

  const {
    data: results,
    isLoading: resultsLoading,
    isError: resultsError,
    refetch: refetchResults,
  } = useQuery<GameResults>({
    queryKey: ['admin-results', gameId],
    queryFn: () => fetchWithAdminToken(`${baseUrl}/api/games/${gameId}/results`),
    enabled: !isNaN(gameId),
    retry: 1,
  });

  const {
    data: qStats,
    isLoading: statsLoading,
    isError: statsError,
    refetch: refetchStats,
  } = useQuery<QuestionStat[]>({
    queryKey: ['admin-q-stats', gameId],
    queryFn: () => fetchWithAdminToken(`${baseUrl}/api/games/${gameId}/questions/stats`),
    enabled: !isNaN(gameId),
    retry: 1,
  });
  const { data: questions = [] } = useListGameQuestions(gameId, {
    query: { enabled: !isNaN(gameId), queryKey: getListGameQuestionsQueryKey(gameId) },
  });
  const {
    data: pendingReviews = [],
    refetch: refetchPendingReviews,
  } = useQuery<PendingAnswerReview[]>({
    queryKey: ['pending-answer-reviews', gameId],
    queryFn: () => fetchWithAdminToken(`${baseUrl}/api/games/${gameId}/answers/pending-review`) as Promise<PendingAnswerReview[]>,
    enabled: !isNaN(gameId),
    refetchInterval: 10000,
  });
  const questionsById = useMemo(() => new Map(questions.map((q) => [q.id, q])), [questions]);

  const avgScore = useMemo(() => {
    const pts = results?.participants ?? [];
    if (pts.length === 0) return 0;
    return Math.round(pts.reduce((sum, p) => sum + p.totalScore, 0) / pts.length);
  }, [results]);

  const hardestQuestion = useMemo(() => {
    if (!qStats || qStats.length === 0) return null;
    let best: QuestionStat | null = null;
    for (const s of qStats) {
      if (s.totalAnswered === 0 || s.percentCorrect === null) continue;
      if (!best || s.percentCorrect < (best.percentCorrect ?? Infinity)) best = s;
    }
    return best;
  }, [qStats]);

  const handleExport = async () => {
    setExporting(true);
    try {
      const token = await getItem(ADMIN_TOKEN_KEY).catch(() => null);
      const r = await fetch(`${baseUrl}/api/games/${gameId}/results/export.csv`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const csv = await r.text();
      const topic = results?.game.topic?.replace(/[^a-z0-9]/gi, '_') ?? 'results';
      const fileName = `${topic}_results.csv`;
      const fileUri = FileSystem.cacheDirectory + fileName;
      await FileSystem.writeAsStringAsync(fileUri, csv, { encoding: FileSystem.EncodingType.UTF8 });
      const canShare = await Sharing.isAvailableAsync();
      if (canShare) {
        await Sharing.shareAsync(fileUri, { mimeType: 'text/csv', dialogTitle: COPY.adminResults.exportDialogTitle });
      } else {
        Alert.alert(COPY.adminResults.sharingUnavailableTitle, COPY.adminResults.sharingUnavailableBody);
      }
    } catch (e) {
      Alert.alert(COPY.adminResults.exportFailedTitle, e instanceof Error ? e.message : COPY.adminResults.exportFailedBody);
    } finally {
      setExporting(false);
    }
  };

  const handleReviewAnswer = async (review: PendingAnswerReview, award: boolean) => {
    if (reviewingAnswerId !== null) return;
    setReviewingAnswerId(review.id);
    try {
      const token = await getItem(ADMIN_TOKEN_KEY).catch(() => null);
      const response = await fetch(`${baseUrl}/api/games/${gameId}/answers/${review.id}/review`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ award }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      await Promise.all([refetchPendingReviews(), refetchResults(), refetchStats()]);
      queryClient.invalidateQueries({ queryKey: ['live-seed-stats', gameId] });
    } catch {
      Alert.alert(COPY.adminResults.reviewSaveErrorTitle, COPY.adminResults.reviewSaveErrorBody);
    } finally {
      setReviewingAnswerId(null);
    }
  };

  const s = styles(colors);

  if (resultsLoading) {
    return (
      <View style={[s.container, s.center, { paddingTop: insets.top }]}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  if (!results) {
    return (
      <View style={[s.container, s.center, { paddingTop: insets.top, gap: 16 }]}>
        <Ionicons name="alert-circle-outline" size={40} color={colors.destructive} />
        <Text style={[{ color: colors.mutedForeground, fontSize: 15, textAlign: 'center', paddingHorizontal: 32 }]}>
          {COPY.adminResults.loadFailed}
        </Text>
        <Pressable
          style={[{ backgroundColor: colors.primary, borderRadius: 12, paddingHorizontal: 24, paddingVertical: 12 }]}
          onPress={() => void refetchResults()}
        >
          <Text style={{ color: '#fff', fontFamily: 'Manrope_700Bold', fontSize: 15 }}>{COPY.common.retry}</Text>
        </Pressable>
        <Pressable onPress={() => router.push('/admin')} hitSlop={12}>
          <Text style={[{ color: colors.mutedForeground, fontSize: 14 }]}>{COPY.adminResults.backToGames}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={[s.container, { paddingTop: insets.top }]}>
      {/* Header */}
      <View style={s.header}>
        <Pressable onPress={() => router.back()} style={s.backBtn} hitSlop={12} accessibilityRole="button" accessibilityLabel={COPY.common.back}>
          <Ionicons name="chevron-back" size={22} color={colors.foreground} />
        </Pressable>
        <Text style={[s.headerTitle, { color: colors.foreground }]} numberOfLines={1}>
          {results?.game.topic ?? COPY.nav.results}
        </Text>
        <Pressable
          onPress={handleExport}
          disabled={exporting}
          style={[s.exportBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={COPY.adminResults.exportBtn}
        >
          {exporting
            ? <ActivityIndicator size="small" color={colors.primary} />
            : <Ionicons name="share-outline" size={18} color={colors.primary} />
          }
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={s.list}>
        {/* Summary card */}
        <View style={[s.summaryCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={s.summaryRow}>
            <View style={s.summaryItem}>
              <Text style={[s.summaryNum, { color: colors.primary }]}>
                {results?.participants.length ?? 0}
              </Text>
              <Text style={[s.summaryLabel, { color: colors.mutedForeground }]}>{COPY.adminResults.playersLabel}</Text>
            </View>
            <View style={s.summaryItem}>
              <Text style={[s.summaryNum, { color: colors.secondary }]}>
                {avgScore}
              </Text>
              <Text style={[s.summaryLabel, { color: colors.mutedForeground }]}>{COPY.adminResults.avgScoreLabel}</Text>
            </View>
            <View style={s.summaryItem}>
              <Text style={[s.summaryNum, { color: colors.accent }]}>
                {results?.participants[0]?.totalScore ?? 0}
              </Text>
              <Text style={[s.summaryLabel, { color: colors.mutedForeground }]}>{COPY.adminResults.topScoreLabel}</Text>
            </View>
          </View>
          {hardestQuestion && (
            <View style={[s.hardestRow, { borderTopColor: colors.border }]}>
              <Ionicons name="flame-outline" size={13} color={colors.destructive} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[s.hardestLabel, { color: colors.mutedForeground }]}>
                  {COPY.adminResults.hardestLabel(hardestQuestion.percentCorrect)}
                </Text>
                <Text style={[s.hardestText, { color: colors.foreground }]} numberOfLines={2}>
                  {hardestQuestion.questionText}
                </Text>
              </View>
            </View>
          )}
        </View>

        {/* Leaderboard */}
        <Text style={[s.sectionLabel, { color: colors.mutedForeground }]}>{COPY.adminResults.leaderboardLabel}</Text>
        {(results?.participants ?? []).length === 0 && (
          <Text style={[s.playerSub, { color: colors.mutedForeground, textAlign: 'center', paddingVertical: 12 }]}>
            {COPY.adminResults.noParticipants}
          </Text>
        )}
        {(results?.participants ?? []).map((p) => (
          <View key={p.id} style={[s.playerCard, { backgroundColor: colors.card, borderColor: p.rank <= 3 ? (RANK_COLORS[p.rank - 1] + '44') : colors.border }]}>
            <View style={[s.rankBadge, { backgroundColor: p.rank <= 3 ? RANK_COLORS[p.rank - 1] + '33' : colors.background }]}>
              {p.rank <= 3 ? (
                <Ionicons name="trophy" size={14} color={RANK_COLORS[p.rank - 1]} />
              ) : (
                <Text style={[s.rankNum, { color: colors.mutedForeground }]}>#{p.rank}</Text>
              )}
            </View>
            <View style={s.playerInfo}>
              <Text style={[s.playerName, { color: colors.foreground }]}>{p.userName}</Text>
              <Text style={[s.playerSub, { color: colors.mutedForeground }]}>
                {COPY.adminResults.correctOf(p.correctCount, p.totalQuestions ?? results?.totalQuestions ?? p.totalAnswered)}
                {(p.totalQuestions ?? results?.totalQuestions ?? 0) > 0
                  ? COPY.adminResults.pctSuffix(Math.round((p.correctCount / (p.totalQuestions ?? results?.totalQuestions ?? 1)) * 100))
                  : ''}
                {results?.game?.hostUserId && p.userId === results.game.hostUserId && (results.totalQuestions - p.totalAnswered) > 0
                  ? COPY.adminResults.unansweredSuffix(results.totalQuestions - p.totalAnswered)
                  : ''}
              </Text>
            </View>
            <Text style={[s.playerScore, { color: p.rank <= 3 ? RANK_COLORS[p.rank - 1] : colors.foreground }]}>
              {p.totalScore}
            </Text>
          </View>
        ))}

        {pendingReviews.length > 0 && (
          <>
            <Text style={[s.sectionLabel, { color: colors.mutedForeground }]}>
              {COPY.adminResults.needingReviewLabel(pendingReviews.length)}
            </Text>
            {pendingReviews.map((review) => {
              const isReviewing = reviewingAnswerId === review.id;
              return (
                <View key={review.id} style={[s.reviewCard, { backgroundColor: colors.card, borderColor: colors.accent + '77' }]}>
                  <View style={s.reviewTop}>
                    <View style={[s.reviewBadge, { backgroundColor: colors.accent + '20' }]}>
                      <Ionicons name="sparkles-outline" size={14} color={colors.accent} />
                      <Text style={[s.reviewBadgeText, { color: colors.accent }]}>{COPY.answerReview.aiUnavailable}</Text>
                    </View>
                    <Text style={[s.reviewPlayer, { color: colors.mutedForeground }]}>{review.userName}</Text>
                  </View>
                  <Text style={[s.reviewQuestion, { color: colors.foreground }]}>{review.questionText}</Text>
                  <View style={[s.reviewAnswer, { backgroundColor: colors.background, borderColor: colors.border }]}>
                    <Text style={[s.reviewLabel, { color: colors.mutedForeground }]}>{COPY.answerReview.playerAnswerLabel}</Text>
                    <Text style={[s.reviewAnswerText, { color: colors.foreground }]}>{review.userAnswer}</Text>
                  </View>
                  {!!review.rubric && (
                    <View style={s.reviewRubric}>
                      <Text style={[s.reviewLabel, { color: colors.mutedForeground }]}>{COPY.answerReview.rubricLabel}</Text>
                      <Text style={[s.reviewRubricText, { color: colors.mutedForeground }]}>{review.rubric}</Text>
                    </View>
                  )}
                  <Text style={[s.reviewSuggested, { color: colors.mutedForeground }]}>
                    {COPY.answerReview.suggested(review.pointsEarned, review.points)}
                  </Text>
                  <View style={s.reviewActions}>
                    <Pressable
                      disabled={isReviewing}
                      onPress={() => void handleReviewAnswer(review, false)}
                      style={[s.reviewBtn, { borderColor: colors.destructive, backgroundColor: colors.destructive + '14', opacity: isReviewing ? 0.6 : 1 }]}
                    >
                      <Ionicons name="close" size={16} color={colors.destructive} />
                      <Text style={[s.reviewBtnText, { color: colors.destructive }]}>{COPY.answerReview.denyBtn}</Text>
                    </Pressable>
                    <Pressable
                      disabled={isReviewing}
                      onPress={() => void handleReviewAnswer(review, true)}
                      style={[s.reviewBtn, { borderColor: colors.secondary, backgroundColor: colors.secondary + '18', opacity: isReviewing ? 0.6 : 1 }]}
                    >
                      {isReviewing ? <ActivityIndicator size="small" color={colors.secondary} /> : <Ionicons name="checkmark" size={16} color={colors.secondary} />}
                      <Text style={[s.reviewBtnText, { color: colors.secondary }]}>{COPY.answerReview.awardBtn(review.points)}</Text>
                    </Pressable>
                  </View>
                </View>
              );
            })}
          </>
        )}

        {/* Per-question breakdown toggle */}
        <Pressable
          style={[s.toggleBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
          onPress={() => setShowStats((v) => !v)}
        >
          <Text style={[s.toggleText, { color: colors.foreground }]}>{COPY.adminResults.breakdownToggle}</Text>
          <Ionicons name={showStats ? 'chevron-up' : 'chevron-down'} size={18} color={colors.mutedForeground} />
        </Pressable>

        {showStats && (
          statsLoading ? (
            <ActivityIndicator color={colors.primary} style={{ marginTop: 16 }} />
          ) : statsError ? (
            <View style={[s.errorBox, { backgroundColor: colors.destructive + '15', borderColor: colors.destructive + '30' }]}>
              <Ionicons name="alert-circle-outline" size={20} color={colors.destructive} />
              <Text style={[s.errorMsg, { color: colors.destructive }]}>{COPY.adminResults.breakdownLoadFailed}</Text>
              <Pressable onPress={() => void refetchStats()} style={[s.retrySmall, { borderColor: colors.destructive }]}>
                <Text style={[s.retrySmallText, { color: colors.destructive }]}>{COPY.common.retry}</Text>
              </Pressable>
            </View>
          ) : (
            (qStats ?? []).map((q, idx) => {
              const question = questionsById.get(q.id);
              const correctAnswer = question?.correctAnswer ?? '';
              return (
              <View key={q.id} style={[s.statCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <View style={s.statTop}>
                  <Text style={[s.statQ, { color: colors.mutedForeground }]}>{COPY.adminResults.questionNumber(idx + 1)}</Text>
                  <Text style={[s.statPts, { color: colors.accent }]}>{questionPointsShown(results?.game.playMode, q)}{COPY.gameplay.scorePtsSuffix}</Text>
                </View>
                <Text style={[s.statText, { color: colors.foreground }]} numberOfLines={2}>
                  {q.questionText}
                </Text>
                <View style={s.statRow}>
                  <Text style={[s.statFig, { color: colors.secondary }]}>
                    {q.correctCount}/{q.totalAnswered}
                  </Text>
                  <Text style={[s.statLabel2, { color: colors.mutedForeground }]}>{COPY.adminResults.correctLabel}</Text>
                  {q.percentCorrect !== null && (
                    <View style={[s.pctBadge, { backgroundColor: q.percentCorrect >= 70 ? colors.secondary + '22' : colors.destructive + '22' }]}>
                      <Text style={[s.pctText, { color: q.percentCorrect >= 70 ? colors.secondary : colors.destructive }]}>
                        {q.percentCorrect}%
                      </Text>
                    </View>
                  )}
                </View>
                {q.totalAnswered > 0 && (
                  <View style={[s.progressBg, { backgroundColor: colors.border }]}>
                    <View style={[s.progressFill, { backgroundColor: colors.secondary, width: `${q.percentCorrect ?? 0}%` }]} />
                  </View>
                )}
                {!!correctAnswer && (
                  <View style={[s.correctRow, { borderTopColor: colors.border }]}>
                    <Text style={[s.correctLabel, { color: colors.secondary }]}>{COPY.adminResults.correctAnswerLabel}</Text>
                    <Text style={[s.correctText, { color: colors.secondary }]}>
                      {formatCorrectAnswer(q.questionType, correctAnswer)}
                    </Text>
                  </View>
                )}
              </View>
              );
            })
          )
        )}

        <View style={{ height: insets.bottom + 24 }} />
      </ScrollView>
    </View>
  );
}

const styles = (colors: ReturnType<typeof useColors>) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    center: { alignItems: 'center', justifyContent: 'center' },
    header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, gap: 10, flexWrap: 'nowrap' },
    exportBtn: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
    backBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
    headerTitle: { flex: 1, fontSize: 18, fontFamily: 'Manrope_700Bold' },
    list: { paddingHorizontal: 16, paddingTop: 8, gap: 10 },
    summaryCard: { borderRadius: 16, borderWidth: 1, padding: 20, gap: 16 },
    summaryRow: { flexDirection: 'row', justifyContent: 'space-around' },
    summaryItem: { alignItems: 'center', gap: 4 },
    summaryNum: { fontSize: 28, fontFamily: 'Manrope_800ExtraBold' },
    summaryLabel: { fontSize: 12, fontFamily: 'Manrope_600SemiBold', textTransform: 'uppercase', letterSpacing: 1 },
    hardestRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, borderTopWidth: 1, paddingTop: 14 },
    hardestLabel: { fontSize: 10, fontFamily: 'Manrope_700Bold', letterSpacing: 1.5, textTransform: 'uppercase' },
    hardestText: { fontSize: 13, fontFamily: 'Manrope_600SemiBold', lineHeight: 19 },
    sectionLabel: { fontSize: 11, fontFamily: 'Manrope_700Bold', letterSpacing: 2, textTransform: 'uppercase', marginTop: 8, marginBottom: 2 },
    playerCard: { flexDirection: 'row', alignItems: 'center', borderRadius: 14, borderWidth: 1, padding: 14, gap: 12 },
    rankBadge: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
    rankNum: { fontSize: 12, fontFamily: 'Manrope_700Bold' },
    playerInfo: { flex: 1, gap: 2 },
    playerName: { fontSize: 15, fontFamily: 'Manrope_600SemiBold' },
    playerSub: { fontSize: 12 },
    playerScore: { fontSize: 20, fontFamily: 'Manrope_800ExtraBold' },
    reviewCard: { borderRadius: 14, borderWidth: 1, padding: 14, gap: 10 },
    reviewTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    reviewBadge: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 99, paddingHorizontal: 8, paddingVertical: 4 },
    reviewBadgeText: { fontSize: 10, fontFamily: 'Manrope_700Bold', letterSpacing: 0.8 },
    reviewPlayer: { fontSize: 13, fontFamily: 'Manrope_600SemiBold', flexShrink: 1 },
    reviewQuestion: { fontSize: 15, fontFamily: 'Manrope_700Bold', lineHeight: 21 },
    reviewAnswer: { borderWidth: 1, borderRadius: 10, padding: 10, gap: 3 },
    reviewLabel: { fontSize: 10, fontFamily: 'Manrope_700Bold', letterSpacing: 1 },
    reviewAnswerText: { fontSize: 14, lineHeight: 20 },
    reviewRubric: { gap: 3 },
    reviewRubricText: { fontSize: 13, lineHeight: 19 },
    reviewSuggested: { fontSize: 12, fontFamily: 'Manrope_600SemiBold' },
    reviewActions: { flexDirection: 'row', gap: 8 },
    reviewBtn: { flex: 1, minHeight: 42, borderWidth: 1, borderRadius: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 8 },
    reviewBtnText: { fontSize: 13, fontFamily: 'Manrope_700Bold' },
    toggleBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderRadius: 14, borderWidth: 1, padding: 16, marginTop: 8 },
    toggleText: { fontSize: 15, fontFamily: 'Manrope_600SemiBold' },
    statCard: { borderRadius: 14, borderWidth: 1, padding: 14, gap: 8 },
    statTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    statQ: { fontSize: 12, fontFamily: 'Manrope_700Bold' },
    statPts: { fontSize: 12, fontFamily: 'Manrope_600SemiBold' },
    statText: { fontSize: 14, lineHeight: 20 },
    statRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    statFig: { fontSize: 16, fontFamily: 'Manrope_700Bold' },
    statLabel2: { fontSize: 13, flex: 1 },
    pctBadge: { borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 },
    pctText: { fontSize: 12, fontFamily: 'Manrope_700Bold' },
    progressBg: { height: 4, borderRadius: 2, overflow: 'hidden' },
    progressFill: { height: 4, borderRadius: 2 },
    correctRow: { borderTopWidth: 1, paddingTop: 10, gap: 3 },
    correctLabel: { fontSize: 9, fontFamily: 'Manrope_700Bold', letterSpacing: 1.5 },
    correctText: { fontSize: 14, fontFamily: 'Manrope_700Bold', lineHeight: 20 },
    errorBox: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 12, padding: 14 },
    errorMsg: { flex: 1, fontSize: 13 },
    retrySmall: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5 },
    retrySmallText: { fontSize: 12, fontFamily: 'Manrope_600SemiBold' },
  });
