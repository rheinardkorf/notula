// @ts-check

import { describe, it, expect, afterEach } from 'bun:test';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripAnsi, stringWidth } from '@yowazi/singi';
import { parseDocument } from './markdown.js';
import { layout, createTheme, rowForSourceLine } from './layout.js';
import { loadConfig, parseColor, DEFAULT_STYLE } from './style.js';

/** A glamour style like the Catppuccin one, trimmed to what the tests check. */
const STYLE = {
  document: { block_prefix: '\n', block_suffix: '\n', margin: 2 },
  block_quote: { indent: 1, indent_token: '│ ' },
  heading: { bold: true },
  h1: { prefix: '▓▓▓ ', suffix: ' ' },
  h2: { prefix: '▓▓▓▓ ' },
  hr: { format: '\n--------\n' },
  item: { block_prefix: '• ' },
  enumeration: { block_prefix: '. ' },
  task: { ticked: '[✓] ', unticked: '[ ] ' },
  image_text: { format: 'Image: {{.text}} →' },
  code: { prefix: ' ', suffix: ' ' },
  code_block: { margin: 2 },
  table: { center_separator: '┼', column_separator: '│', row_separator: '─' },
};

/**
 * @param {string} markdown
 * @param {{ width?: number, style?: any, expandLinks?: boolean }} [options]
 */
function render(markdown, options = {}) {
  const { blocks, refs } = parseDocument(markdown);
  const lines = layout(blocks, {
    theme: createTheme(options.style ?? STYLE, { expandLinks: options.expandLinks }),
    refs,
    width: options.width ?? 40,
    maxImageRows: 10,
    image: () => ({ state: 'missing', reason: 'not found' }),
  });
  return lines.map(line => stripAnsi(line.text).replace(/\s+$/, ''));
}

describe('rowForSourceLine', () => {
  // Rows: 0 blank, 1 "▓▓▓ Title", 2 blank, 3-5 the wrapped paragraph, 6 blank, 7 code, 8 blank
  const source = '# Title\n\none two three four five six seven eight nine ten eleven\nmore words here\n\n```\nx\n```';
  const { blocks, refs } = parseDocument(source);
  const lines = layout(blocks, {
    theme: createTheme(STYLE), refs, width: 20, maxImageRows: 10,
    image: () => ({ state: 'missing', reason: 'not found' }),
  });
  const total = source.split('\n').length;
  const at = (/** @type {number} */ line) => stripAnsi(lines[rowForSourceLine(blocks, lines, line, total)].text).trim();

  it('puts a block\'s first row at the top for its first line', () => {
    expect(at(0)).toBe('▓▓▓ Title');
    expect(at(2)).toStartWith('one two');
    expect(at(5)).toBe('x');
  });

  it('moves through a block in proportion, and blank lines belong to the block above', () => {
    expect(rowForSourceLine(blocks, lines, 3, total)).toBeGreaterThan(rowForSourceLine(blocks, lines, 2, total));
    expect(at(1)).toBe('▓▓▓ Title');
  });

  it('starts at the top for an empty document', () => {
    expect(rowForSourceLine([], [], 10, 0)).toBe(0);
  });
});

