import { cleanText, normalizeDoi, stripHtml, uniqueStrings } from './util';

const BASE = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search';

export interface EuropePmcData {
  abstract: string;
  keywords: string[];
  mesh: string[];
}

/**
 * Consulta o Europe PMC (PubMed/PMC) pelo DOI.
 * Fonte bibliográfica real: resumo e palavras-chave do autor depositados pelos periódicos/indexadores,
 * mais os descritores MeSH. Não usa campos gerados por IA.
 */
export async function europepmcByDoi(doi: string, mailto?: string): Promise<EuropePmcData | null> {
  const norm = normalizeDoi(doi);
  if (!norm) return null;
  const query = encodeURIComponent(`DOI:"${norm}"`);
  const url = `${BASE}?query=${query}&format=json&resultType=core&pageSize=1${mailto ? `&email=${encodeURIComponent(mailto)}` : ''}`;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    const list = data?.resultList?.result;
    const hit = Array.isArray(list) ? list[0] : null;
    if (!hit) return null;

    const keywords = uniqueStrings(
      (Array.isArray(hit?.keywordList?.keyword) ? hit.keywordList.keyword : []).map((k: unknown) => cleanText(k)),
    );
    const mesh = uniqueStrings(
      (Array.isArray(hit?.meshHeadingList?.meshHeading) ? hit.meshHeadingList.meshHeading : []).map((m: any) =>
        cleanText(m?.descriptorName),
      ),
    );
    const abstract = stripHtml(hit?.abstractText || '');

    if (!abstract && !keywords.length && !mesh.length) return null;
    return { abstract, keywords, mesh };
  } catch {
    return null;
  }
}
