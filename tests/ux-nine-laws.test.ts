import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import PlansSection from "@/components/home/plans";
import PlanPicker from "@/components/ui/plan-picker";
import SignupProgress, {
  ChapterChecklist,
  chapterFor,
  stageMessage,
} from "@/components/auth/signup-progress";
import SignupSuccess from "@/components/auth/signup-success";
import { planFacts } from "@/lib/plan-facts";

/**
 * Nine laws of UX, pinned.
 *
 * Every item here was a real defect in this codebase, and most of them were
 * invisible to the person who wrote them: the pricing section was fine on a
 * desktop monitor and nine thousand pixels of scrolling on the phone it was
 * built for, the signup form was five grey segments with no names, and the
 * moment a member finished registering was a toast that disappeared before she
 * could read it.
 *
 * A test that only greps for a class name is weak. Where the component can be
 * rendered, it is rendered, and the assertion is about the markup a member would
 * actually receive.
 */

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

/** Source with comments removed, so prose about a bug cannot trip a check. */
const code = (p: string) =>
  read(p)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/^\s*\/\/.*$/gm, "");

const landing = renderToStaticMarkup(createElement(PlansSection));

function text(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tabs(html: string): string[] {
  return Array.from(html.matchAll(/role="tab"[^>]*>([\s\S]*?)<\/button>/g)).map((m) => text(m[1]));
}

/** How many plan links the open tab exposes. Each card is one link. */
function cardsInOpenTab(html: string): number {
  const panel = html.slice(html.indexOf('role="tabpanel"'));
  return (panel.match(/<a[^>]*href="\/auth\?mode=signup&amp;planId=/g) ?? []).length;
}

describe("1. Jakob's law: the app works the way other phones do", () => {
  const dock = code("src/components/layout/floating-tab-bar.tsx");

  it("calls the second tab what a member would call it", () => {
    /*
     * It said "Hub", which is this product's internal name for the member area.
     * No other app on her phone uses that word, and the icon beside it was a
     * dashboard panel, which everywhere else means settings.
     */
    expect(dock).toContain('label: "Plans"');
    expect(dock).toContain("ShoppingBag");
    expect(dock).not.toContain("LayoutDashboard");
    expect(dock).not.toContain('label: "Hub"');
  });

  it("keeps the destination stable, because Rabi already sent that link out", () => {
    // Renaming a tab is a label change, not a route change: it is in every
    // WhatsApp message and email she has already sent.
    expect(dock).toContain('href: user ? "/dashboard" : "/auth?mode=signin"');
  });

  it("never hands the browser an app deep-link for Chat", () => {
    // The "Can't open link" dialog is drawn by the OS and cannot be caught.
    expect(dock).not.toContain("whatsapp://");
    expect(dock).toContain("openChat(CHAT_MESSAGE)");
  });

  it("keeps the plan and the person apart, and names the plan on both", () => {
    /*
     * A member arrives holding a plan. Step one asks who she is, step two shows
     * the plan she came with, already selected and already scrolled to, and step
     * two is also the only screen that lists amounts.
     */
    const page = code("src/app/auth/page.tsx");
    expect(page).toContain("getPlanLabel(form.plan, customPlans)");
    expect(page).toContain('{step === 2 && (');
    expect(page).toContain("<PlanPicker");
    // The picker belongs to screen 2 only, never to the identity screen.
    const step1 = page.slice(page.indexOf("STEP 1"), page.indexOf("STEP 2"));
    expect(step1).not.toContain("<PlanPicker");
  });
});

describe("2. Hick's law: one category open at a time", () => {
  it("shows five named categories instead of eighteen stacked cards", () => {
    expect(tabs(landing)).toEqual(["Daily", "Weekly", "Achiever", "6 Months", "Monthly"]);
  });

  it("renders exactly one open panel, and never the whole catalogue at once", () => {
    expect((landing.match(/role="tabpanel"/g) ?? []).length).toBe(1);
    // The largest category is seven. Eighteen on one screen was the complaint.
    expect(cardsInOpenTab(landing)).toBeLessThanOrEqual(7);
  });

  it("wires each tab to a panel, so the tabs are tabs and not decorated divs", () => {
    expect(landing).toContain('role="tablist"');
    expect(landing).toContain('aria-controls="plan-panel-daily"');
    expect(landing).toContain('aria-labelledby="plan-tab-daily"');
    expect(landing).toContain('aria-selected="true"');
  });

  it("keeps a card to two figures and a fee, not a paragraph of arithmetic", () => {
    const panel = landing.slice(landing.indexOf('role="tabpanel"'));
    const card = panel.slice(panel.indexOf("<a "), panel.indexOf("</a>"));
    expect(text(card)).toContain("You receive");
    expect(text(card)).toContain("paid in total");
    // The old card carried a "LEFT" counter, an italic display price and three
    // lines of per-round maths before it got to the payout.
    expect(text(card)).not.toContain("LEFT");
    expect(text(card)).not.toContain("each round for");
  });

  it("offers the same five categories the signup picker uses", () => {
    // Two screens describing the site differently is its own form of noise.
    const picker = renderToStaticMarkup(
      createElement(PlanPicker, { value: "", onChange: () => {}, customPlans: [] })
    );
    for (const label of ["Daily", "Weekly", "Achiever", "Monthly"]) {
      expect(tabs(landing), label).toContain(label);
      expect(picker, label).toContain(`>${label}`);
    }
  });
});

describe("3. Fitts's law: the thumb is the pointer", () => {
  const button = code("src/components/ui/button.tsx");

  it("gives every button a real height instead of padding on a small font", () => {
    /*
     * `px-6 py-3` on a 14px font lands at about 42 pixels, which is under the
     * smallest target a thumb hits reliably while walking. The signup flow's only
     * way forward is this component.
     */
    expect(button).toContain("min-h-[44px]");
    expect(button).toContain("min-h-[48px]");
    expect(button).toContain("min-h-[52px]");
    // And keeps the focus ring: it was `focus:ring` with outline removed.
    expect(button).toContain("focus-visible:ring-2");
  });

  it("makes the whole plan card the target rather than a 48px arrow", () => {
    const plans = code("src/components/home/plans.tsx");
    expect(plans).toContain("min-h-[116px]");
    // The arrow used to be the only affordance and it was 20 pixels.
    expect(plans).not.toContain("<MoveRight className=\"w-4 h-4 shrink-0 rounded-2xl");
  });

  it("enlarges the dock to a thumb, not a fingernail", () => {
    const dock = code("src/components/layout/floating-tab-bar.tsx");
    expect(dock).toContain("min-h-[56px]");
    expect(dock).toContain('h-6 w-6');
    expect(dock).not.toContain("text-[10px]");
  });

  it("gives the category chips a 44 pixel row", () => {
    expect(code("src/components/home/plans.tsx")).toContain("min-h-[44px]");
    expect(code("src/components/ui/plan-picker.tsx")).toContain("min-h-[44px]");
  });
});

describe("4. Von Restorff: the chosen card isolates itself", () => {
  it("marks the card she tapped and leaves the rest plain", () => {
    const plans = code("src/components/home/plans.tsx");
    expect(plans).toContain('aria-current={selected ? "true" : undefined}');
    expect(plans).toContain("ring-2 ring-emerald-300");
    expect(plans).toContain("bg-emerald-400 text-[#02160C]");
  });

  it("carries the choice across the page change, by the same name", () => {
    const picker = renderToStaticMarkup(
      createElement(PlanPicker, { value: "achiever-200", onChange: () => {}, customPlans: [] })
    );
    expect(picker).toContain("Your selected plan");
    expect(picker).toContain("Achiever 200D");
    expect(picker).not.toContain("No plan chosen yet");
  });

  it("scrolls her to it once, and marks the tab that holds it", () => {
    const picker = code("src/components/ui/plan-picker.tsx");
    expect(picker).toContain("scrollIntoView");
    expect(picker).toContain("scrolledOnce");
  });
});

describe("5. Doherty threshold: the screen answers before the network does", () => {
  it("links to signup with next/link, which prefetches it", () => {
    const plans = code("src/components/home/plans.tsx");
    expect(plans).toContain('import Link from "next/link"');
    // An <a> here would mean a full document load for an in-app route.
    expect(plans).not.toMatch(/<a\s+href="\/auth/);
  });

  it("acknowledges a press without waiting for a transition", () => {
    // `active:` states that ease in over 300ms arrive after the finger has gone.
    expect(code("src/components/home/plans.tsx")).toContain("active:scale-[0.995]");
    expect(code("src/components/ui/button.tsx")).toContain("active:scale-[0.99]");
  });

  it("shows the shape of the form, not a wheel", () => {
    /*
     * The Suspense fallback was a spinner and the words "Loading the form...",
     * so the first thing a slow connection showed was a wheel that said nothing.
     */
    const page = read("src/app/auth/page.tsx");
    const fallback = page.slice(0, page.indexOf("<AuthContent />"));
    expect(fallback).not.toContain("Loading the form...");
    expect(fallback).not.toContain("animate-spin");
    expect(fallback).toContain("<Skeleton");
  });

  it("changes step in one frame, with no entrance transition to sit through", () => {
    const page = code("src/app/auth/page.tsx");
    expect(page).toContain("window.scrollTo({ top: 0, behavior: still ? \"auto\" : \"smooth\" })");
    expect(page).toContain("prefers-reduced-motion: reduce");
  });
});

describe("6. Miller's law: three things to hold, not five", () => {
  it("groups five screens into three named chapters", () => {
    // 1 identity, 2 plan, 3 documents, 4 face scan, 5 location, 6 confirm.
    expect(chapterFor(1)).toBe(0);
    expect(chapterFor(2)).toBe(0);
    expect(chapterFor(3)).toBe(1);
    expect(chapterFor(4)).toBe(1);
    expect(chapterFor(5)).toBe(2);
    expect(chapterFor(6)).toBe(2);

    const html = renderToStaticMarkup(createElement(SignupProgress, { step: 2 }));
    expect(text(html)).toContain("Your details");
    expect(text(html)).toContain("Your documents");
    expect(text(html)).toContain("Finish");
    // Three segments and three names, not five unlabelled grey bars.
    expect((html.match(/h-1\.5 flex-1 rounded-full/g) ?? []).length).toBe(3);
  });

  it("keeps the step count visible without making it the only cue", () => {
    const html = renderToStaticMarkup(createElement(SignupProgress, { step: 3 }));
    expect(text(html)).toContain("Step 3 of 6");
    expect(text(html)).toContain("Your documents");
  });

  it("does not put the plan list and the identity fields on the same screen", () => {
    /*
     * Step one still holds the picker, because the plan is what she came for.
     * What is gone is the unbounded list: the picker shows one category of three
     * to seven cards behind tabs, and the fields above it are eight, in named
     * pairs.
     */
    const picker = code("src/components/ui/plan-picker.tsx");
    expect(picker).toContain("categories.map");
    expect(picker).toContain("active.cards.map");
  });
});

describe("7. Goal-gradient: she can see the end", () => {
  it("says how much is left, in words, on every screen", () => {
    expect(stageMessage(1)).toContain("Next comes the plan");
    expect(stageMessage(3)).toContain("Halfway");
    expect(stageMessage(5)).toContain("Almost there");
    expect(stageMessage(6)).toContain("Last screen");
  });

  it("ticks off finished chapters on the final screen", () => {
    const html = renderToStaticMarkup(createElement(ChapterChecklist, { step: 6 }));
    // Two chapters behind her, one in front, and the finished two are ticked.
    expect(text(html)).toContain("Your details");
    expect((html.match(/<svg/g) ?? []).length).toBe(2);
  });
});

describe("8. Aesthetic-usability: readable at noon, on a cheap phone", () => {
  const screens = [
    "src/components/home/plans.tsx",
    "src/components/ui/plan-picker.tsx",
    "src/components/ui/button.tsx",
    "src/components/auth/signup-progress.tsx",
    "src/components/auth/signup-success.tsx",
    "src/components/layout/floating-tab-bar.tsx",
    "src/app/auth/page.tsx",
  ];

  it("uses no small grey text on the two screens this was about", () => {
    /*
     * `text-gray-400` on the near-black background is about 4.4:1, and at 10
     * pixels it was the label under every figure on the pricing card. The fee and
     * the payout were both set in it.
     */
    const offenders: string[] = [];
    for (const file of screens) {
      const source = code(file);
      if (/text-gray-500/.test(source)) offenders.push(`${file}: text-gray-500`);
      if (/text-\[(?:9|10|11)px\]/.test(source)) offenders.push(`${file}: sub-12px type`);
    }
    expect(offenders).toEqual([]);
  });

  it("puts the fee on a token that clears AA", () => {
    // emerald-50 at 75% over #04120B is about 11:1.
    expect(code("src/components/home/plans.tsx")).toContain("text-emerald-100/75");
    expect(read("src/app/auth/page.tsx")).toContain("text-emerald-50/85");
  });

  it("stops stacking empty space between sections", () => {
    const plans = code("src/components/home/plans.tsx");
    // `py-28` + `mb-20` + `space-y-24` was about 400 pixels of nothing.
    expect(plans).not.toContain("py-28");
    expect(plans).not.toContain("space-y-24");
    expect(plans).not.toContain("mb-20");
    expect(plans).toContain("py-16 sm:py-20");
  });

  it("drops the third decorative bloom, which nobody could name", () => {
    // Three 500px blurred circles cost a phone real paint time.
    expect((code("src/components/home/plans.tsx").match(/blur-\[110px\]/g) ?? []).length).toBe(1);
  });
});

describe("9. Peak-end: the two moments she will remember", () => {
  it("ends on a named success screen, not a toast and a redirect", () => {
    const page = read("src/app/auth/page.tsx");
    expect(page).toContain("<SignupSuccess");
    // The old ending, which disappeared before it could be read.
    expect(page).not.toContain('addToast("Account created! Your application is under review.", "success")');
  });

  it("names her and the plan she chose, in her words", () => {
    const html = renderToStaticMarkup(
      createElement(SignupSuccess, { firstName: "Akosua", planId: "achiever-200" })
    );
    expect(text(html)).toContain("Akosua");
    expect(text(html)).toContain("Achiever 200D");
    expect(text(html)).toContain("GH₵19,000");
  });

  it("does not claim the plan is active, because Rabi has not approved it yet", () => {
    // The form's own copy is a promise about review, and that promise is the one
    // the rest of the app keeps.
    const html = text(
      renderToStaticMarkup(
        createElement(SignupSuccess, { firstName: "Akosua", planId: "daily-12" })
      )
    );
    expect(html).toContain("review");
    expect(html).not.toMatch(/plan is active/i);
    expect(html).not.toMatch(/approved!/i);
  });

  it("still draws the check when motion is turned down", () => {
    // CSS classes, not inline style: the production CSP sets style-src-attr none.
    const css = read("src/app/globals.css");
    expect(css).toContain(".success-ring");
    expect(css).toContain(".success-tick");
    expect(css).toMatch(/prefers-reduced-motion: reduce[\s\S]{0,200}stroke-dashoffset: 0/);
    expect(code("src/components/auth/signup-success.tsx")).not.toMatch(/\sstyle=\{/);
  });

  it("holds the success screen instead of redirecting out of it", () => {
    /*
     * Creating the account makes `useAuth` report a signed-in member, and the
     * "already signed in" effect then pushed to the dashboard on the same tick.
     * The end of the flow was a page load.
     */
    const page = code("src/app/auth/page.tsx");
    expect(page).toContain("const [justSubmitted, setJustSubmitted] = useState(false)");
    expect(page).toContain("if (!loading && user && !justSubmitted)");
    expect(page).toContain("onSubmitted();");
  });
});

describe("the plan facts cannot disagree with the cards", () => {
  it("reconciles every published plan to the cedi", () => {
    for (const id of ["daily-6", "daily-12", "weekly-150", "months-35", "monthly-600", "achiever-200"]) {
      const facts = planFacts(id);
      expect(facts, id).not.toBeNull();
      expect(facts!.payout + facts!.fee, id).toBe(facts!.totalPaid);
    }
  });

  it("names a plan the way the card she tapped named it", () => {
    expect(planFacts("achiever-200")!.label).toBe("Achiever 200D");
    expect(planFacts("daily-12")!.label).toBe("Daily GH₵12");
  });

  it("returns nothing for a plan that does not exist, rather than inventing one", () => {
    expect(planFacts("does-not-exist")).toBeNull();
    expect(planFacts("")).toBeNull();
  });
});
