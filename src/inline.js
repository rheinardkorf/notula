// @ts-check

import { normalizeLabel } from './markdown.js';
import { decodeEntity } from './entities.js';

/**
 * Inline Markdown: backslash escapes, entities, code spans, strong, emphasis,
 * strikethrough, inline and reference links (full, collapsed, shortcut),
 * autolinks (URL and email), bare URLs, inline images and raw HTML (tags are
 * dropped, their text kept; <br> is a line break).
 *
 * Renders straight to styled terminal text using the given styles; nesting
 * works because rangi styles reopen outer styles when an inner one closes.
 */

/**
 * @typedef {Object} InlineStyles
 * @property {(text: string) => string} strong
 * @property {(text: string) => string} emphasis
 * @property {(text: string) => string} strike
 * @property {(code: string) => string} code
 * @property {(text: string, url: string, autolink: boolean, title?: string) => string} link - text is
 *   already rendered; title is plain text, if the link has one
 * @property {(alt: string, src: string) => string} image
 */

/**
 * @typedef {Object} InlineContext
 * @property {InlineStyles} styles
 * @property {import('./markdown.js').References} [refs]
 */

const PUNCTUATION = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;
const BARE_URL = /^https?:\/\/[^\s<>]*[^\s<>.,;:!?'")\]*_~]/;
const EMAIL = /^<([a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*)>/;
const URL_AUTOLINK = /^<([a-zA-Z][a-zA-Z0-9+.-]{1,31}:[^\s<>]*)>/;
const HTML_TAG = /^<(?:!--[\s\S]*?--|\/?([a-zA-Z][a-zA-Z0-9-]*)(?:\s+[a-zA-Z_:][\w.:-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*\s*\/?)>/;
const ENTITY = /^&(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z][a-zA-Z0-9]{1,31});/;

/**
 * Render inline Markdown to styled text.
 * @param {string} source
 * @param {InlineContext} ctx
 * @returns {string}
 */
export function renderInline(source, ctx) {
  const { styles } = ctx;
  let out = '';
  let i = 0;

  while (i < source.length) {
    const ch = source[i];
    const rest = () => source.slice(i);

    // Backslash escape
    if (ch === '\\' && i + 1 < source.length && PUNCTUATION.test(source[i + 1])) {
      out += source[i + 1];
      i += 2;
      continue;
    }

    // Entity or numeric character reference
    if (ch === '&') {
      const entity = ENTITY.exec(rest());
      const decoded = entity && decodeEntity(entity[0]);
      if (entity && decoded !== null) {
        out += decoded;
        i += entity[0].length;
        continue;
      }
    }

    // Code span: a run of backticks closed by a run of the same length
    if (ch === '`') {
      const run = /^`+/.exec(rest())?.[0] ?? '`';
      const close = findBacktickClose(source, i + run.length, run.length);
      if (close !== -1) {
        let code = source.slice(i + run.length, close).replace(/\n/g, ' ');
        if (/^ .* $/.test(code) && code.trim() !== '') code = code.slice(1, -1);
        out += styles.code(code);
        i = close + run.length;
        continue;
      }
      out += run;
      i += run.length;
      continue;
    }

    // Image or link: inline ![alt](src) / [text](url), or by reference
    if (ch === '[' || (ch === '!' && source[i + 1] === '[')) {
      const isImage = ch === '!';
      const parsed = parseLink(source, isImage ? i + 1 : i, ctx.refs);
      if (parsed) {
        out += isImage
          ? styles.image(plainText(parsed.text), parsed.url)
          : styles.link(renderInline(parsed.text, ctx), parsed.url, false, parsed.title);
        i = parsed.end;
        continue;
      }
    }

    if (ch === '<') {
      // Autolinks: <scheme:...> and <user@host>
      const url = URL_AUTOLINK.exec(rest());
      if (url) {
        out += styles.link(url[1], url[1], true);
        i += url[0].length;
        continue;
      }
      const email = EMAIL.exec(rest());
      if (email) {
        out += styles.link(email[1], `mailto:${email[1]}`, true);
        i += email[0].length;
        continue;
      }
      // Raw HTML: drop the tag, keep the text around it; <br> breaks the line
      const tag = HTML_TAG.exec(rest());
      if (tag) {
        if (tag[1]?.toLowerCase() === 'br') out += '\n';
        i += tag[0].length;
        continue;
      }
    }

    // Bare URL (GitHub's extended autolinks)
    if (ch === 'h' && (i === 0 || /[\s(*_~]/.test(source[i - 1]))) {
      const url = BARE_URL.exec(rest());
      if (url) {
        out += styles.link(url[0], url[0], true);
        i += url[0].length;
        continue;
      }
    }

    // Strong / emphasis / strikethrough
    if (ch === '*' || ch === '_' || ch === '~') {
      const delimited = parseDelimited(source, i);
      if (delimited) {
        const inner = renderInline(delimited.inner, ctx);
        out += delimited.kind === 'strong' ? styles.strong(inner)
          : delimited.kind === 'strike' ? styles.strike(inner)
          : styles.emphasis(inner);
        i = delimited.end;
        continue;
      }
    }

    out += ch;
    i++;
  }

  return out;
}

/**
 * Inline Markdown reduced to its text (for image alt text).
 * @param {string} source
 * @returns {string}
 */
export function plainText(source) {
  const identity = (/** @type {string} */ text) => text;
  return renderInline(source, {
    styles: {
      strong: identity, emphasis: identity, strike: identity, code: identity,
      link: text => text, image: alt => alt,
    },
  });
}

/**
 * Find the closing backtick run of exactly `length` backticks.
 * @param {string} source
 * @param {number} from
 * @param {number} length
 * @returns {number} index of the closing run, or -1
 */
function findBacktickClose(source, from, length) {
  let j = from;
  while (j < source.length) {
    const close = source.indexOf('`', j);
    if (close === -1) return -1;
    const run = /^`+/.exec(source.slice(close))?.[0].length ?? 1;
    if (run === length) return close;
    j = close + run;
  }
  return -1;
}

/**
 * Parse a link starting at its opening bracket: `[text](url "title")`, or by
 * reference: `[text][label]`, `[label][]`, `[label]`.
 * @param {string} source
 * @param {number} start - index of '['
 * @param {import('./markdown.js').References} [refs]
 * @returns {{ text: string, url: string, title?: string, end: number } | null}
 */
function parseLink(source, start, refs) {
  const close = matchingBracket(source, start);
  if (close === -1) return null;
  const text = source.slice(start + 1, close);

  // Inline: (url "title")
  if (source[close + 1] === '(') {
    const target = /^\(\s*(?:<([^>]*)>|([^\s()]*(?:\([^\s()]*\)[^\s()]*)*))(?:\s+(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|\(((?:[^()\\]|\\.)*)\)))?\s*\)/
      .exec(source.slice(close + 1));
    if (target) {
      const title = target[3] ?? target[4] ?? target[5];
      return {
        text, url: target[1] ?? target[2] ?? '', title: title === undefined ? undefined : unescapeTitle(title),
        end: close + 1 + target[0].length,
      };
    }
  }

  if (!refs || refs.size === 0) return null;

  // Full [text][label] or collapsed [label][]
  if (source[close + 1] === '[') {
    const labelClose = matchingBracket(source, close + 1);
    if (labelClose !== -1) {
      const label = source.slice(close + 2, labelClose) || text;
      const ref = refs.get(normalizeLabel(label));
      if (ref) return { text, url: ref.url, title: refTitle(ref), end: labelClose + 1 };
    }
  }

  // Shortcut [label]
  const ref = refs.get(normalizeLabel(text));
  return ref ? { text, url: ref.url, title: refTitle(ref), end: close + 1 } : null;
}

/** @param {import('./markdown.js').Reference} ref */
function refTitle(ref) {
  return ref.title === undefined ? undefined : unescapeTitle(ref.title);
}

/**
 * A link title is plain text: only backslash escapes and entities apply.
 * @param {string} title
 */
function unescapeTitle(title) {
  return title
    .replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, '$1')
    .replace(/&(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z][a-zA-Z0-9]{1,31});/g, e => decodeEntity(e) ?? e);
}

/**
 * @param {string} source
 * @param {number} open - index of '['
 * @returns {number} index of the matching ']', or -1
 */
function matchingBracket(source, open) {
  let depth = 0;
  for (let j = open; j < source.length; j++) {
    if (source[j] === '\\') { j++; continue; }
    if (source[j] === '`') {
      const run = /^`+/.exec(source.slice(j))?.[0].length ?? 1;
      const close = findBacktickClose(source, j + run, run);
      if (close !== -1) { j = close + run - 1; continue; }
    }
    if (source[j] === '[') depth++;
    else if (source[j] === ']' && --depth === 0) return j;
  }
  return -1;
}

/**
 * Parse `**strong**`, `__strong__`, `*em*`, `_em_` or `~~strike~~` at `start`.
 * @param {string} source
 * @param {number} start
 * @returns {{ kind: 'strong' | 'emphasis' | 'strike', inner: string, end: number } | null}
 */
function parseDelimited(source, start) {
  const ch = source[start];
  const double = source[start + 1] === ch;
  if (ch === '~' && !double) return null;

  const marker = double ? ch + ch : ch;
  const after = source[start + marker.length];
  const before = start > 0 ? source[start - 1] : ' ';

  // Opening delimiter must be followed by non-space; '_' must not be inside a word
  if (!after || /\s/.test(after)) return null;
  if (ch === '_' && /[\p{L}\p{N}]/u.test(before)) return null;

  // Find a closing delimiter preceded by non-space
  let j = start + marker.length;
  while (j < source.length) {
    if (source[j] === '\\') { j += 2; continue; }
    if (source[j] === '`') {
      // Skip code spans inside
      const run = /^`+/.exec(source.slice(j))?.[0].length ?? 1;
      const close = findBacktickClose(source, j + run, run);
      j = close === -1 ? j + run : close + run;
      continue;
    }
    // In a run like "***" that closes "**...*...***", the inner "*" closes first
    if (double && source.startsWith(ch + ch + ch, j)) {
      j++;
      continue;
    }
    if (source.startsWith(marker, j) && !/\s/.test(source[j - 1])
      && (double || source[j + 1] !== ch)) {
      const next = source[j + marker.length];
      if (ch === '_' && next && /[\p{L}\p{N}]/u.test(next)) { j++; continue; }
      if (j === start + marker.length) return null;
      return {
        kind: ch === '~' ? 'strike' : double ? 'strong' : 'emphasis',
        inner: source.slice(start + marker.length, j),
        end: j + marker.length,
      };
    }
    // Skip over a double marker when looking for a single one (e.g. *a **b** c*)
    if (!double && source.startsWith(ch + ch, j)) {
      const inner = parseDelimited(source, j);
      j = inner ? inner.end : j + 2;
      continue;
    }
    j++;
  }
  return null;
}
