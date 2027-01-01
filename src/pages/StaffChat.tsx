import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { runThrottledDownload } from '../utils/downloadThrottle';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  Hash,
  Image as ImageIcon,
  Inbox,
  Loader2,
  MessageSquare,
  Paperclip,
  Reply,
  Search,
  Send,
  Shield,
  SmilePlus,
  Trash2,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react';
import { supabase } from '../lib/supabaseClient';
import { useAuth } from '../context/AuthContext';
import { useUser } from '../context/UserContext';
import {
  FILE_INPUT_ACCEPT,
  MAX_ATTACHMENTS_PER_MESSAGE,
  QUICK_REACTION_EMOJIS,
  ReportItem,
  StaffConversation,
  StaffMember,
  StaffMessage,
  TicketStatus,
  createSignedAttachmentUrl,
  deleteStaffMessage,
  deleteSupportConversation,
  extractClipboardFiles,
  fetchConversationMessages,
  fetchReports,
  fetchStaffConversations,
  fetchStaffDirectory,
  formatFileSize,
  getConversationDisplayName,
  getOrCreateReportThread,
  getOrCreateStaffDm,
  groupReactions,
  isConversationUnread,
  isImageFile,
  markConversationRead,
  parseMentionParts,
  sendStaffMessage,
  toggleMessageReaction,
  updateConversationStatus,
  validateAttachmentFile,
} from '../lib/staffChat';

type SidebarTab = 'support' | 'staff' | 'reports';

interface StagedFile {
  id: string;
  file: File;
  previewUrl?: string;
  isImage: boolean;
}

const STATUS_META: Record<TicketStatus, { label: string; className: string }> = {
  open: {
    label: 'Open',
    className:
      'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
  },
  pending: {
    label: 'Pending',
    className:
      'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
  },
  resolved: {
    label: 'Resolved',
    className:
      'bg-slate-200 text-slate-700 dark:bg-slate-700/60 dark:text-slate-300',
  },
};

