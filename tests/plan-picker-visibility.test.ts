import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import PlanPicker from "@/components/ui/plan-picker";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

/**
 * A member taps "High Achiever 200 Days" on the landing page and lands on
 * signup with `?planId=achiever-200`.
 *
 * The plan was carried correctly, and she could not see it. The tab strip froze
 * on "Daily" because `activeKey` was derived from `value` at mount, when `value`
 * is still empty: the signup page fills it from the query string in an effect
 * that has not run yet. With the wrong tab open, the summary looked for the
 * selected card inside *that* tab, found nothing, and told her
 * "Pick a plan above to continue" while a plan was in fact chosen.
 *
 * She then had to hunt through five tabs to prove her own choice had survived.
 */

const render = (value: string) =>
  renderToStaticMarkup(
    createElement(PlanPicker, { value, onChange: () => {}, customPlans: [] })
  );

/** Which category chip is pressed, read from the markup. */
function activeTab(html: string): string {
  // Each chip opens with `<button type="button" aria-pressed="..."` and its label
  // is the text after the opening tag. Splitting on "<button" leaves the
  // attributes attached, so the tag name itself is stripped before reading.
  for (const chunk of html.split("<button").slice(1)) {
    if (!chunk.includes('aria-pressed="true"')) continue;
    const label = chunk
      .slice(chunk.indexOf(">") + 1)
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return label.split(" ")[0];
  }
  return "none";
}

describe("the tab opens on the plan she chose", () => {
  it("opens Achiever for an achiever plan", () => {
    expect(activeTab(render("achiever-200"))).toBe("Achiever");
  });

  it("opens Weekly for a weekly plan", () => {
    expect(activeTab(render("weekly-150"))).toBe("Weekly");
  });

  it("opens Monthly for a long term plan", () => {
    expect(activeTab(render("monthly-600"))).toBe("Monthly");
  });

  it("opens 6 Months for a six month plan", () => {
    expect(activeTab(render("months-35"))).toBe("6");
  });

  it("opens Daily for a daily plan", () => {
    expect(activeTab(render("daily-12"))).toBe("Daily");
  });

  it("falls back to the first tab when nothing is chosen", () => {
    expect(activeTab(render(""))).toBe("Daily");
  });
});

describe("the confirmation banner names what she picked", () => {
  it("shows the achiever plan, not an empty state", () => {
    /*
     * The exact regression: with the Daily tab open, `selectedCard` was
     * undefined and this banner said there was no plan.
     */
    const html = render("achiever-200");
    expect(html).toContain("Your selected plan");
    expect(html).not.toContain("No plan chosen yet");
    expect(html).not.toContain("Pick a plan above to continue");
  });

  it("names the plan the way the card she tapped named it", () => {
    const html = render("achiever-200");
    // "Achiever 200D" is the label on the landing page card, so it is the label
    // that proves to her the same plan came across.
    expect(html).toContain("Achiever 200D");
    expect(html).toContain("(Achiever)");
    expect(html).toContain("GH₵19,000");
  });

  it("shows a real figure for a daily plan", () => {
    const html = render("daily-12");
    expect(html).toContain("Your selected plan");
    expect(html).toContain("GH₵660");
    expect(html).not.toContain("No plan chosen yet");
  });

  it("says so plainly when nothing is chosen", () => {
    const html = render("");
    expect(html).toContain("No plan chosen yet");
    expect(html).not.toContain("Your selected plan");
  });

  it("announces itself to a screen reader", () => {
    // A selection that appears silently is invisible to anybody not looking.
    expect(render("daily-12")).toContain('role="status"');
  });
});

describe("scrolling and tab state are wired, not merely intended", () => {
  const source = read("src/components/ui/plan-picker.tsx");

  it("scrolls the chosen card to the middle of the screen", () => {
    expect(source).toContain("scrollIntoView");
    expect(source).toContain('block: "center"');
  });

  it("scrolls once, so it does not fight the member's own scrolling", () => {
    expect(source).toContain("scrolledOnce");
    expect(source).toMatch(/if \(scrolledOnce\.current\) return;/);
  });

  it("respects a request for less motion", () => {
    expect(source).toContain("prefers-reduced-motion: reduce");
    expect(source).toContain('still ? "auto" : "smooth"');
  });

  it("derives the tab from the chosen plan instead of freezing it at mount", () => {
    // `useState(categoryForValue(value))` was the bug: the value is empty then.
    expect(source).not.toMatch(/useState\(\s*(?:\w*[cC]ategory|\w*Key)\s*\)/);
    expect(source).toContain("tappedKey ?? derivedKey");
  });

  it("finds the selected card in every category, not just the open one", () => {
    expect(source).toContain("for (const category of categories)");
  });

  it("gives the chosen card a state that cannot be missed", () => {
    expect(source).toContain("ring-2 ring-emerald-300");
    expect(source).toContain("scale-[1.02]");
    expect(source).toContain("shadow-");
  });

  it("aims the scroll ref at the selected card only", () => {
    expect(source).toContain("ref={isSelected ? selectedRef : undefined}");
  });
});

describe("the copy on a card no longer reads as one run-on sentence", () => {
  it("separates what she receives from who is in the round", () => {
    const html = render("daily-12");
    // "payout ... 15 slots" on one line read as a single sentence.
    expect(html).toContain("you receive");
    expect(html).toContain("15 members");
  });
});
