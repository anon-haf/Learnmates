// topicalPdfExport.ts - Full version with R2 support
import {
  PDFDocument,
  rgb,
  StandardFonts,
  PDFFont,
  PDFPage,
  PDFEmbeddedPage,
  LineCapStyle,
  PDFName,
  PDFDict,
  PDFOperator,
  PDFOperatorNames,
  pushGraphicsState,
  popGraphicsState,
  moveTo,
  lineTo,
  closePath,
  clip,
  endPath,
} from 'pdf-lib';
import type { Question } from '../components/TopicalQuiz';
import { getSubjectQualificationCode } from '../data/examTimings';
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

const LOGO_ICON_PATH =
  'M402.07 303.72C411.41 303.72 419.828 309.076 425.763 317.653L617.496 486.289L660.95 526.06L713.021 480.889C713.202 480.711 841.833 354.34 893.781 354.339C894.647 354.339 895.488 354.349 896.304 354.368C896.675 354.349 897.048 354.339 897.422 354.339H1060.13C1078.1 354.339 1092.67 376.294 1092.67 403.377V1089.91C1092.67 1116.99 1078.1 1138.95 1060.13 1138.95H897.422C879.45 1138.95 864.881 1116.99 864.881 1089.91V625.392C783.093 693.85 684.571 775.66 684.369 775.828C670.808 787.207 651.466 787.24 637.697 776.997C635.446 775.827 633.243 774.486 631.11 772.977C620.408 765.403 521.122 681.939 434.611 608.934V961.777H578.034C596.672 961.777 611.781 974.998 611.781 991.306V1109.42C611.781 1125.73 596.672 1138.95 578.034 1138.95H240.568C221.931 1138.95 206.822 1125.73 206.822 1109.42V991.306C206.822 988.1 207.408 985.015 208.487 982.125C207.408 977.719 206.822 973.005 206.822 968.105V348.012C206.822 323.55 221.391 303.72 239.363 303.72H402.07ZM993.962 50.6201C1063.85 50.6201 1120.51 107.278 1120.51 177.17C1120.51 247.061 1063.85 303.72 993.962 303.72C924.071 303.72 867.412 247.061 867.412 177.17C867.412 107.279 924.071 50.6202 993.962 50.6201ZM333.372 0C403.263 0.000148439 459.922 56.6584 459.922 126.55C459.922 196.441 403.263 253.099 333.372 253.1C263.481 253.1 206.822 196.441 206.822 126.55C206.822 56.6584 263.481 0 333.372 0Z';

const SUBJECT_ICON_PATHS: Record<string, string[]> = {
  chemistry: [
    'M14 2v6a2 2 0 0 0 .245.96l5.51 10.08A2 2 0 0 1 18 22H6a2 2 0 0 1-1.755-2.96l5.51-10.08A2 2 0 0 0 10 8V2',
    'M6.453 15h11.094',
    'M8.5 2h7',
  ],
  biology: [
    'm10 16 1.5 1.5',
    'm14 8-1.5-1.5',
    'M15 2c-1.798 1.998-2.518 3.995-2.807 5.993',
    'm16.5 10.5 1 1',
    'm17 6-2.891-2.891',
    'M2 15c6.667-6 13.333 0 20-6',
    'm20 9 .891.891',
    'M3.109 14.109 4 15',
    'm6.5 12.5 1 1',
    'm7 18 2.891 2.891',
    'M9 22c1.798-1.998 2.518-3.995 2.807-5.993',
  ],
  physics: [
    'M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5',
    'M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09',
    'M9 12a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.4 22.4 0 0 1-4 2z',
    'M9 12H4s.55-3.03 2-4c1.62-1.08 5 .05 5 .05',
  ],
  pure_mathematics: [
    'M6 16c5 0 7-8 12-8a4 4 0 0 1 0 8c-5 0-7-8-12-8a4 4 0 1 0 0 8',
  ],
  mathematics: [
    'M18 7V5a1 1 0 0 0-1-1H6.5a.5.5 0 0 0-.4.8l4.5 6a2 2 0 0 1 0 2.4l-4.5 6a.5.5 0 0 0 .4.8H17a1 1 0 0 0 1-1v-2',
  ],
  statistics: [
    'M21 12c.552 0 1.005-.449.95-.998a10 10 0 0 0-8.953-8.951c-.55-.055-.998.398-.998.95v8a1 1 0 0 0 1 1z',
    'M21.21 15.89A10 10 0 1 1 8 2.83',
  ],
  mechanics: [
    'm12 14 4-4',
    'M3.34 19a10 10 0 1 1 17.32 0',
  ],
  computer_science: [
    'M12 20v2',
    'M12 2v2',
    'M17 20v2',
    'M17 2v2',
    'M2 12h2',
    'M2 17h2',
    'M2 7h2',
    'M20 12h2',
    'M20 17h2',
    'M20 7h2',
    'M7 20v2',
    'M7 2v2',
    'M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2H6a2 2 0 0 1 -2 -2V6a2 2 0 0 1 2 -2z',
    'M9 8h6a1 1 0 0 1 1 1v6a1 1 0 0 1 -1 1H9a1 1 0 0 1 -1 -1V9a1 1 0 0 1 1 -1z',
  ],
  default: [
    'M12 5v16',
    'M20.001 19A2 2 0 0 0 22 17V5a2 2 0 0 0 -1.999-2L16 3.002A5 5 0 0 0 12 5a5 5 0 0 0 -4-2H4a2 2 0 0 0 -2 2v12a2 2 0 0 0 1.999 2H8a5 5 0 0 1 4 2 5 5 0 0 1 4-2z',
  ],
};

