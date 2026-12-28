import React, { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COPY } from '@workspace/copy';
import type { CardDrawPlayerRound, CardDrawPlayerView } from '@workspace/api-client-react';
import {
  CardDrawSubmitRefused,
  cardDrawPendingRetry,
  cardDrawPerformanceScoreColor,
  cardDrawPlayerPerformance,
  cardDrawPlayerPrediction,
  cardDrawPlayerScreen,
  cardDrawSubmitErrorMessage,
  describeCardDrawAnswer,
  type CardDrawFailedAttempt,
  type CardDrawRecorded,
  type CardDrawSubmission,
} from '@workspace/card-draw-sync';
import { formatCardNumber } from '@workspace/card-draw-setup';
import { Text } from '@/components/ThemedText';
import { useColors } from '@/hooks/useColors';
import { CardDrawPredictionPicker } from './CardDrawPredictionPicker';

type Props = {
  /** The player's live view of the game, from useCardDrawPlayerSync. */
  sync: {
    snapshot: CardDrawPlayerView | null;
    submit: (submission: CardDrawSubmission) => Promise<CardDrawRecorded>;
    submitting: boolean;
    receipt: CardDrawRecorded | null;
    connected: boolean;
  };
  /** The game's own status: "waiting", "active" or "completed". */
  gameStatus: string | undefined;
  /** The picture on the card in play, already checked as safe to show. */
  image: ReactNode;
  /**
   * The answer control for the card in play — the player screen's own
   * multiple choice and fill-in controls.
   */
  renderInput: (
    round: CardDrawPlayerRound,
    onAnswer: (answer: string) => void,
    disabled: boolean,
  ) => ReactNode;
};

/**
 * A player's phone in a Card Draw game: one card at a time, as the host
 * opens, locks and reveals it. Everything shown comes from the server's
 * snapshot, so reopening the app lands on the same state. It never shows
 * another player's answer or a correct answer, and shows the player's own
 * award and total only once the host has revealed the card.
 * On a prediction card the featured player picks two choices and sends them
 * together; everyone else guesses the featured player's answer.
 * A dare or story card is performed at the table by whoever drew it: there
 * is nothing to answer, and the host's award shows once it is given.
 * The web twin is artifacts/trivia-game/src/components/game/CardDrawPlayer.tsx.
 */
