// @ts-check

import { describe, it, expect } from 'bun:test';
import { parse as parseBlocks, parseDocument } from './markdown.js';
import { renderInline } from './inline.js';

/**
 * Blocks without their source `line`, so the structure tests stay readable
 * (source lines have their own test).
 * @param {any} value
 * @returns {any}
 */
function withoutLines(value) {
  if (Array.isArray(value)) return value.map(withoutLines);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).filter(([k]) => k !== 'line').map(([k, v]) => [k, withoutLines(v)]));
  }
  return value;
}
const parse = (/** @type {string} */ source) => withoutLines(parseBlocks(source));

describe('parse - blocks', () => {
  it('records the source line each top-level block starts on', () => {
    const source = '---\na: 1\n---\n# Title\n\none\ntwo\n\n- a\n- b\n\n```\ncode\n```\n\n[r]: u\n| x |\n|---|\n| 1 |';
    expect(parseBlocks(source).map(b => [b.type, b.line])).toEqual([
      ['frontmatter', 0], ['heading', 3], ['paragraph', 5], ['list', 8], ['code', 11], ['table', 16],
    ]);
  });

  it('reads front matter only at the top', () => {
    expect(parse('---\na: 1\n---\n\ntext')).toEqual([
      { type: 'frontmatter', lines: ['a: 1'] },
      { type: 'paragraph', text: 'text' },
    ]);
    expect(parse('text\n\n---\n')[1]).toEqual({ type: 'rule' });
  });

  it('reads headings and paragraphs with soft and hard breaks', () => {
    expect(parse('## Title ##\none\ntwo  \nthree\\\nfour')).toEqual([
      { type: 'heading', level: 2, text: 'Title' },
      { type: 'paragraph', text: 'one two\nthree\nfour' },
    ]);
  });

  it('reads fenced code verbatim, including blank lines and markdown', () => {
    expect(parse('```js\n# not a heading\n\n  indented\n```\nafter')).toEqual([
      { type: 'code', lang: 'js', lines: ['# not a heading', '', '  indented'] },
      { type: 'paragraph', text: 'after' },
    ]);
  });

  it('keeps an unclosed fence to the end of the document', () => {
    expect(parse('~~~\ncode')).toEqual([{ type: 'code', lang: '', lines: ['code'] }]);
  });

  it('reads nested lists and tasks', () => {
    const [list] = parse('- a\n  - b\n- [x] done\n- [ ] open');
    expect(list).toEqual({
      type: 'list', ordered: false, start: 1, items: [
        { task: null, blocks: [
          { type: 'paragraph', text: 'a' },
          { type: 'list', ordered: false, start: 1, items: [{ task: null, blocks: [{ type: 'paragraph', text: 'b' }] }] },
        ] },
        { task: true, blocks: [{ type: 'paragraph', text: 'done' }] },
        { task: false, blocks: [{ type: 'paragraph', text: 'open' }] },
      ],
    });
  });

  it('reads ordered lists with their start number and lazy continuations', () => {
    const [list] = parse('3. three\ncontinued\n4. four');
    expect(list.type === 'list' && list.start).toBe(3);
    expect(list.type === 'list' && list.items[0].blocks).toEqual([{ type: 'paragraph', text: 'three continued' }]);
  });

  it('keeps a list together across blank lines between items', () => {
    const blocks = parse('- a\n\n- b\n\npara');
    expect(blocks.length).toBe(2);
    expect(blocks[0].type === 'list' && blocks[0].items.length).toBe(2);
  });

  it('reads block quotes recursively', () => {
    expect(parse('> # Hi\n> text\nlazy')).toEqual([
      { type: 'quote', blocks: [
        { type: 'heading', level: 1, text: 'Hi' },
        { type: 'paragraph', text: 'text lazy' },
      ] },
    ]);
  });

  it('treats an image on its own line as an image block', () => {
    expect(parse('![alt](files/a b.png)')[0].type).toBe('paragraph'); // spaces need <...>
    expect(parse('![alt](<files/a b.png>)')).toEqual([{ type: 'image', alt: 'alt', src: 'files/a b.png' }]);
    expect(parse('text\n![x](y.png "title")\nmore')).toEqual([
      { type: 'paragraph', text: 'text' },
      { type: 'image', alt: 'x', src: 'y.png' },
      { type: 'paragraph', text: 'more' },
    ]);
  });

  it('reads tables with alignment and escaped pipes', () => {
    expect(parse('| a | b | c |\n|---|:-:|--:|\n| 1 | x \\| y | 3 |\nrow two | 2')).toEqual([
      { type: 'table', align: [null, 'center', 'right'], header: ['a', 'b', 'c'], rows: [['1', 'x | y', '3'], ['row two', '2']] },
    ]);
  });

  it('replaces control characters so notes cannot send escapes', () => {
    const [block] = parse('a\x1b[31mred\x07');
    expect(block.type === 'paragraph' && block.text).toBe('a␛[31mred␇');
  });
});

