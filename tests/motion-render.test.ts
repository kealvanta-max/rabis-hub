import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { revealItem, Reveal, ScrollReveal } from "@/components/motion/scroll-reveal";
import AnimatedMenu from "@/components/motion/animated-menu";
import TiltCard from "@/components/motion/tilt-card";
import MagneticButton from "@/components/motion/magnetic-button";
import CustomCursor from "@/components/motion/custom-cursor";
import BackToTop from "@/components/motion/back-to-top";

/**
 * Render-level checks.
 *
 * The source fences in `motion-layer.test.ts` stop the wrong thing being written.
 * These stop the right thing being written wrongly: a component that satisfies
 * every string assertion and still emits a style attribute, or paints an
 * invisible section, is the exact failure the CSP caused the first time.
 *
 * `createElement` rather than JSX because the sheet is `.ts`, which is the
 * convention the rest of these tests already use.
 */

const h = createElement;

/** Every media query answers "no": a server, a phone, and a reduced-motion session. */
function stubMatchMedia(matches: Record<string, boolean>) {
  vi.stubGlobal(
    "matchMedia",
    (query: string) => ({
      matches: Boolean(matches[query]),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    })
  );
}

beforeEach(() => {
  stubMatchMedia({});
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("server markup", () => {
  it("leaves no style attribute on a reveal", () => {
    /*
     * The assertion that matters most for this site. `style-src-attr 'none'`
     * makes a prerendered `style` a permanent value, so an entrance that
     * prerenders as `opacity:0` is an entrance that never happens in production.
     */
    const html = renderToStaticMarkup(
      h(ScrollReveal, null, h(Reveal, null, "Read me"))
    );
    expect(html).not.toContain("style=");
    expect(html).toContain("Read me");
    expect(html).not.toContain("opacity: 0");
  });

  it("does not render a closed menu at all", () => {
    const html = renderToStaticMarkup(
      h(AnimatedMenu, {
        open: false,
        label: "Languages",
        children: h("button", { type: "button" }, "English"),
      })
    );
    expect(html).toBe("");
  });

  it("renders the menu with its origin class when open", () => {
    const html = renderToStaticMarkup(
      h(AnimatedMenu, {
        open: true,
        label: "Languages",
        children: h("button", { type: "button" }, "English"),
      })
    );
    expect(html).toContain('role="menu"');
    expect(html).toContain('aria-label="Languages"');
    expect(html).toContain("origin-top-right");
  });

  it("honours an overridden origin for a menu that opens upwards", () => {
    const html = renderToStaticMarkup(
      h(AnimatedMenu, {
        open: true,
        label: "Languages",
        origin: "origin-bottom-left md:origin-top-right",
        children: h("button", { type: "button" }, "English"),
      })
    );
    expect(html).toContain("origin-bottom-left md:origin-top-right");
  });

  it("renders tilt as a plain element with no fine pointer", () => {
    /*
     * On the server there is never a pointer, and on a phone there never will be.
     * The markup must therefore be the untransformed branch: no `data-tilt`, no
     * perspective, nothing to composite.
     */
    const html = renderToStaticMarkup(h(TiltCard, { className: "h-full", children: "card" }));
    expect(html).not.toContain("data-tilt");
    expect(html).not.toContain("tilt");
    expect(html).toContain("card");
  });

  it("renders the magnetic button as a button with its label", () => {
    const html = renderToStaticMarkup(h(MagneticButton, null, "Join"));
    expect(html).toContain("<button");
    expect(html).toContain("Join");
    expect(html).toContain('data-magnetic="off"');
    expect(html).not.toContain("style=");
  });

  it("renders no cursor and no back to top before hydration", () => {
    // Both decide from media queries and scroll position, so neither can exist in
    // static markup. That is what keeps them out of a crawler's way.
    expect(renderToStaticMarkup(h(CustomCursor))).toBe("");
    expect(renderToStaticMarkup(h(BackToTop))).toBe("");
  });

  it("keeps the minimum target size on the magnetic button", () => {
    // Fitts's law, and this one is on the primary action of the site.
    expect(renderToStaticMarkup(h(MagneticButton, null, "Join"))).toContain("min-h-[48px]");
  });
});

describe("reveal variants", () => {
  it("has an empty hidden state and a resting visible state", () => {
    expect(revealItem.hidden).toEqual({});
    expect(revealItem.visible).toMatchObject({ opacity: 1, y: 0 });
  });

  it("animates nothing at rest", () => {
    // A rest state that displaces the element is a style attribute waiting to be
    // emitted. There is nothing here to emit.
    expect(revealItem.hidden).not.toHaveProperty("y");
    expect(revealItem.hidden).not.toHaveProperty("opacity");
    expect(revealItem.hidden).not.toHaveProperty("scale");
  });
});
