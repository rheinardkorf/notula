// @ts-check

import { wrap } from '@yowazi/rangi';
import { stringWidth, sliceWidth, padWidth, placeholderLines } from '@yowazi/singi';
import { renderInline } from './inline.js';
import { merge, styler, blankLines, applyFormat } from './style.js';

/**
 * @typedef {import('./markdown.js').Block} Block
 * @typedef {import('./markdown.js').References} References
 * @typedef {import('./inline.js').InlineStyles} InlineStyles
 * @typedef {import('./style.js').GlamourStyle} GlamourStyle
 */

/**
 * One rendered line, tagged with the top-level block it came from (used to keep
 * the scroll position when the width changes).
 * @typedef {{ text: string, anchor: number }} Line
 */

/**
 * What the layout needs to know about an image to draw it.
 * @typedef {{ state: 'ready', id: number, columns: number, rows: number }
 *   | { state: 'loading' }
 *   | { state: 'missing', reason: string }} ImageInfo
 */

/**
 * @typedef {Object} LayoutContext
 * @property {number} width - Columns available for content (inside the margins)
 * @property {number} maxImageRows - Tallest an image may be, in rows
 * @property {(src: string, maxColumns: number, maxRows: number) => ImageInfo} image
 * @property {Theme} theme
 * @property {References} [refs]
 */

/**
 * Everything layout needs from a glamour style, resolved once.
 * @typedef {ReturnType<typeof createTheme>} Theme
 */

/**
 * Resolve a glamour style into render functions.
 * @param {GlamourStyle} style
 * @param {{ expandLinks?: boolean }} [options]
 */
export function createTheme(style, options = {}) {
  const s = (/** @type {string} */ key) => style[key] ?? {};
  const linkStyle = styler(s('link'));
  const linkTextStyle = styler(s('link_text'));
  const codeStyle = styler(s('code'));
  const imageStyle = styler(s('image'));
  const imageTextStyle = styler(s('image_text'));

  /** @type {InlineStyles} */
  const inline = {
    strong: styler(s('strong')),
    emphasis: styler(s('emph')),
    strike: styler(s('strikethrough')),
    code: code => codeStyle((s('code').prefix ?? '') + code + (s('code').suffix ?? '')),
    // A link with a title shows the title in place of its text:
    // [text](url "title") → "title (url)", or "title" with links collapsed.
    link: (text, url, autolink, title) => {
      if (autolink) return hyperlink(url, linkStyle(text));
      const shown = title ? linkTextStyle(title) : linkTextStyle(text);
      return options.expandLinks
        ? hyperlink(url, shown) + ' (' + hyperlink(url, linkStyle(url)) + ')'
        : hyperlink(url, shown);
    },
    image: (alt, src) => imageTextStyle(applyFormat(s('image_text').format, alt)) + ' ' + imageStyle(src),
  };

  const headings = [1, 2, 3, 4, 5, 6].map(level => {
    const primitive = merge(s('heading'), s(`h${level}`));
    return { primitive, apply: styler(primitive) };
  });

  const hrFormat = s('hr').format ?? '\n--------\n';
  const codeBlock = s('code_block');
  const codeText = merge({ color: codeBlock.color }, codeBlock.chroma?.text ?? {});
  if (codeBlock.background_color) codeText.background_color = codeBlock.background_color;
  const quote = s('block_quote');
  const table = s('table');

  return {
    margin: s('document').margin ?? 0,
    blankBefore: blankLines(s('document').block_prefix),
    blankAfter: blankLines(s('document').block_suffix),
    text: styler(merge(s('document'), s('text'), s('paragraph'))),
    inline,
    headings,
    hr: { line: hrFormat.replace(/^\n+|\n+$/g, ''), apply: styler(s('hr')) },
    bullet: s('item').block_prefix ?? '• ',
    enumeration: s('enumeration').block_prefix ?? '. ',
    ticked: s('task').ticked ?? '[✓] ',
    unticked: s('task').unticked ?? '[ ] ',
    quoteToken: (quote.indent_token ?? '│ ').repeat(Math.max(1, quote.indent ?? 1)),
    quoteStyle: styler(quote),
    codeMargin: codeBlock.margin ?? 0,
    codeStyle: styler(codeText),
    codeFill: Boolean(codeText.background_color),
    tableSeparators: {
      column: table.column_separator ?? '│',
      row: table.row_separator ?? '─',
      center: table.center_separator ?? '┼',
    },
    htmlStyle: styler(merge(s('document'), s('html_block'))),
    frontmatterStyle: styler({ ...s('hr'), faint: true }),
    imageText: (/** @type {string} */ text) => imageTextStyle(applyFormat(s('image_text').format, text)),
  };
}

