import React, { useEffect, useRef, useState } from 'react';
import { GripVertical, Pause, Play, RotateCcw, Timer, X } from 'lucide-react';

interface ExamCountdownState {
  remainingMs: number;
  startedAt: number | null;
  error: string | null;
}

interface ExamCountdownTimerProps {
  durationSeconds: number;
  storageKey: string;
  onClose?: () => void;
  onRunningChange?: (running: boolean) => void;
}

const readExamCountdown = (storageKey: string, durationSeconds: number): ExamCountdownState => {
  const initialState = { remainingMs: durationSeconds * 1000, startedAt: null, error: null };

  try {
    const stored = sessionStorage.getItem(storageKey);
    if (!stored) return initialState;

    const parsed: unknown = JSON.parse(stored);
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      !('durationSeconds' in parsed) ||
      typeof parsed.durationSeconds !== 'number' ||
      !Number.isFinite(parsed.durationSeconds) ||
      !('remainingMs' in parsed) ||
      typeof parsed.remainingMs !== 'number' ||
      !Number.isFinite(parsed.remainingMs) ||
      parsed.remainingMs < 0 ||
      parsed.remainingMs > parsed.durationSeconds * 1000 ||
      !('startedAt' in parsed) ||
      (parsed.startedAt !== null &&
        (typeof parsed.startedAt !== 'number' || !Number.isFinite(parsed.startedAt)))
    ) {
      throw new Error('Saved timer data is invalid.');
    }
    if (parsed.durationSeconds !== durationSeconds) return initialState;

    const now = Date.now();
    const remainingMs = parsed.startedAt === null
      ? parsed.remainingMs
      : Math.max(0, parsed.remainingMs - Math.max(0, now - parsed.startedAt));
    return {
      remainingMs,
      startedAt: remainingMs > 0 && parsed.startedAt !== null ? now : null,
      error: null,
    };
  } catch (error) {
    console.error('Could not load the past-paper timer from session storage:', error);
    return {
      ...initialState,
      error: 'Timer data could not be loaded for this browser session.',
    };
  }
};

