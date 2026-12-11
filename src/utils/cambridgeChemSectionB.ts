import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb } from 'pdf-lib';
import { embedVisiblePage } from './pdfContentCrop';
import { isCambridgeAlevelChemistry } from './referenceSheets';
import {
  getPaperNumberFromFileName,
  getQuestionNumberFromFileName,
  getYearFromFileName,
} from './topicalHelpers';

export interface SectionBCheckParams {
  level?: string | null;
  board?: string | null;
  subject?: string | null;
  fileNameOrUrl?: string | null;
  year?: number | null;
  paperNumber?: number | null;
  questionNumber?: number | null;
  /**
   * When true (full question paper), only match question 31.
   * When false/omitted (individual/topical questions), match questions 31-40.
   */
  fullPaperOnly?: boolean;
}

const isCambridgeAlevelChemistryFromPath = (fileNameOrUrl?: string | null): boolean => {
  if (!fileNameOrUrl) return false;
  const normalized = fileNameOrUrl.toLowerCase();
  const hasALevel = /(?:^|[\/_-])a-?level(?:[\/_-]|$)/i.test(normalized);
  const hasCambridge = /(?:^|[\/_-])cambridge(?:[\/_-]|$)/i.test(normalized);
  const hasChemistry = /(?:^|[\/_-])chemistry(?:[\/_-]|$)/i.test(normalized);
  return hasALevel && hasCambridge && hasChemistry;
};

/**
 * Returns true if the given question belongs to Cambridge A-Level Chemistry (9701)
 * Paper 1 before 2019 (year <= 2018) and requires the Section B rubric header.
 */
export const shouldPrependCambridgeChemSectionB = (params: SectionBCheckParams): boolean => {
  const {
    level,
    board,
    subject,
    fileNameOrUrl,
    year: explicitYear,
    paperNumber: explicitPaperNumber,
    questionNumber: explicitQuestionNumber,
    fullPaperOnly = false,
  } = params;

  const isCamChem = (level && board && subject)
    ? isCambridgeAlevelChemistry(level, board, subject)
    : isCambridgeAlevelChemistryFromPath(fileNameOrUrl);

  if (!isCamChem) return false;

  const year = explicitYear ?? getYearFromFileName(fileNameOrUrl);
  if (year === null || year > 2018) return false;

  const paperNumber = explicitPaperNumber ?? getPaperNumberFromFileName(fileNameOrUrl);
  if (paperNumber !== 1) return false;

  const questionNumber = explicitQuestionNumber ?? getQuestionNumberFromFileName(fileNameOrUrl);
  if (questionNumber === null) return false;

  if (fullPaperOnly) {
    return questionNumber === 31;
  }
  return questionNumber >= 31 && questionNumber <= 40;
};

interface TextSegment {
  text: string;
  bold?: boolean;
}

interface WrappedLine {
  segments: TextSegment[];
}

const wrapRichSegments = (
  segments: TextSegment[],
  maxWidth: number,
  fontSize: number,
  regularFont: PDFFont,
  boldFont: PDFFont,
): WrappedLine[] => {
  const words: Array<{ text: string; bold: boolean }> = [];
  for (const seg of segments) {
    const parts = seg.text.split(/(\s+)/);
    for (const part of parts) {
      if (part.length > 0) {
        words.push({ text: part, bold: Boolean(seg.bold) });
      }
    }
  }

  const lines: WrappedLine[] = [];
  let currentLine: TextSegment[] = [];
  let currentWidth = 0;

  const measure = (text: string, bold: boolean) =>
    (bold ? boldFont : regularFont).widthOfTextAtSize(text, fontSize);

  for (const word of words) {
    const isWhitespace = /^\s+$/.test(word.text);
    if (isWhitespace && currentLine.length === 0) continue;

    const w = measure(word.text, word.bold);
    if (!isWhitespace && currentWidth + w > maxWidth && currentLine.length > 0) {
      // Trim trailing whitespace from current line
      while (currentLine.length > 0 && /^\s+$/.test(currentLine[currentLine.length - 1].text)) {
        currentLine.pop();
      }
      lines.push({ segments: currentLine });
      currentLine = [];
      currentWidth = 0;
    }

    currentLine.push({ text: word.text, bold: word.bold });
    currentWidth += w;
  }

  while (currentLine.length > 0 && /^\s+$/.test(currentLine[currentLine.length - 1].text)) {
    currentLine.pop();
  }
  if (currentLine.length > 0) {
    lines.push({ segments: currentLine });
  }

  return lines;
};

