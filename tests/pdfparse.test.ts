import { describe, it, expect } from 'vitest';
import { isReferenceHeading, normalizePdfText, parseArticle, splitReferences } from '../src/lib/pdfparse';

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
  it('reconhece títulos de referências com acentos quebrados e letras espaçadas (LaTeX/InDesign)', () => {
    expect(isReferenceHeading('Referˆ encias')).toBe(true);
    expect(isReferenceHeading('7. REFERÊNCIAS BIBLIOGRÁFICAS')).toBe(true);
    expect(isReferenceHeading('R E F E R E N C I A S')).toBe(true);
    expect(isReferenceHeading('Bibliografía consultada')).toBe(true);
    expect(isReferenceHeading('Referências ........ 45')).toBe(false);
    expect(isReferenceHeading('veja as referências do estudo')).toBe(false);
  });
  it('corrige acentos separados das letras e mantém o espaço entre palavras', () => {
    expect(normalizePdfText('An´ alise Bibliom´ etrica')).toBe('Análise Bibliométrica');
    expect(normalizePdfText('Referˆ encias')).toBe('Referências');
    expect(normalizePdfText('colaborac ¸ ˜ ao')).toBe('colaboração');
    expect(normalizePdfText('cient´ ` ıficas')).toBe('científicas');
    expect(normalizePdfText('da ´ area')).toBe('da área');
  });
  it('lê referências de PDF com acentos quebrados, autor–ano corporativo e URL sem ponto final', () => {
    const R = (text: string, page: number) => ({ text, size: 12, page, y: 0 });
    const lines = [
      R('Com Quem Colaboras?', 1),
      R('Referˆ encias', 11),
      R('Bordin, A. S., Gonc ¸alves, A. L., and Todesco, J. L. (2014). An´ alise da colaborac ¸ ˜ ao', 11),
      R('cient´ ıfica. Perspectivas em Ciˆ encia da Informac ¸ ˜ ao , 19:37–52.', 11),
      R('CESC (2024). Comiss˜ ao especial em sistemas colaborativos. Acesso em: 10 fev. 2025.', 11),
      R('Melo Ribeiro, H. C. (2017). Bibliometria: quinze anos de an´ alise. Biblios , (69):1–20.', 12),
      R('Universidade Federal do Rio Grande. (2024). N´ ucleo de Educac ¸ ˜ ao Estat´ ıstica.', 12),
      R('https://imef.furg.br/nee', 12),
      R('Zawacki-Richter, O., Kerres, M., & McGreal, R. (2020). Systematic Reviews in Educational Research. Springer.', 12),
    ];
    const r = parseArticle(lines);
    expect(r.references).toHaveLength(5);
    expect(r.references[0]).toContain('Análise da colaboração científica');
    expect(r.references[1]).toMatch(/^CESC \(2024\)/);
    expect(r.references[2]).toMatch(/^Melo Ribeiro, H\. C\./);
    expect(r.references[3]).toContain('https://imef.furg.br/nee');
    expect(r.references[4]).toMatch(/^Zawacki-Richter/);
    expect(r.referencePages).toEqual([11, 11, 12, 12, 12]);
  });
  it('mantém linhas curtas de referência repetidas em páginas diferentes e para no título do apêndice', () => {
    const Lin = (text: string, size: number, page: number) => ({ text, size, page, y: 0 });
    const lines = [
      Lin('A study of networks', 17, 1),
      Lin('References', 12, 10),
      Lin('[1] Jimmy Lei Ba, Jamie Ryan Kiros, and Geoffrey E Hinton. Layer normalization. arXiv preprint', 10, 10),
      Lin('arXiv:1607.06450 , 2016.', 10, 10),
      Lin('[2] Francois Chollet. Xception: Deep learning with depthwise separable convolutions. arXiv', 10, 11),
      Lin('preprint arXiv:1610.02357 , 2016.', 10, 11),
      Lin('[3] Jonas Gehring, Michael Auli, David Grangier, Denis Yarats, and Yann N. Dauphin. Convolutional', 10, 12),
      Lin('sequence to sequence learning. arXiv preprint arXiv:1705.03122v2 , 2017.', 10, 12),
      Lin('Attention Visualizations', 12, 13),
      Lin('It is in this spirit that a majority of American governments have passed new laws since 2009.', 7.8, 13),
    ];
    const r = parseArticle(lines);
    expect(r.references).toHaveLength(3);
    expect(r.references[0]).toContain('arXiv:1607.06450');
    expect(r.references[1]).toContain('arXiv:1610.02357');
    expect(r.references[2]).toContain('arXiv:1705.03122v2');
    expect(r.references.join(' ')).not.toContain('Attention Visualizations');
    expect(r.referencePages).toEqual([10, 11, 12]);
  });
  it('reconhece "Referências e bibliografia", variações de título e ignora cabeçalho repetido com número de página', () => {
    expect(isReferenceHeading('Referências e bibliografia')).toBe(true);
    expect(isReferenceHeading('Referências consultadas')).toBe(true);
    expect(isReferenceHeading('Bibliografia recomendada')).toBe(true);
    expect(isReferenceHeading('VII. References and Notes')).toBe(true);
    expect(isReferenceHeading('Notes and References')).toBe(true);
    const Lin = (text: string, size: number, page: number) => ({ text, size, page, y: 0 });
    const lines = [
      Lin('A study of networks', 17, 1),
      Lin('Uma revisão crítica da tendência no Brasil 8', 10, 8),
      Lin('Referências e bibliografia', 12, 8),
      Lin('Ferreira, J. P. (2010). Aprendizagem, Investigação Matemática e Tecnologias. UFMG/FaE. 115 f., enc, il.', 10, 8),
      Lin('Uma revisão crítica da tendência no Brasil 9', 10, 9),
      Lin('Ponte. J. P. A educação matemática em Portugal. Quadrante, 2 (2), 95-126.', 10, 9),
      Lin('Ponte, J. P., Brocardo, J., & Oliveira, H. (2006). Investigações Matemáticas na sala de Aula. Autentica.', 10, 9),
      Lin('Uma revisão crítica da tendência no Brasil 10', 10, 10),
    ];
    const r = parseArticle(lines);
    expect(r.references).toHaveLength(3);
    expect(r.references[0]).toMatch(/^Ferreira, J\. P\./);
    expect(r.references[0]).not.toContain('Uma revisão');
    expect(r.references[1]).toMatch(/^Ponte\. J\. P\./);
    expect(r.references[2]).toMatch(/^Ponte, J\. P\./);
    expect(r.referencePages).toEqual([8, 9, 9]);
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
