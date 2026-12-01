import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const raw = execSync('git log -n 80 --date=iso-strict --pretty=format:%H%x09%aI%x09%s --no-merges', { encoding: 'utf8' });
const entries = raw.split('\n').filter(Boolean).map(line => {
  const [hash, committedAt, ...rest] = line.split('\t');
  return { id: hash.slice(0, 8), committedAt, message: rest.join('\t') };
});
writeFileSync(fileURLToPath(new URL('../server/changelog.json', import.meta.url)), `${JSON.stringify(entries, null, 2)}\n`, 'utf8');
console.log(`changelog: ${entries.length} entries from git log`);
