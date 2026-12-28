import React, { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { COPY } from '@workspace/copy';
import { getListGamesQueryKey, type CardDrawHostView, type Game } from '@workspace/api-client-react';
import {
  CARD_DRAW_PERFORMANCE_PASS,
  CARD_DRAW_PERFORMANCE_SCORES,
  cardDrawGridColumns,
  cardDrawHostErrorMessage,
  cardDrawHostPerformance,
  cardDrawHostPrediction,
  cardDrawHostScreen,
  cardDrawPerformanceScoreColor,
  describeCardDrawAnswer,
  type CardDrawPerformancePoints,
} from '@workspace/card-draw-sync';
import { formatCardNumber } from '@workspace/card-draw-setup';
import { Text } from '@/components/ThemedText';
import { useCardDrawHostSync } from '@/hooks/useCardDrawSync';
import { FittedImage, getSafeImageUrl } from '@/app/game/[id]';
import { CardDrawPredictionSummary } from '@/components/admin/CardDrawPredictionSummary';
import { CardDrawRejoinDialog } from '@/components/admin/CardDrawRejoinDialog';
import {
  awardCardDrawRound,
  drawNextCardDrawCard,
  finishCardDrawGame,
  lockCardDrawRound,
  openCardDrawCard,
  revealCardDrawRound,
  startCardDrawFinale,
} from '@/lib/cardDrawHostApi';

type Props = {
  game: Game;
  onBack: () => void;
  /** Called once the game is over, from this screen or any other. */
  onFinished: (gameId: number) => void;
};

/**
 * The host's shared screen for a live Card Draw game: the numbers to draw
 * from, the card in play with who has answered, then the results board.
 * Everything shown comes from the server's round, so reopening the app lands
 * on the same card and the same totals. It never shows what a player sent
 * before the reveal, and never the official answer.
 * A prediction card names its featured player, asks before locking without
 * their answer (keep waiting, or void the card), and once revealed shows
 * their answer, their prediction and how the others guessed.
 * A dare or story card is performed at the table: the host chooses who drew
 * it, taps a score from 1 to 5 (or Pass, for 0 points) and confirms the
 * player and the score before it is saved. Saving reveals the card, and the
 * award is shown above the board.
 * A deck may keep one card for a grand finale. It sits apart on the number
 * grid and says to save it for later if it is tapped early. Once every other
 * card has been played the scores are locked and the host starts the finale:
 * its question goes on every screen, everyone answers aloud, nothing is
 * scored, and the host reveals the final standings.
 * A player who lost their place gets a one-time rejoin code from here.
 * The web twin is artifacts/trivia-game/src/components/admin/CardDrawHostScreen.tsx.
 */
export function CardDrawHostScreen({ game, onBack, onFinished }: Props) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  // Side by side on a tablet held sideways; stacked when upright or on a phone.
  const wide = width > height && width >= 700;
  // The five score buttons sit side by side when there is room for them to stay large.
  const scoresAcross = width >= 640;
  const queryClient = useQueryClient();
  const finishedRef = useRef(false);
  const finished = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    queryClient.invalidateQueries({ queryKey: getListGamesQueryKey() });
    onFinished(game.id);
  };

  const { snapshot, connected, refresh, ingest } = useCardDrawHostSync(game.id, { onGameEnded: finished });
  const screen = cardDrawHostScreen(snapshot);
  const round = snapshot?.round ?? null;
  const roundId = round?.roundId ?? null;

  // One action at a time: a second tap does nothing until the first is answered.
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'lock' | 'void' | 'finish' | null>(null);
  // Set only while the card in play is a prediction card.
  const prediction = cardDrawHostPrediction(snapshot);
  const featuredName = prediction?.featuredName ?? COPY.cardDrawHost.featuredFallback;
  // Set only while the card in play is a dare or story card.
  const performance = cardDrawHostPerformance(snapshot);
  // The player the host has picked as the one who drew the card, before awarding it.
  const [performerId, setPerformerId] = useState<number | null>(null);
  // The score the host tapped for that player, waiting to be confirmed. Nothing is saved until then.
  const [pendingPoints, setPendingPoints] = useState<CardDrawPerformancePoints | null>(null);
  // The finale card was tapped before its time: say so, and show nothing of the card.
  const [finaleNotice, setFinaleNotice] = useState(false);
  // The list of players to make a rejoin code for.
  const [rejoinOpen, setRejoinOpen] = useState(false);
  // Only say "reconnecting" once there has been a connection to lose.
  const wasConnected = useRef(false);
  if (connected) wasConnected.current = true;

  // A question asked about one card does not carry over to the next.
  useEffect(() => {
    setConfirm(null);
    setPerformerId(null);
    setPendingPoints(null);
    setFinaleNotice(false);
  }, [roundId, screen.stage]);

  const failed = (err: unknown) => {
    setError(cardDrawHostErrorMessage(err) ?? COPY.cardDrawHost.actionFailed);
    // Whatever happened, show what the server now holds.
    void refresh();
  };

  const act = (action: () => Promise<CardDrawHostView>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setConfirm(null);
    action()
      .then((view) => { ingest(view); })
      .catch(failed)
      .finally(() => setBusy(false));
  };

  const finish = () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setConfirm(null);
    finishCardDrawGame(game.id, screen.unplayedCards > 0)
      .then(finished)
      .catch(failed)
      .finally(() => setBusy(false));
  };

  const lock = (voidCard = false) => {
    if (roundId === null) return;
    act(() => lockCardDrawRound(game.id, roundId, voidCard));
  };

  // What the question on screen asks, and what agreeing to it does.
  const asking = confirm === 'void'
    ? {
        title: COPY.cardDrawHost.voidWarnTitle(featuredName),
        body: COPY.cardDrawHost.voidWarnBody,
        cancel: COPY.cardDrawHost.lockCancelBtn,
        agree: COPY.cardDrawHost.voidConfirmBtn,
        run: () => lock(true),
      }
    : confirm === 'lock'
      ? {
          title: COPY.cardDrawHost.lockWarnTitle(screen.missingCount),
          body: COPY.cardDrawHost.lockWarnBody,
          cancel: COPY.cardDrawHost.lockCancelBtn,
          agree: COPY.cardDrawHost.lockConfirmBtn,
          run: () => lock(),
        }
      : confirm === 'finish'
        ? {
            title: COPY.cardDrawHost.finishTitle,
            body: screen.unplayedCards > 0
              ? COPY.cardDrawHost.finishEarlyBody(screen.unplayedCards)
              : COPY.cardDrawHost.finishBody,
            cancel: COPY.cardDrawHost.finishCancelBtn,
            agree: COPY.cardDrawHost.finishConfirmBtn,
            run: finish,
          }
        : null;

  const cardLabel = screen.cardNumber === null ? '' : formatCardNumber(screen.cardNumber);
  // Once the finale is on screen, its own button ends the game.
  const canFinish = screen.stage === 'draw' || screen.stage === 'revealed' || screen.stage === 'finale_ready';
  const finaleNumber = screen.finaleCardNumber;
  const finaleLabel = finaleNumber === null ? '' : formatCardNumber(finaleNumber);
  // The last regular card is on the board and a finale is waiting.
  const finaleIsNext = finaleNumber !== null && screen.unplayedCards === 0;
  const finaleQuestion = snapshot?.finale?.question ?? null;
  const finaleImageUrl = getSafeImageUrl(finaleQuestion?.imageUrl);
  const finaleListed = (finaleQuestion?.options as { choices?: string[] } | null | undefined)?.choices;
  const finaleLocked = screen.stage === 'finale_ready' || screen.stage === 'finale';
  const imageUrl = getSafeImageUrl(round?.question?.imageUrl);
  const options = round?.question?.options as { choices?: string[] } | null | undefined;
  const listed = options?.choices;

  const performerName = screen.players.find((player) => player.userId === performerId)?.userName ?? null;

  /** What an award is called: its score's own name, or a pass. */
  const awardName = (points: number) => (points === CARD_DRAW_PERFORMANCE_PASS
    ? COPY.cardDraw.performancePassLabel
    : COPY.cardDraw.performanceScoreLabels[points] ?? '');

  // Saves the score the host confirmed. One request at a time; the server
  // keeps the first award, so a repeat changes nothing.
  const saveAward = () => {
    if (busy || roundId === null || performerId === null || pendingPoints === null) return;
    setBusy(true);
    setError(null);
    awardCardDrawRound(game.id, roundId, performerId, pendingPoints)
      .then((view) => { ingest(view); })
      .catch((err: unknown) => {
        setPendingPoints(null);
        setError(cardDrawHostErrorMessage(err) ?? COPY.cardDrawHost.awardFailed);
        // Whatever happened, show what the server now holds.
        void refresh();
      })
      .finally(() => setBusy(false));
  };
  // The finale card has its own place on the grid, after the regular cards.
  const columns = cardDrawGridColumns(screen.cards.length + (finaleNumber === null ? 0 : 1));
  // The fewer numbers on a row, the larger each one is drawn; smaller again on a phone.
  const gridWidth = (wide && (snapshot?.standings.length ?? 0) > 0 ? width - 316 : width) - 72;
  const numberSize = Math.round(Math.max(24, Math.min(72, (gridWidth / columns - 12) * 0.42)));

  // ── The card in play: its number and prompt ──
  const prompt = round && (
    <View style={[s.panel, wide ? s.grow : null]}>
      <View style={s.cardChip}>
        <Text style={s.cardChipText}>{COPY.cardDrawPlay.cardLabel(cardLabel)}</Text>
      </View>
      {round.question && <Text style={s.question}>{round.question.questionText}</Text>}
      {prediction && screen.stage !== 'revealed' && (
        <Text style={s.predictionAbout} testID="card-draw-prediction-about">
          {COPY.cardDrawHost.predictionAbout(featuredName)}
        </Text>
      )}
      {performance && screen.stage !== 'revealed' && (
        <Text style={s.predictionAbout} testID="card-draw-perform-about">
          {COPY.cardDrawHost.performAbout[performance.kind]}
        </Text>
      )}
      {imageUrl && <FittedImage uri={imageUrl} style={{ borderRadius: 12 }} />}
      {screen.stage !== 'revealed' && listed && listed.length > 0 && (
        <View style={s.choices}>
          {listed.map((item) => (
            <View key={item} style={s.choice}>
              <Text style={s.choiceText}>{item}</Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );

  // ── Who has answered: names and a count, never what they sent ──
  const answers = (
    <View style={s.panel}>
      <Text style={s.count} accessibilityLiveRegion="polite" testID="card-draw-answered">
        {COPY.cardDrawHost.answered(screen.answeredCount, screen.playerCount)}
      </Text>
      {screen.players.length === 0 ? (
        <Text style={s.muted}>{COPY.cardDrawHost.noPlayers}</Text>
      ) : (
        screen.players.map((player) => (
          <View key={player.userId} style={s.playerRow}>
            <Ionicons
              name={player.answered ? 'checkmark' : 'hourglass-outline'}
              size={18}
              color={player.answered ? '#35d07f' : '#66728a'}
            />
            <View style={s.playerWho}>
              <Text style={s.playerName} numberOfLines={1}>{player.userName}</Text>
              {prediction?.featuredUserId === player.userId && (
                <Text style={s.featuredTagText}>{COPY.cardDrawHost.featuredTag}</Text>
              )}
            </View>
            <Text style={[s.playerTag, { color: player.answered ? '#35d07f' : '#66728a' }]}>
              {player.answered
                ? COPY.cardDrawHost.answeredTag
                : screen.stage === 'locked' ? COPY.cardDrawHost.noAnswerTag : COPY.cardDrawHost.waitingTag}
            </Text>
          </View>
        ))
      )}
    </View>
  );

  // ── Totals, as they stood after the last reveal ──
  const standings = snapshot && snapshot.standings.length > 0 && (
    <View style={[s.panel, wide ? { width: 300 } : null]}>
      <View style={s.headingRow}>
        {finaleLocked && <Ionicons name="lock-closed" size={13} color="#66728a" />}
        <Text style={s.heading} testID="card-draw-standings-title">
          {finaleLocked ? COPY.cardDrawHost.scoresLocked : COPY.cardDrawHost.standingsTitle}
        </Text>
      </View>
      {snapshot.standings.map((standing) => (
        <View key={standing.userId} style={s.standingRow}>
          <Text style={s.standingRank}>{standing.rank}</Text>
          <Text style={s.standingName} numberOfLines={1}>{standing.userName}</Text>
          <Text style={s.standingPoints}>{COPY.cardDrawHost.points(standing.totalPoints)}</Text>
        </View>
      ))}
    </View>
  );

  const primary = (label: string, onPress: () => void, disabled = false) => (
    <Pressable
      accessibilityRole="button"
      disabled={busy || disabled}
      onPress={onPress}
      style={[s.primaryBtn, { opacity: busy || disabled ? 0.5 : 1 }]}
    >
      <Text style={s.primaryBtnText}>{label}</Text>
    </Pressable>
  );

  // The room code and Finish: beside the title, or on a row of their own on a phone.
  const narrow = width < 600;
  const headerActions = (
    <>
      {!!game.accessCode && (
        <View style={s.codeChip}>
          <Text style={s.codeLabel}>{COPY.cardDrawHost.roomCode.toUpperCase()}</Text>
          <Text style={s.code} selectable>{game.accessCode}</Text>
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        onPress={() => setRejoinOpen(true)}
        testID="card-draw-rejoin-open"
        style={s.rejoinBtn}
      >
        <Ionicons name="help-buoy-outline" size={14} color="#9aa6bc" />
        <Text style={s.rejoinBtnText}>{COPY.cardDrawRejoin.helpBtn}</Text>
      </Pressable>
      {canFinish && (
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={() => setConfirm('finish')}
          style={[s.finishBtn, { opacity: busy ? 0.5 : 1 }]}
        >
          <Text style={s.finishBtnText}>{COPY.cardDrawHost.finishBtn}</Text>
        </Pressable>
      )}
    </>
  );

  let body: ReactNode = null;
  switch (screen.stage) {
    case 'loading':
      body = (
        <View style={s.loading}>
          <ActivityIndicator color="#ff0080" />
          <Text style={s.muted}>{COPY.common.loading}</Text>
        </View>
      );
      break;

    case 'draw':
      body = (
        <View style={[s.columns, wide ? s.row : null]}>
          <View style={[s.panel, wide ? s.grow : null]}>
            <View style={s.drawHead}>
              <View style={s.drawHeadText}>
                <Text style={s.title}>
                  {screen.unplayedCards === 0 ? COPY.cardDrawHost.allPlayedTitle : COPY.cardDrawHost.drawTitle}
                </Text>
                <Text style={s.muted}>
                  {screen.unplayedCards === 0 ? COPY.cardDrawHost.allPlayedBody : COPY.cardDrawHost.drawBody}
                </Text>
              </View>
              <View style={s.cardsLeft}>
                <Text style={s.cardsLeftText} testID="card-draw-cards-left">
                  {COPY.cardDrawHost.cardsLeft(screen.unplayedCards, screen.cards.length)}
                </Text>
              </View>
            </View>
            <View style={s.grid} testID="card-draw-grid">
              {screen.cards.map((card) => {
                const label = formatCardNumber(card.cardNumber);
                return (
                  <View key={card.cardNumber} style={{ width: `${100 / columns}%`, padding: 6 }}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={card.played ? COPY.cardDrawHost.playedCardLabel(label) : COPY.cardDrawHost.openCardLabel(label)}
                      accessibilityState={{ disabled: card.played || busy }}
                      disabled={card.played || busy}
                      onPress={() => act(() => openCardDrawCard(game.id, card.cardNumber))}
                      style={[s.tile, card.played ? s.tilePlayed : s.tileOpen, !card.played && busy ? { opacity: 0.6 } : null]}
                    >
                      <Text style={[s.tileNumber, { fontSize: numberSize }, card.played ? s.tileNumberPlayed : null]}>{label}</Text>
                      {card.played && <Text style={s.tileTag}>{COPY.cardDrawHost.playedTag}</Text>}
                    </Pressable>
                  </View>
                );
              })}
              {finaleNumber !== null && (
                <View style={{ width: `${100 / columns}%`, padding: 6 }}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={COPY.cardDrawHost.finaleCardLabel(finaleLabel)}
                    disabled={busy}
                    onPress={() => setFinaleNotice(true)}
                    testID="card-draw-finale-tile"
                    style={[s.tile, s.tileFinale, busy ? { opacity: 0.6 } : null]}
                  >
                    <Text style={[s.tileNumber, { fontSize: numberSize, color: '#ffe500' }]}>{finaleLabel}</Text>
                    <View style={s.tileFinaleTagRow}>
                      <Ionicons name="lock-closed" size={10} color="#ffe500" />
                      <Text style={[s.tileTag, { marginTop: 0, color: '#ffe500' }]}>{COPY.cardDrawHost.finaleTag}</Text>
                    </View>
                  </Pressable>
                </View>
              )}
            </View>
            {finaleNotice && (
              <View style={s.finaleEarly} accessibilityLiveRegion="polite" testID="card-draw-finale-early">
                <Ionicons name="sparkles" size={24} color="#ffe500" />
                <Text style={s.finaleEarlyText}>{COPY.cardDraw.finaleTooEarly}</Text>
              </View>
            )}
          </View>
          {standings}
        </View>
      );
      break;

    case 'finale_ready':
      body = (
        <View style={[s.columns, wide ? s.row : null]}>
          <LinearGradient
            colors={['rgba(255,0,128,.24)', '#0f1724', 'rgba(255,229,0,.18)']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[s.finalePanel, wide ? s.grow : null]}
          >
            <Ionicons name="sparkles" size={56} color="#ffe500" />
            <Text style={s.finaleReadyTitle}>{COPY.cardDrawHost.finaleReadyTitle}</Text>
            <Text style={s.finaleReadyBody}>{COPY.cardDrawHost.finaleReadyBody}</Text>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => act(() => startCardDrawFinale(game.id))}
              testID="card-draw-finale-start"
              style={[s.finaleBtnWrap, { opacity: busy ? 0.5 : 1 }]}
            >
              <LinearGradient colors={['#ff0080', '#ff7a00']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.finaleBtn}>
                <Ionicons name="sparkles" size={24} color="#ffffff" />
                <Text style={s.finaleBtnText}>
                  {busy ? COPY.cardDrawHost.finaleStarting : COPY.cardDrawHost.finaleStartBtn}
                </Text>
              </LinearGradient>
            </Pressable>
          </LinearGradient>
          {standings}
        </View>
      );
      break;

    case 'finale':
      body = (
        <View style={[s.columns, wide ? s.row : null]}>
          <LinearGradient
            colors={['rgba(255,0,128,.28)', '#0f1724', 'rgba(255,229,0,.22)']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[s.finalePanel, wide ? s.grow : null]}
            testID="card-draw-finale"
          >
            <View style={s.finaleSparkRow}>
              <Ionicons name="sparkles" size={26} color="#ffe500" />
              <Ionicons name="sparkles" size={40} color="#ff5aa8" />
              <Ionicons name="sparkles" size={26} color="#ffe500" />
            </View>
            <Text style={s.finaleTitle}>{COPY.cardDraw.finaleTitle}</Text>
            <View style={s.finaleTagline}>
              <Text style={s.finaleTaglineText} testID="card-draw-finale-tagline">{COPY.cardDraw.finaleTagline}</Text>
            </View>
            {finaleQuestion && (
              <Text style={s.finaleQuestion} testID="card-draw-finale-question">{finaleQuestion.questionText}</Text>
            )}
            {finaleImageUrl && <FittedImage uri={finaleImageUrl} style={{ borderRadius: 12 }} />}
            {finaleListed && finaleListed.length > 0 && (
              <View style={[s.choices, { alignSelf: 'stretch' }]}>
                {finaleListed.map((item) => (
                  <View key={item} style={s.choice}>
                    <Text style={s.choiceText}>{item}</Text>
                  </View>
                ))}
              </View>
            )}
            <Text style={s.finaleReadyBody}>{COPY.cardDrawHost.finaleHostNote}</Text>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={finish}
              testID="card-draw-finale-reveal"
              style={[s.finaleBtnWrap, { opacity: busy ? 0.5 : 1 }]}
            >
              <LinearGradient colors={['#ff0080', '#ff7a00']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.finaleBtn}>
                <Ionicons name="trophy" size={24} color="#ffffff" />
                <Text style={s.finaleBtnText}>
                  {busy ? COPY.cardDrawHost.finaleRevealing : COPY.cardDrawHost.finaleRevealBtn}
                </Text>
              </LinearGradient>
            </Pressable>
          </LinearGradient>
          {standings}
        </View>
      );
      break;

    case 'open':
    case 'locked':
      body = (
        <View style={[s.columns, wide ? s.row : null]}>
          {prompt}
          <View style={[s.side, wide ? { width: 340 } : null]}>
            {screen.stage === 'locked' && (
              <View style={s.panel} accessibilityLiveRegion="polite">
                <View style={s.lockedHead}>
                  <Ionicons name="lock-closed" size={18} color="#ffe500" />
                  <Text style={s.lockedTitle}>{COPY.cardDrawHost.lockedTitle}</Text>
                </View>
                <Text style={s.muted}>{COPY.cardDrawHost.lockedBody}</Text>
              </View>
            )}
            {answers}
            {screen.stage === 'open'
              ? primary(COPY.cardDrawHost.lockBtn, () => (
                  // A prediction card cannot be scored without its featured player's answer.
                  prediction?.lockNeedsVoid ? setConfirm('void')
                    : screen.missingCount > 0 ? setConfirm('lock')
                      : lock()
                ))
              : primary(COPY.cardDrawHost.revealBtn, () => { if (roundId !== null) act(() => revealCardDrawRound(game.id, roundId)); })}
          </View>
        </View>
      );
      break;

    case 'performing':
      body = (
        <View style={s.columns}>
          <View style={[s.columns, wide ? s.row : null]}>
            {prompt}
            <View style={[s.panel, wide ? { flex: 1.4 } : null]} testID="card-draw-performer-picker">
              <Text style={s.pickTitle}>{COPY.cardDrawHost.performPickTitle}</Text>
              <Text style={s.muted}>{COPY.cardDrawHost.performPickHint}</Text>
              {screen.players.length === 0 ? (
                <Text style={s.muted}>{COPY.cardDrawHost.noPlayers}</Text>
              ) : (
                // Two across on a wide screen, so the score buttons below stay in view.
                <View style={wide ? s.pickGrid : s.pickList}>
                  {screen.players.map((player) => {
                    const picked = performerId === player.userId;
                    return (
                      <Pressable
                        key={player.userId}
                        accessibilityRole="button"
                        accessibilityLabel={COPY.cardDrawHost.performPickLabel(player.userName)}
                        accessibilityState={{ selected: picked, disabled: busy }}
                        disabled={busy}
                        onPress={() => setPerformerId(player.userId)}
                        style={[
                          s.pickRow, wide ? s.pickRowHalf : null, picked ? s.pickRowOn : null,
                          busy ? { opacity: 0.6 } : null,
                        ]}
                      >
                        <Ionicons
                          name={picked ? 'checkmark-circle' : 'ellipse-outline'}
                          size={22}
                          color={picked ? '#ffe500' : '#33415c'}
                        />
                        <Text style={[s.playerName, s.playerWho]} numberOfLines={1}>{player.userName}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </View>
          </View>
          {/* The full width of the screen, so each score button is large enough to tap from arm's length. */}
          <View style={s.panel} testID="card-draw-score-panel">
            <Text style={s.pickTitle} testID="card-draw-score-title">
              {performerName === null ? COPY.cardDrawHost.scoreNeedsPlayer : COPY.cardDrawHost.scoreTitle(performerName)}
            </Text>
            {/* Side by side on a tablet; one under another on a narrow screen, where five across would be too small. */}
            <View style={scoresAcross ? s.scoreRow : s.scoreStack}>
              {CARD_DRAW_PERFORMANCE_SCORES.map((points) => {
                const color = cardDrawPerformanceScoreColor(points);
                const label = COPY.cardDraw.performanceScoreLabels[points];
                const off = busy || performerId === null;
                return (
                  <Pressable
                    key={points}
                    accessibilityRole="button"
                    accessibilityLabel={COPY.cardDrawHost.scoreBtnLabel(points, label)}
                    disabled={off}
                    onPress={() => setPendingPoints(points)}
                    testID={`card-draw-score-${points}`}
                    style={[
                      scoresAcross ? s.scoreBtn : s.scoreBtnWide,
                      { borderColor: color, backgroundColor: `${color}1f`, opacity: off ? 0.4 : 1 },
                    ]}
                  >
                    {points === 5
                      ? <Ionicons name="trophy" size={18} color={color} />
                      : scoresAcross ? <View style={s.scoreIconGap} /> : null}
                    <Text style={[s.scoreNumber, scoresAcross ? null : s.scoreNumberWide, { color }]}>{points}</Text>
                    <Text style={[s.scoreLabel, scoresAcross ? null : s.scoreLabelWide]}>{label}</Text>
                  </Pressable>
                );
              })}
            </View>
            <Pressable
              accessibilityRole="button"
              disabled={busy || performerId === null}
              onPress={() => setPendingPoints(CARD_DRAW_PERFORMANCE_PASS)}
              testID="card-draw-score-pass"
              style={[s.passBtn, { opacity: busy || performerId === null ? 0.4 : 1 }]}
            >
              <Text style={s.passBtnText}>{COPY.cardDrawHost.passBtn}</Text>
              <Text style={s.passBtnNote}>{COPY.cardDrawHost.passBtnNote}</Text>
            </Pressable>
          </View>
        </View>
      );
      break;

    case 'revealed':
      body = (
        <View style={[s.columns, wide ? s.row : null]}>
          {prompt}
          <View style={[s.side, wide ? { flex: 1.4 } : null]}>
            {prediction && <CardDrawPredictionSummary prediction={prediction} />}
            {/* A dare or story card: who drew it and what the host gave, large enough to read across the room. */}
            {performance && performance.points !== null && (
              <View
                style={[s.awardBanner, {
                  borderColor: cardDrawPerformanceScoreColor(performance.points),
                  backgroundColor: `${cardDrawPerformanceScoreColor(performance.points)}1a`,
                }]}
                accessibilityLiveRegion="polite"
                testID="card-draw-award-banner"
              >
                <Text style={s.awardBannerName}>
                  {COPY.cardDrawHost.awardedTitle(performance.performerName ?? COPY.cardDrawHost.performedTag)}
                </Text>
                <Text style={[s.awardBannerNumber, { color: cardDrawPerformanceScoreColor(performance.points) }]}>
                  {performance.points}
                </Text>
                <Text style={s.awardBannerLabel}>
                  {COPY.cardDraw.performancePoints(performance.points)} · {awardName(performance.points)}
                </Text>
              </View>
            )}
            <View style={s.panel} testID="card-draw-board">
              <Text style={s.heading}>{COPY.cardDrawHost.boardTitle}</Text>
              <View style={s.boardHead}>
                <Text style={[s.boardHeadText, s.colRank]}>{COPY.cardDrawHost.colRank}</Text>
                <Text style={[s.boardHeadText, s.colPlayer]}>{COPY.cardDrawHost.colPlayer}</Text>
                <Text style={[s.boardHeadText, s.colAnswer]}>{COPY.cardDrawHost.colAnswer}</Text>
                <Text style={[s.boardHeadText, s.colCard]}>{COPY.cardDrawHost.colCard}</Text>
                <Text style={[s.boardHeadText, s.colTotal]}>{COPY.cardDrawHost.colTotal}</Text>
              </View>
              {(screen.board ?? []).map((row) => {
                const shown = describeCardDrawAnswer(row.answer);
                // On a dare or story card nobody sent anything: the line says who drew it.
                const performed = performance
                  ? (performance.performerUserId === row.userId
                      ? COPY.cardDrawHost.performedTag
                      : COPY.cardDrawHost.notPerformedMark)
                  : null;
                // The featured player's line shows both of their choices.
                const both = prediction?.outcome?.kind === 'scored'
                  && prediction.featuredUserId === row.userId
                  && prediction.outcome.featuredPrediction !== null
                  ? COPY.cardDrawHost.predictionFeaturedAnswer(
                      prediction.outcome.featuredAnswer,
                      prediction.outcome.featuredPrediction,
                    )
                  : null;
                return (
                  <View key={row.userId} style={s.boardRow}>
                    <Text style={[s.boardRank, s.colRank]}>{row.rank}</Text>
                    <Text style={[s.boardName, s.colPlayer]}>{row.userName}</Text>
                    <Text style={[s.boardAnswer, s.colAnswer, performed === null && shown.kind === 'none' ? { color: '#66728a' } : null]}>
                      {performed ?? both ?? (shown.kind === 'text' ? shown.text : COPY.cardDrawHost.noAnswer)}
                    </Text>
                    <Text style={[s.boardPoints, s.colCard, { color: row.points > 0 ? '#35d07f' : '#66728a' }]}>
                      {COPY.cardDrawHost.pointChange(row.points)}
                    </Text>
                    <Text style={[s.boardTotal, s.colTotal]}>{row.totalPoints}</Text>
                  </View>
                );
              })}
              {!prediction && !performance && <Text style={s.note}>{COPY.cardDrawHost.keyNote}</Text>}
            </View>
            {primary(
              finaleIsNext ? COPY.cardDrawHost.finaleContinueBtn : COPY.cardDrawHost.drawNextBtn,
              () => { if (roundId !== null) act(() => drawNextCardDrawCard(game.id, roundId)); },
              roundId === null,
            )}
          </View>
        </View>
      );
      break;
  }

  return (
    <View style={[s.screen, { paddingTop: insets.top }]} testID={`card-draw-host-${screen.stage}`}>
      {/* ── Header: back · LIVE badge · title · room code · finish ── */}
      <View style={s.header}>
        <Pressable onPress={onBack} hitSlop={12} accessibilityRole="button" accessibilityLabel={COPY.common.back}>
          <Ionicons name="chevron-back" size={22} color="#eef2f8" />
        </Pressable>
        <View style={s.livePill}>
          <View style={s.liveDot} />
          <Text style={s.liveText}>{COPY.admin.livePill}</Text>
        </View>
        <Text style={s.topic} numberOfLines={1}>{game.topic}</Text>
        {!narrow && headerActions}
      </View>
      {narrow && <View style={s.headerRow}>{headerActions}</View>}

      <ScrollView contentContainerStyle={[s.content, { paddingBottom: insets.bottom + 24 }]}>
        {!connected && wasConnected.current && (
          <View style={s.offline} accessibilityLiveRegion="polite">
            <Ionicons name="cloud-offline-outline" size={16} color="#ffe500" />
            <Text style={s.offlineText}>{COPY.cardDrawHost.reconnecting}</Text>
          </View>
        )}

        {error && (
          <View style={s.error} accessibilityRole="alert">
            <Text style={s.errorText}>{error}</Text>
            <Pressable onPress={() => setError(null)} hitSlop={10} accessibilityRole="button" accessibilityLabel={COPY.common.close}>
              <Ionicons name="close" size={18} color="#ffb3b3" />
            </Pressable>
          </View>
        )}

        {body}
      </ScrollView>

      {/* The award the host is about to save: who and how much, shown before anything is saved. */}
      {pendingPoints !== null && performerName !== null && (
        <View style={s.overlay}>
          <View style={[s.dialog, s.awardDialog]} accessibilityViewIsModal accessibilityRole="alert" testID="card-draw-award-confirm">
            <Text style={s.awardDialogTitle}>{COPY.cardDrawHost.confirmTitle}</Text>
            <Text style={s.awardDialogPlayer} testID="card-draw-award-confirm-player">{performerName}</Text>
            <View
              style={[s.awardDialogScore, {
                borderColor: cardDrawPerformanceScoreColor(pendingPoints),
                backgroundColor: `${cardDrawPerformanceScoreColor(pendingPoints)}1f`,
              }]}
              testID="card-draw-award-confirm-score"
            >
              <Text style={[s.awardBannerNumber, { color: cardDrawPerformanceScoreColor(pendingPoints) }]}>
                {pendingPoints}
              </Text>
              <Text style={s.awardBannerLabel}>
                {COPY.cardDraw.performancePoints(pendingPoints)} · {awardName(pendingPoints)}
              </Text>
            </View>
            <View style={s.dialogBtns}>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => setPendingPoints(null)}
                testID="card-draw-award-change"
                style={[s.dialogCancel, { opacity: busy ? 0.5 : 1 }]}
              >
                <Text style={s.dialogCancelText}>{COPY.cardDrawHost.confirmChangeBtn}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={saveAward}
                testID="card-draw-award-save"
                style={[s.dialogConfirm, { opacity: busy ? 0.5 : 1 }]}
              >
                <Text style={s.dialogConfirmText}>
                  {busy ? COPY.cardDrawHost.confirmSaving : COPY.cardDrawHost.confirmSaveBtn}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      )}

      {rejoinOpen && (
        <CardDrawRejoinDialog
          gameId={game.id}
          players={(snapshot?.standings ?? []).map((standing) => ({ userId: standing.userId, name: standing.userName }))}
          onClose={() => setRejoinOpen(false)}
        />
      )}

      {asking && (
        <View style={s.overlay}>
          <View style={s.dialog} accessibilityViewIsModal accessibilityRole="alert">
            <Text style={s.dialogTitle}>{asking.title}</Text>
            <Text style={s.dialogBody}>{asking.body}</Text>
            <View style={s.dialogBtns}>
              <Pressable accessibilityRole="button" onPress={() => setConfirm(null)} style={s.dialogCancel}>
                <Text style={s.dialogCancelText}>{asking.cancel}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={asking.run}
                style={[s.dialogConfirm, { opacity: busy ? 0.5 : 1 }]}
              >
                <Text style={s.dialogConfirmText}>{asking.agree}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#060d17' },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 12,
    borderBottomWidth: 1, borderBottomColor: '#16223a',
  },
  livePill: {
    flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, borderWidth: 1,
    paddingHorizontal: 10, paddingVertical: 4, backgroundColor: 'rgba(255,0,128,.15)', borderColor: 'rgba(255,0,128,.4)',
  },
  headerRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10,
    paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#16223a',
  },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#ff0080' },
  liveText: { fontSize: 9, fontWeight: '800', letterSpacing: 1.5, color: '#ff5aa8' },
  topic: { flex: 1, minWidth: 0, fontSize: 17, fontWeight: '800', color: '#eef2f8' },
  codeChip: {
    flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 6, borderWidth: 1,
    paddingHorizontal: 10, paddingVertical: 4, backgroundColor: '#0a1019', borderColor: '#1b2740',
  },
  codeLabel: { fontSize: 10, fontWeight: '700', letterSpacing: 1, color: '#66728a' },
  code: { fontSize: 14, fontWeight: '700', letterSpacing: 2, color: '#eef2f8' },
  finishBtn: {
    borderRadius: 8, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 8,
    backgroundColor: 'rgba(255,107,107,.1)', borderColor: 'rgba(255,107,107,.3)',
  },
  finishBtnText: { fontSize: 12, fontWeight: '700', color: '#ff6b6b' },
  rejoinBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 8, borderWidth: 1,
    paddingHorizontal: 12, paddingVertical: 8, borderColor: '#1b2740',
  },
  rejoinBtnText: { fontSize: 12, fontWeight: '700', color: '#9aa6bc' },
  content: { padding: 16, gap: 16 },
  columns: { gap: 16 },
  row: { flexDirection: 'row', alignItems: 'flex-start' },
  grow: { flex: 1 },
  side: { gap: 16 },
  panel: { borderRadius: 16, borderWidth: 1, padding: 20, gap: 12, backgroundColor: '#0f1724', borderColor: '#1b2740' },
  title: { fontSize: 28, fontWeight: '800', color: '#eef2f8', fontFamily: 'Manrope_800ExtraBold' },
  heading: { fontSize: 12, fontWeight: '700', letterSpacing: 2.4, textTransform: 'uppercase', color: '#66728a' },
  headingRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  muted: { fontSize: 15, lineHeight: 21, color: '#9aa6bc' },
  note: { fontSize: 12, color: '#66728a' },
  loading: { alignItems: 'center', gap: 10, paddingVertical: 96 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -6, marginBottom: -6 },
  tile: { aspectRatio: 1, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  tileOpen: { borderWidth: 2, borderColor: 'rgba(255,0,128,.6)', backgroundColor: 'rgba(255,0,128,.1)' },
  tilePlayed: { borderWidth: 1, borderColor: '#1b2740', backgroundColor: '#0a1019' },
  tileNumber: { fontWeight: '900', color: '#ffffff', fontVariant: ['tabular-nums'], fontFamily: 'Manrope_800ExtraBold' },
  tileNumberPlayed: { color: '#3b475c', textDecorationLine: 'line-through' },
  tileFinale: { borderWidth: 2, borderStyle: 'dashed', borderColor: 'rgba(255,229,0,.6)', backgroundColor: 'rgba(255,229,0,.1)' },
  tileFinaleTagRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  drawHead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },
  drawHeadText: { flexShrink: 1, minWidth: 0, gap: 4 },
  cardsLeft: {
    borderRadius: 999, borderWidth: 1, borderColor: 'rgba(255,0,128,.5)', backgroundColor: 'rgba(255,0,128,.1)',
    paddingHorizontal: 16, paddingVertical: 8,
  },
  cardsLeftText: { fontSize: 18, fontWeight: '800', color: '#eef2f8', fontFamily: 'Manrope_800ExtraBold', fontVariant: ['tabular-nums'] },
  finaleEarly: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, borderRadius: 16, borderWidth: 2,
    paddingHorizontal: 20, paddingVertical: 16, backgroundColor: 'rgba(255,229,0,.1)', borderColor: 'rgba(255,229,0,.5)',
  },
  finaleEarlyText: { flexShrink: 1, fontSize: 22, lineHeight: 28, fontWeight: '800', textAlign: 'center', color: '#ffe500' },
  finalePanel: {
    borderRadius: 24, borderWidth: 2, padding: 28, gap: 18, alignItems: 'center',
    borderColor: 'rgba(255,229,0,.6)', overflow: 'hidden',
  },
  finaleSparkRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  finaleTitle: {
    fontSize: 44, lineHeight: 52, fontWeight: '900', letterSpacing: 2, textTransform: 'uppercase', textAlign: 'center',
    color: '#ffe500', fontFamily: 'Manrope_800ExtraBold',
  },
  finaleTagline: {
    borderRadius: 999, borderWidth: 1, paddingHorizontal: 20, paddingVertical: 8,
    backgroundColor: 'rgba(255,229,0,.15)', borderColor: 'rgba(255,229,0,.5)',
  },
  finaleTaglineText: { fontSize: 16, fontWeight: '800', letterSpacing: 1.6, textTransform: 'uppercase', textAlign: 'center', color: '#ffe500' },
  finaleQuestion: {
    fontSize: 34, lineHeight: 42, fontWeight: '800', textAlign: 'center', color: '#eef2f8', fontFamily: 'Manrope_800ExtraBold',
  },
  finaleReadyTitle: {
    fontSize: 36, lineHeight: 44, fontWeight: '900', textAlign: 'center', color: '#eef2f8', fontFamily: 'Manrope_800ExtraBold',
  },
  finaleReadyBody: { fontSize: 18, lineHeight: 26, textAlign: 'center', color: '#c9d3e6' },
  finaleBtnWrap: { alignSelf: 'center', width: '100%', maxWidth: 576, borderRadius: 16, overflow: 'hidden' },
  finaleBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 28, paddingVertical: 22 },
  finaleBtnText: { fontSize: 22, fontWeight: '900', letterSpacing: 1.4, textTransform: 'uppercase', color: '#ffffff' },
  tileTag: { marginTop: 2, fontSize: 10, fontWeight: '700', letterSpacing: 1.8, textTransform: 'uppercase', color: '#3b475c' },
  cardChip: {
    alignSelf: 'flex-start', borderRadius: 12, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 8,
    backgroundColor: 'rgba(255,229,0,.10)', borderColor: 'rgba(255,229,0,.3)',
  },
  cardChipText: { fontSize: 24, fontWeight: '900', letterSpacing: 1.5, color: '#ffe500', fontVariant: ['tabular-nums'] },
  question: { fontSize: 30, lineHeight: 38, fontWeight: '800', color: '#eef2f8', fontFamily: 'Manrope_800ExtraBold' },
  choices: { gap: 8 },
  choice: { borderRadius: 12, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 12, backgroundColor: '#0a1019', borderColor: '#1b2740' },
  choiceText: { fontSize: 18, fontWeight: '600', color: '#eef2f8' },
  count: { fontSize: 30, fontWeight: '900', color: '#eef2f8', fontVariant: ['tabular-nums'] },
  playerRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 12, borderWidth: 1,
    paddingHorizontal: 16, paddingVertical: 10, backgroundColor: '#0a1019', borderColor: '#1b2740',
  },
  playerName: { fontSize: 18, fontWeight: '600', color: '#eef2f8' },
  playerTag: { fontSize: 12, fontWeight: '700', letterSpacing: 1, textTransform: 'uppercase' },
  predictionAbout: { fontSize: 18, lineHeight: 25, fontWeight: '600', color: '#ffe500' },
  playerWho: { flex: 1, minWidth: 0 },
  featuredTagText: { fontSize: 10, fontWeight: '700', letterSpacing: 1, textTransform: 'uppercase', color: '#ffe500' },
  lockedHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  lockedTitle: { fontSize: 20, fontWeight: '800', color: '#ffe500' },
  standingRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  standingRank: { width: 28, textAlign: 'center', fontSize: 14, fontWeight: '700', color: '#9aa6bc', fontVariant: ['tabular-nums'] },
  standingName: { flex: 1, minWidth: 0, fontSize: 16, fontWeight: '600', color: '#eef2f8' },
  standingPoints: { fontSize: 16, fontWeight: '700', color: '#ffe500', fontVariant: ['tabular-nums'] },
  primaryBtn: { borderRadius: 16, paddingHorizontal: 24, paddingVertical: 16, alignItems: 'center', backgroundColor: '#ff0080' },
  primaryBtnText: { fontSize: 18, fontWeight: '800', letterSpacing: 1.2, textTransform: 'uppercase', color: '#ffffff' },
  pickTitle: { fontSize: 24, fontWeight: '900', color: '#eef2f8' },
  pickRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 12, borderWidth: 2,
    paddingHorizontal: 16, paddingVertical: 12, backgroundColor: '#0a1019', borderColor: '#1b2740',
  },
  pickRowOn: { borderColor: '#ffe500', backgroundColor: 'rgba(255,229,0,.1)' },
  pickList: { gap: 12 },
  pickGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  pickRowHalf: { flexBasis: '45%', flexGrow: 1, maxWidth: '49%' },
  scoreRow: { flexDirection: 'row', gap: 12 },
  scoreStack: { gap: 8 },
  scoreBtnWide: {
    minHeight: 72, borderRadius: 16, borderWidth: 2, paddingHorizontal: 20, paddingVertical: 10,
    flexDirection: 'row', alignItems: 'center', gap: 16,
  },
  scoreNumberWide: { fontSize: 44, lineHeight: 48 },
  scoreLabelWide: { fontSize: 14, lineHeight: 18, textAlign: 'left', flexShrink: 1 },
  scoreBtn: {
    flex: 1, minHeight: 148, borderRadius: 16, borderWidth: 2, paddingHorizontal: 2, paddingVertical: 14,
    alignItems: 'center', justifyContent: 'center', gap: 6,
  },
  scoreIconGap: { height: 18 },
  scoreNumber: { fontSize: 56, lineHeight: 60, fontWeight: '900', fontVariant: ['tabular-nums'] },
  scoreLabel: {
    fontSize: 13, lineHeight: 16, fontWeight: '800', letterSpacing: 0.4, textTransform: 'uppercase',
    textAlign: 'center', color: '#eef2f8',
  },
  passBtn: {
    flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center', gap: 8, borderRadius: 16, borderWidth: 2,
    borderStyle: 'dashed', paddingHorizontal: 16, paddingVertical: 12, backgroundColor: '#0a1019', borderColor: '#33415c',
  },
  passBtnText: { fontSize: 18, fontWeight: '800', letterSpacing: 1.2, textTransform: 'uppercase', color: '#eef2f8' },
  passBtnNote: { fontSize: 14, fontWeight: '600', color: '#9aa6bc' },
  awardBanner: { borderRadius: 16, borderWidth: 2, padding: 24, alignItems: 'center', gap: 6 },
  awardBannerName: { fontSize: 24, fontWeight: '800', textAlign: 'center', color: '#eef2f8' },
  awardBannerNumber: { fontSize: 72, lineHeight: 76, fontWeight: '900', fontVariant: ['tabular-nums'] },
  awardBannerLabel: {
    fontSize: 16, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase', textAlign: 'center', color: '#eef2f8',
  },
  awardDialog: { alignItems: 'stretch', gap: 16 },
  awardDialogTitle: {
    fontSize: 13, fontWeight: '700', letterSpacing: 2, textTransform: 'uppercase', textAlign: 'center', color: '#9aa6bc',
  },
  awardDialogPlayer: { fontSize: 30, fontWeight: '900', textAlign: 'center', color: '#eef2f8' },
  awardDialogScore: { borderRadius: 16, borderWidth: 2, paddingHorizontal: 16, paddingVertical: 20, alignItems: 'center', gap: 6 },
  boardHead: { flexDirection: 'row', gap: 10, paddingBottom: 6 },
  boardHeadText: { fontSize: 11, fontWeight: '700', letterSpacing: 0.8, textTransform: 'uppercase', color: '#66728a' },
  boardRow: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', paddingVertical: 12, borderTopWidth: 1, borderTopColor: '#1b2740' },
  colRank: { width: 40 },
  colPlayer: { flex: 1.1, minWidth: 0 },
  colAnswer: { flex: 1.6, minWidth: 0 },
  colCard: { width: 64, textAlign: 'right' },
  colTotal: { width: 48, textAlign: 'right' },
  boardRank: { fontSize: 20, fontWeight: '900', color: '#9aa6bc', fontVariant: ['tabular-nums'] },
  boardName: { fontSize: 18, fontWeight: '700', color: '#eef2f8' },
  boardAnswer: { fontSize: 16, color: '#eef2f8' },
  boardPoints: { fontSize: 20, fontWeight: '900', fontVariant: ['tabular-nums'] },
  boardTotal: { fontSize: 20, fontWeight: '900', color: '#ffe500', fontVariant: ['tabular-nums'] },
  offline: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 12, borderWidth: 1,
    paddingVertical: 8, backgroundColor: 'rgba(255,229,0,.1)', borderColor: 'rgba(255,229,0,.25)',
  },
  offlineText: { fontSize: 14, fontWeight: '600', color: '#ffe500' },
  error: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 12, borderRadius: 12, borderWidth: 1,
    paddingHorizontal: 16, paddingVertical: 12, backgroundColor: 'rgba(255,107,107,.1)', borderColor: 'rgba(255,107,107,.4)',
  },
  errorText: { flex: 1, fontSize: 14, fontWeight: '600', color: '#ffb3b3' },
  overlay: {
    ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', padding: 16,
    backgroundColor: 'rgba(6,13,23,.9)',
  },
  dialog: { width: '100%', maxWidth: 448, borderRadius: 16, borderWidth: 1, padding: 24, gap: 16, backgroundColor: '#0f1724', borderColor: '#1b2740' },
  dialogTitle: { fontSize: 20, fontWeight: '800', color: '#eef2f8' },
  dialogBody: { fontSize: 16, lineHeight: 24, color: '#9aa6bc' },
  dialogBtns: { flexDirection: 'row', gap: 12 },
  dialogCancel: { flex: 1, borderRadius: 12, borderWidth: 1, paddingVertical: 12, alignItems: 'center', borderColor: '#1b2740' },
  dialogCancelText: { fontSize: 16, fontWeight: '600', color: '#9aa6bc' },
  dialogConfirm: { flex: 1, borderRadius: 12, paddingVertical: 12, alignItems: 'center', backgroundColor: '#ff0080' },
  dialogConfirmText: { fontSize: 16, fontWeight: '700', color: '#ffffff' },
});
