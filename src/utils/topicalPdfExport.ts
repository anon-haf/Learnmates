// topicalPdfExport.ts - Full version with R2 support
import { PDFDocument, rgb, StandardFonts, PDFFont, PDFPage, PDFEmbeddedPage } from 'pdf-lib';
import { Question } from '../components/TopicalQuiz';
import { fetchR2AsBlobUrl, resolveFromR2, getAssetAuthHeaders } from '../utils/r2Utils';
import { commitDownloadAward, logDownload, formatPaperOrTopicalUrl } from './awardDownloadXP';
import { topicalConfigs } from '../pages/topicalpagesdata';
import { embedVisiblePage } from './pdfContentCrop';
import {
  prependCambridgeChemSectionBToPdfBytes,
  shouldPrependCambridgeChemSectionB,
} from './cambridgeChemSectionB';
import { PERIODIC_TABLE_URL, isCambridgeAlevelPhysics, getAlevelPhysicsDataSheetUrls, shouldAppendPeriodicTable, addReferencePagesAsA4, insertReferencePagesAsA4, getExportMathFormulaSheetUrl } from './referenceSheets';
import { formatDifficultyLabel } from './topicalHelpers';

export type ExportType = 'questions' | 'markschemes';

export interface ExportFilters {
  papers?: number[];
  years?: number[];
  order?: string;
  strict?: boolean;
  questionType?: 'all' | 'mcq' | 'theory';
  limit?: string;
  months?: string[];
  variants?: number[];
  difficulties?: number[];
}

export interface ExportProgress {
  current: number;
  total: number;
}

// Helper function to check if URL is an R2 asset
const isR2Asset = (url: string): boolean => {
  return url.includes('assets.learnmates.org') ||
    url.includes('/Questions/') ||
    url.includes('/questions/') ||
    url.includes('/topicals/') ||
    url.includes('topicals/') ||
    url.includes('Questions/');
};

// Helper function to fetch file as ArrayBuffer with R2 support
// Helper function to fetch file as ArrayBuffer with R2 support
const fetchFileAsArrayBuffer = async (url: string): Promise<ArrayBuffer | null> => {
  try {
    console.log(`[PDF Export] Fetching: ${url}`);

    // Check if this is an R2 asset
    if (isR2Asset(url)) {
      // Use the same approach as MediaViewer - fetch via blob URL
      let r2Url = url;

      // If it's a relative path, resolve it via r2Utils (never construct the
      // URL by hand here — the bucket is private, r2Utils is the single
      // source of truth for how asset URLs are built).
      if (!url.startsWith('http')) {
        const resolved = await resolveFromR2(url);
        if (!resolved) {
          console.error(`[PDF Export] Could not resolve R2 URL for: ${url}`);
          return null;
        }
        r2Url = resolved;
      }

      // If the URL is still on www.learnmates.org, convert it to assets.learnmates.org
      if (r2Url.includes('www.learnmates.org') || r2Url.includes('learnmates.org')) {
        // Extract the path from the URL
        const urlObj = new URL(r2Url);
        r2Url = `https://assets.learnmates.org${urlObj.pathname}`;
        console.log(`[PDF Export] Converted to assets URL: ${r2Url}`);
      }

      console.log(`[PDF Export] Using R2 URL: ${r2Url}`);

      // Try blob URL approach (same as MediaViewer)
      const blobUrl = await fetchR2AsBlobUrl(r2Url);
      if (blobUrl) {
        try {
          const response = await fetch(blobUrl);
          if (response.ok) {
            const contentType = response.headers.get('content-type') || '';

            // Check if we got HTML instead of a file
            if (contentType.includes('text/html') || contentType.includes('text/plain')) {
              console.warn(`[PDF Export] Received HTML instead of file from blob URL`);
              // Try direct fetch as fallback
              const directResponse = await fetch(r2Url, {
                mode: 'cors',
                headers: {
                  'Accept': 'application/pdf,image/*,*/*',
                  ...getAssetAuthHeaders(),
                },
              });
              if (directResponse.ok) {
                const directContentType = directResponse.headers.get('content-type') || '';
                if (!directContentType.includes('text/html')) {
                  const arrayBuffer = await directResponse.arrayBuffer();
                  if (arrayBuffer.byteLength > 0) {
                    console.log(`[PDF Export] Successfully fetched ${arrayBuffer.byteLength} bytes via direct fetch`);
                    return arrayBuffer;
                  }
                }
              }
              return null;
            }

            const arrayBuffer = await response.arrayBuffer();
            if (arrayBuffer.byteLength === 0) {
              console.warn(`[PDF Export] Empty response from blob URL`);
              return null;
            }

            console.log(`[PDF Export] Successfully fetched ${arrayBuffer.byteLength} bytes via blob URL`);
            return arrayBuffer;
          }
        } catch (err) {
          console.warn('[PDF Export] Blob URL fetch failed:', err);
        } finally {
          if (blobUrl) URL.revokeObjectURL(blobUrl);
        }
      }

      // Fallback: direct fetch with proper headers
      try {
        const directResponse = await fetch(r2Url, {
          mode: 'cors',
          headers: {
            'Accept': 'application/pdf,image/*,*/*',
            ...getAssetAuthHeaders(),
          },
        });

        if (directResponse.ok) {
          const directContentType = directResponse.headers.get('content-type') || '';

          // Check if we got HTML instead of a file
          if (directContentType.includes('text/html') || directContentType.includes('text/plain')) {
            console.warn(`[PDF Export] Received HTML instead of file from direct fetch: ${r2Url}`);
            return null;
          }

          const arrayBuffer = await directResponse.arrayBuffer();
          if (arrayBuffer.byteLength > 0) {
            console.log(`[PDF Export] Successfully fetched ${arrayBuffer.byteLength} bytes via direct fetch`);
            return arrayBuffer;
          }
        } else {
          console.warn(`[PDF Export] Direct fetch failed with status: ${directResponse.status}`);
        }
      } catch (err) {
        console.warn('[PDF Export] Direct fetch failed:', err);
      }

      return null;
    }

    // Non-R2 asset - direct fetch
    const response = await fetch(url);
    if (!response.ok) {
      console.warn(`[PDF Export] Fetch failed: ${response.status}`);
      return null;
    }

    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('text/html') || contentType.includes('text/plain')) {
      console.warn(`[PDF Export] Received HTML instead of file from: ${url}`);
      return null;
    }

    return await response.arrayBuffer();
  } catch (error) {
    console.error(`[PDF Export] Error fetching file:`, error);
    return null;
  }
};

// ---------------------------------------------------------------------------
// Cover page
// ---------------------------------------------------------------------------

// Resolves the flat checkbox keys (`level||board||subject||unit||displayName`)
// against the topic configuration data, so every key is classified as either a
// major topic or a subtopic instead of being listed as both. Keys that do not
// belong to the subject currently being exported (or that cannot be resolved
// in the config) are dropped — they are stale leftovers from a previous
// Helper to strip/replace non-WinAnsi characters so pdf-lib doesn't throw
const sanitizeForPdf = (text: string): string => {
  if (!text) return '';
  return text
    .replace(/θ/g, 'theta')
    .replace(/ₙ/g, 'n')
    .replace(/Δ/g, 'Delta ')
    .replace(/σ/g, 'sigma')
    .replace(/π/g, 'pi')
    .replace(/ˣ/g, '^x')
    .replace(/ⁿ/g, '^n')
    .replace(/ᵗ/g, '^t')
    .replace(/⁻/g, '^-')
    .replace(/μ/g, 'mu')
    // Remove remaining characters outside standard ascii/winansi range, except bullet
    .replace(/[^\x00-\x7F\x80-\xFF\u2022]/g, '');
};

