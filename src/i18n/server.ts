import { cookies, headers } from "next/headers";

import { locales, type Locale } from "@/i18n";

/**
 * Which language a visitor reads, resolved on the server.
 *
 * The app keeps the choice in `localStorage`, which the server cannot see, so
 * anything rendered on the server used to be English no matter what the visitor
 * picked. That was invisible while every translated section was a client
 * component, and it stops being invisible the moment a server component needs
 * the same text.
 *
 * Three sources, most specific first:
 *
 *   1. the `rabi-lang` cookie, which the language switcher now writes alongside
 *      the `localStorage` entry. This is the visitor's explicit choice.
 *   2. `Accept-Language`, for the first visit before any choice was made. Only
 *      an exact match is honoured: guessing that a French speaker wants Twi
 *      because Ghana is in their region would be worse than English.
 *   3. English.
 *
 * Every page in this app already renders dynamically (the root layout reads
 * `headers()` for the CSP nonce), so reading a cookie here adds no static
 * rendering that would have to be given up.
 */
export function resolveLocale(): Locale {
  const known = new Set<string>(locales.map((entry) => entry.code));

  let fromCookie: string | null = null;
  try {
    fromCookie = cookies().get("rabi-lang")?.value ?? null;
  } catch {
    /*
     * `cookies()` throws outside a request scope. That happens in tests and in
     * any tooling that imports a component without a request, and a language
     * preference is not worth an exception there.
     */
    fromCookie = null;
  }

  if (fromCookie && known.has(fromCookie)) return fromCookie as Locale;

  try {
    const accept = headers().get("accept-language") ?? "";
    /*
     * `en-GH,en;q=0.9,fr;q=0.8` -> ["en", "fr"], in the order the browser asked.
     * The region is dropped because the dictionaries are not regional variants;
     * matching on the primary subtag is what the visitor actually meant.
     */
    const wanted = accept
      .split(",")
      .map((part) => part.split(";")[0]?.trim().toLowerCase() ?? "")
      .map((tag) => tag.split("-")[0])
      .filter(Boolean);

    for (const tag of wanted) {
      if (known.has(tag)) return tag as Locale;
    }
  } catch {
    /* no request headers: fall through to English */
  }

  return "en";
}

/*
 * One thing this does NOT do, stated so nobody assumes otherwise: Next.js writes
 * its own router `Vary` values onto document responses and replaces anything a
 * middleware or `headers()` rule sets, verified by probing the served headers.
 * There is therefore no `Accept-Language` in `Vary` on these documents.
 *
 * That is safe here because of how the app already answers. Every document is
 * served `Cache-Control: private, no-cache, no-store, max-age=0,
 * must-revalidate` (measured on `/`, `/guide`, `/auth` and `/privacy`), and
 * middleware adds `no-store` to `/auth`, `/admin`, `/dashboard` and every API
 * route. A shared cache has nothing to key on because it is not allowed to
 * store the response at all.
 *
 * The alternative was forcing the whole site to a static language. Serving the
 * reader's own language from one URL is worth more than a CDN hit.
 */
