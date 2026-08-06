import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageJson = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(packageJson.version)) {
  throw new Error(`Invalid semantic version: ${packageJson.version}`);
}
const commit = execFileSync('git', ['rev-parse', '--short=8', 'HEAD'], {
  cwd: root,
  encoding: 'utf8'
}).trim();

await writeFile(
  path.join(root, 'version.json'),
  `${JSON.stringify({ version: packageJson.version, commit }, null, 2)}\n`,
  'utf8'
);

console.log(`Wrote version.json for version ${packageJson.version} (${commit}).`);
