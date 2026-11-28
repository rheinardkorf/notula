#!/usr/bin/env bun
// @ts-check

/**
 * Helpers for libexec/notula-image (the image picker):
 *
 *   image-tools.js info <file>
 *     A few dim lines of photo info for the picker's preview: date taken and
 *     camera; pixels, file size and exposure; GPS when present. Spotlight
 *     (macOS), else exiftool, else just the file size.
 *
 *   image-tools.js list <notes-dir>  < NUL-separated paths
 *     "<date taken>\t<path>" lines: images already in the notes folder first
 *     (shown as ./...), then the rest (~/...), each group newest first. Dates
 *     come from Spotlight (EXIF capture date, or creation date for
 *     screenshots), asked 500 files at a time; files without one sort by
 *     modification time and show no date.
 *
 *   image-tools.js relpath <file> <note>
 *     <file>'s path relative to <note>'s folder, for the Markdown link.
 */

import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, relative } from 'node:path';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');

/** @param {string[]} command */
function run(command) {
  if (!Bun.which(command[0])) return null;
  const proc = Bun.spawnSync(command, { stdout: 'pipe', stderr: 'ignore' });
  return proc.stdout.toString();
}

/** Spotlight's date format, "2009-09-12 03:22:11 +0000" (UTC). */
function spotlightDate(/** @type {string} */ value) {
  const m = value.match(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) ([+-]\d\d)(\d\d)$/);
  return m ? new Date(`${m[1]}T${m[2]}${m[3]}:${m[4]}`) : null;
}

/** @param {string} file */
function info(file) {
  /** @type {Record<string, string>} */
  const m = {};
  /** @type {Date | null} */
  let date = null;
  const keys = 'ContentCreationDate AcquisitionMake AcquisitionModel PixelWidth PixelHeight ' +
    'ExposureTimeSeconds FNumber ISOSpeed FocalLength Latitude Longitude';
  const mdls = run(['mdls', ...keys.split(' ').flatMap(k => ['-name', `kMDItem${k}`]), file]);
  if (mdls !== null) {
    for (const line of mdls.split('\n')) {
      const at = line.indexOf('=');
      if (at < 0) continue;
      const value = line.slice(at + 1).trim().replace(/^"|"$/g, '');
      if (value && value !== '(null)') m[line.slice(0, at).trim().slice(7)] = value;
    }
    if (m.ContentCreationDate) date = spotlightDate(m.ContentCreationDate);
  } else {
    const out = run(['exiftool', '-json', '-n', '-DateTimeOriginal', '-Make', '-Model',
      '-ImageWidth', '-ImageHeight', '-ExposureTime', '-FNumber', '-ISO', '-FocalLength',
      '-GPSLatitude', '-GPSLongitude', file]);
    if (out !== null) {
      /** @type {Record<string, unknown>} */
      let r = {};
      try { r = JSON.parse(out)[0] ?? {}; } catch {}
      for (const [a, b] of [['Make', 'AcquisitionMake'], ['Model', 'AcquisitionModel'],
        ['ImageWidth', 'PixelWidth'], ['ImageHeight', 'PixelHeight'],
        ['ExposureTime', 'ExposureTimeSeconds'], ['FNumber', 'FNumber'], ['ISO', 'ISOSpeed'],
        ['FocalLength', 'FocalLength'], ['GPSLatitude', 'Latitude'], ['GPSLongitude', 'Longitude']]) {
        if (r[a] != null && r[a] !== '') m[b] = String(r[a]);
      }
      // EXIF dates have no time zone: "2009:09:12 13:22:11", local time.
      const d = String(r.DateTimeOriginal ?? '').match(/^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/);
      if (d) date = new Date(+d[1], +d[2] - 1, +d[3], +d[4], +d[5], +d[6]);
    }
  }

  let camera = m.AcquisitionModel ?? '';
  const make = (m.AcquisitionMake ?? '').split(' ')[0];
  const Make = make.charAt(0).toUpperCase() + make.slice(1).toLowerCase();
  if (make && !camera.toLowerCase().includes(make.toLowerCase())) camera = `${Make} ${camera}`.trim();
  const when = date && !isNaN(+date)
    ? `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}, ${pad(date.getHours())}:${pad(date.getMinutes())}`
    : '';

  const dims = m.PixelWidth && m.PixelHeight ? `${m.PixelWidth}×${m.PixelHeight}` : '';
  const exposure = [];
  if (m.ExposureTimeSeconds) {
    const t = Number(m.ExposureTimeSeconds);
    exposure.push(t > 0 && t < 1 ? `1/${Math.round(1 / t)} s` : `${t} s`);
  }
  if (m.FNumber) exposure.push(`f/${Number(m.FNumber).toFixed(1)}`);
  if (m.ISOSpeed) exposure.push(`ISO ${m.ISOSpeed}`);
  if (m.FocalLength) exposure.push(`${Number(m.FocalLength).toFixed(1)} mm`);

  const join = (/** @type {string[]} */ parts) => parts.filter(Boolean).join(' · ');
  const lines = [join([when, camera]), join([dims, size(statSync(file).size), exposure.join(' ')])];
  if (m.Latitude && m.Longitude) {
    lines.push(`${Number(m.Latitude).toFixed(5)}, ${Number(m.Longitude).toFixed(5)}`);
  }
  for (const line of lines) if (line) console.log(`\x1b[2m${line}\x1b[0m`);
}

/** @param {number} n bytes */
function size(n) {
  for (const unit of ['B', 'KB', 'MB', 'GB']) {
    if (n < 1024 || unit === 'GB') return unit === 'B' || unit === 'KB' ? `${Math.round(n)} ${unit}` : `${n.toFixed(1)} ${unit}`;
    n /= 1024;
  }
}

/** @param {string} notesDir */
async function list(notesDir) {
  const input = await new Response(Bun.stdin.stream()).text();
  const paths = [...new Set(input.split('\0').filter(Boolean))];
  /** @type {(Date | null)[]} */
  const dates = paths.map(() => null);
  if (Bun.which('mdls')) {
    for (let i = 0; i < paths.length; i += 500) {
      const chunk = paths.slice(i, i + 500);
      const out = (run(['mdls', '-name', 'kMDItemContentCreationDate', '-raw', ...chunk]) ?? '').split('\0');
      chunk.forEach((_, j) => { dates[i + j] = spotlightDate(out[j] ?? ''); });
    }
  }
  const notes = notesDir.replace(/\/+$/, '') + '/';
  const home = homedir() + '/';
  const rows = paths.map((path, i) => {
    const date = dates[i];
    let time = date ? date.getTime() : 0;
    if (!date) try { time = statSync(path).mtimeMs; } catch {}
    return { path, date, time, inNotes: path.startsWith(notes) };
  });
  // Notes folder first, then newest first (Array.prototype.sort is stable).
  rows.sort((a, b) => (+b.inNotes - +a.inNotes) || (b.time - a.time));
  const out = rows.map(({ path, date, inNotes }) => {
    const shown = inNotes ? './' + path.slice(notes.length)
      : path.startsWith(home) ? '~/' + path.slice(home.length) : path;
    const day = date ? `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` : '';
    return `${day}\t${shown}\n`;
  });
  await Bun.write(Bun.stdout, out.join(''));
}

const [command, ...args] = process.argv.slice(2);
if (command === 'info') info(args[0]);
else if (command === 'list') await list(args[0]);
else if (command === 'relpath') console.log(relative(dirname(args[1]), args[0]));
else {
  console.error('usage: image-tools.js info <file> | list <notes-dir> | relpath <file> <note>');
  process.exit(2);
}
