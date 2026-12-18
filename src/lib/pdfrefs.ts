/* Extração de referências bibliográficas do texto de PDFs.
   A parte de parsing é pura (testável sem pdf.js); a leitura do PDF carrega o pdf.js sob demanda. */

const HEADING_RE =
  /^(?:refer[êe]ncias?(?:\s+bibliogr[áa]ficas?)?|references?|bibliography|bibliografia|literatura\s+citada|works\s+cited|cited\s+literature|r[ée]f[ée]rences)\s*:?\s*$/i;
const STOP_RE =
  /^(?:ap[êe]ndices?|appendices?|appendix|anexos?|acknowledg(?:e)?ments?|agradecimentos?|about\s+the\s+authors?|author\s+biograph(?:y|ies)|biographical\s+notes?|gloss[áa]rio|glossary|index|índice)\s*:?\s*$/i;
const YEAR_RE = /\b(?:1[5-9]\d{2}|20\d{2})[a-z]?\b/;
const NUMBERED_RE = /^(?:\[\d{1,3}\]|\(\d{1,3}\)|\d{1,3}[.)])\s*/;
const BRACKET_RE = /\[\d{1,3}\]/g;
const URL_LINE_RE = /^(?:https?:\/\/\S+|www\.\S+|doi:\s*\S+)$/i;
const BOILERPLATE_RE =
  /^(?:downloaded\s+from\b|this\s+article\s+is\b|all\s+rights\s+reserved\b|copyright\s+©|©\s*\d{4}|terms\s+and\s+conditions\b|(?:https?:\/\/)?(?:www\.)?(?:onlinelibrary\.wiley\.com|journals\.sagepub\.com|academic\.oup\.com|tandfonline\.com|link\.springer\.com|sciencedirect\.com)\b)/i;
const STRONG_AUTHOR_RE =
  /^(?:[A-ZÀ-Ý][A-Za-zÀ-ÿ'’\-]+,\s*(?:[A-ZÀ-Ý]\.|[A-ZÀ-Ý][a-zà-ÿ]+|et\s+al\.?|&\s)|[A-ZÀ-Ý]{2,}(?:\s+[A-ZÀ-Ý]{2,})*\s*,|[A-ZÀ-Ý][A-Za-zÀ-ÿ'’\-]+\s+[A-ZÀ-Ý]\.)/;
const ORG_YEAR_RE = /^[A-ZÀ-Ý][^.!?]{2,85}\.\s*\((?:1[5-9]\d{2}|20\d{2})[a-z]?\)/;

