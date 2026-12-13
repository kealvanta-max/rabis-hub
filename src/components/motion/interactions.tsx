"use client";

import { useRef, type ReactNode } from "react";
import { useMotionValue, useMotionValueEvent, useSpring } from "framer-motion";

import { useRichPointer } from "@/components/motion/pointer";
import { cn } from "@/lib/utils";

/**
 * A magnetic layer inside an anchor.
 *
 * Why this is separate from `MagneticButton`:
 *
 * The hero's primary action has to stay a `next/link` anchor, not a button that
 * calls `router.push`: the anchor keeps prefetch, middle-click, and "open in new
 * tab". So the pull is applied to a wrapper *inside* the anchor, and the anchor
 * keeps its box, its focus ring and its semantics.
 *
 * Two consequences, both deliberate:
 *
 *   - The child ShimmerButton is `aria-hidden` and non-focusable. It carries the
 *     label visually; the anchor carries it for assistive technology, because a
 *     screen reader announcing "Join Rabi's plan" twice in a row is worse than
 *     the duplication inside the tree.
 *
 *   - The offset never exceeds `strength` pixels, so the anchor's hit box stays a
 *     superset of what is painted. A magnet that moves the target out from under
 *     the pointer is a target that misses.
 *
 * The offset is written as `--magnet-x` / `--magnet-y` and consumed by
 * `.magnetic` in the stylesheet: a `style` prop would be dropped by the CSP, and
 * this is the one path the whole site uses for runtime transforms.
 */
export function MagneticPull({
  children,
  className,
  strength = 10,
}: {
  children: ReactNode;
  className?: string;
  strength?: number;
}) {
  const fine = useRichPointer();
  const host = useRef<HTMLDivElement | null>(null);

  const rawX = useMotionValue(0);
  const rawY = useMotionValue(0);
  const spring = { stiffness: 260, damping: 20, mass: 0.5 } as const;
  const x = useSpring(rawX, spring);
  const y = useSpring(rawY, spring);

  useMotionValueEvent(x, "change", (value) => {
    host.current?.style.setProperty("--magnet-x", `${value.toFixed(2)}px`);
  });
  useMotionValueEvent(y, "change", (value) => {
    host.current?.style.setProperty("--magnet-y", `${value.toFixed(2)}px`);
  });

  function move(event: React.PointerEvent<HTMLDivElement>) {
    if (!fine || event.pointerType === "touch") return;
    const node = host.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dx = (event.clientX - (rect.left + rect.width / 2)) / (rect.width / 2);
    const dy = (event.clientY - (rect.top + rect.height / 2)) / (rect.height / 2);
    rawX.set(Math.max(-1, Math.min(1, dx)) * strength);
    rawY.set(Math.max(-1, Math.min(1, dy)) * strength);
  }

  function reset() {
    rawX.set(0);
    rawY.set(0);
  }

  return (
    <div
      ref={host}
      onPointerMove={move}
      onPointerLeave={reset}
      data-magnetic={fine ? "on" : "off"}
      className={cn("magnetic pointer-events-none", className)}
      aria-hidden="true"
    >
      {children}
    </div>
  );
}

/**
 * Hover feedback for a card: lift, a brighter border, and a sheen that tracks the
 * pointer.
 *
 * The sheen is the part that reads as expensive on a pricing card, and the part
 * that is easiest to get wrong. It is one pseudo-element driven by two custom
 * properties written on move (never a `style` attribute), and it exists only
 * while the pointer is over the card. No fine pointer, no layer: the component
 * drops every class that would create one.
 *
 * `as="li"` exists because the calculator's result list is a list, and wrapping
 * a card in a `div` there would break the list semantics that a screen reader
 * counts out loud.
 */
export function HoverFeedback({
  children,
  className,
  as = "div",
}: {
  children: ReactNode;
  className?: string;
  as?: "div" | "li";
}) {
  const fine = useRichPointer();
  const host = useRef<HTMLElement | null>(null);

  const mx = useMotionValue(50);
  const my = useMotionValue(50);

  useMotionValueEvent(mx, "change", (value) => {
    host.current?.style.setProperty("--sheen-x", `${value.toFixed(1)}%`);
  });
  useMotionValueEvent(my, "change", (value) => {
    host.current?.style.setProperty("--sheen-y", `${value.toFixed(1)}%`);
  });

  function move(event: React.PointerEvent<HTMLElement>) {
    if (!fine || event.pointerType === "touch") return;
    const node = host.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    mx.set(((event.clientX - rect.left) / rect.width) * 100);
    my.set(((event.clientY - rect.top) / rect.height) * 100);
  }

  const shared = {
    ref: (node: HTMLElement | null) => {
      host.current = node;
      // Seed the sheen at the centre so the first paint has a defined value
      // rather than relying on the CSS fallback after a pointer move lands.
      if (node) {
        node.style.setProperty("--sheen-x", "50%");
        node.style.setProperty("--sheen-y", "50%");
      }
    },
    onPointerMove: move,
    "data-hover": fine ? "sheen" : "static",
    className: cn(fine ? "hover-lift hover-sheen" : undefined, className),
  } as const;

  if (as === "li") return <li {...shared}>{children}</li>;
  return <div {...shared}>{children}</div>;
}
