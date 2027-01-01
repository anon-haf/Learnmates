import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  Download,
  FileText,
  Loader2,
  Maximize2,
  MessageCircle,
  Minimize2,
  Paperclip,
  Plus,
  Reply,
  Send,
  SmilePlus,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useUser } from '../context/UserContext';
import { useUserRole } from '../hooks/useUserRole';
import { supabase } from '../lib/supabaseClient';
import { runThrottledDownload } from '../utils/downloadThrottle';
import {
  FILE_INPUT_ACCEPT,
  MAX_ATTACHMENTS_PER_MESSAGE,
  QUICK_REACTION_EMOJIS,
  StaffConversation,
  StaffMessage,
  createSignedAttachmentUrl,
  createUserReportAndThread,
  extractClipboardFiles,
  fetchConversationMessages,
  fetchMySupportConversations,
  formatFileSize,
  groupReactions,
  isConversationUnread,
  isImageFile,
  markConversationRead,
  parseMentionParts,
  sendUserSupportMessage,
  toggleMessageReaction,
  validateAttachmentFile,
} from '../lib/staffChat';
import { subscribeSupportChatOpen } from '../lib/supportWidgetEvents';

type WidgetView = 'list' | 'chat' | 'new_report';

interface StagedFile {
  id: string;
  file: File;
  previewUrl?: string;
  isImage: boolean;
}

const REPORT_SUBJECT_PRESETS = [
  'Feedback',
  'Suggestion',
  'Bug Report',
  'Complaint',
  'Other',
];