const drawRichLine = (
  page: PDFPage,
  line: WrappedLine,
  x: number,
  y: number,
  fontSize: number,
  regularFont: PDFFont,
  boldFont: PDFFont,
  align: 'left' | 'center' = 'left',
  centerWidth = 0,
) => {
  let startX = x;
  if (align === 'center') {
    const totalWidth = line.segments.reduce(
      (sum, seg) => sum + (seg.bold ? boldFont : regularFont).widthOfTextAtSize(seg.text, fontSize),
      0,
    );
    startX = x + (centerWidth - totalWidth) / 2;
  }

  let cursorX = startX;
  for (const seg of line.segments) {
    const font = seg.bold ? boldFont : regularFont;
    page.drawText(seg.text, {
      x: cursorX,
      y,
      size: fontSize,
      font,
      color: rgb(0, 0, 0),
    });
    cursorX += font.widthOfTextAtSize(seg.text, fontSize);
  }
};

const PARAGRAPH_1: TextSegment[] = [
  { text: 'For each of the questions in this section, one or more of the three numbered statements ' },
  { text: '1', bold: true },
  { text: ' to ' },
  { text: '3', bold: true },
  { text: ' may be correct.' },
];

const PARAGRAPH_2: TextSegment[] = [
  { text: 'Decide whether each of the statements is or is not correct (you may find it helpful to put a tick against the statements that you consider to be correct).' },
];

const PARAGRAPH_3: TextSegment[] = [
  { text: 'The responses ' },
  { text: 'A', bold: true },
  { text: ' to ' },
  { text: 'D', bold: true },
  { text: ' should be selected on the basis of' },
];

const PARAGRAPH_4: TextSegment[] = [
  { text: 'No other combination of statements is used as a correct response.' },
];

const TABLE_COLUMNS: Array<{ header: string; rows: TextSegment[][] }> = [
  {
    header: 'A',
    rows: [
      [{ text: '1', bold: true }, { text: ', ', bold: true }, { text: '2', bold: true }, { text: ' and ' }, { text: '3', bold: true }],
      [{ text: 'are' }],
      [{ text: 'correct' }],
    ],
  },
  {
    header: 'B',
    rows: [
      [{ text: '1', bold: true }, { text: ' and ' }, { text: '2', bold: true }],
      [{ text: 'only are' }],
      [{ text: 'correct' }],
    ],
  },
  {
    header: 'C',
    rows: [
      [{ text: '2', bold: true }, { text: ' and ' }, { text: '3', bold: true }],
      [{ text: 'only are' }],
      [{ text: 'correct' }],
    ],
  },
  {
    header: 'D',
    rows: [
      [{ text: '1', bold: true }, { text: ' only' }],
      [{ text: 'is' }],
      [{ text: 'correct' }],
    ],
  },
];

interface SectionBLayout {
  fontSize: number;
  lineHeight: number;
  paraGap: number;
  tableGap: number;
  headerRowH: number;
  bodyRowH: number;
  tableInsetX: number;
  p1Lines: WrappedLine[];
  p2Lines: WrappedLine[];
  p3Lines: WrappedLine[];
  p4Lines: WrappedLine[];
  totalHeight: number;
}

const computeSectionBLayout = (
  width: number,
  regularFont: PDFFont,
  boldFont: PDFFont,
): SectionBLayout => {
  const scale = Math.min(1.1, Math.max(0.75, width / 515));
  const fontSize = 9.5 * scale;
  const lineHeight = 12.5 * scale;
  const paraGap = 6 * scale;
  const tableGap = 7 * scale;
  const headerRowH = 19 * scale;
  const bodyRowH = 44 * scale;
  const tableInsetX = 16 * scale;

  const p1Lines = wrapRichSegments(PARAGRAPH_1, width, fontSize, regularFont, boldFont);
  const p2Lines = wrapRichSegments(PARAGRAPH_2, width, fontSize, regularFont, boldFont);
  const p3Lines = wrapRichSegments(PARAGRAPH_3, width, fontSize, regularFont, boldFont);
  const p4Lines = wrapRichSegments(PARAGRAPH_4, width, fontSize, regularFont, boldFont);

  const totalHeight =
    p1Lines.length * lineHeight +
    paraGap +
    p2Lines.length * lineHeight +
    paraGap +
    p3Lines.length * lineHeight +
    tableGap +
    headerRowH +
    bodyRowH +
    tableGap +
    p4Lines.length * lineHeight +
    4 * scale;

  return {
    fontSize,
    lineHeight,
    paraGap,
    tableGap,
    headerRowH,
    bodyRowH,
    tableInsetX,
    p1Lines,
    p2Lines,
    p3Lines,
    p4Lines,
    totalHeight,
  };
};

