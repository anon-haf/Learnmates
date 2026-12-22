export const MATE_LEVELS = [
  { name: "Beginner", threshold: 0 },
  { name: "Explorer", threshold: 300 },
  { name: "Learner", threshold: 700 },
  { name: "Scholar", threshold: 1300 },
  { name: "Practitioner", threshold: 2000 },
  { name: "Expert", threshold: 3000 },
  { name: "Master", threshold: 5000 },
  { name: "Learnmator", threshold: 20000 },
] as const;

export function getMateLevel(xp: number) {
  let currentLevel = MATE_LEVELS[0];
  for (const level of MATE_LEVELS) {
    if (xp < level.threshold) break;
    currentLevel = level;
  }
  return currentLevel;
}
