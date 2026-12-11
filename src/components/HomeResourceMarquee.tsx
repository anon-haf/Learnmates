import React, { useRef } from 'react';
import { useInView } from 'framer-motion';
import { FileText } from 'lucide-react';
import ResourcePreviewThumbnail from './ResourcePreviewThumbnail';

interface Cover {
  title: string;
  subject: string;
  url: string;
}

/**
 * Real documents from the Learnmates library, used as marquee covers.
 * These are deliberately small, text-first PDFs (definitions, data sheets,
 * formula sheets, chapter notes) so the marquee can render genuine first
 * pages without pulling multi-megabyte files.
 */
const COVERS: Cover[] = [
  {
    title: 'Biology Definitions',
    subject: 'IGCSE · Cambridge',
    url: '/documents/igcse/cambridge/Biology/Full Revision/Biology Definitions (Vasumitra).pdf',
  },
  {
    title: 'Chemistry Definitions',
    subject: 'IGCSE · Cambridge',
    url: '/documents/igcse/cambridge/Chemistry/Full Revision/Chemistry Definitions (Vasumitra).pdf',
  },
  {
    title: 'Physics Definitions',
    subject: 'IGCSE · Cambridge',
    url: '/documents/igcse/cambridge/Physics/Full Revision/Physics Definitions (Vasumitra).pdf',
  },
  {
    title: 'Additional Maths Formula Sheet',
    subject: 'IGCSE · Cambridge',
    url: '/documents/IGCSE add math formula sheet.pdf',
  },
  {
    title: 'AS Physics Definitions',
    subject: 'A-Level · Cambridge',
    url: '/documents/alevel/cambridge/Physics/AS revision/AS Physics Definitions.pdf',
  },
  {
    title: 'A2 Physics Data Sheet',
    subject: 'A-Level · Cambridge',
    url: '/documents/physics A2 data sheet.pdf',
  },
  {
    title: 'Electrochemistry',
    subject: 'A-Level Chemistry · AS',
    url: '/documents/alevel/cambridge/Chemistry/AS/6-Electrochemistry/Electrochemistry.pdf',
  },
  {
    title: 'A2 Chemistry Definitions',
    subject: 'A-Level · Cambridge',
    url: '/documents/alevel/cambridge/Chemistry/A2/A2 revision/A2 Chemistry Definitions.pdf',
  },
  {
    title: 'Motion in a Circle',
    subject: 'A-Level Physics',
    url: '/documents/alevel/cambridge/Physics/12-Motion in a circle/12 Motion in a circle.pdf',
  },
  {
    title: 'Trigonometry Notes',
    subject: 'IGCSE Maths · Cambridge',
    url: '/documents/igcse/cambridge/Math/6-Trigonometry/Haris Notes Trigonometry.pdf',
  },
  {
    title: 'Cell Structure & Reproduction',
    subject: 'IAL Biology · Edexcel',
    url: '/documents/alevel/edexcel/Biology/3-Cell Structure, Reproduction and Development/Topic 3 Definitions.pdf',
  },
  {
    title: 'Probability Notes',
    subject: 'IGCSE Maths · Cambridge',
    url: '/documents/igcse/cambridge/Math/8-Probability/Haris Notes Probability.pdf',
  },
];

// Spread the covers across four columns so neighbouring covers always differ.
const COLUMN_COUNT = 4;
const COLUMNS: Cover[][] = Array.from({ length: COLUMN_COUNT }, (_, column) =>
  COVERS.filter((_, index) => index % COLUMN_COUNT === column)
);

const CoverCard: React.FC<{ item: Cover; render: boolean }> = ({ item, render }) => (
  <figure className="mb-4 w-full sm:mb-5">
    <div className="relative aspect-[3/4] overflow-hidden rounded-xl border border-slate-200 bg-slate-100 shadow-sm dark:border-slate-700 dark:bg-slate-800">
      {render ? (
        <ResourcePreviewThumbnail
          url={item.url}
          title={item.title}
          className="absolute inset-0 h-full w-full"
        />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center">
          <FileText className="h-7 w-7 text-slate-300 dark:text-slate-600" />
        </div>
      )}
      <span className="absolute left-2 top-2 rounded bg-slate-900/80 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
        PDF
      </span>
    </div>
    <figcaption className="mt-2 px-0.5">
      <p className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
        {item.title}
      </p>
      <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">{item.subject}</p>
    </figcaption>
  </figure>
);

const HomeResourceMarquee: React.FC = () => {
  const containerRef = useRef<HTMLDivElement>(null);
  // Start rendering the PDF covers only once the panel is close to the viewport.
  const isInView = useInView(containerRef, { once: true, amount: 0.05 });

  return (
    <div
      ref={containerRef}
      className="lm-marquee-panel relative flex h-[24rem] gap-4 overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900 sm:h-[30rem] sm:gap-5 sm:p-5 lg:h-[34rem]"
    >
      {COLUMNS.map((column, columnIndex) => (
        <div
          key={columnIndex}
          className={`relative h-full min-h-0 flex-1 overflow-hidden ${
            columnIndex === 2 ? 'hidden sm:block' : columnIndex === 3 ? 'hidden lg:block' : ''
          }`}
        >
          <div
            className={`lm-marquee-track ${
              columnIndex % 2 === 1 ? 'lm-marquee-down' : 'lm-marquee-up'
            }`}
            style={{ animationDuration: `${32 + columnIndex * 6}s` }}
          >
            {[...column, ...column].map((item, itemIndex) => (
              <CoverCard key={itemIndex} item={item} render={isInView} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
};

export default HomeResourceMarquee;
