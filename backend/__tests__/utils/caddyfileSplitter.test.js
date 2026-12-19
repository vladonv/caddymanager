const { splitCaddyfile, CaddyfileSyntaxError } = require('../../utils/caddyfileSplitter');

const kinds = (text) => splitCaddyfile(text).blocks.map(b => [b.kind, b.name]);

describe('splitCaddyfile', () => {
  test('splits global options, snippets and sites', () => {
    const text = [
      '{',
      '\temail admin@example.com',
      '}',
      '',
      '(common) {',
      '\tencode gzip',
      '}',
      '',
      'example.com, www.example.com {',
      '\timport common',
      '\trespond "hi"',
      '}'
    ].join('\n');
    expect(kinds(text)).toEqual([
      ['global', 'global'],
      ['snippet', 'common'],
      ['site', 'example.com, www.example.com']
    ]);
  });

  test('keeps the comments right above a block, not the blank line before them', () => {
    const text = 'a.com {\n}\n\n# about b\n# more\nb.com {\n\trespond b\n}\n';
    const { blocks } = splitCaddyfile(text);
    expect(blocks[1].caddyfile).toBe('# about b\n# more\nb.com {\n\trespond b\n}');
    expect(blocks[1].startLine).toBe(4);
    expect(blocks[1].endLine).toBe(8);
  });

  test('placeholders and braces inside strings are not block delimiters', () => {
    const text = [
      'example.com {',
      '\troot * /srv/{host}',
      '\treverse_proxy {$UPSTREAM}',
      '\trespond "{ not a block" 200',
      '\theader X-A `a { b`',
      '\t@api {',
      '\t\tpath /api/*',
      '\t}',
      '}'
    ].join('\n');
    const { blocks } = splitCaddyfile(text);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].endLine).toBe(9);
  });

  test('heredoc body is opaque and its closing marker may be followed by tokens', () => {
    const text = [
      'example.com {',
      '\trespond <<HTML',
      '\t\t<html>{ }</html>',
      '\t\t}',
      '\t\tHTML 200',
      '}',
      'b.com {',
      '}'
    ].join('\n');
    expect(kinds(text)).toEqual([['site', 'example.com'], ['site', 'b.com']]);
  });

  test('address list may continue over lines ending with a comma', () => {
    expect(kinds('a.com,\nb.com {\n}\n')).toEqual([['site', 'a.com, b.com']]);
  });

  test('rejects statements outside blocks', () => {
    expect(() => splitCaddyfile('import foo\n\na.com {\n}\n')).toThrow(/"import" is outside any block/);
    expect(() => splitCaddyfile('localhost\nrespond "hi"\n')).toThrow(CaddyfileSyntaxError);
  });

  test('reports unbalanced braces with a line number', () => {
    expect(() => splitCaddyfile('a.com {\n\trespond hi\n')).toThrow(/line 1: missing '}'/);
    expect(() => splitCaddyfile('a.com {\n}\n}\n')).toThrow(/line 3: unexpected '}'/);
    expect(() => splitCaddyfile('a.com {\n\trespond "x\n}\n')).toThrow(/unterminated quoted string/);
  });

  test('empty text has no blocks', () => {
    expect(splitCaddyfile('\n# only a comment\n').blocks).toEqual([]);
  });
});
