import { getAssetAuthHeaders, resolveFromR2 } from './r2Utils';
import { getRawPaperBaseName } from './topicalHelpers';

export interface FullPaperLookupParams {
  level?: string;
  board?: string;
  subject?: string;
  unit?: string;
  paperBaseName?: string;
  kind: 'Q' | 'MS';
}

/**
 * Derive the base paper name (without extension or trailing question number)
 * matching the filenames stored under `pastpapers/.../<base> Q.pdf`
 * and `<base> MS.pdf`.
 */
export function getFullPaperBaseName(
  firstFileName?: string | null,
  fallbackDisplayName?: string | null
): string {
  if (firstFileName) {
    const base = getRawPaperBaseName(firstFileName);
    if (base) return base;
  }
  return (fallbackDisplayName || '').replace(/\s+/g, ' ').trim();
}

/**
 * Build the asset path for a prebuilt full past paper PDF in R2.
 */
export function getFullPaperAssetPath({
  level,
  board,
  subject,
  unit,
  paperBaseName,
  kind,
}: FullPaperLookupParams): string | null {
  if (!level || !board || !subject || !unit || !paperBaseName) {
    return null;
  }
  return `pastpapers/${level}/${board}/${subject}/${unit}/${paperBaseName} ${kind}.pdf`;
}

/**
 * Attempt to fetch a prebuilt full `Q.pdf` or `MS.pdf` from the pastpapers R2
 * asset directory.
 * Returns a PDF Blob if found, or `null` so callers can fall back to generating
 * the merged PDF from individual topical questions.
 */
export async function fetchFullPaperPdfBlob(
  params: FullPaperLookupParams
): Promise<Blob | null> {
  const assetPath = getFullPaperAssetPath(params);
  if (!assetPath) return null;

  try {
    const assetUrl = await resolveFromR2(assetPath);
    if (!assetUrl) return null;

    const response = await fetch(assetUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/pdf,*/*',
        ...getAssetAuthHeaders(),
      },
    });

    if (!response.ok) {
      return null;
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    // Guard against SPA fallback returning index.html with 200 OK
    if (contentType.includes('text/html') || contentType.includes('application/json')) {
      return null;
    }

    const blob = await response.blob();
    const blobType = (blob.type || '').toLowerCase();
    const effectiveType = contentType || blobType;

    if (blob.size === 0) {
      return null;
    }

    if (effectiveType.includes('pdf')) {
      return blob;
    }

    return null;
  } catch {
    return null;
  }
}