export const drawCambridgeChemSectionB = (
  page: PDFPage,
  x: number,
  topY: number,
  width: number,
  regularFont: PDFFont,
  boldFont: PDFFont,
): number => {
  const layout = computeSectionBLayout(width, regularFont, boldFont);
  const {
    fontSize,
    lineHeight,
    paraGap,
    tableGap,
    headerRowH,
    bodyRowH,
    tableInsetX,
    p1Lines,
    p2Lines,
    p3Lines,
    p4Lines,
    totalHeight,
  } = layout;

  let cursorY = topY - fontSize;

  for (const line of p1Lines) {
    drawRichLine(page, line, x, cursorY, fontSize, regularFont, boldFont);
    cursorY -= lineHeight;
  }
  cursorY -= paraGap;

  for (const line of p2Lines) {
    drawRichLine(page, line, x, cursorY, fontSize, regularFont, boldFont);
    cursorY -= lineHeight;
  }
  cursorY -= paraGap;

  for (const line of p3Lines) {
    drawRichLine(page, line, x, cursorY, fontSize, regularFont, boldFont);
    cursorY -= lineHeight;
  }

  cursorY -= tableGap - fontSize;

  // Draw table
  const tableX = x + tableInsetX;
  const tableW = width - 2 * tableInsetX;
  const colW = tableW / 4;
  const tableTopY = cursorY;
  const headerBottomY = tableTopY - headerRowH;
  const tableBottomY = headerBottomY - bodyRowH;
  const borderColor = rgb(0, 0, 0);
  const borderWidth = 0.75;

  // Outer rectangle
  page.drawRectangle({
    x: tableX,
    y: tableBottomY,
    width: tableW,
    height: headerRowH + bodyRowH,
    borderColor,
    borderWidth,
  });

  // Header divider
  page.drawLine({
    start: { x: tableX, y: headerBottomY },
    end: { x: tableX + tableW, y: headerBottomY },
    thickness: borderWidth,
    color: borderColor,
  });

  // Vertical column dividers
  for (let c = 1; c < 4; c++) {
    const colX = tableX + c * colW;
    page.drawLine({
      start: { x: colX, y: tableBottomY },
      end: { x: colX, y: tableTopY },
      thickness: borderWidth,
      color: borderColor,
    });
  }

  // Column contents
  for (let c = 0; c < TABLE_COLUMNS.length; c++) {
    const col = TABLE_COLUMNS[c];
    const colX = tableX + c * colW;

    const headerW = boldFont.widthOfTextAtSize(col.header, fontSize);
    page.drawText(col.header, {
      x: colX + (colW - headerW) / 2,
      y: headerBottomY + (headerRowH - fontSize * 0.72) / 2,
      size: fontSize,
      font: boldFont,
      color: rgb(0, 0, 0),
    });

    const bodyTextHeight = col.rows.length * lineHeight - (lineHeight - fontSize);
    let rowY = headerBottomY - (bodyRowH - bodyTextHeight) / 2 - fontSize * 0.8;
    for (const rowSegments of col.rows) {
      drawRichLine(
        page,
        { segments: rowSegments },
        colX,
        rowY,
        fontSize,
        regularFont,
        boldFont,
        'center',
        colW,
      );
      rowY -= lineHeight;
    }
  }

  cursorY = tableBottomY - tableGap - fontSize;

  for (const line of p4Lines) {
    drawRichLine(page, line, x, cursorY, fontSize, regularFont, boldFont);
    cursorY -= lineHeight;
  }

  return totalHeight;
};

/**
 * Prepends the Cambridge A-Level Chemistry Paper 1 Section B rubric above the
 * first page of a single-question PDF and returns the modified PDF bytes.
 */
export const prependCambridgeChemSectionBToPdfBytes = async (
  pdfBytes: Uint8Array | ArrayBuffer,
): Promise<Uint8Array> => {
  const inputBytes = pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes);
  try {
    const srcPdf = await PDFDocument.load(inputBytes);
    if (srcPdf.getPageCount() === 0) return inputBytes;

    const outPdf = await PDFDocument.create();
    const regularFont = await outPdf.embedFont(StandardFonts.Helvetica);
    const boldFont = await outPdf.embedFont(StandardFonts.HelveticaBold);

    const firstPage = srcPdf.getPages()[0];
    const { embedded, width: origW, height: origH } = await embedVisiblePage(outPdf, firstPage);

    const sideMargin = 20;
    const topPad = 14;
    const gap = 12;
    const pageW = Math.max(origW, 520);
    const boxW = pageW - 2 * sideMargin;
    const { totalHeight: boxH } = computeSectionBLayout(boxW, regularFont, boldFont);

    const newPageH = origH + boxH + topPad + gap;
    const newPage = outPdf.addPage([pageW, newPageH]);

    drawCambridgeChemSectionB(
      newPage,
      sideMargin,
      newPageH - topPad,
      boxW,
      regularFont,
      boldFont,
    );

    newPage.drawPage(embedded, {
      x: (pageW - origW) / 2,
      y: 0,
      width: origW,
      height: origH,
    });

    if (srcPdf.getPageCount() > 1) {
      const remainingIndices = Array.from({ length: srcPdf.getPageCount() - 1 }, (_, idx) => idx + 1);
      const copiedPages = await outPdf.copyPages(srcPdf, remainingIndices);
      for (const copied of copiedPages) {
        outPdf.addPage(copied);
      }
    }

    return await outPdf.save();
  } catch (err) {
    console.warn('[CambridgeChemSectionB] Failed to prepend Section B rubric:', err);
    return inputBytes;
  }
};
