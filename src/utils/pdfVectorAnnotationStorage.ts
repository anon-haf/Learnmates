import { pdfStrokeWidthInCanvasPixels } from './pdfAnnotationMetrics';

export type Point = { x: number; y: number };

export type VectorStroke = {
  type: 'freehand';
  tool: 'pen' | 'eraser';
  points: Point[];
  color: string;
  size: number;
};

export type VectorShape = {
  type: 'line' | 'rectangle' | 'ellipse' | 'check';
  start: Point;
  end: Point;
  color: string;
  size: number;
};

export type VectorText = {
  type: 'text';
  position: Point;
  text: string;
  color: string;
  size: number;
  width?: number;
};

export type VectorAction = VectorStroke | VectorShape | VectorText;

function actionPath(action: VectorAction, coordinateScale: number): Point[] {
  if (action.type === 'freehand') return action.points;
  if (action.type === 'text') {
    const width = (action.width ?? Math.max(action.size, action.text.length * action.size * 0.6)) *
      coordinateScale;
    const estimatedLines = action.width
      ? Math.ceil(
          (action.text.length * action.size * 0.6) /
            Math.max(action.width, action.size)
        )
      : 1;
    const height =
      Math.max(1, action.text.split('\n').length, estimatedLines) *
      action.size *
      1.25 *
      coordinateScale;
    return [
      action.position,
      { x: action.position.x + width, y: action.position.y },
      { x: action.position.x + width, y: action.position.y + height },
      { x: action.position.x, y: action.position.y + height },
      action.position,
    ];
  }

  if (action.type === 'line') return [action.start, action.end];
  if (action.type === 'rectangle') {
    return [
      action.start,
      { x: action.end.x, y: action.start.y },
      action.end,
      { x: action.start.x, y: action.end.y },
      action.start,
    ];
  }

  if (action.type === 'check') {
    const minX = Math.min(action.start.x, action.end.x);
    const minY = Math.min(action.start.y, action.end.y);
    const w = Math.abs(action.end.x - action.start.x);
    const h = Math.abs(action.end.y - action.start.y);
    return [
      { x: minX + w * 0.1, y: minY + h * 0.55 },
      { x: minX + w * 0.38, y: minY + h * 0.85 },
      { x: minX + w * 0.9, y: minY + h * 0.15 },
    ];
  }

  const centerX = (action.start.x + action.end.x) / 2;
  const centerY = (action.start.y + action.end.y) / 2;
  const radiusX = Math.abs(action.end.x - action.start.x) / 2;
  const radiusY = Math.abs(action.end.y - action.start.y) / 2;
  return Array.from({ length: 49 }, (_, index) => {
    const angle = (index / 48) * Math.PI * 2;
    return {
      x: centerX + Math.cos(angle) * radiusX,
      y: centerY + Math.sin(angle) * radiusY,
    };
  });
}

function getPathBounds(points: Point[]) {
  return points.reduce(
    (bounds, point) => ({
      minX: Math.min(bounds.minX, point.x),
      minY: Math.min(bounds.minY, point.y),
      maxX: Math.max(bounds.maxX, point.x),
      maxY: Math.max(bounds.maxY, point.y),
    }),
    {
      minX: Infinity,
      minY: Infinity,
      maxX: -Infinity,
      maxY: -Infinity,
    }
  );
}

function pointSegmentDistanceSquared(point: Point, start: Point, end: Point) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) {
    const px = point.x - start.x;
    const py = point.y - start.y;
    return px * px + py * py;
  }

  const projection = Math.max(
    0,
    Math.min(
      1,
      ((point.x - start.x) * dx + (point.y - start.y) * dy) /
        lengthSquared
    )
  );
  const px = point.x - (start.x + projection * dx);
  const py = point.y - (start.y + projection * dy);
  return px * px + py * py;
}

function segmentsIntersect(a: Point, b: Point, c: Point, d: Point) {
  const cross = (p1: Point, p2: Point, p3: Point) =>
    (p2.x - p1.x) * (p3.y - p1.y) - (p2.y - p1.y) * (p3.x - p1.x);
  const onSegment = (p1: Point, p2: Point, point: Point) =>
    point.x >= Math.min(p1.x, p2.x) &&
    point.x <= Math.max(p1.x, p2.x) &&
    point.y >= Math.min(p1.y, p2.y) &&
    point.y <= Math.max(p1.y, p2.y);
  const abC = cross(a, b, c);
  const abD = cross(a, b, d);
  const cdA = cross(c, d, a);
  const cdB = cross(c, d, b);
  if (abC === 0 && onSegment(a, b, c)) return true;
  if (abD === 0 && onSegment(a, b, d)) return true;
  if (cdA === 0 && onSegment(c, d, a)) return true;
  if (cdB === 0 && onSegment(c, d, b)) return true;
  return abC * abD < 0 && cdA * cdB < 0;
}

