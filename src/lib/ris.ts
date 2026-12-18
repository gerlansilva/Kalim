import type { Author, Item, ItemType } from '../types';
import {
  cleanText,
  formatAuthorFull,
  itemTypeFromString,
  makeAuthor,
  normalizeDoi,
  nowIso,
  splitFullName,
  uniqueStrings,
} from './util';

export function risTypeToItemType(ty: string): ItemType {
  const t = ty.trim().toUpperCase();
  const map: Record<string, ItemType> = {
    JOUR: 'journalArticle',
    EJOUR: 'journalArticle',
    MGZN: 'journalArticle',
    NEWS: 'journalArticle',
    BOOK: 'book',
    EBOOK: 'book',
    CHAP: 'bookSection',
    ECHAP: 'bookSection',
    CONF: 'conferencePaper',
    CPAPER: 'conferencePaper',
    THES: 'thesis',
    RPRT: 'report',
    UNPB: 'preprint',
    ELEC: 'webpage',
    WEB: 'webpage',
    BLOG: 'webpage',
    GEN: 'other',
    MISC: 'other',
    DATA: 'other',
  };
  return map[t] ?? itemTypeFromString(ty, 'other');
}

function authorFromRis(raw: string): Author {
  const s = cleanText(raw);
  if (!s) return { name: '' };
  if (s.includes(',')) {
    const [family, ...rest] = s.split(',');
    return makeAuthor(s, rest.join(',').trim(), family.trim());
  }
  const split = splitFullName(s);
  return makeAuthor(s, split.given, split.family);
}

export function parseRIS(text: string): Item[] {
  const src = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const records: Record<string, string[]> = {};
  const items: Item[] = [];
  let current: Record<string, string[]> = {};
  let lastTag = '';

  const flush = () => {
    if (!Object.keys(current).length) return;
    const get = (tag: string): string => cleanText((current[tag] ?? []).join(' '));
    const getAll = (tags: string[]): string[] => {
      const out: string[] = [];
      for (const t of tags) for (const v of current[t] ?? []) {
        const s = cleanText(v);
        if (s) out.push(s);
      }
      return out;
    };
    const title = get('TI') || get('T1');
    const authors = getAll(['AU', 'A1']).map(authorFromRis).filter((a) => a.name);
    if (!title && !authors.length) {
      current = {};
      return;
    }
    const type = risTypeToItemType(get('TY'));
    const yearMatch = (get('PY') || get('Y1') || get('DA')).match(/\d{4}/);
    const startPage = get('SP');
    const endPage = get('EP');
    const pages = startPage && endPage ? `${startPage}-${endPage}` : startPage || endPage;
    const doi = normalizeDoi(get('DO'));
    const sn = get('SN');
    const isBook = type === 'book' || type === 'bookSection';
    const now = nowIso();
    const keywords = getAll(['KW']).flatMap((k) => k.split(/[;\n]+/)).map((k) => cleanText(k)).filter(Boolean);
    const notes = getAll(['N1', 'N2'].filter((t) => t !== 'N2')).join('\n');
    const item: Item = {
      id: '',
      itemType: type,
      title,
      authors,
      year: yearMatch ? Number(yearMatch[0]) : null,
      source: get('JO') || get('JF') || get('T2') || get('J2') || get('JA') || '',
      volume: get('VL'),
      issue: get('IS'),
      pages,
      doi,
      url: get('UR') || (doi ? `https://doi.org/${doi}` : ''),
      publisher: get('PB') || get('PP') || '',
      issn: !isBook && sn ? sn : '',
      isbn: isBook && sn ? sn : '',
      abstract: get('AB') || get('N2'),
      abstractSource: get('AB') || get('N2') ? 'import' : undefined,
      language: get('LA'),
      keywords: uniqueStrings(keywords),
      keywordsPlus: [],
      concepts: [],
      subjects: [],
      topics: [],
      citedByCount: null,
      references: [],
      referencedWorks: [],
      referenceCount: null,
      affiliations: [],
      institutions: [],
      countries: [],
      tags: [],
      notes: notes || '',
      attachments: [],
      created: now,
      modified: now,
    };
    if (get('M3') && get('M3').toLowerCase().includes('review')) {
      // marcador simples de tipo; mantém journalArticle
    }
    items.push(item);
    current = {};
  };

  for (const line of src.split('\n')) {
    const m = line.match(/^([A-Z0-9]{2}) {1,2}- ?(.*)$/);
    if (m) {
      const tag = m[1];
      const value = m[2];
      if (tag === 'ER') {
        flush();
        lastTag = '';
        continue;
      }
      (current[tag] ??= []).push(value);
      lastTag = tag;
    } else if (/^\s+/.test(line) && lastTag && current[lastTag]?.length) {
      const arr = current[lastTag];
      arr[arr.length - 1] += ' ' + line.trim();
    }
  }
  flush();
  void records;
  return items;
}

function itemTypeToRis(type: ItemType): string {
  const map: Record<ItemType, string> = {
    journalArticle: 'JOUR',
    book: 'BOOK',
    bookSection: 'CHAP',
    conferencePaper: 'CONF',
    thesis: 'THES',
    report: 'RPRT',
    preprint: 'UNPB',
    webpage: 'ELEC',
    other: 'GEN',
  };
  return map[type] ?? 'GEN';
}

export function exportRIS(items: Item[]): string {
  const blocks: string[] = [];
  for (const item of items) {
    const lines: string[] = [];
    lines.push(`TY  - ${itemTypeToRis(item.itemType)}`);
    if (item.title) lines.push(`TI  - ${item.title}`);
    for (const a of item.authors) lines.push(`AU  - ${formatAuthorFull(a)}`);
    if (item.year) lines.push(`PY  - ${item.year}`);
    if (item.source) lines.push(item.itemType === 'journalArticle' || item.itemType === 'preprint' ? `JO  - ${item.source}` : `T2  - ${item.source}`);
    if (item.volume) lines.push(`VL  - ${item.volume}`);
    if (item.issue) lines.push(`IS  - ${item.issue}`);
    if (item.pages) {
      const [sp, ...rest] = item.pages.split('-');
      lines.push(`SP  - ${sp}`);
      if (rest.length) lines.push(`EP  - ${rest.join('-')}`);
    }
    if (item.publisher) lines.push(`PB  - ${item.publisher}`);
    if (item.issn) lines.push(`SN  - ${item.issn}`);
    if (item.isbn) lines.push(`SN  - ${item.isbn}`);
    if (item.doi) lines.push(`DO  - ${item.doi}`);
    if (item.url) lines.push(`UR  - ${item.url}`);
    if (item.abstract) lines.push(`AB  - ${item.abstract.replace(/\s+/g, ' ')}`);
    const kws = uniqueStrings([...(item.keywords ?? []), ...(item.keywordsPlus ?? []), ...(item.tags ?? [])]);
    for (const kw of kws) lines.push(`KW  - ${kw}`);
    if (item.language) lines.push(`LA  - ${item.language}`);
    if (item.notes) lines.push(`N1  - ${item.notes.replace(/\n/g, ' ')}`);
    lines.push(`ER  - `);
    blocks.push(lines.join('\r\n'));
  }
  return blocks.join('\r\n\r\n') + (blocks.length ? '\r\n' : '');
}
