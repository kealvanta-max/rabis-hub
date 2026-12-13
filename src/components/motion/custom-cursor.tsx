"use client";

import { useEffect, useRef, useState } from "react";

/**
 * A dot plus a ring that follows it on a spring.
 *
 * What makes this feel expensive is entirely about delay: the dot is the real
 * pointer position and moves instantly, the ring lags behind and catches up. Two
 * elements moving at the same speed would be a cursor with extra steps.
 *
 * The constraints, in order of how badly they break things when ignored:
 *
 *   1. **Never on touch.** There is no pointer to replace, so a replacement would
 *      sit wherever the last tap landed. `(pointer: fine) and (hover: hover)` is
 *      the only check that excludes a touch laptop's screen as well as a phone.
 *   2. **Never when motion is reduced.** The lag *is* the effect, so with it gone
 *      there is nothing left but a slower pointer.
 *   3. **Never over text.** `input`, `textarea`, `select` and `[contenteditable]`
 *      keep the native caret and the I-beam. A ring chasing a caret is unusable.
 *   4. **The native cursor stays.** This is additive. Hiding the system cursor
 *      and drawing a replacement is how sites end up with an invisible pointer
 *      when a script fails; the default pointer also has to keep working over a
 *      scrollbar, a `<select>`, or an embed.
 *   5. **`pointer-events-none` on both layers.** A decorative element that
 *      swallows a click is the most expensive bug on this list to find.
 *
 * Sizes and colours live in `.cursor-dot` / `.cursor-ring` in the stylesheet, not
 * in a `style` prop, because production serves `style-src-attr 'none'`. Position
 * is the only thing written from JavaScript, through the CSSOM.
 */

const INTERACTIVE = 'a[href], button, [role="button"], input[type="submit"], summary, label[for]';
const TEXTY = 'input, textarea, select, [contenteditable="true"]';

/** How hard the ring chases the dot. Higher is tighter. */
const FOLLOW = 0.18;

export default function CustomCursor() {
  const dot = useRef<HTMLDivElement | null>(null);
  const ring = useRef<HTMLDivElement | null>(null);
  const [enabled, setEnabled] = useState(false);

  // Decided after mount, never during render: reading matchMedia while
  // rendering makes the server markup and the first client markup disagree.
  useEffect(() => {
    const fine = window.matchMedia?.("(pointer: fine) and (hover: hover)");
    const still = window.matchMedia?.("(prefers-reduced-motion: no-preference)");
    if (!fine?.matches || !still?.matches) return;
    setEnabled(true);
    // The class lets CSS hide the native pointer on interactive elements only
    // where this component is actually running, so a failed hydration cannot
    // leave the page with no cursor at all.
    document.documentElement.dataset.customCursor = "on";
    return () => {
      delete document.documentElement.dataset.customCursor;
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const dotNode = dot.current;
    const ringNode = ring.current;
    if (!dotNode || !ringNode) return;

    let raf = 0;
    let targetX = -100;
    let targetY = -100;
    let ringX = -100;
    let ringY = -100;
    let over = false;
    /*
     * Starts hidden and is flipped by the first pointer move.
     *
     * The visibility rule is "hidden over a text field, shown everywhere else",
     * and the first version only wrote it when the *value changed*, so the
     * initial state (hidden) matched the first computed state (not over a text
     * field, therefore false) and the cursor never appeared at all. Comparing
     * against the current DOM state instead of a sibling flag is what fixes it.
     */
    let hiding = true;
    let seen = false;

    const show = (visible: boolean) => {
      dotNode.dataset.hidden = visible ? "false" : "true";
      ringNode.dataset.hidden = visible ? "false" : "true";
    };

    const onMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      targetX = event.clientX;
      targetY = event.clientY;

      if (!seen) {
        // First sight of the pointer: start the ring where the dot is, so it
        // does not fly in from the corner of the screen.
        ringX = targetX;
        ringY = targetY;
        seen = true;
      }

      const el = event.target as Element | null;
      const isText = Boolean(el?.closest?.(TEXTY));
      const isOver = !isText && Boolean(el?.closest?.(INTERACTIVE));

      if (isText !== hiding) {
        hiding = isText;
        show(!hiding);
      }
      if (isOver !== over) {
        over = isOver;
        ringNode.dataset.over = over ? "true" : "false";
      }

      if (!raf) raf = window.requestAnimationFrame(tick);
    };

    const onOut = (event: PointerEvent) => {
      // Leaving the window, not leaving an element.
      if (event.relatedTarget) return;
      seen = false;
      hiding = true;
      show(false);
    };

    const tick = () => {
      ringX += (targetX - ringX) * FOLLOW;
      ringY += (targetY - ringY) * FOLLOW;

      const settled = Math.abs(targetX - ringX) < 0.1 && Math.abs(targetY - ringY) < 0.1;
      if (settled) {
        ringX = targetX;
        ringY = targetY;
      }

      dotNode.style.setProperty("--cursor-x", `${targetX}px`);
      dotNode.style.setProperty("--cursor-y", `${targetY}px`);
      ringNode.style.setProperty("--cursor-x", `${ringX.toFixed(2)}px`);
      ringNode.style.setProperty("--cursor-y", `${ringY.toFixed(2)}px`);

      // The loop stops when the ring has caught up: an idle page runs no
      // JavaScript for this at all.
      raf = settled ? 0 : window.requestAnimationFrame(tick);
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerout", onOut, { passive: true });

    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerout", onOut);
      dotNode.removeAttribute("style");
      ringNode.removeAttribute("style");
    };
  }, [enabled]);

  if (!enabled) return null;

  return (
    <>
      <div ref={ring} aria-hidden="true" data-cursor="ring" data-hidden="true" data-over="false" className="cursor-ring" />
      <div ref={dot} aria-hidden="true" data-cursor="dot" data-hidden="true" className="cursor-dot" />
    </>
  );
}
