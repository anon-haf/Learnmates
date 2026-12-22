import React, {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { PenLine, RotateCw, X } from 'lucide-react';

/** Draggable measuring instruments that act as part of the PDF page. */
export type PdfInstrument = 'ruler' | 'protractor' | 'compass';

/** CSS pixels in one centimetre (fallback when the page scale is unknown). */
const PX_PER_CM = 96 / 2.54;

/** Default box size (and rotation capability) of each instrument. */
const PDF_INSTRUMENT_META: Record<
  PdfInstrument,
  { label: string; width: number; height: number; rotatable: boolean }
> = {
  ruler: { label: 'Ruler', width: 380, height: 64, rotatable: true },
  protractor: { label: 'Protractor', width: 300, height: 170, rotatable: true },
  compass: { label: 'Compass', width: 320, height: 320, rotatable: false },
};

const RULER_DEFAULT_CM = 15;
const RULER_MIN_CM = 3;
const RULER_MAX_CM = 60;
const RULER_TICK_INSET = 10;
const RULER_HEIGHT = PDF_INSTRUMENT_META.ruler.height;
const RULER_TRACE_STRIP = 18;
const TRACE_MIN_LENGTH = 4;
const ROTATE_SNAP_THRESHOLD = 4.5;

function getRotationSnapInfo(deg: number): {
  snapped: boolean;
  angle: number;
  normalizedDeg: number;
  axisLabel: 'Horizontal' | 'Vertical' | null;
} {
  const nearest90 = Math.round(deg / 90) * 90;
  const snapped = Math.abs(deg - nearest90) <= ROTATE_SNAP_THRESHOLD;
  const target = snapped ? nearest90 : deg;
  const normalized = ((Math.round(target) % 360) + 360) % 360;
  const axisLabel = !snapped
    ? null
    : normalized === 0 || normalized === 180
      ? 'Horizontal'
      : 'Vertical';
  return { snapped, angle: target, normalizedDeg: normalized, axisLabel };
}

const PROTRACTOR_MIN_WIDTH = 180;
const PROTRACTOR_MAX_WIDTH = 700;
const PROTRACTOR_ASPECT =
  PDF_INSTRUMENT_META.protractor.height / PDF_INSTRUMENT_META.protractor.width;

const COMPASS_MIN_RADIUS = 28;
const COMPASS_MAX_RADIUS = 450;
const COMPASS_DEFAULT_RADIUS = 110;

const STROKE = '#334155';
const TEXT = '#1e293b';
const FILL = 'rgba(248, 250, 252, 0.66)';
const ACCENT = '#2563eb';
const POINT = '#dc2626';

export type InstrumentPoint = { x: number; y: number };

type Interaction =
  | {
      mode: 'move';
      pointerId: number;
      offsetX: number;
      offsetY: number;
      lastPos: { x: number; y: number };
    }
  | {
      mode: 'rotate';
      pointerId: number;
      centerX: number;
      centerY: number;
      startAngle: number;
      startRotation: number;
      lastRotation: number;
    }
  | { mode: 'radius'; pointerId: number; centerX: number; centerY: number }
  | {
      mode: 'resize';
      pointerId: number;
      side: 'left' | 'right';
      startWidth: number;
      startCm: number;
      startPos: { x: number; y: number };
      startClientX: number;
      startClientY: number;
      rotation: number;
    }
  | { mode: 'ruler-trace'; pointerId: number; startX: number; endX: number };

interface PdfInstrumentOverlayProps {
  instrument: PdfInstrument;
  /** Cascade index so several instruments do not stack exactly on top of each other. */
  index?: number;
  /**
   * Fixed CSS pixels per real centimetre at zoom = 100% (derived from the PDF's
   * physical size and base pageWidth). Unaffected by zoom.
   */
  pxPerCm?: number;
  /** Unzoomed base page width used by the document layer. */
  basePageWidth?: number;
  /** Reference to the scaled document wrapper (`width: calc(pageWidth * var(--pdf-zoom, 1))`). */
  docLayerRef?: React.RefObject<HTMLDivElement | null>;
  /** Reference to the scroll container for spawning in the visible viewport center. */
  scrollContainerRef?: React.RefObject<HTMLDivElement | null>;
  onClose: () => void;
  /** Ruler only: commit a straight line along the ruler edge (client coords) with an optional length label. */
  onTraceLine?: (start: InstrumentPoint, end: InstrumentPoint, label?: string) => void;
  /** Compass only: commit a full circle matching the compass aperture (client coords). */
  onTraceCircle?: (center: InstrumentPoint, edge: InstrumentPoint) => void;
  /** Compass only: commit only the traced arc (client coords). */
  onTraceArc?: (points: InstrumentPoint[]) => void;
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

const renderRuler = (w: number, h: number, pxPerCm: number) => {
  const inset = RULER_TICK_INSET;
  const mmStep = pxPerCm / 10;
  const count = Math.max(0, Math.round((w - inset * 2) / mmStep));
  const showMm = mmStep >= 4;
  const showHalf = mmStep * 5 >= 9;
  const marks: React.ReactNode[] = [];
  for (let mm = 0; mm <= count; mm++) {
    const isCm = mm % 10 === 0;
    const isHalf = mm % 5 === 0;
    if (isCm && mm > 0 && mm >= count) break;
    if (!showMm && !isCm && !(showHalf && isHalf)) continue;
    const x = inset + mm * mmStep;
    const len = isCm ? 22 : isHalf ? 14 : 8;
    marks.push(
      <line
        key={`t-${mm}`}
        x1={x}
        y1={h - 2}
        x2={x}
        y2={h - 2 - len}
        stroke={STROKE}
        strokeWidth={isCm ? 1.4 : 1}
      />
    );
    if (isCm) {
      marks.push(
        <text
          key={`l-${mm}`}
          x={x + 3}
          y={h - 28}
          fontSize={11}
          fontWeight={600}
          fill={TEXT}
        >
          {mm / 10}
        </text>
      );
    }
  }
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="block">
      <rect
        x={1}
        y={1}
        width={w - 2}
        height={h - 2}
        rx={7}
        fill={FILL}
        stroke={STROKE}
        strokeWidth={1.5}
      />
      {marks}
    </svg>
  );
};

const renderProtractor = (w: number, h: number) => {
  const cx = w / 2;
  const cy = h - 10;
  const radius = Math.min(w / 2, h) - 12;
  const marks: React.ReactNode[] = [];
  for (let deg = 0; deg <= 180; deg++) {
    const rad = (deg * Math.PI) / 180;
    const isMajor = deg % 10 === 0;
    const isMid = deg % 5 === 0;
    const len = isMajor ? 16 : isMid ? 10 : 5;
    marks.push(
      <line
        key={`pt-${deg}`}
        x1={cx + radius * Math.cos(rad)}
        y1={cy - radius * Math.sin(rad)}
        x2={cx + (radius - len) * Math.cos(rad)}
        y2={cy - (radius - len) * Math.sin(rad)}
        stroke={STROKE}
        strokeWidth={isMajor ? 1.3 : 1}
      />
    );
    if (isMajor) {
      marks.push(
        <text
          key={`pl-${deg}`}
          x={cx + (radius - 27) * Math.cos(rad)}
          y={cy - (radius - 27) * Math.sin(rad) + 4}
          fontSize={10}
          fontWeight={deg % 30 === 0 ? 700 : 500}
          textAnchor="middle"
          fill={TEXT}
        >
          {deg}
        </text>
      );
    }
  }
  const outer = `M ${cx - radius} ${cy} A ${radius} ${radius} 0 0 1 ${cx + radius} ${cy} Z`;
  const inner = `M ${cx - (radius - 30)} ${cy} A ${radius - 30} ${radius - 30} 0 0 1 ${cx + (radius - 30)} ${cy}`;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="block">
      <path d={outer} fill={FILL} stroke={STROKE} strokeWidth={1.5} />
      <path d={inner} fill="none" stroke={STROKE} strokeWidth={1} opacity={0.65} />
      {marks}
      <line
        x1={cx}
        y1={cy}
        x2={cx}
        y2={cy - radius}
        stroke={STROKE}
        strokeWidth={1}
        opacity={0.5}
      />
      <circle cx={cx} cy={cy} r={3} fill={POINT} />
    </svg>
  );
};

