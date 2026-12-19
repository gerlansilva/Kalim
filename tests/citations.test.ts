import { describe, expect, it } from 'vitest';
import {
  CITATION_STYLES,
  bibliographyFor,
  citationFor,
  inTextCitation,
  risForItem,
} from '../src/lib/citations';
import type { Item } from '../src/types';

function article(partial: Partial<Item> = {}): Item {
  return {
    id: 'x1',
    itemType: 'journalArticle',
    title: 'Bibliometric methods in management and organization',
    authors: [
      { name: 'Ivan Zupic', family: 'Zupic', given: 'Ivan' },
      { name: 'Tomaž Čater', family: 'Čater', given: 'Tomaž' },
    ],
    year: 2015,
    source: 'Organizational Research Methods',
    volume: '18',
    issue: '3',
    pages: '429-472',
    doi: '10.1177/1094428114562629',
    attachments: [],
    tags: [],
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
    collections: [],
    annotations: [],
    created: '2026-12-18T12:00:00.000Z',
    modified: '2026-12-18T12:00:00.000Z',
    ...partial,
  } as Item;
}

describe('estilos de citação', () => {
  it('lista os seis estilos disponíveis', () => {
    expect(CITATION_STYLES.map((s) => s.id)).toEqual(['abnt', 'apa', 'mla', 'harvard', 'vancouver', 'chicago']);
  });

  it('formata artigo em APA, MLA, Harvard, Vancouver e Chicago', () => {
    const item = article();
    expect(citationFor(item, 'apa')).toBe(
      'Zupic, I., & Čater, T. (2015). Bibliometric methods in management and organization. Organizational Research Methods, 18(3), 429-472. https://doi.org/10.1177/1094428114562629',
    );
    expect(citationFor(item, 'mla')).toBe(
      'Zupic, Ivan, and Tomaž Čater. "Bibliometric methods in management and organization." Organizational Research Methods, vol. 18, no. 3, 2015, pp. 429–472. https://doi.org/10.1177/1094428114562629',
    );
    expect(citationFor(item, 'harvard')).toBe(
      "Zupic, I. and Čater, T. (2015) 'Bibliometric methods in management and organization', Organizational Research Methods, 18(3), pp. 429–472. Available at: https://doi.org/10.1177/1094428114562629.",
    );
    expect(citationFor(item, 'vancouver')).toBe(
      'Zupic I, Čater T. Bibliometric methods in management and organization. Organizational Research Methods. 2015;18(3):429–472. doi:10.1177/1094428114562629',
    );
    expect(citationFor(item, 'chicago')).toBe(
      'Zupic, Ivan, and Tomaž Čater. 2015. "Bibliometric methods in management and organization." Organizational Research Methods 18 (3): 429–472. https://doi.org/10.1177/1094428114562629',
    );
  });

  it('completa livro e trata autoria múltipla', () => {
    const book = article({
      itemType: 'book',
      title: 'Métodos de pesquisa',
      authors: [{ name: 'Ana Souza', family: 'Souza', given: 'Ana' }],
      source: undefined,
      publisher: 'Editora Exemplo',
      volume: undefined,
      issue: undefined,
      pages: undefined,
      doi: undefined,
      year: 2020,
    });
    expect(citationFor(book, 'apa')).toBe('Souza, A. (2020). Métodos de pesquisa. Editora Exemplo.');
    expect(citationFor(book, 'mla')).toBe('Souza, Ana. Métodos de pesquisa. Editora Exemplo, 2020.');
    expect(citationFor(book, 'vancouver')).toBe('Souza A. Métodos de pesquisa. Editora Exemplo; 2020.');
    const many = article({
      authors: [
        { name: 'A Um', family: 'Um', given: 'A' },
        { name: 'B Dois', family: 'Dois', given: 'B' },
        { name: 'C Três', family: 'Três', given: 'C' },
        { name: 'D Quatro', family: 'Quatro', given: 'D' },
      ],
    });
    expect(citationFor(many, 'apa')).toContain('Um, A., Dois, B., Três, C., & Quatro, D. (2015).');
    expect(citationFor(many, 'mla')).toContain('Um, A, et al.');
    expect(citationFor(many, 'harvard')).toContain('Um, A. et al. (2015)');
  });

  it('exporta RIS do item', () => {
    const ris = risForItem(article());
    expect(ris).toContain('TY  - JOUR');
    expect(ris).toContain('TI  - Bibliometric methods in management and organization');
    expect(ris).toContain('DO  - 10.1177/1094428114562629');
    expect(ris).toContain('ER  -');
  });
});

