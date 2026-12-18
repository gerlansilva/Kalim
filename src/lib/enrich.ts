import type { Item, ItemType } from '../types';
import {
  crossrefAuthors,
  crossrefReferences,
  crossrefSearch,
  crossrefWork,
  crossrefYear,
} from './crossref';
import {
  formatOpenAlexReference,
  openalexAbstract,
  openalexAffiliations,
  openalexAuthors,
  openalexConcepts,
  openalexKeywords,
  openalexOpenAccess,
  openalexSearch,
  openalexSource,
  openalexSubjectAreas,
  openalexTopics,
  openalexType,
  openalexWorkByDoi,
  openalexWorkById,
  openalexYear,
  resolveOpenAlexWorks,
} from './openalex';
import {
  cleanText,
  itemTypeFromString,
  languageName,
  normalizeDoi,
  normalizeTitle,
  nowIso,
  stripHtml,
  titleSimilarity,
  uniqueStrings,
} from './util';

export interface EnrichSettings {
  mailto: string;
  refLimit: number;
}

export interface SearchResult {
  openAlexId?: string;
  doi?: string;
  title: string;
  authors: string[];
  year?: number | null;
  source?: string;
  citedByCount?: number | null;
  isOa?: boolean;
  abstract?: string;
  itemType: ItemType;
  openAccess?: Item['openAccess'];
}

