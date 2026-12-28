
import { useMemo, useState, useEffect, useRef } from "react";
import { useLocation, useParams } from "wouter";
import { motion, AnimatePresence } from "framer-motion";
import { Footer } from "@/components/Footer";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  useGetGame,
  getGetGameQueryKey,
  useListGameQuestions,
  getListGameQuestionsQueryKey,
  useListGameParticipants,
  getListGameParticipantsQueryKey,
  useListUserAnswers,
  getListUserAnswersQueryKey,
  useSubmitAnswer,
} from "@workspace/api-client-react";
import type { CardDrawPlayerRound, Question } from "@workspace/api-client-react";
import { useAuth } from "../lib/auth";
import { useGameSocket } from "../hooks/useGameSocket";
import { useCardDrawPlayerSync } from "../hooks/useCardDrawSync";
import { CardDrawPlayer } from "@/components/game/CardDrawPlayer";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import {
  ArrowLeft,
  Trophy,
  Crown,
  Sparkles,
  Loader2,

  Check,
  X,
  ChevronLeft,
  ChevronRight,
  Flag,
  Ban,
} from "lucide-react";
import { ReportDialog } from "@/components/ReportDialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical } from "lucide-react";
import { Slider } from "@/components/ui/slider";
import { COPY } from "@workspace/copy";
import { QuizCompleteModal } from "@/components/game/QuizCompleteModal";

// ─── Types ────────────────────────────────────────────────────────────────────

type Feedback = {
  isCorrect: boolean;
  pointsEarned: number;
  totalScore: number;
  timeTaken?: string; // absent when a previously answered question is viewed again
  questionId: number;
  questionType: string;
  factCheckUrl?: string | null;
  feedback?: string;       // AI feedback for short_response
};

function isSafeFactCheckUrl(value: string | null | undefined): value is string {
  return typeof value === "string"
    && /^https?:\/\/[^/\s?#]+(?:[/?#][^\s]*)?$/i.test(value);
}
export type FeedbackResult = {
  isCorrect: boolean;
  lockedAnswer: string;
};

export const CHOICE_LABELS = ["A", "B", "C", "D", "E", "F"];

// ─── Helpers ──────────────────────────────────────────────────────────────────

function formatCorrectAnswer(type: string, answer: string, opts?: Record<string, unknown> | null): string {
  if (type === "image_hotspot") {
    const [x, y] = answer.split(",").map((v) => parseFloat(v).toFixed(1));
    return `Location (${x}%, ${y}%)`;
  }
  if (type === "slider") {
    const unit = typeof opts?.unit === "string" ? ` ${opts.unit}` : "";
    return `${answer}${unit}`;
  }
  if (type === "ordering") {
    return answer.split("|").map((s, i) => `${i + 1}. ${s}`).join("  ");
  }
  if (type === "matching") {
    return answer
      .split("|")
      .map((pair) => {
        const idx = pair.indexOf(":");
        return idx === -1 ? pair : `${pair.slice(0, idx)} → ${pair.slice(idx + 1)}`;
      })
      .join(", ");
  }
  if (type === "multi_select") {
    return answer.split("|").join(", ");
  }
  if (type === "true_false") {
    return answer.charAt(0).toUpperCase() + answer.slice(1);
  }
  return answer;
}

function getImageAttribution(options: unknown): { creditLine: string; licenseName: string } | null {
  if (!options || typeof options !== "object") return null;
  const attribution = (options as { imageAttribution?: unknown }).imageAttribution;
  if (!attribution || typeof attribution !== "object") return null;
  const { creditLine, licenseName } = attribution as { creditLine?: unknown; licenseName?: unknown };
  return typeof creditLine === "string" && typeof licenseName === "string" && creditLine && licenseName
    ? { creditLine, licenseName }
    : null;
}

// Originals live on upload.wikimedia.org; Wikimedia serves thumbnails from
// thumb.wikimedia.org since 2026. Mirrors the server's allow-list.
const WIKIMEDIA_IMAGE_HOSTNAMES = ["upload.wikimedia.org", "thumb.wikimedia.org"];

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
  return err && typeof err === "object" && "status" in err
    ? (err as { status: number }).status
    : null;
}

// ─── Shared styled button ─────────────────────────────────────────────────────
export function ActionBtn({
  onClick, disabled = false, pending = false, pendingLabel, bg, color, children,
}: {
  onClick?: () => void;
  disabled?: boolean;
  pending?: boolean;
  pendingLabel?: string;
  bg: string;
  color: string;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled || pending}
      className="w-full font-extrabold uppercase text-[15px] disabled:opacity-60"
      style={{
        height: 58, borderRadius: 14,
        background: bg, color,
        letterSpacing: ".08em",
        boxShadow: `0 10px 30px ${bg}55`,
        border: "none",
        cursor: disabled || pending ? "not-allowed" : "pointer",
      }}
    >
      {pending ? (
        <span className="flex items-center justify-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" /> {pendingLabel ?? "…"}
        </span>
      ) : children}
    </button>
  );
}

// ─── Multiple-choice question ─────────────────────────────────────────────────
export function MultipleChoiceQuestion({
  question, onSubmit, disabled, feedbackResult,
}: {
  question: Question;
  onSubmit: (a: string) => void;
  disabled: boolean;
  feedbackResult: FeedbackResult | null;
}) {
  const opts = question.options as { choices?: string[] } | null;
  const choices = opts?.choices ?? [];
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => { setSelected(null); }, [question.id]);

  const answered = !!feedbackResult;

  return (
    <div className="flex flex-col gap-[10px]">
      {choices.map((choice, i) => {
        const isLocked        = feedbackResult?.lockedAnswer === choice;
        const isCorrectChoice = isLocked &&  feedbackResult?.isCorrect;
        const isWrongChoice   = isLocked && !feedbackResult?.isCorrect;
        const isDimmed        = answered && !isLocked;
        const isSel           = !answered && selected === choice;

        let border   = "1px solid rgba(255,255,255,.12)";
        let bg       = "rgba(255,255,255,.04)";
        let badgeBg  = "transparent";
        let badgeBorder = "rgba(255,255,255,.3)";
        let badgeColor  = "#a3aec2";
        let glow     = "none";
        let trailing: React.ReactNode = null;

        if (isCorrectChoice) {
          border = "1px solid #00ddff"; bg = "rgba(0,221,255,.15)";
          badgeBg = "#00ddff"; badgeBorder = "#00ddff"; badgeColor = "#0a0510";
          glow = "0 0 22px rgba(0,221,255,.2)";
          trailing = <Check className="h-4 w-4 shrink-0" style={{ color: "#00ddff" }} />;
        } else if (isWrongChoice) {
          border = "1px solid #ff0080"; bg = "rgba(255,0,128,.15)";
          badgeBg = "#ff0080"; badgeBorder = "#ff0080"; badgeColor = "#ffffff";
          trailing = <X className="h-4 w-4 shrink-0" style={{ color: "#ff0080" }} />;
        } else if (isSel) {
          border = "1px solid #ff0080"; bg = "rgba(255,0,128,.12)";
          badgeBg = "#ff0080"; badgeBorder = "#ff0080"; badgeColor = "#ffffff";
        }

        return (
          <motion.button
            key={choice}
            initial={{ opacity: 0, x: -8 }}
            animate={{ opacity: isDimmed ? 0.45 : 1, x: 0 }}
            transition={{ delay: i * 0.05 }}
            disabled={disabled || answered}
            onClick={() => !disabled && !answered && setSelected(choice)}
            className="flex items-center gap-3 w-full text-left transition-colors duration-150 focus:outline-none"
            style={{
              borderRadius: 14, padding: "15px 16px",
              background: bg, border, boxShadow: glow,
              cursor: disabled || answered ? "default" : "pointer",
            }}
          >
            <span
              className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full text-[13px] font-bold"
              style={{ background: badgeBg, border: `1.5px solid ${badgeBorder}`, color: badgeColor }}
            >
              {CHOICE_LABELS[i]}
            </span>
            <span className="flex-1 font-semibold text-[15px] leading-snug">{choice}</span>
            {trailing}
          </motion.button>
        );
      })}

      {/* Confirm button (pre-answer only) */}
      {!answered && (
        <AnimatePresence>
          {selected && (
            <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
              <ActionBtn
                onClick={() => onSubmit(selected)}
                disabled={disabled}
                pending={disabled}
                pendingLabel={COPY.gameplay.pendingSubmitting}
                bg="#ff0080"
                color="#ffffff"
              >
                {COPY.gameplay.confirmSelected(selected)}
              </ActionBtn>
            </motion.div>
          )}
        </AnimatePresence>
      )}
    </div>
  );
}