const buildTopicsStructure = (
  selectedTopics: Set<string>,
  levelBoardSubject: { level: string; board: string; subject: string }
) => {
  interface TopicStructure {
    [unit: string]: { [mainTopic: string]: string[] };
  }
  const topicsStructure: TopicStructure = {};
  let totalTopicCount = 0;

  const cfg = topicalConfigs.find(
    c =>
      c.level.toLowerCase() === levelBoardSubject.level.toLowerCase() &&
      c.board.toLowerCase() === levelBoardSubject.board.toLowerCase() &&
      c.subject.toLowerCase() === levelBoardSubject.subject.toLowerCase()
  );

  Array.from(selectedTopics).forEach(key => {
    if (!cfg) return;
    if (typeof key !== 'string') return;
    const parts = key.split('||');
    if (parts.length < 5) return;

    const [level, board, subject, unit, ...nameParts] = parts;
    const name = nameParts.join('||');
    
    // Ensure the key belongs to the current subject being exported (case-insensitive)
    if (
      level.toLowerCase() !== levelBoardSubject.level.toLowerCase() ||
      board.toLowerCase() !== levelBoardSubject.board.toLowerCase() ||
      subject.toLowerCase() !== levelBoardSubject.subject.toLowerCase()
    ) {
      return;
    }

    const unitObj = cfg.units.find(u => u.unit.toLowerCase() === unit.toLowerCase());
    if (!unitObj) return;

    const mainMatch = unitObj.topics.find(t => t.topic.toLowerCase() === name.toLowerCase());
    const parentMatch = unitObj.topics.find(t => t.subtopics?.some(st => st.subtopic.toLowerCase() === name.toLowerCase()));
    const subtopicMatch = parentMatch?.subtopics?.find(st => st.subtopic.toLowerCase() === name.toLowerCase());
    if (!mainMatch && !subtopicMatch) return;

    const isMainTopic = Boolean(mainMatch);
    const parentTopic = mainMatch?.topic ?? parentMatch?.topic;
    if (!parentTopic) return;

    if (!topicsStructure[unitObj.unit]) topicsStructure[unitObj.unit] = {};

    if (!topicsStructure[unitObj.unit][parentTopic]) {
      topicsStructure[unitObj.unit][parentTopic] = [];
      totalTopicCount++;
    }

    if (!isMainTopic && subtopicMatch && parentTopic !== subtopicMatch.subtopic) {
      if (!topicsStructure[unitObj.unit][parentTopic].includes(subtopicMatch.subtopic)) {
        topicsStructure[unitObj.unit][parentTopic].push(subtopicMatch.subtopic);
        totalTopicCount++;
      }
    }
  });

  return { topicsStructure, totalTopicCount };
};

const extractTopicCode = (topic: string): string => {
  const trimmed = topic.trim();
  if (!trimmed) return '';

  const directMatch = trimmed.match(/^(\d+(?:\.\d+)*)(?:\s|$)/);
  if (directMatch) return directMatch[1];

  const embeddedMatch = trimmed.match(/(\d+(?:\.\d+)*)(?!.*\d)/);
  if (embeddedMatch) return embeddedMatch[1];

  return trimmed;
};

const formatTopicHeaderText = (topicMatches: string[] = []): string => {
  const topicCodes = topicMatches
    .map(extractTopicCode)
    .filter(Boolean)
    .filter((value, index, array) => array.indexOf(value) === index);

  return topicCodes.join(', ');
};

const buildRoundedRectPath = (rectWidth: number, rectHeight: number, radius: number): string => {
  const r = Math.min(radius, rectWidth / 2, rectHeight / 2);
  return `M ${r} 0 ` +
    `L ${rectWidth - r} 0 ` +
    `A ${r} ${r} 0 0 1 ${rectWidth} ${r} ` +
    `L ${rectWidth} ${rectHeight - r} ` +
    `A ${r} ${r} 0 0 1 ${rectWidth - r} ${rectHeight} ` +
    `L ${r} ${rectHeight} ` +
    `A ${r} ${r} 0 0 1 0 ${rectHeight - r} ` +
    `L 0 ${r} ` +
    `A ${r} ${r} 0 0 1 ${r} 0 Z`;
};

// Flat rounded card with optional fill + border (no gradients).
const drawRoundedRect = (
  page: PDFPage,
  x: number,
  y: number,
  rectWidth: number,
  rectHeight: number,
  radius: number,
  options: { fill?: ReturnType<typeof rgb>; border?: ReturnType<typeof rgb>; borderWidth?: number } = {}
) => {
  page.drawSvgPath(buildRoundedRectPath(rectWidth, rectHeight, radius), {
    x,
    y: y + rectHeight,
    color: options.fill,
    borderColor: options.border,
    borderWidth: options.borderWidth ?? 0,
  });
};

const wrapTextToWidth = (text: string, font: PDFFont, size: number, maxWidth: number): string[] => {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (current && font.widthOfTextAtSize(candidate, size) > maxWidth) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [''];
};

