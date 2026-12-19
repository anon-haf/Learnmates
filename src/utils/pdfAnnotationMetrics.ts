/**
 * Annotation geometry is defined in PDF user space (1 unit ≈ 1/72 inch),
 * matching pdf.js viewport coordinates at scale 1.
 */

export function pdfStrokeWidthInCanvasPixels(
  sizeInPdfUnits: number,
  canvasWidthPx: number,
  pdfPageWidthAtScale1: number
): number {
  if (!Number.isFinite(sizeInPdfUnits) || sizeInPdfUnits <= 0) return 1;
  if (!Number.isFinite(canvasWidthPx) || canvasWidthPx <= 0) return sizeInPdfUnits;
  if (!Number.isFinite(pdfPageWidthAtScale1) || pdfPageWidthAtScale1 <= 0) {
    return sizeInPdfUnits;
  }
  return sizeInPdfUnits * (canvasWidthPx / pdfPageWidthAtScale1);
}

/** Fallback density used only when the display width is unavailable. */
export const PDF_OUTPUT_DEVICE_PIXEL_RATIO = 2;

// Every page is rasterised to this fixed pixel width no matter the device or the
// on-screen container size. Because the canvas buffer = displayWidth * DPR, we
// derive the DPR from the target width, so phones, tablets and laptops all get
// the exact same resolution instead of a per-screen one.
export const PDF_TARGET_RENDER_WIDTH_PX = 2048;

export function getPdfOutputDevicePixelRatio(displayWidth: number): number {
  if (!Number.isFinite(displayWidth) || displayWidth <= 0) {
    return PDF_OUTPUT_DEVICE_PIXEL_RATIO;
  }
  return PDF_TARGET_RENDER_WIDTH_PX / displayWidth;
}

export const ANNOTATION_TEXT_BASE_SIZE = 12;
export const ANNOTATION_TEXT_SIZE_SCALES = [0.25, 0.5, 1, 2, 3, 5] as const;
export const ANNOTATION_TEXT_SIZE_MIN_LEVEL = 1;
export const ANNOTATION_TEXT_SIZE_MAX_LEVEL = ANNOTATION_TEXT_SIZE_SCALES.length;
export const DEFAULT_ANNOTATION_TEXT_SIZE_LEVEL = 3;

/** Convert a 1–6 annotation text size level to PDF user-space font size. */
export function annotationTextSizeForLevel(level: number): number {
  const index = Math.min(
    ANNOTATION_TEXT_SIZE_SCALES.length - 1,
    Math.max(0, Math.round(level) - 1)
  );
  return ANNOTATION_TEXT_BASE_SIZE * ANNOTATION_TEXT_SIZE_SCALES[index];
}

/** Map a PDF user-space font size to the nearest 1–6 annotation text size level. */
export function levelForAnnotationTextSize(size: number): number {
  if (!Number.isFinite(size) || size <= 0) {
    return DEFAULT_ANNOTATION_TEXT_SIZE_LEVEL;
  }
  let bestLevel = DEFAULT_ANNOTATION_TEXT_SIZE_LEVEL;
  let bestDiff = Infinity;
  for (let i = 0; i < ANNOTATION_TEXT_SIZE_SCALES.length; i++) {
    const candidate = ANNOTATION_TEXT_BASE_SIZE * ANNOTATION_TEXT_SIZE_SCALES[i];
    const diff = Math.abs(candidate - size);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestLevel = i + 1;
    }
  }
  return bestLevel;
}
