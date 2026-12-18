import type { Author, Item, ItemType } from '../types';
import {
  cleanText,
  formatAuthorFull,
  itemTypeFromString,
  makeAuthor,
  normalizeDoi,
  nowIso,
  uniqueStrings,
} from './util';

function cslTypeToItemType(type: string): ItemType {
  const t = cleanText(type).toLowerCase();
  const map: Record<string, ItemType> = {
    'article-journal': 'journalArticle',
    'article-magazine': 'journalArticle',
    'article-newspaper': 'journalArticle',
    article: 'journalArticle',
    book: 'book',
    chapter: 'bookSection',
    'paper-conference': 'conferencePaper',
    thesis: 'thesis',
    report: 'report',
    'posted-content': 'preprint',
    webpage: 'webpage',
    manuscript: 'preprint',
    document: 'other',
  };
  return map[t] ?? itemTypeFromString(t, 'other');
}

function itemTypeToCsl(type: ItemType): string {
  const map: Record<ItemType, string> = {
    journalArticle: 'article-journal',
    book: 'book',
    bookSection: 'chapter',
    conferencePaper: 'paper-conference',
    thesis: 'thesis',
    report: 'report',
    preprint: 'article',
    webpage: 'webpage',
    other: 'document',
  };
  return map[type] ?? 'document';
}

function cslAuthors(list: unknown): Author[] {
  if (!Array.isArray(list)) return [];
  const out: Author[] = [];
  for (const a of list) {
    if (!a) continue;
    const given = cleanText(a.given);
    const family = cleanText(a.family);
    const literal = cleanText(a.literal || a.name);
    if (family || given) out.push(makeAuthor(literal || [given, family].filter(Boolean).join(' '), given, family));
    else if (literal) out.push(makeAuthor(literal));
  }
  return out;
}

function cslYear(d: any): number | null {
  for (const key of ['issued', 'published-print', 'published-online', 'created']) {
    const parts = d?.[key]?.['date-parts']?.[0];
    const y = Array.isArray(parts) ? parts[0] : null;
    if (typeof y === 'number' && y > 0) return y;
  }
  if (typeof d?.issued?.['raw'] === 'string') {
    const m = d.issued.raw.match(/\d{4}/);
    if (m) return Number(m[0]);
  }
  return null;
}

export function parseCslJson(text: string): Item[] {
  let data: any;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('Arquivo JSON inválido.');
  }
  const list: any[] = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
  const items: Item[] = [];
  for (const d of list) {
    if (!d || typeof d !== 'object') continue;
    const title = cleanText(d.title);
    const authors = cslAuthors(d.author);
    if (!title && !authors.length) continue;
    const doi = normalizeDoi(d.DOI || d.doi);
    const now = nowIso();
    const item: Item = {
      id: '',
      itemType: cslTypeToItemType(d.type),
      title,
      authors,
      year: cslYear(d),
      source: cleanText(d['container-title'] || d['collection-title'] || ''),
      volume: cleanText(d.volume || ''),
      issue: cleanText(d.issue || ''),
      pages: cleanText(d.page || '').replace(/[–—]/g, '-'),
      doi,
      url: cleanText(d.URL || '') || (doi ? `https://doi.org/${doi}` : ''),
      publisher: cleanText(d.publisher || ''),
      issn: cleanText(d.ISSN || ''),
      isbn: cleanText(d.ISBN || ''),
      abstract: cleanText(d.abstract || ''),
      abstractSource: d.abstract ? 'import' : undefined,
      language: cleanText(d.language || ''),
      keywords: uniqueStrings(cleanText(d.keyword || '').split(/[;,]/).map((k) => k.trim()).filter(Boolean)),
      keywordsPlus: [],
      concepts: [],
      subjects: [],
      topics: [],
      citedByCount: typeof d['cited-by-count'] === 'number' ? d['cited-by-count'] : null,
      references: Array.isArray(d.references) ? d.references.map((r: unknown) => cleanText(r)).filter(Boolean) : [],
      referencedWorks: [],
      referenceCount: typeof d['reference-count'] === 'number' ? d['reference-count'] : null,
      affiliations: [],
      institutions: [],
      countries: [],
      tags: [],
      notes: cleanText(d.note || ''),
      attachments: [],
      created: now,
      modified: now,
    };
    if (Array.isArray(d.categories)) item.subjects = uniqueStrings(d.categories.map((s: unknown) => cleanText(s)));
    items.push(item);
  }
  return items;
}

export function exportCslJson(items: Item[]): string {
  const out = items.map((item) => {
    const obj: Record<string, unknown> = {
      id: item.id,
      type: itemTypeToCsl(item.itemType),
      title: item.title,
    };
    if (item.authors.length) {
      obj.author = item.authors.map((a) => {
        if (a.family || a.given) return { family: a.family || '', given: a.given || '' };
        return { literal: a.name };
      });
    }
    if (item.year) obj.issued = { 'date-parts': [[item.year]] };
    if (item.source) obj['container-title'] = item.source;
    if (item.volume) obj.volume = item.volume;
    if (item.issue) obj.issue = item.issue;
    if (item.pages) obj.page = item.pages;
    if (item.doi) obj.DOI = item.doi;
    if (item.url) obj.URL = item.url;
    if (item.publisher) obj.publisher = item.publisher;
    if (item.issn) obj.ISSN = item.issn;
    if (item.isbn) obj.ISBN = item.isbn;
    if (item.abstract) obj.abstract = item.abstract;
    if (item.language) obj.language = item.language;
    const keywords = uniqueStrings([...(item.keywords ?? []), ...(item.keywordsPlus ?? []), ...(item.tags ?? [])]);
    if (keywords.length) obj.keyword = keywords.join('; ');
    if (item.notes) obj.note = item.notes;
    if (item.subjects.length) obj.categories = item.subjects;
    if (item.citedByCount != null) obj['cited-by-count'] = item.citedByCount;
    if (item.references.length) obj.references = item.references;
    if (item.referenceCount != null) obj['reference-count'] = item.referenceCount;
    if (item.openAlexId) obj.openalex = item.openAlexId;
    if (item.openAccess) obj['open-access'] = item.openAccess;
    if (item.tags.length) obj.tags = item.tags;
    if (item.attachments.length) obj.attachments = item.attachments.map((a) => ({ name: a.name, fileId: a.fileId, webViewLink: a.webViewLink }));
    return obj;
  });
  return JSON.stringify(out, null, 2);
}

export { formatAuthorFull };