/**
 * Lay out blocks as terminal lines.
 * @param {Block[]} blocks
 * @param {LayoutContext} ctx
 * @returns {Line[]}
 */
export function layout(blocks, ctx) {
  /** @type {Line[]} */
  const lines = [];
  for (let n = 0; n < ctx.theme.blankBefore; n++) lines.push({ text: '', anchor: 0 });
  blocks.forEach((block, index) => {
    const rendered = renderBlock(block, ctx.width, ctx, 0);
    if (rendered.length === 0) return;
    if (lines.length > ctx.theme.blankBefore) lines.push({ text: '', anchor: index });
    for (const text of rendered) lines.push({ text, anchor: index });
  });
  for (let n = 0; n < ctx.theme.blankAfter; n++) lines.push({ text: '', anchor: blocks.length - 1 });
  return lines;
}

/**
 * @param {Block} block
 * @param {number} width
 * @param {LayoutContext} ctx
 * @param {number} depth - List nesting depth
 * @returns {string[]}
 */
function renderBlock(block, width, ctx, depth) {
  const { theme } = ctx;
  const inline = (/** @type {string} */ text) => renderInline(text, { styles: theme.inline, refs: ctx.refs });

  switch (block.type) {
    case 'heading': {
      const { primitive, apply } = theme.headings[block.level - 1];
      const text = (primitive.prefix ?? '') + inline(block.text) + (primitive.suffix ?? '');
      return split(wrap(apply(text), width));
    }

    case 'paragraph':
      return split(wrap(theme.text(inline(block.text)), width));

    case 'html': {
      const text = block.lines.map(line => inline(line)).filter(line => line.trim() !== '');
      return text.flatMap(line => split(wrap(theme.htmlStyle(line), width)));
    }

    case 'code': {
      const pad = ' '.repeat(theme.codeMargin);
      const inner = Math.max(1, width - theme.codeMargin);
      return block.lines.map(line => {
        const text = sliceWidth(line.replace(/\t/g, '    '), inner);
        return pad + theme.codeStyle(theme.codeFill ? padWidth(text, inner, 'left') : text);
      });
    }

    case 'frontmatter':
      return block.lines.map(line => theme.frontmatterStyle(sliceWidth(line, width)));

    case 'table':
      return renderTable(block, width, theme, inline);

    case 'rule':
      return split(theme.hr.apply(sliceWidth(theme.hr.line, width)));

    case 'quote': {
      const token = theme.quoteStyle(theme.quoteToken);
      const inner = renderBlocks(block.blocks, Math.max(1, width - stringWidth(theme.quoteToken)), ctx, depth, true);
      return inner.map(line => token + line);
    }

    case 'list': {
      const out = [];
      block.items.forEach((item, index) => {
        const marker = item.task !== null
          ? (item.task ? theme.ticked : theme.unticked)
          : block.ordered ? `${block.start + index}${theme.enumeration}` : theme.bullet;
        const markerWidth = stringWidth(marker);

        const inner = renderBlocks(item.blocks, Math.max(1, width - markerWidth), ctx, depth + 1, false);
        if (inner.length === 0) inner.push('');
        inner.forEach((line, lineIndex) => {
          out.push((lineIndex === 0 ? theme.text(marker) : ' '.repeat(markerWidth)) + line);
        });
      });
      return out;
    }

    case 'image': {
      const info = ctx.image(block.src, width, ctx.maxImageRows);
      if (info.state === 'ready') {
        return placeholderLines(info.id, info.columns, info.rows);
      }
      const note = info.state === 'loading' ? 'loading…' : info.reason;
      return split(wrap(theme.imageText(block.alt || block.src) + ' ' + theme.text(`${block.src} (${note})`), width));
    }
  }
}

/**
 * Render nested blocks (in a quote or list item).
 * @param {Block[]} blocks
 * @param {number} width
 * @param {LayoutContext} ctx
 * @param {number} depth
 * @param {boolean} spaced - Put a blank line between blocks
 * @returns {string[]}
 */
