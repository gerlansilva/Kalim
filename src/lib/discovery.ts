import { parseQuery, type SearchField } from './search';

/** Campos da sintaxe da biblioteca que não fazem sentido numa busca bibliográfica na internet. */
const NET_SKIP_FIELDS = new Set<SearchField>(['is', 'tag', 'folder', 'notes', 'year']);

/**
 * Converte a consulta digitada na pesquisa unificada em termos para as bases externas
 * (OpenAlex/Crossref): mantém frases entre aspas, aproveita o valor de campos como
 * `autor:`/`título:` e descarta filtros locais (`is:pdf`, `tag:`, `ano:`) e negações.
 */
export function internetTerm(query: string): string {
  const src = String(query ?? '');
  const out: string[] = [];
  let i = 0;
  while (i < src.length) {
    while (i < src.length && /\s/.test(src[i])) i++;
    if (i >= src.length) break;
    let neg = false;
    if (src[i] === '-' && i + 1 < src.length && !/\s/.test(src[i + 1])) {
      neg = true;
      i++;
    }
    if (src[i] === '"') {
      const end = src.indexOf('"', i + 1);
      const phrase = end > i ? src.slice(i + 1, end) : src.slice(i + 1);
      i = end > i ? end + 1 : src.length;
      if (!neg && phrase.trim()) out.push(phrase.trim());
      continue;
    }
    let j = i;
    while (j < src.length && !/\s/.test(src[j])) j++;
    const tok = src.slice(i, j);
    i = j;
    if (neg) continue;
    const parsed = parseQuery(tok);
    if (parsed.length === 1 && parsed[0].field) {
      if (NET_SKIP_FIELDS.has(parsed[0].field)) continue;
      if (parsed[0].value.trim()) out.push(parsed[0].value.trim());
    } else if (parsed.length === 1) {
      if (parsed[0].value.trim()) out.push(parsed[0].value.trim());
    } else if (tok.trim()) {
      out.push(tok.trim());
    }
  }
  return out.join(' ').replace(/\s+/g, ' ').trim();
}

/** Texto livre da consulta (sem campos nem negações), usado para ordenar por relevância. */
export function plainQueryText(query: string): string {
  return parseQuery(query)
    .filter((t) => !t.neg && t.field !== 'is' && t.field !== 'year')
    .map((t) => t.value)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}
