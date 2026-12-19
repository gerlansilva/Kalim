import { looksScanned, ocrPageContent } from './ocr';
import { pdfjs } from './pdfjs';
import { extractDoisFromText } from './util';
import { parseArticle, type PdfLine, type ParsedArticle } from './pdfparse';

export interface PdfInfo {
  doi?: string;
  title?: string;
  firstPageText: string;
  parsed?: ParsedArticle;
}

interface RawItem {
  str?: string;
  transform?: number[];
  height?: number;
  width?: number;
}

/**
 * Linhas de uma página na ordem de leitura. Em página de duas colunas (comum em artigo de evento),
 * lê a coluna da esquerda e depois a da direita, em vez de misturar as duas na mesma linha.
 */
export function pageLines(items: RawItem[], page: number, pageWidth: number): PdfLine[] {
  type Row = { y: number; size: number; parts: Array<{ x: number; w: number; s: string }> };
  const rows: Row[] = [];
  for (const it of items) {
    if (!it.str || !it.str.trim() || !it.transform) continue;
    const y = Math.round(it.transform[5]);
    const size = Math.round((it.height || Math.abs(it.transform[3]) || 0) * 10) / 10;
    let row = rows.find((r) => Math.abs(r.y - y) <= 2);
    if (!row) rows.push((row = { y, size, parts: [] }));
    row.size = Math.max(row.size, size);
    row.parts.push({ x: it.transform[4], w: it.width || 0, s: it.str });
  }
  const mid = pageWidth / 2;
  const crosses = (p: { x: number; w: number }) => p.x < mid - 10 && p.x + p.w > mid + 10;
  let twoCol = false;
  if (pageWidth > 0) {
    const all = rows.flatMap((r) => r.parts).filter((p) => p.w > 0);
    const left = all.filter((p) => p.x + p.w <= mid + 6).length;
    const right = all.filter((p) => p.x >= mid - 6).length;
    const cross = all.filter(crosses).length;
    twoCol = all.length >= 16 && left >= 8 && right >= 8 && cross <= all.length * 0.12;
  }
  const toLine = (r: { y: number; size: number; parts: Array<{ x: number; s: string }> }): PdfLine => {
    const parts = [...r.parts].sort((a, b) => a.x - b.x);
    return { text: parts.map((p) => p.s).join(' ').replace(/\s+/g, ' ').trim(), size: r.size, page, y: r.y };
  };
  if (!twoCol) {
    return rows.sort((a, b) => b.y - a.y).map(toLine);
  }
  // linhas de largura total separam trechos; dentro de cada trecho: coluna esquerda, depois a direita
  const ordered = rows.sort((a, b) => b.y - a.y);
  const out: PdfLine[] = [];
  let segL: PdfLine[] = [];
  let segR: PdfLine[] = [];
  const flush = () => {
    out.push(...segL, ...segR);
    segL = [];
    segR = [];
  };
  for (const r of ordered) {
    if (r.parts.some(crosses)) {
      flush();
      out.push(toLine(r));
      continue;
    }
    const l = r.parts.filter((p) => p.x + p.w / 2 < mid);
    const rt = r.parts.filter((p) => p.x + p.w / 2 >= mid);
    if (l.length) segL.push(toLine({ ...r, parts: l }));
    if (rt.length) segR.push(toLine({ ...r, parts: rt }));
  }
  flush();
  return out;
}

/** Extrai texto das duas primeiras páginas para localizar DOI e título. */
export async function extractPdfInfo(file: File): Promise<PdfInfo> {
  const data = await file.arrayBuffer();
  const loadingTask = pdfjs.getDocument({ data });
  const doc = await loadingTask.promise;
  try {
    const max = Math.min(doc.numPages, 2);
    const chunkByPage = new Map<number, string>();
    const linesByPage: PdfLine[][] = [];
    const pages = Array.from({ length: doc.numPages }, (_, k) => k + 1);
    const metadataPromise = doc.getMetadata().catch(() => null);
    // Lê as páginas em pequenos lotes paralelos: PDFs longos (e celulares) ficam bem mais rápidos.
    const BATCH = 4;
    for (let start = 0; start < pages.length; start += BATCH) {
      const batch = await Promise.all(
        pages.slice(start, start + BATCH).map(async (i) => {
          const page = await doc.getPage(i);
          let content: any = await page.getTextContent();
          // PDF escaneado: lê as duas primeiras páginas por OCR para achar DOI e título.
          if (i <= max && looksScanned(content)) {
            try {
              content = await ocrPageContent(page, `import:${file.name}:${file.size}`);
            } catch {
              // sem internet para baixar o motor de OCR: segue sem texto
            }
          }
          const items = (content.items as Array<{ str?: string; transform?: number[]; height?: number; width?: number }>) ?? [];
          const pageWidth = (page.view?.[2] ?? 0) - (page.view?.[0] ?? 0);
          return { i, items, pageWidth };
        }),
      );
      for (const { i, items, pageWidth } of batch) {
        if (i <= max) chunkByPage.set(i, items.map((it) => it.str ?? '').join(' '));
        linesByPage[i - 1] = pageLines(items, i, pageWidth);
      }
    }
    const text = pages.slice(0, max).map((i) => chunkByPage.get(i) || '').join('\n');
    const lines = linesByPage.flat();
    let title = '';
    try {
      const meta = await metadataPromise;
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
    return { doi: dois[0], title: (title && !/^\(?(untitled|anonymous|sem t[ií]tulo|microsoft word|document)\b|\.(pdf|docx?|tex)$/i.test(title) ? title : parsed?.title || title) || undefined, firstPageText: text, parsed };
  } finally {
    try {
      await loadingTask.destroy();
    } catch {
      // ignora
    }
  }
}
