/* Ficha de referência de um artigo: campos bibliográficos, citação ABNT e texto para cópia. */

import type { Item } from '../types';
import { abntCitation, citationKeyFor } from './citations';
import { formatAuthorFull, formatDoiUrl, itemTypeLabel } from './util';

export interface RefCardField {
  label: string;
  value: string;
  /** Quando presente, o valor é exibido como link (DOI/URL). */
  href?: string;
}

function venueLabel(item: Item): string {
  switch (item.itemType) {
    case 'journalArticle':
      return 'Periódico';
    case 'conferencePaper':
      return 'Evento';
    case 'bookSection':
      return 'Livro';
    case 'book':
      return 'Série';
    case 'thesis':
    case 'report':
      return 'Instituição';
    case 'preprint':
      return 'Repositório';
    case 'webpage':
      return 'Site';
    default:
      return 'Fonte';
  }
}

/** Todos os autores por extenso: "Silva, Gerlan; Souza, Maria". */
export function referenceCardAuthors(item: Item): string {
  const authors = item.authors ?? [];
  if (!authors.length) return '';
  return authors
    .map((a) => formatAuthorFull(a))
    .filter(Boolean)
    .join('; ');
}

/** Campos bibliográficos preenchidos, na ordem de uma ficha catalográfica. */
export function referenceCardFields(item: Item): RefCardField[] {
  const out: RefCardField[] = [];
  const push = (label: string, value: string | number | null | undefined, href?: string) => {
    const text = String(value ?? '').trim();
    if (!text) return;
    out.push(href ? { label, value: text, href } : { label, value: text });
  };

  push('Tipo', itemTypeLabel(item.itemType));
  push(venueLabel(item), item.source);
  if (item.year != null && Number.isFinite(Number(item.year))) push('Ano', String(item.year));
  push('Volume', item.volume);
  push('Número', item.issue);
  push('Páginas', item.pages);
  push('Editora', item.publisher);
  push('ISSN', item.issn);
  push('ISBN', item.isbn);

  const doiUrl = item.doi ? formatDoiUrl(item.doi) : '';
  if (item.doi) push('DOI', item.doi, doiUrl);

  const url = String(item.url ?? '').trim();
  const oaUrl = String(item.openAccess?.url ?? '').trim();
  const link = url || oaUrl;
  if (link && link !== doiUrl) push('URL', link, /^https?:\/\//i.test(link) ? link : undefined);

  push('Chave de citação', citationKeyFor(item));
  return out;
}

/** Texto de busca da ficha (sem as referências extraídas do PDF). */
export function referenceCardSearchText(item: Item): string {
  return [
    item.title ?? '',
    ...(item.authors ?? []).map((a) => a.name ?? ''),
    referenceCardAuthors(item),
    item.source ?? '',
    item.year != null ? String(item.year) : '',
    item.doi ?? '',
    item.url ?? '',
    item.openAccess?.url ?? '',
    ...referenceCardFields(item).flatMap((f) => [f.label, f.value]),
    abntCitation(item),
  ].join('\n');
}

/** Texto completo da ficha para copiar: metadados, citação ABNT e referências do PDF. */
export function referenceCardText(item: Item, refs?: string[]): string {
  const list = (refs ?? item.pdfReferences ?? []).map((r) => String(r ?? '').trim()).filter(Boolean);
  const lines: string[] = ['FICHA DE REFERÊNCIA', ''];
  const authors = referenceCardAuthors(item);
  lines.push(`Autores: ${authors || 'não informados'}`);
  lines.push(`Título: ${String(item.title ?? '').trim() || 'Sem título'}`);
  for (const f of referenceCardFields(item)) {
    if (f.label === 'Chave de citação') continue;
    lines.push(`${f.label}: ${f.value}`);
  }
  lines.push(`Chave de citação: ${citationKeyFor(item)}`);

  const cite = abntCitation(item).trim();
  if (cite) lines.push('', 'Citação ABNT:', cite);

  lines.push('');
  if (list.length) {
    lines.push(`Referências extraídas do PDF (${list.length}):`);
    list.forEach((r, i) => lines.push(`${i + 1}. ${r}`));
  } else {
    lines.push('Referências extraídas do PDF: nenhuma.');
  }
  return lines.join('\n');
}
