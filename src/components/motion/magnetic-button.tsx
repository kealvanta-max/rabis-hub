"use client";

import { forwardRef, useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { useMotionValue, useMotionValueEvent, useSpring } from "framer-motion";

import { useRichPointer } from "@/components/motion/pointer";
import { cn } from "@/lib/utils";

/**
 * A gentle magnetic pull towards the pointer.
 *
 * The rules this was built to, all of them from watching a phone in one hand:
 *
 *   - **Only for real pointers.** Disabled entirely on touch and when the member
 *     asks for less motion. `useRichPointer` answers both questions at once, so a
 *     component cannot apply half the guard.
 *
 *   - **The pull is capped in pixels, not percent.** Ten pixels is a hint. The
 *     first version of this moved with the pointer across the whole button,
 *     which meant the button ran away from the cursor she was aiming with.
 *
 *   - **Hover only.** Computed on `pointermove` and cleared on `pointerleave`, so
 *     a tap on a phone never moves anything and the button cannot shift out from
 *     under a click.
 *
 *   - **Disabled buttons do not move.** A magnetic target that cannot be pressed
 *     reads as a target that works.
 *
 *   - **It never resizes the target.** Transform only, so the hit box stays
 *     exactly where Fitts's law put it.
 *
 * The transform is applied through `.magnetic` reading `--magnet-x` /
 * `--magnet-y`, not through a `style` prop or a motion transform prop: production
 * serves `style-src-attr 'none'`, and both of those compile to a style attribute.
 * The spring still does the easing; it writes a custom property on each frame
 * instead of a matrix.
 */

const PULL = 10;
const SPRING = { stiffness: 260, damping: 20, mass: 0.5 } as const;

export interface MagneticButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  children: ReactNode;
  /** How far the button may travel, in pixels. */
  strength?: number;
}

const MagneticButton = forwardRef<HTMLButtonElement, MagneticButtonProps>(
  ({ children, className, strength = PULL, onPointerMove, onPointerLeave, disabled, ...props }, forwarded) => {
    const richPointer = useRichPointer();
    const local = useRef<HTMLButtonElement | null>(null);

    const rawX = useMotionValue(0);
    const rawY = useMotionValue(0);
    const x = useSpring(rawX, SPRING);
    const y = useSpring(rawY, SPRING);

    // Two writes per frame at most, and none at rest: the spring settles and
    // stops. `style.setProperty` is CSSOM, which the policy allows.
    useMotionValueEvent(x, "change", (value) => {
      local.current?.style.setProperty("--magnet-x", `${value.toFixed(2)}px`);
    });
    useMotionValueEvent(y, "change", (value) => {
      local.current?.style.setProperty("--magnet-y", `${value.toFixed(2)}px`);
    });

    // A pointer that leaves the window while over the button never fires
    // `pointerleave`, which would strand the offset. Reset on blur and unmount.
    useEffect(() => {
      const node = local.current;
      if (!node) return;
      return () => {
        node.style.removeProperty("--magnet-x");
        node.style.removeProperty("--magnet-y");
      };
    }, []);

    const live = richPointer && !disabled;

    function move(event: React.PointerEvent<HTMLButtonElement>) {
      onPointerMove?.(event);
      if (!live || event.pointerType === "touch") return;
      const node = local.current;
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
      <button
        {...props}
        ref={(node) => {
          local.current = node;
          if (typeof forwarded === "function") forwarded(node);
          else if (forwarded) forwarded.current = node;
        }}
        data-magnetic={live ? "on" : "off"}
        onPointerMove={move}
        onPointerLeave={(event) => {
          onPointerLeave?.(event);
          reset();
        }}
        onBlur={reset}
        disabled={disabled}
        className={cn(
          "magnetic inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl px-6 font-semibold",
          "transition-[background-color,box-shadow,border-color,scale] duration-200",
          "hover-glow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:ring-offset-2 focus-visible:ring-offset-[#020C06]",
          disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer",
          className
        )}
      >
        {children}
      </button>
    );
  }
);

MagneticButton.displayName = "MagneticButton";
export default MagneticButton;