export const createCoverPage = async (
  pdf: PDFDocument,
  type: ExportType,
  selectedTopics: Set<string>,
  levelBoardSubject: { level: string; board: string; subject: string },
  boldFont: PDFFont,
  regularFont: PDFFont,
  filters?: ExportFilters,
  questionCount = 0
) => {
  const width = 595.28; // A4 — matches the worksheet + paper page size
  const height = 841.89;
  const MARGIN = 46;
  const CONTENT_WIDTH = width - MARGIN * 2;
  const CONTENT_BOTTOM = 62;

  // Brand palette — flat solids, no gradients.
  const INK = rgb(0.09, 0.11, 0.15);
  const MUTED = rgb(0.42, 0.46, 0.52);
  const FAINT = rgb(0.6, 0.64, 0.7);
  const NAVY = rgb(0.055, 0.094, 0.141);
  const NAVY_SOFT = rgb(0.72, 0.76, 0.83);
  const ACCENT = rgb(0.145, 0.388, 0.921);
  const ACCENT_SOFT = rgb(0.945, 0.965, 0.995);
  const BORDER = rgb(0.855, 0.885, 0.92);
  const WHITE = rgb(1, 1, 1);

  const coverPages: PDFPage[] = [];

  const addPage = (): PDFPage => {
    const p = pdf.addPage([width, height]);
    p.drawRectangle({ x: 0, y: 0, width, height, color: WHITE });
    coverPages.push(p);
    return p;
  };

  // Continuation pages repeat a slim navy header so multi-page covers stay coherent.
  const addContinuationPage = (): PDFPage => {
    const p = addPage();
    const band = 54;
    p.drawRectangle({ x: 0, y: height - band, width, height: band, color: NAVY });
    p.drawRectangle({ x: 0, y: height - band, width, height: 3, color: ACCENT });
    p.drawText('Learnmates', { x: MARGIN, y: height - band / 2 - 5, size: 13, font: boldFont, color: WHITE });
    const label = 'Content Covered (continued)';
    const labelW = regularFont.widthOfTextAtSize(label, 9);
    p.drawText(label, { x: width - MARGIN - labelW, y: height - band / 2 - 4, size: 9, font: regularFont, color: NAVY_SOFT });
    return p;
  };

  const drawSectionTitle = (p: PDFPage, text: string, yy: number) => {
    drawRoundedRect(p, MARGIN, yy - 1.5, 3.5, 14, 1.75, { fill: ACCENT });
    p.drawText(text, { x: MARGIN + 13, y: yy, size: 12.5, font: boldFont, color: INK });
  };

  let page = addPage();

  // ── Header band ──────────────────────────────────────────────
  const bandH = 96;
  page.drawRectangle({ x: 0, y: height - bandH, width, height: bandH, color: NAVY });
  page.drawRectangle({ x: 0, y: height - bandH, width, height: 3, color: ACCENT });

  const boxSize = 46;
  const boxX = MARGIN;
  const boxY = height - bandH / 2 - boxSize / 2;
  try {
    const logoUrl = '/logos/logo1.png';
    const logoAbsoluteUrl = new URL(logoUrl, window.location.origin).href;
    const logoResponse = await fetch(logoAbsoluteUrl);

    if (logoResponse.ok) {
      const logoArrayBuffer = await logoResponse.arrayBuffer();
      const contentType = logoResponse.headers.get('content-type') || '';

      let logoImage;
      if (contentType.includes('png')) {
        logoImage = await pdf.embedPng(logoArrayBuffer);
      } else if (contentType.includes('jpeg') || contentType.includes('jpg')) {
        logoImage = await pdf.embedJpg(logoArrayBuffer);
      }

      if (logoImage) {
        drawRoundedRect(page, boxX, boxY, boxSize, boxSize, 12, { fill: WHITE });
        const pad = 8;
        page.drawImage(logoImage, { x: boxX + pad, y: boxY + pad, width: boxSize - pad * 2, height: boxSize - pad * 2 });
      }
    }
  } catch (error) {
    console.warn('Failed to load logo:', error);
  }

  page.drawText('Learnmates', { x: boxX + boxSize + 14, y: height - bandH / 2 - 6, size: 19, font: boldFont, color: WHITE });

  const headerTag = 'TOPICAL EXPORT';
  const headerTagW = boldFont.widthOfTextAtSize(headerTag, 9);
  page.drawText(headerTag, { x: width - MARGIN - headerTagW, y: height - bandH / 2 - 3, size: 9, font: boldFont, color: NAVY_SOFT });

  // ── Title ────────────────────────────────────────────────────
  let y = height - bandH - 46;
  page.drawText('Content Covered', { x: MARGIN, y, size: 26, font: boldFont, color: INK });
  drawRoundedRect(page, MARGIN, y - 16, 46, 3.5, 1.75, { fill: ACCENT });
  y -= 34;
  page.drawText(
    sanitizeForPdf(`${levelBoardSubject.level} \u00B7 ${levelBoardSubject.board} \u00B7 ${levelBoardSubject.subject}`),
    { x: MARGIN, y, size: 12, font: regularFont, color: MUTED }
  );
  y -= 30;

  // ── Resolve topics ───────────────────────────────────────────
  const { topicsStructure, totalTopicCount } = buildTopicsStructure(selectedTopics, levelBoardSubject);
  const sortedUnits = Object.keys(topicsStructure).sort();

  // ── Summary cards ────────────────────────────────────────────
  const cardGap = 12;
  const cardW = (CONTENT_WIDTH - cardGap * 2) / 3;
  const cardH = 56;
  const cardY = y - cardH;
  const stats = [
    { label: 'CONTENT', value: type === 'questions' ? 'Question Papers' : 'Mark Schemes' },
    { label: 'QUESTIONS', value: String(questionCount) },
    { label: 'TOPICS', value: String(totalTopicCount) },
  ];
  stats.forEach((s, i) => {
    const cx = MARGIN + i * (cardW + cardGap);
    drawRoundedRect(page, cx, cardY, cardW, cardH, 10, { fill: ACCENT_SOFT, border: BORDER, borderWidth: 0.8 });
    page.drawText(s.label, { x: cx + 13, y: cardY + cardH - 20, size: 8, font: boldFont, color: ACCENT });
    page.drawText(sanitizeForPdf(s.value), { x: cx + 13, y: cardY + 15, size: 15, font: boldFont, color: INK });
  });

  y = cardY - 32;

  const ensureSpace = (needed: number) => {
    if (y - needed < CONTENT_BOTTOM) {
      page = addContinuationPage();
      y = height - 92;
    }
  };

  // ── Applied filters ──────────────────────────────────────────
  if (filters) {
    const rows: { label: string; value: string }[] = [];
    rows.push({ label: 'Papers', value: filters.papers?.length ? filters.papers.map(p => `P${p}`).join(', ') : 'All' });
    if (filters.years?.length) {
      const sortedYears = [...filters.years].sort((a, b) => a - b);
      const yearRanges: string[] = [];
      let start = sortedYears[0];
      let end = sortedYears[0];
      for (let i = 1; i < sortedYears.length; i++) {
        if (sortedYears[i] === end + 1) {
          end = sortedYears[i];
        } else {
          yearRanges.push(start === end ? `${start}` : `${start}-${end}`);
          start = sortedYears[i];
          end = sortedYears[i];
        }
      }
      yearRanges.push(start === end ? `${start}` : `${start}-${end}`);
      rows.push({ label: 'Years', value: yearRanges.join(', ') });
    } else {
      rows.push({ label: 'Years', value: 'All' });
    }
    rows.push({ label: 'Question type', value: filters.questionType === 'mcq' ? 'MCQ' : filters.questionType === 'theory' ? 'Theory' : 'All' });
    rows.push({ label: 'Order', value: filters.order === 'oldest' ? 'Old -> New' : filters.order === 'random' ? 'Random' : 'New -> Old' });
    rows.push({ label: 'Max questions', value: filters.limit || 'All' });
    rows.push({ label: 'Strict match', value: filters.strict ? 'On' : 'Off' });
    if (filters.months) rows.push({ label: 'Months', value: filters.months.length ? filters.months.join(', ') : 'All' });
    if (filters.variants) rows.push({ label: 'Variants', value: filters.variants.length ? filters.variants.join(', ') : 'All' });
    if (filters.difficulties) {
      rows.push({
        label: 'Difficulty',
        value: filters.difficulties.length
          ? filters.difficulties.map(d => formatDifficultyLabel(d)).join(', ')
          : 'All',
      });
    }

    const panelPadX = 16;
    const panelPadY = 14;
    const labelW = 96;
    const colGap = 24;
    const colW = (CONTENT_WIDTH - panelPadX * 2 - colGap) / 2;
    const lineH = 12;
    const rowGap = 7;
    const perCol = Math.ceil(rows.length / 2);

    const rowLineGroups = rows.map(r => wrapTextToWidth(sanitizeForPdf(r.value), regularFont, 9, colW - labelW));
    const rowHeights = rowLineGroups.map(lines => lines.length * lineH + rowGap);
    const colHeights = [0, 0];
    rows.forEach((_, i) => { colHeights[i < perCol ? 0 : 1] += rowHeights[i]; });
    const panelH = Math.max(colHeights[0], colHeights[1]) - rowGap + panelPadY * 2;

    ensureSpace(24 + panelH + 30);
    drawSectionTitle(page, 'Filters Applied', y);
    y -= 22;

    drawRoundedRect(page, MARGIN, y - panelH, CONTENT_WIDTH, panelH, 10, {
      fill: rgb(0.985, 0.99, 0.995),
      border: BORDER,
      borderWidth: 0.8,
    });

    const colCursor = [y - panelPadY, y - panelPadY];
    rows.forEach((r, i) => {
      const col = i < perCol ? 0 : 1;
      const rx = MARGIN + panelPadX + col * (colW + colGap);
      const ry = colCursor[col];
      page.drawText(sanitizeForPdf(r.label), { x: rx, y: ry - 1, size: 8.5, font: regularFont, color: FAINT });
      rowLineGroups[i].forEach((ln, li) => {
        page.drawText(ln, { x: rx + labelW, y: ry - 1 - li * lineH, size: 9, font: boldFont, color: INK });
      });
      colCursor[col] -= rowHeights[i];
    });

    y = y - panelH - 30;
  }

  // ── Topics selected ──────────────────────────────────────────
  ensureSpace(34);
  drawSectionTitle(page, 'Topics Selected', y);
  y -= 24;

  if (sortedUnits.length === 0) {
    page.drawText('No topics selected.', { x: MARGIN, y, size: 9, font: regularFont, color: FAINT });
    y -= 14;
  }

  sortedUnits.forEach(unit => {
    ensureSpace(38);
    drawRoundedRect(page, MARGIN, y - 4, CONTENT_WIDTH, 19, 5, { fill: ACCENT_SOFT });
    page.drawText(sanitizeForPdf(unit), { x: MARGIN + 10, y: y + 1, size: 10.5, font: boldFont, color: ACCENT });
    y -= 25;

    Object.keys(topicsStructure[unit]).sort().forEach(mainTopic => {
      ensureSpace(20);
      page.drawText(sanitizeForPdf(mainTopic), { x: MARGIN + 10, y, size: 9.5, font: boldFont, color: INK });
      y -= 14;

      topicsStructure[unit][mainTopic].sort().forEach(subtopic => {
        const lines = wrapTextToWidth(sanitizeForPdf(`\u2022 ${subtopic}`), regularFont, 8.5, CONTENT_WIDTH - 34);
        ensureSpace(lines.length * 12 + 2);
        lines.forEach((ln, li) => {
          page.drawText(ln, { x: MARGIN + 22 + (li > 0 ? 9 : 0), y, size: 8.5, font: regularFont, color: MUTED });
          y -= 12;
        });
      });
      y -= 4;
    });
    y -= 6;
  });

  coverPages.forEach((p, index) => {
    const isLastPage = index === coverPages.length - 1;
    p.drawLine({ start: { x: MARGIN, y: 52 }, end: { x: width - MARGIN, y: 52 }, thickness: 0.75, color: BORDER });
    p.drawText('Created using Learnmates.org', { x: MARGIN, y: 38, size: 8.5, font: regularFont, color: FAINT });
    if (isLastPage) {
      const topicCountText = `Total Topics: ${totalTopicCount}`;
      const topicCountWidth = regularFont.widthOfTextAtSize(topicCountText, 8.5);
      p.drawText(topicCountText, { x: width - MARGIN - topicCountWidth, y: 38, size: 8.5, font: regularFont, color: FAINT });
    }
    if (coverPages.length > 1) {
      const pageText = `Page ${index + 1} of ${coverPages.length}`;
      const pageTextW = regularFont.widthOfTextAtSize(pageText, 8.5);
      p.drawText(pageText, { x: (width - pageTextW) / 2, y: 38, size: 8.5, font: regularFont, color: FAINT });
    }
  });
};

