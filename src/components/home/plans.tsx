"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Check, MoveRight, Users } from "lucide-react";

import { achieverTiers, plans as catalogue } from "@/lib/plans-data";
import { cedis } from "@/lib/plan-math";
import { planFacts, type PlanFacts } from "@/lib/plan-facts";
import { useAuth } from "@/context/auth-context";
import { useCustomPlans } from "@/hooks/use-custom-plans";
import { cn } from "@/lib/utils";
import TiltCard from "@/components/motion/tilt-card";
import { RevealItem, ScrollReveal } from "@/components/motion/scroll-reveal";

/**
 * The pricing section, rebuilt around one idea: nobody reads eighteen cards.
 *
 * What shipped before was a wall. Every plan on the site appeared at once, under
 * five separate headings, inside cards that were 800 pixels tall and carried an
 * italic display price, a "LEFT" counter, a hover-only arrow and three lines of
 * arithmetic. A visitor arriving from WhatsApp on a phone scrolled past roughly
 * nine thousand pixels of options before she could compare two of them.
 *
 * Hick's law: decision time grows with the number of choices in front of you. So
 * one category is open at a time (three to seven plans), and the rest are one tap
 * away. The categories are the same five, in the same order, as the signup
 * picker, so this screen and that one describe the site the same way.
 *
 * Fitts's law: the card is the target. The whole card is the link, it is at least
 * 104 pixels tall, and the arrow is decoration rather than something to aim at.
 *
 * Doherty: the tap is acknowledged by the browser, not by a network round trip.
 * `next/link` prefetches the signup route in the viewport, and the pressed state
 * has no transition, so the press paints before anything is fetched.
 */

interface Category {
  key: string;
  label: string;
  hint: string;
  plans: PlanFacts[];
}

const LAST_PLAN_KEY = "rabis.lastPlan";

/** The plan she picked last time, so the site can offer it back to her. */
function rememberedPlan(): string {
  try {
    return window.localStorage.getItem(LAST_PLAN_KEY) ?? "";
  } catch {
    // Site data blocked. The cards still work, she simply gets no memory of it.
    return "";
  }
}

function categoriesFrom(custom: PlanFacts[]): Category[] {
  const group = (key: string, label: string, hint: string, ids: string[]): Category => ({
    key,
    label,
    hint,
    plans: ids.map((id) => planFacts(id)).filter((plan): plan is PlanFacts => Boolean(plan)),
  });

  const list: Category[] = [];

  if (custom.length > 0) {
    list.push({
      key: "custom",
      label: "From Rabi",
      hint: "Plans Rabi opened herself for this cycle.",
      plans: custom,
    });
  }

  list.push(
    group(
      "daily",
      "Daily",
      "Small money every day. The shortest way to a payout.",
      catalogue.daily.map((plan) => plan.id)
    ),
    group(
      "weekly",
      "Weekly",
      "One payment a week. The round most members run.",
      catalogue.weekly.map((plan) => plan.id)
    ),
    group(
      "achiever",
      "Achiever",
      "GH₵1 more every day. Longest cycles, largest payouts.",
      achieverTiers.map((tier) => `achiever-${tier.days}`)
    ),
    group(
      "months",
      "6 Months",
      "A small daily amount held for six months.",
      catalogue.months.map((plan) => plan.id)
    ),
    group(
      "longterm",
      "Monthly",
      "One larger payment a month, for members already saving.",
      catalogue.longterm.map((plan) => plan.id)
    )
  );

  return list;
}

