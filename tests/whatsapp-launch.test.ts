import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  WHATSAPP_PACKAGES,
  androidIntentUrl,
  isAndroid,
  waMessageUrl,
  whatsappTargets,
} from "@/lib/whatsapp";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

/**
 * The dock's Chat tab once handed the browser a custom app scheme. A phone with
 * both WhatsApp apps installed gave the scheme to the Business app and kept the
 * answer forever, so a member who is not signed in to Business got an OS dialog
 * on top of the page saying the link could not be opened. That dialog is drawn
 * outside the page, so no try/catch, no timer and no event listener can prevent
 * it; the only fix is to stop emitting schemes.
 *
 * These tests keep the fix in place.
 */

describe("the link handed to a browser is a universal link", () => {
  it("uses wa.me and never an app scheme", () => {
    const url = waMessageUrl("Hello Rabi");
    expect(url.startsWith("https://wa.me/")).toBe(true);
    expect(url).not.toContain("whatsapp://");
    expect(url).not.toContain("whatsapp-business://");
  });

  it("carries the digits only, which is what wa.me accepts", () => {
    expect(waMessageUrl()).toMatch(/^https:\/\/wa\.me\/\d+$/);
  });

  it("percent encodes the greeting so the query cannot break", () => {
    expect(waMessageUrl("Hi & bye?")).toContain("text=Hi%20%26%20bye%3F");
  });

  it("omits the query entirely when there is no greeting", () => {
    expect(waMessageUrl("   ")).not.toContain("?");
  });
});

