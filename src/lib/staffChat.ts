import { supabase } from './supabaseClient';

export const STAFF_CHAT_BUCKET = 'staff-chat-attachments';

// Enforced client-side limits (DB + Storage bucket also enforce 10 MB hard limit)
export const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_ATTACHMENTS_PER_MESSAGE = 4;

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
]);

export const ALLOWED_FILE_MIME_TYPES = new Set([
  ...ALLOWED_IMAGE_MIME_TYPES,
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/zip',
  'application/x-zip-compressed',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

export const FILE_INPUT_ACCEPT = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'application/pdf',
  '.txt',
  '.csv',
  '.zip',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
].join(',');

export type ConversationKind = 'staff_channel' | 'staff_dm' | 'support';
export type TicketStatus = 'open' | 'pending' | 'resolved';

export interface StaffMember {
  user_id: string;
  role: string;
  name: string;
  username: string | null;
  avatar_url: string | null;
}

export interface StaffConversationMember {
  conversation_id: string;
  user_id: string;
  last_read_at: string | null;
  joined_at: string;
}

export interface StaffConversation {
  id: string;
  kind: ConversationKind;
  title: string | null;
  dm_key: string | null;
  customer_user_id: string | null;
  customer_label: string | null;
  report_id: number | null;
  status: TicketStatus;
  created_by: string | null;
  last_message_at: string;
  last_message_preview: string | null;
  created_at: string;
  updated_at: string;
  members?: StaffConversationMember[];
}

export interface StaffAttachment {
  id: string;
  message_id: string;
  conversation_id: string;
  storage_path: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  is_image: boolean;
  created_at: string;
  signedUrl?: string;
}

export const QUICK_REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🎉'] as const;

export interface StaffReaction {
  id: string;
  message_id: string;
  conversation_id: string;
  user_id: string;
  emoji: string;
  created_at: string;
}

export interface GroupedReaction {
  emoji: string;
  count: number;
  reactedByMe: boolean;
}

export interface StaffMessage {
  id: string;
  conversation_id: string;
  sender_id: string | null;
  sender_type: 'staff' | 'user' | 'system';
  sender_name: string | null;
  body: string | null;
  reply_to_id: string | null;
  created_at: string;
  edited_at: string | null;
  deleted_at: string | null;
  attachments: StaffAttachment[];
  reactions?: StaffReaction[];
}

export function groupReactions(
  reactions: StaffReaction[] | undefined,
  currentUserId: string | undefined,
): GroupedReaction[] {
  if (!reactions || reactions.length === 0) return [];
  const map = new Map<string, GroupedReaction>();
  for (const r of reactions) {
    const existing = map.get(r.emoji);
    if (existing) {
      existing.count += 1;
      if (currentUserId && r.user_id === currentUserId) {
        existing.reactedByMe = true;
      }
    } else {
      map.set(r.emoji, {
        emoji: r.emoji,
        count: 1,
        reactedByMe: Boolean(currentUserId && r.user_id === currentUserId),
      });
    }
  }
  return Array.from(map.values());
}

export interface ReportItem {
  id: number;
  user_id: string | null;
  url: string;
  description: string | null;
  created_at: string;
  user_name?: string | null;
  user_username?: string | null;
}

export function isImageFile(file: File | { type?: string; name?: string }): boolean {
  if (file.type && ALLOWED_IMAGE_MIME_TYPES.has(file.type)) return true;
  if (file.type && file.type.startsWith('image/')) return true;
  const name = file.name?.toLowerCase() ?? '';
  return /\.(png|jpe?g|gif|webp)$/.test(name);
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function validateAttachmentFile(file: File): string | null {
  if (file.size <= 0) {
    return `"${file.name}" is empty.`;
  }

  const mime = file.type || '';
  if (mime && !ALLOWED_FILE_MIME_TYPES.has(mime)) {
    return `"${file.name}" has an unsupported file type (${mime}).`;
  }

  const image = isImageFile(file);
  if (image && file.size > MAX_IMAGE_SIZE_BYTES) {
    return `"${file.name}" exceeds the 5 MB image limit (${formatFileSize(file.size)}).`;
  }

  if (file.size > MAX_FILE_SIZE_BYTES) {
    return `"${file.name}" exceeds the 10 MB file limit (${formatFileSize(file.size)}).`;
  }

  return null;
}

function sanitizeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
}

export function getConversationDisplayName(
  conversation: StaffConversation,
  currentUserId: string | undefined,
  staffById: Map<string, StaffMember>,
): string {
  if (conversation.kind === 'staff_dm') {
    const otherMember = conversation.members?.find((m) => m.user_id !== currentUserId);
    if (otherMember) {
      const other = staffById.get(otherMember.user_id);
      if (other) return other.name;
    }
    if (conversation.dm_key && currentUserId) {
      const otherId = conversation.dm_key.split(':').find((id) => id !== currentUserId);
      if (otherId) {
        const other = staffById.get(otherId);
        if (other) return other.name;
      }
    }
    return 'Staff DM';
  }

  if (conversation.kind === 'support') {
    return conversation.customer_label || conversation.title || 'User Support';
  }

  return conversation.title || 'Staff Channel';
}

export function isConversationUnread(
  conversation: StaffConversation,
  currentUserId: string | undefined,
): boolean {
  if (!currentUserId || !conversation.members) return false;
  const mine = conversation.members.find((m) => m.user_id === currentUserId);
  if (!mine || !mine.last_read_at) return true;
  return new Date(conversation.last_message_at).getTime() > new Date(mine.last_read_at).getTime();
}

export async function fetchStaffDirectory(): Promise<StaffMember[]> {
  const { data, error } = await supabase.rpc('get_staff_directory');
  if (error) throw error;
  return (data ?? []) as StaffMember[];
}

export async function fetchStaffConversations(): Promise<StaffConversation[]> {
  const { data, error } = await supabase
    .from('staff_conversations')
    .select(
      `
      id,
      kind,
      title,
      dm_key,
      customer_user_id,
      customer_label,
      report_id,
      status,
      created_by,
      last_message_at,
      last_message_preview,
      created_at,
      updated_at,
      members:staff_conversation_members (
        conversation_id,
        user_id,
        last_read_at,
        joined_at
      )
      `,
    )
    .order('last_message_at', { ascending: false });

  if (error) throw error;
  return (data ?? []) as StaffConversation[];
}

export function parseMentionParts(text: string): Array<{ text: string; isMention: boolean }> {
  const regex = /(@[a-zA-Z0-9_.-]+)/g;
  const parts: Array<{ text: string; isMention: boolean }> = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ text: text.slice(lastIndex, match.index), isMention: false });
    }
    parts.push({ text: match[1], isMention: true });
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < text.length) {
    parts.push({ text: text.slice(lastIndex), isMention: false });
  }

  return parts.length > 0 ? parts : [{ text, isMention: false }];
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function fetchReports(limit = 50): Promise<ReportItem[]> {
  const { data: rpcData, error: rpcError } = await supabase.rpc('get_reports_with_names', {
    p_limit: limit,
  });

  if (!rpcError && Array.isArray(rpcData)) {
    return rpcData as ReportItem[];
  }

  if (rpcError) {
    console.warn('[staffChat] get_reports_with_names RPC failed, falling back to reports table:', rpcError.message);
  }

  // Fallback if the new RPC migration hasn't been applied yet
  const { data, error } = await supabase
    .from('reports')
    .select('id, user_id, url, description, created_at')
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) throw error;
  const rows = (data ?? []) as ReportItem[];

  const userIds = Array.from(
    new Set(
      rows
        .map((r) => r.user_id)
        .filter((id): id is string => Boolean(id && UUID_REGEX.test(id))),
    ),
  );

  if (userIds.length > 0) {
    const { data: profiles } = await supabase
      .from('profiles')
      .select('id, name, username')
      .in('id', userIds);

    if (profiles) {
      const profileById = new Map<string, { name: string | null; username: string | null }>();
      for (const p of profiles as Array<{ id: string; name: string | null; username: string | null }>) {
        profileById.set(p.id, { name: p.name, username: p.username });
      }
      return rows.map((r) => {
        if (!r.user_id || r.user_id === 'Guest') {
          return { ...r, user_name: 'Guest', user_username: null };
        }
        const profile = profileById.get(r.user_id);
        return {
          ...r,
          user_name: profile?.name || profile?.username || null,
          user_username: profile?.username || null,
        };
      });
    }
  }

  return rows;
}

