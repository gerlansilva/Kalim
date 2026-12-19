/**
 * OCR para PDFs escaneados (tesseract.js, roda no navegador).
 * O resultado vira um "conteúdo de texto" no mesmo formato do pdf.js, então busca, seleção,
 * marcação e leitura de referências funcionam como num PDF com texto embutido.
 */

const TESS_VERSION = '7.0.0';
const WORKER_PATH = `https://cdn.jsdelivr.net/npm/tesseract.js@${TESS_VERSION}/dist/worker.min.js`;
const CORE_PATH = `https://cdn.jsdelivr.net/npm/tesseract.js-core@${TESS_VERSION}`;
const LANG_PATH = 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/por/4.0.0_best_int';

export interface OcrContent {
  items: Array<{ str: string; dir: string; transform: number[]; width: number; height: number; fontName: string; hasEOL: boolean }>;
  styles: Record<string, { fontFamily: string; ascent: number; descent: number; vertical: boolean }>;
  lang?: string;
}

/** Uma página sem texto embutido (ou quase): precisa de OCR. */
export function looksScanned(content: { items?: Array<{ str?: string }> } | null | undefined): boolean {
  const chars = (content?.items ?? []).reduce((n, it) => n + (it.str ?? '').trim().length, 0);
  return chars < 25;
}

let workerPromise: Promise<any> | null = null;

async function getWorker(): Promise<any> {
  if (!workerPromise) {
    workerPromise = (async () => {
      const T: any = await import('tesseract.js');
      const create = T.createWorker ?? T.default?.createWorker;
      return create('por', 1, { workerPath: WORKER_PATH, corePath: CORE_PATH, langPath: LANG_PATH, gzip: true });
    })();
    workerPromise.catch(() => {
      workerPromise = null;
    });
  }
  return workerPromise;
}

export async function terminateOcr(): Promise<void> {
  const p = workerPromise;
  workerPromise = null;
  try {
    const w = await p;
    await w?.terminate();
  } catch {
    // ignora
  }
}

/* ------------------------------ cache (IndexedDB) ------------------------------ */

const DB = 'kalim-ocr';
const STORE = 'pages';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function cacheGet(key: string): Promise<OcrContent | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const r = db.transaction(STORE).objectStore(STORE).get(key);
      r.onsuccess = () => resolve((r.result as OcrContent | undefined) ?? null);
      r.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function cachePut(key: string, value: OcrContent): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // o cache é só um atalho
  }
}

export async function hasOcrCache(docKey: string, pageNumber: number): Promise<boolean> {
  return (await cacheGet(`${docKey}#${pageNumber}`)) != null;
}

/* --------------------------------- OCR da página --------------------------------- */

function collectWords(data: any): Array<{ text: string; x0: number; y0: number; x1: number; y1: number; conf: number; line: number }> {
  const out: Array<{ text: string; x0: number; y0: number; x1: number; y1: number; conf: number; line: number }> = [];
  let lineId = 0;
  const push = (w: any, line: number) => {
    const b = w.bbox;
    if (!b || typeof w.text !== 'string') return;
    out.push({ text: w.text, x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, conf: typeof w.confidence === 'number' ? w.confidence : 100, line });
  };
  if (Array.isArray(data?.blocks)) {
    for (const blk of data.blocks) for (const par of blk.paragraphs ?? []) for (const ln of par.lines ?? []) {
      lineId += 1;
      for (const w of ln.words ?? []) push(w, lineId);
    }
  } else if (Array.isArray(data?.lines)) {
    for (const ln of data.lines) {
      lineId += 1;
      for (const w of ln.words ?? []) push(w, lineId);
    }
  } else if (Array.isArray(data?.words)) {
    for (const w of data.words) push(w, 0);
  }
  return out;
}

const inflight = new Map<string, Promise<OcrContent>>();
let queue: Promise<unknown> = Promise.resolve();

/** Reconhece o texto de uma página do pdf.js e devolve no formato de getTextContent(). */
export function ocrPageContent(page: any, docKey: string): Promise<OcrContent> {
  const key = `${docKey}#${page.pageNumber}`;
  const running = inflight.get(key);
  if (running) return running;
  const job = (async () => {
    const cached = await cacheGet(key);
    if (cached) return cached;
    const result = await new Promise<OcrContent>((resolve, reject) => {
      queue = queue.then(async () => {
        try {
          resolve(await recognize(page));
        } catch (e) {
          reject(e);
        }
      });
    });
    if (result.items.length) await cachePut(key, result);
    return result;
  })();
  inflight.set(key, job);
  job.finally(() => inflight.delete(key)).catch(() => undefined);
  return job;
}

async function recognize(page: any): Promise<OcrContent> {
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(3, Math.max(1.4, 1800 / base.width));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await page.render({ canvas, viewport }).promise;
  const worker = await getWorker();
  const { data } = await worker.recognize(canvas, {}, { blocks: true });
  canvas.width = 0;
  canvas.height = 0;
  const items: OcrContent['items'] = [];
  let prev: { line: number; x1: number; y: number } | null = null;
  for (const w of collectWords(data)) {
    const text = w.text.trim();
    if (!text || w.conf < 30) continue;
    const bl = viewport.convertToPdfPoint(w.x0, w.y1);
    const tr = viewport.convertToPdfPoint(w.x1, w.y0);
    const width = Math.abs(tr[0] - bl[0]);
    const h = Math.abs(tr[1] - bl[1]);
    if (width <= 0 || h <= 0) continue;
    const x = Math.min(bl[0], tr[0]);
    const y = Math.min(bl[1], tr[1]) + h * 0.22;
    const fs = h * 0.88;
    if (prev && prev.line === w.line) {
      const gap = x - prev.x1;
      if (gap > 0) items.push({ str: ' ', dir: 'ltr', transform: [fs, 0, 0, fs, prev.x1, y], width: gap, height: fs, fontName: 'ocr', hasEOL: false });
    } else if (prev && items.length) {
      items[items.length - 1].hasEOL = true;
    }
    items.push({ str: text, dir: 'ltr', transform: [fs, 0, 0, fs, x, y], width, height: fs, fontName: 'ocr', hasEOL: false });
    prev = { line: w.line, x1: x + width, y };
  }
  if (items.length) items[items.length - 1].hasEOL = true;
  return { items, styles: { ocr: { fontFamily: 'sans-serif', ascent: 0.9, descent: -0.2, vertical: false } }, lang: 'por' };
}

/** Texto da página: o embutido no PDF, ou o do OCR quando a página não tem texto. */
export async function pageContentWithOcr(page: any, docKey: string, useOcr: boolean): Promise<any> {
  const embedded = await page.getTextContent();
  if (!useOcr || !looksScanned(embedded)) return embedded;
  try {
    return await ocrPageContent(page, docKey);
  } catch {
    return embedded;
  }
}
