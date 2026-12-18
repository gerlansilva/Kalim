import type { Annotation, Item } from '../types';
import { authorFamily } from './util';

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
  /** Chave normalizada da tag (minúsculas). */
  key: string;
  /** Rótulo canônico exibido no cabeçalho. */
  tag: string;
  count: number;
}

export interface MatrixRow {
  item: Item;
  /** Trechos por chave de tag. */
  cells: Record<string, MatrixExcerpt[]>;
  total: number;
}

export interface Matrix {
  columns: MatrixColumn[];
  rows: MatrixRow[];
  totalTagged: number;
}

export function tagKey(tag: string): string {
  return String(tag || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase('pt-BR');
}

/** Reaproveita a grafia de uma tag existente (sem diferenciar maiúsculas) ou limpa a nova. */
export function canonicalTag(raw: string, known: string[] = []): string | undefined {
  const clean = String(raw || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
  if (!clean) return undefined;
  const key = tagKey(clean);
  return known.find((k) => tagKey(k) === key) ?? clean;
}

/** Todas as tags de marcações da biblioteca, em ordem alfabética pt-BR. */
export function collectAnnotationTags(items: Item[]): string[] {
  const map = new Map<string, string>();
  for (const it of items) {
    for (const a of it.annotations ?? []) {
      const label = String(a.tag || '').replace(/\s+/g, ' ').trim();
      if (!label) continue;
      const key = tagKey(label);
      if (!map.has(key)) map.set(key, label);
    }
  }
  return [...map.values()].sort((a, b) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' }));
}

/**
 * Matriz de síntese: linhas = artigos com trechos marcados; colunas = tags das marcações.
 * A mesma tag alimenta a mesma coluna em todos os PDFs lidos.
 */
export function buildMatrix(items: Item[]): Matrix {
  const columns: MatrixColumn[] = collectAnnotationTags(items).map((tag) => ({ key: tagKey(tag), tag, count: 0 }));
  const byKey = new Map(columns.map((c) => [c.key, c]));

  const rows: MatrixRow[] = [];
  let totalTagged = 0;
  for (const item of items) {
    const anns = [...(item.annotations ?? [])].sort(
      (a, b) => a.page - b.page || String(a.created || '').localeCompare(String(b.created || '')),
    );
    const cells: Record<string, MatrixExcerpt[]> = {};
    let total = 0;
    for (const a of anns) {
      const key = tagKey(a.tag || '');
      if (!key) continue;
      const col = byKey.get(key);
      if (!col) continue;
      const excerpt: MatrixExcerpt = {
        annotationId: a.id,
        itemId: item.id,
        attachmentId: a.attachmentId,
        page: a.page,
        text: a.text,
        note: a.note?.trim() || undefined,
        color: a.color,
      };
      (cells[key] ??= []).push(excerpt);
      col.count++;
      total++;
    }
    if (total > 0) {
      totalTagged += total;
      rows.push({ item, cells, total });
    }
  }
  rows.sort(
    (a, b) =>
      (b.item.year ?? 0) - (a.item.year ?? 0) ||
      (a.item.title || '').localeCompare(b.item.title || '', 'pt-BR', { sensitivity: 'base' }),
  );
  return { columns, rows, totalTagged };
}

/** Linha de um trecho na matriz: página, texto entre aspas e nota, se houver. */
export function matrixExcerptLine(ex: Pick<MatrixExcerpt, 'page' | 'text' | 'note'>): string {
  const note = ex.note ? ` — ${ex.note}` : '';
  return `p. ${ex.page}: "${ex.text}"${note}`;
}

function csvCell(value: string): string {
  const v = String(value ?? '');
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** CSV da matriz: uma linha por artigo, uma coluna por tag, trechos separados por " | ". */
export function matrixToCsv(matrix: Matrix): string {
  const header = ['Artigo', 'Ano', 'Autores', 'DOI', ...matrix.columns.map((c) => c.tag)];
  const lines = [header.map(csvCell).join(',')];
  for (const row of matrix.rows) {
    const authors = row.item.authors
      .map((a) => authorFamily(a) || a.name)
      .filter(Boolean)
      .join('; ');
    const cells = [
      row.item.title || '',
      row.item.year != null ? String(row.item.year) : '',
      authors,
      row.item.doi || '',
      ...matrix.columns.map((col) => (row.cells[col.key] ?? []).map(matrixExcerptLine).join(' | ')),
    ];
    lines.push(cells.map(csvCell).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

/** Tabela Markdown da matriz (para colar em fichamentos, Obsidian, Word etc.). */
export function matrixToMarkdown(matrix: Matrix): string {
  const clean = (s: string) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
  const header = ['Artigo', 'Ano', ...matrix.columns.map((c) => c.tag)];
  const lines = [
    `| ${header.map(clean).join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
  ];
  for (const row of matrix.rows) {
    const title = `**${clean(row.item.title || 'Sem título')}**${row.item.source ? ` · *${clean(row.item.source)}*` : ''}`;
    const cells = [
      title,
      row.item.year != null ? String(row.item.year) : '',
      ...matrix.columns.map((col) =>
        (row.cells[col.key] ?? [])
          .map((ex) => clean(matrixExcerptLine(ex)))
          .join('<br>'),
      ),
    ];
    lines.push(`| ${cells.join(' | ')} |`);
  }
  return lines.join('\n') + '\n';
}
