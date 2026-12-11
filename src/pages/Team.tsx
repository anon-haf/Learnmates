import React, { useEffect, useRef, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, BookOpen, Heart, Sparkles, Star, Users, X } from 'lucide-react';
import { useReducedMotion } from '../context/ReducedMotionContext';

type SocialLink = {
  type: 'github' | 'linkedin' | 'youtube' | 'behance' | 'dribbble' | 'instagram' | 'website';
  url: string;
  label: string;
};

type CoreMember = {
  name: string;
  role: string;
  description: string;
  avatar?: string | null;
  avatarVariant: 'logo-l' | 'portrait-dark' | 'cat' | 'silhouette';
  socials: SocialLink[];
};

type Contributor = {
  id: string;
  name: string;
  initials: string;
  handle: string;
  role: string;
  contribution: string;
  description: string;
  tags: string[];
  avatar?: string | null;
  avatarVariant: 'initials' | 'portrait-warm' | 'landscape' | 'floral';
};

/* Placeholder content — replace with real team/contributor bios, links, and photos as needed. */
const CORE_TEAM: CoreMember[] = [
  {
    name: 'Anon Hyo',
    role: 'Founder & Developer',
    description: 'Building Learnmates and turning ideas into impact.',
    avatarVariant: 'logo-l',
    socials: [
      { type: 'github', url: 'https://github.com', label: 'GitHub' },
      { type: 'linkedin', url: 'https://linkedin.com', label: 'LinkedIn' },
    ],
  },
  {
    name: 'Sarah Chen',
    role: 'Content Lead',
    description: 'Creating high-quality study resources.',
    avatarVariant: 'portrait-dark',
    socials: [
      { type: 'linkedin', url: 'https://linkedin.com', label: 'LinkedIn' },
      { type: 'youtube', url: 'https://youtube.com', label: 'YouTube' },
    ],
  },
  {
    name: 'Daniel Kim',
    role: 'Design Lead',
    description: 'Designing a better learning experience.',
    avatarVariant: 'cat',
    socials: [
      { type: 'behance', url: 'https://behance.net', label: 'Behance' },
      { type: 'dribbble', url: 'https://dribbble.com', label: 'Dribbble' },
    ],
  },
  {
    name: 'Rayan Al-Masri',
    role: 'Marketing Lead',
    description: 'Growing the Learnmates community.',
    avatarVariant: 'silhouette',
    socials: [
      { type: 'instagram', url: 'https://instagram.com', label: 'Instagram' },
      { type: 'linkedin', url: 'https://linkedin.com', label: 'LinkedIn' },
    ],
  },
];

const CONTRIBUTORS: Contributor[] = [
  {
    id: 'maya-k',
    name: 'Maya K.',
    initials: 'MK',
    handle: '@mayak',
    role: 'Content Creator',
    contribution: '42 resources shared',
    description:
      'Authored structured IGCSE Chemistry revision booklets, organic mind maps, and worked topic summaries used across the platform.',
    tags: ['Chemistry', 'IGCSE Notes'],
    avatarVariant: 'initials',
  },
  {
    id: 'alex-t',
    name: 'Alex T.',
    initials: 'AT',
    handle: '@alext',
    role: 'Topical Curator',
    contribution: '36 papers organized',
    description:
      'Tagged and organized past-paper questions by syllabus objective and verified mark-scheme alignments for Physics and Maths.',
    tags: ['Physics', 'Topicals'],
    avatarVariant: 'portrait-warm',
  },
  {
    id: 'jessica-d',
    name: 'Jessica D.',
    initials: 'JD',
    handle: '@jessicad',
    role: 'Early Tester & QA',
    contribution: '120+ checks',
    description:
      'Tested early builds of the PDF viewer and topical quizzes, catching edge cases and helping polish the mobile study experience.',
    tags: ['QA Testing', 'Feedback'],
    avatarVariant: 'initials',
  },
  {
    id: 'omar-s',
    name: 'Omar S.',
    initials: 'OS',
    handle: '@omars',
    role: 'Formula & Sheet Creator',
    contribution: '28 sheets shared',
    description:
      'Compiled clean, exam-ready formula sheets and A-Level reference booklets so students can review key equations in seconds.',
    tags: ['Mathematics', 'A-Level'],
    avatarVariant: 'landscape',
  },
  {
    id: 'sara-p',
    name: 'Sara P.',
    initials: 'SP',
    handle: '@sarap',
    role: 'Proofreader & Editor',
    contribution: '50+ docs reviewed',
    description:
      'Reviewed community-submitted notes for clarity, formatting consistency, and syllabus accuracy before publishing.',
    tags: ['Biology', 'Editing'],
    avatarVariant: 'initials',
  },
  {
    id: 'hana-r',
    name: 'Hana R.',
    initials: 'HR',
    handle: '@hanar',
    role: 'Visual Notes Creator',
    contribution: '19 study guides',
    description:
      'Illustrated diagrams and step-by-step visual guides that break down tricky concepts into approachable study pages.',
    tags: ['Diagrams', 'Study Guides'],
    avatarVariant: 'floral',
  },
];

