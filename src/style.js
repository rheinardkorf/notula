// @ts-check

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { Style } from '@yowazi/rangi';

/**
 * Viewer configuration and styling.
 *
 * Config: $XDG_CONFIG_HOME/notula/config.json (default ~/.config/notula):
 *
 *   {
 *     "style": "catppuccin-mocha.json",   // glamour style file (glow's format),
 *                                         // relative to the config folder or absolute
 *     "expand_links": true                // show URLs after link text (default);
 *                                         // false shows link text only
 *   }
 *
 * Command-line flags override the config: --style <path>, --expand-links,
 * --no-expand-links.
 *
 * Styles use glamour's JSON format, so a glow theme works as is. Supported
 * element keys: document, heading, h1–h6, paragraph, text, block_quote, list,
 * item, enumeration, task, hr, emph, strong, strikethrough, link, link_text,
 * image, image_text, code, code_block (margin, chroma.text), table, html_block,
 * html_span. Supported properties: color, background_color, bold, italic,
 * underline, crossed_out, faint, inverse, prefix, suffix, block_prefix,
 * block_suffix, format, margin, indent, indent_token, level_indent, ticked,
 * unticked, and the table separators.
 */

/**
 * @typedef {Object} Primitive
 * @property {string} [color]
 * @property {string} [background_color]
 * @property {boolean} [bold]
 * @property {boolean} [italic]
 * @property {boolean} [underline]
 * @property {boolean} [crossed_out]
 * @property {boolean} [faint]
 * @property {boolean} [inverse]
 * @property {string} [prefix]
 * @property {string} [suffix]
 * @property {string} [block_prefix]
 * @property {string} [block_suffix]
 * @property {string} [format]
 * @property {number} [margin]
 * @property {number} [indent]
 * @property {string} [indent_token]
 * @property {number} [level_indent]
 * @property {string} [ticked]
 * @property {string} [unticked]
 * @property {string} [center_separator]
 * @property {string} [column_separator]
 * @property {string} [row_separator]
 * @property {Record<string, Primitive>} [chroma]
 */

/** @typedef {Record<string, Primitive>} GlamourStyle */

/**
 * Built-in style, close to glow's default dark theme, used when no style file
 * is configured or it can't be read.
 * @type {GlamourStyle}
 */
export const DEFAULT_STYLE = {
  document: { block_prefix: '\n', block_suffix: '\n', color: '252', margin: 2 },
  block_quote: { indent: 1, indent_token: '│ ' },
  list: { level_indent: 2 },
  heading: { block_suffix: '\n', color: '39', bold: true },
  h1: { prefix: ' ', suffix: ' ', color: '228', background_color: '63', bold: true },
  h2: { prefix: '## ' },
  h3: { prefix: '### ' },
  h4: { prefix: '#### ' },
  h5: { prefix: '##### ' },
  h6: { prefix: '###### ', color: '35', bold: false },
  strikethrough: { crossed_out: true },
  emph: { italic: true },
  strong: { bold: true },
  hr: { color: '240', format: '\n--------\n' },
  item: { block_prefix: '• ' },
  enumeration: { block_prefix: '. ' },
  task: { ticked: '[✓] ', unticked: '[ ] ' },
  link: { color: '30', underline: true },
  link_text: { color: '35', bold: true },
  image: { color: '212', underline: true },
  image_text: { color: '243', format: 'Image: {{.text}} →' },
  code: { prefix: ' ', suffix: ' ', color: '203', background_color: '236' },
  code_block: { color: '244', margin: 2, chroma: { text: { color: '#C4C4C4' } } },
  table: { center_separator: '┼', column_separator: '│', row_separator: '─' },
};

/**
 * @typedef {Object} ViewerConfig
 * @property {GlamourStyle} style
 * @property {boolean} expandLinks
 * @property {string[]} warnings - Problems reading config or style (shown, not fatal)
 */

/**
 * Read the config file and command-line flags.
 * @param {string[]} args - Command-line arguments (flags are removed from it)
 * @returns {ViewerConfig}
 */
