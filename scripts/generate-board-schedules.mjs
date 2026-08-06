import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const GRID_SIZE = 4;
const SLOT_MINUTES = 2;
const SLOTS_PER_WEEK = 7 * 24 * 60 / SLOT_MINUTES;
const MIN_BOARD_WORDS = 128;
const MIN_SEVEN_LETTER_WORDS = 1;
const WEEKS_AHEAD = 2;
const ARCHIVE_WEEKS_TO_KEEP = 8;
const SCHEDULE_VERSION = 1;
const EMERGENCY_ID = 'emergency-v1';
const LETTER_BAG = 'EEEEEEEEEEEEAAAAAAAAAIIIIIIIIOOOOOOOONNNNNNRRRRRRTTTTTTLLLLSSSSUUUUDDDDGGGBBCCMMPPFFHHVVWWYYKJXQZ';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const boardsDirectory = path.join(root, 'boards');

const dictionary = new Set();
const prefixes = new Set();
const dictionaryText = await readFile(path.join(root, 'dictionary.csv'), 'utf8');
for (const rawWord of dictionaryText.split(/\r?\n/)) {
  const word = rawWord.trim().toLowerCase();
  if (!/^[a-z]{3,16}$/.test(word)) continue;
  dictionary.add(word);
  for (let index = 1; index < word.length; index += 1) prefixes.add(word.slice(0, index));
}

const neighborMap = Array.from({ length: GRID_SIZE ** 2 }, (_, index) => {
  const row = Math.floor(index / GRID_SIZE);
  const column = index % GRID_SIZE;
  const result = [];
  for (let rowOffset = -1; rowOffset <= 1; rowOffset += 1) {
    for (let columnOffset = -1; columnOffset <= 1; columnOffset += 1) {
      if (rowOffset === 0 && columnOffset === 0) continue;
      const nextRow = row + rowOffset;
      const nextColumn = column + columnOffset;
      if (nextRow >= 0 && nextRow < GRID_SIZE && nextColumn >= 0 && nextColumn < GRID_SIZE) {
        result.push(nextRow * GRID_SIZE + nextColumn);
      }
    }
  }
  return result;
});

function analyzeBoard(candidate) {
  const answers = new Set();
  const search = (index, word, used) => {
    if (!prefixes.has(word) && !dictionary.has(word)) return;
    if (word.length >= 3 && dictionary.has(word)) answers.add(word);
    for (const next of neighborMap[index]) {
      if (used & (1 << next)) continue;
      const nextWord = word + candidate[next];
      if (!prefixes.has(nextWord) && !dictionary.has(nextWord)) continue;
      search(next, nextWord, used | (1 << next));
    }
  };
  candidate.forEach((letter, index) => search(index, letter, 1 << index));
  return {
    wordCount: answers.size,
    sevenLetterWordCount: [...answers].filter((word) => word.length >= 7).length
  };
}

function seededRandom(seedText) {
  const digest = createHash('sha256').update(seedText).digest();
  let state = digest.readUInt32LE(0) || 0x9e3779b9;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>>= 0) / 0x100000000;
  };
}

function generateBoard(seedText, usedBoards) {
  const random = seededRandom(`${seedText}:0`);
  while (true) {
    const board = Array.from(
      { length: GRID_SIZE ** 2 },
      () => LETTER_BAG[Math.floor(random() * LETTER_BAG.length)]
    ).join('');
    const analysis = analyzeBoard([...board.toLowerCase()]);
    if (usedBoards.has(board)
      || analysis.wordCount < MIN_BOARD_WORDS
      || analysis.sevenLetterWordCount < MIN_SEVEN_LETTER_WORDS) continue;
    usedBoards.add(board);
    return board;
  }
}

function mondayUtc(value) {
  const date = new Date(value);
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - daysSinceMonday));
}

function isoWeekId(weekStart) {
  const thursday = new Date(weekStart);
  thursday.setUTCDate(thursday.getUTCDate() + 3);
  const year = thursday.getUTCFullYear();
  const firstThursday = new Date(Date.UTC(year, 0, 4));
  const firstWeekStart = mondayUtc(firstThursday);
  const week = Math.floor((weekStart - firstWeekStart) / (7 * 86400000)) + 1;
  return `${year}-W${String(week).padStart(2, '0')}`;
}

async function generateSchedule(id, startsAt, fileName) {
  const filePath = path.join(boardsDirectory, fileName);
  try {
    const existing = JSON.parse(await readFile(filePath, 'utf8'));
    if (existing.version === SCHEDULE_VERSION
      && existing.timeZone === 'UTC'
      && existing.slotMinutes === SLOT_MINUTES
      && existing.minimumBoardWords >= MIN_BOARD_WORDS
      && existing.minimumSevenLetterWords >= MIN_SEVEN_LETTER_WORDS
      && existing.boards?.length === SLOTS_PER_WEEK) return;
  } catch (_) { /* Missing or invalid schedules are regenerated atomically below. */ }

  process.stdout.write(`Generating ${id}... `);
  const startedAt = Date.now();
  const usedBoards = new Set();
  const boards = Array.from(
    { length: SLOTS_PER_WEEK },
    (_, slot) => generateBoard(`${id}:${slot}`, usedBoards)
  );
  const schedule = {
    version: SCHEDULE_VERSION,
    id,
    startsAt: startsAt ? startsAt.toISOString() : null,
    timeZone: 'UTC',
    slotMinutes: SLOT_MINUTES,
    minimumBoardWords: MIN_BOARD_WORDS,
    minimumSevenLetterWords: MIN_SEVEN_LETTER_WORDS,
    boards
  };
  const temporaryPath = `${filePath}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(schedule)}\n`);
  await rename(temporaryPath, filePath);
  console.log(`${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
}

await mkdir(boardsDirectory, { recursive: true });
await generateSchedule(EMERGENCY_ID, null, `${EMERGENCY_ID}.json`);

const currentWeekStart = mondayUtc(new Date());
for (let offset = 0; offset < WEEKS_AHEAD; offset += 1) {
  const startsAt = new Date(currentWeekStart.getTime() + offset * 7 * 86400000);
  const id = isoWeekId(startsAt);
  await generateSchedule(id, startsAt, `${id}.json`);
}

const schedulePattern = /^\d{4}-W\d{2}\.json$/;
let weeklyFiles = (await readdir(boardsDirectory)).filter((file) => schedulePattern.test(file)).sort();
const currentId = isoWeekId(currentWeekStart);
const currentIndex = weeklyFiles.indexOf(`${currentId}.json`);
const firstFileToKeep = Math.max(0, currentIndex - ARCHIVE_WEEKS_TO_KEEP);
const filesToKeep = new Set(weeklyFiles.slice(firstFileToKeep));
for (const file of weeklyFiles) {
  if (!filesToKeep.has(file)) await rm(path.join(boardsDirectory, file));
}
weeklyFiles = (await readdir(boardsDirectory)).filter((file) => schedulePattern.test(file)).sort();

const weeks = [];
for (const file of weeklyFiles) {
  const schedule = JSON.parse(await readFile(path.join(boardsDirectory, file), 'utf8'));
  weeks.push({ id: schedule.id, startsAt: schedule.startsAt, file: `boards/${file}` });
}
const manifest = {
  version: SCHEDULE_VERSION,
  timeZone: 'UTC',
  slotMinutes: SLOT_MINUTES,
  generatedAt: new Date().toISOString(),
  weeks,
  emergency: { id: EMERGENCY_ID, file: `boards/${EMERGENCY_ID}.json` }
};
await writeFile(path.join(boardsDirectory, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Wrote manifest with ${weeks.length} scheduled week(s).`);