export async function fetchMySupportConversations(userId: string): Promise<StaffConversation[]> {
  const { data, error } = await supabase
    .from('staff_conversations')
    .select(
      `
      id,
      kind,
      title,
      dm_key,
      customer_user_id,
      customer_label,
      report_id,
      status,
      created_by,
      last_message_at,
      last_message_preview,
      created_at,
      updated_at,
      members:staff_conversation_members (
        conversation_id,
        user_id,
        last_read_at,
        joined_at
      )
      `,
    )
    .eq('kind', 'support')
    .eq('customer_user_id', userId)
    .order('last_message_at', { ascending: false });

  if (error) throw error;
  return (data ?? []) as StaffConversation[];
}

export async function createUserReportAndThread(
  description: string,
  subject = 'Report',
): Promise<{ report_id: number; conversation_id: string }> {
  const { data, error } = await supabase.rpc('create_user_report_and_thread', {
    p_description: description.trim(),
    p_subject: subject.trim() || 'Report',
  });
  if (error) throw error;
  return data as { report_id: number; conversation_id: string };
}

export async function getOrCreateStaffDm(otherUserId: string): Promise<string> {
  const { data, error } = await supabase.rpc('get_or_create_staff_dm', {
    other_user_id: otherUserId,
  });
  if (error) throw error;
  return data as string;
}

