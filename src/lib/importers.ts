import type { Item } from '../types';
import { parseBibTeX } from './bibtex';
import { parseCslJson } from './csl';
import { parseRIS } from './ris';
import { extractDoisFromText, normalizeDoi, normalizeTitle, nowIso, uid } from './util';

export type PasteAnalysis =
  | { kind: 'empty' }
  | { kind: 'bibliography'; format: 'bibtex' | 'ris' | 'csl-json'; filename: string }
  | { kind: 'dois'; dois: string[] }
  | { kind: 'pmids'; pmids: string[] }
  | { kind: 'url'; url: string }
  | { kind: 'unknown' };

/**
 * Detecta o que foi colado: bibliografia (BibTeX/RIS/CSL JSON), DOI(s) ou PMID(s).
 * Serve para o campo único "Colar" do modal de adicionar.
 */
export function analyzePaste(input: string): PasteAnalysis {
  const text = String(input ?? '').trim();
  if (!text) return { kind: 'empty' };
  const head = text.slice(0, 300);
  if (text.startsWith('@')) return { kind: 'bibliography', format: 'bibtex', filename: 'colar.bib' };
  if (/^TY\s{1,2}-/m.test(head)) return { kind: 'bibliography', format: 'ris', filename: 'colar.ris' };
  if (text.startsWith('[') || text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed) || (parsed && Array.isArray(parsed.items))) {
        return { kind: 'bibliography', format: 'csl-json', filename: 'colar.json' };
      }
    } catch {
      // não é JSON: segue para DOI/PMID
    }
  }

  const dois: string[] = [];
  const seenDoi = new Set<string>();
  for (const raw of extractDoisFromText(text)) {
    const norm = normalizeDoi(raw) || raw.toLowerCase();
    if (!norm || seenDoi.has(norm)) continue;
    seenDoi.add(norm);
    dois.push(raw);
  }
  if (dois.length) return { kind: 'dois', dois };

  const pmids: string[] = [];
  const addPmid = (raw: string) => {
    const n = String(raw || '').replace(/^0+/, '');
    if (n && !pmids.includes(n)) pmids.push(n);
  };
  for (const m of text.matchAll(/PMID[:\s#]*(\d{5,9})/gi)) addPmid(m[1]);
  for (const m of text.matchAll(/pubmed\.ncbi\.nlm\.nih\.gov\/(\d{5,9})/gi)) addPmid(m[1]);
  const pieces = text.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
  if (pieces.length && pieces.every((p) => /^\d{6,9}$/.test(p))) {
    for (const p of pieces) addPmid(p);
  }
  if (pmids.length) return { kind: 'pmids', pmids };

  const url = singleUrl(text);
  if (url) return { kind: 'url', url };

  return { kind: 'unknown' };
}

/** Link http(s) colado sozinho (ex.: artigo no editor ou PDF de acesso aberto). */
export function singleUrl(input: string): string {
  const text = String(input ?? '').trim();
  if (!/^https?:\/\/\S+$/i.test(text)) return '';
  return text.replace(/[)\].,;]+$/, '');
}

/** Tenta achar o DOI nos metadados de uma página HTML de artigo. */
export function extractDoiFromHtml(html: string): string {
  const text = String(html ?? '');
  const metaPatterns = [
    /<meta[^>]+name=["']citation_doi["'][^>]*content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]*name=["']citation_doi["']/i,
    /<meta[^>]+name=["']dc\.identifier["'][^>]*content=["']([^"']+)["']/i,
    /<meta[^>]+name=["']DC\.Identifier["'][^>]*content=["']([^"']+)["']/i,
    /<meta[^>]+property=["']citation_doi["'][^>]*content=["']([^"']+)["']/i,
  ];
  for (const re of metaPatterns) {
    const m = text.match(re);
    if (m && m[1]) {
      const doi = normalizeDoi(m[1]);
      if (doi) return doi;
    }
  }
  const loose = text.match(/\b10\.\d{4,9}\/[^\s"'<>]+/i);
  if (loose) return normalizeDoi(loose[0]);
  return '';
}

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