/** Build an SVG arc path from startAngle to startAngle + sweep (supports CW & CCW). */
function describeSvgArc(
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  sweep: number
): string {
  const endAngle = startAngle + sweep;
  const x1 = cx + r * Math.cos(startAngle);
  const y1 = cy + r * Math.sin(startAngle);
  const x2 = cx + r * Math.cos(endAngle);
  const y2 = cy + r * Math.sin(endAngle);
  const largeArcFlag = Math.abs(sweep) > Math.PI ? 1 : 0;
  const sweepFlag = sweep >= 0 ? 1 : 0;
  return `M ${x1} ${y1} A ${r} ${r} 0 ${largeArcFlag} ${sweepFlag} ${x2} ${y2}`;
}

const renderCompass = (
  w: number,
  h: number,
  radius: number,
  pxPerCm: number,
  activeArc: { startAngle: number; sweep: number } | null
) => {
  const cx = w / 2;
  const cy = h / 2;
  const fullTrace = activeArc && Math.abs(activeArc.sweep) >= 2 * Math.PI - 0.01;

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="block" style={{ overflow: 'visible' }}>
      <circle
        cx={cx}
        cy={cy}
        r={radius}
        fill="rgba(37, 99, 235, 0.07)"
        stroke={ACCENT}
        strokeWidth={1.5}
        strokeDasharray="7 5"
        style={{ cursor: 'crosshair' }}
      />
      {activeArc && Math.abs(activeArc.sweep) > 0.01 && (
        fullTrace ? (
          <circle
            cx={cx}
            cy={cy}
            r={radius}
            fill="none"
            stroke={ACCENT}
            strokeWidth={2.5}
          />
        ) : (
          <path
            d={describeSvgArc(cx, cy, radius, activeArc.startAngle, activeArc.sweep)}
            fill="none"
            stroke={ACCENT}
            strokeWidth={2.5}
            strokeLinecap="round"
          />
        )
      )}
      <line x1={cx} y1={cy} x2={cx + radius} y2={cy} stroke={ACCENT} strokeWidth={1.5} />
      <line x1={cx - 8} y1={cy} x2={cx + 8} y2={cy} stroke={POINT} strokeWidth={1.5} />
      <line x1={cx} y1={cy - 8} x2={cx} y2={cy + 8} stroke={POINT} strokeWidth={1.5} />
      <circle cx={cx} cy={cy} r={2.5} fill={POINT} />
      <circle cx={cx + radius} cy={cy} r={3.5} fill={ACCENT} />
      <text x={cx} y={cy + 24} fontSize={12} fontWeight={600} textAnchor="middle" fill={TEXT}>
        {(radius / pxPerCm).toFixed(1)} cm
      </text>
    </svg>
  );
};

