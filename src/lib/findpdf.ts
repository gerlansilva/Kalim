import type { Item } from '../types';

export interface FindPdfResult {
  /** PDF baixado com sucesso. */
  file?: File;
  /** Endereço para abrir à mão quando o navegador não deixou baixar (ou não há PDF aberto). */
  page?: string;
}

export async function fetchPdfFile(url: string, name: string, ms = 20000): Promise<File | null> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal, redirect: 'follow' });
    if (!r.ok) return null;
    const blob = await r.blob();
    if (blob.size < 200) return null;
    const head = new TextDecoder('latin1').decode(await blob.slice(0, 5).arrayBuffer());
    if (!head.startsWith('%PDF')) return null;
    return new File([blob], name, { type: 'application/pdf' });
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

/** Procura uma cópia aberta do artigo (OpenAlex já gravado, depois Unpaywall) e tenta baixar. */
export async function findPdf(item: Pick<Item, 'doi' | 'title' | 'openAccess'> & { url?: string }, mailto = ''): Promise<FindPdfResult> {
  const name = (item.title || 'artigo').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').trim().slice(0, 80) + '.pdf';
  const pdfs: string[] = [];
  const pages: string[] = [];
  const add = (list: string[], u?: string | null) => {
    if (u && /^https?:\/\//i.test(u) && !list.includes(u)) list.push(u);
  };
  add(pdfs, item.openAccess?.pdfUrl);
  add(pages, item.openAccess?.url);
  const doi = (item.doi || '').trim();
  // arXiv costuma ser a única cópia aberta de preprints e permite baixar o PDF direto no navegador.
  const arxiv = /^10\.48550\/arxiv\.(.+)$/i.exec(doi) || /arxiv\.org\/(?:abs|pdf)\/([^?#]+)/i.exec(item.url || '');
  if (arxiv) {
    const id = arxiv[1].replace(/^arxiv\./i, '').replace(/\.pdf$/i, '');
    add(pdfs, `https://arxiv.org/pdf/${id}`);
    add(pages, `https://arxiv.org/abs/${id}`);
  }
  if (doi && !arxiv) {
    try {
      const email = mailto.trim() || 'kalim@users.noreply.github.com';
      const r = await fetch(`https://api.unpaywall.org/v2/${encodeURIComponent(doi)}?email=${encodeURIComponent(email)}`);
      if (r.ok) {
        const j = await r.json();
        const locs = [j.best_oa_location, ...(j.oa_locations || [])].filter(Boolean);
        for (const l of locs) add(pdfs, l.url_for_pdf);
        for (const l of locs) add(pages, l.url);
      }
    } catch {
      /* segue com o que já temos */
    }
  }
  for (const u of pdfs) {
    const file = await fetchPdfFile(u, name);
    if (file) return { file };
  }
  // Não deu para baixar daqui (muitos sites não permitem): devolve onde abrir.
  return { page: pdfs[0] || pages[0] || (doi ? `https://doi.org/${doi}` : undefined) };
}
