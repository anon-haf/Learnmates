import { useCallback, useRef, useState } from 'react';
import { exportCanvasAnnotation } from './pdfIndexedDBStorage';
import type { StoredAnnotationPage } from './pdfIndexedDBStorage';
import {
  applyStoredAnnotation,
  eraseIntersectingVectorActions,
  getCanvasPageBuffer,
} from './pdfVectorAnnotationStorage';
import type { VectorAction } from './pdfVectorAnnotationStorage';

type HistoryEntry = {
  pageNumber: number;
  vectorActionsBefore: VectorAction[];
  vectorActionsAfter: VectorAction[];
};

/** Maximum number of undo steps retained; oldest entries are dropped once exceeded. */
const MAX_HISTORY = 50;

export function usePdfAnnotationHistory() {
  const pastRef = useRef<HistoryEntry[]>([]);
  const futureRef = useRef<HistoryEntry[]>([]);
  const canvasMapRef = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const cachedPagesRef = useRef<Record<number, StoredAnnotationPage>>({});
  const vectorActionsRef = useRef<Record<number, VectorAction[]>>({});
  const pdfPageWidthsRef = useRef<Record<number, number>>({});
  const dirtyPagesRef = useRef<Set<number>>(new Set());
  const drawingPagesRef = useRef<Set<number>>(new Set());
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [isDirty, setIsDirty] = useState(false);

  const syncAvailability = useCallback(() => {
    setCanUndo(pastRef.current.length > 0);
    setCanRedo(futureRef.current.length > 0);
  }, []);

  const isDrawingActive = useCallback(() => {
    return drawingPagesRef.current.size > 0;
  }, []);

  const setPageDrawingActive = useCallback((pageNumber: number, active: boolean) => {
    if (active) {
      drawingPagesRef.current.add(pageNumber);
    } else {
      drawingPagesRef.current.delete(pageNumber);
    }
  }, []);

  const buildStoredPage = useCallback((
    pageNumber: number,
    width: number,
    height: number
  ): StoredAnnotationPage | null => {
    const base = cachedPagesRef.current[pageNumber];
    const actions = vectorActionsRef.current[pageNumber] ?? [];
    if (actions.length === 0 && !base?.rasterFallback) return null;

    return {
      width: base?.width ?? width,
      height: base?.height ?? height,
      actions,
      ...(base?.pdfPageWidthAtScale1
        ? { pdfPageWidthAtScale1: base.pdfPageWidthAtScale1 }
        : {}),
      ...(base?.pageBufferWidth ? { pageBufferWidth: base.pageBufferWidth } : {}),
      ...(base?.pageBufferHeight ? { pageBufferHeight: base.pageBufferHeight } : {}),
      ...(base?.rasterFallback ? { rasterFallback: base.rasterFallback } : {}),
    };
  }, []);

  const registerCanvas = useCallback((pageNumber: number, canvas: HTMLCanvasElement | null) => {
    if (canvas) {
      canvasMapRef.current.set(pageNumber, canvas);
      return;
    }

    if (drawingPagesRef.current.has(pageNumber)) {
      return;
    }

    const existing = canvasMapRef.current.get(pageNumber);
    if (existing) {
      if (dirtyPagesRef.current.has(pageNumber)) {
        const exported = buildStoredPage(pageNumber, existing.width, existing.height);
        if (exported) cachedPagesRef.current[pageNumber] = exported;
        else delete cachedPagesRef.current[pageNumber];
      } else if (!cachedPagesRef.current[pageNumber]) {
        const exported = exportCanvasAnnotation(existing);
        if (exported) cachedPagesRef.current[pageNumber] = exported;
      }
    }
    canvasMapRef.current.delete(pageNumber);
  }, [buildStoredPage]);

  const getCachedPage = useCallback((pageNumber: number) => {
    const base = cachedPagesRef.current[pageNumber];
    if (!dirtyPagesRef.current.has(pageNumber)) return base ?? null;
    return buildStoredPage(pageNumber, base?.width ?? 0, base?.height ?? 0);
  }, [buildStoredPage]);

  const resetCache = useCallback((pages: Record<number, StoredAnnotationPage> = {}) => {
    cachedPagesRef.current = { ...pages };
    pdfPageWidthsRef.current = Object.entries(pages).reduce<Record<number, number>>(
      (widths, [page, data]) => {
        if (data.pdfPageWidthAtScale1) {
          widths[Number(page)] = data.pdfPageWidthAtScale1;
        }
        return widths;
      },
      {}
    );
    vectorActionsRef.current = Object.fromEntries(
      Object.entries(pages).map(([page, data]) => [page, data.actions])
    );
    dirtyPagesRef.current.clear();
    drawingPagesRef.current.clear();
  }, []);

  const markSaved = useCallback((pages?: Record<number, StoredAnnotationPage>) => {
    if (pages) {
      cachedPagesRef.current = { ...pages };
      pdfPageWidthsRef.current = Object.entries(pages).reduce<Record<number, number>>(
        (widths, [page, data]) => {
          if (data.pdfPageWidthAtScale1) {
            widths[Number(page)] = data.pdfPageWidthAtScale1;
          }
          return widths;
        },
        {}
      );
      vectorActionsRef.current = Object.fromEntries(
        Object.entries(pages).map(([page, data]) => [page, data.actions])
      );
    }
    dirtyPagesRef.current.clear();
    setIsDirty(false);
  }, []);

  const pushAction = useCallback((
    pageNumber: number,
    vectorAction?: VectorAction,
    pdfPageWidthAtScale1?: number
  ) => {
    if (pdfPageWidthAtScale1 && pdfPageWidthAtScale1 > 0) {
      pdfPageWidthsRef.current[pageNumber] = pdfPageWidthAtScale1;
    }
    const actionsBefore = vectorActionsRef.current[pageNumber] ?? [];
    let actionsAfter = actionsBefore;
    if (vectorAction) {
      const canvas = canvasMapRef.current.get(pageNumber);
      const buffer = getCanvasPageBuffer(canvas);
      const refWidth = buffer?.width ?? canvas?.width ?? 0;
      const refHeight = buffer?.height ?? canvas?.height ?? 0;
      let base = cachedPagesRef.current[pageNumber];
      if (!base && canvas) {
        base = {
          width: refWidth,
          height: refHeight,
          actions: [],
          pdfPageWidthAtScale1,
          pageBufferWidth: refWidth,
          pageBufferHeight: refHeight,
        };
        cachedPagesRef.current[pageNumber] = base;
      }
      if (base && pdfPageWidthAtScale1 && pdfPageWidthAtScale1 > 0) {
        base.pdfPageWidthAtScale1 = pdfPageWidthAtScale1;
      }
      const scaleX = canvas && base?.width && refWidth ? base.width / refWidth : 1;
      const scaleY = canvas && base?.height && refHeight ? base.height / refHeight : 1;
      const scaledAction: VectorAction =
        vectorAction.type === 'freehand'
          ? {
              ...vectorAction,
              points: vectorAction.points.map((point) => ({
                x: point.x * scaleX,
                y: point.y * scaleY,
              })),
            }
          : vectorAction.type === 'text'
            ? {
                ...vectorAction,
                position: {
                  x: vectorAction.position.x * scaleX,
                  y: vectorAction.position.y * scaleY,
                },
              }
            : {
                ...vectorAction,
                start: { x: vectorAction.start.x * scaleX, y: vectorAction.start.y * scaleY },
                end: { x: vectorAction.end.x * scaleX, y: vectorAction.end.y * scaleY },
              };
      if (scaledAction.type === 'freehand' && scaledAction.tool === 'eraser') {
        const remainingActions = eraseIntersectingVectorActions(
          actionsBefore,
          scaledAction,
          base?.width ?? canvas?.width ?? 0,
          pdfPageWidthAtScale1 ?? base?.width ?? canvas?.width ?? 0
        );
        if (base?.rasterFallback) {
          actionsAfter = [...remainingActions, scaledAction];
        } else {
          actionsAfter = remainingActions;
          if (actionsAfter.length === actionsBefore.length) {
            return;
          }
        }
      } else {
        actionsAfter = [...actionsBefore, scaledAction];
      }
      vectorActionsRef.current[pageNumber] = actionsAfter;
    }
    if (!vectorAction) return;
    pastRef.current.push({
      pageNumber,
      vectorActionsBefore: actionsBefore,
      vectorActionsAfter: actionsAfter,
    });
    if (pastRef.current.length > MAX_HISTORY) {
      pastRef.current.shift();
    }
    futureRef.current = [];
    dirtyPagesRef.current.add(pageNumber);
    setIsDirty(true);
    syncAvailability();
  }, [syncAvailability]);

  const updateVectorAction = useCallback((
    pageNumber: number,
    actionIndex: number,
    vectorAction: VectorAction,
    pdfPageWidthAtScale1?: number,
    keepActionHidden?: boolean
  ) => {
    if (vectorAction.type !== 'text') return;
    if (pdfPageWidthAtScale1 && pdfPageWidthAtScale1 > 0) {
      pdfPageWidthsRef.current[pageNumber] = pdfPageWidthAtScale1;
    }
    const actionsBefore = vectorActionsRef.current[pageNumber] ?? [];
    if (
      actionIndex < 0 ||
      actionIndex >= actionsBefore.length ||
      actionsBefore[actionIndex]?.type !== 'text'
    ) {
      return;
    }
    const canvas = canvasMapRef.current.get(pageNumber);
    const base = cachedPagesRef.current[pageNumber];
    const scaleX = canvas && base?.width ? base.width / canvas.width : 1;
    const scaleY = canvas && base?.height ? base.height / canvas.height : 1;
    const scaledAction: VectorAction = {
      ...vectorAction,
      position: {
        x: vectorAction.position.x * scaleX,
        y: vectorAction.position.y * scaleY,
      },
    };
    const actionsAfter = actionsBefore.map((action, index) =>
      index === actionIndex ? scaledAction : action
    );
    pastRef.current.push({
      pageNumber,
      vectorActionsBefore: actionsBefore,
      vectorActionsAfter: actionsAfter,
    });
    if (pastRef.current.length > MAX_HISTORY) {
      pastRef.current.shift();
    }
    futureRef.current = [];
    vectorActionsRef.current[pageNumber] = actionsAfter;
    dirtyPagesRef.current.add(pageNumber);
    if (base && pdfPageWidthAtScale1 && pdfPageWidthAtScale1 > 0) {
      base.pdfPageWidthAtScale1 = pdfPageWidthAtScale1;
    }
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      void applyStoredAnnotation(
        ctx,
        canvas,
        {
          width: base?.width ?? canvas.width,
          height: base?.height ?? canvas.height,
          actions: keepActionHidden
            ? actionsAfter.filter((_, index) => index !== actionIndex)
            : actionsAfter,
          ...(base?.pdfPageWidthAtScale1
            ? { pdfPageWidthAtScale1: base.pdfPageWidthAtScale1 }
            : {}),
          ...(base?.rasterFallback ? { rasterFallback: base.rasterFallback } : {}),
        },
        pdfPageWidthsRef.current[pageNumber]
      );
    }
    setIsDirty(true);
    syncAvailability();
  }, [syncAvailability]);

  const removeVectorAction = useCallback((
    pageNumber: number,
    actionIndex: number,
    pdfPageWidthAtScale1?: number
  ) => {
    const actionsBefore = vectorActionsRef.current[pageNumber] ?? [];
    if (
      actionIndex < 0 ||
      actionIndex >= actionsBefore.length ||
      actionsBefore[actionIndex]?.type !== 'text'
    ) {
      return;
    }
    const actionsAfter = actionsBefore.filter((_, index) => index !== actionIndex);
    pastRef.current.push({
      pageNumber,
      vectorActionsBefore: actionsBefore,
      vectorActionsAfter: actionsAfter,
    });
    if (pastRef.current.length > MAX_HISTORY) {
      pastRef.current.shift();
    }
    futureRef.current = [];
    vectorActionsRef.current[pageNumber] = actionsAfter;
    dirtyPagesRef.current.add(pageNumber);

    const canvas = canvasMapRef.current.get(pageNumber);
    const ctx = canvas?.getContext('2d');
    const base = cachedPagesRef.current[pageNumber];
    if (canvas && ctx) {
      void applyStoredAnnotation(
        ctx,
        canvas,
        {
          width: base?.width ?? canvas.width,
          height: base?.height ?? canvas.height,
          actions: actionsAfter,
          ...(base?.pdfPageWidthAtScale1
            ? { pdfPageWidthAtScale1: base.pdfPageWidthAtScale1 }
            : {}),
          ...(base?.rasterFallback ? { rasterFallback: base.rasterFallback } : {}),
        },
        pdfPageWidthAtScale1 ?? pdfPageWidthsRef.current[pageNumber]
      );
    }

    setIsDirty(true);
    syncAvailability();
  }, [syncAvailability]);

  const redrawFromVectors = useCallback((pageNumber: number, actions: VectorAction[]) => {
    const canvas = canvasMapRef.current.get(pageNumber);
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const base = cachedPagesRef.current[pageNumber];
    void applyStoredAnnotation(
      ctx,
      canvas,
      {
        width: base?.width ?? canvas.width,
        height: base?.height ?? canvas.height,
        actions,
        ...(base?.pdfPageWidthAtScale1
          ? { pdfPageWidthAtScale1: base.pdfPageWidthAtScale1 }
          : {}),
        ...(base?.rasterFallback ? { rasterFallback: base.rasterFallback } : {}),
      },
      pdfPageWidthsRef.current[pageNumber]
    );
  }, []);

  const undo = useCallback(() => {
    const entry = pastRef.current.pop();
    if (!entry) return;

    futureRef.current.push(entry);
    redrawFromVectors(entry.pageNumber, entry.vectorActionsBefore);

    if (entry.vectorActionsBefore.length > 0) {
      vectorActionsRef.current[entry.pageNumber] = entry.vectorActionsBefore;
    } else {
      delete vectorActionsRef.current[entry.pageNumber];
    }
    syncAvailability();
  }, [redrawFromVectors, syncAvailability]);

  const redo = useCallback(() => {
    const entry = futureRef.current.pop();
    if (!entry) return;

    pastRef.current.push(entry);
    redrawFromVectors(entry.pageNumber, entry.vectorActionsAfter);

    if (entry.vectorActionsAfter.length > 0) {
      vectorActionsRef.current[entry.pageNumber] = entry.vectorActionsAfter;
    } else {
      delete vectorActionsRef.current[entry.pageNumber];
    }
    syncAvailability();
  }, [redrawFromVectors, syncAvailability]);

  const clearAll = useCallback(() => {
    canvasMapRef.current.forEach((canvas) => {
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    });
    cachedPagesRef.current = {};
    vectorActionsRef.current = {};
    dirtyPagesRef.current.clear();
    pastRef.current = [];
    futureRef.current = [];
    setIsDirty(true);
    syncAvailability();
  }, [syncAvailability]);

  const reset = useCallback(() => {
    pastRef.current = [];
    futureRef.current = [];
    syncAvailability();
  }, [syncAvailability]);

  const replacePageActions = useCallback((
    pageNumber: number,
    actionsAfter: VectorAction[],
    pdfPageWidthAtScale1?: number
  ) => {
    if (pdfPageWidthAtScale1 && pdfPageWidthAtScale1 > 0) {
      pdfPageWidthsRef.current[pageNumber] = pdfPageWidthAtScale1;
    }
    const actionsBefore = vectorActionsRef.current[pageNumber] ?? [];
    const canvas = canvasMapRef.current.get(pageNumber);
    const base = cachedPagesRef.current[pageNumber];
    if (!base && canvas) {
      const pageBuffer = getCanvasPageBuffer(canvas);
      cachedPagesRef.current[pageNumber] = {
        width: canvas.width,
        height: canvas.height,
        actions: [],
        pdfPageWidthAtScale1,
        pageBufferWidth: pageBuffer?.width ?? canvas.width,
        pageBufferHeight: pageBuffer?.height ?? canvas.height,
      };
    }
    vectorActionsRef.current[pageNumber] = actionsAfter;
    pastRef.current.push({
      pageNumber,
      vectorActionsBefore: actionsBefore,
      vectorActionsAfter: actionsAfter,
    });
    if (pastRef.current.length > MAX_HISTORY) {
      pastRef.current.shift();
    }
    futureRef.current = [];
    dirtyPagesRef.current.add(pageNumber);
    setIsDirty(true);
    syncAvailability();

    if (canvas) {
      const ctx = canvas.getContext('2d');
      const updated = buildStoredPage(pageNumber, canvas.width, canvas.height);
      if (ctx) {
        if (updated) {
          void applyStoredAnnotation(
            ctx,
            canvas,
            updated,
            pdfPageWidthsRef.current[pageNumber] ?? pdfPageWidthAtScale1
          );
        } else {
          ctx.clearRect(0, 0, canvas.width, canvas.height);
        }
      }
    }
  }, [buildStoredPage, syncAvailability]);

  const exportAll = useCallback(() => {
    const pages: Record<number, StoredAnnotationPage> = { ...cachedPagesRef.current };

    canvasMapRef.current.forEach((canvas, pageNumber) => {
      const isDirtyPage = dirtyPagesRef.current.has(pageNumber);

      if (!isDirtyPage && pages[pageNumber]) {
        return;
      }

      if (isDirtyPage) {
        const vectorPage = buildStoredPage(pageNumber, canvas.width, canvas.height);
        if (vectorPage) pages[pageNumber] = vectorPage;
        else delete pages[pageNumber];
      } else if (!pages[pageNumber]) {
        const exported = exportCanvasAnnotation(canvas);
        if (exported) pages[pageNumber] = exported;
      }
    });

    return pages;
  }, [buildStoredPage]);

  return {
    registerCanvas,
    pushAction,
    updateVectorAction,
    removeVectorAction,
    replacePageActions,
    undo,
    redo,
    clearAll,
    reset,
    resetCache,
    exportAll,
    getCachedPage,
    markSaved,
    isDrawingActive,
    setPageDrawingActive,
    canUndo,
    canRedo,
    isDirty,
  };
}
