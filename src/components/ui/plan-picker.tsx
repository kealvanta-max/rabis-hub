"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Sparkles, Users } from "lucide-react";
import { plans, achieverTiers, getPlanLabel, type CustomPlan } from "@/lib/plans-data";
import { achieverMath, cedis, standardPlanMath } from "@/lib/plan-math";
import { cn } from "@/lib/utils";

interface PlanPickerProps {
  value: string;
  onChange: (planId: string) => void;
  customPlans?: CustomPlan[];
}

interface PlanCard {
  id: string;
  amount: number;
  cadence: string;
  payout: number;
  slots?: number;
  note?: string;
  /** Derived from plan-math, so the summary cannot drift from the cards. */
  rounds: number;
  totalPaid: number;
  fee: number;
}

interface Category {
  key: string;
  label: string;
  hint: string;
  cards: PlanCard[];
}

const fromStandard = (items: { id: string; amt: number; freq: string; ret: number; slots?: number }[]) =>
  items.map((plan) => {
    const math = standardPlanMath(plan, plan.slots ?? (plan.freq === "6 Months" ? 1 : 10));
    return {
      id: plan.id,
      amount: plan.amt,
      cadence: plan.freq,
      payout: plan.ret,
      slots: plan.slots,
      rounds: math.rounds,
      totalPaid: math.totalPaid,
      fee: math.fee,
    };
  });

/**
 * Plan selection built for a phone screen in one hand.
 *
 * Instead of a 15-row native `<select>` the member picks a *category* (one tap)
 * and then a plan card (one tap). Every card shows the two numbers that matter:
 * what you pay, and what you receive.
 *
 * The member usually arrives here from a card she tapped on the landing page, so
 * the plan she chose is the most important thing on the screen. That used to be
 * invisible:
 *
 *   - `activeKey` was initialised from `value`, but `value` is still empty on the
 *     first render because the signup page sets it from `?planId=` in an effect.
 *     The tab froze on "Daily" for good.
 *   - with the wrong tab open, `selectedCard` looked only inside that tab's
 *     cards, so it came back undefined and the summary said "Pick a plan above
 *     to continue" while a plan was in fact chosen.
 *
 * Both are fixed by deriving the tab from `value` on every render and by
 * scrolling the chosen card into view once, on arrival.
 */
