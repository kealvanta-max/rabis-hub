"use client";
import React from "react";
import { cn } from "@/lib/utils";
import { useCssVars } from "@/lib/css-vars";

export interface ShimmerButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /**
   * Render a `<span>` with the button's look instead of a `<button>`.
   *
   * Used when the shimmer is the *visual* half of a real control that lives
   * around it: the hero's primary action is a `next/link` anchor wrapping this
   * span. A `<button>` inside an `<a>` is invalid HTML and gives a screen reader
   * two controls for one action; a span is neither focusable nor announced, so
   * the anchor keeps the name, the focus ring, and the click.
   */
  asChildOfLink?: boolean;
  shimmerColor?: string;
  shimmerSize?: string;
  borderRadius?: string;
  shimmerDuration?: string;
  background?: string;
  className?: string;
  children?: React.ReactNode;
}

const ShimmerButton = React.forwardRef<HTMLButtonElement, ShimmerButtonProps>(
  (
    {
      asChildOfLink = false,
      shimmerColor = "#ffffff",
      shimmerSize = "0.05em",
      shimmerDuration = "3s",
      borderRadius = "100px",
      background = "rgba(0, 0, 0, 1)",
      className,
      children,
      ...props
    },
    forwardedRef,
  ) => {
    /*
     * The theme values arrive as props, so they cannot be Tailwind classes. They
     * are published as CSS custom properties through the CSSOM instead of a
     * style attribute: `style-src-attr 'none'` blocks the attribute, which had
     * left the button with no radius, no background and no shimmer colour in
     * production. Two refs are needed because the caller also owns one.
     */
    const varsRef = React.useRef<HTMLButtonElement | null>(null);
    useCssVars(varsRef, {
      "--ripple-color": shimmerColor,
      "--shimmer-color": shimmerColor,
      "--radius": borderRadius,
      "--speed": shimmerDuration,
      "--cut": shimmerSize,
      "--bg": background,
    });

    // A caller may pass either a callback ref or a mutable ref object, and the
    // two need different handling. `@types/react` models `RefObject` as a
    // read-only `current`, so the mutable branch is narrowed explicitly.
    const setRefs = (node: HTMLButtonElement | null) => {
      varsRef.current = node;
      if (typeof forwardedRef === "function") {
        forwardedRef(node);
        return;
      }
      if (forwardedRef) {
        (forwardedRef as React.MutableRefObject<HTMLButtonElement | null>).current = node;
      }
    };

    const shell = cn(
      "group relative z-0 flex cursor-pointer items-center justify-center overflow-hidden whitespace-nowrap border border-white/10 px-6 py-3 text-white [background:var(--bg)] [border-radius:var(--radius)] dark:text-black",
      "transform-gpu transition-transform duration-300 ease-in-out active:scale-95",
      className,
    );

    /*
     * Two returns rather than a dynamic tag: a `span | button` union makes both
     * the ref and the prop spread unresolvable for TypeScript, and the cast that
     * silences it also silences a real mistake later. The child tree below is
     * shared through `contents`.
     */
    const contents = (
      <>
        {/* spark container: decoration only, and every layer is a div a
            reader would otherwise have to step over */}
        <div
          aria-hidden="true"
          className={cn(
            "-z-30 blur-[2px]",
            "absolute inset-0 overflow-visible [container-type:size]",
          )}
        >
          {/* spark */}
          <div className="absolute inset-0 h-[100cqh] animate-slide [aspect-ratio:1] [border-radius:0] [mask:none]">
            {/* spark before */}
            <div className="animate-spin-around absolute inset-[-100%] w-auto rotate-0 [background:conic-gradient(from_90deg_at_50%_50%,#000_0%,#000_16.0%,#D4AF37_33.3%,#000_50.0%,#000_66.0%,#D4AF37_83.3%,#000_100%)] [offset-distance:100%]" />
          </div>
        </div>
        {children}

        {/* Highlight */}
        <div
          aria-hidden="true"
          className={cn(
            "insert-0 absolute h-full w-full",
            "rounded-2xl px-4 py-1.5 text-sm font-medium shadow-[inset_0_-8px_10px_#ffffff1f]",
            "transform-gpu transition-all duration-300 ease-in-out",
            "group-hover:shadow-[inset_0_-6px_10px_#ffffff3f]",
            "group-active:shadow-[inset_0_-10px_10px_#ffffff3f]",
          )}
        />

        {/* backdrop */}
        <div
          aria-hidden="true"
          className={cn(
            "absolute inset-0 -z-20 [background:var(--bg)] [border-radius:var(--radius)]",
          )}
        />
      </>
    );

    if (asChildOfLink) {
      return (
        <span className={shell} {...(props as React.HTMLAttributes<HTMLSpanElement>)}>
          {contents}
        </span>
      );
    }

    return (
      <button className={shell} ref={setRefs} {...props}>
        {contents}
      </button>
    );
  },
);

ShimmerButton.displayName = "ShimmerButton";

export { ShimmerButton };
