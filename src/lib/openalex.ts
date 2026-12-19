import { authorFamily, cleanText, formatAuthorScopus, makeAuthor, normalizeDoi, splitFullName } from './util';
import type { Author, OpenAccessInfo } from '../types';

const BASE = 'https://api.openalex.org';

/**
 * Campos objetivos do OpenAlex usados pelo app.
 * De propósito, ficam de fora abstract_inverted_index, keywords, concepts e topics:
 * esses campos são gerados por modelos (IA) do OpenAlex e não entram na biblioteca.
 */
const WORK_SELECT =
  'id,doi,title,display_name,publication_year,authorships,primary_location,type,cited_by_count,open_access,best_oa_location,referenced_works,referenced_works_count,biblio,is_retracted,language';

function withMailto(url: string, mailto?: string): string {
  if (!mailto) return url;
  return url + (url.includes('?') ? '&' : '?') + 'mailto=' + encodeURIComponent(mailto);
}

function doiPath(doi: string): string {
  return doi
    .split('/')
    .map((p) => encodeURIComponent(p))
    .join('/');
}

export async function openalexWorkByDoi(doi: string, mailto?: string): Promise<any | null> {
  const norm = normalizeDoi(doi);
  if (!norm) return null;
  const res = await fetch(withMailto(`${BASE}/works/https://doi.org/${doiPath(norm)}?select=${WORK_SELECT}`, mailto));
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`OpenAlex respondeu ${res.status}`);
  return res.json();
}

export function openAlexShortId(id: string): string {
  return cleanText(id)
    .replace(/^https?:\/\/(api\.)?openalex\.org\//i, '')
    .replace(/^works\//i, '');
}

export async function openalexWorkById(id: string, mailto?: string): Promise<any | null> {
  const short = openAlexShortId(id);
  if (!short) return null;
  const res = await fetch(withMailto(`${BASE}/works/${encodeURIComponent(short)}?select=${WORK_SELECT}`, mailto));
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`OpenAlex respondeu ${res.status}`);
  return res.json();
}

export async function openalexSearch(query: string, perPage = 6, mailto?: string, filter?: string, page = 1): Promise<any[]> {
  const params = new URLSearchParams();
  if (query.trim()) params.set('search', query.trim());
  if (filter) params.set('filter', filter);
  params.set('per-page', String(perPage));
  if (page > 1) params.set('page', String(page));
  params.set(
    'select',
    'id,doi,title,display_name,publication_year,authorships,primary_location,type,cited_by_count,open_access,best_oa_location,referenced_works_count,biblio,is_retracted',
  );
  const url = withMailto(`${BASE}/works?${params.toString()}`, mailto);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`OpenAlex respondeu ${res.status}`);
  const data = await res.json();
  return Array.isArray(data?.results) ? data.results : [];
}