// ─── Multi-select question ────────────────────────────────────────────────────
export function MultiSelectQuestion({
  question, onSubmit, disabled, feedbackResult,
}: {
  question: Question;
  onSubmit: (a: string) => void;
  disabled: boolean;
  feedbackResult: FeedbackResult | null;
}) {
  const opts = question.options as { choices?: string[] } | null;
  const choices = opts?.choices ?? [];
  const [selected, setSelected] = useState<string[]>([]);
  useEffect(() => { setSelected([]); }, [question.id]);

  const answered = !!feedbackResult;
  const lockedSet = answered
    ? new Set(feedbackResult!.lockedAnswer.split("|").map((s) => s.trim()).filter(Boolean))
    : new Set<string>();

  return (
    <div className="flex flex-col gap-[10px]">
      {!answered && (
        <p className="text-[12px] font-semibold uppercase" style={{ letterSpacing: ".15em", color: "#a3aec2" }}>
          {COPY.gameplay.hintSelectAll}
        </p>
      )}

      {choices.map((choice, i) => {
        const isLocked        = lockedSet.has(choice);
        const isCorrectChoice = answered && isLocked &&  feedbackResult!.isCorrect;
        const isWrongChoice   = answered && isLocked && !feedbackResult!.isCorrect;
        const isDimmed        = answered && !isLocked;
        const isSel           = !answered && selected.includes(choice);

        let border      = "1px solid rgba(255,255,255,.12)";
        let bg          = "rgba(255,255,255,.04)";
        let badgeBg     = "transparent";
        let badgeBorder = "rgba(255,255,255,.3)";
        let badgeColor  = "#a3aec2";
        let glow        = "none";
        let trailing: React.ReactNode = null;

        if (isCorrectChoice) {
          border = "1px solid #00ddff"; bg = "rgba(0,221,255,.15)";
          badgeBg = "#00ddff"; badgeBorder = "#00ddff"; badgeColor = "#0a0510";
          glow = "0 0 22px rgba(0,221,255,.2)";
          trailing = <Check className="h-4 w-4 shrink-0" style={{ color: "#00ddff" }} />;
        } else if (isWrongChoice) {
          border = "1px solid #ff0080"; bg = "rgba(255,0,128,.15)";
          badgeBg = "#ff0080"; badgeBorder = "#ff0080"; badgeColor = "#ffffff";
          trailing = <X className="h-4 w-4 shrink-0" style={{ color: "#ff0080" }} />;
        } else if (isSel) {
          border = "1px solid #00ddff"; bg = "rgba(0,221,255,.12)";
          badgeBg = "#00ddff"; badgeBorder = "#00ddff"; badgeColor = "#0a0510";
        }

        const toggle = () => {
          if (disabled || answered) return;
          setSelected((prev) =>
            prev.includes(choice) ? prev.filter((c) => c !== choice) : [...prev, choice],
          );
        };

        return (
          <motion.button
            key={choice}
            initial={{ opacity: 0, x: -8 }}
            animate={{ opacity: isDimmed ? 0.45 : 1, x: 0 }}
            transition={{ delay: i * 0.05 }}
            disabled={disabled || answered}
            onClick={toggle}
            className="flex items-center gap-3 w-full text-left transition-colors duration-150 focus:outline-none"
            style={{
              borderRadius: 14, padding: "15px 16px",
              background: bg, border, boxShadow: glow,
              cursor: disabled || answered ? "default" : "pointer",
            }}
          >
            <span
              className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full text-[13px] font-bold"
              style={{ background: badgeBg, border: `1.5px solid ${badgeBorder}`, color: badgeColor }}
            >
              {CHOICE_LABELS[i]}
            </span>
            <span className="flex-1 font-semibold text-[15px] leading-snug">{choice}</span>
            {trailing}
          </motion.button>
        );
      })}

      {/* Confirm button */}
      {!answered && (
        <AnimatePresence>
          {selected.length > 0 && (
            <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
              <ActionBtn
                onClick={() => onSubmit([...selected].sort().join("|"))}
                disabled={disabled}
                pending={disabled}
                pendingLabel={COPY.gameplay.pendingSubmitting}
                bg="#ff0080"
                color="#ffffff"
              >
                {COPY.gameplay.confirmSelections(selected.length)}
              </ActionBtn>
            </motion.div>
          )}
        </AnimatePresence>
      )}
    </div>
  );
}

// ─── Ordering question (drag-to-reorder) ─────────────────────────────────────
function SortableItem({
  id, label, index, answered, isCorrect,
}: {
  id: string;
  label: string;
  index: number;
  answered: boolean;
  isCorrect: boolean | null; // null = not answered yet
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id });

  let border   = "1px solid rgba(255,255,255,.12)";
  let bg       = "rgba(255,255,255,.04)";
  let numColor = "#a3aec2";

  if (answered && isCorrect === true) {
    border = "1px solid #00ddff"; bg = "rgba(0,221,255,.15)"; numColor = "#00ddff";
  } else if (answered && isCorrect === false) {
    border = "1px solid #ff0080"; bg = "rgba(255,0,128,.15)"; numColor = "#ff0080";
  }

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        borderRadius: 14,
        padding: "13px 16px",
        background: bg,
        border,
        display: "flex",
        alignItems: "center",
        gap: 10,
        cursor: answered ? "default" : isDragging ? "grabbing" : "grab",
        opacity: isDragging ? 0.7 : 1,
        userSelect: "none",
        // Without this a finger drag on a phone is taken by the browser as a
        // page scroll and the drag is cancelled before the row can move.
        touchAction: answered ? "auto" : "none",
      }}
      {...attributes}
      {...(!answered ? listeners : {})}
    >
      {/* Position number */}
      <span
        className="flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-full text-[13px] font-bold"
        style={{ background: "rgba(255,255,255,.06)", color: numColor }}
      >
        {index + 1}
      </span>
      <span className="flex-1 font-semibold text-[15px] leading-snug">{label}</span>
      {!answered && (
        <GripVertical className="h-4 w-4 shrink-0" style={{ color: "rgba(255,255,255,.3)" }} />
      )}
    </div>
  );
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