describe('parse - CommonMark blocks', () => {
  it('reads setext headings', () => {
    expect(parse('Title\nover two lines\n===\n\nSub\n---')).toEqual([
      { type: 'heading', level: 1, text: 'Title over two lines' },
      { type: 'heading', level: 2, text: 'Sub' },
    ]);
  });

  it('reads indented code, but not inside a paragraph', () => {
    expect(parse('    code\n\n    more\n\ntext\n    still text')).toEqual([
      { type: 'code', lang: '', lines: ['code', '', 'more'] },
      { type: 'paragraph', text: 'text still text' },
    ]);
  });

  it('reads HTML blocks up to a blank line', () => {
    expect(parse('<div>\nHi &amp; bye\n</div>\n\nafter')).toEqual([
      { type: 'html', lines: ['<div>', 'Hi &amp; bye', '</div>'] },
      { type: 'paragraph', text: 'after' },
    ]);
  });

  it('collects link reference definitions and removes them from the text', () => {
    const { blocks, refs } = parseDocument('text\n\n[Ref Label]: https://x.dev/a "Title"\n[b]: <https://x.dev/b>');
    expect(withoutLines(blocks)).toEqual([{ type: 'paragraph', text: 'text' }]);
    expect(refs.get('ref label')).toEqual({ url: 'https://x.dev/a', title: 'Title' });
    expect(refs.get('b')).toEqual({ url: 'https://x.dev/b', title: undefined });
  });

  it('keeps the first definition of a label', () => {
    expect(parseDocument('[a]: one\n[A]: two').refs.get('a')?.url).toBe('one');
  });
});

describe('renderInline', () => {
  const tag = (/** @type {string} */ name) => (/** @type {string} */ t) => `<${name}>${t}</${name}>`;
  /** @type {import('./inline.js').InlineStyles} */
  const styles = {
    strong: tag('b'), emphasis: tag('i'), strike: tag('s'), code: tag('code'),
    link: (text, url, autolink, title) => `[${text}${autolink ? '' : ` -> ${url}`}${title ? ` "${title}"` : ''}]`,
    image: (alt, src) => `<img ${alt} ${src}>`,
  };
  const refs = new Map([['ref', { url: 'https://x.dev/ref', title: 'R &amp; T' }], ['collapsed', { url: 'https://x.dev/c' }], ['short cut', { url: 'https://x.dev/s' }]]);
  const render = (/** @type {string} */ s) => renderInline(s, { styles, refs });

  it('renders emphasis, strong and strikethrough, nested', () => {
    expect(render('**bold *and italic***')).toBe('<b>bold <i>and italic</i></b>');
    expect(render('*a **b** c*')).toBe('<i>a <b>b</b> c</i>');
    expect(render('~~gone~~ __strong__ _em_')).toBe('<s>gone</s> <b>strong</b> <i>em</i>');
  });

  it('leaves intraword underscores and lone markers alone', () => {
    expect(render('snake_case_name and 2 * 3 * 4')).toBe('snake_case_name and 2 * 3 * 4');
  });

  it('renders code spans literally', () => {
    expect(render('`**not bold**` and ``a ` b`` and `&amp;`')).toBe('<code>**not bold**</code> and <code>a ` b</code> and <code>&amp;</code>');
  });

  it('renders inline links, autolinks and bare URLs', () => {
    expect(render('see [the *docs*](https://x.dev/a_(b) "T")')).toBe('see [the <i>docs</i> -> https://x.dev/a_(b) "T"]');
    expect(render('<https://x.dev>')).toBe('[https://x.dev]');
    expect(render('go to https://x.dev/p.')).toBe('go to [https://x.dev/p].');
  });

  it('passes link titles on, with escapes and entities decoded', () => {
    expect(render(`[a](u 'it\\'s &amp; so')`)).toBe(`[a -> u "it's & so"]`);
    expect(render('[a](u (paren))')).toBe('[a -> u "paren"]');
    expect(render('[x][ref]')).toBe('[x -> https://x.dev/ref "R & T"]');
    expect(render('[a](u)')).toBe('[a -> u]');
  });

  it('renders email autolinks as mailto links', () => {
    const seen = [];
    renderInline('<me@example.com>', { styles: { ...styles, link: (t, u) => { seen.push([t, u]); return t; } } });
    expect(seen).toEqual([['me@example.com', 'mailto:me@example.com']]);
  });

  it('renders full, collapsed and shortcut reference links', () => {
    expect(render('[text][ref] [collapsed][] [Short  Cut] [missing]')).toBe(
      '[text -> https://x.dev/ref "R & T"] [collapsed -> https://x.dev/c] [Short  Cut -> https://x.dev/s] [missing]'
    );
  });

  it('renders inline images with their alt text and source', () => {
    expect(render('an ![**icon**](i.png) here')).toBe('an <img icon i.png> here');
  });

  it('decodes entities and numeric references', () => {
    expect(render('&amp; &copy; &#35; &#x22; &nosuch; &#0;')).toBe('& © # " &nosuch; �');
  });

  it('never decodes an entity into a control character', () => {
    expect(render('&#27;[31m')).toBe('␛[31m');
  });

  it('drops raw HTML tags but keeps their text', () => {
    expect(render('<kbd>Ctrl</kbd>+<b class="x">C</b><!-- note -->')).toBe('Ctrl+C');
    expect(render('one<br>two')).toBe('one\ntwo');
  });

  it('honours backslash escapes', () => {
    expect(render('\\*not em\\* \\[not a link\\]')).toBe('*not em* [not a link]');
  });
});
