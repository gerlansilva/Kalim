import type { Item } from '../types';
import { exportBibTeX } from './bibtex';
import { exportCslJson } from './csl';
import { exportRIS } from './ris';
import {
  cleanText,
  documentTypeLabel,
  formatAuthorFull,
  formatAuthorScopus,
  formatDoiUrl,
  uniqueStrings,
} from './util';

export type ExportFormat = 'scopus-csv' | 'litspace-json' | 'bibtex' | 'ris' | 'csl-json';

export const EXPORT_LABELS: Record<ExportFormat, string> = {
  'scopus-csv': 'CSV (LitSpace / SpaceCite)',
  'litspace-json': 'JSON (LitSpace)',
  bibtex: 'BibTeX (Zotero)',
  ris: 'RIS (Zotero / LitSpace)',
  'csl-json': 'CSL JSON (Zotero)',
};

export const EXPORT_EXTENSIONS: Record<ExportFormat, string> = {
  'scopus-csv': 'csv',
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

const SCOPUS_HEADERS = [
  'Authors',
  'Author Full Names',
  'Title',
  'Year',
  'Source title',
  'Volume',
  'Issue',
  'Page start',
  'Page end',
  'DOI',
  'Link',
  'EID',
  'Cited by',
  'Abstract',
  'Author Keywords',
  'Index Keywords',
  'Subject area',
  'Affiliations',
  'Document Type',
  'Language of Original Document',
  'References',
  'Open Access',
  'OA Status',
  'OA URL',
  'OA PDF URL',
  'OpenAlex ID',
  'Concepts',
  'Topics',
  'Countries',
  'Institutions',
  'ISSN',
  'Publisher',
  'Tags',
  'Notes',
  'Item Type',
  'Enriched At',
];

export function toScopusCsv(items: Item[]): string {
  const lines: string[] = [SCOPUS_HEADERS.map(csvCell).join(',')];
  for (const item of items) {
    const { start, end } = splitPages(item.pages);
    const authorKeywords = uniqueStrings([...(item.keywords ?? []), ...(item.tags ?? [])]);
    const indexKeywords = uniqueStrings(item.keywordsPlus ?? []);
    const concepts = (item.concepts ?? []).map((c) => c.name).filter(Boolean);
    const row: unknown[] = [
      item.authors.map(formatAuthorScopus).join('; '),
      item.authors.map(formatAuthorFull).join('; '),
      cleanText(item.title || ''),
      item.year ?? '',
      cleanText(item.source || ''),
      cleanText(item.volume || ''),
      cleanText(item.issue || ''),
      start,
      end,
      cleanText(item.doi || ''),
      cleanText(item.url || formatDoiUrl(item.doi)),
      item.openAlexId ? `openalex:${item.openAlexId}` : item.doi ? `doi:${item.doi}` : item.id,
      item.citedByCount ?? '',
      cleanText(item.abstract || ''),
      authorKeywords.join('; '),
      indexKeywords.join('; '),
      uniqueStrings(item.subjects ?? []).join('; '),
      uniqueStrings(item.affiliations ?? []).join('; '),
      documentTypeLabel(item.itemType),
      item.language || '',
      uniqueStrings(item.references ?? []).join('; '),
      item.openAccess ? (item.openAccess.isOa ? 'true' : 'false') : '',
      item.openAccess?.status || '',
      item.openAccess?.url || '',
      item.openAccess?.pdfUrl || '',
      item.openAlexId || '',
      concepts.join('; '),
      uniqueStrings(item.topics ?? []).join('; '),
      uniqueStrings(item.countries ?? []).join('; '),
      uniqueStrings(item.institutions ?? []).join('; '),
      item.issn || '',
      item.publisher || '',
      (item.tags ?? []).join('; '),
      cleanText(item.notes || ''),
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
