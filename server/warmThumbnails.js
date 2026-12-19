import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureThumbnail, isThumbnailSource, LIST_THUMBNAIL_WIDTH, POSTER_THUMBNAIL_WIDTH } from './thumbnails.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDirectory = process.env.DATA_DIR || path.resolve(here, '../data');
const uploadsDirectory = path.join(dataDirectory, 'uploads');
const thumbnailsDirectory = path.join(dataDirectory, 'thumbnails');

const startedAt = Date.now();
const db = JSON.parse(await fs.readFile(path.join(dataDirectory, 'db.json'), 'utf8'));
const jobs = [];
const add = (sourceName, width) => {
  if (sourceName && isThumbnailSource(sourceName)) jobs.push({ sourceName, width });
};
for (const activity of db.activities || []) {
  add(activity.posterFileName, POSTER_THUMBNAIL_WIDTH);
  for (const image of activity.attachments || []) {
    add(image.storedName, LIST_THUMBNAIL_WIDTH);
    add(image.storedName, POSTER_THUMBNAIL_WIDTH);
  }
}
for (const post of db.activityPosts || []) {
  for (const image of post.images || []) {
    add(image.storedName, LIST_THUMBNAIL_WIDTH);
    add(image.storedName, POSTER_THUMBNAIL_WIDTH);
  }
}

let cursor = 0;
let done = 0;
const failures = [];
const worker = async () => {
  while (cursor < jobs.length) {
    const job = jobs[cursor];
    cursor += 1;
    try {
      await ensureThumbnail({ uploadsDirectory, thumbnailsDirectory, ...job });
    } catch (error) {
      failures.push(`${job.sourceName}@${job.width}: ${error.message}`);
    }
    done += 1;
    if (done % 100 === 0) console.log(`[thumbnail-warm] ${done}/${jobs.length}`);
  }
};
await Promise.all([worker(), worker()]);
const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
console.log(`[thumbnail-warm] 完成 ${jobs.length - failures.length}/${jobs.length}，失败 ${failures.length}，耗时 ${seconds}s`);
for (const failure of failures.slice(0, 10)) console.warn(`[thumbnail-warm] 失败：${failure}`);
