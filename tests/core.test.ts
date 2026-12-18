import { describe, expect, it, vi } from 'vitest';
import { exportBibTeX, parseBibTeX } from '../src/lib/bibtex';
import { exportCslJson, parseCslJson } from '../src/lib/csl';
import { exportRIS, parseRIS } from '../src/lib/ris';
import { serializeExport, toScopusCsv } from '../src/lib/exporters';
import { formatOpenAlexReference } from '../src/lib/openalex';
import { enrichItem, mergeEnriched } from '../src/lib/enrich';
import { detectFormat, findDuplicate, parseImportText } from '../src/lib/importers';
import { DemoStorage, GitHubStorage, base64ToBytes, bytesToBase64, normalizeRepoPath, seedLibrary } from '../src/lib/storage';
import { ConflictError } from '../src/types';
import { buildMatrix, canonicalTag, collectAnnotationTags, matrixToCsv, matrixToMarkdown } from '../src/lib/matrix';
import {
  abstractFromInvertedIndex,
  countryName,
  extractDoisFromText,
  formatAuthorScopus,
  normalizeDoi,
  normalizeTitle,
  stripHtml,
  titleSimilarity,
} from '../src/lib/util';
import type { Annotation, Item } from '../src/types';

function baseItem(partial: Partial<Item> = {}): Item {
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
    url: 'https://doi.org/10.1177/1094428114562629',
    keywords: ['bibliometric methods', 'science mapping'],
    keywordsPlus: ['citation analysis', 'literature review'],
    concepts: [{ name: 'Bibliometrics', score: 0.9 }],
    subjects: ['Business, Management and Accounting'],
    topics: ['Bibliometrics'],
    citedByCount: 1234,
    references: ['ZUPIC I, ORGAN RES METHODS, 2015, 18, 429-472', 'ARIA M, J INFORMETR, 2017, 11, 959-975'],
    referencedWorks: [],
    referenceCount: 2,
    affiliations: ['University of Ljubljana, SI'],
    institutions: ['University of Ljubljana'],
    countries: ['SI'],
    openAccess: { isOa: true, status: 'green', url: 'https://example.org/oa', pdfUrl: 'https://example.org/paper.pdf' },
    openAlexId: 'W2111047564',
    tags: ['métodos'],
    notes: 'Nota de leitura',
    attachments: [{ id: 'a1', name: 'paper.pdf', fileId: 'f1', size: 1234, webViewLink: 'https://drive.google.com/file/d/f1/view' }],
    enrichedAt: '2026-12-18T12:00:00.000Z',
    enrichmentSources: ['crossref', 'openalex'],
    created: '2026-12-18T12:00:00.000Z',
    modified: '2026-12-18T12:00:00.000Z',
    ...partial,
  };
}

describe('util', () => {
  it('normaliza DOIs', () => {
    expect(normalizeDoi('https://doi.org/10.1177/1094428114562629')).toBe('10.1177/1094428114562629');
    expect(normalizeDoi('doi:10.1002/ASI.20317.')).toBe('10.1002/asi.20317');
    expect(normalizeDoi('texto qualquer')).toBe('');
  });

  it('extrai DOIs de texto de PDF', () => {
    const text = 'doi: 10.1016/j.joi.2017.08.007. Veja também https://doi.org/10.1007/s11192-009-0146-3, fim.';
    const dois = extractDoisFromText(text);
    expect(dois).toHaveLength(2);
    expect(normalizeDoi(dois[0])).toBe('10.1016/j.joi.2017.08.007');
    expect(normalizeDoi(dois[1])).toBe('10.1007/s11192-009-0146-3');
  });

  it('formata autor no estilo Scopus', () => {
    expect(formatAuthorScopus({ name: 'Ivan Zupic', family: 'Zupic', given: 'Ivan' })).toBe('Zupic, I.');
    expect(formatAuthorScopus({ name: 'Weng Marc Lim', family: 'Lim', given: 'Weng Marc' })).toBe('Lim, W. M.');
    expect(formatAuthorScopus({ name: 'Nees Jan van Eck' })).toBe('van Eck, N. J.');
  });

  it('reconstrói resumo do OpenAlex', () => {
    const idx = { Bibliometrics: [0], is: [1], useful: [2, 4], 'very': [3] };
    expect(abstractFromInvertedIndex(idx)).toBe('Bibliometrics is useful very useful');
  });

  it('remove HTML de abstracts da Crossref', () => {
    expect(stripHtml('<jats:p>Hello <jats:italic>world</jats:italic> &amp; amp.</jats:p>')).toBe('Hello world & amp.');
  });

  it('compara títulos', () => {
    expect(titleSimilarity('Bibliometric methods in management', 'Bibliometric Methods in Management and Organization')).toBeGreaterThan(0.6);
    expect(normalizeTitle('Ação Educativa')).toBe('acao educativa');
  });
});

