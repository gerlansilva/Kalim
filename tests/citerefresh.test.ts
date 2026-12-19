import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchCitationCounts } from '../src/lib/citerefresh';

const item = (id: string, doi?: string, openAlexId?: string) => ({ id, doi, openAlexId }) as any;

afterEach(() => vi.unstubAllGlobals());

describe('fetchCitationCounts', () => {
  it('busca em lote no OpenAlex e completa com o Crossref', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(url);
      if (url.includes('api.openalex.org')) {
        return { ok: true, json: async () => ({ results: [{ id: 'https://openalex.org/W1', doi: 'https://doi.org/10.1234/a', cited_by_count: 12 }] }) };
      }
      return { ok: true, json: async () => ({ message: { 'is-referenced-by-count': 5 } }) };
    }));
    const out = await fetchCitationCounts([item('x', '10.1234/a'), item('y', '10.1234/b'), item('z')]);
    expect(out).toEqual([
      { id: 'x', count: 12 },
      { id: 'y', count: 5 },
    ]);
    expect(calls.filter((u) => u.includes('openalex')).length).toBe(1);
  });

  it('não falha quando a rede cai', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('off'); }));
    expect(await fetchCitationCounts([item('x', '10.1234/a')])).toEqual([]);
  });
});