function SocialIcon({ type }: { type: SocialLink['type'] }) {
  switch (type) {
    case 'github':
      return (
        <svg viewBox="0 0 24 24" className="h-[18px] w-[18px] fill-current" aria-hidden="true">
          <path d="M12 .5C5.65.5.5 5.65.5 12a11.5 11.5 0 0 0 7.86 10.92c.58.1.79-.25.79-.56v-2.16c-3.2.7-3.88-1.36-3.88-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.2 1.77 1.2 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.47.11-3.06 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.78 0c2.2-1.49 3.16-1.18 3.16-1.18.63 1.59.23 2.77.12 3.06.74.81 1.19 1.83 1.19 3.09 0 4.41-2.69 5.39-5.26 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
        </svg>
      );
    case 'linkedin':
      return (
        <svg viewBox="0 0 24 24" className="h-[18px] w-[18px] fill-current" aria-hidden="true">
          <path d="M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.88 8.56a1.68 1.68 0 0 0 1.68-1.68c0-.93-.75-1.69-1.68-1.69a1.69 1.69 0 0 0-1.69 1.69c0 .93.76 1.68 1.69 1.68m1.39 9.94v-8.37H5.5v8.37h2.77Z" />
        </svg>
      );
    case 'youtube':
      return (
        <svg viewBox="0 0 24 24" className="h-[19px] w-[19px] fill-current" aria-hidden="true">
          <path d="M21.58 7.19a2.75 2.75 0 0 0-1.94-1.95C17.93 4.78 12 4.78 12 4.78s-5.93 0-7.64.46A2.75 2.75 0 0 0 2.42 7.19C1.96 8.9 1.96 12 1.96 12s0 3.1.46 4.81a2.75 2.75 0 0 0 1.94 1.95c1.71.46 7.64.46 7.64.46s5.93 0 7.64-.46a2.75 2.75 0 0 0 1.94-1.95c.46-1.71.46-4.81.46-4.81s0-3.1-.46-4.81ZM10 15.02V8.98L15.2 12 10 15.02Z" />
        </svg>
      );
    case 'behance':
      return (
        <span className="text-[13px] font-extrabold leading-none tracking-tight" aria-hidden="true">
          Bē
        </span>
      );
    case 'dribbble':
      return (
        <svg
          viewBox="0 0 24 24"
          className="h-[18px] w-[18px] stroke-current"
          fill="none"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="9.5" />
          <path d="M19.13 5.09C15.22 9.14 10 10.44 2.25 10.94" />
          <path d="M21.75 12.84c-6.62-1.41-12.14 1-16.38 6.32" />
          <path d="M8.56 2.75c4.37 6 6 9.42 8 17.72" />
        </svg>
      );
    case 'instagram':
      return (
        <svg
          viewBox="0 0 24 24"
          className="h-[18px] w-[18px] stroke-current"
          fill="none"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <rect width="18" height="18" x="3" y="3" rx="5" ry="5" />
          <circle cx="12" cy="12" r="4" />
          <circle cx="17.5" cy="6.5" r="0.8" className="fill-current" />
        </svg>
      );
    default:
      return (
        <svg
          viewBox="0 0 24 24"
          className="h-[18px] w-[18px] stroke-current"
          fill="none"
          strokeWidth="2"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
        </svg>
      );
  }
}

