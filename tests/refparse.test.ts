import { describe, it, expect } from 'vitest';
import { parseReference, toScopusReference } from '../src/lib/refparse';

describe('parseReference', () => {
  it('ABNT de artigo', () => {
    const r = parseReference('NEWMAN, M. E. J. The structure of scientific collaboration networks. Proceedings of the National Academy of Sciences, v. 98, n. 2, p. 404-409, 2001.');
    expect(r.authors).toEqual(['Newman M.E.J.']);
    expect(r.year).toBe(2001);
    expect(r.title).toBe('The structure of scientific collaboration networks');
    expect(r.volume).toBe('98');
    expect(r.pages).toBe('404-409');
    expect(r.source).toMatch(/Proceedings of the National Academy/);
  });
  it('APA de artigo', () => {
    const r = parseReference('Aria, M., & Cuccurullo, C. (2017). bibliometrix: An R-tool for comprehensive science mapping analysis. Journal of Informetrics, 11(4), 959–975. https://doi.org/10.1016/j.joi.2017.08.007');
    expect(r.authors).toEqual(['Aria M.', 'Cuccurullo C.']);
    expect(r.year).toBe(2017);
    expect(r.source).toBe('Journal of Informetrics');
    expect(r.volume).toBe('11');
    expect(r.issue).toBe('4');
    expect(r.pages).toBe('959-975');
    expect(r.doi).toBe('10.1016/j.joi.2017.08.007');
  });
  it('Scopus', () => {
    expect(toScopusReference('Aria, M., & Cuccurullo, C. (2017). bibliometrix: An R-tool. Journal of Informetrics, 11(4), 959–975.')).toBe(
      'Aria M., Cuccurullo C., bibliometrix: An R-tool, Journal of Informetrics, 11, 4, pp. 959-975, (2017)',
    );
  });
  it('mantém o texto quando não entende', () => {
    expect(toScopusReference('Lei 9.394; de 1996')).toBe('Lei 9.394, de 1996');
  });
});
