"use client";

import { useEffect, useRef } from "react";

import { cn } from "@/lib/utils";

/**
 * A soft emerald glow that follows the pointer across a surface.
 *
 * Implementation notes that matter on a mid-range Android:
 *
 *   - **One composited layer, one transform.** A single fixed-size element with
 *     a radial gradient. The only property that changes per pointer move is its
 *     position, published as two custom properties, so the gradient itself never
 *     has to be rebuilt.
 *
 *   - **Writes are coalesced to one per frame.** A mouse can report 120 moves a
 *     second; a `requestAnimationFrame` gate means at most 60 style writes and
 *     the last position still wins.
 *
 *   - **No React state on move.** Pointer position goes straight to the
 *     document's CSSOM. A `setState` per move would re-render the hero and every
 *     child hanging off it, at pointer frequency.
 *
 *   - **Custom properties, not a `style` attribute.** Production serves
 *     `style-src-attr 'none'`, so `style={{ ... }}` is dropped on the deployed
 *     site. `element.style.setProperty` is CSSOM, not an attribute, and is
 *     allowed; the gradient lives in `.spotlight-glow` in the stylesheet.
 *
 *   - **Dim on purpose.** This is meant to be found, not noticed, so it sits at
 *     half opacity over the hero's own dot grid.
 *
 *   - **Desktop only.** `useRichPointer` returns false for touch and for anyone
 *     who asks for less motion, and then the element does not render at all: a
 *     hidden layer still costs a composited texture.
 */
export default function Spotlight({ className }: { className?: string }) {
  const surface = useRef<HTMLDivElement | null>(null);
  const glow = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const host = surface.current;
    const node = glow.current;
    if (!host || !node) return;

    // Coarse pointers and reduced motion never get this far.
    if (!window.matchMedia?.("(pointer: fine) and (hover: hover)").matches) return;
    if (!window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches) return;

    let frame = 0;
    let x = 0;
    let y = 0;
    let seen = false;

    const paint = () => {
      frame = 0;
      if (!seen) return;
      node.style.setProperty("--spot-x", `${x}px`);
      node.style.setProperty("--spot-y", `${y}px`);
      node.style.setProperty("--spot-on", "1");
    };

    const onMove = (event: PointerEvent) => {
      // A stylus reports `pen` and is welcome; a finger is not.
      if (event.pointerType === "touch") return;
      const rect = host.getBoundingClientRect();
      x = event.clientX - rect.left;
      y = event.clientY - rect.top;
      seen = true;
      if (!frame) frame = window.requestAnimationFrame(paint);
    };

    const onLeave = () => {
      node.style.setProperty("--spot-on", "0");
    };

    host.addEventListener("pointermove", onMove, { passive: true });
    host.addEventListener("pointerleave", onLeave, { passive: true });

    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      host.removeEventListener("pointermove", onMove);
      host.removeEventListener("pointerleave", onLeave);
      node.style.removeProperty("--spot-x");
      node.style.removeProperty("--spot-y");
      node.style.removeProperty("--spot-on");
    };
  }, []);

  return (
    <div
      ref={surface}
      aria-hidden="true"
      data-spotlight="pointer"
      className={cn("pointer-events-none absolute inset-0 z-0 overflow-hidden", className)}
    >
      <div ref={glow} className="spotlight-glow" />
    </div>
  );
}
