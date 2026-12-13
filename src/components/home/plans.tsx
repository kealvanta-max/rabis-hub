"use client";

import React from "react";
import { plans, achieverTiers } from "@/lib/plans-data";
import {
  achieverMath,
  cedis,
  standardPlanMath,
  type PlanMath,
} from "@/lib/plan-math";
import { motion } from "framer-motion";
import Link from "next/link";
import { MoveRight } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import { useCustomPlans } from "@/hooks/use-custom-plans";

const PlanList = ({ plans, category }: { plans: any[]; category: string }) => {
  const { user } = useAuth();
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-6 p-2">
      {plans.map((plan) => {
        const href = user ? `/dashboard?addPlan=${plan.id}` : `/auth?mode=signup&planId=${plan.id}`;
        // The 6-month plans are a single payout with no member list, so any
        // slot count other than 1 turns their payout into a negative fee.
        const math = standardPlanMath(plan, plan.slots ?? (plan.freq === "6 Months" ? 1 : 10));

        return (
          <Link 
            key={plan.id} 
            href={href}
            className="block group"
          >
            <motion.div
              whileHover={{ scale: 1.03, y: -5 }}
              whileTap={{ scale: 0.98 }}
              transition={{ type: "spring", stiffness: 300, damping: 20 }}
              className="relative p-8 rounded-[2.5rem] bg-navy-dark/40 backdrop-blur-xl border border-white/5 hover:border-primary/40 transition-all duration-300 overflow-hidden shadow-lg hover:shadow-primary/20 cursor-pointer h-full"
            >
              <div className="absolute top-0 right-0 w-32 h-32 bg-primary/5 blur-[50px] rounded-full -translate-y-1/2 translate-x-1/2 opacity-0 group-hover:opacity-100 transition-opacity duration-700" />
              
              <div className="flex justify-between items-start mb-10">
                <div className="space-y-1">
                  <span className="text-[10px] text-primary/90 font-black uppercase tracking-[0.2em]">{category}</span>
                  <h4 className="text-xl font-bold text-white group-hover:text-primary transition-colors">{plan.name.replace(category, '').trim()}</h4>
                </div>
                {plan.slots && (
                  <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/5 border border-emerald-500/10">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    <span className="text-[9px] text-emerald-500 font-bold uppercase tracking-wider">{plan.slots} LEFT</span>
                  </div>
                )}
              </div>

              <div className="mb-10">
                <div className="flex items-baseline gap-2">
                  <span className="text-4xl font-bold font-display text-white italic">₵{plan.amt}</span>
                  <span className="text-gray-400 text-sm font-medium">/ {plan.freq === '5 Days' ? 'daily' : plan.freq.toLowerCase()}</span>
                </div>
                {/*
                  The arithmetic, on the card, so nobody has to trust a single
                  big number. "Estimated Net" was a bare figure with no inputs:
                  a member could not tell whether GH₵1,600 was what she pays,
                  what she receives, or what the group collects, and the
                  calculator printed a different figure again.
                */}
                <p className="mt-3 text-xs leading-relaxed text-gray-400">
                  {cedis(math.perRound)} each round for {math.rounds} rounds
                  <span className="mx-1.5 text-gray-600">·</span>
                  {math.rounds} members
                </p>
              </div>

              <div className="pt-8 border-t border-white/5 flex items-end justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-[9px] text-gray-400 font-black uppercase tracking-widest mb-1">You receive</p>
                  <p className="text-3xl font-display font-bold text-transparent bg-clip-text bg-gradient-to-r from-emerald-400 to-teal-500">
                    ₵{math.payout.toLocaleString()}
                  </p>
                  {/*
                    The fee is stated, not hidden inside a subtraction the
                    member has to do herself. GH₵60 is the fee on the round Rabi
                    is actually running, and a figure she can verify against her
                    own WhatsApp group is worth more than a smaller number she
                    cannot.
                  */}
                  <p className="mt-1 text-[11px] text-gray-400">
                    {cedis(math.totalPaid)} paid in total, {cedis(math.fee)} round fee
                  </p>
                </div>
                <div className="w-12 h-12 shrink-0 rounded-2xl bg-white/5 flex items-center justify-center group-hover:bg-primary transition-all duration-500">
                  <MoveRight className="w-5 h-5 text-gray-400 group-hover:text-navy-dark transition-colors" />
                </div>
              </div>
            </motion.div>
          </Link>
        );
      })}
    </div>
  );
};

