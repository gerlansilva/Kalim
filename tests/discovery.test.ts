import { describe, expect, it } from 'vitest';
import { internetTerm, plainQueryText } from '../src/lib/discovery';

describe('pesquisa unificada (biblioteca + internet)', () => {
  it('mantém o texto livre e frases entre aspas para a busca na internet', () => {
    expect(internetTerm('bibliometria gestão')).toBe('bibliometria gestão');
    expect(internetTerm('"redes sociais" inovação')).toBe('redes sociais inovação');
    expect(internetTerm('  ')).toBe('');
  });

  it('aproveita o valor de campos úteis e descarta filtros locais e negações', () => {
    expect(internetTerm('autor:zupic ano:2015 is:pdf')).toBe('zupic');
    expect(internetTerm('título:bibliometric tag:métodos -resenha')).toBe('bibliometric');
    expect(internetTerm('doi:10.1177/1094428114562629')).toBe('10.1177/1094428114562629');
    expect(internetTerm('is:pdf is:lido')).toBe('');
    expect(internetTerm('-excluir machine learning')).toBe('machine learning');
  });

  it('extrai o texto livre para ordenar resultados da biblioteca por relevância', () => {
    expect(plainQueryText('bibliometria autor:zupic is:pdf -rascunho')).toBe('bibliometria zupic');
    expect(plainQueryText('is:pdf')).toBe('');
  });
});
