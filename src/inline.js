// @ts-check

/**
 * Inline Markdown: code spans, strong, emphasis, strikethrough, links
 * (rendered as OSC 8 hyperlinks), autolinks, bare URLs and inline images.
 *
 * Renders straight to styled terminal text using the given styles; nesting
 * works because rangi styles reopen outer styles when an inner one closes.
 */

/**
 * @typedef {Object} InlineStyles
 * @property {(text: string) => string} strong
 * @property {(text: string) => string} emphasis
 * @property {(text: string) => string} strike
 * @property {(text: string) => string} code
 * @property {(text: string) => string} link
 * @property {(text: string) => string} image
 */

const PUNCTUATION = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;
const BARE_URL = /^https?:\/\/[^\s<>]*[^\s<>.,;:!?'")\]]/;

/**
 * Render inline Markdown to styled text.
 * @param {string} source
 * @param {InlineStyles} styles
 * @returns {string}
 */
export function renderInline(source, styles) {
  let out = '';
  let i = 0;

  while (i < source.length) {
    const ch = source[i];

    // Backslash escape
    if (ch === '\\' && i + 1 < source.length && PUNCTUATION.test(source[i + 1])) {
      out += source[i + 1];
      i += 2;
      continue;
    }

    // Code span: a run of backticks closed by a run of the same length
    if (ch === '`') {
      const run = /^`+/.exec(source.slice(i))?.[0] ?? '`';
      const close = source.indexOf(run, i + run.length);
      if (close !== -1 && source[close + run.length] !== '`') {
        let code = source.slice(i + run.length, close);
        if (/^ .* $/.test(code) && code.trim() !== '') code = code.slice(1, -1);
        out += styles.code(code);
        i = close + run.length;
        continue;
      }
      out += run;
      i += run.length;
      continue;
    }

    // Image or link: ![alt](src) / [text](url)
    if (ch === '[' || (ch === '!' && source[i + 1] === '[')) {
      const isImage = ch === '!';
      const parsed = parseLink(source, isImage ? i + 1 : i);
      if (parsed) {
        if (isImage) {
          out += styles.image(`🖼 ${parsed.text || parsed.url}`);
        } else {
          out += hyperlink(parsed.url, styles.link(renderInline(parsed.text, styles)));
        }
        i = parsed.end;
        continue;
      }
    }

    // Autolink: <https://...> or <mailto:...>
    if (ch === '<') {
      const auto = /^<((?:https?|mailto|file):[^\s<>]+)>/.exec(source.slice(i));
      if (auto) {
        out += hyperlink(auto[1], styles.link(auto[1].replace(/^mailto:/, '')));
        i += auto[0].length;
        continue;
      }
    }

    // Bare URL
    if (ch === 'h' && (i === 0 || /[\s(]/.test(source[i - 1]))) {
      const url = BARE_URL.exec(source.slice(i));
      if (url) {
        out += hyperlink(url[0], styles.link(url[0]));
        i += url[0].length;
        continue;
      }
    }

    // Strong / emphasis / strikethrough
    if (ch === '*' || ch === '_' || ch === '~') {
      const delimited = parseDelimited(source, i);
      if (delimited) {
        const inner = renderInline(delimited.inner, styles);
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
 * Wrap text in an OSC 8 hyperlink.
 * @param {string} url
 * @param {string} text
 */
function hyperlink(url, text) {
  return `\x1b]8;;${url}\x1b\\${text}\x1b]8;;\x1b\\`;
}

/**
 * Parse `[text](url "title")` starting at the opening bracket.
 * @param {string} source
 * @param {number} start - index of '['
 * @returns {{ text: string, url: string, end: number } | null}
 */
function parseLink(source, start) {
  // Matching ']' (brackets may nest)
  let depth = 0;
  let close = -1;
  for (let j = start; j < source.length; j++) {
    if (source[j] === '\\') { j++; continue; }
    if (source[j] === '[') depth++;
    else if (source[j] === ']' && --depth === 0) { close = j; break; }
  }
  if (close === -1 || source[close + 1] !== '(') return null;

  const target = /^\(\s*(?:<([^>]*)>|([^\s()]*(?:\([^\s()]*\)[^\s()]*)*))(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/
    .exec(source.slice(close + 1));
  if (!target) return null;

  return {
    text: source.slice(start + 1, close),
    url: target[1] ?? target[2] ?? '',
    end: close + 1 + target[0].length,
  };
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
      const run = /^`+/.exec(source.slice(j))?.[0] ?? '`';
      const close = source.indexOf(run, j + run.length);
      j = close === -1 ? j + run.length : close + run.length;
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
