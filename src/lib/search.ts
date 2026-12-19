import type { Item } from '../types';
import { asciiFold, extractDoisFromText, itemTypeLabel, normalizeDoi } from './util';

/* --------------------------------- facetas --------------------------------- */

export type FacetKey = 'toRead' | 'reading' | 'read' | 'important' | 'pdf' | 'oa' | 'pending' | 'notes' | 'annotations';

export const FACET_KEYS: FacetKey[] = ['toRead', 'reading', 'read', 'important', 'pdf', 'oa', 'pending', 'notes', 'annotations'];

export const FACET_LABELS: Record<FacetKey, string> = {
  toRead: 'A ler',
  reading: 'Lendo',
  read: 'Lido',
  important: 'Importantes',
  pdf: 'Com PDF',
  oa: 'Acesso aberto',
  pending: 'Pendentes',
  notes: 'Com fichamento',
  annotations: 'Com marcações',
};

export const FACET_HELP: Record<FacetKey, string> = {
  toRead: 'Itens ainda não iniciados',
  reading: 'Itens em leitura',
  read: 'Itens concluídos',
  important: 'Itens marcados com estrela',
  pdf: 'Itens com PDF anexado',
  oa: 'Itens com acesso aberto',
  pending: 'Itens sem metadados enriquecidos',
  notes: 'Itens com notas livres ou fichamento preenchido',
  annotations: 'Itens com marcações (destaques/notas) no PDF',
};

const STATUS_FACETS: FacetKey[] = ['toRead', 'reading', 'read'];
const IMPORTANT_TAG = 'importante';

export function isFacetKey(value: string): value is FacetKey {
  return (FACET_KEYS as string[]).includes(value);
}

/** O status de leitura é especial: status marcados somam (OU); os demais filtros cruzam (E). */
export function isStatusFacet(facet: FacetKey): boolean {
  return STATUS_FACETS.includes(facet);
}

export function itemHasNotes(item: Item): boolean {
  if (item.notes && item.notes.trim()) return true;
  return Object.values(item.review ?? {}).some((v) => Boolean(v && String(v).trim()));
}

export function itemHasAnnotations(item: Item): boolean {
  return (item.annotations?.length ?? 0) > 0;
}

export function matchesFacet(item: Item, facet: FacetKey): boolean {
  switch (facet) {
    case 'toRead':
      return (item.readingStatus ?? 'toRead') === 'toRead';
    case 'reading':
      return item.readingStatus === 'reading';
    case 'read':
      return item.readingStatus === 'read';
    case 'important':
      return (item.tags ?? []).includes(IMPORTANT_TAG);
    case 'pdf':
      return item.attachments.length > 0;
    case 'oa':
      return Boolean(item.openAccess?.isOa);
    case 'pending':
      return !item.enrichedAt;
    case 'notes':
      return itemHasNotes(item);
    case 'annotations':
      return itemHasAnnotations(item);
    default:
      return true;
  }
}

/** Todas as facetas ativas cruzam (E), exceto os status de leitura, que somam (OU). */
export function matchesFacets(item: Item, facets: FacetKey[]): boolean {
  if (!facets.length) return true;
  const statuses = facets.filter(isStatusFacet);
  if (statuses.length && !statuses.some((f) => matchesFacet(item, f))) return false;
  for (const f of facets) {
    if (isStatusFacet(f)) continue;
    if (!matchesFacet(item, f)) return false;
  }
  return true;
}

export function facetCounts(items: Item[]): Record<FacetKey, number> {
  const out = {} as Record<FacetKey, number>;
  for (const k of FACET_KEYS) out[k] = 0;
  for (const it of items) {
    for (const k of FACET_KEYS) if (matchesFacet(it, k)) out[k]++;
  }
  return out;
}

/* ---------------------------------- busca ---------------------------------- */

export type SearchField = 'author' | 'title' | 'year' | 'journal' | 'tag' | 'folder' | 'doi' | 'type' | 'notes' | 'abstract' | 'is' | 'kw' | 'ies' | 'pais';

