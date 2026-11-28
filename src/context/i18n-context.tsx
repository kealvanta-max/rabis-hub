"use client";

import { createContext, useContext, useState, useEffect, ReactNode, useCallback } from "react";
import { localeTags, type Locale } from "@/i18n";
import en from "@/i18n/en";

type Dict = typeof en;

const dictionaries: Record<Locale, () => Promise<Dict>> = {
  en: () => Promise.resolve(en),
  tw: () => import("@/i18n/tw").then(m => m.default),
  fr: () => import("@/i18n/fr").then(m => m.default),
  ha: () => import("@/i18n/ha").then(m => m.default),
  ga: () => import("@/i18n/ga").then(m => m.default),
  ee: () => import("@/i18n/ee").then(m => m.default),
};

interface I18nState {
  locale: Locale;
  t: Dict;
  setLocale: (locale: Locale) => void;
}

const I18nContext = createContext<I18nState>({
  locale: "en",
  t: en,
  setLocale: () => {},
});

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>("en");
  const [dict, setDict] = useState<Dict>(en);

  useEffect(() => {
    /*
     * Reading localStorage can throw outright, not just return null: Chrome with
     * site data blocked and Safari in private mode both raise a SecurityError on
     * the property itself. This effect sits in the root layout, so an unguarded
     * read took down every page in the app with "Something went wrong" and no clue
     * why. A language preference is not worth a blank screen.
     */
    let saved: Locale | null = null;
    try {
      saved = (window.localStorage.getItem("rabi-lang") as Locale | null) ?? null;
    } catch {
      saved = null;
    }

    if (!saved || !dictionaries[saved]) return;

    setLocaleState(saved);
    document.documentElement.lang = localeTags[saved] ?? "en-GH";
    dictionaries[saved]()
      .then(setDict)
      .catch(() => {
        /* the dictionary chunk failed to load: English stays on screen */
      });
  }, []);

  const setLocale = useCallback((newLocale: Locale) => {
    setLocaleState(newLocale);
    try {
      localStorage.setItem("rabi-lang", newLocale);
    } catch {
      /* private mode – ignore */
    }
    /*
     * The cookie is what lets the server render the sections that cannot be
     * client components. Without it, a visitor who picks Twi still gets the
     * server-rendered copy in English, because `localStorage` never leaves the
     * browser. Not httpOnly by design: it carries a language code, no secret,
     * and the browser is the one that has to write it.
     */
    try {
      document.cookie = `rabi-lang=${newLocale}; path=/; max-age=31536000; samesite=lax`;
    } catch {
      /* blocked storage: the page keeps whatever language it already shows */
    }
    if (typeof document !== "undefined") {
      document.documentElement.lang = localeTags[newLocale] ?? "en-GH";
    }
    dictionaries[newLocale]()
      .then(setDict)
      .catch(() => {
        /* keep the current dictionary rather than blanking the UI */
      });
  }, []);

  return (
    <I18nContext.Provider value={{ locale, t: dict, setLocale }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useTranslation() {
  return useContext(I18nContext);
}
