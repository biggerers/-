import crypto from 'node:crypto';
import fsPromises from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

export const THUMBNAIL_WIDTHS = [240, 320, 480, 640, 800, 960, 1280];
export const LIST_THUMBNAIL_WIDTH = 480;
export const POSTER_THUMBNAIL_WIDTH = 800;

const IMAGE_PATTERN = /\.(?:jpe?g|png|webp)$/i;
const MAX_ACTIVE_GENERATIONS = 2;
const pendingGenerations = [];
const inflight = new Map();
let activeGenerations = 0;

export const isThumbnailSource = fileName => IMAGE_PATTERN.test(path.basename(String(fileName || '')));

export const normalizeThumbnailWidth = value => {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return THUMBNAIL_WIDTHS.reduce((best, width) => Math.abs(width - numeric) < Math.abs(best - numeric) ? width : best, THUMBNAIL_WIDTHS[0]);
};

const pumpGenerations = () => {
  while (activeGenerations < MAX_ACTIVE_GENERATIONS && pendingGenerations.length) {
    const task = pendingGenerations.shift();
    activeGenerations += 1;
    Promise.resolve()
      .then(task.run)
      .then(task.resolve, task.reject)
      .finally(() => {
        activeGenerations -= 1;
        pumpGenerations();
      });
  }
};

const runLimited = run => new Promise((resolve, reject) => {
  pendingGenerations.push({ run, resolve, reject });
  pumpGenerations();
});

export const thumbnailFileName = (sourceName, width) => `${path.basename(String(sourceName || ''))}.w${width}.jpg`;

export async function ensureThumbnail({ uploadsDirectory, thumbnailsDirectory, sourceName, width }) {
  const safeName = path.basename(String(sourceName || ''));
  const normalizedWidth = normalizeThumbnailWidth(width) || LIST_THUMBNAIL_WIDTH;
  if (!safeName || !isThumbnailSource(safeName)) throw new Error('UNSUPPORTED_IMAGE');
  const sourcePath = path.join(uploadsDirectory, safeName);
  const targetPath = path.join(thumbnailsDirectory, thumbnailFileName(safeName, normalizedWidth));
  const key = `${sourcePath}|${normalizedWidth}`;
  if (inflight.has(key)) return inflight.get(key);
  const task = (async () => {
    try {
      const sourceStat = await fsPromises.stat(sourcePath).catch(() => null);
      if (!sourceStat?.isFile()) throw new Error('SOURCE_NOT_FOUND');
      const existing = await fsPromises.stat(targetPath).catch(() => null);
      if (existing?.isFile() && existing.size > 0 && existing.mtimeMs >= sourceStat.mtimeMs) return targetPath;
      await fsPromises.mkdir(thumbnailsDirectory, { recursive: true });
      const tempPath = `${targetPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      try {
        await runLimited(() => sharp(sourcePath, { failOn: 'none', animated: false })
          .rotate()
          .resize({ width: normalizedWidth, withoutEnlargement: true, fit: 'inside' })
          .flatten({ background: '#ffffff' })
          .jpeg({ quality: 74, chromaSubsampling: '4:2:0', mozjpeg: true })
          .toFile(tempPath));
        await fsPromises.rename(tempPath, targetPath);
      } catch (error) {
        await fsPromises.rm(tempPath, { force: true }).catch(() => {});
        throw error;
      }
      return targetPath;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, task);
  return task;
}

export async function removeThumbnails(thumbnailsDirectory, sourceName) {
  const safeName = path.basename(String(sourceName || ''));
  if (!safeName) return;
  await Promise.all(THUMBNAIL_WIDTHS.map(width =>
    fsPromises.rm(path.join(thumbnailsDirectory, thumbnailFileName(safeName, width)), { force: true }).catch(() => {})
  ));
}
