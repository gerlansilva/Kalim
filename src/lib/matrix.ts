import type { Annotation, AnnotationColor, Item, Library } from '../types';
import { authorFamily } from './util';
import { COLOR_ORDER, categoryNames, type CategoryNames } from './categories';
import { isMarkupAnnotation } from './pdfannot';

export interface MatrixExcerpt {
  annotationId: string;
  itemId: string;
  attachmentId: string;
  page: number;
  text: string;
  note?: string;
  color: Annotation['color'];
}

export interface MatrixColumn {
  /** A coluna é a cor do marca-texto. */
  key: AnnotationColor;
  /** Nome da categoria dessa cor. */
  name: string;
  count: number;
}

export interface MatrixRow {
  item: Item;
  /** Trechos por cor. */
  cells: Partial<Record<AnnotationColor, MatrixExcerpt[]>>;
  total: number;
}

export interface Matrix {
  columns: MatrixColumn[];
  rows: MatrixRow[];
  total: number;
}

/** Citação de autor no texto, em ABNT: (SILVA; SOUZA, 2021) ou (SILVA et al., 2021). */
export function abntInText(item: Pick<Item, 'authors' | 'year'>): string {
  const fam = item.authors.map((a) => (authorFamily(a) || a.name || '').toLocaleUpperCase('pt-BR')).filter(Boolean);
  const who = fam.length === 0 ? '' : fam.length >= 4 ? `${fam[0]} et al.` : fam.join('; ');
  const year = item.year != null ? String(item.year) : 's.d.';
  return `(${who ? `${who}, ` : ''}${year})`;
}

/**
 * Fichamento em matriz: uma linha por artigo, uma coluna por categoria (cor do marca-texto).
 * Só aparecem as colunas que têm pelo menos um trecho.
 */
export function buildMatrix(items: Item[], categories?: Library['categories']): Matrix {
  const names: CategoryNames = categoryNames(categories);
  const counts: Record<string, number> = {};
  const rows: MatrixRow[] = [];
  let total = 0;
  for (const item of items) {
    const anns = [...(item.annotations ?? [])].sort(
      (a, b) => a.page - b.page || String(a.created || '').localeCompare(String(b.created || '')),
    );
    const cells: MatrixRow['cells'] = {};
    let n = 0;
    for (const a of anns) {
      // Formas, textos livres, comentários e rabiscos não viram colunas/células do fichamento.
      if (!isMarkupAnnotation(a)) continue;
      if (!COLOR_ORDER.includes(a.color)) continue;
      (cells[a.color] ??= []).push({
        annotationId: a.id,
        itemId: item.id,
        attachmentId: a.attachmentId,
        page: a.page,
        text: a.text,
        note: a.note?.trim() || undefined,
        color: a.color,
      });
      counts[a.color] = (counts[a.color] ?? 0) + 1;
      n++;
    }
    if (n > 0) {
      total += n;
      rows.push({ item, cells, total: n });
    }
  }
  rows.sort(
    (a, b) =>
      (b.item.year ?? 0) - (a.item.year ?? 0) ||
      (a.item.title || '').localeCompare(b.item.title || '', 'pt-BR', { sensitivity: 'base' }),
  );
  const columns: MatrixColumn[] = COLOR_ORDER.filter((c) => counts[c]).map((c) => ({
    key: c,
    name: names[c],
    count: counts[c],
  }));
  return { columns, rows, total };
}

/** Trecho entre aspas seguido da página: “texto” (p. 3). */
export function excerptLine(ex: Pick<MatrixExcerpt, 'page' | 'text'>): string {
  return `“${ex.text}” (p. ${ex.page})`;
}

function csvCell(value: string): string {
  const v = String(value ?? '');
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** CSV largo: uma linha por artigo, uma coluna por categoria, trechos separados por quebra de linha. */
export function matrixToCsv(matrix: Matrix): string {
  const header = ['Documento', 'Citação', ...matrix.columns.map((c) => c.name)];
  const lines = [header.map(csvCell).join(',')];
  for (const row of matrix.rows) {
    const cells = [
      row.item.title || '',
      abntInText(row.item),
      ...matrix.columns.map((col) => (row.cells[col.key] ?? []).map(excerptLine).join('\n')),
    ];
    lines.push(cells.map(csvCell).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

/** CSV longo: um trecho por linha (para Excel, NVivo, Atlas.ti). */
export function matrixToLongCsv(matrix: Matrix): string {
  const names = new Map(matrix.columns.map((c) => [c.key, c.name]));
  const lines = [['Documento', 'Citação', 'Categoria', 'Trecho', 'Página', 'Nota'].map(csvCell).join(',')];
  for (const row of matrix.rows) {
    for (const col of matrix.columns) {
      for (const ex of row.cells[col.key] ?? []) {
        lines.push(
          [row.item.title || '', abntInText(row.item), names.get(col.key) ?? '', ex.text, String(ex.page), ex.note ?? '']
            .map(csvCell)
            .join(','),
        );
      }
    }
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

/** Tabela Markdown do fichamento (para colar em Obsidian, Word etc.). */
export function matrixToMarkdown(matrix: Matrix): string {
  const clean = (s: string) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
  const header = ['Documento', ...matrix.columns.map((c) => c.name)];
  const lines = [`| ${header.map(clean).join(' | ')} |`, `| ${header.map(() => '---').join(' | ')} |`];
  for (const row of matrix.rows) {
    const doc = `**${clean(row.item.title || 'Sem título')}**<br>${clean(abntInText(row.item))}`;
    const cells = [
      doc,
      ...matrix.columns.map((col) => (row.cells[col.key] ?? []).map((ex) => clean(excerptLine(ex))).join('<br>')),
    ];
    lines.push(`| ${cells.join(' | ')} |`);
  }
  return lines.join('\n') + '\n';
}
