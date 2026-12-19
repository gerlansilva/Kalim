import { describe, expect, it } from 'vitest';
import {
  deleteFolderInLibrary,
  folderParent,
  folderRenameTarget,
  normalizeFolderName,
  renameFolderInLibrary,
} from '../src/lib/folders';
import type { Item, Library } from '../src/types';

function item(id: string, collections: string[]): Item {
  return {
    id,
    itemType: 'journalArticle',
    title: id,
    authors: [],
    year: null,
    keywords: [],
    keywordsPlus: [],
    concepts: [],
    subjects: [],
    topics: [],
    references: [],
    referencedWorks: [],
    affiliations: [],
    institutions: [],
    countries: [],
    citedByCount: null,
    referenceCount: null,
    tags: [],
    notes: '',
    attachments: [],
    created: '2026-01-01T00:00:00.000Z',
    modified: '2026-01-01T00:00:00.000Z',
    collections,
  };
}

function library(): Library {
  return {
    version: 1,
    revision: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
    items: [item('a', ['Revisão']), item('b', ['Revisão/Livros', 'Outra']), item('c', ['Outra'])],
    folders: ['Revisão', 'Revisão/Livros', 'Outra'],
  };
}

describe('pastas', () => {
  it('normaliza nomes e calcula o destino', () => {
    expect(normalizeFolderName('  Tese / 2026  ')).toBe('Tese - 2026');
    expect(folderParent('Revisão/Livros')).toBe('Revisão');
    expect(folderParent('Revisão')).toBe('');
    expect(folderRenameTarget('Revisão/Livros', 'Artigos')).toBe('Revisão/Artigos');
    expect(folderRenameTarget('Revisão', 'Revisão')).toBeNull();
    expect(folderRenameTarget('Revisão', '  ')).toBeNull();
  });

  it('renomeia a pasta e suas subpastas mantendo os itens', () => {
    const stamp = '2026-02-02T00:00:00.000Z';
    const next = renameFolderInLibrary(library(), 'Revisão', 'Tese', stamp)!;
    expect(next.folders).toEqual(['Outra', 'Tese', 'Tese/Livros']);
    expect(next.items.map((it) => it.collections)).toEqual([['Tese'], ['Tese/Livros', 'Outra'], ['Outra']]);
    expect(next.items[0].modified).toBe(stamp);
    expect(next.items[2].modified).toBe('2026-01-01T00:00:00.000Z');
    expect(library().folders).toEqual(['Revisão', 'Revisão/Livros', 'Outra']);
  });

  it('exclui a pasta e as subpastas sem apagar os itens', () => {
    const stamp = '2026-03-03T00:00:00.000Z';
    const next = deleteFolderInLibrary(library(), 'Revisão', stamp)!;
    expect(next.folders).toEqual(['Outra']);
    expect(next.items.map((it) => it.id)).toEqual(['a', 'b', 'c']);
    expect(next.items.map((it) => it.collections)).toEqual([[], ['Outra'], ['Outra']]);
    expect(next.items[1].modified).toBe(stamp);
    expect(deleteFolderInLibrary(library(), 'Inexistente', stamp)).toBeNull();
  });
});
