import { readdirSync, statSync, writeFileSync, existsSync } from 'fs';
import path from 'path';
import { toDisplaySubject } from '../src/utils/unifiedMathSubject.ts';
import { getPaperCodes } from '../src/utils/pastpaperCodes.ts';

const PASTPAPERS_ROOT = path.join(process.cwd(), 'public', 'pastpapers');
const OUTPUT_PATH = path.join(process.cwd(), 'public', 'pastpapers-index.json');

const SESSION_MAP = {
  jan: 'January',
  feb: 'February',
  mar: 'March',
  apr: 'April',
  may: 'May',
  jun: 'June',
  jul: 'July',
  aug: 'August',
  sep: 'September',
  oct: 'October',
  nov: 'November',
  dec: 'December',
  fm: 'Feb/Mar',
  mj: 'May/Jun',
  on: 'Oct/Nov',
  specimen: 'Specimen',
  sample: 'Sample',
};

const LEVEL_LABELS = {
  igcse: 'IGCSE',
  'a-level': 'A Level',
};

const BOARD_LABELS = {
  cambridge: 'Cambridge (CAIE / CIE)',
  edexcel: 'Pearson Edexcel',
};

const BOARD_KEYWORDS = {
  cambridge: ['Cambridge', 'CAIE', 'CIE', 'Cambridge International'],
  edexcel: ['Edexcel', 'Pearson Edexcel', 'IAL'],
};

function parsePdfFilename(filename) {
  const base = filename.replace(/\.pdf$/i, '').trim();

  // Extract trailing type token: Q, QP, MS, IN, GT, ER, SF, etc.
  const typeMatch = base.match(/^(.*?)\s+(QP|MS|Q|IN|GT|ER|SF)$/i);
  if (!typeMatch) return null;

  const shortName = typeMatch[1].trim();
  const docTypeRaw = typeMatch[2].toUpperCase();
  const docType = docTypeRaw === 'Q' || docTypeRaw === 'QP' ? 'QP' : docTypeRaw;

  const yearMatch = shortName.match(/\b(19|20)\d{2}\b/);
  if (!yearMatch) return null;
  const year = yearMatch[0];

  const sessionToken = shortName.split(/\s+/)[0]?.toLowerCase() ?? '';
  const session = SESSION_MAP[sessionToken] || shortName.split(/\s+/)[0] || '';

  return { shortName, year, session, docType };
}

function buildSeoForPaper({ level, board, subject, displaySubject, unit, year, paperKey, hasQP, hasMS }) {
  const levelLabel = LEVEL_LABELS[level] || level.toUpperCase();
  const boardLabel = BOARD_LABELS[board] || board;
  const boardKw = BOARD_KEYWORDS[board] || [board];
  const unitLabel = unit && unit.toLowerCase() !== subject.toLowerCase() ? ` ${unit}` : '';
  const parts = [hasQP ? 'Question Paper' : null, hasMS ? 'Mark Scheme' : null].filter(Boolean).join(' & ');

  const { syllabusCode, paperCodes } = getPaperCodes({
    level,
    board,
    subject,
    unit,
    year,
    paperKey,
    hasQP,
    hasMS,
  });

  const codePrefix = syllabusCode ? ` (${syllabusCode})` : '';
  const codesText = paperCodes.length > 0 ? ` Paper codes: ${paperCodes.join(', ')}.` : '';

  const title = `${subject}${unitLabel} ${paperKey}${codePrefix} ${parts ? `${parts} ` : ''}| ${levelLabel} ${board === 'cambridge' ? 'CAIE' : 'Edexcel'} | Learnmates`;
  const description = `Solve and annotate ${boardLabel} ${levelLabel} ${subject}${unitLabel} ${paperKey}${parts ? ` (${parts})` : ''} online for free.${codesText} Includes PDF viewer, drawing tools, and Nibras AI help.`;
  const keywords = [
    'Learnmates',
    levelLabel,
    ...boardKw,
    subject,
    displaySubject !== subject ? displaySubject : null,
    syllabusCode,
    unitLabel.trim() || null,
    paperKey,
    year,
    ...paperCodes,
    'past paper',
    'pastpapers',
    hasQP ? 'question paper' : null,
    hasMS ? 'mark scheme' : null,
    'PDF',
    'free',
  ]
    .filter(Boolean)
    .join(', ');

  return { syllabusCode, paperCodes, title, description, keywords };
}

function walkPastpapers() {
  if (!existsSync(PASTPAPERS_ROOT)) {
    throw new Error(`Directory not found: ${PASTPAPERS_ROOT}`);
  }

  const paperMap = new Map();
  let totalFiles = 0;
  let skippedFiles = 0;
  const sampleSkipped = [];

  const listDirs = (dir) =>
    readdirSync(dir).filter((name) => {
      try {
        return statSync(path.join(dir, name)).isDirectory();
      } catch {
        return false;
      }
    });

  for (const level of listDirs(PASTPAPERS_ROOT)) {
    const levelDir = path.join(PASTPAPERS_ROOT, level);
    for (const board of listDirs(levelDir)) {
      const boardDir = path.join(levelDir, board);
      for (const subject of listDirs(boardDir)) {
        const subjectDir = path.join(boardDir, subject);
        for (const unit of listDirs(subjectDir)) {
          const unitDir = path.join(subjectDir, unit);
          const files = readdirSync(unitDir).filter((f) => /\.pdf$/i.test(f));

          for (const file of files) {
            totalFiles += 1;
            const parsed = parsePdfFilename(file);
            if (!parsed) {
              skippedFiles += 1;
              if (sampleSkipped.length < 10) {
                sampleSkipped.push(path.join(level, board, subject, unit, file));
              }
              continue;
            }

            const displaySubject = toDisplaySubject(level, board, subject);
            const url = `/pastpapers/${[level, board, displaySubject, parsed.year, parsed.shortName, unit]
              .map((seg) => encodeURIComponent(seg))
              .join('/')}`;

            const existing = paperMap.get(url) || {
              url,
              level,
              board,
              subject,
              displaySubject,
              unit,
              year: parsed.year,
              session: parsed.session,
              paperKey: parsed.shortName,
              hasQP: false,
              hasMS: false,
            };

            if (parsed.docType === 'QP') existing.hasQP = true;
            if (parsed.docType === 'MS') existing.hasMS = true;

            paperMap.set(url, existing);
          }
        }
      }
    }
  }

  const papers = Array.from(paperMap.values())
    .sort((a, b) => a.url.localeCompare(b.url))
    .map((entry) => ({
      ...entry,
      ...buildSeoForPaper(entry),
    }));

  const payload = {
    generatedAt: new Date().toISOString(),
    count: papers.length,
    totalPdfFilesScanned: totalFiles,
    skippedFiles,
    papers,
  };

  writeFileSync(OUTPUT_PATH, JSON.stringify(payload, null, 2));

  console.log(`Generated ${OUTPUT_PATH}`);
  console.log(`Scanned PDFs: ${totalFiles}`);
  console.log(`Unique papers indexed: ${papers.length}`);
  console.log(`Skipped non-standard PDFs: ${skippedFiles}`);
  if (sampleSkipped.length > 0) {
    console.log('Sample skipped files:', sampleSkipped);
  }
}

walkPastpapers();
