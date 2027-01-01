import React, { useEffect, useRef } from 'react';

interface YearSegmentsProps {
  years: number[];
  activeYear: number;
  onSelect: (year: number) => void;
}

/** Centred year buttons. Wraps on larger screens and scrolls sideways on phones. */
export const YearSegments: React.FC<YearSegmentsProps> = ({ years, activeYear, onSelect }) => {
  const barRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);

  // Keep the selected year visible, e.g. when stepping with the arrows. Scrolls
  // only the bar; scrollIntoView could move the whole page.
  useEffect(() => {
    const bar = barRef.current;
    const active = activeRef.current;
    if (!bar || !active) return;
    bar.scrollTo({
      left: active.offsetLeft - (bar.clientWidth - active.offsetWidth) / 2,
      behavior: 'smooth',
    });
  }, [activeYear, years]);

  return (
    <div
      ref={barRef}
      role="group"
      aria-label="Select year"
      className="relative mx-auto flex w-fit max-w-full gap-2 overflow-x-auto py-0.5 [scrollbar-width:none] sm:flex-wrap sm:justify-center sm:gap-1.5 [&::-webkit-scrollbar]:hidden"
    >
      {years.map((year) => {
        const isActive = year === activeYear;
        return (
          <button
            key={year}
            ref={isActive ? activeRef : undefined}
            type="button"
            onClick={() => onSelect(year)}
            aria-pressed={isActive}
            className={`shrink-0 rounded-lg border px-3 py-1.5 text-sm font-semibold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-400 ${
              isActive
                ? 'border-blue-500 bg-blue-600 text-white shadow-sm shadow-blue-600/30'
                : 'border-gray-200 bg-white text-gray-600 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-600 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300 dark:hover:border-blue-600 dark:hover:bg-gray-700 dark:hover:text-blue-400'
            }`}
          >
            {year}
          </button>
        );
      })}
    </div>
  );
};
