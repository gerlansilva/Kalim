import type { Item } from '../types';
import { normalizeDoi } from './util';

const OA = 'https://api.openalex.org';

function withMailto(url: string, mailto?: string): string {
  return mailto ? url + (url.includes('?') ? '&' : '?') + 'mailto=' + encodeURIComponent(mailto) : url;
}

export interface CiteUpdate {
  id: string;
  count: number;
}

/** Busca só a contagem de citações: um pedido ao OpenAlex para cada 50 DOIs (e Crossref para o que faltar). */
export async function fetchCitationCounts(
  items: Item[],
  mailto?: string,
  onProgress?: (done: number, total: number) => void,
): Promise<CiteUpdate[]> {
  const byDoi = new Map<string, Item[]>();
  const byOaId = new Map<string, Item[]>();
  for (const it of items) {
    const doi = normalizeDoi(it.doi);
    if (doi) {
      const k = doi.toLowerCase();
      byDoi.set(k, [...(byDoi.get(k) ?? []), it]);
    } else if (it.openAlexId) {
      const k = it.openAlexId.replace(/^https?:\/\/openalex\.org\//i, '');
      byOaId.set(k, [...(byOaId.get(k) ?? []), it]);
    }
  }
  const found = new Map<string, number>();
  const total = byDoi.size + byOaId.size;
  let done = 0;

  const run = async (keys: string[], filterKey: 'doi' | 'openalex_id') => {
    for (let i = 0; i < keys.length; i += 50) {
      const chunk = keys.slice(i, i + 50);
      const value = filterKey === 'doi' ? chunk.map((d) => 'https://doi.org/' + d).join('|') : chunk.join('|');
      try {
        const res = await fetch(withMailto(`${OA}/works?filter=${filterKey}:${encodeURIComponent(value)}&per-page=50&select=id,doi,cited_by_count`, mailto));
        if (res.ok) {
          const data = await res.json();
          for (const w of data?.results ?? []) {
            if (typeof w.cited_by_count !== 'number') continue;
            const key = filterKey === 'doi' ? normalizeDoi(w.doi).toLowerCase() : String(w.id).replace(/^https?:\/\/openalex\.org\//i, '');
            found.set(filterKey + ':' + key, w.cited_by_count);
          }
        }
      } catch {
        // segue para o próximo lote
      }
      done += chunk.length;
      onProgress?.(done, total);
    }
  };
  await run([...byDoi.keys()], 'doi');
  await run([...byOaId.keys()], 'openalex_id');

  // Crossref para os DOIs que o OpenAlex não devolveu.
  const missing = [...byDoi.keys()].filter((d) => !found.has('doi:' + d));
  let idx = 0;
  const worker = async () => {
    while (idx < missing.length) {
      const doi = missing[idx++];
      try {
        const res = await fetch(withMailto(`https://api.crossref.org/works/${encodeURIComponent(doi)}`, mailto));
        if (!res.ok) continue;
        const n = (await res.json())?.message?.['is-referenced-by-count'];
        if (typeof n === 'number') found.set('doi:' + doi, n);
      } catch {
        // ignora
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);

  const out: CiteUpdate[] = [];
  for (const [doi, list] of byDoi) {
    const n = found.get('doi:' + doi);
    if (n != null) for (const it of list) out.push({ id: it.id, count: n });
  }
  for (const [oid, list] of byOaId) {
    const n = found.get('openalex_id:' + oid);
    if (n != null) for (const it of list) out.push({ id: it.id, count: n });
  }
  return out;
}
