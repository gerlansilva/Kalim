import type { Author, Item, ItemType } from '../types';
import {
  citationKeyBase,
  cleanText,
  decodeEntities,
  itemTypeFromString,
  makeAuthor,
  normalizeDoi,
  nowIso,
  splitFullName,
  uniqueStrings,
} from './util';

const MONTHS: Record<string, string> = {
  jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
  jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
};

function decodeLatex(input: string): string {
  let s = input;
  // Acentos comuns em BibTeX: \'e, \'{e}, {\"a}, \~{n}, \c{c}, etc.
  const accents: Record<string, Record<string, string>> = {
    "'": { a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú', y: 'ý', c: 'ć', n: 'ń', A: 'Á', E: 'É', I: 'Í', O: 'Ó', U: 'Ú' },
    '`': { a: 'à', e: 'è', i: 'ì', o: 'ò', u: 'ù', A: 'À', E: 'È', I: 'Ì', O: 'Ò', U: 'Ù' },
    '^': { a: 'â', e: 'ê', i: 'î', o: 'ô', u: 'û', A: 'Â', E: 'Ê', I: 'Î', O: 'Ô', U: 'Û' },
    '"': { a: 'ä', e: 'ë', i: 'ï', o: 'ö', u: 'ü', y: 'ÿ', A: 'Ä', E: 'Ë', I: 'Ï', O: 'Ö', U: 'Ü' },
    '~': { a: 'ã', n: 'ñ', o: 'õ', A: 'Ã', N: 'Ñ', O: 'Õ' },
    c: { c: 'ç', C: 'Ç', s: 'ş', S: 'Ş' },
    v: { c: 'č', C: 'Č', s: 'š', S: 'Š', z: 'ž', Z: 'Ž', r: 'ř', R: 'Ř', e: 'ě', E: 'Ě', n: 'ň', N: 'Ň', d: 'ď', D: 'Ď', t: 'ť', T: 'Ť' },
    '=': { a: 'ā', e: 'ē', i: 'ī', o: 'ō', u: 'ū' },
  };
  for (const [mark, map] of Object.entries(accents)) {
    const esc = mark.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // \'{x}, \'x, {\'x}, {\'{x}}
    const re = new RegExp(`\\\\${esc}\\s*\\{?\\s*([A-Za-z])\\s*\\}?`, 'g');
    s = s.replace(re, (m, ch) => map[ch] ?? m);
    const reBrace = new RegExp(`\\{\\\\${esc}\\s*\\{?\\s*([A-Za-z])\\s*\\}?\\}`, 'g');
    s = s.replace(reBrace, (m, ch) => map[ch] ?? m);
  }
  s = s
    .replace(/\\&/g, '&')
    .replace(/\\%/g, '%')
    .replace(/\\_/g, '_')
    .replace(/\\#/g, '#')
    .replace(/\\\$/g, '$')
    .replace(/\\textendash\b/g, '–')
    .replace(/\\textemdash\b/g, '—')
    .replace(/---/g, '—')
    .replace(/--/g, '–')
    .replace(/\\ss\b/g, 'ß')
    .replace(/\\ae\b/g, 'æ')
    .replace(/\\oe\b/g, 'œ')
    .replace(/\\o\b/g, 'ø')
    .replace(/\\l\b/g, 'ł')
    .replace(/\\LaTeX\b/g, 'LaTeX')
    .replace(/\\TeX\b/g, 'TeX')
    .replace(/\\[a-zA-Z]+\s*/g, ' ')
    .replace(/\\([{}])/g, '$1')
    .replace(/[{}]/g, '');
  return decodeEntities(s).replace(/\s+/g, ' ').trim();
}

function splitTopLevel(s: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '{') depth++;
    else if (ch === '}') depth = Math.max(0, depth - 1);
    else if (depth === 0 && s.slice(i, i + sep.length) === sep) {
      out.push(s.slice(start, i));
      i += sep.length - 1;
      start = i + 1;
    }
  }
  out.push(s.slice(start));
  return out;
}

interface RawEntry {
  type: string;
  key: string;
  fields: Record<string, string>;
}

