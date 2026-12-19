/** Citações no texto ("Lopes, 2003", "Silva e Pessoa (2015)") ligadas à lista de referências. */

export interface InTextCitation {
  start: number;
  end: number;
  surname: string;
  year: string;
}

const NAME = "[A-ZÀ-Ý][\\p{L}'’-]+";
const YEAR = '(?:1[5-9]\\d\\d|20\\d\\d)[a-z]?';

/** Remove acentos, caixa e pontuação para comparar sobrenomes. */
export function foldName(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Acha citações dentro de um trecho de texto, com as posições de cada uma. */
export function findCitations(text: string): InTextCitation[] {
  const out: InTextCitation[] = [];
  // Parentética: (Lopes, 2003; Batanero e Godino, 2005)
  const paren = /\(([^()]{3,260})\)/g;
  let m: RegExpExecArray | null;
  while ((m = paren.exec(text))) {
    const inner = m[1];
    if (!new RegExp(YEAR).test(inner)) continue;
    const base = m.index + 1;
    let off = 0;
    for (const part of inner.split(';')) {
      const lead = part.length - part.trimStart().length;
      const p = part.trim();
      const pm = new RegExp(`^(?:cf\\.?\\s+|ver\\s+|apud\\s+|see\\s+)?(${NAME})(?:[^()]*?)[,\\s]\\s*(${YEAR})\\b`, 'u').exec(p);
      if (pm) {
        const start = base + off + lead;
        out.push({ start, end: start + p.length, surname: pm[1], year: pm[2] });
      }
      off += part.length + 1;
    }
  }
  // Narrativa: Silva e Pessoa (2015)
  const narr = new RegExp(`(${NAME})(?: et al\\.?| (?:e|and|y|&) ${NAME})*\\s*\\((${YEAR})\\)`, 'gu');
  while ((m = narr.exec(text))) {
    const start = m.index;
    const end = start + m[0].length;
    if (!out.some((c) => start < c.end && end > c.start)) out.push({ start, end, surname: m[1], year: m[2] });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Índice da referência que corresponde ao sobrenome e ano, ou -1. */
export function resolveCitation(refs: string[], surname: string, year: string): number {
  const s = foldName(surname);
  const y = year.slice(0, 4);
  if (!s) return -1;
  for (let i = 0; i < refs.length; i++) {
    const head = foldName(refs[i].slice(0, 90));
    if (!refs[i].includes(y)) continue;
    // "LOPES, Celi" / "Lopes, C." / "C. Lopes" -> o sobrenome aparece no começo da lista de autores
    const firstAuthor = foldName(refs[i].split(/[;.]\s|\s\(|\d{4}/)[0] ?? '');
    if (head.startsWith(s + ' ') || head === s || firstAuthor.split(' ')[0] === s || firstAuthor.endsWith(' ' + s)) return i;
  }
  return -1;
}
