import { describe, expect, it } from 'vitest';
import {
  authorLabel,
  mergeAuthorDetails,
  parseAuthorLabel,
  preserveAuthorDetails,
  renameLibraryValue,
  renameSearchField,
} from '../src/lib/tags';
import { openalexAuthors } from '../src/lib/openalex';
import { crossrefAuthors } from '../src/lib/crossref';
import { matchesQuery } from '../src/lib/search';
import type { Author, Item } from '../src/types';

function item(id: string, patch: Partial<Item> = {}): Item {
  return {
    id,
    itemType: 'journalArticle',
    title: id,
    authors: [],
    year: null,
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
    citedByCount: null,
    referenceCount: null,
    tags: [],
    notes: '',
    attachments: [],
    created: '2026-01-01T00:00:00.000Z',
    modified: '2026-01-01T00:00:00.000Z',
    ...patch,
  };
}

const zupic: Author = {
  name: 'Ivan Zupic',
  given: 'Ivan',
  family: 'Zupic',
  institutions: ['University of Ljubljana'],
  countries: ['SI'],
};

describe('tags de autor, IES e país', () => {
  it('mostra o autor como tag e interpreta "Sobrenome, Nome"', () => {
    expect(authorLabel(zupic)).toBe('Zupic, Ivan');
    expect(authorLabel({ name: 'Plato', family: 'Plato' })).toBe('Plato');
    const parsed = parseAuthorLabel('SILVA, Gerlan');
    expect(parsed?.family).toBe('SILVA');
    expect(parsed?.given).toBe('Gerlan');
    expect(authorLabel(parsed as Author)).toBe('SILVA, Gerlan');
  });

  it('mantém IES e país ao editar a lista de autores', () => {
    const next = preserveAuthorDetails(
      [parseAuthorLabel('ZUPIC, Ivan') as Author, parseAuthorLabel('Novo, Autor') as Author],
      [zupic],
    );
    expect(next[0].institutions).toEqual(['University of Ljubljana']);
    expect(next[0].countries).toEqual(['SI']);
    expect(next[1].institutions).toBeUndefined();
    // casa também por sobrenome + inicial quando o nome completo muda de formato
    const short = preserveAuthorDetails([{ name: 'I. Zupic', family: 'Zupic', given: 'I.' }], [zupic]);
    expect(short[0].countries).toEqual(['SI']);
  });

  it('renomeia o autor em toda a biblioteca preservando IES/país e unindo duplicados', () => {
    const items = [
      item('a', { authors: [zupic, { name: 'Tomaž Čater', given: 'Tomaž', family: 'Čater', countries: ['SI'] }] }),
      item('b', { authors: [{ name: 'Ivan Zupic', given: 'Ivan', family: 'Zupic', countries: ['HR'] }] }),
    ];
    const out = renameLibraryValue(items, 'author', 'Zupic, Ivan', 'ZUPIC, Ivan');
    expect(out[0].authors.map(authorLabel)).toEqual(['ZUPIC, Ivan', 'Čater, Tomaž']);
    expect(out[0].authors[0].institutions).toEqual(['University of Ljubljana']);
    expect(out[0].authors[0].countries).toEqual(['SI']);
    expect(authorLabel(out[1].authors[0])).toBe('ZUPIC, Ivan');
    expect(out[1].authors[0].countries).toEqual(['HR']);

    // renomear para um autor que já existe no item une os dois e junta os detalhes
    const merged = renameLibraryValue(
      [item('c', { authors: [zupic, { name: 'I. Zupic', family: 'Zupic', given: 'I.', countries: ['HR'] }] })],
      'author',
      'Zupic, Ivan',
      'Zupic, I.',
    );
    expect(merged[0].authors).toHaveLength(1);
    expect(merged[0].authors[0].countries).toEqual(['SI', 'HR']);
    expect(merged[0].authors[0].institutions).toEqual(['University of Ljubljana']);
  });

  it('renomeia palavras-chave, tags, IES e país em toda a biblioteca', () => {
    const base = [
      item('a', {
        authors: [zupic],
        keywords: ['Bibliometria', 'revisão'],
        tags: ['metodo'],
        institutions: ['University of Ljubljana', 'USP'],
        countries: ['SI', 'BR'],
      }),
      item('b', {
        authors: [{ name: 'Ana', family: 'Ana', institutions: ['USP'], countries: ['BR'] }],
        keywords: ['bibliometria'],
        tags: ['metodo', 'outra'],
      }),
    ];
    const kw = renameLibraryValue(base, 'keyword', 'bibliometria', 'Bibliometric analysis');
    expect(kw[0].keywords).toEqual(['Bibliometric analysis', 'revisão']);
    expect(kw[1].keywords).toEqual(['Bibliometric analysis']);
    const tags = renameLibraryValue(base, 'tag', 'metodo', 'método');
    expect(tags[0].tags).toEqual(['método']);
    expect(tags[1].tags).toEqual(['método', 'outra']);

    const ies = renameLibraryValue(base, 'institution', 'USP', 'Universidade de São Paulo');
    expect(ies[0].institutions).toEqual(['University of Ljubljana', 'Universidade de São Paulo']);
    expect(ies[1].authors[0].institutions).toEqual(['Universidade de São Paulo']);
    expect(ies[0].authors[0].institutions).toEqual(['University of Ljubljana']);

    // país pode ser buscado pelo código ("BR") ou pelo nome exibido ("Brasil")
    const pais = renameLibraryValue(base, 'country', 'Brasil', 'PT');
    expect(pais[0].countries).toEqual(['SI', 'PT']);
    expect(pais[1].authors[0].countries).toEqual(['PT']);
    expect(pais[0].authors[0].countries).toEqual(['SI']);
    expect(renameSearchField('country')).toBe('pais');
  });

  it('busca por autor, IES e país inclui os dados por autor', () => {
    const it = item('a', { authors: [zupic], institutions: [], countries: [] });
    expect(matchesQuery(it, 'autor:"Zupic, Ivan"')).toBe(true);
    expect(matchesQuery(it, 'ies:"University of Ljubljana"')).toBe(true);
    expect(matchesQuery(it, 'pais:SI')).toBe(true);
  });

  it('extrai IES e país por autor do OpenAlex e completa autores da Crossref', () => {
    const oa = {
      authorships: [
        {
          author: { display_name: 'Ivan Zupic' },
          institutions: [{ display_name: ' University of Ljubljana ', country_code: 'si' }],
          countries: ['SI'],
          raw_affiliation_strings: ['University of Ljubljana, Ljubljana, Slovenia'],
        },
        {
          author: { display_name: 'Tomaž Čater' },
          institutions: [{ display_name: 'University of Ljubljana', country_code: 'SI' }],
          countries: [],
        },
      ],
    };
    const fromOa = openalexAuthors(oa);
    expect(fromOa[0].institutions).toEqual(['University of Ljubljana']);
    expect(fromOa[0].countries).toEqual(['SI']);
    expect(fromOa[0].affiliations).toEqual(['University of Ljubljana, Ljubljana, Slovenia']);
    expect(fromOa[1].countries).toEqual(['SI']);

    const fromCr = crossrefAuthors({
      author: [
        { given: 'Ivan', family: 'Zupic', affiliation: [{ name: 'University of Ljubljana' }] },
        { given: 'Tomaž', family: 'Čater' },
      ],
    });
    expect(fromCr[0].affiliations).toEqual(['University of Ljubljana']);
    const merged = mergeAuthorDetails(fromCr, fromOa, []);
    expect(merged[0].institutions).toEqual(['University of Ljubljana']);
    expect(merged[0].countries).toEqual(['SI']);
    expect(merged[1].institutions).toEqual(['University of Ljubljana']);
    expect(merged[1].countries).toEqual(['SI']);
  });
});
