import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Annotation, Attachment, Item, Library, Settings } from './types';
import { ConflictError } from './types';
import { AddModal } from './components/AddModal';
import { EmptyArt } from './components/EmptyArt';
import { Icon } from './components/Icon';
import { ItemDetail } from './components/ItemDetail';

// O leitor carrega o pdf.js sob demanda (fica fora do bundle inicial).
const PdfViewer = lazy(() => import('./components/PdfViewer').then((m) => ({ default: m.PdfViewer })));
import { MatrixView } from './components/MatrixView';
import { ReferencesView } from './components/ReferencesView';
import { ConflictModal, DeleteModal, ExportModal, SettingsModal } from './components/Modals';
import { buildMatrix, collectAnnotationTags } from './lib/matrix';
import { enrichItem, itemFromSearchResult, type EnrichSettings, type SearchResult } from './lib/enrich';
import {
  EXPORT_LABELS,
  downloadText,
  exportFilename,
  serializeExport,
  type ExportFormat,
} from './lib/exporters';
import { findDuplicate } from './lib/importers';
import {
  FACET_KEYS,
  FACET_LABELS,
  SEARCH_FIELDS,
  SEARCH_IS,
  facetCounts,
  matchesFacets,
  matchesQuery,
  type FacetKey,
} from './lib/search';
import { DemoStorage, GitHubStorage, emptyLibrary, type StorageAdapter } from './lib/storage';
import {
  canonicalPdfName,
  extractDoisFromText,
  formatAuthorsShort,
  formatDoiUrl,
  normalizeDoi,
  nowIso,
  tagColorIndex,
  uid,
  uniqueStrings,
} from './lib/util';

const SETTINGS_KEY = 'lsd_settings_v1';
const AUTOCONNECT_KEY = 'lsd_autoconnect_v1';

function loadSettings(): Settings {
  const defaults: Settings = {
    githubToken: '',
    githubOwner: '',
    githubRepo: '',
    githubBranch: 'main',
    githubPath: '',
    mailto: '',
    refLimit: 50,
  };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        githubToken: typeof parsed.githubToken === 'string' ? parsed.githubToken : '',
        githubOwner: typeof parsed.githubOwner === 'string' ? parsed.githubOwner : '',
        githubRepo: typeof parsed.githubRepo === 'string' ? parsed.githubRepo : '',
        githubBranch: typeof parsed.githubBranch === 'string' && parsed.githubBranch.trim() ? parsed.githubBranch : 'main',
        githubPath: typeof parsed.githubPath === 'string' ? parsed.githubPath : '',
        mailto: typeof parsed.mailto === 'string' ? parsed.mailto : '',
        refLimit: typeof parsed.refLimit === 'number' ? parsed.refLimit : 50,
      };
    }
  } catch {
    // ignora
  }
  return defaults;
}

type SortKey = 'added' | 'year' | 'citations' | 'title';
type CommitResult = 'ok' | 'skipped' | 'conflict' | 'error';
type ExportScope = 'filtered' | 'all' | 'selected';

interface Toast {
  id: string;
  kind: 'success' | 'error' | 'info';
  text: string;
}

const STATUS_FACETS: FacetKey[] = ['toRead', 'reading', 'read'];
const OTHER_FACETS: FacetKey[] = ['important', 'pdf', 'oa', 'pending', 'notes', 'annotations'];
const IMPORTANT_TAG = 'importante';