const getSubjectIconPaths = (subject: string): string[] => {
  const norm = subject.trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (norm === 'chemistry') return SUBJECT_ICON_PATHS.chemistry;
  if (norm === 'biology') return SUBJECT_ICON_PATHS.biology;
  if (norm === 'physics') return SUBJECT_ICON_PATHS.physics;
  if (norm === 'pure mathematics' || norm === 'pure math' || norm === 'pure maths') {
    return SUBJECT_ICON_PATHS.pure_mathematics;
  }
  if (norm === 'statistics') return SUBJECT_ICON_PATHS.statistics;
  if (norm === 'mechanics') return SUBJECT_ICON_PATHS.mechanics;
  if (norm === 'computer science' || norm === 'cs') return SUBJECT_ICON_PATHS.computer_science;
  if (
    norm === 'math' ||
    norm === 'maths' ||
    norm === 'mathematics' ||
    norm === 'additional mathematics' ||
    norm === 'further mathematics' ||
    norm === 'further math'
  ) {
    return SUBJECT_ICON_PATHS.mathematics;
  }
  return SUBJECT_ICON_PATHS.default;
};

interface SelectedTopicGroup {
  topic: string;
  subtopics: string[];
}

const collectGroupedSelectedTopics = (
  selectedTopics: Set<string>,
  levelBoardSubject: { level: string; board: string; subject: string }
): SelectedTopicGroup[] => {
  const cfg = topicalConfigs.find(
    c =>
      c.level.toLowerCase() === levelBoardSubject.level.toLowerCase() &&
      c.board.toLowerCase() === levelBoardSubject.board.toLowerCase() &&
      c.subject.toLowerCase() === levelBoardSubject.subject.toLowerCase()
  );

  const selectedByUnit = new Map<string, Set<string>>();
  const fallbackNames: string[] = [];

  Array.from(selectedTopics).forEach(key => {
    if (typeof key !== 'string') return;
    const parts = key.split('||');
    if (parts.length < 5) {
      const trimmed = key.trim();
      if (trimmed) fallbackNames.push(trimmed);
      return;
    }

    const [level, board, subject, unit, ...nameParts] = parts;
    const name = nameParts.join('||').trim();
    if (!name) return;
    if (
      level.toLowerCase() !== levelBoardSubject.level.toLowerCase() ||
      board.toLowerCase() !== levelBoardSubject.board.toLowerCase() ||
      subject.toLowerCase() !== levelBoardSubject.subject.toLowerCase()
    ) {
      return;
    }

    const unitKey = unit.trim().toLowerCase();
    if (!selectedByUnit.has(unitKey)) selectedByUnit.set(unitKey, new Set());
    selectedByUnit.get(unitKey)!.add(name.toLowerCase());
    if (!cfg) fallbackNames.push(name);
  });

  if (!cfg) {
    const unique = Array.from(new Set(fallbackNames));
    return unique.length ? [{ topic: '', subtopics: unique }] : [];
  }

  const groups: SelectedTopicGroup[] = [];
  cfg.units.forEach(unitObj => {
    const unitSelected = selectedByUnit.get(unitObj.unit.trim().toLowerCase());
    if (!unitSelected || unitSelected.size === 0) return;

    unitObj.topics.forEach(topicObj => {
      const topicSelected = unitSelected.has(topicObj.topic.trim().toLowerCase());
      const subtopics = topicObj.subtopics ?? [];

      if (subtopics.length > 0) {
        const selectedSubs = subtopics
          .filter(st => unitSelected.has(st.subtopic.trim().toLowerCase()))
          .map(st => st.subtopic);
        if (selectedSubs.length > 0) {
          groups.push({ topic: topicObj.topic, subtopics: selectedSubs });
        } else if (topicSelected) {
          groups.push({ topic: topicObj.topic, subtopics: subtopics.map(st => st.subtopic) });
        }
      } else if (topicSelected) {
        groups.push({ topic: topicObj.topic, subtopics: [] });
      }
    });
  });

  return groups;
};

