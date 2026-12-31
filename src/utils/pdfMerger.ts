import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import { resolveFromR2, getAssetAuthHeaders, fetchR2AsBlob } from './r2Utils';
import { isEdexcelIALPureMathOrMechanics } from './topicalHelpers';
import { embedVisiblePage } from './pdfContentCrop';
import {
  prependCambridgeChemSectionBToPdfBytes,
  shouldPrependCambridgeChemSectionB,
} from './cambridgeChemSectionB';
import { PERIODIC_TABLE_URL, isCambridgeAlevelPhysics, getAlevelPhysicsDataSheetUrl, shouldAppendPeriodicTable, insertReferencePagesAsA4, addReferencePagesAsA4, getExportMathFormulaSheetUrl } from './referenceSheets';

export interface MergeItem {
  id: string; // Used to identify the question number
  url?: string;
  type?: 'pdf' | 'image' | 'mcqAnswer';
  mcqAnswer?: string;
}

// Helper to add footers to all pages
const addHeadersAndFooters = async (
  pdf: PDFDocument,
  boldFont: any,
  regularFont: any,
  options: {
    title: string;
    subtitle: string;
  }
) => {
  const pages = pdf.getPages();

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const { width, height } = page.getSize();
    const pageNum = i + 1;
    const totalPages = pages.length;

    // Footer line
    page.drawLine({
      start: { x: 40, y: 35 },
      end: { x: width - 40, y: 35 },
      thickness: 0.5,
      color: rgb(0.8, 0.8, 0.8),
    });

    // Filename + tag (title + subtitle) left-aligned in footer
    let footerLeftText = options.title;
    if (options.subtitle) {
      footerLeftText += ' | ' + options.subtitle;
    }
    const footerLeftSize = 7;
    const maxFooterLeftWidth = width - 120;
    let renderedFooterLeft = footerLeftText;
    while (regularFont.widthOfTextAtSize(renderedFooterLeft, footerLeftSize) > maxFooterLeftWidth && renderedFooterLeft.length > 0) {
      renderedFooterLeft = renderedFooterLeft.slice(0, -1);
    }
    if (renderedFooterLeft !== footerLeftText) renderedFooterLeft = renderedFooterLeft.trimEnd() + '...';

    page.drawText(renderedFooterLeft, {
      x: 40,
      y: 15,
      size: footerLeftSize,
      font: regularFont,
      color: rgb(0.5, 0.5, 0.5),
    });

    // Page number (centered)
    const pageNumText = `Page ${pageNum} of ${totalPages}`;
    const pageNumSize = 8;
    const pageNumWidth = regularFont.widthOfTextAtSize(pageNumText, pageNumSize);
    page.drawText(pageNumText, {
      x: (width - pageNumWidth) / 2,
      y: 15,
      size: pageNumSize,
      font: regularFont,
      color: rgb(0.5, 0.5, 0.5),
    });

    // Learnmates.org right-aligned in footer
    const footerText = 'Learnmates.org';
    const footerSize = 7;
    const footerWidth = regularFont.widthOfTextAtSize(footerText, footerSize);
    page.drawText(footerText, {
      x: width - 40 - footerWidth,
      y: 15,
      size: footerSize,
      font: regularFont,
      color: rgb(0.5, 0.5, 0.5),
    });
  }
};

// Keep embedLogo for potential future use but no longer called
const embedLogo = async (pdf: PDFDocument, logoUrl: string) => {
  try {
    const absoluteUrl = logoUrl.startsWith('http') ? logoUrl : new URL(logoUrl, window.location.origin).href;
    const response = await fetch(absoluteUrl);
    if (!response.ok) return null;
    const arrayBuffer = await response.arrayBuffer();
    const contentType = response.headers.get('content-type') || '';

    if (contentType.includes('png')) {
      return await pdf.embedPng(arrayBuffer);
    } else if (contentType.includes('jpeg') || contentType.includes('jpg')) {
      return await pdf.embedJpg(arrayBuffer);
    }
  } catch (e) {
    console.warn('Failed to embed logo:', e);
  }
  return null;
};