describe('citações no texto e bibliografia', () => {
  it('formata autor–data conforme o estilo, com um, dois, três e quatro autores', () => {
    const dois = article();
    expect(inTextCitation(dois, 'abnt')).toBe('(ZUPIC; ČATER, 2015)');
    expect(inTextCitation(dois, 'apa')).toBe('(Zupic & Čater, 2015)');
    expect(inTextCitation(dois, 'mla')).toBe('(Zupic and Čater 2015)');
    expect(inTextCitation(dois, 'harvard')).toBe('(Zupic and Čater, 2015)');
    expect(inTextCitation(dois, 'chicago')).toBe('(Zupic and Čater 2015)');
    expect(inTextCitation(dois, 'vancouver', 3)).toBe('[3]');

    const tres = article({ authors: [
      { name: 'Ana Souza', family: 'Souza', given: 'Ana' },
      { name: 'Bruno Lima', family: 'Lima', given: 'Bruno' },
      { name: 'Carla Dias', family: 'Dias', given: 'Carla' },
    ] });
    expect(inTextCitation(tres, 'abnt')).toBe('(SOUZA; LIMA; DIAS, 2015)');
    expect(inTextCitation(tres, 'apa')).toBe('(Souza et al., 2015)');
    expect(inTextCitation(tres, 'harvard')).toBe('(Souza, Lima and Dias, 2015)');
    expect(inTextCitation(tres, 'chicago')).toBe('(Souza, Lima, and Dias 2015)');

    const quatro = article({ authors: [
      { name: 'Ana Souza', family: 'Souza', given: 'Ana' },
      { name: 'Bruno Lima', family: 'Lima', given: 'Bruno' },
      { name: 'Carla Dias', family: 'Dias', given: 'Carla' },
      { name: 'Davi Rocha', family: 'Rocha', given: 'Davi' },
    ] });
    expect(inTextCitation(quatro, 'abnt')).toBe('(SOUZA et al., 2015)');
    expect(inTextCitation(quatro, 'harvard')).toBe('(Souza et al., 2015)');
  });

  it('usa fallback para sem autor e sem ano', () => {
    const sem = article({ authors: [], year: null, title: 'Redes de colaboração científica' });
    expect(inTextCitation(sem, 'abnt')).toBe('(REDES DE COLABORAÇÃO, s. d.)');
    expect(inTextCitation(sem, 'apa')).toBe('(Redes de colaboração, n.d.)');
  });

  it('ordena a bibliografia: Vancouver na ordem de citação e os demais por autor/título', () => {
    const a = article({ id: 'a', title: 'Zeta', authors: [{ name: 'Ana Souza', family: 'Souza', given: 'Ana' }], year: 2020 });
    const b = article({ id: 'b', title: 'Alfa', authors: [{ name: 'Bruno Lima', family: 'Lima', given: 'Bruno' }], year: 2021 });
    const van = bibliographyFor([a, b], 'vancouver', ['b', 'a']);
    expect(van.map((x) => x.id)).toEqual(['b', 'a']);
    expect(van[0].text.startsWith('1. Lima B.')).toBe(true);
    expect(van[1].text.startsWith('2. Souza A.')).toBe(true);
    const apa = bibliographyFor([a, b], 'apa');
    expect(apa.map((x) => x.id)).toEqual(['b', 'a']);
  });
});
