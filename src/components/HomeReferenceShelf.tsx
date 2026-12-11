import React, { useRef } from 'react';
import { useInView } from 'framer-motion';
import { FileText } from 'lucide-react';
import ResourcePreviewThumbnail from './ResourcePreviewThumbnail';

interface ReferenceItem {
  title: string;
  subtitle: string;
  url: string;
  tint: 'blue' | 'amber' | 'emerald' | 'violet';
}

/**
 * Real reference material that ships with Learnmates. The thumbnails are the
 * first page of the actual PDF, so what students see here is what opens in the
 * viewer while they practise.
 */
const REFERENCE_ITEMS: ReferenceItem[] = [
  {
    title: 'Periodic Table',
    subtitle: 'Chemistry · IGCSE & A-Level',
    url: '/documents/Periodic table.pdf',
    tint: 'emerald',
  },
  {
    title: 'Physics Data Sheet',
    subtitle: 'Constants & formulae · AS & A2',
    url: '/documents/physics AS data sheet.pdf',
    tint: 'blue',
  },
  {
    title: 'Maths Formula Sheet',
    subtitle: 'Every formula · IGCSE',
    url: '/documents/IGCSE math formula sheet.pdf',
    tint: 'amber',
  },
  {
    title: 'Chemistry Data Booklet',
    subtitle: 'Reference data · IAL',
    url: '/documents/IAL Chemistry Data booklet.pdf',
    tint: 'violet',
  },
];

// One accent per sheet so the row reads as four distinct cards, not one block.
const TINT: Record<
  ReferenceItem['tint'],
  { card: string; badge: string; title: string; sub: string }
> = {
  blue: {
    card: 'border-blue-200 bg-blue-50 dark:border-blue-900/60 dark:bg-blue-950/30',
    badge: 'bg-blue-600',
    title: 'text-blue-950 dark:text-blue-50',
    sub: 'text-blue-700/80 dark:text-blue-200/70',
  },
  amber: {
    card: 'border-amber-200 bg-amber-50 dark:border-amber-900/60 dark:bg-amber-950/30',
    badge: 'bg-amber-500',
    title: 'text-amber-950 dark:text-amber-50',
    sub: 'text-amber-800/80 dark:text-amber-200/70',
  },
  emerald: {
    card: 'border-emerald-200 bg-emerald-50 dark:border-emerald-900/60 dark:bg-emerald-950/30',
    badge: 'bg-emerald-600',
    title: 'text-emerald-950 dark:text-emerald-50',
    sub: 'text-emerald-800/80 dark:text-emerald-200/70',
  },
  violet: {
    card: 'border-violet-200 bg-violet-50 dark:border-violet-900/60 dark:bg-violet-950/30',
    badge: 'bg-violet-600',
    title: 'text-violet-950 dark:text-violet-50',
    sub: 'text-violet-800/80 dark:text-violet-200/70',
  },
};

const SheetCard: React.FC<{ item: ReferenceItem; render: boolean }> = ({ item, render }) => {
  const tint = TINT[item.tint];

  return (
    <figure
      className={`mr-4 flex w-[15.5rem] shrink-0 items-center gap-3 rounded-xl border-2 p-3 shadow-sm transition-shadow hover:shadow-md ${tint.card}`}
    >
      <div className="relative h-[4.5rem] w-[3.4rem] shrink-0 overflow-hidden rounded-md border border-black/5 bg-white dark:border-white/10">
        {render ? (
          <ResourcePreviewThumbnail
            url={item.url}
            title={item.title}
            className="absolute inset-0 h-full w-full"
          />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center">
            <FileText className="h-6 w-6 text-slate-300 dark:text-slate-600" />
          </div>
        )}
      </div>
      <figcaption className="min-w-0">
        <span
          className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white ${tint.badge}`}
        >
          PDF
        </span>
        <p className={`mt-1 truncate text-sm font-bold leading-snug ${tint.title}`}>{item.title}</p>
        <p className={`mt-0.5 truncate text-xs ${tint.sub}`}>{item.subtitle}</p>
      </figcaption>
    </figure>
  );
};

/**
 * The reference shelf. Rather than four static boxes in a grid, the sheets sit
 * in one aligned row that drifts sideways and pauses on hover — a calmer,
 * horizontally-moving cousin of the library columns below it.
 */
const HomeReferenceShelf: React.FC = () => {
  const panelRef = useRef<HTMLDivElement>(null);
  // Only start rasterising the real PDF covers once the strip is near the viewport.
  const isInView = useInView(panelRef, { once: true, amount: 0.1 });

  return (
    <div
      ref={panelRef}
      className="lm-shelf-panel relative mt-8 overflow-hidden rounded-2xl border-2 border-slate-200 bg-white py-4 dark:border-slate-700 dark:bg-slate-900"
    >
      <div className="lm-shelf-track">
        {[...REFERENCE_ITEMS, ...REFERENCE_ITEMS].map((item, index) => (
          <SheetCard key={index} item={item} render={isInView} />
        ))}
      </div>
    </div>
  );
};

export default HomeReferenceShelf;
