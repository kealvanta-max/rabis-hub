"use client";

import Link from "next/link";
import { BackgroundBeams } from "@/components/ui/background-beams";
import { Spotlight } from "@/components/ui/spotlight";
import PointerSpotlight from "@/components/motion/spotlight";
import { MagneticPull } from "@/components/motion/interactions";
import { useTranslation } from "@/context/i18n-context";
import { MoveRight } from "lucide-react";
import HeroVisual from "@/components/home/hero-visual";

/*
 * The first screen, built to paint immediately.
 *
 * Everything here used to fade in from `opacity: 0` on a timer, and the page
 * sat behind a full screen "Akwaaba" gate until somebody tapped Enter. Both are
 * fatal for Largest Contentful Paint, because a browser will not count a
 * heading as painted until it is actually visible. On a mid range Android that
 * pushed the largest paint out past five seconds.
 *
 * So the words are in the document, visible, with no entrance animation and no
 * gate.
 *
 * The layout was rewritten for desktop. It used to be one centred column on
 * every breakpoint, so at 1440 pixels the copy filled the left third and the
 * remaining two thirds held a 104 byte Lottie placeholder (zero layers) over a
 * gradient. The structure is now a real grid: copy on the left, a rendered
 * phone showing the running round on the right, and spacing measured rather
 * than inherited. The grid and the device live in `globals.css` under
 * "HERO LAYOUT AND THE PHONE" because most of it is breakpoint specific and
 * reads better as CSS than as forty Tailwind utilities.
 */

/*
 * Three facts, no invented ones.
 *
 * This used to read "2K+ members", "GH₵5M+ saved" and a "98% success rate".
 * None of them were true, none were sourced, and a visitor who does the maths on
 * a GH₵6 plan can see they do not add up. Worse, the last one is a performance
 * promise about other people's money, which nobody here is in a position to make.
 *
 * What is left is checkable from this app: the floor price Rabi actually quotes,
 * when a round pays out, and the fact that a person answers. Those are the
 * things a new member is really deciding on.
 */
const STATS = [
  { key: "hero_stat_members" as const, unitKey: "hero_stat_members_unit" as const, value: "GH₵6" },
  { key: "hero_stat_saved" as const, unitKey: "hero_stat_saved_unit" as const, value: "5 days" },
  { key: "hero_stat_rate" as const, unitKey: "hero_stat_rate_unit" as const, value: "WhatsApp" },
];