function pointInPolygon(point: Point, polygon: Point[]) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const current = polygon[i];
    const previous = polygon[j];
    const crosses =
      (current.y > point.y) !== (previous.y > point.y) &&
      point.x <
        ((previous.x - current.x) * (point.y - current.y)) /
          (previous.y - current.y) +
          current.x;
    if (crosses) inside = !inside;
  }
  return inside;
}

function pathsWithinDistance(
  first: Point[],
  second: Point[],
  distance: number
) {
  if (first.length === 0 || second.length === 0) return false;
  const distanceSquared = distance * distance;
  const bounds = (points: Point[]) => points.reduce(
    (result, point) => ({
      minX: Math.min(result.minX, point.x),
      minY: Math.min(result.minY, point.y),
      maxX: Math.max(result.maxX, point.x),
      maxY: Math.max(result.maxY, point.y),
    }),
    {
      minX: Infinity,
      minY: Infinity,
      maxX: -Infinity,
      maxY: -Infinity,
    }
  );
  const firstBounds = bounds(first);
  const secondBounds = bounds(second);
  if (
    firstBounds.maxX + distance < secondBounds.minX ||
    secondBounds.maxX + distance < firstBounds.minX ||
    firstBounds.maxY + distance < secondBounds.minY ||
    secondBounds.maxY + distance < firstBounds.minY
  ) {
    return false;
  }

  const firstSegments = first.length === 1
    ? [[first[0], first[0]] as const]
    : first.slice(1).map((point, index) => [first[index], point] as const);
  const secondSegments = second.length === 1
    ? [[second[0], second[0]] as const]
    : second.slice(1).map((point, index) => [second[index], point] as const);

  for (const [a, b] of firstSegments) {
    for (const [c, d] of secondSegments) {
      if (
        Math.max(a.x, b.x) + distance < Math.min(c.x, d.x) ||
        Math.max(c.x, d.x) + distance < Math.min(a.x, b.x) ||
        Math.max(a.y, b.y) + distance < Math.min(c.y, d.y) ||
        Math.max(c.y, d.y) + distance < Math.min(a.y, b.y)
      ) {
        continue;
      }
      if (segmentsIntersect(a, b, c, d)) return true;
      if (
        pointSegmentDistanceSquared(a, c, d) <= distanceSquared ||
        pointSegmentDistanceSquared(b, c, d) <= distanceSquared ||
        pointSegmentDistanceSquared(c, a, b) <= distanceSquared ||
        pointSegmentDistanceSquared(d, a, b) <= distanceSquared
      ) {
        return true;
      }
    }
  }
  return false;
}

export function eraseIntersectingVectorActions(
  actions: VectorAction[],
  eraser: VectorStroke,
  pageWidth: number,
  pdfPageWidthAtScale1: number
): VectorAction[] {
  if (eraser.tool !== 'eraser' || eraser.points.length === 0) return actions;

  const coordinateScale =
    pdfPageWidthAtScale1 > 0 ? pageWidth / pdfPageWidthAtScale1 : 1;
  const eraserRadius = (eraser.size * coordinateScale) / 2;
  return actions.filter((action) => {
    if (action.type === 'freehand' && action.tool === 'eraser') return true;

    if (action.type === 'text') {
      const textPath = actionPath(action, coordinateScale);
      if (eraser.points.some((point) => pointInPolygon(point, textPath))) {
        return false;
      }
      return !pathsWithinDistance(
        eraser.points,
        textPath,
        eraserRadius
      );
    }

    const actionRadius = (action.size * coordinateScale) / 2;
    return !pathsWithinDistance(
      eraser.points,
      actionPath(action, coordinateScale),
      eraserRadius + actionRadius
    );
  });
}

export type StoredVectorPage = {
  width: number;
  height: number;
  actions: VectorAction[];
  pdfPageWidthAtScale1?: number;
  rasterFallback?: string;
  /** Width/height of the actual PDF page raster inside the (possibly taller)
   *  annotation canvas. When the canvas is extended with extra annotatable
   *  space below the page, the page raster is anchored at the canvas top-left
   *  and these keep stroke sizes/scaling tied to the page rather than the
   *  extended canvas. */
  pageBufferWidth?: number;
  pageBufferHeight?: number;
};

