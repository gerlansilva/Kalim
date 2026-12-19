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
const SECTION_RE = /^(\d+(\.\d+)*\.?\s+)?(introduction|introdução|introducción|background|methods?|método|metodologia|1\.?\s)/i;

const ACCENT_MARKS: Record<string, Record<string, string>> = {
  '´': { a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú', A: 'Á', E: 'É', I: 'Í', O: 'Ó', U: 'Ú', 'ı': 'í' },
  '`': { a: 'à', e: 'è', i: 'ì', o: 'ò', u: 'ù', A: 'À', E: 'È', I: 'Ì', O: 'Ò', U: 'Ù' },
  'ˆ': { a: 'â', e: 'ê', i: 'î', o: 'ô', u: 'û', A: 'Â', E: 'Ê', I: 'Î', O: 'Ô', U: 'Û' },
  '^': { a: 'â', e: 'ê', i: 'î', o: 'ô', u: 'û', A: 'Â', E: 'Ê', I: 'Î', O: 'Ô', U: 'Û' },
  '˜': { a: 'ã', o: 'õ', n: 'ñ', A: 'Ã', O: 'Õ', N: 'Ñ' },
  '~': { a: 'ã', o: 'õ', n: 'ñ', A: 'Ã', O: 'Õ', N: 'Ñ' },
  '¨': { a: 'ä', e: 'ë', i: 'ï', o: 'ö', u: 'ü', A: 'Ä', E: 'Ë', I: 'Ï', O: 'Ö', U: 'Ü' },
};

/**
 * Corrige acentos que o gerador do PDF (LaTeX, InDesign etc.) separa das letras:
 * "An´ alise" → "Análise", "Referˆ encias" → "Referências", "colaborac ¸ ˜ ao" → "colaboração".
 */
export function normalizePdfText(input: string): string {
  let s = input
    .replace(/\u00ad/g, '')
    .replace(/ﬁ/g, 'fi')
    .replace(/ﬂ/g, 'fl')
    .replace(/([cC])\s*¸/g, (_m, c: string) => (c === 'C' ? 'Ç' : 'ç'));
  s = s.replace(
    /([\p{L}çÇ])(\s*)((?:[´`ˆ^˜~¨]\s*)+)([aAeEiIoOuUı])/gu,
    (m, prev: string, gap: string, marks: string, base: string) => {
      const list = marks.replace(/[^´`ˆ^˜~¨]/g, '');
      // Se o acento vem depois de um espaço ("da ´ area"), ele pertence à palavra seguinte, não à anterior.
      const joins = !gap || prev === 'ç' || prev === 'Ç';
      for (let i = list.length - 1; i >= 0; i--) {
        const rep = ACCENT_MARKS[list[i]]?.[base];
        if (rep) return (joins ? prev : prev + gap) + rep;
      }
      return m;
    },
  );
  return s;
}

const clean = (s: string) =>
  normalizePdfText(s)
    .replace(/\s+/g, ' ')
    .replace(/(\p{L})- (\p{Ll})/gu, '$1$2')
    .trim();

/** Texto dobrado para comparação: sem acentos, minúsculo, só letras/palavras (inclui títulos com letras espaçadas). */
function foldHeading(text: string): string {
  const t = normalizePdfText(text)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const words = t.replace(/[^a-z]+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length > 0 && words.every((w) => w.length === 1)) return words.join('');
  return words.join(' ');
}

const REF_HEADING_RE =
  /^(?:(?:\d+(?:\.\d+)*|[ivxlcdm]+)\.?\s+)?(?:references?|references? cited|works? cited|literature cited|cited literature|bibliography|bibliographie|bibliografia(?: consultada| citada| recomendada)?|referencias?(?: bibliograficas?| consultadas?| citadas?)?|obras? citadas?|references? (?:and )?notes?|notes? (?:and )?references?|references? (?:and )?bibliography|bibliography (?:and )?references?|referencias? e bibliografia|bibliografia e referencias?|referencias? e notas?)$/;

/** Título da seção de referências, tolerando acentos quebrados ("Referˆ encias"), caixa alta e letras espaçadas. */
export function isReferenceHeading(text: string): boolean {
  const raw = text.trim();
  if (!raw || raw.length > 90) return false;
  if (/(\.{3,}|…{1,})\s*\d+\s*$/.test(raw)) return false;
  return REF_HEADING_RE.test(foldHeading(raw));
}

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

const PARTICLE = 'da|de|do|das|dos|e|y|van|von|der|den|la|le|del|di|du|ten|ter';
const AUTHOR_INITIAL_RE = new RegExp(
  `^(?:(?:${PARTICLE})\\s+)?\\p{Lu}[\\p{L}'’.-]+(?:\\s+(?:\\p{Lu}[\\p{L}'’.-]+|${PARTICLE}))*,\\s+\\p{Lu}(?:\\.|[\\p{Ll}]{1,3}\\b)`,
  'u',
);
const AUTHOR_YEAR_RE = /^[(]?[\p{Lu}][\p{L}'’.,&:\s-]{1,90}\(\d{4}[a-z]?\)/u;
const UPPER_SURNAME_RE = /^(\p{Lu}{2,}[\p{L}'’-]*\s+){0,3}\p{Lu}{2,}[\p{L}'’-]*,\s+\p{Lu}/u;
const VANCOUVER_RE = /^\p{Lu}[\p{L}'’-]+\s+\p{Lu}{1,3}[,.]/u;
/** Sobrenome seguido de ponto e iniciais: "Ponte. J. P. A educação..." (variação de ABNT/APA encontrada em PDFs). */
const AUTHOR_DOT_RE = new RegExp(
  `^(?:(?:${PARTICLE})\\s+)?\\p{Lu}[\\p{L}'’.-]+\\.\\s+\\p{Lu}\\.(?:\\s*\\p{Lu}\\.)*`,
  'u',
);
const NUMBERED_RE = /^(\[\d+\]|\(\d+\)|\d{1,3}[.)])\s+\p{Lu}/u;
const ENDS_OK_RE = /[.\d)\]"”’']$/;
const ENDS_URL_RE = /(?:https?:\/\/|www\.)\S+$/i;

/**
 * Igual a splitReferences, mas devolve também a página (pages[i] é a página da linha i) onde cada referência começa.
 * Reconhece numeração ([1], 1., 1)), autores em caixa alta (ABNT), autor–ano (APA) e Vancouver.
 */
export function splitReferencesPaged(lines: string[], pages: number[] = []): { text: string; page: number }[] {
  const out: { text: string; page: number }[] = [];
  let cur = '';
  let curPage = 0;
  const startsNew = (l: string, prev: string) => {
    if (/^\[\d+\]/.test(l) || /^(_{3,}|[—–-]{3,})/.test(l)) return true;
    if (NUMBERED_RE.test(l)) return true;
    if (!prev) return false;
    // Autor–ano é um começo forte: vale mesmo quando a anterior terminou numa URL sem ponto final.
    if (AUTHOR_YEAR_RE.test(l)) return true;
    const done = ENDS_OK_RE.test(prev) || ENDS_URL_RE.test(prev);
    if (!done) return false;
    return AUTHOR_INITIAL_RE.test(l) || UPPER_SURNAME_RE.test(l) || VANCOUVER_RE.test(l) || AUTHOR_DOT_RE.test(l);
  };
  lines.forEach((raw, idx) => {
    const l = normalizePdfText(raw).trim();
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
  const cleaned = out.map((r) => ({ ...r, text: r.text.replace(/^(\[\d+\]|\(\d+\)|\d{1,3}[.)])\s*/, '') }));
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
      if (KEYWORDS_RE.test(t) || SECTION_RE.test(t) || isReferenceHeading(t)) break;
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
    if (isReferenceHeading(l.text)) refIdx = i;
  });
  if (refIdx >= 0) {
    // cabeçalhos/rodapés: números soltos, "Página n" e linhas idênticas repetidas em 3+ páginas.
    // A comparação é pelo texto exato: normalizar dígitos fazia linhas curtas de referência
    // ("arXiv:1607.06450, 2016.") colidirem entre si e serem descartadas como se fossem rodapé.
    const count = new Map<string, Set<number>>();
    for (const l of lines) {
      const k = l.text.trim();
      if (!count.has(k)) count.set(k, new Set());
      count.get(k)!.add(l.page);
    }
    // Tamanho predominante do corpo da lista e título da seção: um título de apêndice/anexo
    // depois das referências costuma ser maior que o texto das entradas e encerra a lista.
    // Cabeçalhos/rodapés repetidos em 3+ páginas variando só o número da página
    // (ex.: "Título do artigo 8", "Título do artigo 9") não entram na lista.
    const runningPages = new Map<string, Set<number>>();
    for (const l of lines) {
      const k = l.text.trim().replace(/\d+/g, '#');
      if (k.replace(/[^\p{L}]/gu, '').length < 8) continue;
      if (!runningPages.has(k)) runningPages.set(k, new Set());
      runningPages.get(k)!.add(l.page);
    }
    const sizeFreq = new Map<number, number>();
    let inspected = 0;
    for (let i = refIdx + 1; i < lines.length && inspected < 40; i++) {
      const tt = lines[i].text.trim();
      if (!tt || /^(p[áa]gina|page)?\s*\d{1,4}$/i.test(tt)) continue;
      const sz = Math.round((lines[i].size || 0) * 10) / 10;
      sizeFreq.set(sz, (sizeFreq.get(sz) ?? 0) + 1);
      inspected++;
    }
    let bodySize = 0;
    let best = 0;
    for (const [sz, n] of sizeFreq) if (n > best) { best = n; bodySize = sz; }
    const headingSize = lines[refIdx].size || 0;
    const body: string[] = [];
    const bodyPages: number[] = [];
    for (let i = refIdx + 1; i < lines.length; i++) {
      const t = lines[i].text.trim();
      if (/^(appendix|ap[êe]ndice|anexos?|agradecimentos?|acknowledg\w*|supplement(?:ary|al)?|material suplementar|breve curr[íi]culo|curr[íi]culo|sobre os autores|sobre o autor|biografia|authors?'? contributions?|contribui[çc][õo]es dos autores|funding|financiamento|conflicts? of interest|conflitos? de interesses?|declarations?|declara[çc][õo]es)(\b[\s.:—–-].{0,40})?$/i.test(t)) break;
      if (/^(notas|notes)[\s.:]*$/i.test(t)) break;
      if (/^(p[áa]gina|page)?\s*\d{1,4}$/i.test(t)) continue;
      // continuação do próprio título da seção quebrado em duas linhas ("REFERÊNCIAS" / "BIBLIOGRÁFICAS")
      if (!body.length && /^(bibliogr[áa]ficas?|citadas?|consultada|e notas|and notes)\s*$/i.test(foldHeading(t))) continue;
      if ((count.get(t)?.size ?? 0) >= 3 && t.length < 90) continue;
      if ((runningPages.get(t.replace(/\d+/g, '#'))?.size ?? 0) >= 3 && t.length < 120) continue;
      const sz = lines[i].size || 0;
      if (
        body.length > 0 &&
        headingSize > 0 &&
        bodySize > 0 &&
        sz >= headingSize - 0.2 &&
        sz >= bodySize + 1.2 &&
        t.length <= 90 &&
        !/^(\[\d+\]|\(\d+\)|\d{1,3}[.)])\s/.test(t)
      ) {
        break;
      }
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
