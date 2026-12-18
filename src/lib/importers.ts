import type { Item } from '../types';
import { parseBibTeX } from './bibtex';
import { parseCslJson } from './csl';
import { parseRIS } from './ris';
import { normalizeDoi, normalizeTitle, nowIso, uid } from './util';

export function detectFormat(filename: string, text: string): 'bibtex' | 'ris' | 'csl-json' {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.bib') || lower.endsWith('.bibtex')) return 'bibtex';
  if (lower.endsWith('.ris')) return 'ris';
  if (lower.endsWith('.json')) return 'csl-json';
  const trimmed = text.trimStart();
  if (trimmed.startsWith('@')) return 'bibtex';
  if (/^TY {1,2}-/m.test(text)) return 'ris';
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) return 'csl-json';
  throw new Error('Formato não reconhecido. Use .bib (BibTeX), .ris ou .json (CSL JSON) exportado do Zotero.');
}

export function parseImportText(filename: string, text: string): Item[] {
  const format = detectFormat(filename, text);
  const items =
    format === 'bibtex' ? parseBibTeX(text) : format === 'ris' ? parseRIS(text) : parseCslJson(text);
  const ts = nowIso();
  return items.map((it) => ({ ...it, id: uid(), created: ts, modified: ts }));
}

export function duplicateKeysOf(item: Item): string[] {
  const keys: string[] = [];
  const doi = normalizeDoi(item.doi);
  if (doi) keys.push('doi:' + doi);
  const title = normalizeTitle(item.title);
  if (title.length >= 8) keys.push('title:' + title + ':' + (item.year ?? ''));
  if (item.openAlexId) keys.push('oa:' + item.openAlexId);
  return keys;
}

export function findDuplicate(existing: Item[], candidate: Item): Item | null {
  const cand = duplicateKeysOf(candidate);
  if (!cand.length) return null;
  const candDoi = normalizeDoi(candidate.doi);
  const candTitle = normalizeTitle(candidate.title);
  for (const it of existing) {
    if (candDoi && normalizeDoi(it.doi) === candDoi) return it;
    if (candidate.openAlexId && it.openAlexId && candidate.openAlexId === it.openAlexId) return it;
    if (candTitle && normalizeTitle(it.title) === candTitle && (candidate.year ?? null) === (it.year ?? null) && candTitle.length >= 8) return it;
  }
  return null;
}
