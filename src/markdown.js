// @ts-check

/**
 * A Markdown parser for notes: CommonMark's block structure, plus the GitHub
 * extensions notes use (tables, task lists) and YAML front matter.
 *
 * Blocks: front matter, ATX and setext headings, paragraphs (with hard breaks),
 * fenced and indented code, HTML blocks, block quotes, bullet/ordered/task
 * lists (nested), thematic breaks, images on a line of their own, tables, and
 * link reference definitions (collected for the inline renderer).
 *
 * Inline formatting is parsed separately, at render time (see inline.js).
 */

/**
 * @typedef {({ type: 'heading', level: number, text: string }
 *   | { type: 'paragraph', text: string }
 *   | { type: 'code', lang: string, lines: string[] }
 *   | { type: 'html', lines: string[] }
 *   | { type: 'frontmatter', lines: string[] }
 *   | { type: 'quote', blocks: Block[] }
 *   | { type: 'list', ordered: boolean, start: number, items: ListItem[] }
 *   | { type: 'rule' }
 *   | { type: 'image', alt: string, src: string }
 *   | { type: 'table', align: Align[], header: string[], rows: string[][] }
 * } & { line?: number }} Block - `line`: the 0-based line the block starts on,
 *   in the document for top-level blocks (used to scroll to a source line)
 *
 * @typedef {{ task: boolean | null, blocks: Block[] }} ListItem
 * @typedef {'left' | 'center' | 'right' | null} Align
 * @typedef {{ url: string, title?: string }} Reference
 * @typedef {Map<string, Reference>} References - Normalised label → URL and title
 */

