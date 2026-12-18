import { pdfjs } from './pdfjs';
import { extractDoisFromText } from './util';
import { parseArticle, type PdfLine, type ParsedArticle } from './pdfparse';

export interface PdfInfo {
  doi?: string;
  title?: string;
  firstPageText: string;
  parsed?: ParsedArticle;
}

/** Extrai texto das duas primeiras páginas para localizar DOI e título. */
export async function extractPdfInfo(file: File): Promise<PdfInfo> {
  const data = await file.arrayBuffer();
  const loadingTask = pdfjs.getDocument({ data });
  const doc = await loadingTask.promise;
  try {
    const max = Math.min(doc.numPages, 2);
    const chunks: string[] = [];
    const lines: PdfLine[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const items = (content.items as Array<{ str?: string; transform?: number[]; height?: number }>) ?? [];
      if (i <= max) chunks.push(items.map((it) => it.str ?? '').join(' '));
      // agrupa por linha (mesma coordenada y), na ordem de leitura
      const rows: Array<{ y: number; size: number; parts: Array<{ x: number; s: string }> }> = [];
      for (const it of items) {
        if (!it.str || !it.str.trim() || !it.transform) continue;
        const y = Math.round(it.transform[5]);
        const size = Math.round((it.height || Math.abs(it.transform[3]) || 0) * 10) / 10;
        let row = rows.find((r) => Math.abs(r.y - y) <= 2);
        if (!row) rows.push((row = { y, size, parts: [] }));
        row.size = Math.max(row.size, size);
        row.parts.push({ x: it.transform[4], s: it.str });
      }
      rows.sort((a, b) => b.y - a.y);
      for (const r of rows) {
        r.parts.sort((a, b) => a.x - b.x);
        lines.push({ text: r.parts.map((p) => p.s).join(' ').replace(/\s+/g, ' ').trim(), size: r.size, page: i, y: r.y });
      }
    }
    const text = chunks.join('\n');
    let title = '';
    try {
      const meta = await doc.getMetadata();
      title = String((meta as any)?.info?.Title || '').trim();
    } catch {
      title = '';
    }
    const dois = extractDoisFromText(text);
    let parsed: ParsedArticle | undefined;
    try {
      parsed = parseArticle(lines);
    } catch {
      parsed = undefined;
    }
    return { doi: dois[0], title: (title && !/^(untitled|sem t[ií]tulo|microsoft word|document)\b|\.(pdf|docx?|tex)$/i.test(title) ? title : parsed?.title || title) || undefined, firstPageText: text, parsed };
  } finally {
    try {
      await loadingTask.destroy();
    } catch {
      // ignora
    }
  }
}