export async function getOrCreateReportThread(reportId: number): Promise<string> {
  const { data, error } = await supabase.rpc('get_or_create_report_thread', {
    p_report_id: reportId,
  });
  if (error) throw error;
  return data as string;
}

export function extractClipboardFiles(clipboardData: DataTransfer | null | undefined): File[] {
  if (!clipboardData) return [];
  const collected: File[] = [];

  if (clipboardData.items && clipboardData.items.length > 0) {
    for (const item of Array.from(clipboardData.items)) {
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) collected.push(file);
      }
    }
  }

  if (collected.length === 0 && clipboardData.files && clipboardData.files.length > 0) {
    collected.push(...Array.from(clipboardData.files));
  }

  return collected;
}

const IMAGE_COMPRESSION_MAX_DIMENSION = 1600;
const IMAGE_COMPRESSION_QUALITY = 0.82;
const IMAGE_COMPRESSION_MIN_BYTES = 150 * 1024; // 150 KB

export async function compressImageForUpload(file: File): Promise<File> {
  if (
    typeof document === 'undefined' ||
    !isImageFile(file) ||
    file.type === 'image/gif' ||
    file.size < IMAGE_COMPRESSION_MIN_BYTES
  ) {
    return file;
  }

  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to decode image'));
        el.src = objectUrl;
      });

      const { naturalWidth: origW, naturalHeight: origH } = img;
      if (!origW || !origH) return file;

      const scale = Math.min(1, IMAGE_COMPRESSION_MAX_DIMENSION / Math.max(origW, origH));
      const targetW = Math.max(1, Math.round(origW * scale));
      const targetH = Math.max(1, Math.round(origH * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return file;

      ctx.drawImage(img, 0, 0, targetW, targetH);

      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((result) => resolve(result), 'image/webp', IMAGE_COMPRESSION_QUALITY);
      });

      if (!blob || blob.size >= file.size) {
        return file;
      }

      const baseName = file.name.replace(/\.[^.]+$/, '') || 'image';
      const newExt = blob.type === 'image/webp' ? 'webp' : blob.type === 'image/jpeg' ? 'jpg' : 'png';
      return new File([blob], `${baseName}.${newExt}`, {
        type: blob.type || 'image/webp',
        lastModified: Date.now(),
      });
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return file;
  }
}

const SIGNED_URL_CACHE_BUFFER_MS = 5 * 60 * 1000;
const signedUrlCache = new Map<string, { url: string; expiresAt: number }>();

function getCachedSignedUrl(storagePath: string): string | undefined {
  const entry = signedUrlCache.get(storagePath);
  if (!entry) return undefined;
  if (Date.now() + SIGNED_URL_CACHE_BUFFER_MS >= entry.expiresAt) {
    signedUrlCache.delete(storagePath);
    return undefined;
  }
  return entry.url;
}

function setCachedSignedUrl(storagePath: string, url: string, expiresInSeconds: number): void {
  signedUrlCache.set(storagePath, {
    url,
    expiresAt: Date.now() + expiresInSeconds * 1000,
  });
}

