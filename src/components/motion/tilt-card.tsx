"use client";

import { useRef, type ReactNode } from "react";
import { useMotionValue, useMotionValueEvent, useSpring } from "framer-motion";

import { useRichPointer } from "@/components/motion/pointer";
import { cn } from "@/lib/utils";

/**
 * A card that leans towards the pointer, by a controlled amount.
 *
 * The details are all about what happens on a phone, because that is where a 3D
 * effect on a full-width card stops being decoration and starts being nausea:
 *
 *   - **Disabled completely on touch.** Not "reduced": off. `useRichPointer`
 *     requires a fine pointer and a member who has not asked for less motion,
 *     and without it this renders a plain `<div>` with no listeners, no
 *     perspective and no compositor layer. That rule was explicit in the brief,
 *     and it is enforced here rather than at each call site.
 *
 *   - **Six degrees, not six tenths of a turn.** `maxTilt` defaults to 6deg. A
 *     pointer at the edge of a card is already a strong signal; the card only has
 *     to acknowledge it.
 *
 *   - **Rotate only.** No translate, no scale, no z. A card that moves toward the
 *     pointer while it is also rotating reads as a wobble, and the neighbouring
 *     cards make the wobble legible.
 *
 *   - **No `style` prop.** Production serves `style-src-attr 'none'`, so a
 *     framer `style={{ rotateX }}` is silently dropped on the deployed site while
 *     looking perfect locally. The angles are written as `--tilt-x` / `--tilt-y`
 *     and the transform lives on `.tilt` in the stylesheet.
 */
export interface TiltCardProps {
  children: ReactNode;
  className?: string;
  /** Outer tilt limit in degrees. */
  maxTilt?: number;
}

export default function TiltCard({ children, className, maxTilt = 6 }: TiltCardProps) {
  const richPointer = useRichPointer();
  const local = useRef<HTMLDivElement | null>(null);

  const px = useMotionValue(0); // -1 .. 1, horizontal position within the card
  const py = useMotionValue(0); // -1 .. 1, vertical position within the card

  const spring = { stiffness: 250, damping: 22, mass: 0.6 } as const;
  const sx = useSpring(px, spring);
  const sy = useSpring(py, spring);

  useMotionValueEvent(sx, "change", (value) => {
    local.current?.style.setProperty("--tilt-y", `${(-value * maxTilt).toFixed(2)}deg`);
  });
  useMotionValueEvent(sy, "change", (value) => {
    local.current?.style.setProperty("--tilt-x", `${(value * maxTilt).toFixed(2)}deg`);
  });

  function move(event: React.PointerEvent<HTMLDivElement>) {
    if (!richPointer || event.pointerType === "touch") return;
    const node = local.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    px.set(((event.clientX - rect.left) / rect.width - 0.5) * 2);
    py.set(((event.clientY - rect.top) / rect.height - 0.5) * 2);
  }

  function reset() {
    px.set(0);
    py.set(0);
  }

  if (!richPointer) {
    // A plain div: no perspective, no listeners, nothing to animate.
    return <div className={className}>{children}</div>;
  }

  return (
    <div
      ref={local}
      onPointerMove={move}
      onPointerLeave={reset}
      onBlur={reset}
      data-tilt="on"
      className={cn("tilt", className)}
    >
      {children}
    </div>
  );
}
