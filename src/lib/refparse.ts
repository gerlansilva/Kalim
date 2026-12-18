/** Divide uma referência (ABNT, APA, Vancouver) em campos, por regras fixas. */
export interface ParsedRef {
  raw: string;
  authors: string[]; // "Sobrenome I."
  year?: number;
  title?: string;
  source?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  doi?: string;
}

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const DOI_RE = /10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+/;

function initials(given: string): string {
  return given
    .split(/[\s.,]+/)
    .filter(Boolean)
    .map((p) => p[0].toUpperCase() + '.')
    .join('');
}

function parseAuthors(block: string): string[] {
  const b = clean(block.replace(/\bet al\.?/i, '').replace(/\s*&\s*/g, '; ').replace(/\s+and\s+/gi, '; '));
  const out: string[] = [];
  // ABNT: "SOBRENOME, N. N.; OUTRO, M." | APA: "Sobrenome, N., & Outro, M."
  const parts = b.includes(';') ? b.split(/\s*;\s*/) : b.split(/(?<=\.),\s+(?=\p{Lu}[\p{L}'’ -]+,)/u);
  for (const p of parts) {
    const m = /^([\p{L}'’ -]+?),\s*(.+)$/u.exec(p.trim().replace(/[,\s]+$/, ''));
    if (m) {
      const fam = m[1].trim().toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_x, a, c) => a + c.toUpperCase());
      out.push(`${fam} ${initials(m[2])}`.trim());
    }
  }
  return out;
}

export function parseReference(raw: string): ParsedRef {
  const text = clean(raw);
  const res: ParsedRef = { raw: text, authors: [] };
  const doi = DOI_RE.exec(text);
  if (doi) res.doi = doi[0].replace(/[.,;)]+$/, '');
  let body = text.replace(/https?:\/\/\S+/g, '').replace(/\bDOI:?\s*\S*/gi, '').replace(/Dispon[ií]vel em:?.*$/i, '').trim();

  // APA: Autores (2001). Título. Fonte, 98(2), 404–409.
  const apa = /^(.+?)\s*\((\d{4})[a-z]?\)\.?\s*(.+)$/.exec(body);
  if (apa && /,\s*\p{Lu}\./u.test(apa[1])) {
    res.authors = parseAuthors(apa[1]);
    res.year = Number(apa[2]);
    const rest = apa[3];
    const [title, ...src] = rest.split(/\.\s+(?=\p{Lu})/u);
    res.title = clean(title.replace(/\.$/, ''));
    const s = clean(src.join('. '));
    const sm = /^(.+?),\s*(\d+)(?:\((\d+)\))?,\s*([\d–-]+|e\d+)/.exec(s);
    if (sm) {
      res.source = clean(sm[1]);
      res.volume = sm[2];
      res.issue = sm[3];
      res.pages = sm[4].replace('–', '-');
    } else if (s) res.source = s.replace(/[.,]$/, '');
    return res;
  }

  // ABNT: SOBRENOME, N. Título. Fonte, v. 98, n. 2, p. 404-409, 2001.
  const abnt = /^((?:[\p{Lu}][\p{L}'’ -]+,\s*(?:\p{Lu}[\p{L}.\s]*?)(?:;\s*|\.\s+(?=\p{Lu}[^,.]{3,}[.:]|[^,]{15,})))+?)(.+)$/u.exec(body);
  const firstEnd = /^((?:\p{Lu}[\p{L}'’ -]+,\s*(?:\p{Lu}\.\s*)+(?:;\s*)?)+)\s*(.*)$/u.exec(body);
  if (firstEnd) {
    res.authors = parseAuthors(firstEnd[1].replace(/;\s*$/, ''));
    body = firstEnd[2];
  } else if (abnt) {
    res.authors = parseAuthors(abnt[1]);
    body = abnt[2];
  }
  const ym = /,?\s*\b(1[5-9]\d{2}|20[0-4]\d)[a-z]?\s*\.?\s*$/.exec(body) || /\b(1[5-9]\d{2}|20[0-4]\d)[a-z]?\b/.exec(body);
  if (ym) res.year = Number(ym[1]);
  const vol = /\bv\.\s*(\d+)/i.exec(body);
  const iss = /\bn\.\s*(\d+)/i.exec(body);
  const pg = /\bp\.\s*([\d]+(?:\s*[-–]\s*\d+)?)/i.exec(body);
  if (vol) res.volume = vol[1];
  if (iss) res.issue = iss[1];
  if (pg) res.pages = pg[1].replace(/\s*[–-]\s*/, '-');
  const segs = body.split(/\.\s+(?=\S)/);
  if (segs.length) res.title = clean(segs[0].replace(/\.$/, ''));
  if (segs[1]) {
    const src = clean(segs[1]).split(/,\s*(?:v\.|n\.|p\.|\d{4})/i)[0];
    if (vol || pg) res.source = clean(src.replace(/[.,]$/, ''));
  }
  return res;
}

/** Formato da coluna References do Scopus: "Sobrenome I., Título, Fonte, vol, pp. a-b, (ano)". */
export function toScopusReference(raw: string): string {
  const p = parseReference(raw);
  if (!p.authors.length || !p.title || !p.year) return clean(raw).replace(/;/g, ',');
  const parts = [p.authors.join(', '), p.title];
  if (p.source) parts.push(p.source);
  if (p.volume) parts.push(p.volume);
  if (p.issue) parts.push(p.issue);
  if (p.pages) parts.push('pp. ' + p.pages);
  parts.push(`(${p.year})`);
  return parts.join(', ').replace(/;/g, ',');
}
