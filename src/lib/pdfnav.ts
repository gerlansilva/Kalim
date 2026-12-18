/* Navegação no PDF: busca textual entre páginas e sumário (outline). */

export interface PdfSearchSnippet {
  before: string;
  match: string;
  after: string;
}

export interface PdfPageHit {
  page: number;
  count: number;
  snippets: PdfSearchSnippet[];
}

export interface PdfSearchResult {
  term: string;
  total: number;
  pages: PdfPageHit[];
}

/**
 * Dobra o texto para busca (minúsculas, sem acentos) preservando o comprimento
 * em unidades UTF-16, para que os índices encontrados valham no texto original.
 */
export function foldForSearch(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const base = ch.normalize('NFD').charAt(0) || ch;
    const lower = base.toLowerCase();
    // Caracteres cujo toLowerCase expande (raro): mantém 1:1 para não desalinhar.
    out += lower.length === 1 ? lower : base;
  }
  return out;
}

export function normalizePageText(raw: string): string {
  return String(raw ?? '').replace(/\s+/g, ' ').trim();
}

/** Procura um termo em várias páginas e devolve contagem + trechos para contexto. */
export function searchPages(pagesText: string[], term: string, maxSnippetsPerPage = 2): PdfSearchResult {
  const cleanTerm = String(term ?? '').replace(/\s+/g, ' ').trim();
  if (!cleanTerm) return { term: '', total: 0, pages: [] };
  const needle = foldForSearch(cleanTerm);
  if (!needle) return { term: cleanTerm, total: 0, pages: [] };

  const pages: PdfPageHit[] = [];
  let total = 0;

  pagesText.forEach((raw, index) => {
    const text = normalizePageText(raw);
    if (!text) return;
    const folded = foldForSearch(text);
    let from = 0;
    let count = 0;
    const snippets: PdfSearchSnippet[] = [];
    while (from <= folded.length - needle.length) {
      const at = folded.indexOf(needle, from);
      if (at < 0) break;
      count++;
      if (snippets.length < maxSnippetsPerPage) {
        const start = Math.max(0, at - 52);
        const end = Math.min(text.length, at + needle.length + 58);
        // Mantém os espaços junto ao trecho destacado (só apara as pontas do recorte).
        const beforeRaw = text.slice(start, at);
        const afterRaw = text.slice(at + needle.length, end);
        const before = (start > 0 ? '…' + beforeRaw.replace(/^\s+/, '') : beforeRaw);
        const match = text.slice(at, at + needle.length);
        const after = afterRaw.replace(/\s+$/, '') + (end < text.length ? '…' : '');
        snippets.push({ before, match, after });
      }
      from = at + Math.max(1, needle.length);
    }
    if (count > 0) {
      total += count;
      pages.push({ page: index + 1, count, snippets });
    }
  });

  return { term: cleanTerm, total, pages };
}

/* --------------------------------- sumário --------------------------------- */

export interface RawOutlineItem {
  title?: string;
  dest?: unknown;
  bold?: boolean;
  italic?: boolean;
  items?: RawOutlineItem[];
}

export interface OutlineEntry {
  title: string;
  page: number | null;
  depth: number;
  bold?: boolean;
  italic?: boolean;
}

/** Achata o outline do pdf.js em uma lista com nível (depth) e página resolvida. */
export async function flattenOutline(
  items: RawOutlineItem[] | null | undefined,
  resolvePage: (dest: unknown) => Promise<number | null> | number | null,
  maxEntries = 600,
): Promise<OutlineEntry[]> {
  const out: OutlineEntry[] = [];
  async function walk(list: RawOutlineItem[] | null | undefined, depth: number): Promise<void> {
    if (!Array.isArray(list) || depth > 8) return;
    for (const node of list) {
      if (out.length >= maxEntries) return;
      if (!node) continue;
      const title = String(node.title ?? '').replace(/\s+/g, ' ').trim();
      let page: number | null = null;
      if (node.dest != null) {
        try {
          page = await resolvePage(node.dest);
        } catch {
          page = null;
        }
      }
      if (title) {
        out.push({
          title,
          page: typeof page === 'number' && Number.isFinite(page) ? page : null,
          depth,
          ...(node.bold ? { bold: true } : {}),
          ...(node.italic ? { italic: true } : {}),
        });
      }
      if (node.items && node.items.length) await walk(node.items, depth + 1);
    }
  }
  await walk(items ?? [], 0);
  return out;
}
