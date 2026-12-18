import { afterEach, describe, expect, it, vi } from 'vitest';
import { findPdf } from '../src/lib/findpdf';

const pdfBytes = new Uint8Array(3000).fill(32);
pdfBytes.set([0x25, 0x50, 0x44, 0x46, 0x2d]);

afterEach(() => vi.unstubAllGlobals());

describe('buscar PDF', () => {
  it('baixa o PDF do Unpaywall quando o navegador deixa', async () => {
    vi.stubGlobal('fetch', vi.fn(async (u: string) => {
      if (u.includes('unpaywall')) return new Response(JSON.stringify({ best_oa_location: { url_for_pdf: 'https://oa.test/a.pdf', url: 'https://oa.test/p' } }));
      return new Response(pdfBytes);
    }));
    const r = await findPdf({ doi: '10.1/x', title: 'Um artigo' });
    expect(r.file?.name).toBe('Um artigo.pdf');
  });
  it('devolve a página para abrir à mão quando o download falha', async () => {
    vi.stubGlobal('fetch', vi.fn(async (u: string) => {
      if (u.includes('unpaywall')) return new Response(JSON.stringify({ best_oa_location: { url_for_pdf: 'https://oa.test/a.pdf' } }));
      throw new TypeError('CORS');
    }));
    const r = await findPdf({ doi: '10.1/x', title: 'T' });
    expect(r.file).toBeUndefined();
    expect(r.page).toBe('https://oa.test/a.pdf');
  });
  it('baixa direto do arXiv quando o DOI é do arXiv', async () => {
    const fetchMock = vi.fn(async (u: string) => {
      if (u.startsWith('https://arxiv.org/pdf/1706.03762')) return new Response(pdfBytes);
      throw new TypeError('não deveria consultar Unpaywall');
    });
    vi.stubGlobal('fetch', fetchMock);
    const r = await findPdf({ doi: '10.48550/arXiv.1706.03762', title: 'Attention Is All You Need' });
    expect(r.file?.name).toBe('Attention Is All You Need.pdf');
    expect(fetchMock).toHaveBeenCalledWith('https://arxiv.org/pdf/1706.03762', expect.anything());
  });
  it('sem PDF aberto cai no DOI', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
    expect((await findPdf({ doi: '10.1/x', title: 'T' })).page).toBe('https://doi.org/10.1/x');
  });
});