function PlanCard({
  plan,
  href,
  category,
  selected,
  onSelect,
}: {
  plan: PlanFacts;
  href: string;
  category: string;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <Link
      href={href}
      onClick={onSelect}
      aria-current={selected ? "true" : undefined}
      /*
       * The whole card is the button. `active:` carries no transition duration,
       * so the pressed state is on screen within a frame of the finger landing.
       * That is the part of "instant" a network request cannot promise.
       */
      className={cn(
        "group relative flex min-h-[116px] flex-col justify-between gap-3 overflow-hidden rounded-2xl p-4 transition-colors duration-150 active:scale-[0.995] sm:p-5",
        selected
          ? "glass-emerald ring-2 ring-emerald-300 shadow-[0_0_0_3px_rgba(52,211,153,0.16),0_16px_36px_-18px_rgba(16,185,129,0.7)]"
          : "border border-white/10 bg-white/[0.04] hover:border-emerald-400/40 hover:bg-white/[0.07] active:border-emerald-300"
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-emerald-300/90">
            {category}
          </p>
          {plan.rising ? (
            <p className="mt-1 font-display text-2xl leading-none text-white">
              GH₵1 <span className="font-sans text-sm font-normal text-emerald-100/80">to</span>{" "}
              GH₵{plan.risingTo}
            </p>
          ) : (
            <p className="mt-1 font-display text-2xl leading-none text-white">
              {cedis(plan.amount)}
              <span className="font-sans text-sm font-normal text-emerald-100/80"> {plan.cadence}</span>
            </p>
          )}
        </div>

        {/*
         * Von Restorff: the chosen card is the only one in the set with a filled
         * badge. A member comparing three amounts can find hers again without
         * reading a word.
         */}
        <span
          className={cn(
            "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors",
            selected
              ? "border-emerald-300 bg-emerald-400 text-[#02160C]"
              : "border-white/25 text-transparent group-hover:border-emerald-300/60"
          )}
        >
          <Check className="h-3.5 w-3.5" strokeWidth={3} />
        </span>
      </div>

      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-emerald-100/75">You receive</p>
          <p className="font-display text-2xl leading-none text-emerald-300">{cedis(plan.payout)}</p>
        </div>
        {plan.members ? (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/10 px-2 py-1 text-xs text-emerald-100/75">
            <Users className="h-3 w-3" aria-hidden="true" />
            {plan.members} members
          </span>
        ) : null}
      </div>

      {/* The fee, stated. It used to live in 11 pixel grey inside a paragraph. */}
      <p className="text-xs leading-relaxed text-emerald-100/75">
        {cedis(plan.totalPaid)} paid in total, {cedis(plan.fee)} round fee
      </p>

      {selected && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -right-8 -top-8 h-20 w-20 rounded-full bg-emerald-400/25 blur-2xl"
        />
      )}
    </Link>
  );
}

export default function PlansSection() {
  const { user } = useAuth();
  const { customPlans } = useCustomPlans();
  const [tappedKey, setTappedKey] = useState<string | null>(null);
  const [picked, setPicked] = useState("");

  const custom: PlanFacts[] = useMemo(
    () =>
      customPlans
        .map((plan) => planFacts(plan.id, customPlans))
        .filter((plan): plan is PlanFacts => Boolean(plan)),
    [customPlans]
  );

  const categories = useMemo(() => categoriesFrom(custom), [custom]);

  /*
   * Read once, on the client. Doing it during render would put a different plan
   * into the server markup than into the browser's first paint, and React would
   * rebuild the grid.
   */
  useEffect(() => {
    setPicked(rememberedPlan());
  }, []);

  /*
   * The open tab follows the plan she is holding, until she taps a tab. Same
   * rule as the signup picker, for the same reason: the interesting thing is
   * usually not the first category in the list.
   */
  const holding = categories.find((category) => category.plans.some((plan) => plan.id === picked));
  const openCategory =
    categories.find((category) => category.key === tappedKey) ??
    holding ??
    categories.find((category) => category.key === "daily") ??
    categories[0];

  const select = (planId: string) => {
    setPicked(planId);
    try {
      window.localStorage.setItem(LAST_PLAN_KEY, planId);
    } catch {
      /* A blocked localStorage must not cost the member her choice. */
    }
  };

  return (
    <section
      id="plans"
      aria-labelledby="plans-heading"
      /* Clears the fixed header when an anchor link lands here. Lenis reads
         this too, so the glided scroll stops in the same place as a jump. */
      className="relative overflow-hidden scroll-mt-24 bg-shader-gradient py-16 sm:py-20"
    >
      {/* One soft light. The section used to carry three 500 pixel blooms with a
          120 pixel blur each, which cost a phone real paint time for a colour
          nobody could name. */}
      <div className="pointer-events-none absolute right-0 top-0 h-[420px] w-[420px] -translate-y-1/2 translate-x-1/3 rounded-full bg-primary/15 blur-[110px]" />

      <div className="relative z-10 mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
          <div className="max-w-xl">
            <p className="mb-3 flex items-center gap-3 text-xs font-semibold uppercase tracking-[0.24em] text-primary">
              <span className="h-px w-8 bg-primary/50" aria-hidden="true" />
              Choose a savings round
            </p>
            <h2
              id="plans-heading"
              className="font-display text-4xl leading-[1.08] tracking-tight text-white sm:text-5xl"
            >
              Pick the amount
              <br />
              <span className="gold-text-gradient italic">you can keep paying</span>
            </h2>
          </div>

          {/* The one paragraph that makes the numbers make sense. */}
          <p className="max-w-xs border-l-2 border-primary/25 pl-4 text-sm leading-relaxed text-emerald-50/90">
            Everyone in a round pays the same. One person is paid each round, until everyone has had a
            turn.
          </p>
        </div>

        <div
          className="no-scrollbar -mx-1 mt-8 flex gap-2 overflow-x-auto px-1 pb-1"
          role="tablist"
          aria-label="Plan categories"
        >
          {categories.map((category) => {
            const open = category.key === openCategory.key;
            const holdsPick = category.plans.some((plan) => plan.id === picked);
            return (
              <button
                key={category.key}
                type="button"
                role="tab"
                id={`plan-tab-${category.key}`}
                aria-selected={open}
                aria-controls={`plan-panel-${category.key}`}
                onClick={() => setTappedKey(category.key)}
                className={cn(
                  "flex min-h-[44px] shrink-0 items-center rounded-full px-4 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/70",
                  open
                    ? "bg-emerald-400 text-[#02160C]"
                    : "border border-white/15 text-emerald-50/80 hover:border-emerald-300/50 hover:text-white"
                )}
              >
                {category.label}
                {holdsPick && !open && (
                  <span className="ml-2 h-1.5 w-1.5 rounded-full bg-emerald-300" aria-hidden="true" />
                )}
              </button>
            );
          })}
        </div>

        <div
          key={openCategory.key}
          role="tabpanel"
          id={`plan-panel-${openCategory.key}`}
          aria-labelledby={`plan-tab-${openCategory.key}`}
          className="content-in mt-4"
        >
          <p className="mb-4 text-sm leading-relaxed text-emerald-50/85">{openCategory.hint}</p>

          {openCategory.plans.length === 0 ? (
            <p className="rounded-2xl border border-white/10 bg-white/[0.04] p-6 text-sm leading-relaxed text-emerald-50/85">
              No plans in this category right now.
            </p>
          ) : (
            <ScrollReveal
              key={`grid-${openCategory.key}`}
              className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
            >
              {openCategory.plans.map((plan) => (
                /*
                 * Tilt, one card at a time.
                 *
                 * Three cards across is the widest row on this page, and at that
                 * width a six degree lean is legible without any single card
                 * appearing to leave the row. `TiltCard` renders a plain div on
                 * touch, so the whole effect costs a phone nothing.
                 */
                <RevealItem key={plan.id}>
                  <TiltCard className="h-full">
                    <PlanCard
                      plan={plan}
                      category={openCategory.label}
                      selected={plan.id === picked}
                      onSelect={() => select(plan.id)}
                      href={
                        user ? `/dashboard?addPlan=${plan.id}` : `/auth?mode=signup&planId=${plan.id}`
                      }
                    />
                  </TiltCard>
                </RevealItem>
              ))}
            </ScrollReveal>
          )}
        </div>

        <div className="mt-10 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <Link
            href="/auth?mode=signup"
            className="group inline-flex min-h-[48px] items-center justify-center gap-3 rounded-full border border-emerald-300/40 bg-emerald-400/10 px-6 text-sm font-semibold text-emerald-100 transition-colors hover:bg-emerald-400/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/70"
          >
            Start a saving plan
            <MoveRight
              className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-1"
              aria-hidden="true"
            />
          </Link>
          <p className="text-sm leading-relaxed text-emerald-50/70">
            Contributions are recorded in your WhatsApp group. Rabi confirms each payment there.
          </p>
        </div>
      </div>
    </section>
  );
}
