// @ts-check

import { Style, wrap } from '@yowazi/rangi';
import { stringWidth, sliceWidth, padWidth, placeholderLines } from '@yowazi/singi';
import { renderInline } from './inline.js';

/**
 * @typedef {import('./markdown.js').Block} Block
 * @typedef {import('./inline.js').InlineStyles} InlineStyles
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
 * @property {number} width - Columns available for content
 * @property {number} maxImageRows - Tallest an image may be, in rows
 * @property {(src: string, maxColumns: number, maxRows: number) => ImageInfo} image
 */

const bold = new Style().bold();
const muted = new Style().foreground('secondary');
const accent = new Style().foreground('primary');

/** @type {InlineStyles} */
const inlineStyles = {
  strong: text => bold.render(text),
  emphasis: text => new Style().italic().render(text),
  strike: text => new Style().strike().render(text),
  code: text => new Style().foreground('warning').render(text),
  link: text => new Style().foreground('primary').underline().render(text),
  image: text => muted.render(text),
};

const headingStyles = [
  new Style().bold().foreground('primary').underline(),
  new Style().bold().foreground('primary'),
  new Style().bold().foreground('warning'),
  new Style().bold(),
  new Style().bold(),
  new Style().bold().foreground('secondary'),
];

const codeStyle = new Style().background('secondary');
const BULLETS = ['•', '◦', '▪'];

/**
 * Lay out blocks as terminal lines.
 * @param {Block[]} blocks
 * @param {LayoutContext} ctx
 * @returns {Line[]}
 */
export function layout(blocks, ctx) {
  /** @type {Line[]} */
  const lines = [];
  blocks.forEach((block, index) => {
    if (index > 0) lines.push({ text: '', anchor: index });
    for (const text of renderBlock(block, ctx.width, ctx, 0)) {
      lines.push({ text, anchor: index });
    }
  });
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
  switch (block.type) {
    case 'heading': {
      const style = headingStyles[block.level - 1];
      return split(wrap(style.render(renderInline(block.text, inlineStyles)), width));
    }

    case 'paragraph':
      return split(wrap(renderInline(block.text, inlineStyles), width));

    case 'code':
      return codeLines(block.lines, width);

    case 'frontmatter':
      return block.lines.map(line => muted.render(sliceWidth(line, width)));

    case 'table':
      return block.lines.map(line => sliceWidth(line, width));

    case 'rule':
      return [muted.render('─'.repeat(width))];

    case 'quote': {
      const bar = muted.render('│ ');
      const inner = renderBlocks(block.blocks, Math.max(1, width - 2), ctx, depth, true);
      return inner.map(line => bar + line);
    }

    case 'list': {
      const out = [];
      block.items.forEach((item, index) => {
        const marker = block.ordered
          ? `${block.start + index}.`
          : item.task === null ? BULLETS[depth % BULLETS.length] : '';
        const box = item.task === null ? '' : item.task ? '☑' : '☐';
        const label = [marker, box].filter(Boolean).join(' ');
        const markerWidth = stringWidth(label) + 1;
        const styledLabel = item.task === true ? muted.render(label) : accent.render(label);

        const inner = renderBlocks(item.blocks, Math.max(1, width - markerWidth), ctx, depth + 1, false);
        if (inner.length === 0) inner.push('');
        inner.forEach((line, lineIndex) => {
          out.push((lineIndex === 0 ? styledLabel + ' ' : ' '.repeat(markerWidth)) + line);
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
      return split(wrap(muted.render(`🖼 ${block.alt || block.src} (${note})`), width));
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
  blocks.forEach((block, index) => {
    if (index > 0 && (spaced || block.type === 'paragraph' || block.type === 'code')) out.push('');
    out.push(...renderBlock(block, width, ctx, depth));
  });
  return out;
}

/**
 * Code block lines: not wrapped (long lines are cut), on a shaded background
 * padded to the full width.
 * @param {string[]} code
 * @param {number} width
 * @returns {string[]}
 */
function codeLines(code, width) {
  const inner = Math.max(1, width - 2);
  return code.map(line => {
    const text = sliceWidth(line.replace(/\t/g, '    '), inner);
    return codeStyle.render(' ' + padWidth(text, inner, 'left') + ' ');
  });
}

/** @param {string} text */
function split(text) {
  return text.split('\n');
}