describe("Android gets an explicit app, everyone else does not", () => {
  it("recognises Android and nothing else", () => {
    expect(isAndroid("Mozilla/5.0 (Linux; Android 14; SM-A155F)")).toBe(true);
    expect(isAndroid("Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X)")).toBe(false);
    // iPadOS claims to be a Mac, and a Mac must not receive an intent URL.
    expect(isAndroid("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe(false);
    expect(isAndroid(null)).toBe(false);
  });

  it("names the package, so the phone cannot pick the wrong app", () => {
    const intent = androidIntentUrl("business", "Hi");
    expect(intent).toContain(`package=${WHATSAPP_PACKAGES.business}`);
    expect(intent).toContain("scheme=whatsapp");
    expect(androidIntentUrl("standard")).toContain(`package=${WHATSAPP_PACKAGES.standard}`);
  });

  it("falls back to the web link when the app is missing", () => {
    // Without this, tapping Chat with only one of the two apps installed does
    // nothing at all, which is the silent version of the original bug.
    const intent = androidIntentUrl("standard", "Hi");
    expect(intent).toContain("S.browser_fallback_url=");

    const tail = intent.split("S.browser_fallback_url=")[1];
    const fallback = decodeURIComponent(tail.replace(/;end$/, ""));
    expect(fallback).toBe(waMessageUrl("Hi"));
  });

  it("encodes the greeting once for the intent and once for the fallback", () => {
    // The browser decodes the fallback URL before following it, so the message
    // inside has to survive exactly one round trip and no more.
    const intent = androidIntentUrl("business", "Hi & bye?");
    const fallback = decodeURIComponent(
      intent.split("S.browser_fallback_url=")[1].replace(/;end$/, "")
    );
    expect(fallback).toBe("https://wa.me/233504701032?text=Hi%20%26%20bye%3F");
  });

  it("offers the per app links on Android and withholds them elsewhere", () => {
    const android = whatsappTargets("Linux; Android 14", "Hi");
    expect(android.isAndroid).toBe(true);
    expect(android.standardAppHref).toContain("com.whatsapp;");
    expect(android.businessAppHref).toContain("com.whatsapp.w4b");
    // The universal link is always present, on every platform.
    expect(android.href).toBe(waMessageUrl("Hi"));

    const iphone = whatsappTargets("iPhone; CPU iPhone OS 17_4", "Hi");
    expect(iphone.isAndroid).toBe(false);
    expect(iphone.standardAppHref).toBeNull();
    expect(iphone.businessAppHref).toBeNull();
    expect(iphone.href).toBe(waMessageUrl("Hi"));
  });
});

describe("the dock treats Chat as leaving the site", () => {
  const dock = read("src/components/layout/floating-tab-bar.tsx");

  it("no longer renders Chat as a link to wa.me", () => {
    expect(dock).not.toContain("https://wa.me");
    expect(dock).not.toContain("whatsapp-business://");
    expect(dock).toContain("openChat(CHAT_MESSAGE)");
    expect(dock).toContain('aria-haspopup="dialog"');
  });

  it("marks the tab with an outward arrow before the tap", () => {
    expect(dock).toContain("Opens WhatsApp. Leaves this site.");
  });

  it("keeps the internal tabs as real links", () => {
    // Chat left the list; everything that changes the screen is still an href.
    expect(dock).toContain('href: "/"');
    expect(dock).toContain('href: user ? "/dashboard" : "/auth?mode=signin"');
    expect(dock).toContain('href: "/guide"');
    expect(dock).toContain('href: "/admin"');
    expect(dock).toContain("<Link");
  });
});

describe("every chat surface goes through the same sheet", () => {
  const bubble = read("src/components/layout/floating-whatsapp.tsx");
  const layout = read("src/app/layout.tsx");

  it("the floating bubble opens the sheet instead of an anchor", () => {
    // It was an <a href="https://wa.me/...">, so it carried the same risk as
    // the dock and could be answered with the same native dialog.
    expect(bubble).not.toContain("https://wa.me");
    expect(bubble).toContain("useWhatsAppChat()");
    expect(bubble).toContain("openChat(");
    expect(bubble).not.toContain("<a\n");
  });

  it("the provider is mounted once, above both surfaces", () => {
    expect(layout).toContain("<WhatsAppChatProvider>");
    expect(layout.indexOf("<WhatsAppChatProvider>")).toBeLessThan(
      layout.indexOf("<FloatingWhatsApp />")
    );
    // One sheet on the page, not one per button.
    expect(read("src/components/layout/whatsapp-chat-provider.tsx")).toContain(
      "<WhatsAppChatSheet"
    );
    expect(read("src/components/layout/floating-tab-bar.tsx")).not.toContain(
      "<WhatsAppChatSheet"
    );
  });
});

describe("the sheet is the fallback that cannot strand a member", () => {
  const sheet = read("src/components/layout/whatsapp-chat-sheet.tsx");

  it("offers the link and the number", () => {
    expect(sheet).toContain("Open in WhatsApp");
    expect(sheet).toContain("Copy WhatsApp number");
    expect(sheet).toContain("navigator.clipboard");
  });

  it("opens the web link in a new tab without handing over the opener", () => {
    expect(sheet).toContain('target="_blank"');
    expect(sheet).toContain('rel="noopener noreferrer"');
  });

  it("does not open an Android intent in a new tab", () => {
    /*
     * An intent launches an app instead of navigating, so a new tab would sit
     * empty next to the site after every tap, and the fallback URL would load
     * somewhere the member is not looking. The intent anchors are the only ones
     * without a target.
     */
    const component = sheet.slice(sheet.indexOf("function AppButton"));
    expect(component).not.toContain('target="_blank"');
  });

  it("reads the user agent on the client, never during render", () => {
    // Reading navigator.userAgent while rendering makes the server markup and
    // the browser markup disagree, and React rebuilds the whole sheet.
    expect(sheet).not.toMatch(/useState\(\s*\(\)\s*=>\s*whatsappTargets\(\s*navigator/);
    expect(sheet).toContain("useEffect");
    expect(sheet).toContain("whatsappTargets(navigator.userAgent");
  });

  it("tells the member what to do when the clipboard is refused", () => {
    expect(sheet).toContain("copied === \"failed\"");
  });
});

describe("the sheet renders when it is open", () => {
  /*
   * A test that only greps the source cannot tell a broken component from a
   * working one. This renders the real component through react-dom/server and
   * reads the markup the member would get.
   */
  it("draws the number, the web link and the copy button", async () => {
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { default: WhatsAppChatSheet } = await import(
      "@/components/layout/whatsapp-chat-sheet"
    );

    const html = renderToStaticMarkup(
      createElement(WhatsAppChatSheet, {
        isOpen: true,
        onClose: () => {},
        message: "Hello Rabi! I need help with my savings.",
      })
    );

    expect(html).toContain('role="dialog"');
    expect(html).toContain("+233 50 470 1032");
    expect(html).toContain("Copy WhatsApp number");
    // Server rendering has no user agent, so this is the universal link branch.
    expect(html).toContain("https://wa.me/233504701032?text=Hello%20Rabi");
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    // The prefilled greeting is shown before it is sent.
    expect(html).toContain("Hello Rabi! I need help with my savings.");
  });

  it("renders nothing at all when it is closed", async () => {
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { default: WhatsAppChatSheet } = await import(
      "@/components/layout/whatsapp-chat-sheet"
    );

    const html = renderToStaticMarkup(
      createElement(WhatsAppChatSheet, { isOpen: false, onClose: () => {}, message: "Hi" })
    );
    expect(html).toBe("");
  });
});

describe("no screen reintroduces a custom WhatsApp scheme", () => {
  it("has no whatsapp:// or whatsapp-business:// anywhere in src", () => {
    const files = [
      "src/lib/whatsapp.ts",
      "src/components/layout/floating-tab-bar.tsx",
      "src/components/layout/whatsapp-chat-sheet.tsx",
      "src/components/layout/whatsapp-chat-provider.tsx",
      "src/components/layout/floating-whatsapp.tsx",
    ];
    for (const file of files) {
      const source = read(file);
      // The comment block explains the schemes by name, so only the code is
      // checked: a scheme that appears inside a string literal is the bug.
      for (const line of source.split("\n")) {
        const trimmed = line.trimStart();
        if (trimmed.startsWith("*") || trimmed.startsWith("//")) continue;
        expect(line, file).not.toContain("whatsapp-business://");
        expect(line, file).not.toMatch(/["'`]whatsapp:\/\//);
      }
    }
  });
});