export function loadConfig(args) {
  /** @type {string[]} */
  const warnings = [];
  const configDir = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'notula');

  /** @type {{style?: string, expand_links?: boolean}} */
  let config = {};
  try {
    config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf8'));
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') {
      warnings.push(`config.json: ${/** @type {Error} */ (error).message}`);
    }
  }

  let stylePath = config.style ? expandPath(config.style, configDir) : null;
  let expandLinks = config.expand_links !== false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--expand-links' || args[i] === '--expand_links') {
      expandLinks = true;
      args.splice(i--, 1);
    } else if (args[i] === '--no-expand-links' || args[i] === '--no_expand_links') {
      expandLinks = false;
      args.splice(i--, 1);
    } else if (args[i] === '--style' && args[i + 1]) {
      stylePath = expandPath(args[i + 1], process.cwd());
      args.splice(i--, 2);
    }
  }

  let style = DEFAULT_STYLE;
  if (stylePath && stylePath !== 'dark') {
    try {
      style = JSON.parse(readFileSync(stylePath, 'utf8'));
    } catch (error) {
      warnings.push(`style ${stylePath}: ${/** @type {Error} */ (error).message}`);
    }
  }

  return { style, expandLinks, warnings };
}

/**
 * @param {string} path
 * @param {string} base
 */
function expandPath(path, base) {
  if (path === 'dark') return path;
  if (path.startsWith('~/')) return join(homedir(), path.slice(2));
  return isAbsolute(path) ? path : resolve(base, path);
}

// ============================================================
// Applying styles
// ============================================================

/**
 * Merge element styles; later ones win (e.g. heading, then h2).
 * @param {...(Primitive | undefined)} parts
 * @returns {Primitive}
 */
export function merge(...parts) {
  return Object.assign({}, ...parts.filter(Boolean));
}

/**
 * Build a function that applies a primitive's colours and attributes to text.
 * @param {Primitive} primitive
 * @returns {(text: string) => string}
 */
export function styler(primitive) {
  let style = new Style();
  const fg = parseColor(primitive.color);
  const bg = parseColor(primitive.background_color);
  if (fg) style = style.foregroundRGB(...fg);
  if (bg) style = style.backgroundRGB(...bg);
  if (primitive.bold) style = style.bold();
  if (primitive.italic) style = style.italic();
  if (primitive.underline) style = style.underline();
  if (primitive.crossed_out) style = style.strike();
  if (primitive.faint) style = style.dim();
  if (primitive.inverse) style = style.invert();

  const plain = !fg && !bg && !primitive.bold && !primitive.italic && !primitive.underline
    && !primitive.crossed_out && !primitive.faint && !primitive.inverse;
  return plain ? text => text : text => (text === '' ? '' : style.render(text));
}

/**
 * Parse a glamour colour: "#rrggbb", "#rgb" or an xterm-256 index ("212").
 * @param {string | undefined} value
 * @returns {[number, number, number] | null}
 */
export function parseColor(value) {
  if (!value) return null;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (hex) {
    const digits = hex[1].length === 3 ? [...hex[1]].map(d => d + d).join('') : hex[1];
    return [0, 2, 4].map(i => parseInt(digits.slice(i, i + 2), 16));
  }
  const index = Number(value);
  if (Number.isInteger(index) && index >= 0 && index <= 255) return xterm256(index);
  return null;
}

/**
 * xterm-256 palette entry as RGB.
 * @param {number} n
 * @returns {[number, number, number]}
 */
function xterm256(n) {
  const basic = [
    [0, 0, 0], [128, 0, 0], [0, 128, 0], [128, 128, 0], [0, 0, 128], [128, 0, 128], [0, 128, 128], [192, 192, 192],
    [128, 128, 128], [255, 0, 0], [0, 255, 0], [255, 255, 0], [0, 0, 255], [255, 0, 255], [0, 255, 255], [255, 255, 255],
  ];
  if (n < 16) return /** @type {[number, number, number]} */ (basic[n]);
  if (n < 232) {
    const levels = [0, 95, 135, 175, 215, 255];
    const i = n - 16;
    return [levels[Math.floor(i / 36)], levels[Math.floor(i / 6) % 6], levels[i % 6]];
  }
  const gray = 8 + (n - 232) * 10;
  return [gray, gray, gray];
}

/**
 * Lines a block_prefix / block_suffix / hr format adds: "\n" is one line break.
 * @param {string | undefined} text
 * @returns {number} number of blank lines
 */
export function blankLines(text) {
  return text ? (text.match(/\n/g) ?? []).length : 0;
}

/**
 * Fill a glamour format template ("Image: {{.text}} →").
 * @param {string | undefined} format
 * @param {string} text
 * @returns {string}
 */
export function applyFormat(format, text) {
  return format ? format.replace(/\{\{\s*\.text\s*\}\}/g, text) : text;
}

