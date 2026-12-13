"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowUp } from "lucide-react";
import { useLenis } from "lenis/react";

import { useMotionAllowed } from "@/components/motion/pointer";

/**
 * Up-arrow, only once there is something above you.
 *
 * Four hundred pixels is the threshold, and it is not arbitrary: the hero on a
 * phone is about 700 pixels, so at 400 the member has started reading the first
 * real section and the page has begun to feel long. Below that the arrow would be
 * a permanent decoration on a screen that already fits.
 *
 * The scroll it performs goes through Lenis when Lenis is running, so the glide
 * matches every other scroll on the page. `window.scrollTo` still works, but it
 * fights the smoothed position and the page jumps and settles; Lenis owns the
 * position, so Lenis does the moving. On a reduced-motion session there is no
 * Lenis instance (the provider renders children unwrapped), and the native jump
 * is instant, which is exactly what was asked for.
 *
 * The button sits above the phone dock and clears the WhatsApp bubble on desktop.
 */
const THRESHOLD = 400;

export default function BackToTop() {
  const [shown, setShown] = useState(false);
  const lenis = useLenis();
  const motionAllowed = useMotionAllowed();

  useEffect(() => {
    const onScroll = () => setShown(window.scrollY > THRESHOLD);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  /**
   * Lenis listens on the root element, which is the window here, so a plain
   * `scrollTo` would animate the native position while Lenis is still writing
   * its own, and the two overwrite each other frame by frame. One owner.
   */
  function toTop() {
    if (lenis) {
      lenis.scrollTo(0, { duration: 1.1 });
      return;
    }
    window.scrollTo({ top: 0, behavior: motionAllowed ? "smooth" : "auto" });
  }

  return (
    <AnimatePresence>
      {shown ? (
        <motion.button
          type="button"
          onClick={toTop}
          aria-label="Back to top"
          /*
           * This one may use a real hidden state: it is mounted by an effect
           * only after 400 pixels of scroll, so there is no prerendered markup
           * and nothing for the CSP to freeze. The landing sections cannot do
           * this, because they ship in the HTML.
           */
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 8 }}
          transition={{ duration: 0.2, ease: "easeOut" }}
          className={[
            // Bottom-left on a phone clears the WhatsApp bubble and the dock's
            // Chat tab; desktop puts it on the left rail, out of the thumb's way.
            "fixed bottom-32 left-4 z-[9986] md:bottom-24 md:left-6",
            "flex h-11 w-11 items-center justify-center rounded-full",
            "border border-emerald-300/30 bg-[#04120B]/80 text-emerald-100 backdrop-blur-md",
            "shadow-lg shadow-black/40 transition-colors hover:border-emerald-300/60 hover:bg-emerald-400/15",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:ring-offset-2 focus-visible:ring-offset-[#020C06]",
          ].join(" ")}
        >
          <ArrowUp className="h-5 w-5" aria-hidden="true" />
        </motion.button>
      ) : null}
    </AnimatePresence>
  );
}
