import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FICHA_EIXOS,
  cleanDocFicha,
  extractedReferences,
  fichaDoDoc,
  fichaEixos,
  fichamentoToMarkdown,
  filterReferences,
  setDocFicha,
  setFolderEixos,
  setFolderSintese,
  updateFolderFichamento,
} from '../src/lib/fichamento';
import { buildMatrix } from '../src/lib/matrix';
import type { Annotation, Item, Library } from '../src/types';

function item(id: string, title: string, extra: Partial<Item> = {}): Item {
  return {
    id,
    itemType: 'journalArticle',
    title,
    authors: [{ name: 'Ana Souza', family: 'Souza', given: 'Ana' }],
    year: 2024,
    keywords: [],
    keywordsPlus: [],
    concepts: [],
    subjects: [],
    topics: [],
    references: [],
    referencedWorks: [],
    affiliations: [],
    institutions: [],
    countries: [],
    tags: [],
    attachments: [],
    created: '2026-01-01T00:00:00.000Z',
    modified: '2026-01-01T00:00:00.000Z',
    ...extra,
  };
}

function library(extra: Partial<Library> = {}): Library {
  return {
    version: 1,
    revision: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
    items: [item('a', 'Artigo A'), item('b', 'Artigo B')],
    folders: ['Revisão'],
    ...extra,
  };
}

describe('fichamento vinculado à pasta', () => {
  it('limpa a ficha do documento sem guardar campos vazios nem decisão pendente', () => {
    expect(
      cleanDocFicha({
        decisao: 'pendente',
        justificativa: '  ',
        campos: { Pergunta: '  ', Método: '  entrevista ' },
        memorandos: [{ funcao: 'Apoio teórico', texto: '' }, { funcao: 'Crítica', texto: ' critica X ', paginas: ' p. 4 ' }],
      }),
    ).toEqual({
      campos: { Método: 'entrevista' },
      memorandos: [{ funcao: 'Crítica', texto: 'critica X', paginas: 'p. 4' }],
    });
    expect(cleanDocFicha({ decisao: 'incluir', justificativa: 'Aderente' })).toEqual({
      decisao: 'incluir',
      justificativa: 'Aderente',
    });
  });

  it('salva síntese, eixos e fichas por documento na pasta certa, sem mutar a biblioteca original', () => {
    const base = library();
    const stamp = '2026-05-05T12:00:00.000Z';
    let next = updateFolderFichamento(base, 'Revisão', (cur) => setFolderSintese(cur, 'Síntese do corpus'), stamp);
    next = updateFolderFichamento(next, 'Revisão', (cur) => setDocFicha(cur, 'a', { decisao: 'incluir', justificativa: 'Aderente' }), stamp);
    next = updateFolderFichamento(next, 'Revisão', (cur) => setFolderEixos(cur, [...DEFAULT_FICHA_EIXOS, 'Lacuna']), stamp);

    expect(base.fichamentos).toBeUndefined();
    expect(next.fichamentos?.Revisão.sintese).toBe('Síntese do corpus');
    expect(next.fichamentos?.Revisão.atualizadoEm).toBe(stamp);
    expect(next.fichamentos?.Revisão.eixos).toContain('Lacuna');
    expect(fichaDoDoc(next.fichamentos?.Revisão, 'a')).toEqual({ decisao: 'incluir', justificativa: 'Aderente' });
    expect(fichaEixos(next.fichamentos?.Revisão)).toEqual([...DEFAULT_FICHA_EIXOS, 'Lacuna']);
    expect(fichaEixos(undefined)).toEqual(DEFAULT_FICHA_EIXOS);
  });

  it('remove respostas de eixos que deixaram de existir', () => {
    const ficha = {
      docs: {
        a: { campos: { Pergunta: 'Qual?', Método: 'Entrevista' }, decisao: 'incluir' as const },
        b: { campos: { Método: 'Survey' } },
      },
    };
    const next = setFolderEixos(ficha, ['Pergunta']);
    expect(next.eixos).toEqual(['Pergunta']);
    expect(next.docs).toEqual({
      a: { campos: { Pergunta: 'Qual?' }, decisao: 'incluir' },
    });
    const semCampos = setFolderEixos({ docs: { c: { campos: { Antigo: 'x' } } } }, []);
    expect(semCampos.docs).toBeUndefined();
  });

  it('reúne as referências extraídas sem duplicar e busca sem diferenciar acentos ou maiúsculas', () => {
    const refs = extractedReferences({
      references: ['ZUPIC, Ivan; ČATER, Tomaž. Bibliometric methods. 2015.', 'ARIA, Massimo. bibliometrix. 2017.'],
      pdfReferences: ['  zupic, ivan; čater, tomaž. bibliometric methods. 2015. ', 'DONTHU, Naveen. How to conduct. 2021.'],
      referencedWorks: ['W2111047564'],
    });
    expect(refs).toEqual([
      'ZUPIC, Ivan; ČATER, Tomaž. Bibliometric methods. 2015.',
      'ARIA, Massimo. bibliometrix. 2017.',
      'DONTHU, Naveen. How to conduct. 2021.',
      'W2111047564',
    ]);
    expect(filterReferences(refs, 'zupic cater')).toEqual(['ZUPIC, Ivan; ČATER, Tomaž. Bibliometric methods. 2015.']);
    expect(filterReferences(refs, 'bibliometrix')[0]).toContain('ARIA');
    expect(filterReferences(refs, '')).toHaveLength(4);
    expect(filterReferences(refs, 'inexistente')).toEqual([]);
    expect(filterReferences(refs, 'a', 2)).toHaveLength(2);
    expect(extractedReferences({ references: [], pdfReferences: [], referencedWorks: [] })).toEqual([]);
  });

  it('exporta a ficha da pasta em Markdown com síntese, decisão, eixos, memorandos e trechos', () => {
    const ann: Annotation = {
      id: 'x',
      attachmentId: 'p1',
      page: 3,
      text: 'Trecho marcado',
      color: 'yellow',
      rects: [],
      created: '2026-01-01T00:00:00.000Z',
    };
    const a = item('a', 'Artigo A', { annotations: [ann] });
    const b = item('b', 'Artigo B');
    const matrix = buildMatrix([a, b]);
    const md = fichamentoToMarkdown(
      'Revisão',
      [a, b],
      {
        atualizadoEm: '2026-05-05T12:00:00.000Z',
        sintese: 'Os dois artigos concordam em X.',
        docs: {
          a: {
            decisao: 'incluir',
            justificativa: 'Aderente ao corpus',
            campos: { Pergunta: 'Como?', Método: 'Entrevista' },
            memorandos: [{ funcao: 'Apoio teórico', ref: 'Silva (2020)', paginas: 'p. 4', texto: 'Sustenta o conceito' }],
          },
        },
      },
      matrix,
    );
    expect(md).toContain('# Fichamento — Revisão');
    expect(md).toContain('## Síntese da pasta');
    expect(md).toContain('Os dois artigos concordam em X.');
    expect(md).toContain('**Decisão:** Incluir');
    expect(md).toContain('**Justificativa:** Aderente ao corpus');
    expect(md).toContain('**Pergunta:** Como?');
    expect(md).toContain('**Apoio teórico · Silva (2020) · p. 4:** Sustenta o conceito');
    expect(md).toContain('“Trecho marcado” (p. 3)');
    expect(md).toContain('### Artigo B');
    expect(md).toContain('**Decisão:** Pendente');
  });
});