export function openAlexIdOf(rawId: unknown): string {
  return cleanText(rawId).replace(/^https?:\/\/openalex\.org\//i, '');
}

function openalexPages(w: any): string {
  const b = w?.biblio ?? {};
  const first = cleanText(b.first_page || '');
  const last = cleanText(b.last_page || '');
  if (first && last && first !== last) return `${first}-${last}`;
  return first || last;
}

export interface MergeInput {
  crossref?: any | null;
  openalex?: any | null;
  references?: string[];
}

/** Combina os metadados de Crossref + OpenAlex num Item, preservando campos pessoais. */
export function mergeEnriched(item: Item, input: MergeInput): Item {
  const cr = input.crossref ?? null;
  const oa = input.openalex ?? null;
  const base: Item = {
    ...item,
    keywords: [...(item.keywords ?? [])],
    tags: [...(item.tags ?? [])],
    attachments: [...(item.attachments ?? [])],
    collections: item.collections ? [...item.collections] : undefined,
  };

  const crTitle = cr ? cleanText(Array.isArray(cr.title) ? cr.title[0] : cr.title) : '';
  const oaTitle = oa ? cleanText(oa.title || oa.display_name || '') : '';
  base.title = crTitle || oaTitle || item.title;

  const crAuthors = cr ? crossrefAuthors(cr) : [];
  const oaAuthors = oa ? openalexAuthors(oa) : [];
  if (crAuthors.length) base.authors = crAuthors;
  else if (oaAuthors.length) base.authors = oaAuthors;

  base.year = (cr ? crossrefYear(cr) : null) ?? (oa ? openalexYear(oa) : null) ?? item.year ?? null;
  base.source = (cr ? cleanText(Array.isArray(cr['container-title']) ? cr['container-title'][0] : cr['container-title']) : '') || (oa ? openalexSource(oa) : '') || item.source || '';
  base.volume = (cr ? cleanText(cr.volume) : '') || (oa ? cleanText(oa?.biblio?.volume) : '') || item.volume || '';
  base.issue = (cr ? cleanText(cr.issue) : '') || (oa ? cleanText(oa?.biblio?.issue) : '') || item.issue || '';

  const crPage = cr ? cleanText(cr.page) : '';
  base.pages = crPage || (oa ? openalexPages(oa) : '') || item.pages || '';

  const crDoi = cr ? normalizeDoi(cr.DOI) : '';
  const oaDoi = oa ? normalizeDoi(oa.doi) : '';
  base.doi = crDoi || oaDoi || normalizeDoi(item.doi) || item.doi || '';

  base.url =
    (cr ? cleanText(cr.URL) : '') ||
    (oa ? cleanText(oa?.primary_location?.landing_page_url || '') : '') ||
    (base.doi ? `https://doi.org/${base.doi}` : '') ||
    item.url ||
    '';

  base.publisher =
    (cr ? cleanText(cr.publisher) : '') ||
    (oa ? cleanText(oa?.primary_location?.source?.host_organization_name) : '') ||
    item.publisher ||
    '';
  base.issn =
    (cr && Array.isArray(cr.ISSN) && cr.ISSN[0] ? cleanText(cr.ISSN[0]) : '') ||
    (oa ? cleanText(oa?.primary_location?.source?.issn_l || oa?.primary_location?.source?.issn?.[0]) : '') ||
    item.issn ||
    '';
  base.isbn =
    (cr && Array.isArray(cr.ISBN) && cr.ISBN[0] ? cleanText(cr.ISBN[0]) : '') || item.isbn || '';

  base.abstract = (cr ? stripHtml(cr.abstract) : '') || (oa ? openalexAbstract(oa) : '') || item.abstract || '';
  base.language = (oa ? languageName(oa.language) : '') || item.language || '';

  const typeRaw = (cr && cr.type) || (oa ? openalexType(oa) : '');
  if (typeRaw) base.itemType = itemTypeFromString(typeRaw, item.itemType || 'journalArticle');

  if (oa) {
    const oaKeywords = openalexKeywords(oa);
    const concepts = openalexConcepts(oa).filter((c) => (c.score ?? 0) >= 0.25).slice(0, 15);
    base.concepts = concepts;
    const conceptNames = concepts.slice(0, 10).map((c) => c.name);
    base.keywordsPlus = uniqueStrings([...oaKeywords, ...conceptNames]).slice(0, 24);
    base.topics = openalexTopics(oa);
    base.affiliations = openalexAffiliations(oa).affiliations.slice(0, 60);
    base.institutions = openalexAffiliations(oa).institutions.slice(0, 60);
    base.countries = openalexAffiliations(oa).countries;
    base.openAccess = openalexOpenAccess(oa) ?? item.openAccess ?? null;
    base.openAlexId = openAlexIdOf(oa.id) || item.openAlexId;
    base.citedByCount = typeof oa.cited_by_count === 'number' ? oa.cited_by_count : item.citedByCount ?? null;
    base.referencedWorks = Array.isArray(oa.referenced_works) ? oa.referenced_works.map((x: string) => openAlexIdOf(x)).filter(Boolean) : item.referencedWorks ?? [];
    base.referenceCount =
      typeof oa.referenced_works_count === 'number' ? oa.referenced_works_count : item.referenceCount ?? null;
    if (oa.is_retracted === true) {
      base.tags = uniqueStrings([...base.tags, 'retracted']);
    }
  }

  const derivedSubjects = uniqueStrings([
    ...(cr && Array.isArray(cr.subject) ? cr.subject.map((s: unknown) => cleanText(s)).filter(Boolean) : []),
    ...(oa ? openalexSubjectAreas(oa) : []),
  ]);
  if (derivedSubjects.length) base.subjects = derivedSubjects;

  if (cr) {
    if (base.citedByCount == null && typeof cr['is-referenced-by-count'] === 'number') {
      base.citedByCount = cr['is-referenced-by-count'];
    }
    if (base.referenceCount == null && typeof cr['references-count'] === 'number') {
      base.referenceCount = cr['references-count'];
    }
  }

  if (input.references && input.references.length) {
    base.references = input.references;
  }
  base.subjects = uniqueStrings(base.subjects ?? []);
  base.keywordsPlus = uniqueStrings(base.keywordsPlus ?? []);
  base.keywords = uniqueStrings(base.keywords ?? []);
  base.tags = uniqueStrings(base.tags ?? []);
  base.affiliations = uniqueStrings(base.affiliations ?? []);
  base.institutions = uniqueStrings(base.institutions ?? []);
  base.countries = uniqueStrings(base.countries ?? []);

  base.enrichmentSources = uniqueStrings([...(cr ? ['crossref'] : []), ...(oa ? ['openalex'] : [])]);
  base.enrichedAt = nowIso();
  base.modified = nowIso();
  return base;
}

export async function searchWorks(query: string, settings: EnrichSettings, limit = 7): Promise<SearchResult[]> {
  const q = cleanText(query);
  if (!q) return [];
  const out: SearchResult[] = [];
  try {
    const results = await openalexSearch(q, limit, settings.mailto);
    for (const w of results) {
      out.push({
        openAlexId: openAlexIdOf(w.id) || undefined,
        doi: normalizeDoi(w.doi) || undefined,
        title: cleanText(w.title || w.display_name),
        authors: openalexAuthors(w).map((a) => a.name),
        year: openalexYear(w),
        source: openalexSource(w),
        citedByCount: typeof w.cited_by_count === 'number' ? w.cited_by_count : null,
        isOa: Boolean(w.open_access?.is_oa),
        abstract: openalexAbstract(w),
        itemType: itemTypeFromString(openalexType(w), 'journalArticle'),
        openAccess: openalexOpenAccess(w),
      });
    }
  } catch {
    // cai para Crossref
  }
  if (!out.length) {
    const results = await crossrefSearch(q, limit, settings.mailto);
    for (const m of results) {
      out.push({
        doi: normalizeDoi(m.DOI) || undefined,
        title: cleanText(Array.isArray(m.title) ? m.title[0] : m.title),
        authors: crossrefAuthors(m).map((a) => a.name),
        year: crossrefYear(m),
        source: cleanText(Array.isArray(m['container-title']) ? m['container-title'][0] : m['container-title']),
        citedByCount: typeof m['is-referenced-by-count'] === 'number' ? m['is-referenced-by-count'] : null,
        abstract: stripHtml(m.abstract),
        itemType: itemTypeFromString(m.type, 'journalArticle'),
      });
    }
  }
  return out;
}

export interface EnrichOptions {
  resolveRefs?: boolean;
  signal?: AbortSignal;
}

/**
 * Busca e mescla metadados acadêmicos (Crossref + OpenAlex) para um item.
 * Preenche: resumo, palavras-chave indexadas, conceitos, áreas, vínculos,
 * países, acesso aberto, contagem de citações e referências citadas.
 */
export async function enrichItem(item: Item, settings: EnrichSettings, options: EnrichOptions = {}): Promise<Item> {
  const resolveRefs = options.resolveRefs !== false;
  let oa: any | null = null;
  let cr: any | null = null;
  let doi = normalizeDoi(item.doi);
  let openAlexId = cleanText(item.openAlexId || '');

  if (openAlexId) {
    oa = await openalexWorkById(openAlexId, settings.mailto).catch(() => null);
  }

  if (!doi && !oa && !openAlexId && item.title) {
    // Sem DOI: tenta localizar pela similaridade de título.
    const candidates = await openalexSearch(item.title, 5, settings.mailto).catch(() => [] as any[]);
    let best: any = null;
    let bestScore = 0;
    for (const c of candidates) {
      const score = titleSimilarity(item.title, c.title || c.display_name || '');
      if (score > bestScore) {
        best = c;
        bestScore = score;
      }
    }
    if (best && bestScore >= 0.6) {
      oa = best;
      doi = normalizeDoi(best.doi);
    }
  }

  if (!doi && oa?.doi) doi = normalizeDoi(oa.doi);

  if (doi && (!oa || !cr)) {
    const [oaRes, crRes] = await Promise.allSettled([
      oa ? Promise.resolve(oa) : openalexWorkByDoi(doi, settings.mailto),
      crossrefWork(doi, settings.mailto),
    ]);
    if (oaRes.status === 'fulfilled' && oaRes.value) oa = oaRes.value;
    if (crRes.status === 'fulfilled' && crRes.value) cr = crRes.value;
    if (!oa && crRes.status === 'fulfilled' && !crRes.value && oaRes.status === 'rejected') {
      // ambos falharam de verdade
    }
  }

  if (!oa && !cr) {
    throw new Error('Nenhum metadado encontrado no OpenAlex ou Crossref para este item. Verifique o DOI ou o título.');
  }

  // Referências: Crossref (texto do editor) tem prioridade; senão resolve as obras do OpenAlex.
  let crRefs = cr ? crossrefReferences(cr) : [];
  let oaRefs: string[] = [];
  if (!crRefs.length && resolveRefs && oa && Array.isArray(oa.referenced_works) && oa.referenced_works.length) {
    try {
      const works = await resolveOpenAlexWorks(oa.referenced_works, settings.mailto, settings.refLimit);
      const byId = new Map<string, any>();
      for (const w of works) byId.set(openAlexIdOf(w.id), w);
      oaRefs = oa.referenced_works
        .map((id: string) => byId.get(openAlexIdOf(id)))
        .filter(Boolean)
        .map((w: any) => formatOpenAlexReference(w))
        .filter(Boolean);
    } catch {
      oaRefs = [];
    }
  }

  const references = crRefs.length ? crRefs : oaRefs.length ? oaRefs : item.references ?? [];
  return mergeEnriched(item, { crossref: cr, openalex: oa, references });
}

/** Cria um Item inicial a partir dos metadados de um resultado de busca. */
export function itemFromSearchResult(r: SearchResult): Item {
  const now = nowIso();
  return {
    id: '',
    itemType: r.itemType || 'journalArticle',
    title: r.title || '',
    authors: r.authors.map((name) => {
      const parts = name.split(' ');
      const family = parts.length > 1 ? parts.pop() ?? '' : '';
      return { name, family, given: parts.join(' ') };
    }),
    year: r.year ?? null,
    source: r.source || '',
    doi: r.doi || '',
    url: r.doi ? `https://doi.org/${r.doi}` : '',
    keywords: [],
    keywordsPlus: [],
    concepts: [],
    subjects: [],
    topics: [],
    citedByCount: r.citedByCount ?? null,
    references: [],
    referencedWorks: [],
    referenceCount: null,
    affiliations: [],
    institutions: [],
    countries: [],
    openAccess: r.openAccess ?? null,
    openAlexId: r.openAlexId,
    tags: [],
    notes: '',
    attachments: [],
    abstract: r.abstract || '',
    created: now,
    modified: now,
  };
}

export { normalizeTitle };
