import { Plus, X } from "lucide-react";
import { COPY } from "@workspace/copy";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Props = {
  choices: string[];
  onChange: (choices: string[]) => void;
};

const CHOICE_LABELS = ["A", "B", "C", "D", "E", "F"];

/**
 * The choices of a prediction question. There is no correct answer to mark:
 * players guess what the featured player picks, and the featured player
 * predicts the most popular guess.
 * The mobile twin is artifacts/mobile/components/admin/PredictionChoicesEditor.tsx.
 */
export function PredictionChoicesEditor({ choices, onChange }: Props) {
  return (
    <div className="space-y-3" data-testid="prediction-choices-editor">
      <Label>{COPY.questionEditor.specialist.prediction.choicesLabel}</Label>
      <p className="text-sm text-muted-foreground">{COPY.questionEditor.specialist.prediction.help}</p>
      <div className="space-y-2">
        {choices.map((choice, i) => (
          <div key={i} className="flex items-center gap-2">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-border text-sm font-bold text-muted-foreground">
              {CHOICE_LABELS[i]}
            </span>
            <Input
              value={choice}
              onChange={(e) => onChange(choices.map((existing, j) => (j === i ? e.target.value : existing)))}
              placeholder={COPY.questionEditor.choicePlaceholder(CHOICE_LABELS[i] ?? "")}
            />
            {choices.length > 2 && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="shrink-0"
                aria-label={COPY.questionEditor.removeChoice}
                onClick={() => onChange(choices.filter((_, j) => j !== i))}
              >
                <X className="h-4 w-4" />
              </Button>
            )}
          </div>
        ))}
      </div>
      {choices.length < 6 && (
        <Button type="button" variant="outline" size="sm" onClick={() => onChange([...choices, ""])}>
          <Plus className="mr-1 h-3.5 w-3.5" /> {COPY.questionEditor.addChoice}
        </Button>
      )}
    </div>
  );
}