export type StoredVectorAnnotations = {
  version: 2;
  pdfUrl: string;
  savedAt: number;
  pages: Record<string, StoredVectorPage>;
};

/**
 * Maps an annotation canvas to the size of the PDF page raster it contains.
 * The page is always anchored at the canvas top-left, so coordinates are in the
 * same space; only stroke sizing/scaling needs to know the page region.
 */
const canvasPageBuffers = new WeakMap<
  HTMLCanvasElement,
  { width: number; height: number }
>();

export function setCanvasPageBuffer(
  canvas: HTMLCanvasElement,
  width: number,
  height: number
) {
  canvasPageBuffers.set(canvas, { width, height });
}

export function getCanvasPageBuffer(
  canvas: HTMLCanvasElement | null | undefined
): { width: number; height: number } | undefined {
  if (!canvas) return undefined;
  return canvasPageBuffers.get(canvas);
}

const STORAGE_PREFIX = 'pdf-annotations-vector:';

function hashPdfUrl(url: string): string {
  let hash = 0;
  for (let i = 0; i < url.length; i++) {
    hash = (hash << 5) - hash + url.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash).toString(36);
}

function storageKey(pdfUrl: string) {
  return `${STORAGE_PREFIX}${hashPdfUrl(pdfUrl)}`;
}

export function loadAnnotations(pdfUrl: string): StoredVectorAnnotations | null {
  try {
    const raw = localStorage.getItem(storageKey(pdfUrl));
    if (!raw) return null;

    const parsed = JSON.parse(raw) as StoredVectorAnnotations;
    if (parsed.version !== 2 || !parsed.pages) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveAnnotations(
  pdfUrl: string,
  pages: Record<number, StoredVectorPage>
) {
  const key = storageKey(pdfUrl);
  const pageEntries = Object.entries(pages);

  if (pageEntries.length === 0) {
    localStorage.removeItem(key);
    return;
  }

  const payload: StoredVectorAnnotations = {
    version: 2,
    pdfUrl,
    savedAt: Date.now(),
    pages: Object.fromEntries(pageEntries.map(([page, data]) => [String(page), data])),
  };

  localStorage.setItem(key, JSON.stringify(payload));
}

export function clearStoredAnnotations(pdfUrl: string) {
  localStorage.removeItem(storageKey(pdfUrl));
}

export function canvasHasContent(canvas: HTMLCanvasElement): boolean {
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  const { width, height } = canvas;
  if (width === 0 || height === 0) return false;

  const step = Math.max(1, Math.floor(Math.min(width, height) / 40));
  const data = ctx.getImageData(0, 0, width, height).data;

  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const alpha = data[(y * width + x) * 4 + 3];
      if (alpha > 0) return true;
    }
  }

  return false;
}

/** Capture legacy canvas-only annotations as a raster fallback. */
export function exportCanvasAnnotation(
  canvas: HTMLCanvasElement
): StoredVectorPage | null {
  if (!canvasHasContent(canvas)) return null;

  const rasterFallback = canvas.toDataURL('image/png');

  return {
    width: canvas.width,
    height: canvas.height,
    actions: [],
    rasterFallback,
  };
}

/**
 * Redraw all vector actions and raster fallback onto a canvas.
 *
 * `pageBufferWidth`/`pageBufferHeight` describe the size of the actual PDF
 * page raster inside the annotation canvas. When the canvas is extended with
 * extra annotatable space below the page, the page raster is anchored at the
 * canvas top-left, so the page shares the canvas coordinate origin and strokes
 * are simply sized relative to the page raster (not the extended canvas).
 */