const formatCountdown = (milliseconds: number): string => {
  const totalSeconds = Math.ceil(milliseconds / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
};

const ExamCountdownTimer: React.FC<ExamCountdownTimerProps> = ({
  durationSeconds,
  storageKey,
  onClose,
  onRunningChange,
}) => {
  const [timerState, setTimerState] = useState<ExamCountdownState>(
    () => readExamCountdown(storageKey, durationSeconds)
  );
  const [now, setNow] = useState(() => Date.now());
  const panelRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    maxX: number;
    maxY: number;
    curX: number;
    curY: number;
  } | null>(null);
  const [panelPos, setPanelPos] = useState<{ x: number; y: number } | null>(null);
  const [panelDragging, setPanelDragging] = useState(false);
  const displayedRemainingMs = Math.max(
    0,
    timerState.remainingMs - (timerState.startedAt === null ? 0 : now - timerState.startedAt)
  );

  useEffect(() => {
    const startedAt = timerState.startedAt;
    if (startedAt === null) return;

    const intervalId = window.setInterval(() => {
      const currentTime = Date.now();
      setNow(currentTime);
      if (currentTime >= startedAt + timerState.remainingMs) {
        setTimerState(previous => ({ ...previous, remainingMs: 0, startedAt: null }));
      }
    }, 100);

    return () => window.clearInterval(intervalId);
  }, [timerState.remainingMs, timerState.startedAt]);

  useEffect(() => {
    if (timerState.error) return;

    try {
      sessionStorage.setItem(
        storageKey,
        JSON.stringify({
          durationSeconds,
          remainingMs: timerState.remainingMs,
          startedAt: timerState.startedAt,
        })
      );
    } catch (error) {
      console.error('Could not save the past-paper timer to session storage:', error);
      setTimerState(previous => ({
        ...previous,
        error: 'Timer data could not be saved for this browser session.',
      }));
    }
  }, [durationSeconds, storageKey, timerState.error, timerState.remainingMs, timerState.startedAt]);

  const toggleTimer = () => {
    const currentTime = Date.now();
    setNow(currentTime);
    setTimerState(previous => {
      if (previous.startedAt !== null) {
        return {
          ...previous,
          remainingMs: Math.max(0, previous.remainingMs - Math.max(0, currentTime - previous.startedAt)),
          startedAt: null,
        };
      }
      if (previous.remainingMs <= 0) return previous;
      return { ...previous, startedAt: currentTime };
    });
  };

  const resetTimer = () => {
    setNow(Date.now());
    setTimerState(previous => ({
      ...previous,
      remainingMs: durationSeconds * 1000,
      startedAt: null,
    }));
  };

  const isRunning = timerState.startedAt !== null && displayedRemainingMs > 0;

  useEffect(() => {
    onRunningChange?.(isRunning);
  }, [isRunning, onRunningChange]);

  // Drag the floating panel around the viewport using GPU-composited transform (zero React re-renders during drag).
  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('button, input, label, a')) return;
    const el = panelRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const maxX = Math.max(0, window.innerWidth - rect.width);
    const maxY = Math.max(0, window.innerHeight - rect.height);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: rect.left,
      originY: rect.top,
      maxX,
      maxY,
      curX: rect.left,
      curY: rect.top,
    };
    setPanelPos({ x: rect.left, y: rect.top });
    setPanelDragging(true);
    el.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const el = panelRef.current;
    if (!drag || !el || drag.pointerId !== event.pointerId) return;
    const nextX = Math.min(Math.max(0, drag.originX + (event.clientX - drag.startX)), drag.maxX);
    const nextY = Math.min(Math.max(0, drag.originY + (event.clientY - drag.startY)), drag.maxY);
    drag.curX = nextX;
    drag.curY = nextY;
    el.style.transform = `translate3d(${nextX - drag.originX}px, ${nextY - drag.originY}px, 0)`;
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const el = panelRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    el && (el.style.transform = '');
    setPanelPos({ x: drag.curX, y: drag.curY });
    setPanelDragging(false);
    if (el?.hasPointerCapture(event.pointerId)) el.releasePointerCapture(event.pointerId);
  };

  const panelStyle: React.CSSProperties = panelPos
    ? { left: panelPos.x, top: panelPos.y, willChange: panelDragging ? 'transform' : undefined }
    : { right: 16, bottom: 16 };

  return (
    <div
      ref={panelRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      role="group"
      className={`fixed z-[1000] flex select-none items-center gap-0.5 sm:gap-1 rounded-full border border-gray-300 sm:border-2 bg-gray-100 py-1 pl-2 pr-1 sm:py-1.5 sm:pl-2.5 sm:pr-1.5 text-gray-800 shadow-xl dark:border-[#3b465b] dark:bg-[#1b2230] dark:text-gray-100 ${panelDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
      style={{ ...panelStyle, touchAction: 'none' }}
      aria-label="Exam countdown"
      title="Preset uses the current official syllabus duration; older paper formats may differ."
    >
      <span className="flex items-center text-gray-400" aria-hidden="true">
        <GripVertical className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
      </span>
      <Timer className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 text-gray-500 dark:text-gray-300" aria-hidden="true" />
      <span
        className={`inline-flex items-center font-mono text-xs sm:text-sm font-bold leading-none tabular-nums ${
          displayedRemainingMs === 0 ? 'text-red-600 dark:text-red-400' : ''
        }`}
        aria-label={`Time remaining ${formatCountdown(displayedRemainingMs)}`}
      >
        {formatCountdown(displayedRemainingMs)}
      </span>
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          onClick={toggleTimer}
          disabled={displayedRemainingMs === 0 && !isRunning}
          aria-label={isRunning ? 'Pause exam timer' : 'Start exam timer'}
          title={isRunning ? 'Pause timer' : 'Start timer'}
          className="inline-flex h-6 w-6 sm:h-7 sm:w-7 items-center justify-center rounded-full text-gray-600 transition-colors hover:bg-gray-200 dark:text-gray-200 dark:hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isRunning
            ? <Pause className="h-3 w-3 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
            : <Play className="h-3 w-3 sm:h-3.5 sm:w-3.5 fill-current" aria-hidden="true" />}
        </button>
        <button
          type="button"
          onClick={resetTimer}
          aria-label="Reset exam timer"
          title="Reset timer"
          className="inline-flex h-6 w-6 sm:h-7 sm:w-7 items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-gray-200 hover:text-gray-900 dark:text-gray-300 dark:hover:bg-white/10 dark:hover:text-white"
        >
          <RotateCcw className="h-3 w-3 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
        </button>
      </div>
      {timerState.error && (
        <span role="alert" title={timerState.error} className="text-xs font-bold text-red-600 dark:text-red-400">
          !
        </span>
      )}
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label="Hide timer panel"
          title="Hide timer"
          className="inline-flex h-6 w-6 sm:h-7 sm:w-7 items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-gray-200 hover:text-gray-900 dark:text-gray-300 dark:hover:bg-white/10 dark:hover:text-white"
        >
          <X className="h-3 w-3 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
};

export default ExamCountdownTimer;
