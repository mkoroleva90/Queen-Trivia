import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Image,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { Text } from '@/components/ThemedText';
import { TextInput } from '@/components/ThemedTextInput';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import {
  getGetGameQueryKey,
  getListGameParticipantsQueryKey,
  getListGameQuestionsQueryKey,
  getListUserAnswersQueryKey,
  useGetGame,
  useListGameQuestions,
  useListUserAnswers,
  useSubmitAnswer,
} from '@workspace/api-client-react';
import type { CardDrawPlayerRound, Question } from '@workspace/api-client-react';
import { useColors } from '@/hooks/useColors';
import { PLAYER_TOKEN_KEY, useAuth } from '@/context/AuthContext';
import { getItem } from '@/lib/storage';
import { useGameSocket } from '@/hooks/useSocket';
import { useCardDrawPlayerSync } from '@/hooks/useCardDrawSync';
import { CardDrawPlayer } from '@/components/game/CardDrawPlayer';
import { COPY } from '@workspace/copy';
import { ReportModal } from '@/components/ReportModal';

// ─── Types ────────────────────────────────────────────────────────────────────

type Feedback = {
  isCorrect: boolean;
  pointsEarned: number;
  totalScore: number;
  timeTaken?: string; // absent when a previously answered question is viewed again
  feedback?: string;
};

/** Minimal feedback shape shared with the host live screen (no timeTaken). */
export type PlayerFeedback = Pick<Feedback, 'isCorrect' | 'pointsEarned' | 'totalScore' | 'feedback'>;

// ─── Helpers ──────────────────────────────────────────────────────────────────

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

const CHOICE_LABELS = ['A', 'B', 'C', 'D', 'E', 'F'];

function getImageAttribution(options: unknown): { creditLine: string; licenseName: string } | null {
  if (!options || typeof options !== 'object') return null;
  const attribution = (options as { imageAttribution?: unknown }).imageAttribution;
  if (!attribution || typeof attribution !== 'object') return null;
  const { creditLine, licenseName } = attribution as { creditLine?: unknown; licenseName?: unknown };
  return typeof creditLine === 'string' && typeof licenseName === 'string' && creditLine && licenseName
    ? { creditLine, licenseName }
    : null;
}

// Originals live on upload.wikimedia.org; Wikimedia serves thumbnails from
// thumb.wikimedia.org since 2026. Mirrors the server's allow-list.
const WIKIMEDIA_IMAGE_HOSTNAMES = ['upload.wikimedia.org', 'thumb.wikimedia.org'];

export function getSafeImageUrl(imageUrl: string | null | undefined): string | null {
  if (!imageUrl) return null;
  try {
    const url = new URL(imageUrl);
    if (
      url.protocol !== "https:"
      || !WIKIMEDIA_IMAGE_HOSTNAMES.includes(url.hostname)
      || url.port
      || url.username
      || url.password
      || !url.pathname.startsWith("/wikipedia/commons/")
    ) {
      return null;
    }
    return imageUrl;
  } catch {
    return null;
  }
}

/** Status code carried by a thrown ApiError from the api-client-react hooks. */
function getErrorStatus(err: unknown): number | null {
  return err && typeof err === 'object' && 'status' in err
    ? (err as { status: number }).status
    : null;
}

export function QuizCompleteModal({
  visible,
  onDismiss,
}: {
  visible: boolean;
  onDismiss: () => void;
}) {
  const colors = useColors();

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onDismiss}
      statusBarTranslucent
    >
      <View style={quizCompleteStyles.overlay}>
        <View
          accessibilityViewIsModal
          accessibilityRole="alert"
          style={[
            quizCompleteStyles.card,
            { backgroundColor: colors.card, borderColor: colors.secondary },
          ]}
        >
          <View style={[quizCompleteStyles.icon, { backgroundColor: colors.secondary + '22' }]}>
            <Ionicons name="flag" size={30} color={colors.secondary} />
          </View>
          <Text style={[quizCompleteStyles.title, { color: colors.foreground }]}>
            {COPY.gameplay.quizCompleteTitle}
          </Text>
          <Text style={[quizCompleteStyles.message, { color: colors.mutedForeground }]}>
            {COPY.gameplay.quizCompleteBody}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={onDismiss}
            style={({ pressed }) => [
              quizCompleteStyles.button,
              { backgroundColor: colors.primary, opacity: pressed ? 0.8 : 1 },
            ]}
          >
            <Text style={quizCompleteStyles.buttonText}>{COPY.common.gotIt}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

// ─── Multiple Choice ──────────────────────────────────────────────────────────

