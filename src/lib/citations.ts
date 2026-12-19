import type { Author, Item } from '../types';
import { exportBibTeX } from './bibtex';
import { exportRIS } from './ris';
import {
  authorFamily,
  authorGiven,
  citationKeyBase,
  cleanText,
  formatAuthorFull,
  formatDoiUrl,
  initialsOf,
} from './util';

/** Chave de citação estável do item (ex.: zupic2015bibliometric). */
export function citationKeyFor(item: Item): string {
  return citationKeyBase(item.authors ?? [], item.year, item.title ?? '') || 'item';
}

function abntAuthor(a: Author): string {
  const family = authorFamily(a) || a.name || '';
  const given = authorGiven(a);
  const fam = family ? family.toUpperCase() : '';
  if (fam && given) return `${fam}, ${given}`;
  return fam || a.name || '';
}

/** Autores no padrão ABNT: até 3 separados por ponto e vírgula; 4+ usa o primeiro + et al. */
export function abntAuthors(authors: Author[]): string {
  if (!authors || !authors.length) return '';
  if (authors.length > 3) return `${abntAuthor(authors[0])} et al.`;
  return authors.map(abntAuthor).filter(Boolean).join('; ');
}

function endSentence(text: string): string {
  const s = cleanText(text);
  if (!s) return '';
  return /[.!?]$/.test(s) ? s : `${s}.`;
}

/** Referência no estilo ABNT NBR 6023 (texto puro, sem itálico). */
export function abntCitation(item: Item): string {
  const parts: string[] = [];
  const authors = abntAuthors(item.authors ?? []);
  const title = cleanText(item.title || '');

  parts.push(authors ? endSentence(authors) : '');
  if (title) parts.push(endSentence(title));

  const year = item.year != null ? String(item.year) : '';
  const location = cleanText(item.source || '');
  const details: string[] = [];
  if (item.itemType === 'journalArticle' || item.itemType === 'conferencePaper' || item.itemType === 'bookSection') {
    if (location) details.push(item.itemType === 'conferencePaper' ? `In: ${location}` : location);
    if (item.volume) details.push(`v. ${cleanText(item.volume)}`);
    if (item.issue) details.push(`n. ${cleanText(item.issue)}`);
    if (item.pages) details.push(`p. ${cleanText(item.pages)}`);
    if (year) details.push(year);
    if (details.length) parts.push(endSentence(details.join(', ')));
  } else {
    if (item.publisher) details.push(cleanText(item.publisher));
    if (location && !item.publisher) details.push(location);
    if (year) details.push(year);
    if (details.length) parts.push(endSentence(details.join(', ')));
  }

  const link = item.doi ? formatDoiUrl(item.doi) : cleanText(item.url || (item.openAccess?.url ?? ''));
  if (link) parts.push(`Disponível em: ${link}.`);

  return parts.filter(Boolean).join(' ');
}

export function bibtexForItem(item: Item): string {
  return exportBibTeX([item]).trim();
}