export default function App() {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const [library, setLibrary] = useState<Library>(emptyLibrary);
  const libraryRef = useRef(library);
  const storageRef = useRef<StorageAdapter | null>(null);
  const [mode, setMode] = useState<'demo' | 'github'>('demo');
  const [repoUrl, setRepoUrl] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [facets, setFacets] = useState<FacetKey[]>([]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [sort, setSort] = useState<SortKey>('added');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkPanel, setBulkPanel] = useState<'tag' | 'folder' | null>(null);
  const [bulkTag, setBulkTag] = useState('');
  const [bulkFolder, setBulkFolder] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [ready, setReady] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const busyRef = useRef(false);

  const [modal, setModal] = useState<'add' | 'export' | 'settings' | null>(null);
  const [addTab, setAddTab] = useState<'doi' | 'title' | 'pdf' | 'import'>('doi');
  const [stateOpen, setStateOpen] = useState(false);
  const [centerTab, setCenterTab] = useState<'library' | 'matrix' | 'references'>('library');
  const [sideOpen, setSideOpen] = useState(false);
  const [folder, setFolder] = useState<string | null>(null);
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [exportFormat, setExportFormat] = useState<ExportFormat>('scopus-csv');
  const [exportScope, setExportScope] = useState<ExportScope>('filtered');
  const [deleteTarget, setDeleteTarget] = useState<{
    kind: 'item' | 'attachment' | 'bulk';
    item: Item;
    attachment?: Attachment;
    items?: Item[];
  } | null>(null);
  const [viewer, setViewer] = useState<{ itemId: string; attachmentId: string; page?: number } | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [conflict, setConflict] = useState<{ next: Library } | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const toast = useCallback((kind: Toast['kind'], text: string) => {
    const id = uid();
    setToasts((t) => [...t.slice(-3), { id, kind, text }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 8000 : 4500);
  }, []);

  const setLibraryBoth = useCallback((lib: Library) => {
    libraryRef.current = lib;
    setLibrary(lib);
  }, []);

  // Fecha a gaveta de navegação em telas estreitas com Esc.
  useEffect(() => {
    if (!sideOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSideOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [sideOpen]);

  // Fecha o menu da conta (rodapé da barra lateral) ao clicar fora ou pressionar Esc.
  useEffect(() => {
    if (!stateOpen) return;
    const onDown = (e: MouseEvent) => {
      const el = e.target as Element | null;
      if (!el?.closest?.('.side-account')) setStateOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setStateOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [stateOpen]);

  /* ------------------------------- inicialização ------------------------------- */

  const autoTriedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const demo = new DemoStorage();
    storageRef.current = demo;
    demo.load().then(async (lib) => {
      if (cancelled) return;
      setLibraryBoth(lib);
      setReady(true);
      if (autoTriedRef.current) return;
      autoTriedRef.current = true;
      let auto = false;
      try {
        auto = localStorage.getItem(AUTOCONNECT_KEY) === '1';
      } catch {
        auto = false;
      }
      const s = settingsRef.current;
      if (!auto || !s.githubToken.trim() || !s.githubOwner.trim() || !s.githubRepo.trim()) return;
      setConnecting(true);
      try {
        const adapter = await GitHubStorage.connect({
          token: s.githubToken,
          owner: s.githubOwner.trim(),
          repo: s.githubRepo.trim(),
          branch: s.githubBranch,
          basePath: s.githubPath,
        });
        if (cancelled) return;
        storageRef.current = adapter;
        setRepoUrl(adapter.libraryUrl || '');
        setMode('github');
        setLibraryBoth(adapter.loadedLibrary);
        setSelectedId(null);
        setFacets([]);
        setFolder(null);
        setTagFilter(null);
        setSelectedIds(new Set());
        setQuery('');
      } catch (e) {
        if (!cancelled) {
          toast('error', `Não foi possível reconectar ao GitHub: ${e instanceof Error ? e.message : 'erro desconhecido'}`);
        }
      } finally {
        if (!cancelled) setConnecting(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [setLibraryBoth, toast]);

  /* --------------------------------- commits --------------------------------- */

  const commit = useCallback(
    async (updater: (lib: Library) => Library | null, opts: { force?: boolean } = {}): Promise<CommitResult> => {
      const adapter = storageRef.current;
      if (!adapter) return 'error';
      const base = libraryRef.current;
      const updated = updater(base);
      if (!updated) return 'skipped';
      const stamped: Library = {
        ...updated,
        version: 1,
        revision: (base.revision || 0) + 1,
        updatedAt: nowIso(),
      };
      setSaving(true);
      try {
        await adapter.save(stamped, { force: opts.force });
        libraryRef.current = stamped;
        setLibrary(stamped);
        return 'ok';
      } catch (e) {
        if (e instanceof ConflictError) {
          setConflict({ next: stamped });
          return 'conflict';
        }
        toast('error', e instanceof Error ? e.message : 'Falha ao salvar a biblioteca.');
        return 'error';
      } finally {
        setSaving(false);
      }
    },
    [toast],
  );

  const runBusy = useCallback(
    async (message: string, fn: () => Promise<void>) => {
      if (busyRef.current) {
        toast('info', 'Aguarde a operação atual terminar.');
        return;
      }
      busyRef.current = true;
      setBusy(message);
      try {
        await fn();
      } catch (e) {
        toast('error', e instanceof Error ? e.message : 'Ocorreu um erro.');
      } finally {
        busyRef.current = false;
        setBusy(null);
      }
    },
    [toast],
  );

  const enrichSettings = useCallback((): EnrichSettings => {
    const s = settingsRef.current;
    return { mailto: s.mailto, refLimit: s.refLimit };
  }, []);

  /* --------------------------------- GitHub --------------------------------- */

  const connectGitHub = useCallback(async () => {
    const s = settingsRef.current;
    const owner = s.githubOwner.trim();
    const repo = s.githubRepo.trim();
    if (!s.githubToken.trim() || !owner || !repo) {
      setModal('settings');
      toast('info', 'Informe o token e o repositório do GitHub em Configurações para conectar.');
      return;
    }
    if (connecting || busyRef.current) return;
    setConnecting(true);
    try {
      const adapter = await GitHubStorage.connect({
        token: s.githubToken,
        owner,
        repo,
        branch: s.githubBranch,
        basePath: s.githubPath,
      });
      storageRef.current = adapter;
      try {
        localStorage.setItem(AUTOCONNECT_KEY, '1');
      } catch {
        // ignora
      }
      setRepoUrl(adapter.libraryUrl || '');
      setMode('github');
      setLibraryBoth(adapter.loadedLibrary);
      setSelectedId(null);
      setFacets([]);
      setFolder(null);
      setTagFilter(null);
      setSelectedIds(new Set());
      setQuery('');
      const where = s.githubPath.trim() ? ` · ${s.githubPath.trim().replace(/^\/+|\/+$/g, '')}` : '';
      toast('success', `Conectado ao GitHub · ${owner}/${repo}${where}`);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Falha ao conectar ao GitHub.');
    } finally {
      setConnecting(false);
    }
  }, [connecting, setLibraryBoth, toast]);

  const disconnectGitHub = useCallback(async () => {
    const demo = new DemoStorage();
    try {
      localStorage.removeItem(AUTOCONNECT_KEY);
    } catch {
      // ignora
    }
    const lib = await demo.load();
    storageRef.current = demo;
    setMode('demo');
    setRepoUrl('');
    setLibraryBoth(lib);
    setSelectedId(null);
    setFacets([]);
    setFolder(null);
    setTagFilter(null);
    setSelectedIds(new Set());
    setModal(null);
    toast('info', 'Desconectado do GitHub. De volta ao modo local. O token salvo continua em Configurações.');
  }, [setLibraryBoth, toast]);

  const reloadFromGitHub = useCallback(async () => {
    const adapter = storageRef.current;
    if (!(adapter instanceof GitHubStorage)) return;
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy('Recarregando do GitHub…');
    try {
      const lib = await adapter.reload();
      setLibraryBoth(lib);
      setReloadNonce((n) => n + 1);
      setConflict(null);
      toast('info', 'Biblioteca recarregada do GitHub.');
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Falha ao recarregar.');
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }, [setLibraryBoth, toast]);

  /* ------------------------------- enriquecimento ------------------------------- */

  const enrichAndStore = useCallback(
    async (item: Item): Promise<Item | null> => {
      try {
        const enriched = await enrichItem(item, enrichSettings());
        const result = await commit((lib) => ({
          ...lib,
          items: lib.items.map((it) =>
            it.id === item.id
              ? {
                  ...enriched,
                  id: it.id,
                  created: it.created,
                  tags: it.tags,
                  notes: it.notes,
                  attachments: it.attachments,
                  collections: it.collections,
                }
              : it,
          ),
        }));
        if (result === 'ok') return enriched;
        return null;
      } catch (e) {
        toast('error', e instanceof Error ? e.message : 'Falha ao enriquecer metadados.');
        return null;
      }
    },
    [commit, enrichSettings, toast],
  );

  const handleSingleEnrich = useCallback(
    async (item: Item) => {
      if (busyRef.current) return;
      busyRef.current = true;
      setBusy('Consultando Crossref, Europe PMC e OpenAlex…');
      try {
        const res = await enrichAndStore(item);
        if (res) toast('success', 'Metadados atualizados via Crossref, Europe PMC e OpenAlex.');
      } finally {
        busyRef.current = false;
        setBusy(null);
      }
    },
    [enrichAndStore, toast],
  );

  const enrichPending = useCallback(() => {
    const pending = libraryRef.current.items.filter((it) => !it.enrichedAt);
    if (!pending.length) {
      toast('info', 'Todos os itens já estão enriquecidos.');
      return;
    }
    void runBusy('Enriquecendo pendentes…', async () => {
      let okCount = 0;
      let failCount = 0;
      let lastError = '';
      for (let i = 0; i < pending.length; i++) {
        const cur = libraryRef.current.items.find((x) => x.id === pending[i].id);
        if (!cur) continue;
        const label = (cur.title || cur.doi || 'sem título').slice(0, 55);
        setBusy(`Enriquecendo ${i + 1}/${pending.length}: ${label}…`);
        try {
          const enriched = await enrichItem(cur, enrichSettings());
          const result = await commit((lib) => ({
            ...lib,
            items: lib.items.map((it) =>
              it.id === cur.id
                ? { ...enriched, id: cur.id, created: cur.created, tags: it.tags, notes: it.notes, attachments: it.attachments, collections: it.collections }
                : it,
            ),
          }));
          if (result === 'ok') okCount++;
          else if (result === 'conflict') break;
          else {
            failCount++;
          }
        } catch (e) {
          failCount++;
          lastError = e instanceof Error ? e.message : '';
        }
      }
      if (okCount) {
        toast('success', `${okCount} item(ns) enriquecido(s)${failCount ? `, ${failCount} falha(s)` : ''}.${failCount && lastError ? ' Último erro: ' + lastError : ''}`);
      } else if (failCount) {
        toast('error', `Nenhum item enriquecido (${failCount} falha(s)).${lastError ? ' ' + lastError : ''}`);
      }
    });
  }, [commit, enrichSettings, runBusy, toast]);

  /* --------------------------------- adicionar --------------------------------- */

  const addByDois = useCallback(
    async (input: string) => {
      const candidates: string[] = [];
      const seen = new Set<string>();
      for (const token of input.split(/[\s,]+/)) {
        const raw = token.trim();
        if (!raw) continue;
        const found = extractDoisFromText(raw);
        if (!found.length) {
          const n = normalizeDoi(raw);
          if (n) found.push(n);
        }
        for (const d of found) {
          const clean = d.replace(/[.,;:)\]}]+$/, '');
          const norm = normalizeDoi(clean) || clean.toLowerCase();
          if (!norm || seen.has(norm)) continue;
          seen.add(norm);
          candidates.push(clean);
        }
      }
      if (!candidates.length) {
        toast('error', 'Nenhum DOI válido encontrado. Cole um DOI por linha (ex.: 10.1177/1094428114562629).');
        return;
      }
      await runBusy('Buscando metadados…', async () => {
        let added = 0;
        let duplicates = 0;
        let failed = 0;
        let lastError = '';
        let lastAddedId = '';
        for (let i = 0; i < candidates.length; i++) {
          const raw = candidates[i];
          const norm = normalizeDoi(raw) || raw;
          setBusy(`Buscando metadados (${i + 1}/${candidates.length})…`);
          if (findDuplicate(libraryRef.current.items, { doi: norm } as Item)) {
            duplicates++;
            continue;
          }
          const seedItem: Item = {
            id: uid(),
            itemType: 'journalArticle',
            title: '',
            authors: [],
            year: null,
            doi: norm,
            url: formatDoiUrl(norm),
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
            created: nowIso(),
            modified: nowIso(),
          };
          try {
            const enriched = await enrichItem(seedItem, enrichSettings());
            const result = await commit((lib) => ({ ...lib, items: [...lib.items, enriched] }));
            if (result === 'ok') {
              added++;
              lastAddedId = enriched.id;
            } else if (result === 'conflict' || result === 'error') {
              if (result === 'error') failed++;
              break;
            }
          } catch (e) {
            failed++;
            lastError = e instanceof Error ? e.message : '';
          }
        }
        if (added) {
          if (lastAddedId) setSelectedId(lastAddedId);
          toast(
            'success',
            `${added} item(ns) adicionado(s)${duplicates ? `, ${duplicates} duplicado(s)` : ''}${failed ? `, ${failed} falha(s)` : ''}.${failed && lastError ? ' ' + lastError : ''}`,
          );
        } else if (duplicates && !failed) {
          toast('info', `${duplicates} DOI(s) já estavam na biblioteca.`);
        } else if (failed) {
          toast('error', `Não foi possível adicionar (${failed} falha(s)).${lastError ? ' ' + lastError : ''}`);
        }
      });
    },
    [commit, enrichSettings, runBusy, toast],
  );

  const addSearchResult = useCallback(
    async (r: SearchResult) => {
      await runBusy('Adicionando e enriquecendo…', async () => {
        const base: Item = { ...itemFromSearchResult(r), id: uid() };
        base.created = nowIso();
        base.modified = nowIso();
        if (findDuplicate(libraryRef.current.items, base)) {
          toast('info', 'Este trabalho já está na biblioteca.');
          return;
        }
        let final = base;
        try {
          final = await enrichItem(base, enrichSettings());
          final.id = base.id;
          final.created = base.created;
        } catch {
          // mantém os dados básicos da busca
        }
        const result = await commit((lib) => ({ ...lib, items: [...lib.items, final] }));
        if (result === 'ok') {
          setSelectedId(final.id);
          toast('success', final.enrichedAt ? 'Trabalho adicionado e enriquecido.' : 'Trabalho adicionado (enriquecimento falhou; tente re-enriquecer).');
        }
      });
    },
    [commit, enrichSettings, runBusy, toast],
  );

  const addPdfs = useCallback(
    async (files: File[]) => {
      await runBusy('Processando PDF(s)…', async () => {
        const { extractPdfInfo } = await import('./lib/pdf');
        const { extractReferencesFromPdf } = await import('./lib/pdfrefs');
        let added = 0;
        let attached = 0;
        let failed = 0;
        let lastError = '';
        for (let i = 0; i < files.length; i++) {
          const file = files[i];
          const adapter = storageRef.current;
          if (!adapter) break;
          try {
            setBusy(`Lendo PDF ${i + 1}/${files.length}: ${file.name}…`);
            let info: { doi?: string; title?: string } = {};
            try {
              info = await extractPdfInfo(file);
            } catch {
              info = {};
            }
            const doi = info.doi ? normalizeDoi(info.doi) || info.doi : '';
            const existing = doi ? findDuplicate(libraryRef.current.items, { doi } as Item) : null;

            // Tenta extrair as referências bibliográficas do texto do PDF (sem impedir o upload se falhar).
            let pdfRefs: string[] = [];
            let pdfRefsAt = '';
            try {
              setBusy(`Extraindo referências do PDF ${i + 1}/${files.length}…`);
              const res = await extractReferencesFromPdf(file);
              pdfRefs = res.references;
              pdfRefsAt = nowIso();
            } catch {
              pdfRefs = [];
            }

            if (existing) {
              setBusy(`Enviando PDF ${i + 1}/${files.length} para o GitHub…`);
              // Renomeia no repositório com a chave do artigo (ex.: zupic2015bibliometric-a1b2c3d4.pdf).
              const att = await adapter.uploadPdf(file, canonicalPdfName(existing, file.name));
              const mergedRefs = uniqueStrings([...(existing.pdfReferences ?? []), ...pdfRefs]);
              const result = await commit((lib) => ({
                ...lib,
                items: lib.items.map((it) =>
                  it.id === existing.id
                    ? {
                        ...it,
                        attachments: [...it.attachments, att],
                        pdfReferences: mergedRefs,
                        pdfRefsExtractedAt: pdfRefsAt || it.pdfRefsExtractedAt,
                        modified: nowIso(),
                      }
                    : it,
                ),
              }));
              if (result === 'ok') {
                attached++;
                setSelectedId(existing.id);
              } else if (result === 'conflict') break;
              continue;
            }

            const title = (info.title || file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ')).trim();
            const base: Item = {
              ...itemFromSearchResult({
                title,
                authors: [],
                year: null,
                itemType: 'journalArticle',
                doi: doi || undefined,
              }),
              id: uid(),
              attachments: [],
              created: nowIso(),
              modified: nowIso(),
            };
            if (doi) base.url = formatDoiUrl(doi);

            let final = base;
            setBusy(`Enriquecendo ${i + 1}/${files.length}: ${title.slice(0, 40)}…`);
            try {
              final = await enrichItem(base, enrichSettings());
              final.id = base.id;
              final.created = base.created;
            } catch {
              final = base;
            }
            setBusy(`Enviando PDF ${i + 1}/${files.length} para o GitHub…`);
            const att = await adapter.uploadPdf(file, canonicalPdfName(final, file.name));
            final = { ...final, attachments: [att], pdfReferences: pdfRefs, pdfRefsExtractedAt: pdfRefsAt || undefined };
            const result = await commit((lib) => ({ ...lib, items: [...lib.items, final] }));
            if (result === 'ok') {
              added++;
              setSelectedId(final.id);
            } else if (result === 'conflict') break;
            else failed++;
          } catch (e) {
            failed++;
            lastError = e instanceof Error ? e.message : '';
          }
        }
        if (added || attached) {
          const parts: string[] = [];
          if (added) parts.push(`${added} PDF(s) adicionado(s)`);
          if (attached) parts.push(`${attached} anexado(s) a itens existentes`);
          if (failed) parts.push(`${failed} falha(s)`);
          toast('success', parts.join(', ') + '.' + (failed && lastError ? ' ' + lastError : ''));
        } else if (failed) {
          toast('error', `Não foi possível adicionar os PDFs.${lastError ? ' ' + lastError : ''}`);
        }
      });
    },
    [commit, enrichSettings, runBusy, toast],
  );

  const importItems = useCallback(
    async (items: Item[]) => {
      await runBusy('Importando referências…', async () => {
        const batch: Item[] = [];
        let duplicates = 0;
        for (const raw of items) {
          if (findDuplicate([...libraryRef.current.items, ...batch], raw)) {
            duplicates++;
            continue;
          }
          batch.push({ ...raw, id: uid() });
        }
        if (!batch.length) {
          toast('info', `Nada novo para importar: ${duplicates} item(ns) já existem na biblioteca.`);
          return;
        }
        const result = await commit((lib) => ({ ...lib, items: [...lib.items, ...batch] }));
        if (result === 'ok') {
          setSelectedId(batch[0].id);
          toast(
            'success',
            `${batch.length} item(ns) importado(s)${duplicates ? `; ${duplicates} duplicado(s) ignorado(s)` : ''}. Use “Enriquecer pendentes” para completar referências, citações e palavras-chave.`,
          );
        }
      });
    },
    [commit, runBusy, toast],
  );

  /* --------------------------------- salvar/editar --------------------------------- */

  const saveItem = useCallback(
    async (edited: Item): Promise<boolean> => {
      const result = await commit((lib) => ({
        ...lib,
        items: lib.items.map((it) => (it.id === edited.id ? edited : it)),
      }));
      if (result === 'ok') return true;
      if (result === 'conflict') toast('info', 'Resolva o conflito para salvar suas edições.');
      return false;
    },
    [commit, toast],
  );

  const cycleReading = useCallback(
    (item: Item) => {
      const order = ['toRead', 'reading', 'read'] as const;
      const cur = item.readingStatus ?? 'toRead';
      const next = order[(order.indexOf(cur) + 1) % order.length];
      void commit((lib) => ({
        ...lib,
        items: lib.items.map((it) => (it.id === item.id ? { ...it, readingStatus: next, modified: nowIso() } : it)),
      }));
    },
    [commit],
  );

  const toggleImportant = useCallback(
    (item: Item) => {
      const has = (item.tags ?? []).includes(IMPORTANT_TAG);
      const tags = has ? (item.tags ?? []).filter((t) => t !== IMPORTANT_TAG) : [...(item.tags ?? []), IMPORTANT_TAG];
      void commit((lib) => ({
        ...lib,
        items: lib.items.map((it) => (it.id === item.id ? { ...it, tags, modified: nowIso() } : it)),
      }));
    },
    [commit],
  );

  /* --------------------------------- leitor de PDF --------------------------------- */

  const openAttachment = useCallback((item: Item, attachment: Attachment, page?: number) => {
    setViewer({ itemId: item.id, attachmentId: attachment.id, page });
  }, []);

  const openExcerpt = useCallback((itemId: string, attachmentId: string, page: number) => {
    setViewer({ itemId, attachmentId, page });
  }, []);

  const openMatrix = useCallback(() => {
    setSelectedId(null);
    setCenterTab('matrix');
    setSideOpen(false);
    setStateOpen(false);
  }, []);

  const openReferences = useCallback(() => {
    setSelectedId(null);
    setCenterTab('references');
    setSideOpen(false);
    setStateOpen(false);
  }, []);

  const openItemFromReferences = useCallback((itemId: string) => {
    setCenterTab('library');
    setSelectedId(itemId);
    setSideOpen(false);
  }, []);

  const extractPdfRefsForItem = useCallback(
    async (item: Item): Promise<void> => {
      await runBusy('Extraindo referências do PDF…', async () => {
        const adapter = storageRef.current;
        if (!adapter) return;
        const atts = item.attachments.filter((a) => a.repoPath || a.fileId);
        if (!atts.length) {
          toast('info', 'Este item não tem PDF anexado.');
          return;
        }
        const { extractReferencesFromPdf } = await import('./lib/pdfrefs');
        let refs: string[] = [];
        let read = 0;
        for (const att of atts) {
          try {
            const blob = await adapter.getAttachmentBlob(att);
            const res = await extractReferencesFromPdf(blob);
            refs = uniqueStrings([...refs, ...res.references]);
            read++;
          } catch {
            // tenta o próximo anexo
          }
        }
        if (!read) {
          toast('error', 'Não foi possível ler o PDF anexado.');
          return;
        }
        const at = nowIso();
        const result = await commit((lib) => ({
          ...lib,
          items: lib.items.map((it) =>
            it.id === item.id ? { ...it, pdfReferences: refs, pdfRefsExtractedAt: at, modified: at } : it,
          ),
        }));
        if (result === 'ok') {
          toast(
            refs.length ? 'success' : 'info',
            refs.length
              ? `${refs.length.toLocaleString('pt-BR')} referência(s) extraída(s) do PDF.`
              : 'Nenhuma seção de referências encontrada no PDF.',
          );
        }
      });
    },
    [commit, runBusy, toast],
  );

  const extractAllPdfRefs = useCallback(async () => {
    await runBusy('Extraindo referências dos PDFs…', async () => {
      const adapter = storageRef.current;
      if (!adapter) return;
      const targets = libraryRef.current.items.filter((it) => it.attachments.length > 0);
      if (!targets.length) {
        toast('info', 'Nenhum PDF anexado na biblioteca.');
        return;
      }
      const { extractReferencesFromPdf } = await import('./lib/pdfrefs');
      const updates = new Map<string, { refs: string[]; at: string }>();
      let failed = 0;
      let totalRefs = 0;
      for (let i = 0; i < targets.length; i++) {
        const it = targets[i];
        const atts = it.attachments.filter((a) => a.repoPath || a.fileId);
        if (!atts.length) {
          failed++;
          continue;
        }
        setBusy(`Extraindo referências ${i + 1}/${targets.length}: ${(it.title || 'Sem título').slice(0, 40)}…`);
        let refs: string[] = [];
        let ok = false;
        for (const att of atts) {
          try {
            const blob = await adapter.getAttachmentBlob(att);
            const res = await extractReferencesFromPdf(blob);
            refs = uniqueStrings([...refs, ...res.references]);
            ok = true;
          } catch {
            // tenta o próximo anexo
          }
        }
        if (!ok) {
          failed++;
          continue;
        }
        updates.set(it.id, { refs, at: nowIso() });
        totalRefs += refs.length;
      }
      if (!updates.size) {
        toast('error', 'Não foi possível ler os PDFs anexados.');
        return;
      }
      const result = await commit((lib) => ({
        ...lib,
        items: lib.items.map((it) => {
          const u = updates.get(it.id);
          return u ? { ...it, pdfReferences: u.refs, pdfRefsExtractedAt: u.at, modified: u.at } : it;
        }),
      }));
      if (result === 'ok') {
        toast(
          'success',
          `${updates.size} PDF(s) processado(s) · ${totalRefs.toLocaleString('pt-BR')} referência(s) extraída(s)${failed ? ` · ${failed} falha(s)` : ''}.`,
        );
      }
    });
  }, [commit, runBusy, toast]);

  const loadAttachmentBlob = useCallback(async (attachment: Attachment): Promise<Blob> => {
    const adapter = storageRef.current;
    if (!adapter) throw new Error('Armazenamento indisponível.');
    return adapter.getAttachmentBlob(attachment);
  }, []);

  const saveAnnotations = useCallback(
    async (itemId: string, attachmentId: string, nextForAttachment: Annotation[]) => {
      const result = await commit((lib) => ({
        ...lib,
        items: lib.items.map((it) =>
          it.id === itemId
            ? {
                ...it,
                annotations: [
                  ...(it.annotations ?? []).filter((a) => a.attachmentId !== attachmentId),
                  ...nextForAttachment,
                ],
                modified: nowIso(),
              }
            : it,
        ),
      }));
      if (result === 'conflict') toast('info', 'Resolva o conflito para salvar as marcações.');
    },
    [commit, toast],
  );

  /* --------------------------------- excluir --------------------------------- */

  const confirmDelete = useCallback(
    async (permanent: boolean) => {
      const target = deleteTarget;
      if (!target || busyRef.current) return;
      const adapter = storageRef.current;
      if (!adapter) return;
      const { kind, item, attachment } = target;
      const bulkItems = kind === 'bulk' ? target.items ?? [] : [];
      const bulkIds = new Set(bulkItems.map((it) => it.id));
      const toDelete =
        kind === 'bulk'
          ? bulkItems.flatMap((it) => it.attachments.filter((a) => a.fileId))
          : kind === 'item'
            ? item.attachments.filter((a) => a.fileId)
            : attachment?.fileId
              ? [attachment]
              : [];
      busyRef.current = true;
      setBusy(kind === 'item' ? 'Excluindo item…' : kind === 'bulk' ? 'Excluindo itens…' : 'Removendo anexo…');
      try {
        for (const att of toDelete) {
          setBusy(`Removendo do GitHub: ${att.name}…`);
          await adapter.deleteAttachment(att, permanent);
        }
        let result: CommitResult = 'ok';
        if (kind === 'bulk') {
          result = await commit((lib) => ({ ...lib, items: lib.items.filter((it) => !bulkIds.has(it.id)) }));
        } else if (kind === 'item') {
          result = await commit((lib) => ({ ...lib, items: lib.items.filter((it) => it.id !== item.id) }));
        } else if (attachment) {
          result = await commit((lib) => ({
            ...lib,
            items: lib.items.map((it) =>
              it.id === item.id
                ? {
                    ...it,
                    attachments: it.attachments.filter((a) => a.id !== attachment.id),
                    annotations: (it.annotations ?? []).filter((a) => a.attachmentId !== attachment.id),
                    modified: nowIso(),
                  }
                : it,
            ),
          }));
        }
        setDeleteTarget(null);
        if (result === 'ok') {
          if (kind === 'bulk') {
            setSelectedIds(new Set());
            setBulkPanel(null);
            if (selectedId && bulkIds.has(selectedId)) setSelectedId(null);
            if (viewer && bulkIds.has(viewer.itemId)) setViewer(null);
          } else if (kind === 'item') {
            setSelectedIds((prev) => {
              if (!prev.has(item.id)) return prev;
              const next = new Set(prev);
              next.delete(item.id);
              return next;
            });
            if (selectedId === item.id) setSelectedId(null);
            if (viewer?.itemId === item.id) setViewer(null);
          }
          if (kind === 'attachment' && attachment && viewer?.attachmentId === attachment.id) setViewer(null);
          const where =
            mode === 'github' && toDelete.length
              ? ' e anexo(s) removido(s) do repositório (o histórico do Git guarda as versões anteriores)'
              : mode === 'demo'
                ? ' (modo local)'
                : '';
          const what =
            kind === 'bulk'
              ? `${bulkItems.length} item(ns) excluído(s)${where}`
              : kind === 'item'
                ? `Item excluído${where}`
                : `Anexo removido${where}`;
          toast('success', `${what}.`);
        }
      } catch (e) {
        toast('error', e instanceof Error ? e.message : 'Falha ao excluir.');
      } finally {
        busyRef.current = false;
        setBusy(null);
      }
    },
    [commit, deleteTarget, mode, selectedId, toast, viewer],
  );

  /* --------------------------------- exportar --------------------------------- */

  const filteredItems = useMemo(() => {
    const list = library.items.filter((it) => {
      if (folder && !(it.collections ?? []).includes(folder)) return false;
      if (tagFilter && !(it.tags ?? []).includes(tagFilter)) return false;
      if (!matchesFacets(it, facets)) return false;
      if (!matchesQuery(it, query)) return false;
      return true;
    });
    const sorted = [...list];
    switch (sort) {
      case 'year':
        sorted.sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || a.title.localeCompare(b.title));
        break;
      case 'citations':
        sorted.sort((a, b) => (b.citedByCount ?? -1) - (a.citedByCount ?? -1) || a.title.localeCompare(b.title));
        break;
      case 'title':
        sorted.sort((a, b) => a.title.localeCompare(b.title, 'pt-BR'));
        break;
      default:
        sorted.sort((a, b) => (b.created || '').localeCompare(a.created || ''));
    }
    return sorted;
  }, [library, query, facets, sort, folder, tagFilter]);

  const counts = useMemo(() => {
    const fc = facetCounts(library.items);
    return { all: library.items.length, ...fc };
  }, [library]);

  /** Contagens do popover de filtros: respeitam busca, pasta e tag já ativos. */
  const scopedFacetCounts = useMemo(() => {
    const base = library.items.filter(
      (it) =>
        (folder ? (it.collections ?? []).includes(folder) : true) &&
        (tagFilter ? (it.tags ?? []).includes(tagFilter) : true) &&
        matchesQuery(it, query),
    );
    return facetCounts(base);
  }, [library, query, folder, tagFilter]);

  const folders = useMemo(() => {
    const set = new Set<string>();
    for (const it of library.items) for (const c of it.collections ?? []) if (c.trim()) set.add(c.trim());
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [library]);

  const topTags = useMemo(() => {
    const map = new Map<string, number>();
    for (const it of library.items) for (const t of it.tags ?? []) map.set(t, (map.get(t) ?? 0) + 1);
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]).slice(0, 12);
  }, [library]);

  const annotationTags = useMemo(() => collectAnnotationTags(library.items), [library]);
  const matrixStats = useMemo(() => buildMatrix(library.items), [library]);
  const pdfRefsStats = useMemo(() => {
    let total = 0;
    let pending = 0;
    for (const it of library.items) {
      total += (it.pdfReferences ?? []).length;
      if (it.attachments.length > 0 && !it.pdfRefsExtractedAt) pending++;
    }
    return { total, pending };
  }, [library]);

  /* ----------------------------- filtros e seleção ----------------------------- */

  const toggleFacet = useCallback((f: FacetKey) => {
    setFacets((prev) => (prev.includes(f) ? prev.filter((x) => x !== f) : [...prev, f]));
  }, []);

  const clearAllFilters = useCallback(() => {
    setQuery('');
    setFacets([]);
    setFolder(null);
    setTagFilter(null);
  }, []);

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
    setBulkPanel(null);
    setBulkTag('');
    setBulkFolder('');
  }, []);

  const selectedItems = useMemo(() => library.items.filter((it) => selectedIds.has(it.id)), [library, selectedIds]);

  const bulkSetStatus = useCallback(
    async (status: 'read' | 'toRead') => {
      if (!selectedIds.size) return;
      const n = selectedIds.size;
      const result = await commit((lib) => ({
        ...lib,
        items: lib.items.map((it) => (selectedIds.has(it.id) ? { ...it, readingStatus: status, modified: nowIso() } : it)),
      }));
      if (result === 'ok') {
        toast('success', `${n} item(ns) marcado(s) como ${status === 'read' ? 'lido(s)' : 'a ler'}.`);
      }
    },
    [commit, selectedIds, toast],
  );

  const bulkAddTag = useCallback(
    async (raw: string) => {
      const tag = raw.trim().replace(/^#/, '');
      if (!tag || !selectedIds.size) return;
      const n = selectedIds.size;
      const result = await commit((lib) => ({
        ...lib,
        items: lib.items.map((it) =>
          selectedIds.has(it.id) ? { ...it, tags: uniqueStrings([...(it.tags ?? []), tag]), modified: nowIso() } : it,
        ),
      }));
      if (result === 'ok') {
        setBulkTag('');
        setBulkPanel(null);
        toast('success', `Tag #${tag} adicionada a ${n} item(ns).`);
      }
    },
    [commit, selectedIds, toast],
  );

  const bulkAddFolder = useCallback(
    async (raw: string) => {
      const name = raw.trim();
      if (!name || !selectedIds.size) return;
      const n = selectedIds.size;
      const result = await commit((lib) => ({
        ...lib,
        items: lib.items.map((it) =>
          selectedIds.has(it.id) ? { ...it, collections: uniqueStrings([...(it.collections ?? []), name]), modified: nowIso() } : it,
        ),
      }));
      if (result === 'ok') {
        setBulkFolder('');
        setBulkPanel(null);
        toast('success', `Pasta “${name}” aplicada a ${n} item(ns).`);
      }
    },
    [commit, selectedIds, toast],
  );

  const insertSearchToken = useCallback((token: string) => {
    setQuery((q) => {
      const trimmed = q.trim();
      if (!trimmed) return token;
      return /[\s(]$/.test(trimmed) || trimmed.endsWith('"') || trimmed.endsWith(':') ? `${trimmed}${token}` : `${trimmed} ${token}`;
    });
    window.setTimeout(() => searchInputRef.current?.focus(), 0);
  }, []);

  const selectedItem = useMemo(
    () => (selectedId ? library.items.find((it) => it.id === selectedId) ?? null : null),
    [library, selectedId],
  );

  const selectedIndex = useMemo(
    () => (selectedItem ? filteredItems.findIndex((it) => it.id === selectedItem.id) : -1),
    [filteredItems, selectedItem],
  );

  const runExport = useCallback(() => {
    const items =
      exportScope === 'all' ? libraryRef.current.items : exportScope === 'selected' ? selectedItems : filteredItems;
    const content = serializeExport(items, exportFormat);
    const mime =
      exportFormat === 'scopus-csv'
        ? 'text/csv;charset=utf-8'
        : exportFormat === 'bibtex'
          ? 'application/x-bibtex;charset=utf-8'
          : exportFormat === 'ris'
            ? 'application/x-research-info-systems;charset=utf-8'
            : 'application/json;charset=utf-8';
    downloadText(exportFilename(exportFormat), content, mime);
    setModal(null);
    toast('success', `${items.length} item(ns) exportado(s) em ${EXPORT_LABELS[exportFormat]}.`);
  }, [exportFormat, exportScope, filteredItems, selectedItems, toast]);

  const openAdd = useCallback((tab: 'doi' | 'title' | 'pdf' | 'import' = 'doi') => {
    setAddTab(tab);
    setModal('add');
  }, []);

  const openExport = useCallback(
    (scope?: ExportScope) => {
      setExportScope(scope ?? (filteredItems.length === libraryRef.current.items.length ? 'all' : 'filtered'));
      setModal('export');
    },
    [filteredItems.length],
  );

  const saveSettings = useCallback((next: Settings) => {
    setSettings(next);
    settingsRef.current = next;
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    } catch {
      // ignora
    }
    setModal(null);
    toast('info', 'Configurações salvas.');
  }, [toast]);

  const resetDemo = useCallback(async () => {
    const demo = storageRef.current;
    if (demo instanceof DemoStorage) await demo.reset();
    const fresh = await new DemoStorage().load();
    setLibraryBoth(fresh);
    setSelectedId(null);
    setFacets([]);
    setFolder(null);
    setTagFilter(null);
    setSelectedIds(new Set());
    setQuery('');
    setModal(null);
    toast('info', 'Biblioteca de exemplo restaurada.');
  }, [setLibraryBoth, toast]);

  /* ------------------------------ atalhos de teclado ------------------------------ */

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (viewer || modal) return;
      const t = e.target as HTMLElement | null;
      const typing = Boolean(t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable));
      if (e.key === 'Escape') {
        if (selectedIds.size) {
          clearSelection();
        } else if (filtersOpen) {
          setFiltersOpen(false);
        } else if (searchOpen) {
          setSearchOpen(false);
          searchInputRef.current?.blur();
        }
        return;
      }
      if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && selectedItem) {
        const target = filteredItems[selectedIndex + (e.key === 'ArrowRight' ? 1 : -1)];
        if (target) {
          e.preventDefault();
          setSelectedId(target.id);
        }
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (e.key === 'a' || e.key === 'A') {
        if (ready && !busy) {
          e.preventDefault();
          openAdd('doi');
        }
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        setFiltersOpen((v) => !v);
      } else if (e.key === 'e' || e.key === 'E') {
        if (ready && library.items.length) {
          e.preventDefault();
          openExport();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    viewer,
    modal,
    selectedIds,
    filtersOpen,
    searchOpen,
    selectedItem,
    selectedIndex,
    filteredItems,
    ready,
    busy,
    library.items.length,
    clearSelection,
    openAdd,
    openExport,
  ]);

  /* --------------------------------- render --------------------------------- */

  function pdfTarget(it: Item): Attachment | undefined {
    return it.attachments.find((a) => a.fileId);
  }

  const facetIcon = (id: FacetKey) => {
    if (id === 'pdf') return <Icon name="file" size={15} />;
    if (id === 'oa') return <Icon name="external" size={15} />;
    if (id === 'pending') return <Icon name="sparkles" size={15} />;
    if (id === 'important') return <Icon name="star" size={15} />;
    if (id === 'notes') return <Icon name="quote" size={15} />;
    if (id === 'annotations') return <Icon name="tag" size={15} />;
    return <span className={'rstat ' + id} />;
  };

  const hasAnyFilter = Boolean(query || facets.length || folder || tagFilter);
  const heading = tagFilter
    ? `#${tagFilter}`
    : folder
      ? folder
      : facets.length === 1
        ? FACET_LABELS[facets[0]]
        : facets.length > 1
          ? 'Filtros combinados'
          : 'Todos os itens';
  const headingDetail =
    facets.length > 1 || (facets.length === 1 && (tagFilter || folder)) ? ` · ${facets.map((f) => FACET_LABELS[f]).join(' + ')}` : '';
  const mobileFacetValue = facets.length === 1 ? facets[0] : 'all';
  const bulkReadToggle: 'read' | 'toRead' = selectedItems.some((it) => (it.readingStatus ?? 'toRead') !== 'read') ? 'read' : 'toRead';

  return (
    <div className={'app' + (selectedIds.size ? ' has-bulk' : '')}>
      <header className="topbar">
        <button
          type="button"
          className="icon-btn side-toggle"
          onClick={() => setSideOpen(true)}
          aria-label="Abrir navegação"
          title="Biblioteca, filtros e conta"
        >
          <Icon name="menu" size={18} />
        </button>
        <div className="brand">
          <span className="brand-mark">K</span>
          <b className="brand-name">Kalim</b>
        </div>

        <div
          className="search-wrap"
          onFocus={() => setSearchOpen(true)}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSearchOpen(false);
          }}
        >
          <div className="global-search">
            <Icon name="search" size={15} />
            <input
              ref={searchInputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar… autor:, ano:, tag:, is:pdf, &quot;frase&quot;, -excluir"
              aria-label="Buscar na biblioteca"
            />
            {query ? (
              <button className="search-clear" onClick={() => setQuery('')} aria-label="Limpar busca">
                <Icon name="x" size={14} />
              </button>
            ) : (
              <kbd className="search-kbd" title="Pressione / para buscar">/</kbd>
            )}
          </div>
          {searchOpen && (
            <div className="search-pop" role="dialog" aria-label="Sintaxe da busca">
              <div className="sp-title">Buscar por campo <em>clique para inserir</em></div>
              <div className="sp-grid">
                {SEARCH_FIELDS.map((f) => (
                  <button
                    key={f.token}
                    type="button"
                    className="sp-item"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      insertSearchToken(f.token);
                    }}
                  >
                    <code>{f.token}</code>
                    <span>{f.label}</span>
                    <em>{f.example}</em>
                  </button>
                ))}
              </div>
              <div className="sp-title">Atalhos <em>flags is:</em></div>
              <div className="sp-chips">
                {SEARCH_IS.map((f) => (
                  <button
                    key={f.token}
                    type="button"
                    className="fchip"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      insertSearchToken(f.token);
                    }}
                  >
                    {f.token}
                  </button>
                ))}
              </div>
              <div className="sp-foot">
                Use <code>"frase exata"</code> e <code>-termo</code> para excluir. Vários campos e filtros podem ser combinados.
              </div>
            </div>
          )}
        </div>

        <div className="topbar-right">
          {saving && <span className="saving-pill">Salvando…</span>}
          <button type="button" className="btn primary" onClick={() => openAdd('doi')} disabled={!ready || !!busy}>
            <Icon name="plus" size={15} /> Adicionar
          </button>
        </div>
      </header>

      <main className={'workspace' + (selectedId ? ' has-detail' : '') + (centerTab !== 'library' ? ' is-wide' : '')}>
        <aside className={'sidebar' + (sideOpen ? ' open' : '')}>
          <div className="side-mobile-head">
            <div className="brand">
              <span className="brand-mark">K</span>
              <b className="brand-name">Kalim</b>
            </div>
            <button type="button" className="icon-btn" onClick={() => setSideOpen(false)} aria-label="Fechar navegação">
              <Icon name="x" size={16} />
            </button>
          </div>

          <div className="side-scroll">
            <div className="side-group">
              <h3>Biblioteca</h3>
              <nav className="side-nav" aria-label="Biblioteca">
                <button
                  type="button"
                  className={'side-item' + (facets.length === 0 && centerTab === 'library' ? ' active' : '')}
                  onClick={() => {
                    setFacets([]);
                    setCenterTab('library');
                    setSideOpen(false);
                  }}
                  title="Mostrar todos os status de leitura"
                >
                  <Icon name="book" size={15} />
                  <span>Todos os itens</span>
                  <em>{counts.all}</em>
                </button>
                {STATUS_FACETS.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className={'side-item' + (facets.includes(id) ? ' active' : '')}
                    aria-pressed={facets.includes(id)}
                    onClick={() => {
                      toggleFacet(id);
                      setCenterTab('library');
                      setSideOpen(false);
                    }}
                    title={`${FACET_LABELS[id]} · clique para combinar filtros`}
                  >
                    {facetIcon(id)}
                    <span>{FACET_LABELS[id]}</span>
                    <em>{counts[id]}</em>
                  </button>
                ))}
              </nav>
            </div>

            <div className="side-group">
              <h3>Filtros <em className="side-hint">combináveis</em></h3>
              <nav className="side-nav" aria-label="Filtros">
                {OTHER_FACETS.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className={'side-item' + (facets.includes(id) ? ' active' : '')}
                    aria-pressed={facets.includes(id)}
                    onClick={() => {
                      toggleFacet(id);
                      setCenterTab('library');
                      setSideOpen(false);
                    }}
                    title={`${FACET_LABELS[id]} · clique para combinar filtros`}
                  >
                    {facetIcon(id)}
                    <span>{FACET_LABELS[id]}</span>
                    <em>{counts[id]}</em>
                  </button>
                ))}
              </nav>
            </div>

            <div className="side-group">
              <h3>Síntese</h3>
              <nav className="side-nav" aria-label="Síntese">
                <button
                  type="button"
                  className={'side-item side-matrix' + (centerTab === 'matrix' && !selectedId ? ' active' : '')}
                  onClick={openMatrix}
                  title="Matriz de trechos: colunas por tag, linhas por artigo"
                >
                  <Icon name="columns" size={15} />
                  <span>Matriz de trechos</span>
                  <em>{matrixStats.totalTagged}</em>
                </button>
                <button
                  type="button"
                  className={'side-item' + (centerTab === 'references' && !selectedId ? ' active' : '')}
                  onClick={openReferences}
                  title="Referências bibliográficas extraídas dos PDFs anexados"
                >
                  <Icon name="quote" size={15} />
                  <span>Referências</span>
                  <em>{pdfRefsStats.total}</em>
                </button>
              </nav>
            </div>

            <div className="side-group">
              <h3>Pastas</h3>
              {folders.length > 0 ? (
                <div className="tag-list">
                  {folders.map((f) => {
                    const n = library.items.filter((it) => (it.collections ?? []).includes(f)).length;
                    return (
                      <button
                        key={f}
                        type="button"
                        className={'tag-row' + (folder === f ? ' on' : '')}
                        onClick={() => {
                          setFolder(folder === f ? null : f);
                          setCenterTab('library');
                          setSideOpen(false);
                        }}
                        title={`Pasta “${f}”`}
                      >
                        <span><Icon name="folder" size={12} /> {f}</span>
                        <em>{n}</em>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="side-empty">Nenhuma pasta ainda.</p>
              )}
            </div>

            <div className="side-group">
              <h3>Tags</h3>
              {topTags.length > 0 ? (
                <div className="tag-list">
                  {topTags.map(([tag, n]) => (
                    <button
                      key={tag}
                      type="button"
                      className={'tag-row' + (tagFilter === tag ? ' on' : '')}
                      onClick={() => {
                        setTagFilter(tagFilter === tag ? null : tag);
                        setCenterTab('library');
                        setSideOpen(false);
                      }}
                      title={`Filtrar por “${tag}”`}
                    >
                      <span><i className={'tag-dot tag-c' + tagColorIndex(tag)} /> #{tag}</span>
                      <em>{n}</em>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="side-empty">Nenhuma tag ainda.</p>
              )}
            </div>
          </div>

          <div className="side-account">
            <button
              type="button"
              className={'account-btn ' + (mode === 'github' ? 'ok' : 'local')}
              onClick={() => setStateOpen((v) => !v)}
              aria-expanded={stateOpen}
              aria-haspopup="menu"
              title={mode === 'github' ? `${settings.githubOwner}/${settings.githubRepo}` : 'Conectar ao GitHub'}
            >
              <span className="account-avatar">
                {mode === 'github' ? (settings.githubOwner || 'G').slice(0, 1).toUpperCase() : <Icon name="git" size={15} />}
              </span>
              <span className="account-text">
                <b>{mode === 'github' ? `${settings.githubOwner}/${settings.githubRepo}` : 'Entrar com GitHub'}</b>
                <em>
                  {mode === 'github' ? (
                    <>
                      <i className="dot green" /> GitHub conectado
                    </>
                  ) : (
                    'Só neste navegador'
                  )}
                </em>
              </span>
              <Icon name="chevron" size={13} className="account-chev" />
            </button>

            {stateOpen && (
              <div className="state-menu account-menu" role="menu">
                {mode === 'github' ? (
                  <>
                    <div className="sm-head"><i className="dot green" /> GitHub conectado</div>
                    <a href={repoUrl} target="_blank" rel="noreferrer" role="menuitem" onClick={() => setStateOpen(false)}>
                      Abrir repositório <Icon name="external" size={12} />
                    </a>
                    <button type="button" role="menuitem" onClick={() => { setStateOpen(false); setSideOpen(false); void reloadFromGitHub(); }} disabled={!!busy || saving}>
                      <Icon name="refresh" size={13} /> Recarregar
                    </button>
                    <button type="button" role="menuitem" onClick={() => { setStateOpen(false); setSideOpen(false); setModal('settings'); }}>
                      <Icon name="settings" size={13} /> Configurações
                    </button>
                    <div className="mp-divider" />
                    <button type="button" role="menuitem" className="danger" onClick={() => { setStateOpen(false); setSideOpen(false); void disconnectGitHub(); }}>
                      Desconectar
                    </button>
                  </>
                ) : (
                  <>
                    <div className="sm-head">Dados só neste navegador.</div>
                    <button
                      type="button"
                      role="menuitem"
                      className="account-connect"
                      onClick={() => { setStateOpen(false); setSideOpen(false); void connectGitHub(); }}
                      disabled={connecting || !!busy}
                    >
                      <Icon name="git" size={13} /> {connecting ? 'Conectando…' : 'Conectar GitHub'}
                    </button>
                    <button type="button" role="menuitem" onClick={() => { setStateOpen(false); setSideOpen(false); setModal('settings'); }}>
                      <Icon name="settings" size={13} /> Configurações
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </aside>
        {sideOpen && <div className="side-backdrop" onClick={() => setSideOpen(false)} />}

        <section className="center">
          <div className="view-tabs" role="tablist" aria-label="Visões da biblioteca">
            <button
              type="button"
              role="tab"
              aria-selected={centerTab === 'library'}
              className={'view-tab' + (centerTab === 'library' ? ' active' : '')}
              onClick={() => setCenterTab('library')}
            >
              <Icon name="book" size={14} /> Biblioteca
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={centerTab === 'matrix'}
              className={'view-tab' + (centerTab === 'matrix' ? ' active' : '')}
              onClick={openMatrix}
            >
              <Icon name="columns" size={14} /> Síntese
              {matrixStats.totalTagged > 0 && <em>{matrixStats.totalTagged}</em>}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={centerTab === 'references'}
              className={'view-tab' + (centerTab === 'references' ? ' active' : '')}
              onClick={openReferences}
            >
              <Icon name="quote" size={14} /> Referências
              {pdfRefsStats.total > 0 && <em>{pdfRefsStats.total}</em>}
            </button>
          </div>

          {centerTab === 'library' ? (
            <>
          <div className="center-head">
            <div className="view-title">
              <b>{heading}</b>
              <span>{filteredItems.length}{headingDetail}</span>
            </div>
            <div className="head-actions">
              <div className="filters-wrap">
                <button
                  type="button"
                  className={'btn sm' + (facets.length ? ' on' : '')}
                  onClick={() => setFiltersOpen((v) => !v)}
                  disabled={!ready}
                  aria-expanded={filtersOpen}
                  aria-haspopup="dialog"
                  title="Filtros combináveis (F)"
                >
                  <Icon name="filter" size={14} /> Filtros{facets.length ? ` (${facets.length})` : ''}
                </button>
                {filtersOpen && (
                  <>
                    <div className="pop-backdrop" onClick={() => setFiltersOpen(false)} />
                    <div className="filters-pop" role="dialog" aria-label="Filtros combináveis">
                      <div className="fp-title">Status de leitura <em>somam entre si</em></div>
                      {STATUS_FACETS.map((id) => (
                        <label key={id} className={'fp-row' + (facets.includes(id) ? ' on' : '')}>
                          <input type="checkbox" checked={facets.includes(id)} onChange={() => toggleFacet(id)} />
                          <span className="fp-label">{facetIcon(id)} {FACET_LABELS[id]}</span>
                          <em>{scopedFacetCounts[id]}</em>
                        </label>
                      ))}
                      <div className="fp-title">Outros filtros <em>combinam com o status</em></div>
                      {OTHER_FACETS.map((id) => (
                        <label key={id} className={'fp-row' + (facets.includes(id) ? ' on' : '')}>
                          <input type="checkbox" checked={facets.includes(id)} onChange={() => toggleFacet(id)} />
                          <span className="fp-label">{facetIcon(id)} {FACET_LABELS[id]}</span>
                          <em>{scopedFacetCounts[id]}</em>
                        </label>
                      ))}
                      <div className="fp-foot">
                        <span>Também combine com pastas, tags e busca.</span>
                        {facets.length > 0 && (
                          <button type="button" className="link-btn" onClick={() => setFacets([])}>Limpar filtros</button>
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>
              <button
                type="button"
                className="btn sm"
                onClick={() => openExport()}
                disabled={!ready || library.items.length === 0}
                title="Exportar para LitSpace, SpaceCite ou Zotero (E)"
              >
                <Icon name="download" size={14} /> Exportar
              </button>
              <details className="more-menu">
                <summary className="icon-btn" aria-label="Mais ações" title="Mais ações">⋯</summary>
                <div className="more-pop">
                  <button
                    type="button"
                    onClick={(e) => { e.currentTarget.closest('details')?.removeAttribute('open'); void enrichPending(); }}
                    disabled={!ready || !!busy || counts.pending === 0}
                  >
                    <Icon name="sparkles" size={13} /> Atualizar pendentes{counts.pending ? ` (${counts.pending})` : ''}
                  </button>
                  {mode === 'github' && (
                    <button
                      type="button"
                      onClick={(e) => { e.currentTarget.closest('details')?.removeAttribute('open'); void reloadFromGitHub(); }}
                      disabled={!!busy || saving}
                    >
                      <Icon name="refresh" size={13} /> Recarregar do GitHub
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => { e.currentTarget.closest('details')?.removeAttribute('open'); openMatrix(); }}
                  >
                    <Icon name="columns" size={13} /> Matriz de trechos{matrixStats.totalTagged ? ` (${matrixStats.totalTagged})` : ''}
                  </button>
                  <div className="mp-divider" />
                  <div className="mp-keys" aria-label="Atalhos de teclado">
                    <span><kbd>/</kbd> Buscar</span>
                    <span><kbd>A</kbd> Adicionar</span>
                    <span><kbd>F</kbd> Filtros</span>
                    <span><kbd>E</kbd> Exportar</span>
                    <span><kbd>Esc</kbd> Limpar seleção</span>
                  </div>
                </div>
              </details>
            </div>
          </div>

          <div className="center-sub">
            <div className="active-filters">
              {facets.map((f) => (
                <button key={f} type="button" className="fchip" onClick={() => toggleFacet(f)} title="Remover filtro">
                  {FACET_LABELS[f]} <Icon name="x" size={11} />
                </button>
              ))}
              {tagFilter && (
                <button type="button" className="fchip" onClick={() => setTagFilter(null)}>
                  #{tagFilter} <Icon name="x" size={11} />
                </button>
              )}
              {folder && (
                <button type="button" className="fchip" onClick={() => setFolder(null)}>
                  Pasta: {folder} <Icon name="x" size={11} />
                </button>
              )}
              {query && (
                <button type="button" className="fchip" onClick={() => setQuery('')}>
                  “{query}” <Icon name="x" size={11} />
                </button>
              )}
              {hasAnyFilter && (
                <button type="button" className="link-btn" onClick={clearAllFilters}>Limpar</button>
              )}
            </div>
            <select
              className="mob-filter"
              aria-label="Filtrar"
              value={mobileFacetValue}
              onChange={(e) => {
                const v = e.target.value;
                setFacets(v === 'all' ? [] : [v as FacetKey]);
              }}
            >
              <option value="all">Todos</option>
              {FACET_KEYS.map((id) => (
                <option key={id} value={id}>{FACET_LABELS[id]}</option>
              ))}
            </select>
            <label className="sortbox">
              Ordenar
              <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
                <option value="added">Mais recentes</option>
                <option value="year">Ano</option>
                <option value="citations">Mais citados</option>
                <option value="title">Título (A–Z)</option>
              </select>
            </label>
          </div>

          <div className="item-list" role="list">
            {!ready && <div className="list-empty">Carregando biblioteca…</div>}
            {ready && filteredItems.length === 0 && (
              <div className="list-empty">
                {library.items.length === 0 ? (
                  <>
                    <EmptyArt kind="library" />
                    <h3>Sua biblioteca está vazia</h3>
                    <p>Adicione por DOI, título, PDF ou arquivo do Zotero. Tudo fica salvo no seu repositório do GitHub.</p>
                    <button type="button" className="btn primary" onClick={() => openAdd('doi')}><Icon name="plus" size={15} /> Adicionar referência</button>
                  </>
                ) : (
                  <>
                    <EmptyArt kind="search" />
                    <h3>Nenhum resultado{query ? ` para “${query}”` : ''}</h3>
                    <p>Revise os termos da busca, tente um operador como <code>autor:</code> ou remova filtros ativos.</p>
                    <button type="button" className="btn" onClick={clearAllFilters}>Limpar busca e filtros</button>
                  </>
                )}
              </div>
            )}
            {filteredItems.map((it) => {
              const selected = it.id === selectedId;
              const bulkChecked = selectedIds.has(it.id);
              const rs = it.readingStatus ?? 'toRead';
              const hasNotes = Boolean(it.notes?.trim()) || Object.values(it.review ?? {}).some((v) => Boolean(v && String(v).trim()));
              const annCount = it.annotations?.length ?? 0;
              const important = (it.tags ?? []).includes(IMPORTANT_TAG);
              const firstAuthor = it.authors[0] ? it.authors[0].family || it.authors[0].name : '';
              const pick = (text: string) => (e: React.MouseEvent) => {
                e.stopPropagation();
                setQuery(text);
              };
              return (
                <div
                  key={it.id}
                  role="listitem"
                  tabIndex={0}
                  aria-current={selected ? 'true' : undefined}
                  className={'item-row' + (selected ? ' selected' : '') + (bulkChecked ? ' bulk-selected' : '')}
                  onClick={() => setSelectedId(it.id)}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedId(it.id);
                    }
                  }}
                >
                  <input
                    type="checkbox"
                    className="row-check"
                    checked={bulkChecked}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => toggleSelect(it.id)}
                    aria-label={`Selecionar ${it.title || 'item'} para ações em lote`}
                    title="Selecionar para ações em lote"
                  />
                  <button
                    type="button"
                    className={'rstat btn-rstat ' + rs}
                    title={(rs === 'read' ? 'Lido' : rs === 'reading' ? 'Lendo' : 'A ler') + ' · clique para alterar'}
                    aria-label={'Status: ' + (rs === 'read' ? 'lido' : rs === 'reading' ? 'lendo' : 'a ler') + '. Clique para alterar.'}
                    onClick={(e) => {
                      e.stopPropagation();
                      cycleReading(it);
                    }}
                  />
                  <div className="item-main">
                    <div className="item-title">{it.title || <span className="missing">Sem título</span>}</div>
                    <div className="item-meta">
                      {it.authors.length > 0 ? (
                        <button type="button" className="meta-btn" onClick={pick(`autor:"${firstAuthor}"`)} title={`Filtrar por ${firstAuthor}`}>
                          {formatAuthorsShort(it.authors, 3)}
                        </button>
                      ) : null}
                      {it.year ? (
                        <span className="meta-sep"> · <button type="button" className="meta-btn" onClick={pick(`ano:${it.year}`)} title={`Filtrar por ${it.year}`}>{it.year}</button></span>
                      ) : null}
                      {it.source ? (
                        <span className="meta-sep"> · <button type="button" className="meta-btn source" onClick={pick(`periódico:"${it.source}"`)} title={`Filtrar por ${it.source}`}>{it.source}</button></span>
                      ) : null}
                      {!it.authors.length && !it.year && !it.source ? <span>Sem metadados</span> : null}
                    </div>
                    {(it.tags.length > 0 || (it.collections?.length ?? 0) > 0) && (
                      <div className="row-labels">
                        {(it.collections ?? []).slice(0, 2).map((c) => (
                          <button
                            type="button"
                            className="label-pill folder"
                            key={'f-' + c}
                            onClick={(e) => { e.stopPropagation(); setFolder(folder === c ? null : c); }}
                            title={`Filtrar pela pasta ${c}`}
                          >
                            <Icon name="folder" size={10} /> {c}
                          </button>
                        ))}
                        {it.tags.slice(0, 4).map((t) => (
                          <button
                            type="button"
                            className={'label-pill tag-c' + tagColorIndex(t) + (t === IMPORTANT_TAG ? ' important' : '')}
                            key={'t-' + t}
                            onClick={(e) => { e.stopPropagation(); setTagFilter(tagFilter === t ? null : t); }}
                            title={`Filtrar por #${t}`}
                          >
                            {t === IMPORTANT_TAG && <Icon name="star" size={9} />}{t}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="item-ind">
                    <button
                      type="button"
                      className={'star-btn' + (important ? ' on' : '')}
                      onClick={(e) => { e.stopPropagation(); toggleImportant(it); }}
                      title={important ? 'Remover de Importantes' : 'Marcar como importante'}
                      aria-label={important ? 'Remover de Importantes' : 'Marcar como importante'}
                      aria-pressed={important}
                    >
                      <Icon name="star" size={14} />
                    </button>
                    {!it.enrichedAt && <i className="dot ochre" title="Sem metadados enriquecidos" />}
                    {(hasNotes || annCount > 0) && (
                      <span className="ind-note" title={annCount > 0 ? `${annCount} marcação(ões) no PDF` : 'Tem fichamento'}>
                        <Icon name="check" size={12} />{annCount > 0 ? annCount : ''}
                      </span>
                    )}
                    {it.citedByCount != null && (
                      <span className="ind-cit" title="Citações (OpenAlex/Crossref)">{it.citedByCount.toLocaleString('pt-BR')} citações</span>
                    )}
                    {it.attachments.length > 0 && pdfTarget(it) ? (
                      <button
                        type="button"
                        className="pdf-pill"
                        title={`Abrir PDF: ${pdfTarget(it)!.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          openAttachment(it, pdfTarget(it)!);
                        }}
                      >
                        <Icon name="file" size={11} /> PDF{it.attachments.length > 1 ? ` ${it.attachments.length}` : ''}
                      </button>
                    ) : it.attachments.length > 0 ? (
                      <span className="ind-pdf" title={it.attachments.map((a) => a.name).join(', ')}>
                        <Icon name="file" size={12} /> {it.attachments.length}
                      </span>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
            </>
          ) : centerTab === 'matrix' ? (
            <MatrixView embedded items={library.items} onClose={() => setCenterTab('library')} onOpenExcerpt={openExcerpt} />
          ) : (
            <ReferencesView
              items={library.items}
              busyLabel={busy}
              onOpenItem={openItemFromReferences}
              onExtractItem={(itemId) => {
                const target = libraryRef.current.items.find((it) => it.id === itemId);
                if (target) void extractPdfRefsForItem(target);
              }}
              onExtract={() => void extractAllPdfRefs()}
              onBack={() => setCenterTab('library')}
            />
          )}
        </section>

        {centerTab === 'library' && (
        <ItemDetail
          item={selectedItem}
          resetToken={reloadNonce}
          mode={mode}
          busy={!!busy}
          onSave={saveItem}
          onEnrich={handleSingleEnrich}
          onExtractPdfRefs={extractPdfRefsForItem}
          onDelete={(it) => setDeleteTarget({ kind: 'item', item: it })}
          onRemoveAttachment={(it, att) => setDeleteTarget({ kind: 'attachment', item: it, attachment: att })}
          onOpenAttachment={openAttachment}
          onOpenAddPdf={() => openAdd('pdf')}
          onBack={() => setSelectedId(null)}
          folders={folders}
          onToast={toast}
          hasPrev={selectedIndex > 0}
          hasNext={selectedIndex >= 0 && selectedIndex < filteredItems.length - 1}
          onPrev={() => {
            const prev = selectedIndex > 0 ? filteredItems[selectedIndex - 1] : null;
            if (prev) setSelectedId(prev.id);
          }}
          onNext={() => {
            const next = selectedIndex >= 0 ? filteredItems[selectedIndex + 1] : null;
            if (next) setSelectedId(next.id);
          }}
        />
        )}
      </main>

      {selectedIds.size > 0 && (
        <div className="bulk-bar" role="region" aria-label="Ações para itens selecionados">
          <div className="bb-count">
            <b>{selectedIds.size}</b> selecionado{selectedIds.size > 1 ? 's' : ''}
          </div>
          <div className="bb-actions">
            <button type="button" className="bb-btn" onClick={() => openExport('selected')} title="Exportar os selecionados">
              <Icon name="download" size={14} /> Exportar
            </button>
            <button
              type="button"
              className={'bb-btn' + (bulkPanel === 'tag' ? ' active' : '')}
              onClick={() => setBulkPanel(bulkPanel === 'tag' ? null : 'tag')}
              aria-expanded={bulkPanel === 'tag'}
            >
              <Icon name="tag" size={14} /> Adicionar tag
            </button>
            <button
              type="button"
              className={'bb-btn' + (bulkPanel === 'folder' ? ' active' : '')}
              onClick={() => setBulkPanel(bulkPanel === 'folder' ? null : 'folder')}
              aria-expanded={bulkPanel === 'folder'}
            >
              <Icon name="folder" size={14} /> Mover para pasta
            </button>
            <button
              type="button"
              className="bb-btn"
              onClick={() => void bulkSetStatus(bulkReadToggle)}
              disabled={saving || !selectedItems.length}
              title={bulkReadToggle === 'read' ? 'Marcar selecionados como lidos' : 'Marcar selecionados como a ler'}
            >
              <Icon name={bulkReadToggle === 'read' ? 'check' : 'book'} size={14} />{' '}
              {bulkReadToggle === 'read' ? 'Marcar lidos' : 'Marcar a ler'}
            </button>
            <button
              type="button"
              className="bb-btn danger"
              onClick={() => {
                if (selectedItems.length) setDeleteTarget({ kind: 'bulk', item: selectedItems[0], items: selectedItems });
              }}
              disabled={saving || !selectedItems.length}
            >
              <Icon name="trash" size={14} /> Excluir
            </button>
          </div>
          {bulkPanel === 'tag' && (
            <form
              className="bb-input"
              onSubmit={(e) => {
                e.preventDefault();
                void bulkAddTag(bulkTag);
              }}
            >
              <input
                className="input"
                autoFocus
                list="bulk-tag-list"
                placeholder="Tag para os selecionados…"
                value={bulkTag}
                onChange={(e) => setBulkTag(e.target.value)}
                aria-label="Tag para os itens selecionados"
              />
              <datalist id="bulk-tag-list">
                {topTags.map(([t]) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
              <button className="btn primary sm" type="submit" disabled={!bulkTag.trim() || saving}>Aplicar tag</button>
            </form>
          )}
          {bulkPanel === 'folder' && (
            <form
              className="bb-input"
              onSubmit={(e) => {
                e.preventDefault();
                void bulkAddFolder(bulkFolder);
              }}
            >
              <input
                className="input"
                autoFocus
                list="bulk-folder-list"
                placeholder="Pasta de destino…"
                value={bulkFolder}
                onChange={(e) => setBulkFolder(e.target.value)}
                aria-label="Pasta para os itens selecionados"
              />
              <datalist id="bulk-folder-list">
                {folders.map((f) => (
                  <option key={f} value={f} />
                ))}
              </datalist>
              <button className="btn primary sm" type="submit" disabled={!bulkFolder.trim() || saving}>Mover</button>
            </form>
          )}
          <button
            type="button"
            className="icon-btn bb-close"
            onClick={clearSelection}
            title="Limpar seleção (Esc)"
            aria-label="Limpar seleção"
          >
            <Icon name="x" size={15} />
          </button>
        </div>
      )}

      {modal === 'add' && (
        <AddModal
          settings={settings}
          mode={mode}
          initialTab={addTab}
          onClose={() => setModal(null)}
          onAddDois={addByDois}
          onAddSearchResult={addSearchResult}
          onAddPdfs={addPdfs}
          onImportItems={importItems}
        />
      )}
      {modal === 'export' && (
        <ExportModal
          format={exportFormat}
          onFormat={setExportFormat}
          scope={exportScope}
          onScope={setExportScope}
          filteredCount={filteredItems.length}
          allCount={library.items.length}
          selectedCount={selectedItems.length}
          onCancel={() => setModal(null)}
          onConfirm={runExport}
        />
      )}
      {modal === 'settings' && (
        <SettingsModal
          settings={settings}
          mode={mode}
          libraryUrl={repoUrl}
          onSave={saveSettings}
          onClose={() => setModal(null)}
          onDisconnect={() => void disconnectGitHub()}
          onResetDemo={() => void resetDemo()}
        />
      )}
      {viewer && (() => {
        const vItem = library.items.find((it) => it.id === viewer.itemId);
        const vAtt = vItem?.attachments.find((a) => a.id === viewer.attachmentId);
        if (!vItem || !vAtt) return null;
        return (
          <Suspense
            fallback={
              <div className="pdf-viewer">
                <div className="pdf-status"><span className="spinner dark" /> Abrindo leitor de PDF…</div>
              </div>
            }
          >
            <PdfViewer
              item={vItem}
              attachment={vAtt}
              annotations={(vItem.annotations ?? []).filter((a) => a.attachmentId === vAtt.id)}
              knownTags={annotationTags}
              initialPage={viewer.page}
              loadBlob={loadAttachmentBlob}
              onChange={(next) => void saveAnnotations(vItem.id, vAtt.id, next)}
              onClose={() => setViewer(null)}
            />
          </Suspense>
        );
      })()}
      {deleteTarget && (() => {
        const bulkList = deleteTarget.kind === 'bulk' ? deleteTarget.items ?? [] : [];
        const title =
          deleteTarget.kind === 'bulk'
            ? `Excluir ${bulkList.length} item(ns) da biblioteca${mode === 'github' ? ' e do GitHub' : ''}?`
            : deleteTarget.kind === 'item'
              ? `Excluir item da biblioteca${mode === 'github' ? ' e do GitHub' : ''}?`
              : `Remover anexo${mode === 'github' ? ' do GitHub' : ''}?`;
        const itemTitle =
          deleteTarget.kind === 'bulk'
            ? bulkList.slice(0, 3).map((it) => it.title || '(sem título)').join('; ') + (bulkList.length > 3 ? `; +${bulkList.length - 3}` : '')
            : deleteTarget.kind === 'item'
              ? deleteTarget.item.title
              : deleteTarget.attachment?.name || '';
        const attachments =
          deleteTarget.kind === 'bulk'
            ? bulkList.flatMap((it) => it.attachments)
            : deleteTarget.kind === 'item'
              ? deleteTarget.item.attachments
              : deleteTarget.attachment
                ? [deleteTarget.attachment]
                : [];
        return (
          <DeleteModal
            title={title}
            itemTitle={itemTitle}
            attachments={attachments}
            mode={mode}
            kind={deleteTarget.kind}
            onCancel={() => setDeleteTarget(null)}
            onConfirm={confirmDelete}
          />
        );
      })()}
      {conflict && (
        <ConflictModal
          onCancel={() => setConflict(null)}
          onReload={() => void reloadFromGitHub()}
          onOverwrite={async () => {
            const r = await commit(() => conflict.next, { force: true });
            if (r === 'ok') {
              setConflict(null);
              toast('success', 'Alteração salva no GitHub.');
            }
          }}
        />
      )}

      {busy && (
        <div className="busy-bar" role="status" aria-live="polite">
          <span className="spinner" /> {busy}
        </div>
      )}

      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={'toast ' + t.kind}>
            <span>{t.text}</span>
            <button onClick={() => setToasts((list) => list.filter((x) => x.id !== t.id))} aria-label="Fechar aviso">
              <Icon name="x" size={13} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