export function applyStoredAnnotation(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  stored: StoredVectorPage,
  pdfPageWidthAtScale1?: number,
  pageBufferWidth?: number,
  pageBufferHeight?: number
): Promise<void> {
  return new Promise((resolve) => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const pageWidthScale1 =
      pdfPageWidthAtScale1 && pdfPageWidthAtScale1 > 0
        ? pdfPageWidthAtScale1
        : stored.pdfPageWidthAtScale1 && stored.pdfPageWidthAtScale1 > 0
          ? stored.pdfPageWidthAtScale1
          : stored.width > 0
            ? stored.width
            : canvas.width;

    const storedWidth = stored.width > 0 ? stored.width : canvas.width;
    const storedHeight = stored.height > 0 ? stored.height : canvas.height;

    // The page raster may be smaller than the canvas when extra annotatable
    // space was added below the page. The page shares the canvas top-left
    // origin, so strokes are sized relative to the page raster only.
    const canvasBuffer = getCanvasPageBuffer(canvas);
    const pageW =
      pageBufferWidth ??
      canvasBuffer?.width ??
      stored.pageBufferWidth ??
      canvas.width;
    const pageH =
      pageBufferHeight ??
      canvasBuffer?.height ??
      stored.pageBufferHeight ??
      canvas.height;
    const offsetX = 0;
    const offsetY = 0;

    const applyVectors = () => {
      for (const action of stored.actions) {
        if (action.type === 'freehand') {
          applyStroke(
            ctx,
            action,
            storedWidth,
            storedHeight,
            pageWidthScale1,
            offsetX,
            offsetY,
            pageW,
            pageH
          );
        } else if (action.type === 'text') {
          applyText(
            ctx,
            action,
            storedWidth,
            storedHeight,
            pageWidthScale1,
            offsetX,
            offsetY,
            pageW,
            pageH
          );
        } else {
          applyShape(
            ctx,
            action,
            storedWidth,
            storedHeight,
            pageWidthScale1,
            offsetX,
            offsetY,
            pageW,
            pageH
          );
        }
      }
      ctx.globalCompositeOperation = 'source-over';
    };

    if (stored.rasterFallback) {
      const img = new Image();
      let hasResolved = false;
      const done = () => {
        if (!hasResolved) {
          hasResolved = true;
          resolve();
        }
      };
      img.onload = () => {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, offsetX, offsetY, pageW, pageH);
        applyVectors();
        done();
      };
      img.onerror = () => {
        applyVectors();
        done();
      };
      img.src = stored.rasterFallback;
      if (img.complete && img.naturalWidth > 0) {
        ctx.drawImage(img, offsetX, offsetY, pageW, pageH);
        applyVectors();
        done();
      }
    } else {
      applyVectors();
      resolve();
    }
  });
}

export function redrawAfterVectorErase(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  previousActions: VectorAction[],
  remainingActions: VectorAction[],
  storedWidth: number,
  storedHeight: number,
  pdfPageWidthAtScale1: number,
  pageBufferWidth?: number,
  pageBufferHeight?: number
) {
  const remainingSet = new Set(remainingActions);
  const erasedActions = previousActions.filter((action) => !remainingSet.has(action));
  if (erasedActions.length === 0) return;

  const canvasBuffer = getCanvasPageBuffer(canvas);
  const pageW = pageBufferWidth ?? canvasBuffer?.width ?? canvas.width;
  const pageH = pageBufferHeight ?? canvasBuffer?.height ?? canvas.height;
  const offsetX = 0;
  const offsetY = 0;

  const coordinateScale =
    pdfPageWidthAtScale1 > 0 ? pageW / pdfPageWidthAtScale1 : 1;
  const erasedBounds = erasedActions.reduce((bounds, action) => {
    const pathBounds = getPathBounds(actionPath(action, coordinateScale));
    const radius = action.type === 'text'
      ? 1
      : (action.size * coordinateScale) / 2 + 1;
    return {
      minX: Math.min(bounds.minX, pathBounds.minX - radius),
      minY: Math.min(bounds.minY, pathBounds.minY - radius),
      maxX: Math.max(bounds.maxX, pathBounds.maxX + radius),
      maxY: Math.max(bounds.maxY, pathBounds.maxY + radius),
    };
  }, {
    minX: Infinity,
    minY: Infinity,
    maxX: -Infinity,
    maxY: -Infinity,
  });

  const scaleX = storedWidth > 0 ? pageW / storedWidth : 1;
  const scaleY = storedHeight > 0 ? pageH / storedHeight : 1;
  const left = Math.max(0, erasedBounds.minX * scaleX + offsetX);
  const top = Math.max(0, erasedBounds.minY * scaleY + offsetY);
  const right = Math.min(canvas.width, erasedBounds.maxX * scaleX + offsetX);
  const bottom = Math.min(canvas.height, erasedBounds.maxY * scaleY + offsetY);
  if (right <= left || bottom <= top) return;

  const clipBounds = {
    minX: (left - offsetX) / scaleX,
    minY: (top - offsetY) / scaleY,
    maxX: (right - offsetX) / scaleX,
    maxY: (bottom - offsetY) / scaleY,
  };
  ctx.clearRect(left, top, right - left, bottom - top);
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, right - left, bottom - top);
  ctx.clip();

  for (const action of remainingActions) {
    const pathBounds = getPathBounds(actionPath(action, coordinateScale));
    const radius = action.type === 'text'
      ? 1
      : (action.size * coordinateScale) / 2 + 1;
    if (
      pathBounds.maxX + radius < clipBounds.minX ||
      pathBounds.minX - radius > clipBounds.maxX ||
      pathBounds.maxY + radius < clipBounds.minY ||
      pathBounds.minY - radius > clipBounds.maxY
    ) {
      continue;
    }

    if (action.type === 'freehand') {
      applyStroke(
        ctx,
        action,
        storedWidth,
        storedHeight,
        pdfPageWidthAtScale1,
        offsetX,
        offsetY,
        pageW,
        pageH
      );
    } else if (action.type === 'text') {
      applyText(
        ctx,
        action,
        storedWidth,
        storedHeight,
        pdfPageWidthAtScale1,
        offsetX,
        offsetY,
        pageW,
        pageH
      );
    } else {
      applyShape(
        ctx,
        action,
        storedWidth,
        storedHeight,
        pdfPageWidthAtScale1,
        offsetX,
        offsetY,
        pageW,
        pageH
      );
    }
  }
  ctx.restore();
  ctx.globalCompositeOperation = 'source-over';
}