/** Copia texto para a área de transferência (com fallback para navegadores antigos). */
export async function copyText(text: string): Promise<boolean> {
  const value = String(text ?? '');
  if (!value) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // tenta o fallback abaixo
  }
  try {
    if (typeof document === 'undefined') return false;
    const ta = document.createElement('textarea');
    ta.value = value;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/* --------------------- Estilos de citação (cópia rápida) --------------------- */

export type CitationStyle = 'abnt' | 'apa' | 'mla' | 'harvard' | 'vancouver' | 'chicago';

export const CITATION_STYLES: Array<{ id: CitationStyle; label: string }> = [
  { id: 'abnt', label: 'ABNT' },
  { id: 'apa', label: 'APA' },
  { id: 'mla', label: 'MLA' },
  { id: 'harvard', label: 'Harvard' },
  { id: 'vancouver', label: 'Vancouver' },
  { id: 'chicago', label: 'Chicago' },
];

const ARTICLE_TYPES = new Set(['journalArticle', 'conferencePaper', 'bookSection']);

function fam(a: Author): string {
  return authorFamily(a) || a.name || '';
}

function giv(a: Author): string {
  return authorGiven(a);
}

function fullName(a: Author): string {
  const f = fam(a);
  const g = giv(a);
  return g ? `${g} ${f}` : f;
}

function apaAuthor(a: Author): string {
  const f = fam(a);
  const i = initialsOf(giv(a));
  if (f && i) return `${f}, ${i}`;
  return f || a.name || '';
}

function vancouverAuthor(a: Author): string {
  const f = fam(a);
  const i = initialsOf(giv(a)).replace(/[.\s]/g, '');
  if (f && i) return `${f} ${i}`;
  return f || a.name || '';
}

function apaAuthors(authors: Author[]): string {
  const list = authors.map(apaAuthor).filter(Boolean);
  if (!list.length) return '';
  if (list.length === 1) return list[0];
  if (list.length === 2) return `${list[0]}, & ${list[1]}`;
  if (list.length > 20) return `${list.slice(0, 19).join(', ')}, … ${list[list.length - 1]}`;
  return `${list.slice(0, -1).join(', ')}, & ${list[list.length - 1]}`;
}

function mlaAuthors(authors: Author[]): string {
  const list = authors.filter((a) => fam(a));
  if (!list.length) return '';
  const first = formatAuthorFull(list[0]);
  if (list.length === 1) return first;
  if (list.length === 2) return `${first}, and ${fullName(list[1])}`;
  return `${first}, et al.`;
}

function harvardAuthors(authors: Author[]): string {
  const list = authors.map(apaAuthor).filter(Boolean);
  if (!list.length) return '';
  if (list.length === 1) return list[0];
  if (list.length === 2) return `${list[0]} and ${list[1]}`;
  if (list.length === 3) return `${list[0]}, ${list[1]} and ${list[2]}`;
  return `${list[0]} et al.`;
}

function vancouverAuthors(authors: Author[]): string {
  const list = authors.map(vancouverAuthor).filter(Boolean);
  if (!list.length) return '';
  if (list.length > 6) return `${list.slice(0, 6).join(', ')}, et al.`;
  return list.join(', ');
}

function chicagoAuthors(authors: Author[]): string {
  const list = authors.filter((a) => fam(a));
  if (!list.length) return '';
  const first = formatAuthorFull(list[0]);
  const rest = list.slice(1).map(fullName);
  if (list.length === 1) return first;
  if (list.length === 2) return `${first}, and ${rest[0]}`;
  if (list.length <= 3) return `${first}, ${rest.slice(0, -1).join(', ')}, and ${rest[rest.length - 1]}`;
  if (list.length <= 10) return `${first}, ${rest.slice(0, -1).join(', ')}, and ${rest[rest.length - 1]}`;
  return `${first}, ${rest.slice(0, 6).join(', ')}, et al.`;
}

function doiLink(item: Item): string {
  return item.doi ? formatDoiUrl(item.doi) : '';
}

function pagesDash(pages?: string): string {
  return cleanText(pages).replace(/\s*[-–—]\s*/g, '–');
}

function isArticle(item: Item): boolean {
  return ARTICLE_TYPES.has(item.itemType);
}

/** Container/publisher: para artigos é o periódico/anais/livro; para livros/teses, a editora/instituição. */
function container(item: Item): string {
  return cleanText(item.source || (isArticle(item) ? item.publisher || '' : ''));
}

function publisher(item: Item): string {
  return cleanText(item.publisher || item.source || '');
}

/** Referência em APA 7 (texto puro). */
export function apaCitation(item: Item): string {
  const authors = apaAuthors(item.authors ?? []);
  const year = item.year != null ? String(item.year) : 'n.d.';
  const title = endSentence(item.title || '');
  const parts: string[] = [];
  if (authors) parts.push(endSentence(authors));
  parts.push(`(${year}).`);
  parts.push(title);
  if (isArticle(item)) {
    const src = container(item);
    const vol = cleanText(item.volume);
    const issue = cleanText(item.issue);
    const pg = cleanText(item.pages);
    let tail = src ? `${src}, ` : '';
    if (vol) tail += `${vol}${issue ? `(${issue})` : ''}`;
    if (pg) tail += `${tail ? ', ' : ''}${pg}`;
    if (tail.trim()) parts.push(endSentence(tail.trim()));
  } else {
    const pub = publisher(item);
    if (pub) parts.push(endSentence(pub));
  }
  const link = doiLink(item) || cleanText(item.url || '');
  if (link) parts.push(link);
  return parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

/** Referência em MLA 9 (texto puro). */
export function mlaCitation(item: Item): string {
  const authors = mlaAuthors(item.authors ?? []);
  const title = cleanText(item.title || '');
  const parts: string[] = [];
  if (authors) parts.push(endSentence(authors));
  if (title) parts.push(isArticle(item) ? `"${title.replace(/[.]+$/, '')}."` : endSentence(title));
  if (isArticle(item)) {
    const src = container(item);
    const vol = cleanText(item.volume);
    const issue = cleanText(item.issue);
    const year = item.year != null ? String(item.year) : '';
    const pg = pagesDash(item.pages);
    const details: string[] = [];
    if (vol) details.push(`vol. ${vol}`);
    if (issue) details.push(`no. ${issue}`);
    if (year) details.push(year);
    if (pg) details.push(`${pg.includes('–') ? 'pp.' : 'p.'} ${pg}`);
    let tail = src;
    if (details.length) tail += `${tail ? ', ' : ''}${details.join(', ')}`;
    if (tail.trim()) parts.push(endSentence(tail.trim()));
  } else {
    const pub = publisher(item);
    const year = item.year != null ? String(item.year) : '';
    const tail = [pub, year].filter(Boolean).join(', ');
    if (tail) parts.push(endSentence(tail));
  }
  const link = doiLink(item);
  if (link) parts.push(link);
  return parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

/** Referência no estilo Harvard (author-date, texto puro). */
export function harvardCitation(item: Item): string {
  const authors = harvardAuthors(item.authors ?? []);
  const year = item.year != null ? String(item.year) : 'n.d.';
  const title = cleanText(item.title || '');
  const parts: string[] = [];
  if (authors) parts.push(`${authors} (${year})`);
  else parts.push(`(${year})`);
  if (title) parts.push(isArticle(item) ? `'${title.replace(/[.]+$/, '')}',` : endSentence(title));
  if (isArticle(item)) {
    const src = container(item);
    const vol = cleanText(item.volume);
    const issue = cleanText(item.issue);
    const pg = pagesDash(item.pages);
    const details: string[] = [];
    if (vol) details.push(`${vol}${issue ? `(${issue})` : ''}`);
    if (pg) details.push(`pp. ${pg}`);
    let tail = src;
    if (details.length) tail += `${tail ? ', ' : ''}${details.join(', ')}`;
    if (tail.trim()) parts.push(endSentence(tail.trim()));
  } else {
    const pub = publisher(item);
    if (pub) parts.push(endSentence(pub));
  }
  const link = doiLink(item);
  if (link) parts.push(`Available at: ${link}.`);
  return parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

/** Referência no estilo Vancouver (texto puro). */
export function vancouverCitation(item: Item): string {
  const authors = vancouverAuthors(item.authors ?? []);
  const parts: string[] = [];
  if (authors) parts.push(endSentence(authors));
  if (item.title) parts.push(endSentence(item.title));
  if (isArticle(item)) {
    const src = container(item);
    const year = item.year != null ? String(item.year) : '';
    const vol = cleanText(item.volume);
    const issue = cleanText(item.issue);
    const pg = pagesDash(item.pages);
    let loc = src ? endSentence(src) : '';
    if (year || vol || issue || pg) {
      let tail = year;
      if (vol) tail += `;${vol}${issue ? `(${issue})` : ''}`;
      if (pg) tail += `:${pg}`;
      loc += `${loc ? ' ' : ''}${endSentence(tail.replace(/^;/, ''))}`;
    }
    if (loc.trim()) parts.push(loc.trim());
  } else {
    const pub = publisher(item);
    const year = item.year != null ? String(item.year) : '';
    let loc = pub;
    if (year) loc += `${loc ? '; ' : ''}${year}`;
    if (loc.trim()) parts.push(endSentence(loc.trim()));
  }
  if (item.doi) parts.push(`doi:${item.doi}`);
  else if (item.url) parts.push(endSentence(cleanText(item.url)));
  return parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

/** Referência no estilo Chicago (author-date, texto puro). */
export function chicagoCitation(item: Item): string {
  const authors = chicagoAuthors(item.authors ?? []);
  const year = item.year != null ? String(item.year) : 'n.d.';
  const title = cleanText(item.title || '');
  const parts: string[] = [];
  if (authors) parts.push(endSentence(authors));
  parts.push(`${year}.`);
  if (title) parts.push(isArticle(item) ? `"${title.replace(/[.]+$/, '')}."` : endSentence(title));
  if (isArticle(item)) {
    const src = container(item);
    const vol = cleanText(item.volume);
    const issue = cleanText(item.issue);
    const pg = pagesDash(item.pages);
    let tail = src;
    if (vol) tail += `${tail ? ' ' : ''}${vol}`;
    if (issue) tail += ` (${issue})`;
    if (pg) tail += `: ${pg}`;
    if (tail.trim()) parts.push(endSentence(tail.trim()));
  } else {
    const pub = publisher(item);
    if (pub) parts.push(endSentence(pub));
  }
  const link = doiLink(item);
  if (link) parts.push(link);
  return parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

/** Formata a referência no estilo escolhido para cópia rápida. */
export function citationFor(item: Item, style: CitationStyle): string {
  switch (style) {
    case 'apa': return apaCitation(item);
    case 'mla': return mlaCitation(item);
    case 'harvard': return harvardCitation(item);
    case 'vancouver': return vancouverCitation(item);
    case 'chicago': return chicagoCitation(item);
    default: return abntCitation(item);
  }
}

/* --------------------- Citações no texto (autor–data / numérica) --------------------- */

function inTextAuthor(item: Item): string {
  return (item.authors ?? []).map(fam).map((x) => x.trim()).filter(Boolean)[0] || '';
}

function inTextFallback(item: Item): string {
  const words = cleanText(item.title || '').split(/\s+/).filter(Boolean).slice(0, 3).join(' ');
  return words || 'Sem autor';
}

function yearText(item: Item, missing: string): string {
  return item.year != null ? String(item.year) : missing;
}

/**
 * Citação no texto no estilo escolhido. `number` só é usado em estilos numéricos (Vancouver),
 * onde a numeração segue a ordem de primeira aparição no texto.
 */
export function inTextCitation(item: Item, style: CitationStyle, number = 1): string {
  if (style === 'vancouver') return `[${number}]`;
  const fams = (item.authors ?? []).map(fam).map((x) => x.trim()).filter(Boolean);
  const year = yearText(item, style === 'abnt' ? 's. d.' : 'n.d.');
  if (style === 'abnt') {
    const up = (x: string) => x.toLocaleUpperCase('pt-BR');
    const who = fams.length >= 4
      ? `${up(fams[0])} et al.`
      : fams.length
        ? fams.map(up).join('; ')
        : up(inTextFallback(item));
    return `(${who}, ${year})`;
  }
  if (style === 'apa') {
    const who = fams.length >= 3 ? `${fams[0]} et al.` : fams.length === 2 ? `${fams[0]} & ${fams[1]}` : fams[0] || inTextFallback(item);
    return `(${who}, ${year})`;
  }
  if (style === 'mla') {
    const who = fams.length >= 3 ? `${fams[0]} et al.` : fams.length === 2 ? `${fams[0]} and ${fams[1]}` : fams[0] || inTextFallback(item);
    return `(${who} ${year})`;
  }
  if (style === 'harvard') {
    if (fams.length >= 4) return `(${fams[0]} et al., ${year})`;
    if (fams.length === 3) return `(${fams[0]}, ${fams[1]} and ${fams[2]}, ${year})`;
    if (fams.length === 2) return `(${fams[0]} and ${fams[1]}, ${year})`;
    return `(${fams[0] || inTextFallback(item)}, ${year})`;
  }
  // chicago (autor–data)
  let who: string;
  if (fams.length >= 4) who = `${fams[0]} et al.`;
  else if (fams.length === 3) who = `${fams[0]}, ${fams[1]}, and ${fams[2]}`;
  else if (fams.length === 2) who = `${fams[0]} and ${fams[1]}`;
  else who = fams[0] || inTextFallback(item);
  return `(${who} ${year})`;
}

/** Bibliografia ordenada: Vancouver segue a ordem de citação; os demais estilos ordenam por autor/título. */
export function bibliographyFor(
  items: Item[],
  style: CitationStyle,
  citedIds?: string[],
): Array<{ id: string; text: string }> {
  if (style === 'vancouver') {
    const order = citedIds ?? items.map((i) => i.id);
    const byId = new Map(items.map((i) => [i.id, i]));
    return order
      .map((id, index) => {
        const it = byId.get(id);
        return it ? { id, text: `${index + 1}. ${citationFor(it, style)}` } : null;
      })
      .filter((x): x is { id: string; text: string } => Boolean(x));
  }
  return items
    .map((it) => ({ id: it.id, text: citationFor(it, style) }))
    .sort((a, b) => a.text.localeCompare(b.text, 'pt-BR', { sensitivity: 'base' }));
}

export function citationStyleLabel(style: CitationStyle): string {
  return CITATION_STYLES.find((s) => s.id === style)?.label ?? 'ABNT';
}

export function risForItem(item: Item): string {
  return exportRIS([item]).trim();
}
