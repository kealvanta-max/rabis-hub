"use client";

import { useEffect, useRef, useState } from "react";

import Modal from "@/components/ui/modal";
import { useToastContext } from "@/components/layout/toast-provider";
import {
  whatsappDisplayNumber,
  whatsappNumber,
  whatsappTargets,
} from "@/lib/whatsapp";

interface ChatSheetProps {
  isOpen: boolean;
  onClose: () => void;
  /** Prefilled greeting. Same text whether the member taps or copies. */
  message: string;
}

/**
 * The screen behind the dock's Chat tab.
 *
 * The tab cannot be an anchor any more. A link that leaves the site is honest
 * about leaving the site, but it fires on the first tap, before the member has
 * any way to know whether WhatsApp is installed, signed in, or stuck on the
 * wrong account. Opening a sheet first costs one tap and buys three things: the
 * member sees the number before she commits, she can copy it if the app is
 * broken, and the leave-the-app decision happens with her eyes open.
 *
 * Everything here is a real anchor, not a JavaScript redirect, so the browser
 * treats it exactly like the links she already trusts on the rest of the site.
 */
export default function WhatsAppChatSheet({ isOpen, onClose, message }: ChatSheetProps) {
  const { addToast } = useToastContext();
  const [targets, setTargets] = useState(() => whatsappTargets(undefined, message));
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");
  const resetTimer = useRef<number | null>(null);

  /*
   * The user agent is read on the client only. Reading it during render would
   * make the server and the browser disagree about the markup, and React would
   * throw the whole sheet away and rebuild it, which is a visible flash on a
   * slow phone.
   */
  useEffect(() => {
    setTargets(whatsappTargets(navigator.userAgent, message));
  }, [message]);

  useEffect(() => {
    if (!isOpen) setCopied("idle");
  }, [isOpen]);

  useEffect(() => {
    return () => {
      if (resetTimer.current) window.clearTimeout(resetTimer.current);
    };
  }, []);

  const display = whatsappDisplayNumber();
  const destination = targets.isAndroid ? "WhatsApp" : "WhatsApp or WhatsApp Web";
  const hint = targets.isAndroid
    ? "Choose the app you keep signed in. If you have one of them, it opens straight away."
    : "WhatsApp opens here if it is installed, otherwise the chat opens in WhatsApp Web on this browser.";

  async function copyNumber() {
    // With the country code and a plus, because that is the form that pastes
    // into WhatsApp's own search on any phone.
    const digits = `+${whatsappNumber()}`;
    // The state update below is asynchronous, so the outcome is tracked here
    // rather than read back from `copied` on the next line.
    let copiedOk = true;

    try {
      if (!navigator.clipboard) throw new Error("no clipboard");
      await navigator.clipboard.writeText(digits);
    } catch {
      /*
       * Clipboard writes are refused outside a secure context and on some
       * in-app browsers, and the failure is silent to the member. She still
       * needs the number, and she can read it off the sheet, so the sheet says
       * so in place instead of raising an error she cannot act on.
       */
      copiedOk = false;
    }

    setCopied(copiedOk ? "done" : "failed");

    if (resetTimer.current) window.clearTimeout(resetTimer.current);
    resetTimer.current = window.setTimeout(() => setCopied("idle"), 4000);

    if (copiedOk) addToast("Number copied", "success");
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Chat with Rabi" maxWidth="max-w-[430px]">
      {/* `pb-safe` keeps the copy button clear of the iPhone home indicator;
          the sheet is anchored to the bottom of the screen by the dialog. */}
      <div className="pb-safe space-y-5">
        <div className="flex items-start gap-4">
          {/* Same colour as the bubble on the home page, so this reads as the
              same conversation and not a second support channel. */}
          <span
            aria-hidden="true"
            className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#25D366]/15 ring-1 ring-inset ring-[#25D366]/30"
          >
            <svg className="h-6 w-6 text-[#25D366]" viewBox="0 0 24 24" fill="currentColor">
              <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
            </svg>
          </span>
          <div className="min-w-0">
            <p className="font-grotesk text-lg font-semibold tracking-tight text-white">
              {display}
            </p>
            <p className="mt-0.5 text-sm text-gray-300">Rabi replies herself, usually within minutes.</p>
          </div>
        </div>

        <div className="rounded-xl bg-black/25 px-3.5 py-3 ring-1 ring-inset ring-white/5">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-gray-400">
            Your first message
          </p>
          <p className="mt-1.5 text-sm leading-relaxed text-gray-200">{message}</p>
        </div>

        <div className="space-y-2">
          {targets.isAndroid ? (
            <>
              <AppButton href={targets.standardAppHref} label="Open in WhatsApp" />
              <AppButton
                href={targets.businessAppHref}
                label="Open in WhatsApp Business"
                secondary
              />
            </>
          ) : (
            <a
              href={targets.href}
              target="_blank"
              rel="noopener noreferrer"
              className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-[#25D366] px-5 text-sm font-bold text-[#03301B] transition-colors hover:bg-[#1FBF5B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-200"
            >
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
              </svg>
              Open in WhatsApp
            </a>
          )}

          <button
            type="button"
            onClick={() => void copyNumber()}
            aria-live="polite"
            className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-white/[0.06] px-5 text-sm font-semibold text-gray-100 ring-1 ring-inset ring-white/10 transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/60"
          >
            {copied === "done" ? (
              <>
                <CheckIcon /> Number copied
              </>
            ) : (
              <>
                <CopyIcon /> Copy WhatsApp number
              </>
            )}
          </button>
        </div>

        <p className="text-xs leading-relaxed text-gray-400">
          {copied === "failed" ? (
            <>
              This browser will not let a page copy for you. Long press{" "}
              <span className="select-all font-semibold text-gray-200">{display}</span> above and
              copy it by hand.
            </>
          ) : (
            <>
              Opens {destination}. If nothing happens, copy the number and message Rabi from the
              WhatsApp you already use.
            </>
          )}
        </p>
      </div>
    </Modal>
  );
}

/**
 * A per-app launch button.
 *
 * Only rendered where a per-app link exists. The arrow is part of the label
 * because the click leaves the site, and a member should see that before it
 * happens rather than after.
 *
 * These are the one pair of links on the site that deliberately omit
 * `target="_blank"`. An Android intent does not navigate the tab; it hands the
 * app the request and leaves the page where it is. Opening one in a new tab
 * therefore gains nothing and costs the member an empty tab every single tap.
 * Same-tab also makes the `browser_fallback_url` behave: if the app is missing,
 * the browser follows that link here and she lands on the wa.me page, with one
 * back press returning to the site.
 */
function AppButton({
  href,
  label,
  secondary = false,
}: {
  href: string | null;
  label: string;
  secondary?: boolean;
}) {
  if (!href) return null;

  return (
    <a
      href={href}
      className={
        secondary
          ? "flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-white/[0.06] px-5 text-sm font-semibold text-gray-100 ring-1 ring-inset ring-white/10 transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/60"
          : "flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-[#25D366] px-5 text-sm font-bold text-[#03301B] transition-colors hover:bg-[#1FBF5B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-200"
      }
    >
      {label}
      <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M7 17 17 7M9 7h8v8" />
      </svg>
    </a>
  );
}

function CopyIcon() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} aria-hidden="true">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M8 7V5.5A1.5 1.5 0 0 1 9.5 4h9A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H17M4 9.5A1.5 1.5 0 0 1 5.5 8h9A1.5 1.5 0 0 1 16 9.5v9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 4 18.5v-9Z"
      />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg className="h-4 w-4 text-emerald-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="m5 13 4 4L19 7" />
    </svg>
  );
}