/** Busca os dados resumidos de obras referenciadas (em lotes de 50 IDs). */
export async function resolveOpenAlexWorks(ids: string[], mailto?: string, limit = 60): Promise<any[]> {
  const cleaned = Array.from(new Set(ids.map((id) => cleanText(id).replace(/^https?:\/\/openalex\.org\//i, '')).filter(Boolean))).slice(0, Math.max(0, limit));
  const out: any[] = [];
  for (let i = 0; i < cleaned.length; i += 50) {
    const chunk = cleaned.slice(i, i + 50);
    const url = withMailto(
      `${BASE}/works?filter=openalex_id:${chunk.join('|')}&per-page=50&select=id,display_name,authorships,publication_year,primary_location,biblio,doi`,
      mailto,
    );
    const res = await fetch(url);
    if (!res.ok) throw new Error(`OpenAlex respondeu ${res.status} ao resolver referências`);
    const data = await res.json();
    if (Array.isArray(data?.results)) out.push(...data.results);
  }
  return out;
}

export function openalexYear(w: any): number | null {
  return typeof w?.publication_year === 'number' ? w.publication_year : null;
}

export function openalexAuthors(w: any): Author[] {
  const list = Array.isArray(w?.authorships) ? w.authorships : [];
  const out: Author[] = [];
  for (const a of list) {
    const name = cleanText(a?.author?.display_name || a?.raw_author_name || '');
    if (!name) continue;
    let author: Author;
    if (name.includes(',')) {
      const [family, ...rest] = name.split(',');
      author = makeAuthor(name, rest.join(',').trim(), family.trim());
    } else {
      const split = splitFullName(name);
      author = makeAuthor(name, split.given, split.family);
    }
    // IES e país por autor (metadados objetivos do OpenAlex).
    const institutions: string[] = [];
    const countries: string[] = [];
    const affiliations: string[] = [];
    for (const inst of Array.isArray(a?.institutions) ? a.institutions : []) {
      const instName = cleanText(inst?.display_name);
      const cc = cleanText(inst?.country_code).toUpperCase();
      if (instName) institutions.push(instName);
      if (cc) countries.push(cc);
    }
    for (const cc of Array.isArray(a?.countries) ? a.countries : []) {
      const s = cleanText(cc).toUpperCase();
      if (s) countries.push(s);
    }
    for (const raw of Array.isArray(a?.raw_affiliation_strings) ? a.raw_affiliation_strings : []) {
      const s = cleanText(raw);
      if (s) affiliations.push(s);
    }
    const institutionsOut = Array.from(new Set(institutions));
    const countriesOut = Array.from(new Set(countries));
    const affiliationsOut = Array.from(new Set(affiliations));
    if (institutionsOut.length) author.institutions = institutionsOut;
    if (countriesOut.length) author.countries = countriesOut;
    if (affiliationsOut.length) author.affiliations = affiliationsOut;
    out.push(author);
  }
  return out;
}

export function openalexSource(w: any): string {
  return cleanText(w?.primary_location?.source?.display_name || '');
}

export function openalexType(w: any): string {
  return cleanText(w?.type || '');
}

export function openalexAffiliations(w: any): { affiliations: string[]; institutions: string[]; countries: string[] } {
  const affiliations: string[] = [];
  const institutions: string[] = [];
  const countries: string[] = [];
  for (const a of Array.isArray(w?.authorships) ? w.authorships : []) {
    for (const raw of Array.isArray(a?.raw_affiliation_strings) ? a.raw_affiliation_strings : []) {
      const s = cleanText(raw);
      if (s) affiliations.push(s);
    }
    for (const inst of Array.isArray(a?.institutions) ? a.institutions : []) {
      const name = cleanText(inst?.display_name);
      if (name) {
        institutions.push(name);
        const cc = cleanText(inst?.country_code);
        affiliations.push(cc ? `${name}, ${cc.toUpperCase()}` : name);
      }
    }
    for (const cc of Array.isArray(a?.countries) ? a.countries : []) {
      const s = cleanText(cc).toUpperCase();
      if (s) countries.push(s);
    }
  }
  return {
    affiliations: Array.from(new Set(affiliations)),
    institutions: Array.from(new Set(institutions)),
    countries: Array.from(new Set(countries)),
  };
}

export function openalexOpenAccess(w: any): OpenAccessInfo | null {
  if (!w?.open_access) return null;
  const oa = w.open_access;
  const best = w.best_oa_location ?? null;
  return {
    isOa: Boolean(oa.is_oa),
    status: cleanText(oa.oa_status) || undefined,
    url: cleanText(oa.oa_url || best?.landing_page_url || '') || undefined,
    pdfUrl: cleanText(best?.pdf_url || '') || undefined,
  };
}

/** Formata uma obra do OpenAlex como referência no padrão de Scopus usado pelo SpaceCite. */
export function formatOpenAlexReference(w: any): string {
  if (!w) return '';
  const authors = openalexAuthors(w);
  const a = authors[0];
  const author = a
    ? `${(authorFamily(a) || a.name).toUpperCase()} ${(a.given || '')
        .split(/[\s\-.,]+/)
        .filter(Boolean)
        .map((p) => p[0].toUpperCase())
        .join('')}`.trim()
    : '';
  const title = cleanText(w.display_name || w.title || '');
  const source = openalexSource(w);
  const year = openalexYear(w);
  const biblio = w.biblio ?? {};
  const volume = cleanText(biblio.volume || '');
  let pages = cleanText(biblio.first_page || '');
  const last = cleanText(biblio.last_page || '');
  if (pages && last && last !== pages) pages = `${pages}-${last}`;
  const parts = [author, title, source].filter(Boolean);
  if (year) parts.push(String(year));
  if (volume) parts.push(volume);
  if (pages) parts.push(pages);
  return parts.join(', ');
}

export { authorFamily };
