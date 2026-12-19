import { describe, expect, it } from 'vitest';
import { findCitations, resolveCitation } from '../src/lib/citelinks';

const refs = [
  'LOPES, Celi Espasandin. O ensino da estatística. São Paulo, 2003.',
  'BATANERO, Carmen; GODINO, Juan. Didáctica de la estadística. Granada, 2005.',
  'SILVA, João; PESSOA, Cristiane. Combinatória nos livros. Recife, 2015.',
];

describe('citações no texto', () => {
  it('acha parentéticas e narrativas', () => {
    const t = 'Como mostram (Lopes, 2003; Batanero e Godino, 2005) e Silva e Pessoa (2015), isso vale.';
    const c = findCitations(t);
    expect(c.map((x) => [x.surname, x.year])).toEqual([['Lopes', '2003'], ['Batanero', '2005'], ['Silva', '2015']]);
    expect(t.slice(c[0].start, c[0].end)).toBe('Lopes, 2003');
  });
  it('liga a citação à referência', () => {
    expect(resolveCitation(refs, 'Lopes', '2003')).toBe(0);
    expect(resolveCitation(refs, 'Batanero', '2005')).toBe(1);
    expect(resolveCitation(refs, 'Silva', '2015')).toBe(2);
    expect(resolveCitation(refs, 'Lopes', '1999')).toBe(-1);
  });
});
