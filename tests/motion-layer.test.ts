import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Fences around the motion layer.
 *
 * Ten effects were added to a site whose Content Security Policy forbids style
 * attributes, whose audience is mostly mid-range Android phones in Accra, and
 * whose members include people who get motion sick from a parallax scroll. Each
 * test below is one of those three constraints, applied to one effect.
 *
 * The failure these are written to catch is specific and already happened once
 * in this tree: `whileInView` entrances authored as `initial={{ opacity: 0 }}`
 * looked perfect in a local dev session with the CSP off and shipped seven
 * paragraphs of invisible copy to production. Every check here reads source,
 * because the bug is in the source, not in the runtime.
 */

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

/** Source with comments stripped: prose is allowed to mention what markup is not. */
function code(path: string): string {
  return read(path)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

const MOTION = "src/components/motion";

const files = [
  `${MOTION}/pointer.ts`,
  `${MOTION}/magnetic-button.tsx`,
  `${MOTION}/interactions.tsx`,
  `${MOTION}/spotlight.tsx`,
  `${MOTION}/tilt-card.tsx`,
  `${MOTION}/scroll-reveal.tsx`,
  `${MOTION}/animated-menu.tsx`,
  `${MOTION}/custom-cursor.tsx`,
  `${MOTION}/back-to-top.tsx`,
];

describe("style attributes", () => {
  it("never uses a style prop anywhere in the motion layer", () => {
    /*
     * `style={{ ... }}` compiles to a `style` attribute, and production serves
     * `style-src-attr 'none'`. Every runtime transform therefore goes through a
     * CSS custom property written with `element.style.setProperty`, which is
     * CSSOM rather than an attribute, and is allowed.
     */
    for (const file of files) {
      expect(code(file), file).not.toMatch(/\sstyle=\{/);
    }
  });

  it("publishes positions as custom properties instead", () => {
    // The two that move with the pointer.
    expect(code(`${MOTION}/custom-cursor.tsx`)).toContain('setProperty("--cursor-x"');
    expect(code(`${MOTION}/spotlight.tsx`)).toContain('setProperty("--spot-x"');
    expect(code(`${MOTION}/magnetic-button.tsx`)).toContain('setProperty("--magnet-x"');
    expect(code(`${MOTION}/tilt-card.tsx`)).toContain('setProperty("--tilt-x"');

    // And the stylesheet reads exactly those names.
    const css = read("src/app/globals.css");
    for (const name of ["--cursor-x", "--spot-x", "--magnet-x", "--tilt-x"]) {
      expect(css, name).toContain(`var(${name}`);
    }
  });

  it("does not spawn extra compositor layers at rest", () => {
    /*
     * A `will-change` on every card is how a page ends up with 40 layers and no
     * memory left. The two that are written per frame are the only ones that
     * declare it, and both are opt-in by a pointer.
     */
    const css = read("src/app/globals.css");
    const motionBlock = css.slice(css.indexOf("--- 4b. Runtime transforms"));
    const declarations = motionBlock.slice(0, motionBlock.indexOf("--- 5. Reduced motion")).match(/will-change: transform/g) ?? [];
    expect(declarations.length).toBeLessThanOrEqual(3);
  });
});

describe("pointer capability", () => {
  it("decides after mount, never during render", () => {
    /*
     * Reading `matchMedia` while rendering makes the server markup and the first
     * client markup disagree, and React then throws the subtree away. Both hooks
     * start `false` and are set from an effect.
     */
    const pointer = code(`${MOTION}/pointer.ts`);
    expect(pointer).toMatch(/const \[fine, setFine\] = useState\(false\)/);
    expect(pointer).toMatch(/const \[allowed, setAllowed\] = useState\(false\)/);
    expect(pointer).toContain("useEffect");
  });

  it("requires a fine pointer and a hover", () => {
    // A touch laptop's screen reports `pointer: coarse` on the touch digitiser;
    // `hover: hover` is what excludes it.
    expect(code(`${MOTION}/pointer.ts`)).toContain("(pointer: fine) and (hover: hover)");
  });

  it("gates every effect on reduced motion", () => {
    expect(code(`${MOTION}/pointer.ts`)).toContain("(prefers-reduced-motion: no-preference)");
    // The spotlight reads it directly, because it wires its own listener.
    expect(code(`${MOTION}/spotlight.tsx`)).toContain("(prefers-reduced-motion: no-preference)");
    // The cursor never mounts a replacement for a member who asked for less.
    expect(code(`${MOTION}/custom-cursor.tsx`)).toContain("(prefers-reduced-motion: no-preference)");
  });

  it("ignores a touch pointer even when the media query says otherwise", () => {
    // Belt and braces: a hybrid device can report a fine pointer and still send
    // a touch event, which would otherwise leave the card tilted at the tap.
    for (const file of [`${MOTION}/tilt-card.tsx`, `${MOTION}/magnetic-button.tsx`, `${MOTION}/interactions.tsx`, `${MOTION}/spotlight.tsx`]) {
      expect(code(file), file).toContain('pointerType === "touch"');
    }
  });
});

describe("tilt cards", () => {
  it("renders a plain element when there is no fine pointer", () => {
    const tilt = code(`${MOTION}/tilt-card.tsx`);
    // The mobile path is a real early return, not a CSS override: no listeners,
    // no perspective, no layer.
    expect(tilt).toMatch(/if \(!richPointer\) \{/);
    expect(tilt).toMatch(/return <div className=\{className\}>\{children\}<\/div>/);
    expect(tilt).not.toContain("useTransform");
  });

  it("keeps the lean to a few degrees", () => {
    expect(code(`${MOTION}/tilt-card.tsx`)).toMatch(/maxTilt = 6/);
  });

  it("wraps the plan cards", () => {
    const plans = code("src/components/home/plans.tsx");
    expect(plans).toContain("<TiltCard");
    // One per card in the open category, inside the reveal item.
    expect(plans).toMatch(/<RevealItem key=\{plan\.id\}>[\s\S]{0,120}<TiltCard/);
  });
});

describe("magnetic buttons", () => {
  it("caps the pull in pixels", () => {
    const magnet = code(`${MOTION}/magnetic-button.tsx`);
    expect(magnet).toMatch(/const PULL = 10;/);
    expect(magnet).toMatch(/strength = PULL/);
  });

  it("stays a link on the hero's primary action", () => {
    /*
     * A magnetic button implemented as a `<button onClick={router.push}>` loses
     * prefetch, middle-click and "open in new tab". The pull is applied to a
     * wrapper inside the anchor instead.
     */
    const hero = code("src/components/home/hero.tsx");
    expect(hero).toMatch(/<Link\s+href="\/auth\?mode=signup"/);
    expect(hero).toContain("<MagneticPull");
    // And nothing in the hero calls router.push for the primary action.
    expect(hero).not.toContain("router.push");
    expect(hero).not.toMatch(/<MagneticButton/);
  });

  it("never nests a button inside the hero's anchor", () => {
    /*
     * `<a><button>` is invalid HTML, and it gives a screen reader two controls
     * for one action.
     *
     * The hero's primary action is now a plain anchor with its label inside it:
     * a solid emerald pill rather than the ShimmerButton's dark panel, because
     * the primary has to outrank the secondary at a glance and a dark shimmer
     * panel did not. `ShimmerButton` keeps `asChildOfLink` for any caller that
     * still wants its look inside a link, and the fence stays on both.
     */
    const shimmer = code("src/components/ui/shimmer-button.tsx");
    expect(shimmer).toContain("asChildOfLink");
    expect(shimmer).toMatch(/if \(asChildOfLink\) \{[\s\S]{0,160}<span/);

    const hero = code("src/components/home/hero.tsx");
    expect(hero).not.toMatch(/<Link[\s\S]{0,600}<button/);
    expect(hero).not.toMatch(/<Link[\s\S]{0,600}<ShimmerButton/);
    // The label lives inside the anchor, so the anchor has an accessible name.
    expect(hero).toMatch(/href="\/auth\?mode=signup"[\s\S]{0,900}\{t\.hero_cta\}/);
  });

  it("separates the primary action from the secondary one", () => {
    /*
     * They were 16 pixels apart and both dark, so on a phone they read as one
     * control with a seam down the middle. The primary is now filled brand
     * emerald, the secondary is a ghost with a one pixel border, and the gap is
     * wide enough that the two weights are read as two things.
     */
    const hero = code("src/components/home/hero.tsx");
    expect(hero).toMatch(/\bgap-6\b/);
    expect(hero).toMatch(/lg:gap-8/);
    expect(hero).toMatch(/bg-primary px-8/);
    expect(hero).toMatch(/bg-transparent px-8/);
  });

  it("keeps the secondary action still", () => {
    // One magnetic control per screen. The "How It Works" link must not be one.
    const hero = code("src/components/home/hero.tsx");
    const secondary = hero.slice(hero.indexOf('href="/guide"'), hero.indexOf('href="/guide"') + 400);
    expect(secondary).not.toContain("Magnetic");
  });
});

describe("cursor spotlight", () => {
  it("coalesces pointer moves to one write per frame", () => {
    const spotlight = code(`${MOTION}/spotlight.tsx`);
    expect(spotlight).toContain("requestAnimationFrame");
    // A frame gate: the handler returns early while one is already queued.
    expect(spotlight).toMatch(/if \(!frame\) frame = window\.requestAnimationFrame/);
  });

  it("never re-renders the hero on pointer movement", () => {
    // Position goes to the CSSOM. A `setState` per move would re-render the hero
    // and every child at pointer frequency.
    const spotlight = code(`${MOTION}/spotlight.tsx`);
    expect(spotlight).not.toContain("useState");
  });
});

describe("scroll reveal", () => {
  it("starts from the resting position, not from invisible", () => {
    /*
     * `initial={{ opacity: 0, y: 20 }}` is the documented framer recipe and the
     * wrong one here: it prerenders as `style="opacity:0"`, which the policy
     * freezes. The hidden state is empty and the visible state is where the
     * element already is.
     */
    const reveal = code(`${MOTION}/scroll-reveal.tsx`);
    expect(reveal).toMatch(/hidden: \{\}/);
    expect(reveal).toMatch(/visible: \{ opacity: 1, y: 0/);
    expect(reveal).not.toMatch(/opacity: 0/);
    expect(reveal).not.toMatch(/initial=\{\{\s*opacity/);
  });

  it("animates once, not every time the section crosses the fold", () => {
    expect(code(`${MOTION}/scroll-reveal.tsx`)).toContain("once: true");
  });

  it("staggers the plan grid", () => {
    const plans = code("src/components/home/plans.tsx");
    expect(plans).toContain("<ScrollReveal");
    expect(plans).toContain("<RevealItem");
  });
});

describe("sticky navigation", () => {
  it("draws its hairline only after the page has scrolled", () => {
    const nav = code("src/components/layout/navigation.tsx");
    expect(nav).toContain("nav-glass");
    expect(nav).toContain('data-scrolled={scrolled ? "true" : "false"}');
    // The border itself is a pseudo element that fades, so it costs no layout.
    const css = read("src/app/globals.css");
    expect(css).toContain(".nav-glass::after");
    expect(css).toMatch(/\.nav-glass\[data-scrolled="true"\]::after/);
  });

  it("does not shift the header when the glass appears", () => {
    /*
     * `.lg-surface` draws a top and a bottom border. A border is a pixel of
     * layout, so the header and every link in it used to hop by two pixels the
     * first time the member scrolled.
     */
    const css = read("src/app/globals.css");
    const block = css.slice(css.indexOf(".nav-glass {"), css.indexOf(".nav-glass::after"));
    expect(block).toContain("border-top-width: 0");
    expect(block).toContain("border-bottom-width: 0");
  });

  it("reads the scroll position once per event", () => {
    const nav = code("src/components/layout/navigation.tsx");
    expect(nav).toMatch(/window\.addEventListener\("scroll", onScroll, \{ passive: true \}\)/);
    expect(nav).toMatch(/window\.scrollY > 20/);
  });
});

describe("hover feedback", () => {
  it("uses named transitions, never transition-all", () => {
    /*
     * `transition-all` animates layout properties too, and on a card with a
     * border that means every hover schedules a reflow.
     */
    const css = read("src/app/globals.css");
    const block = css.slice(css.indexOf("--- 4. Hover feedback"));
    const hoverSection = block.slice(0, block.indexOf("--- 5. Reduced motion"));
    expect(hoverSection).not.toContain("transition: all");
    expect(hoverSection).toContain("transition: transform");
  });

  it("scales buttons a little and cards by lifting them", () => {
    const css = read("src/app/globals.css");
    const block = css.slice(css.indexOf(".hover-glow:hover"), css.indexOf(".hover-lift {"));
    expect(block).toContain("scale(1.03)");
    expect(read("src/app/globals.css")).toMatch(/\.hover-lift:hover \{[^}]*translateY\(-3px\)/);
  });

  it("only engages on a device that can hover", () => {
    // A `:hover` rule on a touch screen fires on tap and stays until the next
    // tap somewhere else, which leaves a card lifted for the rest of the visit.
    const css = read("src/app/globals.css");
    expect(css).toMatch(/@media \(hover: hover\) and \(pointer: fine\) \{\s*\.hover-glow:hover/);
    expect(css).toMatch(/@media \(hover: hover\) and \(pointer: fine\) \{\s*\.hover-lift:hover/);
  });
});

describe("dropdowns", () => {
  it("animates out, not just in", () => {
    const menu = code(`${MOTION}/animated-menu.tsx`);
    expect(menu).toContain("AnimatePresence");
    expect(menu).toContain("exit={{ opacity: 0, scale: 0.96 }}");
  });

  it("grows from the trigger, not from its own centre", () => {
    const menu = code(`${MOTION}/animated-menu.tsx`);
    expect(menu).toContain("origin-top-right");
    expect(menu).toContain("origin-top-left");
    // The language picker opens upwards on a phone and grows upwards with it.
    expect(code("src/components/layout/language-switcher.tsx")).toContain("origin-bottom-left md:origin-top-right");
  });

  it("closes on Escape and gives focus back", () => {
    const menu = code(`${MOTION}/animated-menu.tsx`);
    expect(menu).toContain('event.key !== "Escape"');
    expect(menu).toContain("trigger?.current?.focus()");
  });

  it("keeps the language panel the same width it was", () => {
    // It is positioned inside the mobile menu, where the header is under the
    // thumb. Changing the width moves it off screen.
    expect(code("src/components/layout/language-switcher.tsx")).toContain("w-48");
  });
});

describe("custom cursor", () => {
  it("does not exist at all without a fine pointer", () => {
    const cursor = code(`${MOTION}/custom-cursor.tsx`);
    expect(cursor).toMatch(/if \(!enabled\) return null;/);
  });

  it("keeps the native cursor until the replacement is running", () => {
    /*
     * The stylesheet only hides the system pointer under
     * `[data-custom-cursor="on"]`, an attribute the component sets after mount.
     * If the script fails, the attribute is absent and the page keeps its own
     * cursor, which is the difference between a missing effect and a site that
     * cannot be clicked.
     */
    const cursor = code(`${MOTION}/custom-cursor.tsx`);
    expect(cursor).toContain('document.documentElement.dataset.customCursor = "on"');
    const css = read("src/app/globals.css");
    expect(css).toContain('[data-custom-cursor="on"] a');
    // Never a blanket `* { cursor: none }`.
    expect(css).not.toMatch(/\*\s*\{[^}]*cursor:\s*none/);
  });

  it("leaves text fields alone so the caret and I-beam survive", () => {
    const cursor = code(`${MOTION}/custom-cursor.tsx`);
    expect(cursor).toContain('[contenteditable="true"]');
    expect(cursor).toContain("TEXTY");
  });

  it("swallows no clicks", () => {
    const css = read("src/app/globals.css");
    const block = css.slice(css.indexOf(".cursor-dot,"), css.indexOf("/* Over a clickable"));
    expect(block).toContain("pointer-events: none");
  });

  it("shows itself on the very first pointer move", () => {
    /*
     * This was a real bug, and it is the reason this test exists. Visibility was
     * written only when the "am I over a text field" flag *changed*, and the flag
     * started `false` while the element started hidden: the first move over
     * ordinary page content computed `false`, matched the flag, wrote nothing,
     * and the cursor stayed invisible for the whole visit.
     *
     * The fix is that the flag now mirrors the DOM state (`hiding = true`
     * initially, matching `data-hidden="true"` in the markup), so the first
     * non-text target always differs and always writes.
     */
    const cursor = code(`${MOTION}/custom-cursor.tsx`);
    expect(cursor).toMatch(/let hiding = true;/);
    expect(cursor).toMatch(/if \(isText !== hiding\) \{/);
    // And it starts hidden in the markup, matching that flag.
    expect(cursor.match(/data-hidden="true"/g)?.length).toBe(2);
  });

  it("stops its frame loop when the ring has caught up", () => {
    const cursor = code(`${MOTION}/custom-cursor.tsx`);
    expect(cursor).toMatch(/raf = settled \? 0 : window\.requestAnimationFrame\(tick\)/);
  });
});

describe("smooth scrolling", () => {
  it("glides anchor links instead of jumping", () => {
    // Lenis claims wheel events; an anchor jump it does not own snaps back.
    const provider = code("src/components/providers/smooth-scroll.tsx");
    expect(provider).toContain("anchors:");
    expect(provider).toContain("stopInertiaOnNavigate");
  });

  it("leaves the wheel at its normal speed", () => {
    // 1.1 was a scroll that felt faster than the page could paint.
    expect(code("src/components/providers/smooth-scroll.tsx")).toContain("wheelMultiplier: 1,");
  });

  it("leaves touch scrolling to the browser", () => {
    // No script beats the platform's own momentum on a mid-range Android.
    expect(code("src/components/providers/smooth-scroll.tsx")).toContain("syncTouch: false");
  });

  it("still bails out entirely for reduced motion", () => {
    const provider = code("src/components/providers/smooth-scroll.tsx");
    expect(provider).toContain("if (reduceMotion) {");
    expect(provider).toMatch(/return <>\{children\}<\/>;/);
  });

  it("keeps exactly one Lenis instance", () => {
    // A second root would run two scroll loops against the same window.
    const layout = code("src/app/layout.tsx");
    expect(layout.match(/<SmoothScroll>/g)?.length).toBe(1);
    expect(layout).toContain("<SmoothScroll>");
    expect(read("src/components/providers/smooth-scroll.tsx").match(/<ReactLenis/g)?.length).toBe(1);
  });

  it("stops an anchor below the fixed header", () => {
    // Without a margin the target section lands under the 64 pixel header.
    for (const file of ["plans", "calculator", "contact-section", "faq"]) {
      expect(code(`src/components/home/${file}.tsx`), file).toContain("scroll-mt-24");
    }
  });
});

describe("back to top", () => {
  it("is absent until there is something above you", () => {
    const button = code(`${MOTION}/back-to-top.tsx`);
    expect(button).toContain("const THRESHOLD = 400;");
    expect(button).toContain("window.scrollY > THRESHOLD");
    // Conditionally mounted, so nothing is in the tree at the top of the page.
    expect(button).toMatch(/\{shown \? \(/);
  });

  it("scrolls through Lenis when Lenis is running", () => {
    /*
     * `window.scrollTo` animates the native position while Lenis writes its own,
     * and the two overwrite each other frame by frame. One owner.
     */
    const button = code(`${MOTION}/back-to-top.tsx`);
    expect(button).toContain("useLenis");
    expect(button).toMatch(/if \(lenis\) \{[\s\S]{0,80}lenis\.scrollTo\(0/);
  });

  it("has a name and a real target size", () => {
    const button = code(`${MOTION}/back-to-top.tsx`);
    expect(button).toContain('aria-label="Back to top"');
    expect(button).toContain("h-11 w-11");
  });

  it("clears the phone dock and the WhatsApp bubble", () => {
    // Bottom-right is where Continue, Back and the support bubble already live.
    const button = code(`${MOTION}/back-to-top.tsx`);
    expect(button).toContain("bottom-32 left-4");
  });
});

describe("integration", () => {
  it("mounts both global decorations once, inside the motion providers", () => {
    const layout = code("src/app/layout.tsx");
    expect(layout.match(/<MotionDecorations \/>/g)?.length).toBe(1);
    // Inside `SmoothScroll`, so the button can reach the Lenis instance.
    expect(layout.indexOf("<SmoothScroll>")).toBeLessThan(layout.indexOf("<MotionDecorations />"));
    expect(layout.indexOf("<ReducedMotionProvider>")).toBeLessThan(layout.indexOf("<MotionDecorations />"));
  });

  it("keeps both decorations out of every route's first load", () => {
    /*
     * Mounting them straight from the layout put about four kilobytes into every
     * route's first load, including /auth, which is the one screen where a slow
     * first paint costs a member. A cursor is worth nothing before the pointer
     * moves, and back-to-top cannot exist before 400 pixels of scroll.
     */
    const decor = code(`${MOTION}/decorations.tsx`);
    expect(decor).toContain('dynamic(() => import("@/components/motion/custom-cursor"), { ssr: false })');
    expect(decor).toContain('dynamic(() => import("@/components/motion/back-to-top"), { ssr: false })');
  });

  it("keeps reduced motion in one place", () => {
    // `MotionConfig reducedMotion="user"` already covers every framer animation.
    expect(read("src/components/providers/reduced-motion.tsx")).toContain('reducedMotion="user"');
  });

  it("ships the pointer spotlight on the landing hero only", () => {
    const hero = code("src/components/home/hero.tsx");
    expect(hero).toContain("<PointerSpotlight />");
    expect(hero).not.toContain("motion.pointer");
  });
});
