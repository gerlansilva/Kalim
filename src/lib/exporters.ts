import { toScopusReference } from './refparse';
import type { Author, Item } from '../types';
import { exportBibTeX } from './bibtex';
import { exportCslJson } from './csl';
import { exportRIS } from './ris';
import {
  cleanText,
  documentTypeLabel,
  authorFamily,
  authorGiven,
  formatAuthorFull,
  formatDoiUrl,
  initialsOf,
  uniqueStrings,
} from './util';

export type ExportFormat = 'scopus-csv' | 'kalim-csv' | 'litspace-json' | 'bibtex' | 'ris' | 'csl-json';

export const EXPORT_LABELS: Record<ExportFormat, string> = {
  'scopus-csv': 'CSV Scopus (LitSpace)',
  'kalim-csv': 'CSV Kalim completo',
  'litspace-json': 'JSON (LitSpace)',
  bibtex: 'BibTeX (Zotero)',
  ris: 'RIS (Zotero / LitSpace)',
  'csl-json': 'CSL JSON (Zotero)',
};

export const EXPORT_EXTENSIONS: Record<ExportFormat, string> = {
  'scopus-csv': 'csv',
  'kalim-csv': 'csv',
  'litspace-json': 'json',
  bibtex: 'bib',
  ris: 'ris',
  'csl-json': 'json',
};

