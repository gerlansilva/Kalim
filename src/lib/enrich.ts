import type { Item, ItemType } from '../types';
import { europepmcByDoi, type EuropePmcData } from './europepmc';
import { parseSearchQuery, type SearchScope } from './onlineSearch';
import {
  crossrefAuthors,
  crossrefReferences,
  crossrefSearch,
  crossrefWork,
  crossrefYear,
} from './crossref';
import {
  formatOpenAlexReference,
  openalexAffiliations,
  openalexAuthors,
  openalexOpenAccess,
  openalexSearch,
  openalexSource,
  openalexType,
  openalexWorkByDoi,
  openalexWorkById,
  openalexYear,
  resolveOpenAlexWorks,
} from './openalex';
import { mergeAuthorDetails } from './tags';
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
  europepmc?: EuropePmcData | null;
  references?: string[];
}

/**
 * Combina metadados de Crossref + Europe PMC + OpenAlex num Item, preservando campos pessoais.
 * Campos editoriais (resumo, palavras-chave, áreas) vêm só de fontes reais: Crossref, Europe PMC
 * (PubMed/PMC) ou conteúdo importado/editado manualmente. Nunca de campos gerados por IA do OpenAlex.
 */
export function mergeEnriched(item: Item, input: MergeInput): Item {
  const cr = input.crossref ?? null;
  const oa = input.openalex ?? null;
  const epmc = input.europepmc ?? null;
  const base: Item = {
    ...item,
    keywords: [...(item.keywords ?? [])],
    tags: [...(item.tags ?? [])],
    attachments: [...(item.attachments ?? [])],
    collections: item.collections ? [...item.collections] : undefined,
  };

  const crTitle = cr ? cleanText(Array.isArray(cr.title) ? cr.title[0] : cr.title) : '';
  const oaTitle = oa ? cleanText(oa.title || oa.display_name || '') : '';
  base.title = stripHtml(crTitle) || stripHtml(oaTitle) || item.title;

  const crAuthors = cr ? crossrefAuthors(cr) : [];
  const oaAuthors = oa ? openalexAuthors(oa) : [];
  // Nomes da Crossref (ou OpenAlex) + IES/país do OpenAlex por autor, sem perder edições anteriores.
  if (crAuthors.length || oaAuthors.length) {
    const primary = crAuthors.length ? crAuthors : oaAuthors;
    const secondary = crAuthors.length ? oaAuthors : [];
    base.authors = mergeAuthorDetails(primary, secondary, item.authors ?? []);
  }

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

  // Resumo: Crossref (depositado pela editora) > Europe PMC (PubMed/PMC) > importado/editado à mão.
  // Um resumo antigo sem procedência (versões anteriores podiam preenchê-lo com o
  // abstract_inverted_index gerado por IA do OpenAlex) é descartado quando há ficha nas APIs.
  const crAbstract = cr ? stripHtml(cr.abstract) : '';
  const epmcAbstract = epmc?.abstract || '';
  if (crAbstract) {
    base.abstract = crAbstract;
    base.abstractSource = 'crossref';
  } else if (epmcAbstract) {
    base.abstract = epmcAbstract;
    base.abstractSource = 'europepmc';
  } else if (item.abstractSource === 'manual' || item.abstractSource === 'import' || item.abstractSource === 'pdf') {
    base.abstract = item.abstract || '';
  } else if (!cr && !epmc) {
    base.abstract = item.abstract || '';
  } else {
    base.abstract = '';
    base.abstractSource = undefined;
  }

  const langRaw = (cr ? cleanText(cr.language) : '') || (oa ? cleanText(oa.language) : '');
  base.language = (langRaw ? languageName(langRaw) : '') || item.language || '';

  const typeRaw = (cr && cr.type) || (oa ? openalexType(oa) : '');
  if (typeRaw) base.itemType = itemTypeFromString(typeRaw, item.itemType || 'journalArticle');

  // Palavras-chave e indexadores: OpenAlex não é usado (lá keywords, concepts, topics e
  // abstract_inverted_index são gerados por modelos/IA). Aqui só entram palavras-chave de
  // autor do Europe PMC (PubMed/PMC) e descritores MeSH; conceitos e tópicos ficam vazios
  // até virem de importação, do PDF do artigo ou de edição manual.
  if (epmc && epmc.keywords.length) {
    base.keywords = uniqueStrings([...(item.keywords ?? []), ...epmc.keywords]);
  }
  base.keywordsPlus = uniqueStrings(epmc?.mesh ?? []);
  base.concepts = [];
  base.topics = [];

  if (oa) {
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

  // Áreas/categorias: só o subject da Crossref (metadado depositado pela editora).
  if (cr) {
    const crSubjects = Array.isArray(cr.subject) ? cr.subject.map((s: unknown) => cleanText(s)).filter(Boolean) : [];
    base.subjects = uniqueStrings(crSubjects);
  }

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

  base.enrichmentSources = uniqueStrings([
    ...(cr ? ['crossref'] : []),
    ...(epmc ? ['europepmc'] : []),
    ...(oa ? ['openalex'] : []),
  ]);
  if (epmc) base.modified = nowIso();
  base.enrichedAt = nowIso();
  base.modified = nowIso();
  return base;
}

export async function searchWorks(
  query: string,
  settings: EnrichSettings,
  limit = 7,
  scope: SearchScope = 'articles',
  page = 1,
): Promise<SearchResult[]> {
  const parsed = parseSearchQuery(query);
  const q = parsed.free;
  if (!parsed.free && !parsed.title && !parsed.author && !parsed.year) return [];
  const cleanFilter = (s: string) => s.replace(/[,|]+/g, ' ').trim();
  const filters: string[] = [];
  if (scope === 'books') filters.push('type:book');
  if (parsed.title) filters.push(`title.search:${cleanFilter(parsed.title)}`);
  if (parsed.author) filters.push(`raw_author_name.search:${cleanFilter(parsed.author)}`);
  if (parsed.year) filters.push(`publication_year:${parsed.year}`);
  const out: SearchResult[] = [];
  try {
    const results = await openalexSearch(q, limit, settings.mailto, filters.length ? filters.join(',') : undefined, page);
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
        itemType: itemTypeFromString(openalexType(w), 'journalArticle'),
        openAccess: openalexOpenAccess(w),
      });
    }
  } catch {
    // cai para Crossref
  }
  if (!out.length) {
    const results = await crossrefSearch(q, limit, settings.mailto, {
      scope,
      title: parsed.title,
      author: parsed.author,
      year: parsed.year,
      offset: (Math.max(1, page) - 1) * limit,
    });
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

/** Resumo sob demanda para a busca online: Crossref (editora) e, se faltar, Europe PMC. */
export async function fetchSearchAbstract(r: SearchResult, mailto = ''): Promise<string> {
  if (r.abstract?.trim()) return r.abstract.trim();
  if (!r.doi) return '';
  try {
    const cr = await crossrefWork(r.doi, mailto);
    const raw = Array.isArray(cr?.abstract) ? cr.abstract[0] : cr?.abstract;
    const abs = stripHtml(raw);
    if (abs) return abs;
  } catch {
    // tenta Europe PMC
  }
  try {
    const ep = await europepmcByDoi(r.doi, mailto);
    if (ep?.abstract) return ep.abstract;
  } catch {
    // sem resumo
  }
  return '';
}

export interface EnrichOptions {
  resolveRefs?: boolean;
  signal?: AbortSignal;
}

/**
 * Busca e mescla metadados acadêmicos (Crossref + OpenAlex) para um item.
 * - Crossref (depósito da editora): metadados bibliográficos, resumo, áreas (subject),
 *   referências citadas e contagem de citações.
 * - OpenAlex: apenas campos objetivos — contagem de citações, IDs das obras referenciadas
 *   (para montar References quando a Crossref não as traz), acesso aberto, retratação e
 *   vínculos institucionais/países. Nada de abstract, keywords, concepts ou topics gerados por IA.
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

  let epmc: EuropePmcData | null = null;

  if (doi) {
    const needOa = !oa;
    const needCr = true;
    const [oaRes, crRes, epmcRes] = await Promise.allSettled([
      needOa ? openalexWorkByDoi(doi, settings.mailto) : Promise.resolve(oa),
      needCr && !/^10\.48550\//i.test(doi) ? crossrefWork(doi, settings.mailto) : Promise.resolve(null),
      europepmcByDoi(doi, settings.mailto),
    ]);
    if (oaRes.status === 'fulfilled' && oaRes.value) oa = oaRes.value;
    if (crRes.status === 'fulfilled' && crRes.value) cr = crRes.value;
    if (epmcRes.status === 'fulfilled' && epmcRes.value) epmc = epmcRes.value;
  }

  if (!oa && !cr && !epmc) {
    throw new Error('Nenhum metadado encontrado em Crossref, OpenAlex ou Europe PMC para este item. Verifique o DOI ou o título.');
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

  const references = item.refPages?.length ? item.references ?? [] : crRefs.length ? crRefs : oaRefs.length ? oaRefs : item.references ?? [];
  return mergeEnriched(item, { crossref: cr, openalex: oa, europepmc: epmc, references });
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
    abstractSource: r.abstract ? 'crossref' : undefined,
    created: now,
    modified: now,
  };
}

export { normalizeTitle };