export function CardDrawPlayer({ sync, gameStatus, image, renderInput }: Props) {
  const colors = useColors();
  const { snapshot, submit, submitting, receipt, connected } = sync;
  const [failed, setFailed] = useState<CardDrawFailedAttempt | null>(null);
  const [confirmPass, setConfirmPass] = useState(false);
  // Only say "reconnecting" once there has been a connection to lose.
  const wasConnected = useRef(false);
  if (connected) wasConnected.current = true;

  const screen = cardDrawPlayerScreen(snapshot, gameStatus, receipt);
  const round = snapshot?.round ?? null;
  const roundId = round?.roundId ?? null;
  const retry = cardDrawPendingRetry(failed, snapshot, screen);
  // Set only while the card in play is a prediction card.
  const prediction = cardDrawPlayerPrediction(snapshot, receipt);
  // Set only while the card in play is a dare or story card.
  const performance = cardDrawPlayerPerformance(snapshot);
  const predictionChoices = ((round?.question?.options as { choices?: unknown } | null)?.choices as unknown[] | undefined ?? [])
    .filter((choice): choice is string => typeof choice === 'string');

  // A new card, or a card that moved on, starts with nothing pending.
  useEffect(() => {
    setConfirmPass(false);
  }, [roundId, screen.stage]);

  const send = (submission: CardDrawSubmission) => {
    if (roundId === null || submitting) return;
    setFailed(null);
    setConfirmPass(false);
    submit(submission).catch((error: unknown) => {
      // Not sent at all, because the card had already moved on.
      if (error instanceof CardDrawSubmitRefused) return;
      setFailed({ roundId, submission, message: cardDrawSubmitErrorMessage(error) });
    });
  };

  const shown = describeCardDrawAnswer(screen.answer);
  const yourAnswer = (
    <View style={styles.answerBlock}>
      <Text style={[styles.answerLabel, { color: colors.mutedForeground }]}>{COPY.cardDrawPlay.yourAnswer}</Text>
      <Text style={[styles.answerText, { color: shown.kind === 'none' ? colors.mutedForeground : colors.foreground }]}>
        {shown.kind === 'none' ? COPY.cardDrawPlay.noAnswer : shown.text}
      </Text>
      {/* The featured player's second choice, sent together with the first. */}
      {prediction?.role === 'featured' && shown.kind !== 'none' && prediction.predictedAnswer ? (
        <>
          <Text style={[styles.answerLabel, styles.predictionLabel, { color: colors.mutedForeground }]}>
            {COPY.cardDrawPlay.yourPrediction}
          </Text>
          <Text style={[styles.answerText, { color: colors.foreground }]} testID="card-draw-your-prediction">
            {prediction.predictedAnswer}
          </Text>
        </>
      ) : null}
    </View>
  );

  const prompt = round && (
    <>
      <View style={styles.cardChip}>
        <Text style={styles.cardChipText}>{COPY.cardDrawPlay.cardLabel(formatCardNumber(round.cardNumber))}</Text>
      </View>
      {round.question && (
        <Text style={[styles.questionText, { color: colors.foreground }]}>{round.question.questionText}</Text>
      )}
      {prediction?.role === 'guesser' && (
        <Text style={styles.predictHint} testID="card-draw-predict-hint">
          {COPY.cardDrawPlay.predictGuessHint(prediction.featuredName ?? COPY.cardDrawPlay.featuredFallback)}
        </Text>
      )}
      {performance && screen.stage === 'performing' && (
        <Text style={styles.predictHint} testID="card-draw-perform-hint">
          {COPY.cardDrawPlay.performHints[performance.kind]}
        </Text>
      )}
      {image}
    </>
  );

  const notice = (icon: React.ComponentProps<typeof Ionicons>['name'], tint: string, title: string, body: string) => (
    <View style={styles.notice} accessibilityLiveRegion="polite">
      <Ionicons name={icon} size={64} color={tint} />
      <Text style={[styles.noticeTitle, { color: colors.foreground }]}>{title}</Text>
      <Text style={[styles.noticeBody, { color: colors.mutedForeground }]}>{body}</Text>
    </View>
  );

  const panel = [styles.panel, { backgroundColor: colors.card, borderColor: colors.border }];

  let body: ReactNode = null;
  switch (screen.stage) {
    case 'loading':
      body = (
        <View style={styles.notice}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[styles.noticeBody, { color: colors.mutedForeground }]}>{COPY.common.loading}</Text>
        </View>
      );
      break;

    case 'completed':
      body = notice('trophy', colors.accent, COPY.cardDrawPlay.finishedTitle, COPY.cardDrawPlay.finishedBody);
      break;

    case 'waiting':
      body = gameStatus === 'waiting'
        ? notice('sparkles', colors.primary, COPY.cardDrawPlay.lobbyTitle, COPY.cardDrawPlay.lobbyBody)
        : notice('hourglass-outline', colors.secondary, COPY.cardDrawPlay.waitingTitle, COPY.cardDrawPlay.waitingBody);
      break;

    case 'open':
      body = round && (
        <>
          {prompt}

          {retry && (
            <View style={[styles.retryBox, { borderColor: colors.destructive }]} accessibilityRole="alert">
              <Text style={[styles.retryTitle, { color: colors.foreground }]}>{COPY.cardDrawPlay.sendFailedTitle}</Text>
              <Text style={[styles.retryBody, { color: colors.mutedForeground }]}>
                {retry.message ?? COPY.cardDrawPlay.sendFailedBody}
              </Text>
              {/* A refused answer would be refused again; only an answer that never arrived is sent again. */}
              {retry.message === null && (
                <Pressable
                  accessibilityRole="button"
                  disabled={submitting}
                  onPress={() => send(retry.submission)}
                  style={[styles.retryBtn, { opacity: submitting ? 0.6 : 1 }]}
                >
                  <Text style={styles.retryBtnText}>
                    {submitting ? COPY.cardDrawPlay.sending : COPY.cardDrawPlay.retryBtn}
                  </Text>
                </Pressable>
              )}
            </View>
          )}

          <View key={round.roundId} style={styles.inputBody}>
            {prediction?.role === 'featured' ? (
              <CardDrawPredictionPicker choices={predictionChoices} disabled={submitting} onSubmit={send} />
            ) : (
              renderInput(round, (answer) => send({ answer }), submitting)
            )}
          </View>

          {confirmPass ? (
            <View style={panel}>
              <Text style={[styles.passConfirmText, { color: colors.foreground }]}>{COPY.cardDrawPlay.passConfirm}</Text>
              <View style={styles.passBtns}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setConfirmPass(false)}
                  style={[styles.passBtnOutline, { borderColor: colors.border }]}
                >
                  <Text style={[styles.passBtnText, { color: colors.foreground }]}>{COPY.cardDrawPlay.passCancelBtn}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={submitting}
                  onPress={() => send({ pass: true })}
                  style={[styles.passBtnConfirm, { opacity: submitting ? 0.6 : 1 }]}
                >
                  <Text style={[styles.passBtnText, { color: '#0a0510' }]}>{COPY.cardDrawPlay.passConfirmBtn}</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <Pressable
              accessibilityRole="button"
              disabled={submitting}
              onPress={() => setConfirmPass(true)}
              style={[styles.passLink, { opacity: submitting ? 0.4 : 1 }]}
            >
              <Text style={[styles.passLinkText, { color: colors.mutedForeground }]}>{COPY.cardDrawPlay.passBtn}</Text>
            </Pressable>
          )}
        </>
      );
      break;

    case 'submitted':
    case 'locked':
      body = round && (
        <>
          {prompt}
          <View style={panel} accessibilityLiveRegion="polite">
            <Ionicons
              name={screen.stage === 'locked' ? 'lock-closed' : 'checkmark-circle'}
              size={40}
              color={screen.stage === 'locked' ? colors.accent : colors.secondary}
            />
            <Text style={[styles.panelTitle, { color: colors.foreground }]}>
              {screen.stage === 'locked'
                ? COPY.cardDrawPlay.lockedTitle
                : shown.kind === 'none' ? COPY.cardDrawPlay.passedTitle : COPY.cardDrawPlay.sentTitle}
            </Text>
            {yourAnswer}
            <Text style={[styles.panelBody, { color: colors.mutedForeground }]}>
              {screen.stage === 'locked' ? COPY.cardDrawPlay.lockedBody : COPY.cardDrawPlay.sentBody}
            </Text>
          </View>
        </>
      );
      break;

    case 'performing':
      body = round && (
        <>
          {prompt}
          <View style={panel} accessibilityLiveRegion="polite">
            <Ionicons name="eye" size={40} color={colors.secondary} />
            <Text style={[styles.panelTitle, { color: colors.foreground }]}>{COPY.cardDrawPlay.performWaitingTitle}</Text>
            <Text style={[styles.panelBody, { color: colors.mutedForeground }]}>{COPY.cardDrawPlay.performWaitingBody}</Text>
          </View>
        </>
      );
      break;

    case 'revealed':
      body = round && (
        <>
          {prompt}
          <View style={panel} accessibilityLiveRegion="polite">
            {screen.result && !performance && (
              <Text style={[styles.award, { color: screen.result.points > 0 ? colors.secondary : colors.mutedForeground }]}>
                {screen.result.points > 0
                  ? COPY.cardDrawPlay.awardPoints(screen.result.points)
                  : COPY.cardDrawPlay.awardNone}
              </Text>
            )}
            {/* A dare or story card: every phone shows who drew it and what the host gave them. */}
            {performance ? (
              <>
                <Text style={[styles.answerText, { color: colors.foreground }]} testID="card-draw-performed-by">
                  {performance.isPerformer || performance.performerName === null
                    ? COPY.cardDrawPlay.performedByYou
                    : COPY.cardDrawPlay.performedBy(performance.performerName)}
                </Text>
                {performance.points !== null && (
                  <View
                    style={[styles.performedAward, {
                      borderColor: cardDrawPerformanceScoreColor(performance.points),
                      backgroundColor: `${cardDrawPerformanceScoreColor(performance.points)}1f`,
                    }]}
                    testID="card-draw-performed-award"
                  >
                    <Text style={[styles.performedNumber, { color: cardDrawPerformanceScoreColor(performance.points) }]}>
                      {performance.points}
                    </Text>
                    <Text style={[styles.performedLabel, { color: colors.foreground }]}>
                      {COPY.cardDraw.performancePoints(performance.points)}
                      {' · '}
                      {performance.points === 0
                        ? COPY.cardDraw.performancePassLabel
                        : COPY.cardDraw.performanceScoreLabels[performance.points] ?? ''}
                    </Text>
                  </View>
                )}
              </>
            ) : yourAnswer}
            {screen.result && (
              <Text style={[styles.total, { color: colors.accent }]}>
                {COPY.cardDrawPlay.total(screen.result.totalScore)}
              </Text>
            )}
            <Text style={[styles.panelBody, { color: colors.mutedForeground }]}>{COPY.cardDrawPlay.revealedBody}</Text>
          </View>
        </>
      );
      break;
  }

  const offline = !connected && wasConnected.current && screen.stage !== 'completed';

  return (
    <View style={styles.root} testID={`card-draw-${screen.stage}`}>
      {offline && (
        <View style={styles.offline} accessibilityLiveRegion="polite">
          <Ionicons name="cloud-offline-outline" size={14} color="#ffe500" />
          <Text style={styles.offlineText}>{COPY.cardDrawPlay.reconnecting}</Text>
        </View>
      )}
      {body}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 20 },
  notice: { alignItems: 'center', justifyContent: 'center', gap: 12, paddingTop: 60 },
  noticeTitle: { fontSize: 26, fontWeight: '900', textAlign: 'center', fontFamily: 'Manrope_800ExtraBold' },
  noticeBody: { fontSize: 15, fontWeight: '500', textAlign: 'center', lineHeight: 21 },
  cardChip: {
    alignSelf: 'flex-start', borderRadius: 8, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 5,
    backgroundColor: 'rgba(255,229,0,.10)', borderColor: 'rgba(255,229,0,.3)',
  },
  cardChipText: { fontSize: 11, fontWeight: '700', letterSpacing: 1.5, textTransform: 'uppercase', color: '#ffe500' },
  questionText: { fontSize: 22, fontWeight: '800', lineHeight: 30, letterSpacing: -0.4, fontFamily: 'Manrope_800ExtraBold' },
  inputBody: { gap: 10 },
  panel: { borderRadius: 20, borderWidth: 1, padding: 22, gap: 14, alignItems: 'center' },
  panelTitle: { fontSize: 20, fontWeight: '800', textAlign: 'center', fontFamily: 'Manrope_800ExtraBold' },
  panelBody: { fontSize: 14, fontWeight: '500', textAlign: 'center', lineHeight: 20 },
  answerBlock: { alignItems: 'center', gap: 4 },
  answerLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 1.5, textTransform: 'uppercase' },
  answerText: { fontSize: 15, fontWeight: '600', textAlign: 'center' },
  predictionLabel: { marginTop: 8 },
  predictHint: { fontSize: 14, fontWeight: '600', lineHeight: 20, color: '#ffe500' },
  award: { fontSize: 30, fontWeight: '900', textAlign: 'center', fontFamily: 'Manrope_800ExtraBold' },
  total: { fontSize: 16, fontWeight: '700', textAlign: 'center' },
  performedAward: { alignSelf: 'stretch', borderRadius: 16, borderWidth: 2, paddingHorizontal: 16, paddingVertical: 20, alignItems: 'center', gap: 6 },
  performedNumber: { fontSize: 72, lineHeight: 76, fontWeight: '900', fontVariant: ['tabular-nums'] },
  performedLabel: { fontSize: 16, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase', textAlign: 'center' },
  retryBox: { borderRadius: 14, borderWidth: 1, padding: 16, gap: 10, backgroundColor: 'rgba(255,0,128,.10)' },
  retryTitle: { fontSize: 14, fontWeight: '800' },
  retryBody: { fontSize: 14, fontWeight: '500', lineHeight: 20 },
  retryBtn: { height: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: '#ffffff' },
  retryBtnText: { fontSize: 14, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase', color: '#0a0510' },
  passLink: { alignItems: 'center', paddingVertical: 12 },
  passLinkText: { fontSize: 13, fontWeight: '600' },
  passConfirmText: { fontSize: 14, fontWeight: '500', textAlign: 'center', lineHeight: 20 },
  passBtns: { flexDirection: 'row', gap: 12, alignSelf: 'stretch' },
  passBtnOutline: { flex: 1, height: 46, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  passBtnConfirm: { flex: 1, height: 46, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: '#ffe500' },
  passBtnText: { fontSize: 14, fontWeight: '700' },
  offline: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 10, borderWidth: 1,
    paddingVertical: 8, backgroundColor: 'rgba(255,229,0,.08)', borderColor: 'rgba(255,229,0,.25)',
  },
  offlineText: { fontSize: 12, fontWeight: '600', color: '#ffe500' },
});
