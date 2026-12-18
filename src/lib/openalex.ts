import { abstractFromInvertedIndex, authorFamily, cleanText, formatAuthorScopus, makeAuthor, normalizeDoi, splitFullName } from './util';
import type { Author, Concept, OpenAccessInfo } from '../types';

const BASE = 'https://api.openalex.org';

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
  const res = await fetch(withMailto(`${BASE}/works/https://doi.org/${doiPath(norm)}`, mailto));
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
  const res = await fetch(withMailto(`${BASE}/works/${encodeURIComponent(short)}`, mailto));
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`OpenAlex respondeu ${res.status}`);
  return res.json();
}

export async function openalexSearch(query: string, perPage = 6, mailto?: string): Promise<any[]> {
  const url = withMailto(
    `${BASE}/works?search=${encodeURIComponent(query)}&per-page=${perPage}&select=id,doi,display_name,publication_year,authorships,primary_location,type,cited_by_count,open_access,best_oa_location,abstract_inverted_index,keywords,concepts,referenced_works_count,biblio,is_retracted`,
    mailto,
  );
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

export function openalexAbstract(w: any): string {
  return abstractFromInvertedIndex(w?.abstract_inverted_index);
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
    if (name.includes(',')) {
      const [family, ...rest] = name.split(',');
      out.push(makeAuthor(name, rest.join(',').trim(), family.trim()));
    } else {
      const split = splitFullName(name);
      out.push(makeAuthor(name, split.given, split.family));
    }
  }
  return out;
}

export function openalexSource(w: any): string {
  return cleanText(w?.primary_location?.source?.display_name || '');
}

export function openalexType(w: any): string {
  return cleanText(w?.type || '');
}

export function openalexConcepts(w: any): Concept[] {
  const list = Array.isArray(w?.concepts) ? w.concepts : [];
  return list
    .map((c: any) => ({ name: cleanText(c?.display_name), score: typeof c?.score === 'number' ? c.score : undefined }))
    .filter((c: Concept) => c.name)
    .sort((a: Concept, b: Concept) => (b.score ?? 0) - (a.score ?? 0));
}

export function openalexKeywords(w: any): string[] {
  const list = Array.isArray(w?.keywords) ? w.keywords : [];
  return list
    .slice()
    .sort((a: any, b: any) => (b?.score ?? 0) - (a?.score ?? 0))
    .map((k: any) => cleanText(k?.display_name))
    .filter(Boolean);
}

export function openalexTopics(w: any): string[] {
  const out: string[] = [];
  const primary = w?.primary_topic?.display_name;
  if (primary) out.push(cleanText(primary));
  for (const t of Array.isArray(w?.topics) ? w.topics : []) {
    if (t?.display_name) out.push(cleanText(t.display_name));
  }
  return Array.from(new Set(out)).filter(Boolean);
}

export function openalexSubjectAreas(w: any): string[] {
  const out: string[] = [];
  const sub = w?.primary_topic?.subfield?.display_name;
  const field = w?.primary_topic?.field?.display_name;
  const domain = w?.primary_topic?.domain?.display_name;
  if (sub) out.push(cleanText(sub));
  if (field) out.push(cleanText(field));
  if (domain) out.push(cleanText(domain));
  return Array.from(new Set(out)).filter(Boolean);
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