export default function PlanPicker({ value, onChange, customPlans = [] }: PlanPickerProps) {
  const categories = useMemo<Category[]>(() => {
    const list: Category[] = [
      {
        key: "daily",
        label: "Daily",
        hint: "Small daily contributions, paid out at the end of the cycle.",
        cards: fromStandard(plans.daily),
      },
      {
        key: "weekly",
        label: "Weekly",
        hint: "One payment a week, the most popular way to save.",
        cards: fromStandard(plans.weekly),
      },
      {
        key: "months",
        label: "6 Months",
        hint: "Lock in for six months and collect a bigger payout.",
        cards: fromStandard(plans.months),
      },
      {
        key: "longterm",
        label: "Monthly",
        hint: "Long-term members saving hundreds of cedis a month.",
        cards: fromStandard(plans.longterm),
      },
      {
        key: "achiever",
        label: "Achiever",
        hint: "Save GH₵1 more each day. The longest cycles pay the most.",
        cards: achieverTiers.map((tier) => {
          const math = achieverMath(tier.days, tier.ret);
          return {
            id: `achiever-${tier.days}`,
            amount: tier.days,
            cadence: `${tier.days} days`,
            payout: tier.ret,
            note: "GH₵1 increments per day",
            rounds: 1,
            totalPaid: math.totalPaid,
            fee: math.fee,
          };
        }),
      },
    ];

    if (customPlans.length > 0) {
      list.push({
        key: "custom",
        label: "Custom",
        hint: "Special plans created for this cycle by Rabi.",
        cards: customPlans.map((plan) => {
          /*
           * Only the name is guaranteed. A half-decided plan must still be
           * selectable, so absent figures degrade to "not stated" rather than
           * being invented.
           */
          const amt = Number(plan.amt) || 0;
          const ret = Number(plan.ret) || 0;
          const slots = Number(plan.slots) || 0;
          const priced = Boolean(amt && ret && slots);
          const math = priced ? standardPlanMath({ amt, freq: plan.freq || "Weekly", ret, slots }, slots) : null;
          return {
            id: plan.id,
            amount: amt,
            cadence: plan.freq || "Flexible",
            payout: ret,
            slots: plan.slots,
            note: plan.name,
            rounds: math?.rounds ?? 0,
            totalPaid: math?.totalPaid ?? 0,
            fee: math?.fee ?? 0,
          };
        }),
      });
    }

    return list;
  }, [customPlans]);

  /** The category the chosen plan lives in, or the first one. */
  const categoryForValue = useCallback(
    (id: string) =>
      categories.find((category) => category.cards.some((card) => card.id === id))?.key ??
      categories[0].key,
    [categories]
  );

  /*
   * `activeKey` is what the member last tapped. `null` means "follow the chosen
   * plan", which is the correct answer until she overrides it. Storing the tap
   * separately from the selection is what lets a tab change show other plans
   * without throwing away the plan she arrived with.
   */
  const [tappedKey, setTappedKey] = useState<string | null>(null);

  const derivedKey = categoryForValue(value);
  const activeKey = tappedKey ?? derivedKey;
  const active = categories.find((category) => category.key === activeKey) ?? categories[0];

  /*
   * The selected card is found across every category, not just the open one.
   * Looking inside `active` only was the second half of the bug: on the wrong tab
   * the summary reported no plan at all.
   */
  const selectedCard = useMemo(() => {
    for (const category of categories) {
      const match = category.cards.find((card) => card.id === value);
      if (match) return { card: match, category };
    }
    return null;
  }, [categories, value]);

  const selectedRef = useRef<HTMLButtonElement | null>(null);
  const scrolledOnce = useRef(false);

  /*
   * Bring the chosen card to the middle of the screen, once.
   *
   * Once, because this runs on arrival: repeating it on every render would fight
   * the member's own scrolling the moment she starts comparing plans. The guard
   * is a ref rather than state so it does not trigger a second render.
   *
   * `block: "center"` puts the card in the middle third of a phone screen, where
   * it is not hidden behind the sticky header or the bottom dock.
   */
  useEffect(() => {
    if (scrolledOnce.current) return;
    if (!value || !selectedRef.current) return;

    scrolledOnce.current = true;

    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    selectedRef.current.scrollIntoView({
      behavior: still ? "auto" : "smooth",
      block: "center",
    });
  }, [value]);

  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="block text-base font-semibold text-white">Choose a plan</h3>
        <span className="text-xs uppercase tracking-[0.14em] text-emerald-100/70">Step 1 of 3</span>
      </div>

      {/*
        The confirmation banner.
        
        It sits directly under the heading and above the tabs, so it is the first
        thing read after "Choose a plan" and it does not scroll away with the
        cards. Both halves matter: the figure she chose, and the category it came
        from, because the category is the part the tabs can misrepresent.
      */}
      {selectedCard ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-2xl border border-emerald-400/40 bg-emerald-500/[0.12] px-3.5 py-3"
        >
          <span
            aria-hidden="true"
            className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-400 text-[#02160C]"
          >
            <Check className="h-3 w-3" strokeWidth={3.5} />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-emerald-300">
              Your selected plan
            </p>
            {/*
              The plan's own name, so the banner says the same words as the card
              the member tapped on the landing page: "Achiever 200D", not
              "GH₵1 increments per day". A note describing the mechanic is not a
              name, and a member checking whether her choice survived needs to
              recognise it instantly.
            */}
            <p className="mt-0.5 text-sm font-semibold leading-snug text-white">
              {getPlanLabel(selectedCard.card.id, customPlans)}
              <span className="ml-1.5 font-normal text-emerald-200/80">
                ({selectedCard.category.label})
              </span>
            </p>
            <p className="mt-1 text-xs leading-relaxed text-emerald-50/85">
              {cedis(selectedCard.card.payout)} payout
              {selectedCard.card.totalPaid > 0 && (
                <> · {cedis(selectedCard.card.totalPaid)} paid in total, {cedis(selectedCard.card.fee)} round fee</>
              )}
            </p>
          </div>
        </div>
      ) : (
        <div
          role="status"
          className="flex items-start gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-3"
        >
          <span
            aria-hidden="true"
            className="mt-0.5 h-5 w-5 shrink-0 rounded-full border border-dashed border-white/30"
          />
          <p className="text-sm leading-relaxed text-emerald-50/85">
            No plan chosen yet. Pick one below and it will stay selected.
          </p>
        </div>
      )}

      {/* Category chips */}
      <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {categories.map((category) => {
          const isActive = category.key === active.key;
          // A quiet dot on the tab that holds her plan, so the tab strip itself
          // confirms which category she is in even when another tab is open.
          const holdsSelection =
            selectedCard?.category.key === category.key && category.key !== active.key;
          return (
            <button
              key={category.key}
              type="button"
              onClick={() => setTappedKey(category.key)}
              aria-pressed={isActive}
              className={cn(
                "relative flex min-h-[44px] shrink-0 items-center rounded-full px-4 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/70",
                isActive
                  ? "glass-emerald text-white"
                  : "border border-white/15 bg-white/[0.04] text-emerald-50/80 hover:text-white"
              )}
            >
              {category.label}
              {holdsSelection && (
                <span
                  aria-label="holds your selected plan"
                  className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-emerald-300 align-middle"
                />
              )}
            </button>
          );
        })}
      </div>

      <p className="text-sm leading-relaxed text-emerald-50/85">{active.hint}</p>

      {/* Plan cards */}
      <div className="grid grid-cols-2 gap-2.5">
        {active.cards.map((card) => {
          const isSelected = card.id === value;
          return (
            <button
              key={card.id}
              ref={isSelected ? selectedRef : undefined}
              type="button"
              onClick={() => onChange(card.id)}
              aria-pressed={isSelected}
              className={cn(
                "group relative flex min-h-[112px] flex-col justify-between overflow-hidden rounded-2xl p-3.5 text-left transition-colors duration-150 active:border-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:ring-offset-2 focus-visible:ring-offset-[#04120B]",
                isSelected
                  ? /*
                     * The selected state has to be unmistakable at a glance on a
                     * cheap phone in daylight: a solid emerald ring rather than a
                     * 60%-opacity hairline, a lifted scale, and a filled badge.
                     */
                    "glass-emerald scale-[1.02] ring-2 ring-emerald-300 shadow-[0_0_0_3px_rgba(52,211,153,0.18),0_10px_30px_-12px_rgba(16,185,129,0.65)]"
                  : "border border-white/10 bg-white/[0.045] hover:border-emerald-400/40 hover:bg-white/[0.07]"
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-display text-xl leading-none text-white">{cedis(card.amount)}</p>
                  <p className="mt-1 text-xs font-medium text-emerald-50/75">/ {card.cadence}</p>
                </div>
                <span
                  className={cn(
                    "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors",
                    isSelected
                      ? "border-emerald-300 bg-emerald-400 text-[#02160C]"
                      : "border-white/25 text-transparent group-hover:border-emerald-300/60"
                  )}
                >
                  <Check className="h-3.5 w-3.5" strokeWidth={3} />
                </span>
              </div>

              {/*
                These two labels used to sit on one line as "payout ... 15 slots",
                which read as a single sentence. They are independent facts now:
                what she receives, and how many people are in the round. The label
                comes before the figure, and the figure is no longer 10 pixel grey
                on near black.
              */}
              <div className="mt-3">
                <p className="text-xs text-emerald-50/75">you receive</p>
                <p className="font-display text-lg leading-none text-emerald-300">{cedis(card.payout)}</p>
              </div>

              <div className="mt-2 flex items-center justify-between text-xs text-emerald-50/70">
                {card.slots ? (
                  <span className="inline-flex items-center gap-1">
                    <Users className="h-3 w-3" aria-hidden="true" />
                    {card.slots} members
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1">
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    one cycle
                  </span>
                )}
              </div>

              {isSelected && (
                <span className="pointer-events-none absolute -right-6 -top-6 h-16 w-16 rounded-full bg-emerald-400/20 blur-xl" />
              )}
            </button>
          );
        })}
      </div>

      {/* The arithmetic behind the banner, kept below the cards */}
      <div
        className={cn(
          "rounded-2xl border px-4 py-3 text-xs transition-colors",
          selectedCard
            ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-50"
            : "border-white/10 bg-white/[0.03] text-emerald-50/80"
        )}
      >
        {selectedCard ? (
          <span className="leading-relaxed">
            <strong className="font-semibold">{cedis(selectedCard.card.amount)}</strong> every{" "}
            {selectedCard.card.cadence.toLowerCase()} for {selectedCard.card.rounds}{" "}
            {selectedCard.card.rounds === 1 ? "round" : "rounds"} → you receive{" "}
            <strong className="font-semibold">{cedis(selectedCard.card.payout)}</strong> when your turn
            comes.
            {selectedCard.card.totalPaid > 0 && (
              <span className="mt-1 block text-xs text-emerald-50/75">
                {cedis(selectedCard.card.totalPaid)} paid in total, {cedis(selectedCard.card.fee)} round
                fee.
              </span>
            )}
          </span>
        ) : (
          <span>Pick a plan above to continue.</span>
        )}
      </div>
    </div>
  );
}
