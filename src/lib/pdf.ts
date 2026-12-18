import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { extractDoisFromText } from './util';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export interface PdfInfo {
  doi?: string;
  title?: string;
  firstPageText: string;
}

/** Extrai texto das duas primeiras páginas para localizar DOI e título. */
export async function extractPdfInfo(file: File): Promise<PdfInfo> {
  const data = await file.arrayBuffer();
  const loadingTask = pdfjs.getDocument({ data });
  const doc = await loadingTask.promise;
  try {
    const max = Math.min(doc.numPages, 2);
    const chunks: string[] = [];
    for (let i = 1; i <= max; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const items = (content.items as Array<{ str?: string }>) ?? [];
      chunks.push(items.map((it) => it.str ?? '').join(' '));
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
    return { doi: dois[0], title: title || undefined, firstPageText: text };
  } finally {
    try {
      await loadingTask.destroy();
    } catch {
      // ignora
    }
  }
}
