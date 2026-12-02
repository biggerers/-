import { execSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const mdPath = fileURLToPath(new URL('../CHANGELOG.md', import.meta.url));
const entries = [];
if (existsSync(mdPath)) {
  const blocks = readFileSync(mdPath, 'utf8').split(/^##\s+/m).slice(1);
  let index = 0;
  for (const block of blocks) {
    const lines = block.split('\n');
    const match = lines[0].trim().match(/^(\d{4}-\d{2}-\d{2})(?:[\s·:：]+(.*))?$/);
    if (!match) continue;
    index += 1;
    const title = (match[2] || '系统更新').trim();
    const details = lines.slice(1).map(line => line.trim()).filter(line => /^[-*]\s+/.test(line)).map(line => line.replace(/^[-*]\s+/, '').trim());
    entries.push({ id: `v${match[1].replace(/-/g, '')}-${index}`, committedAt: `${match[1]}T04:00:00.000Z`, title, details });
  }
}

const raw = execSync('git log -n 80 --date=iso-strict --pretty=format:%H%x09%aI%x09%s --no-merges', { encoding: 'utf8' });
const commits = raw.split('\n').filter(Boolean).map(line => {
  const [hash, committedAt, ...rest] = line.split('\t');
  return { id: hash.slice(0, 8), committedAt, title: rest.join('\t'), details: [] };
});
const lastSectionDay = entries.length ? entries[0].committedAt.slice(0, 10) : null;
const extra = lastSectionDay ? commits.filter(item => item.committedAt.slice(0, 10) > lastSectionDay) : commits;
const merged = [...entries, ...extra].sort((a, b) => b.committedAt.localeCompare(a.committedAt));
writeFileSync(fileURLToPath(new URL('../server/changelog.json', import.meta.url)), `${JSON.stringify(merged, null, 2)}\n`, 'utf8');
console.log(`changelog: ${merged.length} entries（${entries.length} 条详细版本 + ${extra.length} 条提交兜底）`);