function normalizeSpace(s: string): string {
  return String(s ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isNoiseLine(line: string): boolean {
  if (!line) return true;
  if (/^(?:page\s+)?(?:\d{1,4}|[ivxlcdm]{1,7})$/i.test(line)) return true;
  if (/^(?:page\s+)?\d+\s+(?:of|\/)\s+\d+$/i.test(line)) return true;
  if (BOILERPLATE_RE.test(line)) return true;
  return false;
}

/** Junta uma linha quebrada pelo PDF à anterior, desfazendo hifenização de fim de linha. */
function joinWrapped(prev: string, next: string): string {
  if (!prev) return next;
  if (/[A-Za-zÀ-ÿ]-$/.test(prev) && /^[a-zà-ÿ]/.test(next)) return prev.slice(0, -1) + next;
  return prev + ' ' + next;
}

function isReferenceLike(s: string): boolean {
  const text = normalizeSpace(s);
  return text.length >= 25 && YEAR_RE.test(text) && !isNoiseLine(text);
}

function finalizeEntries(raw: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    let entry = normalizeSpace(item).replace(/^(?:\[\d{1,3}\]|\(\d{1,3}\)|\d{1,3}[.)])\s+/, '').trim();
    entry = entry.replace(/\s+([,.;:])/g, '$1');
    // Remove rodapé de periódico que se mistura ao fim de uma referência (ex.: URL + "Microorganisms 2026, 14, 1550 23 of 26").
    entry = entry.replace(/(https?:\/\/\S+)\s+[A-Z][A-Za-z&.\s-]{2,60}\s(?:19|20)\d{2},\s*\d+,\s*[A-Za-z0-9.-]+\s+\d+\s+of\s+\d+\s*$/, '$1');
    if (entry.length < 25 || entry.length > 4000) continue;
    if (!YEAR_RE.test(entry)) continue;
    if (isNoiseLine(entry)) continue;
    if (/^https?:\/\//i.test(entry)) continue;
    if (HEADING_RE.test(entry) || STOP_RE.test(entry)) continue;
    const key = entry.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
    if (out.length >= 1500) break;
  }
  return out;
}

/** Se o texto tiver parágrafos separados por linhas em branco, cada parágrafo tende a ser uma referência. */
function splitByParagraphs(lines: string[]): string[] | null {
  const paragraphs: string[] = [];
  let cur = '';
  for (const raw of lines) {
    const line = normalizeSpace(raw);
    if (!line) {
      if (cur) {
        paragraphs.push(cur);
        cur = '';
      }
      continue;
    }
    if (isNoiseLine(line)) continue;
    if (HEADING_RE.test(line) || STOP_RE.test(line)) {
      if (cur) {
        paragraphs.push(cur);
        cur = '';
      }
      continue;
    }
    cur = joinWrapped(cur, line);
  }
  if (cur) paragraphs.push(cur);
  const good = paragraphs.filter(isReferenceLike);
  if (paragraphs.length >= 3 && good.length >= Math.max(2, Math.ceil(paragraphs.length * 0.6))) return paragraphs;
  return null;
}

function splitNumbered(lines: string[]): string[] {
  const out: string[] = [];
  let cur = '';
  for (const line of lines) {
    const m = line.match(NUMBERED_RE);
    if (m) {
      if (cur) out.push(cur);
      cur = line.slice(m[0].length).trim();
    } else {
      cur = joinWrapped(cur, line);
    }
  }
  if (cur) out.push(cur);
  return out;
}

function splitUnnumbered(lines: string[]): string[] {
  const out: string[] = [];
  let cur = '';
  for (const line of lines) {
    if (!cur) {
      cur = line;
      continue;
    }
    const isUrl = URL_LINE_RE.test(line);
    const strong = STRONG_AUTHOR_RE.test(line) || ORG_YEAR_RE.test(line);
    const startsUpper = /^[A-ZÀ-Ý0-9]/.test(line);
    const prevHasYear = YEAR_RE.test(cur);
    const prevEnds = /[.!?»”"']$/.test(cur);
    const prevComplete = prevHasYear && prevEnds && cur.length >= 30;
    const newEntry =
      !isUrl &&
      startsUpper &&
      ((strong && prevComplete) || (prevComplete && YEAR_RE.test(line) && cur.length >= 130 && line.length > 35));
    if (newEntry) {
      out.push(cur);
      cur = line;
    } else {
      cur = joinWrapped(cur, line);
    }
  }
  if (cur) out.push(cur);
  return out;
}

function splitReferenceLines(rawLines: string[]): string[] {
  const lines = rawLines.map(normalizeSpace);
  const paragraphs = splitByParagraphs(lines);
  if (paragraphs) return finalizeEntries(paragraphs);

  const clean = lines.filter((l) => l && !isNoiseLine(l));
  if (!clean.length) return [];

  // Listas numeradas: [1], (1), 1. ou 1) no início da linha.
  const numberedCount = clean.filter((l) => NUMBERED_RE.test(l)).length;
  if (numberedCount >= 2) return finalizeEntries(splitNumbered(clean));

  // Listas compactas em uma única linha: "[1] Autor... [2] Autor..."
  const joined = clean.join(' ');
  if ((joined.match(BRACKET_RE) ?? []).length >= 2) {
    const parts = joined.split(/(?=\[\d{1,3}\]\s*)/).map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) return finalizeEntries(parts);
  }

  return finalizeEntries(splitUnnumbered(clean));
}

/** Extrai as referências de um texto que contenha uma seção "Referências"/"References". */
export function extractReferencesFromText(fullText: string): string[] {
  const lines = String(fullText ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(normalizeSpace);
  const headings: number[] = [];
  lines.forEach((line, i) => {
    if (HEADING_RE.test(line)) headings.push(i);
  });
  if (!headings.length) return [];

  let best: string[] = [];
  for (const h of headings) {
    const body: string[] = [];
    for (let i = h + 1; i < lines.length; i++) {
      const line = lines[i];
      if (STOP_RE.test(line)) break;
      // Cabeçalhos repetidos no topo das páginas não interrompem a seção.
      if (HEADING_RE.test(line)) continue;
      body.push(line);
    }
    const refs = splitReferenceLines(body);
    if (refs.length > best.length) best = refs;
  }
  return best;
}

/** Indica se o texto de uma página contém uma linha de título de seção de referências. */
export function hasReferencesHeading(pageText: string): boolean {
  return String(pageText ?? '')
    .split('\n')
    .some((line) => HEADING_RE.test(normalizeSpace(line)));
}

/* ------------------------------- leitura do PDF ------------------------------- */

export interface PdfReferencesResult {
  references: string[];
  /** Página onde a seção de referências foi encontrada (1-based). */
  headingPage: number | null;
  scannedPages: number;
  totalPages: number;
}

function pageTextFromItems(items: Array<{ str?: string; hasEOL?: boolean }>): string {
  let out = '';
  for (const item of items) {
    if (typeof item.str !== 'string') continue;
    out += item.str;
    out += item.hasEOL ? '\n' : ' ';
  }
  return out.replace(/[ \t]+/g, ' ').trim();
}

function toArrayBuffer(source: Blob | ArrayBuffer | Uint8Array): Promise<ArrayBuffer> | ArrayBuffer {
  if (typeof Blob !== 'undefined' && source instanceof Blob) return source.arrayBuffer();
  if (source instanceof ArrayBuffer) return source;
  const view = source as Uint8Array;
  return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer;
}

/**
 * Lê o PDF (do fim para o começo, procurando a seção de referências) e devolve
 * as referências bibliográficas encontradas. PDFs sem texto ou sem a seção devolvem [].
 */
export async function extractReferencesFromPdf(
  source: Blob | ArrayBuffer | Uint8Array,
  opts: { maxScanPages?: number; onProgress?: (done: number, total: number) => void } = {},
): Promise<PdfReferencesResult> {
  const { pdfjs } = await import('./pdfjs');
  const data = await toArrayBuffer(source);
  const loadingTask = pdfjs.getDocument({ data });
  const doc = await loadingTask.promise;
  try {
    const totalPages = doc.numPages;
    const maxScan = Math.max(1, Math.min(totalPages, opts.maxScanPages ?? 120));
    const firstPage = totalPages - maxScan + 1;
    const texts = new Map<number, string>();
    const getText = async (pageNumber: number): Promise<string> => {
      const cached = texts.get(pageNumber);
      if (cached != null) return cached;
      const page = await doc.getPage(pageNumber);
      const content = await page.getTextContent();
      const text = pageTextFromItems(content.items as Array<{ str?: string; hasEOL?: boolean }>);
      texts.set(pageNumber, text);
      return text;
    };

    let best: { references: string[]; page: number } | null = null;
    for (let p = totalPages; p >= firstPage; p--) {
      const text = await getText(p);
      opts.onProgress?.(totalPages - p + 1, maxScan);
      if (hasReferencesHeading(text)) {
        const chunks: string[] = [];
        for (let q = p; q <= totalPages; q++) chunks.push(await getText(q));
        const references = extractReferencesFromText(chunks.join('\n'));
        if (references.length && (!best || references.length > best.references.length)) {
          best = { references, page: p };
        }
      }
      if ((totalPages - p + 1) % 4 === 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    }

    return {
      references: best?.references ?? [],
      headingPage: best?.page ?? null,
      scannedPages: texts.size,
      totalPages,
    };
  } finally {
    try {
      await loadingTask.destroy();
    } catch {
      // ignora
    }
  }
}
