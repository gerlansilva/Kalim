import { cleanText, makeAuthor, normalizeDoi } from './util';
import type { Author } from '../types';

const BASE = 'https://api.crossref.org';

function withMailto(url: string, mailto?: string): string {
  if (!mailto) return url;
  return url + (url.includes('?') ? '&' : '?') + 'mailto=' + encodeURIComponent(mailto);
}

export async function crossrefWork(doi: string, mailto?: string): Promise<any | null> {
  const norm = normalizeDoi(doi);
  if (!norm) return null;
  const res = await fetch(withMailto(`${BASE}/works/${encodeURIComponent(norm)}`, mailto));
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Crossref respondeu ${res.status}`);
  const data = await res.json();
  return data?.message ?? null;
}

export interface CrossrefSearchOptions {
  scope?: 'articles' | 'books';
  title?: string;
  author?: string;
  year?: string;
  offset?: number;
}

export async function crossrefSearch(query: string, rows = 6, mailto?: string, opts: CrossrefSearchOptions = {}): Promise<any[]> {
  const params = new URLSearchParams();
  params.set('rows', String(rows));
  if (opts.offset && opts.offset > 0) params.set('offset', String(opts.offset));
  const bib = query.trim() || [opts.title, opts.author, opts.year].filter(Boolean).join(' ') || 'a';
  params.set('query.bibliographic', bib);
  if (opts.title) params.set('query.title', opts.title);
  if (opts.author) params.set('query.author', opts.author);
  const filters: string[] = [];
  if (opts.scope === 'books') filters.push('type:book');
  if (opts.year && /^\d{4}$/.test(opts.year)) {
    filters.push(`from-pub-date:${opts.year}-01-01`, `until-pub-date:${opts.year}-12-31`);
  }
  if (filters.length) params.set('filter', filters.join(','));
  params.set('select', 'DOI,title,author,issued,container-title,type,abstract,is-referenced-by-count,URL');
  const url = withMailto(`${BASE}/works?${params.toString()}`, mailto);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Crossref respondeu ${res.status}`);
  const data = await res.json();
  return Array.isArray(data?.message?.items) ? data.message.items : [];
}

export function crossrefYear(m: any): number | null {
  for (const key of ['published', 'issued', 'published-print', 'published-online', 'created']) {
    const parts = m?.[key]?.['date-parts']?.[0];
    const y = Array.isArray(parts) ? parts[0] : null;
    if (typeof y === 'number' && y > 0) return y;
  }
  return null;
}

export function crossrefAuthors(m: any): Author[] {
  const list = Array.isArray(m?.author) ? m.author : [];
  const out: Author[] = [];
  for (const a of list) {
    if (!a) continue;
    const affiliations = (Array.isArray(a.affiliation) ? a.affiliation : [])
      .map((f: any) => cleanText(typeof f === 'string' ? f : f?.name))
      .filter(Boolean);
    let author: Author | null = null;
    if (a.family || a.given) {
      author = makeAuthor(cleanText(a.name || [a.given, a.family].filter(Boolean).join(' ')), cleanText(a.given), cleanText(a.family));
    } else if (a.name) {
      author = { name: cleanText(a.name), family: cleanText(a.name), given: '' };
    }
    if (!author) continue;
    if (affiliations.length) author.affiliations = Array.from(new Set(affiliations));
    out.push(author);
  }
  return out;
}

/** Referência da Crossref em texto no estilo aceito pelo parser da Scopus/SpaceCite. */
export function crossrefReferenceToText(r: any): string {
  if (!r) return '';
  if (r.unstructured) return cleanText(r.unstructured);
  const parts: string[] = [];
  const author = cleanText(r.author || r['family'] || '');
  if (author) parts.push(author);
  const title = cleanText(r['article-title'] || r['volume-title'] || r['series-title'] || '');
  if (title) parts.push(title);
  const journal = cleanText(r['journal-title'] || '');
  if (journal) parts.push(journal);
  if (r.year) parts.push(String(r.year));
  if (r.volume) parts.push(String(r.volume));
  if (r['first-page']) parts.push(String(r['first-page']));
  if (r.DOI) parts.push(`https://doi.org/${r.DOI}`);
  return cleanText(parts.join(', '));
}

export function crossrefReferences(m: any): string[] {
  const list = Array.isArray(m?.reference) ? m.reference : [];
  return list.map(crossrefReferenceToText).filter(Boolean);
}
