(() => {
  'use strict';

  const GAME_SECONDS = 90;
  const GRID_SIZE = 4;
  const letterBag = 'EEEEEEEEEEEEAAAAAAAAAIIIIIIIIOOOOOOOONNNNNNRRRRRRTTTTTTLLLLSSSSUUUUDDDDGGGBBCCMMPPFFHHVVWWYYKJXQZ';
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
  const newGameButton = $('#newGameButton');
  const playButton = $('#playButton');
  const endSheet = $('#endSheet');
  const endWordList = $('#endWordList');
  const playAgainButton = $('#playAgainButton');
  const soundButton = $('#soundButton');

  let dictionary = new Set();
  let prefixes = new Set();
  let letters = [];
  let selected = [];
  let found = new Set();
  let score = 0;
  let running = false;
  let timeLeft = GAME_SECONDS;
  let timerFrame = 0;
  let timerStartedAt = 0;
  let dictionaryReady = false;
  let soundOn = true;
  let audioContext;

  function randomLetter() {
    return letterBag[Math.floor(Math.random() * letterBag.length)];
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

  function makePlayableBoard() {
    let bestBoard = [];
    let bestAnswers = new Set();
    for (let attempt = 0; attempt < 36; attempt += 1) {
      const candidate = Array.from({ length: 16 }, randomLetter);
      const answers = solveBoard(candidate);
      if (answers.size > bestAnswers.size) {
        bestBoard = candidate;
        bestAnswers = answers;
      }
      if (answers.size >= 14) break;
    }
    return bestBoard;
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

  function updateSelection() {
    const word = selected.map((index) => letters[index]).join('');
    const normalizedWord = word.toLowerCase();
    const isWord = word.length >= 3 && dictionary.has(normalizedWord);
    const isMatched = isWord && found.has(normalizedWord);
    currentWordEl.textContent = word || (running ? 'SWIPE TO HUNT' : 'TAP PLAY TO HUNT');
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
    if (!running || selected.includes(index)) return;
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
      const empty = foundWordsEl.querySelector('.empty-state');
      if (empty) empty.remove();
      const chip = document.createElement('span');
      chip.className = 'word-chip';
      chip.textContent = word.toUpperCase();
      foundWordsEl.append(chip);
      wordMessageEl.textContent = `+${points.toLocaleString()} points`;
      tone('good');
    }
    selected = [];
    updateSelection();
  }

  function updateTimer() {
    const elapsed = (performance.now() - timerStartedAt) / 1000;
    timeLeft = Math.max(0, GAME_SECONDS - elapsed);
    const wholeSeconds = Math.ceil(timeLeft);
    timerEl.textContent = `0:${String(wholeSeconds).padStart(2, '0')}`;
    const percent = (timeLeft / GAME_SECONDS) * 100;
    timerFill.style.width = `${percent}%`;
    timerFill.style.background = timeLeft <= 15 ? 'var(--danger)' : '';
    if (timeLeft > 0 && running) timerFrame = requestAnimationFrame(updateTimer);
    else if (running) finishGame();
  }

  function startGame() {
    if (!dictionaryReady) return;
    cancelAnimationFrame(timerFrame);
    letters = makePlayableBoard();
    found = new Set();
    selected = [];
    score = 0;
    timeLeft = GAME_SECONDS;
    running = true;
    scoreEl.textContent = '0';
    wordCountEl.textContent = '0';
    foundWordsEl.innerHTML = '<span class="empty-state">Your discoveries will grow here.</span>';
    wordMessageEl.textContent = 'Find words with 3 or more letters';
    playButton.hidden = true;
    newGameButton.hidden = false;
    endSheet.hidden = true;
    timerFill.style.width = '100%';
    timerFill.style.background = '';
    renderBoard();
    updateSelection();
    timerStartedAt = performance.now();
    updateTimer();
  }

  function renderEndWordList() {
    const rankedWords = [...found].sort((first, second) =>
      scoreFor(second) - scoreFor(first) || first.localeCompare(second)
    );
    const items = rankedWords.map((word) => {
      const item = document.createElement('li');
      const wordLabel = document.createElement('span');
      const wordScore = document.createElement('strong');
      wordLabel.textContent = word.toUpperCase();
      wordScore.textContent = scoreFor(word).toLocaleString();
      item.append(wordLabel, wordScore);
      return item;
    });
    if (!items.length) {
      const emptyItem = document.createElement('li');
      emptyItem.className = 'empty-results';
      emptyItem.textContent = 'No words found this round.';
      items.push(emptyItem);
    }
    endWordList.replaceChildren(...items);
  }

  function finishGame() {
    running = false;
    cancelAnimationFrame(timerFrame);
    clearSelection();
    timerEl.textContent = '0:00';
    timerFill.style.width = '0%';
    currentWordEl.textContent = 'TIME IS UP';
    currentWordEl.classList.add('idle');
    wordMessageEl.textContent = 'Start another 90-second hunt';
    $('#finalScore').textContent = score.toLocaleString();
    $('#endSummary').textContent = `You found ${found.size} word${found.size === 1 ? '' : 's'} in 90 seconds.`;
    renderEndWordList();
    endSheet.hidden = false;
    tone('good');
  }

  function tileAtPoint(x, y) {
    const element = document.elementFromPoint(x, y);
    const tile = element?.closest?.('.tile');
    return tile && boardEl.contains(tile) ? Number(tile.dataset.index) : null;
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
    const index = tileAtPoint(event.clientX, event.clientY);
    if (index !== null) addTile(index);
  });
  boardEl.addEventListener('pointerup', submitSelection);
  boardEl.addEventListener('pointercancel', clearSelection);
  window.addEventListener('resize', updateTrail);
  playButton.addEventListener('click', startGame);
  newGameButton.addEventListener('click', startGame);
  playAgainButton.addEventListener('click', startGame);
  soundButton.addEventListener('click', () => {
    soundOn = !soundOn;
    soundButton.setAttribute('aria-pressed', String(soundOn));
    soundButton.querySelector('span').textContent = soundOn ? '♪' : '×';
  });

  renderEmptyBoard();

  fetch('dictionary.csv')
    .then((response) => {
      if (!response.ok) throw new Error('Dictionary could not be loaded.');
      return response.text();
    })
    .then((text) => {
      makeDictionary(text);
      dictionaryReady = true;
      playButton.disabled = false;
      newGameButton.disabled = false;
      wordMessageEl.textContent = 'Press play when you are ready';
      $('#dictionaryNote').textContent = `${dictionary.size.toLocaleString()} words from the open Scrabble word list`;
    })
    .catch(() => {
      $('#dictionaryNote').textContent = 'Could not load dictionary. Please refresh and try again.';
      wordMessageEl.textContent = 'Dictionary unavailable';
    });
})();
