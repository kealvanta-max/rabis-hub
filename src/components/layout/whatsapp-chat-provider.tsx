"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

import WhatsAppChatSheet from "@/components/layout/whatsapp-chat-sheet";

/**
 * One chat sheet for the whole app.
 *
 * Two surfaces open WhatsApp on a phone: the Chat tab in the bottom dock and
 * the green bubble that floats over the storefront. Both used to be plain links,
 * and both could therefore be swallowed by an unregistered WhatsApp Business
 * install and answered with an operating-system dialog the page cannot close.
 * Routing them through one provider means there is a single place that decides
 * how a conversation starts, and a single sheet on the page instead of one per
 * button.
 */

/** Used when a caller has no greeting of its own. */
export const DEFAULT_CHAT_MESSAGE = "Hello Rabi! I need help with my savings.";

interface ChatContextValue {
  openChat: (message?: string) => void;
}

const ChatContext = createContext<ChatContextValue>({ openChat: () => {} });

export function WhatsAppChatProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const [message, setMessage] = useState(DEFAULT_CHAT_MESSAGE);

  const openChat = useCallback((next?: string) => {
    setMessage(next?.trim() ? next : DEFAULT_CHAT_MESSAGE);
    setIsOpen(true);
  }, []);

  const close = useCallback(() => setIsOpen(false), []);

  const value = useMemo(() => ({ openChat }), [openChat]);

  return (
    <ChatContext.Provider value={value}>
      {children}
      <WhatsAppChatSheet isOpen={isOpen} onClose={close} message={message} />
    </ChatContext.Provider>
  );
}

export function useWhatsAppChat() {
  return useContext(ChatContext);
}