export function OrderingQuestion({
  question, onSubmit, disabled, feedbackResult, shuffleItems = false,
}: {
  question: Question;
  onSubmit: (a: string) => void;
  disabled: boolean;
  feedbackResult: FeedbackResult | null;
  /**
   * Player payloads arrive pre-arranged by the server (never the grading
   * order, identical for every player), so they render as-is. The host
   * play-along card receives the unredacted admin payload, whose items ARE
   * in grading order — it opts into a local shuffle so the question is not
   * presented pre-solved.
   */
  shuffleItems?: boolean;
}) {
  const opts    = question.options as { items?: string[] } | null;
  const correct = (opts?.items ?? []);

  const [items, setItems] = useState<string[]>(() => (shuffleItems ? shuffle(correct) : [...correct]));
  useEffect(() => { setItems(shuffleItems ? shuffle(correct) : [...correct]); }, [question.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const answered = !!feedbackResult;
  const lockedItems = answered
    ? feedbackResult!.lockedAnswer.split("|").map((s) => s.trim()).filter(Boolean)
    : null;

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (over && active.id !== over.id) {
      setItems((prev) => {
        const oldIdx = prev.indexOf(active.id as string);
        const newIdx = prev.indexOf(over.id as string);
        return arrayMove(prev, oldIdx, newIdx);
      });
    }
  };

  const displayItems = lockedItems ?? items;

  return (
    <div className="flex flex-col gap-[10px]">
      {!answered && (
        <p className="text-[12px] font-semibold uppercase" style={{ letterSpacing: ".15em", color: "#a3aec2" }}>
          {COPY.gameplay.hintArrangeOrder}
        </p>
      )}

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={displayItems} strategy={verticalListSortingStrategy}>
          <div className="flex flex-col gap-[8px]">
            {displayItems.map((item, i) => {
              const posCorrect = answered ? feedbackResult!.isCorrect : null;
              return (
                <SortableItem
                  key={item}
                  id={item}
                  label={item}
                  index={i}
                  answered={answered}
                  isCorrect={posCorrect}
                />
              );
            })}
          </div>
        </SortableContext>
      </DndContext>

      {!answered && (
        <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
          <ActionBtn
            onClick={() => onSubmit(items.join("|"))}
            disabled={disabled}
            pending={disabled}
            pendingLabel={COPY.gameplay.pendingSubmitting}
            bg="#ff0080"
            color="#ffffff"
          >
            {COPY.gameplay.btnLockInOrder}
          </ActionBtn>
        </motion.div>
      )}
    </div>
  );
}

// Simple normalize for positional comparison (no need for the full normalize() from grading)
function normalize_item(s: string) {
  return s.trim().toLowerCase();
}

// ─── True/false question ──────────────────────────────────────────────────────
export function TrueFalseQuestion({
  question, onSubmit, disabled, feedbackResult,
}: {
  question: Question;
  onSubmit: (a: string) => void;
  disabled: boolean;
  feedbackResult: FeedbackResult | null;
}) {
  const [selected, setSelected] = useState<"true" | "false" | null>(null);
  useEffect(() => { setSelected(null); }, [question.id]);

  const answered = !!feedbackResult;

  return (
    <div className="flex flex-col gap-[10px]">
      {(["true", "false"] as const).map((val, i) => {
        const isLocked        = feedbackResult?.lockedAnswer === val;
        const isCorrectChoice = isLocked &&  feedbackResult?.isCorrect;
        const isWrongChoice   = isLocked && !feedbackResult?.isCorrect;
        const isDimmed        = answered && !isLocked;
        const isSel           = !answered && selected === val;

        let border  = "1px solid rgba(255,255,255,.12)";
        let bg      = "rgba(255,255,255,.04)";
        let badgeBg = "transparent";
        let badgeBorder = "rgba(255,255,255,.3)";
        let badgeColor  = "#a3aec2";
        let trailing: React.ReactNode = null;

        if (isCorrectChoice) {
          border = "1px solid #00ddff"; bg = "rgba(0,221,255,.15)";
          badgeBg = "#00ddff"; badgeBorder = "#00ddff"; badgeColor = "#0a0510";
          trailing = <Check className="h-4 w-4 shrink-0" style={{ color: "#00ddff" }} />;
        } else if (isWrongChoice) {
          border = "1px solid #ff0080"; bg = "rgba(255,0,128,.15)";
          badgeBg = "#ff0080"; badgeBorder = "#ff0080"; badgeColor = "#ffffff";
          trailing = <X className="h-4 w-4 shrink-0" style={{ color: "#ff0080" }} />;
        } else if (isSel) {
          border = "1px solid #ff0080"; bg = "rgba(255,0,128,.12)";
          badgeBg = "#ff0080"; badgeBorder = "#ff0080"; badgeColor = "#ffffff";
        }

        return (
          <motion.button
            key={val}
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: isDimmed ? 0.45 : 1, scale: 1 }}
            transition={{ delay: i * 0.06 }}
            disabled={disabled || answered}
            onClick={() => !disabled && !answered && setSelected(val)}
            className="flex items-center gap-3 w-full text-left transition-colors duration-150 focus:outline-none"
            style={{
              borderRadius: 14, padding: "15px 16px",
              background: bg, border,
              cursor: disabled || answered ? "default" : "pointer",
            }}
          >
            <span
              className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full text-[13px] font-bold"
              style={{ background: badgeBg, border: `1.5px solid ${badgeBorder}`, color: badgeColor }}
            >
              {val === "true" ? "T" : "F"}
            </span>
            <span className="flex-1 font-semibold text-[15px]">
              {val === "true" ? COPY.gameplay.tfTrue : COPY.gameplay.tfFalse}
            </span>
            {trailing}
          </motion.button>
        );
      })}

      {!answered && (
        <AnimatePresence>
          {selected && (
            <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
              <ActionBtn
                onClick={() => onSubmit(selected)}
                disabled={disabled}
                pending={disabled}
                pendingLabel={COPY.gameplay.pendingSubmitting}
                bg="#ff0080"
                color="#ffffff"
              >
                {COPY.gameplay.confirmSelected(selected === "true" ? COPY.gameplay.tfTrue : COPY.gameplay.tfFalse)}
              </ActionBtn>
            </motion.div>
          )}
        </AnimatePresence>
      )}
    </div>
  );
}

// ─── Write-in question (unchanged logic, refreshed style) ─────────────────────
export function WriteInQuestion({
  question, onSubmit, disabled,
}: {
  question: Question;
  onSubmit: (a: string) => void;
  disabled: boolean;
}) {
  const [val, setVal] = useState("");
  useEffect(() => { setVal(""); }, [question.id]);
  return (
    <form className="flex flex-col gap-3"
      onSubmit={(e) => { e.preventDefault(); if (val.trim()) onSubmit(val.trim()); }}>
      <Input
        value={val}
        onChange={(e) => setVal(e.target.value)}
        placeholder={COPY.gameplay.answerPlaceholder}
        className="h-14 text-lg"
        disabled={disabled}
        autoFocus
        style={{
          background: "rgba(0,0,0,.35)",
          border: "2px solid rgba(255,255,255,.2)",
          borderRadius: 14,
          color: "#ffffff",
        }}
      />
      <ActionBtn
        onClick={() => { if (val.trim()) onSubmit(val.trim()); }}
        disabled={!val.trim() || disabled}
        pending={disabled}
        pendingLabel={COPY.gameplay.pendingSubmitting}
        bg="#ff0080"
        color="#ffffff"
      >
        {COPY.gameplay.btnLockItIn}
      </ActionBtn>
    </form>
  );
}

// ─── Image question (unchanged logic, refreshed style) ────────────────────────
export function ImageQuestion({
  question, onSubmit, disabled,
}: {
  question: Question;
  onSubmit: (a: string) => void;
  disabled: boolean;
}) {
  const [val, setVal] = useState("");
  const imageAttribution = getImageAttribution(question.options);
  const imageUrl = getSafeImageUrl(question.imageUrl);
  useEffect(() => { setVal(""); }, [question.id]);
  return (
    <div className="flex flex-col gap-4">
      {imageUrl && (
        <motion.div
          initial={{ opacity: 0, scale: 0.97 }}
          animate={{ opacity: 1, scale: 1 }}
          className="overflow-hidden rounded-xl border border-border/50 bg-background/60"
        >
          <img src={imageUrl} alt={COPY.gameplay.imageAlt}
            className="w-full max-h-80 object-contain" />
          {imageAttribution && (
            <p className="px-3 pb-2 pt-1 text-[11px] leading-snug text-muted-foreground">
              {COPY.gameplay.imageCredit
                .replace("{credit}", imageAttribution.creditLine)
                .replace("{license}", imageAttribution.licenseName)}
            </p>
          )}
        </motion.div>
      )}
      <form className="flex flex-col gap-3"
        onSubmit={(e) => { e.preventDefault(); if (val.trim()) onSubmit(val.trim()); }}>
        <Input
          value={val}
          onChange={(e) => setVal(e.target.value)}
          placeholder={COPY.gameplay.answerPlaceholderShort}
          className="h-14 text-lg"
          disabled={disabled}
          autoFocus
          style={{
            background: "rgba(0,0,0,.35)",
            border: "2px solid rgba(255,255,255,.2)",
            borderRadius: 14,
            color: "#ffffff",
          }}
        />
        <ActionBtn
          onClick={() => { if (val.trim()) onSubmit(val.trim()); }}
          disabled={!val.trim() || disabled}
          pending={disabled}
          pendingLabel={COPY.gameplay.pendingSubmitting}
          bg="#ff0080"
          color="#ffffff"
        >
          {COPY.gameplay.btnLockItIn}
        </ActionBtn>
      </form>
    </div>
  );
}

// ─── Image hotspot question (tap the correct spot) ────────────────────────────
export function ImageHotspotQuestion({
  question, onSubmit, disabled, feedbackResult,
}: {
  question: Question;
  onSubmit: (a: string) => void;
  disabled: boolean;
  feedbackResult: FeedbackResult | null;
}) {
  const [tap, setTap] = useState<{ x: number; y: number } | null>(null);
  const imageUrl = getSafeImageUrl(question.imageUrl);
  useEffect(() => { setTap(null); }, [question.id]);

  const answered   = !!feedbackResult;
  const playerTap  = answered
    ? (() => { const [x, y] = feedbackResult!.lockedAnswer.split(",").map(Number); return { x: x!, y: y! }; })()
    : tap;
  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (disabled || answered) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x    = ((e.clientX - rect.left) / rect.width)  * 100;
    const y    = ((e.clientY - rect.top)  / rect.height) * 100;
    setTap({ x: parseFloat(x.toFixed(2)), y: parseFloat(y.toFixed(2)) });
  };

  if (!imageUrl) return null;

  return (
    <div className="flex flex-col gap-4">
      {/* Tappable image container */}
      <div
        className="relative overflow-hidden rounded-xl"
        style={{
          border: "1px solid rgba(255,255,255,.12)",
          cursor: answered ? "default" : "crosshair",
          userSelect: "none",
        }}
        onClick={handleClick}
      >
        <img
          src={imageUrl}
          alt={COPY.gameplay.hotspotImageAlt}
          className="w-full block"
          style={{ maxHeight: 320, objectFit: "contain", display: "block" }}
          draggable={false}
        />

        {/* Player's tap marker (pink) */}
        {playerTap && (
          <div
            style={{
              position: "absolute",
              left: `${playerTap.x}%`,
              top:  `${playerTap.y}%`,
              transform: "translate(-50%, -100%)",
              pointerEvents: "none",
            }}
          >
            {/* Pin shape */}
            <svg width="28" height="36" viewBox="0 0 28 36">
              <circle cx="14" cy="14" r="12" fill="#ff0080" stroke="white" strokeWidth="2" />
              <polygon points="14,36 7,22 21,22" fill="#ff0080" />
            </svg>
          </div>
        )}

        {/* Single cyan pin when correct */}
        {answered && feedbackResult!.isCorrect && playerTap && (
          <div
            style={{
              position: "absolute",
              left: `${playerTap.x}%`,
              top:  `${playerTap.y}%`,
              transform: "translate(-50%, -100%)",
              pointerEvents: "none",
            }}
          >
            <svg width="28" height="36" viewBox="0 0 28 36">
              <circle cx="14" cy="14" r="12" fill="#00ddff" stroke="white" strokeWidth="2" />
              <polygon points="14,36 7,22 21,22" fill="#00ddff" />
              <text x="14" y="19" textAnchor="middle" fontSize="13" fontWeight="bold" fill="#0a0510">✓</text>
            </svg>
          </div>
        )}

        {/* Tap prompt overlay when no tap yet */}
        {!answered && !tap && (
          <div
            className="absolute inset-0 flex items-center justify-center"
            style={{ background: "rgba(0,0,0,.3)", pointerEvents: "none" }}
          >
            <p className="text-white font-bold text-[15px]" style={{ textShadow: "0 1px 4px rgba(0,0,0,.8)" }}>
              {COPY.gameplay.hintTapImage}
            </p>
          </div>
        )}
      </div>

      {/* Confirm button */}
      {!answered && tap && (
        <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
          <ActionBtn
            onClick={() => onSubmit(`${tap.x},${tap.y}`)}
            disabled={disabled}
            pending={disabled}
            pendingLabel={COPY.gameplay.pendingSubmitting}
            bg="#ff0080"
            color="#ffffff"
          >
            {COPY.gameplay.btnConfirmLocation}
          </ActionBtn>
        </motion.div>
      )}
    </div>
  );
}

