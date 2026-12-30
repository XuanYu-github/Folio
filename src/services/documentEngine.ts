import JSZip from 'jszip';
import mammoth from 'mammoth';
import type { DocumentOutlineItem } from '../types';
import {
  decodeXmlEntities,
  escapeHtmlText,
  parseCsvContent,
  parsePptxSlideXml,
  resolveZipPath,
  sanitizeDocumentHtml,
  splitTxtIntoChapters,
  type ParsedCsvData,
  type PptxSlideData,
} from '../utils/documentUtils';

export interface EbookChapter {
  id: string;
  title: string;
  /** Strictly sanitized HTML safe to render in the ebook viewport */
  sanitizedHtml: string;
}

export interface ParsedEbook {
  title: string;
  author: string;
  format: 'epub' | 'fb2' | 'txt';
  chapters: EbookChapter[];
  outline: DocumentOutlineItem[];
}

export interface ParsedDocx {
  title: string;
  sanitizedHtml: string;
  outline: DocumentOutlineItem[];
  wordCount: number;
  warnings: string[];
}

export interface ParsedPptx {
  title: string;
  slides: PptxSlideData[];
  outline: DocumentOutlineItem[];
}

/**
 * Decoupled Multi-Format Document Engine.
 * Encapsulates EPUB, FB2, TXT, DOCX, PPTX, and CSV parsing behind clean TypeScript contracts
 * so UI components never import jszip, mammoth, or papaparse directly.
 */
export interface IDocumentEngine {
  parseEpub(bytes: Uint8Array, fileName: string): Promise<ParsedEbook>;
  parseFb2(xmlText: string, fileName: string): ParsedEbook;
  parseTxt(text: string, fileName: string): ParsedEbook;
  parseDocx(bytes: Uint8Array, fileName: string): Promise<ParsedDocx>;
  parsePptx(bytes: Uint8Array, fileName: string): Promise<ParsedPptx>;
  parseCsv(text: string, firstRowIsHeader?: boolean): ParsedCsvData;
  generateSampleEpub(): Promise<Uint8Array>;
  generateSamplePptx(): Promise<Uint8Array>;
}

const MAX_ARCHIVE_ITEMS = 300;
const SAFE_IMAGE_MIMES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
};

function getSafeImageMime(path: string): string | null {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  return SAFE_IMAGE_MIMES[ext] ?? null;
}

