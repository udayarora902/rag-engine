import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { normalizeText } from '../../src/ingest/normalize.ts';
import { parseHtml } from '../../src/ingest/parse/html.ts';
import { detectFormat, parseText } from '../../src/ingest/parse/index.ts';
import { parseMarkdown } from '../../src/ingest/parse/markdown.ts';

const enc = (s: string) => new TextEncoder().encode(s);

describe('normalizeText', () => {
  it('removes NUL and control characters but keeps tabs and newlines', () => {
    assert.equal(normalizeText('a\u0000b\u0007c\td\r\ne'), 'abc\td\ne');
  });
  it('replaces lone surrogates instead of producing invalid UTF-8', () => {
    assert.equal(normalizeText('x\uD800y'), 'x�y');
  });
});

describe('parseMarkdown', () => {
  it('tracks the heading path and takes the first h1 as title', () => {
    const { title, blocks } = parseMarkdown('# File system\n\nIntro.\n\n## fs.readFile\n\nReads a file.\n\n### Options\n\nEncoding.\n\n## fs.stat\n\nStats.');
    assert.equal(title, 'File system');
    assert.deepEqual(blocks.map((b) => [b.headingPath, b.text]), [
      [['File system'], 'Intro.'],
      [['File system', 'fs.readFile'], 'Reads a file.'],
      [['File system', 'fs.readFile', 'Options'], 'Encoding.'],
      [['File system', 'fs.stat'], 'Stats.'],
    ]);
  });

  it('does not treat # inside a code fence as a heading', () => {
    const { blocks } = parseMarkdown('# A\n\n```bash\n# not a heading\nls\n```\n\nAfter.');
    assert.equal(blocks.length, 2);
    assert.equal(blocks[0]!.code, true);
    assert.equal(blocks[0]!.text, '```bash\n# not a heading\nls\n```');
    assert.deepEqual(blocks[1]!.headingPath, ['A']);
  });

  it('strips comments, reference definitions and link syntax', () => {
    const md = '# T\n\n<!-- YAML\nadded: v0.1\n-->\n\nSee [the docs](https://x.y) and [`fs.Stats`][].\n\n[`fs.Stats`]: #class-fsstats';
    const { blocks } = parseMarkdown(md);
    assert.deepEqual(blocks.map((b) => b.text), ['See the docs and `fs.Stats`.']);
  });

  it('cleans markup out of headings and handles skipped levels', () => {
    const { blocks } = parseMarkdown('# Top\n\n### `fs.open(path[, flags])`\n\nBody.');
    assert.deepEqual(blocks[0]!.headingPath, ['Top', 'fs.open(path[, flags])']);
  });

  it('keeps code in headings literal', () => {
    const { blocks } = parseMarkdown(
      '# Top\n\n## `child_process.exec(command[, options][, callback])`\n\nA.\n\n' +
        '## [`fs.rm()`](fs.md) and __bold__ *em* snake_case\n\nB.',
    );
    assert.deepEqual(blocks.map((b) => b.headingPath[1]), [
      'child_process.exec(command[, options][, callback])',
      'fs.rm() and bold em snake_case',
    ]);
  });

  it('keeps the code of an unclosed fence', () => {
    const { blocks } = parseMarkdown('```js\nconst a = 1;');
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0]!.code, true);
  });

  it('returns no blocks for an empty or comment-only document', () => {
    assert.equal(parseMarkdown('').blocks.length, 0);
    assert.equal(parseMarkdown('<!-- nothing -->\n\n   \n').blocks.length, 0);
  });
});

describe('parseHtml', () => {
  it('drops page chrome and keeps headings, paragraphs and code', () => {
    const html = `<!doctype html><html><head><title>Docs</title><style>p{}</style></head><body>
      <nav>Home | About</nav>
      <main><h1>Streams</h1><p>Streams are <b>everywhere</b> &amp; useful.</p>
      <h2>Readable</h2><ul><li>one</li><li>two</li></ul><pre><code>stream.pipe(out)</code></pre></main>
      <footer>© 2026</footer><script>alert(1)</script></body></html>`;
    const { title, blocks } = parseHtml(html);
    assert.equal(title, 'Streams');
    assert.deepEqual(blocks.map((b) => [b.headingPath.join(' > '), b.text]), [
      ['Streams', 'Streams are everywhere & useful.'],
      ['Streams > Readable', 'one'],
      ['Streams > Readable', 'two'],
      ['Streams > Readable', 'stream.pipe(out)'],
    ]);
    assert.equal(blocks[3]!.code, true);
  });

  it('skips hidden elements, edit links and citation markers', () => {
    const { blocks } = parseHtml('<main><h2>Process<span class="mw-editsection">[edit]</span></h2><p>Text<sup class="reference">[1]</sup> here.<span aria-hidden="true">icon</span></p><div hidden>secret</div></main>');
    assert.deepEqual(blocks.map((b) => [b.headingPath, b.text]), [[['Process'], 'Text here.']]);
  });

  it('falls back to the <title> when there is no h1', () => {
    assert.equal(parseHtml('<html><head><title> Page </title></head><body><p>x</p></body></html>').title, 'Page');
  });
});

describe('detectFormat', () => {
  it('trusts PDF magic bytes over the name', () => {
    assert.equal(detectFormat(enc('%PDF-1.7 ...'), 'notes.txt'), 'pdf');
  });
  it('rejects a file that claims to be a PDF but is not', () => {
    assert.equal(detectFormat(enc('hello'), 'fake.pdf'), null);
  });
  it('uses content type, then extension, then sniffing', () => {
    assert.equal(detectFormat(enc('# hi'), 'x', 'text/markdown; charset=utf-8'), 'markdown');
    assert.equal(detectFormat(enc('# hi'), 'https://x.y/doc/api/fs.md', 'text/plain'), 'markdown');
    assert.equal(detectFormat(enc('<!DOCTYPE html><p>x'), 'page'), 'html');
    assert.equal(detectFormat(enc('plain words'), 'notes'), 'text');
  });
  it('rejects binary data', () => {
    assert.equal(detectFormat(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]), 'image.png'), null);
    assert.equal(detectFormat(enc('x'), 'a.zip', 'application/zip'), null);
  });
});

describe('parseText', () => {
  it('splits paragraphs on blank lines', () => {
    assert.deepEqual(parseText('one\nline\n\n\n two ').blocks.map((b) => b.text), ['one\nline', 'two']);
  });
});