function formatRelativeTime(iso: string): string {
  const date = new Date(iso);
  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins < 1) return 'now';
  if (diffMins < 60) return `${diffMins}m`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatMessageTimestamp(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getDateLabel(iso: string): string {
  const date = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);

  if (date.toDateString() === today.toDateString()) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() !== today.getFullYear() ? 'numeric' : undefined,
  });
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export default function StaffChat() {
  const { user: authUser } = useAuth();
  const { user: profileUser } = useUser();
  const [searchParams, setSearchParams] = useSearchParams();
  const deepLinkConvId = searchParams.get('conv');

  const [activeTab, setActiveTab] = useState<SidebarTab>('support');
  const [statusFilter, setStatusFilter] = useState<'all' | TicketStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [staffDirectory, setStaffDirectory] = useState<StaffMember[]>([]);
  const [conversations, setConversations] = useState<StaffConversation[]>([]);
  const [reports, setReports] = useState<ReportItem[]>([]);

  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<StaffMessage[]>([]);
  const [replyTo, setReplyTo] = useState<StaffMessage | null>(null);
  const [reactionPickerMsgId, setReactionPickerMsgId] = useState<string | null>(null);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);

  const [draft, setDraft] = useState('');
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionStartIndex, setMentionStartIndex] = useState<number>(-1);
  const [mentionActiveIdx, setMentionActiveIdx] = useState<number>(0);
  const [stagedFiles, setStagedFiles] = useState<StagedFile[]>([]);
  const [isDragging, setIsDragging] = useState(false);

  const [isLoadingInitial, setIsLoadingInitial] = useState(true);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
  const [isDeletingConversation, setIsDeletingConversation] = useState(false);
  const [openingReportId, setOpeningReportId] = useState<number | null>(null);
  const [openingStaffId, setOpeningStaffId] = useState<string | null>(null);

  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<{ url: string; name: string } | null>(null);

  const [mobileShowChat, setMobileShowChat] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messageRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const staffById = useMemo(() => {
    const map = new Map<string, StaffMember>();
    for (const member of staffDirectory) {
      map.set(member.user_id, member);
    }
    return map;
  }, [staffDirectory]);

  const currentSenderName = useMemo(() => {
    if (authUser?.id && staffById.has(authUser.id)) {
      return staffById.get(authUser.id)!.name;
    }
    return (
      profileUser?.name ||
      authUser?.user_metadata?.full_name ||
      authUser?.email?.split('@')[0] ||
      'Staff'
    );
  }, [authUser, profileUser?.name, staffById]);

  const selectedConversation = useMemo(
    () => conversations.find((c) => c.id === selectedConversationId) ?? null,
    [conversations, selectedConversationId],
  );

  const messageById = useMemo(() => {
    const map = new Map<string, StaffMessage>();
    for (const msg of messages) {
      map.set(msg.id, msg);
    }
    return map;
  }, [messages]);

  const threadByReportId = useMemo(() => {
    const map = new Map<number, StaffConversation>();
    for (const conv of conversations) {
      if (conv.report_id !== null) {
        map.set(conv.report_id, conv);
      }
    }
    return map;
  }, [conversations]);

  const reportById = useMemo(() => {
    const map = new Map<number, ReportItem>();
    for (const report of reports) {
      map.set(report.id, report);
    }
    return map;
  }, [reports]);

  const allMentionUsers = useMemo(() => {
    const list: Array<{ id: string; username: string; name: string; badge: string }> = [];
    const seen = new Set<string>();

  // In a support thread, always include the customer so staff can tag them
  if (selectedConversation?.kind === 'support') {
    const report =
      selectedConversation.report_id !== null
        ? reportById.get(selectedConversation.report_id)
        : undefined;
    const customerUsername = report?.user_username || null;
    const customerName =
      report?.user_name || selectedConversation.customer_label || customerUsername || null;

    if (customerUsername || customerName) {
      const effectiveUsername = customerUsername || customerName!;
      const key = effectiveUsername.toLowerCase();
      seen.add(key);
      list.push({
        id: `customer-${selectedConversation.id}`,
        username: effectiveUsername,
        name: customerName || effectiveUsername,
        badge: 'User',
      });
    }
  }

    for (const member of staffDirectory) {
      if (!member.username) continue;
      if (member.user_id === authUser?.id) continue;
      const key = member.username.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({
        id: member.user_id,
        username: member.username,
        name: member.name,
        badge: member.role,
      });
    }

    return list;
  }, [selectedConversation, reportById, staffDirectory, authUser?.id]);

  const mentionCandidates = useMemo(() => {
    if (mentionQuery === null) return [] as Array<{ id: string; username: string; name: string; badge: string }>;
    const q = mentionQuery.toLowerCase();
    return allMentionUsers
      .filter(
        (item) =>
          !q ||
          item.username.toLowerCase().includes(q) ||
          item.name.toLowerCase().includes(q),
      )
      .slice(0, 8);
  }, [mentionQuery, allMentionUsers]);

  const normalizeMentionsToUsernames = (text: string): string => {
    if (!text.includes('@') || allMentionUsers.length === 0) return text;
    let normalized = text;
    // Match longer display names first so partial prefixes don't collide
    const sorted = [...allMentionUsers].sort((a, b) => b.name.length - a.name.length);
    for (const user of sorted) {
      if (!user.name || user.name.toLowerCase() === user.username.toLowerCase()) continue;
      const escaped = user.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`@${escaped}(?=\\s|$|[.,!?;:])`, 'gi');
      normalized = normalized.replace(regex, `@${user.username}`);
    }
    return normalized;
  };

  const updateMentionState = (value: string, cursorPos: number | null) => {
    const pos = cursorPos ?? value.length;
    const beforeCursor = value.slice(0, pos);
    const match = beforeCursor.match(/(?:^|\s)@([a-zA-Z0-9_.-]*)$/);
    if (match) {
      const query = match[1];
      const atIdx = beforeCursor.length - query.length - 1;
      setMentionStartIndex(atIdx);
      setMentionQuery(query);
      setMentionActiveIdx(0);
    } else {
      setMentionQuery(null);
      setMentionStartIndex(-1);
    }
  };

  const insertMention = (username: string) => {
    if (mentionStartIndex < 0 || mentionQuery === null) return;
    const replaceEnd = mentionStartIndex + 1 + mentionQuery.length;
    const nextDraft = `${draft.slice(0, mentionStartIndex)}@${username} ${draft.slice(replaceEnd)}`;
    const nextCursor = mentionStartIndex + username.length + 2;
    setDraft(nextDraft);
    setMentionQuery(null);
    setMentionStartIndex(-1);
    window.requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(nextCursor, nextCursor);
      }
    });
  };

  const loadWorkspaceData = useCallback(async () => {
    try {
      setErrorBanner(null);
      const [directory, convs, recentReports] = await Promise.all([
        fetchStaffDirectory(),
        fetchStaffConversations(),
        fetchReports(60),
      ]);
      setStaffDirectory(directory);
      setConversations(convs);
      setReports(recentReports);

      setSelectedConversationId((prev) => {
        if (deepLinkConvId && convs.some((c) => c.id === deepLinkConvId)) {
          return deepLinkConvId;
        }
        if (prev && convs.some((c) => c.id === prev)) return prev;
        return convs[0]?.id ?? null;
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load staff chat data.';
      setErrorBanner(msg);
    } finally {
      setIsLoadingInitial(false);
    }
  }, [deepLinkConvId]);

  useEffect(() => {
    if (!deepLinkConvId || conversations.length === 0) return;
    const target = conversations.find((c) => c.id === deepLinkConvId);
    if (!target) return;
    setSelectedConversationId(target.id);
    setActiveTab(target.kind === 'support' ? 'support' : 'staff');
    setMobileShowChat(true);
    setSearchParams({}, { replace: true });
  }, [deepLinkConvId, conversations, setSearchParams]);

  useEffect(() => {
    loadWorkspaceData();
  }, [loadWorkspaceData]);

  // Clean up object URLs on unmount
  useEffect(() => {
    return () => {
      for (const item of stagedFiles) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadMessages = useCallback(
    async (conversationId: string) => {
      setIsLoadingMessages(true);
      setComposerError(null);
      try {
        const list = await fetchConversationMessages(conversationId);
        setMessages(list);
        if (authUser?.id) {
          markConversationRead(conversationId, authUser.id);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to load messages.';
        setErrorBanner(msg);
      } finally {
        setIsLoadingMessages(false);
      }
    },
    [authUser?.id],
  );

  useEffect(() => {
    if (!selectedConversationId) {
      setMessages([]);
      return;
    }
    setReplyTo(null);
    loadMessages(selectedConversationId);
  }, [selectedConversationId, loadMessages]);

  // Scroll to bottom when messages change
  useEffect(() => {
    if (!isLoadingMessages) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, isLoadingMessages, selectedConversationId]);

  // Realtime subscriptions
  useEffect(() => {
    const channel = supabase
      .channel('staff-chat-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'staff_conversations' },
        () => {
          fetchStaffConversations()
            .then(setConversations)
            .catch(() => {});
        },
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'staff_messages' },
        (payload) => {
          const inserted = payload.new as { conversation_id?: string; id?: string };
          if (inserted.conversation_id && inserted.conversation_id === selectedConversationId) {
            // Re-fetch so attachments and signed URLs are included consistently
            fetchConversationMessages(inserted.conversation_id)
              .then((list) => {
                setMessages(list);
                if (authUser?.id && inserted.conversation_id) {
                  markConversationRead(inserted.conversation_id, authUser.id);
                }
              })
              .catch(() => {});
          }
        },
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'staff_messages' },
        (payload) => {
          const updated = payload.new as StaffMessage;
          if (updated.conversation_id === selectedConversationId) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === updated.id
                  ? { ...m, body: updated.body, edited_at: updated.edited_at, deleted_at: updated.deleted_at }
                  : m,
              ),
            );
          }
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'staff_message_reactions' },
        (payload) => {
          const row = (payload.new || payload.old) as { conversation_id?: string };
          if (row?.conversation_id && row.conversation_id === selectedConversationId) {
            fetchConversationMessages(row.conversation_id)
              .then(setMessages)
              .catch(() => {});
          }
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [selectedConversationId, authUser?.id]);

  const supportConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return conversations.filter((c) => {
      if (c.kind !== 'support') return false;
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (!q) return true;
      const label = (c.customer_label || '').toLowerCase();
      const title = (c.title || '').toLowerCase();
      const preview = (c.last_message_preview || '').toLowerCase();
      return label.includes(q) || title.includes(q) || preview.includes(q);
    });
  }, [conversations, searchQuery, statusFilter]);

  const staffChannels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return conversations.filter((c) => {
      if (c.kind !== 'staff_channel') return false;
      if (!q) return true;
      return (c.title || '').toLowerCase().includes(q);
    });
  }, [conversations, searchQuery]);

  const staffDms = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return conversations.filter((c) => {
      if (c.kind !== 'staff_dm') return false;
      if (!q) return true;
      const name = getConversationDisplayName(c, authUser?.id, staffById).toLowerCase();
      return name.includes(q);
    });
  }, [conversations, searchQuery, authUser?.id, staffById]);

  const otherStaffMembers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return staffDirectory.filter((m) => {
      if (m.user_id === authUser?.id) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        (m.username || '').toLowerCase().includes(q) ||
        m.role.toLowerCase().includes(q)
      );
    });
  }, [staffDirectory, authUser?.id, searchQuery]);

  const filteredReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return reports.filter((r) => {
      const normalizedUrl = (r.url || '').trim().toLowerCase();
      if (normalizedUrl !== 'rating' && normalizedUrl !== 'report') return false;
      if (!q) return true;
      return (
        normalizedUrl.includes(q) ||
        (r.description || '').toLowerCase().includes(q) ||
        (r.user_name || '').toLowerCase().includes(q) ||
        (r.user_username || '').toLowerCase().includes(q) ||
        (r.user_id || '').toLowerCase().includes(q)
      );
    });
  }, [reports, searchQuery]);

  const selectConversation = (convId: string) => {
    setSelectedConversationId(convId);
    setMobileShowChat(true);
  };

  const handleOpenStaffDm = async (otherUserId: string) => {
    setOpeningStaffId(otherUserId);
    setErrorBanner(null);
    try {
      const convId = await getOrCreateStaffDm(otherUserId);
      const updated = await fetchStaffConversations();
      setConversations(updated);
      selectConversation(convId);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to open staff DM.');
    } finally {
      setOpeningStaffId(null);
    }
  };

  const handleOpenReportThread = async (reportId: number) => {
    setOpeningReportId(reportId);
    setErrorBanner(null);
    try {
      const convId = await getOrCreateReportThread(reportId);
      const updated = await fetchStaffConversations();
      setConversations(updated);
      setActiveTab('support');
      selectConversation(convId);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to open report thread.');
    } finally {
      setOpeningReportId(null);
    }
  };

  const handleStatusChange = async (status: TicketStatus) => {
    if (!selectedConversation) return;
    setIsUpdatingStatus(true);
    try {
      await updateConversationStatus(selectedConversation.id, status);
      setConversations((prev) =>
        prev.map((c) => (c.id === selectedConversation.id ? { ...c, status } : c)),
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to update ticket status.');
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  const handleDeleteConversation = async () => {
    if (!selectedConversation || selectedConversation.kind !== 'support' || isDeletingConversation) {
      return;
    }
    const confirmed = window.confirm(
      `Delete this support chat with "${selectedTitle}"? This will permanently remove all messages and attachments in this thread.`,
    );
    if (!confirmed) return;

    setIsDeletingConversation(true);
    setErrorBanner(null);
    try {
      const deletedId = selectedConversation.id;
      await deleteSupportConversation(deletedId);
      setConversations((prev) => {
        const next = prev.filter((c) => c.id !== deletedId);
        setSelectedConversationId(next[0]?.id ?? null);
        return next;
      });
      setMessages([]);
      setMobileShowChat(false);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to delete support chat.');
    } finally {
      setIsDeletingConversation(false);
    }
  };

  const stageFiles = (incoming: FileList | File[]) => {
    setComposerError(null);
    const list = Array.from(incoming);
    if (list.length === 0) return;

    const remaining = MAX_ATTACHMENTS_PER_MESSAGE - stagedFiles.length;
    if (remaining <= 0) {
      setComposerError(`Maximum ${MAX_ATTACHMENTS_PER_MESSAGE} attachments per message.`);
      return;
    }

    const accepted: StagedFile[] = [];
    for (const file of list.slice(0, remaining)) {
      const err = validateAttachmentFile(file);
      if (err) {
        setComposerError(err);
        continue;
      }
      const isImage = isImageFile(file);
      accepted.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        isImage,
        previewUrl: isImage ? URL.createObjectURL(file) : undefined,
      });
    }

    if (list.length > remaining) {
      setComposerError(`Only ${MAX_ATTACHMENTS_PER_MESSAGE} attachments are allowed per message.`);
    }

    if (accepted.length > 0) {
      setStagedFiles((prev) => [...prev, ...accepted]);
    }
  };

  const removeStagedFile = (id: string) => {
    setStagedFiles((prev) => {
      const target = prev.find((f) => f.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((f) => f.id !== id);
    });
  };

  const handleSend = async () => {
    if (!selectedConversationId || !authUser?.id || isSending) return;
    if (!draft.trim() && stagedFiles.length === 0) return;

    setIsSending(true);
    setComposerError(null);
    try {
      const normalizedBody = normalizeMentionsToUsernames(draft);
      const sent = await sendStaffMessage({
        conversationId: selectedConversationId,
        senderId: authUser.id,
        senderName: currentSenderName,
        body: normalizedBody,
        replyToId: replyTo?.id ?? null,
        files: stagedFiles.map((s) => s.file),
      });

      setMessages((prev) => (prev.some((m) => m.id === sent.id) ? prev : [...prev, sent]));
      setDraft('');
      setMentionQuery(null);
      setMentionStartIndex(-1);
      setReplyTo(null);
      for (const item of stagedFiles) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      }
      setStagedFiles([]);
      textareaRef.current?.focus();

      fetchStaffConversations()
        .then(setConversations)
        .catch(() => {});
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      setIsSending(false);
    }
  };

  const handleDeleteMessage = async (messageId: string) => {
    try {
      await deleteStaffMessage(messageId);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? { ...m, deleted_at: new Date().toISOString(), body: null }
            : m,
        ),
      );
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : 'Failed to delete message.');
    }
  };

  const handleToggleReaction = async (msg: StaffMessage, emoji: string) => {
    if (!authUser?.id || !selectedConversationId) return;
    setReactionPickerMsgId(null);

    const existing = (msg.reactions ?? []).find(
      (r) => r.emoji === emoji && r.user_id === authUser.id,
    );
    const currentlyReacted = Boolean(existing);

    // Optimistic update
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
              conversation_id: selectedConversationId,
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
        conversationId: selectedConversationId,
        userId: authUser.id,
        emoji,
        currentlyReacted,
      });
    } catch (err) {
      // Revert on failure
      setComposerError(err instanceof Error ? err.message : 'Failed to update reaction.');
      fetchConversationMessages(selectedConversationId)
        .then(setMessages)
        .catch(() => {});
    }
  };

  const scrollToMessage = (messageId: string) => {
    const el = messageRefs.current.get(messageId);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedMsgId(messageId);
    window.setTimeout(() => setHighlightedMsgId(null), 1600);
  };

  const handleDownloadAttachment = async (storagePath: string, fileName: string, currentUrl?: string) => {
    await runThrottledDownload(`staffchat:${storagePath}`, async () => {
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

  const openSupportCount = useMemo(
    () => conversations.filter((c) => c.kind === 'support' && c.status === 'open').length,
    [conversations],
  );

  const selectedTitle = selectedConversation
    ? getConversationDisplayName(selectedConversation, authUser?.id, staffById)
    : '';

  return (
    <>
      <div className="flex h-[calc(100vh-5rem)] flex-col overflow-hidden">
        {errorBanner && (
          <div className="flex items-center justify-between gap-3 border-b border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="h-4 w-4 flex-shrink-0" />
              <span className="truncate">{errorBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              className="rounded p-1 hover:bg-red-100 dark:hover:bg-red-900/40"
              aria-label="Dismiss error"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        <div className="flex flex-1 min-h-0 overflow-hidden bg-white dark:bg-gray-900">
          {/* Left sidebar */}
          <aside
            className={`${
              mobileShowChat ? 'hidden md:flex' : 'flex'
            } w-full md:w-80 lg:w-96 flex-col border-r border-gray-200 dark:border-gray-700/80 bg-slate-50/70 dark:bg-gray-900/95 min-h-0`}
          >
            {/* Header */}
            <div className="border-b border-gray-200 dark:border-gray-700/80 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm">
                    <Shield className="h-4 w-4" />
                  </div>
                  <div>
                    <h1 className="text-base font-bold text-gray-900 dark:text-white leading-tight">
                      Staff Chat
                    </h1>
                    <p className="text-[11px] text-gray-500 dark:text-gray-400">
                      Team chat &amp; user complaints
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={loadWorkspaceData}
                  className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-200/70 dark:text-gray-300 dark:hover:bg-gray-800 transition-colors"
                >
                  Refresh
                </button>
              </div>

              {/* Search */}
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search conversations, staff, reports..."
                  className="w-full rounded-xl border border-gray-200 bg-white py-2 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                />
              </div>

              {/* Tabs */}
              <div className="grid grid-cols-3 gap-1 rounded-xl bg-gray-200/70 p-1 dark:bg-gray-800">
                <button
                  type="button"
                  onClick={() => setActiveTab('support')}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition-colors ${
                    activeTab === 'support'
                      ? 'bg-white text-blue-600 shadow-sm dark:bg-gray-900 dark:text-blue-400'
                      : 'text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white'
                  }`}
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  <span>Support</span>
                  {openSupportCount > 0 && (
                    <span className="rounded-full bg-blue-600 px-1.5 py-0.2 text-[10px] text-white">
                      {openSupportCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('staff')}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition-colors ${
                    activeTab === 'staff'
                      ? 'bg-white text-blue-600 shadow-sm dark:bg-gray-900 dark:text-blue-400'
                      : 'text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white'
                  }`}
                >
                  <Users className="h-3.5 w-3.5" />
                  <span>Staff</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('reports')}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition-colors ${
                    activeTab === 'reports'
                      ? 'bg-white text-blue-600 shadow-sm dark:bg-gray-900 dark:text-blue-400'
                      : 'text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white'
                  }`}
                >
                  <Inbox className="h-3.5 w-3.5" />
                  <span>Reports</span>
                </button>
              </div>

              {/* Status filters for Support tab */}
              {activeTab === 'support' && (
                <div className="flex flex-wrap gap-1.5">
                  {(['all', 'open', 'pending', 'resolved'] as const).map((status) => (
                    <button
                      key={status}
                      type="button"
                      onClick={() => setStatusFilter(status)}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-medium capitalize transition-colors ${
                        statusFilter === status
                          ? 'bg-blue-600 text-white'
                          : 'bg-white text-gray-600 border border-gray-200 hover:bg-gray-100 dark:bg-gray-800 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-700'
                      }`}
                    >
                      {status}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Sidebar list */}
            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {isLoadingInitial ? (
                <div className="flex items-center justify-center py-12 text-sm text-gray-500">
                  <Loader2 className="h-5 w-5 animate-spin mr-2 text-blue-500" />
                  Loading...
                </div>
              ) : activeTab === 'support' ? (
                supportConversations.length === 0 ? (
                  <div className="px-4 py-10 text-center text-sm text-gray-500 dark:text-gray-400">
                    <Inbox className="mx-auto mb-2 h-8 w-8 text-gray-300 dark:text-gray-600" />
                    <p className="font-medium">No support threads yet</p>
                    <p className="mt-1 text-xs">
                      Open the <button type="button" onClick={() => setActiveTab('reports')} className="text-blue-600 dark:text-blue-400 underline">Reports</button> tab to start a shared thread from user feedback.
                    </p>
                  </div>
                ) : (
                  supportConversations.map((conv) => {
                    const active = conv.id === selectedConversationId;
                    const unread = isConversationUnread(conv, authUser?.id);
                    const statusMeta = STATUS_META[conv.status];
                    return (
                      <button
                        key={conv.id}
                        type="button"
                        onClick={() => selectConversation(conv.id)}
                        className={`w-full rounded-xl p-3 text-left transition-colors ${
                          active
                            ? 'bg-blue-50 border border-blue-200 dark:bg-blue-900/30 dark:border-blue-800'
                            : 'border border-transparent hover:bg-white dark:hover:bg-gray-800/80'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-indigo-100 text-indigo-700 text-xs font-bold dark:bg-indigo-900/50 dark:text-indigo-300">
                              {getInitials(conv.customer_label || 'User')}
                            </span>
                            <div className="min-w-0">
                              <p className="truncate text-sm font-semibold text-gray-900 dark:text-white">
                                {conv.customer_label || conv.title || 'User Support'}
                              </p>
                              <p className="truncate text-[11px] text-gray-500 dark:text-gray-400">
                                {conv.title || 'Feedback thread'}
                              </p>
                            </div>
                          </div>
                          <div className="flex flex-col items-end gap-1 flex-shrink-0">
                            <span className="text-[10px] text-gray-400">
                              {formatRelativeTime(conv.last_message_at)}
                            </span>
                            <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${statusMeta.className}`}>
                              {statusMeta.label}
                            </span>
                          </div>
                        </div>
                        <div className="mt-1.5 flex items-center justify-between gap-2">
                          <p className="truncate text-xs text-gray-500 dark:text-gray-400">
                            {conv.last_message_preview || 'No messages yet'}
                          </p>
                          {unread && !active && (
                            <span className="h-2 w-2 flex-shrink-0 rounded-full bg-blue-600" />
                          )}
                        </div>
                      </button>
                    );
                  })
                )
              ) : activeTab === 'staff' ? (
                <div className="space-y-4 p-1">
                  {/* Shared Channels */}
                  <div>
                    <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-gray-400">
                      Channels
                    </p>
                    <div className="space-y-1">
                      {staffChannels.map((conv) => {
                        const active = conv.id === selectedConversationId;
                        return (
                          <button
                            key={conv.id}
                            type="button"
                            onClick={() => selectConversation(conv.id)}
                            className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left transition-colors ${
                              active
                                ? 'bg-blue-50 border border-blue-200 dark:bg-blue-900/30 dark:border-blue-800'
                                : 'border border-transparent hover:bg-white dark:hover:bg-gray-800/80'
                            }`}
                          >
                            <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300">
                              <Hash className="h-4 w-4" />
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-semibold text-gray-900 dark:text-white">
                                {conv.title || 'General Staff'}
                              </p>
                              <p className="truncate text-xs text-gray-500 dark:text-gray-400">
                                {conv.last_message_preview || 'Shared team channel'}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Existing DMs */}
                  {staffDms.length > 0 && (
                    <div>
                      <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-gray-400">
                        Direct Messages
                      </p>
                      <div className="space-y-1">
                        {staffDms.map((conv) => {
                          const active = conv.id === selectedConversationId;
                          const name = getConversationDisplayName(conv, authUser?.id, staffById);
                          return (
                            <button
                              key={conv.id}
                              type="button"
                              onClick={() => selectConversation(conv.id)}
                              className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left transition-colors ${
                                active
                                  ? 'bg-blue-50 border border-blue-200 dark:bg-blue-900/30 dark:border-blue-800'
                                  : 'border border-transparent hover:bg-white dark:hover:bg-gray-800/80'
                              }`}
                            >
                              <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-teal-100 text-teal-700 text-xs font-bold dark:bg-teal-900/50 dark:text-teal-300">
                                {getInitials(name)}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-2">
                                  <p className="truncate text-sm font-semibold text-gray-900 dark:text-white">
                                    {name}
                                  </p>
                                  <span className="text-[10px] text-gray-400">
                                    {formatRelativeTime(conv.last_message_at)}
                                  </span>
                                </div>
                                <p className="truncate text-xs text-gray-500 dark:text-gray-400">
                                  {conv.last_message_preview || 'Start a conversation'}
                                </p>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Staff Directory */}
                  <div>
                    <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-gray-400">
                      Staff Directory
                    </p>
                    {otherStaffMembers.length === 0 ? (
                      <p className="px-3 py-2 text-xs text-gray-500 dark:text-gray-400">
                        No other staff accounts found.
                      </p>
                    ) : (
                      <div className="space-y-1">
                        {otherStaffMembers.map((member) => (
                          <button
                            key={member.user_id}
                            type="button"
                            disabled={openingStaffId === member.user_id}
                            onClick={() => handleOpenStaffDm(member.user_id)}
                            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left hover:bg-white dark:hover:bg-gray-800/80 transition-colors disabled:opacity-60"
                          >
                            {member.avatar_url ? (
                              <img
                                src={member.avatar_url}
                                alt={member.name}
                                className="h-8 w-8 rounded-full object-cover flex-shrink-0"
                              />
                            ) : (
                              <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-gray-200 text-gray-700 text-xs font-bold dark:bg-gray-700 dark:text-gray-200">
                                {getInitials(member.name)}
                              </span>
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-medium text-gray-900 dark:text-white">
                                {member.name}
                              </p>
                              <p className="truncate text-[11px] text-gray-500 dark:text-gray-400 capitalize">
                                {member.role}
                                {member.username ? ` · @${member.username}` : ''}
                              </p>
                            </div>
                            {openingStaffId === member.user_id ? (
                              <Loader2 className="h-4 w-4 animate-spin text-blue-500" />
                            ) : (
                              <MessageSquare className="h-4 w-4 text-gray-400" />
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                // Reports queue
                filteredReports.length === 0 ? (
                  <div className="px-4 py-10 text-center text-sm text-gray-500 dark:text-gray-400">
                    <Inbox className="mx-auto mb-2 h-8 w-8 text-gray-300 dark:text-gray-600" />
                    <p>No user reports found.</p>
                  </div>
                ) : (
                  filteredReports.map((report) => {
                    const existingThread = threadByReportId.get(report.id);
                    const isOpening = openingReportId === report.id;
                    return (
                      <button
                        key={report.id}
                        type="button"
                        disabled={isOpening}
                        onClick={() => handleOpenReportThread(report.id)}
                        className="w-full rounded-xl border border-gray-200/70 bg-white p-3 text-left hover:border-blue-300 hover:bg-blue-50/40 dark:border-gray-700/70 dark:bg-gray-800/60 dark:hover:border-blue-700 transition-colors"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                            {report.url === 'rating'
                              ? 'Rating / Feedback'
                              : report.url === 'report'
                              ? 'Report'
                              : report.url}
                          </span>
                          <span className="text-[10px] text-gray-400 flex-shrink-0">
                            {formatRelativeTime(report.created_at)}
                          </span>
                        </div>
                        <p className="mt-1.5 line-clamp-2 text-xs text-gray-700 dark:text-gray-300">
                          {report.description || 'No description provided.'}
                        </p>
                        <div className="mt-2 flex items-center justify-between text-[11px]">
                          <span className="text-gray-500 dark:text-gray-400 font-medium truncate max-w-[160px]">
                            {report.user_name && report.user_name !== 'Student'
                              ? report.user_name
                              : existingThread?.customer_label && existingThread.customer_label !== 'Student'
                              ? existingThread.customer_label
                              : report.user_username
                              ? `@${report.user_username}`
                              : report.user_name
                              ? report.user_name
                              : report.user_id && report.user_id !== 'Guest'
                              ? 'Student'
                              : 'Guest'}
                          </span>
                          <span className="inline-flex items-center gap-1 font-medium text-blue-600 dark:text-blue-400">
                            {isOpening ? (
                              <>
                                <Loader2 className="h-3 w-3 animate-spin" />
                                Opening...
                              </>
                            ) : existingThread ? (
                              <>
                                <CheckCircle2 className="h-3 w-3" />
                                Open thread
                              </>
                            ) : (
                              <>Start thread →</>
                            )}
                          </span>
                        </div>
                      </button>
                    );
                  })
                )
              )}
            </div>
          </aside>

          {/* Main chat pane */}
          <section
            className={`${
              mobileShowChat
                ? 'fixed inset-0 z-40 flex h-[100dvh] bg-white dark:bg-gray-900 md:static md:z-auto md:h-auto'
                : 'hidden md:flex relative'
            } flex-1 flex-col min-w-0 min-h-0`}
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('Files')) {
                e.preventDefault();
                setIsDragging(true);
              }
            }}
            onDragLeave={(e) => {
              if (e.currentTarget === e.target) setIsDragging(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files?.length) {
                stageFiles(e.dataTransfer.files);
              }
            }}
          >
            {isDragging && (
              <div className="pointer-events-none absolute inset-3 z-20 flex items-center justify-center rounded-2xl border-2 border-dashed border-blue-500 bg-blue-50/90 dark:bg-blue-950/80">
                <div className="text-center">
                  <ImageIcon className="mx-auto h-10 w-10 text-blue-600 dark:text-blue-400" />
                  <p className="mt-2 text-sm font-semibold text-blue-700 dark:text-blue-300">
                    Drop images or files to attach
                  </p>
                  <p className="text-xs text-blue-600/80 dark:text-blue-300/80">
                    Images max 5 MB · Files max 10 MB · Up to 4 attachments
                  </p>
                </div>
              </div>
            )}

            {!selectedConversation ? (
              <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
                <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-100 text-blue-600 dark:bg-blue-900/40 dark:text-blue-400">
                  <MessageSquare className="h-7 w-7" />
                </div>
                <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
                  Select a conversation
                </h2>
                <p className="mt-1 max-w-sm text-sm text-gray-500 dark:text-gray-400">
                  Chat privately with other staff members, join #General Staff, or open any user complaint to collaborate and reply.
                </p>
              </div>
            ) : (
              <>
                {/* Conversation header */}
                <div className="sticky top-0 z-10 flex flex-shrink-0 items-center justify-between gap-3 border-b border-gray-200 dark:border-gray-700/80 bg-white dark:bg-gray-900 px-4 py-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={() => setMobileShowChat(false)}
                      className="rounded-lg p-1.5 text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800 md:hidden"
                      aria-label="Back to conversations"
                    >
                      <ArrowLeft className="h-5 w-5" />
                    </button>
                    <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300">
                      {selectedConversation.kind === 'staff_channel' ? (
                        <Hash className="h-4 w-4" />
                      ) : selectedConversation.kind === 'staff_dm' ? (
                        <UserIcon className="h-4 w-4" />
                      ) : (
                        <MessageSquare className="h-4 w-4" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <h2 className="truncate text-sm font-bold text-gray-900 dark:text-white">
                        {selectedTitle}
                      </h2>
                      <p className="truncate text-[11px] text-gray-500 dark:text-gray-400">
                        {selectedConversation.kind === 'support'
                          ? 'Shared with all staff & admins'
                          : selectedConversation.kind === 'staff_channel'
                          ? 'Internal staff channel'
                          : 'Private staff direct message'}
                      </p>
                    </div>
                  </div>

                  {selectedConversation.kind === 'support' && (
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <Clock className="hidden sm:block h-3.5 w-3.5 text-gray-400" />
                      <select
                        value={selectedConversation.status}
                        disabled={isUpdatingStatus}
                        onChange={(e) => handleStatusChange(e.target.value as TicketStatus)}
                        className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-700 focus:border-blue-500 focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200"
                        aria-label="Ticket status"
                      >
                        <option value="open">Open</option>
                        <option value="pending">Pending</option>
                        <option value="resolved">Resolved</option>
                      </select>
                      <button
                        type="button"
                        disabled={isDeletingConversation}
                        onClick={handleDeleteConversation}
                        className="rounded-lg p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-900/30 dark:hover:text-red-400 disabled:opacity-50 transition-colors"
                        title="Delete support chat"
                        aria-label="Delete support chat"
                      >
                        {isDeletingConversation ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Trash2 className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  )}
                </div>

                {/* Messages list */}
                <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain px-4 py-4 space-y-1 bg-slate-50/40 dark:bg-gray-950/30">
                  {isLoadingMessages ? (
                    <div className="flex items-center justify-center py-12 text-sm text-gray-500">
                      <Loader2 className="mr-2 h-5 w-5 animate-spin text-blue-500" />
                      Loading messages...
                    </div>
                  ) : messages.length === 0 ? (
                    <div className="py-12 text-center text-sm text-gray-500 dark:text-gray-400">
                      No messages yet. Say hello!
                    </div>
                  ) : (
                    messages.map((msg, idx) => {
                      const isMine = msg.sender_id === authUser?.id && msg.sender_type === 'staff';
                      const isUserReport = msg.sender_type === 'user';
                      const isDeleted = Boolean(msg.deleted_at);
                      const replyTarget = msg.reply_to_id ? messageById.get(msg.reply_to_id) : undefined;
                      const prevMsg = idx > 0 ? messages[idx - 1] : null;
                      const showDateDivider =
                        !prevMsg ||
                        new Date(prevMsg.created_at).toDateString() !==
                          new Date(msg.created_at).toDateString();
                      const isGroupedWithPrev =
                        !showDateDivider &&
                        prevMsg !== null &&
                        prevMsg.sender_type === msg.sender_type &&
                        prevMsg.sender_id === msg.sender_id &&
                        (prevMsg.sender_name || '') === (msg.sender_name || '');

                      return (
                        <div key={msg.id} className={isGroupedWithPrev ? 'mt-0.5' : 'mt-4 first:mt-0'}>
                          {showDateDivider && (
                            <div className="my-3 flex items-center justify-center">
                              <span className="rounded-full bg-gray-200/80 px-3 py-0.5 text-[11px] font-medium text-gray-600 dark:bg-gray-800 dark:text-gray-300">
                                {getDateLabel(msg.created_at)}
                              </span>
                            </div>
                          )}

                          <div
                            ref={(el) => {
                              if (el) messageRefs.current.set(msg.id, el);
                              else messageRefs.current.delete(msg.id);
                            }}
                            className={`group flex gap-2.5 ${isMine ? 'flex-row-reverse' : 'flex-row'} ${
                              highlightedMsgId === msg.id
                                ? 'rounded-xl bg-amber-100/70 p-1.5 -m-1.5 dark:bg-amber-900/20 transition-colors'
                                : ''
                            }`}
                          >
                            {/* Avatar (only shown for the first message in a consecutive group) */}
                            {isGroupedWithPrev ? (
                              <div className="w-8 flex-shrink-0" aria-hidden="true" />
                            ) : (
                              <div
                                className={`mt-1 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                                  isUserReport
                                    ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-300'
                                    : isMine
                                    ? 'bg-blue-600 text-white'
                                    : 'bg-teal-100 text-teal-700 dark:bg-teal-900/50 dark:text-teal-300'
                                }`}
                              >
                                {getInitials(msg.sender_name || (isUserReport ? 'User' : 'Staff'))}
                              </div>
                            )}

                            <div className={`max-w-[80%] md:max-w-[55%] min-w-0 flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
                              {/* Meta row (hidden for consecutive messages from same sender) */}
                              {!isGroupedWithPrev && (
                                <div className={`mb-1 flex items-center gap-2 text-[11px] text-gray-500 dark:text-gray-400 ${isMine ? 'flex-row-reverse' : ''}`}>
                                  <span className="font-semibold text-gray-700 dark:text-gray-200">
                                    {msg.sender_name || (isUserReport ? 'User' : 'Staff')}
                                  </span>
                                  {isUserReport && (
                                    <span className="rounded bg-indigo-100 px-1.5 py-0.2 text-[10px] font-medium text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-300">
                                      User report
                                    </span>
                                  )}
                                  <span>{formatMessageTimestamp(msg.created_at)}</span>
                                </div>
                              )}

                              {/* Bubble + actions */}
                              {(() => {
                                const imageAtts = (!isDeleted && msg.attachments
                                  ? msg.attachments.filter((att) => att.is_image && att.signedUrl)
                                  : []);
                                const fileAtts = (!isDeleted && msg.attachments
                                  ? msg.attachments.filter((att) => !(att.is_image && att.signedUrl))
                                  : []);
                                const isImageOnly =
                                  !isDeleted && !msg.body && !replyTarget && imageAtts.length > 0 && fileAtts.length === 0;

                                return (
                              <div className={`flex max-w-full min-w-0 items-start gap-1.5 ${isMine ? 'flex-row-reverse' : ''}`}>
                                <div
                                  className={
                                    isImageOnly
                                      ? 'min-w-0 max-w-full p-0'
                                      : `min-w-0 max-w-full overflow-hidden rounded-2xl px-3.5 py-2.5 text-sm shadow-sm ${
                                          isDeleted
                                            ? 'italic text-gray-400 bg-gray-100 dark:bg-gray-800 dark:text-gray-500'
                                            : isMine
                                            ? 'bg-blue-600 text-white'
                                            : isUserReport
                                            ? 'border border-indigo-200 bg-indigo-50/80 text-gray-900 dark:border-indigo-800/70 dark:bg-indigo-950/40 dark:text-gray-100'
                                            : 'border border-gray-200 bg-white text-gray-900 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100'
                                        }`
                                  }
                                >
                                  {/* Quoted reply */}
                                  {replyTarget && !isDeleted && (
                                    <button
                                      type="button"
                                      onClick={() => scrollToMessage(replyTarget.id)}
                                      className={`mb-2 block w-full min-w-0 max-w-full overflow-hidden rounded-lg border-l-2 px-2.5 py-1.5 text-left text-xs ${
                                        isMine
                                          ? 'border-white/70 bg-blue-700/60 text-blue-50 hover:bg-blue-700/80'
                                          : 'border-blue-500 bg-slate-100 text-gray-600 hover:bg-slate-200 dark:bg-gray-900/60 dark:text-gray-300 dark:hover:bg-gray-900'
                                      }`}
                                    >
                                      <p className="truncate font-semibold">
                                        {replyTarget.sender_name || 'Message'}
                                      </p>
                                      <p className="truncate">
                                        {replyTarget.deleted_at
                                          ? 'Message deleted'
                                          : replyTarget.body || 'Attachment'}
                                      </p>
                                    </button>
                                  )}

                                  {/* Message body */}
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

                                  {/* Image Attachments */}
                                  {imageAtts.length > 0 && (
                                    <div
                                      className={`${msg.body ? 'mt-2' : ''} ${
                                        imageAtts.length > 1
                                          ? 'grid grid-cols-2 gap-1.5'
                                          : 'flex'
                                      }`}
                                    >
                                      {imageAtts.map((att) => (
                                        <button
                                          key={att.id}
                                          type="button"
                                          onClick={() =>
                                            setLightboxImage({
                                              url: att.signedUrl!,
                                              name: att.file_name,
                                            })
                                          }
                                          className="group/img relative block overflow-hidden rounded-2xl ring-1 ring-black/10 dark:ring-white/15 bg-black/5 dark:bg-white/5 shadow-sm transition-transform hover:scale-[1.01]"
                                        >
                                          <img
                                            src={att.signedUrl}
                                            alt={att.file_name}
                                            loading="lazy"
                                            decoding="async"
                                            className={
                                              imageAtts.length > 1
                                                ? 'h-36 w-full object-cover'
                                                : 'max-h-72 max-w-full w-auto object-cover'
                                            }
                                          />
                                        </button>
                                      ))}
                                    </div>
                                  )}

                                  {/* File Attachments */}
                                  {fileAtts.length > 0 && (
                                    <div className={`${msg.body || imageAtts.length > 0 ? 'mt-2.5' : ''} space-y-2`}>
                                      {fileAtts.map((att) => (
                                        <button
                                          key={att.id}
                                          type="button"
                                          onClick={() =>
                                            handleDownloadAttachment(
                                              att.storage_path,
                                              att.file_name,
                                              att.signedUrl,
                                            )
                                          }
                                          className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs transition-colors ${
                                            isMine
                                              ? 'bg-blue-700/60 hover:bg-blue-700 text-white'
                                              : 'bg-slate-100 hover:bg-slate-200 text-gray-800 dark:bg-gray-900/60 dark:hover:bg-gray-900 dark:text-gray-200'
                                          }`}
                                        >
                                          <FileText className="h-4 w-4 flex-shrink-0" />
                                          <div className="min-w-0 flex-1">
                                            <p className="truncate font-medium">{att.file_name}</p>
                                            <p className={isMine ? 'text-blue-200' : 'text-gray-400'}>
                                              {formatFileSize(att.size_bytes)}
                                            </p>
                                          </div>
                                          <Download className="h-4 w-4 flex-shrink-0 opacity-80" />
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </div>

                                  {/* Hover actions */}
                                {!isDeleted && (
                                  <div className="relative flex flex-shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setReactionPickerMsgId((prev) =>
                                          prev === msg.id ? null : msg.id,
                                        )
                                      }
                                      className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-200/80 hover:text-gray-700 dark:hover:bg-gray-800 dark:hover:text-gray-200"
                                      title="Add reaction"
                                      aria-label="Add reaction"
                                    >
                                      <SmilePlus className="h-3.5 w-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setReplyTo(msg);
                                        textareaRef.current?.focus();
                                      }}
                                      className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-200/80 hover:text-gray-700 dark:hover:bg-gray-800 dark:hover:text-gray-200"
                                      title="Reply"
                                      aria-label="Reply to message"
                                    >
                                      <Reply className="h-3.5 w-3.5" />
                                    </button>
                                    {isMine && (
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteMessage(msg.id)}
                                        className="rounded-lg p-1.5 text-gray-400 hover:bg-red-100 hover:text-red-600 dark:hover:bg-red-900/30 dark:hover:text-red-400"
                                        title="Delete message"
                                        aria-label="Delete message"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    )}

                                    {reactionPickerMsgId === msg.id && (
                                      <div
                                        className={`absolute bottom-full z-30 mb-1.5 flex items-center gap-0.5 rounded-full border border-gray-200 bg-white px-1.5 py-1 shadow-lg dark:border-gray-700 dark:bg-gray-800 ${
                                          isMine ? 'right-0' : 'left-0'
                                        }`}
                                      >
                                        {QUICK_REACTION_EMOJIS.map((emoji) => (
                                          <button
                                            key={emoji}
                                            type="button"
                                            onClick={() => void handleToggleReaction(msg, emoji)}
                                            className="flex h-7 w-7 items-center justify-center rounded-full text-sm hover:bg-gray-100 hover:scale-110 dark:hover:bg-gray-700 transition-transform"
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

                              {/* Reaction pills */}
                              {!isDeleted && (() => {
                                const groupedReactions = groupReactions(msg.reactions, authUser?.id);
                                if (groupedReactions.length === 0) return null;
                                return (
                                  <div className={`mt-1 flex flex-wrap gap-1 ${isMine ? 'justify-end' : 'justify-start'}`}>
                                    {groupedReactions.map((r) => (
                                      <button
                                        key={r.emoji}
                                        type="button"
                                        onClick={() => void handleToggleReaction(msg, r.emoji)}
                                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                                          r.reactedByMe
                                            ? 'border-blue-400 bg-blue-50 text-blue-700 dark:border-blue-600 dark:bg-blue-900/40 dark:text-blue-200'
                                            : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700'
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
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {/* Composer */}
                <div className="flex-shrink-0 border-t border-gray-200 dark:border-gray-700/80 bg-white dark:bg-gray-900 p-3 space-y-2">
                  {/* Reply bar */}
                  {replyTo && (
                    <div className="flex min-w-0 items-center justify-between gap-2 rounded-xl border-l-4 border-blue-500 bg-blue-50/70 px-3 py-2 text-xs dark:bg-blue-950/40">
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold text-blue-700 dark:text-blue-300">
                          Replying to {replyTo.sender_name || 'Message'}
                        </p>
                        <p className="truncate text-gray-600 dark:text-gray-300">
                          {replyTo.body || 'Attachment'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setReplyTo(null)}
                        className="rounded p-1 text-gray-400 hover:bg-blue-100 hover:text-gray-700 dark:hover:bg-blue-900/50"
                        aria-label="Cancel reply"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}

                  {/* Staged files */}
                  {stagedFiles.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {stagedFiles.map((item) => (
                        <div
                          key={item.id}
                          className="relative flex items-center gap-2 rounded-xl border border-gray-200 bg-slate-50 p-1.5 pr-7 text-xs dark:border-gray-700 dark:bg-gray-800"
                        >
                          {item.isImage && item.previewUrl ? (
                            <img
                              src={item.previewUrl}
                              alt={item.file.name}
                              className="h-9 w-9 rounded-lg object-cover"
                            />
                          ) : (
                            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-100 text-blue-600 dark:bg-blue-900/40 dark:text-blue-300">
                              <FileText className="h-4 w-4" />
                            </span>
                          )}
                          <div className="max-w-[140px]">
                            <p className="truncate font-medium text-gray-800 dark:text-gray-200">
                              {item.file.name}
                            </p>
                            <p className="text-[10px] text-gray-400">
                              {formatFileSize(item.file.size)}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeStagedFile(item.id)}
                            className="absolute right-1.5 top-1.5 rounded-full bg-gray-200 p-0.5 text-gray-600 hover:bg-red-100 hover:text-red-600 dark:bg-gray-700 dark:text-gray-300"
                            aria-label={`Remove ${item.file.name}`}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {composerError && (
                    <p className="text-xs text-red-600 dark:text-red-400">{composerError}</p>
                  )}

                  {/* Input row */}
                  <div className="relative flex items-end gap-2">
                    {mentionQuery !== null && mentionCandidates.length > 0 && (
                      <div className="absolute bottom-full left-12 right-0 z-30 mb-2 max-h-52 overflow-y-auto rounded-xl border border-gray-200 bg-white p-1.5 shadow-xl dark:border-gray-700 dark:bg-gray-900">
                        <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                          Mention user
                        </p>
                        {mentionCandidates.map((candidate, cIdx) => (
                          <button
                            key={candidate.id}
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              insertMention(candidate.username);
                            }}
                            className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                              cIdx === mentionActiveIdx
                                ? 'bg-blue-50 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300'
                                : 'text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-gray-800'
                            }`}
                          >
                            <div className="min-w-0 truncate">
                              <span className="font-semibold">{candidate.name}</span>
                              {candidate.username && (
                                <span className="ml-1.5 text-gray-400">@{candidate.username}</span>
                              )}
                            </div>
                            <span className="rounded-full bg-gray-100 px-1.5 py-0.5 text-[10px] capitalize text-gray-500 dark:bg-gray-800 dark:text-gray-400">
                              {candidate.badge}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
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
                      className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl border border-gray-200 text-gray-500 hover:bg-gray-100 hover:text-blue-600 dark:border-gray-700 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-blue-400 transition-colors"
                      title="Attach images or files"
                      aria-label="Attach images or files"
                    >
                      <Paperclip className="h-4 w-4" />
                    </button>

                    <textarea
                      ref={textareaRef}
                      rows={1}
                      value={draft}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDraft(val);
                        updateMentionState(val, e.target.selectionStart);
                      }}
                      onClick={(e) => {
                        updateMentionState(draft, e.currentTarget.selectionStart);
                      }}
                      onPaste={(e) => {
                        const files = extractClipboardFiles(e.clipboardData);
                        if (files.length > 0) {
                          e.preventDefault();
                          stageFiles(files);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (mentionQuery !== null && mentionCandidates.length > 0) {
                          if (e.key === 'ArrowDown') {
                            e.preventDefault();
                            setMentionActiveIdx((prev) => (prev + 1) % mentionCandidates.length);
                            return;
                          }
                          if (e.key === 'ArrowUp') {
                            e.preventDefault();
                            setMentionActiveIdx((prev) =>
                              (prev - 1 + mentionCandidates.length) % mentionCandidates.length,
                            );
                            return;
                          }
                          if (e.key === 'Enter' || e.key === 'Tab') {
                            e.preventDefault();
                            insertMention(mentionCandidates[mentionActiveIdx].username);
                            return;
                          }
                          if (e.key === 'Escape') {
                            e.preventDefault();
                            setMentionQuery(null);
                            return;
                          }
                        }
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          handleSend();
                        }
                      }}
                      placeholder="Write a message... (type @ to tag someone)"
                      className="max-h-36 min-h-[2.5rem] flex-1 resize-none rounded-xl border border-gray-200 bg-slate-50 px-3.5 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-gray-700 dark:bg-gray-800 dark:text-white dark:focus:bg-gray-900"
                    />

                    <button
                      type="button"
                      disabled={isSending || (!draft.trim() && stagedFiles.length === 0)}
                      onClick={handleSend}
                      className="flex h-10 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                      aria-label="Send message"
                    >
                      {isSending ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Send className="h-4 w-4" />
                      )}
                      <span className="hidden sm:inline">Send</span>
                    </button>
                  </div>

                  <p className="text-[11px] text-gray-400 dark:text-gray-500">
                    Images up to 5 MB · Files up to 10 MB · Max {MAX_ATTACHMENTS_PER_MESSAGE} attachments per message · Stored securely on Supabase
                  </p>
                </div>
              </>
            )}
          </section>
        </div>
      </div>

      {/* Image lightbox */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="relative max-h-[90vh] max-w-4xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between gap-4 text-white">
              <span className="truncate text-sm font-medium">{lightboxImage.name}</span>
              <div className="flex items-center gap-2">
                <a
                  href={lightboxImage.url}
                  download={lightboxImage.name}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-lg bg-white/10 p-2 hover:bg-white/20"
                  aria-label="Download image"
                >
                  <Download className="h-4 w-4" />
                </a>
                <button
                  type="button"
                  onClick={() => setLightboxImage(null)}
                  className="rounded-lg bg-white/10 p-2 hover:bg-white/20"
                  aria-label="Close preview"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <img
              src={lightboxImage.url}
              alt={lightboxImage.name}
              className="max-h-[82vh] w-auto rounded-xl object-contain"
            />
          </div>
        </div>
      )}
    </>
  );
}