function MemberAvatar({
  name,
  avatar,
  variant,
  initials,
  className = 'h-24 w-24',
}: {
  name: string;
  avatar?: string | null;
  variant: CoreMember['avatarVariant'] | Contributor['avatarVariant'];
  initials?: string;
  className?: string;
}) {
  if (avatar) {
    return (
      <img
        src={avatar}
        alt={name}
        className={`shrink-0 rounded-full object-cover ring-2 ring-blue-100 dark:ring-blue-900 ${className}`}
      />
    );
  }

  switch (variant) {
    case 'logo-l':
      return (
        <div
          className={`flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-blue-600 to-blue-700 text-white shadow-sm ring-1 ring-black/5 ${className}`}
        >
          <svg viewBox="0 0 64 64" className="h-1/2 w-1/2" fill="none" aria-hidden="true">
            <path
              d="M25 14C23.5 26 21.5 38 19.5 48.5C26 47.5 35.5 46.5 45 47.5"
              stroke="white"
              strokeWidth="6.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
      );

    case 'portrait-dark':
    case 'portrait-warm': {
      const bg =
        variant === 'portrait-dark'
          ? 'from-blue-100 to-indigo-100'
          : 'from-slate-100 to-blue-100';
      const shirt = variant === 'portrait-dark' ? '#1E293B' : '#334155';
      return (
        <div
          className={`relative shrink-0 overflow-hidden rounded-full bg-gradient-to-b ${bg} ring-1 ring-black/5 ${className}`}
        >
          <svg viewBox="0 0 100 100" className="h-full w-full" aria-hidden="true">
            <path d="M18 100c3-20 17-29 32-29s29 9 32 29Z" fill={shirt} />
            <rect x="43" y="59" width="14" height="16" rx="6" fill="#F8D8C8" />
            <path
              d="M27 42c0-15 10-25 23-25s23 10 23 25c0 5-2 10-4 13-3 8-10 13-19 13s-16-5-19-13c-2-3-4-8-4-13Z"
              fill="#FCE3D6"
            />
            <path
              d="M25 43c0-17 11-28 25-28s25 11 25 28c0 3-1 6-2 8-2-9-6-14-12-16-4 5-10 7-16 6-5 4-9 5-13 2-3 2-5 5-6 8-1-2-1-5-1-8Z"
              fill={variant === 'portrait-dark' ? '#1E293B' : '#3B2D26'}
            />
            <circle cx="42" cy="48" r="2.2" fill="#1E293B" />
            <circle cx="58" cy="48" r="2.2" fill="#1E293B" />
            <path
              d="M46 56c2.5 2 5.5 2 8 0"
              stroke="#C97F73"
              strokeWidth="2"
              strokeLinecap="round"
              fill="none"
            />
          </svg>
        </div>
      );
    }

    case 'cat':
      return (
        <div
          className={`relative shrink-0 overflow-hidden rounded-full bg-gradient-to-b from-slate-100 to-blue-100 ring-1 ring-black/5 ${className}`}
        >
          <svg viewBox="0 0 100 100" className="h-full w-full" aria-hidden="true">
            <ellipse cx="50" cy="86" rx="30" ry="20" fill="#F5EFE6" />
            <path d="M26 24 38 42 23 48Z" fill="#D59A5E" />
            <path d="M74 24 62 42 77 48Z" fill="#D59A5E" />
            <path d="M28 28 36 40 26 44Z" fill="#F3B8B2" />
            <path d="M72 28 64 40 74 44Z" fill="#F3B8B2" />
            <ellipse cx="50" cy="54" rx="25" ry="22" fill="#E3AC72" />
            <ellipse cx="50" cy="61" rx="16" ry="13" fill="#FFF7EE" />
            <circle cx="40" cy="51" r="3.2" fill="#2B241F" />
            <circle cx="60" cy="51" r="3.2" fill="#2B241F" />
            <circle cx="41" cy="50" r="1" fill="#FFFFFF" />
            <circle cx="61" cy="50" r="1" fill="#FFFFFF" />
            <path d="M47 58h6l-3 3.5Z" fill="#E17F7B" />
            <path
              d="M44 64c2 2 4 2 6 0 2 2 4 2 6 0"
              stroke="#6B4D38"
              strokeWidth="1.8"
              strokeLinecap="round"
              fill="none"
            />
          </svg>
        </div>
      );

    case 'silhouette':
      return (
        <div
          className={`relative shrink-0 overflow-hidden rounded-full bg-gradient-to-b from-slate-700 via-blue-900 to-slate-600 ring-1 ring-black/5 ${className}`}
        >
          <svg viewBox="0 0 100 100" className="h-full w-full" aria-hidden="true">
            <circle cx="30" cy="24" r="1" fill="white" opacity="0.8" />
            <circle cx="72" cy="18" r="1.2" fill="white" opacity="0.7" />
            <circle cx="60" cy="30" r="0.9" fill="white" opacity="0.6" />
            <circle cx="50" cy="54" r="14" fill="#0F172A" />
            <path d="M22 100c3-18 14-27 28-27s25 9 28 27Z" fill="#0F172A" />
          </svg>
        </div>
      );

    case 'landscape':
      return (
        <div
          className={`relative shrink-0 overflow-hidden rounded-full bg-gradient-to-b from-sky-300 to-blue-100 ring-1 ring-black/5 ${className}`}
        >
          <svg viewBox="0 0 100 100" className="h-full w-full" aria-hidden="true">
            <ellipse cx="32" cy="26" rx="14" ry="6" fill="white" opacity="0.85" />
            <ellipse cx="68" cy="34" rx="11" ry="5" fill="white" opacity="0.75" />
            <path d="M0 72 28 48 54 66 76 44 100 72v28H0Z" fill="#5D7B6F" />
            <path d="M0 80 34 62 64 76 100 66v34H0Z" fill="#3B5B4F" />
          </svg>
        </div>
      );

    case 'floral':
      return (
        <div
          className={`relative shrink-0 overflow-hidden rounded-full bg-gradient-to-br from-slate-700 to-slate-900 ring-1 ring-black/5 ${className}`}
        >
          <svg viewBox="0 0 100 100" className="h-full w-full" aria-hidden="true">
            <g transform="translate(50 50)">
              {[0, 45, 90, 135, 180, 225, 270, 315].map((angle) => (
                <ellipse
                  key={angle}
                  cx="0"
                  cy="-18"
                  rx="8.5"
                  ry="16"
                  transform={`rotate(${angle})`}
                  fill="#BFDBFE"
                  opacity="0.92"
                />
              ))}
              <circle cx="0" cy="0" r="8" fill="#FBBF24" />
            </g>
          </svg>
        </div>
      );

    case 'initials':
    default:
      return (
        <div
          className={`flex shrink-0 items-center justify-center rounded-full bg-blue-100 font-semibold text-blue-700 ring-1 ring-blue-200 dark:bg-blue-900/50 dark:text-blue-200 dark:ring-blue-800 ${className}`}
        >
          <span className="text-xl tracking-tight">{initials ?? 'LM'}</span>
        </div>
      );
  }
}