describe('BibTeX', () => {
  const sample = `@article{zupic2015,
  title = {Bibliometric methods in management and organization},
  author = {Zupic, Ivan and {\\v{C}}ater, Toma{\\v{z}}},
  journal = {Organizational Research Methods},
  year = {2015},
  volume = {18},
  number = {3},
  pages = {429--472},
  doi = {10.1177/1094428114562629},
  keywords = {bibliometric methods; science mapping},
  abstract = {A review of bibliometric methods.}
}`;

  it('lê entradas do Zotero com acentos e chaves aninhadas', () => {
    const items = parseBibTeX(sample);
    expect(items).toHaveLength(1);
    const it = items[0];
    expect(it.title).toBe('Bibliometric methods in management and organization');
    expect(it.authors.map((a) => a.family)).toEqual(['Zupic', 'Čater']);
    expect(it.authors[1].given).toBe('Tomaž');
    expect(it.year).toBe(2015);
    expect(it.volume).toBe('18');
    expect(it.issue).toBe('3');
    expect(it.pages).toBe('429-472');
    expect(it.doi).toBe('10.1177/1094428114562629');
    expect(it.keywords).toEqual(['bibliometric methods', 'science mapping']);
    expect(it.abstract).toBe('A review of bibliometric methods.');
  });

  it('exporta e relê (round-trip)', () => {
    const items = parseBibTeX(sample);
    items[0].id = 'id1';
    items[0].citedByCount = 123;
    const bib = exportBibTeX(items);
    expect(bib).toContain('@article{');
    expect(bib).toContain('citedby');
    expect(bib).toContain('abstract = {A review of bibliometric methods.}');
    const again = parseBibTeX(bib);
    expect(again).toHaveLength(1);
    expect(again[0].title).toBe(items[0].title);
    expect(again[0].authors[1].family).toBe('Čater');
    expect(again[0].doi).toBe(items[0].doi);
  });

  it('escapa caracteres especiais sem quebrar', () => {
    const items = [baseItem({ title: 'Research & evaluation: 100% _test_ #1', keywords: [], keywordsPlus: [], tags: [] })];
    const bib = exportBibTeX(items);
    expect(bib).toContain('Research \\& evaluation: 100\\% \\_test\\_ \\#1');
    const again = parseBibTeX(bib);
    expect(again[0].title).toBe('Research & evaluation: 100% _test_ #1');
  });
});

describe('RIS', () => {
  const sample = `TY  - JOUR
TI  - How to conduct a bibliometric analysis: An overview and guidelines
AU  - Donthu, Naveen
AU  - Kumar, Satish
PY  - 2021
JO  - Journal of Business Research
VL  - 133
SP  - 285
EP  - 296
DO  - 10.1016/j.jbusres.2021.04.070
AB  - This study offers a step-by-step guide.
KW  - bibliometric analysis
KW  - guidelines
ER  - 
`;

  it('lê RIS exportado do Zotero', () => {
    const items = parseRIS(sample);
    expect(items).toHaveLength(1);
    const it = items[0];
    expect(it.itemType).toBe('journalArticle');
    expect(it.title).toContain('How to conduct');
    expect(it.authors[0]).toMatchObject({ family: 'Donthu', given: 'Naveen' });
    expect(it.year).toBe(2021);
    expect(it.pages).toBe('285-296');
    expect(it.keywords).toEqual(['bibliometric analysis', 'guidelines']);
    expect(it.source).toBe('Journal of Business Research');
  });

  it('exporta e relê', () => {
    const items = parseRIS(sample);
    const ris = exportRIS(items);
    expect(ris).toContain('TY  - JOUR');
    expect(ris).toContain('AB  - This study offers a step-by-step guide.');
    const again = parseRIS(ris);
    expect(again).toHaveLength(1);
    expect(again[0].doi).toBe('10.1016/j.jbusres.2021.04.070');
    expect(again[0].authors).toHaveLength(2);
    expect(again[0].keywords).toEqual(['bibliometric analysis', 'guidelines']);
  });
});

describe('CSL JSON', () => {
  it('lê CSL JSON do Zotero e exporta de volta', () => {
    const csl = JSON.stringify([
      {
        id: 'http://zotero.org/users/local/x/items/ABC',
        type: 'article-journal',
        title: 'bibliometrix: An R-tool for comprehensive science mapping analysis',
        author: [
          { family: 'Aria', given: 'Massimo' },
          { family: 'Cuccurullo', given: 'Corrado' },
        ],
        issued: { 'date-parts': [[2017, 11]] },
        'container-title': 'Journal of Informetrics',
        volume: '11',
        issue: '4',
        page: '959-975',
        DOI: '10.1016/j.joi.2017.08.007',
        abstract: 'An R tool.',
        keyword: 'bibliometrix; science mapping',
      },
    ]);
    const items = parseCslJson(csl);
    expect(items).toHaveLength(1);
    expect(items[0].year).toBe(2017);
    expect(items[0].itemType).toBe('journalArticle');
    expect(items[0].authors[1]).toMatchObject({ family: 'Cuccurullo', given: 'Corrado' });
    expect(items[0].keywords).toEqual(['bibliometrix', 'science mapping']);
    const back = parseCslJson(exportCslJson(items));
    expect(back[0].title).toBe(items[0].title);
    expect(back[0].doi).toBe('10.1016/j.joi.2017.08.007');
  });
});