export function drawVectorText(
  ctx: CanvasRenderingContext2D,
  annotation: VectorText,
  position: Point,
  canvasWidth: number,
  pageWidthScale1: number
) {
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = annotation.color;
  const fontSize = pdfStrokeWidthInCanvasPixels(
    annotation.size,
    canvasWidth,
    pageWidthScale1
  );
  const maxWidth = annotation.width
    ? pdfStrokeWidthInCanvasPixels(
        annotation.width,
        canvasWidth,
        pageWidthScale1
      )
    : Infinity;
  ctx.font = `${fontSize}px sans-serif`;
  ctx.textBaseline = 'top';
  const lineHeight = fontSize * 1.25;
  const lines = wrapCanvasText(ctx, annotation.text, maxWidth);
  lines.forEach((line, index) =>
    ctx.fillText(line, position.x, position.y + index * lineHeight)
  );
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
) {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    const tokens = paragraph.match(/ +|[^ ]+/g) ?? [];
    for (const token of tokens) {
      if (
        line &&
        Number.isFinite(maxWidth) &&
        ctx.measureText(line + token).width > maxWidth
      ) {
        lines.push(line);
        line = '';
      }

      let remaining = token;
      while (
        Number.isFinite(maxWidth) &&
        remaining &&
        ctx.measureText(remaining).width > maxWidth
      ) {
        let splitAt = 1;
        while (
          splitAt < remaining.length &&
          ctx.measureText(remaining.slice(0, splitAt + 1)).width <= maxWidth
        ) {
          splitAt += 1;
        }
        const segment = remaining.slice(0, splitAt);
        const candidate = line + segment;
        if (line && ctx.measureText(candidate).width > maxWidth) {
          lines.push(line);
          line = segment;
        } else {
          line = candidate;
        }
        lines.push(line);
        line = '';
        remaining = remaining.slice(splitAt);
      }

      if (!remaining) continue;
      const candidate = line + remaining;
      if (line && ctx.measureText(candidate).width > maxWidth) {
        lines.push(line);
        line = remaining;
      } else {
        line = candidate;
      }
    }
    lines.push(line);
  }
  return lines;
}

export function isPointOnVectorText(
  ctx: CanvasRenderingContext2D,
  annotation: VectorText,
  position: Point,
  point: Point,
  canvasWidth: number,
  pageWidthScale1: number
) {
  const fontSize = pdfStrokeWidthInCanvasPixels(
    annotation.size,
    canvasWidth,
    pageWidthScale1
  );
  const maxWidth = annotation.width
    ? pdfStrokeWidthInCanvasPixels(
        annotation.width,
        canvasWidth,
        pageWidthScale1
      )
    : Infinity;
  ctx.save();
  ctx.font = `${fontSize}px sans-serif`;
  const lines = wrapCanvasText(ctx, annotation.text, maxWidth);
  const lineHeight = fontSize * 1.25;
  let hit = false;
  lines.forEach((line, lineIndex) => {
    if (hit) return;
    const lineTop = position.y + lineIndex * lineHeight;
    let prefix = '';
    for (const character of line) {
      const startX = position.x + ctx.measureText(prefix).width;
      const endX = startX + ctx.measureText(character).width;
      if (
        !/\s/.test(character) &&
        point.x >= startX - 1 &&
        point.x <= endX + 1 &&
        point.y >= lineTop &&
        point.y <= lineTop + fontSize
      ) {
        hit = true;
        return;
      }
      prefix += character;
    }
  });
  ctx.restore();
  return hit;
}