const AchieverList = ({ tiers }: { tiers: any[] }) => {
  const { user } = useAuth();
  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-6 p-2">
      {tiers.map((tier) => {
        const planId = `achiever-${tier.days}`;
        const href = user ? `/dashboard?addPlan=${planId}` : `/auth?mode=signup&planId=${planId}`;
        const math = achieverMath(tier.days, tier.ret);

        return (
          <Link 
            key={tier.days} 
            href={href}
            className="block group"
          >
            <motion.div
              whileHover={{ scale: 1.03, y: -5 }}
              whileTap={{ scale: 0.98 }}
              transition={{ type: "spring", stiffness: 300, damping: 20 }}
              className="relative p-8 rounded-[2.5rem] bg-navy-dark/40 backdrop-blur-xl border border-white/5 hover:border-gold-accent/40 transition-all duration-300 overflow-hidden shadow-lg hover:shadow-gold-accent/20 cursor-pointer h-full"
            >
              <div className="absolute top-0 right-0 w-32 h-32 bg-gold-accent/5 blur-[50px] rounded-full -translate-y-1/2 translate-x-1/2 opacity-0 group-hover:opacity-100 transition-opacity duration-700" />
              
              <div className="flex justify-between items-start mb-10">
                <div className="space-y-1">
                  <span className="text-[10px] text-gold-accent/60 font-black uppercase tracking-[0.2em]">HIGH ACHIEVER</span>
                  <h4 className="text-xl font-bold text-white group-hover:text-gold-accent transition-colors">{tier.days} Days</h4>
                </div>
                <div className="w-2 h-2 rounded-full bg-gold-accent shadow-[0_0_10px_#FACC15]" />
              </div>

              <p className="text-lg font-medium text-gray-300 leading-snug mb-10">
                ₵1 Daily Increment. <br />
                <span className="text-sm text-gray-400 italic leading-relaxed">Start at ₵1, scale to ₵{tier.days}.</span>
              </p>

              <div className="pt-8 border-t border-white/5 flex items-end justify-between gap-4">
                <div className="min-w-0">
                  {/*
                    This said "Final Bonus", and a bonus implies something paid on
                    top. It is not: GH₵4,700 is what the member receives, and the
                    increments add up to GH₵5,050. Calling the smaller number a
                    bonus invites the one question a savings site cannot afford,
                    so the two figures are now printed together and the label
                    says receive.
                  */}
                  <p className="text-[9px] text-gray-400 font-black uppercase tracking-widest mb-1">You receive</p>
                  <p className="text-3xl font-display font-bold text-transparent bg-clip-text bg-gradient-to-r from-gold-accent to-yellow-600">
                    ₵{math.payout.toLocaleString()}
                  </p>
                  <p className="mt-1 text-[11px] text-gray-400">
                    {cedis(math.totalPaid)} paid in total, {cedis(math.fee)} round fee
                  </p>
                </div>
                <div className="w-12 h-12 shrink-0 rounded-2xl bg-white/5 flex items-center justify-center group-hover:bg-gold-accent transition-all duration-500">
                  <MoveRight className="w-5 h-5 text-gray-400 group-hover:text-navy-dark transition-colors" />
                </div>
              </div>
            </motion.div>
          </Link>
        );
      })}
    </div>
  );
};

