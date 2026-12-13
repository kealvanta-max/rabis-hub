"use client";

import { useRef, useState } from "react";
import { motion } from "framer-motion";

import { useTranslation } from "@/context/i18n-context";
import { locales } from "@/i18n";
import type { Locale } from "@/i18n";
import AnimatedMenu, { useDismiss } from "@/components/motion/animated-menu";

/**
 * The language picker.
 *
 * It used to be `{open && <div>}`, which swaps the node in and out on a single
 * frame: no entrance the eye can follow, and no exit at all. Two changes:
 *
 *   - `AnimatedMenu` wraps the panel in `AnimatePresence` and grows it from
 *     `origin-top-right`, the corner nearest the trigger, at 0.16s. On a phone
 *     the panel opens *above* the trigger, so the origin follows it.
 *   - Dismissal now handles Escape, and returns focus to the trigger when it
 *     does. A click outside still closes it, but a keyboard member previously
 *     had no way out short of tabbing through the whole list.
 *
 * The panel keeps `w-48` and the `bottom-full md:top-full` flip, because that is
 * what keeps it on screen in the mobile menu, where the header sits under the
 * thumb rather than over the content.
 */
export default function LanguageSwitcher() {
  const { locale, setLocale } = useTranslation();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  const current = locales.find((l) => l.code === locale) || locales[0];

  useDismiss(open, () => setOpen(false), wrap, trigger);

  return (
    <div ref={wrap} className="relative">
      <button
        ref={trigger}
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-gray-300 hover:text-white bg-white/5 hover:bg-white/10 border border-white/10 rounded-full transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/70"
        aria-label="Change language"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <span className="text-sm">{current.flag}</span>
        <span>{current.name}</span>
        <motion.svg
          className="w-3 h-3"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          animate={{ rotate: open ? 180 : 0 }}
          transition={{ duration: 0.16, ease: "easeOut" }}
          aria-hidden="true"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </motion.svg>
      </button>

      <AnimatedMenu
        open={open}
        label="Languages"
        align="left"
        origin="origin-bottom-left md:origin-top-right"
        className="mb-2 w-48 max-h-[60vh] overflow-y-auto md:mb-0 md:mt-2 md:bottom-auto md:top-full md:right-0 md:left-auto"
      >
        {locales.map((l) => (
          <button
            key={l.code}
            type="button"
            role="menuitem"
            onClick={() => {
              setLocale(l.code as Locale);
              setOpen(false);
            }}
            className={`w-full flex items-center gap-3 px-4 py-3 text-sm transition-colors cursor-pointer ${
              locale === l.code
                ? "bg-primary/10 text-primary"
                : "text-gray-300 hover:bg-white/5 hover:text-white"
            }`}
          >
            <span className="text-base">{l.flag}</span>
            <span>{l.name}</span>
            {locale === l.code && (
              <svg className="w-4 h-4 ml-auto text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
            )}
          </button>
        ))}
      </AnimatedMenu>
    </div>
  );
}
