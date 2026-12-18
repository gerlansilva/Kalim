import { normalizeTitle, titleSimilarity } from './util';
/** Leitura estrutural de um artigo a partir das linhas do PDF (sem rede). */
export interface PdfLine {
  text: string;
  size: number;
  page: number;
  y: number;
}

export interface ParsedArticle {
  title?: string;
  authors: string[];
  abstract?: string;
  keywords: string[];
  references: string[];
  /** Página de cada referência (mesma ordem de references). */
  referencePages?: number[];
  doi?: string;
  year?: number;
}

const ABSTRACT_RE = /^(abstract|resumo|resumen|résumé)\b[\s.:—–-]*(.*)$/i;
const KEYWORDS_RE = /^(key\s*-?words?|palavras[\s-]*chave|palabras[\s-]*clave|mots[\s-]*clés|index terms)\s*[:—–-]\s*(.*)$/i;
const REFS_RE = /^(\d+(\.\d+)*\.?\s*)?(references?|refer[êe]ncias?( bibliogr[áa]ficas?)?|bibliographic references|bibliograf[íi]a( consultada| citada)?|obras citadas|literatura citada|works cited)\s*[:.]?\s*$/i;
const SECTION_RE = /^(\d+(\.\d+)*\.?\s+)?(introduction|introdução|introducción|background|methods?|método|metodologia|1\.?\s)/i;

const clean = (s: string) => s.replace(/\s+/g, ' ').replace(/(\p{L})- (\p{Ll})/gu, '$1$2').trim();

function splitKeywords(s: string): string[] {
  return clean(s)
    .replace(/\.$/, '')
    .split(/\s*[;·•|]\s*|\s*,\s*(?![^()]*\))/)
    .map((k) => k.trim())
    .filter((k) => k.length > 1 && k.length < 80);
}

export function splitReferences(lines: string[]): string[] {
  return splitReferencesPaged(lines).map((r) => r.text);
}

