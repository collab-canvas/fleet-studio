'use strict';
const sharp = require('sharp');
const crypto = require('crypto');
const config = require('./config');

sharp.cache({ memory: 128, files: 0, items: 50 });
sharp.concurrency(2);

class ImageError extends Error { constructor(m) { super(m); this.status = 400; } }

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const isPng = (b) => b.length > 8 && b.slice(0, 8).equals(PNG_MAGIC);
const isJpeg = (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const isWebp = (b) => b.length > 12 && b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP';

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const md5 = (buf) => crypto.createHash('md5').update(buf).digest('hex');

function pipeline(buf) {
  return sharp(buf, { limitInputPixels: config.limits.maxPixels, failOn: 'error' });
}

/** Validate an image by actual content (never trust extension or declared mime). */
async function inspect(buf, { allow = ['png'] } = {}) {
  let kind = null;
  if (isPng(buf)) kind = 'png'; else if (isJpeg(buf)) kind = 'jpeg'; else if (isWebp(buf)) kind = 'webp';
  if (!kind || !allow.includes(kind)) throw new ImageError(`Unsupported image type. Allowed: ${allow.join(', ').toUpperCase()}`);
  let meta;
  try { meta = await pipeline(buf).metadata(); } catch (e) { throw new ImageError('Image is corrupt or too large to process'); }
  if (!meta.width || !meta.height) throw new ImageError('Image has no dimensions');
  if (meta.width > 16384 || meta.height > 16384) throw new ImageError('Image dimensions exceed 16384px');
  // Fully decode once to catch truncated files
  try { await pipeline(buf).raw().toBuffer(); } catch (e) { throw new ImageError('Image data is corrupt'); }
  return { kind, width: meta.width, height: meta.height, hasAlpha: !!meta.hasAlpha, mime: `image/${kind}` };
}

/**
 * Heuristic detection of the area a template actually uses ("content box").
 * Transparent templates: pixels with alpha. Opaque templates: pixels that differ from the dominant border colour.
 * Always returns a box; falls back to the full image. Marked heuristic in the UI - users can correct placement manually.
 */
async function detectContentBox(buf) {
  const meta = await pipeline(buf).metadata();
  const W = meta.width; const H = meta.height;
  const scale = Math.min(1, 320 / Math.max(W, H));
  const w = Math.max(1, Math.round(W * scale)); const h = Math.max(1, Math.round(H * scale));
  const { data } = await pipeline(buf).resize(w, h, { fit: 'fill', kernel: 'nearest' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let transparent = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 200) transparent++;
  const useAlpha = transparent / (w * h) > 0.02;
  let bg = [255, 255, 255];
  if (!useAlpha) {
    const counts = new Map();
    const sample = (x, y) => { const i = (y * w + x) * 4; const k = `${data[i] >> 4},${data[i + 1] >> 4},${data[i + 2] >> 4}`; counts.set(k, (counts.get(k) || 0) + 1); };
    for (let x = 0; x < w; x++) { sample(x, 0); sample(x, h - 1); }
    for (let y = 0; y < h; y++) { sample(0, y); sample(w - 1, y); }
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0].split(',').map((n) => (Number(n) << 4) + 8);
    bg = top;
  }
  let minX = w; let minY = h; let maxX = -1; let maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const ink = useAlpha ? data[i + 3] > 24 : (Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2]) > 48);
      if (ink) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
    }
  }
  if (maxX < 0) return { x: 0, y: 0, w: W, h: H, detected: false };
  const bx = Math.max(0, Math.floor(minX / scale)); const by = Math.max(0, Math.floor(minY / scale));
  const bw = Math.min(W - bx, Math.ceil((maxX - minX + 1) / scale)); const bh = Math.min(H - by, Math.ceil((maxY - minY + 1) / scale));
  if (bw < W * 0.05 || bh < H * 0.05) return { x: 0, y: 0, w: W, h: H, detected: false };
  return { x: bx, y: by, w: bw, h: bh, detected: true };
}

/** Preview thumbnail: template flattened on a dark panel so transparent guides remain visible. */
async function makeThumbnail(buf, outPath, width = 480) {
  await pipeline(buf).resize({ width, withoutEnlargement: true }).flatten({ background: '#1b2430' }).webp({ quality: 82 }).toFile(outPath);
}

/** Trim fully transparent borders (uploads). */
async function trimTransparent(buf) {
  const out = await pipeline(buf).ensureAlpha().trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 1 }).png().toBuffer({ resolveWithObject: true });
  return { buffer: out.data, width: out.info.width, height: out.info.height };
}

async function analyzeUpload(buf) {
  const meta = await inspect(buf, { allow: ['png', 'jpeg', 'webp'] });
  let trim = { x: 0, y: 0, w: meta.width, h: meta.height };
  if (meta.hasAlpha) {
    try {
      const t = await pipeline(buf).ensureAlpha().trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 1 }).toBuffer({ resolveWithObject: true });
      const o = t.info;
      trim = { x: Math.max(0, -(o.trimOffsetLeft || 0)), y: Math.max(0, -(o.trimOffsetTop || 0)), w: o.width, h: o.height };
    } catch { /* fully transparent image */ }
  }
  return { ...meta, trim };
}

async function mirrorHorizontal(buf) { return pipeline(buf).flop().png().toBuffer(); }

/** Split an image into cols x rows tiles (row-major), preserving alpha and original resolution. */
async function splitGrid(buf, cols, rows) {
  const meta = await pipeline(buf).metadata();
  const tw = Math.floor(meta.width / cols); const th = Math.floor(meta.height / rows);
  if (tw < 8 || th < 8) throw new ImageError('Image is too small to split that finely');
  const tiles = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    tiles.push(await pipeline(buf).extract({ left: c * tw, top: r * th, width: tw, height: th }).png().toBuffer());
  }
  return tiles;
}

/** Re-encode a client rendered PNG at exact template size, keeping transparency. */
async function normaliseExport(buf, width, height) {
  const meta = await inspect(buf, { allow: ['png'] });
  let img = pipeline(buf).ensureAlpha();
  if (meta.width !== width || meta.height !== height) img = img.resize(width, height, { fit: 'fill', kernel: 'lanczos3' });
  return { buffer: await img.png({ compressionLevel: 9 }).toBuffer(), resized: meta.width !== width || meta.height !== height, from: [meta.width, meta.height] };
}

module.exports = { ImageError, inspect, detectContentBox, makeThumbnail, trimTransparent, analyzeUpload, mirrorHorizontal, splitGrid, normaliseExport, sha256, md5, pipeline, isPng, isJpeg, isWebp };