const FENCE = /^( {0,3})(`{3,}|~{3,})\s*([^`\s]*)[^`]*$/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}> ?/;
const LIST_ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])( {1,4}|[ \t]*$)/;
const IMAGE_LINE = /^ {0,3}!\[([^\]]*)\]\(\s*(?:<([^>]+)>|([^)\s]+))(?:\s+["'(][^)]*["')])?\s*\)\s*$/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const REFERENCE = /^ {0,3}\[((?:[^\]\\]|\\.)+)\]:[ \t]*(?:<([^>]*)>|(\S+))(?:[ \t]+(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|\(((?:[^()\\]|\\.)*)\)))?[ \t]*$/;
const HTML_BLOCK = /^ {0,3}(?:<!--|<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^>]*)?\/?>\s*$|<\/?(?:address|article|aside|blockquote|body|center|details|dialog|div|dl|figure|footer|form|h[1-6]|header|hr|html|iframe|li|main|nav|ol|p|pre|section|summary|table|tbody|td|th|thead|tr|ul|script|style)(?:[\s/>]|$))/i;

/**
 * Parse a Markdown document into blocks and its link reference definitions.
 * @param {string} source
 * @returns {{ blocks: Block[], refs: References }}
 */
export function parseDocument(source) {
  const lines = sanitize(source).replace(/\r\n?/g, '\n').split('\n');
  /** @type {References} */
  const refs = new Map();
  /** @type {Block[]} */
  const blocks = [];
  let start = 0;

  // YAML front matter: only at the very top
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1);
    if (end > 0) {
      blocks.push({ type: 'frontmatter', lines: lines.slice(1, end), line: 0 });
      start = end + 1;
    }
  }

  return { blocks: blocks.concat(parseBlocks(lines.slice(start), refs, start)), refs };
}

/**
 * Parse a Markdown document into blocks.
 * @param {string} source
 * @returns {Block[]}
 */
export function parse(source) {
  return parseDocument(source).blocks;
}

/**
 * Normalise a reference label: case-insensitive, whitespace collapsed.
 * @param {string} label
 * @returns {string}
 */
export function normalizeLabel(label) {
  return label.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Replace control characters (including ESC) so a note can't send escape
 * sequences to the terminal. Tabs and newlines are kept.
 * @param {string} text
 * @returns {string}
 */
function sanitize(text) {
  return text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, ch =>
    String.fromCodePoint(0x2400 + (ch.charCodeAt(0) === 0x7f ? 0x21 : ch.charCodeAt(0) & 0x1f))
  );
}

/**
 * @param {string[]} lines
 * @param {References} refs
 * @param {number} [base] - Line number of lines[0], for each block's `line`
 * @returns {Block[]}
 */
function parseBlocks(lines, refs, base = 0) {
  /** @type {Block[]} */
  const blocks = [];
  let i = 0;
  let begin = 0;
  const add = (/** @type {Block} */ block) => { block.line = base + begin; blocks.push(block); };

  while (i < lines.length) {
    const line = lines[i];
    begin = i;

    if (isBlank(line)) {
      i++;
      continue;
    }

    // Indented code (can't interrupt a paragraph, so it's checked at block start)
    if (indentOf(line) >= 4) {
      const code = [];
      while (i < lines.length && (isBlank(lines[i]) || indentOf(lines[i]) >= 4)) {
        code.push(stripIndent(lines[i], 4));
        i++;
      }
      while (code.length > 0 && isBlank(code[code.length - 1])) code.pop();
      add({ type: 'code', lang: '', lines: code });
      continue;
    }

    // Fenced code
    const fence = FENCE.exec(line);
    if (fence) {
      const [, indent, marker, lang] = fence;
      const close = new RegExp(`^ {0,3}${marker[0] === '`' ? '`' : '~'}{${marker.length},}\\s*$`);
      const code = [];
      i++;
      while (i < lines.length && !close.test(lines[i])) {
        code.push(stripIndent(lines[i], indent.length));
        i++;
      }
      i++; // closing fence (or end of document)
      add({ type: 'code', lang, lines: code });
      continue;
    }

    // ATX heading
    const heading = HEADING.exec(line);
    if (heading) {
      add({ type: 'heading', level: heading[1].length, text: heading[2] ?? '' });
      i++;
      continue;
    }

    // Thematic break (before lists: "* * *" is a break, not an item)
    if (RULE.test(line)) {
      add({ type: 'rule' });
      i++;
      continue;
    }

    // HTML block: runs to the next blank line
    if (HTML_BLOCK.test(line)) {
      const html = [];
      while (i < lines.length && !isBlank(lines[i])) {
        html.push(lines[i]);
        i++;
      }
      add({ type: 'html', lines: html });
      continue;
    }

    // Block quote: consecutive '>' lines, plus lazy continuation lines
    if (QUOTE.test(line)) {
      const inner = [];
      while (i < lines.length && !isBlank(lines[i]) && (QUOTE.test(lines[i]) || !startsBlock(lines[i]))) {
        inner.push(lines[i].replace(QUOTE, ''));
        i++;
      }
      add({ type: 'quote', blocks: parseBlocks(inner, refs) });
      continue;
    }

    // List
    if (LIST_ITEM.test(line)) {
      const [list, next] = parseList(lines, i, refs);
      add(list);
      i = next;
      continue;
    }

    // Image on a line of its own
    const image = IMAGE_LINE.exec(line);
    if (image) {
      add({ type: 'image', alt: image[1], src: image[2] ?? image[3] });
      i++;
      continue;
    }

    // Table: a row with pipes followed by a delimiter row
    if (line.includes('|') && i + 1 < lines.length && TABLE_SEPARATOR.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      const header = splitRow(line);
      const align = splitRow(lines[i + 1]).map(cell => {
        const left = cell.startsWith(':');
        const right = cell.endsWith(':');
        return left && right ? 'center' : right ? 'right' : left ? 'left' : null;
      });
      const rows = [];
      i += 2;
      while (i < lines.length && !isBlank(lines[i]) && !startsBlock(lines[i])) {
        rows.push(splitRow(lines[i]));
        i++;
      }
      add({ type: 'table', align: /** @type {Align[]} */ (align), header, rows });
      continue;
    }

    // Link reference definitions (only where a paragraph could start)
    const reference = REFERENCE.exec(line);
    if (reference) {
      const label = normalizeLabel(reference[1]);
      const title = reference[4] ?? reference[5] ?? reference[6];
      if (!refs.has(label)) refs.set(label, { url: reference[2] ?? reference[3], title });
      i++;
      continue;
    }

    // Paragraph, which may turn out to be a setext heading
    const text = [];
    let setext = 0;
    while (i < lines.length && !isBlank(lines[i])) {
      if (text.length > 0) {
        const underline = SETEXT.exec(lines[i]);
        if (underline) {
          setext = underline[1][0] === '=' ? 1 : 2;
          i++;
          break;
        }
        if (startsBlock(lines[i])) break;
      }
      text.push(lines[i]);
      i++;
    }
    if (setext) {
      add({ type: 'heading', level: setext, text: text.map(l => l.trim()).join(' ') });
    } else {
      add({ type: 'paragraph', text: joinParagraph(text) });
    }
  }

  return blocks;
}

/**
 * Parse a list starting at `start`.
 * @param {string[]} lines
 * @param {number} start
 * @param {References} refs
 * @returns {[Block, number]} the list and the index after it
 */
function parseList(lines, start, refs) {
  const first = /** @type {RegExpExecArray} */ (LIST_ITEM.exec(lines[start]));
  const ordered = /\d/.test(first[2]);
  const delimiter = first[2].slice(-1);
  const startNumber = ordered ? parseInt(first[2], 10) : 1;

  /** @type {ListItem[]} */
  const items = [];
  let i = start;

  while (i < lines.length) {
    const match = LIST_ITEM.exec(lines[i]);
    if (!match || RULE.test(lines[i])) break;
    const isOrdered = /\d/.test(match[2]);
    if (isOrdered !== ordered || match[2].slice(-1) !== delimiter) break;

    // Content starts after the marker; more than 4 spaces means indented code, so use 1
    const spaces = match[3].length;
    const contentIndent = match[1].length + match[2].length + (spaces > 0 && spaces <= 4 ? spaces : 1);
    const content = [lines[i].slice(match[0].length)];
    i++;

    // Following lines belong to the item while they're indented to its content,
    // blank, or lazy continuations of its paragraph.
    while (i < lines.length) {
      const line = lines[i];
      if (isBlank(line)) {
        // A blank line ends the item unless the next non-blank line is indented
        let next = i + 1;
        while (next < lines.length && isBlank(lines[next])) next++;
        if (next < lines.length && indentOf(lines[next]) >= contentIndent) {
          content.push('');
          i++;
          continue;
        }
        break;
      }
      if (indentOf(line) >= contentIndent) {
        content.push(stripIndent(line, contentIndent));
        i++;
        continue;
      }
      if (!startsBlock(line) && !isBlank(content[content.length - 1])) {
        content.push(line.trim()); // lazy continuation
        i++;
        continue;
      }
      break;
    }

    // Task list marker
    let task = null;
    const taskMatch = /^\[([ xX])\][ \t]+/.exec(content[0]);
    if (taskMatch) {
      task = taskMatch[1] !== ' ';
      content[0] = content[0].slice(taskMatch[0].length);
    }

    items.push({ task, blocks: parseBlocks(content, refs) });

    // Blank lines between items of the same list don't end it
    let next = i;
    while (next < lines.length && isBlank(lines[next])) next++;
    if (next > i && next < lines.length && LIST_ITEM.test(lines[next]) && indentOf(lines[next]) < contentIndent) {
      i = next;
    }
  }

  return [{ type: 'list', ordered, start: startNumber, items }, i];
}

/**
 * Split a table row into cells: outer pipes are optional, `\|` is a literal pipe.
 * @param {string} line
 * @returns {string[]}
 */
function splitRow(line) {
  let row = line.trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1);
  return row.split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'));
}

/**
 * Whether a line starts a block that interrupts a paragraph.
 * @param {string} line
 * @returns {boolean}
 */
function startsBlock(line) {
  return FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line)
    || LIST_ITEM.test(line) || IMAGE_LINE.test(line) || HTML_BLOCK.test(line);
}

/**
 * Join paragraph lines: soft breaks become spaces; two trailing spaces or a
 * trailing backslash make a hard break.
 * @param {string[]} lines
 * @returns {string}
 */
function joinParagraph(lines) {
  let text = '';
  lines.forEach((line, index) => {
    const last = index === lines.length - 1;
    const trimmed = line.trim();
    if (last) {
      text += trimmed.replace(/\\$/, '');
    } else if (/ {2,}$/.test(line) || /\\$/.test(trimmed)) {
      text += trimmed.replace(/\\$/, '') + '\n';
    } else {
      text += trimmed + ' ';
    }
  });
  return text;
}

/** @param {string} line */
function isBlank(line) {
  return line.trim() === '';
}

/** @param {string} line */
function indentOf(line) {
  let width = 0;
  for (const ch of line) {
    if (ch === ' ') width++;
    else if (ch === '\t') width += 4 - (width % 4);
    else break;
  }
  return width;
}

/**
 * Remove up to `count` columns of leading indentation.
 * @param {string} line
 * @param {number} count
 */
function stripIndent(line, count) {
  let width = 0;
  let index = 0;
  while (index < line.length && width < count) {
    if (line[index] === ' ') width++;
    else if (line[index] === '\t') width += 4 - (width % 4);
    else break;
    index++;
  }
  return line.slice(index);
}