export async function createSignedAttachmentUrl(
  storagePath: string,
  expiresInSeconds = 3600,
): Promise<string | undefined> {
  const cached = getCachedSignedUrl(storagePath);
  if (cached) return cached;

  const { data, error } = await supabase.storage
    .from(STAFF_CHAT_BUCKET)
    .createSignedUrl(storagePath, expiresInSeconds);

  if (error) {
    console.error('Failed to sign attachment URL:', error.message);
    return undefined;
  }

  if (data?.signedUrl) {
    setCachedSignedUrl(storagePath, data.signedUrl, expiresInSeconds);
  }

  return data?.signedUrl;
}

export async function fetchConversationMessages(conversationId: string): Promise<StaffMessage[]> {
  const { data, error } = await supabase
    .from('staff_messages')
    .select(
      `
      id,
      conversation_id,
      sender_id,
      sender_type,
      sender_name,
      body,
      reply_to_id,
      created_at,
      edited_at,
      deleted_at,
      attachments:staff_message_attachments (
        id,
        message_id,
        conversation_id,
        storage_path,
        file_name,
        mime_type,
        size_bytes,
        is_image,
        created_at
      )
      `,
    )
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true });

  if (error) throw error;

  const messages = (data ?? []) as StaffMessage[];

  // Fetch reactions separately so chat keeps working even before the reactions migration is applied
  if (messages.length > 0) {
    const { data: reactionRows, error: reactionErr } = await supabase
      .from('staff_message_reactions')
      .select('id, message_id, conversation_id, user_id, emoji, created_at')
      .eq('conversation_id', conversationId);

    if (!reactionErr && Array.isArray(reactionRows)) {
      const byMsg = new Map<string, StaffReaction[]>();
      for (const r of reactionRows as StaffReaction[]) {
        const list = byMsg.get(r.message_id);
        if (list) list.push(r);
        else byMsg.set(r.message_id, [r]);
      }
      for (const msg of messages) {
        msg.reactions = byMsg.get(msg.id) ?? [];
      }
    }
  }

  const allPaths = messages.flatMap((m) => (m.attachments ?? []).map((a) => a.storage_path));
  if (allPaths.length > 0) {
    const urlByPath = new Map<string, string>();
    const missingPaths: string[] = [];

    for (const path of allPaths) {
      const cached = getCachedSignedUrl(path);
      if (cached) {
        urlByPath.set(path, cached);
      } else {
        missingPaths.push(path);
      }
    }

    if (missingPaths.length > 0) {
      const { data: signedList, error: signErr } = await supabase.storage
        .from(STAFF_CHAT_BUCKET)
        .createSignedUrls(missingPaths, 3600);

      if (!signErr && signedList) {
        for (const item of signedList) {
          if (item.path && item.signedUrl) {
            urlByPath.set(item.path, item.signedUrl);
            setCachedSignedUrl(item.path, item.signedUrl, 3600);
          }
        }
      }
    }

    for (const msg of messages) {
      msg.attachments = (msg.attachments ?? []).map((att) => ({
        ...att,
        signedUrl: urlByPath.get(att.storage_path),
      }));
    }
  }

  return messages;
}

