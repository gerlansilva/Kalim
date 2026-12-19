import type { Author, Item } from '../types';
import {
  authorFamily,
  authorGiven,
  cleanText,
  countryName,
  makeAuthor,
  normalizeTitle,
  splitFullName,
  uniqueStrings,
} from './util';

/** Campos que funcionam como tags e podem ser renomeados em toda a biblioteca. */
export type RenameKind = 'author' | 'keyword' | 'tag' | 'institution' | 'country';

const KIND_FIELD: Record<RenameKind, string> = {
  author: 'autor',
  keyword: 'kw',
  tag: 'tag',
  institution: 'ies',
  country: 'pais',
};

/** Nome do campo de busca correspondente à tag (ex.: autor:"Silva, G."). */
export function renameSearchField(kind: RenameKind): string {
  return KIND_FIELD[kind];
}

/** Texto do autor como ele aparece nas tags ("Sobrenome, Nome" ou o nome completo). */
export function authorLabel(a: Author): string {
  const family = cleanText(a.family || '');
  const given = cleanText(a.given || '');
  if (family && given) return `${family}, ${given}`;
  return cleanText(a.name) || family || given;
}

export function authorKey(label: string): string {
  return normalizeTitle(label);
}

/** Interpreta uma linha de autor ("Sobrenome, Nome" ou "Nome Sobrenome"). */
export function parseAuthorLabel(label: string): Author | null {
  const line = cleanText(label);
  if (!line) return null;
  if (line.includes(',')) {
    const [family, ...rest] = line.split(',');
    return makeAuthor(line, rest.join(',').trim(), family.trim());
  }
  const sp = splitFullName(line);
  return makeAuthor(line, sp.given, sp.family);
}

function copyDetails(target: Author, source: Author): Author {
  const out: Author = { ...target };
  if (!out.institutions?.length && source.institutions?.length) out.institutions = [...source.institutions];
  if (!out.countries?.length && source.countries?.length) out.countries = [...source.countries];
  if (!out.affiliations?.length && source.affiliations?.length) out.affiliations = [...source.affiliations];
  return out;
}

function mergeAuthorPair(a: Author, b: Author): Author {
  const out: Author = { ...a };
  const institutions = uniqueStrings([...(a.institutions ?? []), ...(b.institutions ?? [])]);
  const countries = uniqueStrings([...(a.countries ?? []), ...(b.countries ?? [])]);
  const affiliations = uniqueStrings([...(a.affiliations ?? []), ...(b.affiliations ?? [])]);
  if (institutions.length) out.institutions = institutions;
  if (countries.length) out.countries = countries;
  if (affiliations.length) out.affiliations = affiliations;
  return out;
}

/** Chave aproximada para casar o mesmo autor entre fontes (sobrenome + inicial do nome). */
export function authorMatchKey(a: Author): string {
  const family = normalizeTitle(authorFamily(a));
  const given = normalizeTitle(authorGiven(a));
  if (family) return `${family}|${given ? given[0] : ''}`;
  return normalizeTitle(a.name);
}

/**
 * Mantém IES, país e vínculos de autores que continuam na lista depois de editar os nomes
 * (texto de autores, renomear, importar). Casa pelo nome completo e, se preciso, sobrenome + inicial.
 */
export function preserveAuthorDetails(next: Author[], previous: Author[]): Author[] {
  if (!next.length || !previous.length) return next;
  const byLabel = new Map<string, Author>();
  const byKey = new Map<string, Author>();
  for (const p of previous) {
    byLabel.set(authorKey(authorLabel(p)), p);
    const k = authorMatchKey(p);
    if (k && !byKey.has(k)) byKey.set(k, p);
  }
  return next.map((a) => {
    const p = byLabel.get(authorKey(authorLabel(a))) ?? byLabel.get(authorKey(a.name)) ?? byKey.get(authorMatchKey(a));
    return p ? copyDetails(a, p) : a;
  });
}

/**
 * Junta autores de fontes diferentes (ex.: nomes da Crossref + IES/país do OpenAlex + edição
 * anterior do usuário), preenchendo só o que o autor principal ainda não tem.
 */
