(() => {
  'use strict';

  const GAME_SECONDS = 80;
  const GRID_SIZE = 4;
  const MIN_BOARD_WORDS = 128;
  const MIN_SEVEN_LETTER_WORDS = 1;
  const DIAGONAL_SWIPE_TOLERANCE = 16;
  const SWIPE_CENTER_REGION = .666;
  const DEFAULT_SLOT_MINUTES = 2;
  const BOARD_HASH_KEY = 'board';
  const SCORE_HASH_KEY = 'score';
  const BOARD_MANIFEST_URL = 'boards/manifest.json';
  const EMERGENCY_BOARD_URL = 'boards/emergency-v1.json';
  const VERSION_URL = 'version.json';
  const PLAYED_SLOT_KEY = 'word-hunt-played-slot-v1';
  const BOARD_RESULTS_KEY = 'word-hunt-board-results-v1';
  const SOUND_PREFERENCE_KEY = 'word-hunt-sound-v1';
  const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
  const $ = (selector) => document.querySelector(selector);
  const boardEl = $('#board');
  const trail = $('#trailLine');
  const timerEl = $('#timer');
  const timerFill = $('#timerFill');
  const scoreEl = $('#score');
  const currentWordEl = $('#currentWord');
  const wordMessageEl = $('#wordMessage');
  const foundWordsEl = $('#foundWords');
  const wordCountEl = $('#wordCount');
  const possibleWordCountEl = $('#possibleWordCount');
  const shareButton = $('#shareButton');
  const playButton = $('#playButton');
  const endSheet = $('#endSheet');
  const endTitle = $('#endTitle');
  const endWordList = $('#endWordList');
  const resultListLabel = $('#resultListLabel');
  const resultWordsButton = $('#resultWordsButton');
  const replayButton = $('#replayButton');
  const resultNewGameButton = $('#resultNewGameButton');
  const soundButton = $('#soundButton');
  const versionEl = $('#version');
  const archiveBoardStatusEl = $('#archiveBoardStatus');

  let dictionary = new Set();
  let prefixes = new Set();
  let letters = [];
  let selected = [];
  let found = new Set();
  let possibleWords = new Set();
  let score = 0;
  let totalPossibleWords = 0;
  let showingAllWords = false;
  let running = false;
  let timeLeft = GAME_SECONDS;
  let timerFrame = 0;
  let timerStartedAt = 0;
  let dictionaryReady = false;
  let dictionaryError = false;
  let sharedLinkInvalid = false;
  let sharedBoard = null;
  let sharedChallengeScore = null;
  let activeChallengeScore = null;
  let boardLinkReady = false;
  let currentBoardLink = '';
  let replaying = false;
  let soundOn = readSoundPreference();
  let audioContext;
  let boardManifest = null;
  let scheduledBoard = null;
  let scheduleRequest = null;
  let scheduleError = false;
  let clockOffset = 0;
  let slotMilliseconds = DEFAULT_SLOT_MINUTES * 60 * 1000;
  let startingGame = false;
  let playedSlotInMemory = null;
  let boardResultsInMemory = {};
  let resultsScrollY = 0;
  const scheduleCache = new Map();

  async function loadVersion() {
    try {
      const response = await fetch(VERSION_URL, { cache: 'no-store' });
      if (!response.ok) throw new Error('Version could not be loaded.');
      const version = await response.json();
      if (!SEMVER_PATTERN.test(version?.version)) throw new Error('Invalid version.');
      versionEl.textContent = `Version ${version.version}`;
    } catch (_) {
      versionEl.textContent = 'Version unavailable';
    }
  }

  function encodeBase64Url(bytes) {
    const binary = String.fromCharCode(...bytes);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function decodeBase64Url(value) {
    const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - base64.length % 4) % 4);
    return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
  }

  function randomSeed() {
    try {
      const values = new Uint32Array(1);
      window.crypto?.getRandomValues(values);
      if (values[0]) return values[0];
    } catch (_) { /* A random fallback keeps sharing available over plain HTTP. */ }
    return (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
  }

  function boardTransform(seed) {
    let state = seed || 0x9e3779b9;
    const random = () => {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return state >>>= 0;
    };
    const order = Array.from({ length: GRID_SIZE ** 2 }, (_, index) => index);
    for (let index = order.length - 1; index > 0; index -= 1) {
      const swapIndex = random() % (index + 1);
      [order[index], order[swapIndex]] = [order[swapIndex], order[index]];
    }
    const masks = order.map(() => random() & 0xff);
    return { order, masks };
  }

  function boardChecksum(values, seed) {
    let checksum = (2166136261 ^ seed) >>> 0;
    values.forEach((value, index) => {
      checksum = Math.imul(checksum ^ (value + index * 31), 16777619) >>> 0;
    });
    return checksum;
  }

  function encodeBoard(board) {
    const seed = randomSeed();
    const values = board.map((letter) => letter.charCodeAt(0) - 65);
    const { order, masks } = boardTransform(seed);
    const bytes = new Uint8Array(1 + 4 + values.length + 4);
    const view = new DataView(bytes.buffer);
    bytes[0] = 1;
    view.setUint32(1, seed);
    order.forEach((sourceIndex, encodedIndex) => {
      bytes[5 + encodedIndex] = (values[sourceIndex] + masks[encodedIndex]) & 0xff;
    });
    view.setUint32(5 + values.length, boardChecksum(values, seed));
    return encodeBase64Url(bytes);
  }

  function decodeBoardValue(value) {
    const bytes = decodeBase64Url(value);
    const boardLength = GRID_SIZE ** 2;
    if (bytes.length !== 1 + 4 + boardLength + 4 || bytes[0] !== 1) throw new Error('Invalid board link.');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const seed = view.getUint32(1);
    const { order, masks } = boardTransform(seed);
    const values = new Array(boardLength);
    order.forEach((targetIndex, encodedIndex) => {
      const value = (bytes[5 + encodedIndex] - masks[encodedIndex] + 256) & 0xff;
      if (value > 25) throw new Error('Invalid board data.');
      values[targetIndex] = value;
    });
    if (view.getUint32(5 + boardLength) !== boardChecksum(values, seed)) throw new Error('Invalid board data.');
    return values.map((letterValue) => String.fromCharCode(65 + letterValue));
  }

  function normalizeSharedScore(value) {
    if (value === null || value === undefined || value === '') return null;
    const numericScore = Number(value);
    if (!Number.isSafeInteger(numericScore) || numericScore < 0) return null;
    return numericScore;
  }

  function sharedHashParams() {
    if (!window.location.hash || window.location.hash === '#') return null;
    const params = new URLSearchParams(window.location.hash.slice(1));
    return params.has(BOARD_HASH_KEY) ? params : null;
  }

  function decodeSharedBoard() {
    const params = sharedHashParams();
    if (!params) return null;
    const boardValue = params.get(BOARD_HASH_KEY);
    if (!boardValue) throw new Error('Invalid board link.');
    return {
      board: decodeBoardValue(boardValue),
      challengeScore: normalizeSharedScore(params.get(SCORE_HASH_KEY))
    };
  }

  function makeBoardLink(board, boardScore = null) {
    const url = new URL(window.location.href);
    const params = new URLSearchParams();
    params.set(BOARD_HASH_KEY, encodeBoard(board));
    const normalizedScore = normalizeSharedScore(boardScore);
    if (normalizedScore !== null) params.set(SCORE_HASH_KEY, String(normalizedScore));
    url.hash = params.toString();
    return url.href;
  }

  function clearSharedBoardHash() {
    if (!sharedHashParams()) return;
    const url = new URL(window.location.href);
    url.hash = '';
    window.history.replaceState(null, '', url);
  }

  async function copyShareText(text) {
    if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
    const input = document.createElement('textarea');
    input.value = text;
    input.style.position = 'fixed';
    input.style.opacity = '0';
    document.body.append(input);
    input.select();
    let copied = false;
    try {
      copied = document.execCommand('copy');
    } finally {
      input.remove();
    }
    if (!copied) throw new Error('Copy failed.');
  }

  function scoreLabel(value) {
    return value.toLocaleString();
  }

  function challengeOutcome(playerScore = score, targetScore = activeChallengeScore) {
    const normalizedTarget = normalizeSharedScore(targetScore);
    if (normalizedTarget === null) return null;
    const difference = playerScore - normalizedTarget;
    return {
      targetScore: normalizedTarget,
      difference,
      result: difference > 0 ? 'won' : difference < 0 ? 'lost' : 'tied'
    };
  }

  function resultTitle(defaultTitle) {
    const outcome = challengeOutcome();
    if (!outcome) return defaultTitle;
    if (outcome.result === 'won') return 'YOU WON!';
    if (outcome.result === 'lost') return 'YOU LOSE';
    return 'TIE GAME';
  }

  function endSummaryText() {
    const outcome = challengeOutcome();
    if (outcome) {
      return outcome.result === 'won'
        ? `You beat ${scoreLabel(outcome.targetScore)} points.`
        : `You needed to beat ${scoreLabel(outcome.targetScore)} points.`;
    }
    return `You found ${found.size.toLocaleString()} of ${totalPossibleWords.toLocaleString()} possible word${totalPossibleWords === 1 ? '' : 's'}.`;
  }

  function shareMessage() {
    const wordCount = found.size.toLocaleString();
    const wordLabel = `word${found.size === 1 ? '' : 's'}`;
    const outcome = challengeOutcome();
    if (outcome?.result === 'won') {
      return `I beat a ${scoreLabel(outcome.targetScore)}-point Word Hunt challenge with ${scoreLabel(score)} points and ${wordCount} ${wordLabel}. Can you beat my score on the same board?`;
    }
    if (outcome?.result === 'lost') {
      return `I scored ${scoreLabel(score)} points and found ${wordCount} ${wordLabel}, but lost to a ${scoreLabel(outcome.targetScore)}-point Word Hunt challenge. Can you do better on the same board?`;
    }
    if (outcome?.result === 'tied') {
      return `I tied a ${scoreLabel(outcome.targetScore)}-point Word Hunt challenge and found ${wordCount} ${wordLabel}. Can you break the tie on the same board?`;
    }
    return `I scored ${scoreLabel(score)} points and found ${wordCount} ${wordLabel} in Word Hunt. Can you beat me on the same board?`;
  }

  async function shareBoard() {
    if (!boardLinkReady || !letters.length) return;
    if (replaying) {
      shareButton.textContent = "Hey, not fair!";
      window.setTimeout(() => {
        shareButton.textContent = 'Share';
        shareButton.disabled = !boardLinkReady;
      }, 1800);
      return;
    }
    currentBoardLink = makeBoardLink(letters, score);
    const message = shareMessage();
    shareButton.disabled = true;
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ title: 'Word Hunt', text: message, url: currentBoardLink });
        shareButton.textContent = 'Shared!';
      } else {
        await copyShareText(`${message}\n${currentBoardLink}`);
        shareButton.textContent = 'Share text copied!';
      }
    } catch (error) {
      shareButton.textContent = error?.name === 'AbortError' ? 'Share' : 'Could not share';
    }
    window.setTimeout(() => {
      shareButton.textContent = 'Share';
      shareButton.disabled = !boardLinkReady;
    }, 1800);
  }

  function setEndSheetVisible(visible) {
    if (visible) {
      if (endSheet.hidden) resultsScrollY = window.scrollY;
      document.documentElement.classList.add('results-open');
      document.body.classList.add('results-open');
      document.body.style.top = `-${resultsScrollY}px`;
      endSheet.hidden = false;
      return;
    }

    endSheet.hidden = true;
    document.documentElement.classList.remove('results-open');
    document.body.classList.remove('results-open');
    document.body.style.top = '';
    window.scrollTo(0, resultsScrollY);
  }

  function makeDictionary(text) {
    const words = text.split(/\r?\n/);
    for (const rawWord of words) {
      const word = rawWord.trim().toLowerCase();
      if (!/^[a-z]{3,16}$/.test(word)) continue;
      dictionary.add(word);
      for (let i = 1; i < word.length; i += 1) prefixes.add(word.slice(0, i));
    }
  }

  function neighbors(index) {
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
  }

  function solveBoard(candidate) {
    const answers = new Set();
    const search = (index, word, used) => {
      if (!prefixes.has(word) && !dictionary.has(word)) return;
      if (word.length >= 3 && dictionary.has(word)) answers.add(word);
      for (const next of neighbors(index)) {
        if (used.has(next)) continue;
        const nextWord = word + candidate[next].toLowerCase();
        if (!prefixes.has(nextWord) && !dictionary.has(nextWord)) continue;
        used.add(next);
        search(next, nextWord, used);
        used.delete(next);
      }
    };
    candidate.forEach((letter, index) => search(index, letter.toLowerCase(), new Set([index])));
    return answers;
  }

  function serverNow() {
    return Date.now() + clockOffset;
  }

  function weekStartUtc(timestamp) {
    const date = new Date(timestamp);
    const daysSinceMonday = (date.getUTCDay() + 6) % 7;
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - daysSinceMonday);
  }

  function currentSlotStart(timestamp = serverNow()) {
    return Math.floor(timestamp / slotMilliseconds) * slotMilliseconds;
  }

  function formatBoardCountdown(timestamp = serverNow()) {
    const seconds = Math.max(0, Math.ceil((currentSlotStart(timestamp) + slotMilliseconds - timestamp) / 1000));
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  }

  function readPlayedSlot() {
    try {
      return window.localStorage.getItem(PLAYED_SLOT_KEY) || playedSlotInMemory;
    } catch (_) {
      return playedSlotInMemory;
    }
  }

  function markSlotPlayed(slotStart) {
    playedSlotInMemory = String(slotStart);
    try {
      window.localStorage.setItem(PLAYED_SLOT_KEY, playedSlotInMemory);
    } catch (_) { /* The in-memory value still prevents a replay until reload. */ }
  }

  function readSoundPreference() {
    try {
      const preference = window.localStorage.getItem(SOUND_PREFERENCE_KEY);
      return preference !== 'off';
    } catch (_) {
      return true;
    }
  }

  function saveSoundPreference() {
    try {
      window.localStorage.setItem(SOUND_PREFERENCE_KEY, soundOn ? 'on' : 'off');
    } catch (_) { /* Sound preference is optional when storage is unavailable. */ }
  }

  function updateSoundButton() {
    soundButton.setAttribute('aria-pressed', String(soundOn));
    soundButton.querySelector('span').textContent = soundOn ? '♪' : '×';
  }

  function boardResultId(board) {
    return board.join('');
  }

  function readBoardResults() {
    try {
      const savedResults = JSON.parse(window.localStorage.getItem(BOARD_RESULTS_KEY));
      if (savedResults && typeof savedResults === 'object') {
        boardResultsInMemory = savedResults;
      }
    } catch (_) { /* Use results retained in memory when storage is unavailable. */ }
    return boardResultsInMemory;
  }

  function readBoardResult(board) {
    const result = readBoardResults()[boardResultId(board)];
    return result && Array.isArray(result.found) ? result : null;
  }

  function saveBoardResult(board) {
    const results = { ...readBoardResults() };
    results[boardResultId(board)] = {
      found: [...found],
      score,
      replayed: replaying,
      challengeScore: activeChallengeScore,
      playedAt: Date.now()
    };
    boardResultsInMemory = results;
    try {
      window.localStorage.setItem(BOARD_RESULTS_KEY, JSON.stringify(results));
    } catch (_) { /* In-memory results still work for the current page session. */ }
  }

  function validateSchedule(schedule) {
    return schedule?.version === 1
      && schedule.timeZone === 'UTC'
      && schedule.slotMinutes * 60 * 1000 === slotMilliseconds
      && schedule.minimumBoardWords >= MIN_BOARD_WORDS
      && schedule.minimumSevenLetterWords >= MIN_SEVEN_LETTER_WORDS
      && Array.isArray(schedule.boards)
      && schedule.boards.length === 7 * 24 * 60 / schedule.slotMinutes;
  }

  async function fetchSchedule(source) {
    if (!scheduleCache.has(source.file)) {
      const request = fetch(source.file).then(async (response) => {
        if (!response.ok) throw new Error('Board schedule could not be loaded.');
        const schedule = await response.json();
        if (!validateSchedule(schedule)) throw new Error('Invalid board schedule.');
        return schedule;
      });
      scheduleCache.set(source.file, request);
    }
    try {
      return await scheduleCache.get(source.file);
    } catch (error) {
      scheduleCache.delete(source.file);
      throw error;
    }
  }

  async function resolveScheduledBoard(timestamp) {
    const currentWeekStart = weekStartUtc(timestamp);
    const weeks = [...(boardManifest?.weeks || [])];
    const currentWeek = weeks.find((week) => Date.parse(week.startsAt) === currentWeekStart);
    const archivedWeeks = weeks
      .filter((week) => Date.parse(week.startsAt) < currentWeekStart)
      .sort((first, second) => Date.parse(second.startsAt) - Date.parse(first.startsAt));
    const emergency = boardManifest?.emergency || { id: 'emergency-v1', file: EMERGENCY_BOARD_URL };
    const sources = [currentWeek, ...archivedWeeks, emergency].filter(Boolean);
    const boardIndex = Math.floor((timestamp - currentWeekStart) / slotMilliseconds);

    for (const source of sources) {
      try {
        const schedule = await fetchSchedule(source);
        const board = schedule.boards[boardIndex];
        if (!/^[A-Z]{16}$/.test(board)) continue;
        return {
          letters: [...board],
          slotStart: currentSlotStart(timestamp),
          sourceId: source.id,
          fallback: source !== currentWeek
        };
      } catch (_) { /* Try the next archived schedule. */ }
    }
    throw new Error('No board schedules are available.');
  }

  function scheduledBoardIsCurrent(timestamp = serverNow()) {
    return scheduledBoard?.slotStart === currentSlotStart(timestamp);
  }

  function canStartScheduledBoard(timestamp = serverNow()) {
    return dictionaryReady
      && scheduledBoardIsCurrent(timestamp)
      && readPlayedSlot() !== String(scheduledBoard.slotStart)
      && !startingGame;
  }

  function updateBoardButton(button, available, countdown, availableLabel) {
    const label = button.querySelector('.button-label');
    const countdownEl = button.querySelector('.button-countdown');
    button.disabled = !available;
    button.classList.toggle('countdown-active', !available);
    label.textContent = available ? availableLabel : 'Next board in';
    countdownEl.textContent = available ? '' : countdown;
    countdownEl.hidden = available;
  }

  function updateScheduledControls() {
    const timestamp = serverNow();
    const countdown = formatBoardCountdown(timestamp);
    const current = scheduledBoardIsCurrent(timestamp);
    const consumed = current && readPlayedSlot() === String(scheduledBoard.slotStart);
    const available = canStartScheduledBoard(timestamp);
    archiveBoardStatusEl.hidden = !(!sharedBoard && current && scheduledBoard?.fallback);

    if (!running && !playButton.hidden && !sharedBoard) {
      currentWordEl.textContent = consumed ? 'GAME ALREADY PLAYED' : 'PRESS PLAY TO HUNT';
      currentWordEl.classList.add('idle');
    }
    if (!running && !playButton.hidden) {
      if (dictionaryError) {
        playButton.disabled = true;
        wordMessageEl.textContent = 'Dictionary unavailable';
      } else if (sharedBoard) {
        playButton.disabled = !dictionaryReady || startingGame;
        if (dictionaryReady) {
          const challengeText = sharedChallengeScore === null ? '' : ` Beat ${scoreLabel(sharedChallengeScore)} points.`;
          wordMessageEl.textContent = `Shared board — press play to hunt.${challengeText}`;
        }
      } else {
        playButton.disabled = !available;
        if (!boardManifest || scheduleRequest) {
          wordMessageEl.textContent = 'Loading the scheduled board';
        } else if (scheduleError || !current) {
          wordMessageEl.textContent = 'Board schedule unavailable — retrying';
        } else if (consumed) {
          wordMessageEl.textContent = `Next board available in ${countdown}`;
        } else if (sharedLinkInvalid) {
          wordMessageEl.textContent = `Invalid shared link · Board resets in ${countdown}`;
        } else {
          wordMessageEl.textContent = `Board resets in ${countdown}`;
        }
      }
    }

    if (!endSheet.hidden) {
      updateBoardButton(resultNewGameButton, available, countdown, 'New game');
    }
  }

  function syncScheduledBoard() {
    const timestamp = serverNow();
    if (scheduledBoardIsCurrent(timestamp)) return Promise.resolve(scheduledBoard);
    if (scheduleRequest) return scheduleRequest;
    scheduleError = false;
    scheduleRequest = resolveScheduledBoard(timestamp)
      .then((board) => {
        scheduledBoard = board;
        return board;
      })
      .catch((error) => {
        scheduleError = true;
        throw error;
      })
      .finally(() => {
        scheduleRequest = null;
        updateScheduledControls();
      });
    updateScheduledControls();
    return scheduleRequest;
  }

  async function initializeBoardSchedule() {
    const requestedAt = Date.now();
    try {
      const response = await fetch(`${BOARD_MANIFEST_URL}?t=${requestedAt}`, { cache: 'no-store' });
      const receivedAt = Date.now();
      if (!response.ok) throw new Error('Board manifest could not be loaded.');
      const serverDate = Date.parse(response.headers.get('Date'));
      if (Number.isFinite(serverDate)) clockOffset = serverDate - (requestedAt + receivedAt) / 2;
      const manifest = await response.json();
      if (manifest?.version !== 1
        || manifest.timeZone !== 'UTC'
        || !Array.isArray(manifest.weeks)) throw new Error('Invalid board manifest.');
      boardManifest = manifest;
      slotMilliseconds = (manifest.slotMinutes || DEFAULT_SLOT_MINUTES) * 60 * 1000;
    } catch (_) {
      boardManifest = {
        version: 1,
        timeZone: 'UTC',
        slotMinutes: DEFAULT_SLOT_MINUTES,
        weeks: [],
        emergency: { id: 'emergency-v1', file: EMERGENCY_BOARD_URL }
      };
    }
    try {
      await syncScheduledBoard();
    } catch (_) {
      updateScheduledControls();
    }
  }

  function renderBoard() {
    boardEl.replaceChildren();
    letters.forEach((letter, index) => {
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'tile';
      tile.dataset.index = index;
      tile.textContent = letter;
      tile.setAttribute('role', 'gridcell');
      tile.setAttribute('aria-label', `Letter ${letter}`);
      boardEl.append(tile);
    });
  }

  function renderEmptyBoard() {
    boardEl.replaceChildren();
    for (let index = 0; index < GRID_SIZE ** 2; index += 1) {
      const tile = document.createElement('div');
      tile.className = 'tile empty-tile';
      tile.setAttribute('role', 'gridcell');
      tile.setAttribute('aria-hidden', 'true');
      boardEl.append(tile);
    }
  }

  function scoreFor(word) {
    if (word.length === 3) return 100;
    if (word.length === 4) return 400;
    if (word.length === 5) return 800;
    if (word.length === 6) return 1400;
    if (word.length === 7) return 1800;
    return 2200 + (word.length - 8) * 400;
  }

  function tone(kind) {
    if (!soundOn || !window.AudioContext && !window.webkitAudioContext) return;
    try {
      audioContext ||= new (window.AudioContext || window.webkitAudioContext)();
      if (kind === 'finish') {
        const now = audioContext.currentTime;
        [523.25, 659.25, 783.99, 1046.5].forEach((frequency, index) => {
          const oscillator = audioContext.createOscillator();
          const gain = audioContext.createGain();
          const start = now + index * .09;
          oscillator.type = 'sine';
          oscillator.frequency.value = frequency;
          gain.gain.setValueAtTime(.0001, start);
          gain.gain.exponentialRampToValueAtTime(.035, start + .02);
          gain.gain.exponentialRampToValueAtTime(.001, start + .3);
          oscillator.connect(gain).connect(audioContext.destination);
          oscillator.start(start);
          oscillator.stop(start + .32);
        });
        return;
      }
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = kind === 'good' ? 'sine' : 'triangle';
      oscillator.frequency.value = kind === 'good' ? 620 : kind === 'bad' ? 150 : 380;
      gain.gain.setValueAtTime(.035, audioContext.currentTime);
      gain.gain.exponentialRampToValueAtTime(.001, audioContext.currentTime + .11);
      oscillator.connect(gain).connect(audioContext.destination);
      oscillator.start();
      oscillator.stop(audioContext.currentTime + .12);
    } catch (_) { /* Sound is optional. */ }
  }

  function buzzForMatch() {
    try {
      navigator.vibrate?.(45);
    } catch (_) { /* Haptics are optional. */ }
  }

  function updateSelection() {
    const word = selected.map((index) => letters[index]).join('');
    const normalizedWord = word.toLowerCase();
    const isWord = word.length >= 3 && dictionary.has(normalizedWord);
    const isMatched = isWord && found.has(normalizedWord);
    currentWordEl.textContent = word || (running
      ? (replaying ? 'REPLAY' : 'SWIPE TO HUNT')
      : 'PRESS PLAY TO HUNT');
    currentWordEl.classList.toggle('idle', selected.length === 0);
    if (selected.length) {
      if (word.length < 3) {
        wordMessageEl.textContent = `${3 - word.length} more letter${word.length === 1 ? 's' : ''}`;
      } else if (isMatched) {
        wordMessageEl.textContent = 'Already found — keep swiping or release';
      } else if (isWord) {
        wordMessageEl.textContent = 'Word found — release to score';
      } else {
        wordMessageEl.textContent = 'Release to submit';
      }
    } else if (running) {
      wordMessageEl.textContent = 'Find words with 3 or more letters';
    }
    document.querySelectorAll('.tile').forEach((tile) => {
      const isSelected = selected.includes(Number(tile.dataset.index));
      tile.classList.toggle('selected', isSelected);
      tile.classList.toggle('valid-word', isSelected && isWord && !isMatched);
      tile.classList.toggle('matched-word', isSelected && isMatched);
    });
    updateTrail();
  }

  function updateTrail() {
    const boardBox = boardEl.getBoundingClientRect();
    const points = selected.map((index) => {
      const tile = boardEl.children[index].getBoundingClientRect();
      return `${tile.left - boardBox.left + tile.width / 2},${tile.top - boardBox.top + tile.height / 2}`;
    });
    trail.setAttribute('points', points.join(' '));
  }

  function clearSelection() {
    selected = [];
    updateSelection();
  }

  function addTile(index) {
    if (!running) return;
    const selectedPosition = selected.indexOf(index);
    if (selectedPosition !== -1) {
      if (selectedPosition === selected.length - 2) {
        selected.pop();
        tone('tap');
        updateSelection();
      }
      return;
    }
    if (selected.length) {
      const previous = selected[selected.length - 1];
      if (!neighbors(previous).includes(index)) return;
    }
    selected.push(index);
    tone('tap');
    updateSelection();
  }

  function submitSelection() {
    if (!selected.length || !running) return clearSelection();
    const word = selected.map((index) => letters[index]).join('').toLowerCase();
    if (word.length < 3) {
      wordMessageEl.textContent = 'Words need at least 3 letters';
      tone('bad');
    } else if (!dictionary.has(word)) {
      wordMessageEl.textContent = 'Not in the Scrabble dictionary';
      tone('bad');
    } else if (found.has(word)) {
      wordMessageEl.textContent = 'Already found that word';
      tone('bad');
    } else {
      found.add(word);
      const points = scoreFor(word);
      score += points;
      scoreEl.textContent = score.toLocaleString();
      wordCountEl.textContent = found.size;
      const chip = document.createElement('span');
      chip.className = 'word-chip';
      chip.textContent = word.toUpperCase();
      foundWordsEl.append(chip);
      wordMessageEl.textContent = `+${points.toLocaleString()} points`;
      tone('good');
      buzzForMatch();
    }
    selected = [];
    updateSelection();
  }

  function updateTimer() {
    const elapsed = (performance.now() - timerStartedAt) / 1000;
    timeLeft = Math.max(0, GAME_SECONDS - elapsed);
    const wholeSeconds = Math.ceil(timeLeft);
    const minutes = Math.floor(wholeSeconds / 60);
    const seconds = wholeSeconds % 60;
    timerEl.textContent = `${minutes}:${String(seconds).padStart(2, '0')}`;
    const percent = (timeLeft / GAME_SECONDS) * 100;
    timerFill.style.width = `${percent}%`;
    timerFill.style.background = timeLeft <= 15 ? 'var(--danger)' : '';
    if (timeLeft > 0 && running) timerFrame = requestAnimationFrame(updateTimer);
    else if (running) finishGame();
  }

  async function startGame(isReplay = false) {
    if (!dictionaryReady || startingGame) return;
    replaying = isReplay;
    shareButton.classList.toggle('replay-share', replaying);
    startingGame = true;
    updateScheduledControls();

    const usesSharedBoard = Boolean(sharedBoard);
    const challengeScoreForGame = usesSharedBoard && !isReplay ? sharedChallengeScore : null;
    let nextBoard;
    if (usesSharedBoard) {
      nextBoard = [...sharedBoard];
    } else {
      try {
        await syncScheduledBoard();
        if (!scheduledBoardIsCurrent()
          || readPlayedSlot() === String(scheduledBoard.slotStart)) return;
        markSlotPlayed(scheduledBoard.slotStart);
        nextBoard = [...scheduledBoard.letters];
        clearSharedBoardHash();
      } catch (_) {
        scheduleError = true;
        return;
      } finally {
        startingGame = false;
        updateScheduledControls();
      }
    }
    startingGame = false;

    running = false;
    cancelAnimationFrame(timerFrame);
    playButton.disabled = true;
    resultNewGameButton.disabled = true;
    shareButton.disabled = true;
    replayButton.disabled = true;
    resultWordsButton.disabled = true;

    possibleWords = solveBoard(nextBoard);
    totalPossibleWords = possibleWords.size;
    sharedBoard = null;
    sharedChallengeScore = null;
    activeChallengeScore = challengeScoreForGame;
    currentBoardLink = makeBoardLink(nextBoard, 0);
    boardLinkReady = true;

    letters = nextBoard;
    found = new Set();
    selected = [];
    score = 0;
    timeLeft = GAME_SECONDS;
    running = true;
    scoreEl.textContent = '0';
    wordCountEl.textContent = '0';
    possibleWordCountEl.textContent = totalPossibleWords.toLocaleString();
    foundWordsEl.replaceChildren();
    wordMessageEl.textContent = 'Find words with 3 or more letters';
    playButton.hidden = true;
    shareButton.disabled = false;
    shareButton.textContent = 'Share';
    replayButton.disabled = true;
    setEndSheetVisible(false);
    timerFill.style.width = '100%';
    timerFill.style.background = '';
    renderBoard();
    updateSelection();
    updateScheduledControls();
    timerStartedAt = performance.now();
    updateTimer();
  }

  function replayGame() {
    if (!letters.length || running || startingGame) return;
    sharedBoard = [...letters];
    sharedChallengeScore = null;
    void startGame(true);
  }

  function resetToLobby() {
    running = false;
    cancelAnimationFrame(timerFrame);
    sharedBoard = null;
    sharedChallengeScore = null;
    activeChallengeScore = null;
    clearSharedBoardHash();
    letters = [];
    selected = [];
    found = new Set();
    possibleWords = new Set();
    score = 0;
    totalPossibleWords = 0;
    showingAllWords = false;
    boardLinkReady = false;
    currentBoardLink = '';
    replaying = false;
    shareButton.classList.remove('replay-share');
    timeLeft = GAME_SECONDS;
    timerEl.textContent = '1:20';
    timerFill.style.width = '100%';
    timerFill.style.background = '';
    scoreEl.textContent = '0';
    wordCountEl.textContent = '0';
    possibleWordCountEl.textContent = '—';
    foundWordsEl.replaceChildren();
    endWordList.replaceChildren();
    wordMessageEl.textContent = '';
    playButton.hidden = false;
    playButton.disabled = true;
    shareButton.disabled = true;
    replayButton.disabled = true;
    setEndSheetVisible(false);
    renderEmptyBoard();
    updateSelection();
    updateScheduledControls();
  }

  function showSavedBoardResult(board, result, solvedWords, challengeScore = null) {
    running = false;
    cancelAnimationFrame(timerFrame);
    activeChallengeScore = normalizeSharedScore(challengeScore) ?? normalizeSharedScore(result.challengeScore);
    sharedChallengeScore = null;
    letters = [...board];
    selected = [];
    possibleWords = solvedWords;
    found = new Set(
      result.found
        .map((word) => String(word).toLowerCase())
        .filter((word) => possibleWords.has(word))
    );
    replaying = Boolean(result.replayed);
    shareButton.classList.toggle('replay-share', replaying);
    const calculatedScore = [...found].reduce((total, word) => total + scoreFor(word), 0);
    score = Number.isFinite(result.score) && result.score >= 0 ? result.score : calculatedScore;
    totalPossibleWords = possibleWords.size;
    showingAllWords = false;
    sharedBoard = null;
    boardLinkReady = true;
    currentBoardLink = makeBoardLink(letters, score);
    timeLeft = 0;
    timerEl.textContent = '0:00';
    timerFill.style.width = '0%';
    timerFill.style.background = '';
    scoreEl.textContent = score.toLocaleString();
    wordCountEl.textContent = found.size.toLocaleString();
    possibleWordCountEl.textContent = totalPossibleWords.toLocaleString();
    foundWordsEl.replaceChildren(...[...found].map((word) => {
      const chip = document.createElement('span');
      chip.className = 'word-chip';
      chip.textContent = word.toUpperCase();
      return chip;
    }));
    currentWordEl.textContent = 'BOARD COMPLETE';
    currentWordEl.classList.add('idle');
    wordMessageEl.textContent = 'You already played this board';
    playButton.hidden = true;
    shareButton.disabled = false;
    replayButton.disabled = false;
    shareButton.textContent = 'Share';
    endTitle.textContent = resultTitle('YOUR RESULTS');
    $('#finalScore').textContent = score.toLocaleString();
    $('#endSummary').textContent = endSummaryText();
    renderBoard();
    trail.setAttribute('points', '');
    setEndSheetVisible(true);
    updateResultWordList();
    updateScheduledControls();
  }

  function renderEndWordList(words, emptyMessage, highlightedWords = null) {
    const rankedWords = [...words].sort((first, second) =>
      scoreFor(second) - scoreFor(first) || first.localeCompare(second)
    );
    const items = rankedWords.map((word) => {
      const item = document.createElement('li');
      const wordLabel = document.createElement('span');
      const wordScore = document.createElement('strong');
      const isHighlighted = highlightedWords?.has(word) ?? false;
      wordLabel.textContent = word.toUpperCase();
      wordScore.textContent = scoreFor(word).toLocaleString();
      item.classList.toggle('found-result-word', isHighlighted);
      if (isHighlighted) item.setAttribute('aria-label', `${word.toUpperCase()}, found`);
      item.append(wordLabel, wordScore);
      return item;
    });
    if (!items.length) {
      const emptyItem = document.createElement('li');
      emptyItem.className = 'empty-results';
      emptyItem.textContent = emptyMessage;
      items.push(emptyItem);
    }
    endWordList.replaceChildren(...items);
    endWordList.scrollTop = 0;
  }

  function updateResultWordList() {
    if (showingAllWords) {
      resultListLabel.textContent = 'ALL WORDS';
      endWordList.setAttribute('aria-label', 'All possible words ranked by score');
      renderEndWordList(possibleWords, 'No possible words found.', found);
      resultWordsButton.textContent = `Show found words (${found.size.toLocaleString()})`;
    } else {
      resultListLabel.textContent = 'FOUND WORDS';
      endWordList.setAttribute('aria-label', 'Words found ranked by score');
      renderEndWordList(found, 'No words found this round.');
      resultWordsButton.textContent = possibleWords.size
        ? `Show all words (${possibleWords.size.toLocaleString()})`
        : 'No possible words';
    }
    resultWordsButton.disabled = possibleWords.size === 0;
    resultWordsButton.setAttribute('aria-pressed', String(showingAllWords));
  }

  function finishGame() {
    running = false;
    cancelAnimationFrame(timerFrame);
    clearSelection();
    timerEl.textContent = '0:00';
    timerFill.style.width = '0%';
    currentWordEl.textContent = 'TIME IS UP';
    currentWordEl.classList.add('idle');
    wordMessageEl.textContent = 'Start another 80-second hunt';
    endTitle.textContent = resultTitle("TIME'S UP");
    currentBoardLink = makeBoardLink(letters, score);
    saveBoardResult(letters);
    $('#finalScore').textContent = score.toLocaleString();
    $('#endSummary').textContent = endSummaryText();
    showingAllWords = false;
    replayButton.disabled = false;
    setEndSheetVisible(true);
    updateResultWordList();
    updateScheduledControls();
    tone('finish');
  }

  function isInTileCenter(x, y, bounds) {
    const centerX = bounds.left + bounds.width / 2;
    const centerY = bounds.top + bounds.height / 2;
    const radius = Math.min(bounds.width, bounds.height) * SWIPE_CENTER_REGION / 2;
    const distanceX = x - centerX;
    const distanceY = y - centerY;
    return distanceX ** 2 + distanceY ** 2 <= radius ** 2;
  }

  function tileAtPoint(x, y, diagonalFrom = null, centerOnly = false) {
    const element = document.elementFromPoint(x, y);
    const tile = element?.closest?.('.tile');
    if (tile && boardEl.contains(tile)) {
      const index = Number(tile.dataset.index);
      const isNeighbor = diagonalFrom === null || neighbors(diagonalFrom).includes(index);
      const isCentered = !centerOnly || isInTileCenter(x, y, tile.getBoundingClientRect());
      if (isNeighbor && isCentered) return index;
    }
    if (diagonalFrom === null) return null;

    const fromRow = Math.floor(diagonalFrom / GRID_SIZE);
    const fromColumn = diagonalFrom % GRID_SIZE;
    let closestIndex = null;
    let closestDistance = Infinity;
    for (const index of neighbors(diagonalFrom)) {
      const row = Math.floor(index / GRID_SIZE);
      const column = index % GRID_SIZE;
      if (row === fromRow || column === fromColumn) continue;
      const bounds = boardEl.children[index].getBoundingClientRect();
      if (centerOnly && !isInTileCenter(x, y, bounds)) continue;
      if (x < bounds.left - DIAGONAL_SWIPE_TOLERANCE
        || x > bounds.right + DIAGONAL_SWIPE_TOLERANCE
        || y < bounds.top - DIAGONAL_SWIPE_TOLERANCE
        || y > bounds.bottom + DIAGONAL_SWIPE_TOLERANCE) continue;
      const distance = (x - bounds.left - bounds.width / 2) ** 2
        + (y - bounds.top - bounds.height / 2) ** 2;
      if (distance < closestDistance) {
        closestIndex = index;
        closestDistance = distance;
      }
    }
    return closestIndex;
  }

  boardEl.addEventListener('pointerdown', (event) => {
    const index = tileAtPoint(event.clientX, event.clientY);
    if (index === null || !running) return;
    event.preventDefault();
    boardEl.setPointerCapture?.(event.pointerId);
    clearSelection();
    addTile(index);
  });
  boardEl.addEventListener('pointermove', (event) => {
    if (!selected.length || !running) return;
    const index = tileAtPoint(event.clientX, event.clientY, selected[selected.length - 1], true);
    if (index !== null) addTile(index);
  });
  boardEl.addEventListener('pointerup', submitSelection);
  boardEl.addEventListener('pointercancel', clearSelection);
  window.addEventListener('resize', updateTrail);
  window.addEventListener('storage', updateScheduledControls);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      void syncScheduledBoard().catch(() => {});
      updateScheduledControls();
    }
  });
  playButton.addEventListener('click', () => void startGame());
  replayButton.addEventListener('click', replayGame);
  resultNewGameButton.addEventListener('click', resetToLobby);
  resultWordsButton.addEventListener('click', () => {
    showingAllWords = !showingAllWords;
    updateResultWordList();
  });
  shareButton.addEventListener('click', shareBoard);
  soundButton.addEventListener('click', () => {
    soundOn = !soundOn;
    saveSoundPreference();
    updateSoundButton();
  });
  updateSoundButton();

  renderEmptyBoard();

  const dictionaryRequest = fetch('dictionary.csv').then((response) => {
    if (!response.ok) throw new Error('Dictionary could not be loaded.');
    return response.text();
  });
  try {
    const sharedLink = decodeSharedBoard();
    sharedBoard = sharedLink?.board ?? null;
    sharedChallengeScore = sharedLink?.challengeScore ?? null;
    boardLinkReady = Boolean(sharedBoard);
  } catch (_) {
    sharedLinkInvalid = true;
  }

  dictionaryRequest
    .then((text) => {
      makeDictionary(text);
      let sharedBoardWords = null;
      let savedSharedResult = null;
      if (sharedBoard) {
        sharedBoardWords = solveBoard(sharedBoard);
        const hasSevenLetterWord = [...sharedBoardWords].some((word) => word.length >= 7);
        if (sharedBoardWords.size < MIN_BOARD_WORDS || !hasSevenLetterWord) {
          sharedBoard = null;
          sharedChallengeScore = null;
          boardLinkReady = false;
          sharedLinkInvalid = true;
        } else {
          savedSharedResult = readBoardResult(sharedBoard);
        }
      }
      dictionaryReady = true;
      if (savedSharedResult) {
        showSavedBoardResult(sharedBoard, savedSharedResult, sharedBoardWords, sharedChallengeScore);
      } else {
        updateScheduledControls();
      }
    })
    .catch(() => {
      dictionaryError = true;
      updateScheduledControls();
    });

  void loadVersion();
  void initializeBoardSchedule();
  window.setInterval(() => {
    if (boardManifest && !scheduledBoardIsCurrent() && !scheduleRequest) {
      void syncScheduledBoard().catch(() => {});
    }
    updateScheduledControls();
  }, 250);
})();