export function MultipleChoiceQ({
  question, onSubmit, disabled, lockedAnswer, feedback,
}: { question: Question; onSubmit: (a: string) => void; disabled: boolean; lockedAnswer: string | null; feedback: Feedback | null }) {
  const colors = useColors();
  const opts = question.options as { choices?: string[] } | null;
  const choices = opts?.choices ?? [];
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => { setSelected(null); }, [question.id]);
  const answered = !!lockedAnswer;

  return (
    <View style={styles.choicesContainer}>
      {choices.map((choice, i) => {
        const isLocked       = lockedAnswer === choice;
        const isCorrectChoice = isLocked && !!feedback?.isCorrect;
        const isWrongChoice   = isLocked && feedback !== null && !feedback.isCorrect;
        const isDimmed = answered && !isLocked;
        const isSel = !answered && selected === choice;

        let bg = 'rgba(255,255,255,.04)';
        let border = 'rgba(255,255,255,.1)';
        let badgeBg = 'transparent';
        let badgeText = colors.mutedForeground;
        let trailing: React.ReactNode = null;

        if (isCorrectChoice) { bg = 'rgba(0,221,255,.15)'; border = '#00ddff'; badgeBg = '#00ddff'; badgeText = '#0a0510'; trailing = <Ionicons name="checkmark" size={18} color="#00ddff" />; }
        else if (isWrongChoice) { bg = 'rgba(255,0,128,.15)'; border = colors.primary; badgeBg = colors.primary; badgeText = '#fff'; trailing = <Ionicons name="close" size={18} color={colors.primary} />; }
        else if (isSel) { bg = 'rgba(255,0,128,.12)'; border = colors.primary; badgeBg = colors.primary; badgeText = '#fff'; }

        return (
          <TouchableOpacity
            key={choice}
            activeOpacity={0.85}
            disabled={disabled || answered}
            onPress={() => setSelected(choice)}
            style={[styles.choiceBtn, { backgroundColor: bg, borderColor: border, opacity: isDimmed ? 0.45 : 1 }]}
          >
            <View style={[styles.choiceBadge, { backgroundColor: badgeBg, borderColor: badgeText === colors.mutedForeground ? 'rgba(255,255,255,.3)' : badgeBg }]}>
              <Text style={[styles.choiceBadgeText, { color: badgeText }]}>{CHOICE_LABELS[i]}</Text>
            </View>
            <Text style={[styles.choiceText, { color: colors.foreground }]}>{choice}</Text>
            {trailing}
          </TouchableOpacity>
        );
      })}
      {!answered && selected && !disabled && (
        <TouchableOpacity
          onPress={() => onSubmit(selected)}
          style={[styles.confirmBtn, { backgroundColor: colors.primary }]}
        >
          <Text style={styles.confirmBtnText}>{COPY.gameplay.confirmSelected(selected)}</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

// ─── Multi-Select ─────────────────────────────────────────────────────────────

export function MultiSelectQ({
  question, onSubmit, disabled, lockedAnswer,
}: { question: Question; onSubmit: (a: string) => void; disabled: boolean; lockedAnswer: string | null }) {
  const colors = useColors();
  const opts = question.options as { choices?: string[] } | null;
  const choices = opts?.choices ?? [];
  const [selected, setSelected] = useState<string[]>([]);
  useEffect(() => { setSelected([]); }, [question.id]);
  const answered = !!lockedAnswer;
  const lockedSet = answered ? new Set(lockedAnswer.split('|').map((s) => s.trim())) : new Set<string>();

  return (
    <View style={styles.choicesContainer}>
      <Text style={[styles.hint, { color: colors.mutedForeground }]}>{COPY.gameplay.hintSelectAll}</Text>
      {choices.map((choice, i) => {
        const isLocked = lockedSet.has(choice);
        const isDimmed = answered && !isLocked;
        const isSel = !answered && selected.includes(choice);

        let bg = 'rgba(255,255,255,.04)';
        let border = 'rgba(255,255,255,.1)';

        if (answered && isLocked) { bg = 'rgba(0,221,255,.15)'; border = '#00ddff'; }
        else if (isSel) { bg = 'rgba(0,221,255,.12)'; border = colors.secondary; }

        return (
          <TouchableOpacity
            key={choice}
            activeOpacity={0.85}
            disabled={disabled || answered}
            onPress={() => setSelected((prev) => prev.includes(choice) ? prev.filter((c) => c !== choice) : [...prev, choice])}
            style={[styles.choiceBtn, { backgroundColor: bg, borderColor: border, opacity: isDimmed ? 0.45 : 1 }]}
          >
            <View style={[styles.choiceBadge, { backgroundColor: isSel || (answered && isLocked) ? colors.secondary : 'transparent', borderColor: 'rgba(255,255,255,.3)' }]}>
              <Text style={[styles.choiceBadgeText, { color: isSel || (answered && isLocked) ? colors.secondaryForeground : colors.mutedForeground }]}>{CHOICE_LABELS[i]}</Text>
            </View>
            <Text style={[styles.choiceText, { color: colors.foreground }]}>{choice}</Text>
            {answered && isLocked && <Ionicons name="checkmark" size={18} color={colors.secondary} />}
          </TouchableOpacity>
        );
      })}
      {!answered && selected.length > 0 && (
        <TouchableOpacity
          onPress={() => onSubmit([...selected].sort().join('|'))}
          style={[styles.confirmBtn, { backgroundColor: colors.primary }]}
        >
          <Text style={styles.confirmBtnText}>{COPY.gameplay.confirmSelections(selected.length)}</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

// ─── True/False ───────────────────────────────────────────────────────────────

export function TrueFalseQ({
  onSubmit, disabled, lockedAnswer,
}: { onSubmit: (a: string) => void; disabled: boolean; lockedAnswer: string | null }) {
  const colors = useColors();
  const answered = !!lockedAnswer;

  return (
    <View style={styles.tfContainer}>
      {(['true', 'false'] as const).map((val) => {
        const isLocked = lockedAnswer === val;
        const isDimmed = answered && !isLocked;
        const cfg = val === 'true'
          ? { bg: 'rgba(0,221,255,.15)', border: colors.secondary, label: COPY.gameplay.tfTrue, icon: 'checkmark-circle' as const }
          : { bg: 'rgba(255,0,128,.15)', border: colors.primary, label: COPY.gameplay.tfFalse, icon: 'close-circle' as const };

        return (
          <TouchableOpacity
            key={val}
            activeOpacity={0.85}
            disabled={disabled || answered}
            onPress={() => onSubmit(val)}
            style={[
              styles.tfBtn,
              { backgroundColor: isLocked ? cfg.bg : 'rgba(255,255,255,.04)', borderColor: isLocked ? cfg.border : 'rgba(255,255,255,.1)', opacity: isDimmed ? 0.4 : 1 },
            ]}
          >
            <Ionicons name={cfg.icon} size={28} color={isLocked ? cfg.border : colors.mutedForeground} />
            <Text style={[styles.tfLabel, { color: isLocked ? cfg.border : colors.foreground }]}>{cfg.label}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

// ─── Write-In / Short Response ────────────────────────────────────────────────

/** Natural aspect ratio of a remote image (defaults to 16:9 until known). */
function useImageAspect(uri: string | null | undefined): number {
  const [aspect, setAspect] = useState(16 / 9);
  useEffect(() => {
    if (!uri) return;
    let cancelled = false;
    Image.getSize(uri, (w, h) => { if (!cancelled && w > 0 && h > 0) setAspect(w / h); }, () => {});
    return () => { cancelled = true; };
  }, [uri]);
  return aspect;
}

/** Full-width image shown at its own aspect ratio, never cropped (matches web object-contain). */
export function FittedImage({ uri, style }: { uri: string; style?: object }) {
  const aspect = useImageAspect(uri);
  return <Image source={{ uri }} style={[{ width: '100%', aspectRatio: aspect }, style]} resizeMode="contain" />;
}

export function WriteInQ({
  onSubmit, disabled, lockedAnswer, multiline = false, maxWords = null,
}: { onSubmit: (a: string) => void; disabled: boolean; lockedAnswer: string | null; multiline?: boolean; maxWords?: number | null }) {
  const colors = useColors();
  const [value, setValue] = useState('');
  // Reset only when the answer is locked in; a failed submit keeps the text (matches web).
  useEffect(() => { if (lockedAnswer) setValue(''); }, [lockedAnswer]);
  const answered = !!lockedAnswer;
  // Short-response word limit — same rule as web: over the limit blocks submit.
  const wordCount = value.trim() === '' ? 0 : value.trim().split(/\s+/).length;
  const overLimit = maxWords !== null && maxWords !== undefined && wordCount > maxWords;
  const canSubmit = !!value.trim() && !overLimit && !disabled;

  return (
    <View style={styles.writeInContainer}>
      <TextInput
        style={[
          styles.writeInInput,
          { backgroundColor: colors.card, color: colors.foreground, borderColor: answered ? colors.muted : colors.secondary },
          multiline && { height: 120, textAlignVertical: 'top' },
        ]}
        value={answered ? lockedAnswer : value}
        onChangeText={setValue}
        placeholder={multiline ? COPY.gameplay.answerPlaceholderMultiline : COPY.gameplay.answerPlaceholder}
        placeholderTextColor={colors.mutedForeground}
        editable={!answered && !disabled}
        multiline={multiline}
        returnKeyType={multiline ? 'default' : 'done'}
        onSubmitEditing={!multiline ? () => canSubmit && onSubmit(value.trim()) : undefined}
      />
      {!answered && maxWords !== null && maxWords !== undefined && (
        <Text style={{ alignSelf: 'flex-end', fontSize: 12, fontFamily: 'Manrope_600SemiBold', color: overLimit ? colors.primary : colors.mutedForeground }}>
          {wordCount}/{maxWords}
        </Text>
      )}
      {!answered && (
        <TouchableOpacity
          onPress={() => canSubmit && onSubmit(value.trim())}
          disabled={!canSubmit}
          style={[styles.confirmBtn, { backgroundColor: colors.secondary, opacity: !value.trim() || overLimit ? 0.5 : 1 }]}
        >
          <Text style={[styles.confirmBtnText, { color: colors.secondaryForeground }]}>{COPY.gameplay.btnLockItIn}</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

// ─── Ordering ─────────────────────────────────────────────────────────────────

export function OrderingQ({
  question, onSubmit, disabled, lockedAnswer, shuffleItems = false,
}: { question: Question; onSubmit: (a: string) => void; disabled: boolean; lockedAnswer: string | null;
  /**
   * Player payloads arrive pre-arranged by the server (never the grading
   * order, identical for every player), so they render as-is. The host
   * live screen receives the unredacted admin payload, whose items ARE in
   * grading order — it opts into a local shuffle so the question is not
   * presented pre-solved.
   */
  shuffleItems?: boolean;
}) {
  const colors = useColors();
  const opts = question.options as { items?: string[] } | null;
  const correct = opts?.items ?? [];
  const [items, setItems] = useState<string[]>(() => (shuffleItems ? shuffle(correct) : [...correct]));
  useEffect(() => { setItems(shuffleItems ? shuffle(correct) : [...correct]); }, [question.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const answered = !!lockedAnswer;
  const display = answered ? lockedAnswer.split('|').map((s) => s.trim()).filter(Boolean) : items;

  const moveUp = (idx: number) => {
    if (idx === 0 || answered) return;
    Haptics.selectionAsync();
    const next = [...items];
    [next[idx - 1], next[idx]] = [next[idx]!, next[idx - 1]!];
    setItems(next);
  };

  const moveDown = (idx: number) => {
    if (idx === items.length - 1 || answered) return;
    Haptics.selectionAsync();
    const next = [...items];
    [next[idx], next[idx + 1]] = [next[idx + 1]!, next[idx]!];
    setItems(next);
  };

  return (
    <View style={styles.choicesContainer}>
      <Text style={[styles.hint, { color: colors.mutedForeground }]}>{COPY.gameplay.hintArrangeOrder}</Text>
      {display.map((item, i) => (
        <View
          key={item}
          style={[styles.orderItem, { backgroundColor: 'rgba(255,255,255,.04)', borderColor: 'rgba(255,255,255,.1)' }]}
        >
          <View style={[styles.orderNum, { backgroundColor: 'rgba(255,255,255,.08)' }]}>
            <Text style={[styles.orderNumText, { color: colors.mutedForeground }]}>{i + 1}</Text>
          </View>
          <Text style={[styles.choiceText, { color: colors.foreground, flex: 1 }]}>{item}</Text>
          {!answered && (
            <View style={styles.orderControls}>
              <TouchableOpacity onPress={() => moveUp(i)} disabled={i === 0} hitSlop={6}>
                <Ionicons name="chevron-up" size={20} color={i === 0 ? colors.muted : colors.mutedForeground} />
              </TouchableOpacity>
              <TouchableOpacity onPress={() => moveDown(i)} disabled={i === items.length - 1} hitSlop={6}>
                <Ionicons name="chevron-down" size={20} color={i === items.length - 1 ? colors.muted : colors.mutedForeground} />
              </TouchableOpacity>
            </View>
          )}
        </View>
      ))}
      {!answered && (
        <TouchableOpacity
          onPress={() => onSubmit(items.join('|'))}
          disabled={disabled}
          style={[styles.confirmBtn, { backgroundColor: colors.accent }]}
        >
          <Text style={[styles.confirmBtnText, { color: colors.accentForeground }]}>{COPY.gameplay.btnLockInOrder}</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

// ─── Slider ───────────────────────────────────────────────────────────────────

export function SliderQ({
  question, onSubmit, disabled, lockedAnswer,
}: { question: Question; onSubmit: (a: string) => void; disabled: boolean; lockedAnswer: string | null }) {
  const colors = useColors();
  const opts = question.options as { min?: number; max?: number; step?: number; unit?: string } | null;
  const min = opts?.min ?? 0;
  const max = opts?.max ?? 100;
  const step = opts?.step ?? 1;
  const unit = opts?.unit ?? '';
  const [value, setValue] = useState(Math.round((min + max) / 2));
  const trackWidth = useRef(280);
  const answered = !!lockedAnswer;
  const displayVal = answered ? Number(lockedAnswer) : value;

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => !answered && !disabled,
      onMoveShouldSetPanResponder: () => !answered && !disabled,
      onPanResponderMove: (_, gs) => {
        const ratio = Math.min(1, Math.max(0, gs.moveX / trackWidth.current));
        const raw = min + ratio * (max - min);
        const stepped = Math.round(raw / step) * step;
        setValue(Math.min(max, Math.max(min, stepped)));
      },
    }),
  ).current;

  const ratio = (displayVal - min) / (max - min);

  return (
    <View style={styles.sliderContainer}>
      <Text style={[styles.sliderValue, { color: colors.foreground }]}>
        {displayVal}{unit ? ` ${unit}` : ''}
      </Text>
      <View
        style={styles.sliderTrack}
        onLayout={(e) => { trackWidth.current = e.nativeEvent.layout.width; }}
        {...panResponder.panHandlers}
      >
        <View style={[styles.sliderFill, { width: `${ratio * 100}%` as unknown as number, backgroundColor: colors.accent }]} />
        <View style={[styles.sliderKnob, { left: `${ratio * 100}%` as unknown as number, backgroundColor: colors.accent, borderColor: colors.background }]} />
      </View>
      <View style={styles.sliderLabels}>
        <Text style={[styles.sliderLabel, { color: colors.mutedForeground }]}>{min}{unit}</Text>
        <Text style={[styles.sliderLabel, { color: colors.mutedForeground }]}>{max}{unit}</Text>
      </View>
      {!answered && (
        <TouchableOpacity
          onPress={() => onSubmit(String(value))}
          disabled={disabled}
          style={[styles.confirmBtn, { backgroundColor: colors.accent }]}
        >
          <Text style={[styles.confirmBtnText, { color: colors.accentForeground }]}>{COPY.gameplay.submitValue(value, unit)}</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

// ─── Image Recognition (text answer) ─────────────────────────────────────────

export function ImageRecognitionQ({
  question, onSubmit, disabled, lockedAnswer,
}: { question: Question; onSubmit: (a: string) => void; disabled: boolean; lockedAnswer: string | null }) {
  const colors = useColors();
  const [answer, setAnswer] = useState(lockedAnswer ?? '');
  const answered = !!lockedAnswer;
  const imageAttribution = getImageAttribution(question.options);
  const imageUrl = getSafeImageUrl(question.imageUrl);

  return (
    <View style={styles.writeInContainer}>
      {imageUrl ? (
        <View style={{ width: '100%', overflow: 'hidden', borderRadius: 14 }}>
          <FittedImage uri={imageUrl} />
          {imageAttribution && (
            <Text style={{ color: colors.mutedForeground, fontSize: 11, lineHeight: 15, paddingHorizontal: 10, paddingVertical: 6 }}>
              {COPY.gameplay.imageCredit
                .replace('{credit}', imageAttribution.creditLine)
                .replace('{license}', imageAttribution.licenseName)}
            </Text>
          )}
        </View>
      ) : (
        <View style={{ width: '100%', height: 120, borderRadius: 14, backgroundColor: colors.muted, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="image-outline" size={36} color={colors.mutedForeground} />
        </View>
      )}
      <Text style={[styles.hint, { color: colors.mutedForeground }]}>{COPY.gameplay.hintTypeBelow}</Text>
      <TextInput
        style={[styles.writeInInput, {
          backgroundColor: colors.card,
          color: colors.foreground,
          borderColor: answered ? colors.secondary : colors.border,
        }]}
        value={answer}
        onChangeText={setAnswer}
        placeholder={COPY.gameplay.answerPlaceholderShort}
        placeholderTextColor={colors.mutedForeground}
        editable={!disabled && !answered}
        returnKeyType="done"
        onSubmitEditing={() => { if (answer.trim() && !answered) onSubmit(answer.trim()); }}
      />
      {!answered && (
        <TouchableOpacity
          onPress={() => { if (answer.trim()) onSubmit(answer.trim()); }}
          disabled={disabled || !answer.trim()}
          style={[styles.confirmBtn, { backgroundColor: colors.secondary, opacity: (!answer.trim() || disabled) ? 0.5 : 1 }]}
        >
          <Text style={styles.confirmBtnText}>{COPY.gameplay.btnLockItIn}</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

// ─── Image Hotspot ────────────────────────────────────────────────────────────

export function ImageHotspotQ({
  question, onSubmit, disabled, lockedAnswer,
}: { question: Question; onSubmit: (a: string) => void; disabled: boolean; lockedAnswer: string | null }) {
  const colors = useColors();
  const [pin, setPin] = useState<{ x: number; y: number } | null>(null);
  const imgSize = useRef({ w: 0, h: 0 });
  const answered = !!lockedAnswer;
  const imageUrl = getSafeImageUrl(question.imageUrl);

  const lockedPin = answered
    ? (() => {
        const [x, y] = lockedAnswer.split(',').map(Number);
        return isNaN(x) || isNaN(y) ? null : { x: x / 100, y: y / 100 };
      })()
    : null;

  const displayPin = lockedPin ?? pin;
  // Size the tap area to the picture's own aspect ratio so the stored
  // percentages match the image (and the web player's object-contain view).
  const hotspotAspect = useImageAspect(imageUrl);

  const handlePress = (e: { nativeEvent: { locationX: number; locationY: number } }) => {
    if (disabled || answered) return;
    const { locationX, locationY } = e.nativeEvent;
    const { w, h } = imgSize.current;
    if (!w || !h) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setPin({ x: locationX / w, y: locationY / h });
  };

  return (
    <View style={styles.hotspotContainer}>
      <Text style={[styles.hint, { color: colors.mutedForeground }]}>{COPY.gameplay.hintTapImage}</Text>
      <TouchableOpacity
        activeOpacity={1}
        onPress={handlePress as never}
        style={[styles.hotspotImage, { aspectRatio: hotspotAspect }]}
        onLayout={(e) => {
          imgSize.current = { w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height };
        }}
      >
        {imageUrl ? (
          <Image source={{ uri: imageUrl }} style={StyleSheet.absoluteFill} resizeMode="contain" />
        ) : (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.muted, alignItems: 'center', justifyContent: 'center' }]}>
            <Ionicons name="image-outline" size={40} color={colors.mutedForeground} />
          </View>
        )}
        {displayPin && (
          <View style={[styles.hotspotPin, { left: displayPin.x * imgSize.current.w - 12, top: displayPin.y * imgSize.current.h - 12, backgroundColor: answered ? colors.accent : colors.primary }]} />
        )}
      </TouchableOpacity>
      {!answered && pin && (
        <TouchableOpacity
          onPress={() => onSubmit(`${(pin.x * 100).toFixed(1)},${(pin.y * 100).toFixed(1)}`)}
          disabled={disabled}
          style={[styles.confirmBtn, { backgroundColor: colors.primary }]}
        >
          <Text style={styles.confirmBtnText}>{COPY.gameplay.btnConfirmLocation}</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

// ─── Matching ────────────────────────────────────────────────────────────────

export function MatchingQ({
  question, onSubmit, disabled, lockedAnswer,
}: { question: Question; onSubmit: (a: string) => void; disabled: boolean; lockedAnswer: string | null }) {
  const colors = useColors();
  const opts = question.options as {
    pairs?: { left: string; right: string }[];
    leftItems?: string[];
    rightItems?: string[];
  } | null;
  const pairs = opts?.pairs ?? [];
  const leftItems = opts?.leftItems ?? pairs.map((p) => p.left);
  const rightItems = opts?.rightItems ?? shuffle(pairs.map((p) => p.right));
  const [selectedLeft, setSelectedLeft] = useState<string | null>(null);
  const [matched, setMatched] = useState<Record<string, string>>({});
  const answered = !!lockedAnswer;

  const handleLeft = (item: string) => {
    if (answered || disabled) return;
    setSelectedLeft(item === selectedLeft ? null : item);
    Haptics.selectionAsync();
  };

  const handleRight = (item: string) => {
    if (answered || disabled || !selectedLeft) return;
    const existing = Object.entries(matched).find(([, v]) => v === item);
    const next = { ...matched };
    if (existing) delete next[existing[0]];
    next[selectedLeft] = item;
    setMatched(next);
    setSelectedLeft(null);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const allMatched = Object.keys(matched).length === leftItems.length;

  return (
    <View style={styles.matchContainer}>
      <Text style={[styles.hint, { color: colors.mutedForeground }]}>{COPY.gameplay.hintMatchPairs}</Text>
      <View style={styles.matchColumns}>
        <View style={styles.matchColumn}>
          {leftItems.map((item) => {
            const isSelected = selectedLeft === item;
            const isMatched = !!matched[item];
            return (
              <TouchableOpacity
                key={item}
                onPress={() => handleLeft(item)}
                style={[
                  styles.matchItem,
                  { borderColor: isSelected ? colors.accent : isMatched ? colors.secondary : 'rgba(255,255,255,.1)', backgroundColor: isSelected ? 'rgba(255,229,0,.1)' : isMatched ? 'rgba(0,221,255,.1)' : 'rgba(255,255,255,.04)' },
                ]}
              >
                <Text style={[styles.matchItemText, { color: colors.foreground }]}>{item}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
        <View style={styles.matchColumn}>
          {rightItems.map((item) => {
            const isMatched = Object.values(matched).includes(item);
            return (
              <TouchableOpacity
                key={item}
                onPress={() => handleRight(item)}
                style={[
                  styles.matchItem,
                  { borderColor: isMatched ? colors.secondary : 'rgba(255,255,255,.1)', backgroundColor: isMatched ? 'rgba(0,221,255,.1)' : 'rgba(255,255,255,.04)' },
                ]}
              >
                <Text style={[styles.matchItemText, { color: colors.foreground }]}>{item}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
      {!answered && allMatched && (
        <TouchableOpacity
          onPress={() => onSubmit(leftItems.map((l) => `${l}:${matched[l]}`).join('|'))}
          disabled={disabled}
          style={[styles.confirmBtn, { backgroundColor: colors.secondary }]}
        >
          <Text style={[styles.confirmBtnText, { color: colors.secondaryForeground }]}>{COPY.gameplay.btnLockInMatches}</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

// ─── Feedback Overlay ─────────────────────────────────────────────────────────

function FeedbackCard({ feedback, onNext, isLast, skipped = false }: { feedback: Feedback; onNext: () => void; isLast: boolean; skipped?: boolean }) {
  const colors = useColors();
  return (
    <View style={[styles.feedbackCard, { backgroundColor: feedback.isCorrect ? 'rgba(0,221,255,.12)' : 'rgba(255,0,128,.12)', borderColor: feedback.isCorrect ? colors.secondary : colors.primary }]}>
      <View style={styles.feedbackRow}>
        <Ionicons
          name={feedback.isCorrect ? 'checkmark-circle' : 'close-circle'}
          size={32}
          color={feedback.isCorrect ? colors.secondary : colors.primary}
        />
        <View>
          <Text style={[styles.feedbackTitle, { color: feedback.isCorrect ? colors.secondary : colors.primary }]}>
            {skipped
              ? COPY.results.unanswered
              : feedback.isCorrect ? COPY.gameplay.feedbackCorrect : COPY.gameplay.feedbackWrong}
          </Text>
          <Text style={[styles.feedbackPoints, { color: colors.foreground }]}>
            {COPY.gameplay.feedbackPointsLine(feedback.pointsEarned)}{feedback.timeTaken !== undefined ? COPY.gameplay.timeTakenSuffix(feedback.timeTaken) : ''}
          </Text>
        </View>
        <Text style={[styles.feedbackScore, { color: colors.accent }]}>{feedback.totalScore}</Text>
      </View>
      {feedback.feedback && (
        <Text style={[styles.feedbackAI, { color: colors.mutedForeground }]}>{feedback.feedback}</Text>
      )}
      {/* Advance CTA — hidden on the last question, where there is nothing to
          advance to (results open only once the host ends the game). Matches web. */}
      {!isLast && (
        <TouchableOpacity
          onPress={onNext}
          style={[styles.feedbackBtn, { backgroundColor: feedback.isCorrect ? colors.secondary : colors.muted }]}
        >
          <Text style={[styles.feedbackBtnText, { color: feedback.isCorrect ? colors.secondaryForeground : colors.foreground }]}>
            {COPY.gameplay.feedbackNext}
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

// ─── Main Screen ──────────────────────────────────────────────────────────────

export default function GamePlayScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const gameId = Number(id);
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user, logout } = useAuth();
  const userId = user?.id ?? 0;
  const queryClient = useQueryClient();
  const questionStartRef = useRef(Date.now());

  // Feedback and locked answers are keyed by question id so moving between
  // questions never leaks one question's result into another.
  // feedbackById holds this session's results until "Next" dismisses them;
  // lockedAnswerById keeps every answer submitted this session.
  const [feedbackById, setFeedbackById] = useState<Record<number, Feedback>>({});
  const [lockedAnswerById, setLockedAnswerById] = useState<Record<number, string>>({});
  // Which question the player is looking at. Play is self-paced: until the
  // player navigates, the view defaults to the first unanswered question.
  const [view, setView] = useState<number | null>(null);
  const [skippedIds, setSkippedIds] = useState<Set<number>>(new Set());
  const [skipConfirm, setSkipConfirm] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [kicked, setKicked] = useState(false);
  const [completionModalVisible, setCompletionModalVisible] = useState(false);
  const completionAlertShownRef = useRef(false);
  const signedOutRef = useRef(false);

  // Always authenticate the player game screen as the PLAYER, even when a host
  // is signed in on the same device. The global auth getter (app/_layout.tsx)
  // is swapped to the ADMIN token for the whole admin session, so without an
  // explicit per-request player token these hooks would send the admin bearer —
  // which makes the server return the unredacted (correctAnswer) payload and
  // 401s every answer submit (requireUser needs a player userId).
  const [playerToken, setPlayerToken] = useState<string | null>(null);
  const [tokenReady, setTokenReady] = useState(false);
  useEffect(() => {
    getItem(PLAYER_TOKEN_KEY)
      .then(setPlayerToken)
      .catch(() => setPlayerToken(null))
      .finally(() => setTokenReady(true));
  }, []);
  const playerRequest = useMemo(
    () => (playerToken ? { headers: { Authorization: `Bearer ${playerToken}` } } : undefined),
    [playerToken],
  );

  const { data: game, isError: gameLoadError, error: gameError } = useGetGame(gameId, {
    query: { enabled: !!gameId && !!playerToken, queryKey: getGetGameQueryKey(gameId), refetchInterval: 10000 },
    request: playerRequest,
  });
  // A Card Draw game is one card at a time, driven by the host: it has its
  // own live view below, and none of the self-paced loading or its socket.
  const isCardDraw = game?.playMode === 'card_draw';
  const { data: questions, isError: questionsLoadError, error: questionsError } = useListGameQuestions(gameId, {
    query: { enabled: !!gameId && !!playerToken && !isCardDraw, queryKey: getListGameQuestionsQueryKey(gameId), refetchInterval: 10000 },
    request: playerRequest,
  });
  const { data: myAnswers } = useListUserAnswers(gameId, userId, {
    query: { enabled: !!gameId && !!userId && !!playerToken && !isCardDraw, queryKey: getListUserAnswersQueryKey(gameId, userId), refetchInterval: 5000 },
    request: playerRequest,
  });
  const submitAnswer = useSubmitAnswer({ request: playerRequest });

  // B3: a failed game/questions load (token expired, host deleted the game, or
  // no access) must not strand the player on the loading spinner. Read the
  // query error state so the render can offer a way out.
  // Once the player-token read has finished with no token, this screen has no
  // player session to load with (e.g. a deep link straight to /game/[id]
  // without joining, or a SecureStore read failure). The queries above stay
  // disabled while playerToken is null, so without this they would never error
  // and the player would be stranded on the spinner — the exact dead-end B3
  // fixes. Treat it as an auth failure so the 401 effect signs them out and
  // sends them home.
  const noPlayerSession = tokenReady && !playerToken;
  const hasLoadError = gameLoadError || questionsLoadError || noPlayerSession;
  const loadErrorStatus =
    getErrorStatus(gameError) ?? getErrorStatus(questionsError) ?? (noPlayerSession ? 401 : null);

  const onGameEnded = () => {
    setTimeout(() => router.replace(`/results/${gameId}`), 1000);
  };

  useGameSocket(isCardDraw ? null : gameId || null, {
    onAnswerSubmitted: () => {
      queryClient.invalidateQueries({ queryKey: getListGameParticipantsQueryKey(gameId) });
    },
    onGameEnded,
    onPlayerKicked: (p) => {
      if (p.userId === userId) setKicked(true);
    },
  });

  const cardDraw = useCardDrawPlayerSync(isCardDraw && playerToken ? gameId || null : null, {
    onGameEnded,
    onPlayerKicked: (p) => {
      if (p.userId === userId) setKicked(true);
    },
  });

  const sorted = useMemo(
    () => [...(questions ?? [])].sort((a, b) => a.orderIndex - b.orderIndex || a.id - b.id),
    [questions],
  );
  // The server's answer row per question; a userAnswer of '' is a skip.
  const answerById = useMemo(() => new Map((myAnswers ?? []).map((a) => [a.questionId, a] as const)), [myAnswers]);
  // The server sends every question of the game; play is self-paced.
  const lastIndex = sorted.length - 1;
  // First question with no answer on record (-1 when every question has one).
  const firstOpenIndex = sorted.findIndex((q) => !answerById.has(q.id));
  // viewIndex defaults to the first open question (or the last one when all
  // are answered) until the player navigates on their own.
  const viewIndex = view ?? (firstOpenIndex >= 0 ? firstOpenIndex : Math.max(lastIndex, 0));
  const current = sorted[viewIndex];
  const canGoForward = !!current && viewIndex < lastIndex;
  const canGoBack = sorted.length > 0 && viewIndex > 0;
  const answeredCount = (myAnswers ?? []).length;
  const total = game?.questionCount ?? 0;
  // What the player has on record for the viewed question: this session's
  // submission first, then the server's answer row. '' is a skip.
  const sessionAnswer = current ? lockedAnswerById[current.id] : undefined;
  const answerRow = current ? answerById.get(current.id) : undefined;
  const viewAnswer = sessionAnswer ?? answerRow?.userAnswer;
  const viewSkipped = viewAnswer === '';
  const viewAnsweredReal = viewAnswer !== undefined && viewAnswer !== '';
  const feedback = current ? feedbackById[current.id] ?? null : null;
  // Locked while this session's feedback is showing, or while viewing a real answer again.
  const lockedAnswer = feedback ? (sessionAnswer ?? null) : viewAnsweredReal ? (viewAnswer as string) : null;
  const isLastQuestion = !!current && viewIndex === lastIndex;
  // A skip records a blank (zero-point) answer; the player can come back to it
  // with Back and replace it with a real answer while the game is live.
  const canSkip = canGoForward;
  // A skipped question has no answer to lock the components with — disable them
  // explicitly; a real answer on record is locked too.
  const questionDisabled = submitAnswer.isPending || (!!feedback && lockedAnswer === '') || viewAnsweredReal;
  const scoreFromAnswers = (myAnswers ?? []).reduce((sum, answer) => sum + answer.pointsEarned, 0);
  const myScore = Math.max(scoreFromAnswers, feedback?.totalScore ?? 0);
  // Viewing an answered question again: rebuild the correct/wrong feedback from
  // the server's answer row. It never carries the correct answer.
  const viewFeedback: Feedback | null = feedback ?? (viewAnsweredReal && answerRow && answerRow.userAnswer !== ''
    ? { isCorrect: answerRow.isCorrect, pointsEarned: answerRow.pointsEarned, totalScore: scoreFromAnswers }
    : null);
  const isReviewingAnswer = !feedback && viewFeedback !== null;

  // Start the timer when the VIEWED question becomes answerable (unanswered or
  // a skip the player came back to), not when the host releases a new one.
  // Feedback and locked answers are keyed by id, so nothing is reset here.
  const currentAnswerable = !!current && !feedback && !viewAnsweredReal;
  useEffect(() => {
    if (current?.id && currentAnswerable) questionStartRef.current = Date.now();
  }, [current?.id, currentAnswerable]);

  // Navigate to results if game is completed and all answered
  useEffect(() => {
    if (game?.status === 'completed') {
      router.replace(`/results/${gameId}`);
    }
  }, [game?.status, current, answeredCount, total, gameId, router]);

  // B3: a 401 on load means the player's token is no longer valid — sign them
  // out and send them home. Fires once.
  useEffect(() => {
    if (hasLoadError && loadErrorStatus === 401 && !signedOutRef.current) {
      signedOutRef.current = true;
      void logout().finally(() => router.replace('/'));
    }
  }, [hasLoadError, loadErrorStatus, logout, router]);

  const handleSubmit = (answer: string, isSkip = false) => {
    if (!current || (!isSkip && !answer.trim()) || submitAnswer.isPending) return;
    const timeTaken = ((Date.now() - questionStartRef.current) / 1000).toFixed(1);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

    submitAnswer.mutate(
      { gameId, data: { questionId: current.id, userAnswer: answer } },
      {
        onSuccess: (res) => {
          const r = res as typeof res & { feedback?: string };
          const result: Feedback = {
            isCorrect: res.isCorrect,
            pointsEarned: res.pointsEarned,
            totalScore: res.totalScore,
            timeTaken,
            feedback: r.feedback,
          };
          setFeedbackById((prev) => ({ ...prev, [current.id]: result }));
          setLockedAnswerById((prev) => ({ ...prev, [current.id]: answer }));
          // Pin the view: the default view follows the first unanswered
          // question, so without this the refetched answer rows would move
          // the player off the feedback they are reading.
          setView(viewIndex);
          Haptics.notificationAsync(res.isCorrect ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Error);
          queryClient.invalidateQueries({ queryKey: getListGameParticipantsQueryKey(gameId) });
          // Refresh the answer rows too, so a replaced skip and the score update at once.
          queryClient.invalidateQueries({ queryKey: getListUserAnswersQueryKey(gameId, userId) });
          if (current.orderIndex === total - 1 && !completionAlertShownRef.current) {
            completionAlertShownRef.current = true;
            setCompletionModalVisible(true);
          }
        },
        onError: (err: unknown) => {
          const status = err && typeof err === 'object' && 'status' in err ? (err as { status: number }).status : 0;
          if (status === 401 && !signedOutRef.current) {
            // Token expired mid-game (background query refetches keep stale data
            // so the load-error card never fires here). Sign the player out and
            // send them home instead of looping the generic submit error.
            signedOutRef.current = true;
            void logout().finally(() => router.replace('/'));
            return;
          }
          if (status === 409) {
            // Already answered: resync and tell the player instead of moving on.
            queryClient.invalidateQueries({ queryKey: getListUserAnswersQueryKey(gameId, userId) });
            queryClient.invalidateQueries({ queryKey: getListGameQuestionsQueryKey(gameId) });
            Alert.alert(COPY.gameplay.submitErrorTitle, COPY.gameplay.submitErrorBody);
            return;
          }
          const errData = err && typeof err === 'object' && 'data' in err ? (err as { data: unknown }).data : null;
          const apiMsg = errData && typeof errData === 'object' && 'error' in errData ? String((errData as { error: unknown }).error) : null;
          const errCode = errData && typeof errData === 'object' && 'code' in errData ? String((errData as { code: unknown }).code) : null;
          if (errCode === 'content_filtered' && apiMsg) {
            Alert.alert(COPY.gameplay.answerRejectedTitle, apiMsg);
            return;
          }
          Alert.alert(COPY.gameplay.submitErrorTitle, COPY.gameplay.submitErrorBody);
        },
      },
    );
  };

  const handleNext = () => {
    // Dismiss this question's feedback (its locked answer stays), refresh the
    // answer rows, and step forward when looking at an earlier question.
    queryClient.invalidateQueries({ queryKey: getListUserAnswersQueryKey(gameId, userId) });
    if (current) {
      const dismissedId = current.id;
      setFeedbackById((prev) => {
        const rest = { ...prev };
        delete rest[dismissedId];
        return rest;
      });
    }
    if (canGoForward) setView(viewIndex + 1);
  };

  // Card Draw: the card in play, answered with this screen's own controls.
  // The round id stands in for a question id, and keys each control, so a new
  // card starts with a fresh, empty control.
  const renderCardDrawInput = (round: CardDrawPlayerRound, onAnswer: (answer: string) => void, disabled: boolean) => {
    if (!round.question) return null;
    const q = { ...round.question, id: round.roundId, gameId } as unknown as Question;
    switch (round.question.questionType) {
      case 'multiple_choice':
      // A prediction card's guess is one of its choices, picked the same way.
      case 'prediction':
        return <MultipleChoiceQ key={round.roundId} question={q} onSubmit={onAnswer} disabled={disabled} lockedAnswer={null} feedback={null} />;
      case 'ordering':
        return <OrderingQ key={round.roundId} question={q} onSubmit={onAnswer} disabled={disabled} lockedAnswer={null} />;
      case 'write_in':
        return <WriteInQ key={round.roundId} onSubmit={onAnswer} disabled={disabled} lockedAnswer={null} />;
      default:
        return null;
    }
  };
  const cardDrawImageUrl = getSafeImageUrl(cardDraw.snapshot?.round?.question?.imageUrl);

  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const botPad = Platform.OS === 'web' ? 34 : insets.bottom;

  if (hasLoadError || (!isCardDraw && !current && answeredCount === 0 && total === 0)) {
    // B3: 401 is handled by the sign-out effect above (the spinner shows in the
    // meantime while the redirect fires); 403/404/other load failures get an
    // error card. A genuine loading / no-questions-yet state keeps the spinner.
    // Both keep a header with a back affordance so the player is never stranded.
    const showLoadError = hasLoadError && loadErrorStatus !== 401;
    return (
      <View style={[styles.screen, { backgroundColor: colors.background }]}>
        <View style={[styles.gameHeader, { paddingTop: topPad + 8 }]}>
          <View style={styles.gameHeaderTop}>
            <TouchableOpacity onPress={() => router.replace('/')} hitSlop={12} accessibilityRole="button" accessibilityLabel={COPY.results.backToLobby}>
              <Ionicons name="chevron-back" size={24} color={colors.foreground} />
            </TouchableOpacity>
            <View style={styles.gameHeaderCenter}>
              <Text style={[styles.gameHeaderTitle, { color: colors.foreground }]} numberOfLines={1}>
                {game?.topic ?? '…'}
              </Text>
            </View>
            <View style={{ width: 24 }} />
          </View>
        </View>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24, paddingBottom: botPad, gap: 16 }}>
          {showLoadError ? (
            <View style={{ padding: 24, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, maxWidth: 320, alignItems: 'center', gap: 12 }}>
              <Ionicons name="alert-circle-outline" size={40} color={colors.mutedForeground} />
              <Text style={{ fontSize: 20, fontWeight: '800', color: colors.foreground, textAlign: 'center', fontFamily: 'Manrope_800ExtraBold' }}>
                {COPY.gameplay.errorLoadTitle}
              </Text>
              <Text style={{ fontSize: 14, color: colors.mutedForeground, textAlign: 'center', lineHeight: 20 }}>
                {COPY.gameplay.errorLoadBody}
              </Text>
              <TouchableOpacity
                onPress={() => router.replace('/')}
                style={{ marginTop: 4, paddingVertical: 12, paddingHorizontal: 28, borderRadius: 12, backgroundColor: colors.muted }}
              >
                <Text style={{ fontSize: 14, fontWeight: '700', color: colors.foreground }}>{COPY.results.backToLobby}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <>
              <ActivityIndicator size="large" color={colors.primary} />
              {/* Until the game has loaded it is not known whether it has questions of its own. */}
              {!!game && (
              <View style={{ padding: 24, borderRadius: 16, borderWidth: 1, borderStyle: 'dashed', borderColor: 'rgba(255,255,255,.12)', backgroundColor: 'rgba(255,255,255,.04)', maxWidth: 320, alignItems: 'center', gap: 8 }}>
                <Text style={{ fontSize: 20, fontWeight: '800', color: colors.foreground, textAlign: 'center', fontFamily: 'Manrope_800ExtraBold' }}>
                  {COPY.gameplay.noQuestionsTitle}
                </Text>
                <Text style={{ fontSize: 14, color: colors.mutedForeground, textAlign: 'center', lineHeight: 20 }}>
                  {COPY.gameplay.noQuestionsBody}
                </Text>
              </View>
              )}
            </>
          )}
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View style={[styles.gameHeader, { paddingTop: topPad + 8 }]}>
        <View style={styles.gameHeaderTop}>
          <TouchableOpacity
            onPress={() => {
              if (current && !lockedAnswer) {
                Alert.alert(
                  COPY.gameplay.leaveTitle,
                  COPY.gameplay.leaveBody,
                  [
                    { text: COPY.gameplay.leaveStay, style: 'cancel' },
                    { text: COPY.gameplay.leaveConfirm, style: 'destructive', onPress: () => router.replace('/') },
                  ],
                );
              } else {
                router.replace('/');
              }
            }}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel={COPY.results.backToLobby}
          >
            <Ionicons name="chevron-back" size={24} color={colors.foreground} />
          </TouchableOpacity>
          <View style={styles.gameHeaderCenter}>
            <Text style={[styles.gameHeaderTitle, { color: colors.foreground }]} numberOfLines={1}>
              {game?.topic ?? '…'}
            </Text>
            {!isCardDraw && (
            <Text style={[styles.gameHeaderMeta, { color: colors.mutedForeground }]}>
              {answeredCount}/{total} · {myScore} {COPY.gameplay.scorePtsSuffix}
            </Text>
            )}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <TouchableOpacity
              onPress={() => setReportOpen(true)}
              hitSlop={12}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
            >
              <Ionicons name="flag-outline" size={18} color={colors.mutedForeground} />
              <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>{COPY.report.button}</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => router.push('/about')} hitSlop={12}>
              <Ionicons name="information-circle-outline" size={24} color={colors.mutedForeground} />
            </TouchableOpacity>
          </View>
        </View>
        {!isCardDraw && (
        <View style={styles.progressPill}>
          <LinearGradient
            colors={['#ff0080', '#ffe500']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={[styles.progressFill, { width: `${total > 0 ? (answeredCount / total) * 100 : 0}%` as unknown as number }]}
          />
        </View>
        )}
      </View>

      {/* Skip confirmation modal */}
      {/* Kicked overlay: host removed this player */}
      <Modal visible={kicked} transparent={false} animationType="fade" onRequestClose={() => {}}>
        <View style={[StyleSheet.absoluteFill, kickedStyles.container, { backgroundColor: colors.background }]}>
          <Ionicons name="ban" size={56} color={colors.destructive} />
          <Text style={[kickedStyles.title, { color: colors.foreground }]}>
            {COPY.kick.removedTitle}
          </Text>
          <Text style={[kickedStyles.body, { color: colors.mutedForeground }]}>
            {COPY.kick.removedBody}
          </Text>
          <TouchableOpacity
            onPress={() => router.replace('/')}
            style={[kickedStyles.btn, { backgroundColor: colors.muted }]}
          >
            <Text style={[kickedStyles.btnText, { color: colors.foreground }]}>{COPY.results.backToLobby}</Text>
          </TouchableOpacity>
        </View>
      </Modal>

      <Modal visible={skipConfirm} transparent animationType="fade" onRequestClose={() => setSkipConfirm(false)}>
        <View style={styles.skipOverlay}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setSkipConfirm(false)} />
          <View style={[styles.skipDialog, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.skipDialogTitle, { color: colors.foreground }]}>
              {COPY.gameplay.skipDialogTitle}
            </Text>
            <Text style={[styles.skipDialogBody, { color: colors.mutedForeground }]}>
              {COPY.gameplay.skipDialogBody}
            </Text>
            <View style={styles.skipDialogBtns}>
              <TouchableOpacity
                onPress={() => setSkipConfirm(false)}
                style={[styles.skipDialogBtnOutline, { borderColor: colors.border }]}
              >
                <Text style={[styles.skipDialogBtnText, { color: colors.mutedForeground }]}>
                  {COPY.gameplay.skipDialogGoBack}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  if (current) {
                    setSkippedIds((prev) => new Set([...prev, current.id]));
                    handleSubmit('', true);
                  }
                  setSkipConfirm(false);
                }}
                style={styles.skipDialogBtnConfirm}
              >
                <Text style={styles.skipDialogBtnConfirmText}>{COPY.gameplay.skipDialogConfirm}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <ScrollView
        contentContainerStyle={[styles.gameContent, { paddingBottom: botPad + 32 }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* Question nav — "Q3 of 10" with Back/Forward through every question.
            Play is self-paced, so the player moves freely in both directions. */}
        {current && total > 0 && (
          <View style={styles.questionMeta}>
            <View style={styles.questionNav}>
              <Text style={[styles.questionNum, { color: colors.mutedForeground }]}>
                {COPY.gameplay.questionIndicator(viewIndex + 1, total)}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={COPY.hostPlayAlong.viewBackLabel}
                disabled={!canGoBack}
                onPress={() => canGoBack && setView(viewIndex - 1)}
                hitSlop={8}
                style={[styles.navBtn, { opacity: canGoBack ? 1 : 0.3 }]}
              >
                <Ionicons name="chevron-back" size={16} color={colors.foreground} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={COPY.hostPlayAlong.viewForwardLabel}
                disabled={!canGoForward}
                onPress={() => canGoForward && setView(viewIndex + 1)}
                hitSlop={8}
                style={[styles.navBtn, { opacity: canGoForward ? 1 : 0.3 }]}
              >
                <Ionicons name="chevron-forward" size={16} color={colors.foreground} />
              </Pressable>
            </View>
            <Text style={[styles.questionType, { color: colors.mutedForeground }]}>
              {COPY.gameplay.ptsLine(current.points)}
            </Text>
          </View>
        )}
        {isCardDraw ? (
          <CardDrawPlayer
            sync={cardDraw}
            gameStatus={game?.status}
            image={cardDrawImageUrl ? <FittedImage uri={cardDrawImageUrl} style={{ borderRadius: 14 }} /> : null}
            renderInput={renderCardDrawInput}
          />
        ) : !current ? (
          /* No questions yet — the game hasn't started. */
          <View style={styles.doneState}>
            <Ionicons name="time-outline" size={64} color={colors.secondary} />
            <Text style={[styles.doneTitle, { color: colors.foreground }]}>{COPY.gameplay.waitingHostTitle}</Text>
            <Text style={[styles.doneSub, { color: colors.mutedForeground }]}>
              {COPY.gameplay.waitingHostBody}
            </Text>
          </View>
        ) : (
          <>
            {/* Came back to a skipped question — it can still be answered */}
            {viewSkipped && !feedback && (
              <Text style={[styles.skippedLabel, { color: colors.accent }]}>
                {COPY.gameplay.skippedEarlier}
              </Text>
            )}

            <Text style={[styles.questionText, { color: colors.foreground }]}>
              {current.questionText}
            </Text>

            {/* Optional picture on any non-image question type (matches web) */}
            {current.questionType !== 'image_recognition' && current.questionType !== 'image_hotspot' && getSafeImageUrl(current.imageUrl) && (
              <FittedImage uri={getSafeImageUrl(current.imageUrl)!} style={{ borderRadius: 14, marginBottom: 12 }} />
            )}

            {/* Question renderer */}
            <View key={current.id} style={styles.questionBody}>
              {current.questionType === 'multiple_choice' && (
                <MultipleChoiceQ question={current} onSubmit={handleSubmit} disabled={questionDisabled} lockedAnswer={lockedAnswer} feedback={viewFeedback} />
              )}
              {current.questionType === 'multi_select' && (
                <MultiSelectQ question={current} onSubmit={handleSubmit} disabled={questionDisabled} lockedAnswer={lockedAnswer} />
              )}
              {current.questionType === 'true_false' && (
                <TrueFalseQ onSubmit={handleSubmit} disabled={questionDisabled} lockedAnswer={lockedAnswer} />
              )}
              {(current.questionType === 'write_in') && (
                <WriteInQ onSubmit={handleSubmit} disabled={questionDisabled} lockedAnswer={lockedAnswer} />
              )}
              {current.questionType === 'short_response' && (
                <WriteInQ
                  onSubmit={handleSubmit}
                  disabled={questionDisabled}
                  lockedAnswer={lockedAnswer}
                  multiline
                  maxWords={(current.options as { maxWords?: number } | null)?.maxWords ?? null}
                />
              )}
              {current.questionType === 'ordering' && (
                <OrderingQ question={current} onSubmit={handleSubmit} disabled={questionDisabled} lockedAnswer={lockedAnswer} />
              )}
              {current.questionType === 'slider' && (
                <SliderQ question={current} onSubmit={handleSubmit} disabled={questionDisabled} lockedAnswer={lockedAnswer} />
              )}
              {current.questionType === 'image_hotspot' && (
                <ImageHotspotQ question={current} onSubmit={handleSubmit} disabled={questionDisabled} lockedAnswer={lockedAnswer} />
              )}
              {current.questionType === 'image_recognition' && (
                <ImageRecognitionQ question={current} onSubmit={handleSubmit} disabled={questionDisabled} lockedAnswer={lockedAnswer} />
              )}
              {current.questionType === 'matching' && (
                <MatchingQ question={current} onSubmit={handleSubmit} disabled={questionDisabled} lockedAnswer={lockedAnswer} />
              )}
            </View>

            {/* Skip button — on any unanswered question with more to go */}
            {!feedback && viewAnswer === undefined && canSkip && (
              <TouchableOpacity
                onPress={() => setSkipConfirm(true)}
                style={styles.skipBtn}
              >
                <Text style={[styles.skipBtnText, { color: colors.mutedForeground }]}>
                  {COPY.gameplay.skipBtn}
                </Text>
              </TouchableOpacity>
            )}

            {/* Viewing an earlier answer again — show what the player submitted */}
            {isReviewingAnswer && !!viewAnswer && (
              <Text style={[styles.yourAnswer, { color: colors.mutedForeground }]}>
                {COPY.results.yourAnswer}: {viewAnswer}
              </Text>
            )}

            {/* Feedback */}
            {viewFeedback && (
              <FeedbackCard feedback={viewFeedback} onNext={handleNext} isLast={isLastQuestion} skipped={lockedAnswer === ''} />
            )}
          </>
        )}
      </ScrollView>

      <ReportModal
        visible={reportOpen}
        gameId={gameId}
        questionId={current?.id}
        tokenKey={PLAYER_TOKEN_KEY}
        onClose={() => setReportOpen(false)}
      />
      <QuizCompleteModal
        visible={completionModalVisible}
        onDismiss={() => setCompletionModalVisible(false)}
      />
    </View>
  );
}

const quizCompleteStyles = StyleSheet.create({
  overlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,.72)',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    alignItems: 'center',
    borderWidth: 1.5,
    borderRadius: 24,
    padding: 24,
    gap: 14,
  },
  icon: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 24,
    fontWeight: '900',
    fontFamily: 'Manrope_800ExtraBold',
    textAlign: 'center',
  },
  message: {
    fontSize: 15,
    fontWeight: '500',
    lineHeight: 22,
    textAlign: 'center',
  },
  button: {
    width: '100%',
    minHeight: 50,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  buttonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '800',
  },
});

const kickedStyles = StyleSheet.create({
  container: { alignItems: 'center', justifyContent: 'center', padding: 32 },
  title: { fontSize: 22, fontWeight: '800', textAlign: 'center', marginTop: 24 },
  body: { fontSize: 15, textAlign: 'center', lineHeight: 22, marginTop: 12 },
  btn: { marginTop: 28, paddingVertical: 12, paddingHorizontal: 28, borderRadius: 12 },
  btnText: { fontSize: 14, fontWeight: '700' },
});

const styles = StyleSheet.create({
  screen: { flex: 1 },
  gameHeader: { paddingHorizontal: 18, paddingBottom: 12, gap: 8 },
  gameHeaderTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  gameHeaderCenter: { flex: 1, paddingHorizontal: 12 },
  gameHeaderTitle: { fontSize: 16, fontWeight: '700', letterSpacing: -0.3 },
  gameHeaderMeta: { fontSize: 12, fontWeight: '500', marginTop: 1 },
  progressPill: { height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,.08)', overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 2 },
  gameContent: { paddingHorizontal: 18, paddingTop: 8, gap: 20 },
  questionMeta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  questionNum: { fontSize: 11, fontWeight: '700', letterSpacing: 2, textTransform: 'uppercase' },
  questionType: { fontSize: 11, fontWeight: '600', textTransform: 'capitalize' },
  // Back/Forward through questions, and the labels that go with them
  questionNav: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  navBtn: { width: 28, height: 28, borderRadius: 8, borderWidth: 1, borderColor: 'rgba(255,255,255,.12)', alignItems: 'center', justifyContent: 'center' },
  skippedLabel: { fontSize: 12, fontWeight: '600' },
  yourAnswer: { fontSize: 13, textAlign: 'center' },
  questionText: { fontSize: 22, fontWeight: '800', lineHeight: 30, letterSpacing: -0.4, fontFamily: 'Manrope_800ExtraBold' },
  questionBody: { gap: 10 },
  hint: { fontSize: 11, fontWeight: '700', letterSpacing: 1.5, textTransform: 'uppercase' },
  // Choices
  choicesContainer: { gap: 10 },
  choiceBtn: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 14, padding: 14, borderWidth: 1 },
  choiceBadge: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5 },
  choiceBadgeText: { fontSize: 13, fontWeight: '700' },
  choiceText: { flex: 1, fontSize: 15, fontWeight: '600', lineHeight: 20 },
  confirmBtn: { height: 54, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginTop: 6 },
  confirmBtnText: { fontSize: 14, fontWeight: '800', color: '#ffffff', letterSpacing: 0.5 },
  // True/False
  tfContainer: { flexDirection: 'row', gap: 12 },
  tfBtn: { flex: 1, height: 80, borderRadius: 18, alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 1.5 },
  tfLabel: { fontSize: 16, fontWeight: '800', letterSpacing: 1 },
  // Write-in
  writeInContainer: { gap: 12 },
  writeInInput: { borderRadius: 14, borderWidth: 1.5, padding: 16, fontSize: 16, fontWeight: '600', height: 60 },
  // Ordering
  orderItem: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 14, padding: 13, borderWidth: 1 },
  orderNum: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  orderNumText: { fontSize: 13, fontWeight: '700' },
  orderControls: { flexDirection: 'column', gap: 2 },
  // Slider
  sliderContainer: { gap: 16 },
  sliderValue: { fontSize: 40, fontWeight: '900', textAlign: 'center', fontFamily: 'Manrope_800ExtraBold' },
  sliderTrack: { height: 8, backgroundColor: 'rgba(255,255,255,.1)', borderRadius: 4, position: 'relative' },
  sliderFill: { height: '100%', borderRadius: 4 },
  sliderKnob: { width: 24, height: 24, borderRadius: 12, position: 'absolute', top: -8, marginLeft: -12, borderWidth: 3, shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 4, elevation: 4 },
  sliderLabels: { flexDirection: 'row', justifyContent: 'space-between' },
  sliderLabel: { fontSize: 12, fontWeight: '600' },
  // Hotspot
  hotspotContainer: { gap: 12 },
  hotspotImage: { width: '100%', borderRadius: 14, overflow: 'hidden', position: 'relative' },
  hotspotPin: { position: 'absolute', width: 24, height: 24, borderRadius: 12, borderWidth: 3, borderColor: '#ffffff' },
  // Matching
  matchContainer: { gap: 12 },
  matchColumns: { flexDirection: 'row', gap: 10 },
  matchColumn: { flex: 1, gap: 8 },
  matchItem: { borderRadius: 12, padding: 12, borderWidth: 1, alignItems: 'center' },
  matchItemText: { fontSize: 13, fontWeight: '600', textAlign: 'center' },
  // Feedback
  feedbackCard: { borderRadius: 18, padding: 18, borderWidth: 1.5, gap: 12, marginTop: 8 },
  feedbackRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  feedbackTitle: { fontSize: 20, fontWeight: '900', fontFamily: 'Manrope_800ExtraBold' },
  feedbackPoints: { fontSize: 14, fontWeight: '600', marginTop: 1 },
  feedbackScore: { fontSize: 28, fontWeight: '900', marginLeft: 'auto', fontFamily: 'Manrope_800ExtraBold' },
  feedbackCorrect: { fontSize: 14, fontWeight: '500' },
  feedbackAI: { fontSize: 13, fontWeight: '500', fontStyle: 'italic' },
  feedbackBtn: { height: 50, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  feedbackBtnText: { fontSize: 14, fontWeight: '800' },
  // Done
  doneState: { alignItems: 'center', justifyContent: 'center', gap: 12, paddingTop: 60 },
  doneTitle: { fontSize: 32, fontWeight: '900', fontFamily: 'Manrope_800ExtraBold' },
  doneSub: { fontSize: 15, fontWeight: '500', textAlign: 'center' },
  // Skip
  skipBtn: { alignItems: 'center', paddingVertical: 12 },
  skipBtnText: { fontSize: 13, fontWeight: '600' },
  skipOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,.6)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  skipDialog: { width: '100%', maxWidth: 360, borderRadius: 20, borderWidth: 1, padding: 22, gap: 14 },
  skipDialogTitle: { fontSize: 17, fontWeight: '800' },
  skipDialogBody: { fontSize: 14, lineHeight: 21 },
  skipDialogBtns: { flexDirection: 'row', gap: 10, paddingTop: 4 },
  skipDialogBtnOutline: { flex: 1, height: 46, borderRadius: 14, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  skipDialogBtnText: { fontSize: 14, fontWeight: '600' },
  skipDialogBtnConfirm: { flex: 1, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,229,0,.18)', borderWidth: 1, borderColor: 'rgba(255,229,0,.4)' },
  skipDialogBtnConfirmText: { fontSize: 14, fontWeight: '700', color: '#ffe500' },
});