function findClosing(s: string, openIdx: number, open: string, close: string): number {
  let depth = 0;
  let inQuote = false;
  for (let i = openIdx; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"' && (i === 0 || s[i - 1] !== '\\') && open !== '{') inQuote = !inQuote;
    if (inQuote) continue;
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function parseEntries(text: string): RawEntry[] {
  const entries: RawEntry[] = [];
  let i = 0;
  while (i < text.length) {
    const at = text.indexOf('@', i);
    if (at < 0) break;
    let j = at + 1;
    while (j < text.length && /[A-Za-z]/.test(text[j])) j++;
    const type = text.slice(at + 1, j).trim().toLowerCase();
    while (j < text.length && /\s/.test(text[j])) j++;
    const open = text[j];
    if (open !== '{' && open !== '(') {
      i = at + 1;
      continue;
    }
    const close = open === '{' ? '}' : ')';
    const end = findClosing(text, j, open, close);
    if (end < 0) break;
    const body = text.slice(j + 1, end);
    i = end + 1;
    if (!type || type === 'comment' || type === 'preamble' || type === 'string') continue;

    // key até a primeira vírgula
    const comma = body.indexOf(',');
    const key = comma >= 0 ? body.slice(0, comma).trim() : body.trim();
    const rest = comma >= 0 ? body.slice(comma + 1) : '';
    const fields: Record<string, string> = {};

    let k = 0;
    while (k < rest.length) {
      while (k < rest.length && /[\s,]/.test(rest[k])) k++;
      const nameStart = k;
      while (k < rest.length && /[A-Za-z0-9_-]/.test(rest[k])) k++;
      const name = rest.slice(nameStart, k).toLowerCase();
      if (!name) {
        k++;
        continue;
      }
      while (k < rest.length && /\s/.test(rest[k])) k++;
      if (rest[k] !== '=') {
        while (k < rest.length && rest[k] !== ',') k++;
        continue;
      }
      k++;
      const chunks: string[] = [];
      while (k < rest.length) {
        while (k < rest.length && /\s/.test(rest[k])) k++;
        const ch = rest[k];
        if (ch === '{') {
          const e = findClosing(rest, k, '{', '}');
          if (e < 0) {
            chunks.push(rest.slice(k + 1));
            k = rest.length;
            break;
          }
          chunks.push(rest.slice(k + 1, e));
          k = e + 1;
        } else if (ch === '"') {
          let e = k + 1;
          let depth = 0;
          while (e < rest.length) {
            if (rest[e] === '{') depth++;
            else if (rest[e] === '}') depth = Math.max(0, depth - 1);
            else if (rest[e] === '"' && depth === 0 && rest[e - 1] !== '\\') break;
            e++;
          }
          chunks.push(rest.slice(k + 1, e));
          k = e + 1;
        } else {
          const start = k;
          while (k < rest.length && rest[k] !== ',' && rest[k] !== '#' && !/\s/.test(rest[k])) k++;
          chunks.push(rest.slice(start, k));
        }
        const save = k;
        while (k < rest.length && /\s/.test(rest[k])) k++;
        if (rest[k] === '#') {
          k++;
          continue;
        }
        k = save;
        break;
      }
      fields[name] = chunks.join('');
      while (k < rest.length && rest[k] !== ',') k++;
      if (rest[k] === ',') k++;
    }
    entries.push({ type, key, fields });
  }
  return entries;
}

function cleanBibValue(v: string | undefined): string {
  if (v == null) return '';
  return cleanText(decodeLatex(String(v)));
}

export function parseBibAuthors(raw: string): Author[] {
  if (!raw) return [];
  const out: Author[] = [];
  for (const chunkRaw of splitTopLevel(raw, ' and ')) {
    const chunk = cleanBibValue(chunkRaw);
    if (!chunk || /^others$/i.test(chunk)) continue;
    if (chunk.includes(',')) {
      const [family, ...rest] = chunk.split(',');
      out.push(makeAuthor(chunk, rest.join(',').trim(), family.trim()));
    } else {
      const split = splitFullName(chunk);
      out.push(makeAuthor(chunk, split.given, split.family));
    }
  }
  return out;
}

function parseBibYear(fields: Record<string, string>): number | null {
  const raw = cleanBibValue(fields.year || fields.date || '');
  const m = raw.match(/\d{4}/);
  return m ? Number(m[0]) : null;
}

function bibTypeToItemType(type: string): ItemType {
  const map: Record<string, ItemType> = {
    article: 'journalArticle',
    inproceedings: 'conferencePaper',
    conference: 'conferencePaper',
    incollection: 'bookSection',
    inbook: 'bookSection',
    book: 'book',
    booklet: 'book',
    phdthesis: 'thesis',
    mastersthesis: 'thesis',
    thesis: 'thesis',
    techreport: 'report',
    report: 'report',
    unpublished: 'preprint',
    online: 'webpage',
    electronic: 'webpage',
    misc: 'other',
  };
  return map[type] ?? itemTypeFromString(type, 'other');
}

export function parseBibTeX(text: string): Item[] {
  const entries = parseEntries(text.replace(/^\uFEFF/, ''));
  const items: Item[] = [];
  for (const e of entries) {
    const f = e.fields;
    const title = cleanBibValue(f.title);
    if (!title && !cleanBibValue(f.author)) continue;
    const authors = parseBibAuthors(f.author || '');
    const editors = parseBibAuthors(f.editor || '');
    if (!authors.length && editors.length) authors.push(...editors);
    const keywords = (f.keywords || f.keyword || '')
      .split(/[;,\n]+/)
      .map((k) => cleanBibValue(k))
      .filter(Boolean);
    const pages = cleanBibValue(f.pages).replace(/--/g, '-').replace(/–/g, '-');
    const type = bibTypeToItemType(e.type);
    const now = nowIso();
    const doi = normalizeDoi(cleanBibValue(f.doi));
    const rawYear = f.year || f.date || '';
    const month = MONTHS[cleanBibValue(f.month || '').slice(0, 3).toLowerCase()];
    const year = parseBibYear(f);
    void rawYear;
    void month;
    const noteParts: string[] = [];
    const note = cleanBibValue(f.note || f.annote || '');
    if (note) noteParts.push(note);
    const item: Item = {
      id: '',
      itemType: type,
      title,
      authors,
      year,
      source: cleanBibValue(type === 'conferencePaper' ? f.booktitle || f.journal || '' : f.journal || f.journaltitle || f.booktitle || ''),
      volume: cleanBibValue(f.volume || ''),
      issue: cleanBibValue(f.number || f.issue || ''),
      pages,
      doi: doi || '',
      url: cleanBibValue(f.url || f.howpublished || ''),
      publisher: cleanBibValue(f.publisher || f.school || f.institution || f.organization || ''),
      issn: cleanBibValue(f.issn || ''),
      isbn: cleanBibValue(f.isbn || ''),
      abstract: cleanBibValue(f.abstract || ''),
      abstractSource: f.abstract ? 'import' : undefined,
      language: cleanBibValue(f.language || ''),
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
      notes: noteParts.join('\n'),
      attachments: [],
      created: now,
      modified: now,
    };
    if (!item.url && item.doi) item.url = `https://doi.org/${item.doi}`;
    items.push(item);
  }
  return items;
}

function bibEscape(value: string): string {
  return String(value ?? '')
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([&%$#_])/g, '\\$1')
    .replace(/~/g, '\\textasciitilde{}')
    .replace(/\^/g, '\\textasciicircum{}')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function itemTypeToBib(type: ItemType): string {
  const map: Record<ItemType, string> = {
    journalArticle: 'article',
    book: 'book',
    bookSection: 'incollection',
    conferencePaper: 'inproceedings',
    thesis: 'phdthesis',
    report: 'techreport',
    preprint: 'unpublished',
    webpage: 'online',
    other: 'misc',
  };
  return map[type] ?? 'misc';
}

export function exportBibTeX(items: Item[]): string {
  const used = new Map<string, number>();
  const blocks: string[] = [];
  for (const item of items) {
    let key = citationKeyBase(item.authors, item.year, item.title) || 'item';
    const count = (used.get(key) ?? 0) + 1;
    used.set(key, count);
    if (count > 1) key = `${key}${String.fromCharCode(96 + count)}`;

    const fields: Array<[string, string]> = [];
    fields.push(['title', bibEscape(item.title || '')]);
    if (item.authors.length) fields.push(['author', item.authors.map((a) => bibEscape(a.family && a.given ? `${a.family}, ${a.given}` : a.name)).join(' and ')]);
    if (item.year) fields.push(['year', String(item.year)]);
    if (item.source) fields.push([item.itemType === 'conferencePaper' || item.itemType === 'bookSection' ? 'booktitle' : 'journal', bibEscape(item.source)]);
    if (item.volume) fields.push(['volume', bibEscape(item.volume)]);
    if (item.issue) fields.push(['number', bibEscape(item.issue)]);
    if (item.pages) fields.push(['pages', item.pages.replace(/-/g, '--')]);
    if (item.publisher) fields.push(['publisher', bibEscape(item.publisher)]);
    if (item.doi) fields.push(['doi', item.doi]);
    if (item.url) fields.push(['url', item.url]);
    if (item.issn) fields.push(['issn', bibEscape(item.issn)]);
    if (item.isbn) fields.push(['isbn', bibEscape(item.isbn)]);
    if (item.abstract) fields.push(['abstract', bibEscape(item.abstract)]);
    const allKeywords = uniqueStrings([...(item.keywords ?? []), ...(item.keywordsPlus ?? []), ...(item.tags ?? [])]);
    if (allKeywords.length) fields.push(['keywords', bibEscape(allKeywords.join('; '))]);
    if (item.language) fields.push(['language', bibEscape(item.language)]);
    if (item.citedByCount != null) fields.push(['citedby', String(item.citedByCount)]);
    if (item.openAlexId) fields.push(['openalex', item.openAlexId]);
    if (item.openAccess?.url) fields.push(['oaurl', item.openAccess.url]);
    if (item.notes) fields.push(['note', bibEscape(item.notes)]);
    const body = fields.map(([k, v]) => `  ${k} = {${v}}`).join(',\n');
    blocks.push(`@${itemTypeToBib(item.itemType)}{${key},\n${body}\n}`);
  }
  return blocks.join('\n\n') + (blocks.length ? '\n' : '');
}
