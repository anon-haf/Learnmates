export const CAMBRIDGE_SYLLABUS_CODES: Record<string, Record<string, string>> = {
  igcse: {
    'Additional Mathematics': '0606',
    Biology: '0610',
    Chemistry: '0620',
    'Computer Science': '0478',
    Mathematics: '0580',
    Physics: '0625',
  },
  'a-level': {
    Biology: '9700',
    Chemistry: '9701',
    'Computer Science': '9618',
    'Further Mathematics': '9231',
    Mathematics: '9709',
    Physics: '9702',
  },
};

export const EDEXCEL_IAL_UNIT_CODES: Record<string, Record<string, string>> = {
  Biology: {
    U1: 'WBI11',
    U2: 'WBI12',
    U4: 'WBI14',
    U5: 'WBI15',
  },
  Chemistry: {
    U1: 'WCH11',
    U2: 'WCH12',
    U4: 'WCH14',
    U5: 'WCH15',
  },
  Physics: {
    U1: 'WPH11',
    U2: 'WPH12',
    U4: 'WPH14',
    U5: 'WPH15',
  },
  'Pure Mathematics': {
    'Pure 1': 'WMA11',
    'Pure 2': 'WMA12',
    'Pure 3': 'WMA13',
    'Pure 4': 'WMA14',
    C12: 'WMA01',
    C34: 'WMA02',
  },
  'Further Mathematics': {
    'Further Pure 1': 'WFM01',
    'Further Pure 2': 'WFM02',
    'Further Pure 3': 'WFM03',
  },
  Mechanics: {
    'Mechanics 1': 'WME01',
    'Mechanics 2': 'WME02',
    'Mechanics 3': 'WME03',
  },
  Statistics: {
    'Statistics 1': 'WST01',
    'Statistics 2': 'WST02',
    'Statistics 3': 'WST03',
  },
  Decision: {
    'Decision 1': 'WDM11',
  },
};

const CAMBRIDGE_SESSION_CODES: Record<string, { file: string; slash: string }> = {
  feb: { file: 'm', slash: 'F/M' },
  mar: { file: 'm', slash: 'F/M' },
  fm: { file: 'm', slash: 'F/M' },
  may: { file: 's', slash: 'M/J' },
  jun: { file: 's', slash: 'M/J' },
  mj: { file: 's', slash: 'M/J' },
  oct: { file: 'w', slash: 'O/N' },
  nov: { file: 'w', slash: 'O/N' },
  on: { file: 'w', slash: 'O/N' },
  specimen: { file: 'y', slash: 'SP' },
  sample: { file: 'y', slash: 'SP' },
};

export interface PaperCodeInfo {
  syllabusCode: string | null;
  paperCodes: string[];
  primaryCode: string | null;
}

export function getPaperCodes({
  level,
  board,
  subject,
  unit,
  year,
  paperKey,
  hasQP,
  hasMS,
}: {
  level: string;
  board: string;
  subject: string;
  unit: string;
  year: string;
  paperKey: string;
  hasQP: boolean;
  hasMS: boolean;
}): PaperCodeInfo {
  const normLevel = level.trim().toLowerCase();
  const normBoard = board.trim().toLowerCase();
  const yy = year.slice(-2);

  if (normBoard === 'cambridge') {
    const syllabusCode = CAMBRIDGE_SYLLABUS_CODES[normLevel]?.[subject] ?? null;
    if (!syllabusCode) {
      return { syllabusCode: null, paperCodes: [], primaryCode: null };
    }

    const sessionToken = paperKey.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
    const sessionCode = CAMBRIDGE_SESSION_CODES[sessionToken];
    const paperMatch = paperKey.match(/\bP(\d{1,2})\b/i);
    const paperNum = paperMatch ? paperMatch[1] : null;

    const codes: string[] = [];
    if (sessionCode && paperNum) {
      if (hasQP) codes.push(`${syllabusCode}_${sessionCode.file}${yy}_qp_${paperNum}`);
      if (hasMS) codes.push(`${syllabusCode}_${sessionCode.file}${yy}_ms_${paperNum}`);
      codes.push(`${syllabusCode}/${paperNum}/${sessionCode.slash}/${yy}`);
    } else if (sessionCode) {
      if (hasQP) codes.push(`${syllabusCode}_${sessionCode.file}${yy}_qp`);
      if (hasMS) codes.push(`${syllabusCode}_${sessionCode.file}${yy}_ms`);
    }

    return {
      syllabusCode,
      paperCodes: codes,
      primaryCode: codes[0] ?? syllabusCode,
    };
  }

  if (normBoard === 'edexcel' && normLevel === 'a-level') {
    const unitCode = EDEXCEL_IAL_UNIT_CODES[subject]?.[unit] ?? null;
    if (!unitCode) {
      return { syllabusCode: null, paperCodes: [], primaryCode: null };
    }

    const sessionToken = paperKey.trim().split(/\s+/)[0] ?? '';
    const paperCodeSlash = `${unitCode}/01`;
    const paperCodeCompact = `${unitCode}_01`;
    const codes = [
      paperCodeSlash,
      paperCodeCompact,
      sessionToken ? `${unitCode}/01 ${sessionToken} ${year}` : null,
      sessionToken ? `${unitCode} ${sessionToken} ${year}` : null,
    ].filter(Boolean) as string[];

    return {
      syllabusCode: unitCode,
      paperCodes: codes,
      primaryCode: paperCodeSlash,
    };
  }

  return { syllabusCode: null, paperCodes: [], primaryCode: null };
}
