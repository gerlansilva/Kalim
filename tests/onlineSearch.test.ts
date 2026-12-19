import { afterEach, describe, expect, it, vi } from 'vitest';
import { compactAuthors, highlightSegments, parseSearchQuery } from '../src/lib/onlineSearch';
import { searchWorks } from '../src/lib/enrich';

afterEach(() => vi.unstubAllGlobals());

describe('busca online estilo Paperpile', () => {
  it('separa title:, author: e year: do texto livre (inclui termos em português)', () => {
    expect(parseSearchQuery('bibliometric title:"management and organization" author:zupic year:2015')).toEqual({
      free: 'bibliometric',
      title: 'management and organization',
      author: 'zupic',
      year: '2015',
    });
    expect(parseSearchQuery('autor:"Čater" ano:2020 redes')).toMatchObject({ free: 'redes', author: 'Čater', year: '2020' });
    expect(parseSearchQuery('ano:abc rede')).toMatchObject({ free: 'ano:abc rede' });
  });

  it('destaca os termos livres no título, ignorando os campos', () => {
    const segs = highlightSegments('Bibliometric methods in Management', 'bibliometric management author:zupic');
    expect(segs.filter((s) => s.hit).map((s) => s.text.toLowerCase())).toEqual(['bibliometric', 'management']);
    expect(highlightSegments('Texto qualquer', 'title:qualquer')).toEqual([{ text: 'Texto qualquer', hit: false }]);
  });

  it('formata autores como sobrenome + iniciais', () => {
    expect(compactAuthors(['Ivan Zupic', 'Tomaž Čater'])).toBe('Zupic I, Čater T');
    expect(compactAuthors(['Zupic I', 'Čater T'])).toBe('Zupic I, Čater T');
    expect(compactAuthors(['A B', 'C D', 'E F', 'G H', 'I J', 'K L'])).toBe('A B, C D, E F, G H, I J et al.');
  });

  it('envia escopo Livros e filtros de campo para o OpenAlex', async () => {
    const fetchMock = vi.fn(async (_u: string) => new Response(JSON.stringify({ results: [] })));
    vi.stubGlobal('fetch', fetchMock);
    await searchWorks(
      'redes title:"social networks" author:silva year:2021',
      { mailto: '', refLimit: 10 },
      5,
      'books',
    );
    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    const oa = urls.find((u) => u.includes('api.openalex.org')) ?? '';
    expect(oa).toContain('search=redes');
    expect(decodeURIComponent(oa.replace(/\+/g, ' '))).toContain('filter=type:book,title.search:social networks,raw_author_name.search:silva,publication_year:2021');
  });
});
