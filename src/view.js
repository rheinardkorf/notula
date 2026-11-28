#!/usr/bin/env bun
// @ts-check

/**
 * notula-view [--no-expand-links] [--style <file>] <file>: a Markdown viewer for
 * the preview pane.
 *
 * Renders the note with images (kitty Unicode placeholders, so it works inside
 * tmux), reloads when the file changes while keeping the scroll position,
 * follows appends when you're at the end, and re-wraps on resize.
 *
 * Keys (glow-compatible, so tmux send-keys from the editor side keeps working):
 *   j/k, ↓/↑, Enter     line down/up      d/u, Ctrl-D/U    half page
 *   Space, f, PgDn      page down         b, PgUp          page up
 *   g, Home / G, End    top / bottom      r                reload
 *   q, Ctrl-C           quit              mouse wheel      scroll
 *   :<n> Enter          show source line n at the top (the editor sends this
 *                       to keep the preview in step with its scrolling)
 *
 * Styling and options come from $XDG_CONFIG_HOME/notula/config.json (see style.js).
 */

import { readFileSync, watch, statSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import {
  setRawMode, setNormalMode, getTerminalSize, createKeyDecoder, queryCellSize,
  altScreenEnable, altScreenDisable, hideCursor, showCursor, cursorPos,
  eraseToEndOfLine, stringWidth, sliceWidth,
} from '@yowazi/singi';
import { Style } from '@yowazi/rangi';
import { parseDocument } from './markdown.js';
import { layout, createTheme, rowForSourceLine } from './layout.js';
import { ImageStore } from './images.js';
import { loadConfig } from './style.js';

/** @typedef {import('./layout.js').Line} Line */

const FALLBACK_CELL = { width: 10, height: 20 };
const status = new Style().foreground('secondary');
const warning = new Style().foreground('warning');

const args = process.argv.slice(2);
const config = loadConfig(args);
const theme = createTheme(config.style, { expandLinks: config.expandLinks });
const MARGIN = theme.margin;

const file = args[0] ? resolve(args[0]) : '';
if (!file) {
  console.error('usage: notula-view [--no-expand-links] [--style <file>] <file.md>');
  process.exit(2);
}
if (!fileExists(file)) {
  console.error(`notula-view: no such file: ${file}`);
  process.exit(1);
}

// Ask for the cell size before taking over input: the reply arrives on stdin.
const cell = (await queryCellSize()) ?? FALLBACK_CELL;

let size = getTerminalSize();
let source = '';
/** @type {import('./markdown.js').Block[]} */
let blocks = [];
/** @type {import('./markdown.js').References} */
let refs = new Map();
/** @type {Line[]} */
let lines = [];
let offset = 0;
let drawScheduled = false;

const images = new ImageStore({
  baseDir: dirname(file),
  cell,
  onChange: () => relayout(),
});

const decoder = createKeyDecoder();
/** Digits typed after ':', or null when no ':<n>' command is being typed. */
/** @type {string | null} */
let lineCommand = null;

setRawMode({
  capabilities: { bracketedPaste: false, focusEvents: false, mouseReporting: true },
  onResize: () => {
    size = getTerminalSize();
    relayout({ keepAnchor: true });
  },
  onSignal: () => quit(),
});
process.stdout.write(altScreenEnable() + hideCursor());
process.on('exit', restoreTerminal);

load();
watchFile();

process.stdin.on('data', chunk => {
  for (const event of decoder.push(chunk)) {
    if (event.type === 'mouse') {
      if (event.button === 'scroll') scrollBy(event.action === 'up' ? -3 : 3);
      continue;
    }
    if (event.type !== 'key') continue;
    const key = event.ctrl && event.key.length === 1 ? `ctrl-${event.key}` : event.key;
    if (lineCommand !== null) {
      if (/^[0-9]$/.test(key)) { lineCommand += key; continue; }
      if (key === 'enter' && lineCommand) scrollToSourceLine(Number(lineCommand));
      const ended = key === 'enter' || key === 'escape';
      lineCommand = null;
      if (ended) continue;
    } else if (key === ':') {
      lineCommand = '';
      continue;
    }
    handleKey(key);
  }
});

// ============================================================
// Content
// ============================================================

/** Read the file and lay it out, keeping the scroll position. */
function load() {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return; // mid-save (renamed away); the watcher will fire again
  }
  if (text === source && lines.length > 0) return;

  const wasAtEnd = lines.length > 0 && offset >= maxOffset();
  source = text;
  ({ blocks, refs } = parseDocument(source));
  images.refresh();
  relayout();
  if (wasAtEnd) offset = maxOffset();
  draw();
}

/**
 * Lay the blocks out again (after loading, resizing or an image arriving).
 * @param {{keepAnchor?: boolean}} [options]
 */
