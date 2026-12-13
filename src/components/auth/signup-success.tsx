"use client";

import Link from "next/link";
import { ArrowRight, Check, MessageCircle, ShieldCheck } from "lucide-react";

import { cedis } from "@/lib/plan-math";
import { planFacts, type PlanFacts } from "@/lib/plan-facts";
import { useCustomPlans } from "@/hooks/use-custom-plans";

/**
 * What a member sees the moment her application reaches Rabi.
 *
 * Before this she got a toast that read "Account created! Your application is
 * under review." and was then thrown at the dashboard, where the first thing on
 * screen is a pending banner. So the largest moment in the product, the one a
 * person remembers and describes to a friend, was a notification that vanished
 * after four seconds on her way to a grey status page.
 *
 * Peak-end rule: people judge an experience by its strongest moment and its
 * ending, not by the average of everything in between. The strong moment is now
 * this screen: her name, the plan by the name she chose it by, the figure she
 * will receive, and three lines telling her exactly what happens next.
 *
 * It is rendered from local state, before any redirect, so it cannot be lost to a
 * slow network. Nothing on it claims the plan is active, because it is not: Rabi
 * still approves every member by hand. It says her application is in, which is
 * true, and what happens next.
 */

interface SignupSuccessProps {
  firstName: string;
  planId: string;
  /** Pre-loaded facts, so the screen has no lookup to fail on. */
  facts?: PlanFacts | null;
  onContinue?: () => void;
}

/**
 * A calm check, drawn rather than animated in a loop.
 *
 * The ring traces itself once, the tick follows it, and then the screen is still.
 * A confetti burst costs a canvas, a requestAnimationFrame loop and a library for
 * two seconds of novelty, on exactly the metered connection the member is using.
 *
 * The drawing is a CSS class, not an inline `style` prop: the production CSP sets
 * `style-src-attr 'none'`, which makes every React `style` attribute a silent
 * no-op on the deployed site. It would have looked correct here and done nothing
 * there. Both classes fall back to the finished state under
 * `prefers-reduced-motion`, in the stylesheet, so there is no hydration mismatch
 * to manage either.
 */
function SuccessMark() {
  return (
    <div className="relative mx-auto h-20 w-20" aria-hidden="true">
      <span className="absolute inset-0 rounded-full bg-emerald-400/20 blur-xl" />
      <svg viewBox="0 0 80 80" className="relative h-20 w-20" fill="none">
        <circle
          className="success-ring"
          cx="40"
          cy="40"
          r="35"
          stroke="rgba(52,211,153,0.35)"
          strokeWidth="3"
        />
        <path
          className="success-tick"
          d="M25 41.5 L36 52 L56 30"
          stroke="#34D399"
          strokeWidth="5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

export default function SignupSuccess({ firstName, planId, facts, onContinue }: SignupSuccessProps) {
  const { customPlans } = useCustomPlans();

  // The props are authoritative when the signup page already resolved them; the
  // lookup only covers the case where a custom plan arrived after the submit.
  const plan = facts ?? planFacts(planId, customPlans);

  return (
    <div className="text-center">
      {/* The live region announces the outcome once, politely, without stealing
          focus from the heading below. */}
      <p role="status" className="sr-only">
        Application sent. Rabi will review it and reply on WhatsApp.
      </p>

      <SuccessMark />

      <h2 className="mt-5 font-display text-2xl leading-tight text-white">
        You are in the queue, {firstName || "friend"}.
      </h2>
      <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-emerald-50/85">
        Your application reached Rabi. She reviews each one herself and replies on WhatsApp, usually
        within 24 hours.
      </p>

      {plan ? (
        <div className="mt-6 rounded-2xl border border-emerald-400/30 bg-emerald-500/10 p-4 text-left">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-emerald-300">
            What you asked for
          </p>
          <p className="mt-1 text-base font-semibold text-white">{plan.label}</p>
          <p className="mt-1 text-sm leading-relaxed text-emerald-50/85">
            {plan.rising ? (
              <>GH₵1 rising each day to GH₵{plan.risingTo}</>
            ) : (
              <>
                {cedis(plan.amount)} {plan.cadence}
              </>
            )}
            {" · "}
            <span className="font-semibold text-emerald-200">{cedis(plan.payout)}</span> when your
            turn comes
          </p>
          <p className="mt-1 text-xs leading-relaxed text-emerald-50/75">
            {cedis(plan.totalPaid)} paid in total, {cedis(plan.fee)} round fee
          </p>
        </div>
      ) : null}

      <div className="mt-6 space-y-2 text-left">
        {[
          {
            icon: ShieldCheck,
            title: "Rabi checks your Ghana Card",
            body: "Her own eyes, not a machine. If a photo is unclear she will ask for another one.",
          },
          {
            icon: MessageCircle,
            title: "You get a WhatsApp message",
            body: "She sends the group link there once your plan is approved. Keep the number you gave us.",
          },
          {
            icon: Check,
            title: "Your first payment starts the round",
            body: "Nothing is due until you are in the group and she has given you the round details.",
          },
        ].map(({ icon: Icon, title, body }) => (
          <div
            key={title}
            className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/[0.04] p-3"
          >
            <Icon className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-white">{title}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-emerald-50/80">{body}</p>
            </div>
          </div>
        ))}
      </div>

      <p className="mt-4 text-xs leading-relaxed text-emerald-50/70">
        Your contributions are not refundable once a round begins. Rabi answers on WhatsApp if you
        want to ask about this before you pay.
      </p>

      {onContinue ? (
        <button
          type="button"
          onClick={onContinue}
          className="mt-6 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-primary to-gold-accent px-6 text-sm font-semibold text-navy-dark transition-transform active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:ring-offset-2 focus-visible:ring-offset-[#04120B]"
        >
          Go to my dashboard
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </button>
      ) : (
        <Link
          href="/dashboard"
          className="mt-6 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-primary to-gold-accent px-6 text-sm font-semibold text-navy-dark transition-transform active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:ring-offset-2 focus-visible:ring-offset-[#04120B]"
        >
          Go to my dashboard
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      )}
    </div>
  );
}
