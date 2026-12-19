/**
 * Split a Caddyfile into its top-level blocks.
 *
 * Used to import an existing Caddyfile as separate "sites" and to check that a
 * site's text is exactly one block. This is not a full Caddyfile parser: it
 * only tracks what decides where a top-level block starts and ends.
 *
 *  - Tokens are separated by whitespace. "quoted" and `backtick` strings and
 *    heredocs (<<MARKER ... MARKER) may contain anything, newlines included.
 *  - '#' starts a comment when it begins a token.
 *  - A block opens with a bare '{' token that ends its line and closes with a
 *    bare '}' token. Braces inside tokens, such as the placeholders {host} or
 *    {$ENV}, are not block delimiters.
 *
 * Block kinds, from the block's header (the tokens before its '{'):
 *  - global:  no header, the global options block "{ ... }"
 *  - snippet: a single "(name)" token
 *  - site:    anything else; the header is the site's address list
 */

class CaddyfileSyntaxError extends Error {
  constructor(message, line) {
    super(line ? `line ${line}: ${message}` : message);
    this.name = 'CaddyfileSyntaxError';
    this.line = line || null;
  }
}

/**
 * Tokenize Caddyfile text.
 * @param {string} text
 * @returns {Array<{text: string, line: number, quoted: boolean}>} line is 1-based
 *   (the line the token starts on)
 */
function tokenize(text) {
  const tokens = [];
  let i = 0;
  let line = 1;
  let cur = '';
  let curLine = 1;
  let curQuoted = false;
  const n = text.length;

  const push = () => {
    if (cur !== '' || curQuoted) {
      tokens.push({ text: cur, line: curLine, quoted: curQuoted });
    }
    cur = '';
    curQuoted = false;
  };

  while (i < n) {
    const ch = text[i];

    if (ch === '\n') {
      push();
      line++;
      i++;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      push();
      i++;
      continue;
    }

    if (cur === '' && !curQuoted) curLine = line;

    // comment: '#' at the start of a token runs to the end of the line
    if (ch === '#' && cur === '' && !curQuoted) {
      while (i < n && text[i] !== '\n') i++;
      continue;
    }

    // "quoted" segment
    if (ch === '"') {
      curQuoted = true;
      const startLine = line;
      i++;
      while (i < n && text[i] !== '"') {
        if (text[i] === '\\' && i + 1 < n && text[i + 1] === '"') {
          cur += '"';
          i += 2;
          continue;
        }
        if (text[i] === '\n') line++;
        cur += text[i];
        i++;
      }
      if (i >= n) throw new CaddyfileSyntaxError('unterminated quoted string', startLine);
      i++; // closing quote
      continue;
    }

    // `backtick` segment
    if (ch === '`') {
      curQuoted = true;
      const startLine = line;
      i++;
      while (i < n && text[i] !== '`') {
        if (text[i] === '\n') line++;
        cur += text[i];
        i++;
      }
      if (i >= n) throw new CaddyfileSyntaxError('unterminated backtick string', startLine);
      i++;
      continue;
    }

    // heredoc: <<MARKER at the start of a token, body until a line that is MARKER
    if (ch === '<' && cur === '' && text.startsWith('<<', i)) {
      const m = /^<<([A-Za-z0-9_]+)[ \t]*\r?\n/.exec(text.slice(i));
      if (m) {
        const marker = m[1];
        const startLine = line;
        i += m[0].length;
        line++;
        let body = '';
        let closed = false;
        // the closing marker may be indented and followed by more tokens
        // on its line ("HTML 200"), so scanning resumes right after it
        const closeRe = new RegExp(`^[ \\t]*${marker}(?=[ \\t\\r]|$)`);
        while (i < n) {
          const eol = text.indexOf('\n', i);
          const lineText = eol === -1 ? text.slice(i) : text.slice(i, eol);
          const mc = closeRe.exec(lineText);
          if (mc) {
            closed = true;
            i += mc[0].length;
            break;
          }
          body += lineText + '\n';
          i = eol === -1 ? n : eol + 1;
          line++;
        }
        if (!closed) throw new CaddyfileSyntaxError(`unterminated heredoc <<${marker}`, startLine);
        tokens.push({ text: body, line: startLine, quoted: true });
        cur = '';
        curQuoted = false;
        continue;
      }
    }

    cur += ch;
    i++;
  }
  push();
  return tokens;
}

const isOpen = (t, next) => !t.quoted && t.text === '{' && (!next || next.line !== t.line);
const isClose = (t) => !t.quoted && t.text === '}';

/**
 * Split Caddyfile text into top-level blocks.
 * Comment and blank lines directly above a block are kept with it.
 *
 * @param {string} text
 * @returns {{blocks: Array<{kind: string, name: string, caddyfile: string,
 *   startLine: number, endLine: number}>}}
 * @throws {CaddyfileSyntaxError} unbalanced braces or top-level statements
 *   outside any block (e.g. "import x", or a single site without braces)
 */
function splitCaddyfile(text) {
  if (typeof text !== 'string') throw new CaddyfileSyntaxError('Caddyfile must be a string');
  const src = text.replace(/\r\n/g, '\n');
  const lines = src.split('\n');
  const tokens = tokenize(src);
  const blocks = [];

  let prevEnd = 0; // last line (1-based) consumed by the previous block
  let i = 0;
  while (i < tokens.length) {
    // header: tokens up to the opening brace
    const start = i;
    while (i < tokens.length && !isOpen(tokens[i], tokens[i + 1])) {
      if (isClose(tokens[i])) {
        throw new CaddyfileSyntaxError("unexpected '}'", tokens[i].line);
      }
      i++;
    }
    const header = tokens.slice(start, i);
    if (i >= tokens.length) {
      const t = header[0];
      throw new CaddyfileSyntaxError(
        `"${t.text}" is outside any block; every site, snippet and the global options must be a { } block`,
        t.line
      );
    }
    // a header must sit on the lines right before '{' (no stray statements)
    const openTok = tokens[i];
    for (const t of header) {
      if (t.line !== openTok.line && !header.some(h => h.line === t.line && h.text.endsWith(','))) {
        throw new CaddyfileSyntaxError(
          `"${t.text}" is outside any block; every site, snippet and the global options must be a { } block`,
          t.line
        );
      }
    }

    // body: until the matching close brace
    let depth = 1;
    i++;
    while (i < tokens.length && depth > 0) {
      if (isOpen(tokens[i], tokens[i + 1])) depth++;
      else if (isClose(tokens[i])) depth--;
      i++;
    }
    if (depth > 0) throw new CaddyfileSyntaxError("missing '}'", openTok.line);
    const closeTok = tokens[i - 1];

    const firstLine = header.length ? header[0].line : openTok.line;
    // attach comment/blank lines directly above, but not blank lines before them
    let from = firstLine;
    while (from - 1 > prevEnd && /^\s*(#.*)?$/.test(lines[from - 2])) from--;
    while (from < firstLine && lines[from - 1].trim() === '') from++;

    let kind = 'site';
    let name = header.map(t => t.text).join(' ');
    if (header.length === 0) {
      kind = 'global';
      name = 'global';
    } else if (header.length === 1 && /^\(.+\)$/.test(header[0].text)) {
      kind = 'snippet';
      name = header[0].text.slice(1, -1);
    }

    blocks.push({
      kind,
      name,
      caddyfile: lines.slice(from - 1, closeTok.line).join('\n'),
      startLine: from,
      endLine: closeTok.line
    });
    prevEnd = closeTok.line;
  }

  return { blocks };
}

module.exports = { splitCaddyfile, tokenize, CaddyfileSyntaxError };