// helper: fetch with a short timeout
const fetchWithTimeout = (url: string, timeout = 3000): Promise<Response> => {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), timeout);
    fetch(url)
      .then(res => {
        clearTimeout(timer);
        resolve(res);
      })
      .catch(err => {
        clearTimeout(timer);
        reject(err);
      });
  });
};

const resolveAssetUrl = async (url: string): Promise<string> => {
  if (!url) return url;
  if (url.startsWith('blob:')) return url;
  const resolvedUrl = await resolveFromR2(url);
  return resolvedUrl || url;
};

// Convert image to a renderable item
const fetchImageItem = async (
  pdf: PDFDocument,
  imageUrl: string,
  questionNumber: number | string
): Promise<{ image: any; width: number; height: number; questionNumber: number | string } | null> => {
  try {
    const resolvedUrl = await resolveAssetUrl(imageUrl);
    const absoluteUrl = resolvedUrl.startsWith('http') || resolvedUrl.startsWith('blob:')
      ? resolvedUrl
      : new URL(resolvedUrl, window.location.origin).href;

    console.log(`[PDF Merge] Fetching image: ${absoluteUrl}`);
    let response: Response | null = null;
    try {
      response = await fetchWithTimeout(absoluteUrl, 3000);
    } catch {
      response = null;
    }

    if (!response || !response.ok) {
      console.error(`[PDF Merge] Failed to fetch image: ${response ? response.statusText : 'no response'}`);
      return null;
    }

    const arrayBuffer = await response.arrayBuffer();
    let image;
    const contentType = response.headers.get('content-type') || '';

    console.log(`[PDF Merge] Image content type: ${contentType}`);

    if (contentType.includes('png')) {
      image = await pdf.embedPng(arrayBuffer);
      console.log(`[PDF Merge] Successfully embedded as PNG`);
    } else if (contentType.includes('jpeg') || contentType.includes('jpg')) {
      image = await pdf.embedJpg(arrayBuffer);
      console.log(`[PDF Merge] Successfully embedded as JPG`);
    } else {
      // Try PNG first, then JPG
      try {
        image = await pdf.embedPng(arrayBuffer);
        console.log(`[PDF Merge] Successfully embedded as PNG (auto-detect)`);
      } catch {
        try {
          image = await pdf.embedJpg(arrayBuffer);
          console.log(`[PDF Merge] Successfully embedded as JPG (auto-detect)`);
        } catch (e2) {
          console.error(`[PDF Merge] Failed to embed image as PNG or JPG:`, e2);
          return null;
        }
      }
    }

    const imageDims = image.scale(1);
    return { image, width: imageDims.width, height: imageDims.height, questionNumber };
  } catch (error) {
    console.error(`[PDF Merge] Error adding image ${imageUrl}:`, error);
    return null;
  }
};

const fetchR2AsArrayBuffer = async (url: string): Promise<ArrayBuffer | null> => {
  try {
    // First, try to get the direct R2 URL
    const r2Url = await resolveFromR2(url);
    if (!r2Url) {
      console.warn(`[R2] Could not resolve URL: ${url}`);
      return null;
    }

    console.log(`[R2] Fetching: ${r2Url}`);

    // Fetch directly from R2
    const response = await fetch(r2Url, {
      mode: 'cors',
      headers: {
        'Accept': 'application/pdf,image/*',
        ...getAssetAuthHeaders(),
      },
    });

    if (!response.ok) {
      console.warn(`[R2] Fetch failed: ${response.status} ${response.statusText}`);
      return null;
    }

    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('text/html')) {
      console.warn(`[R2] Received HTML instead of file`);
      return null;
    }

    const arrayBuffer = await response.arrayBuffer();
    console.log(`[R2] Successfully fetched ${arrayBuffer.byteLength} bytes`);
    return arrayBuffer;
  } catch (error) {
    console.error(`[R2] Error fetching:`, error);
    return null;
  }
};

