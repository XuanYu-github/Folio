import test from 'node:test';
import assert from 'node:assert/strict';
import {
  csvToMarkdownTable,
  parseCsvContent,
  parsePptxSlideXml,
  resolveZipPath,
  sanitizeDocumentHtml,
  sortCsvRows,
  splitTxtIntoChapters,
} from './documentUtils';
import { documentEngine } from '../services/documentEngine';

test('resolveZipPath resolves relative EPUB/PPTX archive paths without escaping root', () => {
  assert.equal(resolveZipPath('OEBPS/content.opf', 'ch1.xhtml'), 'OEBPS/ch1.xhtml');
  assert.equal(resolveZipPath('ppt/slides/slide1.xml', '../media/img1.png'), 'ppt/media/img1.png');
  assert.equal(resolveZipPath('OEBPS/text/ch1.xhtml', '../../../../../etc/passwd'), 'etc/passwd');
});

test('sanitizeDocumentHtml strips script/iframe/event handlers and javascript URLs', () => {
  const dirty =
    '<p onclick="alert(1)">Safe</p><script>evil()</script><a href="javascript:alert(2)">Link</a><iframe src="https://x"></iframe>';
  const clean = sanitizeDocumentHtml(dirty);
  assert.ok(clean.includes('Safe'));
  assert.ok(!clean.includes('<script'));
  assert.ok(!clean.includes('<iframe'));
  assert.ok(!clean.includes('onclick'));
  assert.ok(!clean.includes('javascript:'));
});

test('parseCsvContent, sortCsvRows, and csvToMarkdownTable handle CSV & TSV accurately', () => {
  const csv = '\uFEFF引擎,内存MB,延迟ms\nMuPDF,18,12\npdf.js,42,35\nFullCanvas,2400,0\n';
  const parsed = parseCsvContent(csv, true);
  assert.equal(parsed.headers.length, 3);
  assert.equal(parsed.totalRows, 3);
  assert.equal(parsed.delimiter, ',');

  const sorted = sortCsvRows(parsed.rows, 1, 'asc');
  assert.equal(sorted[0][0], 'MuPDF');
  assert.equal(sorted[2][0], 'FullCanvas');

  const md = csvToMarkdownTable(parsed.headers, sorted);
  assert.ok(md.includes('| 引擎 | 内存MB | 延迟ms |'));
  assert.ok(md.includes('| MuPDF | 18 | 12 |'));
});

test('splitTxtIntoChapters detects Chinese and English chapter titles', () => {
  const sample = '第一章 起步\n这是第一段内容。\n\n第二章 进阶\n这是第二章内容。';
  const chapters = splitTxtIntoChapters(sample, 'novel.txt');
  assert.equal(chapters.length, 2);
  assert.equal(chapters[0].title, '第一章 起步');
  assert.equal(chapters[1].title, '第二章 进阶');
});

test('parsePptxSlideXml extracts title, bullets, tables, and notes cleanly', () => {
  const xml = `<p:sld><p:cSld><p:spTree>
    <p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>Overview</a:t></a:r></a:p></p:txBody></p:sp>
    <p:sp><p:txBody><a:p><a:pPr lvl="0"/><a:r><a:t>Point A</a:t></a:r></a:p><a:p><a:pPr lvl="1"/><a:r><a:t>Sub B</a:t></a:r></a:p></p:txBody></p:sp>
    <a:tbl><a:tr><a:tc><a:t>Col1</a:t></a:tc><a:tc><a:t>Col2</a:t></a:tc></a:tr></a:tbl>
  </p:spTree></p:cSld></p:sld>`;
  const slide = parsePptxSlideXml(xml, 1, '<p:notes><a:t>Speaker memo</a:t></p:notes>');
  assert.equal(slide.title, 'Overview');
  assert.equal(slide.blocks.length, 2);
  assert.equal(slide.blocks[1].level, 1);
  assert.equal(slide.tables.length, 1);
  assert.equal(slide.notes, 'Speaker memo');
});

test('documentEngine generates and parses real EPUB and PPTX archives end-to-end', async () => {
  const epubBytes = await documentEngine.generateSampleEpub();
  const book = await documentEngine.parseEpub(epubBytes, 'guide.epub');
  assert.equal(book.format, 'epub');
  assert.equal(book.chapters.length, 3);
  assert.ok(book.title.includes('极简数字阅读'));

  const pptxBytes = await documentEngine.generateSamplePptx();
  const deck = await documentEngine.parsePptx(pptxBytes, 'deck.pptx');
  assert.equal(deck.slides.length, 3);
  assert.ok(deck.slides[0].notes.includes('开场说明'));
  assert.equal(deck.slides[1].tables.length, 1);
});