// ---------------------------------------------------------------------------
// Per-question header page
// ---------------------------------------------------------------------------

const drawRoundedHeaderBackground = (
  page: PDFPage,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number = 5,
  fillColor = rgb(0.92, 0.92, 0.94)
) => {
  const r = Math.min(radius, width / 2, height / 2);
  const pathData = `M ${r} 0 ` +
    `L ${width - r} 0 ` +
    `A ${r} ${r} 0 0 1 ${width} ${r} ` +
    `L ${width} ${height - r} ` +
    `A ${r} ${r} 0 0 1 ${width - r} ${height} ` +
    `L ${r} ${height} ` +
    `A ${r} ${r} 0 0 1 0 ${height - r} ` +
    `L 0 ${r} ` +
    `A ${r} ${r} 0 0 1 ${r} 0 Z`;
  page.drawSvgPath(pathData, { x, y: y + height, color: fillColor });
};

// ---------------------------------------------------------------------------
// Merge
// ---------------------------------------------------------------------------

const addBlankPageToPdf = async (pdf: PDFDocument, width: number, height: number) => {
  const page = pdf.addPage([width, height]);
  page.drawRectangle({ x: 0, y: 0, width, height, color: rgb(1, 1, 1) });
};

export const mergeTopicalPDFs = async (
  questions: Question[],
  type: ExportType,
  selectedTopics: Set<string>,
  levelBoardSubject: { level: string; board: string; subject: string },
  onProgress?: (progress: ExportProgress) => void,
  options: { extraPage?: boolean; headerPage?: boolean; mergeHeader?: boolean; headerSize?: number; worksheet?: boolean; interleaveMs?: boolean; headerSeparatePage?: boolean; includeCoverPage?: boolean } = {},
  filters?: ExportFilters
): Promise<Blob> => {
  const mergedPdf = await PDFDocument.create();

  const boldFont = await mergedPdf.embedFont(StandardFonts.HelveticaBold);
  const regularFont = await mergedPdf.embedFont(StandardFonts.Helvetica);

  // IGCSE Chemistry and Cambridge A-Level Chemistry question papers get the
  // periodic table appended at the very end, each sheet page on its own A4 page.
  const appendPeriodicTable = async () => {
    if (type !== 'questions' || !shouldAppendPeriodicTable(levelBoardSubject.level, levelBoardSubject.board, levelBoardSubject.subject)) return;
    try {
      const periodicTableUrl = new URL(PERIODIC_TABLE_URL, window.location.origin).href;
      const buffer = await fetchFileAsArrayBuffer(periodicTableUrl);
      if (!buffer) {
        console.warn('Periodic table PDF could not be fetched for export');
        return;
      }
      const sourcePdf = await PDFDocument.load(buffer);
      await addReferencePagesAsA4(mergedPdf, sourcePdf);
    } catch (error) {
      console.warn('Failed to append periodic table to export:', error);
    }
  };

  // Cambridge A-Level Physics question papers get the AS/A2 data sheet(s) for the
  // units present, inserted at the very beginning (right after the cover page),
  // each sheet page on its own full A4 page.
  const insertPhysicsDataSheets = async (insertIndex: number) => {
    if (type !== 'questions' || !isCambridgeAlevelPhysics(levelBoardSubject.level, levelBoardSubject.board, levelBoardSubject.subject)) return;
    const urls = getAlevelPhysicsDataSheetUrls(questions.map(q => q.unit));
    let at = insertIndex;
    for (const url of urls) {
      try {
        const buffer = await fetchFileAsArrayBuffer(new URL(url, window.location.origin).href);
        if (!buffer) {
          console.warn('Physics data sheet PDF could not be fetched for export');
          continue;
        }
        const sourcePdf = await PDFDocument.load(buffer);
        const before = mergedPdf.getPageCount();
        await insertReferencePagesAsA4(mergedPdf, sourcePdf, at);
        at += mergedPdf.getPageCount() - before;
      } catch (error) {
        console.warn('Failed to insert physics data sheet into export:', error);
      }
    }
  };

  // IGCSE Math / Add Math question papers get the formula sheet inserted at the
  // beginning (right after the cover page), each sheet page on its own full A4 page.
  const insertMathFormulaSheets = async (insertIndex: number) => {
    if (type !== 'questions') return;
    const sheetPath = getExportMathFormulaSheetUrl(
      levelBoardSubject.level,
      levelBoardSubject.board,
      levelBoardSubject.subject,
    );
    if (!sheetPath) return;
    try {
      const buffer = await fetchFileAsArrayBuffer(new URL(sheetPath, window.location.origin).href);
      if (!buffer) {
        console.warn('Math formula sheet PDF could not be fetched for export');
        return;
      }
      const sourcePdf = await PDFDocument.load(buffer);
      await insertReferencePagesAsA4(mergedPdf, sourcePdf, insertIndex);
    } catch (error) {
      console.warn('Failed to insert math formula sheet into export:', error);
    }
  };

  if (options.includeCoverPage !== false) {
    try {
      await createCoverPage(mergedPdf, type, selectedTopics, levelBoardSubject, boldFont, regularFont, filters, questions.length);
    } catch (error) {
      console.warn('Failed to create cover page:', error);
    }
  }

  // Number of cover pages produced — the data sheets go immediately after them.
  const coverPageCount = mergedPdf.getPageCount();

  interface FetchTask {
    questionIndex: number;
    question: Question;
    url: string;
    fileType: string;
    isMarkScheme: boolean;
  }

  const fetchTasks: FetchTask[] = [];
  for (let i = 0; i < questions.length; i++) {
    const question = questions[i];

    if (type === 'markschemes' && question.mcqAnswer) {
      fetchTasks.push({ questionIndex: i, question, url: '', fileType: 'mcqAnswer', isMarkScheme: true });
      continue;
    }

    const fileUrl = type === 'questions' ? question.questionContent : question.markScheme;
    const fileType = type === 'questions' ? question.questionContentType : question.markSchemeType;

    if (fileUrl) {
      const absoluteUrl = fileUrl.startsWith('http') || fileUrl.startsWith('blob:')
        ? fileUrl
        : new URL(fileUrl, window.location.origin).href;

      fetchTasks.push({
        questionIndex: i,
        question,
        url: absoluteUrl,
        fileType: fileType || 'unknown',
        isMarkScheme: type === 'markschemes',
      });
    }

    if (type === 'questions' && options.interleaveMs) {
      if (question.mcqAnswer) {
        fetchTasks.push({ questionIndex: i, question, url: '', fileType: 'mcqAnswer', isMarkScheme: true });
      } else if (question.markScheme) {
        const msUrl = question.markScheme;
        const absoluteMsUrl = msUrl.startsWith('http') || msUrl.startsWith('blob:')
          ? msUrl
          : new URL(msUrl, window.location.origin).href;
        fetchTasks.push({
          questionIndex: i,
          question,
          url: absoluteMsUrl,
          fileType: question.markSchemeType || 'unknown',
          isMarkScheme: true,
        });
      }
    }
  }

  interface FetchResult {
    task: FetchTask;
    arrayBuffer: ArrayBuffer | null;
    contentType: string;
    error: string | null;
  }

  let completedCount = 0;

  const allResults: FetchResult[] = await Promise.all(
    fetchTasks.map(async task => {
      if (task.fileType === 'mcqAnswer') {
        completedCount++;
        onProgress?.({ current: completedCount, total: fetchTasks.length });
        return { task, arrayBuffer: new ArrayBuffer(0), contentType: 'mcq-answer', error: null };
      }
      try {
        let arrayBuffer = await fetchFileAsArrayBuffer(task.url);
        if (!arrayBuffer) {
          return { task, arrayBuffer: null, contentType: '', error: 'Failed to fetch file' };
        }

        if (
          !task.isMarkScheme &&
          task.fileType === 'pdf' &&
          shouldPrependCambridgeChemSectionB({
            level: levelBoardSubject.level,
            board: levelBoardSubject.board,
            subject: levelBoardSubject.subject,
            fileNameOrUrl: task.question.title || task.url,
            fullPaperOnly: false,
          })
        ) {
          const modified = await prependCambridgeChemSectionBToPdfBytes(arrayBuffer);
          arrayBuffer = modified.buffer.slice(modified.byteOffset, modified.byteOffset + modified.byteLength) as ArrayBuffer;
        }

        let contentType = '';
        if (task.fileType === 'pdf') {
          contentType = 'application/pdf';
        } else if (task.fileType === 'image') {
          const ext = task.url.split('.').pop()?.toLowerCase();
          if (ext === 'png') contentType = 'image/png';
          else if (ext === 'jpg' || ext === 'jpeg') contentType = 'image/jpeg';
          else if (ext === 'gif') contentType = 'image/gif';
          else if (ext === 'webp') contentType = 'image/webp';
          else contentType = 'image/png';
        }

        return { task, arrayBuffer, contentType, error: null };
      } catch (err) {
        return { task, arrayBuffer: null, contentType: '', error: String(err) };
      } finally {
        completedCount++;
        onProgress?.({ current: completedCount, total: fetchTasks.length });
      }
    })
  );

  // ---------------------------------------------------------------------------
  // Pass 1: collect render items from all fetched results
  // ---------------------------------------------------------------------------

  type RenderItem =
    | { kind: 'pdfPage'; embedded: PDFEmbeddedPage; srcWidth: number; srcHeight: number; question: Question; questionNumber: number; isFirstPage: boolean; isMarkScheme: boolean }
    | { kind: 'image'; image: any; srcWidth: number; srcHeight: number; question: Question; questionNumber: number; isMarkScheme: boolean }
    | { kind: 'mcqAnswer'; question: Question; questionNumber: number; isMarkScheme: boolean };

  const renderItems: RenderItem[] = [];

  for (const result of allResults) {
    const { task, arrayBuffer, contentType, error } = result;
    const questionNumber = task.questionIndex + 1;

    if (error || !arrayBuffer) {
      console.error(`Failed to fetch ${task.fileType}${error ? `: ${error}` : ''}`);
      continue;
    }

    try {
      if (task.fileType === 'pdf') {
        const sourcePdf = await PDFDocument.load(arrayBuffer);
        const sourcePageIndices = sourcePdf.getPageIndices();
        const sourcePages = await mergedPdf.copyPages(sourcePdf, sourcePageIndices);

        for (let i = 0; i < sourcePages.length; i++) {
          const { embedded, width: srcWidth, height: srcHeight } = await embedVisiblePage(mergedPdf, sourcePages[i]);
          renderItems.push({
            kind: 'pdfPage',
            embedded,
            srcWidth,
            srcHeight,
            question: task.question,
            questionNumber,
            isFirstPage: i === 0,
            isMarkScheme: task.isMarkScheme,
          });
        }
      } else if (task.fileType === 'image') {
        let image;
        if (contentType.includes('png')) {
          image = await mergedPdf.embedPng(arrayBuffer);
        } else if (contentType.includes('jpeg') || contentType.includes('jpg')) {
          image = await mergedPdf.embedJpg(arrayBuffer);
        } else {
          try { image = await mergedPdf.embedPng(arrayBuffer); } catch { image = await mergedPdf.embedJpg(arrayBuffer); }
        }
        const imageDims = image.scale(1);
        renderItems.push({
          kind: 'image',
          image,
          srcWidth: imageDims.width,
          srcHeight: imageDims.height,
          question: task.question,
          questionNumber,
          isMarkScheme: task.isMarkScheme,
        });
      } else if (task.fileType === 'mcqAnswer') {
        renderItems.push({
          kind: 'mcqAnswer',
          question: task.question,
          questionNumber,
          isMarkScheme: task.isMarkScheme,
        });
      }
    } catch (error) {
      console.error(`Error processing question ${questionNumber}:`, error);
    }
  }

  // ---------------------------------------------------------------------------
  // Pass 2: lay out render items onto A4 pages
  // ---------------------------------------------------------------------------

  const isWorksheet = options.worksheet !== false;
  const A4_WIDTH = 595.28;
  const A4_HEIGHT = 841.89;
  const MARGIN = isWorksheet ? 20 : 40;
  const SPACING = isWorksheet ? 8 : 12;
  const PRINTABLE_WIDTH = A4_WIDTH - 2 * MARGIN;
  const PRINTABLE_HEIGHT = A4_HEIGHT - 2 * MARGIN;

  const headerHeight = options.headerPage ? (options.headerSize || 25) : 0;
  const titleSize = 8 + (headerHeight * 0.15);
  const topicSize = 7 + (headerHeight * 0.1);
  const headerReference = (item: RenderItem) =>
    `${item.isMarkScheme ? 'Markscheme' : 'Question'} ${item.questionNumber}`;
  const headerFill = (item: RenderItem) =>
    item.isMarkScheme ? rgb(1.0, 0.93, 0.73) : rgb(0.92, 0.92, 0.94);

  if (!isWorksheet) {
    let lastHeaderKey = '';
    for (let i = 0; i < renderItems.length; i++) {
      const item = renderItems[i];
      const headerKey = `${item.questionNumber}-${item.isMarkScheme ? 'markscheme' : 'question'}`;
      const needsHeader = options.headerPage && item.kind !== 'mcqAnswer' && headerKey !== lastHeaderKey;
      if (item.kind !== 'mcqAnswer') {
        lastHeaderKey = headerKey;
      }

      if (item.kind === 'mcqAnswer') {
        // ── MCQ answer header — uses the same headerHeight but a distinct amber design ──
        const bandH = headerHeight || 25;
        const p = mergedPdf.addPage([A4_WIDTH, bandH]);

        // Amber/gold background
        drawRoundedHeaderBackground(p, 0, 0, A4_WIDTH, bandH, 5, rgb(1.0, 0.93, 0.73));

        const mcqLabel = 'MCQ';
        const mcqSize = titleSize * 0.85;
        const mcqLabelW = boldFont.widthOfTextAtSize(mcqLabel, mcqSize);
        const pillH = mcqSize * 1.6;
        const pillX = 8;
        const pillY = bandH / 2 - pillH / 2; // vertically centered (PDF y is from bottom)
        const textY = bandH / 2 - titleSize / 3;

        // Amber pill behind the MCQ label
        drawRoundedHeaderBackground(p, pillX, pillY, mcqLabelW + 8, pillH, 3, rgb(0.95, 0.75, 0.2));
        p.drawText(mcqLabel, { x: pillX + 4, y: textY, size: mcqSize, font: boldFont, color: rgb(0.5, 0.3, 0.0) });

        // Centre: question title
        const safeTitle = sanitizeForPdf(item.question.title || `Question ${item.questionNumber}`);
        const safeRef = sanitizeForPdf(`Q${item.questionNumber}`);
        const titleW = boldFont.widthOfTextAtSize(safeTitle, titleSize);
        p.drawText(safeRef, { x: pillX + mcqLabelW + 16, y: textY, size: titleSize, font: boldFont, color: rgb(0.25, 0.18, 0.0) });
        p.drawText(safeTitle, { x: (A4_WIDTH - titleW) / 2, y: textY, size: titleSize, font: boldFont, color: rgb(0.25, 0.18, 0.0) });

        // Right: the answer
        const answerText = `Answer: ${item.question.mcqAnswer || '?'}`;
        const answerW = boldFont.widthOfTextAtSize(answerText, titleSize);
        p.drawText(answerText, { x: A4_WIDTH - answerW - 10, y: textY, size: titleSize, font: boldFont, color: rgb(0.1, 0.4, 0.15) });
      } else if (needsHeader && options.headerSeparatePage) {
        // ── Header-on-separate-page mode ──────────────────────────────────────
        // 1. Emit a dedicated page whose height is exactly the configured headerHeight.
        const sepPageW = item.srcWidth;
        const sepPageH = headerHeight; // respect the user's setting exactly
        const hdrPage = mergedPdf.addPage([sepPageW, sepPageH]);
        drawRoundedHeaderBackground(hdrPage, 0, 0, sepPageW, sepPageH, 5, headerFill(item));

        const safeTitle = sanitizeForPdf(item.question.title || `Question ${item.questionNumber}`);
        const safeRef = sanitizeForPdf(headerReference(item));
        const titleW = boldFont.widthOfTextAtSize(safeTitle, titleSize);
        const textY = sepPageH / 2 - titleSize / 3;

        hdrPage.drawText(safeRef, { x: 10, y: textY, size: titleSize, font: boldFont, color: rgb(0.1, 0.15, 0.25) });
        hdrPage.drawText(safeTitle, { x: (sepPageW - titleW) / 2, y: textY, size: titleSize, font: boldFont, color: rgb(0.1, 0.15, 0.25) });

        const topicsText = item.question.topicMatches && item.question.topicMatches.length > 0
          ? formatTopicHeaderText(item.question.topicMatches) : '';
        if (topicsText) {
          const maxW = sepPageW - 30 - 150;
          let rendered = sanitizeForPdf(topicsText);
          while (regularFont.widthOfTextAtSize(rendered, topicSize) > maxW && rendered.length > 0) rendered = rendered.slice(0, -1);
          if (rendered !== topicsText) rendered = `${rendered.trimEnd()}…`;
          const renderedW = regularFont.widthOfTextAtSize(rendered, topicSize);
          hdrPage.drawText(rendered, { x: sepPageW - renderedW - 10, y: textY, size: topicSize, font: regularFont, color: rgb(0.35, 0.4, 0.45) });
        }

        // 2. Emit the question page normally (no extra height).
        const qp = mergedPdf.addPage([item.srcWidth, item.srcHeight]);
        if (item.kind === 'pdfPage') {
          qp.drawPage(item.embedded, { x: 0, y: 0, width: item.srcWidth, height: item.srcHeight });
        } else {
          qp.drawImage(item.image, { x: 0, y: 0, width: item.srcWidth, height: item.srcHeight });
        }
      } else {
        // ── Default: header band glued to top of question page ────────────────
        const addedHeight = needsHeader ? headerHeight : 0;
        const p = mergedPdf.addPage([item.srcWidth, item.srcHeight + addedHeight]);
        
        if (needsHeader) {
          const bandY = item.srcHeight;
          drawRoundedHeaderBackground(p, 0, bandY, item.srcWidth, headerHeight, 5, headerFill(item));
          
          const safeTitle = sanitizeForPdf(item.question.title || `Question ${item.questionNumber}`);
          const safeRef = sanitizeForPdf(headerReference(item));
          const titleW = boldFont.widthOfTextAtSize(safeTitle, titleSize);
          const textY = bandY + headerHeight / 2 - titleSize / 3;
          
          p.drawText(safeRef, { x: 10, y: textY, size: titleSize, font: boldFont, color: rgb(0.1, 0.15, 0.25) });
          p.drawText(safeTitle, { x: (item.srcWidth - titleW) / 2, y: textY, size: titleSize, font: boldFont, color: rgb(0.1, 0.15, 0.25) });

          const topicsText = item.question.topicMatches && item.question.topicMatches.length > 0
            ? formatTopicHeaderText(item.question.topicMatches) : '';
          if (topicsText) {
            const maxW = item.srcWidth - 30 - 150;
            let rendered = sanitizeForPdf(topicsText);
            while (regularFont.widthOfTextAtSize(rendered, topicSize) > maxW && rendered.length > 0) rendered = rendered.slice(0, -1);
            if (rendered !== topicsText) rendered = `${rendered.trimEnd()}…`;
            const renderedW = regularFont.widthOfTextAtSize(rendered, topicSize);
            p.drawText(rendered, { x: item.srcWidth - renderedW - 10, y: textY, size: topicSize, font: regularFont, color: rgb(0.35, 0.4, 0.45) });
          }
        }

        if (item.kind === 'pdfPage') {
          p.drawPage(item.embedded, { x: 0, y: 0, width: item.srcWidth, height: item.srcHeight });
        } else {
          p.drawImage(item.image, { x: 0, y: 0, width: item.srcWidth, height: item.srcHeight });
        }
      }

      if (options.extraPage && type === 'questions') {
        const nextItem = renderItems[i + 1];
        if (!nextItem || nextItem.questionNumber !== item.questionNumber) {
          await addBlankPageToPdf(mergedPdf, item.kind === 'mcqAnswer' ? A4_WIDTH : item.srcWidth, item.kind === 'mcqAnswer' ? A4_HEIGHT : item.srcHeight);
        }
      }
    }
    await appendPeriodicTable();
    await insertPhysicsDataSheets(coverPageCount);
    await insertMathFormulaSheets(coverPageCount);
    const pdfBytes = await mergedPdf.save();
    return new Blob([pdfBytes as BlobPart], { type: 'application/pdf' });
  }

  // --- isWorksheet (uses A4 mapping) ---
  let currentPage = mergedPdf.addPage([A4_WIDTH, A4_HEIGHT]);
  let currentY = A4_HEIGHT - MARGIN;

  const newA4Page = () => {
    currentPage = mergedPdf.addPage([A4_WIDTH, A4_HEIGHT]);
    currentY = A4_HEIGHT - MARGIN;
  };

  const drawHeaderBand = (item: RenderItem & { question: Question; questionNumber: number }, bandWidth: number) => {
    if (!options.headerPage || headerHeight === 0) return;
    const bandX = Math.max(MARGIN, (A4_WIDTH - bandWidth) / 2);
    const clampedWidth = Math.min(bandWidth, PRINTABLE_WIDTH);
    const bandY = currentY - headerHeight;

    drawRoundedHeaderBackground(currentPage, bandX, bandY, clampedWidth, headerHeight, 5, headerFill(item));

    const titleText = item.question.title || `Question ${item.questionNumber}`;
    const questionRefText = headerReference(item);
    const safeTitle = sanitizeForPdf(titleText);
    const safeQuestionRef = sanitizeForPdf(questionRefText);
    const titleW = boldFont.widthOfTextAtSize(safeTitle, titleSize);

    const textY = bandY + headerHeight / 2 - titleSize / 3;
    currentPage.drawText(safeQuestionRef, { x: bandX + 10, y: textY, size: titleSize, font: boldFont, color: rgb(0.1, 0.15, 0.25) });
    currentPage.drawText(safeTitle, { x: bandX + (clampedWidth - titleW) / 2, y: textY, size: titleSize, font: boldFont, color: rgb(0.1, 0.15, 0.25) });

    const topicsText = item.question.topicMatches && item.question.topicMatches.length > 0
      ? formatTopicHeaderText(item.question.topicMatches) : '';
    if (topicsText) {
      const maxW = clampedWidth - 30 - 150;
      let rendered = sanitizeForPdf(topicsText);
      while (regularFont.widthOfTextAtSize(rendered, topicSize) > maxW && rendered.length > 0) rendered = rendered.slice(0, -1);
      if (rendered !== topicsText) rendered = `${rendered.trimEnd()}…`;
      const renderedW = regularFont.widthOfTextAtSize(rendered, topicSize);
      currentPage.drawText(rendered, { x: bandX + clampedWidth - renderedW - 10, y: textY, size: topicSize, font: regularFont, color: rgb(0.35, 0.4, 0.45) });
    }

    currentY -= headerHeight;
  };

  const placeWorksheetItem = (item: RenderItem) => {
    if (item.kind === 'mcqAnswer') {
      const bandH = headerHeight || 25;
      if (currentY - bandH < MARGIN) newA4Page();
      const bandY = currentY - bandH;

      // Amber background
      drawRoundedHeaderBackground(currentPage, MARGIN, bandY, PRINTABLE_WIDTH, bandH, 5, rgb(1.0, 0.93, 0.73));

      const mcqLabel = 'MCQ';
      const mcqSize = titleSize * 0.85;
      const mcqLabelW = boldFont.widthOfTextAtSize(mcqLabel, mcqSize);
      const pillH = mcqSize * 1.6;
      const pillX = MARGIN + 8;
      const pillY = bandY + bandH / 2 - pillH / 2;
      const textY = bandY + bandH / 2 - titleSize / 3;

      // Amber pill
      drawRoundedHeaderBackground(currentPage, pillX, pillY, mcqLabelW + 8, pillH, 3, rgb(0.95, 0.75, 0.2));
      currentPage.drawText(mcqLabel, { x: pillX + 4, y: textY, size: mcqSize, font: boldFont, color: rgb(0.5, 0.3, 0.0) });

      // Centre: title
      const safeTitle = sanitizeForPdf(item.question.title || `Question ${item.questionNumber}`);
      const safeRef = sanitizeForPdf(`Q${item.questionNumber}`);
      const titleW = boldFont.widthOfTextAtSize(safeTitle, titleSize);
      currentPage.drawText(safeRef, { x: pillX + mcqLabelW + 16, y: textY, size: titleSize, font: boldFont, color: rgb(0.25, 0.18, 0.0) });
      currentPage.drawText(safeTitle, { x: MARGIN + (PRINTABLE_WIDTH - titleW) / 2, y: textY, size: titleSize, font: boldFont, color: rgb(0.25, 0.18, 0.0) });

      // Right: answer
      const answerText = `Answer: ${item.question.mcqAnswer || '?'}`;
      const answerW = boldFont.widthOfTextAtSize(answerText, titleSize);
      currentPage.drawText(answerText, { x: MARGIN + PRINTABLE_WIDTH - answerW - 10, y: textY, size: titleSize, font: boldFont, color: rgb(0.1, 0.4, 0.15) });

      currentY = bandY - SPACING;
      return;
    }

    const needsHeader = options.headerPage && item.kind === 'pdfPage' && item.isFirstPage;
    const itemHeaderHeight = needsHeader ? headerHeight : 0;
    let scaledWidth: number;
    let scaledHeight: number;

    if (item.kind === 'pdfPage') {
      // Preserve 1:1 PDF point scale (72 pt = 1 inch) so physical measurements
      // (e.g. ruler tool) match the original individual question, only scaling down
      // if the source page exceeds A4 dimensions.
      let scale = item.srcWidth > A4_WIDTH ? A4_WIDTH / item.srcWidth : 1;
      scaledWidth = item.srcWidth * scale;
      scaledHeight = item.srcHeight * scale;

      const maxFullPageHeight = A4_HEIGHT - itemHeaderHeight;
      if (scaledHeight > maxFullPageHeight) {
        scale = maxFullPageHeight / item.srcHeight;
        scaledWidth = item.srcWidth * scale;
        scaledHeight = maxFullPageHeight;
      }
    } else {
      let scale = PRINTABLE_WIDTH / item.srcWidth;
      scaledWidth = PRINTABLE_WIDTH;
      scaledHeight = item.srcHeight * scale;

      const maxContentHeight = PRINTABLE_HEIGHT - itemHeaderHeight;
      if (scaledHeight > maxContentHeight) {
        scale = maxContentHeight / item.srcHeight;
        scaledWidth = item.srcWidth * scale;
        scaledHeight = maxContentHeight;
      }
    }

    const totalHeight = scaledHeight + itemHeaderHeight;
    const effectiveBottomMargin = totalHeight > PRINTABLE_HEIGHT
      ? Math.max(0, (A4_HEIGHT - totalHeight) / 2)
      : MARGIN;

    if (currentY - totalHeight < effectiveBottomMargin) {
      if (currentY < A4_HEIGHT - MARGIN) {
        newA4Page();
      }
    }

    if (totalHeight > PRINTABLE_HEIGHT) {
      currentY = A4_HEIGHT - Math.max(0, (A4_HEIGHT - totalHeight) / 2);
    }

    if (needsHeader) {
      drawHeaderBand(item as any, scaledWidth);
    }

    const x = (A4_WIDTH - scaledWidth) / 2;
    const y = currentY - scaledHeight;

    if (item.kind === 'pdfPage') {
      currentPage.drawPage(item.embedded, { x, y, width: scaledWidth, height: scaledHeight });
    } else {
      currentPage.drawImage(item.image, { x, y, width: scaledWidth, height: scaledHeight });
    }

    currentY = y - SPACING;
  };

  if (options.extraPage && type === 'questions') {
    const questionGroups: { questionNumber: number; question: Question; items: RenderItem[] }[] = [];
    for (const item of renderItems) {
      const qNum = item.questionNumber;
      let group = questionGroups.find(g => g.questionNumber === qNum);
      if (!group) {
        group = { questionNumber: qNum, question: item.question, items: [] };
        questionGroups.push(group);
      }
      group.items.push(item);
    }

    for (let gIdx = 0; gIdx < questionGroups.length; gIdx++) {
      const group = questionGroups[gIdx];

      if (gIdx > 0 && currentY < A4_HEIGHT - MARGIN) {
        newA4Page();
      }

      for (const item of group.items) {
        placeWorksheetItem(item);
      }

      await addBlankPageToPdf(mergedPdf, A4_WIDTH, A4_HEIGHT);
      if (gIdx < questionGroups.length - 1) {
        newA4Page();
      }
    }
  } else {
    for (const item of renderItems) {
      placeWorksheetItem(item);
    }
  }

  await appendPeriodicTable();
  await insertPhysicsDataSheets(coverPageCount);
  await insertMathFormulaSheets(coverPageCount);
  const pdfBytes = await mergedPdf.save();
  return new Blob([pdfBytes as BlobPart], { type: 'application/pdf' });
};

