"use client";

import { ReactLenis } from "lenis/react";
import { ReactNode, useEffect, useState } from "react";

/**
 * Lenis, configured for a page with a fixed header.
 *
 * It was already here and it already bailed out for anyone who asks for less
 * motion, so this keeps one Lenis instance rather than adding a second root that
 * would fight the first. Three additions:
 *
 *   - **`anchors` + `offset`.** Lenis claims wheel events, and an anchor jump is
 *     a scroll it has to own: with this off, clicking "How it works" moved the
 *     page under Lenis's feet and it snapped back. The offset clears the header,
 *     which is 64 pixels on a phone and 80 on a desktop. `scroll-margin-top` on
 *     the target is honoured as well (Lenis reads it), and the two add, so this
 *     value only has to be the extra breathing room.
 *
 *   - **`stopInertiaOnNavigate`.** A route change used to inherit the previous
 *     page's momentum, so landing on /guide arrived already scrolling.
 *
 *   - **`syncTouch: false`.** Touch scrolling is left entirely to the browser.
 *     Smoothing a finger drag replaces the platform's own momentum, which is the
 *     one thing a mid-range Android does noticeably better than any script.
 *
 * `duration`, not `lerp`: Lenis ignores `lerp` when `duration` is set, and 1.15s
 * is the point where a jump between sections reads as a glide rather than a
 * journey. The wheel is untouched at `wheelMultiplier: 1`, so normal scrolling
 * feels exactly like normal scrolling.
 */
export function SmoothScroll({ children }: { children: ReactNode }) {
  // Honour the OS "reduce motion" setting: smooth scrolling is disabled for
  // users who get motion sickness, and stays on for everyone else.
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;

    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduceMotion(query.matches);

    update();
    query.addEventListener?.("change", update);
    return () => query.removeEventListener?.("change", update);
  }, []);

  if (reduceMotion) {
    return <>{children}</>;
  }

  return (
    <ReactLenis
      root
      options={{
        duration: 1.15,
        smoothWheel: true,
        wheelMultiplier: 1,
        infinite: false,
        // Anchor links glide instead of jumping, and stop below the header.
        anchors: { offset: -12 },
        stopInertiaOnNavigate: true,
        // The browser keeps touch scrolling; see the note above.
        syncTouch: false,
      }}
    >
      {children}
    </ReactLenis>
  );
}
