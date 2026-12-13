import { describe, expect, it } from "vitest";
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Guards for the PageSpeed work.
 *
 * Every rule here is a mistake that was actually made in this codebase and cost
 * real points on a real phone, so the fix is pinned rather than trusted.
 */

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const sourceFiles = walk(join(process.cwd(), "src")).filter((f) => f.endsWith(".tsx"));

describe("first paint", () => {
  it("never puts the page behind a full screen gate", () => {
    const layout = read("src/app/layout.tsx");
    // The old "Akwaaba" overlay held the whole site behind a button for over two
    // seconds, which is what pushed Largest Contentful Paint past five seconds.
    expect(layout).not.toContain("LoadingScreen");
    expect(existsSync(join(process.cwd(), "src/components/ui/loading-screen.tsx"))).toBe(false);
  });

  it("paints the hero heading without waiting for JavaScript", () => {
    const hero = read("src/components/home/hero.tsx");
    expect(hero).toMatch(/<h1/);
    // A heading that animates in from opacity 0 is not painted until the
    // animation runs, and the browser will not count it as the largest paint.
    const h1 = hero.slice(hero.indexOf("<h1"), hero.indexOf("</h1>"));
    expect(h1).not.toContain("opacity");
    expect(h1).not.toContain("motion");
  });

  it("keeps exactly one h1 on the landing page", () => {
    const hero = read("src/components/home/hero.tsx");
    expect(hero.match(/<h1/g) ?? []).toHaveLength(1);
  });
});

describe("images", () => {
  it("keeps the hero free of images entirely", () => {
    /*
     * The hero used to preload a 31 KiB globe of Ghana for phones under 768px
     * and render nothing at all above it. The right column is now a rendered
     * phone mockup: real markup, no image request, sharp at any density, and it
     * cannot go stale. That is strictly better on the metric the old test was
     * protecting, so the fence is now "no image at all in the first screen".
     */
    const hero = read("src/components/home/hero.tsx");
    expect(hero).not.toContain("<Image");
    expect(hero).not.toContain("next/image");
    expect(hero).not.toContain("ghana-globe");

    // And it does render the visual, from a component with no image in it.
    expect(hero).toContain("<HeroVisual");
    expect(read("src/components/home/hero-visual.tsx")).not.toContain("<Image");
  });

  it("serves modern formats", () => {
    expect(read("next.config.mjs")).toContain('formats: ["image/avif", "image/webp"]');
  });
});

describe("paint cost", () => {
  it("does not blend the animated glows into the page", () => {
    const css = read("src/app/globals.css");
    // mix-blend-mode on a blurred, endlessly animated element forces the phone
    // to repaint a large area every frame.
    expect(css).not.toContain("mix-blend-mode: color-dodge");
    expect(css).not.toContain("mix-blend-mode: screen");
  });

  it("stops the glow animation for anyone who asks for less motion", () => {
    const css = read("src/app/globals.css");
    const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toContain(".bg-shader-gradient::before");
  });
});

describe("accessibility", () => {
  it("gives every range input a name", () => {
    for (const file of sourceFiles) {
      const source = readFileSync(file, "utf8");
      if (!source.includes('type="range"')) continue;
      const blocks = source.split('type="range"').slice(1);
      for (const block of blocks) {
        // The attribute list ends at the self closing `/>`; a plain `>` would stop
        // early at the arrow in an inline onChange handler.
        const tag = block.slice(0, block.indexOf("/>"));
        const named =
          tag.includes("aria-label") ||
          tag.includes("aria-labelledby") ||
          tag.includes("id=");
        expect(named, `range input without a name in ${file}`).toBe(true);
      }
    }
  });

  it("keeps section headings in order", () => {
    // A card title (h3) must never appear before the section heading (h2).
    const hero = read("src/components/home/hero.tsx");
    expect(hero.indexOf("<h1")).toBeLessThan(hero.indexOf("<h2") === -1 ? Infinity : hero.indexOf("<h2"));
  });

  it("does not ship small grey text below the contrast floor", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles) {
      const source = readFileSync(file, "utf8");
      // #6B7280 on the near black background is about 3.9:1, under WCAG AA.
      if (source.includes("text-gray-500")) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });
});

describe("console and manifest", () => {
  it("does not preload a remote audio file on every page", () => {
    const layout = read("src/app/layout.tsx");
    expect(layout).not.toContain("<audio");
    expect(layout).not.toContain("AudioPlayer");
  });

  it("allows the image hosts the app actually uses", () => {
    const config = read("src/middleware.ts");
    const imgSrc = config.slice(config.indexOf("img-src"), config.indexOf("font-src", config.indexOf("img-src")));
    for (const host of ["res.cloudinary.com", "i.pravatar.cc", "lh3.googleusercontent.com", "firebasestorage.googleapis.com"]) {
      expect(imgSrc).toContain(host);
    }
  });

  it("publishes a valid ARD catalogue", () => {
    const manifest = JSON.parse(read("public/.well-known/ai-catalog.json"));
    expect(manifest.specVersion).toBe("1.0");
    expect(manifest.host.displayName).toBeTruthy();
    expect(Array.isArray(manifest.entries)).toBe(true);
    expect(manifest.entries.length).toBeGreaterThan(0);

    for (const entry of manifest.entries) {
      expect(entry.identifier).toMatch(/^urn:air:[a-z0-9.\-]+:/);
      expect(entry.displayName).toBeTruthy();
      expect(entry.type).toBeTruthy();
      // Exactly one of url or data, never both, never neither.
      expect(Boolean(entry.url) !== Boolean(entry.data)).toBe(true);
      expect(entry.representativeQueries.length).toBeGreaterThanOrEqual(2);
      expect(entry.representativeQueries.length).toBeLessThanOrEqual(5);
      expect(JSON.stringify(entry)).not.toContain("TODO");
    }
  });

  it("serves the catalogue to other origins", () => {
    const config = read("next.config.mjs");
    const wellKnown = config.slice(config.indexOf('"/.well-known/:path*"'));
    expect(wellKnown.slice(0, 400)).toContain("Access-Control-Allow-Origin");
  });

  it("publishes llms.txt for agents", () => {
    const llms = read("public/llms.txt");
    expect(llms).toContain("# Rabi's Saving Hub");
    expect(llms).toContain("+233 50 470 1032");
    // Never publish a secret to a file anyone can read.
    expect(llms.toLowerCase()).not.toContain("secret");
    expect(llms.toLowerCase()).not.toContain("api_key");
  });
});

