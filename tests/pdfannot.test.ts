import { describe, expect, it } from 'vitest';
import {
  annotationKind,
  annotationsToMarkdown,
  arrowHead,
  filterAnnotations,
  isMarkupAnnotation,
  markdownFileName,
  pointsBounds,
  rectFromPoints,
  svgPoints,
} from '../src/lib/pdfannot';
import { buildMatrix } from '../src/lib/matrix';
import { DEFAULT_CATEGORY_NAMES } from '../src/lib/categories';
import type { Annotation, Item } from '../src/types';

function ann(id: string, extra: Partial<Annotation> = {}): Annotation {
  return {
    id,
    attachmentId: 'a1',
    page: 1,
    text: 'trecho',
    color: 'yellow',
    rects: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.04 }],
    created: '2026-12-18T12:00:00.000Z',
    ...extra,
  };
}

function itemWith(annotations: Annotation[]): Item {
  return {
    id: 'i1',
    itemType: 'article',
    title: 'Artigo de teste',
    authors: [{ name: 'Ana Souza', family: 'Souza', given: 'Ana' }],
    year: 2026,
    annotations,
    attachments: [],
    tags: [],
    keywords: [],
    keywordsPlus: [],
    concepts: [],
    subjects: [],
    topics: [],
    references: [],
    referencedWorks: [],
    pdfReferences: [],
    affiliations: [],
    institutions: [],
    countries: [],
    created: '2026-01-01T00:00:00.000Z',
    modified: '2026-01-01T00:00:00.000Z',
  } as unknown as Item;
}

