"use client";

import { ButtonHTMLAttributes, forwardRef } from "react";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "outline" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
  loading?: boolean;
}

const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = "primary", size = "md", loading, className = "", children, disabled, ...props }, ref) => {
    /*
     * Every size clears 44 pixels, and the default clears 48.
     *
     * Fitts's law, and this one is not academic: the buttons on the signup flow
     * are the only way forward, and they were `px-6 py-3` with no minimum height,
     * which on a 14px font lands at 42 pixels. That is under the smallest target
     * a thumb can hit while walking, and the member it fails is holding a phone
     * in one hand on a trotro.
     *
     * `active:` has no duration on purpose. A press state that eases in over
     * 200ms arrives after the finger has already left.
     */
    const base =
      "inline-flex items-center justify-center font-semibold rounded-xl transition-[color,background-color,border-color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-navy-dark cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed active:scale-[0.99]";

    const variants: Record<string, string> = {
      primary:
        "bg-gradient-to-r from-primary to-gold-accent text-navy-dark hover:brightness-110 focus:ring-primary shadow-lg shadow-primary/20",
      secondary:
        "bg-navy-light text-white hover:bg-navy-light/80 focus:ring-gray-500 border border-gray-700",
      outline:
        "border-2 border-primary text-primary hover:bg-primary/10 focus:ring-primary",
      ghost:
        "text-emerald-50/90 hover:bg-white/5 hover:text-white focus:ring-gray-500",
      danger:
        "bg-red-600 text-white hover:bg-red-700 focus:ring-red-500",
    };

    const sizes: Record<string, string> = {
      sm: "min-h-[44px] px-4 py-2 text-sm",
      md: "min-h-[48px] px-6 py-3 text-sm",
      lg: "min-h-[52px] px-8 py-4 text-base",
    };

    return (
      <button
        ref={ref}
        className={`${base} ${variants[variant]} ${sizes[size]} ${className}`}
        disabled={disabled || loading}
        /*
         * A disabled button is announced as disabled, which says the action is
         * unavailable but not that it is already running. `aria-busy` says the
         * second thing, and that is the difference between waiting and pressing
         * back.
         */
        aria-busy={loading || undefined}
        {...props}
      >
        {loading && (
          <svg
            className="animate-spin -ml-1 mr-2 h-4 w-4"
            aria-hidden="true"
            focusable="false"
            fill="none"
            viewBox="0 0 24 24"
          >
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
          </svg>
        )}
        {children}
      </button>
    );
  }
);

Button.displayName = "Button";
export default Button;