export function getVectorTextBounds(
  ctx: CanvasRenderingContext2D,
  annotation: VectorText,
  position: Point,
  canvasWidth: number,
  pageWidthScale1: number
) {
  const fontSize = pdfStrokeWidthInCanvasPixels(
    annotation.size,
    canvasWidth,
    pageWidthScale1
  );
  const maxWidth = annotation.width
    ? pdfStrokeWidthInCanvasPixels(
        annotation.width,
        canvasWidth,
        pageWidthScale1
      )
    : Infinity;
  ctx.save();
  ctx.font = `${fontSize}px sans-serif`;
  const lineHeight = fontSize * 1.25;
  const lines = wrapCanvasText(ctx, annotation.text, maxWidth);
  const widestLine = lines.reduce(
    (width, line) => Math.max(width, ctx.measureText(line).width),
    0
  );
  ctx.restore();
  return {
    left: position.x,
    top: position.y,
    width: Number.isFinite(maxWidth) ? maxWidth : widestLine,
    height: Math.max(1, lines.length) * lineHeight,
  };
}

function applyText(
  ctx: CanvasRenderingContext2D,
  annotation: VectorText,
  storedWidth: number,
  storedHeight: number,
  pageWidthScale1: number,
  offsetX: number,
  offsetY: number,
  pageW: number,
  pageH: number
) {
  const sx = storedWidth > 0 ? pageW / storedWidth : 1;
  const sy = storedHeight > 0 ? pageH / storedHeight : 1;
  drawVectorText(
    ctx,
    annotation,
    { x: annotation.position.x * sx + offsetX, y: annotation.position.y * sy + offsetY },
    pageW,
    pageWidthScale1
  );
}

function applyStroke(
  ctx: CanvasRenderingContext2D,
  stroke: VectorStroke,
  storedWidth: number,
  storedHeight: number,
  pageWidthScale1: number,
  offsetX: number,
  offsetY: number,
  pageW: number,
  pageH: number
) {
  if (stroke.points.length === 0) return;

  const sx = storedWidth > 0 ? pageW / storedWidth : 1;
  const sy = storedHeight > 0 ? pageH / storedHeight : 1;

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (stroke.tool === 'pen') {
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = pdfStrokeWidthInCanvasPixels(
      stroke.size,
      pageW,
      pageWidthScale1
    );
  } else {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.lineWidth = pdfStrokeWidthInCanvasPixels(
      stroke.size,
      pageW,
      pageWidthScale1
    );
  }

  const points = stroke.points.map((point) => ({
    x: point.x * sx + offsetX,
    y: point.y * sy + offsetY,
  }));

  if (points.length === 1) {
    ctx.beginPath();
    ctx.arc(
      points[0].x,
      points[0].y,
      ctx.lineWidth / 2,
      0,
      2 * Math.PI
    );
    ctx.fillStyle = stroke.tool === 'pen' ? stroke.color : '#000';
    ctx.fill();
  } else {
    ctx.beginPath();
    if (points.length === 2) {
      ctx.moveTo(points[0].x, points[0].y);
      ctx.lineTo(points[1].x, points[1].y);
    } else {
      ctx.moveTo(
        (points[0].x + points[1].x) / 2,
        (points[0].y + points[1].y) / 2
      );
      for (let i = 2; i < points.length; i++) {
        const previous = points[i - 1];
        const current = points[i];
        ctx.quadraticCurveTo(
          previous.x,
          previous.y,
          (previous.x + current.x) / 2,
          (previous.y + current.y) / 2
        );
      }
      const last = points[points.length - 1];
      ctx.lineTo(last.x, last.y);
    }
    ctx.stroke();
  }
  ctx.globalCompositeOperation = 'source-over';
}

