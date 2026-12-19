import type { Annotation, AnnotationPoint, AnnotationRect, AnnotationStyle, ShapeKind } from '../types';
import type { CategoryNames } from './categories';

/** Tipo efetivo da anotação: ausente em bibliotecas antigas = 'markup'. */
export function annotationKind(ann: Annotation): 'markup' | 'note' | 'text' | 'shape' | 'draw' {
  const k = ann.kind;
  if (k === 'note' || k === 'text' || k === 'shape' || k === 'draw') return k;
  return 'markup';
}

/** Marca-texto, sublinhado ou tachado em um trecho de texto (entra na matriz de síntese). */
export function isMarkupAnnotation(ann: Annotation): boolean {
  return annotationKind(ann) === 'markup';
}

export const MARKUP_LABELS: Record<AnnotationStyle, string> = {
  highlight: 'Destaque',
  underline: 'Sublinhado',
  strikethrough: 'Tachado',
};

export const SHAPE_LABELS: Record<ShapeKind, string> = {
  rect: 'Retângulo',
  oval: 'Elipse',
  arrow: 'Seta',
};

/** Rótulo curto para exibição (lista, menu de exportação). */
export function annotationStyleLabel(ann: Annotation, names?: CategoryNames): string {
  const kind = annotationKind(ann);
  const cat = names?.[ann.color];
  let base: string;
  if (kind === 'markup') base = MARKUP_LABELS[ann.style ?? 'highlight'];
  else if (kind === 'shape') base = SHAPE_LABELS[ann.shape ?? 'rect'];
  else if (kind === 'note') base = 'Comentário';
  else if (kind === 'text') base = 'Caixa de texto';
  else base = 'Rabisco livre';
  return cat ? `${cat} · ${base}` : base;
}

function fold(value: string): string {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Filtra marcações pelo texto, nota, página ou categoria (busca "Buscar anotações" do painel). */
export function filterAnnotations(annotations: Annotation[], query: string, names?: CategoryNames): Annotation[] {
  const q = fold(query);
  if (!q) return annotations;
  const pageQuery = q.replace(/^(p|pg|pag|pagina)\.?\s*/, '');
  return annotations.filter((a) => {
    const hay = fold(
      [
        a.text,
        a.note,
        names?.[a.color] ?? '',
        annotationStyleLabel(a),
        `pagina ${a.page}`,
        `p. ${a.page}`,
      ].join(' '),
    );
    if (hay.includes(q)) return true;
    return pageQuery !== '' && /^\d+$/.test(pageQuery) && String(a.page) === pageQuery;
  });
}

export function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

/** Retângulo normalizado a partir de dois pontos (arrastar em qualquer direção). */
export function rectFromPoints(a: AnnotationPoint, b: AnnotationPoint): AnnotationRect {
  const x1 = clamp01(Math.min(a.x, b.x));
  const y1 = clamp01(Math.min(a.y, b.y));
  const x2 = clamp01(Math.max(a.x, b.x));
  const y2 = clamp01(Math.max(a.y, b.y));
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/** Caixa delimitadora de uma sequência de pontos normalizados. */
export function pointsBounds(points: AnnotationPoint[]): AnnotationRect {
  if (!points.length) return { x: 0, y: 0, w: 0, h: 0 };
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  for (const p of points) {
    const x = clamp01(p.x);
    const y = clamp01(p.y);
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/** Converte pontos normalizados em `points` de um SVG em pixels (largura/altura da página). */
export function svgPoints(points: AnnotationPoint[], width: number, height: number): string {
  return points.map((p) => `${(p.x * width).toFixed(1)},${(p.y * height).toFixed(1)}`).join(' ');
}

/** Ponta da seta (pontas em pixels: bico + duas asas) para desenhar no SVG da página. */
export function arrowHead(
  from: AnnotationPoint,
  to: AnnotationPoint,
  pageWidth: number,
  pageHeight: number,
  size = 10,
): Array<[number, number]> {
  const x2 = to.x * pageWidth;
  const y2 = to.y * pageHeight;
  const x1 = from.x * pageWidth;
  const y1 = from.y * pageHeight;
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const spread = 0.42;
  const a1 = angle + Math.PI - spread;
  const a2 = angle + Math.PI + spread;
  return [
    [x2, y2],
    [x2 + Math.cos(a1) * size, y2 + Math.sin(a1) * size],
    [x2 + Math.cos(a2) * size, y2 + Math.sin(a2) * size],
  ];
}

function noteBlock(label: string, value: string): string[] {
  const lines = String(value ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return [];
  const [first, ...rest] = lines;
  const out = [`  - ${label}: ${first}`];
  for (const l of rest) out.push(`    ${l}`);
  return out;
}

function oneLine(value: string): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

/** Exporta as marcações do PDF em Markdown legível, agrupadas por página. */
export function annotationsToMarkdown(
  title: string,
  attachmentName: string,
  annotations: Annotation[],
  names?: CategoryNames,
): string {
  const list = [...annotations].sort(
    (a, b) => a.page - b.page || String(a.created || '').localeCompare(String(b.created || '')),
  );
  const lines: string[] = [`# Marcações — ${oneLine(title) || attachmentName || 'PDF'}`, ''];
  if (attachmentName) lines.push(`_PDF: ${attachmentName}_`, '');
  if (!list.length) {
    lines.push('_Nenhuma marcação._', '');
    return lines.join('\n');
  }
  let currentPage = 0;
  for (const ann of list) {
    if (ann.page !== currentPage) {
      currentPage = ann.page;
      lines.push(`## Página ${currentPage}`, '');
    }
    const kind = annotationKind(ann);
    const cat = names?.[ann.color];
    if (kind === 'markup') {
      const style = MARKUP_LABELS[ann.style ?? 'highlight'];
      const head = cat ? `${cat} (${style.toLowerCase()})` : style;
      lines.push(`- **${head}:** “${oneLine(ann.text)}”`);
      lines.push(...noteBlock('Nota', ann.note ?? ''));
    } else if (kind === 'note') {
      const value = String(ann.note || ann.text || '').trim();
      const head = cat ? `Comentário — ${cat}` : 'Comentário';
      lines.push(`- **${head}:** ${oneLine(value)}`);
    } else if (kind === 'text') {
      const head = cat ? `Texto — ${cat}` : 'Texto';
      lines.push(`- **${head}:** ${oneLine(ann.text)}`);
      lines.push(...noteBlock('Nota', ann.note ?? ''));
    } else if (kind === 'shape') {
      const head = cat ? `Forma — ${cat}` : 'Forma';
      lines.push(`- **${head}:** ${SHAPE_LABELS[ann.shape ?? 'rect']}`);
      lines.push(...noteBlock('Nota', ann.note ?? ''));
    } else {
      const head = cat ? `Rabisco — ${cat}` : 'Rabisco';
      lines.push(`- **${head}:** traço livre`);
      lines.push(...noteBlock('Nota', ann.note ?? ''));
    }
    lines.push('');
  }
  return lines.join('\n');
}

/** Nome de arquivo seguro para exportar as marcações: "Artigo-anotacoes.md". */
export function markdownFileName(attachmentName: string): string {
  const base = String(attachmentName || '')
    .replace(/\.pdf$/i, '')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'documento';
  return `${base}-anotacoes.md`;
}

/** Categoria (nome) de uma cor, com fallback para o mapa padrão. */
export function colorCategory(names: CategoryNames | undefined, color: Annotation['color']): string {
  return names?.[color] ?? color;
}