export default function HeroSection() {
  const { t } = useTranslation();

  return (
    <section className="hero-section relative flex items-center overflow-hidden bg-shader-gradient hero-dots">
      <BackgroundBeams />
      <Spotlight className="-top-40 left-0 md:left-20 md:-top-20" fill="white" />
      {/*
        The pointer glow sits under the copy and over the dot grid, so the grid
        is lit rather than covered. It renders nothing at all without a fine
        pointer, so a phone never pays for the layer.
      */}
      <PointerSpotlight />

      <div className="relative z-10 mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="hero-grid">
          {/* ---- Left column: the message, readable before any JavaScript ---- */}
          <div className="min-w-0 text-center lg:text-left">
            <div className="hero-eyebrow inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-primary/40 bg-primary/10 px-4 py-1.5 glass-card">
              <span className="h-2 w-2 rounded-full bg-primary" aria-hidden="true" />
              <span className="font-grotesk text-[11px] font-semibold uppercase tracking-widest text-white md:text-xs">
                {t.hero_badge}
              </span>
            </div>

            {/*
              Two classes, both measured: `.hero-headline` sets a 1.15 line
              height and a 13 character measure, because at display sizes the
              serif's x-height makes anything under 1.1 set the lines touching,
              and a longer measure leaves an orphan on the last line.
            */}
            <h1 className="hero-headline font-display text-white">{t.hero_heading}</h1>

            <p className="mt-6 text-base font-medium text-primary/90 sm:text-lg md:text-xl">
              {t.hero_subheading}{" "}
              <span className="rounded-lg bg-primary/20 px-2 italic text-white">{t.hero_susu}</span>
            </p>

            {/*
              500 pixels, which is about 62 characters at this size and the top
              of the comfortable range; 1.65 line height. Across the full column
              it ran to 95 characters and the eye lost its place on the return.
            */}
            <p className="hero-copy mt-6 font-sans text-sm text-gray-200 sm:text-base md:text-lg">
              <span className="block text-base font-semibold text-white sm:text-lg">
                The susu you already know, with a record you can check.
              </span>
              <span className="mt-3 block">{t.hero_description}</span>
            </p>

            {/*
              The button row. Two things changed:

                - 24 pixels apart, and 32 on a desktop. They were 16, which on a
                  phone put the primary and the secondary close enough to read
                  as one control with a seam.
                - The primary is solid brand emerald and the secondary is a
                  ghost: transparent, one pixel border, no fill. They used to be
                  a dark shimmer button and a dark glass button, which at a
                  glance carried the same visual weight for two very different
                  actions.
            */}
            <div className="mt-10 flex flex-col items-stretch justify-center gap-6 sm:flex-row sm:items-center lg:mt-12 lg:justify-start lg:gap-8">
              {/*
                The one magnetic control on the page, and it stays a `<Link>`:
                the pull is a wrapper inside the anchor, so prefetch,
                middle-click and "open in new tab" all survive. A button that
                calls `router.push` quietly loses all three.
              */}
              <Link
                href="/auth?mode=signup"
                prefetch={false}
                className="group relative inline-flex min-h-[52px] items-center justify-center rounded-full bg-primary px-8 text-sm font-bold text-[#02160C] shadow-[0_10px_30px_-12px_rgba(16,185,129,0.9)] transition-colors duration-200 hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:ring-offset-4 focus-visible:ring-offset-[#020C06] md:text-base"
              >
                <MagneticPull className="pointer-events-none inline-flex items-center justify-center">
                  <span className="whitespace-normal text-center">{t.hero_cta}</span>
                </MagneticPull>
              </Link>

              {/*
                The ghost. `border-white/20` at rest, emerald on hover, and no
                background at any point, so the hierarchy between the two
                controls is legible with the colour turned off. The arrow is the
                only thing that moves, and only one pixel.
              */}
              <Link
                href="/guide"
                prefetch={false}
                className="group relative inline-flex min-h-[52px] items-center justify-center gap-2 rounded-full border border-white/20 bg-transparent px-8 text-sm font-semibold text-white transition-colors duration-200 hover:border-primary/60 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:ring-offset-4 focus-visible:ring-offset-[#020C06] md:text-base"
              >
                How It Works
                <MoveRight
                  className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-1"
                  aria-hidden="true"
                />
              </Link>
            </div>

            {/* The three checkable facts, as a rule under the buttons. */}
            <dl className="mx-auto mt-12 grid w-full max-w-lg grid-cols-3 gap-4 border-t border-white/10 pt-8 sm:gap-8 lg:mx-0 lg:mt-16 lg:gap-10">
              {STATS.map((stat) => (
                <div key={stat.value} className="text-center lg:text-left">
                  {/*
                    dd before dt is valid inside a single div wrapper per HTML5,
                    and the visual order is deliberate. The label is above the
                    value here because "Plans from" then "GH₵6" reads as a
                    sentence, which is how it is spoken to a reader.
                  */}
                  <dt className="font-grotesk text-[11px] uppercase tracking-[0.14em] text-gray-300">
                    {t[stat.key]}
                  </dt>
                  <dd className="mt-1 text-lg font-semibold text-primary sm:text-xl md:text-2xl">{stat.value}</dd>
                  <dd className="mt-0.5 text-[11px] leading-snug text-gray-300">{t[stat.unitKey]}</dd>
                </div>
              ))}
            </dl>
          </div>

          {/* ---- Right column: the round, shown rather than described ---- */}
          <HeroVisual />
        </div>
      </div>

      <div className="absolute bottom-6 left-1/2 hidden -translate-x-1/2 flex-col items-center gap-2 sm:flex">
        <span className="font-grotesk text-[10px] uppercase tracking-[0.3em] text-gray-400">{t.hero_scroll}</span>
        <div className="h-10 w-[1px] bg-gradient-to-b from-primary/50 to-transparent" aria-hidden="true" />
      </div>
    </section>
  );
}
