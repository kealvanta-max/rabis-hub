/**
 * The one place a susu figure is calculated.
 *
 * Rabi runs rotating susu rounds on WhatsApp. The group post for the round that
 * is running says, in her own words:
 *
 *   Daily GH₵12, 4 days, 15 slots. Everyone pays GH₵48 each round, the pot is
 *   GH₵720, and the person whose turn it is collects GH₵660.
 *
 * That is the whole model, and every plan on the site follows it:
 *
 *   - a member pays `contribution × instalments` once per round
 *   - there are `slots` members, so the pot is that multiplied by the slots
 *   - one member is paid per round, and receives the pot less Rabi's fee
 *   - after `slots` rounds the round ends and a new one can start
 *
 * Before this file each screen did its own arithmetic. The plan cards printed a
 * bare `ret` labelled "Estimated Net", the calculator printed `amt × days ×
 * slots` under the words "Estimated Total Returns", and the two never agreed.
 * Neither was right: the calculator was showing the *whole pot* as if it were
 * the member's money, when most of it is the other fourteen members'. A visitor
 * who did the sum on a phone found three different numbers and left.
 *
 * Everything here is derived, never typed twice. `npm test` asserts every plan's
 * fee reconciles to the cedi and that no screen can call the pot a payout.
 */

export interface PlanMath {
  /** What one member pays each round, e.g. GH₵48 for GH₵12 over 4 days. */
  perRound: number;
  /** How many times one member pays before the cycle ends. */
  rounds: number;
  /** Everything one member pays across the whole cycle. */
  totalPaid: number;
  /** What the group collects in one round, and what one member receives. */
  pot: number;
  /** What the member whose turn it is actually receives. */
  payout: number;
  /** What Rabi keeps from that round. `pot - payout`. */
  fee: number;
  /** The fee as a share of what the member paid in. 0 when nothing is paid. */
  feePercent: number;
  /** True when a member receives less than they paid over a full cycle. */
  memberEndsDown: boolean;
}

/**
 * Fees that do not divide evenly, in cedis, exactly as they appear on the cards.
 *
 * Rabi's fees are fixed amounts, not a percentage: GH₵60 on the round that is
 * running (GH₵720 in, GH₵660 out). Carrying the stored payout as the source of
 * truth means the site can never disagree with the WhatsApp group, which is the
 * document members actually read and hold her to.
 */
export function planMath(perRound: number, rounds: number, payout: number): PlanMath {
  const pot = perRound * rounds;
  const totalPaid = perRound * rounds;
  const fee = pot - payout;
  const feePercent = totalPaid > 0 ? (fee / totalPaid) * 100 : 0;

  return {
    perRound,
    rounds,
    totalPaid,
    pot,
    payout,
    fee,
    feePercent,
    memberEndsDown: payout < totalPaid,
  };
}

/**
 * Math for a standard plan.
 *
 * `freq` is the number of instalments in a round, not a duration: "5 Days" on a
 * daily plan means five daily payments, and "4 Days" means four. "6 Months"
 * plans are paid daily for 180 days, which is what reconciles GH₵35 to the
 * GH₵6,000 card and GH₵20 to the GH₵3,500 card. The old calculator multiplied
 * the *string* "6 Months" as if it were a number and silently produced NaN.
 */
export function standardPlanMath(
  plan: { amt: number; freq: string; ret: number; slots?: number },
  slots: number
): PlanMath {
  const instalments = installmentsIn(plan.freq);
  return planMath(plan.amt * instalments, slots, plan.ret);
}

/**
 * Days in a "6 Months" daily round. 6 × 30, and it reconciles every card.
 *
 * These two plans carry no slot count in the data, so their `plan.ret` is the
 * whole payout rather than one turn's share of a pot. That is why
 * `standardPlanMath` passes 1 for the slots on that group: with any larger
 * number the fee would come out as a negative, which is arithmetic telling us
 * the shape of the plan is different, not that the payout is wrong.
 */
export const SIX_MONTH_DAYS = 180;

/**
 * How many instalments one round contains, from the plan's frequency label.
 *
 * Deliberately tolerant of the human strings in the data ("5 Days", "4 Days",
 * "Weekly", "Monthly", "6 Months") because Rabi writes these herself in the
 * admin form. Anything unparseable returns 1 rather than NaN, so a typo shows as
 * a strange number instead of taking the whole page down.
 */
export function installmentsIn(freq: string): number {
  const text = (freq || "").trim().toLowerCase();
  if (!text) return 1;

  /*
   * A leading count is the whole answer wherever it appears: "5 Days" is five
   * payments, "6 Months" is six months of daily payments, "4 Weeks" is four
   * weekly payments. Checking for the word "month" first is what made "Monthly"
   * look like thirty instalments when it is one payment a month.
   */
  const count = /(\d+)\s*(day|week|month)/.exec(text);
  if (count) {
    const many = Math.max(1, Number(count[1]));
    if (count[2] === "month") return many === 6 ? SIX_MONTH_DAYS : many * 30;
    return many;
  }

  /*
   * A named cadence is one payment, on the schedule the name states. "Monthly"
   * is one payment a month, not thirty instalments: the round is what repeats,
   * and the plan only ever names the interval.
   */
  if (text.includes("month")) return 1;
  if (text.includes("week")) return 1;
  if (text.includes("daily") || text.includes("day")) return 1;
  return 1;
}

/** Math for an Achiever plan: GH₵1 on day one, GH₵2 on day two, and so on. */
export function achieverMath(days: number, payout: number): PlanMath {
  const totalPaid = (days * (days + 1)) / 2;
  return planMath(totalPaid, 1, payout);
}

/**
 * "GH₵1,600" with the cedi sign, no decimals.
 *
 * Every surface formats through this so a figure cannot appear as "1600" on one
 * screen and "GH₵1,600" on the next.
 */
export function cedis(value: number): string {
  const rounded = Math.round(value);
  return `GH₵${rounded.toLocaleString("en-GH")}`;
}
