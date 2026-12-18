import { describe, it, expect } from 'vitest';
import { parseArticle, splitReferences } from '../src/lib/pdfparse';

const L = (text: string, size = 10, page = 1, y = 0) => ({ text, size, page, y });

describe('parseArticle', () => {
  it('lê título, autores, resumo, palavras-chave e referências', () => {
    const r = parseArticle([
      L('A study of networks', 17),
      L('Ana Souza, Bruno Lima', 12),
      L('Abstract', 11),
      L('We map the field of statistics education over two decades using network analysis methods today.'),
      L('Keywords: networks; education; statistics'),
      L('1 Introduction', 12),
      L('Texto.'),
      L('References', 12, 2),
      L('[1] Newman, M. E. J. The structure of scientific collaboration networks. PNAS, 2001.', 10, 2),
      L('[2] Batanero, C. Didáctica de la estadística. Granada: Universidad de Granada, 2001.', 10, 2),
    ]);
    expect(r.title).toBe('A study of networks');
    expect(r.authors).toEqual(['Ana Souza', 'Bruno Lima']);
    expect(r.abstract).toMatch(/^We map the field/);
    expect(r.keywords).toEqual(['networks', 'education', 'statistics']);
    expect(r.references).toHaveLength(2);
  });
  it('separa referências sem numeração', () => {
    const refs = splitReferences([
      'BATANERO, C. Didáctica de la estadística. Granada: Universidad de Granada, 2001.',
      'LOPES, C. E. A probabilidade e a estatística no ensino fundamental. Campinas, 1998.',
    ]);
    expect(refs).toHaveLength(2);
  });
});

describe('referências com ruído', () => {
  it('troca o traço pelo autor anterior e ignora números de página', () => {
    const lines = [
      L('Título do artigo', 17), L('Resumo', 11), L('Este estudo mapeia as redes de coautoria nos anais do evento entre dois mil e vinte.'),
      L('Referências', 12, 2),
      L('LOPES, C. E. A probabilidade no ensino fundamental. Campinas: Mercado de Letras, 1998.', 10, 2),
      L('12', 10, 2),
      L('______. Educação estatística e a formação de professores. Revista Zetetiké, v. 8, n. 1, p. 10-20, 2003.', 10, 2),
    ];
    const r = parseArticle(lines);
    expect(r.references).toHaveLength(2);
    expect(r.references[1]).toMatch(/^LOPES, C\. E\. Educação estatística/);
  });
});

describe('artigo de evento', () => {
  const L = (text: string, page = 1) => ({ text, size: 10, page, y: 0 });
  it('acha o título "REFERÊNCIAS BIBLIOGRÁFICAS" e separa referências em ABNT com sobrenome em maiúsculas', () => {
    const lines = [
      L('Um trabalho de evento', 1),
      L('REFERÊNCIAS BIBLIOGRÁFICAS', 2),
      L('LOPES, Celi Espasandin. O ensino da estatística na educação básica. Cadernos Cedes, v. 28, p. 57-73, 2008.', 2),
      L('DE SOUZA, Maria Aparecida; SILVA, João. Redes sociais na pesquisa em educação matemática. Revista X, 2014.', 2),
      L('BATANERO, Carmen. Didáctica de la estadística. Granada: Universidad de Granada, 2001.', 2),
    ];
    const r = parseArticle(lines);
    expect(r.references).toHaveLength(3);
    expect(r.references[1]).toMatch(/^DE SOUZA/);
  });
  it('separa palavras-chave coladas ao resumo', () => {
    const lines = [
      L('Título do trabalho de evento', 1),
      L('Resumo: Este trabalho analisa redes de coautoria. Palavras-chave: Redes; Coautoria; Evento.', 1),
    ];
    const r = parseArticle(lines);
    expect(r.abstract).not.toMatch(/Palavras/i);
    expect(r.keywords).toEqual(['Redes', 'Coautoria', 'Evento']);
  });
});