describe('anotações do leitor de PDF', () => {
  it('trata anotações antigas sem kind como marca-texto e ignora formas/textos na matriz', () => {
    const antiga = ann('antiga');
    expect(annotationKind(antiga)).toBe('markup');
    expect(isMarkupAnnotation(antiga)).toBe(true);
    expect(annotationKind(ann('shape', { kind: 'shape', shape: 'rect' }))).toBe('shape');
    expect(isMarkupAnnotation(ann('texto', { kind: 'text' }))).toBe(false);

    const matriz = buildMatrix([
      itemWith([
        antiga,
        ann('forma', { kind: 'shape', shape: 'rect', text: '' }),
        ann('texto', { kind: 'text', text: 'caixa livre' }),
        ann('comentario', { kind: 'note', text: '', note: 'comentário' }),
        ann('rabisco', { kind: 'draw', text: '' }),
        ann('nota-em-destaque', { text: 'trecho com nota', note: 'minha nota' }),
      ]),
    ]);
    expect(matriz.total).toBe(2);
    expect(matriz.rows[0].cells.yellow?.map((c) => c.annotationId)).toEqual(['antiga', 'nota-em-destaque']);
  });

  it('filtra marcações por texto, nota, página e categoria sem diferenciar acentos', () => {
    const lista = [
      ann('a', { page: 1, text: 'Avaliação dos métodos', note: 'comparar com o artigo X' }),
      ann('b', { page: 12, text: 'Resultados principais', color: 'green' }),
      ann('c', { page: 3, kind: 'note', text: '', note: 'Lacuna metodológica', color: 'pink' }),
    ];
    expect(filterAnnotations(lista, '')).toHaveLength(3);
    expect(filterAnnotations(lista, 'avaliacao').map((a) => a.id)).toEqual(['a']);
    expect(filterAnnotations(lista, 'artigo x').map((a) => a.id)).toEqual(['a']);
    expect(filterAnnotations(lista, 'lacuna').map((a) => a.id)).toEqual(['c']);
    expect(filterAnnotations(lista, 'página 12').map((a) => a.id)).toEqual(['b']);
    expect(filterAnnotations(lista, 'p. 3').map((a) => a.id)).toEqual(['c']);
    expect(filterAnnotations(lista, '12').map((a) => a.id)).toEqual(['b']);
    expect(filterAnnotations(lista, 'resultados', DEFAULT_CATEGORY_NAMES).map((a) => a.id)).toEqual(['b']);
    expect(filterAnnotations(lista, 'nao existe').length).toBe(0);
  });

  it('calcula retângulos, caixa dos pontos, pontos SVG e ponta de seta', () => {
    const ida = rectFromPoints({ x: 0.8, y: 0.2 }, { x: 0.2, y: 0.6 });
    expect(ida.x).toBeCloseTo(0.2);
    expect(ida.y).toBeCloseTo(0.2);
    expect(ida.w).toBeCloseTo(0.6);
    expect(ida.h).toBeCloseTo(0.4);

    const volta = rectFromPoints({ x: 0.7, y: 0.9 }, { x: 1.4, y: -0.2 });
    expect(volta.x).toBeCloseTo(0.7);
    expect(volta.y).toBeCloseTo(0);
    expect(volta.w).toBeCloseTo(0.3);
    expect(volta.h).toBeCloseTo(0.9);

    const bounds = pointsBounds([
      { x: 0.5, y: 0.1 },
      { x: 0.2, y: 0.4 },
      { x: 0.7, y: 0.3 },
    ]);
    expect(bounds.x).toBeCloseTo(0.2);
    expect(bounds.y).toBeCloseTo(0.1);
    expect(bounds.w).toBeCloseTo(0.5);
    expect(bounds.h).toBeCloseTo(0.3);
    expect(pointsBounds([])).toEqual({ x: 0, y: 0, w: 0, h: 0 });

    expect(svgPoints([{ x: 0, y: 0 }, { x: 0.5, y: 1 }], 200, 100)).toBe('0.0,0.0 100.0,100.0');

    const head = arrowHead({ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 }, 200, 100, 10);
    expect(head[0][0]).toBeCloseTo(180);
    expect(head[0][1]).toBeCloseTo(50);
    expect(head[1][0]).toBeLessThan(180);
    expect(head[2][0]).toBeLessThan(180);
    expect(head[1][1]).not.toBeCloseTo(head[2][1]);
  });

  it('exporta marcações em Markdown agrupadas por página', () => {
    const lista = [
      ann('b', { page: 3, text: 'Trecho da página três', note: 'Primeira nota\nSegunda linha', color: 'green' }),
      ann('a', { page: 1, text: 'Trecho  inicial', style: 'underline', color: 'yellow' }),
      ann('c', { page: 1, kind: 'note', text: '', note: 'Comentário solto', color: 'pink' }),
      ann('d', { page: 4, kind: 'text', text: 'Caixa de texto', color: 'blue' }),
      ann('e', { page: 5, kind: 'shape', shape: 'arrow', color: 'yellow' }),
      ann('f', { page: 6, kind: 'draw', color: 'purple' }),
    ];
    const md = annotationsToMarkdown('Meu artigo', 'artigo.pdf', lista, {
      yellow: 'Objetivo',
      green: 'Método',
      blue: 'Resultados',
      pink: 'Limitações',
      purple: 'Definições',
    });
    expect(md).toContain('# Marcações — Meu artigo');
    expect(md).toContain('_PDF: artigo.pdf_');
    expect(md.indexOf('## Página 1')).toBeLessThan(md.indexOf('## Página 3'));
    expect(md.indexOf('Trecho inicial')).toBeLessThan(md.indexOf('Comentário solto'));
    expect(md).toContain('- **Objetivo (sublinhado):** “Trecho inicial”');
    expect(md).toContain('- **Método (destaque):** “Trecho da página três”');
    expect(md).toContain('  - Nota: Primeira nota\n    Segunda linha');
    expect(md).toContain('- **Comentário — Limitações:** Comentário solto');
    expect(md).toContain('- **Texto — Resultados:** Caixa de texto');
    expect(md).toContain('- **Forma — Objetivo:** Seta');
    expect(md).toContain('- **Rabisco — Definições:** traço livre');
    expect(annotationsToMarkdown('Vazio', 'vazio.pdf', [])).toContain('_Nenhuma marcação._');
  });

  it('gera nome de arquivo seguro para o Markdown das marcações', () => {
    expect(markdownFileName('Silva et al. - 2026 - Título: estudo?.pdf')).toBe('Silva et al. - 2026 - Título estudo-anotacoes.md');
    expect(markdownFileName('')).toBe('documento-anotacoes.md');
    expect(markdownFileName('a/b\\c.pdf')).toBe('a b c-anotacoes.md');
  });
});