// ─── Short response question (AI-graded free text) ────────────────────────────
export function ShortResponseQuestion({
  question, onSubmit, disabled, options,
}: {
  question: Question;
  onSubmit: (a: string) => void;
  disabled: boolean;
  options: { maxWords?: number } | null;
}) {
  const [val, setVal] = useState("");
  useEffect(() => { setVal(""); }, [question.id]);

  const maxWords = options?.maxWords ?? null;
  const wordCount = val.trim() === "" ? 0 : val.trim().split(/\s+/).length;
  const overLimit = maxWords !== null && wordCount > maxWords;

  return (
    <div className="flex flex-col gap-4">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => { e.preventDefault(); if (val.trim() && !overLimit) onSubmit(val.trim()); }}
      >
        <div className="relative">
          <textarea
            value={val}
            onChange={(e) => setVal(e.target.value)}
            placeholder={COPY.gameplay.answerPlaceholderMultiline}
            rows={3}
            disabled={disabled}
            autoFocus
            className="w-full resize-none rounded-[14px] p-4 text-[15px] leading-relaxed text-white placeholder-white/40 outline-none focus:ring-2"
            style={{
              background: "rgba(0,0,0,.35)",
              border: `2px solid ${overLimit ? "#ff0080" : "rgba(255,255,255,.2)"}`,
              transition: "border-color .15s",
            }}
          />
          {maxWords !== null && (
            <div
              className="absolute bottom-3 right-4 text-xs font-semibold tabular-nums"
              style={{ color: overLimit ? "#ff0080" : "rgba(255,255,255,.4)" }}
            >
              {wordCount}/{maxWords}
            </div>
          )}
        </div>

        <ActionBtn
          onClick={() => { if (val.trim() && !overLimit) onSubmit(val.trim()); }}
          disabled={!val.trim() || overLimit || disabled}
          pending={disabled}
          pendingLabel={COPY.gameplay.pendingGrading}
          bg="#ff0080"
          color="#ffffff"
        >
          {COPY.gameplay.btnSubmitAnswer}
        </ActionBtn>
      </form>
    </div>
  );
}