const handleClass =
  'flex h-7 w-7 items-center justify-center rounded-full border border-gray-600 bg-gray-900/95 text-gray-200 opacity-0 shadow-lg backdrop-blur-sm transition-opacity hover:bg-gray-700 group-hover/instrument:opacity-100 focus-visible:opacity-100';

/**
 * Renders one page-anchored instrument inside the PDF document layer.
 *
 * - **Page-anchored**: positions and sizes live in unzoomed document
 *   coordinates scaled by `var(--pdf-zoom, 1)`, so all instruments (ruler,
 *   protractor, compass) stay in the exact same place on the page when zooming,
 *   panning, or scrolling.
 * - **Ruler**: classic tick-marked ruler sized with the page, extends from
 *   either left/right edge, rotates from the button above it, and traces easily
 *   along the bottom strip or via the PenLine button.
 * - **Protractor**: rotates from the button above it and resizes from either end.
 * - **Compass**: dragging along the dashed circle draws only the traced arc
 *   (both CW and CCW); only the blue dot controls the radius.
 */
const PdfInstrumentOverlay: React.FC<PdfInstrumentOverlayProps> = ({
  instrument,
  index = 0,
  pxPerCm,
  basePageWidth = 800,
  docLayerRef,
  scrollContainerRef,
  onClose,
  onTraceLine,
  onTraceCircle,
  onTraceArc,
}) => {
  const meta = PDF_INSTRUMENT_META[instrument];
  const cmPx = pxPerCm && pxPerCm > 0 ? pxPerCm : PX_PER_CM;

  const wrapperRef = useRef<HTMLDivElement>(null);
  const rotateBoxRef = useRef<HTMLDivElement>(null);
  const interactionRef = useRef<Interaction | null>(null);

  const getZoomFactor = useCallback(() => {
    const docEl = docLayerRef?.current;
    if (!docEl || basePageWidth <= 0) return 1;
    const width = docEl.getBoundingClientRect().width;
    return width > 0 ? width / basePageWidth : 1;
  }, [docLayerRef, basePageWidth]);

  const clientToDoc = useCallback(
    (clientX: number, clientY: number): InstrumentPoint => {
      const docEl = docLayerRef?.current;
      if (!docEl) return { x: clientX, y: clientY };
      const rect = docEl.getBoundingClientRect();
      const z = getZoomFactor();
      return {
        x: (clientX - rect.left) / z,
        y: (clientY - rect.top) / z,
      };
    },
    [docLayerRef, getZoomFactor]
  );

  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [rulerCm, setRulerCm] = useState(RULER_DEFAULT_CM);
  const [protractorWidth, setProtractorWidth] = useState(meta.width);
  const [rotation, setRotation] = useState(0);
  const [snapInfo, setSnapInfo] = useState<{
    snapped: boolean;
    axis: 'horizontal' | 'vertical' | null;
    displayDeg: number;
  } | null>(null);
  const [radius, setRadius] = useState(COMPASS_DEFAULT_RADIUS);
  const [activeMode, setActiveMode] = useState<Interaction['mode'] | null>(null);
  const [rulerTrace, setRulerTrace] = useState<{ startX: number; endX: number } | null>(null);

  const [compassArc, setCompassArc] = useState<{
    startAngle: number;
    sweep: number;
  } | null>(null);
  const compassDrawRef = useRef<{
    pointerId: number;
    startAngle: number;
    prevAngle: number;
    sweep: number;
  } | null>(null);

  const size = useMemo(() => {
    if (instrument === 'ruler') {
      return { width: rulerCm * cmPx + RULER_TICK_INSET * 2, height: RULER_HEIGHT };
    }
    if (instrument === 'protractor') {
      return { width: protractorWidth, height: protractorWidth * PROTRACTOR_ASPECT };
    }
    return { width: meta.width, height: meta.height };
  }, [instrument, rulerCm, cmPx, protractorWidth, meta.width, meta.height]);

  useLayoutEffect(() => {
    if (pos) return;
    const scroller = scrollContainerRef?.current;
    const docEl = docLayerRef?.current;
    if (!docEl) return;
    const scrollerRect = scroller?.getBoundingClientRect();
    const docRect = docEl.getBoundingClientRect();
    const z = getZoomFactor();
    const viewCenterX = scrollerRect
      ? scrollerRect.left + scrollerRect.width / 2
      : window.innerWidth / 2;
    const viewCenterY = scrollerRect
      ? scrollerRect.top + scrollerRect.height / 2
      : window.innerHeight / 2;
    const offset = (index % 5) * 24;
    const docCenterX = (viewCenterX - docRect.left) / z;
    const docCenterY = (viewCenterY - docRect.top) / z;
    setPos({
      x: Math.max(0, docCenterX - size.width / 2 + offset),
      y: Math.max(0, docCenterY - size.height / 2 + offset),
    });
  }, [
    pos,
    scrollContainerRef,
    docLayerRef,
    getZoomFactor,
    size.width,
    size.height,
    index,
  ]);

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const wrapper = wrapperRef.current;
      if (!wrapper) return;
      const docPt = clientToDoc(event.clientX, event.clientY);
      const curPos = pos ?? { x: 0, y: 0 };
      interactionRef.current = {
        mode: 'move',
        pointerId: event.pointerId,
        offsetX: docPt.x - curPos.x,
        offsetY: docPt.y - curPos.y,
        lastPos: curPos,
      };
      setActiveMode('move');
      wrapper.setPointerCapture(event.pointerId);
      event.preventDefault();
    },
    [clientToDoc, pos]
  );

  const handleRotatePointerDown = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      const wrapper = wrapperRef.current;
      if (!wrapper) return;
      event.stopPropagation();
      const rect = wrapper.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      interactionRef.current = {
        mode: 'rotate',
        pointerId: event.pointerId,
        centerX,
        centerY,
        startAngle: Math.atan2(event.clientY - centerY, event.clientX - centerX),
        startRotation: rotation,
        lastRotation: rotation,
      };
      setActiveMode('rotate');
      wrapper.setPointerCapture(event.pointerId);
      event.preventDefault();
    },
    [rotation]
  );

  const handleRadiusPointerDown = useCallback(
    (event: React.PointerEvent<SVGCircleElement>) => {
      const wrapper = wrapperRef.current;
      if (!wrapper) return;
      event.stopPropagation();
      const rect = wrapper.getBoundingClientRect();
      interactionRef.current = {
        mode: 'radius',
        pointerId: event.pointerId,
        centerX: rect.left + rect.width / 2,
        centerY: rect.top + rect.height / 2,
      };
      setActiveMode('radius');
      wrapper.setPointerCapture(event.pointerId);
      event.preventDefault();
    },
    []
  );

  const startResize = useCallback(
    (side: 'left' | 'right', event: React.PointerEvent<HTMLButtonElement>) => {
      const wrapper = wrapperRef.current;
      if (!wrapper || !pos) return;
      event.stopPropagation();
      interactionRef.current = {
        mode: 'resize',
        pointerId: event.pointerId,
        side,
        startWidth: size.width,
        startCm: rulerCm,
        startPos: { ...pos },
        startClientX: event.clientX,
        startClientY: event.clientY,
        rotation,
      };
      setActiveMode('resize');
      wrapper.setPointerCapture(event.pointerId);
      event.preventDefault();
    },
    [pos, rotation, rulerCm, size.width]
  );

  const localToClient = useCallback(
    (localX: number, localY: number): InstrumentPoint => {
      const wrapper = wrapperRef.current;
      if (!wrapper) return { x: 0, y: 0 };
      const rect = wrapper.getBoundingClientRect();
      const z = getZoomFactor();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const theta = (rotation * Math.PI) / 180;
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);
      const ox = (localX - size.width / 2) * z;
      const oy = (localY - size.height / 2) * z;
      return { x: cx + ox * cos - oy * sin, y: cy + ox * sin + oy * cos };
    },
    [getZoomFactor, rotation, size.width, size.height]
  );

  const clientToLocal = useCallback(
    (clientX: number, clientY: number): InstrumentPoint => {
      const wrapper = wrapperRef.current;
      if (!wrapper) return { x: 0, y: 0 };
      const rect = wrapper.getBoundingClientRect();
      const z = getZoomFactor();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const theta = (rotation * Math.PI) / 180;
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);
      const dx = (clientX - cx) / z;
      const dy = (clientY - cy) / z;
      return {
        x: dx * cos + dy * sin + size.width / 2,
        y: -dx * sin + dy * cos + size.height / 2,
      };
    },
    [getZoomFactor, rotation, size.width, size.height]
  );

  const localXAt = useCallback(
    (clientX: number, clientY: number) =>
      clamp(clientToLocal(clientX, clientY).x, 0, size.width),
    [clientToLocal, size.width]
  );

  const handleTraceStartPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const wrapper = wrapperRef.current;
      if (!wrapper || !onTraceLine) return;
      event.stopPropagation();
      const x = localXAt(event.clientX, event.clientY);
      interactionRef.current = {
        mode: 'ruler-trace',
        pointerId: event.pointerId,
        startX: x,
        endX: x,
      };
      setRulerTrace({ startX: x, endX: x });
      setActiveMode('ruler-trace');
      wrapper.setPointerCapture(event.pointerId);
      event.preventDefault();
    },
    [localXAt, onTraceLine]
  );

  const handleCompassBodyPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!onTraceArc && !onTraceCircle) return;
      const wrapper = wrapperRef.current;
      if (!wrapper) return;

      const local = clientToLocal(event.clientX, event.clientY);
      const lx = local.x - size.width / 2;
      const ly = local.y - size.height / 2;
      const dist = Math.hypot(lx, ly);

      if (Math.abs(dist - radius) > 14) return;

      event.stopPropagation();
      const startAngle = Math.atan2(ly, lx);
      compassDrawRef.current = {
        pointerId: event.pointerId,
        startAngle,
        prevAngle: startAngle,
        sweep: 0,
      };
      setCompassArc({ startAngle, sweep: 0 });
      wrapper.setPointerCapture(event.pointerId);
      event.preventDefault();
    },
    [clientToLocal, onTraceArc, onTraceCircle, radius, size.width, size.height]
  );

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const draw = compassDrawRef.current;
      if (draw && draw.pointerId === event.pointerId) {
        const local = clientToLocal(event.clientX, event.clientY);
        const lx = local.x - size.width / 2;
        const ly = local.y - size.height / 2;
        const angle = Math.atan2(ly, lx);
        let delta = angle - draw.prevAngle;
        while (delta > Math.PI) delta -= 2 * Math.PI;
        while (delta < -Math.PI) delta += 2 * Math.PI;
        draw.sweep = clamp(draw.sweep + delta, -2 * Math.PI, 2 * Math.PI);
        draw.prevAngle = angle;
        setCompassArc({ startAngle: draw.startAngle, sweep: draw.sweep });
        return;
      }

      const interaction = interactionRef.current;
      if (!interaction || interaction.pointerId !== event.pointerId) return;

      if (interaction.mode === 'move') {
        const docPt = clientToDoc(event.clientX, event.clientY);
        const nextPos = {
          x: Math.max(0, docPt.x - interaction.offsetX),
          y: Math.max(0, docPt.y - interaction.offsetY),
        };
        interaction.lastPos = nextPos;
        if (wrapperRef.current) {
          wrapperRef.current.style.left = `${nextPos.x}px`;
          wrapperRef.current.style.top = `${nextPos.y}px`;
        }
      } else if (interaction.mode === 'rotate') {
        const angle = Math.atan2(
          event.clientY - interaction.centerY,
          event.clientX - interaction.centerX
        );
        const delta = ((angle - interaction.startAngle) * 180) / Math.PI;
        const info = getRotationSnapInfo(interaction.startRotation + delta);
        interaction.lastRotation = info.angle;
        if (rotateBoxRef.current) {
          rotateBoxRef.current.style.transform = `rotate(${info.angle}deg)`;
        }
        const nextAxis =
          info.axisLabel === 'Vertical'
            ? 'vertical'
            : info.axisLabel === 'Horizontal'
              ? 'horizontal'
              : null;
        setSnapInfo((prev) =>
          prev &&
          prev.snapped === info.snapped &&
          prev.axis === nextAxis &&
          prev.displayDeg === info.normalizedDeg
            ? prev
            : { snapped: info.snapped, axis: nextAxis, displayDeg: info.normalizedDeg }
        );
      } else if (interaction.mode === 'radius') {
        const z = getZoomFactor();
        const dx = event.clientX - interaction.centerX;
        const dy = event.clientY - interaction.centerY;
        const distance = Math.hypot(dx, dy) / z;
        setRadius(clamp(distance, COMPASS_MIN_RADIUS, COMPASS_MAX_RADIUS));
        setRotation((Math.atan2(dy, dx) * 180) / Math.PI);
      } else if (interaction.mode === 'ruler-trace') {
        const x = localXAt(event.clientX, event.clientY);
        interaction.endX = x;
        setRulerTrace({ startX: interaction.startX, endX: x });
      } else if (interaction.mode === 'resize') {
        const z = getZoomFactor();
        const theta = (interaction.rotation * Math.PI) / 180;
        const dx = (event.clientX - interaction.startClientX) / z;
        const dy = (event.clientY - interaction.startClientY) / z;
        const alongX = dx * Math.cos(theta) + dy * Math.sin(theta);

        if (instrument === 'protractor') {
          setProtractorWidth(
            clamp(
              interaction.startWidth +
                (interaction.side === 'right' ? alongX : -alongX),
              PROTRACTOR_MIN_WIDTH,
              PROTRACTOR_MAX_WIDTH
            )
          );
        } else if (instrument === 'ruler') {
          const signedDeltaCm =
            (interaction.side === 'right' ? alongX : -alongX) / cmPx;
          const nextCm = clamp(
            interaction.startCm + signedDeltaCm,
            RULER_MIN_CM,
            RULER_MAX_CM
          );
          setRulerCm(nextCm);
          // When extending from the left edge, shift pos so the right edge stays anchored.
          if (interaction.side === 'left') {
            const actualDeltaPx = (nextCm - interaction.startCm) * cmPx;
            setPos({
              x: Math.max(0, interaction.startPos.x - actualDeltaPx * Math.cos(theta)),
              y: Math.max(0, interaction.startPos.y - actualDeltaPx * Math.sin(theta)),
            });
          }
        }
      }
    },
    [clientToDoc, clientToLocal, cmPx, getZoomFactor, instrument, localXAt, size.width, size.height]
  );

  const handlePointerUp = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const draw = compassDrawRef.current;
      const wrapper = wrapperRef.current;
      if (draw && draw.pointerId === event.pointerId) {
        compassDrawRef.current = null;
        setCompassArc(null);
        if (wrapper?.hasPointerCapture(event.pointerId)) {
          wrapper.releasePointerCapture(event.pointerId);
        }
        if (Math.abs(draw.sweep) > 0.05) {
          const cx = size.width / 2;
          const cy = size.height / 2;
          const steps = Math.max(
            8,
            Math.ceil((Math.abs(draw.sweep) * 180) / Math.PI / 4)
          );
          const arcPoints: InstrumentPoint[] = [];
          for (let i = 0; i <= steps; i++) {
            const a = draw.startAngle + (draw.sweep * i) / steps;
            arcPoints.push(
              localToClient(cx + radius * Math.cos(a), cy + radius * Math.sin(a))
            );
          }
          if (onTraceArc) {
            onTraceArc(arcPoints);
          } else if (onTraceCircle && Math.abs(draw.sweep) >= 2 * Math.PI - 0.15) {
            onTraceCircle(localToClient(cx, cy), localToClient(cx + radius, cy));
          }
        }
        return;
      }

      const interaction = interactionRef.current;
      if (!interaction || interaction.pointerId !== event.pointerId) return;
      interactionRef.current = null;
      setActiveMode(null);
      setSnapInfo(null);
      if (wrapper?.hasPointerCapture(event.pointerId)) {
        wrapper.releasePointerCapture(event.pointerId);
      }
      if (interaction.mode === 'move') {
        setPos(interaction.lastPos);
      } else if (interaction.mode === 'rotate') {
        setRotation(interaction.lastRotation);
      } else if (interaction.mode === 'ruler-trace') {
        setRulerTrace(null);
        const { startX, endX } = interaction;
        if (onTraceLine && Math.abs(endX - startX) >= TRACE_MIN_LENGTH) {
          const y = size.height;
          const distCm = Math.abs(endX - startX) / cmPx;
          onTraceLine(
            localToClient(startX, y),
            localToClient(endX, y),
            `${distCm.toFixed(2)} cm`
          );
        }
      }
    },
    [cmPx, localToClient, onTraceArc, onTraceCircle, onTraceLine, radius, size.width, size.height]
  );

  const handleTraceFullRulerLine = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      if (!onTraceLine) return;
      const y = size.height;
      onTraceLine(
        localToClient(0, y),
        localToClient(size.width, y),
        `${rulerCm.toFixed(1)} cm`
      );
    },
    [localToClient, onTraceLine, rulerCm, size.height, size.width]
  );

  const visual = useMemo(() => {
    if (instrument === 'ruler') return renderRuler(size.width, size.height, cmPx);
    if (instrument === 'protractor') return renderProtractor(size.width, size.height);
    return renderCompass(size.width, size.height, radius, cmPx, compassArc);
  }, [instrument, size.width, size.height, radius, cmPx, compassArc]);

  const protractorHandles = (() => {
    if (instrument !== 'protractor') return null;
    const cx = size.width / 2;
    const cy = size.height - 10;
    const r = Math.min(size.width / 2, size.height) - 12;
    return {
      left: { left: cx - r, top: cy },
      right: { left: cx + r, top: cy },
    };
  })();

  return (
    <div
      className="pointer-events-none absolute top-0 left-0 z-[55] origin-top-left"
      style={{
        width: basePageWidth,
        height: 0,
        overflow: 'visible',
        transform: 'scale(var(--pdf-zoom, 1))',
      }}
    >
      {pos && (
        <div
          ref={wrapperRef}
          role="group"
          aria-label={`${meta.label} instrument`}
          className={`group/instrument pointer-events-auto absolute select-none ${
            activeMode === 'move' ? 'cursor-grabbing' : 'cursor-grab'
          }`}
          style={{
            left: pos.x,
            top: pos.y,
            width: size.width,
            height: size.height,
            touchAction: 'none',
          }}
          onPointerDown={
            instrument === 'compass'
              ? (e) => {
                  handleCompassBodyPointerDown(e);
                  if (!compassDrawRef.current && !interactionRef.current) {
                    handlePointerDown(e);
                  }
                }
              : handlePointerDown
          }
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          {/* Rotation snap visual cue: alignment axis line + angle badge */}
          {activeMode === 'rotate' && snapInfo && (
            <>
              {snapInfo.snapped && (
                <div
                  className="pointer-events-none absolute z-30"
                  style={
                    snapInfo.axis === 'vertical'
                      ? {
                          left: size.width / 2,
                          top: -36,
                          width: 2,
                          height: size.height + 72,
                          transform: 'translateX(-50%)',
                          borderLeft: '2px dashed #f59e0b',
                        }
                      : {
                          top: size.height / 2,
                          left: -36,
                          height: 2,
                          width: size.width + 72,
                          transform: 'translateY(-50%)',
                          borderTop: '2px dashed #f59e0b',
                        }
                  }
                />
              )}
              <div
                className={`pointer-events-none absolute left-1/2 top-1/2 z-30 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-bold shadow-lg ${
                  snapInfo.snapped
                    ? 'border border-amber-300 bg-amber-500 text-white'
                    : 'border border-gray-600 bg-gray-900/90 text-gray-100'
                }`}
              >
                {snapInfo.snapped
                  ? `${snapInfo.displayDeg}° · ${snapInfo.axis === 'vertical' ? 'Vertical' : 'Horizontal'}`
                  : `${snapInfo.displayDeg}°`}
              </div>
            </>
          )}

          <div
            ref={rotateBoxRef}
            className="relative h-full w-full"
            style={{
              transform: `rotate(${rotation}deg)`,
              willChange: activeMode === 'rotate' ? 'transform' : undefined,
            }}
          >
            <div className="h-full w-full drop-shadow-xl">{visual}</div>

            {/* Ruler: easy-trace bottom edge strip */}
            {instrument === 'ruler' && onTraceLine && (
              <div
                onPointerDown={handleTraceStartPointerDown}
                className="absolute bottom-0 left-0 right-0 z-[5] cursor-crosshair rounded-b-[7px]"
                style={{
                  height: RULER_TRACE_STRIP,
                  background: 'rgba(37, 99, 235, 0.2)',
                  borderTop: '1px dashed rgba(37, 99, 235, 0.5)',
                }}
                title="Drag along the edge to trace a line"
              />
            )}

            {/* Ruler: high-visibility live trace preview */}
            {instrument === 'ruler' && rulerTrace && (
              <>
                <svg
                  className="pointer-events-none absolute inset-0 z-[15]"
                  width={size.width}
                  height={size.height}
                  style={{ overflow: 'visible' }}
                >
                  <line
                    x1={rulerTrace.startX}
                    y1={size.height - 1}
                    x2={rulerTrace.endX}
                    y2={size.height - 1}
                    stroke="white"
                    strokeWidth={6}
                    strokeLinecap="round"
                    opacity={0.95}
                  />
                  <line
                    x1={rulerTrace.startX}
                    y1={size.height - 1}
                    x2={rulerTrace.endX}
                    y2={size.height - 1}
                    stroke={ACCENT}
                    strokeWidth={3.5}
                    strokeLinecap="round"
                  />
                  <circle
                    cx={rulerTrace.startX}
                    cy={size.height - 1}
                    r={4.5}
                    fill={POINT}
                    stroke="white"
                    strokeWidth={1.5}
                  />
                  <circle
                    cx={rulerTrace.endX}
                    cy={size.height - 1}
                    r={4.5}
                    fill={ACCENT}
                    stroke="white"
                    strokeWidth={1.5}
                  />
                </svg>
                <div
                  className="pointer-events-none absolute z-[16] -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-full border border-blue-400 bg-blue-600 px-2 py-0.5 text-[11px] font-bold text-white shadow-md"
                  style={{
                    left: (rulerTrace.startX + rulerTrace.endX) / 2,
                    top: -8,
                  }}
                >
                  {(Math.abs(rulerTrace.endX - rulerTrace.startX) / cmPx).toFixed(2)} cm
                </div>
              </>
            )}

            {(instrument === 'ruler' || instrument === 'protractor') && (
              <button
                type="button"
                onPointerDown={handleRotatePointerDown}
                className="absolute left-1/2 -top-9 z-20 flex h-7 w-7 -translate-x-1/2 cursor-grab items-center justify-center rounded-full border border-gray-600 bg-gray-900/95 text-gray-200 opacity-0 shadow-lg backdrop-blur-sm transition-opacity hover:bg-gray-700 active:cursor-grabbing group-hover/instrument:opacity-100 focus-visible:opacity-100"
                title={`Drag to rotate the ${meta.label.toLowerCase()}`}
                aria-label={`Rotate ${meta.label.toLowerCase()}`}
              >
                <RotateCw className="h-3.5 w-3.5" />
              </button>
            )}

            {/* Ruler: extend from left or right edges */}
            {instrument === 'ruler' && (
              <>
                <button
                  type="button"
                  onPointerDown={(e) => startResize('left', e)}
                  className="absolute top-2 bottom-2 -left-2 z-20 w-4 cursor-ew-resize bg-transparent"
                  title="Drag left edge to extend"
                  aria-label="Extend ruler from left edge"
                />
                <button
                  type="button"
                  onPointerDown={(e) => startResize('right', e)}
                  className="absolute top-2 bottom-2 -right-2 z-20 w-4 cursor-ew-resize bg-transparent"
                  title="Drag right edge to extend"
                  aria-label="Extend ruler from right edge"
                />
              </>
            )}

            {/* Protractor: resize from either end */}
            {instrument === 'protractor' && protractorHandles && (
              <>
                <button
                  type="button"
                  onPointerDown={(e) => startResize('left', e)}
                  className="absolute z-20 h-7 w-7 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize rounded-full bg-transparent"
                  style={protractorHandles.left}
                  title="Drag to expand or shrink the protractor"
                  aria-label="Resize protractor from left edge"
                />
                <button
                  type="button"
                  onPointerDown={(e) => startResize('right', e)}
                  className="absolute z-20 h-7 w-7 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize rounded-full bg-transparent"
                  style={protractorHandles.right}
                  title="Drag to expand or shrink the protractor"
                  aria-label="Resize protractor from right edge"
                />
              </>
            )}

            {/* Compass: ONLY the blue dot controls the radius */}
            {instrument === 'compass' && (
              <svg
                className="pointer-events-none absolute inset-0 z-20"
                width={size.width}
                height={size.height}
                style={{ overflow: 'visible' }}
              >
                <circle
                  cx={size.width / 2 + radius}
                  cy={size.height / 2}
                  r={7}
                  fill={ACCENT}
                  stroke="white"
                  strokeWidth={2}
                  style={{ cursor: 'grab', pointerEvents: 'all' }}
                  onPointerDown={handleRadiusPointerDown}
                  aria-label="Drag to resize and rotate the compass"
                />
              </svg>
            )}

            {/* Action buttons below the instrument */}
            <div
              className={`absolute left-1/2 flex -translate-x-1/2 items-center gap-1 ${
                instrument === 'compass' ? '' : 'top-full mt-1.5'
              }`}
              style={
                instrument === 'compass'
                  ? { top: size.height / 2 + radius + 12 }
                  : undefined
              }
            >
              {instrument === 'ruler' && onTraceLine && (
                <button
                  type="button"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={handleTraceFullRulerLine}
                  className={handleClass}
                  title="Trace a line along the ruler edge"
                  aria-label="Trace line"
                >
                  <PenLine className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={onClose}
                className={handleClass}
                title="Remove instrument"
                aria-label="Remove instrument"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default PdfInstrumentOverlay;
