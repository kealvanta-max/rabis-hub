"use client";

import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Where the member is, said the way a checkout says it.
 *
 * The form has six screens now, five when this was written, and either way it
 * said "Step {n} of 5" beside a row of unlabelled grey segments. A row of
 * unlabelled segments is more counting than anyone does on a phone, and it never
 * told her what the next screen wanted, so the only way to find out was to go
 * there.
 *
 * Miller's law is the reason that count is wrong: a person holds about five to
 * nine things at once, and six unlabelled steps plus four filled fields plus a
 * document upload is past that. So the screens are presented as three chapters
 * with names, which is three things to hold, and the chapter is what the bar
 * measures.
 *
 * Goal-gradient is the reason it has a number at all: the closer a person
 * believes she is to finishing, the faster she moves. Naming the current chapter
 * ("Your documents") and stating what remains ("Almost there") does the work a
 * percentage bar cannot, because it tells her what is left rather than how much.
 */
const CHAPTERS = [
  { key: "details", label: "Your details", hint: "Name, number and plan" },
  { key: "documents", label: "Your documents", hint: "Ghana Card and selfie" },
  { key: "finish", label: "Finish", hint: "Location and confirm" },
] as const;

/** Which chapter a screen belongs to. */
export function chapterFor(step: number): 0 | 1 | 2 {
  // 1 identity, 2 plan, 3 documents, 4 face scan, 5 location, 6 confirmation.
  if (step <= 2) return 0;
  if (step <= 4) return 1;
  return 2;
}

export const TOTAL_STEPS = 6;

/** The line under the chapter name, written per chapter rather than per step. */
export function stageMessage(step: number): string {
  if (step === 1) return "Your name and number first. Next comes the plan.";
  if (step === 2) return "Pick the amount you can keep paying. It is already chosen for you.";
  if (step === 3) return "Halfway. Photograph the front and back of your Ghana Card.";
  if (step === 4) return "Your documents are in. One optional check left.";
  if (step === 5) return "Almost there. Confirm where you are.";
  return "Last screen. Check the details and send it to Rabi.";
}

export default function SignupProgress({ step }: { step: number }) {
  const current = chapterFor(step);

  return (
    <div className="mb-6">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-semibold text-white" aria-live="polite">
          Step {step} of {TOTAL_STEPS}
        </p>
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-emerald-300">
          {CHAPTERS[current].label}
        </p>
      </div>

      {/*
        Three segments, not five, and the three of them are named in the row
        below. A bar with no words on it says how far along she is; a bar with the
        three chapters on it says how much of the whole thing is left, which is
        the only thing anyone wants from a progress bar.

        The numbers above carry the same fact for a screen reader, so the strip
        itself is decorative.
      */}
      <div className="mt-2 flex gap-1.5" aria-hidden="true">
        {CHAPTERS.map((chapter, index) => (
          <div
            key={chapter.key}
            className={cn(
              "h-1.5 flex-1 rounded-full transition-colors duration-300",
              index < current
                ? "bg-emerald-400"
                : index === current
                  ? "bg-gradient-to-r from-emerald-400 to-emerald-400/30"
                  : "bg-white/10"
            )}
          />
        ))}
      </div>

      <div className="mt-2 flex justify-between gap-2" aria-hidden="true">
        {CHAPTERS.map((chapter, index) => (
          <span
            key={chapter.key}
            className={cn(
              "text-xs",
              index < current
                ? "text-emerald-300/80"
                : index === current
                  ? "font-semibold text-white"
                  : "text-emerald-50/60"
            )}
          >
            {chapter.label}
          </span>
        ))}
      </div>

      <p className="mt-2 text-xs leading-relaxed text-emerald-50/80">{stageMessage(step)}</p>
    </div>
  );
}

/**
 * A named checklist of the three chapters, for the confirmation screen.
 *
 * By the last screen the member has answered perhaps forty questions. This is the
 * one place that says what she finished, in three lines, so the end of a long
 * form is not a button press and a redirect.
 */
export function ChapterChecklist({ step }: { step: number }) {
  const current = chapterFor(step);
  return (
    <ul className="space-y-2">
      {CHAPTERS.map((chapter, index) => {
        const done = index < current;
        const active = index === current;
        return (
          <li key={chapter.key} className="flex items-start gap-2.5 text-sm">
            <span
              className={cn(
                "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-xs font-bold",
                done
                  ? "border-emerald-300 bg-emerald-400 text-[#02160C]"
                  : active
                    ? "border-emerald-300/60 text-emerald-200"
                    : "border-white/20 text-emerald-50/60"
              )}
            >
              {done ? <Check className="h-3 w-3" strokeWidth={3.5} /> : index + 1}
            </span>
            <span className={done ? "text-emerald-50/70" : "text-white"}>
              {chapter.label}
              <span className="block text-xs text-emerald-50/70">{chapter.hint}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
