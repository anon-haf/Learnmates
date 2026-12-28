type SupportOpenListener = (conversationId?: string) => void;

const listeners = new Set<SupportOpenListener>();
let pendingConversationId: string | undefined;
let hasPendingOpen = false;

export const SUPPORT_CHAT_HREF_PREFIX = 'support-chat:';

export function parseSupportConversationId(href?: string): string | undefined {
  if (!href || !href.startsWith(SUPPORT_CHAT_HREF_PREFIX)) return undefined;
  const id = href.slice(SUPPORT_CHAT_HREF_PREFIX.length).trim();
  return id || undefined;
}

export function openSupportChatWidget(conversationId?: string): void {
  if (listeners.size === 0) {
    pendingConversationId = conversationId;
    hasPendingOpen = true;
    return;
  }
  for (const listener of listeners) {
    listener(conversationId);
  }
}

export function subscribeSupportChatOpen(listener: SupportOpenListener): () => void {
  listeners.add(listener);
  if (hasPendingOpen) {
    const convId = pendingConversationId;
    pendingConversationId = undefined;
    hasPendingOpen = false;
    listener(convId);
  }
  return () => {
    listeners.delete(listener);
  };
}