export default function PlansSection() {
  const { user } = useAuth();
  const { customPlans } = useCustomPlans();
  const categories = [
    ...(customPlans.length > 0
      ? [
          {
            category: "Limited Offer",
            title: "New plans from Rabi",
            content: <PlanList plans={customPlans} category="Custom" />,
          },
        ]
      : []),
    {
      category: "Daily Starter",
      title: "Daily Savings Plans",
      content: <PlanList plans={plans.daily} category="Daily" />,
    },
    {
      category: "Steady Grower",
      title: "Weekly Savings Plans",
      content: <PlanList plans={plans.weekly} category="Weekly" />,
    },
    {
      category: "Big Dreamer",
      title: "6-Month Savings Plans",
      content: <PlanList plans={plans.months} category="6 Months" />,
    },
    {
      category: "High Achiever",
      title: "Incremental Savings",
      content: <AchieverList tiers={achieverTiers} />,
    },
    {
      category: "Long Term",
      title: "Monthly Savings Plans",
      content: <PlanList plans={plans.longterm} category="Monthly" />,
    },
  ];

  return (
    <section id="plans" aria-labelledby="plans-heading" className="py-28 bg-shader-gradient relative overflow-hidden">
      {/* Background Glows */}
      <div className="absolute top-0 right-0 w-[500px] h-[500px] bg-primary/20 blur-[120px] rounded-full -translate-y-1/2 translate-x-1/2 pointer-events-none" />
      <div className="absolute bottom-0 left-0 w-[500px] h-[500px] bg-gold/10 blur-[120px] rounded-full translate-y-1/2 -translate-x-1/2 pointer-events-none" />

      {/* Section Header */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mb-20 relative z-10">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-10">
          <div className="max-w-2xl">
            <motion.p
              whileInView={{ opacity: 1, x: 0 }}
              viewport={{ once: true }}
              className="text-primary text-xs font-black tracking-[0.3em] uppercase mb-5 flex items-center gap-4"
            >
              <span className="w-12 h-[1px] bg-primary/50"></span>
              Choose a savings round
            </motion.p>
            <motion.h2
              id="plans-heading"
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              className="font-display text-5xl md:text-6xl lg:text-7xl text-white mb-8 leading-[1.1] tracking-tight"
            >
              Pick the amount
              <br />
              <span className="gold-text-gradient italic">you can keep paying</span>
            </motion.h2>
          </div>
          <motion.div
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="md:max-w-xs pb-2"
          >
            {/*
              The one paragraph that makes the numbers make sense. A rotating
              susu pays one person per round, so the figure on the card is what
              she receives when her turn comes, not interest and not a return.
              Saying what the pot is removes the only question the cards could
              not answer: where the rest of the money goes.
            */}
            <p className="text-gray-400 text-lg leading-relaxed border-l-2 border-primary/20 pl-6">
              Everyone in a round pays the same amount. One person is paid each round, until everyone has had a turn.
              Each plan shows what you pay, what the round collects, and what you receive.
            </p>
          </motion.div>
        </div>
      </div>

      {/* Plan Categories */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10 space-y-24">
        {categories.map((cat, idx) => (
          <div key={idx} className="space-y-8">
            <div className="flex items-center gap-4">
              <div className="h-10 w-2 rounded-full bg-primary"></div>
              <div>
                <h3 className="text-3xl font-display font-bold text-white tracking-tight">{cat.category}</h3>
                <p className="text-gray-400 text-sm mt-1">{cat.title}</p>
              </div>
            </div>
            {cat.content}
          </div>
        ))}
      </div>

      {/* Final CTA Overlay */}
      <div className="max-w-7xl mx-auto px-4 text-center mt-24 relative z-10">
        <div className="inline-block p-[1px] rounded-full bg-gradient-to-r from-transparent via-primary/50 to-transparent">
          <Link
            href="/auth?mode=signup"
            className="group relative inline-flex items-center gap-4 px-14 py-6 text-xl font-bold rounded-full bg-navy-dark text-white border border-white/5 hover:border-primary/50 transition-all duration-500 overflow-hidden"
          >
            <span className="relative z-10 gold-text-gradient">Start Your Saving Plan</span>
            <MoveRight className="w-6 h-6 group-hover:translate-x-3 transition-transform text-primary relative z-10" />
            <div className="absolute inset-0 bg-primary/5 opacity-0 group-hover:opacity-100 transition-opacity duration-500" />
          </Link>
        </div>
        <motion.p
          initial={false}
          whileInView={{ opacity: 1 }}
          className="mt-8 text-gray-400 text-sm font-medium tracking-wide uppercase"
        >
          Contributions are recorded in your WhatsApp group. Rabi confirms each payment there.
        </motion.p>
      </div>
    </section>
  );
}