function applyShape(
  ctx: CanvasRenderingContext2D,
  shape: VectorShape,
  storedWidth: number,
  storedHeight: number,
  pageWidthScale1: number,
  offsetX: number,
  offsetY: number,
  pageW: number,
  pageH: number
) {
  const sx = storedWidth > 0 ? pageW / storedWidth : 1;
  const sy = storedHeight > 0 ? pageH / storedHeight : 1;

  ctx.globalCompositeOperation = 'source-over';
  ctx.strokeStyle = shape.color;
  ctx.lineWidth = pdfStrokeWidthInCanvasPixels(
    shape.size,
    pageW,
    pageWidthScale1
  );
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const start = { x: shape.start.x * sx + offsetX, y: shape.start.y * sy + offsetY };
  const end = { x: shape.end.x * sx + offsetX, y: shape.end.y * sy + offsetY };
  const width = end.x - start.x;
  const height = end.y - start.y;

  ctx.beginPath();

  if (shape.type === 'line') {
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
  } else if (shape.type === 'rectangle') {
    ctx.rect(start.x, start.y, width, height);
  } else if (shape.type === 'ellipse') {
    const centerX = start.x + width / 2;
    const centerY = start.y + height / 2;
    const radiusX = Math.abs(width / 2);
    const radiusY = Math.abs(height / 2);

    ctx.ellipse(centerX, centerY, radiusX, radiusY, 0, 0, Math.PI * 2);
  } else if (shape.type === 'check') {
    const minX = Math.min(start.x, end.x);
    const minY = Math.min(start.y, end.y);
    const w = Math.abs(width);
    const h = Math.abs(height);
    ctx.moveTo(minX + w * 0.1, minY + h * 0.55);
    ctx.lineTo(minX + w * 0.38, minY + h * 0.85);
    ctx.lineTo(minX + w * 0.9, minY + h * 0.15);
  }

  ctx.stroke();
}

/**
 * Draw a single vector action straight onto a page canvas whose buffer already
 * shares the action's coordinate space (no extra scaling). Used to commit
 * instrument traces (ruler lines, compass circles) onto the ink layer without a
 * full redraw.
 */
export function drawVectorActionOnCanvas(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  action: VectorAction,
  pdfPageWidthAtScale1?: number
) {
  if (action.type === 'text') {
    applyText(ctx, action, canvas.width, canvas.height, pdfPageWidthAtScale1 ?? canvas.width, 0, 0, canvas.width, canvas.height);
    return;
  }
  if (action.type === 'freehand') {
    applyStroke(ctx, action, canvas.width, canvas.height, pdfPageWidthAtScale1 ?? canvas.width, 0, 0, canvas.width, canvas.height);
    return;
  }
  applyShape(
    ctx,
    action,
    canvas.width,
    canvas.height,
    pdfPageWidthAtScale1 ?? canvas.width,
    0,
    0,
    canvas.width,
    canvas.height
  );
}

/**
 * Selects indices of vector actions using either:
 * - `'touch'` (default): path lies inside the lasso polygon or is touched by it.
 * - `'enclose'`: forgiving circle-around selection where an object is selected
 *   if its center is inside the loop or at least half of its points are inside,
 *   so slightly missing an edge still selects it.
 */
export function selectVectorActionsByLasso(
  actions: VectorAction[],
  lassoPoints: Point[],
  coordinateScale: number,
  hitRadius: number,
  mode: 'touch' | 'enclose' = 'touch'
): number[] {
  if (lassoPoints.length === 0) return [];
  if (mode === 'enclose' && lassoPoints.length < 3) return [];
  const lassoBounds = getPathBounds(lassoPoints);
  const selected: number[] = [];
  actions.forEach((action, index) => {
    if (action.type === 'freehand' && action.tool === 'eraser') return;
    const path = actionPath(action, coordinateScale);
    if (path.length === 0) return;

    const actionRadius = (action.size * coordinateScale) / 2;
    const effectiveRadius = hitRadius + actionRadius;
    const bounds = getPathBounds(path);
    const overlaps =
      bounds.maxX + effectiveRadius >= lassoBounds.minX &&
      bounds.minX - effectiveRadius <= lassoBounds.maxX &&
      bounds.maxY + effectiveRadius >= lassoBounds.minY &&
      bounds.minY - effectiveRadius <= lassoBounds.maxY;
    if (!overlaps) return;

    if (mode === 'enclose') {
      const insideCount = path.reduce(
        (count, pt) => (pointInPolygon(pt, lassoPoints) ? count + 1 : count),
        0
      );
      if (insideCount / path.length >= 0.75) {
        selected.push(index);
      }
      return;
    }

    if (action.type === 'text') {
      const touchedText =
        lassoPoints.some((pt) => pointInPolygon(pt, path)) ||
        pathsWithinDistance(lassoPoints, path, hitRadius);
      if (touchedText) selected.push(index);
      return;
    }

    const hitByTouch = pathsWithinDistance(lassoPoints, path, effectiveRadius);
    const insidePolygon =
      lassoPoints.length >= 3 && path.some((pt) => pointInPolygon(pt, lassoPoints));
    if (hitByTouch || insidePolygon) {
      selected.push(index);
    }
  });
  return selected;
}

