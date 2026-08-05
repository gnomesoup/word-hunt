import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const commit = execFileSync('git', ['rev-parse', '--short=8', 'HEAD'], {
  cwd: root,
  encoding: 'utf8'
}).trim();

await writeFile(
  path.join(root, 'version.json'),
  `${JSON.stringify({ commit }, null, 2)}\n`,
  'utf8'
);

console.log(`Wrote version.json for commit ${commit}.`);