function relayout(options = {}) {
  const anchor = options.keepAnchor ? anchorAt(offset) : null;
  const width = Math.max(10, size.width - MARGIN * 2);

  lines = layout(blocks, {
    theme,
    refs,
    width,
    maxImageRows: Math.max(3, Math.min(24, viewHeight() - 2)),
    image: (src, maxColumns, maxRows) => images.get(src, maxColumns, maxRows),
  });

  if (anchor) {
    const first = lines.findIndex(line => line.anchor === anchor.block);
    if (first !== -1) offset = first + Math.min(anchor.within, countAnchor(anchor.block) - 1);
  }
  offset = clamp(offset);
  scheduleDraw();
}

/**
 * Which block (and how far into it) is at the top of the view.
 * @param {number} index
 */
function anchorAt(index) {
  const line = lines[index];
  if (!line) return null;
  const first = lines.findIndex(l => l.anchor === line.anchor);
  return { block: line.anchor, within: index - first };
}

/** @param {number} block */
function countAnchor(block) {
  return lines.filter(line => line.anchor === block).length;
}

/** Reload when the file changes, including saves that replace it. */
function watchFile() {
  let stamp = fileStamp();
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const check = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const next = fileStamp();
      if (next && next !== stamp) {
        stamp = next;
        load();
      }
    }, 40);
  };

  // Watch the folder, not the file: editors often save by renaming a new file
  // over the old one, which a file watch would lose.
  try {
    watch(dirname(file), (_event, name) => {
      if (!name || name === basename(file)) check();
    });
  } catch { /* fall back to polling only */ }
  setInterval(check, 1000);
}

// ============================================================
// Drawing
// ============================================================

function viewHeight() {
  return Math.max(1, size.height - 1);
}

function maxOffset() {
  return Math.max(0, lines.length - viewHeight());
}

/** @param {number} value */
function clamp(value) {
  return Math.max(0, Math.min(value, maxOffset()));
}

function scheduleDraw() {
  if (drawScheduled) return;
  drawScheduled = true;
  queueMicrotask(() => {
    drawScheduled = false;
    draw();
  });
}

function draw() {
  const height = viewHeight();
  const pad = ' '.repeat(MARGIN);
  let frame = images.flush() + '\x1b[?2026h';

  for (let row = 0; row < height; row++) {
    const line = lines[offset + row];
    frame += cursorPos(row + 1, 1) + (line ? pad + line.text : '') + eraseToEndOfLine();
  }

  const name = basename(file);
  const position = lines.length <= height ? 'All'
    : offset === 0 ? 'Top'
    : offset >= maxOffset() ? 'Bot'
    : `${Math.round((offset / maxOffset()) * 100)}%`;
  const room = Math.max(0, size.width - MARGIN * 2 - stringWidth(position) - 1);
  const problem = config.warnings[0] ? `  ⚠ ${config.warnings[0]}` : '';
  const left = sliceWidth(name + problem, room);
  const gap = ' '.repeat(Math.max(1, size.width - MARGIN * 2 - stringWidth(left) - stringWidth(position)));
  const leftStyled = problem && left.length > name.length
    ? status.render(name) + warning.render(left.slice(name.length))
    : status.render(left);
  frame += cursorPos(size.height, 1) + pad + leftStyled + status.render(gap + position) + eraseToEndOfLine();

  process.stdout.write(frame + '\x1b[?2026l');
}

// ============================================================
// Input
// ============================================================

/** @param {string} key */
function handleKey(key) {
  const half = Math.max(1, Math.floor(viewHeight() / 2));
  const page = Math.max(1, viewHeight() - 1);

  switch (key) {
    case 'j': case 'down': case 'enter': case 'ctrl-e': scrollBy(1); break;
    case 'k': case 'up': case 'ctrl-y': scrollBy(-1); break;
    case 'd': case 'ctrl-d': scrollBy(half); break;
    case 'u': case 'ctrl-u': scrollBy(-half); break;
    case ' ': case 'f': case 'pagedown': case 'ctrl-f': scrollBy(page); break;
    case 'b': case 'pageup': case 'ctrl-b': scrollBy(-page); break;
    case 'g': case 'home': scrollTo(0); break;
    case 'G': case 'end': scrollTo(maxOffset()); break;
    case 'r': source = ''; images.resend(); load(); break;
    case 'q': case 'ctrl-c': quit(); break;
  }
}

/**
 * Show source line `n` (1-based) at the top.
 * @param {number} n
 */
function scrollToSourceLine(n) {
  scrollTo(rowForSourceLine(blocks, lines, n - 1, source.split('\n').length));
}

/** @param {number} delta */
function scrollBy(delta) {
  scrollTo(offset + delta);
}

/** @param {number} value */
function scrollTo(value) {
  const next = clamp(value);
  if (next !== offset) {
    offset = next;
    scheduleDraw();
  }
}

// ============================================================
// Lifecycle
// ============================================================

let restored = false;
function restoreTerminal() {
  if (restored) return;
  restored = true;
  process.stdout.write(images.release() + altScreenDisable() + showCursor());
  setNormalMode();
}

function quit() {
  restoreTerminal();
  process.exit(0);
}

/** @param {string} path */
function fileExists(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function fileStamp() {
  try {
    const stat = statSync(file);
    return `${stat.size}:${stat.mtimeMs}:${stat.ino}`;
  } catch {
    return '';
  }
}