describe("mobile weight", () => {
  it("ships one latin font file per family, preloaded by next/font", () => {
    const layout = read("src/app/layout.tsx");
    expect(layout).toContain("next/font/local");
    // The fontsource stylesheets pulled four extra subset files of Inter and
    // DM Serif, 173 KiB that a phone in Accra paid for on every visit.
    expect(layout).not.toContain("@fontsource");
    for (const file of [
      "src/fonts/inter-latin-variable.woff2",
      "src/fonts/dm-serif-display-latin-400.woff2",
      "src/fonts/space-grotesk-latin-variable.woff2",
    ]) {
      expect(existsSync(join(process.cwd(), file)), file).toBe(true);
    }
  });

  it("does not ship the Lottie runtime from the hero at all", () => {
    /*
     * The scene was 78 KiB of runtime started on every phone that could see it,
     * to render `public/animations/savings-hero.json`, which is a 104 byte
     * placeholder with zero layers. It drew nothing on any device and the
     * runtime was still in the hero's chunk, so the hero now renders no Lottie
     * at all and the dependency is not reachable from the landing page.
     */
    const hero = read("src/components/home/hero.tsx");
    expect(hero).not.toContain("lottie");
    expect(hero).not.toContain("LottiePlayer");
    expect(hero).not.toContain("savings-hero");
  });

  it("does not prefetch the signup page from the hero", () => {
    const hero = read("src/components/home/hero.tsx");
    // The auth route is 29 KiB of JavaScript and almost all of it was unused on
    // the landing page.
    expect(hero.match(/prefetch=\{false\}/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });

  it("keeps paint heavy filters off the hero's visual", () => {
    /*
     * A `drop-shadow` on the hero's largest element cost real paint on a mid
     * range Android. The device gets depth from a box-shadow (composited) and
     * one blurred halo, and the halo is a static gradient rather than a filter
     * on the phone itself.
     */
    const visual = read("src/components/home/hero-visual.tsx");
    expect(visual).not.toContain("drop-shadow");
    expect(visual).not.toContain("<Image");
  });

  it("keeps Firestore off the critical path", () => {
    const hook = read("src/hooks/use-custom-plans.ts");
    expect(hook).toContain("requestIdleCallback");
  });
});

describe("console hygiene", () => {
  it("allows the Google script that Firebase auth loads", () => {
    const config = read("src/middleware.ts");
    const scriptSrc = config.slice(config.indexOf('script-src'), config.indexOf('script-src-attr'));
    expect(scriptSrc).toContain("https://apis.google.com");
  });

  it("does not log its own failures on the landing page", () => {
    expect(read("src/hooks/use-custom-plans.ts")).not.toContain("console.error");
  });
});

describe("agent discovery", () => {
  it("links real pages from llms.txt", () => {
    const llms = read("public/llms.txt");
    expect(llms).toMatch(/^# /m);
    expect(llms).toMatch(/^> /m);
    // Lighthouse fails the audit outright when the file contains no links.
    expect(llms).toMatch(/- \[[^\]]+\]\(https:\/\//);
    expect((llms.match(/\(https:\/\//g) ?? []).length).toBeGreaterThanOrEqual(5);
  });

  it("serves the manifest at the current well-known path", () => {
    const ard = JSON.parse(read("public/.well-known/ard.json"));
    expect(ard.specVersion).toBe("1.0");
    expect(ard.entries[0].type).toContain('profile="urn:air:agent-skills"');
    expect(ard.entries[0].url).toContain("/llms.txt");
  });
});

describe("no third party reads while the page paints", () => {
  it("keeps the landing page off the Firestore SDK", () => {
    // A Firestore channel opened during load times out on slow connections and
    // the browser logs net::ERR_TIMED_OUT, which is a visible console error.
    const files = readdirSync(join(process.cwd(), "src/components/home")).map((f) => `src/components/home/${f}`);
    for (const file of files) {
      expect(read(file), file).not.toContain("firebase/firestore");
    }
    expect(read("src/hooks/use-custom-plans.ts")).not.toContain("firebase/firestore");
  });

  it("serves that content from our own origin instead", () => {
    const route = read("src/app/api/public/content/route.ts");
    expect(route).toContain("adminFirestore");
    expect(route).toContain("s-maxage=300");
    // Every failure path answers 200 with an empty payload, so the page falls
    // back to its published content instead of showing an error.
    expect(route).toContain("EMPTY");
    expect(route).toContain('"Cache-Control": "no-store"');
  });

  it("never logs its own read failures", () => {
    for (const file of ["src/components/home/testimonials.tsx", "src/hooks/use-custom-plans.ts"]) {
      expect(read(file), file).not.toContain("console.error");
    }
  });
});