export async function sendChatMessage(params: {
  conversationId: string;
  senderId: string;
  senderName: string;
  senderType: 'staff' | 'user';
  body: string;
  replyToId?: string | null;
  files: File[];
}): Promise<StaffMessage> {
  const trimmedBody = params.body.trim();
  if (!trimmedBody && params.files.length === 0) {
    throw new Error('Cannot send an empty message.');
  }

  if (params.files.length > MAX_ATTACHMENTS_PER_MESSAGE) {
    throw new Error(`You can attach up to ${MAX_ATTACHMENTS_PER_MESSAGE} files per message.`);
  }

  for (const file of params.files) {
    const err = validateAttachmentFile(file);
    if (err) throw new Error(err);
  }

  const { data: msgRow, error: msgError } = await supabase
    .from('staff_messages')
    .insert({
      conversation_id: params.conversationId,
      sender_id: params.senderId,
      sender_type: params.senderType,
      sender_name: params.senderName,
      body: trimmedBody || null,
      reply_to_id: params.replyToId || null,
    })
    .select(
      'id, conversation_id, sender_id, sender_type, sender_name, body, reply_to_id, created_at, edited_at, deleted_at',
    )
    .single();

  if (msgError) throw msgError;

  const preparedFiles = await Promise.all(
    params.files.map((file) => compressImageForUpload(file)),
  );

  const uploadedAttachments = await Promise.all(
    preparedFiles.map(async (file) => {
      const uniqueId = crypto.randomUUID
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const safeName = sanitizeFileName(file.name);
      const storagePath = `${params.conversationId}/${msgRow.id}/${uniqueId}-${safeName}`;
      const mimeType = file.type || 'application/octet-stream';
      const isImage = isImageFile(file);

      const { error: uploadError } = await supabase.storage
        .from(STAFF_CHAT_BUCKET)
        .upload(storagePath, file, {
          contentType: mimeType,
          cacheControl: '3600',
          upsert: false,
        });

      if (uploadError) {
        throw new Error(`Failed to upload "${file.name}": ${uploadError.message}`);
      }

      const [attResult, signedUrl] = await Promise.all([
        supabase
          .from('staff_message_attachments')
          .insert({
            message_id: msgRow.id,
            conversation_id: params.conversationId,
            storage_path: storagePath,
            file_name: file.name,
            mime_type: mimeType,
            size_bytes: file.size,
            is_image: isImage,
          })
          .select(
            'id, message_id, conversation_id, storage_path, file_name, mime_type, size_bytes, is_image, created_at',
          )
          .single(),
        createSignedAttachmentUrl(storagePath),
      ]);

      if (attResult.error) {
        throw new Error(`Failed to save attachment "${file.name}": ${attResult.error.message}`);
      }

      return { ...(attResult.data as StaffAttachment), signedUrl };
    }),
  );

  return {
    ...(msgRow as Omit<StaffMessage, 'attachments'>),
    attachments: uploadedAttachments,
  };
}

export async function sendStaffMessage(params: {
  conversationId: string;
  senderId: string;
  senderName: string;
  body: string;
  replyToId?: string | null;
  files: File[];
}): Promise<StaffMessage> {
  return sendChatMessage({ ...params, senderType: 'staff' });
}

export async function sendUserSupportMessage(params: {
  conversationId: string;
  senderId: string;
  senderName: string;
  body: string;
  replyToId?: string | null;
  files: File[];
}): Promise<StaffMessage> {
  return sendChatMessage({ ...params, senderType: 'user' });
}

export async function updateConversationStatus(
  conversationId: string,
  status: TicketStatus,
): Promise<void> {
  const { error } = await supabase
    .from('staff_conversations')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('id', conversationId);

  if (error) throw error;
}

export async function markConversationRead(
  conversationId: string,
  userId: string,
): Promise<void> {
  const { error } = await supabase.from('staff_conversation_members').upsert(
    {
      conversation_id: conversationId,
      user_id: userId,
      last_read_at: new Date().toISOString(),
    },
    { onConflict: 'conversation_id,user_id' },
  );

  if (error) {
    console.error('Failed to mark conversation read:', error.message);
  }
}

export async function deleteStaffMessage(messageId: string): Promise<void> {
  const { error } = await supabase
    .from('staff_messages')
    .update({
      deleted_at: new Date().toISOString(),
      body: null,
    })
    .eq('id', messageId);

  if (error) throw error;
}

export async function deleteSupportConversation(conversationId: string): Promise<void> {
  const { error } = await supabase
    .from('staff_conversations')
    .delete()
    .eq('id', conversationId)
    .eq('kind', 'support');

  if (error) throw error;
}

export async function toggleMessageReaction(params: {
  messageId: string;
  conversationId: string;
  userId: string;
  emoji: string;
  currentlyReacted: boolean;
}): Promise<void> {
  if (params.currentlyReacted) {
    const { error } = await supabase
      .from('staff_message_reactions')
      .delete()
      .eq('message_id', params.messageId)
      .eq('user_id', params.userId)
      .eq('emoji', params.emoji);

    if (error) throw error;
  } else {
    const { error } = await supabase
      .from('staff_message_reactions')
      .insert({
        message_id: params.messageId,
        conversation_id: params.conversationId,
        user_id: params.userId,
        emoji: params.emoji,
      });

    if (error && error.code !== '23505') throw error;
  }
}
