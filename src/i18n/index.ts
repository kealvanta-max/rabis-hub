export type Locale = "en" | "tw" | "fr" | "ha" | "ga" | "ee";

export interface LocaleInfo {
  code: Locale;
  name: string;
  flag: string;
}

export const locales: LocaleInfo[] = [
  { code: "en", name: "English", flag: "🇬🇧" },
  { code: "tw", name: "Twi", flag: "🇬🇭" },
  { code: "fr", name: "Français", flag: "🇫🇷" },
  { code: "ha", name: "Hausa", flag: "🇬🇭" },
  { code: "ga", name: "Ga", flag: "🇬🇭" },
  { code: "ee", name: "Eʋegbe", flag: "🇬🇭" },
];

export type TranslationKeys = typeof import("./en").default;

/**
 * The BCP-47 tag for a locale.
 *
 * The internal codes are not language tags. Writing `ga` into `lang` told assistive
 * technology the page was Irish, and `ee`/`tw` are ambiguous the same way. Each
 * locale states its own tag so `lang` is always a real, matching language.
 */
export const localeTags: Record<Locale, string> = {
  en: "en-GH",
  tw: "ak", // Akan (Twi is a dialect of Akan)
  fr: "fr-GH",
  ha: "ha-GH",
  ga: "gaa", // Ga
  ee: "ee-GH", // Ewe
};
