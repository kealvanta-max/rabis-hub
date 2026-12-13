import { formatGhanaPhone } from "./phone";
import { SITE } from "./site";

/**
 * WhatsApp links that cannot bounce a member off the site.
 *
 * The bottom dock used to hand the browser a custom app scheme. On Android that
 * is not a link, it is a request addressed to whichever app registered the
 * scheme, and a phone with both WhatsApp apps installed picks one and remembers
 * the choice forever. When the winner is the Business app and the person is not
 * signed in to it, the operating system interrupts the tap with "Can't open link
 * with WhatsApp Business". That dialog is drawn by the OS, not by the page, so
 * no amount of try/catch or event handling in React can suppress it.
 *
 * `wa.me` is an ordinary https address, which is why it cannot fail that way:
 *
 * - One app installed: Android resolves the address inside that app, or, if it
 *   opened in the browser, the page offers "Continue to chat".
 * - Both apps installed: Android hands the address to whichever app has been
 *   allowed to open `wa.me` links, and shows the chooser when it has no saved
 *   preference. Either choice is a working WhatsApp, so nothing is at stake for
 *   the member the way it was with the Business app's welcome screen.
 * - No app, or a desktop: the address resolves to web.whatsapp.com, which shows
 *   the chat and a QR code. It is a real page, never an error.
 *
 * On Android we can do better than letting the phone decide, because a member
 * who tapped "Chat" wants Rabi, not a coin toss between two apps. The intent
 * URLs below name the package outright. They carry `browser_fallback_url`, so a
 * phone without that app simply follows the wa.me link instead of doing nothing.
 * Outside Android there is no equivalent, and we do not pretend otherwise.
 */

/** Android package names for the two WhatsApp apps. */
export const WHATSAPP_PACKAGES = {
  standard: "com.whatsapp",
  business: "com.whatsapp.w4b",
} as const;

export type WhatsAppApp = keyof typeof WHATSAPP_PACKAGES;

/** Digits only, the form wa.me and the intent expect. */
export function whatsappNumber(): string {
  return SITE.whatsapp.replace(/\D/g, "");
}

/** The number as a person reads it off a card. */
export function whatsappDisplayNumber(): string {
  return formatGhanaPhone(SITE.whatsapp);
}

/**
 * The one link we are willing to hand a browser.
 *
 * `text` is prefilled into the composer, never sent. WhatsApp truncates very
 * long prefill, so callers should keep the greeting to a sentence.
 */
export function waMessageUrl(message?: string): string {
  const base = `https://wa.me/${whatsappNumber()}`;
  const text = (message ?? "").trim();
  return text ? `${base}?text=${encodeURIComponent(text)}` : base;
}

/**
 * Android only. Every other user agent gets no intent, because the scheme is
 * meaningless there and a stray intent on iOS opens nothing at all.
 */
export function isAndroid(userAgent: string | null | undefined): boolean {
  if (!userAgent) return false;
  // iPadOS reports itself as a Macintosh and must not be caught here, so the
  // word has to stand alone rather than match "like Android" anywhere.
  return /\bandroid\b/i.test(userAgent);
}

/**
 * An intent that opens one named WhatsApp app, with a web fallback.
 *
 * The pieces that matter:
 * - `scheme=whatsapp` is the scheme both apps answer to, so the package alone
 *   decides which one launches.
 * - `S.browser_fallback_url` is what the browser follows when the package is
 *   missing. Without it, tapping with only the Business app installed does
 *   nothing at all, which is the silent version of the same bug.
 * - The message is percent encoded once, because the intent parser decodes it
 *   before WhatsApp ever sees the query string.
 */
export function androidIntentUrl(app: WhatsAppApp, message?: string): string {
  const text = (message ?? "").trim();
  const query = [`phone=${whatsappNumber()}`];
  if (text) query.push(`text=${encodeURIComponent(text)}`);

  const fallback = encodeURIComponent(waMessageUrl(text));
  return (
    `intent://send?${query.join("&")}` +
    `#Intent;scheme=whatsapp;package=${WHATSAPP_PACKAGES[app]}` +
    `;S.browser_fallback_url=${fallback};end`
  );
}

export interface WhatsAppTargets {
  /** The universal link. Safe to render as an anchor on every platform. */
  href: string;
  /** True only on Android, where the explicit per app links exist. */
  isAndroid: boolean;
  /** Android: open WhatsApp itself, by package. */
  standardAppHref: string | null;
  /** Android: open WhatsApp Business, by package. */
  businessAppHref: string | null;
}

/**
 * Everything a chat surface needs, decided in one place so the sheet and the
 * dock can never disagree about where the tap goes.
 */
export function whatsappTargets(
  userAgent: string | null | undefined,
  message?: string
): WhatsAppTargets {
  const android = isAndroid(userAgent);
  return {
    href: waMessageUrl(message),
    isAndroid: android,
    standardAppHref: android ? androidIntentUrl("standard", message) : null,
    businessAppHref: android ? androidIntentUrl("business", message) : null,
  };
}