const FIELD_ALIASES: Record<string, SearchField> = {
  autor: 'author',
  autora: 'author',
  autores: 'author',
  author: 'author',
  authors: 'author',
  titulo: 'title',
  title: 'title',
  ano: 'year',
  year: 'year',
  periodico: 'journal',
  journal: 'journal',
  revista: 'journal',
  fonte: 'journal',
  source: 'journal',
  tag: 'tag',
  tags: 'tag',
  pasta: 'folder',
  folder: 'folder',
  colecao: 'folder',
  doi: 'doi',
  tipo: 'type',
  type: 'type',
  notas: 'notes',
  nota: 'notes',
  notes: 'notes',
  resumo: 'abstract',
  abstract: 'abstract',
  is: 'is',
  eh: 'is',
  kw: 'kw',
  palavra: 'kw',
  palavrachave: 'kw',
  keyword: 'kw',
  ies: 'ies',
  instituicao: 'ies',
  pais: 'pais',
  country: 'pais',
};

export interface QueryTerm {
  raw: string;
  neg: boolean;
  field?: SearchField;
  value: string;
}

/** Quebra a consulta em tokens, respeitando frases entre aspas. */
function splitTokens(query: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuote = false;
  for (let i = 0; i < query.length; i++) {
    const ch = query[i];
    if (ch === '"') {
      inQuote = !inQuote;
      continue;
    }
    if (!inQuote && /\s/.test(ch)) {
      if (cur) {
        out.push(cur);
        cur = '';
      }
      continue;
    }
    cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

export function parseQuery(query: string): QueryTerm[] {
  const terms: QueryTerm[] = [];
  for (const rawToken of splitTokens(String(query ?? ''))) {
    let tok = rawToken;
    let neg = false;
    if (tok.startsWith('-') && tok.length > 1) {
      neg = true;
      tok = tok.slice(1);
    }
    if (!tok) continue;
    const idx = tok.indexOf(':');
    if (idx > 0 && idx < tok.length - 1) {
      const alias = FIELD_ALIASES[asciiFold(tok.slice(0, idx).toLowerCase())];
      const value = tok.slice(idx + 1).trim();
      if (alias && value) {
        terms.push({ raw: rawToken, neg, field: alias, value });
        continue;
      }
    }
    terms.push({ raw: rawToken, neg, value: tok });
  }
  return terms;
}

export function hasQuery(query: string): boolean {
  return parseQuery(query).length > 0;
}

function norm(value: string): string {
  return asciiFold(String(value ?? '').toLowerCase());
}

function matchText(text: string, value: string): boolean {
  const v = value.trim();
  if (!v) return true;
  if (text.toLowerCase().includes(v.toLowerCase())) return true;
  const vn = norm(v);
  return Boolean(vn) && norm(text).includes(vn);
}

export function matchYear(year: number | null | undefined, expr: string): boolean {
  if (year == null) return false;
  const v = expr.trim();
  if (!v) return true;
  const range = v.match(/^(\d{4})\s*[-–]\s*(\d{4})$/);
  if (range) return year >= Number(range[1]) && year <= Number(range[2]);
  const cmp = v.match(/^(>=|<=|>|<|=)?\s*(\d{4})$/);
  if (!cmp) return false;
  const n = Number(cmp[2]);
  switch (cmp[1]) {
    case '>=':
      return year >= n;
    case '<=':
      return year <= n;
    case '>':
      return year > n;
    case '<':
      return year < n;
    default:
      return year === n;
  }
}

function isFlagMatches(item: Item, rawValue: string): boolean {
  const key = asciiFold(rawValue).replace(/\s+/g, '');
  switch (key) {
    case 'pdf':
    case 'compdf':
      return item.attachments.length > 0;
    case 'lido':
    case 'read':
      return (item.readingStatus ?? 'toRead') === 'read';
    case 'lendo':
    case 'reading':
      return item.readingStatus === 'reading';
    case 'aler':
    case 'toread':
      return (item.readingStatus ?? 'toRead') === 'toRead';
    case 'aberto':
    case 'oa':
    case 'acessoaberto':
      return Boolean(item.openAccess?.isOa);
    case 'pendente':
    case 'pending':
      return !item.enrichedAt;
    case 'importante':
    case 'important':
      return (item.tags ?? []).includes(IMPORTANT_TAG);
    case 'fichado':
    case 'fichamento':
    case 'notas':
    case 'notes':
      return itemHasNotes(item);
    case 'marcacoes':
    case 'annotations':
      return itemHasAnnotations(item);
    default:
      return false;
  }
}

function fieldText(item: Item, field: SearchField): string {
  switch (field) {
    case 'author':
      return item.authors.map((a) => [a.name, a.family, a.given].filter(Boolean).join(' ')).join(' ');
    case 'title':
      return item.title ?? '';
    case 'journal':
      return [item.source ?? '', item.publisher ?? ''].join(' ');
    case 'tag':
      return (item.tags ?? []).join(' ');
    case 'folder':
      return (item.collections ?? []).join(' ');
    case 'kw':
      return [...(item.keywords ?? []), ...(item.keywordsPlus ?? [])].join(' ; ');
    case 'ies':
      return [
        ...(item.institutions ?? []),
        ...(item.affiliations ?? []),
        ...(item.authors ?? []).flatMap((a) => [...(a.institutions ?? []), ...(a.affiliations ?? [])]),
      ].join(' ; ');
    case 'pais':
      return [
        ...(item.countries ?? []),
        ...(item.authors ?? []).flatMap((a) => a.countries ?? []),
      ].join(' ; ');
    case 'doi':
      return item.doi ?? '';
    case 'type':
      return `${item.itemType} ${itemTypeLabel(item.itemType)}`;
    case 'notes':
      return [item.notes ?? '', ...Object.values(item.review ?? {}).map((v) => v ?? '')].join(' ');
    case 'abstract':
      return item.abstract ?? '';
    default:
      return '';
  }
}

function freeText(item: Item): string {
  return [
    item.title,
    item.source,
    item.publisher,
    item.doi,
    item.url,
    item.abstract,
    item.year != null ? String(item.year) : '',
    ...item.authors.map((a) => [a.name, a.family, a.given].filter(Boolean).join(' ')),
    ...(item.keywords ?? []),
    ...(item.keywordsPlus ?? []),
    ...(item.tags ?? []),
    ...(item.subjects ?? []),
    ...(item.topics ?? []),
    ...(item.institutions ?? []),
    item.notes ?? '',
    ...Object.values(item.review ?? {}).map((v) => v ?? ''),
    ...(item.collections ?? []),
    ...item.attachments.map((a) => a.name),
  ]
    .join(' ')
    .toLowerCase();
}

function matchTerm(item: Item, term: QueryTerm): boolean {
  let hit = false;
  if (term.field === 'is') {
    hit = isFlagMatches(item, term.value);
  } else if (term.field === 'year') {
    hit = matchYear(item.year, term.value);
  } else if (term.field) {
    hit = matchText(fieldText(item, term.field), term.value);
  } else {
    hit = matchText(freeText(item), term.value);
    if (!hit) {
      const dois = extractDoisFromText(term.value);
      const itemDoi = normalizeDoi(item.doi);
      if (itemDoi && dois.some((d) => normalizeDoi(d) === itemDoi)) hit = true;
    }
  }
  return term.neg ? !hit : hit;
}

export function matchesQuery(item: Item, query: string): boolean {
  const terms = parseQuery(query);
  if (!terms.length) return true;
  return terms.every((t) => matchTerm(item, t));
}

/* ------------------------------ ajuda da busca ------------------------------ */

export const SEARCH_FIELDS: Array<{ token: string; label: string; example: string }> = [
  { token: 'autor:', label: 'Autor', example: 'autor:zupic' },
  { token: 'título:', label: 'Título', example: 'título:bibliometric' },
  { token: 'ano:', label: 'Ano (aceita >=, <=, >, < e faixa)', example: 'ano:2015-2020' },
  { token: 'periódico:', label: 'Periódico / fonte', example: 'periódico:research methods' },
  { token: 'tag:', label: 'Tag', example: 'tag:método' },
  { token: 'pasta:', label: 'Pasta', example: 'pasta:capítulo 2' },
  { token: 'tipo:', label: 'Tipo do item', example: 'tipo:artigo' },
  { token: 'notas:', label: 'Notas e fichamento', example: 'notas:amostra' },
  { token: 'resumo:', label: 'Resumo', example: 'resumo:mapeamento' },
  { token: 'doi:', label: 'DOI', example: 'doi:10.1177/1094428114562629' },
];

export const SEARCH_IS: Array<{ token: string; label: string }> = [
  { token: 'is:pdf', label: 'Com PDF' },
  { token: 'is:fichado', label: 'Com fichamento ou notas' },
  { token: 'is:marcacoes', label: 'Com marcações no PDF' },
  { token: 'is:lido', label: 'Lido' },
  { token: 'is:lendo', label: 'Lendo' },
  { token: 'is:aler', label: 'A ler' },
  { token: 'is:aberto', label: 'Acesso aberto' },
  { token: 'is:pendente', label: 'Pendente' },
  { token: 'is:importante', label: 'Importante' },
];