function stripTags(html: string): string {
  return decodeXmlEntities(html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

class WebDocumentEngine implements IDocumentEngine {
  async parseEpub(bytes: Uint8Array, fileName: string): Promise<ParsedEbook> {
    const zip = await JSZip.loadAsync(bytes);

    // 1. Locate OPF package path via META-INF/container.xml
    let opfPath = '';
    const containerFile = zip.file('META-INF/container.xml');
    if (containerFile) {
      const containerXml = await containerFile.async('string');
      const m = containerXml.match(/full-path\s*=\s*["']([^"']+)["']/i);
      if (m) opfPath = m[1];
    }
    if (!opfPath) {
      const foundOpf = Object.keys(zip.files).find((k) => k.toLowerCase().endsWith('.opf'));
      if (!foundOpf) {
        throw new Error('无效的 EPUB 文件：未找到 OPF 清单文件');
      }
      opfPath = foundOpf;
    }

    const opfEntry = zip.file(opfPath);
    if (!opfEntry) {
      throw new Error(`无法读取 EPUB 清单：${opfPath}`);
    }
    const opfXml = await opfEntry.async('string');

    // 2. Metadata (title & creator)
    const titleMatch = opfXml.match(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i);
    const authorMatch = opfXml.match(/<dc:creator[^>]*>([\s\S]*?)<\/dc:creator>/i);
    const title = titleMatch ? stripTags(titleMatch[1]) : fileName.replace(/\.epub$/i, '');
    const author = authorMatch ? stripTags(authorMatch[1]) : '未知作者';

    // 3. Manifest map: id -> { href, mediaType }
    const manifest = new Map<string, { href: string; mediaType: string }>();
    const itemMatches = opfXml.matchAll(/<item\b([^>]+?)\/?>/gi);
    let ncxHref = '';
    let navHref = '';

    for (const m of itemMatches) {
      const attrs = m[1];
      const id = attrs.match(/\bid\s*=\s*["']([^"']+)["']/i)?.[1];
      const href = attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
      const mediaType = attrs.match(/\bmedia-type\s*=\s*["']([^"']+)["']/i)?.[1] ?? '';
      const props = attrs.match(/\bproperties\s*=\s*["']([^"']+)["']/i)?.[1] ?? '';
      if (id && href) {
        manifest.set(id, { href: decodeURIComponent(href), mediaType });
        if (mediaType.includes('dtbncx') || href.toLowerCase().endsWith('.ncx')) {
          ncxHref = decodeURIComponent(href);
        }
        if (props.split(/\s+/).includes('nav')) {
          navHref = decodeURIComponent(href);
        }
      }
    }

    // 4. Parse NCX / NAV TOC labels by resolved chapter path
    const tocLabelByPath = new Map<string, string>();
    if (ncxHref) {
      const ncxPath = resolveZipPath(opfPath, ncxHref);
      const ncxEntry = zip.file(ncxPath);
      if (ncxEntry) {
        const ncxXml = await ncxEntry.async('string');
        const navPoints = ncxXml.matchAll(/<navPoint\b[\s\S]*?<\/navPoint>/gi);
        for (const np of navPoints) {
          const textM = np[0].match(/<navLabel[^>]*>[\s\S]*?<text[^>]*>([\s\S]*?)<\/text>/i);
          const srcM = np[0].match(/<content[^>]*src\s*=\s*["']([^"']+)["']/i);
          if (textM && srcM) {
            const targetPath = resolveZipPath(ncxPath, decodeURIComponent(srcM[1]));
            if (targetPath && !tocLabelByPath.has(targetPath)) {
              tocLabelByPath.set(targetPath, stripTags(textM[1]));
            }
          }
        }
      }
    } else if (navHref) {
      const navPath = resolveZipPath(opfPath, navHref);
      const navEntry = zip.file(navPath);
      if (navEntry) {
        const navHtml = await navEntry.async('string');
        const links = navHtml.matchAll(/<a[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi);
        for (const lk of links) {
          const targetPath = resolveZipPath(navPath, decodeURIComponent(lk[1]));
          const label = stripTags(lk[2]);
          if (targetPath && label && !tocLabelByPath.has(targetPath)) {
            tocLabelByPath.set(targetPath, label);
          }
        }
      }
    }

    // 5. Spine reading order
    const spineIds: string[] = [];
    const spineMatches = opfXml.matchAll(/<itemref\b([^>]+?)\/?>/gi);
    for (const sm of spineMatches) {
      const idref = sm[1].match(/\bidref\s*=\s*["']([^"']+)["']/i)?.[1];
      if (idref) spineIds.push(idref);
      if (spineIds.length >= MAX_ARCHIVE_ITEMS) break;
    }

    // 6. Read each spine chapter, inline safe bitmap images, and sanitize HTML
    const chapters: EbookChapter[] = [];
    const imageCache = new Map<string, string>();

    for (let i = 0; i < spineIds.length; i += 1) {
      const item = manifest.get(spineIds[i]);
      if (!item) continue;
      const chapterPath = resolveZipPath(opfPath, item.href);
      const entry = zip.file(chapterPath);
      if (!entry) continue;

      let rawHtml = await entry.async('string');
      const bodyMatch = rawHtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
      const innerHtml = bodyMatch ? bodyMatch[1] : rawHtml;

      // Replace relative <img src="..."> with safe data:image/... URIs
      const imgTags = Array.from(
        innerHtml.matchAll(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi)
      );
      let resolvedHtml = innerHtml;
      for (const imgMatch of imgTags) {
        const rawSrc = imgMatch[1];
        if (/^(?:https?:|data:)/i.test(rawSrc)) continue;
        const imgPath = resolveZipPath(chapterPath, decodeURIComponent(rawSrc));
        const mime = getSafeImageMime(imgPath);
        if (!mime) continue;

        let dataUrl = imageCache.get(imgPath);
        if (!dataUrl) {
          const imgEntry = zip.file(imgPath);
          if (imgEntry) {
            const b64 = await imgEntry.async('base64');
            dataUrl = `data:${mime};base64,${b64}`;
            imageCache.set(imgPath, dataUrl);
          }
        }
        if (dataUrl) {
          resolvedHtml = resolvedHtml.replace(rawSrc, dataUrl);
        }
      }

      const sanitized = sanitizeDocumentHtml(resolvedHtml);
      const headingMatch = sanitized.match(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i);
      const fallbackChapterTitle = headingMatch
        ? stripTags(headingMatch[1])
        : `第 ${chapters.length + 1} 章`;
      const chapterTitle = tocLabelByPath.get(chapterPath) || fallbackChapterTitle;

      if (stripTags(sanitized).length > 0 || sanitized.includes('<img')) {
        chapters.push({
          id: `epub-ch-${chapters.length + 1}`,
          title: chapterTitle,
          sanitizedHtml: sanitized,
        });
      }
    }

    if (chapters.length === 0) {
      throw new Error('未能从该 EPUB 中提取到可阅读章节');
    }

    const outline: DocumentOutlineItem[] = chapters.map((ch, idx) => ({
      id: ch.id,
      title: ch.title,
      targetIndex: idx + 1,
      level: 1,
    }));

    return { title, author, format: 'epub', chapters, outline };
  }

  parseFb2(xmlText: string, fileName: string): ParsedEbook {
    const titleMatch = xmlText.match(/<book-title[^>]*>([\s\S]*?)<\/book-title>/i);
    const firstName = xmlText.match(/<first-name[^>]*>([\s\S]*?)<\/first-name>/i)?.[1] ?? '';
    const lastName = xmlText.match(/<last-name[^>]*>([\s\S]*?)<\/last-name>/i)?.[1] ?? '';
    const title = titleMatch ? stripTags(titleMatch[1]) : fileName.replace(/\.fb2$/i, '');
    const author = `${stripTags(firstName)} ${stripTags(lastName)}`.trim() || '未知作者';

    const bodyMatch = xmlText.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    const bodyXml = bodyMatch ? bodyMatch[1] : xmlText;

    const sectionMatches = Array.from(bodyXml.matchAll(/<section\b[^>]*>([\s\S]*?)<\/section>/gi));
    const chapters: EbookChapter[] = [];

    const convertSectionXmlToHtml = (secXml: string): { heading: string; html: string } => {
      const secTitleMatch = secXml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const heading = secTitleMatch ? stripTags(secTitleMatch[1]) : '';
      const rest = secXml.replace(/<title[^>]*>[\s\S]*?<\/title>/i, '');
      const paras = Array.from(rest.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi))
        .map((m) => `<p>${escapeHtmlText(stripTags(m[1]))}</p>`)
        .join('\n');
      const headingHtml = heading ? `<h2>${escapeHtmlText(heading)}</h2>\n` : '';
      return { heading, html: sanitizeDocumentHtml(`${headingHtml}${paras}`) };
    };

    if (sectionMatches.length > 0) {
      sectionMatches.slice(0, MAX_ARCHIVE_ITEMS).forEach((m, idx) => {
        const { heading, html } = convertSectionXmlToHtml(m[1]);
        if (stripTags(html)) {
          chapters.push({
            id: `fb2-ch-${idx + 1}`,
            title: heading || `第 ${idx + 1} 节`,
            sanitizedHtml: html,
          });
        }
      });
    } else {
      const { html } = convertSectionXmlToHtml(bodyXml);
      chapters.push({
        id: 'fb2-ch-1',
        title,
        sanitizedHtml: html || `<p>${escapeHtmlText(stripTags(bodyXml))}</p>`,
      });
    }

    const outline: DocumentOutlineItem[] = chapters.map((ch, idx) => ({
      id: ch.id,
      title: ch.title,
      targetIndex: idx + 1,
      level: 1,
    }));

    return { title, author, format: 'fb2', chapters, outline };
  }

  parseTxt(text: string, fileName: string): ParsedEbook {
    const rawChapters = splitTxtIntoChapters(text, fileName);
    const chapters: EbookChapter[] = rawChapters.map((ch) => ({
      id: ch.id,
      title: ch.title,
      sanitizedHtml: sanitizeDocumentHtml(
        `<h2>${escapeHtmlText(ch.title)}</h2>\n${ch.paragraphs
          .map((p) => `<p>${escapeHtmlText(p)}</p>`)
          .join('\n')}`
      ),
    }));

    const outline: DocumentOutlineItem[] = chapters.map((ch, idx) => ({
      id: ch.id,
      title: ch.title,
      targetIndex: idx + 1,
      level: 1,
    }));

    return {
      title: fileName.replace(/\.txt$/i, ''),
      author: '纯文本电子书',
      format: 'txt',
      chapters,
      outline,
    };
  }

  async parseDocx(bytes: Uint8Array, fileName: string): Promise<ParsedDocx> {
    const arrayBuffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer;
    const result = await mammoth.convertToHtml({ arrayBuffer });
    const sanitized = sanitizeDocumentHtml(result.value);

    // Inject deterministic heading IDs and build outline
    const outline: DocumentOutlineItem[] = [];
    let headingSeq = 0;
    const htmlWithIds = sanitized.replace(
      /<h([1-4])([^>]*)>([\s\S]*?)<\/h\1>/gi,
      (_match, lvlStr: string, attrs: string, inner: string) => {
        headingSeq += 1;
        const id = `docx-h-${headingSeq}`;
        const text = stripTags(inner);
        if (text) {
          outline.push({
            id,
            title: text,
            targetIndex: headingSeq,
            level: Number(lvlStr),
          });
        }
        return `<h${lvlStr}${attrs} id="${id}">${inner}</h${lvlStr}>`;
      }
    );

    const plainText = stripTags(sanitized);
    const wordCount = plainText.replace(/\s+/g, '').length;

    return {
      title: fileName.replace(/\.docx$/i, ''),
      sanitizedHtml: htmlWithIds,
      outline,
      wordCount,
      warnings: result.messages.map((m) => m.message).slice(0, 5),
    };
  }

  async parsePptx(bytes: Uint8Array, fileName: string): Promise<ParsedPptx> {
    const zip = await JSZip.loadAsync(bytes);

    // Locate slide XML entries sorted by natural slide index
    const slidePaths = Object.keys(zip.files)
      .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
      .sort((a, b) => {
        const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
        const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
        return na - nb;
      })
      .slice(0, MAX_ARCHIVE_ITEMS);

    if (slidePaths.length === 0) {
      throw new Error('未能从该 PPTX 中找到有效幻灯片（仅支持 .pptx 格式）');
    }

    const slides: PptxSlideData[] = [];

    for (let i = 0; i < slidePaths.length; i += 1) {
      const slidePath = slidePaths[i];
      const slideEntry = zip.file(slidePath);
      if (!slideEntry) continue;

      const slideXml = await slideEntry.async('string');
      const slideFileName = slidePath.split('/').pop() ?? '';
      const relsPath = `ppt/slides/_rels/${slideFileName}.rels`;
      const relsEntry = zip.file(relsPath);

      const images: string[] = [];
      let notesXml = '';

      if (relsEntry) {
        const relsXml = await relsEntry.async('string');
        const relMatches = relsXml.matchAll(/<Relationship\b([^>]+?)\/?>/gi);
        for (const rm of relMatches) {
          const attrs = rm[1];
          const type = attrs.match(/\bType\s*=\s*["']([^"']+)["']/i)?.[1] ?? '';
          const target = attrs.match(/\bTarget\s*=\s*["']([^"']+)["']/i)?.[1] ?? '';
          if (!target) continue;

          const resolved = resolveZipPath(slidePath, decodeURIComponent(target));
          if (type.includes('/image')) {
            const mime = getSafeImageMime(resolved);
            if (mime) {
              const imgFile = zip.file(resolved);
              if (imgFile) {
                const b64 = await imgFile.async('base64');
                images.push(`data:${mime};base64,${b64}`);
              }
            }
          } else if (type.includes('/notesSlide')) {
            const noteFile = zip.file(resolved);
            if (noteFile) {
              notesXml = await noteFile.async('string');
            }
          }
        }
      }

      slides.push(parsePptxSlideXml(slideXml, i + 1, notesXml, images));
    }

    const outline: DocumentOutlineItem[] = slides.map((s) => ({
      id: `pptx-slide-${s.slideNumber}`,
      title: `${s.slideNumber}. ${s.title}`,
      targetIndex: s.slideNumber,
      level: 1,
    }));

    return {
      title: fileName.replace(/\.pptx$/i, ''),
      slides,
      outline,
    };
  }

  parseCsv(text: string, firstRowIsHeader = true): ParsedCsvData {
    return parseCsvContent(text, firstRowIsHeader);
  }

  /**
   * Generates a real, spec-compliant 3-chapter .epub archive in memory so users can test EPUB reading out of the box.
   */
  async generateSampleEpub(): Promise<Uint8Array> {
    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
    zip.file(
      'META-INF/container.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
    );

    zip.file(
      'OEBPS/content.opf',
      `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="BookId">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>极简数字阅读与知识笔记指南</dc:title>
    <dc:creator>Folio 编委会</dc:creator>
    <dc:language>zh-CN</dc:language>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch3" href="ch3.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
    <itemref idref="ch3"/>
  </spine>
</package>`
    );

    zip.file(
      'OEBPS/toc.ncx',
      `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <navMap>
    <navPoint id="np1" playOrder="1"><navLabel><text>第一章：安静的纸面排版美学</text></navLabel><content src="ch1.xhtml"/></navPoint>
    <navPoint id="np2" playOrder="2"><navLabel><text>第二章：多格式对照阅读工作流</text></navLabel><content src="ch2.xhtml"/></navPoint>
    <navPoint id="np3" playOrder="3"><navLabel><text>第三章：本地优先与长期归档</text></navLabel><content src="ch3.xhtml"/></navPoint>
  </navMap>
</ncx>`
    );

    zip.file(
      'OEBPS/ch1.xhtml',
      `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><body>
  <h1>第一章：安静的纸面排版美学</h1>
  <p>优秀的数字阅读工具应当像一张温润的纸张：把界面元素降到最低，让文字、行距与留白成为唯一的视觉焦点。</p>
  <p>在 Folio 中，无论是 EPUB、FB2、纯文本电子书，还是 PDF 论文与 Markdown 笔记，都共享同一套克制的温纸色板与对等分屏规则。</p>
  <blockquote>「少即是多」并非削减能力，而是让每项功能只在真正需要时悄然出现。</blockquote>
  <p>你可以在左侧边栏点击「大纲」切换章节，或使用下方控制栏调节字号与版面宽度，与右侧 Markdown 窗格并排整理读书笔记。</p>
</body></html>`
    );

    zip.file(
      'OEBPS/ch2.xhtml',
      `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><body>
  <h1>第二章：多格式对照阅读工作流</h1>
  <p>日常研究与资料整理往往跨越多种文档格式：论文常为 PDF，书籍常为 EPUB，报告可能是 DOCX，汇报材料为 PPTX，而实验数据则是 CSV。</p>
  <ul>
    <li><strong>电子书阅读</strong>：支持 EPUB / FB2 / TXT，自动解析目录与章节结构。</li>
    <li><strong>办公文档预览</strong>：直接打开本地 DOCX 与 PPTX，无需离开工作台即可对照摘录。</li>
    <li><strong>数据表格分析</strong>：打开 CSV / TSV 即可即时检索、列排序，并一键复制为 Markdown 表格粘贴到笔记中。</li>
  </ul>
</body></html>`
    );

    zip.file(
      'OEBPS/ch3.xhtml',
      `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><body>
  <h1>第三章：本地优先与长期归档</h1>
  <p>所有文档解析均在本地沙盒完成，不上传任何私有文件。底层文件服务、PDF 渲染引擎与多格式文档解析器均已完成接口解耦，随时可无缝接入 Tauri v2 原生桌面端。</p>
</body></html>`
    );

    return zip.generateAsync({ type: 'uint8array' });
  }

  /**
   * Generates a real, valid 3-slide .pptx archive in memory for out-of-the-box preview & testing.
   */
  async generateSamplePptx(): Promise<Uint8Array> {
    const zip = new JSZip();
    const makeSlide = (title: string, bullets: string[], table?: string[][]) => {
      const bulletXml = bullets
        .map(
          (b, idx) =>
            `<a:p><a:pPr lvl="${idx > 0 && b.startsWith('  ') ? 1 : 0}"/><a:r><a:t>${escapeHtmlText(
              b.trim()
            )}</a:t></a:r></a:p>`
        )
        .join('');
      const tableXml = table
        ? `<a:tbl>${table
            .map(
              (row) =>
                `<a:tr>${row
                  .map((c) => `<a:tc><a:txBody><a:p><a:r><a:t>${escapeHtmlText(c)}</a:t></a:r></a:p></a:txBody></a:tc>`)
                  .join('')}</a:tr>`
            )
            .join('')}</a:tbl>`
        : '';
      return `<?xml version="1.0" encoding="UTF-8"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree>
    <p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>${escapeHtmlText(
      title
    )}</a:t></a:r></a:p></p:txBody></p:sp>
    <p:sp><p:nvSpPr><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr><p:txBody>${bulletXml}</p:txBody></p:sp>
    ${tableXml}
  </p:spTree></p:cSld>
</p:sld>`;
    };

    zip.file(
      'ppt/slides/slide1.xml',
      makeSlide('Folio 多格式本地阅读工作台', [
        '统一对等分屏：PDF、Markdown、EPUB、DOCX、PPTX、CSV 无缝对照',
        '  所有文件在当前聚焦窗格打开，绝不打乱左右排版',
        '极简克制界面：无重复按钮、支持上下左右四边停靠悬浮批注条',
      ])
    );
    zip.file(
      'ppt/slides/_rels/slide1.xml.rels',
      `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/></Relationships>`
    );
    zip.file(
      'ppt/notesSlides/notesSlide1.xml',
      `<?xml version="1.0" encoding="UTF-8"?><p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>开场说明：可直接拖入本地 .pptx 文件，自动解析每页标题、要点、表格、图片与演讲者备注。</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>`
    );

    zip.file(
      'ppt/slides/slide2.xml',
      makeSlide(
        '支持格式与底层开源引擎',
        ['所有解析均在 src/services/documentEngine.ts 中完成解耦封装'],
        [
          ['格式类别', '支持扩展名', 'Web 适配引擎'],
          ['PDF 批注与编辑', '.pdf', 'pdfjs-dist + pdf-lib'],
          ['电子书阅读', '.epub / .fb2 / .txt', 'JSZip + DOMPurify'],
          ['办公文档预览', '.docx / .pptx', 'Mammoth + OpenXML'],
          ['数据表格', '.csv / .tsv', 'PapaParse'],
        ]
      )
    );

    zip.file(
      'ppt/slides/slide3.xml',
      makeSlide('面向 Tauri v2 + Rust MuPDF 的演进路线', [
        '保持 React UI 与布局树零改动',
        '文件读写切换至 @tauri-apps/plugin-fs 与原生文件对话框',
        'PDF 渲染切换至 mupdf-rs，获得更低内存占用与毫秒级翻页',
      ])
    );

    return zip.generateAsync({ type: 'uint8array' });
  }
}

export const documentEngine: IDocumentEngine = new WebDocumentEngine();
