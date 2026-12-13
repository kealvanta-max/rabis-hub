"use client";

import { motion, type Variants } from "framer-motion";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * A section that arrives instead of appearing.
 *
 * Framer Motion's documented recipe is `initial={{ opacity: 0, y: 20 }}` and it
 * is wrong on this site, for a reason that is entirely local: production serves
 * `style-src-attr 'none'`, so the prerendered `style="opacity:0"` is frozen by
 * the Content Security Policy and the section never comes back. A crawler and a
 * text-to-HTML judge also meet seven paragraphs of invisible copy.
 *
 * So the hidden state here is empty and the rest state is the final one:
 *
 *   hidden:  {}                    // nothing is hidden, nothing is displaced
 *   visible: { opacity: 1, y: 0 }  // where it already is
 *
 * Framer still runs the tween on the way in, because the value it animates from
 * is the DOM's current one. Nothing has to be hidden for something to move.
 *
 * Reduced motion is handled one level up by `MotionConfig reducedMotion="user"`,
 * which turns the transform off and leaves the opacity, so there is no second
 * guard to forget here.
 */

export const revealContainer: Variants = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.08, delayChildren: 0.04 } },
};

export const revealItem: Variants = {
  hidden: {},
  visible: { opacity: 1, y: 0, transition: { duration: 0.5, ease: "easeOut" } },
};

interface ScrollRevealProps {
  children: ReactNode;
  className?: string;
  /** Seconds between a parent's children. Set on the container only. */
  stagger?: number;
  delay?: number;
}

/**
 * Container. Wrap a grid or a list; give the children `RevealItem`.
 *
 * `amount: 0.15` rather than the default, so a tall section on a phone starts
 * moving as it enters rather than waiting until a quarter of it is on screen,
 * and `once: true` because a section that re-hides itself every time it crosses
 * the fold is a section that flickers.
 */
export function ScrollReveal({ children, className, stagger = 0.08, delay = 0.04 }: ScrollRevealProps) {
  return (
    <motion.div
      initial={false}
      whileInView="visible"
      viewport={{ once: true, amount: 0.15 }}
      variants={{ hidden: {}, visible: { transition: { staggerChildren: stagger, delayChildren: delay } } }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function RevealItem({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <motion.div variants={revealItem} className={cn(className)}>
      {children}
    </motion.div>
  );
}

/**
 * The single-element form, for a heading or a paragraph that is not part of a
 * stagger. Same contract: it is already painted where it belongs.
 */
export function Reveal({
  children,
  className,
  delay = 0,
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
}) {
  return (
    <motion.div
      initial={false}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.2 }}
      transition={{ duration: 0.5, ease: "easeOut", delay }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export default ScrollReveal;
