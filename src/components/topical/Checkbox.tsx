import React from 'react';
import { motion } from 'framer-motion';

type CheckboxShape = 'square' | 'circle';
type CheckboxSize = 'sm' | 'md';

interface TopicalCheckboxProps {
  checked: boolean;
  indeterminate?: boolean;
  onChange?: () => void;
  disabled?: boolean;
  shape?: CheckboxShape;
  size?: CheckboxSize;
  className?: string;
  'aria-label'?: string;
}

const geometry = {
  md: {
    px: 22,
    stroke: 1.75,
    circleOuterR: 9.25,
    circleInnerR: 6.25,
    squareOuterSize: 18.5,
    squareOuterRx: 5,
    squareInnerSize: 10.5,
    squareInnerRx: 2.5,
    indetBarW: 10.5,
    indetBarH: 3.4,
    circleIndetBarW: 10,
  },
  sm: {
    px: 18,
    stroke: 1.5,
    circleOuterR: 7.5,
    circleInnerR: 4.9,
    squareOuterSize: 15,
    squareOuterRx: 4,
    squareInnerSize: 8.5,
    squareInnerRx: 2,
    indetBarW: 8.5,
    indetBarH: 2.8,
    circleIndetBarW: 8,
  },
} as const;

const springTransition = { type: 'spring' as const, stiffness: 380, damping: 26 };

// Concentric SVG checkbox/radio indicator.
// Both outer frame and inner shape are drawn inside a shared SVG viewBox and
// animated via SVG geometry attributes (r / x / y / width / height) around the
// exact center (c, c) — never CSS transformBox/scale, which can briefly offset
// the inner shape toward (0, 0) while animating in.
const TopicalCheckbox: React.FC<TopicalCheckboxProps> = ({
  checked,
  indeterminate = false,
  onChange,
  disabled = false,
  shape = 'square',
  size = 'md',
  className = '',
  'aria-label': ariaLabel,
}) => {
  const g = geometry[size];
  const c = g.px / 2;
  const isActive = checked || indeterminate;
  const isIndet = indeterminate && !checked;

  const outerStrokeClass = isActive
    ? 'stroke-blue-600/80 dark:stroke-blue-400/85'
    : 'stroke-gray-400 group-hover:stroke-blue-500 hover:stroke-blue-500 dark:stroke-gray-500 dark:group-hover:stroke-blue-400 dark:hover:stroke-blue-400';

  const outerFillClass = isActive
    ? 'fill-blue-500/10 dark:fill-blue-400/15'
    : 'fill-transparent';

  const outerHalf = g.squareOuterSize / 2;
  const innerSize = g.squareInnerSize;
  const barH = g.indetBarH;
  const barRx = barH / 2;

  return (
    <>
      <input
        type="checkbox"
        className="peer sr-only"
        checked={checked}
        disabled={disabled}
        onChange={() => onChange?.()}
        aria-label={ariaLabel}
      />
      <span
        aria-hidden="true"
        className={`inline-flex shrink-0 items-center justify-center cursor-pointer transition-opacity peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500/40 peer-focus-visible:ring-offset-1 dark:peer-focus-visible:ring-offset-slate-900 ${
          shape === 'circle' ? 'rounded-full' : 'rounded-[6px]'
        } ${disabled ? 'opacity-50 cursor-not-allowed' : ''} ${className}`}
      >
        <svg
          width={g.px}
          height={g.px}
          viewBox={`0 0 ${g.px} ${g.px}`}
          fill="none"
          className="block overflow-visible"
        >
          <g transform={`translate(${c} ${c})`}>
            {shape === 'circle' ? (
              <>
                <circle
                  cx={0}
                  cy={0}
                  r={g.circleOuterR}
                  strokeWidth={g.stroke}
                  className={`transition-colors duration-150 ${outerStrokeClass} ${outerFillClass}`}
                />
                <motion.circle
                  cx={0}
                  cy={0}
                  className="fill-blue-600 dark:fill-blue-500"
                  initial={false}
                  animate={{
                    r: checked ? g.circleInnerR : 0,
                    opacity: checked ? 1 : 0,
                  }}
                  transition={springTransition}
                />
                <motion.rect
                  y={-barH / 2}
                  height={barH}
                  rx={barRx}
                  className="fill-blue-600 dark:fill-blue-500"
                  initial={false}
                  animate={{
                    x: isIndet ? -g.circleIndetBarW / 2 : 0,
                    width: isIndet ? g.circleIndetBarW : 0,
                    opacity: isIndet ? 1 : 0,
                  }}
                  transition={springTransition}
                />
              </>
            ) : (
              <>
                <rect
                  x={-outerHalf}
                  y={-outerHalf}
                  width={g.squareOuterSize}
                  height={g.squareOuterSize}
                  rx={g.squareOuterRx}
                  strokeWidth={g.stroke}
                  className={`transition-colors duration-150 ${outerStrokeClass} ${outerFillClass}`}
                />
                <motion.rect
                  rx={g.squareInnerRx}
                  className="fill-blue-600 dark:fill-blue-500"
                  initial={false}
                  animate={{
                    x: checked ? -innerSize / 2 : 0,
                    y: checked ? -innerSize / 2 : 0,
                    width: checked ? innerSize : 0,
                    height: checked ? innerSize : 0,
                    opacity: checked ? 1 : 0,
                  }}
                  transition={springTransition}
                />
                <motion.rect
                  y={-barH / 2}
                  height={barH}
                  rx={barRx}
                  className="fill-blue-600 dark:fill-blue-500"
                  initial={false}
                  animate={{
                    x: isIndet ? -g.indetBarW / 2 : 0,
                    width: isIndet ? g.indetBarW : 0,
                    opacity: isIndet ? 1 : 0,
                  }}
                  transition={springTransition}
                />
              </>
            )}
          </g>
        </svg>
      </span>
    </>
  );
};

export default TopicalCheckbox;
