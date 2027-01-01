import React, { useState, useRef, useEffect, useCallback } from 'react';
import Seo from '../components/Seo';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Sparkles,
  Clock,
  FlaskConical,
  Dna,
  Rocket,
  ArrowLeft,
  ArrowRight,
  MessageSquare,
  Plus,
  Menu,
  X,
  ChevronDown,
  Trash2,
  Paperclip,
  ImagePlus,
  FileText,
  Copy,
  Check,
  ArrowUpRight,
  History,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Send,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { fetchProfile } from '../utils/profileSync';
import { supabase } from '../lib/supabaseClient';
import { Button } from '@/components/ui';
import UniversalDocumentViewer from '../components/UniversalDocumentViewer';
import { deriveMarkSchemeUrl } from '../utils/quizLoader';
import NibrasAnimatedMark from '../components/NibrasAnimatedMark';
import NibrasUsageIndicator from '../components/NibrasUsageIndicator';
import { useNibrasUsage } from '../hooks/useNibrasUsage';
import { useUserRole } from '../hooks/useUserRole';
import { ADMIN_JSXGRAPH_PROMPT } from '../utils/topicalExplanation';
import { AskStreamError, getShowableAnswer, isAskStream, readAskStream } from '../utils/askStream';
import TopicalJsxGraphBlock from '../components/topical/TopicalJsxGraphBlock';
import { getSubjectQualificationCode } from '../data/examTimings';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import './AiChat.css';
import NibrasIcon from '../assets/logos/nibras.svg?react';

/* ─── Types ───────────────────────────────────────────── */
interface AskResponse {
  answer: string;
  topics?: {
    book_topics?: string[];
    pp_topics?: string[];
    syllabus_topics?: string[];
    unit?: string;
    unit_label?: string;
  };
  past_paper_sources?: string[];
  seconds?: number;
  timing_ms?: {
    total?: number;
  };
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  response?: AskResponse;
  displayedLen?: number;
  /** True while the answer is still arriving (or being saved). */
  isStreaming?: boolean;
  isError?: boolean;
  originalQuestion?: string;
  attachments?: { name: string; file?: File; isImage?: boolean }[];
}

interface ChatSession {
  id: string;
  title: string;
  subject?: string;
  created_at: string;
}

interface PastPaperDocument {
  name: string;
  questionPath: string;
}

const SUBJECTS = [
  { value: 'IG_Phy', label: 'IGCSE Physics', shortLabel: 'IG Phy', icon: Rocket, theme: 'physics', level: 'IGCSE', subjectName: 'Physics' },
  { value: 'A_Phy', label: 'A Level Physics', shortLabel: 'AL Phy', icon: Rocket, theme: 'physics', level: 'A-Level', subjectName: 'Physics' },
  { value: 'IG_Chem', label: 'IGCSE Chemistry', shortLabel: 'IG Chem', icon: FlaskConical, theme: 'chemistry', level: 'IGCSE', subjectName: 'Chemistry' },
  { value: 'A_Chem', label: 'A Level Chemistry', shortLabel: 'AL Chem', icon: FlaskConical, theme: 'chemistry', level: 'A-Level', subjectName: 'Chemistry' },
  { value: 'IG_Bio', label: 'IGCSE Biology', shortLabel: 'IG Bio', icon: Dna, theme: 'biology', level: 'IGCSE', subjectName: 'Biology' },
  { value: 'A_Bio', label: 'A Level Biology', shortLabel: 'AL Bio', icon: Dna, theme: 'biology', level: 'A-Level', subjectName: 'Biology' },
  { value: 'IAL_Chem', label: 'Edexcel IAL Chemistry', shortLabel: 'IAL Chem', icon: FlaskConical, theme: 'chemistry', level: 'IAL', subjectName: 'Chemistry' },
  { value: 'IAL_Phy', label: 'Edexcel IAL Physics', shortLabel: 'IAL Phy', icon: Rocket, theme: 'physics', level: 'IAL', subjectName: 'Physics' },
  { value: 'IAL_Bio', label: 'Edexcel IAL Biology', shortLabel: 'IAL Bio', icon: Dna, theme: 'biology', level: 'IAL', subjectName: 'Biology' },
] as const;

const IAL_UNITS = {
  IAL_Chem: [
    { value: 'U1', label: 'Unit 1: Structure, Bonding and Introduction to Organic Chemistry' },
    { value: 'U2', label: 'Unit 2: Energetics, Group Chemistry, Halogenoalkanes and Alcohols' },
    { value: 'U3', label: 'Unit 3: Practical Skills in Chemistry I' },
    { value: 'U4', label: 'Unit 4: Rates, Equilibria and Further Organic Chemistry' },
    { value: 'U5', label: 'Unit 5: Transition Metals and Organic Nitrogen Chemistry' },
    { value: 'U6', label: 'Unit 6: Practical Skills in Chemistry II' },
  ],
  IAL_Phy: [
    { value: 'U1', label: 'Unit 1: Mechanics and Materials' },
    { value: 'U2', label: 'Unit 2: Waves and Electricity' },
    { value: 'U3', label: 'Unit 3: Practical Skills in Physics I' },
    { value: 'U4', label: 'Unit 4: Further Mechanics, Fields and Particles' },
    { value: 'U5', label: 'Unit 5: Thermodynamics, Radiation, Oscillations and Cosmology' },
    { value: 'U6', label: 'Unit 6: Practical Skills in Physics II' },
  ],
  IAL_Bio: [
    { value: 'U1', label: 'Unit 1: Molecules, Diet, Transport and Health' },
    { value: 'U2', label: 'Unit 2: Cells, Development, Biodiversity and Conservation' },
    { value: 'U3', label: 'Unit 3: Practical Skills in Biology I' },
    { value: 'U4', label: 'Unit 4: Energy, Environment, Microbiology and Immunity' },
    { value: 'U5', label: 'Unit 5: Respiration, Internal Environment, Coordination and Gene Technology' },
    { value: 'U6', label: 'Unit 6: Practical Skills in Biology II' },
  ],
} as const;

type IalSubjectValue = keyof typeof IAL_UNITS;

function isIalSubject(value: string): value is IalSubjectValue {
  return value in IAL_UNITS;
}

function formatRelativeChatTime(isoDate: string): string {
  const timestamp = Date.parse(isoDate);
  if (Number.isNaN(timestamp)) return '';
  const diffSeconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSeconds < 60) return 'Just now';
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

const STARTER_PROMPTS = [
  {
    title: 'Explain a concept',
    prompt: 'Explain the key principles of ',
  },
  {
    title: 'Past paper walkthrough',
    prompt: 'Walk me through how to answer a mark-scheme style question on ',
  },
  {
    title: 'Check my reasoning',
    prompt: 'Can you check my working and tell me where I might lose marks? ',
  },
  {
    title: 'Key definitions & formulas',
    prompt: 'Give me the exact syllabus definitions and formulas for ',
  },
] as const;

function getSubjectBadgeCode(subject: typeof SUBJECTS[number]): string | undefined {
  return getSubjectQualificationCode(
    subject.level === 'IGCSE' ? 'igcse' : 'a-level',
    subject.level === 'IAL' ? 'edexcel' : 'cambridge',
    subject.subjectName,
  ) ?? undefined;
}

function getConversationContext(messages: ChatMessage[], excludedMessageId?: string, maxPairs = 3): string {
  const turns: string[] = [];
  let pendingUserMessage: ChatMessage | null = null;

  for (const message of messages) {
    if (message.isError || message.id === excludedMessageId) continue;

    if (message.role === 'user') {
      pendingUserMessage = message;
    } else if (pendingUserMessage) {
      turns.push(`User: ${pendingUserMessage.text}\nAssistant: ${message.text}`);
      pendingUserMessage = null;
    }
  }

  return turns.slice(-maxPairs).join('\n\n');
}

function getPastPaperDocument(subjectValue: string, sourceName: string): PastPaperDocument | null {
  const subject = SUBJECTS.find(item => item.value === subjectValue);
  const cleanSource = sourceName.trim();
  if (
    !subject ||
    !cleanSource.toLowerCase().endsWith('.pdf')
  ) {
    return null;
  }

  const level = subject.level === 'IGCSE' ? 'igcse' : 'a-level';
  const board = subject.level === 'IAL' ? 'edexcel' : 'cambridge';
  const subjectPath = subject.subjectName;
  let questionPath: string;

  if (/^https?:\/\//i.test(cleanSource)) {
    try {
      const url = new URL(cleanSource);
      if (url.hostname !== 'assets.learnmates.org' || !url.pathname.startsWith('/topicals/')) return null;
      const pathParts = url.pathname.split('/');
      if (pathParts.length < 7) return null;
      if (pathParts.some(part => decodeURIComponent(part) === '..' || decodeURIComponent(part) === '.')) return null;
      pathParts[4] = subjectPath;
      url.pathname = pathParts.join('/');
      questionPath = url.toString();
    } catch {
      return null;
    }
  } else {
    const relativePath = cleanSource.replace(/^\/+/, '');
    const pathParts = relativePath.split('/');
    if (pathParts.some(part => part === '..' || part === '')) return null;

    if (pathParts[0] === 'topicals') {
      if (pathParts.length < 6) return null;
      pathParts[3] = subjectPath;
      questionPath = `/${pathParts.join('/')}`;
    } else {
      const sourcePath = relativePath.includes('/')
        ? relativePath
        : `${subjectPath}/${relativePath}`;
      questionPath = `/topicals/${level}/${board}/${subjectPath}/${sourcePath}`;
    }
  }

  return { name: sourceName, questionPath };
}

