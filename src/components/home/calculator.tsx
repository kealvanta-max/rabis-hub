"use client";

import { useMemo, useState } from "react";
import { motion } from "framer-motion";

import { achieverTiers, plans } from "@/lib/plans-data";
import { achieverMath, cedis, standardPlanMath, type PlanMath } from "@/lib/plan-math";

/*
 * The payout calculator.
 *
 * It used to multiply contribution × days × slots and print the result under
 * "Estimated Total Returns". That figure is the whole pot: fifteen members'
 * money. A visitor read GH₵1,725 and reasonably concluded she would receive
 * GH₵1,725, while her plan card twenty pixels lower said GH₵1,600. Both numbers
 * on one page, neither labelled, is the fastest way to lose somebody who is
 * about to photograph her Ghana Card.
 *
 * It now shows Rabi's actual rounds and the three figures a member needs:
 * what she pays each round, what the round collects, and what she receives when
 * her turn comes. Somebody changing the sliders is no longer inventing a plan
 * that Rabi has never run, and the fee shown is the fee she charges.
 */

type Tab = "daily" | "weekly" | "months" | "longterm" | "achiever";

const TABS: { key: Tab; label: string }[] = [
  { key: "daily", label: "Daily" },
  { key: "weekly", label: "Weekly" },
  { key: "months", label: "6 Months" },
  { key: "longterm", label: "Monthly" },
  { key: "achiever", label: "Achiever" },
];

interface Choice {
  id: string;
  label: string;
  math: PlanMath;
}

function choicesFor(tab: Tab): Choice[] {
  if (tab === "achiever") {
    return achieverTiers.map((tier) => ({
      id: `achiever-${tier.days}`,
      label: `GH₵1 rising to GH₵${tier.days}`,
      math: achieverMath(tier.days, tier.ret),
    }));
  }

  return plans[tab].map((plan) => ({
    id: plan.id,
    label: `${cedis(plan.amt)} ${plan.freq === "Weekly" ? "a week" : plan.freq === "Monthly" ? "a month" : plan.freq.toLowerCase()}`,
    math: standardPlanMath(plan, plan.slots ?? (plan.freq === "6 Months" ? 1 : 10)),
  }));
}

export default function CalculatorSection() {
  const [tab, setTab] = useState<Tab>("daily");
  const choices = useMemo(() => choicesFor(tab), [tab]);
  const [picked, setPicked] = useState<string>("daily-12");

  /*
   * The selection is kept per tab but the value may not exist in the tab the
   * member just opened, so the first option of the current tab is the fallback
   * rather than an empty panel.
   */
  const selected = choices.find((choice) => choice.id === picked) ?? choices[0];
  const math = selected.math;

  return (
    <section id="calculator" className="relative scroll-mt-24 overflow-hidden bg-navy-dark py-24">
      <div className="pointer-events-none absolute left-1/2 top-1/2 h-[600px] w-[600px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary/10 blur-[100px]" />

      <div className="relative z-10 mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mb-14 text-center">
          <motion.p
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="mb-3 font-grotesk text-sm font-semibold uppercase tracking-widest text-primary"
          >
            Round totals
          </motion.p>
          <motion.h2
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="mb-6 font-display text-4xl text-white md:text-5xl lg:text-6xl"
          >
            See what you pay, <span className="gold-text-gradient">and what you receive</span>
          </motion.h2>
          <p className="mx-auto max-w-2xl text-base leading-relaxed text-gray-300">
            Pick a plan to see its three numbers. Everyone in the round pays the same, one member is paid each
            round, and Rabi&apos;s fee is taken from the pot before it is paid out.
          </p>
        </div>

        {/* Plan type */}
        <div className="mb-10 flex flex-wrap justify-center gap-2" role="tablist" aria-label="Plan type">
          {TABS.map((entry) => {
            const active = entry.key === tab;
            return (
              <button
                key={entry.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(entry.key)}
                className={`rounded-full px-5 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/70 ${
                  active
                    ? "bg-primary text-navy-dark shadow-lg"
                    : "border border-white/10 text-gray-300 hover:text-white"
                }`}
              >
                {entry.label}
              </button>
            );
          })}
        </div>

        <motion.div layout className="group relative mx-auto max-w-3xl">
          <div className="absolute -inset-1 rounded-[2rem] bg-gradient-to-r from-primary via-navy-light to-primary opacity-25 blur-md transition duration-1000 group-hover:opacity-50"></div>

          <div className="relative rounded-[2rem] border border-white/10 bg-navy-light/80 p-6 shadow-2xl backdrop-blur-xl md:p-10">
            {/* The plans that actually exist, not free-range sliders */}
            <div className="no-scrollbar -mx-1 mb-8 flex gap-2 overflow-x-auto px-1 pb-1">
              {choices.map((choice) => {
                const active = choice.id === selected.id;
                return (
                  <button
                    key={choice.id}
                    type="button"
                    onClick={() => setPicked(choice.id)}
                    aria-pressed={active}
                    className={`shrink-0 rounded-2xl border px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/70 ${
                      active
                        ? "border-emerald-400/40 bg-emerald-500/10 text-emerald-100"
                        : "border-white/10 bg-white/[0.03] text-gray-300 hover:text-white"
                    }`}
                  >
                    <span className="block text-sm font-semibold">{choice.label}</span>
                    <span className="mt-0.5 block text-[11px] text-gray-400">
                      {cedis(choice.math.payout)} at payout
                    </span>
                  </button>
                );
              })}
            </div>

            {/* The three numbers */}
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Figure
                label="You pay each round"
                value={cedis(math.perRound)}
                note={`${math.rounds} rounds in a cycle`}
              />
              <Figure
                label="The round collects"
                value={cedis(math.pot)}
                note={`${math.rounds} members, one paid each round`}
              />
              <Figure
                label="You receive"
                value={cedis(math.payout)}
                note={`${cedis(math.fee)} round fee`}
                highlight
              />
            </dl>

            {/*
              The one honest sentence about a rotating susu that most sites
              leave out. It follows from the three numbers above, so stating it
              costs nothing and not stating it costs the member's trust when she
              works it out after round one.
            */}
            <div className="mt-6 rounded-2xl border border-white/10 bg-black/20 px-4 py-3">
              <p className="text-xs leading-relaxed text-gray-400">
                Over a full cycle you pay in {cedis(math.totalPaid)} and receive {cedis(math.payout)} when your
                turn comes. The difference is Rabi&apos;s round fee.
              </p>
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}

function Figure({
  label,
  value,
  note,
  highlight = false,
}: {
  label: string;
  value: string;
  note: string;
  highlight?: boolean;
}) {
  return (
    <div
      className={`rounded-2xl border px-4 py-4 ${
        highlight ? "border-emerald-400/30 bg-emerald-500/10" : "border-white/10 bg-white/[0.03]"
      }`}
    >
      <dt className="text-[10px] font-black uppercase tracking-[0.14em] text-gray-400">{label}</dt>
      <dd
        className={`mt-1.5 font-display text-2xl font-bold md:text-3xl ${
          highlight
            ? "bg-gradient-to-r from-emerald-300 to-teal-400 bg-clip-text text-transparent"
            : "text-white"
        }`}
      >
        {value}
      </dd>
      <dd className="mt-1 text-[11px] leading-relaxed text-gray-400">{note}</dd>
    </div>
  );
}