function HeroStudentsIllustration() {
  const pathId = React.useId().replace(/:/g, '');
  return (
    <svg
      viewBox="0 0 540 310"
      className="h-auto w-full max-w-[490px] select-none text-slate-900 dark:text-slate-100"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <path id={`learn-arc-${pathId}`} d="M 148 56 Q 275 18 408 58" />
      </defs>

      {/* Curved Motto */}
      <text
        className="fill-current text-[19px] font-medium tracking-wide"
        style={{ fontFamily: 'ui-rounded, system-ui, sans-serif' }}
      >
        <textPath href={`#learn-arc-${pathId}`} startOffset="50%" textAnchor="middle">
          Learn  •  Share  •  Grow
        </textPath>
      </text>

      {/* Subtle arc underline under motto */}
      <path
        d="M174 68 Q276 47 380 68"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        opacity="0.65"
      />

      {/* Sparkle burst left */}
      <g stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" className="text-blue-600 dark:text-blue-400">
        <path d="M74 68 L94 84" />
        <path d="M58 95 L86 98" />
        <path d="M68 122 L90 112" />
      </g>

      {/* Graduation cap right */}
      <g transform="translate(442 66) rotate(10)" stroke="currentColor" strokeWidth="2.3" strokeLinejoin="round">
        <path d="M0 14 L26 3 L52 14 L26 25 Z" className="fill-white dark:fill-gray-800" />
        <path d="M11 19 V30 C18 35 34 35 41 30 V19" className="fill-blue-100 dark:fill-blue-900/60" />
        <path d="M46 16 V32" strokeLinecap="round" className="text-blue-600 dark:text-blue-400" />
        <circle cx="46" cy="34" r="2" className="fill-blue-600 text-blue-600 dark:fill-blue-400 dark:text-blue-400" />
      </g>

      {/* 4 Students standing arm-in-arm */}
      <g stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        {/* Student 1 */}
        <g>
          <path
            d="M84 306 L94 188 C95 166 112 154 134 154 H164 C180 154 190 165 194 182 L198 306"
            className="fill-blue-50 dark:fill-gray-800"
          />
          <path
            d="M106 168 L138 158 C166 150 202 150 232 162"
            className="fill-white dark:fill-gray-800"
          />
          <path d="M112 204 L110 296" opacity="0.35" />
          <path
            d="M122 140 C116 112 126 88 151 88 C176 88 186 112 180 140 C172 150 130 150 122 140 Z"
            className="fill-slate-900 dark:fill-slate-200"
          />
          <path d="M138 148 V158 M164 148 V158" />
        </g>

        {/* Student 2 */}
        <g>
          <path
            d="M188 306 L192 178 C194 158 208 148 232 148 H266 C286 148 298 160 300 182 L302 306"
            className="fill-white dark:fill-gray-800"
          />
          <path d="M196 168 C178 160 164 154 146 164" />
          <path d="M286 166 C318 164 342 172 364 184" />
          <path
            d="M214 134 C208 106 218 82 246 82 C274 82 284 106 278 134 C268 146 224 146 214 134 Z"
            className="fill-slate-900 dark:fill-slate-200"
          />
          <path d="M234 143 V152 M258 143 V152" />
        </g>

        {/* Student 3 */}
        <g>
          <path
            d="M294 306 L298 188 C300 168 314 162 334 162 H356 C376 162 388 172 390 192 L392 306"
            className="fill-blue-100/80 dark:fill-gray-800"
          />
          <path
            d="M312 132 C310 108 324 92 346 92 C368 92 382 110 380 136 L386 248 C372 258 320 258 306 248 Z"
            className="fill-slate-900 dark:fill-slate-200"
          />
          <path d="M332 140 L328 228 M358 140 L362 228" stroke="#3B82F6" strokeWidth="1.6" opacity="0.6" />
          <path d="M306 184 C290 174 278 168 264 166" />
          <path d="M376 182 C398 168 422 158 446 154" />
        </g>

        {/* Student 4 */}
        <g>
          <path
            d="M394 306 L396 178 C398 158 412 146 436 146 H468 C492 146 508 160 512 186 L520 226 L490 236 L484 306"
            className="fill-white dark:fill-gray-800"
          />
          <path d="M404 162 C382 156 362 162 346 174" />
          <path d="M484 220 L482 306" />
          <path
            d="M420 134 C414 106 424 84 452 84 C478 84 488 106 482 134 C474 144 428 144 420 134 Z"
            className="fill-slate-900 dark:fill-slate-200"
          />
          <path d="M438 142 V150 M464 142 V150" />
        </g>
      </g>
    </svg>
  );
}