const MAX_HEADER_ONLY_PAGE_HEIGHT = 180; // pt (~2.5 in; < 22% of A4 height)

const DRAW_OP_MOVE_TO = 0;
const DRAW_OP_LINE_TO = 1;
const DRAW_OP_CURVE_TO = 2;
const DRAW_OP_CLOSE_PATH = 3;

const MAX_TABLE_BORDER_SEGMENTS = 25;
const AXIS_ALIGN_TOLERANCE = 1.5; // pt

const hasOnlyHeaderAndOptionalQuestionLabel = (rawVisibleText: string): boolean => {
  // Collapse whitespace and check exact header words are present
  const normalized = rawVisibleText.replace(/\s+/g, ' ').trim();
  if (!normalized) return false;

  // Must match all three Edexcel mark scheme table header labels
  const hasHeader =
    /\bquestion\s+number\b/i.test(normalized) &&
    /\bscheme\b/i.test(normalized) &&
    /\bmarks\b/i.test(normalized);
  if (!hasHeader) return false;

  // Remove at most one occurrence of each known header label
  let remainder = normalized
    .replace(/\bquestion\s+number\b/i, '')
    .replace(/\bscheme\b/i, '')
    .replace(/\bmarks\b/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  // If nothing remains, it is strictly a table header (e.g. Image 2)
  if (!remainder) return true;

  // Allow at most a single bare sub-question label like "2", "2(a)", or "2(a)(i)" (e.g. Image 1)
  if (/^\d{1,2}(?:\s*\([a-zivx]{1,4}\))*$/i.test(remainder)) {
    return true;
  }

  return false;
};

/**
 * Strictly checks whether a short Edexcel IAL Math mark scheme page contains ONLY
 * the table header ("Question Number | Scheme | Marks") and optionally a single
 * empty sub-question label (e.g. "2(a)(i)") with NO images, NO curves, NO diagonal
 * vector strokes, NO excessive line segments, and NO other text.
 *
 * Fails safe: returns false (keep page) on any error, unknown operator, or ambiguity.
 */
const isEmptyMarkSchemeHeaderPage = async (
  arrayBuffer: ArrayBuffer,
  pageNumber1Based: number,
  cropBox: { x: number; y: number; width: number; height: number }
): Promise<boolean> => {
  let loadingTask: any = null;
  try {
    const { pdfjs, pdfGetDocumentOptions } = await import('./pdfjsConfig');
    loadingTask = pdfjs.getDocument({
      ...pdfGetDocumentOptions,
      data: new Uint8Array(arrayBuffer.slice(0)),
      verbosity: 0,
    } as Parameters<typeof pdfjs.getDocument>[0]);

    const pdfDoc = await loadingTask.promise;
    const pdfPage = await pdfDoc.getPage(pageNumber1Based);
    const OPS = pdfjs.OPS;

    // 1. Check operator list for ANY image, shading, curve, diagonal line, or dense vector drawing
    const opList = await pdfPage.getOperatorList();
    const imageAndShadingOps = new Set<number>([
      OPS.paintImageMaskXObject,
      OPS.paintImageMaskXObjectGroup,
      OPS.paintImageXObject,
      OPS.paintInlineImageXObject,
      OPS.paintInlineImageXObjectGroup,
      OPS.paintImageXObjectRepeat,
      OPS.paintImageMaskXObjectRepeat,
      OPS.paintSolidColorImageMask,
      OPS.shadingFill,
      OPS.beginInlineImage,
    ]);

    let segmentCount = 0;
    const fnArray: number[] = opList.fnArray;
    const argsArray: any[] = opList.argsArray;

    for (let i = 0; i < fnArray.length; i++) {
      const fn = fnArray[i];
      if (imageAndShadingOps.has(fn)) {
        return false; // Contains raster image / mask / shading -> keep page
      }

      if (fn === OPS.curveTo || fn === OPS.curveTo2 || fn === OPS.curveTo3) {
        return false; // Contains curve -> keep page
      }

      if (fn === OPS.rawFillPath) {
        return false; // Non-standard filled vector path -> keep page
      }

      if (fn === OPS.constructPath) {
        const args = argsArray[i];
        if (!Array.isArray(args)) return false;

        // pdf.js v5 format: [strokeOrFillOp, [Float32Array], minMax]
        const pathContainer = args[1];
        if (Array.isArray(pathContainer) && pathContainer[0] && typeof pathContainer[0].length === 'number') {
          const path = pathContainer[0];
          let idx = 0;
          let lastX = 0;
          let lastY = 0;
          let hasLast = false;

          while (idx < path.length) {
            const subOp = path[idx++];
            if (subOp === DRAW_OP_MOVE_TO) {
              if (idx + 1 >= path.length) return false;
              lastX = path[idx++];
              lastY = path[idx++];
              hasLast = true;
            } else if (subOp === DRAW_OP_LINE_TO) {
              if (idx + 1 >= path.length) return false;
              const x = path[idx++];
              const y = path[idx++];
              if (hasLast) {
                const dx = Math.abs(x - lastX);
                const dy = Math.abs(y - lastY);
                if (dx > AXIS_ALIGN_TOLERANCE && dy > AXIS_ALIGN_TOLERANCE) {
                  return false; // Diagonal vector stroke -> keep page
                }
              }
              lastX = x;
              lastY = y;
              hasLast = true;
              segmentCount++;
            } else if (subOp === DRAW_OP_CURVE_TO) {
              return false; // Bezier curve -> keep page
            } else if (subOp === DRAW_OP_CLOSE_PATH) {
              hasLast = false;
            } else {
              return false; // Unknown sub-op -> fail safe, keep page
            }
          }
        } else {
          // Unexpected constructPath encoding -> fail safe, keep page
          return false;
        }

        if (segmentCount > MAX_TABLE_BORDER_SEGMENTS) {
          return false; // Too many vector segments for a plain table header -> keep page
        }
      }
    }

    // 2. Check visible text content (clipped to CropBox to ignore soft-cropped off-page text)
    const textContent = await pdfPage.getTextContent({ includeMarkedContent: false });
    const left = cropBox.x - 2;
    const bottom = cropBox.y - 2;
    const right = cropBox.x + cropBox.width + 2;
    const top = cropBox.y + cropBox.height + 2;

    const visibleParts: string[] = [];
    for (const item of textContent.items as any[]) {
      if (!item || typeof item.str !== 'string') continue;
      const trimmed = item.str.trim();
      if (!trimmed) continue;

      const t = item.transform;
      if (Array.isArray(t) && t.length >= 6) {
        const tx = t[4];
        const ty = t[5];
        if (tx < left || tx > right || ty < bottom || ty > top) {
          continue; // Outside visible crop region
        }
      }
      visibleParts.push(trimmed);
    }

    return hasOnlyHeaderAndOptionalQuestionLabel(visibleParts.join(' '));
  } catch (err) {
    console.warn('[PDF Merge] Header-only page check failed; keeping page:', err);
    return false;
  } finally {
    if (loadingTask && typeof loadingTask.destroy === 'function') {
      try {
        await loadingTask.destroy();
      } catch {
        // ignore cleanup error
      }
    }
  }
};

export const generateMergedPDF = async (
  items: MergeItem[],
  typeLabel: 'Question' | 'Mark Scheme',
  options?: {
    title?: string;
    subtitle?: string;
    level?: string;
    board?: string;
    subject?: string;
    unit?: string;
    isEdexcelPureOrMech?: boolean;
    isFullPaper?: boolean;
  }
): Promise<Blob> => {
  const mergedPdf = await PDFDocument.create();

  console.log(`[PDF Merge] Starting merge for ${items.length} items`);

  const isEdexcelPureOrMech = options?.isEdexcelPureOrMech ?? (
    isEdexcelIALPureMathOrMechanics(options?.level, options?.board, options?.subject, options?.unit) ||
    (/edexcel/i.test(`${options?.title || ''} ${options?.subtitle || ''}`) &&
     /pure|mechanics|statistics|\bp[1-4]\b|\bm[1-3]\b|\bs\d+\b/i.test(`${options?.title || ''} ${options?.subtitle || ''} ${options?.subject || ''} ${options?.unit || ''}`))
  );

  const normLevel = (options?.level || '').trim().toLowerCase();
  const isIalMathMarkScheme =
    typeLabel === 'Mark Scheme' &&
    isEdexcelPureOrMech &&
    !['igcse', 'o-level'].includes(normLevel);

  const fetchedItems = await Promise.all(items.map(async (item, i) => {
    const questionNumber = item.id.replace('q', '') || (i + 1);
    const fileUrl = item.url;
    const fileType = item.type;

    if (fileType === 'mcqAnswer') {
      return null;
    }

    if (!fileUrl) {
      console.warn(`[PDF Merge] Skipping question ${questionNumber}: no file URL`);
      return null;
    }

    try {
      const resolvedUrl = await resolveAssetUrl(fileUrl);
      const absoluteUrl = resolvedUrl.startsWith('http') || resolvedUrl.startsWith('blob:')
        ? resolvedUrl
        : new URL(resolvedUrl, window.location.origin).href;

      console.log(`[PDF Merge] Fetching question ${questionNumber}: ${fileType} from ${absoluteUrl}`);

      let arrayBuffer: ArrayBuffer | null = null;

      const isR2Asset = absoluteUrl.includes('assets.learnmates.org') ||
        absoluteUrl.includes('/questions/') ||
        absoluteUrl.includes('/topicals/');

      if (isR2Asset && !absoluteUrl.startsWith('https://assets.learnmates.org')) {
        console.error(`[PDF Merge] Question ${questionNumber}: expected R2 URL but got same-origin fallback (${absoluteUrl}). Skipping.`);
        return null;
      }

      if (isR2Asset) {
        arrayBuffer = await fetchR2AsArrayBuffer(absoluteUrl);

        if (!arrayBuffer) {
          const blob = await fetchR2AsBlob(absoluteUrl);
          if (blob) {
            arrayBuffer = await blob.arrayBuffer();
          } else {
            console.warn(`[PDF Merge] Fallback fetch failed for question ${questionNumber}`);
          }
        }
      } else {
        try {
          const response = await fetchWithTimeout(absoluteUrl, 20000);
          if (response && response.ok) {
            arrayBuffer = await response.arrayBuffer();
          }
        } catch (err) {
          console.warn(`[PDF Merge] Fetch failed for question ${questionNumber}: ${(err as Error).message}`);
        }
      }

      if (!arrayBuffer || arrayBuffer.byteLength === 0) {
        console.warn(`[PDF Merge] No data received for question ${questionNumber}`);
        return null;
      }

      const parsedQNum = /^\d+$/.test(String(questionNumber)) ? parseInt(String(questionNumber), 10) : null;
      if (
        typeLabel === 'Question' &&
        shouldPrependCambridgeChemSectionB({
          level: options?.level,
          board: options?.board,
          subject: options?.subject,
          fileNameOrUrl: fileUrl,
          questionNumber: parsedQNum,
          fullPaperOnly: Boolean(options?.isFullPaper),
        })
      ) {
        const modified = await prependCambridgeChemSectionBToPdfBytes(arrayBuffer);
        arrayBuffer = modified.buffer.slice(modified.byteOffset, modified.byteOffset + modified.byteLength) as ArrayBuffer;
      }

      console.log(`[PDF Merge] Received ${arrayBuffer.byteLength} bytes for question ${questionNumber}`);
      return { arrayBuffer, questionNumber };
    } catch (error) {
      console.error(`[PDF Merge] Error processing question ${questionNumber}:`, error);
      return null;
    }
  }));

  type RenderItem = { type: 'pdfPage', embedded: any, width: number, height: number, questionNumber: number | string }
    | { type: 'image', image: any, width: number, height: number, questionNumber: number | string };

  const renderItems: RenderItem[] = [];

  for (const fetched of fetchedItems) {
    if (!fetched) continue;
    const { arrayBuffer, questionNumber } = fetched;

    const isPDF = arrayBuffer.byteLength > 4 &&
      new Uint8Array(arrayBuffer.slice(0, 4))[0] === 0x25 &&
      new Uint8Array(arrayBuffer.slice(0, 4))[1] === 0x50 &&
      new Uint8Array(arrayBuffer.slice(0, 4))[2] === 0x44 &&
      new Uint8Array(arrayBuffer.slice(0, 4))[3] === 0x46;

    if (isPDF) {
      try {
        const pdf = await PDFDocument.load(arrayBuffer);
        const pages = pdf.getPages();
        let skippedCount = 0;
        for (let pIdx = 0; pIdx < pages.length; pIdx++) {
          const page = pages[pIdx];
          if (isIalMathMarkScheme) {
            const cropBox = page.getCropBox();
            const rot = ((page.getRotation().angle % 360) + 360) % 360;
            const visibleHeight = rot === 90 || rot === 270 ? cropBox.width : cropBox.height;
            if (visibleHeight < MAX_HEADER_ONLY_PAGE_HEIGHT) {
              const isHeaderOnly = await isEmptyMarkSchemeHeaderPage(arrayBuffer, pIdx + 1, cropBox);
              if (isHeaderOnly) {
                skippedCount++;
                console.log(`[PDF Merge] Skipping header-only MS page ${pIdx + 1} (height ${visibleHeight.toFixed(1)}pt) for question ${questionNumber}`);
                continue;
              }
            }
          }
          const { embedded, width, height } = await embedVisiblePage(mergedPdf, page);
          renderItems.push({ type: 'pdfPage', embedded, width, height, questionNumber });
        }
        console.log(`[PDF Merge] Embedded ${pages.length - skippedCount}/${pages.length} pages from PDF for question ${questionNumber}`);
      } catch (pdfError) {
        console.error(`[PDF Merge] Failed to load PDF for question ${questionNumber}:`, pdfError);
      }
    } else {
      try {
        let image;
        try {
          image = await mergedPdf.embedPng(arrayBuffer);
        } catch {
          image = await mergedPdf.embedJpg(arrayBuffer);
        }
        const imageDims = image.scale(1);
        renderItems.push({ type: 'image', image, width: imageDims.width, height: imageDims.height, questionNumber });
      } catch (imageError) {
        console.error(`[PDF Merge] Failed to embed image for question ${questionNumber}:`, imageError);
      }
    }
    await new Promise(resolve => setTimeout(resolve, 10)); // tiny delay to keep UI responsive
  }

  // A4 dimensions: [595.28, 841.89]
  const A4_WIDTH = 595.28;
  const A4_HEIGHT = 841.89;
  const MARGIN = 40;
  const TOP_MARGIN = 20;
  const BOTTOM_MARGIN = 40;
  const SPACING = 16;
  const PRINTABLE_WIDTH = A4_WIDTH - 2 * MARGIN;
  const PRINTABLE_HEIGHT = A4_HEIGHT - TOP_MARGIN - BOTTOM_MARGIN;

  let currentPage = mergedPdf.addPage([A4_WIDTH, A4_HEIGHT]);
  let currentY = A4_HEIGHT - TOP_MARGIN;

  const boldFont = await mergedPdf.embedFont(StandardFonts.HelveticaBold);
  const regularFont = await mergedPdf.embedFont(StandardFonts.Helvetica);

  const mcqItems = items.filter(i => i.type === 'mcqAnswer' && i.mcqAnswer);
  if (mcqItems.length > 0) {
    currentPage.drawText('MCQ Answers', { x: MARGIN, y: currentY, size: 16, font: boldFont, color: rgb(0, 0, 0) });
    currentY -= 30;

    const col1X = MARGIN;
    const col2X = MARGIN + PRINTABLE_WIDTH / 2;
    const midPoint = Math.ceil(mcqItems.length / 2);

    for (let i = 0; i < mcqItems.length; i++) {
      const item = mcqItems[i];
      const qNum = item.id.replace('q', '');
      const text = `${qNum}. ${item.mcqAnswer}`;

      const isCol2 = i >= midPoint;
      const x = isCol2 ? col2X : col1X;
      const rowIdx = isCol2 ? i - midPoint : i;

      // Calculate y
      const y = currentY - (rowIdx * 20);

      currentPage.drawText(text, { x, y, size: 12, font: regularFont, color: rgb(0, 0, 0) });
    }

    const maxRows = Math.ceil(mcqItems.length / 2);
    currentY = currentY - (maxRows * 20) - (SPACING * 2);

    // If there are other items, ensure we have enough space or start a new page
    if (renderItems.length > 0 && currentY < BOTTOM_MARGIN + 100) {
      currentPage = mergedPdf.addPage([A4_WIDTH, A4_HEIGHT]);
      currentY = A4_HEIGHT - TOP_MARGIN;
    }
  }

  const placeRenderItem = (item: RenderItem) => {
    let scaledWidth: number;
    let scaledHeight: number;

    if (item.type === 'pdfPage') {
      // Preserve 1:1 PDF point scale (72 pt = 1 inch) so physical measurements
      // (e.g. ruler tool) match the original individual paper, only scaling down
      // if the source page exceeds A4 dimensions.
      let scale = item.width > A4_WIDTH ? A4_WIDTH / item.width : 1;
      scaledWidth = item.width * scale;
      scaledHeight = item.height * scale;

      if (scaledHeight > A4_HEIGHT) {
        scale = A4_HEIGHT / item.height;
        scaledWidth = item.width * scale;
        scaledHeight = A4_HEIGHT;
      }
    } else {
      let scale = PRINTABLE_WIDTH / item.width;
      scaledWidth = PRINTABLE_WIDTH;
      scaledHeight = item.height * scale;

      // If a single item is taller than a whole A4 page, scale it down to fit the page height
      if (scaledHeight > PRINTABLE_HEIGHT) {
        scale = PRINTABLE_HEIGHT / item.height;
        scaledWidth = item.width * scale;
        scaledHeight = PRINTABLE_HEIGHT;
      }
    }

    const effectiveBottomMargin = scaledHeight > PRINTABLE_HEIGHT
      ? Math.max(0, (A4_HEIGHT - scaledHeight) / 2)
      : BOTTOM_MARGIN;

    // Check if it fits on the current page
    if (currentY - scaledHeight < effectiveBottomMargin) {
      // If the current page isn't empty, create a new one
      if (currentY < A4_HEIGHT - TOP_MARGIN) {
        currentPage = mergedPdf.addPage([A4_WIDTH, A4_HEIGHT]);
        currentY = A4_HEIGHT - TOP_MARGIN;
      }
    }

    if (scaledHeight > PRINTABLE_HEIGHT) {
      currentY = A4_HEIGHT - Math.max(0, (A4_HEIGHT - scaledHeight) / 2);
    }

    const x = (A4_WIDTH - scaledWidth) / 2; // Center horizontally
    const y = currentY - scaledHeight;

    if (item.type === 'pdfPage') {
      currentPage.drawPage(item.embedded, { x, y, width: scaledWidth, height: scaledHeight });
    } else {
      currentPage.drawImage(item.image, { x, y, width: scaledWidth, height: scaledHeight });
    }

    currentY = y - SPACING;
  };

  if (isEdexcelPureOrMech && typeLabel === 'Question') {
    // For Edexcel IAL Pure Math & Mechanics question papers (NOT mark schemes):
    // Keep each question on its own page, and if that question takes up > 1/2 of its page, add an additional blank page.
    const questionGroups: { questionNumber: number | string; items: RenderItem[] }[] = [];
    for (const item of renderItems) {
      const qNum = item.questionNumber;
      let group = questionGroups.find(g => String(g.questionNumber) === String(qNum));
      if (!group) {
        group = { questionNumber: qNum, items: [] };
        questionGroups.push(group);
      }
      group.items.push(item);
    }

    for (let gIdx = 0; gIdx < questionGroups.length; gIdx++) {
      const group = questionGroups[gIdx];

      if (gIdx > 0 && currentY < A4_HEIGHT - TOP_MARGIN) {
        currentPage = mergedPdf.addPage([A4_WIDTH, A4_HEIGHT]);
        currentY = A4_HEIGHT - TOP_MARGIN;
      }

      for (const item of group.items) {
        placeRenderItem(item);
      }

      const usedHeightOnPage = (A4_HEIGHT - TOP_MARGIN) - currentY;
      const takesMoreThanHalfPage = usedHeightOnPage > (PRINTABLE_HEIGHT / 2);

      if (typeLabel === 'Question' && takesMoreThanHalfPage) {
        // Add an additional blank page after this question
        mergedPdf.addPage([A4_WIDTH, A4_HEIGHT]);
        if (gIdx < questionGroups.length - 1) {
          currentPage = mergedPdf.addPage([A4_WIDTH, A4_HEIGHT]);
          currentY = A4_HEIGHT - TOP_MARGIN;
        }
      }
    }
  } else {
    for (const item of renderItems) {
      placeRenderItem(item);
    }
  }

  console.log(`[PDF Merge] Final PDF has ${mergedPdf.getPageCount()} pages`);

  // Cambridge A-Level Physics question papers get the relevant data sheet (AS/A2)
  // as the very first page. Each sheet page is placed on its own full A4 page.
  if (typeLabel === 'Question' && isCambridgeAlevelPhysics(options?.level, options?.board, options?.subject)) {
    try {
      const dataSheetUrl = new URL(getAlevelPhysicsDataSheetUrl(options?.unit), window.location.origin).href;
      const response = await fetchWithTimeout(dataSheetUrl, 20000);
      if (!response.ok) throw new Error(`Physics data sheet request failed: ${response.status}`);

      const dataSheetPdf = await PDFDocument.load(await response.arrayBuffer());
      await insertReferencePagesAsA4(mergedPdf, dataSheetPdf, 0);
    } catch (error) {
      console.warn('Failed to prepend physics data sheet to past-paper export:', error);
    }
  }

  // IGCSE Math / Add Math question papers get the formula sheet as the very first page on A4.
  const mathFormulaSheetUrl = getExportMathFormulaSheetUrl(options?.level, options?.board, options?.subject);
  if (typeLabel === 'Question' && mathFormulaSheetUrl) {
    try {
      const sheetUrl = new URL(mathFormulaSheetUrl, window.location.origin).href;
      const response = await fetchWithTimeout(sheetUrl, 20000);
      if (!response.ok) throw new Error(`Math formula sheet request failed: ${response.status}`);

      const sheetPdf = await PDFDocument.load(await response.arrayBuffer());
      await insertReferencePagesAsA4(mergedPdf, sheetPdf, 0);
    } catch (error) {
      console.warn('Failed to prepend math formula sheet to past-paper export:', error);
    }
  }

  // Add footers (fonts already embedded earlier)
  await addHeadersAndFooters(mergedPdf, boldFont, regularFont, {
    title: options?.title || `${typeLabel} Papers`,
    subtitle: options?.subtitle || ''
  });

  if (
    typeLabel === 'Question' &&
    shouldAppendPeriodicTable(options?.level, options?.board, options?.subject)
  ) {
    try {
      const periodicTableUrl = new URL(PERIODIC_TABLE_URL, window.location.origin).href;
      const response = await fetchWithTimeout(periodicTableUrl, 20000);
      if (!response.ok) throw new Error(`Periodic table request failed: ${response.status}`);

      const periodicTablePdf = await PDFDocument.load(await response.arrayBuffer());
      await addReferencePagesAsA4(mergedPdf, periodicTablePdf);
    } catch (error) {
      console.warn('Failed to append periodic table to past-paper export:', error);
    }
  }

  const pdfBytes = await mergedPdf.save();
  return new Blob([pdfBytes as BlobPart], { type: 'application/pdf' });
};