export function mergeAuthorDetails(primary: Author[], secondary: Author[] = [], existing: Author[] = []): Author[] {
  const index = (list: Author[]) => {
    const byLabel = new Map<string, Author>();
    const byKey = new Map<string, Author>();
    for (const a of list) {
      byLabel.set(authorKey(authorLabel(a)), a);
      byLabel.set(authorKey(a.name), a);
      const k = authorMatchKey(a);
      if (k && !byKey.has(k)) byKey.set(k, a);
    }
    return { byLabel, byKey };
  };
  const find = (a: Author, idx: ReturnType<typeof index>) =>
    idx.byLabel.get(authorKey(authorLabel(a))) ?? idx.byLabel.get(authorKey(a.name)) ?? idx.byKey.get(authorMatchKey(a));
  const sec = index(secondary);
  const old = index(existing);
  return primary.map((a) => {
    let out = a;
    const s = find(a, sec);
    if (s) out = copyDetails(out, s);
    const e = find(a, old);
    if (e) out = copyDetails(out, e);
    return out;
  });
}

/** Substitui um valor numa lista (sem diferenciar caixa/acentos), sem duplicar. */
export function renameListValue(list: string[] | undefined, from: string, to: string): { list: string[]; changed: boolean } {
  const current = list ?? [];
  const fromKey = normalizeTitle(from);
  const toText = cleanText(to);
  let changed = false;
  const out = current.map((v) => {
    if (normalizeTitle(v) === fromKey) {
      changed = true;
      return toText;
    }
    return v;
  });
  return { list: changed ? uniqueStrings(out) : current, changed };
}

function normalizeCountryValue(value: string): string {
  const v = cleanText(value);
  return /^[a-z]{2}$/i.test(v) ? v.toUpperCase() : v;
}

function renameCountryList(list: string[] | undefined, from: string, to: string): { list: string[]; changed: boolean } {
  const current = list ?? [];
  const fromKey = normalizeTitle(from);
  const toText = normalizeCountryValue(to);
  let changed = false;
  const out = current.map((v) => {
    if (normalizeTitle(v) === fromKey || normalizeTitle(countryName(v)) === fromKey) {
      changed = true;
      return toText;
    }
    return v;
  });
  return { list: changed ? uniqueStrings(out) : current, changed };
}

function pushAuthor(out: Author[], a: Author): void {
  const key = authorKey(authorLabel(a));
  const idx = out.findIndex((x) => authorKey(authorLabel(x)) === key);
  if (idx >= 0) out[idx] = mergeAuthorPair(out[idx], a);
  else out.push(a);
}

/**
 * Renomeia um autor, palavra-chave, tag, IES ou país em todos os itens da biblioteca.
 * Autores mantêm IES/país/vínculos; se o novo nome já existir no mesmo item, os dois viram um.
 */
export function renameLibraryValue(items: Item[], kind: RenameKind, from: string, to: string): Item[] {
  const fromText = cleanText(from);
  const toText = cleanText(to);
  if (!fromText || !toText || fromText === toText) return items;

  if (kind === 'author') {
    const fromKey = authorKey(fromText);
    const parsed = parseAuthorLabel(toText);
    if (!parsed) return items;
    return items.map((it) => {
      let changed = false;
      const out: Author[] = [];
      for (const a of it.authors ?? []) {
        const hit = authorKey(authorLabel(a)) === fromKey || authorKey(a.name) === fromKey;
        if (!hit) {
          pushAuthor(out, a);
          continue;
        }
        changed = true;
        // Preserva os detalhes (IES, país, vínculos) do autor renomeado.
        pushAuthor(out, copyDetails({ ...parsed }, a));
      }
      return changed ? { ...it, authors: out } : it;
    });
  }

  if (kind === 'keyword' || kind === 'tag') {
    const prop = kind === 'keyword' ? 'keywords' : 'tags';
    return items.map((it) => {
      const res = renameListValue(it[prop], fromText, toText);
      return res.changed ? { ...it, [prop]: res.list } : it;
    });
  }

  if (kind === 'institution') {
    return items.map((it) => {
      const top = renameListValue(it.institutions, fromText, toText);
      let authorsChanged = false;
      const authors = (it.authors ?? []).map((a) => {
        const r = renameListValue(a.institutions, fromText, toText);
        if (!r.changed) return a;
        authorsChanged = true;
        return { ...a, institutions: r.list };
      });
      if (!top.changed && !authorsChanged) return it;
      return {
        ...it,
        ...(top.changed ? { institutions: top.list } : {}),
        ...(authorsChanged ? { authors } : {}),
      };
    });
  }

  // country
  return items.map((it) => {
    const top = renameCountryList(it.countries, fromText, toText);
    let authorsChanged = false;
    const authors = (it.authors ?? []).map((a) => {
      const r = renameCountryList(a.countries, fromText, toText);
      if (!r.changed) return a;
      authorsChanged = true;
      return { ...a, countries: r.list };
    });
    if (!top.changed && !authorsChanged) return it;
    return {
      ...it,
      ...(top.changed ? { countries: top.list } : {}),
      ...(authorsChanged ? { authors } : {}),
    };
  });
}