const getPopoverAlignClass = (index: number) => {
  const mobileClass = index % 2 === 0 ? 'left-0' : 'right-0';
  const smClass =
    index % 3 === 0
      ? 'sm:left-0 sm:right-auto sm:translate-x-0'
      : index % 3 === 2
        ? 'sm:left-auto sm:right-0 sm:translate-x-0'
        : 'sm:left-1/2 sm:right-auto sm:-translate-x-1/2';
  const lgClass =
    index === 0
      ? 'lg:left-0 lg:right-auto lg:translate-x-0'
      : index === CONTRIBUTORS.length - 1
        ? 'lg:left-auto lg:right-0 lg:translate-x-0'
        : 'lg:left-1/2 lg:right-auto lg:-translate-x-1/2';

  return `${mobileClass} ${smClass} ${lgClass}`;
};

const Team: React.FC = () => {
  const { isReducedMotion } = useReducedMotion();
  const [activeContributorId, setActiveContributorId] = useState<string | null>(null);
  const [openBelow, setOpenBelow] = useState(false);
  const contributorsSectionRef = useRef<HTMLDivElement>(null);

  const openContributor = (id: string, triggerEl?: HTMLElement | null) => {
    if (triggerEl) {
      const rect = triggerEl.getBoundingClientRect();
      setOpenBelow(rect.top < 310);
    } else {
      setOpenBelow(false);
    }
    setActiveContributorId(id);
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setActiveContributorId(null);
      }
    };
    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      if (
        contributorsSectionRef.current &&
        !contributorsSectionRef.current.contains(event.target as Node)
      ) {
        setActiveContributorId(null);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
    };
  }, []);

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900 dark:bg-gray-900 dark:text-gray-100">
      <Helmet>
        <title>Learnmates | Meet the Team</title>
        <meta
          name="description"
          content="Meet the people behind Learnmates — our core team and the contributors helping make quality study resources accessible for everyone."
        />
        <meta
          name="keywords"
          content="Learnmates, team, core team, contributors, community, IGCSE, A-Level, education"
        />
      </Helmet>

      {/* Hero Banner */}
      <section className="relative overflow-hidden border-b border-gray-200 bg-gradient-to-br from-blue-50 via-slate-50 to-indigo-50 dark:border-gray-800 dark:from-gray-800/80 dark:via-gray-900 dark:to-gray-900">
        {/* Soft wave accent at bottom */}
        <svg
          viewBox="0 0 1440 240"
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-28 w-full text-white/70 dark:text-gray-800/40"
          aria-hidden="true"
        >
          <path
            d="M0,160 C240,95 460,225 740,155 C1010,88 1220,195 1440,125 L1440,240 L0,240 Z"
            fill="currentColor"
          />
        </svg>
        <div className="pointer-events-none absolute -left-24 top-10 h-64 w-64 rounded-full bg-blue-200/35 blur-3xl dark:bg-blue-600/10" />
        <div className="pointer-events-none absolute -right-16 top-0 h-72 w-72 rounded-full bg-indigo-200/30 blur-3xl dark:bg-indigo-600/10" />

        <div className="relative mx-auto max-w-6xl px-4 pt-12 pb-6 sm:px-6 lg:px-8 lg:pt-14 lg:pb-0">
          <div className="grid grid-cols-1 items-end gap-8 lg:grid-cols-12">
            {/* Left Copy */}
            <motion.div
              initial={isReducedMotion ? false : { opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: isReducedMotion ? 0 : 0.45 }}
              className="lg:col-span-6 lg:pb-12"
            >
              <span className="inline-flex items-center rounded-full bg-blue-100 px-3.5 py-1 text-xs font-semibold text-blue-700 dark:bg-blue-900/60 dark:text-blue-300">
                Our Team
              </span>

              <h1 className="mt-4 text-4xl font-bold tracking-tight text-gray-900 sm:text-5xl dark:text-white leading-[1.12]">
                Meet the people
                <br />
                behind <span className="text-blue-600 dark:text-blue-400">Learnmates</span>
              </h1>

              <p className="mt-4 max-w-md text-base leading-relaxed text-gray-600 dark:text-gray-300">
                A passionate team of students, creators and learners, working together to make
                quality study resources accessible for everyone.
              </p>

              {/* Hand-drawn blue underline flourish */}
              <svg
                viewBox="0 0 260 18"
                className="mt-5 h-3.5 w-52 text-blue-600 dark:text-blue-400"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M4 12 C78 6, 174 4, 254 8"
                  stroke="currentColor"
                  strokeWidth="3.2"
                  strokeLinecap="round"
                />
              </svg>
            </motion.div>

            {/* Right Illustration */}
            <motion.div
              initial={isReducedMotion ? false : { opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: isReducedMotion ? 0 : 0.55, delay: isReducedMotion ? 0 : 0.08 }}
              className="flex justify-center lg:col-span-6 lg:justify-end"
            >
              <HeroStudentsIllustration />
            </motion.div>
          </div>
        </div>
      </section>

      {/* Main Content */}
      <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
        {/* Our Core Team */}
        <section aria-labelledby="core-team-heading">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex items-center gap-2.5">
                <Star className="h-6 w-6 fill-blue-600 text-blue-600 dark:fill-blue-400 dark:text-blue-400" />
                <h2
                  id="core-team-heading"
                  className="text-2xl font-bold tracking-tight text-gray-900 sm:text-3xl dark:text-white"
                >
                  Our Core Team
                </h2>
              </div>
              <p className="mt-1.5 text-sm text-gray-600 dark:text-gray-400">
                The people who help bring Learnmates to life.
              </p>
            </div>

            <div className="inline-flex w-fit items-center gap-2 rounded-full border border-blue-200 bg-blue-50 px-4 py-1.5 text-xs font-medium text-blue-700 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300">
              <span>Building a better study community together</span>
              <Heart className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
            </div>
          </div>

          <div className="mt-8 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {CORE_TEAM.map((member, index) => (
              <motion.article
                key={member.name}
                initial={isReducedMotion ? false : { opacity: 0, y: 16 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{ duration: isReducedMotion ? 0 : 0.4, delay: isReducedMotion ? 0 : index * 0.05 }}
                className="flex flex-col items-center rounded-2xl border border-gray-200 bg-white px-6 py-7 text-center shadow-sm transition-all duration-200 hover:-translate-y-1 hover:border-blue-200 hover:shadow-lg dark:border-gray-700 dark:bg-gray-800 dark:hover:border-blue-700"
              >
                <MemberAvatar
                  name={member.name}
                  avatar={member.avatar}
                  variant={member.avatarVariant}
                  className="h-24 w-24"
                />

                <h3 className="mt-5 text-lg font-bold text-gray-900 dark:text-white">
                  {member.name}
                </h3>

                <span className="mt-2 inline-flex items-center rounded-full bg-blue-50 px-3.5 py-1 text-xs font-semibold text-blue-700 dark:bg-blue-900/50 dark:text-blue-300">
                  {member.role}
                </span>

                <p className="mt-3.5 flex-1 text-sm leading-relaxed text-gray-600 dark:text-gray-300">
                  {member.description}
                </p>

                {member.socials.length > 0 && (
                  <div className="mt-5 flex items-center justify-center gap-3.5 text-gray-700 dark:text-gray-300">
                    {member.socials.map((social) => (
                      <a
                        key={social.type}
                        href={social.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`${member.name} on ${social.label}`}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:text-blue-600 dark:hover:text-blue-400"
                      >
                        <SocialIcon type={social.type} />
                      </a>
                    ))}
                  </div>
                )}
              </motion.article>
            ))}
          </div>
        </section>

        {/* Our Contributors */}
        <section
          ref={contributorsSectionRef}
          aria-labelledby="contributors-heading"
          className="mt-16 overflow-visible"
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex items-center gap-2.5">
                <Users className="h-6 w-6 text-blue-600 dark:text-blue-400" />
                <h2
                  id="contributors-heading"
                  className="text-2xl font-bold tracking-tight text-gray-900 sm:text-3xl dark:text-white"
                >
                  Our Contributors
                </h2>
              </div>
              <p className="mt-1.5 text-sm text-gray-600 dark:text-gray-400">
                A huge thank you to everyone who has contributed to Learnmates — from content
                creators to early testers!
              </p>
            </div>

            <Link
              to="/contribute"
              className="inline-flex w-fit items-center gap-1.5 rounded-full border border-blue-200 bg-white px-4 py-1.5 text-xs font-semibold text-blue-600 transition-colors hover:border-blue-600 hover:bg-blue-50 dark:border-blue-800 dark:bg-gray-800 dark:text-blue-400 dark:hover:bg-blue-950/50"
            >
              <span>Join Our Team</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="mt-9 grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 sm:gap-x-6 lg:grid-cols-6">
            {CONTRIBUTORS.map((person, index) => {
              const isOpen = activeContributorId === person.id;

              return (
                <div
                  key={person.id}
                  onMouseEnter={(e) => openContributor(person.id, e.currentTarget)}
                  onMouseLeave={() =>
                    setActiveContributorId((prev) => (prev === person.id ? null : prev))
                  }
                  className={`relative flex flex-col items-center ${isOpen ? 'z-40' : 'z-10'}`}
                >
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-describedby={`contributor-card-${person.id}`}
                    onClick={(e) => {
                      if (isOpen) {
                        setActiveContributorId(null);
                      } else {
                        openContributor(person.id, e.currentTarget);
                      }
                    }}
                    onFocus={(e) => openContributor(person.id, e.currentTarget)}
                    onBlur={(e) => {
                      if (!e.currentTarget.parentElement?.contains(e.relatedTarget as Node)) {
                        setActiveContributorId((prev) => (prev === person.id ? null : prev));
                      }
                    }}
                    className="group flex flex-col items-center rounded-2xl p-2 text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                  >
                    <div
                      className={`rounded-full transition-transform duration-200 ${
                        isOpen
                          ? 'scale-105 ring-4 ring-blue-400/50 dark:ring-blue-500/40'
                          : 'group-hover:scale-105 group-hover:ring-4 group-hover:ring-blue-300/45'
                      }`}
                    >
                      <MemberAvatar
                        name={person.name}
                        avatar={person.avatar}
                        variant={person.avatarVariant}
                        initials={person.initials}
                        className="h-20 w-20"
                      />
                    </div>

                    <span className="mt-3 text-sm font-semibold text-gray-900 transition-colors group-hover:text-blue-600 dark:text-gray-100 dark:group-hover:text-blue-400">
                      {person.name}
                    </span>
                  </button>

                  {/* Expanded Hover / Focus Larger View with Description */}
                  <AnimatePresence>
                    {isOpen && (
                      <motion.div
                        id={`contributor-card-${person.id}`}
                        role="dialog"
                        aria-label={`${person.name} contributor details`}
                        initial={isReducedMotion ? false : { opacity: 0, y: openBelow ? -8 : 10, scale: 0.94 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={isReducedMotion ? undefined : { opacity: 0, y: openBelow ? -6 : 6, scale: 0.96 }}
                        transition={{ duration: isReducedMotion ? 0 : 0.18, ease: [0.22, 1, 0.36, 1] }}
                        className={`absolute w-72 sm:w-80 ${
                          openBelow ? 'top-full mt-1' : 'bottom-full mb-1'
                        } ${getPopoverAlignClass(index)}`}
                      >
                        {openBelow && <div className="h-3 w-full" aria-hidden="true" />}

                        <div className="relative rounded-2xl border border-gray-200 bg-white p-5 text-left shadow-xl dark:border-gray-700 dark:bg-gray-800 dark:shadow-[0_20px_48px_rgba(0,0,0,0.45)]">
                          <button
                            type="button"
                            aria-label={`Close ${person.name} details`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setActiveContributorId(null);
                            }}
                            className="absolute right-3 top-3 inline-flex h-6 w-6 items-center justify-center rounded-full text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700 sm:hidden dark:hover:bg-gray-700 dark:hover:text-gray-200"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>

                          <div className="flex items-center gap-3.5">
                            <MemberAvatar
                              name={person.name}
                              avatar={person.avatar}
                              variant={person.avatarVariant}
                              initials={person.initials}
                              className="h-16 w-16 ring-2 ring-blue-100 dark:ring-blue-900"
                            />
                            <div className="min-w-0 flex-1 pr-4 sm:pr-0">
                              <div className="flex flex-wrap items-baseline gap-x-2">
                                <h3 className="text-base font-bold text-gray-900 dark:text-white">
                                  {person.name}
                                </h3>
                                <span className="text-xs font-medium text-gray-400 dark:text-gray-500">
                                  {person.handle}
                                </span>
                              </div>
                              <span className="mt-1 inline-flex items-center rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-700 dark:bg-blue-900/50 dark:text-blue-300">
                                {person.role}
                              </span>
                            </div>
                          </div>

                          <p className="mt-3.5 text-sm leading-relaxed text-gray-600 dark:text-gray-300">
                            {person.description}
                          </p>

                          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-3 dark:border-gray-700">
                            <div className="flex flex-wrap gap-1.5">
                              {person.tags.map((tag) => (
                                <span
                                  key={tag}
                                  className="inline-flex items-center gap-1 rounded-md bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-600 dark:bg-gray-700 dark:text-gray-300"
                                >
                                  <BookOpen className="h-3 w-3 text-blue-600 dark:text-blue-400" />
                                  {tag}
                                </span>
                              ))}
                            </div>
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                              <Sparkles className="h-3 w-3" />
                              {person.contribution}
                            </span>
                          </div>
                        </div>

                        {!openBelow && <div className="h-3 w-full" aria-hidden="true" />}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
};

export default Team;
