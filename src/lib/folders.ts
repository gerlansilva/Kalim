import type { FolderFichamento, Library } from '../types';
import { uniqueStrings } from './util';

/** Limpa o nome de uma pasta: sem barras, sem espaços nas pontas. */
export function normalizeFolderName(raw: string): string {
  return raw.trim().replace(/[\\/]+/g, '-').replace(/\s+/g, ' ').replace(/^-+|-+$/g, '');
}

export function folderParent(path: string): string {
  const i = path.lastIndexOf('/');
  return i >= 0 ? path.slice(0, i) : '';
}

/** Novo caminho de uma pasta renomeada (null quando vazio ou igual ao atual). */
export function folderRenameTarget(path: string, rawName: string): string | null {
  if (!path) return null;
  const name = normalizeFolderName(rawName);
  if (!name) return null;
  const parent = folderParent(path);
  const next = parent ? `${parent}/${name}` : name;
  return next === path ? null : next;
}

/** Troca o prefixo `from` por `to` em um caminho de pasta (inclui subpastas). */
export function replaceFolderPrefix(path: string, from: string, to: string): string {
  if (path === from) return to;
  if (path.startsWith(from + '/')) return to + path.slice(from.length);
  return path;
}

function isInside(path: string, folder: string): boolean {
  return path === folder || path.startsWith(folder + '/');
}

export function renameFolderInLibrary(library: Library, path: string, rawName: string, stamp: string): Library | null {
  const target = folderRenameTarget(path, rawName);
  if (!target) return null;
  const all = new Set<string>();
  for (const f of library.folders ?? []) all.add(f);
  for (const it of library.items) for (const c of it.collections ?? []) all.add(c);
  const folders = Array.from(new Set(Array.from(all, (f) => replaceFolderPrefix(f, path, target)))).sort((a, b) =>
    a.localeCompare(b, 'pt-BR'),
  );
  const items = library.items.map((it) => {
    const cols = it.collections ?? [];
    if (!cols.some((c) => isInside(c, path))) return it;
    const next = uniqueStrings(cols.map((c) => replaceFolderPrefix(c, path, target)));
    return { ...it, collections: next, modified: stamp };
  });
  let fichamentos: Record<string, FolderFichamento> | undefined;
  if (library.fichamentos) {
    const mapped: Record<string, FolderFichamento> = {};
    for (const [key, value] of Object.entries(library.fichamentos)) {
      mapped[replaceFolderPrefix(key, path, target)] = value;
    }
    fichamentos = mapped;
  }
  return fichamentos ? { ...library, folders, items, fichamentos } : { ...library, folders, items };
}

export function deleteFolderInLibrary(library: Library, path: string, stamp: string): Library | null {
  if (!path) return null;
  const folders = (library.folders ?? []).filter((f) => !isInside(f, path));
  let touched = folders.length !== (library.folders ?? []).length;
  const items = library.items.map((it) => {
    const cols = it.collections ?? [];
    if (!cols.some((c) => isInside(c, path))) return it;
    touched = true;
    return { ...it, collections: cols.filter((c) => !isInside(c, path)), modified: stamp };
  });
  let fichamentos: Record<string, FolderFichamento> | undefined;
  let fichamentosChanged = false;
  if (library.fichamentos) {
    const kept: Record<string, FolderFichamento> = {};
    for (const [key, value] of Object.entries(library.fichamentos)) {
      if (isInside(key, path)) fichamentosChanged = true;
      else kept[key] = value;
    }
    if (fichamentosChanged && Object.keys(kept).length) fichamentos = kept;
  }
  if (!touched && !fichamentosChanged) return null;
  if (fichamentosChanged) {
    if (fichamentos) return { ...library, folders, items, fichamentos };
    const { fichamentos: _removed, ...rest } = library;
    return { ...rest, folders, items };
  }
  return { ...library, folders, items };
}
