#!/usr/bin/env node

import { randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const SCORE_LEVELS = {
  low: 2000,
  average: 8000,
  high: 20000
};
const DEFAULT_BASE_URL = 'http://exegol:8080';
const GRID_SIZE = 4;
const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDirectory, '../../../..');

function usage() {
  console.error(`Usage: generate-test-board.mjs [low|average|high|SCORE] [options]

Options:
  --base-url URL  Test site URL (default: ${DEFAULT_BASE_URL})
  --index N       Use a specific emergency-board index
  --help          Show this help`);
}

function parseScore(value = 'average') {
  const preset = SCORE_LEVELS[value.toLowerCase()];
  if (preset !== undefined) return preset;
  if (!/^\d+$/.test(value)) throw new Error(`Invalid score level: ${value}`);
  const score = Number(value);
  if (!Number.isSafeInteger(score)) throw new Error('Score must be a safe non-negative integer.');
  return score;
}

function parseArguments(argumentsList) {
  let scoreValue = 'average';
  let scoreWasSet = false;
  let baseUrl = DEFAULT_BASE_URL;
  let boardIndex = null;

  for (let index = 0; index < argumentsList.length; index += 1) {
    const argument = argumentsList[index];
    if (argument === '--help' || argument === '-h') return { help: true };
    if (argument === '--base-url') {
      baseUrl = argumentsList[++index];
      if (!baseUrl) throw new Error('--base-url requires a URL.');
      continue;
    }
    if (argument === '--index') {
      const value = argumentsList[++index];
      if (!/^\d+$/.test(value || '')) throw new Error('--index requires a non-negative integer.');
      boardIndex = Number(value);
      continue;
    }
    if (argument.startsWith('--')) throw new Error(`Unknown option: ${argument}`);
    if (scoreWasSet) throw new Error(`Unexpected argument: ${argument}`);
    scoreValue = argument;
    scoreWasSet = true;
  }

  return { help: false, score: parseScore(scoreValue), baseUrl, boardIndex };
}

function encodeBase64Url(bytes) {
  return Buffer.from(bytes).toString('base64url');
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
  return { order, masks: order.map(() => random() & 0xff) };
}

function boardChecksum(values, seed) {
  let checksum = (2166136261 ^ seed) >>> 0;
  values.forEach((value, index) => {
    checksum = Math.imul(checksum ^ (value + index * 31), 16777619) >>> 0;
  });
  return checksum;
}

function encodeBoard(board) {
  const seed = randomInt(1, 0x100000000);
  const values = [...board].map((letter) => letter.charCodeAt(0) - 65);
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

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    usage();
    return;
  }

  const schedulePath = path.join(projectRoot, 'boards/emergency-v1.json');
  const schedule = JSON.parse(await readFile(schedulePath, 'utf8'));
  if (!Array.isArray(schedule.boards) || schedule.boards.length === 0) {
    throw new Error(`No boards found in ${schedulePath}.`);
  }

  const boardIndex = options.boardIndex ?? randomInt(schedule.boards.length);
  if (boardIndex >= schedule.boards.length) {
    throw new Error(`Board index must be between 0 and ${schedule.boards.length - 1}.`);
  }
  const board = schedule.boards[boardIndex];
  if (!/^[A-Z]{16}$/.test(board)) throw new Error(`Invalid board at index ${boardIndex}.`);

  const url = new URL(options.baseUrl);
  const hash = new URLSearchParams({ board: encodeBoard(board), score: String(options.score) });
  url.hash = hash.toString();

  console.log(`Target score: ${options.score.toLocaleString('en-US')} points`);
  console.log(`Board index: ${boardIndex}`);
  console.log(`URL: ${url.href}`);
}

main().catch((error) => {
  console.error(`Error: ${error.message}`);
  process.exitCode = 1;
});
