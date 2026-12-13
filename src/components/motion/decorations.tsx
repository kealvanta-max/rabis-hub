"use client";

import dynamic from "next/dynamic";

/**
 * The two document-level decorations, loaded after the page is interactive.
 *
 * Neither is in the initial JavaScript for a route, and that is the point:
 *
 *   - A cursor replacement is worth nothing until the pointer has moved, which
 *     is strictly after hydration.
 *   - Back-to-top cannot exist until the member has scrolled 400 pixels, which is
 *     later still.
 *
 * Mounting them directly from the root layout put about four kilobytes into
 * every route's first load, including `/auth`, which is the one screen where a
 * slow first paint costs a member. A separate chunk fetched after hydration
 * does not make that trade.
 *
 * `ssr: false` is correct here rather than a shortcut: both components decide
 * whether they exist at all from `matchMedia` and `scrollY`, so they render
 * nothing on the server and nothing on the first client paint either.
 */
const CustomCursor = dynamic(() => import("@/components/motion/custom-cursor"), { ssr: false });
const BackToTop = dynamic(() => import("@/components/motion/back-to-top"), { ssr: false });

export default function MotionDecorations() {
  return (
    <>
      <CustomCursor />
      <BackToTop />
    </>
  );
}
