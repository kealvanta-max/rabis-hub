"use client";

import { useEffect, useState } from "react";

/**
 * Who is holding the phone, and do they want things to move.
 *
 * Every effect in this folder needs the same two answers before it is allowed to
 * run, and getting either wrong is a bug rather than a taste question:
 *
 *   - A mouse-following effect on a touch screen has no pointer to follow. The
 *     browser synthesises one at the last tap, so the effect either parks itself
 *     where the finger last was or fires on a tap that was meant for a link.
 *   - An animation the member asked the operating system to remove is not a
 *     flourish, it is the thing that makes her queasy.
 *
 * Both start `false` and are set in an effect, never during render. Reading
 * `matchMedia` while rendering makes the server markup and the first client
 * markup disagree, and React then throws the whole subtree away and rebuilds it,
 * which is a visible flash on exactly the slow phone this is for.
 */

function query(match: string): MediaQueryList | null {
  if (typeof window === "undefined" || !window.matchMedia) return null;
  return window.matchMedia(match);
}

/** True only for a precise pointer: a mouse, a trackpad, or a stylus. */
export function useFinePointer(): boolean {
  const [fine, setFine] = useState(false);

  useEffect(() => {
    const list = query("(pointer: fine) and (hover: hover)");
    if (!list) return;
    const update = () => setFine(list.matches);
    update();
    list.addEventListener?.("change", update);
    return () => list.removeEventListener?.("change", update);
  }, []);

  return fine;
}

/** True when the member has *not* asked the system to reduce motion. */
export function useMotionAllowed(): boolean {
  const [allowed, setAllowed] = useState(false);

  useEffect(() => {
    const list = query("(prefers-reduced-motion: no-preference)");
    if (!list) return;
    const update = () => setAllowed(list.matches);
    update();
    list.addEventListener?.("change", update);
    return () => list.removeEventListener?.("change", update);
  }, []);

  return allowed;
}

/**
 * One hook for the two conditions a decorative pointer effect needs.
 *
 * Returning a single boolean rather than two means a component cannot apply
 * half a guard, which is the shape of every version of this bug: tilt disabled
 * on touch but the magnetic pull left on.
 */
export function useRichPointer(): boolean {
  const fine = useFinePointer();
  const allowed = useMotionAllowed();
  return fine && allowed;
}