function renderBlocks(blocks, width, ctx, depth, spaced) {
  /** @type {string[]} */
  const out = [];
  blocks.forEach(block => {
    const rendered = renderBlock(block, width, ctx, depth);
    if (rendered.length === 0) return;
    if (out.length > 0 && (spaced || block.type === 'paragraph' || block.type === 'code')) out.push('');
    out.push(...rendered);
  });
  return out;
}

/**
 * Render a table: cells padded to their column, separated like glow's tables.
 * Columns shrink (and their cells wrap) when the table is wider than the space.
 * @param {Extract<Block, {type: 'table'}>} block
 * @param {number} width
 * @param {Theme} theme
 * @param {(text: string) => string} inline
 * @returns {string[]}
 */
function renderTable(block, width, theme, inline) {
  const columns = Math.max(block.header.length, ...block.rows.map(row => row.length));
  const render = (/** @type {string[]} */ row) =>
    Array.from({ length: columns }, (_, c) => theme.text(inline(row[c] ?? '')));
  const header = render(block.header);
  const rows = block.rows.map(render);

  // Natural widths, then shrink the widest columns until the table fits
  const sep = theme.tableSeparators;
  const overhead = (columns - 1) * stringWidth(sep.column) + columns * 2; // separators + 1 space padding each side
  const widths = Array.from({ length: columns }, (_, c) =>
    Math.max(1, ...[header, ...rows].map(row => stringWidth(row[c])))
  );
  while (widths.reduce((a, b) => a + b, 0) + overhead > width && Math.max(...widths) > 3) {
    widths[widths.indexOf(Math.max(...widths))]--;
  }

  const align = (/** @type {number} */ c) => block.align[c] ?? 'left';
  const renderRow = (/** @type {string[]} */ cells) => {
    const wrapped = cells.map((cell, c) => split(wrap(cell, widths[c])));
    const height = Math.max(...wrapped.map(lines => lines.length));
    return Array.from({ length: height }, (_, line) =>
      wrapped.map((lines, c) => ' ' + alignCell(lines[line] ?? '', widths[c], align(c)) + ' ').join(theme.text(sep.column))
    );
  };

  const divider = theme.text(widths.map(w => sep.row.repeat(w + 2)).join(sep.center));
  return [...renderRow(header), divider, ...rows.flatMap(renderRow)];
}

/**
 * @param {string} text
 * @param {number} width
 * @param {'left' | 'center' | 'right'} align
 */
function alignCell(text, width, align) {
  const space = Math.max(0, width - stringWidth(text));
  if (align === 'right') return ' '.repeat(space) + text;
  if (align === 'center') return ' '.repeat(Math.floor(space / 2)) + text + ' '.repeat(Math.ceil(space / 2));
  return text + ' '.repeat(space);
}

/**
 * Wrap text in an OSC 8 hyperlink.
 * @param {string} url
 * @param {string} text
 */
function hyperlink(url, text) {
  return `\x1b]8;;${url}\x1b\\${text}\x1b]8;;\x1b\\`;
}

/** @param {string} text */
function split(text) {
  return text.split('\n');
}

/**
 * The rendered row to show at the top for a source line (0-based), so the
 * preview can follow the editor: the first row of the top-level block that
 * contains the line, plus the same fraction of the block's rows as the line
 * is through the block's source lines.
 * @param {Block[]} blocks
 * @param {Line[]} lines - layout(blocks, ...)
 * @param {number} line - 0-based source line
 * @param {number} sourceLines - Number of lines in the source
 * @returns {number}
 */
export function rowForSourceLine(blocks, lines, line, sourceLines) {
  let index = -1;
  for (let b = 0; b < blocks.length && (blocks[b].line ?? 0) <= line; b++) index = b;
  if (index < 0) return 0;

  // The block's rows, without the blank row that separates it from the previous one.
  let first = lines.findIndex(row => row.anchor === index && row.text.trim() !== '');
  if (first < 0) {
    const after = lines.findIndex(row => row.anchor > index);
    return after < 0 ? Math.max(0, lines.length - 1) : after;
  }
  let last = first;
  while (last + 1 < lines.length && lines[last + 1].anchor === index) last++;

  const start = blocks[index].line ?? 0;
  const end = index + 1 < blocks.length ? (blocks[index + 1].line ?? sourceLines) : sourceLines;
  const fraction = end > start ? (line - start) / (end - start) : 0;
  return first + Math.floor(fraction * (last - first + 1));
}
