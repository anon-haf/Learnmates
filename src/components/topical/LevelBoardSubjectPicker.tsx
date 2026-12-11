import React from 'react';
import Dropdown from './Dropdown';
import { getSubjectQualificationCode } from '../../data/examTimings';
import { formatLevelLabel } from '../../utils/topicalHelpers';
import { toDisplaySubject } from '../../utils/unifiedMathSubject';

interface LevelBoardSubjectPickerProps {
  levels: string[];
  selectedLevel: string;
  onLevelChange: (level: string) => void;

  boardsForLevel: (level: string) => string[];
  selectedBoard: string;
  onBoardChange: (board: string) => void;

  subjectsForLevelBoard: (level: string, board: string) => string[];
  selectedSubject: string;
  onSubjectChange: (subject: string) => void;
}

const LevelBoardSubjectPicker: React.FC<LevelBoardSubjectPickerProps> = ({
  levels,
  selectedLevel,
  onLevelChange,
  boardsForLevel,
  selectedBoard,
  onBoardChange,
  subjectsForLevelBoard,
  selectedSubject,
  onSubjectChange,
}) => {
  const hasLevel = !!selectedLevel;
  const hasBoard = !!selectedBoard;
  const subjectLabel = (subject: string) => {
    // Grouped subjects (Edexcel IAL Mathematics) show only the unified label,
    // without the branch-specific qualification code.
    const display = toDisplaySubject(selectedLevel, selectedBoard, subject);
    if (display !== subject) return display;
    const code = getSubjectQualificationCode(selectedLevel, selectedBoard, subject);
    return code ? `${subject} · ${code}` : subject;
  };
  const selectedSubjectDisplay = selectedSubject
    ? toDisplaySubject(selectedLevel, selectedBoard, selectedSubject)
    : '';

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
      <div>
        <Dropdown
          label="Level"
          fullWidth
          buttonLabel={selectedLevel ? formatLevelLabel(selectedLevel) : 'Select Level'}
          options={levels.map(level => ({ value: level, label: formatLevelLabel(level) }))}
          selectedValue={selectedLevel}
          onSelect={onLevelChange}
        />
      </div>

      <div>
        <Dropdown
          label="Board"
          fullWidth
          buttonLabel={selectedBoard ? selectedBoard.charAt(0).toUpperCase() + selectedBoard.slice(1) : 'Select Board'}
          options={boardsForLevel(selectedLevel).map(b => ({ value: b, label: b.charAt(0).toUpperCase() + b.slice(1) }))}
          selectedValue={selectedBoard}
          onSelect={onBoardChange}
          disabled={!hasLevel}
        />
      </div>

      <div>
        <Dropdown
          label="Subject"
          fullWidth
          buttonLabel={selectedSubject ? subjectLabel(selectedSubject) : 'Select Subject'}
          options={subjectsForLevelBoard(selectedLevel, selectedBoard).map(s => ({ value: s, label: subjectLabel(s) }))}
          selectedValue={selectedSubjectDisplay}
          onSelect={onSubjectChange}
          disabled={!hasLevel || !hasBoard}
        />
      </div>
    </div>
  );
};

export default LevelBoardSubjectPicker;
