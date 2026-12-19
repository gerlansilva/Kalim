import { cleanText, makeAuthor } from './util';

export type SearchScope = 'articles' | 'books';

export interface ParsedSearchQuery {
  /** Termos livres que vão para a busca textual. */
  free: string;
  title?: string;
  author?: string;
  year?: string;
}

const FIELD_RE = /(^|\s)(title|título|titulo|author|autor|year|ano):(?:"([^"]*)"|(\S+))/gi;

/** Separa campos no estilo do Paperpile (title:, author:, year:) do texto livre. */
export function parseSearchQuery(raw: string): ParsedSearchQuery {
  const input = cleanText(raw);
  const found: Record<'title' | 'author' | 'year', string[]> = { title: [], author: [], year: [] };
  const rest = input.replace(FIELD_RE, (m, _sp, key: string, quoted?: string, bare?: string) => {
    const value = cleanText(quoted ?? bare ?? '');
    const k = key.toLowerCase();
    const field = k === 'title' || k === 'título' || k === 'titulo' ? 'title' : k === 'author' || k === 'autor' ? 'author' : 'year';
    if (!value) return ' ';
    if (field === 'year' && !/^\d{4}$/.test(value)) return m;
    found[field].push(value);
    return ' ';
  });
  const year = found.year.find((y) => /^\d{4}$/.test(y));
  const free = cleanText(rest);
  return {
    free,
    title: found.title.length ? found.title.join(' ') : undefined,
    author: found.author.length ? found.author.join(' ') : undefined,
    year,
  };
}

export interface HighlightSegment {
  text: string;
  hit: boolean;
}

/** Divide o texto em trechos destacados e normais conforme os termos da busca. */
export function highlightSegments(text: string, rawQuery: string): HighlightSegment[] {
  if (!text) return [];
  const { free } = parseSearchQuery(rawQuery);
  const terms = Array.from(
    new Set(
      free
        .split(/\s+/)
        .map((t) => cleanText(t.replace(/^["']|["']$/g, '')))
        .filter((t) => t.length >= 2),
    ),
  )
    .sort((a, b) => b.length - a.length)
    .slice(0, 10);
  if (!terms.length) return [{ text, hit: false }];
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(${terms.map(escape).join('|')})`, 'gi');
  const parts = text.split(re);
  const out: HighlightSegment[] = [];
  for (const part of parts) {
    if (!part) continue;
    out.push({ text: part, hit: terms.some((t) => t.toLowerCase() === part.toLowerCase()) });
  }
  return out;
}

/** "Zupic I, Čater T" — sobrenome + iniciais, como na lista do Paperpile. */
export function compactAuthors(names: string[], max = 5): string {
  const list = names.filter(Boolean);
  const shown = list.slice(0, max).map((name) => {
    const raw = name.trim();
    // Nome já no formato "Zupic I" ou "Zupic IJ".
    const already = /^(.+?)\s+([A-Z](?:\.?\s?[A-Z])*\.?)$/.exec(raw);
    if (already) return `${already[1]} ${already[2].replace(/[.\s]/g, '')}`;
    const a = makeAuthor(raw);
    const ini = (a.given || '')
      .split(/[\s\-.,]+/)
      .filter((p) => p && !/^(jr|sr|filho|neto|junior)$/i.test(p))
      .map((p) => p[0]?.toUpperCase() ?? '')
      .join('');
    return (a.family || raw) + (ini ? ' ' + ini : '');
  });
  return shown.join(', ') + (list.length > max ? ' et al.' : '');
}