function getPastPaperDisplayName(sourceName: string): string {
  let fileName = sourceName.trim();
  try {
    const parsedUrl = new URL(fileName);
    fileName = parsedUrl.pathname.split('/').pop() || fileName;
  } catch {
    fileName = fileName.split(/[?#]/, 1)[0].split('/').pop() || fileName;
  }
  try {
    fileName = decodeURIComponent(fileName);
  } catch {
    // Keep the source filename intact if it contains malformed URL encoding.
  }

  return fileName
    .replace(/\.pdf$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const isImageAttachment = (file: File): boolean =>
  IMAGE_EXTENSIONS.has(file.name.split('.').pop()?.toLowerCase() || '');

const ImageAttachmentPreview: React.FC<{
  file: File;
  className?: string;
  onExpand?: (file: File) => void;
}> = ({ file, className = '', onExpand }) => {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    const objectUrl = URL.createObjectURL(file);
    setPreviewUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);

  return (
    <button
      type="button"
      onClick={() => onExpand?.(file)}
      className={`relative inline-flex h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-800 ${className}`}
      title={file.name}
      aria-label={file.name}
      disabled={!onExpand}
    >
      {previewUrl && <img src={previewUrl} alt={file.name} className="h-full w-full object-cover" />}
    </button>
  );
};

const ExpandedImageDialog: React.FC<{ file: File; onClose: () => void }> = ({ file, onClose }) => {
  const [imageUrl, setImageUrl] = useState<string | null>(null);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    setImageUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Image preview: ${file.name}`}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-4"
      onClick={onClose}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close image preview"
        className="absolute right-4 top-4 rounded-full bg-black/50 p-2 text-white hover:bg-black/70"
      >
        <X size={22} />
      </button>
      {imageUrl && (
        <img
          src={imageUrl}
          alt={file.name}
          className="max-h-[90vh] max-w-[95vw] object-contain"
          onClick={event => event.stopPropagation()}
        />
      )}
      <span className="sr-only">{file.name}</span>
    </div>
  );
};

/* ─── KaTeX + Markdown helpers ───────────────────────── */
function escapeHtml(value: string): string {
  const escapedCharacters: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  };
  return value.replace(/[&<>"']/g, char => escapedCharacters[char]);
}

function formatAnswer(raw: string): {
  html: string;
  pastPaperPaths: string[];
  jsxGraphBlocks: { title?: string; code: string }[];
} {
  const pastPaperPaths: string[] = [];
  const jsxGraphBlocks: { title?: string; code: string }[] = [];
  raw = raw.replace(/\r\n?/g, '\n');

  // Extract JSXGraph blocks before math/markdown so JS syntax is never modified.
  // Use an underscore-free placeholder so the subscript regex cannot alter it.
  raw = raw.replace(
    /```jsxgraph(?:\s+title=["']([^"']*)["'])?[ \t]*\n([\s\S]*?)```/gi,
    (_match, title: string | undefined, code: string) => {
      const trimmedCode = code.trim();
      if (!trimmedCode) return '';
      jsxGraphBlocks.push({ title: title?.trim() || undefined, code: trimmedCode });
      return `JSXGRAPHPLACEHOLDER${jsxGraphBlocks.length - 1}END`;
    },
  );

  raw = raw.replace(/\[\[(?:pp:)?(.+?)\]\]/g, (_match, source: string) => {
    pastPaperPaths.push(source.trim());
    return `%%PAST_PAPER_${pastPaperPaths.length - 1}%%`;
  });
  raw = raw.replace(/\[\[(?:pp:)?[^\]]*$/g, '');

  // 1. Extract all math blocks, replace with placeholders so markdown won't touch them
  const placeholders: { html: string; display: boolean }[] = [];
  const placeholder = (tex: string, display: boolean): string => {
    try {
      placeholders.push({
        html: katex.renderToString(tex.trim(), { displayMode: display, throwOnError: false }),
        display,
      });
    } catch {
      placeholders.push({ html: `<code>${tex}</code>`, display });
    }
    return `MATHPLACEHOLDER${placeholders.length - 1}END`;
  };

  raw = raw.replace(/\$\$([\s\S]+?)\$\$/g, (_m, tex) => placeholder(tex, true));
  raw = raw.replace(/\\\[([\s\S]+?)\\\]/g, (_m, tex) => placeholder(tex, true));
  raw = raw.replace(/\\\(([\s\S]+?)\\\)/g, (_m, tex) => placeholder(tex, false));
  raw = raw.replace(/(?<!\$)\$(?!\$)(.+?)(?<!\$)\$(?!\$)/g, (_m, tex) => placeholder(tex, false));

  // 2. Extract fenced code blocks FIRST so no markdown rule corrupts their content
  const preBlocks: string[] = [];
  raw = raw.replace(/```(?:\w+)?\n?([\s\S]*?)```/g, (_m, inner) => {
    preBlocks.push(inner);
    return `%%PRE_${preBlocks.length - 1}%%`;
  });

  raw = escapeHtml(raw);
  for (let index = 0; index < preBlocks.length; index++) {
    preBlocks[index] = escapeHtml(preBlocks[index]);
  }

  // 3. Markdown → HTML
  let html = raw;
  const inlineCodeBlocks: string[] = [];
  html = html.replace(/`([^`]+)`/g, (_match, code: string) => {
    inlineCodeBlocks.push(code);
    return `%%INLINE_CODE_${inlineCodeBlocks.length - 1}%%`;
  });
  html = html.replace(/\b([A-Za-z][A-Za-z0-9]*)_([A-Za-z0-9]+)\b/g, '$1<sub>$2</sub>');
  html = html.replace(/([⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾]+)/g, '<sup>$1</sup>');
  html = html.replace(/^### (.+)$/gm, '<h3>$1</h3>');
  html = html.replace(/^## (.+)$/gm, '<h2>$1</h2>');
  html = html.replace(/^# (.+)$/gm, '<h1>$1</h1>');
  html = html.replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>');
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\*(.+?)\*/g, '<em>$1</em>');
  html = html.replace(/^> (.+)$/gm, '<blockquote>$1</blockquote>');
  html = html.replace(/^[\t ]*[-*][\t ]+(.+)$/gm, '<li>$1</li>');
  html = html.replace(/((?:<li>.*<\/li>\n?)+)/g, '<ul>$1</ul>');
  html = html.replace(/^[\t ]*\d+\.[\t ]+(.+)$/gm, '<ol-item>$1</ol-item>');
  html = html.replace(/((?:<ol-item>[^\n]*<\/ol-item>\n?)+)/g, (m) =>
    '<ol>' + m.replace(/<ol-item>/g, '<li>').replace(/<\/ol-item>/g, '</li>') + '</ol>'
  );

  const lines = html.split('\n');
  const newLines = [];
  let inTable = false;
  let hasTbody = false;
  let tableHtml = "";

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.startsWith('|') && line.endsWith('|')) {
      if (!inTable) {
        inTable = true;
        tableHtml = '<div class="table-container"><table class="markdown-table">';
        hasTbody = false;
      }
      
      if (/^\|[\s-:]+\|$/.test(line)) {
        if (!hasTbody) {
          tableHtml += '<tbody>';
          hasTbody = true;
        }
        continue;
      }
      
      const cells = line.slice(1, -1).split('|').map(c => c.trim());
      const isHeaderRow = !hasTbody && i + 1 < lines.length && /^\|[\s-:]+\|$/.test(lines[i + 1].trim());
      const cellTag = isHeaderRow ? 'th' : 'td';
      
      const rowHtml = '<tr>' + cells.map(c => `<${cellTag}>${c}</${cellTag}>`).join('') + '</tr>';
      
      if (isHeaderRow) {
        tableHtml += '<thead>' + rowHtml + '</thead>';
      } else {
        tableHtml += rowHtml;
      }
    } else {
      if (inTable) {
        if (hasTbody) tableHtml += '</tbody>';
        tableHtml += '</table></div>';
        newLines.push(tableHtml);
        inTable = false;
        hasTbody = false;
        tableHtml = "";
      }
      newLines.push(lines[i]); 
    }
  }
  if (inTable) {
    if (hasTbody) tableHtml += '</tbody>';
    tableHtml += '</table></div>';
    newLines.push(tableHtml);
  }
  html = newLines.join('\n');

  html = html.replace(/\n{2,}/g, '<div style="height: 0.5rem; width: 100%"></div>');
  html = html.replace(/\n/g, '<br/>');

  html = html.replace(/%%PRE_(\d+)%%/g, (_m, idx) => `<pre><code class="code-block">${preBlocks[Number(idx)]}</code></pre>`);
  html = html.replace(/%%INLINE_CODE_(\d+)%%/g, (_m, idx) => `<code>${inlineCodeBlocks[Number(idx)]}</code>`);

  html = html.replace(/((?:<br\/>|<div[^>]*><\/div>|\s)*)(MATHPLACEHOLDER(\d+)END)((?:<br\/>|<div[^>]*><\/div>|\s)*)/g, (match, prefix, placeholder, idxStr, suffix) => {
    const p = placeholders[Number(idxStr)];
    if (p.display) {
      return p.html; 
    }
    return prefix + p.html + suffix;
  });

  return { html, pastPaperPaths, jsxGraphBlocks };
}

const MAX_QUESTION_WORDS = 15000;
const MAX_FILES = 10;
const MAX_IMAGES = 4;
const getMockConsentStorageKey = (userId: string) => `nibras_disclosure_accepted:${userId}`;
const IMAGE_MAX_SIZE = 5 * 1024 * 1024;
const DOCUMENT_MAX_SIZE = 15 * 1024 * 1024;
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif']);
const DOCUMENT_EXTENSIONS = new Set(['pdf', 'docx', 'txt', 'md', 'csv', 'json', 'tsv']);
const CHAT_ATTACHMENT_DATABASE = 'learnmates-ai-chat-attachments';
const CHAT_ATTACHMENT_STORE = 'message-files';

function openChatAttachmentDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(CHAT_ATTACHMENT_DATABASE, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(CHAT_ATTACHMENT_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open local attachment storage.'));
    request.onblocked = () => reject(new Error('Local attachment storage is blocked by another tab.'));
  });
}

async function storeChatAttachments(key: string, files: File[]): Promise<void> {
  const database = await openChatAttachmentDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(CHAT_ATTACHMENT_STORE, 'readwrite');
    transaction.objectStore(CHAT_ATTACHMENT_STORE).put(files, key);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Could not save attachments locally.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Local attachment storage was interrupted.'));
  }).finally(() => database.close());
}

async function readChatAttachments(key: string): Promise<File[]> {
  const database = await openChatAttachmentDatabase();
  return new Promise<File[]>((resolve, reject) => {
    const transaction = database.transaction(CHAT_ATTACHMENT_STORE, 'readonly');
    const request = transaction.objectStore(CHAT_ATTACHMENT_STORE).get(key);
    request.onsuccess = () => resolve(
      Array.isArray(request.result)
        ? request.result.filter((item: unknown): item is File => item instanceof File)
        : [],
    );
    request.onerror = () => reject(request.error ?? new Error('Could not read locally stored attachments.'));
    transaction.oncomplete = () => database.close();
    transaction.onerror = () => database.close();
    transaction.onabort = () => database.close();
  });
}

function validateAttachment(file: File): string | null {
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (!extension || (!IMAGE_EXTENSIONS.has(extension) && !DOCUMENT_EXTENSIONS.has(extension))) {
    return `${file.name} is not a supported file type.`;
  }

  const maxSize = IMAGE_EXTENSIONS.has(extension) ? IMAGE_MAX_SIZE : DOCUMENT_MAX_SIZE;
  if (file.size > maxSize) {
    const maxSizeLabel = IMAGE_EXTENSIONS.has(extension) ? '5 MB' : '15 MB';
    return `${file.name} exceeds the ${maxSizeLabel} limit.`;
  }

  return null;
}

function getErrorDetail(detail: unknown): string | null {
  if (typeof detail === 'string') return detail;
  if (!Array.isArray(detail)) return null;

  const messages = detail.map((item: unknown) => {
    if (typeof item === 'string') return item;
    if (item && typeof item === 'object' && 'msg' in item && typeof item.msg === 'string') return item.msg;
    return null;
  }).filter((message): message is string => !!message);

  return messages.length ? messages.join(' ') : null;
}

function getStringArray(value: unknown): string[] | undefined {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getAskResponse(value: unknown): AskResponse | undefined {
  if (!isRecord(value) || typeof value.answer !== 'string') return undefined;
  const topics = isRecord(value.topics) ? value.topics : null;
  const timing = isRecord(value.timing_ms) ? value.timing_ms : null;
  return {
    answer: value.answer,
    topics: topics ? {
      book_topics: getStringArray(topics.book_topics),
      pp_topics: getStringArray(topics.pp_topics),
      syllabus_topics: getStringArray(topics.syllabus_topics),
      unit: typeof topics.unit === 'string' ? topics.unit : undefined,
      unit_label: typeof topics.unit_label === 'string' ? topics.unit_label : undefined,
    } : undefined,
    past_paper_sources: getStringArray(value.past_paper_sources),
    seconds: typeof value.seconds === 'number' ? value.seconds : undefined,
    timing_ms: typeof timing?.total === 'number' ? { total: timing.total } : undefined,
  };
}

/* ─── Framer motion variants ─────────────────────────── */
const msgVariants = {
  hidden: { opacity: 0, y: 12 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.3, ease: 'easeOut' } },
};

/* ─── Component ──────────────────────────────────────── */
const AiChat: React.FC = () => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  
  // Section Management
  const [activeSections, setActiveSections] = useState<string[]>(() => {
    const saved = localStorage.getItem('ai_chat_sections');
    return saved ? JSON.parse(saved) : ['A_Phy'];
  });
  const [activeSubjectValue, setActiveSubjectValue] = useState<string | null>(null);
  const [selectedUnit, setSelectedUnit] = useState('');
  const [isUnitMenuOpen, setIsUnitMenuOpen] = useState(false);
  const [isAddSectionModalOpen, setIsAddSectionModalOpen] = useState(false);
  const [isSubjectMenuOpen, setIsSubjectMenuOpen] = useState(false);
  const [subjectSearch, setSubjectSearch] = useState('');
  const [desktopSidebarCollapsed, setDesktopSidebarCollapsed] = useState(false);
  const subjectMenuRef = useRef<HTMLDivElement>(null);

  const [loading, setLoading] = useState(false);
  const [loadingPhase, setLoadingPhase] = useState(0);
  const [activeLoadingPhases, setActiveLoadingPhases] = useState<string[]>(() => [
    'Thinking it through…',
    'Looking that up…',
    'Searching the notes…',
    'Almost there…',
    'Taking longer than usual…',
    'Still working on it…',
  ]);
  const [attachments, setAttachments] = useState<File[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [expandedImage, setExpandedImage] = useState<File | null>(null);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [copyErrorMessageId, setCopyErrorMessageId] = useState<string | null>(null);
  const [markSchemeVisible, setMarkSchemeVisible] = useState<Record<string, boolean>>({});
  const [pastPaperExpanded, setPastPaperExpanded] = useState<Record<string, boolean>>({});
  const [selectedBoard, setSelectedBoard] = useState<'cambridge' | 'edexcel'>('cambridge');
  const loadingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const { user: authUser, loading: authLoading } = useAuth();
  const { role: userRole } = useUserRole(authUser?.id);
  const isAdminOrStaff = userRole === 'admin' || userRole === 'staff';
  const nibrasUsage = useNibrasUsage(Boolean(authUser));
  useEffect(() => {
    setSelectedUnit('');
    setIsUnitMenuOpen(false);
  }, [activeSubjectValue]);
  useEffect(() => {
    if (!isUnitMenuOpen) return;

    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!unitMenuRef.current?.contains(event.target as Node)) {
        setIsUnitMenuOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsUnitMenuOpen(false);
    };

    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [isUnitMenuOpen]);
  useEffect(() => {
    if (!isSubjectMenuOpen) return;

    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!subjectMenuRef.current?.contains(event.target as Node)) {
        setIsSubjectMenuOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsSubjectMenuOpen(false);
    };

    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [isSubjectMenuOpen]);
  const [consentStatus, setConsentStatus] = useState<'loading' | 'required' | 'accepted' | 'error'>('loading');
  const [consentUserId, setConsentUserId] = useState<string | null>(null);
  const [consentError, setConsentError] = useState<string | null>(null);
  const [consentSaving, setConsentSaving] = useState(false);
  const [consentRetry, setConsentRetry] = useState(0);
  const [consentChecked, setConsentChecked] = useState(false);
  const [consentStep, setConsentStep] = useState<1 | 2>(1);
  const location = useLocation();
  const navigate = useNavigate();
  const { subject: subjectParam, chatId } = useParams<{ subject?: string; chatId?: string }>();
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const unitMenuRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const typewriterRef = useRef<number | null>(null);
  const chatGenerationRef = useRef(0);
  const newlyCreatedSessionIdRef = useRef<string | null>(null);
  // react-router v7 applies location changes inside a React transition, so for
  // one render after a navigation the URL still reflects the PREVIOUS location.
  // We record the destination we just navigated to; the URL-sync effect skips
  // its work until the location catches up, preventing it from briefly reverting
  // the active subject or re-loading the session we just left.
  const pendingNavRef = useRef<{ subject: string | null; chatId: string | null } | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);

  // Chat State
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [fetchingSessions, setFetchingSessions] = useState(true);

  // Custom confirm modal state
  const [confirmModal, setConfirmModal] = useState<{
    open: boolean;
    message: string;
    onConfirm: () => void;
  }>({ open: false, message: '', onConfirm: () => {} });

  useEffect(() => {
    if (authUser) {
      fetchProfile(authUser.id).then(profile => {
        setAvatarUrl(profile?.avatar_url || null);
      });
    }
  }, [authUser]);

  useEffect(() => {
    if (!authUser) return;

    let isMounted = true;
    setConsentStatus('loading');
    setConsentUserId(null);
    setConsentError(null);
    setConsentChecked(false);

    const loadConsent = async () => {
      if (import.meta.env.DEV && localStorage.getItem('DEV_MOCK_LOGIN') === 'true') {
        try {
          const acceptedAt = localStorage.getItem(getMockConsentStorageKey(authUser.id));
          setConsentUserId(authUser.id);
          setConsentStatus(acceptedAt ? 'accepted' : 'required');
        } catch (error) {
          console.error('Failed to load local Nibras disclosure consent:', error);
          setConsentError('We could not load your local agreement. Check your browser storage and try again.');
          setConsentUserId(authUser.id);
          setConsentStatus('error');
        }
        return;
      }

      const { data, error } = await supabase
        .from('profiles')
        .select('nibras_disclosure_accepted_at')
        .eq('id', authUser.id)
        .maybeSingle();

      if (!isMounted) return;

      if (error) {
        console.error('Failed to load Nibras disclosure consent:', error.message);
        setConsentError('We could not verify your consent. Please try again.');
        setConsentUserId(authUser.id);
        setConsentStatus('error');
        return;
      }

      if (!data) {
        console.error('Could not find a profile while loading Nibras disclosure consent.');
        setConsentError('We could not find your profile. Please try again later.');
        setConsentUserId(authUser.id);
        setConsentStatus('error');
        return;
      }

      setConsentUserId(authUser.id);
      setConsentStatus(data.nibras_disclosure_accepted_at ? 'accepted' : 'required');
    };

    void loadConsent();

    return () => {
      isMounted = false;
    };
  }, [authUser, consentRetry]);

  const acceptNibrasDisclosure = async () => {
    if (!authUser || consentSaving) return;

    setConsentSaving(true);
    setConsentError(null);
    const acceptedAt = new Date().toISOString();
    if (import.meta.env.DEV && localStorage.getItem('DEV_MOCK_LOGIN') === 'true') {
      try {
        localStorage.setItem(getMockConsentStorageKey(authUser.id), acceptedAt);
        setConsentUserId(authUser.id);
        setConsentStatus('accepted');
      } catch (error) {
        console.error('Failed to save local Nibras disclosure consent:', error);
        setConsentError('We could not save your local agreement. Check your browser storage and try again.');
      } finally {
        setConsentSaving(false);
      }
      return;
    }

    const { data, error } = await supabase
      .from('profiles')
      .update({ nibras_disclosure_accepted_at: acceptedAt })
      .eq('id', authUser.id)
      .select('nibras_disclosure_accepted_at')
      .single();

    if (error || !data) {
      console.error('Failed to save Nibras disclosure consent:', error?.message ?? 'No profile row was updated.');
      setConsentError('We could not save your agreement. Please try again.');
      setConsentSaving(false);
      return;
    }

    setConsentUserId(authUser.id);
    setConsentStatus('accepted');
    setConsentSaving(false);
  };

  useEffect(() => {
    if (!authUser) return;
    const loadSessions = async () => {
      setFetchingSessions(true);
      const { data, error } = await supabase
        .from('chat_sessions')
        .select('id, title, subject, created_at')
        .order('created_at', { ascending: false });
      
      if (!error && data) {
        setSessions(data);
        
        // Auto-add sections that exist in chat_sessions but not in localStorage
        const distinctSubjects = Array.from(new Set(data.map(s => s.subject).filter(Boolean))) as string[];
        setActiveSections(prev => {
          const newSections = [...prev];
          let changed = false;
          distinctSubjects.forEach(sub => {
            if (!newSections.includes(sub)) {
              newSections.push(sub);
              changed = true;
            }
          });
          if (changed) {
            localStorage.setItem('ai_chat_sections', JSON.stringify(newSections));
            return newSections;
          }
          return prev;
        });
      }
      setFetchingSessions(false);
    };
    loadSessions();
  }, [authUser]);

  const scrollToLatestMessage = () => {
    requestAnimationFrame(() => {
      const container = messagesContainerRef.current;
      if (container) container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
    });
  };

  const startTypewriter = useCallback((msgId: string, fullText: string) => {
    // Jump past fenced jsxgraph blocks so diagrams load immediately instead of typing code
    const jsxGraphRanges: Array<{ start: number; end: number }> = [];
    const jsxGraphBlockRegex = /```jsxgraph(?:\s+title=["'][^"']*["'])?[ \t]*\r?\n[\s\S]*?```/gi;
    let match: RegExpExecArray | null;
    while ((match = jsxGraphBlockRegex.exec(fullText)) !== null) {
      jsxGraphRanges.push({ start: match.index, end: match.index + match[0].length });
    }

    let charIdx = 0;
    const CHARS_PER_TICK = 3;
    const TICK_MS = 18;
    const tick = () => {
      charIdx = Math.min(charIdx + CHARS_PER_TICK, fullText.length);
      for (const range of jsxGraphRanges) {
        if (charIdx > range.start && charIdx < range.end) {
          charIdx = range.end;
          break;
        }
      }
      setMessages((prev) =>
        prev.map((m) => (m.id === msgId ? { ...m, displayedLen: charIdx } : m))
      );
      if (charIdx < fullText.length) typewriterRef.current = window.setTimeout(tick, TICK_MS);
    };
    typewriterRef.current = window.setTimeout(tick, TICK_MS);
  }, []);

  useEffect(() => () => { if (typewriterRef.current) clearTimeout(typewriterRef.current); }, []);

  useEffect(() => {
    const el = textareaRef.current;
    if (el) { el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 128)}px`; }
  }, [input]);

  const handleGoHome = () => {
    chatGenerationRef.current += 1;
    newlyCreatedSessionIdRef.current = null;
    pendingNavRef.current = { subject: null, chatId: null };
    if (typewriterRef.current) {
      clearTimeout(typewriterRef.current);
      typewriterRef.current = null;
    }
    stopLoadingPhases();
    setLoading(false);
    setActiveSubjectValue(null);
    setCurrentSessionId(null);
    setMessages([]);
    setAttachments([]);
    setAttachmentError(null);
    if (subjectParam || chatId) navigate('/nibras');
    if (window.innerWidth < 1024) setSidebarOpen(false);
  };

  const handleNewChat = (subjectOverride?: string | null) => {
    chatGenerationRef.current += 1;
    newlyCreatedSessionIdRef.current = null;
    pendingNavRef.current = {
      subject: (subjectOverride !== undefined ? subjectOverride : activeSubjectValue) ?? null,
      chatId: null,
    };
    if (typewriterRef.current) {
      clearTimeout(typewriterRef.current);
      typewriterRef.current = null;
    }
    stopLoadingPhases();
    setLoading(false);
    setCurrentSessionId(null);
    setMessages([]);
    setAttachments([]);
    setAttachmentError(null);
    const targetSubject = subjectOverride !== undefined ? subjectOverride : activeSubjectValue;
    if (targetSubject) {
      if (subjectParam !== targetSubject || chatId) navigate(`/nibras/${targetSubject}`);
    } else if (subjectParam || chatId) {
      navigate('/nibras');
    }
    if (window.innerWidth < 1024) setSidebarOpen(false);
  };

  const handleDeleteSession = (e: React.MouseEvent, sessionId: string) => {
    e.stopPropagation();
    setConfirmModal({
      open: true,
      message: 'Are you sure you want to delete this chat? This cannot be undone.',
      onConfirm: async () => {
        setConfirmModal(m => ({ ...m, open: false }));
        setSessions(prev => prev.filter(s => s.id !== sessionId));
        if (currentSessionId === sessionId) {
          handleNewChat();
        }
        await supabase.from('chat_sessions').delete().eq('id', sessionId);
      },
    });
  };

  const handleLoadSession = useCallback(async (sessionId: string, updateUrl = true) => {
    const requestGeneration = ++chatGenerationRef.current;
    newlyCreatedSessionIdRef.current = null;
    setCurrentSessionId(sessionId);
    setMessages([]);
    setLoading(true);
    setAttachmentError(null);
    setAttachments([]);

    const session = sessions.find(s => s.id === sessionId);
    const nextSubject = session?.subject || subjectParam || activeSections[0] || 'A_Phy';
    if (updateUrl && (subjectParam !== nextSubject || chatId !== sessionId)) {
      pendingNavRef.current = { subject: nextSubject, chatId: sessionId };
      navigate(`/nibras/${nextSubject}/${sessionId}`);
    }
    if (window.innerWidth < 1024) setSidebarOpen(false);
    if (nextSubject !== activeSubjectValue) {
      setActiveSubjectValue(nextSubject);
    }

    const { data, error } = await supabase
      .from('chat_messages')
      .select('*')
      .eq('session_id', sessionId)
      .order('created_at', { ascending: true });

    // A newer action (new chat, another session load, or a fresh send) has
    // superseded this request — drop the stale result so it can't repopulate
    // the chat after the user has already navigated away.
    if (requestGeneration !== chatGenerationRef.current) return;

    if (!error && data) {
      const loadedMessages = await Promise.all(data.map(async (message: any): Promise<ChatMessage> => {
        const metadata = isRecord(message.metadata) ? message.metadata : null;
        const attachmentDescriptors = Array.isArray(metadata?.attachments)
          ? metadata.attachments.filter((item): item is { name: string; isImage: boolean } =>
            isRecord(item) && typeof item.name === 'string' && typeof item.isImage === 'boolean')
          : [];
        let localFiles: File[] = [];

        if (message.role === 'user' && typeof metadata?.attachmentStorageKey === 'string') {
          try {
            localFiles = await readChatAttachments(metadata.attachmentStorageKey);
            if (localFiles.length < attachmentDescriptors.length) {
              setAttachmentError('Some attachments are not available in local storage on this device.');
            }
          } catch {
            setAttachmentError('Some attachments could not be loaded from this device.');
          }
        }

        return {
          id: message.id,
          role: message.role as 'user' | 'assistant',
          text: message.content,
          response: message.role === 'assistant' ? getAskResponse(metadata) : undefined,
          attachments: attachmentDescriptors.map((attachment, index) => ({
            name: attachment.name,
            isImage: attachment.isImage,
            file: localFiles[index],
          })),
        };
      }));
      if (requestGeneration !== chatGenerationRef.current) return;
      setMessages(loadedMessages);
    }
    setLoading(false);
  }, [activeSubjectValue, chatId, subjectParam, navigate, sessions]);

  useEffect(() => {
    if (fetchingSessions) return;

    // react-router defers the location update, so the URL still shows the
    // previous location for one render after we navigate. Wait until it
    // reflects the destination we just navigated to before syncing state —
    // otherwise we'd transiently revert the subject or reload the old chat.
    const pending = pendingNavRef.current;
    if (pending) {
      if (pending.subject !== (subjectParam ?? null) || pending.chatId !== (chatId ?? null)) return;
      pendingNavRef.current = null;
    }

    // No subject in the URL → Previous Chats home
    if (!subjectParam) {
      if (currentSessionId && currentSessionId === newlyCreatedSessionIdRef.current) return;
      newlyCreatedSessionIdRef.current = null;
      if (activeSubjectValue) setActiveSubjectValue(null);
      if (currentSessionId) {
        setCurrentSessionId(null);
        setMessages([]);
      }
      return;
    }

    // Unknown subject → fall back to Previous Chats home
    if (!SUBJECTS.some(s => s.value === subjectParam)) {
      navigate('/nibras', { replace: true });
      return;
    }

    // Subject selected with no specific chat → always a fresh chat
    if (!chatId) {
      if (currentSessionId && currentSessionId === newlyCreatedSessionIdRef.current) return;
      newlyCreatedSessionIdRef.current = null;
      if (subjectParam !== activeSubjectValue) setActiveSubjectValue(subjectParam);
      if (currentSessionId) {
        setCurrentSessionId(null);
        setMessages([]);
      }
      return;
    }

    // A specific chat is requested
    if (chatId === newlyCreatedSessionIdRef.current) return;
    if (chatId === currentSessionId) return;
    if (sessions.some(session => session.id === chatId)) {
      void handleLoadSession(chatId, false);
      return;
    }

    // Unknown chat → fall back to the subject's new chat
    setCurrentSessionId(null);
    setMessages([]);
    navigate(`/nibras/${subjectParam}`, { replace: true });
  }, [subjectParam, chatId, currentSessionId, activeSubjectValue, fetchingSessions, handleLoadSession, navigate, sessions]);

  const LOADING_PHASES = [
    'Thinking it through…',
    'Looking that up…',
    'Searching the notes…',
    'Almost there…',
    'Taking longer than usual…',
    'Still working on it…',
  ];

  const startLoadingPhases = (files: File[] = []) => {
    let phases: string[] = LOADING_PHASES;
    if (files.length > 0) {
      const imageCount = files.filter(isImageAttachment).length;
      const docCount = files.length - imageCount;
      if (imageCount > 0 && docCount > 0) {
        phases = [
          'Preparing your files…',
          'Sending documents and images…',
          'Reading your attachments…',
          'Thinking it through…',
          'Looking that up…',
          'Almost there…',
          'Still working on it…',
        ];
      } else if (imageCount > 0) {
        const plural = imageCount > 1 ? 'images' : 'image';
        phases = [
          `Preparing your ${plural}…`,
          `Sending ${plural}…`,
          `Reading your ${plural}…`,
          'Thinking it through…',
          'Looking that up…',
          'Almost there…',
          'Still working on it…',
        ];
      } else {
        const plural = docCount > 1 ? 'documents' : 'document';
        phases = [
          `Preparing your ${plural}…`,
          `Sending ${plural}…`,
          `Reading your ${plural}…`,
          'Thinking it through…',
          'Looking that up…',
          'Almost there…',
          'Still working on it…',
        ];
      }
    }
    setActiveLoadingPhases(phases);
    setLoadingPhase(0);
    let phase = 0;
    loadingTimerRef.current = setInterval(() => {
      phase = Math.min(phase + 1, phases.length - 1);
      setLoadingPhase(phase);
    }, 3500);
  };

  const stopLoadingPhases = () => {
    if (loadingTimerRef.current) {
      clearInterval(loadingTimerRef.current);
      loadingTimerRef.current = null;
    }
    setLoadingPhase(0);
    setActiveLoadingPhases(LOADING_PHASES);
  };

  const isReplyTyping = messages.some(message =>
    message.role === 'assistant'
    && (message.isStreaming
      || (message.displayedLen !== undefined && message.displayedLen < message.text.length)));

  const addAttachments = (selectedFiles: File[]) => {
    if (selectedFiles.length === 0) return;

    if (attachments.length + selectedFiles.length > MAX_FILES) {
      setAttachmentError(`You can attach up to ${MAX_FILES} files.`);
      return;
    }

    const currentImageCount = attachments.filter(file =>
      IMAGE_EXTENSIONS.has(file.name.split('.').pop()?.toLowerCase() || '')
    ).length;
    const selectedImageCount = selectedFiles.filter(file =>
      IMAGE_EXTENSIONS.has(file.name.split('.').pop()?.toLowerCase() || '')
    ).length;
    if (currentImageCount + selectedImageCount > MAX_IMAGES) {
      setAttachmentError(`You can attach up to ${MAX_IMAGES} images.`);
      return;
    }

    const invalidFile = selectedFiles.map(validateAttachment).find(Boolean);
    if (invalidFile) {
      setAttachmentError(invalidFile);
      return;
    }

    setAttachments(previous => [...previous, ...selectedFiles]);
    setAttachmentError(null);
  };

  const handleAttachmentSelection = (event: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(event.currentTarget.files || []);
    event.currentTarget.value = '';
    addAttachments(selectedFiles);
  };

  const handlePaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const pastedImages = Array.from(event.clipboardData.items)
      .filter(item => item.kind === 'file' && item.type.startsWith('image/'))
      .map(item => item.getAsFile())
      .filter((file): file is File => file !== null);
    if (pastedImages.length === 0) return;

    if (!event.clipboardData.getData('text/plain')) event.preventDefault();
    const namedImages = pastedImages.map((file, index) => {
      if (file.name && file.name.includes('.')) return file;
      const extension = file.type.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
      return new File([file], `pasted-image-${Date.now()}-${index}.${extension}`, {
        type: file.type,
        lastModified: Date.now(),
      });
    });
    addAttachments(namedImages);
  };

  const fetchAnswer = async (
    question: string,
    files: File[],
    conversationContext: string,
    onText: (answerSoFar: string) => void,
  ): Promise<AskResponse> => {
    if (!activeSubjectValue) {
      throw new Error('Please select a subject first.');
    }
    const formData = new FormData();
    formData.append('subject', activeSubjectValue);
    if (selectedUnit) formData.append('unit', selectedUnit);
    const questionBody = conversationContext
      ? `Earlier conversation for context:\n${conversationContext}\n\nCurrent request:\n${question || 'Please help with the attached files.'}`
      : question;
    const requestQuestion = `${ADMIN_JSXGRAPH_PROMPT}\n\n${questionBody}`;
    formData.append('question', requestQuestion);
    files.forEach(file => formData.append('files', file, file.name));

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 120_000);
    let response: Response;
    let responseText = '';
    let streamedPayload: Record<string, unknown> | null = null;

    try {
      const { data: { session }, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      if (!session?.access_token) throw new Error('Please sign in again before sending a message.');

      response = await fetch('/api/ask', {
        method: 'POST',
        body: formData,
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          Accept: 'text/event-stream, application/json',
        },
        signal: controller.signal,
      });
      void nibrasUsage.refresh();
      if (isAskStream(response)) {
        try {
          streamedPayload = await readAskStream(response, onText);
        } catch (error: unknown) {
          // A failed answer is refunded, so show the corrected allowance.
          void nibrasUsage.refresh();
          throw error;
        }
      } else {
        responseText = await response.text();
      }
    } catch (error: unknown) {
      if (error instanceof AskStreamError) throw error;
      if (error instanceof Error && /Please sign in again/.test(error.message)) throw error;
      if (controller.signal.aborted) {
        throw new Error('This request took too long. Please try again.');
      }
      throw new Error(error instanceof TypeError
        ? 'Could not reach the tutor service. Please check your connection and try again.'
        : 'The tutor request could not be completed. Please try again.');
    } finally {
      window.clearTimeout(timeoutId);
    }

    let payload: unknown = streamedPayload;
    if (!streamedPayload) {
      try {
        payload = JSON.parse(responseText);
      } catch {
        payload = null;
      }
    }

    const responseObject = isRecord(payload) ? payload : null;
    const detail = getErrorDetail(responseObject?.detail);

    if (!response.ok) {
      if (response.status === 400) {
        throw new Error(detail ? `Please check your question or attachments: ${detail}` : 'Please check your question and attachments.');
      }
      if (response.status === 401) {
        throw new Error('The tutor service could not authenticate this request. Please try again later.');
      }
      if (response.status === 413) {
        throw new Error('The total upload is too large. Please remove one or more attachments and try again.');
      }
      if (response.status === 422) {
        throw new Error(detail ? `The request could not be validated: ${detail}` : 'The request could not be validated. Please check your question and attachments.');
      }
      if (response.status === 429) {
        throw new Error(detail || 'The tutor is receiving too many requests. Please wait a moment and try again.');
      }
      if (response.status === 502) {
        throw new Error(detail || 'The tutor is temporarily unavailable. Please try again.');
      }
      console.error('AI tutor request returned an unexpected HTTP response.', {
        status: response.status,
        contentType: response.headers.get('content-type'),
      });
      throw new Error(detail || `The tutor request failed (HTTP ${response.status}). Please try again.`);
    }

    if (!responseObject || typeof responseObject.answer !== 'string') {
      throw new Error('The tutor returned an unexpected response. Please try again.');
    }
    const responseTopics = isRecord(responseObject.topics) ? responseObject.topics : null;
    const responseTiming = isRecord(responseObject.timing_ms) ? responseObject.timing_ms : null;

    return {
      answer: responseObject.answer,
      topics: responseTopics ? {
        book_topics: getStringArray(responseTopics.book_topics),
        pp_topics: getStringArray(responseTopics.pp_topics),
        syllabus_topics: getStringArray(responseTopics.syllabus_topics),
        unit: typeof responseTopics.unit === 'string' ? responseTopics.unit : undefined,
        unit_label: typeof responseTopics.unit_label === 'string' ? responseTopics.unit_label : undefined,
      } : undefined,
      past_paper_sources: getStringArray(responseObject.past_paper_sources),
      seconds: typeof responseObject.seconds === 'number' ? responseObject.seconds : undefined,
      timing_ms: typeof responseTiming?.total === 'number' ? { total: responseTiming.total } : undefined,
    };
  };

  const handleSend = async (
    questionOverride?: string,
    retry?: { messageId: string; files: File[] },
  ) => {
    const question = (questionOverride ?? input).trim();
    const filesToSend = retry?.files ?? attachments;
    const userMessageId = retry?.messageId ?? `u-${Date.now()}`;
    if ((!question && filesToSend.length === 0) || loading || isReplyTyping || !authUser) return;
    if (!SUBJECTS.some(subject => subject.value === activeSubjectValue)) {
      setAttachmentError('Please select a valid subject.');
      return;
    }
    if (filesToSend.length > MAX_FILES) {
      setAttachmentError(`You can attach up to ${MAX_FILES} files.`);
      return;
    }
    const imageCount = filesToSend.filter(file =>
      IMAGE_EXTENSIONS.has(file.name.split('.').pop()?.toLowerCase() || '')
    ).length;
    if (imageCount > MAX_IMAGES) {
      setAttachmentError(`You can attach up to ${MAX_IMAGES} images.`);
      return;
    }
    const wordCount = question ? question.split(/\s+/).filter(Boolean).length : 0;
    if (wordCount > MAX_QUESTION_WORDS) {
      setAttachmentError(`Questions can be up to ${MAX_QUESTION_WORDS.toLocaleString()} words.`);
      return;
    }
    const invalidFile = filesToSend.map(validateAttachment).find(Boolean);
    if (invalidFile) {
      setAttachmentError(invalidFile);
      return;
    }
    setAttachmentError(null);

    // If resending, remove the previous error bubble so the user message stays visible
    if (questionOverride) {
      setMessages(prev => prev.filter(m => !m.isError));
    } else {
      const userMsg: ChatMessage = {
        id: userMessageId,
        role: 'user',
        text: question,
        attachments: filesToSend.map(file => ({
          name: file.name,
          file,
          isImage: isImageAttachment(file),
        })),
      };
      setMessages(prev => [...prev, userMsg]);
      setInput('');
      setAttachments([]);
      scrollToLatestMessage();
    }
    setAttachmentError(null);

    setLoading(true);
    startLoadingPhases(filesToSend);
    const requestGeneration = chatGenerationRef.current;
    const botMsgId = `a-${Date.now()}`;
    let hasStreamedText = false;
    let lastStreamUpdate = 0;
    const showStreamedText = (answerSoFar: string) => {
      // Thrown inside the stream reader, which then stops the request.
      if (requestGeneration !== chatGenerationRef.current) throw new Error('This chat was closed.');
      // Formatting a long answer is slow, so do not redo it for every few letters.
      const now = performance.now();
      if (hasStreamedText && now - lastStreamUpdate < 60) return;
      const text = getShowableAnswer(answerSoFar);
      if (!text.trim()) return;
      lastStreamUpdate = now;
      if (hasStreamedText) {
        setMessages(prev => prev.map(m => (m.id === botMsgId ? { ...m, text } : m)));
        return;
      }
      hasStreamedText = true;
      stopLoadingPhases();
      setLoading(false);
      setMessages(prev => [...prev, { id: botMsgId, role: 'assistant', text, isStreaming: true }]);
    };

    try {
      const conversationContext = getConversationContext(messages, retry?.messageId);
      const shorterConversationContext = getConversationContext(messages, retry?.messageId, 2);
      let activeSessionId = currentSessionId;

      let data: AskResponse;
      try {
        data = await fetchAnswer(question, filesToSend, conversationContext, showStreamedText);
      } catch (error: unknown) {
        const isQuestionTooLong = error instanceof Error && /question is too long/i.test(error.message);
        if (!isQuestionTooLong || shorterConversationContext === conversationContext) throw error;
        data = await fetchAnswer(question, filesToSend, shorterConversationContext, showStreamedText);
      }
      if (requestGeneration !== chatGenerationRef.current) return;

      const answer = data.answer || '';
      if (hasStreamedText) {
        // Stays marked as streaming until it is saved, so the next question joins this chat.
        setMessages(prev => prev.map(m => (m.id === botMsgId ? { ...m, text: answer, response: data } : m)));
      }
      const storedQuestion = question || `Attached files: ${filesToSend.map(file => file.name).join(', ')}`;

      try {
        if (!activeSessionId) {
          const words = question.split(/\s+/);
          const title = words.length > 0 && words[0]
            ? words.slice(0, 5).join(' ') + (words.length > 5 ? '...' : '')
            : `Attachments: ${filesToSend.map(file => file.name).join(', ')}`;
          let newSessionId: string;

          if (import.meta.env.DEV && localStorage.getItem('DEV_MOCK_LOGIN') === 'true') {
            newSessionId = `mock-session-${Date.now()}`;
          } else {
            const { data: sessionData, error: sessionError } = await supabase
              .from('chat_sessions')
              .insert({ user_id: authUser.id, title, subject: activeSubjectValue })
              .select('id')
              .single();

            if (requestGeneration !== chatGenerationRef.current) return;
            if (sessionError || !sessionData) {
              const code = sessionError?.code ? ` (code: ${sessionError.code})` : '';
              const detail = sessionError?.message || 'Unknown database error';
              throw new Error(`Failed to save chat history: ${detail}${code}.`);
            }
            newSessionId = sessionData.id;
          }

          activeSessionId = newSessionId;
          newlyCreatedSessionIdRef.current = newSessionId;
          setCurrentSessionId(newSessionId);
          setSessions(prev => [{
            id: newSessionId,
            title,
            subject: activeSubjectValue,
            created_at: new Date().toISOString(),
          }, ...prev]);
          pendingNavRef.current = { subject: activeSubjectValue, chatId: newSessionId };
          navigate(`/nibras/${activeSubjectValue}/${newSessionId}`);
        }

        const resolvedSessionId = activeSessionId;
        if (!resolvedSessionId) throw new Error('Could not determine the chat session to save.');

        const resolvedAttachmentStorageKey = filesToSend.length
          ? `${authUser.id}:${resolvedSessionId}:${userMessageId}`
          : undefined;
        if (resolvedAttachmentStorageKey) {
          try {
            await storeChatAttachments(resolvedAttachmentStorageKey, filesToSend);
          } catch (error: unknown) {
            const detail = error instanceof Error ? ` ${error.message}` : '';
            setAttachmentError(`Attachments could not be saved on this device.${detail}`);
          }
        }

        if (!(import.meta.env.DEV && localStorage.getItem('DEV_MOCK_LOGIN') === 'true')) {
          const { error: userMessageError } = await supabase.from('chat_messages').insert({
            session_id: resolvedSessionId,
            role: 'user',
            content: storedQuestion,
            metadata: filesToSend.length ? {
              attachmentStorageKey: resolvedAttachmentStorageKey,
              attachments: filesToSend.map(file => ({
                name: file.name,
                isImage: isImageAttachment(file),
              })),
            } : null,
          });
          if (userMessageError) throw userMessageError;

          const { error: assistantMessageError } = await supabase.from('chat_messages').insert({
            session_id: resolvedSessionId,
            role: 'assistant',
            content: answer,
            metadata: data,
          });
          if (assistantMessageError) throw assistantMessageError;
        }
      } catch (error: unknown) {
        if (requestGeneration !== chatGenerationRef.current) return;
        console.error('AI tutor replied, but chat history could not be saved:', error);
        setAttachmentError('Your tutor replied, but this chat could not be saved to history.');
      }

      if (requestGeneration !== chatGenerationRef.current) return;
      if (hasStreamedText) {
        setMessages(prev => prev.map(m => (m.id === botMsgId ? { ...m, isStreaming: false } : m)));
        return;
      }
      const botMsg: ChatMessage = {
        id: botMsgId, role: 'assistant', text: answer,
        response: data, displayedLen: 0,
      };
      setMessages(prev => [...prev, botMsg]);
      startTypewriter(botMsg.id, answer);
    } catch (err: unknown) {
      if (requestGeneration !== chatGenerationRef.current) return;
      const errMsg = err instanceof Error ? err.message : 'Could not reach the server.';
      setMessages(prev => [
        // Drop the unfinished answer; Resend asks for it again.
        ...prev.filter(m => m.id !== botMsgId),
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          text: errMsg,
          isError: true,
          originalQuestion: question,
        },
      ]);
    } finally {
      if (requestGeneration === chatGenerationRef.current) {
        stopLoadingPhases();
        setLoading(false);
      }
    }
  };

  const handleResend = (question: string, originalMessage?: ChatMessage) => {
    handleSend(question, originalMessage ? {
      messageId: originalMessage.id,
      files: originalMessage.attachments?.flatMap(attachment => attachment.file ? [attachment.file] : []) ?? [],
    } : undefined);
  };

  const handleCopyMessage = async (message: ChatMessage) => {
    setCopyErrorMessageId(null);
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard access is unavailable.');
      await navigator.clipboard.writeText(message.text);
      setCopiedMessageId(message.id);
      window.setTimeout(() => {
        setCopiedMessageId(current => current === message.id ? null : current);
      }, 1800);
    } catch {
      setCopiedMessageId(null);
      setCopyErrorMessageId(message.id);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); }
  };

  // Cleanup loading timer on unmount
  useEffect(() => () => { stopLoadingPhases(); }, []);

  const handleAddSection = (subjectValue: string) => {
    if (!activeSections.includes(subjectValue)) {
      const newSections = [...activeSections, subjectValue];
      setActiveSections(newSections);
      localStorage.setItem('ai_chat_sections', JSON.stringify(newSections));
    }
    setActiveSubjectValue(subjectValue);
    setIsAddSectionModalOpen(false);
    handleNewChat(subjectValue);
  };
  
  const handleRemoveSection = (e: React.MouseEvent, subjectValue: string) => {
    e.stopPropagation();
    setConfirmModal({
      open: true,
      message: 'Remove this section from your workspace? Your chats will remain saved in history.',
      onConfirm: async () => {
        setConfirmModal(m => ({ ...m, open: false }));
        const newSections = activeSections.filter(s => s !== subjectValue);
        setActiveSections(newSections);
        localStorage.setItem('ai_chat_sections', JSON.stringify(newSections));

        // Delete all chat sessions for this subject in DB
        await supabase.from('chat_sessions').delete().eq('subject', subjectValue);
        setSessions(prev => prev.filter(s => s.subject !== subjectValue));

        if (activeSubjectValue === subjectValue) {
          if (newSections.length === 0) {
            // Fallback to IG_Phy in sections if everything is removed
            setActiveSections(['IG_Phy']);
            localStorage.setItem('ai_chat_sections', JSON.stringify(['IG_Phy']));
          }
          setActiveSubjectValue(null);
          handleNewChat(null);
        }
      },
    });
  };

  const activeSubject = activeSubjectValue
    ? SUBJECTS.find((s) => s.value === activeSubjectValue) || null
    : null;
  const ActiveSubjectIcon = activeSubject?.icon || History;
  const activeSectionChats = activeSubjectValue
    ? sessions.filter(s => s.subject === activeSubjectValue)
    : sessions;
  const isStartingPage = !activeSubject && !currentSessionId && messages.length === 0;
  const activeSubjectCode = activeSubject ? getSubjectBadgeCode(activeSubject) : undefined;
  const userInitial = (authUser?.email?.[0] || 'U').toUpperCase();

  /* ─── Render ─────────────────────────────────────────── */
  const isAccessLoading = authLoading ||
    (!!authUser && (consentStatus === 'loading' || consentUserId !== authUser?.id));

  if (isAccessLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100">
        <div className="flex flex-col items-center gap-4">
          <Sparkles className="h-8 w-8 text-blue-500 animate-pulse" />
          <p className="text-slate-500 dark:text-slate-400 font-medium">Verifying access...</p>
        </div>
      </div>
    );
  }

  if (!authUser) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100">
        <div className="max-w-md w-full p-8 bg-white dark:bg-slate-800 rounded-2xl shadow-xl border border-slate-100 dark:border-slate-700 text-center">
          <div className="mx-auto w-16 h-16 bg-blue-100 dark:bg-blue-900/30 text-blue-500 dark:text-blue-400 rounded-2xl flex items-center justify-center mb-6">
            <Sparkles size={32} />
          </div>
          <h2 className="text-2xl font-bold mb-3">Sign in required</h2>
          <p className="text-slate-500 dark:text-slate-400 mb-8 leading-relaxed">
            Please sign in to your Learnmates account to use the AI Tutor.
          </p>
          <Link to="/login" state={{ from: location }}>
            <Button className="w-full h-12 text-base font-semibold shadow-md">
              Sign In to Continue
            </Button>
          </Link>
          <div className="mt-6 text-sm text-slate-400">
            <Link to="/" className="hover:text-blue-500 transition-colors">
              Return to home
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (consentStatus !== 'accepted') {
    return (
      <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/70 px-4 py-6 backdrop-blur-sm">
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="nibras-disclosure-title"
          aria-describedby="nibras-disclosure-copy"
          className="nibras-consent-dialog max-h-full w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 text-slate-800 shadow-xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 sm:p-8"
        >
          <div className="mb-5 border-b border-slate-200 pb-5 dark:border-slate-700">
            <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-blue-700 dark:text-blue-300">
              <NibrasIcon className="h-6 w-6 shrink-0" />
              <span>Nibras · AI tutor</span>
            </div>
            <h1 id="nibras-disclosure-title" className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white sm:text-3xl">
              {consentStep === 1 ? 'A message from HAF' : 'Please read before continuing'}
            </h1>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              {consentStep === 1 ? 'The creator of Nibras' : 'Nibras Disclosure & Agreement'}
            </p>
          </div>

          <div id="nibras-disclosure-copy" className="nibras-consent-copy space-y-6 text-base leading-relaxed text-slate-700 dark:text-slate-200 sm:text-lg">
            {consentStep === 1 ? (
              <>
                <div className="bg-blue-50/50 dark:bg-blue-900/20 p-5 rounded-2xl border border-blue-100 dark:border-blue-800/50">
                  <p className="font-medium text-slate-900 dark:text-white mb-2">Message from HAF:</p>
                  <p>
                    Hi there! I&apos;m HAF, the creator of Nibras. Thanks for using Learnmates, and I hope it&apos;s been a good experience so far. I built Nibras to be the ultimate study companion for exam preparation.
                  </p>
                </div>

                <div className="space-y-4">
                  <div className="flex gap-3">
                    <div className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-blue-500" />
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-white">Curriculum Aligned</p>
                      <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400">
                        Nibras is built on past papers, mark schemes, and official specifications. It knows exactly what examiners are looking for.
                      </p>
                    </div>
                  </div>

                  <div className="flex gap-3">
                    <div className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-blue-500" />
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-white">Best Use Cases</p>
                      <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400">
                        It performs best at specific exam tasks: explaining questions, checking your reasoning, or providing MS-aligned answers.
                      </p>
                    </div>
                  </div>

                  <div className="flex gap-3">
                    <div className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-amber-500" />
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-white">Limitations</p>
                      <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400">
                        While powerful, it may be less effective for generating general subject notes. Use it as a tutor, not a textbook.
                      </p>
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <>
                <p>
                  That said, Nibras is still an AI, and like any AI it can get things wrong. If something doesn&apos;t make sense, we advise double-checking it yourself, and please report any issues to us. We&apos;d genuinely rather hear about it.
                </p>
                <p>
                  One more thing, because we think you should know: your chats are stored on our database and may be used to improve Nibras. When we review them, we look at the chat linked to an ID rather than your username, though that ID is linked to your account. Your chats are never shared or sold, and you can delete them anytime.
                </p>
                <p>
                  Thanks for trusting us with your studying. If you&apos;re happy with all this, just hit the button below to agree and carry on.
                </p>
              </>
            )}
          </div>

          {consentStep === 2 && (
            <label className="mt-6 flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm leading-relaxed text-slate-700 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-200">
              <input
                type="checkbox"
                checked={consentChecked}
                onChange={event => setConsentChecked(event.target.checked)}
                disabled={consentStatus !== 'required' || consentSaving}
                className="mt-0.5 h-5 w-5 shrink-0 accent-blue-600"
              />
              <span>I have read and agree to the Nibras disclosure above.</span>
            </label>
          )}

          {consentError && (
            <p role="alert" className="mt-5 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
              {consentError}
            </p>
          )}

          <div className="mt-6 flex flex-col gap-3 border-t border-slate-200 pt-5 dark:border-slate-700 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              {consentStep === 1 ? (
                <Button type="button" variant="outline" asChild>
                  <Link to="/dashboard">
                    <ArrowLeft className="h-4 w-4" />
                    Back to dashboard
                  </Link>
                </Button>
              ) : (
                <Button type="button" variant="outline" onClick={() => setConsentStep(1)}>
                  <ArrowLeft className="h-4 w-4" />
                  Previous
                </Button>
              )}
              {consentStatus === 'error' && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setConsentRetry(retry => retry + 1)}
                >
                  Try again
                </Button>
              )}
            </div>
            {consentStep === 1 ? (
              <Button
                type="button"
                onClick={() => setConsentStep(2)}
                className="min-h-12 px-6 text-base font-semibold"
              >
                Next
                <ArrowRight className="h-4 w-4" />
              </Button>
            ) : (
              <Button
                type="button"
                onClick={acceptNibrasDisclosure}
                disabled={consentStatus !== 'required' || consentSaving || !consentChecked}
                className="min-h-12 px-6 text-base font-semibold"
              >
                {consentSaving ? 'Saving…' : 'I agree and continue'}
              </Button>
            )}
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className={`relative flex h-[calc(100dvh-5rem)] lg:h-[calc(100vh-5rem)] text-slate-900 dark:text-slate-100 overflow-hidden bg-slate-50 dark:bg-[#090f1d] theme-${activeSubject?.theme ?? 'physics'}`}>
      <Seo
        title="Nibras AI Tutor — IGCSE & A Level Help (CAIE, CIE & Edexcel) | Learnmates"
        description="Ask Nibras AI tutor your Cambridge (CAIE / CIE) and Pearson Edexcel IGCSE & A Level Physics, Chemistry, Biology, and Maths questions for step-by-step, mark-scheme-aligned explanations."
        keywords="Learnmates, Nibras, Nibras AI, AI tutor, IGCSE, A Level, CAIE, CIE, Cambridge, Edexcel, Pearson Edexcel, Physics, Chemistry, Biology, Mathematics, past paper help, step-by-step solutions"
        path="/nibras"
      />

      {/* ── Sidebar Overlay (mobile) ── */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/40 dark:bg-black/60 z-30 lg:hidden backdrop-blur-sm"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* ── Left Sidebar: Subject Selector + New Chat + Chat History ── */}
      <aside
        className={`
          fixed inset-y-0 left-0 z-40 flex flex-col w-[272px] shrink-0
          bg-white dark:bg-[#0d1424] border-r border-slate-200 dark:border-slate-800/80
          transform transition-all duration-300 ease-in-out
          lg:relative lg:z-30
          ${sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}
          ${desktopSidebarCollapsed ? 'lg:w-0 lg:overflow-hidden lg:border-r-0 lg:opacity-0' : 'lg:w-[272px] lg:opacity-100'}
        `}
      >
        {/* Top bar: Subject Selector Dropdown + mobile close */}
        <div className="p-3 border-b border-slate-200/80 dark:border-slate-800/70 space-y-2.5 shrink-0">
          <div className="flex items-center gap-2">
            <div ref={subjectMenuRef} className="relative flex-1 min-w-0">
              <button
                type="button"
                onClick={() => setIsSubjectMenuOpen(open => !open)}
                aria-haspopup="menu"
                aria-expanded={isSubjectMenuOpen}
                className="w-full flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-[#131c31] hover:border-blue-400/70 dark:hover:border-blue-500/60 px-3 py-2.5 text-left transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-blue-500/15 text-blue-600 dark:text-blue-400">
                    <ActiveSubjectIcon size={14} />
                  </span>
                  <span className="text-[13px] font-medium text-slate-900 dark:text-slate-100 truncate">
                    {activeSubject
                      ? `${activeSubject.subjectName}${activeSubjectCode ? ` (${activeSubjectCode})` : ''} - ${activeSubject.level}`
                      : 'All Subjects'}
                  </span>
                </div>
                <ChevronDown
                  size={15}
                  className={`shrink-0 text-slate-400 transition-transform duration-200 ${isSubjectMenuOpen ? 'rotate-180' : ''}`}
                />
              </button>

              {/* Subject Switcher Popover */}
              <AnimatePresence>
                {isSubjectMenuOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 4, scale: 0.98 }}
                    transition={{ duration: 0.14 }}
                    role="menu"
                    className="absolute left-0 right-0 top-full mt-2 z-50 rounded-2xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#131c31] shadow-2xl p-1.5"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setIsSubjectMenuOpen(false);
                        handleGoHome();
                      }}
                      className={`w-full flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-medium transition-colors ${
                        !activeSubjectValue
                          ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <History size={14} className="shrink-0" />
                      <span className="truncate">Recent Chats (All)</span>
                    </button>

                    <div className="my-1.5 h-px bg-slate-200/80 dark:bg-slate-700/60" />

                    <div className="max-h-60 overflow-y-auto space-y-0.5 chat-scrollbar">
                      {activeSections.map((val) => {
                        const s = SUBJECTS.find(sub => sub.value === val);
                        if (!s) return null;
                        const Icon = s.icon;
                        const code = getSubjectBadgeCode(s);
                        const isActive = activeSubjectValue === s.value;

                        return (
                          <div key={s.value} className="group flex items-center gap-1">
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setIsSubjectMenuOpen(false);
                                chatGenerationRef.current += 1;
                                pendingNavRef.current = { subject: s.value, chatId: null };
                                setActiveSubjectValue(s.value);
                                setCurrentSessionId(null);
                                setMessages([]);
                                newlyCreatedSessionIdRef.current = null;
                                if (subjectParam !== s.value || chatId) navigate(`/nibras/${s.value}`);
                              }}
                              className={`flex-1 min-w-0 flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-medium transition-colors ${
                                isActive
                                  ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300'
                                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <Icon size={14} className="shrink-0" />
                                <span className="truncate">{s.subjectName}</span>
                              </div>
                              <span className="shrink-0 rounded-md bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                                {code || (s.level === 'IGCSE' ? 'IG' : s.level === 'IAL' ? 'IAL' : 'AL')}
                              </span>
                            </button>
                            {!isActive && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  setIsSubjectMenuOpen(false);
                                  handleRemoveSection(e, s.value);
                                }}
                                aria-label={`Remove ${s.label}`}
                                title={`Remove ${s.label}`}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-all shrink-0"
                              >
                                <X size={12} />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <div className="my-1.5 h-px bg-slate-200/80 dark:bg-slate-700/60" />

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setIsSubjectMenuOpen(false);
                        setSubjectSearch('');
                        setIsAddSectionModalOpen(true);
                      }}
                      className="w-full flex items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/10 transition-colors"
                    >
                      <Plus size={14} />
                      <span>Add a Subject</span>
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <button
              onClick={() => setSidebarOpen(false)}
              className="lg:hidden p-2 rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              aria-label="Close sidebar"
            >
              <X size={18} />
            </button>
          </div>

          {/* Primary + New Chat Button */}
          <motion.div whileHover={{ y: -0.5 }} whileTap={{ scale: 0.98 }} transition={{ type: 'spring', stiffness: 450, damping: 28 }}>
            <button
              type="button"
              onClick={() => {
                if (activeSubjectValue) {
                  handleNewChat();
                } else {
                  const fallback = activeSections[0] || 'A_Phy';
                  setActiveSubjectValue(fallback);
                  handleNewChat(fallback);
                }
              }}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium py-2.5 px-4 shadow-md shadow-blue-600/20 transition-colors"
            >
              <Plus size={16} />
              <span>New Chat</span>
            </button>
          </motion.div>
        </div>

        {/* Chat History Header */}
        <div className="px-4 pt-3.5 pb-2 flex items-center justify-between shrink-0">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            Chat History
          </span>
          {activeSectionChats.length > 0 && (
            <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
              {activeSectionChats.length}
            </span>
          )}
        </div>

        {/* Chat History List */}
        <div className="flex-1 overflow-y-auto px-2.5 pb-3 space-y-0.5 chat-scrollbar">
          {fetchingSessions ? (
            <div className="animate-pulse flex flex-col gap-2 px-1">
              <div className="h-9 bg-slate-200 dark:bg-slate-800/70 rounded-xl w-full" />
              <div className="h-9 bg-slate-200 dark:bg-slate-800/70 rounded-xl w-full" />
              <div className="h-9 bg-slate-200 dark:bg-slate-800/70 rounded-xl w-4/5" />
            </div>
          ) : activeSectionChats.length === 0 ? (
            <div className="text-center py-8 px-3 text-xs text-slate-500 dark:text-slate-400 flex flex-col items-center gap-2">
              <div className="h-9 w-9 rounded-xl bg-slate-100 dark:bg-slate-800/70 flex items-center justify-center text-slate-400">
                <MessageSquare size={16} />
              </div>
              <span>{activeSubject ? `No ${activeSubject.shortLabel} chats yet` : 'No chats yet'}</span>
            </div>
          ) : (
            activeSectionChats.map((s) => {
              const chatSub = SUBJECTS.find(sub => sub.value === s.subject);
              const relativeTime = formatRelativeChatTime(s.created_at);
              const isSelected = currentSessionId === s.id;
              return (
                <button
                  key={s.id}
                  onClick={() => handleLoadSession(s.id)}
                  className={`group relative w-full text-left px-3 py-2 text-[13px] rounded-xl flex items-center justify-between gap-2 transition-colors ${
                    isSelected
                      ? 'bg-blue-50 dark:bg-[#16233d] text-blue-700 dark:text-white font-medium border border-blue-200/80 dark:border-blue-500/30'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200 border border-transparent'
                  }`}
                >
                  {isSelected && (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 top-1/2 -translate-y-1/2 h-5 w-1 rounded-r-full bg-blue-500"
                    />
                  )}
                  <div className="flex items-center gap-2.5 overflow-hidden min-w-0">
                    <MessageSquare
                      size={14}
                      className={`shrink-0 ${
                        isSelected
                          ? 'text-blue-600 dark:text-blue-400'
                          : 'text-slate-400 dark:text-slate-500 group-hover:text-slate-500 dark:group-hover:text-slate-300'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="truncate">{s.title}</div>
                      {!activeSubject && chatSub && (
                        <div className="text-[10px] text-slate-400 dark:text-slate-500 truncate">
                          {chatSub.shortLabel}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="shrink-0 flex items-center">
                    {relativeTime && (
                      <span className="text-[10px] text-slate-400 dark:text-slate-500 tabular-nums group-hover:hidden">
                        {relativeTime.replace(' ago', '')}
                      </span>
                    )}
                    <div
                      onClick={(e) => handleDeleteSession(e, s.id)}
                      className="p-1 rounded-md hidden group-hover:flex focus:flex hover:bg-red-50 dark:hover:bg-red-900/30 transition-all"
                      title="Delete chat"
                    >
                      <Trash2 size={13} className="text-slate-400 hover:text-red-500 dark:hover:text-red-400 transition-colors" />
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Bottom quick action in sidebar */}
        <div className="p-2.5 border-t border-slate-200/80 dark:border-slate-800/70 shrink-0">
          <button
            type="button"
            onClick={() => {
              setSubjectSearch('');
              setIsAddSectionModalOpen(true);
            }}
            className="w-full flex items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700/80 py-2 px-3 text-xs font-medium text-slate-500 dark:text-slate-400 hover:border-blue-400 hover:text-blue-600 dark:hover:border-blue-500/60 dark:hover:text-blue-400 hover:bg-blue-50/50 dark:hover:bg-blue-500/10 transition-colors"
          >
            <Plus size={14} />
            <span>Add Subject</span>
          </button>
        </div>
      </aside>

      {/* ── Main chat area ── */}
      <div className="flex-1 flex flex-col min-w-0 bg-transparent h-full relative z-10">
        {/* Top bar */}
        <header className="h-14 shrink-0 px-3 sm:px-5 border-b border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0d1424] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-[#131c31] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              aria-label="Open sidebar"
            >
              <Menu size={17} />
            </button>
            <button
              type="button"
              onClick={() => setDesktopSidebarCollapsed(c => !c)}
              className="hidden lg:inline-flex p-2 rounded-xl text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
              aria-label={desktopSidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'}
              title={desktopSidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'}
            >
              {desktopSidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
            </button>
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-500/15 border border-blue-400/20 text-blue-600 dark:text-blue-400">
                <NibrasIcon className="h-4 w-4" />
              </span>
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-sm font-semibold text-slate-900 dark:text-white tracking-tight truncate">
                  Nibras
                  <span className="hidden sm:inline text-slate-400 dark:text-slate-500 font-normal"> · </span>
                  <span className="hidden sm:inline font-medium text-slate-700 dark:text-slate-200">AI Study Assistant</span>
                </span>
                <span className="inline-flex items-center rounded-full bg-slate-100 dark:bg-[#162036] px-2.5 py-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700/70 truncate shrink-0">
                  {activeSubject
                    ? `${activeSubject.level} ${activeSubject.subjectName}${activeSubjectCode ? ` (${activeSubjectCode})` : ''}`
                    : 'Recent Chats'}
                </span>
              </div>
            </div>
          </div>
        </header>

        {/* Messages */}
        <div
          ref={messagesContainerRef}
          className="flex-1 overflow-y-auto px-4 sm:px-6 py-6 space-y-5 relative z-10 chat-scrollbar"
        >
          <div className="max-w-4xl mx-auto flex flex-col space-y-5">
            {/* Empty states (Previous Chats / New chat) with cross-fade transitions */}
            <AnimatePresence mode="popLayout" initial={false}>
            {/* Starting page: Previous chats selector only (no subject selected, no chat composer) */}
            {isStartingPage && (
              <motion.div
                key="previous-chats"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.18, ease: 'easeOut' }}
                className="flex flex-col items-center pt-6 sm:pt-10 pb-8"
              >
                <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200/80 dark:border-blue-800/60 text-blue-600 dark:text-blue-400">
                  <NibrasIcon className="h-7 w-7" />
                </div>
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white mb-2 text-center">
                  Previous Chats
                </h1>
                <p className="text-sm sm:text-base text-slate-500 dark:text-slate-400 max-w-md leading-relaxed text-center mb-8">
                  Select a previous conversation to continue, or choose a subject on the left to start a new chat.
                </p>

                <div className="w-full max-w-3xl">
                  {fetchingSessions ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {[0, 1, 2, 3, 4, 5].map((skeleton) => (
                        <div
                          key={skeleton}
                          className="h-28 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse p-4"
                        />
                      ))}
                    </div>
                  ) : sessions.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center flex flex-col items-center gap-3">
                      <div className="h-11 w-11 rounded-2xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-400">
                        <MessageSquare size={20} />
                      </div>
                      <div>
                        <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                          No previous chats yet
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                          Pick a subject from the sidebar on the left to start your first conversation.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {sessions.map((chat) => {
                        const chatSubject = SUBJECTS.find(sub => sub.value === chat.subject) || SUBJECTS[0];
                        const ChatIcon = chatSubject.icon;
                        const relativeTime = formatRelativeChatTime(chat.created_at);

                        return (
                          <div
                            key={chat.id}
                            role="button"
                            tabIndex={0}
                            onClick={() => handleLoadSession(chat.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                void handleLoadSession(chat.id);
                              }
                            }}
                            className="group cursor-pointer text-left rounded-2xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#131b2e] p-4 hover:border-blue-400/70 dark:hover:border-blue-500/60 hover:-translate-y-0.5 transition-all duration-150 flex flex-col justify-between gap-3 shadow-sm"
                          >
                            <div className="flex items-center justify-between gap-2 w-full">
                              <span className="inline-flex items-center gap-1.5 rounded-lg bg-blue-50 dark:bg-blue-500/15 px-2 py-0.5 text-[11px] font-semibold text-blue-700 dark:text-blue-300 border border-blue-100 dark:border-blue-500/25">
                                <ChatIcon size={12} />
                                <span>{chatSubject.shortLabel}</span>
                              </span>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={(e) => handleDeleteSession(e, chat.id)}
                                  aria-label={`Delete ${chat.title}`}
                                  title="Delete chat"
                                  className="p-1 rounded-md opacity-0 group-hover:opacity-100 focus:opacity-100 text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30 transition-all"
                                >
                                  <Trash2 size={13} />
                                </button>
                                <ArrowUpRight
                                  size={14}
                                  className="text-slate-300 dark:text-slate-600 group-hover:text-blue-500 dark:group-hover:text-blue-400 transition-colors shrink-0"
                                />
                              </div>
                            </div>
                            <p className="text-sm font-medium text-slate-800 dark:text-slate-100 line-clamp-2 leading-snug">
                              {chat.title}
                            </p>
                            <div className="flex items-center gap-1 text-[11px] text-slate-400 dark:text-slate-500">
                              <Clock size={11} />
                              <span>{relativeTime || 'Saved chat'}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </motion.div>
            )}

            {/* Subject selected, new chat empty state */}
            {activeSubject && messages.length === 0 && !loading && (
              <motion.div
                key={`new-chat-${activeSubjectValue}`}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.18, ease: 'easeOut' }}
                className="flex flex-col items-center pt-6 sm:pt-12 pb-6"
              >
                <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200/80 dark:border-blue-800/60 text-blue-600 dark:text-blue-400">
                  <ActiveSubjectIcon className="h-7 w-7" />
                </div>
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white mb-2 text-center">
                  {activeSubject.label}
                </h1>
                <p className="text-sm sm:text-base text-slate-500 dark:text-slate-400 max-w-lg leading-relaxed text-center mb-8">
                  Ask questions, check your working, and get mark-scheme aligned help for the{' '}
                  {activeSubject.level === 'IAL' ? 'Edexcel International A Level' : `Cambridge ${activeSubject.level === 'A-Level' ? 'A Level' : activeSubject.level}`}{' '}
                  {activeSubject.subjectName} syllabus.
                </p>

                {/* Quick Starter Prompts */}
                <div className="w-full max-w-3xl">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-2.5 px-1">
                    Try asking
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {STARTER_PROMPTS.map((item) => (
                      <motion.button
                        key={item.title}
                        type="button"
                        onClick={() => {
                          setInput(item.prompt);
                          textareaRef.current?.focus();
                        }}
                        whileHover={{ y: -2 }}
                        whileTap={{ scale: 0.98 }}
                        transition={{ type: 'spring', stiffness: 420, damping: 26 }}
                        className="text-left rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#131b2e] px-3.5 py-3 hover:border-blue-400/70 dark:hover:border-blue-500/60 transition-colors group shadow-sm"
                      >
                        <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                          {item.title}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {item.prompt}…
                        </div>
                      </motion.button>
                    ))}
                  </div>
                </div>
              </motion.div>
            )}
            </AnimatePresence>

            {/* Messages list */}
            <AnimatePresence>
              {messages.map((msg) => {
                const isBot = msg.role === 'assistant';
                const isTyping = isBot
                  && (msg.isStreaming || (msg.displayedLen !== undefined && msg.displayedLen < msg.text.length));
                const visibleText =
                  isBot && msg.displayedLen !== undefined ? msg.text.slice(0, msg.displayedLen) : msg.text;
                const formattedAnswer = isBot && !msg.isError ? formatAnswer(visibleText) : null;
                const answerParts = formattedAnswer?.html.split(/(%%PAST_PAPER_\d+%%|JSXGRAPHPLACEHOLDER\d+END)/g) || [];
                const responseSeconds = msg.response?.seconds
                  ?? (msg.response?.timing_ms?.total === undefined ? undefined : msg.response.timing_ms.total / 1000);

                return (
                  <motion.div
                    key={msg.id}
                    variants={msgVariants}
                    initial="hidden"
                    animate="visible"
                    className={`flex items-start gap-3 ${msg.role === 'user' ? 'flex-row-reverse' : ''}`}
                  >
                    {/* Avatar */}
                    <div
                      className={isBot
                          ? 'flex-shrink-0 mt-0.5 flex h-8 w-8 items-center justify-center rounded-xl bg-blue-500/15 border border-blue-400/20 text-xs font-bold theme-avatar'
                          : avatarUrl
                          ? 'flex-shrink-0 mt-0.5 h-8 w-8 rounded-full flex items-center justify-center text-xs font-bold overflow-hidden bg-transparent ring-2 ring-slate-200 dark:ring-slate-700/80'
                          : 'flex-shrink-0 mt-0.5 h-8 w-8 rounded-full flex items-center justify-center text-xs font-semibold overflow-hidden bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 border border-indigo-400/30'}
                    >
                      {isBot ? (
                        <NibrasIcon className="h-5 w-5 theme-icon" />
                      ) : avatarUrl ? (
                        <img src={avatarUrl} alt="You" className="w-full h-full object-cover" />
                      ) : (
                        <span>{userInitial}</span>
                      )}
                    </div>

                    {/* Bubble + meta */}
                    <div className={`flex flex-col gap-1.5 min-w-0 ${isBot ? 'max-w-[90%] sm:max-w-[84%] items-start' : 'max-w-[85%] sm:max-w-[72%] items-end'}`}>
                      {!isBot && !!msg.attachments?.length && (
                        <div className="flex max-w-full flex-wrap justify-end gap-2">
                          {msg.attachments.map((attachment, index) => (
                            attachment.isImage && attachment.file ? (
                              <ImageAttachmentPreview
                                key={`${attachment.name}-${index}`}
                                file={attachment.file}
                                onExpand={setExpandedImage}
                                className="h-20 w-20 cursor-zoom-in"
                              />
                            ) : (
                              <div
                                key={`${attachment.name}-${index}`}
                                title={attachment.name}
                                className="inline-flex max-w-40 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600 shadow-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                              >
                                {attachment.isImage
                                  ? <ImagePlus size={18} className="shrink-0 text-blue-500" aria-hidden="true" />
                                  : <FileText size={18} className="shrink-0 text-red-500" aria-hidden="true" />}
                                <span className="truncate">{attachment.name}</span>
                              </div>
                            )
                          ))}
                        </div>
                      )}
                      <div
                        className={`rounded-2xl text-sm leading-relaxed ${
                          isBot
                            ? 'w-full bg-white dark:bg-[#131b2e] border border-slate-200 dark:border-slate-700/60 px-5 py-4 rounded-tl-sm shadow-sm'
                            : 'bg-blue-600 text-white px-4 sm:px-5 py-3 rounded-tr-sm shadow-md shadow-blue-950/20'
                        }`}
                      >
                        {isBot ? (
                          <div className="ai-answer-content text-slate-800 dark:text-slate-200">
                            {msg.isError ? (
                              <div className="flex flex-col gap-2">
                                <span className="text-red-500 dark:text-red-400 text-sm flex items-center gap-1.5">⚠️ {msg.text}</span>
                                <button
                                  onClick={() => {
                                    const originalMessage = [...messages].reverse().find(message =>
                                      message.role === 'user' && message.text === msg.originalQuestion);
                                    if (msg.originalQuestion) handleResend(msg.originalQuestion, originalMessage);
                                  }}
                                  className="self-start flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-blue-50 dark:hover:bg-blue-900/30 hover:text-blue-600 dark:hover:text-blue-400 border border-slate-200 dark:border-slate-700 transition-colors"
                                >
                                  ↩ Resend
                                </button>
                              </div>
                            ) : (
                              <>
                                {msg.response?.topics?.unit_label && (
                                  <div className="mb-3 inline-flex max-w-full items-center rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-medium text-blue-700 dark:border-blue-900/70 dark:bg-blue-950/40 dark:text-blue-300">
                                    {msg.response.topics.unit && (
                                      <span className="sm:hidden">{msg.response.topics.unit}</span>
                                    )}
                                    <span className={msg.response.topics.unit ? 'hidden sm:inline' : ''}>
                                      {msg.response.topics.unit_label}
                                    </span>
                                  </div>
                                )}
                                {answerParts.map((part, partIndex) => {
                                  const jsxGraphMatch = part.match(/^JSXGRAPHPLACEHOLDER(\d+)END$/);
                                  if (jsxGraphMatch && formattedAnswer) {
                                    const block = formattedAnswer.jsxGraphBlocks[Number(jsxGraphMatch[1])];
                                    if (!block) return null;
                                    return (
                                      <TopicalJsxGraphBlock
                                        key={`${msg.id}-jsxgraph-${jsxGraphMatch[1]}`}
                                        code={block.code}
                                        title={block.title}
                                      />
                                    );
                                  }
                                  const paperMatch = part.match(/^%%PAST_PAPER_(\d+)%%$/);
                                  if (paperMatch && formattedAnswer) {
                                    const paper = getPastPaperDocument(
                                      activeSubjectValue || activeSubject?.value || 'A_Phy',
                                      formattedAnswer.pastPaperPaths[Number(paperMatch[1])],
                                    );
                                    if (!paper) return null;
                                    const paperFileName = paper.name.split('/').pop() || paper.name;
                                    const paperDisplayName = getPastPaperDisplayName(paper.name);
                                    const hasQuestionMarker = /(?:^|[_\s])Q\d*(?=\.pdf$)/i.test(paperFileName);
                                    const markSchemePath = hasQuestionMarker
                                      ? deriveMarkSchemeUrl(paper.questionPath)
                                      : null;
                                    const paperViewKey = `${msg.id}:${paper.questionPath}`;
                                    const isExpanded = pastPaperExpanded[paperViewKey] === true;
                                    const showingMarkScheme = !!markSchemePath && markSchemeVisible[paperViewKey] === true;

                                    return (
                                      <React.Fragment key={`${msg.id}-paper-${paperMatch[1]}`}>
                                        {isExpanded ? (
                                          <div className="my-2 min-w-0 overflow-hidden rounded-xl border border-blue-200 bg-white shadow-sm dark:border-blue-900 dark:bg-slate-900">
                                            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-blue-100 bg-blue-50/70 px-3 py-2 dark:border-blue-900/70 dark:bg-blue-950/30">
                                              <button
                                                type="button"
                                                onClick={() => setPastPaperExpanded(previous => ({
                                                  ...previous,
                                                  [paperViewKey]: false,
                                                }))}
                                                aria-expanded={isExpanded}
                                                className="min-w-0 max-w-full break-words text-left text-sm font-semibold text-blue-700 underline decoration-blue-300 underline-offset-2 hover:text-blue-900 dark:text-blue-300 dark:decoration-blue-700 dark:hover:text-blue-200"
                                              >
                                                {paperDisplayName}
                                              </button>
                                              {markSchemePath && (
                                                <button
                                                  type="button"
                                                  onClick={() => setMarkSchemeVisible(previous => ({
                                                    ...previous,
                                                    [paperViewKey]: !previous[paperViewKey],
                                                  }))}
                                                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                                                >
                                                  {showingMarkScheme ? 'View question paper' : 'View mark scheme'}
                                                </button>
                                              )}
                                            </div>
                                            <div className="aspect-[3/4] max-h-[65vh] w-full overflow-hidden bg-white dark:bg-slate-900">
                                              <div className="h-full min-w-0">
                                                <UniversalDocumentViewer
                                                  key={showingMarkScheme ? markSchemePath : paper.questionPath}
                                                  mode="inline"
                                                  pdfUrl={showingMarkScheme && markSchemePath ? markSchemePath : paper.questionPath}
                                                  fileName={showingMarkScheme
                                                    ? paperFileName.replace(/Q(?=\d)/i, 'MS')
                                                    : paperFileName}
                                                  readOnly
                                                />
                                              </div>
                                            </div>
                                          </div>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() => setPastPaperExpanded(previous => ({
                                              ...previous,
                                              [paperViewKey]: true,
                                            }))}
                                            aria-expanded={false}
                                            className="inline max-w-full break-words rounded bg-blue-50 px-1.5 py-0.5 text-left text-sm font-medium text-blue-700 underline decoration-blue-300 underline-offset-2 transition-colors hover:bg-blue-100 dark:bg-blue-950/40 dark:text-blue-300 dark:decoration-blue-700 dark:hover:bg-blue-900/50"
                                          >
                                            {paperDisplayName}
                                          </button>
                                        )}
                                      </React.Fragment>
                                    );
                                  }
                                  if (!part) return null;
                                  return (
                                    <span
                                      key={`${msg.id}-text-${partIndex}`}
                                      className="contents"
                                      dangerouslySetInnerHTML={{ __html: part }}
                                    />
                                  );
                                })}
                                {isTyping && <span className="ai-cursor" />}
                              </>
                            )}
                          </div>
                        ) : (
                          msg.text && <span>{msg.text}</span>
                        )}
                      </div>

                      <div className={`flex items-center gap-3 px-1 ${isBot ? 'self-start' : 'self-end'}`}>
                        <button
                          type="button"
                          onClick={() => handleCopyMessage(msg)}
                          aria-label={copiedMessageId === msg.id ? 'Message copied' : 'Copy message'}
                          title={copiedMessageId === msg.id ? 'Copied' : 'Copy message'}
                          className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                        >
                          {copiedMessageId === msg.id
                            ? <Check size={13} className="text-emerald-500" aria-hidden="true" />
                            : <Copy size={13} aria-hidden="true" />}
                        </button>
                        {isBot && msg.response && !isTyping && responseSeconds !== undefined && (
                          <span className="flex items-center gap-1 text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                            <Clock size={11} />
                            {responseSeconds.toFixed(1)}s
                          </span>
                        )}
                        {copyErrorMessageId === msg.id && (
                          <span role="status" className="text-xs text-red-500">Could not copy message.</span>
                        )}
                      </div>
                    </div>
                  </motion.div>
                );
              })}
            </AnimatePresence>

            {/* Thinking indicator */}
            {loading && (
              <motion.div variants={msgVariants} initial="hidden" animate="visible" className="flex gap-3">
                <div className="flex-shrink-0 mt-0.5 flex h-8 w-8 items-center justify-center rounded-xl bg-blue-500/15 border border-blue-400/20 theme-avatar">
                   <NibrasAnimatedMark className="h-5 w-5" />
                </div>
                <div className="rounded-2xl rounded-tl-sm px-4 py-3 bg-white dark:bg-[#131b2e] border border-slate-200 dark:border-slate-700/60 flex items-center gap-3 shadow-sm">
                  <motion.span
                    key={loadingPhase}
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.35 }}
                    className="text-sm text-slate-500 dark:text-slate-400 italic animate-pulse"
                  >
                    {activeLoadingPhases[loadingPhase] ?? LOADING_PHASES[0]}
                  </motion.span>
                </div>
              </motion.div>
            )}

            {/* Long chat warning */}
            {messages.filter(m => m.role === 'assistant').length >= 4 && !loading && (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex justify-center mt-2 pb-4">
                <div className="bg-slate-50 dark:bg-slate-800/50 text-slate-600 dark:text-slate-400 text-xs px-4 py-2.5 rounded-full border border-slate-200 dark:border-slate-700 flex items-center gap-2 shadow-sm">
                  <Sparkles size={14} className="opacity-70" />
                  <span>For best results, start a new chat. Fresh conversations keep the AI focused and accurate—longer chats can lose context over time.</span>
                  <button onClick={() => handleNewChat()} className="font-semibold underline ml-1 hover:text-slate-900 dark:hover:text-slate-200 transition-colors">New Chat</button>
                </div>
              </motion.div>
            )}

          </div>
        </div>

        {/* ── Input area (only when a subject is selected) ── */}
        {activeSubject && (
        <div className="shrink-0 px-3 sm:px-6 pb-3 w-full relative z-10 bg-gradient-to-t from-slate-50 via-slate-50 to-slate-50/80 dark:from-[#090f1d] dark:via-[#090f1d] dark:to-[#090f1d]/80 pt-3">
          <div className={`max-w-4xl mx-auto border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#131c31] px-3 sm:px-4 py-1.5 transition-all shadow-lg shadow-slate-900/5 dark:shadow-black/30 focus-within:border-blue-500/70 dark:focus-within:border-blue-500/70 focus-within:ring-4 focus-within:ring-blue-500/15 ${attachments.length > 0 || input.includes('\n') ? 'rounded-2xl' : 'rounded-full'}`}>
            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-2 pb-2 pt-1">
                {attachments.map((file, index) => (
                  isImageAttachment(file) ? (
                    <span key={`${file.name}-${file.lastModified}-${index}`} className="group relative">
                      <ImageAttachmentPreview file={file} />
                      <button
                        type="button"
                        onClick={() => setAttachments(previous => previous.filter((_, fileIndex) => fileIndex !== index))}
                        className="absolute -right-1.5 -top-1.5 rounded-full bg-slate-900 p-1 text-white opacity-0 shadow transition-opacity group-hover:opacity-100 focus:opacity-100 disabled:opacity-40"
                        aria-label={`Remove ${file.name}`}
                      >
                        <X size={12} />
                      </button>
                    </span>
                  ) : (
                    <span
                      key={`${file.name}-${file.lastModified}-${index}`}
                      title={file.name}
                      className="group relative inline-flex w-24 flex-col items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-2 text-center text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                    >
                      <FileText size={24} className="text-red-500 dark:text-red-400" aria-hidden="true" />
                      <span className="w-full truncate" title={file.name}>{file.name}</span>
                      <button
                        type="button"
                        onClick={() => setAttachments(previous => previous.filter((_, fileIndex) => fileIndex !== index))}
                        className="absolute -right-1.5 -top-1.5 rounded-full bg-slate-900 p-1 text-white opacity-0 shadow transition-opacity group-hover:opacity-100 focus:opacity-100 disabled:opacity-40"
                        aria-label={`Remove ${file.name}`}
                      >
                        <X size={12} />
                      </button>
                    </span>
                  )
                ))}
              </div>
            )}
            {attachments.some(isImageAttachment) && (
              <p className="pb-2 text-xs text-slate-500 dark:text-slate-400">
                Images: {attachments.filter(isImageAttachment).length}/{MAX_IMAGES} · 5 MB max each
              </p>
            )}
            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pdf,.docx,.txt,.md,.csv,.json,.tsv"
                onChange={handleAttachmentSelection}
                className="sr-only"
                aria-label="Choose documents"
              />
              <input
                ref={imageInputRef}
                type="file"
                multiple
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={handleAttachmentSelection}
                className="sr-only"
                aria-label="Choose images"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={attachments.length >= MAX_FILES}
                className="flex-shrink-0 h-9 w-9 rounded-full flex items-center justify-center text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                aria-label="Attach files"
                title="Attach files"
              >
                <Paperclip size={18} />
              </button>
              <button
                type="button"
                onClick={() => imageInputRef.current?.click()}
                disabled={attachments.length >= MAX_FILES || attachments.filter(file =>
                  IMAGE_EXTENSIONS.has(file.name.split('.').pop()?.toLowerCase() || '')
                ).length >= MAX_IMAGES}
                className="flex-shrink-0 h-9 w-9 rounded-full flex items-center justify-center text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                aria-label="Attach images"
                title={`Attach images (up to ${MAX_IMAGES}, 5 MB each)`}
              >
                <ImagePlus size={18} />
              </button>
              {activeSubject.level === 'IAL' && isIalSubject(activeSubject.value) && (
                <div ref={unitMenuRef} className="relative flex-shrink-0">
                  <button
                    id="nibras-ial-unit"
                    type="button"
                    aria-label="Edexcel unit filter"
                    aria-haspopup="menu"
                    aria-expanded={isUnitMenuOpen}
                    title="Filter by unit"
                    onClick={() => setIsUnitMenuOpen(open => !open)}
                    className="flex w-20 items-center justify-between gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-left text-xs text-slate-700 outline-none transition-colors focus:border-blue-400 focus:ring-2 focus:ring-blue-500/10 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 sm:w-28 sm:px-2.5 sm:gap-2"
                  >
                    <span>{selectedUnit || 'All units'}</span>
                    <ChevronDown
                      size={14}
                      aria-hidden="true"
                      className={`shrink-0 text-slate-400 transition-transform ${isUnitMenuOpen ? 'rotate-180' : ''}`}
                    />
                  </button>
                  {isUnitMenuOpen && (
                    <div
                      role="menu"
                      aria-labelledby="nibras-ial-unit"
                      className="absolute bottom-full left-0 z-30 mb-2 w-20 overflow-hidden rounded-lg border border-slate-200 bg-white p-1 shadow-xl dark:border-slate-700 dark:bg-slate-800 sm:w-28"
                    >
                      <button
                        type="button"
                        role="menuitemradio"
                        aria-checked={!selectedUnit}
                        onClick={() => {
                          setSelectedUnit('');
                          setIsUnitMenuOpen(false);
                        }}
                        className={`w-full rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-slate-100 dark:hover:bg-slate-700 ${!selectedUnit ? 'font-semibold text-blue-600 dark:text-blue-400' : 'text-slate-700 dark:text-slate-200'}`}
                      >
                        All units
                      </button>
                      {IAL_UNITS[activeSubject.value]
                        .filter(unit => unit.value !== 'U3' && unit.value !== 'U6')
                        .map(unit => (
                          <button
                            key={unit.value}
                            type="button"
                            role="menuitemradio"
                            aria-checked={selectedUnit === unit.value}
                            aria-label={unit.label}
                            title={unit.label}
                            onClick={() => {
                              setSelectedUnit(unit.value);
                              setIsUnitMenuOpen(false);
                            }}
                            className={`w-full rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-slate-100 dark:hover:bg-slate-700 ${selectedUnit === unit.value ? 'font-semibold text-blue-600 dark:text-blue-400' : 'text-slate-700 dark:text-slate-200'}`}
                          >
                            {unit.value}
                          </button>
                        ))}
                    </div>
                  )}
                </div>
              )}
              <textarea
                ref={textareaRef}
                className="flex-1 resize-none bg-transparent border-0 px-0 py-2 text-sm leading-relaxed text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 outline-none focus:ring-0"
                rows={1}
                placeholder={`Ask about ${activeSubject.label}…`}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                onPaste={handlePaste}
                style={{ maxHeight: '120px', overflowY: 'auto' }}
              />
              <button
                type="button"
                onClick={() => handleSend()}
                disabled={loading || isReplyTyping || (!input.trim() && attachments.length === 0)}
                className="flex-shrink-0 h-9 w-9 rounded-full flex items-center justify-center bg-blue-600 hover:bg-blue-500 text-white shadow-md shadow-blue-600/25 disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-400 dark:disabled:text-slate-600 disabled:shadow-none disabled:cursor-not-allowed transition-all duration-200"
                aria-label="Send"
                title="Send message"
              >
                <Send size={16} />
              </button>
            </div>
            {attachmentError && (
              <p role="alert" className="pt-2 text-xs text-red-500 dark:text-red-400">{attachmentError}</p>
            )}
          </div>
          <div className="max-w-4xl mx-auto mt-1.5 text-center">
            {authUser && (
              <NibrasUsageIndicator
                usage={nibrasUsage.usage}
                loading={nibrasUsage.loading}
                error={nibrasUsage.error}
                onRetry={() => void nibrasUsage.refresh()}
              />
            )}
            <p className="text-[10px] text-slate-400 dark:text-slate-500">
              AI Tutor can make mistakes. Check important information.
            </p>
          </div>
        </div>
        )}
      </div>

      {expandedImage && (
        <ExpandedImageDialog file={expandedImage} onClose={() => setExpandedImage(null)} />
      )}

      {/* ── Custom Confirm Modal ── */}
      <AnimatePresence>
        {confirmModal.open && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-black/40 backdrop-blur-sm"
              onClick={() => setConfirmModal(m => ({ ...m, open: false }))}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.92, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.92, y: 12 }}
              transition={{ type: 'spring', stiffness: 400, damping: 28 }}
              className="relative w-full max-w-sm bg-white dark:bg-slate-900 rounded-2xl shadow-lg overflow-hidden border border-slate-200 dark:border-slate-800 p-6"
            >
              <div className="flex flex-col items-center text-center gap-4">
                <div className="w-12 h-12 rounded-full bg-red-100 dark:bg-red-900/30 flex items-center justify-center">
                  <Trash2 size={22} className="text-red-500 dark:text-red-400" />
                </div>
                <p className="text-slate-700 dark:text-slate-300 text-sm leading-relaxed">{confirmModal.message}</p>
                <div className="flex gap-3 w-full mt-1">
                  <button
                    onClick={() => setConfirmModal(m => ({ ...m, open: false }))}
                    className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={confirmModal.onConfirm}
                    className="flex-1 py-2.5 rounded-xl bg-red-500 hover:bg-red-600 text-sm font-semibold text-white transition-colors shadow-sm"
                  >
                    Delete
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ── Add Subject Modal (inspired by floating selector card) ── */}
      <AnimatePresence>
        {isAddSectionModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-black/50 backdrop-blur-sm"
              onClick={() => setIsAddSectionModalOpen(false)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              transition={{ duration: 0.16 }}
              className="relative w-full max-w-md bg-white dark:bg-[#131c31] rounded-2xl shadow-2xl overflow-hidden border border-slate-200 dark:border-slate-700/80"
            >
              <div className="p-5">
                <div className="flex justify-between items-center mb-4">
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white">Add a Subject</h3>
                  <button
                    onClick={() => setIsAddSectionModalOpen(false)}
                    className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
                    aria-label="Close Add Subject modal"
                  >
                    <X size={17} />
                  </button>
                </div>

                {/* Board toggle */}
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-[#0d1424] border border-slate-200/80 dark:border-slate-800 mb-3">
                  {([
                    { value: 'cambridge', label: 'Cambridge' },
                    { value: 'edexcel', label: 'Edexcel' },
                  ] as const).map(board => (
                    <button
                      key={board.value}
                      type="button"
                      onClick={() => setSelectedBoard(board.value)}
                      aria-pressed={selectedBoard === board.value}
                      className={`rounded-lg py-1.5 text-xs font-semibold transition-all ${
                        selectedBoard === board.value
                          ? 'bg-white dark:bg-[#1b2742] text-blue-600 dark:text-blue-300 shadow-sm'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                      }`}
                    >
                      {board.label}
                    </button>
                  ))}
                </div>

                {/* Subject list with qualification codes */}
                <div className="space-y-1 max-h-64 overflow-y-auto chat-scrollbar pr-0.5 mb-3">
                  {SUBJECTS.filter(subject => {
                    const matchesBoard = selectedBoard === 'edexcel' ? subject.level === 'IAL' : subject.level !== 'IAL';
                    if (!matchesBoard) return false;
                    const q = subjectSearch.trim().toLowerCase();
                    if (!q) return true;
                    const code = getSubjectQualificationCode(
                      subject.level === 'IGCSE' ? 'igcse' : 'a-level',
                      selectedBoard,
                      subject.subjectName,
                    ) || '';
                    return (
                      subject.label.toLowerCase().includes(q) ||
                      subject.subjectName.toLowerCase().includes(q) ||
                      code.toLowerCase().includes(q)
                    );
                  }).map((s) => {
                    const isAdded = activeSections.includes(s.value);
                    const Icon = s.icon;
                    const subjectCode = getSubjectQualificationCode(
                      s.level === 'IGCSE' ? 'igcse' : 'a-level',
                      selectedBoard,
                      s.subjectName,
                    );
                    return (
                      <button
                        key={s.value}
                        type="button"
                        onClick={() => handleAddSection(s.value)}
                        disabled={isAdded}
                        className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl border text-left transition-colors ${
                          isAdded
                            ? 'bg-slate-50 dark:bg-[#0f172a]/50 border-slate-200/70 dark:border-slate-800/70 opacity-65 cursor-not-allowed'
                            : 'bg-transparent border-transparent hover:bg-slate-100 dark:hover:bg-[#1a2540] hover:border-slate-200 dark:hover:border-slate-700/70 cursor-pointer'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                              isAdded
                                ? 'bg-blue-600 border-blue-600 text-white'
                                : 'border-slate-300 dark:border-slate-600 text-slate-400'
                            }`}
                          >
                            {isAdded ? <Check size={12} /> : <Icon size={12} />}
                          </span>
                          <div className="min-w-0">
                            <span className="text-[13px] font-medium text-slate-800 dark:text-slate-100 truncate block">
                              {s.subjectName}
                              {subjectCode ? ` (${subjectCode})` : ''}
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              {s.level}
                            </span>
                          </div>
                        </div>
                        <span className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                          isAdded
                            ? 'bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-300'
                            : 'bg-slate-100 dark:bg-[#0d1424] text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700/60'
                        }`}>
                          {isAdded ? 'Added' : (subjectCode || s.level)}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Search input */}
                <div className="relative">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                  <input
                    type="text"
                    value={subjectSearch}
                    onChange={(e) => setSubjectSearch(e.target.value)}
                    placeholder="Search subjects..."
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-[#0d1424] pl-9 pr-3 py-2 text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15"
                  />
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default AiChat;
