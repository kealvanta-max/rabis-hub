import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

import { achieverTiers, plans } from "@/lib/plans-data";
import {
  SIX_MONTH_DAYS,
  achieverMath,
  cedis,
  installmentsIn,
  planMath,
  standardPlanMath,
} from "@/lib/plan-math";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

/**
 * The figures on the site are now derived, and these tests are what keeps them
 * derived.
 *
 * The bug this replaces: the plan cards printed a stored `ret` labelled
 * "Estimated Net", the calculator printed `amt × days × slots` labelled
 * "Estimated Total Returns", and the two disagreed by hundreds of cedis on the
 * same page. Rabi's own WhatsApp group post for the running round is the
 * authority, and it is GH₵12 daily for 4 days, 15 members, GH₵48 each, GH₵720
 * pot, GH₵660 payout. Everything below is anchored to that.
 */

describe("the round Rabi is actually running", () => {
  /*
   * Transcribed from her group post: "ROUND ONE", 15 names, symbols for paid and
   * next-to-receive, "MOMO NUMBER 0244990995". Her own example is GH₵12 daily
   * for four days; the list has fifteen members; the payout is GH₵660.
   */
  const round = planMath(12 * 4, 15, 660);

  it("reconciles to the cedi", () => {
    expect(round.perRound).toBe(48);
    expect(round.pot).toBe(720); // "everyone pays 720"
    expect(round.payout).toBe(660); // "everyone gets 660 instead of the 720"
    expect(round.fee).toBe(60);
    expect(round.rounds).toBe(15);
    expect(round.totalPaid).toBe(720);
  });

  it("is the plan already stored in the catalogue", () => {
    const stored = plans.daily.find((plan) => plan.id === "daily-12");
    expect(stored).toBeDefined();
    const math = standardPlanMath(stored!, stored!.slots ?? 10);
    expect(math.pot).toBe(720);
    expect(math.payout).toBe(660);
    expect(math.fee).toBe(60);
  });
});

describe("every standard plan reconciles", () => {
  /*
   * The 6-month plans carry no member list, so their payout is the whole plan
   * rather than one turn's share of a pot. 1 is the honest slot count for them;
   * anything larger makes the fee negative, which is the arithmetic saying the
   * plan has a different shape, not that the number is wrong.
   */
  const slotsFor = (plan: { freq: string; slots?: number }) =>
    plan.slots ?? (plan.freq === "6 Months" ? 1 : 10);

  const rows = Object.entries(plans).flatMap(([, items]) =>
    items.map((plan) => ({ plan, math: standardPlanMath(plan, slotsFor(plan)) }))
  );

  it("has a payout at or below what the round collects", () => {
    // A payout above the pot is money that does not exist.
    for (const { plan, math } of rows) {
      expect(math.pot, plan.id).toBeGreaterThanOrEqual(math.payout);
      expect(math.fee, plan.id).toBeGreaterThanOrEqual(0);
    }
  });

  it("never produces NaN, which the old string-based maths did", () => {
    for (const { plan, math } of rows) {
      for (const value of [math.perRound, math.pot, math.payout, math.fee, math.totalPaid]) {
        expect(Number.isFinite(value), plan.id).toBe(true);
      }
    }
  });

  it("has a fee smaller than or equal to the money the member paid", () => {
    for (const { plan, math } of rows) {
      expect(math.fee, plan.id).toBeLessThanOrEqual(math.totalPaid);
    }
  });

  it("keeps every fee under 15 percent of what the member pays", () => {
    /*
     * A rotating susu that takes more than a sixth of a member's money is not a
     * rate anybody can defend on a Ghanaian wage. The highest here is the GH₵6
     * plan at 11.1%, and GH₵60 on the running GH₵720 round is 8.3%.
     */
    for (const { plan, math } of rows) {
      expect(math.feePercent, plan.id).toBeLessThan(15);
    }
  });

  it("agrees with the stored payout figure to the cedi", () => {
    for (const { plan, math } of rows) {
      expect(math.payout, plan.id).toBe(plan.ret);
    }
  });
});

