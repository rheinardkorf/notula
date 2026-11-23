// @ts-check

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, isAbsolute } from 'node:path';
import { transmitImage, deleteImage, imageCells, pngSize } from '@yowazi/singi';

/**
 * @typedef {import('./layout.js').ImageInfo} ImageInfo
 */

/** Longest edge of the PNG sent to the terminal; kitty scales it to the cells. */
const MAX_PIXELS = 1200;

/**
 * Loads images for a note: resolves paths, converts them to PNG (kitty's
 * placeholder images need PNG), caches the result, and sends each image to the
 * terminal once per placement size.
 */
export class ImageStore {
  /**
   * @param {Object} options
   * @param {string} options.baseDir - Folder of the note (relative paths start here)
   * @param {{width: number, height: number}} options.cell - Cell size in pixels
   * @param {() => void} options.onChange - Called when an image finishes loading
   */
  constructor({ baseDir, cell, onChange }) {
    this.baseDir = baseDir;
    this.cell = cell;
    this.onChange = onChange;
    /** @type {Map<string, Entry>} */
    this.entries = new Map();
    /** @type {string[]} Escapes waiting to be written before the next frame */
    this.pending = [];
    this.cacheDir = cacheDir();
  }

  /**
   * Get an image for layout. Starts loading it on first request.
   * @param {string} src
   * @param {number} maxColumns
   * @param {number} maxRows
   * @returns {ImageInfo}
   */
  get(src, maxColumns, maxRows) {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(src) && !src.startsWith('file://')) {
      return { state: 'missing', reason: 'remote images are not shown' };
    }

    const path = this.resolve(src);
    let entry = this.entries.get(path);
    if (!entry) {
      entry = { state: 'loading', id: newImageId(), png: null, size: null, sent: null, reason: '' };
      this.entries.set(path, entry);
      this.load(path, /** @type {Entry} */ (entry));
    }

    if (entry.state === 'loading') return { state: 'loading' };
    if (entry.state === 'missing' || !entry.png || !entry.size) {
      return { state: 'missing', reason: entry.reason || 'could not load' };
    }

    const { columns, rows } = imageCells(entry.size, this.cell, { columns: maxColumns, rows: maxRows });
    if (!entry.sent || entry.sent.columns !== columns || entry.sent.rows !== rows) {
      this.pending.push(transmitImage(entry.png, { id: entry.id, columns, rows }));
      entry.sent = { columns, rows };
    }
    return { state: 'ready', id: entry.id, columns, rows };
  }

  /**
   * Take the escapes that must be written before drawing (image transmissions).
   * @returns {string}
   */
  flush() {
    const out = this.pending.join('');
    this.pending = [];
    return out;
  }

  /**
   * Forget images whose files changed, so they load again on next request.
   */
  refresh() {
    for (const [path, entry] of this.entries) {
      if (entry.state === 'loading') continue;
      const stamp = fileStamp(path);
      if (stamp !== entry.stamp) {
        if (entry.sent) this.pending.push(deleteImage(entry.id));
        this.entries.delete(path);
      }
    }
  }

  /**
   * Send every image again on next layout (e.g. if the terminal lost them).
   */
  resend() {
    for (const entry of this.entries.values()) entry.sent = null;
  }

  /**
   * Escapes that delete every image this store sent.
   * @returns {string}
   */
  release() {
    return [...this.entries.values()]
      .filter(entry => entry.sent)
      .map(entry => deleteImage(entry.id))
      .join('');
  }

  /** @param {string} src */
  resolve(src) {
    let path = src.replace(/^file:\/\//, '');
    try { path = decodeURI(path); } catch { /* keep as written */ }
    if (path.startsWith('~/')) path = join(homedir(), path.slice(2));
    return isAbsolute(path) ? path : resolve(this.baseDir, path);
  }

  /**
   * @param {string} path
   * @param {Entry} entry
   */
  async load(path, entry) {
    try {
      const stamp = fileStamp(path);
      if (!stamp) {
        Object.assign(entry, { state: 'missing', reason: 'file not found' });
        return;
      }
      entry.stamp = stamp;

      const png = await toPng(path, join(this.cacheDir, hash(stamp) + '.png'));
      const size = png && pngSize(png);
      if (!png || !size) {
        Object.assign(entry, { state: 'missing', reason: 'could not convert to PNG' });
        return;
      }
      Object.assign(entry, { state: 'ready', png, size });
    } catch (error) {
      Object.assign(entry, { state: 'missing', reason: String(/** @type {Error} */ (error).message || error) });
    } finally {
      this.onChange();
    }
  }
}

/**
 * @typedef {Object} Entry
 * @property {'loading' | 'ready' | 'missing'} state
 * @property {number} id
 * @property {Uint8Array | null} png
 * @property {{width: number, height: number} | null} size
 * @property {{columns: number, rows: number} | null} sent
 * @property {string} reason
 * @property {string} [stamp]
 */

/**
 * Convert an image to a PNG no larger than MAX_PIXELS, using the cache when it
 * has one. Small PNGs are used as they are.
 * @param {string} path
 * @param {string} cached
 * @returns {Promise<Uint8Array | null>}
 */
async function toPng(path, cached) {
  if (existsSync(cached)) return readFileSync(cached);

  const original = readFileSync(path);
  const size = pngSize(original);
  if (size && Math.max(size.width, size.height) <= MAX_PIXELS) return original;

  // ImageMagick applies EXIF orientation; sips (macOS) is the fallback
  const commands = [
    ['magick', path, '-auto-orient', '-resize', `${MAX_PIXELS}x${MAX_PIXELS}>`, `png:${cached}`],
    ['sips', '-s', 'format', 'png', '-Z', String(MAX_PIXELS), path, '--out', cached],
  ];
  for (const command of commands) {
    if (!Bun.which(command[0])) continue;
    const proc = Bun.spawn(command, { stdout: 'ignore', stderr: 'ignore' });
    if ((await proc.exited) === 0 && existsSync(cached)) return readFileSync(cached);
  }
  return null;
}

/**
 * Identify a file version (path, size and modification time).
 * @param {string} path
 * @returns {string}
 */
function fileStamp(path) {
  try {
    const stat = statSync(path);
    return stat.isFile() ? `${path}\0${stat.size}\0${stat.mtimeMs}` : '';
  } catch {
    return '';
  }
}

/** @param {string} text */
function hash(text) {
  return createHash('sha1').update(text).update(String(MAX_PIXELS)).digest('hex');
}

/** A random image id in 24 bits, so placeholders need no third diacritic. */
function newImageId() {
  return 1 + Math.floor(Math.random() * 0xfffffe);
}

/** @returns {string} */
function cacheDir() {
  const base = process.env.XDG_CACHE_HOME
    || (process.platform === 'darwin' ? join(homedir(), 'Library', 'Caches') : join(homedir(), '.cache'));
  const dir = join(base, 'notula', 'images');
  mkdirSync(dir, { recursive: true });
  return dir;
}