// ─── Slider question (numeric estimation) ─────────────────────────────────────
export function SliderQuestion({
  question, onSubmit, disabled, feedbackResult,
}: {
  question: Question;
  onSubmit: (a: string) => void;
  disabled: boolean;
  feedbackResult: FeedbackResult | null;
}) {
  const opts       = question.options as { min?: number; max?: number; step?: number; unit?: string } | null;
  const min        = opts?.min  ?? 0;
  const max        = opts?.max  ?? 100;
  const step       = opts?.step ?? 1;
  const unit       = opts?.unit ?? "";
  const initialVal = Math.round(((min + max) / 2) / step) * step;

  const [value, setValue] = useState(initialVal);
  useEffect(() => { setValue(Math.round(((min + max) / 2) / step) * step); }, [question.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const answered   = !!feedbackResult;

  const fmtVal = (v: number) => `${v.toLocaleString()}${unit ? ` ${unit}` : ""}`;

  return (
    <div className="flex flex-col gap-5">
      {/* Live value display */}
      {!answered && (
        <div className="text-center py-2">
          <span
            className="font-extrabold tabular-nums"
            style={{ fontSize: 52, color: "#ffe500", letterSpacing: "-.02em" }}
          >
            {value.toLocaleString()}
          </span>
          {unit && (
            <span className="ml-2 font-semibold text-[20px]" style={{ color: "#a3aec2" }}>
              {unit}
            </span>
          )}
        </div>
      )}

      {/* Active slider */}
      {!answered && (
        <div className="px-1">
          <Slider
            min={min}
            max={max}
            step={step}
            value={[value]}
            onValueChange={([v]) => v !== undefined && setValue(v)}
            className="w-full [&_[data-slot=range]]:bg-yellow-400 [&_[data-slot=thumb]]:border-yellow-400 [&_[data-slot=thumb]]:bg-yellow-400"
          />
          <div className="flex justify-between mt-2">
            <span className="text-[12px]" style={{ color: "#a3aec2" }}>{fmtVal(min)}</span>
            <span className="text-[12px]" style={{ color: "#a3aec2" }}>{fmtVal(max)}</span>
          </div>
        </div>
      )}

      {/* Confirm button */}
      {!answered && (
        <ActionBtn
          onClick={() => onSubmit(String(value))}
          disabled={disabled}
          pending={disabled}
          pendingLabel={COPY.gameplay.pendingSubmitting}
          bg="#ffe500"
          color="#0a0510"
        >
          {COPY.gameplay.submitValue(fmtVal(value), "")}
        </ActionBtn>
      )}
    </div>
  );
}

// ─── Matching board (unchanged logic, refreshed style) ────────────────────────
/** Deterministic Fisher–Yates shuffle so the order is stable across re-renders. */
function seededShuffle<T>(items: T[], seed: number): T[] {
  const out = [...items];
  let x = (seed * 9301 + 49297) % 233280 || 1;
  for (let i = out.length - 1; i > 0; i--) {
    x = (x * 9301 + 49297) % 233280;
    const j = Math.floor((x / 233280) * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export function MatchingBoard({
  question, onSubmit, disabled, shuffleRight = false,
}: {
  question: Question;
  onSubmit: (a: string) => void;
  disabled: boolean;
  /**
   * Shuffle the right-hand options. Players get server-shuffled columns; the
   * host's play-along card receives the unredacted pairs in grading order and
   * must shuffle them locally so the i-th option does not answer the i-th item.
   */
  shuffleRight?: boolean;
}) {
  const { leftItems, rightItems } = useMemo(() => {
    const opts = question.options as {
      pairs?: { left: string; right: string }[];
      leftItems?: string[];
      rightItems?: string[];
    } | null;
    const pairs = opts?.pairs ?? [];
    const rights = opts?.rightItems ?? pairs.map((pair) => pair.right);
    return {
      leftItems: opts?.leftItems ?? pairs.map((pair) => pair.left),
      rightItems: shuffleRight ? seededShuffle(rights, question.id) : rights,
    };
  }, [question.options, question.id, shuffleRight]);

  const [choices, setChoices] = useState<Record<string, string>>({});
  const allChosen = leftItems.length > 0 && leftItems.every((left) => choices[left]);

  const submit = () => {
    const answer = leftItems
      .map((left) => `${left}:${choices[left]}`)
      .sort((a, b) => a.localeCompare(b))
      .join("|");
    onSubmit(answer);
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">
        {COPY.gameplay.hintMatchBoard}
      </p>
      {leftItems.map((left) => (
        <div key={left} className="flex items-center gap-3">
          <div
            className="flex-1 rounded-md px-4 py-3 font-medium text-sm"
            style={{ background: "rgba(255,255,255,.06)", border: "1px solid rgba(255,255,255,.12)" }}
          >
            {left}
          </div>
          <span className="text-muted-foreground shrink-0">→</span>
          <Select
            value={choices[left] ?? ""}
            onValueChange={(v) => setChoices((c) => ({ ...c, [left]: v }))}
            disabled={disabled}
          >
            <SelectTrigger
              className={`flex-1 ${choices[left] ? "border-secondary/50 bg-secondary/5" : ""}`}
            >
              <SelectValue placeholder={COPY.gameplay.matchWithPlaceholder} />
            </SelectTrigger>
            <SelectContent>
              {rightItems.map((r) => (
                <SelectItem key={r} value={r}>{r}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ))}
      <ActionBtn
        onClick={submit}
        disabled={!allChosen || disabled}
        pending={disabled}
        pendingLabel={COPY.gameplay.pendingSubmitting}
        bg="#ff0080"
        color="#ffffff"
      >
        {COPY.gameplay.btnLockInMatches}
      </ActionBtn>
    </div>
  );
}

// ─── Main GamePlay ────────────────────────────────────────────────────────────

export default function GamePlay() {
  const params = useParams<{ id: string }>();
  const gameId = Number(params.id);
  const { user, logout } = useAuth();
  const userId = user?.id ?? 0;
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // ── Existing state ──
  // Feedback and locked answers are keyed by question id so moving between
  // questions never leaks one question’s result into another.
  // feedbackById holds this session's results until "Next" dismisses them;
  // lockedAnswerById keeps every answer submitted this session.
  const [feedbackById, setFeedbackById] = useState<Record<number, Feedback>>({});
  const questionStartRef = useRef<number>(Date.now());

  // ── New display state (UI only) ──
  const [lockedAnswerById, setLockedAnswerById] = useState<Record<number, string>>({});
  // Which question the player is looking at. Play is self-paced: until the
  // player navigates, the view defaults to the first unanswered question.
  const [view, setView] = useState<number | null>(null);

  // ── Skip (defer) state — client-side only, no server submission ──
  const [skippedIds, setSkippedIds] = useState<Set<number>>(new Set());
  const [skipConfirm, setSkipConfirm] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [kicked, setKicked] = useState(false);
  // Shown once after the last question is answered (matches mobile).
  const [completionModalVisible, setCompletionModalVisible] = useState(false);
  const completionAlertShownRef = useRef(false);

  // Web shares one cookie session between host and player. A host who joins
  // their own game must still get the redacted PLAYER payload mid-game, so
  // every request from this screen is marked as a player request (mobile
  // achieves the same with a separate player token).
  const playerRequest = useMemo(() => ({ headers: { "X-Trivia-Role": "player" } }), []);

  // Poll the game status as a fallback for a missed game:ended socket event,
  // matching the mobile player screen.
  const { data: game, isError: gameLoadError, error: gameError } = useGetGame(gameId, {
    query: { enabled: !!gameId, queryKey: getGetGameQueryKey(gameId), refetchInterval: 10000 },
    request: playerRequest,
  });

  // A Card Draw game is one card at a time, driven by the host: it has its
  // own live view below, and none of the self-paced loading or its socket.
  const isCardDraw = game?.playMode === "card_draw";

  const onGameEnded = () => {
    toast({ title: "🏆 Game over! Redirecting to results…" });
    setTimeout(() => setLocation(`/results/${gameId}`), 1500);
  };

  useGameSocket(isCardDraw ? null : gameId || null, {
    onAnswerSubmitted: ({ playerName }) => {
      queryClient.invalidateQueries({ queryKey: getListGameParticipantsQueryKey(gameId) });
      toast({
        title: `⚡ ${playerName} just answered`,
        duration: 2500,
      });
    },
    onGameEnded,
    onPlayerKicked: (p) => {
      if (p.userId === userId) setKicked(true);
    },
  });

  const cardDraw = useCardDrawPlayerSync(isCardDraw ? gameId || null : null, {
    onGameEnded,
    onPlayerKicked: (p) => {
      if (p.userId === userId) setKicked(true);
    },
  });

  const { data: questions, isError: questionsLoadError, error: questionsError } = useListGameQuestions(gameId, {
    query: { enabled: !!gameId && !isCardDraw, queryKey: getListGameQuestionsQueryKey(gameId), refetchInterval: 10000 },
    request: playerRequest,
  });
  const { data: myAnswers } = useListUserAnswers(gameId, userId, {
    query: { enabled: !!gameId && !!userId && !isCardDraw, queryKey: getListUserAnswersQueryKey(gameId, userId) },
    request: playerRequest,
  });
  const { data: participants } = useListGameParticipants(gameId, {
    query: { enabled: !!gameId && !isCardDraw, queryKey: getListGameParticipantsQueryKey(gameId), refetchInterval: 5000 },
    request: playerRequest,
  });

  const submitAnswer = useSubmitAnswer();

  // Poll fallback: if the game finished while the socket was disconnected,
  // the status poll above notices and moves the player on (matches mobile).
  useEffect(() => {
    if (game?.status === "completed") {
      setLocation(`/results/${gameId}`);
    }
  }, [game?.status, gameId, setLocation]);

  // Parity with mobile B3: surface load errors so the player is never stranded.
  const hasLoadError = gameLoadError || questionsLoadError;
  const loadErrorStatus = getErrorStatus(gameError) ?? getErrorStatus(questionsError);
  const signedOutRef = useRef(false);

  const sorted = useMemo(
    () => [...(questions ?? [])].sort((a, b) => a.orderIndex - b.orderIndex || a.id - b.id),
    [questions],
  );
  // The server's answer row per question; a userAnswer of "" is a skip.
  const answerById = useMemo(
    () => new Map((myAnswers ?? []).map((a) => [a.questionId, a] as const)),
    [myAnswers],
  );

  // The server sends every question of the game; play is self-paced.
  const lastIndex        = sorted.length - 1;
  // First question with no answer on record (-1 when every question has one).
  const firstOpenIndex   = sorted.findIndex((q) => !answerById.has(q.id));
  // viewIndex defaults to the first open question (or the last one when all
  // are answered) until the player navigates on their own.
  const viewIndex        = view ?? (firstOpenIndex >= 0 ? firstOpenIndex : Math.max(lastIndex, 0));
  const current          = sorted[viewIndex];
  const canGoForward     = !!current && viewIndex < lastIndex;
  const canGoBack        = sorted.length > 0 && viewIndex > 0;
  const currentImageUrl  = getSafeImageUrl(current?.imageUrl);
  const answeredCount    = (myAnswers ?? []).length;
  const total            = game?.questionCount ?? 0;
  // What the player has on record for the viewed question: this session's
  // submission first, then the server's answer row. "" is a skip.
  const sessionAnswer    = current ? lockedAnswerById[current.id] : undefined;
  const answerRow        = current ? answerById.get(current.id) : undefined;
  const viewAnswer       = sessionAnswer ?? answerRow?.userAnswer;
  const viewSkipped      = viewAnswer === "";
  const viewAnsweredReal = viewAnswer !== undefined && viewAnswer !== "";
  const feedback         = current ? feedbackById[current.id] ?? null : null;
  // Locked while this session's feedback is showing, or while viewing a real answer again.
  const lockedAnswer     = feedback ? (sessionAnswer ?? null) : viewAnsweredReal ? (viewAnswer as string) : null;
  // A skip records a blank (zero-point) answer; the player can come back to it
  // with Back and replace it with a real answer while the game is live.
  const canSkip          = canGoForward;

  const sortedParticipants = useMemo(
    () => [...(participants ?? [])].sort((a, b) => (b.totalScore ?? 0) - (a.totalScore ?? 0)),
    [participants],
  );
  const scoreFromAnswers = (myAnswers ?? []).reduce((sum, answer) => sum + answer.pointsEarned, 0);
  const myScore = Math.max(scoreFromAnswers, feedback?.totalScore ?? 0);
  const myRank = game?.status === "completed"
    ? sortedParticipants.findIndex((p) => p.userId === userId) + 1
    : 0;
  // Viewing an answered question again: rebuild the correct/wrong feedback from
  // the server's answer row. It never carries the correct answer.
  const viewFeedback: Feedback | null = feedback ?? (current && viewAnsweredReal && answerRow && answerRow.userAnswer !== ""
    ? {
        isCorrect: answerRow.isCorrect,
        pointsEarned: answerRow.pointsEarned,
        totalScore: scoreFromAnswers,
        questionId: current.id,
        questionType: current.questionType,
        factCheckUrl: current.factCheckUrl ?? null,
      }
    : null);
  const isReviewingAnswer = !feedback && viewFeedback !== null;

  // Start the timer when the VIEWED question becomes answerable (unanswered or
  // a skip the player came back to), not when the host releases a new one.
  const currentAnswerable = !!current && !feedback && !viewAnsweredReal;
  useEffect(() => {
    if (current?.id && currentAnswerable) questionStartRef.current = Date.now();
  }, [current?.id, currentAnswerable]);

  // Parity with mobile B3: a 401 on load means the session is no longer valid —
  // sign the player out and send them home. Fires once.
  useEffect(() => {
    if (hasLoadError && loadErrorStatus === 401 && !signedOutRef.current) {
      signedOutRef.current = true;
      void logout().finally(() => setLocation("/"));
    }
  }, [hasLoadError, loadErrorStatus, logout, setLocation]);

  const handleSubmit = (question: Question, userAnswer: string, isSkip = false) => {
    if ((!isSkip && !userAnswer.trim()) || submitAnswer.isPending) return;
    const timeTaken = ((Date.now() - questionStartRef.current) / 1000).toFixed(1);

    submitAnswer.mutate(
      { gameId, data: { questionId: question.id, userAnswer } },
      {
        onSuccess: (res) => {
          const result: Feedback = {
            isCorrect: res.isCorrect,
            pointsEarned: res.pointsEarned,
            totalScore: res.totalScore,
            timeTaken,
            questionId: question.id,
            questionType: question.questionType,
            factCheckUrl: question.factCheckUrl ?? null,
            feedback: (res as typeof res & { feedback?: string }).feedback,
          };
          setFeedbackById((prev) => ({ ...prev, [question.id]: result }));
          if (question.orderIndex === total - 1 && !completionAlertShownRef.current) {
            completionAlertShownRef.current = true;
            setCompletionModalVisible(true);
          }
          setLockedAnswerById((prev) => ({ ...prev, [question.id]: userAnswer })); // store for inline reveal
          // Pin the view: the default view follows the first unanswered
          // question, so without this the refetched answer rows would move
          // the player off the feedback they are reading.
          setView(viewIndex);
          queryClient.invalidateQueries({ queryKey: getListGameParticipantsQueryKey(gameId) });
          // Refresh the answer rows too, so a replaced skip and the score update at once.
          queryClient.invalidateQueries({ queryKey: getListUserAnswersQueryKey(gameId, userId) });
        },
        onError: (err: unknown) => {
          const status = err && typeof err === "object" && "status" in err ? (err as { status: number }).status : 0;
          if (status === 409) {
            // Already answered: resync and tell the player instead of moving on.
            queryClient.invalidateQueries({ queryKey: getListUserAnswersQueryKey(gameId, userId) });
            queryClient.invalidateQueries({ queryKey: getListGameQuestionsQueryKey(gameId) });
            toast({ variant: "destructive", title: COPY.gameplay.submitErrorTitle, description: COPY.gameplay.submitErrorBody });
            return;
          }
          const errData = err && typeof err === "object" && "data" in err ? (err as { data: unknown }).data : null;
          const apiMsg = errData && typeof errData === "object" && "error" in errData ? String((errData as { error: unknown }).error) : null;
          const errCode = errData && typeof errData === "object" && "code" in errData ? String((errData as { code: unknown }).code) : null;
          if (errCode === "content_filtered" && apiMsg) {
            toast({ variant: "destructive", title: apiMsg });
            return;
          }
          toast({ variant: "destructive", title: COPY.gameplay.submitErrorTitle, description: COPY.gameplay.submitErrorBody });
        },
      },
    );
  };

  const nextQuestion = () => {
    // Dismiss this question's feedback (its locked answer stays), refresh the
    // answer rows, and step forward when looking at an earlier question.
    if (current) {
      const dismissedId = current.id;
      setFeedbackById((prev) => {
        const rest = { ...prev };
        delete rest[dismissedId];
        return rest;
      });
    }
    queryClient.invalidateQueries({ queryKey: getListUserAnswersQueryKey(gameId, userId) });
    if (canGoForward) setView(viewIndex + 1);
  };

  const renderQuestion = (q: Question) => {
    // A skipped question has no answer to reveal inline — just lock it.
    const skipped = feedback?.questionId === q.id && lockedAnswer === "";
    const fr: FeedbackResult | null = viewFeedback?.questionId === q.id && !skipped && lockedAnswer !== null
      ? { isCorrect: viewFeedback.isCorrect, lockedAnswer }
      : null;
    // Locked while feedback shows, and whenever a real answer is on record.
    const sub = { question: q, disabled: submitAnswer.isPending || skipped || viewAnsweredReal };
    switch (q.questionType) {
      case "multiple_choice":
        return <MultipleChoiceQuestion {...sub} onSubmit={(a) => handleSubmit(q, a)} feedbackResult={fr} />;
      case "multi_select":
        return <MultiSelectQuestion {...sub} onSubmit={(a) => handleSubmit(q, a)} feedbackResult={fr} />;
      case "slider":
        return <SliderQuestion key={q.id} {...sub} onSubmit={(a) => handleSubmit(q, a)} feedbackResult={fr} />;
      case "ordering":
        return <OrderingQuestion key={q.id} {...sub} onSubmit={(a) => handleSubmit(q, a)} feedbackResult={fr} />;
      case "true_false":
        return <TrueFalseQuestion {...sub} onSubmit={(a) => handleSubmit(q, a)} feedbackResult={fr} />;
      case "matching":
        return <MatchingBoard key={q.id} {...sub} onSubmit={(a) => handleSubmit(q, a)} />;
      case "image_recognition":
        return <ImageQuestion {...sub} onSubmit={(a) => handleSubmit(q, a)} />;
      case "image_hotspot":
        return <ImageHotspotQuestion key={q.id} {...sub} onSubmit={(a) => handleSubmit(q, a)} feedbackResult={fr} />;
      case "short_response":
        return <ShortResponseQuestion {...sub} onSubmit={(a) => handleSubmit(q, a)} options={q.options as { maxWords?: number } | null} />;
      case "write_in":
        return <WriteInQuestion {...sub} onSubmit={(a) => handleSubmit(q, a)} />;
      default:
        return null;
    }
  };

  // Card Draw: the card in play, answered with this page's own controls. The
  // round id stands in for a question id, so a new card starts with a fresh,
  // empty control.
  const renderCardDrawInput = (round: CardDrawPlayerRound, onAnswer: (answer: string) => void, disabled: boolean) => {
    if (!round.question) return null;
    const q = { ...round.question, id: round.roundId, gameId } as unknown as Question;
    switch (round.question.questionType) {
      case "multiple_choice":
      // A prediction card's guess is one of its choices, picked the same way.
      case "prediction":
        return <MultipleChoiceQuestion key={round.roundId} question={q} disabled={disabled} onSubmit={onAnswer} feedbackResult={null} />;
      case "ordering":
        return <OrderingQuestion key={round.roundId} question={q} disabled={disabled} onSubmit={onAnswer} feedbackResult={null} />;
      case "write_in":
        return <WriteInQuestion key={round.roundId} question={q} disabled={disabled} onSubmit={onAnswer} />;
      default:
        return null;
    }
  };

  if (!user) return null;

  // Host removed this player — show a blocking screen.
  if (kicked) {
    return (
      <div className="min-h-[100dvh] flex flex-col items-center justify-center bg-[#060d17] text-center px-8 gap-5">
        <Ban size={56} style={{ color: "#ef4444" }} />
        <h1 className="text-2xl font-extrabold text-[#eef2f8]">{COPY.kick.removedTitle}</h1>
        <p className="text-[#9aa6bc] max-w-xs leading-relaxed">{COPY.kick.removedBody}</p>
        <button
          onClick={() => setLocation("/")}
          style={{
            height: 52,
            borderRadius: 14,
            background: "rgba(255,255,255,.08)",
            color: "#ffffff",
            border: "1px solid rgba(255,255,255,.14)",
            cursor: "pointer",
            padding: "0 32px",
            fontWeight: 700,
            fontSize: 14,
          }}
        >
          {COPY.results.backToLobby}
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh]">
      <div className="mx-auto max-w-6xl">
        <div className="grid gap-6 lg:grid-cols-[1fr_280px]">

          {/* ── Main question column ── */}
          {/* Card Draw keeps this column to the width of the phone. */}
          <div className={`px-[22px] pt-12 pb-16 space-y-5${isCardDraw ? " min-w-0" : ""}`}>

            {/* Back button + topic centre + report row */}
            <div className="flex items-center gap-3">
              <button
                onClick={() => {
                  // Confirm before leaving mid-game while questions are still open (matches mobile).
                  // Card Draw has nothing in progress on this phone to lose (matches mobile).
                  const unanswered = !isCardDraw && game?.status === "active" && total > 0 && answeredCount < total;
                  if (unanswered && !window.confirm(`${COPY.gameplay.leaveTitle}\n\n${COPY.gameplay.leaveBody}`)) return;
                  setLocation("/");
                }}
                className="flex items-center justify-center shrink-0"
                style={{
                  width: 36, height: 36, borderRadius: "50%",
                  background: "rgba(255,255,255,.08)", border: "none", cursor: "pointer",
                }}
                aria-label={COPY.results.backToLobby}
              >
                <ArrowLeft className="h-5 w-5 text-white" />
              </button>
              {total > 0 && (
                <div className="flex-1 text-center min-w-0 px-2">
                  <p
                    className="font-bold text-white truncate leading-tight"
                    style={{ fontSize: 15 }}
                  >
                    {game?.topic ?? '…'}
                  </p>
                  {!isCardDraw && (
                  <p
                    className="font-medium"
                    style={{ fontSize: 12, color: "#a3aec2", marginTop: 2 }}
                  >
                    {answeredCount}/{total} · {myScore} {COPY.gameplay.scorePtsSuffix}
                  </p>
                  )}
                </div>
              )}
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setReportOpen(true)}
                  className="flex items-center gap-1.5"
                  style={{
                    height: 28, borderRadius: 14,
                    padding: "0 10px",
                    background: "rgba(255,255,255,.06)",
                    border: "1px solid rgba(255,255,255,.10)",
                    cursor: "pointer",
                    color: "rgba(163,174,194,0.9)",
                    fontSize: 11,
                    fontWeight: 500,
                    whiteSpace: "nowrap",
                  }}
                  aria-label={COPY.report.button}
                  title={COPY.report.button}
                >
                  <Flag className="h-3 w-3 shrink-0" style={{ color: "rgba(163,174,194,0.9)" }} />
                  {COPY.report.button}
                </button>
              </div>
            </div>

            {/* Progress bar */}
            {total > 0 && !isCardDraw && (
              <div
                className="h-[6px] rounded-full overflow-hidden"
                style={{ background: "rgba(255,255,255,.10)" }}
              >
                <div
                  className="h-full rounded-full transition-all duration-700"
                  style={{
                    width: `${(answeredCount / total) * 100}%`,
                    background: "linear-gradient(90deg,#ff0080,#ffe500)",
                  }}
                />
              </div>
            )}

            {/* Question nav — "Q3 of 10" with Back/Forward through every question.
                Play is self-paced, so the player moves freely in both directions. */}
            {current && total > 0 && game?.status !== "completed" && (
              <div className="flex items-center gap-2 flex-wrap">
                <span
                  className="font-bold uppercase"
                  style={{ fontSize: 10, letterSpacing: ".12em", color: "#a3aec2" }}
                >
                  {COPY.gameplay.questionIndicator(viewIndex + 1, total)}
                </span>
                <button
                  type="button"
                  aria-label={COPY.hostPlayAlong.viewBackLabel}
                  disabled={!canGoBack}
                  onClick={() => canGoBack && setView(viewIndex - 1)}
                  className="h-6 w-6 flex items-center justify-center rounded-md cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed transition hover:brightness-125"
                  style={{ background: "rgba(255,255,255,.06)", border: "1px solid rgba(255,255,255,.12)", color: "#a3aec2" }}
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label={COPY.hostPlayAlong.viewForwardLabel}
                  disabled={!canGoForward}
                  onClick={() => canGoForward && setView(viewIndex + 1)}
                  className="h-6 w-6 flex items-center justify-center rounded-md cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed transition hover:brightness-125"
                  style={{ background: "rgba(255,255,255,.06)", border: "1px solid rgba(255,255,255,.12)", color: "#a3aec2" }}
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
                <span
                  className="font-bold uppercase"
                  style={{
                    fontSize: 10, letterSpacing: ".12em",
                    background: "rgba(255,229,0,.10)",
                    color: "#ffe500",
                    border: "1px solid rgba(255,229,0,.3)",
                    borderRadius: 8, padding: "5px 10px",
                  }}
                >
                  {COPY.gameplay.ptsLine(current.points)}
                </span>
              </div>
            )}

            {/* AnimatePresence wrapper */}
            <AnimatePresence mode="wait">
              {hasLoadError && loadErrorStatus !== 401 ? (
                <motion.div key="loaderror" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                  <div
                    className="rounded-[20px] p-10 text-center space-y-4"
                    style={{ background: "rgba(255,255,255,.04)", border: "1px solid rgba(255,255,255,.1)" }}
                  >
                    <Ban className="mx-auto h-12 w-12" style={{ color: "rgba(255,0,128,.6)" }} />
                    <h3 className="text-2xl font-bold">{COPY.gameplay.errorLoadTitle}</h3>
                    <p className="text-muted-foreground max-w-md mx-auto text-sm">
                      {COPY.gameplay.errorLoadBody}
                    </p>
                    <button
                      onClick={() => setLocation("/")}
                      className="font-bold px-8 text-[14px]"
                      style={{
                        height: 52, borderRadius: 14,
                        background: "rgba(255,255,255,.08)",
                        color: "#ffffff",
                        border: "1px solid rgba(255,255,255,.14)",
                        cursor: "pointer",
                      }}
                    >
                      {COPY.results.backToLobby}
                    </button>
                  </div>
                </motion.div>
              ) : !game ? (
                /* Until the game has loaded it is not known whether it has questions of its own. */
                <motion.div key="loading" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                  <p className="py-16 text-center text-sm text-muted-foreground" role="status">{COPY.common.loading}</p>
                </motion.div>
              ) : isCardDraw ? (
                <motion.div key="carddraw" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                  <CardDrawPlayer
                    sync={cardDraw}
                    gameStatus={game?.status}
                    imageUrl={getSafeImageUrl(cardDraw.snapshot?.round?.question?.imageUrl)}
                    renderInput={renderCardDrawInput}
                  />
                </motion.div>
              ) : total === 0 ? (
                <motion.div key="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                  <div
                    className="rounded-[20px] p-10 text-center space-y-4"
                    style={{ background: "rgba(255,255,255,.04)", border: "1px dashed rgba(255,255,255,.1)" }}
                  >
                    <Sparkles className="mx-auto h-12 w-12" style={{ color: "rgba(255,0,128,.5)" }} />
                    <h3 className="text-2xl font-bold">{COPY.gameplay.noQuestionsTitle}</h3>
                    <p className="text-muted-foreground max-w-md mx-auto text-sm">
                      {COPY.gameplay.noQuestionsBody}
                    </p>
                  </div>
                </motion.div>

              ) : current ? (
                <motion.div
                  key={current.id}
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -16 }}
                  transition={{ type: "spring", stiffness: 280, damping: 26 }}
                  className="space-y-5"
                >
                  {/* Came back to a skipped question — it can still be answered */}
                  {viewSkipped && !feedback && (
                    <p className="text-xs font-semibold" style={{ color: "#ffe500" }}>
                      {COPY.gameplay.skippedEarlier}
                    </p>
                  )}

                  {/* Question text */}
                  <h2
                    className="font-extrabold text-white break-words"
                    style={{ fontSize: 22, lineHeight: 1.22, letterSpacing: "-.01em" }}
                  >
                    {current.questionText}
                  </h2>

                  {/* Image (if present) */}
                  {currentImageUrl && current.questionType !== "image_recognition" && current.questionType !== "image_hotspot" && (
                    <div className="overflow-hidden rounded-xl border border-border/50 bg-background/60">
                      <img src={currentImageUrl} alt="" className="w-full max-h-60 object-contain" />
                    </div>
                  )}

                  {/* Answer choices */}
                  {renderQuestion(current)}

                  {/* Skip button — on any unanswered question with more to go */}
                  {!feedback && viewAnswer === undefined && canSkip && (
                    <button
                      onClick={() => setSkipConfirm(true)}
                      className="w-full text-center text-xs font-semibold transition hover:opacity-70"
                      style={{ color: "#8b7ea3", paddingTop: 4, paddingBottom: 2, background: "none", border: "none", cursor: "pointer" }}
                    >
                      {COPY.gameplay.skipBtn}
                    </button>
                  )}

                  {/* Hint / feedback footer */}
                  <AnimatePresence mode="wait">
                    {viewFeedback ? (
                      <motion.div
                        key="feedback"
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0 }}
                        className="space-y-3 pt-2"
                      >
                        {/* Viewing an earlier answer again — show what the player submitted */}
                        {isReviewingAnswer && viewAnswer && (
                          <p className="text-center text-sm" style={{ color: "#a3aec2" }}>
                            {COPY.results.yourAnswer}: {viewAnswer}
                          </p>
                        )}

                        {/* Compact stats row */}
                        <div className="flex items-center justify-center gap-3 flex-wrap">
                          <span
                            className="font-extrabold text-sm"
                            style={{ color: viewFeedback.isCorrect ? "#00ddff" : "#ff0080" }}
                          >
                            {lockedAnswer === ""
                              ? COPY.results.unanswered
                              : viewFeedback.isCorrect ? COPY.gameplay.feedbackCorrect : COPY.gameplay.feedbackWrong}{" "}
                            {COPY.gameplay.feedbackPointsLine(viewFeedback.pointsEarned)}
                          </span>
                          {viewFeedback.timeTaken !== undefined && (
                            <>
                              <span style={{ color: "#475569" }}>·</span>
                              <span className="text-sm text-muted-foreground">
                                {viewFeedback.timeTaken}{COPY.gameplay.feedbackSecondsSuffix}
                              </span>
                            </>
                          )}
                          <span style={{ color: "#475569" }}>·</span>
                          <span className="text-sm font-semibold" style={{ color: "#ffe500" }}>
                            {COPY.gameplay.feedbackTotalLabel} {viewFeedback.totalScore}
                          </span>
                          {isSafeFactCheckUrl(viewFeedback.factCheckUrl) && (
                            <>
                              <span style={{ color: "#475569" }}>·</span>
                              <a
                                href={viewFeedback.factCheckUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-xs text-muted-foreground hover:text-secondary underline underline-offset-2"
                              >
                                {COPY.gameplay.sourceLink}
                              </a>
                            </>
                          )}
                        </div>

                        {/* AI feedback for short_response (or any type that returns it) */}
                        {viewFeedback.feedback && (
                          <p
                            className="text-center text-sm italic"
                            style={{ color: "rgba(255,255,255,.7)" }}
                          >
                            {viewFeedback.feedback}
                          </p>
                        )}

                        {/* Advance CTA — hidden on the last question, where there is nothing to advance to */}
                        {canGoForward && (
                        <button
                          onClick={nextQuestion}
                          className="w-full font-extrabold uppercase text-[15px]"
                          style={{
                            height: 58, borderRadius: 14,
                            background: "#ffe500", color: "#0a0510",
                            letterSpacing: ".08em",
                            boxShadow: "0 10px 30px rgba(255,229,0,.4)",
                            border: "none", cursor: "pointer",
                          }}
                        >
                          {COPY.gameplay.feedbackNext}
                        </button>
                        )}
                      </motion.div>
                    ) : (
                      <motion.p
                        key="hint"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="text-center animate-pulse"
                        style={{ fontSize: 12, fontWeight: 500, color: "#8b7ea3" }}
                      >
                        {COPY.gameplay.clockHint}
                      </motion.p>
                    )}
                  </AnimatePresence>
                </motion.div>

              ) : game?.status === "completed" ? (
                /* All done */
                <motion.div
                  key="done"
                  initial={{ opacity: 0, scale: 0.92 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ type: "spring", stiffness: 280, damping: 24 }}
                >
                  <div
                    className="rounded-[20px] p-10 text-center space-y-5"
                    style={{
                      background: "rgba(255,229,0,.08)",
                      border: "1.5px solid rgba(255,229,0,.4)",
                    }}
                  >
                    <motion.div
                      initial={{ scale: 0.5, rotate: -10 }}
                      animate={{ scale: 1, rotate: 0 }}
                      transition={{ type: "spring", stiffness: 350, damping: 18 }}
                    >
                      <Trophy className="mx-auto h-16 w-16 text-accent" />
                    </motion.div>
                    <div>
                      <h2 className="text-3xl font-extrabold text-white">{COPY.gameplay.allDoneTitle}</h2>
                      <p className="text-lg mt-2">
                        <span className="font-bold text-accent">{COPY.gameplay.allDoneScore(myScore)}</span>
                        {myRank > 0 && (
                          <span className="text-muted-foreground">{COPY.gameplay.allDoneRank(myRank)}</span>
                        )}
                      </p>
                      <p className="text-muted-foreground text-sm mt-2 max-w-xs mx-auto">
                        {COPY.gameplay.allDoneSub}
                      </p>
                    </div>
                    <div className="flex gap-3 justify-center flex-wrap pt-2">
                      <button
                        onClick={() => setLocation(`/results/${gameId}`)}
                        className="font-extrabold uppercase text-[14px] px-8"
                        style={{
                          height: 52, borderRadius: 14,
                          background: "#ffe500", color: "#0a0510",
                          boxShadow: "0 8px 24px rgba(255,229,0,.4)",
                          border: "none", cursor: "pointer",
                          letterSpacing: ".06em",
                        }}
                      >
                        {COPY.gameplay.allDoneViewResults}
                      </button>
                      <button
                        onClick={() => setLocation("/")}
                        className="font-bold px-8 text-[14px]"
                        style={{
                          height: 52, borderRadius: 14,
                          background: "rgba(255,255,255,.08)",
                          color: "#ffffff",
                          border: "1px solid rgba(255,255,255,.14)",
                          cursor: "pointer",
                        }}
                      >
                        {COPY.results.backToLobby}
                      </button>
                    </div>
                  </div>
                </motion.div>
              ) : (
                <motion.div
                  key="waiting"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className="rounded-[20px] p-10 text-center space-y-4"
                  style={{ background: "rgba(255,255,255,.04)", border: "1px dashed rgba(255,255,255,.1)" }}
                >
                  <Sparkles className="mx-auto h-12 w-12" style={{ color: "rgba(0,221,255,.65)" }} />
                  <h3 className="text-2xl font-bold">{COPY.gameplay.waitingHostTitle}</h3>
                  <p className="text-muted-foreground max-w-md mx-auto text-sm">
                    {COPY.gameplay.waitingHostBody}
                  </p>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Skip-question confirmation overlay */}
          {skipConfirm && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
              <div className="absolute inset-0 bg-black/60" onClick={() => setSkipConfirm(false)} />
              <div
                className="relative w-full max-w-sm rounded-2xl p-6 shadow-2xl space-y-4"
                style={{ background: "#0f1724", border: "1px solid rgba(255,255,255,.1)" }}
              >
                <h3 className="font-extrabold text-white text-base">{COPY.gameplay.skipDialogTitle}</h3>
                <p className="text-sm leading-relaxed" style={{ color: "#9aa6bc" }}>
                  {COPY.gameplay.skipDialogBody}
                </p>
                <div className="flex gap-2 pt-1">
                  <button
                    onClick={() => setSkipConfirm(false)}
                    className="flex-1 py-2.5 rounded-xl text-sm font-semibold transition hover:brightness-110"
                    style={{ border: "1px solid rgba(255,255,255,.12)", color: "#9aa6bc", background: "transparent", cursor: "pointer" }}
                  >
                    {COPY.gameplay.skipDialogGoBack}
                  </button>
                  <button
                    onClick={() => {
                      if (current) {
                        setSkippedIds((prev) => new Set([...prev, current.id]));
                        handleSubmit(current, "", true);
                      }
                      setSkipConfirm(false);
                    }}
                    className="flex-1 py-2.5 rounded-xl text-sm font-bold transition hover:brightness-110"
                    style={{ background: "rgba(255,229,0,.15)", border: "1px solid rgba(255,229,0,.35)", color: "#ffe500", cursor: "pointer" }}
                  >
                    {COPY.gameplay.skipDialogConfirm}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ── Sidebar: live leaderboard (desktop only). Not in Card Draw: standings are on the host's screen. ── */}
          {!isCardDraw && (
          <aside className="hidden lg:block px-0 pt-12 pb-16 pr-6">
            <div
              className="sticky top-4 rounded-[20px] overflow-hidden"
              style={{ background: "rgba(255,255,255,.04)", border: "1px solid rgba(255,255,255,.1)" }}
            >
              <div className="px-5 py-4 border-b border-white/10">
                <p className="text-sm font-bold uppercase tracking-widest text-muted-foreground flex items-center gap-2">
                  <Trophy className="h-4 w-4 text-accent" /> {COPY.liveResults.standingsLabel}
                </p>
              </div>
              <div className="px-4 py-3 space-y-1">
                {sortedParticipants.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-4 text-center">{COPY.liveResults.noPlayers}</p>
                ) : (
                  sortedParticipants.map((p, i) => {
                    const isMe = p.userId === userId;
                    return (
                      <motion.div
                        key={p.id}
                        layout
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        className="flex items-center gap-3 rounded-lg px-3 py-2.5"
                        style={{
                          background: isMe ? "rgba(255,229,0,.08)" : "rgba(255,255,255,.03)",
                          boxShadow: isMe ? "inset 2px 0 0 #ffe500" : "none",
                        }}
                      >
                        <span className="w-5 text-center text-xs font-bold tabular-nums text-muted-foreground shrink-0">
                          {p.totalScore == null
                            ? "•"
                            : i === 0
                            ? <Crown className="h-3.5 w-3.5 text-accent mx-auto" />
                            : <span className="text-xs">{i + 1}</span>}
                        </span>
                        <span className="flex-1 min-w-0 truncate text-sm font-medium" style={{ color: isMe ? "#ffe500" : undefined }}>
                          {p.userName}
                          {isMe && <span className="text-[10px] ml-1 opacity-70">{COPY.results.youTag}</span>}
                        </span>
                        <span
                          className="font-bold tabular-nums text-sm shrink-0"
                          style={{ color: isMe ? "#ffe500" : "#a3aec2" }}
                        >
                          {p.totalScore ?? "—"}
                        </span>
                      </motion.div>
                    );
                  })
                )}
              </div>
            </div>
          </aside>
          )}

        </div>
      </div>
      <QuizCompleteModal open={completionModalVisible} onDismiss={() => setCompletionModalVisible(false)} />
      {reportOpen && (
        <ReportDialog
          gameId={gameId}
          questionId={current?.id}
          onClose={() => setReportOpen(false)}
        />
      )}
      <Footer />
    </div>
  );
}
