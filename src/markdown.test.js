// @ts-check

import { describe, it, expect } from 'bun:test';
import { parse } from './markdown.js';
import { renderInline } from './inline.js';

describe('parse - blocks', () => {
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

  it('keeps tables as raw lines', () => {
    expect(parse('| a | b |\n|---|:-:|\n| 1 | 2 |')).toEqual([
      { type: 'table', lines: ['| a | b |', '|---|:-:|', '| 1 | 2 |'] },
    ]);
  });

  it('replaces control characters so notes cannot send escapes', () => {
    const [block] = parse('a\x1b[31mred\x07');
    expect(block.type === 'paragraph' && block.text).toBe('a␛[31mred␇');
  });
});

describe('renderInline', () => {
  const tag = (/** @type {string} */ name) => (/** @type {string} */ t) => `<${name}>${t}</${name}>`;
  const styles = {
    strong: tag('b'), emphasis: tag('i'), strike: tag('s'), code: tag('code'), link: tag('a'), image: tag('img'),
  };
  const render = (/** @type {string} */ s) => renderInline(s, styles);
  const link = (/** @type {string} */ url, /** @type {string} */ text) => `\x1b]8;;${url}\x1b\\<a>${text}</a>\x1b]8;;\x1b\\`;

  it('renders emphasis, strong and strikethrough, nested', () => {
    expect(render('**bold *and italic***')).toBe('<b>bold <i>and italic</i></b>');
    expect(render('*a **b** c*')).toBe('<i>a <b>b</b> c</i>');
    expect(render('~~gone~~ __strong__ _em_')).toBe('<s>gone</s> <b>strong</b> <i>em</i>');
  });

  it('leaves intraword underscores and lone markers alone', () => {
    expect(render('snake_case_name and 2 * 3 * 4')).toBe('snake_case_name and 2 * 3 * 4');
  });

  it('renders code spans literally', () => {
    expect(render('`**not bold**` and ``a ` b``')).toBe('<code>**not bold**</code> and <code>a ` b</code>');
  });

  it('renders links as OSC 8 hyperlinks', () => {
    expect(render('see [the *docs*](https://x.dev/a_(b))')).toBe(`see ${link('https://x.dev/a_(b)', 'the <i>docs</i>')}`);
    expect(render('<https://x.dev>')).toBe(link('https://x.dev', 'https://x.dev'));
    expect(render('go to https://x.dev/p.')).toBe(`go to ${link('https://x.dev/p', 'https://x.dev/p')}.`);
  });

  it('renders inline images as their alt text', () => {
    expect(render('an ![icon](i.png) here')).toBe('an <img>🖼 icon</img> here');
  });

  it('honours backslash escapes', () => {
    expect(render('\\*not em\\*')).toBe('*not em*');
  });
});
