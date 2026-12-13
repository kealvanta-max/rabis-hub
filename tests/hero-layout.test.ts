import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Fences around the desktop hero and the header.
 *
 * The complaint that started this was a layout one: at 1440 pixels the copy
 * filled the left third and the rest of the screen was flat gradient, because
 * the hero was a single centred column on every breakpoint and its right column
 * rendered a Lottie file with no layers in it. Every rule below pins one of the
 * decisions that fixed it, so the void cannot come back quietly.
 *
 * These read source. The one thing source cannot prove is how it looks, which is
 * why the numbers are asserted rather than the impressions: a 7/5 grid, 120
 * pixels of vertical padding, a 500 pixel measure, a 24 pixel gap between the
 * buttons, three equal nav tracks.
 */

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

function code(path: string): string {
  return read(path)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

const HERO = "src/components/home/hero.tsx";
const VISUAL = "src/components/home/hero-visual.tsx";
const NAV = "src/components/layout/navigation.tsx";
const PILL = "src/components/ui/liquid-glass-nav.tsx";
const CSS = "src/app/globals.css";

describe("the two column grid", () => {
  it("splits the hero on desktop rather than centring one column", () => {
    const css = read(CSS);
    const grid = css.slice(css.indexOf(".hero-grid {"), css.indexOf(".hero-grid {") + 700);
    // Mobile is one column; desktop is two.
    expect(grid).toContain("grid-template-columns: minmax(0, 1fr)");
    expect(css).toMatch(/@media \(min-width: 1024px\) \{\s*\.hero-grid \{\s*grid-template-columns: 7fr 5fr/);
  });

  it("gives the copy the wider track", () => {
    /*
     * 7/5, not 50/50. The left column holds six lines of display type and two
     * buttons; the phone reads at a glance at 400 pixels wide. An even split
     * starves the type, which is the thing that has to be read.
     */
    const css = read(CSS);
    expect(css).toContain("grid-template-columns: 7fr 5fr");
    expect(css).not.toContain("grid-template-columns: 1fr 1fr");
  });

  it("renders a visual in the right column instead of leaving it empty", () => {
    const hero = code(HERO);
    expect(hero).toContain("<HeroVisual />");
    // The copy column comes first in the reading order, which is also the
    // visual order on mobile.
    expect(hero.indexOf("<h1")).toBeLessThan(hero.indexOf("<HeroVisual />"));
  });

  it("keeps the visual out of the mobile column", () => {
    // Hidden below 1024 rather than shrunk: a 320 pixel phone next to a 375
    // pixel headline is a headline with nowhere to go.
    const css = read(CSS);
    const block = css.slice(css.indexOf(".hero-visual {"), css.indexOf(".hero-visual {") + 400);
    expect(block).toContain("display: none");
    expect(css).toMatch(/@media \(min-width: 1024px\) \{\s*\.hero-visual \{\s*display: block/);
  });

  it("confines the glow to the visual's column", () => {
    // The halo used to be a 320 pixel blurred div in the corner of an empty
    // column. It is now positioned inside `.hero-visual`, so it reads as light
    // thrown by the device.
    expect(read(CSS)).toContain(".hero-visual-halo");
    const visual = code(VISUAL);
    expect(visual).toContain('className="hero-visual-halo"');
    expect(visual).toContain('aria-hidden="true"');
  });
});

describe("breathing room", () => {
  it("clears 120 pixels above and below the grid on desktop", () => {
    const css = read(CSS);
    const section = css.slice(css.indexOf("@media (min-width: 1024px) {\n  .hero-section"), css.indexOf("@media (min-width: 1024px) {\n  .hero-section") + 200);
    // 9.5rem is 152px of padding plus an 80px header: the headline starts about
    // a fifth of the way down a 900 pixel viewport instead of hugging the nav.
    expect(section).toContain("padding-top: 9.5rem");
    expect(section).toContain("padding-bottom: 7.5rem");
  });

  it("uses small viewport height, not plain vh", () => {
    // `100vh` on a phone includes the collapsing address bar, so the section is
    // taller than the screen and the scroll cue falls off it.
    const css = read(CSS);
    expect(css).toContain("min-height: 100svh");
  });

  it("puts a measured gap between the nav and the headline", () => {
    const hero = code(HERO);
    expect(hero).toContain("hero-eyebrow");
    expect(read(CSS)).toMatch(/\.hero-eyebrow \{\s*margin-bottom: 2rem/);
  });

  it("puts a measured gap between the headline and the paragraph", () => {
    expect(code(HERO)).toMatch(/hero-headline font-display text-white/);
    expect(read(CSS)).toContain(".hero-copy");
    // mt-6 on both the subheading and the body copy.
    expect(code(HERO).match(/\bmt-6\b/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });
});

describe("typography", () => {
  it("opens the headline's line height", () => {
    const css = read(CSS);
    const block = css.slice(css.indexOf(".hero-headline {"), css.indexOf(".hero-headline {") + 260);
    expect(block).toContain("line-height: 1.15");
    // It was 1.1, which sets a serif with a tall x-height almost solid.
    expect(block).not.toContain("line-height: 1.1;");
  });

  it("measures the headline in characters, not pixels", () => {
    // A `max-w-4xl` headline gets longer as the viewport does, which is how a
    // display line ends up 90 characters wide on a 27 inch monitor.
    const css = read(CSS);
    const block = css.slice(css.indexOf(".hero-headline {"), css.indexOf(".hero-headline {") + 400);
    expect(block).toContain("max-width: 15ch");
    expect(block).toContain("text-wrap: balance");
  });

  it("constrains the paragraph to a readable measure", () => {
    /*
     * 500 pixels is about 62 characters at 18 pixels, the top of the
     * comfortable range. Across the whole column it was running to 95.
     */
    const css = read(CSS);
    const block = css.slice(css.indexOf(".hero-copy {"), css.indexOf(".hero-copy {") + 200);
    expect(block).toContain("max-width: 500px");
    expect(block).toContain("line-height: 1.65");
    expect(code(HERO)).toContain("hero-copy");
  });

  it("leaves the heading able to paint before anything runs", () => {
    // The rule the old hero earned the hard way: no opacity, no motion prop on
    // the h1, or Largest Contentful Paint waits for JavaScript.
    const hero = read(HERO);
    const h1 = hero.slice(hero.indexOf("<h1"), hero.indexOf("</h1>"));
    expect(h1).not.toContain("opacity");
    expect(h1).not.toContain("motion");
    expect(hero.match(/<h1/g) ?? []).toHaveLength(1);
  });
});

describe("navigation", () => {
  it("is a three track grid, not a justify-between", () => {
    /*
     * With `justify-between` the pill sat wherever the wordmark and the account
     * cluster left it, so it drifted as labels changed length and never looked
     * centred. `1fr auto 1fr` pins the middle track to the middle of the header.
     */
    const css = read(CSS);
    const block = css.slice(css.indexOf(".nav-bar {"), css.indexOf(".nav-bar {") + 300);
    expect(block).toContain("grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr)");
    expect(code(NAV)).toContain("nav-bar");
  });

  it("puts each cluster in its own track", () => {
    const nav = code(NAV);
    expect(nav).toContain("nav-links");
    expect(nav).toContain("nav-actions");
    // Logo, then the pill, then the account actions: source order matches the
    // reading order a screen reader announces.
    expect(nav.indexOf("Rabi&apos;s Saving Hub")).toBeLessThan(nav.indexOf("<LiquidGlassNav"));
    expect(nav.indexOf("<LiquidGlassNav")).toBeLessThan(nav.indexOf("nav-actions"));

    const css = read(CSS);
    expect(css).toMatch(/\.nav-links \{\s*grid-column: 2;\s*justify-self: center/);
    expect(css).toMatch(/\.nav-actions \{\s*grid-column: 3;\s*justify-self: end/);
  });

  it("collapses to a hamburger below the desktop breakpoint", () => {
    // The pill needs about 400 pixels plus a wordmark plus two actions; at 768
    // that did not fit and the header overlapped itself.
    const nav = code(NAV);
    expect(nav).toContain('className="nav-links hidden lg:flex"');
    expect(nav).toContain("lg:hidden");
    expect(read(CSS)).toMatch(/@media \(max-width: 1023px\) \{\s*\.nav-bar \{\s*display: flex/);
  });

  it("gives every pill link identical horizontal padding", () => {
    /*
     * "Guide" and "Calculator" are very different widths, so any gap between
     * items on top of their own padding makes the rhythm uneven. The padding is
     * the only spacing, and it is the same on all four.
     */
    const pill = code(PILL);
    expect(pill).toContain("gap-0");
    expect(pill).not.toContain("gap-0.5");
    expect(pill).toContain("px-5");
    // One padding declaration, not one per label.
    expect(pill.match(/px-\d/g)?.length).toBe(1);
  });

  it("tones the join button down to brand emerald", () => {
    /*
     * It was a `from-primary to-gold-accent` gradient. Against an emerald hero
     * that read as a neon light source, and it made the header the brightest
     * element on a page whose job is to point at the hero's own call to action.
     */
    const nav = code(NAV);
    const join = nav.slice(nav.indexOf("nav-join"), nav.indexOf("nav-join") + 120);
    expect(join).not.toContain("gold-accent");
    expect(join).not.toContain("gradient");

    const css = read(CSS);
    const block = css.slice(css.indexOf(".nav-join {"), css.indexOf(".nav-join:hover"));
    expect(block).toContain("background: #10b981");
    // A real button darkens on hover. A brighter glow is what made it neon.
    expect(css).toMatch(/\.nav-join:hover \{\s*background: #059669/);
  });

  it("still keeps exactly one navigation landmark", () => {
    // The header is a <header>; the pill inside it is the only <nav>.
    const nav = code(NAV);
    expect(nav).toContain("<header");
    expect(nav).not.toContain("<nav");
    expect(read(PILL)).toContain("<nav");
  });
});

describe("button hierarchy", () => {
  it("separates the two hero actions by at least 24 pixels", () => {
    const hero = code(HERO);
    expect(hero).toMatch(/\bgap-6\b/);
    expect(hero).toMatch(/lg:gap-8/);
  });

  it("makes the primary filled and the secondary a ghost", () => {
    const hero = code(HERO);
    expect(hero).toMatch(/bg-primary px-8/);
    expect(hero).toMatch(/bg-transparent px-8/);
    // The ghost has a thin border and no fill at rest or on hover.
    expect(hero).toMatch(/border border-white\/20 bg-transparent/);
  });

  it("keeps both targets at least 48 pixels tall", () => {
    // Fitts's law, and these two are the only way forward from the hero.
    const hero = code(HERO);
    expect(hero.match(/min-h-\[52px\]/g)?.length).toBe(2);
  });

  it("keeps the magnetic pull on the primary only", () => {
    const hero = code(HERO);
    const secondary = hero.slice(hero.indexOf('href="/guide"'), hero.indexOf('href="/guide"') + 500);
    expect(secondary).not.toContain("Magnetic");
  });
});

describe("the visual itself", () => {
  it("reads its numbers from the plan the rest of the site uses", () => {
    /*
     * The mockup shows a round. If it typed its own figures it would be a fourth
     * place a price is written down, and the third one to disagree. It calls
     * `planFacts`, the same module the pricing cards and the signup picker read.
     *
     * It is the floor plan on purpose. An earlier draft used GH₵12 and the phone
     * said "4 days" eight lines under a stat strip that said "5 days"; two true
     * numbers that disagree read as one lie.
     */
    const visual = code(VISUAL);
    expect(visual).toContain("planFacts");
    expect(visual).toContain('planFacts("daily-6")');
    expect(visual).toContain("cedis");
    // No hardcoded cedi figure anywhere in the component.
    expect(visual).not.toMatch(/GH₵\d/);
  });

  it("is one picture, not twenty fragments of text to a screen reader", () => {
    /*
     * Without this a screen reader walked out of the stats strip and read the
     * mockup as though it were the member's own account: "9:41, Rabi's Saving
     * Hub, Daily round, Live, Today's contribution...".
     */
    const visual = code(VISUAL);
    expect(visual).toContain("<figure");
    expect(visual).toContain("<figcaption");
    expect(visual).toContain("sr-only");
    expect(visual).toMatch(/aria-hidden="true"/);
  });

  it("uses no style attributes, so the CSP cannot freeze it", () => {
    expect(code(VISUAL)).not.toMatch(/\sstyle=\{/);
    const css = read(CSS);
    expect(css).toContain(".device-bezel");
    expect(css).toContain(".device-screen");
  });

  it("declares no filter on the device itself", () => {
    // Depth comes from box-shadow, which the compositor handles.
    const css = read(CSS);
    const block = css.slice(css.indexOf(".device-bezel {"), css.indexOf(".device-screen {"));
    expect(block).not.toContain("blur(");
    expect(block).toContain("box-shadow");
  });

  it("fits inside the viewport height, not just the column width", () => {
    /*
     * At 26rem across a phone is about 850 pixels tall, which is taller than the
     * hero on a 900 pixel laptop: it pushed the section past the fold and the
     * buttons out of the first screen. The width is capped against `svh` and the
     * aspect ratio keeps the shape as it shrinks.
     */
    const css = read(CSS);
    const block = css.slice(css.indexOf(".device {"), css.indexOf(".device-bezel {"));
    expect(block).toContain("52svh");
    expect(block).toContain("aspect-ratio: 9 / 19.2");
    expect(block).toContain("width: min(100%");
  });

  it("fills the screen rather than leaving the lower half blank", () => {
    // The dock sits at the bottom of the screen whatever the content height is,
    // so a shorter device does not read as a card with dead space under it.
    const css = read(CSS);
    expect(css).toMatch(/\.device-dock \{[^}]*margin-top: auto/);
    expect(code(VISUAL)).toContain("device-dock");
  });

  it("stops moving for anyone who asks", () => {
    const css = read(CSS);
    const motionBlock = css.slice(css.indexOf("HERO LAYOUT AND THE PHONE"));
    expect(motionBlock).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.device \{/);
  });
});
