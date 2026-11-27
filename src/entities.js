// @ts-check

/**
 * HTML entity decoding for Markdown text.
 *
 * Numeric references are fully supported. Named entities cover the ones that
 * turn up in writing (punctuation, quotes, symbols, arrows, maths, Latin
 * letters); an unknown name is left as written, as CommonMark requires.
 */

/** @type {Record<string, string>} */
const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  copy: '©', reg: '®', trade: '™', sect: '§', para: '¶', deg: '°', micro: 'µ',
  hellip: '…', mdash: '—', ndash: '–', minus: '−', shy: '­',
  lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„',
  laquo: '«', raquo: '»', lsaquo: '‹', rsaquo: '›', prime: '′', Prime: '″',
  bull: '•', middot: '·', dagger: '†', Dagger: '‡', permil: '‰',
  cent: '¢', pound: '£', euro: '€', yen: '¥', curren: '¤',
  iexcl: '¡', iquest: '¿', ordf: 'ª', ordm: 'º', not: '¬', brvbar: '¦', uml: '¨', macr: '¯', acute: '´', cedil: '¸',
  plusmn: '±', times: '×', divide: '÷', frac12: '½', frac14: '¼', frac34: '¾',
  sup1: '¹', sup2: '²', sup3: '³', infin: '∞', ne: '≠', le: '≤', ge: '≥', asymp: '≈',
  equiv: '≡', sum: '∑', prod: '∏', radic: '√', part: '∂', nabla: '∇', isin: '∈', notin: '∉',
  forall: '∀', exist: '∃', empty: '∅', and: '∧', or: '∨', cap: '∩', cup: '∪', int: '∫',
  larr: '←', rarr: '→', uarr: '↑', darr: '↓', harr: '↔', crarr: '↵',
  lArr: '⇐', rArr: '⇒', uArr: '⇑', dArr: '⇓', hArr: '⇔',
  check: '✓', cross: '✗', star: '☆', starf: '★', hearts: '♥', spades: '♠', clubs: '♣', diams: '♦',
  loz: '◊', ensp: ' ', emsp: ' ', thinsp: ' ', zwnj: '‌', zwj: '‍',
  Agrave: 'À', Aacute: 'Á', Acirc: 'Â', Atilde: 'Ã', Auml: 'Ä', Aring: 'Å', AElig: 'Æ', Ccedil: 'Ç',
  Egrave: 'È', Eacute: 'É', Ecirc: 'Ê', Euml: 'Ë', Igrave: 'Ì', Iacute: 'Í', Icirc: 'Î', Iuml: 'Ï',
  ETH: 'Ð', Ntilde: 'Ñ', Ograve: 'Ò', Oacute: 'Ó', Ocirc: 'Ô', Otilde: 'Õ', Ouml: 'Ö', Oslash: 'Ø',
  Ugrave: 'Ù', Uacute: 'Ú', Ucirc: 'Û', Uuml: 'Ü', Yacute: 'Ý', THORN: 'Þ', szlig: 'ß',
  agrave: 'à', aacute: 'á', acirc: 'â', atilde: 'ã', auml: 'ä', aring: 'å', aelig: 'æ', ccedil: 'ç',
  egrave: 'è', eacute: 'é', ecirc: 'ê', euml: 'ë', igrave: 'ì', iacute: 'í', icirc: 'î', iuml: 'ï',
  eth: 'ð', ntilde: 'ñ', ograve: 'ò', oacute: 'ó', ocirc: 'ô', otilde: 'õ', ouml: 'ö', oslash: 'ø',
  ugrave: 'ù', uacute: 'ú', ucirc: 'û', uuml: 'ü', yacute: 'ý', thorn: 'þ', yuml: 'ÿ', OElig: 'Œ', oelig: 'œ',
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', theta: 'θ', lambda: 'λ', mu: 'μ',
  pi: 'π', sigma: 'σ', tau: 'τ', phi: 'φ', omega: 'ω', Delta: 'Δ', Sigma: 'Σ', Omega: 'Ω',
};

/**
 * Decode one entity reference such as `&amp;`, `&#35;` or `&#x22;`.
 * @param {string} entity - including the leading '&' and trailing ';'
 * @returns {string | null} the character(s), or null if it isn't a known entity
 */
export function decodeEntity(entity) {
  const body = entity.slice(1, -1);
  if (body[0] === '#') {
    const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    // Invalid and NUL code points become U+FFFD, as CommonMark specifies
    if (!Number.isFinite(code) || code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '�';
    // Control characters (e.g. &#27; = ESC) are shown as symbols, never sent to the terminal
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return String.fromCodePoint(0x2400 + (code === 0x7f ? 0x21 : code & 0x1f));
    return String.fromCodePoint(code);
  }
  return NAMED[body] ?? null;
}