describe("frequency labels", () => {
  it("reads days as instalments, not as a duration", () => {
    expect(installmentsIn("4 Days")).toBe(4);
    expect(installmentsIn("5 Days")).toBe(5);
    expect(installmentsIn("20 Days")).toBe(20);
  });

  it("reads weekly and monthly as one instalment per round", () => {
    expect(installmentsIn("Weekly")).toBe(1);
    expect(installmentsIn("Monthly")).toBe(1);
  });

  it("expands a six month plan to daily instalments that reconcile the cards", () => {
    /*
     * This is the case the old calculator failed silently on. It multiplied the
     * string "6 Months" as a number, produced NaN, and printed nothing. GH₵35 a
     * day for 180 days is GH₵6,300, and the card says GH₵6,000.
     */
    expect(installmentsIn("6 Months")).toBe(SIX_MONTH_DAYS);

    /*
     * A 6-month plan is a single payout to one person, not a rotating round, so
     * the member pays the daily amount for every one of the 180 days and the fee
     * is the difference between that and the payout. Passed as one instalment
     * block here because there is no member list to divide by.
     */
    const monthly = plans.months.find((plan) => plan.id === "months-35")!;
    const math = planMath(monthly.amt * SIX_MONTH_DAYS, 1, monthly.ret);
    expect(math.totalPaid).toBe(6300);
    expect(math.payout).toBe(6000);
    expect(math.fee).toBe(300);
    expect(math.feePercent).toBeCloseTo(4.76, 1);

    const smaller = plans.months.find((plan) => plan.id === "months-20")!;
    const smallMath = planMath(smaller.amt * SIX_MONTH_DAYS, 1, smaller.ret);
    expect(smallMath.totalPaid).toBe(3600);
    expect(smallMath.fee).toBe(100);
  });

  it("degrades to one instead of NaN on anything unparseable", () => {
    for (const junk of ["", "Flexible", "—", "???"]) {
      expect(Number.isFinite(installmentsIn(junk))).toBe(true);
      expect(installmentsIn(junk)).toBe(1);
    }
  });
});

describe("achiever plans", () => {
  it("sums the increments rather than multiplying them", () => {
    // 1 + 2 + ... + 100 = 5,050, not 100 x 100.
    expect(achieverMath(100, 4700).totalPaid).toBe(5050);
    expect(achieverMath(200, 19000).totalPaid).toBe(20100);
    expect(achieverMath(300, 44000).totalPaid).toBe(45150);
  });

  it("records a fee on every tier", () => {
    for (const tier of achieverTiers) {
      const math = achieverMath(tier.days, tier.ret);
      expect(math.fee, `achiever-${tier.days}`).toBeGreaterThan(0);
      expect(math.payout, `achiever-${tier.days}`).toBe(tier.ret);
    }
  });
});

describe("copy that must never come back", () => {
  /*
   * Copy checks read JSX text and string literals, never comments.
   *
   * The comments in these two files name the phrases they replaced, because the
   * next person to touch them deserves to know why "Estimated Net" is gone. A
   * test that greps the raw file would force those explanations to be deleted,
   * which is the opposite of the point.
   */
  function visibleCopy(source: string): string {
    return source
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
      .replace(/^\s*\/\/.*$/gm, "")
      .replace(/<[^>]+>/g, " ");
  }

  it("no screen calls the pot a return, a projection, or a net figure", () => {
    /*
     * "Estimated Total Returns" labelled the whole pot as the member's money and
     * "Estimated Net" labelled a payout with no inputs. Both were removed
     * because both invited a visitor to believe a number that was not hers.
     */
    for (const file of ["src/components/home/calculator.tsx", "src/components/home/plans.tsx"]) {
      const copy = visibleCopy(read(file));
      for (const banned of [
        "Estimated Total Returns",
        "Estimated Net",
        "Final Bonus",
        "Wealth Projection",
      ]) {
        expect(copy, `${file} still shows ${banned}`).not.toContain(banned);
      }
    }
  });

  it("the calculator states the fee instead of hiding it", () => {
    const calculator = read("src/components/home/calculator.tsx");
    expect(calculator).toContain("round fee");
    expect(calculator).toContain("You pay each round");
    expect(calculator).toContain("The round collects");
    expect(calculator).toContain("You receive");
  });

  it("the calculator shows Rabi's real plans, not free range sliders", () => {
    // A slider up to GH₵200 a day and 50 slots invented rounds she has never run.
    const calculator = read("src/components/home/calculator.tsx");
    expect(calculator).not.toContain('type="range"');
    expect(calculator).toContain("plans[tab]");
  });

  it("does not print the collection number without saying who it belongs to", () => {
    const plans = read("src/components/home/plans.tsx");
    expect(plans).toContain("You receive");
    expect(plans).toContain("round fee");
  });
});

describe("one formatter", () => {
  it("prints cedis the same way everywhere", () => {
    expect(cedis(1600)).toBe("GH₵1,600");
    expect(cedis(720)).toBe("GH₵720");
    expect(cedis(0)).toBe("GH₵0");
  });
});