export function csvCell(value: unknown): string {
  const s = value == null ? '' : String(value);
  if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

function splitPages(pages?: string): { start: string; end: string } {
  const p = cleanText(pages);
  if (!p) return { start: '', end: '' };
  const dash = p.match(/^(.+?)[-–—](.+)$/);
  if (dash) return { start: dash[1].trim(), end: dash[2].trim() };
  return { start: p, end: '' };
}

/** Colunas na mesma ordem do CSV real da Scopus (45 colunas); as que o Kalim não tem ficam vazias. */
const SCOPUS_HEADERS = [
  'Authors',
  'Author full names',
  'Author(s) ID',
  'Title',
  'Year',
  'Source title',
  'Volume',
  'Issue',
  'Art. No.',
  'Page start',
  'Page end',
  'Cited by',
  'DOI',
  'Link',
  'Affiliations',
  'Authors with affiliations',
  'Abstract',
  'Author Keywords',
  'Index Keywords',
  'Molecular Sequence Numbers',
  'Chemicals/CAS',
  'Tradenames',
  'Manufacturers',
  'Funding Details',
  'Funding Texts',
  'References',
  'Correspondence Address',
  'Editors',
  'Publisher',
  'Sponsors',
  'Conference name',
  'Conference date',
  'Conference location',
  'Conference code',
  'ISSN',
  'ISBN',
  'CODEN',
  'PubMed ID',
  'Language of Original Document',
  'Abbreviated Source Title',
  'Document Type',
  'Publication Stage',
  'Open Access',
  'Source',
  'EID',
];

/** "Silva G.A." — autor no padrão da Scopus (sem vírgula entre sobrenome e iniciais, iniciais coladas). */
export function authorScopusStyle(a: Author): string {
  const family = authorFamily(a);
  const ini = initialsOf(authorGiven(a)).replace(/\s+/g, '');
  if (family && ini) return `${family} ${ini}`;
  return family || a.name || '';
}

/** Texto de "Open Access" como a Scopus escreve. */
export function openAccessScopus(oa: Item['openAccess']): string {
  if (!oa || !oa.isOa) return '';
  const map: Record<string, string> = {
    gold: 'All Open Access; Gold Open Access',
    green: 'All Open Access; Green Open Access',
    hybrid: 'All Open Access; Hybrid Gold Open Access',
    bronze: 'All Open Access; Bronze Open Access',
  };
  return map[String(oa.status || '').toLowerCase()] ?? 'All Open Access';
}

function pageCount(start: string, end: string): string {
  const a = Number(start);
  const b = Number(end);
  return Number.isInteger(a) && Number.isInteger(b) && b >= a ? String(b - a + 1) : '';
}

/** Referência sem ";" interno, porque o ";" separa as referências na coluna References. */
function oneReference(ref: string): string {
  return toScopusReference(ref);
}

export function toScopusCsv(items: Item[]): string {
  const lines: string[] = [SCOPUS_HEADERS.map(csvCell).join(',')];
  for (const item of items) {
    const { start, end } = splitPages(item.pages);
    const num = /^\d+$/.test(start) && (!end || /^\d+$/.test(end));
    const artNo = !end && start && !num ? start : '';
    const row: unknown[] = [
      item.authors.map(authorScopusStyle).join(', '),
      item.authors.map(formatAuthorFull).join('; '),
      '',
      cleanText(item.title || ''),
      item.year ?? '',
      cleanText(item.source || ''),
      cleanText(item.volume || ''),
      cleanText(item.issue || ''),
      artNo,
      artNo ? '' : start,
      artNo ? '' : end,
      item.citedByCount ?? '',
      cleanText(item.doi || ''),
      cleanText(item.url || formatDoiUrl(item.doi)),
      uniqueStrings(item.affiliations ?? []).join('; '),
      '',
      cleanText(item.abstract || ''),
      uniqueStrings(item.keywords ?? []).join('; '),
      uniqueStrings(item.keywordsPlus ?? []).join('; '),
      '', '', '', '', '', '',
      (item.references ?? []).map(oneReference).filter(Boolean).join('; '),
      '', '',
      item.publisher || '',
      '', '', '', '', '',
      item.issn || '',
      item.isbn || '',
      '',
      '',
      item.language || '',
      '',
      documentTypeLabel(item.itemType),
      '',
      openAccessScopus(item.openAccess),
      '',
      '',
    ];
    lines.push(row.map(csvCell).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

const KALIM_HEADERS = [
  'Authors',
  'Title',
  'Year',
  'Source title',
  'DOI',
  'Cited by',
  'ID Kalim',
  'OpenAlex ID',
  'Tags',
  'Notes',
  'Reading status',
  'Concepts',
  'Topics',
  'Subject area',
  'Countries',
  'Institutions',
  'OA status',
  'OA URL',
  'OA PDF URL',
  'Item Type',
  'Enriched At',
];

/** Exportação completa do Kalim: o que não existe na Scopus (tags, notas, conceitos, OpenAlex). */
export function toKalimCsv(items: Item[]): string {
  const lines: string[] = [KALIM_HEADERS.map(csvCell).join(',')];
  for (const item of items) {
    const row: unknown[] = [
      item.authors.map(authorScopusStyle).join('; '),
      cleanText(item.title || ''),
      item.year ?? '',
      cleanText(item.source || ''),
      cleanText(item.doi || ''),
      item.citedByCount ?? '',
      item.id,
      item.openAlexId || '',
      (item.tags ?? []).join('; '),
      cleanText(item.notes || ''),
      item.readingStatus || '',
      (item.concepts ?? []).map((c) => c.name).filter(Boolean).join('; '),
      uniqueStrings(item.topics ?? []).join('; '),
      uniqueStrings(item.subjects ?? []).join('; '),
      uniqueStrings(item.countries ?? []).join('; '),
      uniqueStrings(item.institutions ?? []).join('; '),
      item.openAccess?.status || '',
      item.openAccess?.url || '',
      item.openAccess?.pdfUrl || '',
      item.itemType,
      item.enrichedAt || '',
    ];
    lines.push(row.map(csvCell).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

export function toLitSpaceJson(items: Item[]): string {
  const payload = {
    source: 'LitSpace Drive',
    schema: 'litspace-library-v1',
    exportedAt: new Date().toISOString(),
    count: items.length,
    items: items.map((item) => ({
      id: item.id,
      type: item.itemType,
      title: item.title,
      authors: item.authors,
      year: item.year ?? null,
      source: item.source || '',
      volume: item.volume || '',
      issue: item.issue || '',
      pages: item.pages || '',
      doi: item.doi || '',
      url: item.url || formatDoiUrl(item.doi),
      abstract: item.abstract || '',
      language: item.language || '',
      authorKeywords: uniqueStrings([...(item.keywords ?? []), ...(item.tags ?? [])]),
      indexKeywords: uniqueStrings(item.keywordsPlus ?? []),
      concepts: item.concepts ?? [],
      subjects: uniqueStrings(item.subjects ?? []),
      topics: uniqueStrings(item.topics ?? []),
      citedByCount: item.citedByCount ?? null,
      references: item.references ?? [],
      referenceCount: item.referenceCount ?? null,
      referencedWorks: item.referencedWorks ?? [],
      pdfReferences: item.pdfReferences ?? [],
      affiliations: item.affiliations ?? [],
      institutions: item.institutions ?? [],
      countries: item.countries ?? [],
      openAccess: item.openAccess ?? null,
      openAlexId: item.openAlexId || '',
      publisher: item.publisher || '',
      issn: item.issn || '',
      tags: item.tags ?? [],
      notes: item.notes || '',
      attachments: item.attachments.map((a) => ({ name: a.name, webViewLink: a.webViewLink, fileId: a.fileId })),
      enrichedAt: item.enrichedAt || null,
      enrichmentSources: item.enrichmentSources ?? [],
    })),
  };
  return JSON.stringify(payload, null, 2);
}

export function serializeExport(items: Item[], format: ExportFormat): string {
  switch (format) {
    case 'scopus-csv':
      return toScopusCsv(items);
    case 'kalim-csv':
      return toKalimCsv(items);
    case 'litspace-json':
      return toLitSpaceJson(items);
    case 'bibtex':
      return exportBibTeX(items);
    case 'ris':
      return exportRIS(items);
    case 'csl-json':
      return exportCslJson(items);
    default:
      return '';
  }
}

export function exportFilename(format: ExportFormat, prefix = 'kalim'): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
  return `${prefix}-${stamp}.${EXPORT_EXTENSIONS[format]}`;
}

export function downloadText(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
