import type { AnnotationColor, Library } from '../types';

export const COLOR_ORDER: AnnotationColor[] = ['yellow', 'green', 'blue', 'pink', 'purple'];

export type CategoryNames = Record<AnnotationColor, string>;

export const DEFAULT_CATEGORY_NAMES: CategoryNames = {
  yellow: 'Objetivo',
  green: 'Método',
  blue: 'Resultados',
  pink: 'Limitações',
  purple: 'Definições',
};

/** Nome de cada cor, completando com os nomes padrão o que o usuário não definiu. */
export function categoryNames(categories?: Library['categories']): CategoryNames {
  const out = { ...DEFAULT_CATEGORY_NAMES };
  for (const c of COLOR_ORDER) {
    const v = String(categories?.[c] ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (v) out[c] = v;
  }
  return out;
}

/**
 * Bibliotecas antigas guardavam uma tag livre por trecho. Na primeira abertura,
 * cada cor recebe o nome da tag mais usada nela; o que não tinha tag fica com o nome padrão.
 */
export function migrateCategories(lib: Library): Library {
  if (lib.categories) return lib;
  const count: Record<string, Map<string, number>> = {};
  for (const it of lib.items ?? []) {
    for (const a of it.annotations ?? []) {
      const tag = String(a.tag || '').replace(/\s+/g, ' ').trim();
      if (!tag) continue;
      const m = (count[a.color] ??= new Map());
      m.set(tag, (m.get(tag) ?? 0) + 1);
    }
  }
  const categories: Library['categories'] = {};
  for (const c of COLOR_ORDER) {
    const m = count[c];
    if (!m) continue;
    categories[c] = [...m.entries()].sort((a, b) => b[1] - a[1])[0][0];
  }
  return { ...lib, categories };
}