const toTitleCase = (value: string): string =>
  value
    .trim()
    .replace(/[_-]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');

const formatCoverLevel = (level: string): string => {
  const norm = level.trim().toLowerCase();
  if (norm === 'igcse') return 'IGCSE';
  if (norm === 'ial') return 'IAL';
  if (norm === 'a-level' || norm === 'alevel' || norm === 'a level') return 'A Level';
  if (norm === 'o-level' || norm === 'olevel' || norm === 'o level') return 'O-Level';
  if (norm === 'as-level' || norm === 'as') return 'AS-Level';
  if (norm === 'a2-level' || norm === 'a2') return 'A2-Level';
  return toTitleCase(level);
};

const formatCoverBoard = (board: string, long = false): string => {
  const norm = board.trim().toLowerCase();
  if (norm === 'cambridge' || norm === 'cie') {
    return long ? 'Cambridge International' : 'Cambridge';
  }
  if (norm === 'edexcel' || norm === 'pearson') {
    return long ? 'Pearson Edexcel' : 'Edexcel';
  }
  if (norm === 'aqa' || norm === 'ocr') return norm.toUpperCase();
  return toTitleCase(board);
};

const formatCoverSubject = (subject: string): string => toTitleCase(subject);

interface CoverPalette {
  bar: ReturnType<typeof rgb>;
  mark: ReturnType<typeof rgb>;
  field: ReturnType<typeof rgb>;
  fieldEnd: ReturnType<typeof rgb>;
  accent: ReturnType<typeof rgb>;
  cardBorder: ReturnType<typeof rgb>;
}

const getSubjectCoverPalette = (subject: string): CoverPalette => {
  const norm = subject.trim().toLowerCase().replace(/[_-]+/g, ' ');

  // Mathematics group (Math, Pure Math, Further Math, Additional Math, Statistics, Mechanics, Decision)
  if (
    norm === 'math' ||
    norm === 'maths' ||
    norm === 'mathematics' ||
    norm === 'additional mathematics' ||
    norm === 'further mathematics' ||
    norm === 'further math' ||
    norm === 'pure mathematics' ||
    norm === 'pure math' ||
    norm === 'pure maths' ||
    norm === 'statistics' ||
    norm === 'mechanics' ||
    norm === 'decision'
  ) {
    return {
      bar: rgb(0.78, 0.31, 0.36),
      mark: rgb(0.82, 0.42, 0.48),
      field: rgb(0.70, 0.24, 0.34),
      fieldEnd: rgb(0.90, 0.44, 0.38),
      accent: rgb(0.94, 0.58, 0.42),
      cardBorder: rgb(0.64, 0.29, 0.34),
    };
  }

  // Physics
  if (norm === 'physics') {
    return {
      bar: rgb(0.22, 0.38, 0.76),
      mark: rgb(0.38, 0.54, 0.88),
      field: rgb(0.18, 0.32, 0.68),
      fieldEnd: rgb(0.34, 0.55, 0.86),
      accent: rgb(0.46, 0.72, 0.94),
      cardBorder: rgb(0.20, 0.38, 0.68),
    };
  }

  // Chemistry
  if (norm === 'chemistry') {
    return {
      bar: rgb(0.46, 0.33, 0.76),
      mark: rgb(0.58, 0.44, 0.82),
      field: rgb(0.34, 0.22, 0.68),
      fieldEnd: rgb(0.62, 0.42, 0.84),
      accent: rgb(0.72, 0.56, 0.90),
      cardBorder: rgb(0.38, 0.28, 0.62),
    };
  }

  // Biology
  if (norm === 'biology') {
    return {
      bar: rgb(0.12, 0.52, 0.38),
      mark: rgb(0.25, 0.62, 0.48),
      field: rgb(0.10, 0.42, 0.34),
      fieldEnd: rgb(0.28, 0.64, 0.42),
      accent: rgb(0.42, 0.76, 0.58),
      cardBorder: rgb(0.14, 0.42, 0.34),
    };
  }

  // Computer Science
  if (norm === 'computer science' || norm === 'cs') {
    return {
      bar: rgb(0.12, 0.48, 0.58),
      mark: rgb(0.24, 0.58, 0.68),
      field: rgb(0.08, 0.36, 0.52),
      fieldEnd: rgb(0.24, 0.60, 0.66),
      accent: rgb(0.42, 0.74, 0.78),
      cardBorder: rgb(0.12, 0.38, 0.48),
    };
  }

  // Default (LearnMates warm orange)
  return {
    bar: rgb(0.82, 0.42, 0.08),
    mark: rgb(0.90, 0.48, 0.28),
    field: rgb(0.76, 0.32, 0.20),
    fieldEnd: rgb(0.94, 0.54, 0.24),
    accent: rgb(0.88, 0.45, 0.01),
    cardBorder: rgb(0.68, 0.34, 0.24),
  };
};

const drawCoverLogo = (page: PDFPage, x: number, y: number, size: number) => {
  const navy = rgb(0.051, 0.098, 0.133);
  const mark = rgb(0.992, 0.663, 0.055);
  drawRoundedRect(page, x, y, size, size, size * 0.2, { fill: navy });
  const pad = size * 0.17;
  const iconMinX = 206.822;
  const iconMinY = 0;
  const iconW = 1120.51 - iconMinX;
  const iconH = 1138.95 - iconMinY;
  const scale = (size - pad * 2) / iconH;
  const drawnW = iconW * scale;
  const drawnH = iconH * scale;
  const iconX = x + (size - drawnW) / 2 - iconMinX * scale;
  const iconTop = y + size - (size - drawnH) / 2;
  page.drawSvgPath(LOGO_ICON_PATH, {
    x: iconX,
    y: iconTop + iconMinY * scale,
    scale,
    color: mark,
  });
};

const drawTrackedText = (
  page: PDFPage,
  text: string,
  x: number,
  y: number,
  size: number,
  font: PDFFont,
  color: ReturnType<typeof rgb>,
  tracking: number,
) => {
  let cursor = x;
  for (const ch of text) {
    page.drawText(ch, { x: cursor, y, size, font, color });
    cursor += font.widthOfTextAtSize(ch, size) + tracking;
  }
  return cursor;
};

const trackedWidth = (text: string, font: PDFFont, size: number, tracking: number) => {
  if (!text) return 0;
  return font.widthOfTextAtSize(text, size) + tracking * Math.max(0, text.length - 1);
};

const drawLinearGradientPolygon = (
  pdf: PDFDocument,
  page: PDFPage,
  points: { x: number; y: number }[],
  coords: [number, number, number, number],
  startColor: ReturnType<typeof rgb>,
  endColor: ReturnType<typeof rgb>,
  shadingKey: string,
) => {
  if (points.length < 3) return;
  const shadingFn = pdf.context.obj({
    FunctionType: 2,
    Domain: [0, 1],
    C0: [startColor.red, startColor.green, startColor.blue],
    C1: [endColor.red, endColor.green, endColor.blue],
    N: 1,
  });
  const shading = pdf.context.obj({
    ShadingType: 2,
    ColorSpace: PDFName.of('DeviceRGB'),
    Coords: coords,
    Function: shadingFn,
    Extend: [true, true],
  });
  const shadingRef = pdf.context.register(shading);
  const shadingName = PDFName.of(shadingKey);
  const resources = page.node.normalizedEntries().Resources;
  const existingShading = resources.lookupMaybe(PDFName.of('Shading'), PDFDict);
  if (existingShading) {
    existingShading.set(shadingName, shadingRef);
  } else {
    resources.set(PDFName.of('Shading'), pdf.context.obj({ [shadingKey]: shadingRef }));
  }

  page.pushOperators(
    pushGraphicsState(),
    moveTo(points[0].x, points[0].y),
    ...points.slice(1).map(pt => lineTo(pt.x, pt.y)),
    closePath(),
    clip(),
    endPath(),
    PDFOperator.of(PDFOperatorNames.ShadingFill, [shadingName]),
    popGraphicsState(),
  );
};

export const createCoverPage = async (
  pdf: PDFDocument,
  type: ExportType,
  selectedTopics: Set<string>,
  levelBoardSubject: { level: string; board: string; subject: string },
  boldFont: PDFFont,
  regularFont: PDFFont,
  filters?: ExportFilters,
  questionCount = 0,
  titleFontOverride?: PDFFont,
  unitFontOverride?: PDFFont,
  subtitleFontOverride?: PDFFont,
) => {
  const width = 595.28;
  const height = 841.89;
  const margin = 36;
  const footerTop = 84;

  const palette = getSubjectCoverPalette(levelBoardSubject.subject);
  const WHITE = rgb(1, 1, 1);
  const INK = rgb(0.08, 0.1, 0.13);
  const MUTED = rgb(0.45, 0.46, 0.48);
  const RULE = rgb(0.74, 0.74, 0.74);
  const BAR = rgb(1, 0.643, 0.149);
  const MARK = palette.mark;
  const ORANGE = palette.field;
  const ORANGE_END = palette.fieldEnd;
  const CARD_BORDER = palette.cardBorder;

  const titleFont = titleFontOverride ?? boldFont;
  const unitFont = unitFontOverride ?? boldFont;
  const subtitleFont = subtitleFontOverride ?? regularFont;

  const topicGroups = collectGroupedSelectedTopics(selectedTopics, levelBoardSubject);
  const totalTopicCount = topicGroups.reduce(
    (sum, group) => sum + (group.subtopics.length > 0 ? group.subtopics.length : 1),
    0
  );
  const levelLabel = formatCoverLevel(levelBoardSubject.level);
  const boardLabel = formatCoverBoard(levelBoardSubject.board);
  const boardLong = formatCoverBoard(levelBoardSubject.board, true);
  const subjectLabel = formatCoverSubject(levelBoardSubject.subject);
  const qualificationCode = getSubjectQualificationCode(
    levelBoardSubject.level,
    levelBoardSubject.board,
    levelBoardSubject.subject,
  );
  const titleText = sanitizeForPdf(subjectLabel);
  const unitCodeText = sanitizeForPdf(qualificationCode || '');
  const subtitleText = sanitizeForPdf(
    `${boardLong} Topical ${type === 'markschemes' ? 'Mark Schemes' : 'Past Papers'}`,
  );
  const countLabel = type === 'markschemes' ? 'Mark Schemes Included' : 'Questions Included';

  const coverPages: PDFPage[] = [];

  const drawWordmark = (page: PDFPage, x: number, y: number, size: number) => {
    const tracking = size * 0.04;
    const learnW = trackedWidth('LEARN', boldFont, size, tracking);
    drawTrackedText(page, 'LEARN', x, y, size, boldFont, INK, tracking);
    drawTrackedText(page, 'MATES', x + learnW + tracking, y, size, boldFont, BAR, tracking);
  };

  const leftCutRatio = 0.520;
  const rightCutRatio = 0.439;

  const drawSubjectIcon = (page: PDFPage, centerX: number, bottomY: number) => {
    const iconSize = 252;
    const scale = iconSize / 24;
    const x = centerX - iconSize / 2;
    const y = bottomY + iconSize;
    const paths = getSubjectIconPaths(levelBoardSubject.subject);
    paths.forEach(pathData => {
      page.drawSvgPath(pathData, {
        x,
        y,
        scale,
        borderColor: MARK,
        borderWidth: 1.6,
        borderLineCap: LineCapStyle.Round,
      });
    });
  };

  const drawFooter = (page: PDFPage) => {
    const lineY = 44;
    const lineInset = 34;
    const totalText = `Total Topics Selected: ${totalTopicCount}`;
    const totalSize = 11;
    const totalW = regularFont.widthOfTextAtSize(totalText, totalSize);
    const totalX = (width - totalW) / 2;
    const textGap = 12;
    page.drawLine({
      start: { x: lineInset, y: lineY },
      end: { x: Math.max(lineInset, totalX - textGap), y: lineY },
      thickness: 1,
      color: WHITE,
      opacity: 0.9,
    });
    page.drawLine({
      start: { x: Math.min(width - lineInset, totalX + totalW + textGap), y: lineY },
      end: { x: width - lineInset, y: lineY },
      thickness: 1,
      color: WHITE,
      opacity: 0.9,
    });
    page.drawText(totalText, {
      x: totalX,
      y: 40,
      size: totalSize,
      font: regularFont,
      color: WHITE,
    });
    const creditText = 'Created using learnmates.org';
    const creditSize = 9;
    const creditW = regularFont.widthOfTextAtSize(creditText, creditSize);
    page.drawText(creditText, {
      x: (width - creditW) / 2,
      y: 18,
      size: creditSize,
      font: regularFont,
      color: WHITE,
      opacity: 0.85,
    });
  };

  const addHeroPage = (): PDFPage => {
    const page = pdf.addPage([width, height]);
    coverPages.push(page);
    page.drawRectangle({ x: 0, y: 0, width, height, color: WHITE });
    page.drawRectangle({ x: 0, y: height - 7, width, height: 7, color: BAR });

    const logoSize = 48;
    const logoX = margin;
    const logoY = height - 18 - logoSize;
    drawCoverLogo(page, logoX, logoY, logoSize);

    const wordX = logoX + logoSize + 12;
    const wordSize = 19;
    drawWordmark(page, wordX, logoY + logoSize - 19, wordSize);

    const subHeaderSize = 9.5;
    const subHeaderY = logoY + 11;
    const leftBoardText = 'Cambridge IGCSE/A Levels';
    const rightBoardText = 'Pearson Edexcel';
    const leftBoardW = regularFont.widthOfTextAtSize(leftBoardText, subHeaderSize);
    const subDotGap = 7;
    const subDotRadius = 1.4;

    page.drawText(leftBoardText, {
      x: wordX,
      y: subHeaderY,
      size: subHeaderSize,
      font: regularFont,
      color: MUTED,
    });
    page.drawCircle({
      x: wordX + leftBoardW + subDotGap + subDotRadius,
      y: subHeaderY + 3.2,
      size: subDotRadius,
      color: MUTED,
    });
    page.drawText(rightBoardText, {
      x: wordX + leftBoardW + subDotGap * 2 + subDotRadius * 2,
      y: subHeaderY,
      size: subHeaderSize,
      font: regularFont,
      color: MUTED,
    });

    page.drawLine({
      start: { x: wordX, y: logoY + 1 },
      end: { x: width - margin, y: logoY + 1 },
      thickness: 0.8,
      color: RULE,
    });

    drawSubjectIcon(page, width / 2, 480);

    const levelText = sanitizeForPdf(levelLabel);
    const boardText = sanitizeForPdf(boardLabel);
    const sepGap = 8;
    const dotRadius = 2.2;
    const dotW = dotRadius * 2;
    const levelSize = 12;
    const levelPartW = regularFont.widthOfTextAtSize(levelText, levelSize);
    const boardPartW = regularFont.widthOfTextAtSize(boardText, levelSize);
    const totalLevelW = levelPartW + sepGap + dotW + sepGap + boardPartW;
    const levelStartX = (width - totalLevelW) / 2;
    const levelY = 460;
    page.drawText(levelText, {
      x: levelStartX,
      y: levelY,
      size: levelSize,
      font: regularFont,
      color: MUTED,
    });
    page.drawCircle({
      x: levelStartX + levelPartW + sepGap + dotRadius,
      y: levelY + 4.2,
      size: dotRadius,
      color: MUTED,
    });
    page.drawText(boardText, {
      x: levelStartX + levelPartW + sepGap + dotW + sepGap,
      y: levelY,
      size: levelSize,
      font: regularFont,
      color: MUTED,
    });

    const leftCut = leftCutRatio * height;
    const rightCut = rightCutRatio * height;
    drawLinearGradientPolygon(
      pdf,
      page,
      [
        { x: 0, y: 0 },
        { x: width, y: 0 },
        { x: width, y: height - rightCut },
        { x: 0, y: height - leftCut },
      ],
      [0, 0, width, height - rightCut],
      ORANGE,
      ORANGE_END,
      'CoverHeroGrad',
    );
    return page;
  };

  const addContinuationPage = (): PDFPage => {
    const page = pdf.addPage([width, height]);
    coverPages.push(page);
    drawLinearGradientPolygon(
      pdf,
      page,
      [
        { x: 0, y: 0 },
        { x: width, y: 0 },
        { x: width, y: height },
        { x: 0, y: height },
      ],
      [0, 0, width, height - 78],
      ORANGE,
      ORANGE_END,
      'CoverContGrad',
    );
    page.drawRectangle({ x: 0, y: height - 78, width, height: 78, color: WHITE });
    page.drawRectangle({ x: 0, y: height - 7, width, height: 7, color: BAR });
    drawCoverLogo(page, margin, height - 64, 36);
    drawWordmark(page, margin + 46, height - 48, 13);
    const continued = 'Topics Selected';
    const continuedW = boldFont.widthOfTextAtSize(continued, 11);
    page.drawText(continued, {
      x: width - margin - continuedW,
      y: height - 46,
      size: 13,
      font: boldFont,
      color: INK,
    });
    return page;
  };

  const page = addHeroPage();

  const filterRows: { label: string; value: string }[] = [];
  if (filters) {
    filterRows.push({
      label: 'Papers',
      value: filters.papers?.length ? filters.papers.map(p => `P${p}`).join(', ') : 'All',
    });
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
      filterRows.push({ label: 'Years', value: yearRanges.join(', ') });
    } else {
      filterRows.push({ label: 'Years', value: 'All' });
    }
    filterRows.push({ label: 'Session', value: filters.months?.length ? filters.months.join(', ') : 'All' });
    filterRows.push({ label: 'Variants', value: filters.variants?.length ? filters.variants.join(', ') : 'All' });
    filterRows.push({
      label: 'Question type',
      value: filters.questionType === 'mcq' ? 'MCQ' : filters.questionType === 'theory' ? 'Theory' : 'All',
    });
    filterRows.push({
      label: 'Difficulty',
      value: filters.difficulties?.length
        ? filters.difficulties.map(d => formatDifficultyLabel(d)).join(', ')
        : 'All',
    });
    filterRows.push({
      label: 'Order',
      value: filters.order === 'oldest' ? 'Old to New' : filters.order === 'random' ? 'Random' : 'New to Old',
    });
    filterRows.push({ label: 'Max questions', value: filters.limit || 'All' });
    filterRows.push({ label: 'Strict', value: filters.strict ? 'On' : 'Off' });
  }

  const contentWidth = width - margin * 2;
  const cardW = 168;
  const cardGap = 18;
  const hasFilters = filterRows.length > 0;
  const leftColumnWidth = hasFilters ? contentWidth - cardW - cardGap : contentWidth;

  // Title block sits in the orange field, below the diagonal on the left.
  let titleSize = 52;
  while (titleSize > 18 && titleFont.widthOfTextAtSize(titleText, titleSize) > contentWidth) {
    titleSize -= 0.5;
  }
  const titleLines = wrapTextToWidth(titleText, titleFont, titleSize, contentWidth).slice(0, 3);
  let y = height * (1 - leftCutRatio) - 58;
  let lastTitleY = y;
  titleLines.forEach((line, index) => {
    page.drawText(line, { x: margin, y, size: titleSize, font: titleFont, color: WHITE });
    lastTitleY = y;
    if (index < titleLines.length - 1) {
      y -= titleSize + 4;
    }
  });

  const filtersTop = lastTitleY - 12;

  if (unitCodeText) {
    let unitSize = 24;
    while (unitSize > 12 && unitFont.widthOfTextAtSize(unitCodeText, unitSize) > leftColumnWidth) {
      unitSize -= 0.5;
    }
    y = lastTitleY - (unitSize + 8);
    page.drawText(unitCodeText, { x: margin, y, size: unitSize, font: unitFont, color: WHITE });
    y -= 21;
  } else {
    y = lastTitleY - 26;
  }

  let subtitleSize = 11;
  const subtitleLines = wrapTextToWidth(subtitleText, subtitleFont, subtitleSize, leftColumnWidth).slice(0, 2);
  subtitleLines.forEach(line => {
    page.drawText(line, { x: margin, y, size: subtitleSize, font: subtitleFont, color: WHITE });
    y -= 12;
  });
  const accentBarW = 124;
  const accentBarH = 3.2;
  const accentBarY = y + 6;
  const accentYellow = rgb(1, 0.78, 0.18);
  const accentSegments = 24;
  const segW = accentBarW / accentSegments;
  for (let i = 0; i < accentSegments; i++) {
    const t = i / (accentSegments - 1);
    page.drawRectangle({
      x: margin + i * segW,
      y: accentBarY,
      width: segW,
      height: accentBarH,
      color: accentYellow,
      opacity: 0.95 * (1 - 0.85 * t),
    });
  }
  y -= 16;

  const pillText = sanitizeForPdf(`${countLabel}: ${questionCount}`);
  const pillSize = 9;
  const pillPadX = 10;
  const pillH = 18;
  const pillW = Math.min(leftColumnWidth, regularFont.widthOfTextAtSize(pillText, pillSize) + pillPadX * 2);
  const pillY = y - 4;
  page.drawSvgPath(buildRoundedRectPath(pillW, pillH, pillH / 2), {
    x: margin,
    y: pillY + pillH,
    color: WHITE,
    opacity: 0.28,
  });
  const pillLines = wrapTextToWidth(pillText, regularFont, pillSize, pillW - pillPadX * 2);
  page.drawText(pillLines[0], {
    x: margin + pillPadX,
    y: pillY + 5,
    size: pillSize,
    font: regularFont,
    color: WHITE,
  });
  y = pillY - 24;

  const topicsWidth = leftColumnWidth;
  const topicsTop = y;

  type FilterLine = { text: string; size: number };
  const layoutFilters = (fontSize: number) => {
    const innerW = cardW - 22;
    const lines: FilterLine[] = [];
    filterRows.forEach(row => {
      const text = sanitizeForPdf(`${row.label}: ${row.value}`);
      wrapTextToWidth(text, regularFont, fontSize, innerW - 10).forEach(line => {
        lines.push({ text: line, size: fontSize });
      });
    });
    const lineH = fontSize >= 8.5 ? fontSize + 4.5 : fontSize + 3.5;
    const cardH = 28 + lines.length * lineH + 10;
    return { lines, lineH, cardH, fontSize };
  };

  let filterLayout = hasFilters ? layoutFilters(9) : null;
  if (filterLayout && filtersTop - filterLayout.cardH < footerTop) {
    filterLayout = layoutFilters(8);
  }
  if (filterLayout && filtersTop - filterLayout.cardH < footerTop) {
    filterLayout = layoutFilters(7);
  }

  if (filterLayout) {
    const cardH = Math.min(filterLayout.cardH, Math.max(48, filtersTop - footerTop));
    const cardX = width - margin - cardW;
    const cardY = filtersTop - cardH;
    const dividerX = cardX - cardGap / 2;
    page.drawLine({
      start: { x: dividerX, y: cardY },
      end: { x: dividerX, y: filtersTop },
      thickness: 1,
      color: WHITE,
      opacity: 0.6,
    });
    page.drawSvgPath(buildRoundedRectPath(cardW, cardH, 10), {
      x: cardX,
      y: cardY + cardH,
      color: WHITE,
      opacity: 0.22,
      borderColor: CARD_BORDER,
      borderWidth: 1.1,
      borderOpacity: 0.7,
    });
    page.drawText('Filters Applied', {
      x: cardX + 12,
      y: filtersTop - 16,
      size: 11,
      font: boldFont,
      color: WHITE,
    });
    let filterY = filtersTop - 30;
    const maxFilterY = cardY + 8;
    filterLayout.lines.forEach((line, index) => {
      if (filterY < maxFilterY) return;
      const isStart = index === 0 || filterRows.some(row => line.text.startsWith(`${row.label}:`));
      if (isStart) {
        page.drawCircle({
          x: cardX + 14,
          y: filterY + 2.4,
          size: 1.3,
          color: WHITE,
        });
      }
      page.drawText(line.text, {
        x: cardX + 20,
        y: filterY,
        size: line.size,
        font: regularFont,
        color: WHITE,
      });
      filterY -= filterLayout!.lineH;
    });
  }

  const columnGap = 12;
  const columnCount = totalTopicCount > 1 || topicGroups.length > 1 ? 2 : 1;
  const columnW = columnCount === 2 ? (topicsWidth - columnGap) / 2 : topicsWidth;
  const topicSize = 9;
  const topicLineH = 12.5;
  const topicGap = 5;
  const headingSize = 9.5;
  const headingLineH = 12.5;
  const headingGap = 5;

  interface TopicRenderEntry {
    text: string;
    isHeading: boolean;
    placeholder: boolean;
    groupIndex: number;
  }

  const topicEntries: TopicRenderEntry[] = [];
  if (topicGroups.length === 0) {
    topicEntries.push({ text: 'No topics selected.', isHeading: false, placeholder: true, groupIndex: 0 });
  } else {
    topicGroups.forEach((group, groupIndex) => {
      if (group.subtopics.length > 0) {
        group.subtopics.forEach(sub => {
          topicEntries.push({ text: sanitizeForPdf(sub), isHeading: false, placeholder: false, groupIndex });
        });
      } else if (group.topic) {
        topicEntries.push({ text: sanitizeForPdf(group.topic), isHeading: false, placeholder: false, groupIndex });
      }
    });
  }

  let topicPage = page;
  let column = 0;
  let topicY = topicsTop;
  let onContinuation = false;
  let activeColumnW = columnW;
  let activeTopicsWidth = topicsWidth;
  let activeColumns = columnCount;
  let columnStartY = topicsTop;

  const columnX = (col: number) => margin + col * (activeColumnW + columnGap);

  const startContinuation = () => {
    topicPage = addContinuationPage();
    onContinuation = true;
    column = 0;
    topicY = height - 100;
    columnStartY = topicY;
    activeTopicsWidth = contentWidth;
    activeColumns = totalTopicCount > 1 || topicGroups.length > 1 ? 2 : 1;
    activeColumnW = activeColumns === 2 ? (activeTopicsWidth - columnGap) / 2 : activeTopicsWidth;
  };

  if (topicGroups.length) {
    topicPage.drawText('Topics Selected:', {
      x: margin,
      y: topicY,
      size: 14,
      font: boldFont,
      color: WHITE,
    });
    topicY -= 20;
  } else {
    topicY -= 4;
  }

  columnStartY = topicY;

  const measureEntry = (entry: TopicRenderEntry, colW: number) => {
    const font = entry.isHeading ? boldFont : regularFont;
    const size = entry.isHeading ? headingSize : topicSize;
    const lineH = entry.isHeading ? headingLineH : topicLineH;
    const gap = entry.isHeading ? headingGap : topicGap;
    const indent = entry.placeholder ? 0 : 12;
    const lines = wrapTextToWidth(entry.text, font, size, colW - indent - 2);
    return { lines, height: lines.length * lineH + gap, font, size, lineH, indent };
  };

  topicEntries.forEach((entry, idx) => {
    if (entry.isHeading && entry.groupIndex > 0 && topicY < columnStartY) {
      topicY -= 4;
    }
    const measured = measureEntry(entry, activeColumnW);
    const nextEntry = topicEntries[idx + 1];
    const extraNeeded =
      entry.isHeading && nextEntry && !nextEntry.isHeading
        ? measureEntry(nextEntry, activeColumnW).height
        : 0;

    if (topicY - (measured.height + extraNeeded) < footerTop) {
      column += 1;
      topicY = columnStartY;
      if (column >= activeColumns) {
        startContinuation();
      }
    }

    const finalMeasured = onContinuation ? measureEntry(entry, activeColumnW) : measured;
    const x = columnX(column);

    if (!entry.placeholder) {
      topicPage.drawCircle({
        x: x + 4,
        y: topicY + 2.3,
        size: 1.2,
        color: WHITE,
      });
    }

    finalMeasured.lines.forEach((line, lineIndex) => {
      topicPage.drawText(line, {
        x: x + finalMeasured.indent,
        y: topicY - lineIndex * finalMeasured.lineH,
        size: finalMeasured.size,
        font: finalMeasured.font,
        color: WHITE,
      });
    });

    topicY -= finalMeasured.height;
  });

  coverPages.forEach(coverPage => {
    drawFooter(coverPage);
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

  const embedLocalFont = async (path: string, fallback: Promise<PDFFont>): Promise<PDFFont> => {
    try {
      const response = await fetch(path);
      if (!response.ok) throw new Error(`Font request failed: ${response.status}`);
      return await mergedPdf.embedFont(await response.arrayBuffer());
    } catch (error) {
      console.warn(`Failed to load PDF font ${path}; using a standard fallback`, error);
      return fallback;
    }
  };

  const boldFont = await embedLocalFont(
    '/fonts/Inter-Bold.ttf',
    mergedPdf.embedFont(StandardFonts.HelveticaBold),
  );
  const regularFont = await embedLocalFont(
    '/fonts/Inter-Regular.ttf',
    mergedPdf.embedFont(StandardFonts.Helvetica),
  );
  const titleFont = boldFont;
  const unitFont = boldFont;
  const subtitleFont = await embedLocalFont(
    '/fonts/Inter-Medium.ttf',
    mergedPdf.embedFont(StandardFonts.Helvetica),
  );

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
      await createCoverPage(
        mergedPdf,
        type,
        selectedTopics,
        levelBoardSubject,
        boldFont,
        regularFont,
        filters,
        questions.length,
        titleFont,
        unitFont,
        subtitleFont,
      );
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