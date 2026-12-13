"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";

/**
 * A menu that scales out of the control that opened it.
 *
 * Three details, and the first two are the whole point:
 *
 *   - **Origin.** `origin-top-right` in the class list is not decoration. A menu
 *     that grows from its own centre reads as a dialog that appeared; a menu that
 *     grows from the button the member just pressed reads as the same control
 *     opening. That is the only difference between the two, and it is a class.
 *
 *   - **Exit.** `AnimatePresence` keeps the node mounted for the 0.16s of the
 *     fade out. Without it the menu vanishes on the frame the state flips, which
 *     is the shape of "it just disappears" in every dropdown that feels cheap.
 *
 *   - **One origin per side.** `align="left"` grows from the top left (language
 *     picker on a phone, profile menu in a toolbar), `align="right"` from the top
 *     right. The caller owns the absolute positioning; this owns the motion.
 *
 * The transform is a `motion` prop rather than a class so the policy never sees
 * a style attribute at rest: with `initial={false}` there is nothing to prerender
 * and the closed menu is not in the tree at all.
 */

export type MenuAlign = "left" | "right";

export interface AnimatedMenuProps {
  open: boolean;
  /** Accessible name for the popup. */
  label: string;
  align?: MenuAlign;
  /**
   * Overrides the corner the panel grows from. Responsive variants work here
   * (`origin-bottom-left md:origin-top-right`), which is what a dropdown that
   * flips above the trigger on a phone needs: it should also grow upwards.
   */
  origin?: string;
  /** Extra classes for positioning and width. */
  className?: string;
  children: React.ReactNode;
}

export default function AnimatedMenu({
  open,
  label,
  align = "right",
  origin,
  className,
  children,
}: AnimatedMenuProps) {
  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          role="menu"
          aria-label={label}
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.96 }}
          transition={{ duration: 0.16, ease: "easeOut" }}
          className={[
            "absolute z-[9999] overflow-hidden rounded-xl border border-white/10",
            "bg-navy-dark/95 shadow-2xl shadow-black/40 backdrop-blur-xl",
            origin ?? (align === "right" ? "origin-top-right" : "origin-top-left"),
            className ?? "",
          ].join(" ")}
        >
          {children}
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

/**
 * Dismissal for any popup: a click outside, or Escape.
 *
 * Both are here because both are expected, and Escape is the one that is
 * routinely forgotten: a menu that traps a keyboard user until they tab out of
 * the page is a menu that has taken the page hostage. `onEscape` is called
 * *and* focus goes back to the trigger, because a closed menu that leaves focus
 * on a removed node drops the member at the top of the document.
 */
export function useDismiss(
  open: boolean,
  close: () => void,
  ref: React.RefObject<HTMLElement | null>,
  trigger?: React.RefObject<HTMLElement | null>
) {
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    if (!open) return;

    const onPointer = (event: MouseEvent | TouchEvent) => {
      const node = ref.current;
      if (node && !node.contains(event.target as Node)) closeRef.current();
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      closeRef.current();
      trigger?.current?.focus();
    };

    document.addEventListener("mousedown", onPointer);
    document.addEventListener("touchstart", onPointer, { passive: true });
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("touchstart", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, ref, trigger]);
}

/** Small helper so a trigger can report whether its menu is showing. */
export function useMenu(initial = false) {
  const [open, setOpen] = useState(initial);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  return {
    open,
    setOpen,
    toggle: () => setOpen((value) => !value),
    close: () => setOpen(false),
    trigger,
    panel,
  };
}
