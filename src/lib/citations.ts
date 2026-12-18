import type { Author, Item } from '../types';
import { exportBibTeX } from './bibtex';
import { authorFamily, authorGiven, citationKeyBase, cleanText, formatDoiUrl } from './util';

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