// ---------------------------------------------------------------------------
// Top-level "download" action
// ---------------------------------------------------------------------------

export const downloadMergedTopicalPDFs = async (
  type: ExportType,
  questions: Question[],
  selectedTopics: Set<string>,
  levelBoardSubject: { level: string; board: string; subject: string; unit?: string },
  callbacks: {
    onStart?: () => void;
    onProgress?: (progress: ExportProgress) => void;
    onDone?: () => void;
    onError?: (message: string) => void;
  } = {},
  options: { extraPage?: boolean; headerPage?: boolean; mergeHeader?: boolean; headerSize?: number; worksheet?: boolean; interleaveMs?: boolean; defaultFormat?: boolean; headerSeparatePage?: boolean } = {},
  filters?: ExportFilters
) => {
  if (questions.length === 0) {
    callbacks.onError?.('No questions to download');
    return;
  }

  const validQuestions = questions.filter(q => {
    if (type === 'markschemes' && q.mcqAnswer) return true;
    const fileUrl = type === 'questions' ? q.questionContent : q.markScheme;
    const fileType = type === 'questions' ? q.questionContentType : q.markSchemeType;
    return fileUrl && (fileType === 'pdf' || fileType === 'image');
  });

  if (validQuestions.length === 0) {
    callbacks.onError?.(`No ${type === 'questions' ? 'question' : 'mark scheme'} files found to merge.`);
    return;
  }

  const subjectName = levelBoardSubject.subject.charAt(0).toUpperCase() + levelBoardSubject.subject.slice(1);
  const unitPart = levelBoardSubject.unit ? `_${levelBoardSubject.unit.replace(/\s+/g, '_')}` : '';
  const filename = `${levelBoardSubject.level}_${levelBoardSubject.board}_${subjectName}${unitPart}_${type === 'questions' ? 'Questions' : 'Mark_Schemes'}.pdf`;

  try {
    callbacks.onStart?.();
    callbacks.onProgress?.({ current: 0, total: validQuestions.length });

    try {
      await commitDownloadAward({
        resourceId: `${levelBoardSubject.level}_${levelBoardSubject.board}_${levelBoardSubject.subject}_${type}`,
        resourceName: filename,
        resourceType: 'topical_paper',
      });
    } catch (xpError) {
      console.warn('Download XP failed; continuing merge:', xpError);
    }

    await logDownload({
      action: 'topical_download',
      url: formatPaperOrTopicalUrl(
        levelBoardSubject.board,
        levelBoardSubject.level,
        levelBoardSubject.subject,
        filename
      ),
    });

    const mergedBlob = await mergeTopicalPDFs(validQuestions, type, selectedTopics, levelBoardSubject, callbacks.onProgress, options, filters);

    const downloadUrl = window.URL.createObjectURL(mergedBlob);
    const link = document.createElement('a');
    link.href = downloadUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(downloadUrl);

    callbacks.onDone?.();
  } catch (error) {
    console.error('Error merging PDFs:', error);
    callbacks.onError?.('Failed to merge PDFs. Please try again.');
    callbacks.onDone?.();
  }
};