describe('importadores', () => {
  it('detecta formato pelo conteúdo e extensão', () => {
    expect(detectFormat('zotero.bib', '@article{a, title={X}}')).toBe('bibtex');
    expect(detectFormat('export.ris', 'TY  - JOUR\nTI  - X\nER  - ')).toBe('ris');
    expect(detectFormat('zotero.json', '[{"type":"book","title":"X"}]')).toBe('csl-json');
    expect(detectFormat('dados.txt', 'TY  - BOOK\nTI  - X\nER  - ')).toBe('ris');
    expect(() => detectFormat('x.txt', 'nada')).toThrow();
  });

  it('detecta duplicatas por DOI ou título/ano', () => {
    const a = baseItem();
    const b = baseItem({ id: 'x2', doi: '', title: 'Outro título' });
    expect(findDuplicate([a, b], baseItem({ id: 'x3', doi: 'https://doi.org/10.1177/1094428114562629' }))?.id).toBe('x1');
    expect(findDuplicate([a, b], baseItem({ id: 'x4', doi: '', title: 'Bibliometric methods in management and organization', year: 2015 }))?.id).toBe('x1');
    expect(findDuplicate([a, b], baseItem({ id: 'x5', doi: '', title: 'Título novo', year: 2020, openAlexId: '' }))).toBeNull();
  });

  it('interpreta arquivo e atribui ids', () => {
    const items = parseImportText('export.ris', 'TY  - JOUR\nTI  - Teste\nAU  - Silva, Ana\nPY  - 2020\nER  - \n');
    expect(items[0].id).toBeTruthy();
    expect(items[0].authors[0].family).toBe('Silva');
  });
});

describe('exportação LitSpace (CSV Scopus)', () => {
  it('gera cabeçalho e linha compatíveis com o parser da Scopus', () => {
    const csv = toScopusCsv([baseItem()]);
    const lines = csv.replace(/^\uFEFF/, '').split('\r\n');
    expect(lines[0]).toContain('Authors,Author Full Names,Title,Year,Source title');
    expect(lines[0]).toContain('Cited by,Abstract,Author Keywords,Index Keywords');
    expect(lines[0]).toContain('References');
    expect(lines[1]).toContain('Zupic, I.; Čater, T.');
    expect(lines[1]).toContain('Zupic, Ivan; Čater, Tomaž');
    expect(lines[1]).toContain('429,472');
    expect(lines[1]).toContain('ZUPIC I, ORGAN RES METHODS, 2015, 18, 429-472; ARIA M, J INFORMETR, 2017, 11, 959-975');
    expect(lines[1]).toContain('1234');
    expect(lines[2] ?? '').toBe('');
  });

  it('escapa aspas, vírgulas e quebras de linha', () => {
    const csv = toScopusCsv([baseItem({ title: 'Título, com "aspas"\ne linha nova', id: 'x"2' })]);
    expect(csv).toContain('"Título, com ""aspas"" e linha nova"');
  });

  it('serializa JSON para o LitSpace com referências e anexos', () => {
    const json = JSON.parse(serializeExport([baseItem()], 'litspace-json'));
    expect(json.schema).toBe('litspace-library-v1');
    expect(json.count).toBe(1);
    expect(json.items[0].references).toHaveLength(2);
    expect(json.items[0].openAlexId).toBe('W2111047564');
    expect(json.items[0].attachments[0].webViewLink).toContain('drive.google.com');
  });

  it('serializa todos os formatos sem erro', () => {
    const items = [baseItem()];
    expect(serializeExport(items, 'bibtex')).toContain('@article{');
    expect(serializeExport(items, 'ris')).toContain('TY  - JOUR');
    expect(JSON.parse(serializeExport(items, 'csl-json'))).toHaveLength(1);
  });
});