/** Igual a splitReferences, mas devolve também a página (pages[i] é a página da linha i) onde cada referência começa. */
export function splitReferencesPaged(lines: string[], pages: number[] = []): { text: string; page: number }[] {
  const out: { text: string; page: number }[] = [];
  let cur = '';
  let curPage = 0;
  const startsNew = (l: string, prev: string) =>
    /^\[\d+\]/.test(l) ||
    /^(_{3,}|[—–-]{3,})/.test(l) ||
    /^\d{1,3}[.)]\s+\p{Lu}/u.test(l) ||
    (/[.\d)]$/.test(prev) && /^\p{Lu}[\p{L}'’-]+,\s+(\p{Lu}\.|\p{Lu}\p{Ll}+)/u.test(l)) ||
    (/[.\d)]$/.test(prev) && /^(\p{Lu}{2,}[\p{L}'’-]*\s+){0,3}\p{Lu}{2,}[\p{L}'’-]*,\s+\p{Lu}/u.test(l)) ||
    (/[.\d)]$/.test(prev) && /^\p{Lu}[\p{L}'’-]+\s+\p{Lu}{1,3}[,.]/u.test(l));
  lines.forEach((raw, idx) => {
    const l = raw.trim();
    if (!l) return;
    if (cur && startsNew(l, cur)) {
      out.push({ text: clean(cur), page: curPage });
      cur = l;
      curPage = pages[idx] ?? 0;
    } else {
      if (!cur) curPage = pages[idx] ?? 0;
      cur = cur ? cur + ' ' + l : l;
    }
  });
  if (cur) out.push({ text: clean(cur), page: curPage });
  const cleaned = out.map((r) => ({ ...r, text: r.text.replace(/^(\[\d+\]|\d{1,3}[.)])\s*/, '') }));
  const AUTH = /^((?:\p{Lu}[\p{L}'’ -]+,\s*(?:\p{Lu}\.\s*)+;?\s*)+)/u;
  for (let i = 1; i < cleaned.length; i++) {
    if (/^(_{3,}|[—–-]{3,})[.,]?\s*/.test(cleaned[i].text)) {
      const prev = AUTH.exec(cleaned[i - 1].text);
      if (prev) cleaned[i].text = cleaned[i].text.replace(/^(_{3,}|[—–-]{3,})[.,]?\s*/, prev[1].trim().replace(/;$/, '') + ' ');
    }
  }
  return cleaned.filter((r) => r.text.length > 25);
}

export function parseArticle(lines: PdfLine[]): ParsedArticle {
  const res: ParsedArticle = { authors: [], keywords: [], references: [] };
  if (!lines.length) return res;
  const first = lines.filter((l) => l.page === 1);
  const absIdx = lines.findIndex((l) => ABSTRACT_RE.test(l.text.trim()));

  // Título: linhas de maior corpo na 1ª página, antes do resumo.
  const head = first.filter((l) => (absIdx < 0 ? true : lines.indexOf(l) < absIdx));
  const maxSize = Math.max(...head.map((l) => l.size), 0);
  const titleLines = head.filter((l) => l.size >= maxSize - 0.6 && l.text.trim().length > 2 && !/^arxiv:/i.test(l.text));
  if (titleLines.length) {
    const firstIdx = head.indexOf(titleLines[0]);
    const block: PdfLine[] = [];
    for (let i = firstIdx; i < head.length; i++) {
      if (head[i].size >= maxSize - 0.6) block.push(head[i]);
      else break;
    }
    res.title = clean(block.map((l) => l.text).join(' '));
    // Autores: linhas seguintes ao título, antes de afiliação/resumo.
    const after = head.slice(firstIdx + block.length);
    const parseNames = (t: string) =>
      clean(t.replace(/[\d*†‡§]+/g, ''))
        .split(/\s*(?:;|,|\band\b|\be\b|&)\s*/i)
        .map((a) => a.trim())
        .filter((a) => /^\p{Lu}[\p{L}.'’ -]{3,60}$/u.test(a) && a.split(' ').length >= 2);
    const AFFIL = /@|universi|institut|departa|school|faculd|centro|laborat|programa|pós|college|escola|\bof\b|^\d/i;
    for (const l of after.slice(0, 4)) {
      if (AFFIL.test(l.text)) break;
      const names = parseNames(l.text);
      if (!names.length) break;
      res.authors.push(...names);
    }
  }

  // Resumo
  if (absIdx >= 0) {
    const parts: string[] = [];
    const m = ABSTRACT_RE.exec(lines[absIdx].text.trim());
    if (m && m[2]) parts.push(m[2]);
    for (let i = absIdx + 1; i < lines.length && parts.join(' ').length < 4000; i++) {
      const t = lines[i].text.trim();
      if (KEYWORDS_RE.test(t) || SECTION_RE.test(t) || REFS_RE.test(t)) break;
      if (lines[i].size > lines[absIdx + 1]?.size + 1.5 && parts.length) break;
      parts.push(t);
    }
    const abs = clean(parts.join(' '));
    if (abs.length > 40) res.abstract = abs;
  }

  // Palavras-chave
  const kwIdx = lines.findIndex((l) => KEYWORDS_RE.test(l.text.trim()));
  if (kwIdx >= 0) {
    const m = KEYWORDS_RE.exec(lines[kwIdx].text.trim())!;
    let s = m[2];
    for (let i = kwIdx + 1; i < Math.min(lines.length, kwIdx + 3); i++) {
      const t = lines[i].text.trim();
      if (!t || /^(doi\b|https?:|received|recebido|e-?mail|©|copyright)/i.test(t) || SECTION_RE.test(t) || ABSTRACT_RE.test(t) || /^[A-ZÀ-Ú][a-zà-ú]+ [a-zà-ú]+ [a-zà-ú]+ /.test(t) && !/[;,]/.test(t)) break;
      if (lines[i].size !== lines[kwIdx].size) break;
      s += ' ' + t;
    }
    res.keywords = splitKeywords(s);
  }

  // Referências: última ocorrência do título de seção.
  let refIdx = -1;
  lines.forEach((l, i) => {
    if (REFS_RE.test(l.text.trim())) refIdx = i;
  });
  if (refIdx >= 0) {
    // cabeçalhos/rodapés: números soltos, "Página n" e linhas que se repetem em 3+ páginas
    const count = new Map<string, Set<number>>();
    for (const l of lines) {
      const k = l.text.trim().replace(/\d+/g, '#');
      if (!count.has(k)) count.set(k, new Set());
      count.get(k)!.add(l.page);
    }
    const body: string[] = [];
    const bodyPages: number[] = [];
    for (let i = refIdx + 1; i < lines.length; i++) {
      const t = lines[i].text.trim();
      if (/^(appendix|apêndice|anexo|apendice)\b/i.test(t)) break;
      if (/^(p[áa]gina|page)?\s*\d{1,4}$/i.test(t)) continue;
      if ((count.get(t.replace(/\d+/g, '#'))?.size ?? 0) >= 3 && t.length < 90) continue;
      body.push(t);
      bodyPages.push(lines[i].page);
    }
    const paged = splitReferencesPaged(body, bodyPages);
    res.references = paged.map((r) => r.text);
    res.referencePages = paged.map((r) => r.page);
  }

  // resumo e palavras-chave na mesma linha: separa
  if (res.abstract) {
    const m = /\s(palavras[\s-]*chave|keywords?|palabras[\s-]*clave)\s*[:—–-]\s*(.+)$/i.exec(res.abstract);
    if (m) {
      res.abstract = res.abstract.slice(0, m.index).trim();
      if (!res.keywords.length) res.keywords = splitKeywords(m[2]);
    }
  }

  const text = lines.slice(0, 80).map((l) => l.text).join(' ');
  const y = /(?:©|copyright|publicado|published|received|recebido|accepted|aceito)\D{0,25}\b(19[5-9]\d|20[0-4]\d)\b/i.exec(text);
  if (y) res.year = Number(y[1]);
  return res;
}

/** O registro externo é a mesma obra do PDF? Título parecido e ano com até 1 de diferença. */
export function registryMatches(pdfTitle: string, pdfYear: number | undefined, reg: { title: string; year?: number | null }): boolean {
  const a = normalizeTitle(pdfTitle);
  const b = normalizeTitle(reg.title || '');
  if (!a || !b) return true;
  const contained = a.includes(b) || b.includes(a);
  if (!contained && titleSimilarity(pdfTitle, reg.title) < 0.85) return false;
  if (pdfYear && reg.year && Math.abs(pdfYear - reg.year) > 1) return false;
  return true;
}

/** Preenche só o que está vazio no item com o que foi lido do próprio PDF. */
export function mergeParsed<T extends { title: string; authors: { name: string; given?: string; family?: string }[]; year?: number | null; abstract?: string; abstractSource?: string; keywords: string[]; references: string[]; refPages?: number[] }>(
  item: T,
  parsed?: ParsedArticle,
): T {
  if (!parsed) return item;
  const out = { ...item };
  if (!out.authors.length && parsed.authors.length) {
    out.authors = parsed.authors.map((n) => {
      const parts = n.split(' ');
      let k = parts.length - 1;
      while (k > 1 && /^(di|del|della|van|von|der|den|la|le)$/.test(parts[k - 1])) k--;
      return { name: n, given: parts.slice(0, k).join(' '), family: parts.slice(k).join(' ') };
    });
  }
  if (!out.abstract && parsed.abstract) {
    out.abstract = parsed.abstract;
    out.abstractSource = 'pdf';
  }
  if (!out.keywords.length && parsed.keywords.length) out.keywords = parsed.keywords;
  // A lista lida do PDF vence a externa quando é comparável: só ela sabe em que página cada referência está.
  if (
    parsed.references.length &&
    !out.refPages?.length &&
    (!out.references.length || parsed.references.length >= 0.7 * out.references.length)
  ) {
    out.references = parsed.references;
    out.refPages = parsed.referencePages;
  }
  if (!out.year && parsed.year) out.year = parsed.year;
  return out;
}