describe('layout with a glamour style', () => {
  it('adds the document blank lines and heading prefixes', () => {
    expect(render('# One\n\nSub\n---')).toEqual(['', '▓▓▓ One', '', '▓▓▓▓ Sub', '']);
  });

  it('uses the style markers for lists, ordered lists and tasks', () => {
    expect(render('- a\n  - b\n\n3. c\n\n- [x] done\n- [ ] open')).toEqual([
      '', '• a', '  • b', '', '3. c', '', '[✓] done', '[ ] open', '',
    ]);
  });

  it('uses the hr format and quote token', () => {
    expect(render('***\n\n> q')).toEqual(['', '--------', '', '│ q', '']);
  });

  it('indents code blocks by the code_block margin and pads inline code', () => {
    expect(render('    x = 1\n\nuse `y`')).toEqual(['', '  x = 1', '', 'use  y', '']);
  });

  it('shows link URLs only when asked', () => {
    expect(render('[a](https://x.dev)')).toEqual(['', 'a', '']);
    expect(render('[a](https://x.dev)', { expandLinks: true })).toEqual(['', 'a (https://x.dev)', '']);
  });

  it('shows a link title in place of its text', () => {
    expect(render('[a](https://x.dev "Title")', { expandLinks: true })).toEqual(['', 'Title (https://x.dev)', '']);
    expect(render('[a](https://x.dev "Title")')).toEqual(['', 'Title', '']);
    expect(render('[a][r]\n\n[r]: https://x.dev "Ref"', { expandLinks: true })).toEqual(['', 'Ref (https://x.dev)', '']);
    expect(render('<https://x.dev>', { expandLinks: true })).toEqual(['', 'https://x.dev', '']);
  });

  it('formats missing images with image_text', () => {
    expect(render('![cat](cat.png)')).toEqual(['', 'Image: cat → cat.png (not found)', '']);
  });

  it('renders HTML blocks as their text', () => {
    expect(render('<div>\nHi &amp; <b>bye</b>\n</div>')).toEqual(['', 'Hi & bye', '']);
  });

  it('draws tables with aligned columns', () => {
    expect(render('| a | bb |\n|---|---:|\n| ccc | 1 |')).toEqual([
      '', ' a   │ bb', '─────┼────', ' ccc │  1', '',
    ]);
  });

  it('shrinks and wraps wide tables to fit', () => {
    const lines = render('| a | b |\n|---|---|\n| one two three four | five six seven eight |', { width: 24 });
    for (const line of lines) expect(stringWidth(line)).toBeLessThanOrEqual(24);
    expect(lines.length).toBeGreaterThan(5);
  });

  it('falls back to the built-in style', () => {
    expect(render('## Two', { style: DEFAULT_STYLE })).toEqual(['', '## Two', '']);
  });
});

describe('style config', () => {
  /** @type {string} */
  let dir;
  const saved = process.env.XDG_CONFIG_HOME;
  afterEach(() => {
    process.env.XDG_CONFIG_HOME = saved;
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  function configure(/** @type {object | null} */ config, /** @type {object} */ style = {}) {
    dir = mkdtempSync(join(tmpdir(), 'notula-test-'));
    mkdirSync(join(dir, 'notula'));
    if (config) writeFileSync(join(dir, 'notula', 'config.json'), JSON.stringify(config));
    writeFileSync(join(dir, 'notula', 'mine.json'), JSON.stringify(style));
    process.env.XDG_CONFIG_HOME = dir;
  }

  it('uses the built-in style without a config file', () => {
    configure(null);
    const config = loadConfig([]);
    expect(config.style).toBe(DEFAULT_STYLE);
    expect(config.expandLinks).toBe(true);
    expect(config.warnings).toEqual([]);
  });

  it('reads the style relative to the config folder, and expand_links', () => {
    configure({ style: 'mine.json', expand_links: false }, { h1: { prefix: '> ' } });
    const config = loadConfig([]);
    expect(config.style).toEqual({ h1: { prefix: '> ' } });
    expect(config.expandLinks).toBe(false);
  });

  it('lets flags override the config and removes them from the arguments', () => {
    configure({ style: 'mine.json', expand_links: false });
    const args = ['--expand-links', 'note.md', '--style', 'dark'];
    const config = loadConfig(args);
    expect(args).toEqual(['note.md']);
    expect(config.expandLinks).toBe(true);
    const off = ['--no-expand-links', 'note.md'];
    expect(loadConfig(off).expandLinks).toBe(false);
    expect(off).toEqual(['note.md']);
    expect(config.style).toBe(DEFAULT_STYLE);
  });

  it('warns about a style it cannot read and keeps going', () => {
    configure({ style: 'missing.json' });
    const config = loadConfig([]);
    expect(config.style).toBe(DEFAULT_STYLE);
    expect(config.warnings[0]).toContain('missing.json');
  });

  it('parses hex and xterm-256 colours', () => {
    expect(parseColor('#f38ba8')).toEqual([243, 139, 168]);
    expect(parseColor('#abc')).toEqual([170, 187, 204]);
    expect(parseColor('63')).toEqual([95, 95, 255]);
    expect(parseColor('240')).toEqual([88, 88, 88]);
    expect(parseColor('nope')).toBeNull();
  });
});
