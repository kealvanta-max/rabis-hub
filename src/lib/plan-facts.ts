import { achieverTiers, allStandardPlans, getPlanLabel, type CustomPlan } from "./plans-data";
import { achieverMath, standardPlanMath } from "./plan-math";

/**
 * One plan, resolved to the numbers a member actually reads.
 *
 * The landing cards, the signup picker and the success screen all describe the
 * same plan, and each of them used to build its own view of it. That is how a
 * page ends up saying GH₵720 in one place and GH₵660 a screen later. `plan-math`
 * owns the arithmetic; this module owns the lookup, so a caller that only has a
 * plan id in a query string can get the same facts the card showed.
 */
export interface PlanFacts {
  id: string;
  /** The same words the landing card used, e.g. "Achiever 200D". */
  label: string;
  amount: number;
  cadence: string;
  /** What the member receives when her turn comes. */
  payout: number;
  totalPaid: number;
  fee: number;
  /** Members in the round. null for plans that do not publish one. */
  members: number | null;
  /** True for the GH₵1 rising increments, which have no fixed instalment. */
  rising: boolean;
  /** For a rising plan, the daily amount the cycle climbs to. Otherwise null. */
  risingTo: number | null;
}

export function planFacts(planId: string, customPlans: CustomPlan[] = []): PlanFacts | null {
  if (!planId) return null;

  if (planId.startsWith("achiever-")) {
    const days = Number(planId.replace("achiever-", ""));
    const tier = achieverTiers.find((entry) => entry.days === days);
    if (tier) {
      const math = achieverMath(tier.days, tier.ret);
      return {
        id: planId,
        label: getPlanLabel(planId, customPlans),
        amount: 1,
        cadence: `rising to GH₵${tier.days} a day`,
        payout: math.payout,
        totalPaid: math.totalPaid,
        fee: math.fee,
        members: null,
        rising: true,
        risingTo: tier.days,
      };
    }
  }

  const standard = allStandardPlans.find((plan) => plan.id === planId);
  if (standard) {
    const math = standardPlanMath(
      standard,
      standard.slots ?? (standard.freq === "6 Months" ? 1 : 10)
    );
    return {
      id: planId,
      label: getPlanLabel(planId, customPlans),
      amount: standard.amt,
      cadence:
        standard.freq === "Weekly"
          ? "a week"
          : standard.freq === "Monthly"
            ? "a month"
            : "a day",
      payout: math.payout,
      totalPaid: math.totalPaid,
      fee: math.fee,
      members: standard.slots ?? null,
      rising: false,
      risingTo: null,
    };
  }

  const custom = customPlans.find((plan) => plan.id === planId);
  if (custom) {
    const amt = Number(custom.amt) || 0;
    const ret = Number(custom.ret) || 0;
    const slots = Number(custom.slots) || 0;
    const priced = Boolean(amt && ret && slots);
    const math = priced
      ? standardPlanMath({ amt, freq: custom.freq || "Weekly", ret, slots }, slots)
      : null;
    return {
      id: planId,
      label: custom.name,
      amount: amt,
      cadence: custom.freq ? custom.freq.toLowerCase() : "on the schedule Rabi set",
      payout: ret,
      totalPaid: math?.totalPaid ?? 0,
      fee: math?.fee ?? 0,
      members: slots || null,
      rising: false,
      risingTo: null,
    };
  }

  return null;
}