function formatRelative(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function isSameSenderGroup(prev: StaffMessage | null, curr: StaffMessage): boolean {
  if (!prev) return false;
  if (
    new Date(prev.created_at).toDateString() !== new Date(curr.created_at).toDateString()
  ) {
    return false;
  }
  return (
    prev.sender_type === curr.sender_type &&
    prev.sender_id === curr.sender_id &&
    (prev.sender_name || '') === (curr.sender_name || '')
  );
}

export function SupportChatWidget() {
  const { user: authUser, loading: authLoading } = useAuth();
  const { user: profileUser } = useUser();
  const { role: userRole, loading: roleLoading } = useUserRole(authUser?.id);
  const isStaff = userRole === 'admin' || userRole === 'staff';
  const location = useLocation();

  const [isOpen, setIsOpen] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [view, setView] = useState<WidgetView>('list');

  const [conversations, setConversations] = useState<StaffConversation[]>([]);
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<StaffMessage[]>([]);
  const [replyTo, setReplyTo] = useState<StaffMessage | null>(null);
  const [reactionPickerMsgId, setReactionPickerMsgId] = useState<string | null>(null);

  const [draft, setDraft] = useState('');
  const [stagedFiles, setStagedFiles] = useState<StagedFile[]>([]);

  const [reportSubject, setReportSubject] = useState('Feedback');
  const [reportBody, setReportBody] = useState('');

  const [isLoadingList, setIsLoadingList] = useState(false);
  const [isLoadingMsgs, setIsLoadingMsgs] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isSubmittingReport, setIsSubmittingReport] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{ url: string; name: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const displayName =
    profileUser?.name ||
    authUser?.user_metadata?.full_name ||
    authUser?.email?.split('@')[0] ||
    'Student';

  const loadConversations = useCallback(async () => {
    if (!authUser?.id) return;
    setIsLoadingList(true);
    try {
      const list = await fetchMySupportConversations(authUser.id);
      setConversations(list);
    } catch {
      // Quietly ignore if migration hasn't been applied yet
    } finally {
      setIsLoadingList(false);
    }
  }, [authUser?.id]);

  const loadMessages = useCallback(
    async (convId: string, options?: { silent?: boolean }) => {
      if (!options?.silent) {
        setIsLoadingMsgs(true);
      }
      setErrorText(null);
      try {
        const list = await fetchConversationMessages(convId);
        setMessages(list);
        if (authUser?.id) {
          await markConversationRead(convId, authUser.id);
          setConversations((prev) =>
            prev.map((c) => {
              if (c.id !== convId) return c;
              const now = new Date().toISOString();
              const existing = c.members ?? [];
              const hasMine = existing.some((m) => m.user_id === authUser.id);
              const nextMembers = hasMine
                ? existing.map((m) =>
                    m.user_id === authUser.id ? { ...m, last_read_at: now } : m,
                  )
                : [
                    ...existing,
                    {
                      conversation_id: convId,
                      user_id: authUser.id,
                      last_read_at: now,
                      joined_at: now,
                    },
                  ];
              return { ...c, members: nextMembers };
            }),
          );
        }
      } catch (err) {
        setErrorText(err instanceof Error ? err.message : 'Failed to load chat.');
      } finally {
        if (!options?.silent) {
          setIsLoadingMsgs(false);
        }
      }
    },
    [authUser?.id],
  );

  // Load conversations when signed in
  useEffect(() => {
    if (!authLoading && authUser?.id) {
      loadConversations();
    } else {
      setConversations([]);
      setSelectedConvId(null);
      setMessages([]);
    }
  }, [authLoading, authUser?.id, loadConversations]);

  // Listen for notification clicks opening the widget
  useEffect(() => {
    return subscribeSupportChatOpen((conversationId) => {
      setIsOpen(true);
      if (conversationId) {
        setSelectedConvId(conversationId);
        setView('chat');
      } else {
        setView('list');
      }
      void loadConversations();
    });
  }, [loadConversations]);

  // Load messages when opening a thread
  useEffect(() => {
    if (isOpen && view === 'chat' && selectedConvId) {
      setReplyTo(null);
      void loadMessages(selectedConvId);
    }
  }, [isOpen, view, selectedConvId, loadMessages]);

  // Auto-scroll chat
  useEffect(() => {
    if (isOpen && view === 'chat' && !isLoadingMsgs) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, isOpen, view, isLoadingMsgs]);

  // Realtime updates for user's support conversations & messages
  useEffect(() => {
    if (!authUser?.id) return;

    const channel = supabase
      .channel(`user-support-widget-${authUser.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'staff_conversations',
          filter: `customer_user_id=eq.${authUser.id}`,
        },
        () => {
          void loadConversations();
        },
      )
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'staff_messages',
        },
        (payload) => {
          const inserted = payload.new as { conversation_id?: string };
          if (!inserted.conversation_id) return;
          if (isOpen && view === 'chat' && inserted.conversation_id === selectedConvId) {
            void loadMessages(inserted.conversation_id, { silent: true });
          } else {
            void loadConversations();
          }
        },
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'staff_message_reactions',
        },
        (payload) => {
          const row = (payload.new || payload.old) as { conversation_id?: string };
          if (isOpen && view === 'chat' && row?.conversation_id && row.conversation_id === selectedConvId) {
            void loadMessages(row.conversation_id, { silent: true });
          }
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [authUser?.id, isOpen, view, selectedConvId, loadConversations, loadMessages]);

  const unreadCount = useMemo(
    () =>
      conversations.reduce(
        (sum, c) => sum + (isConversationUnread(c, authUser?.id) ? 1 : 0),
        0,
      ),
    [conversations, authUser?.id],
  );

  const selectedConv = useMemo(
    () => conversations.find((c) => c.id === selectedConvId) ?? null,
    [conversations, selectedConvId],
  );

  const messageById = useMemo(() => {
    const map = new Map<string, StaffMessage>();
    for (const m of messages) map.set(m.id, m);
    return map;
  }, [messages]);

  const stageFiles = (incoming: FileList | File[]) => {
    setErrorText(null);
    const list = Array.from(incoming);
    const remaining = MAX_ATTACHMENTS_PER_MESSAGE - stagedFiles.length;
    if (remaining <= 0) {
      setErrorText(`Maximum ${MAX_ATTACHMENTS_PER_MESSAGE} attachments per message.`);
      return;
    }

    const accepted: StagedFile[] = [];
    for (const file of list.slice(0, remaining)) {
      const err = validateAttachmentFile(file);
      if (err) {
        setErrorText(err);
        continue;
      }
      const img = isImageFile(file);
      accepted.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        isImage: img,
        previewUrl: img ? URL.createObjectURL(file) : undefined,
      });
    }
    if (accepted.length > 0) setStagedFiles((prev) => [...prev, ...accepted]);
  };

  const removeStaged = (id: string) => {
    setStagedFiles((prev) => {
      const target = prev.find((f) => f.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((f) => f.id !== id);
    });
  };

  const handleSendReply = async () => {
    if (!authUser?.id || !selectedConvId || isSending) return;
    if (!draft.trim() && stagedFiles.length === 0) return;

    setIsSending(true);
    setErrorText(null);
    try {
      const sent = await sendUserSupportMessage({
        conversationId: selectedConvId,
        senderId: authUser.id,
        senderName: displayName,
        body: draft,
        replyToId: replyTo?.id ?? null,
        files: stagedFiles.map((s) => s.file),
      });
      setMessages((prev) => (prev.some((m) => m.id === sent.id) ? prev : [...prev, sent]));
      setDraft('');
      setReplyTo(null);
      for (const s of stagedFiles) {
        if (s.previewUrl) URL.revokeObjectURL(s.previewUrl);
      }
      setStagedFiles([]);
      void loadConversations();
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Failed to send reply.');
    } finally {
      setIsSending(false);
    }
  };

  const handleCreateReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportBody.trim() || isSubmittingReport) return;

    setIsSubmittingReport(true);
    setErrorText(null);
    try {
      const result = await createUserReportAndThread(reportBody, reportSubject);
      setReportBody('');
      await loadConversations();
      setSelectedConvId(result.conversation_id);
      setView('chat');
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Failed to submit report.');
    } finally {
      setIsSubmittingReport(false);
    }
  };

  const handleToggleReaction = async (msg: StaffMessage, emoji: string) => {
    if (!authUser?.id || !selectedConvId) return;
    setReactionPickerMsgId(null);

    const existing = (msg.reactions ?? []).find(
      (r) => r.emoji === emoji && r.user_id === authUser.id,
    );
    const currentlyReacted = Boolean(existing);

    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== msg.id) return m;
        const current = m.reactions ?? [];
        if (currentlyReacted) {
          return {
            ...m,
            reactions: current.filter(
              (r) => !(r.emoji === emoji && r.user_id === authUser.id),
            ),
          };
        }
        return {
          ...m,
          reactions: [
            ...current,
            {
              id: `temp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              message_id: msg.id,
              conversation_id: selectedConvId,
              user_id: authUser.id,
              emoji,
              created_at: new Date().toISOString(),
            },
          ],
        };
      }),
    );

    try {
      await toggleMessageReaction({
        messageId: msg.id,
        conversationId: selectedConvId,
        userId: authUser.id,
        emoji,
        currentlyReacted,
      });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Failed to update reaction.');
      void loadMessages(selectedConvId, { silent: true });
    }
  };

  const handleDownload = async (storagePath: string, fileName: string, currentUrl?: string) => {
    await runThrottledDownload(`supportchat:${storagePath}`, async () => {
      const url = currentUrl || (await createSignedAttachmentUrl(storagePath));
      if (!url) return;
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      link.remove();
    });
  };

  // Hide for staff/admins, on the full staff chat page, and when logged out
  if (
    authLoading ||
    roleLoading ||
    !authUser ||
    isStaff ||
    location.pathname.startsWith('/admin/chat')
  ) {
    return null;
  }

  return (
    <>
      {/* Floating Contact / Support panel */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
            className={`fixed bottom-20 right-5 z-[65] flex flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl transition-[width,height] duration-200 dark:border-gray-700 dark:bg-gray-900 ${
              isExpanded
                ? 'h-[min(46rem,calc(100vh-6rem))] w-[min(44rem,calc(100vw-2.5rem))]'
                : 'h-[min(32rem,calc(100vh-7rem))] w-[min(23rem,calc(100vw-2rem))]'
            }`}
            role="dialog"
            aria-label="Contact Support"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 bg-blue-600 px-4 py-3 text-white">
              <div className="flex items-center gap-2 min-w-0">
                {view !== 'list' && (
                  <button
                    type="button"
                    onClick={() => {
                      setErrorText(null);
                      setView('list');
                    }}
                    className="rounded-lg p-1 hover:bg-white/15 transition-colors"
                    aria-label="Back"
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </button>
                )}
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold leading-tight">
                    {view === 'new_report'
                      ? 'New Report / Feedback'
                      : view === 'chat'
                      ? selectedConv?.title || 'Support Chat'
                      : 'Contact LearnMates'}
                  </p>
                  <p className="truncate text-[11px] text-blue-100">
                    {view === 'new_report'
                      ? 'Suggestions, feedback, or issues'
                      : view === 'chat'
                      ? 'Reply directly to our team'
                      : 'Chat with us or send a report'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => setIsExpanded((prev) => !prev)}
                  className="rounded-lg p-1 hover:bg-white/15 transition-colors"
                  aria-label={isExpanded ? 'Collapse support chat' : 'Expand support chat'}
                  title={isExpanded ? 'Collapse' : 'Expand'}
                >
                  {isExpanded ? (
                    <Minimize2 className="h-4 w-4" />
                  ) : (
                    <Maximize2 className="h-4 w-4" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="rounded-lg p-1 hover:bg-white/15 transition-colors"
                  aria-label="Close support chat"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {errorText && (
              <div className="border-b border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/60 dark:text-red-300">
                {errorText}
              </div>
            )}

            {/* Body */}
            {view === 'list' ? (
              <div className="flex flex-1 flex-col min-h-0">
                <div className="p-3 border-b border-gray-100 dark:border-gray-800">
                  <button
                    type="button"
                    onClick={() => {
                      setErrorText(null);
                      setView('new_report');
                    }}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 transition-colors"
                  >
                    <Plus className="h-4 w-4" />
                    New Report / Feedback
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-2 space-y-1">
                  {isLoadingList ? (
                    <div className="flex items-center justify-center py-10 text-xs text-gray-500">
                      <Loader2 className="mr-2 h-4 w-4 animate-spin text-blue-500" />
                      Loading chats...
                    </div>
                  ) : conversations.length === 0 ? (
                    <div className="px-5 py-10 text-center text-xs text-gray-500 dark:text-gray-400">
                      <MessageCircle className="mx-auto mb-2 h-8 w-8 text-gray-300 dark:text-gray-600" />
                      <p className="font-medium text-gray-700 dark:text-gray-300">
                        No conversations yet
                      </p>
                      <p className="mt-1">
                        Send a report, suggestion, or feedback to start chatting with our team.
                      </p>
                    </div>
                  ) : (
                    conversations.map((conv) => {
                      const unread = isConversationUnread(conv, authUser.id);
                      return (
                        <button
                          key={conv.id}
                          type="button"
                          onClick={() => {
                            setSelectedConvId(conv.id);
                            setView('chat');
                          }}
                          className="w-full rounded-xl border border-transparent p-3 text-left hover:bg-slate-50 dark:hover:bg-gray-800/70 transition-colors"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="truncate text-sm font-semibold text-gray-900 dark:text-white">
                              {conv.title || 'Report'}
                            </p>
                            <div className="flex items-center gap-1.5 flex-shrink-0">
                              <span className="text-[10px] text-gray-400">
                                {formatRelative(conv.last_message_at)}
                              </span>
                              {unread && (
                                <span
                                  className="h-2.5 w-2.5 rounded-full bg-blue-600"
                                  aria-label="New message"
                                />
                              )}
                            </div>
                          </div>
                          <p className="mt-0.5 truncate text-xs text-gray-500 dark:text-gray-400">
                            {conv.last_message_preview || 'No messages yet'}
                          </p>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            ) : view === 'new_report' ? (
              <form onSubmit={handleCreateReport} className="flex flex-1 flex-col gap-3 p-4">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1.5">
                    Category
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {REPORT_SUBJECT_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setReportSubject(preset)}
                        className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                          reportSubject === preset
                            ? 'bg-blue-600 text-white'
                            : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-1 flex-col min-h-0">
                  <label
                    htmlFor="support-report-body"
                    className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1.5"
                  >
                    Your message
                  </label>
                  <textarea
                    id="support-report-body"
                    value={reportBody}
                    onChange={(e) => setReportBody(e.target.value)}
                    placeholder="Share your suggestion, feedback, bug report, or question..."
                    required
                    className="flex-1 resize-none rounded-xl border border-gray-200 bg-slate-50 p-3 text-sm text-gray-900 placeholder:text-gray-400 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isSubmittingReport || !reportBody.trim()}
                  className="flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
                >
                  {isSubmittingReport ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  Send Report
                </button>
              </form>
            ) : (
              /* Active chat view */
              <div className="flex flex-1 flex-col min-h-0">
                <div className="flex-1 overflow-y-auto overflow-x-hidden px-3 py-3 space-y-1 bg-slate-50/50 dark:bg-gray-950/30">
                  {isLoadingMsgs ? (
                    <div className="flex items-center justify-center py-10 text-xs text-gray-500">
                      <Loader2 className="mr-2 h-4 w-4 animate-spin text-blue-500" />
                      Loading messages...
                    </div>
                  ) : messages.length === 0 ? (
                    <div className="py-10 text-center text-xs text-gray-400">
                      No messages yet.
                    </div>
                  ) : (
                    messages.map((msg, idx) => {
                      const prev = idx > 0 ? messages[idx - 1] : null;
                      const grouped = isSameSenderGroup(prev, msg);
                      const isMine = msg.sender_type === 'user' && msg.sender_id === authUser.id;
                      const isDeleted = Boolean(msg.deleted_at);
                      const replyTarget = msg.reply_to_id ? messageById.get(msg.reply_to_id) : undefined;

                      return (
                        <div
                          key={msg.id}
                          className={`group flex flex-col ${isMine ? 'items-end' : 'items-start'} ${
                            grouped ? 'mt-0.5' : 'mt-3 first:mt-0'
                          }`}
                        >
                          {!grouped && (
                            <div
                              className={`mb-1 flex items-center gap-1.5 text-[10px] text-gray-400 ${
                                isMine ? 'flex-row-reverse' : ''
                              }`}
                            >
                              <span className="font-semibold text-gray-600 dark:text-gray-300">
                                {isMine ? 'You' : msg.sender_name || 'Support'}
                              </span>
                              <span>{formatTime(msg.created_at)}</span>
                            </div>
                          )}

                          {(() => {
                            const imageAtts = !isDeleted && msg.attachments
                              ? msg.attachments.filter((att) => att.is_image && att.signedUrl)
                              : [];
                            const fileAtts = !isDeleted && msg.attachments
                              ? msg.attachments.filter((att) => !(att.is_image && att.signedUrl))
                              : [];
                            const isImageOnly =
                              !isDeleted && !msg.body && !replyTarget && imageAtts.length > 0 && fileAtts.length === 0;

                            return (
                          <div
                            className={`flex min-w-0 items-center gap-1 ${
                              isExpanded
                                ? 'max-w-[85%] sm:max-w-[60%]'
                                : 'max-w-[85%]'
                            } ${
                              isMine ? 'flex-row-reverse' : ''
                            }`}
                          >
                            <div
                              className={
                                isImageOnly
                                  ? 'min-w-0 max-w-full p-0'
                                  : `min-w-0 max-w-full overflow-hidden rounded-2xl px-3 py-2 text-xs shadow-sm ${
                                      isDeleted
                                        ? 'italic bg-gray-100 text-gray-400 dark:bg-gray-800 dark:text-gray-500'
                                        : isMine
                                        ? 'bg-blue-600 text-white'
                                        : 'border border-gray-200 bg-white text-gray-900 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100'
                                    }`
                              }
                            >
                              {replyTarget && !isDeleted && (
                                <div
                                  className={`mb-1.5 min-w-0 max-w-full overflow-hidden rounded-lg border-l-2 px-2 py-1 text-[10px] ${
                                    isMine
                                      ? 'border-white/70 bg-blue-700/60 text-blue-50'
                                      : 'border-blue-500 bg-slate-100 text-gray-600 dark:bg-gray-900/60 dark:text-gray-300'
                                  }`}
                                >
                                  <p className="truncate font-semibold">{replyTarget.sender_name || 'Message'}</p>
                                  <p className="truncate">
                                    {replyTarget.deleted_at
                                      ? 'Message deleted'
                                      : replyTarget.body || 'Attachment'}
                                  </p>
                                </div>
                              )}

                              {isDeleted ? (
                                <span>This message was deleted.</span>
                              ) : (
                                msg.body && (
                                  <p className="whitespace-pre-wrap break-words leading-relaxed">
                                    {parseMentionParts(msg.body).map((part, partIdx) =>
                                      part.isMention ? (
                                        <span
                                          key={partIdx}
                                          className={`inline-block rounded px-1 font-semibold ${
                                            isMine
                                              ? 'bg-white/20 text-white'
                                              : 'bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300'
                                          }`}
                                        >
                                          {part.text}
                                        </span>
                                      ) : (
                                        <span key={partIdx}>{part.text}</span>
                                      ),
                                    )}
                                  </p>
                                )
                              )}

                              {imageAtts.length > 0 && (
                                <div
                                  className={`${msg.body ? 'mt-2' : ''} ${
                                    imageAtts.length > 1 ? 'grid grid-cols-2 gap-1' : 'flex'
                                  }`}
                                >
                                  {imageAtts.map((att) => (
                                    <button
                                      key={att.id}
                                      type="button"
                                      onClick={() =>
                                        setLightbox({ url: att.signedUrl!, name: att.file_name })
                                      }
                                      className="block overflow-hidden rounded-2xl ring-1 ring-black/10 dark:ring-white/15 bg-black/5 dark:bg-white/5 shadow-sm transition-transform hover:scale-[1.01]"
                                    >
                                      <img
                                        src={att.signedUrl}
                                        alt={att.file_name}
                                        loading="lazy"
                                        decoding="async"
                                        className={
                                          imageAtts.length > 1
                                            ? 'h-28 w-28 object-cover'
                                            : 'max-h-56 max-w-full w-auto object-cover'
                                        }
                                      />
                                    </button>
                                  ))}
                                </div>
                              )}

                              {fileAtts.length > 0 && (
                                <div className={`${msg.body || imageAtts.length > 0 ? 'mt-2' : ''} space-y-1.5`}>
                                  {fileAtts.map((att) => (
                                    <button
                                      key={att.id}
                                      type="button"
                                      onClick={() =>
                                        handleDownload(att.storage_path, att.file_name, att.signedUrl)
                                      }
                                      className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11px] ${
                                        isMine
                                          ? 'bg-blue-700/60 text-white hover:bg-blue-700'
                                          : 'bg-slate-100 text-gray-800 hover:bg-slate-200 dark:bg-gray-900/60 dark:text-gray-200'
                                      }`}
                                    >
                                      <FileText className="h-3.5 w-3.5 flex-shrink-0" />
                                      <span className="truncate flex-1">{att.file_name}</span>
                                      <Download className="h-3 w-3 flex-shrink-0" />
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>

                            {!isDeleted && (
                              <div className="relative flex flex-shrink-0 items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setReactionPickerMsgId((prev) =>
                                      prev === msg.id ? null : msg.id,
                                    )
                                  }
                                  className="rounded p-1 text-gray-400 hover:bg-gray-200/80 hover:text-gray-700 dark:hover:bg-gray-800 dark:hover:text-gray-200"
                                  aria-label="Add reaction"
                                >
                                  <SmilePlus className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setReplyTo(msg)}
                                  className="rounded p-1 text-gray-400 hover:bg-gray-200/80 hover:text-gray-700 dark:hover:bg-gray-800 dark:hover:text-gray-200"
                                  aria-label="Reply"
                                >
                                  <Reply className="h-3 w-3" />
                                </button>
                                {reactionPickerMsgId === msg.id && (
                                  <div
                                    className={`absolute bottom-full z-30 mb-1 flex items-center gap-0.5 rounded-full border border-gray-200 bg-white px-1 py-0.5 shadow-lg dark:border-gray-700 dark:bg-gray-800 ${
                                      isMine ? 'right-0' : 'left-0'
                                    }`}
                                  >
                                    {QUICK_REACTION_EMOJIS.map((emoji) => (
                                      <button
                                        key={emoji}
                                        type="button"
                                        onClick={() => void handleToggleReaction(msg, emoji)}
                                        className="flex h-6 w-6 items-center justify-center rounded-full text-xs hover:bg-gray-100 hover:scale-110 dark:hover:bg-gray-700 transition-transform"
                                        aria-label={`React with ${emoji}`}
                                      >
                                        {emoji}
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                            );
                          })()}

                          {!isDeleted && (() => {
                            const groupedReactions = groupReactions(msg.reactions, authUser.id);
                            if (groupedReactions.length === 0) return null;
                            return (
                              <div className={`mt-1 flex flex-wrap gap-1 ${isMine ? 'justify-end' : 'justify-start'}`}>
                                {groupedReactions.map((r) => (
                                  <button
                                    key={r.emoji}
                                    type="button"
                                    onClick={() => void handleToggleReaction(msg, r.emoji)}
                                    className={`inline-flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                                      r.reactedByMe
                                        ? 'border-blue-400 bg-blue-50 text-blue-700 dark:border-blue-600 dark:bg-blue-900/40 dark:text-blue-200'
                                        : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200'
                                    }`}
                                  >
                                    <span>{r.emoji}</span>
                                    <span className="tabular-nums">{r.count}</span>
                                  </button>
                                ))}
                              </div>
                            );
                          })()}
                        </div>
                      );
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {/* Composer */}
                <div className="border-t border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-2.5 space-y-2">
                  {replyTo && (
                    <div className="flex min-w-0 items-center justify-between gap-2 rounded-lg border-l-2 border-blue-500 bg-blue-50/70 px-2.5 py-1.5 text-[11px] dark:bg-blue-950/40">
                      <span className="min-w-0 flex-1 truncate text-gray-700 dark:text-gray-300">
                        Replying to <strong>{replyTo.sender_name || 'Message'}</strong>:{' '}
                        {replyTo.body || 'Attachment'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setReplyTo(null)}
                        className="text-gray-400 hover:text-gray-700"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  )}

                  {stagedFiles.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {stagedFiles.map((item) => (
                        <div
                          key={item.id}
                          className="relative flex items-center gap-1.5 rounded-lg border border-gray-200 bg-slate-50 p-1 pr-5 text-[10px] dark:border-gray-700 dark:bg-gray-800"
                        >
                          {item.isImage && item.previewUrl && (
                            <img
                              src={item.previewUrl}
                              alt={item.file.name}
                              className="h-8 w-8 rounded object-cover"
                            />
                          )}
                          <span className="max-w-[90px] truncate">{item.file.name}</span>
                          <span className="text-gray-400">{formatFileSize(item.file.size)}</span>
                          <button
                            type="button"
                            onClick={() => removeStaged(item.id)}
                            className="absolute right-1 top-1 text-gray-400 hover:text-red-500"
                          >
                            <X className="h-2.5 w-2.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex items-end gap-1.5">
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept={FILE_INPUT_ACCEPT}
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files) stageFiles(e.target.files);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl border border-gray-200 text-gray-500 hover:bg-gray-100 hover:text-blue-600 dark:border-gray-700 dark:text-gray-400 dark:hover:bg-gray-800"
                      aria-label="Attach file"
                    >
                      <Paperclip className="h-4 w-4" />
                    </button>
                    <textarea
                      rows={1}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onPaste={(e) => {
                        const files = extractClipboardFiles(e.clipboardData);
                        if (files.length > 0) {
                          e.preventDefault();
                          stageFiles(files);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          void handleSendReply();
                        }
                      }}
                      placeholder="Reply..."
                      className="max-h-24 min-h-[2.25rem] flex-1 resize-none rounded-xl border border-gray-200 bg-slate-50 px-3 py-2 text-xs text-gray-900 placeholder:text-gray-400 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                    />
                    <button
                      type="button"
                      disabled={isSending || (!draft.trim() && stagedFiles.length === 0)}
                      onClick={() => void handleSendReply()}
                      className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
                      aria-label="Send reply"
                    >
                      {isSending ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Send className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Floating circular Contact Us button */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className="fixed bottom-5 right-5 z-[64] flex h-[52px] w-[52px] items-center justify-center rounded-full bg-blue-600 text-white shadow-md hover:bg-blue-700 hover:scale-105 active:scale-95 transition-all"
        aria-label={unreadCount > 0 ? `Contact support (${unreadCount} unread)` : 'Contact support'}
        title="Contact Support"
      >
        {isOpen ? (
          <X className="h-6 w-6" />
        ) : (
          <MessageCircle className="h-6 w-6" />
        )}

        {unreadCount > 0 && !isOpen && (
          <span
            className="absolute -top-1 -right-1 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-sky-400 px-1 text-[10px] font-bold text-slate-950 ring-2 ring-white dark:ring-gray-900"
            aria-label={`${unreadCount} unread messages`}
          >
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {/* Lightbox */}
      {lightbox && (
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center bg-black/80 p-4"
          onClick={() => setLightbox(null)}
        >
          <img
            src={lightbox.url}
            alt={lightbox.name}
            className="max-h-[85vh] max-w-[90vw] rounded-xl object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </>
  );
}