describe('enriquecimento', () => {
  const crossrefFixture = {
    DOI: '10.1177/1094428114562629',
    title: ['Bibliometric Methods in Management and Organization'],
    author: [
      { given: 'Ivan', family: 'Zupic' },
      { given: 'Tomaž', family: 'Čater' },
    ],
    'container-title': ['Organizational Research Methods'],
    volume: '18',
    issue: '3',
    page: '429-472',
    published: { 'date-parts': [[2015, 7]] },
    publisher: 'SAGE Publications',
    type: 'journal-article',
    ISSN: ['1094-4281'],
    subject: ['Strategy and Management'],
    'is-referenced-by-count': 1500,
    URL: 'https://doi.org/10.1177/1094428114562629',
    abstract: '<jats:p>Literature review of bibliometric methods.</jats:p>',
    reference: [
      { unstructured: 'Aria, M., Cuccurullo, C. (2017). bibliometrix. Journal of Informetrics, 11(4), 959-975.' },
      { author: 'Zupic, I.', 'article-title': 'Bibliometric methods', 'journal-title': 'Organizational Research Methods', year: '2015', volume: '18', 'first-page': '429' },
    ],
  };
  const openalexFixture = {
    id: 'https://openalex.org/W2111047564',
    doi: 'https://doi.org/10.1177/1094428114562629',
    title: 'Bibliometric Methods in Management and Organization',
    display_name: 'Bibliometric Methods in Management and Organization',
    publication_year: 2015,
    type: 'article',
    language: 'en',
    cited_by_count: 1600,
    open_access: { is_oa: true, oa_status: 'green', oa_url: 'https://example.org/oa' },
    best_oa_location: { pdf_url: 'https://example.org/oa.pdf' },
    authorships: [
      { author: { display_name: 'Ivan Zupic' }, institutions: [{ display_name: ' University of Ljubljana ', country_code: 'SI' }], countries: ['SI'], raw_affiliation_strings: [] },
      { author: { display_name: 'Tomaž Čater' }, institutions: [{ display_name: 'University of Ljubljana', country_code: 'SI' }], countries: ['SI'], raw_affiliation_strings: [] },
    ],
    primary_location: { source: { display_name: 'Organizational Research Methods', host_organization_name: 'SAGE Publishing', issn_l: '1094-4281' }, landing_page_url: 'https://example.org/landing' },
    biblio: { volume: '18', issue: '3', first_page: '429', last_page: '472' },
    abstract_inverted_index: { Bibliometrics: [0], review: [1], 'of': [2], methods: [3] },
    keywords: [{ display_name: 'citation analysis', score: 0.9 }, { display_name: 'science mapping', score: 0.8 }],
    concepts: [{ display_name: 'Bibliometrics', score: 0.9 }, { display_name: 'Political science', score: 0.1 }],
    topics: [{ display_name: 'Bibliometric Analysis' }],
    primary_topic: { display_name: 'Bibliometrics and Scientometrics', subfield: { display_name: 'Library and Information Sciences' }, field: { display_name: 'Social Sciences' }, domain: { display_name: 'Social Sciences' } },
    referenced_works: ['https://openalex.org/W1', 'https://openalex.org/W2'],
    referenced_works_count: 2,
    is_retracted: false,
  };

  it('mescla Crossref + Europe PMC + OpenAlex preservando campos pessoais e ignora campos de IA do OpenAlex', () => {
    const original = baseItem({
      title: 'rascunho',
      abstract: '',
      keywords: ['meu termo'],
      tags: ['pessoal'],
      notes: 'minha nota',
      attachments: [{ id: 'a1', name: 'x.pdf', fileId: 'f1' }],
      citedByCount: null,
      references: [],
      enrichedAt: undefined,
    });
    const out = mergeEnriched(original, {
      crossref: crossrefFixture,
      openalex: openalexFixture,
      europepmc: { abstract: 'Resumo do PubMed.', keywords: ['author kw'], mesh: ['Bibliometrics', 'Data Collection'] },
      references: ['ref A', 'ref B'],
    });
    expect(out.title).toBe('Bibliometric Methods in Management and Organization');
    expect(out.citedByCount).toBe(1600);
    // Resumo vem da Crossref (editora), não do OpenAlex.
    expect(out.abstract).toBe('Literature review of bibliometric methods.');
    expect(out.abstractSource).toBe('crossref');
    expect(out.authors).toHaveLength(2);
    expect(out.volume).toBe('18');
    expect(out.pages).toBe('429-472');
    expect(out.language).toBe('English');
    expect(out.issn).toBe('1094-4281');
    expect(out.openAccess?.isOa).toBe(true);
    expect(out.openAccess?.pdfUrl).toBe('https://example.org/oa.pdf');
    expect(out.openAlexId).toBe('W2111047564');
    // Nada de keywords/concepts/topics/abstract gerados por IA do OpenAlex.
    expect(out.keywordsPlus).toEqual(['Bibliometrics', 'Data Collection']);
    expect(out.concepts).toEqual([]);
    expect(out.topics).toEqual([]);
    expect(out.keywords).toEqual(['meu termo', 'author kw']);
    // subject da Crossref é metadado da editora e é mantido.
    expect(out.subjects).toContain('Strategy and Management');
    expect(out.institutions).toEqual(['University of Ljubljana']);
    expect(out.countries).toEqual(['SI']);
    expect(out.references).toEqual(['ref A', 'ref B']);
    expect(out.tags).toEqual(['pessoal']);
    expect(out.notes).toBe('minha nota');
    expect(out.attachments).toHaveLength(1);
    expect(out.enrichedAt).toBeTruthy();
    expect(out.enrichmentSources).toEqual(['crossref', 'europepmc', 'openalex']);
  });

  it('usa o resumo do Europe PMC quando a Crossref não traz resumo e descarta resumo antigo de origem incerta', () => {
    const noAbstract = { ...crossrefFixture, abstract: undefined } as any;
    const withEpmc = mergeEnriched(baseItem({ abstract: 'texto gerado por IA', abstractSource: undefined, keywords: [] }), {
      crossref: noAbstract,
      openalex: openalexFixture,
      europepmc: { abstract: 'Resumo real do PubMed.', keywords: ['author kw'], mesh: [] },
    });
    expect(withEpmc.abstract).toBe('Resumo real do PubMed.');
    expect(withEpmc.abstractSource).toBe('europepmc');
    expect(withEpmc.keywords).toEqual(['author kw']);
    // keywords/concepts do OpenAlex não entram.
    expect(withEpmc.keywordsPlus).toEqual([]);
    expect(withEpmc.concepts).toEqual([]);

    const withoutAbstract = mergeEnriched(baseItem({ abstract: 'texto gerado por IA', abstractSource: undefined }), {
      crossref: noAbstract,
      openalex: openalexFixture,
    });
    expect(withoutAbstract.abstract).toBe('');
    expect(withoutAbstract.abstractSource).toBeUndefined();

    // Resumo editado/importado é preservado quando as APIs não trazem resumo.
    const manual = mergeEnriched(baseItem({ abstract: 'meu resumo', abstractSource: 'manual' }), {
      crossref: noAbstract,
      openalex: openalexFixture,
    });
    expect(manual.abstract).toBe('meu resumo');
    expect(manual.abstractSource).toBe('manual');
  });

  it('formata referência do OpenAlex no padrão Scopus', () => {
    const ref = formatOpenAlexReference({
      display_name: 'bibliometrix: An R-tool for comprehensive science mapping analysis',
      authorships: [{ author: { display_name: 'Massimo Aria' } }, { author: { display_name: 'Corrado Cuccurullo' } }],
      publication_year: 2017,
      primary_location: { source: { display_name: 'Journal of Informetrics' } },
      biblio: { volume: '11', first_page: '959', last_page: '975' },
    });
    expect(ref).toBe('ARIA M, bibliometrix: An R-tool for comprehensive science mapping analysis, Journal of Informetrics, 2017, 11, 959-975');
  });

  it('enrichItem busca nas duas APIs e resolve referências do OpenAlex quando a Crossref não traz lista', async () => {
    const fetchMock = vi.fn(async (input: any) => {
      const url = String(input);
      if (url.includes('api.openalex.org/works/https://doi.org/')) {
        return new Response(JSON.stringify(openalexFixture), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('api.crossref.org/works/')) {
        const noRefs = { ...crossrefFixture, reference: [] };
        return new Response(JSON.stringify({ message: noRefs }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('api.openalex.org/works?filter=openalex_id:')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                id: 'https://openalex.org/W1',
                display_name: 'bibliometrix: An R-tool',
                authorships: [{ author: { display_name: 'Massimo Aria' } }],
                publication_year: 2017,
                primary_location: { source: { display_name: 'Journal of Informetrics' } },
                biblio: { volume: '11', first_page: '959', last_page: '975' },
              },
              {
                id: 'https://openalex.org/W2',
                display_name: 'Science mapping',
                authorships: [{ author: { display_name: 'Chaomei Chen' } }],
                publication_year: 2006,
                primary_location: { source: { display_name: 'JASIST' } },
                biblio: { volume: '57', first_page: '359', last_page: '377' },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('not found', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock as any);
    try {
      const seed = { ...baseItem({ doi: '10.1177/1094428114562629', title: '', abstract: '', citedByCount: null, references: [], enrichedAt: undefined }) };
      const out = await enrichItem(seed, { mailto: 'test@example.com', refLimit: 50 });
      expect(out.title).toBe('Bibliometric Methods in Management and Organization');
      expect(out.references).toHaveLength(2);
      expect(out.references[0]).toContain('ARIA M');
      expect(out.openAlexId).toBe('W2111047564');
      expect(out.citedByCount).toBe(1600);
      expect(fetchMock).toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('consulta obra do OpenAlex pelo ID curto na API correta', async () => {
    const { openalexWorkById, openAlexShortId } = await import('../src/lib/openalex');
    expect(openAlexShortId('https://openalex.org/W2108680868')).toBe('W2108680868');
    expect(openAlexShortId('W123')).toBe('W123');
    const fetchMock = vi.fn(async (_input: any) => new Response(JSON.stringify({ id: 'https://openalex.org/W2108680868' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock as any);
    try {
      const w = await openalexWorkById('https://openalex.org/W2108680868', 'a@b.c');
      expect(w.id).toBe('https://openalex.org/W2108680868');
      const called = String(fetchMock.mock.calls[0][0]);
      expect(called).toMatch(/^https:\/\/api\.openalex\.org\/works\/W2108680868\?select=/);
      expect(called).toContain('&mailto=a%40b.c');
      // O select pedido ao OpenAlex exclui de propósito os campos gerados por IA/não objetivos.
      const select = decodeURIComponent(called.split('select=')[1].split('&')[0]);
      expect(select).not.toContain('abstract_inverted_index');
      expect(select).not.toContain('concepts');
      expect(select).not.toContain('keywords');
      expect(select).not.toContain('topics');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('enrichItem prefere referências da Crossref quando existem', async () => {
    const fetchMock = vi.fn(async (input: any) => {
      const url = String(input);
      if (url.includes('openalex.org/works/')) return new Response(JSON.stringify(openalexFixture), { status: 200 });
      if (url.includes('crossref.org/works/')) return new Response(JSON.stringify({ message: crossrefFixture }), { status: 200 });
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock as any);
    try {
      const out = await enrichItem(baseItem({ references: [], enrichedAt: undefined }), { mailto: '', refLimit: 50 });
      expect(out.references[0]).toContain('Aria, M.');
      expect(out.references[1]).toContain('Zupic, I.');
      expect(out.references[1]).toContain('2015');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('armazenamento local', () => {
  it('cria biblioteca de exemplo e persiste no localStorage', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    try {
      const demo = new DemoStorage();
      const lib = await demo.load();
      expect(lib.items.length).toBe(seedLibrary().items.length);
      const next = { ...lib, items: [...lib.items, baseItem({ id: 'novo' })] };
      await demo.save(next);
      const again = await new DemoStorage().load();
      expect(again.items.some((i) => i.id === 'novo')).toBe(true);
      await demo.reset();
      const reset = await new DemoStorage().load();
      expect(reset.items.some((i) => i.id === 'novo')).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('normaliza bibliotecas antigas adicionando annotations sem apagar dados', async () => {
    const { normalizeLibrary } = await import('../src/lib/storage');
    const legacy: any = {
      version: 1,
      revision: 2,
      updatedAt: '2025-01-01T00:00:00.000Z',
      items: [{ ...baseItem({ id: 'antigo' }), annotations: undefined }],
    };
    const lib = normalizeLibrary(legacy);
    expect(lib.items[0].annotations).toEqual([]);
    expect(lib.items[0].title).toContain('Bibliometric');
    const withAnns = normalizeLibrary({
      ...legacy,
      items: [{ ...legacy.items[0], annotations: [{ id: 'a1', attachmentId: 'att1', page: 1, text: 'x', color: 'yellow', rects: [], created: '2025-01-01T00:00:00.000Z' }] }],
    });
    expect(withAnns.items[0].annotations).toHaveLength(1);
  });

  it('upload no modo local guarda o PDF no IndexedDB e falha com mensagem clara sem os bytes', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    const demo = new DemoStorage();
    try {
      const file = { name: 'artigo.pdf', size: 120, type: 'application/pdf' } as unknown as File;
      const att = await demo.uploadPdf(file);
      expect(att.local).toBe(true);
      expect(att.name).toBe('artigo.pdf');
      // Em ambiente Node não há IndexedDB: o anexo é criado, mas sem bytes para abrir.
      expect(att.fileId).toBeUndefined();
      await expect(demo.getAttachmentBlob(att)).rejects.toThrow(/bytes não estão armazenados/);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

/* ------------------------------ GitHubStorage (API simulada) ------------------------------ */

function makeGitHubMock() {
  const files = new Map<string, { base64: string; sha: string }>();
  let seq = 0;
  const newSha = () => 'sha' + String(++seq).padStart(4, '0');
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const base = '/repos/eu/lib';
  const fetchMock = vi.fn(async (input: any, init: any = {}) => {
    const url = new URL(String(input));
    const method = String(init.method || 'GET').toUpperCase();
    const headers = new Headers(init.headers || {});
    if (headers.get('Authorization') !== 'Bearer tok') return json({ message: 'Bad credentials' }, 401);
    const p = url.pathname;
    if (method === 'GET' && p === base) {
      return json({ default_branch: 'main', html_url: 'https://github.com/eu/lib', size: 12, permissions: { push: true } });
    }
    if (method === 'GET' && p === `${base}/git/ref/heads/main`) return json({ object: { sha: 'commit0' } });
    if (method === 'GET' && p.startsWith(`${base}/git/blobs/`)) {
      const sha = p.slice(`${base}/git/blobs/`.length);
      const found = [...files.entries()].find(([, f]) => f.sha === sha);
      if (!found) return json({ message: 'Not Found' }, 404);
      return json({ sha, encoding: 'base64', content: found[1].base64 });
    }
    if (p.startsWith(`${base}/contents/`)) {
      const path = decodeURIComponent(p.slice(`${base}/contents/`.length));
      const existing = files.get(path);
      if (method === 'GET') {
        if (!existing) return json({ message: 'Not Found' }, 404);
        if (String(headers.get('Accept') || '').includes('raw')) {
          return new Response(base64ToBytes(existing.base64) as unknown as BodyInit, { status: 200 });
        }
        return json({ sha: existing.sha, path, content: existing.base64, encoding: 'base64', size: base64ToBytes(existing.base64).length });
      }
      if (method === 'PUT') {
        const body = JSON.parse(String(init.body));
        if (existing) {
          if (!body.sha) return json({ message: "Invalid request. 'sha' wasn't supplied." }, 422);
          if (body.sha !== existing.sha) return json({ message: `${path} does not match ${body.sha}` }, 409);
        } else if (body.sha) {
          return json({ message: 'Not Found' }, 404);
        }
        const sha = newSha();
        files.set(path, { base64: body.content, sha });
        return json({ content: { sha, path, html_url: `https://github.com/eu/lib/blob/main/${path}` }, commit: { sha: 'commit-' + sha } }, existing ? 200 : 201);
      }
      if (method === 'DELETE') {
        const body = JSON.parse(String(init.body));
        if (!existing) return json({ message: 'Not Found' }, 404);
        if (body.sha !== existing.sha) return json({ message: 'sha mismatch' }, 409);
        files.delete(path);
        return json({ content: null, commit: { sha: 'commit-del' } });
      }
    }
    return json({ message: 'Not Found' }, 404);
  });
  return { fetchMock, files };
}

describe('GitHubStorage', () => {
  it('normaliza caminhos do repositório', () => {
    expect(normalizeRepoPath('/biblioteca//pdfs/')).toBe('biblioteca/pdfs');
    expect(normalizeRepoPath('')).toBe('');
    expect(normalizeRepoPath('a/../b')).toBe('a/b');
  });

  it('conecta, cria library.json na pasta, envia PDF, salva, recarrega e exclui', async () => {
    const { fetchMock, files } = makeGitHubMock();
    vi.stubGlobal('fetch', fetchMock);
    try {
      const storage = await GitHubStorage.connect({ token: 'tok', owner: 'eu', repo: 'lib', basePath: '/biblioteca/' });
      expect(storage.mode).toBe('github');
      expect(storage.loadedLibrary.items).toEqual([]);
      expect(storage.libraryUrl).toBe('https://github.com/eu/lib/tree/main/biblioteca');
      expect(files.has('biblioteca/library.json')).toBe(true);

      const bytes = new Uint8Array([37, 80, 68, 70, 45, 49]); // %PDF-1
      const file = new File([bytes], 'Artigo Atenção.pdf', { type: 'application/pdf' });
      const att = await storage.uploadPdf(file);
      expect(att.repoPath).toMatch(/^biblioteca\/attachments\/artigo-atencao-[a-z0-9]+\.pdf$/);
      expect(att.fileId).toBeTruthy();
      expect(att.webViewLink).toContain('https://github.com/eu/lib/blob/main/biblioteca/attachments/');
      expect(files.has(att.repoPath!)).toBe(true);
      expect(att.size).toBe(6);

      const blob = await storage.getAttachmentBlob(att);
      expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes);

      const lib = { ...storage.loadedLibrary, revision: 1, items: [baseItem({ id: 'a1', attachments: [att] })] };
      await storage.save(lib);
      const savedSha = storage.librarySha;
      const saved = JSON.parse(new TextDecoder().decode(base64ToBytes(files.get('biblioteca/library.json')!.base64)));
      expect(saved.items).toHaveLength(1);
      expect(saved.items[0].attachments[0].repoPath).toBe(att.repoPath);
      expect(savedSha).toBe(files.get('biblioteca/library.json')!.sha);

      // Outro dispositivo salvou: o sha remoto mudou → conflito.
      files.get('biblioteca/library.json')!.sha = 'remote-sha';
      await expect(storage.save({ ...lib, revision: 2 })).rejects.toBeInstanceOf(ConflictError);
      expect(storage.librarySha).toBe(savedSha);

      // Recarregar rebaixa o sha e devolve o que está no repositório.
      const reloaded = await storage.reload();
      expect(reloaded.items).toHaveLength(1);
      expect(storage.librarySha).toBe('remote-sha');

      // Sobrescrever (force) reenvia com o sha atual.
      await storage.save({ ...lib, revision: 3 }, { force: true });
      expect(storage.librarySha).not.toBe('remote-sha');

      // Exclusão com sha desatualizado: busca o sha atual e tenta de novo.
      files.get(att.repoPath!)!.sha = 'novo-sha';
      await storage.deleteAttachment(att);
      expect(files.has(att.repoPath!)).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('dá mensagens claras para token inválido, branch inexistente e repositório sem permissão', async () => {
    const { fetchMock, files } = makeGitHubMock();
    vi.stubGlobal('fetch', fetchMock);
    try {
      await expect(GitHubStorage.connect({ token: 'errado', owner: 'eu', repo: 'lib' })).rejects.toThrow(/inválido ou expirado/);
      await expect(GitHubStorage.connect({ token: 'tok', owner: 'eu', repo: 'lib', branch: 'nao-existe' })).rejects.toThrow(/não existe/);
      // library.json já existente e grande (>1 MB): conteúdo vem vazio e o app busca o blob pelo sha.
      const big = { version: 1, revision: 9, updatedAt: '2026-01-01T00:00:00.000Z', items: [] as unknown[] };
      files.set('library.json', { base64: bytesToBase64(new TextEncoder().encode(JSON.stringify(big))), sha: 'big-sha' });
      const okFetch = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation(async (input: any, init: any = {}) => {
        const url = new URL(String(input));
        const headers = new Headers(init.headers || {});
        if (url.pathname === '/repos/eu/lib/contents/library.json' && String(init.method || 'GET') === 'GET') {
          return new Response(JSON.stringify({ sha: 'big-sha', path: 'library.json', content: '', encoding: 'none', size: 2_000_000 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return okFetch(input, init);
      });
      const storage = await GitHubStorage.connect({ token: 'tok', owner: 'eu', repo: 'lib' });
      expect(storage.loadedLibrary.revision).toBe(9);
      expect(storage.librarySha).toBe('big-sha');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('matriz de síntese (tags de marcações)', () => {
  const ann = (id: string, page: number, text: string, extra: Partial<Annotation> = {}): Annotation => ({
    id,
    attachmentId: 'a1',
    page,
    text,
    color: 'yellow',
    rects: [],
    created: '2026-12-18T12:00:00.000Z',
    ...extra,
  });

  const paperNew = baseItem({
    id: 'p-new',
    title: 'Artigo novo',
    year: 2025,
    doi: '10.1000/novo',
    authors: [{ name: 'Ana Souza', family: 'Souza', given: 'Ana' }],
    annotations: [
      ann('n1', 2, 'Trecho de método', { tag: 'método' }),
      ann('n2', 3, 'Achado principal', { tag: 'Achados', note: 'Comparar com o outro', color: 'green' }),
      ann('n3', 4, 'Sem tag não entra'),
    ],
  });
  const paperOld = baseItem({
    id: 'p-old',
    title: 'Artigo antigo',
    year: 2020,
    annotations: [ann('o1', 1, 'Método clássico', { tag: 'MÉTODO' }), ann('o2', 5, 'Outro achado', { tag: 'achados' })],
  });
  const paperSem = baseItem({ id: 'p-sem', title: 'Sem trechos', year: 2026, annotations: [] });

  it('normaliza e reaproveita tags existentes sem diferenciar maiúsculas', () => {
    expect(canonicalTag('  MÉTODO  ', ['Método', 'Achados'])).toBe('Método');
    expect(canonicalTag('lacuna', ['Método'])).toBe('lacuna');
    expect(canonicalTag('   ', ['Método'])).toBeUndefined();
    expect(canonicalTag('x'.repeat(60))?.length).toBe(40);
  });

  it('junta as tags de todos os PDFs em ordem alfabética', () => {
    expect(collectAnnotationTags([paperNew, paperOld, paperSem])).toEqual(['Achados', 'método']);
  });

  it('monta colunas por tag e linhas por artigo, com trechos na coluna certa', () => {
    const m = buildMatrix([paperNew, paperOld, paperSem]);
    expect(m.columns.map((c) => c.tag)).toEqual(['Achados', 'método']);
    expect(m.columns.find((c) => c.tag === 'método')?.count).toBe(2);
    expect(m.columns.find((c) => c.tag === 'Achados')?.count).toBe(2);
    expect(m.rows.map((r) => r.item.id)).toEqual(['p-new', 'p-old']);
    expect(m.totalTagged).toBe(4);
    const newRow = m.rows[0];
    const metodoKey = m.columns.find((c) => c.tag === 'método')!.key;
    expect(newRow.cells[metodoKey].map((e) => e.text)).toEqual(['Trecho de método']);
    const achadosKey = m.columns.find((c) => c.tag === 'Achados')!.key;
    expect(newRow.cells[achadosKey][0]).toMatchObject({ page: 3, note: 'Comparar com o outro', color: 'green', itemId: 'p-new' });
    expect(m.rows[1].cells[achadosKey].map((e) => e.text)).toEqual(['Outro achado']);
    expect(newRow.total).toBe(2);
  });

  it('exporta CSV e Markdown com cabeçalho por tag e trechos por célula', () => {
    const m = buildMatrix([paperNew, paperOld]);
    const csv = matrixToCsv(m);
    expect(csv.startsWith('\uFEFFArtigo,Ano,Autores,DOI,Achados,método\r\n')).toBe(true);
    expect(csv).toContain('Artigo novo,2025,Souza,10.1000/novo,"p. 3: ""Achado principal"" — Comparar com o outro","p. 2: ""Trecho de método"""');
    expect(csv).toContain('Artigo antigo,2020,Zupic; Čater,10.1177/1094428114562629,"p. 5: ""Outro achado""","p. 1: ""Método clássico"""');
    const md = matrixToMarkdown(m);
    expect(md).toContain('| Artigo | Ano | Achados | método |');
    expect(md).toContain('p. 5: "Outro achado"');
    expect(md).toContain('p. 1: "Método clássico"');
    expect(md).toContain('**Artigo antigo** · *Organizational Research Methods*');
  });

  it('devolve matriz vazia quando não há trechos com tag', () => {
    const m = buildMatrix([paperSem, baseItem({ id: 'z', annotations: [ann('z1', 1, 'sem tag')] })]);
    expect(m.columns).toEqual([]);
    expect(m.rows).toEqual([]);
    expect(m.totalTagged).toBe(0);
  });

  it('converte códigos de país em nomes pt-BR', () => {
    expect(countryName('PE')).toBe('Peru');
    expect(countryName('BR')).toBe('Brasil');
    expect(countryName('US')).toBe('Estados Unidos');
    expect(countryName('')).toBe('');
    expect(countryName('Brasil')).toBe('Brasil');
  });
});