export function getVectorActionsBounds(
  actions: VectorAction[],
  indices: number[],
  coordinateScale: number
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const index of indices) {
    const action = actions[index];
    if (!action) continue;
    const path = actionPath(action, coordinateScale);
    if (path.length === 0) continue;
    const b = getPathBounds(path);
    const pad = (action.size * coordinateScale) / 2;
    minX = Math.min(minX, b.minX - pad);
    minY = Math.min(minY, b.minY - pad);
    maxX = Math.max(maxX, b.maxX + pad);
    maxY = Math.max(maxY, b.maxY + pad);
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY };
}

export function translateVectorAction(
  action: VectorAction,
  dx: number,
  dy: number
): VectorAction {
  if (action.type === 'freehand') {
    return {
      ...action,
      points: action.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
    };
  }
  if (action.type === 'text') {
    return {
      ...action,
      position: { x: action.position.x + dx, y: action.position.y + dy },
    };
  }
  return {
    ...action,
    start: { x: action.start.x + dx, y: action.start.y + dy },
    end: { x: action.end.x + dx, y: action.end.y + dy },
  };
}

export function scaleVectorAction(
  action: VectorAction,
  originX: number,
  originY: number,
  scale: number
): VectorAction {
  const scalePt = (p: Point): Point => ({
    x: originX + (p.x - originX) * scale,
    y: originY + (p.y - originY) * scale,
  });
  if (action.type === 'freehand') {
    return {
      ...action,
      points: action.points.map(scalePt),
      size: Math.max(0.5, action.size * scale),
    };
  }
  if (action.type === 'text') {
    return {
      ...action,
      position: scalePt(action.position),
      size: Math.max(4, action.size * scale),
      ...(action.width ? { width: Math.max(16, action.width * scale) } : {}),
    };
  }
  return {
    ...action,
    start: scalePt(action.start),
    end: scalePt(action.end),
    size: Math.max(0.5, action.size * scale),
  };
}

export function rotateVectorAction(
  action: VectorAction,
  centerX: number,
  centerY: number,
  angleRad: number,
  coordinateScale = 1
): VectorAction {
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  const rotPt = (p: Point): Point => {
    const dx = p.x - centerX;
    const dy = p.y - centerY;
    return {
      x: centerX + dx * cos - dy * sin,
      y: centerY + dx * sin + dy * cos,
    };
  };
  if (action.type === 'freehand') {
    return {
      ...action,
      points: action.points.map(rotPt),
    };
  }
  if (action.type === 'text') {
    return {
      ...action,
      position: rotPt(action.position),
    };
  }
  if (action.type === 'line') {
    return {
      ...action,
      start: rotPt(action.start),
      end: rotPt(action.end),
    };
  }
  // Rectangles and ellipses become rotated polylines so they can rotate to any angle.
  if (action.type === 'rectangle') {
    const corners = actionPath(action, coordinateScale);
    const dense: Point[] = [];
    const stepsPerEdge = 8;
    for (let i = 0; i < corners.length - 1; i++) {
      const a = corners[i];
      const b = corners[i + 1];
      for (let s = 0; s < stepsPerEdge; s++) {
        const t = s / stepsPerEdge;
        dense.push(rotPt({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }));
      }
    }
    if (corners.length > 0) dense.push(rotPt(corners[0]));
    return {
      type: 'freehand',
      tool: 'pen',
      points: dense,
      color: action.color,
      size: action.size,
    };
  }
  const pts = actionPath(action, coordinateScale).map(rotPt);
  return {
    type: 'freehand',
    tool: 'pen',
    points: pts,
    color: action.color,
    size: action.size,
  };
}

export type StoredAnnotationPage = StoredVectorPage;
export type StoredAnnotations = StoredVectorAnnotations;
