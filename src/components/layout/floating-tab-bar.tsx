"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion, useReducedMotion } from "framer-motion";
import { Home, LayoutDashboard, BookOpen, ShieldCheck, MessageCircle } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import { cn } from "@/lib/utils";
import { useWhatsAppChat } from "@/components/layout/whatsapp-chat-provider";

const ROUTES_WITHOUT_DOCK = ["/auth", "/terms", "/privacy"];

/** The greeting the member sends Rabi. Prefilled, never sent for her. */
const CHAT_MESSAGE = "Hello Rabi! I need help with my savings.";

/**
 * Floating liquid-glass tab bar (iOS style).
 *
 * Mobile only — desktop keeps the header navigation. It renders nothing on the
 * signup flow so the 5-step registration keeps the user's full attention.
 */
export default function FloatingTabBar() {
  const pathname = usePathname();
  const { user, isAdmin } = useAuth();
  const reducedMotion = useReducedMotion();
  const { openChat } = useWhatsAppChat();

  if (ROUTES_WITHOUT_DOCK.some((route) => pathname?.startsWith(route))) return null;

  /*
   * The owner has no member record, so the Hub tab is a dead end for her: it
   * either bounces to /admin or shows an empty shell. Admins get Admin in its
   * place instead, which is the only screen they came for.
   */
  const routes = [
    { href: "/", label: "Home", icon: Home, match: (p: string) => p === "/" },
    ...(isAdmin
      ? []
      : [
          {
            href: user ? "/dashboard" : "/auth?mode=signin",
            label: "Hub",
            icon: LayoutDashboard,
            match: (p: string) => p.startsWith("/dashboard"),
          },
        ]),
    { href: "/guide", label: "Guide", icon: BookOpen, match: (p: string) => p.startsWith("/guide") },
  ];

  if (isAdmin) {
    routes.push({
      href: "/admin",
      label: "Admin",
      icon: ShieldCheck,
      match: (p: string) => p.startsWith("/admin"),
    });
  }

  /*
   * Chat sits where the thumb lands, and where it has always been: third in a
   * member's bar (Home, Hub, Chat, Guide), second for Rabi (Home, Chat, Guide,
   * Admin) because she has no member record and so no Hub tab.
   *
   * It is a button, not an anchor. Everything else in this bar changes the
   * screen; this one leaves the site, and pretending otherwise is what produced
   * a native "Can't open link" dialog on top of the page. A button opens the
   * chat sheet instead, and the sheet is where the actual WhatsApp link lives,
   * next to the number to copy. See src/lib/whatsapp.ts for why that link has to
   * be wa.me and not an app scheme.
   */
  const chatIndex = isAdmin ? 1 : 2;

  return (
    <>
      {/* Spacer so page content is never hidden behind the dock. */}
      <div className="h-24 md:hidden" aria-hidden="true" />

      <nav
        aria-label="Primary"
        className="pb-safe fixed inset-x-0 bottom-0 z-[9995] px-3 md:hidden"
      >
        <div className="lg-surface mx-auto flex max-w-[430px] items-center justify-around gap-1 rounded-[26px] p-1.5">
          {routes.slice(0, chatIndex).map((item) => (
            <DockLink key={item.label} item={item} pathname={pathname} reducedMotion={reducedMotion} />
          ))}

          <button
            type="button"
            onClick={() => openChat(CHAT_MESSAGE)}
            aria-haspopup="dialog"
            className="relative flex min-w-[58px] flex-col items-center gap-1 rounded-[20px] px-2 py-2 text-[10px] font-semibold text-gray-400 transition-colors hover:text-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/70"
          >
            <span className="relative z-10 flex h-5 w-5 items-center justify-center">
              <MessageCircle className="h-5 w-5" strokeWidth={1.9} />
              {/*
                The arrow is the whole point of this change: a bottom bar that
                leaves the app has to say so before the tap, not after it.
              */}
              <svg
                className="absolute -right-1.5 -top-1 h-2.5 w-2.5 text-emerald-300"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={3}
                aria-hidden="true"
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M7 17 17 7M9 7h8v8" />
              </svg>
            </span>
            <span className="relative z-10 tracking-wide">Chat</span>
            <span className="sr-only">Opens WhatsApp. Leaves this site.</span>
          </button>

          {routes.slice(chatIndex).map((item) => (
            <DockLink key={item.label} item={item} pathname={pathname} reducedMotion={reducedMotion} />
          ))}
        </div>
      </nav>
    </>
  );
}

interface DockItem {
  href: string;
  label: string;
  icon: typeof Home;
  match: (path: string) => boolean;
}

function DockLink({
  item,
  pathname,
  reducedMotion,
}: {
  item: DockItem;
  pathname: string | null;
  reducedMotion: boolean | null;
}) {
  const active = item.match(pathname ?? "/");
  const Icon = item.icon;

  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative flex min-w-[58px] flex-col items-center gap-1 rounded-[20px] px-2 py-2 text-[10px] font-semibold",
        active ? "text-emerald-300" : "text-gray-400 hover:text-gray-100"
      )}
    >
      {/* The travelling bubble: one shared layoutId so the highlight
          slides between tabs with heavy-liquid inertia. */}
      {active && (
        <motion.span
          layoutId="dock-bubble"
          aria-hidden="true"
          transition={
            reducedMotion
              ? { duration: 0 }
              : { type: "spring", mass: 0.5, damping: 15, stiffness: 100 }
          }
          className="lg-pill absolute inset-0 rounded-[20px] bg-emerald-400/15"
        />
      )}
      <Icon
        className={cn("relative z-10 h-5 w-5", active && "scale-110")}
        strokeWidth={active ? 2.4 : 1.9}
      />
      <span className="relative z-10 tracking-wide">{item.label}</span>
    </Link>
  );
}
