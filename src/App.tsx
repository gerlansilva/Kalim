import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Annotation, Attachment, Item, Library, Settings } from './types';
import { ConflictError } from './types';
import { AddModal } from './components/AddModal';
import { Icon } from './components/Icon';
import { ItemDetail } from './components/ItemDetail';

// O leitor carrega o pdf.js sob demanda (fica fora do bundle inicial).
const PdfViewer = lazy(() => import('./components/PdfViewer').then((m) => ({ default: m.PdfViewer })));
import { ConflictModal, DeleteModal, ExportModal, SettingsModal } from './components/Modals';
import { enrichItem, itemFromSearchResult, type EnrichSettings, type SearchResult } from './lib/enrich';
import {
  EXPORT_LABELS,
  downloadText,
  exportFilename,
  serializeExport,
  type ExportFormat,
} from './lib/exporters';
import { findDuplicate, parseImportText } from './lib/importers';
import { DemoStorage, GitHubStorage, emptyLibrary, type StorageAdapter } from './lib/storage';
import {
  authorFamily,
  extractDoisFromText,
  formatAuthorsShort,
  formatDoiUrl,
  itemTypeLabel,
  normalizeDoi,
  normalizeTitle,
  nowIso,
  uid,
  uniqueStrings,
} from './lib/util';

const SETTINGS_KEY = 'lsd_settings_v1';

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

type Filter = 'all' | 'pending' | 'enriched' | 'pdf' | 'oa';
type SortKey = 'added' | 'year' | 'citations' | 'title';
type CommitResult = 'ok' | 'skipped' | 'conflict' | 'error';

interface Toast {
  id: string;
  kind: 'success' | 'error' | 'info';
  text: string;
}

const FILTER_LABELS: Record<Filter, string> = {
  all: 'Todos os itens',
  pending: 'Pendentes de enriquecimento',
  enriched: 'Enriquecidos',
  pdf: 'Com PDF',
  oa: 'Acesso aberto',
};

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
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<SortKey>('added');

  const [ready, setReady] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const busyRef = useRef(false);

  const [modal, setModal] = useState<'add' | 'export' | 'settings' | null>(null);
  const [exportFormat, setExportFormat] = useState<ExportFormat>('scopus-csv');
  const [exportScope, setExportScope] = useState<'filtered' | 'all'>('filtered');
  const [deleteTarget, setDeleteTarget] = useState<{ kind: 'item' | 'attachment'; item: Item; attachment?: Attachment } | null>(null);
  const [viewer, setViewer] = useState<{ itemId: string; attachmentId: string } | null>(null);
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

  /* ------------------------------- inicialização ------------------------------- */

  useEffect(() => {
    let cancelled = false;
    const demo = new DemoStorage();
    storageRef.current = demo;
    demo.load().then((lib) => {
      if (cancelled) return;
      setLibraryBoth(lib);
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [setLibraryBoth]);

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
      setRepoUrl(adapter.libraryUrl || '');
      setMode('github');
      setLibraryBoth(adapter.loadedLibrary);
      setSelectedId(null);
      setFilter('all');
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
    const lib = await demo.load();
    storageRef.current = demo;
    setMode('demo');
    setRepoUrl('');
    setLibraryBoth(lib);
    setSelectedId(null);
    setFilter('all');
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

            setBusy(`Enviando PDF ${i + 1}/${files.length} para o GitHub…`);
            const att = await adapter.uploadPdf(file);

            if (existing) {
              const result = await commit((lib) => ({
                ...lib,
                items: lib.items.map((it) =>
                  it.id === existing.id ? { ...it, attachments: [...it.attachments, att], modified: nowIso() } : it,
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
              attachments: [att],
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
              final.attachments = [att];
            } catch {
              final = base;
            }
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

  /* --------------------------------- leitor de PDF --------------------------------- */

  const openAttachment = useCallback((item: Item, attachment: Attachment) => {
    setViewer({ itemId: item.id, attachmentId: attachment.id });
  }, []);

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
      const toDelete = kind === 'item' ? item.attachments.filter((a) => a.fileId) : attachment?.fileId ? [attachment] : [];
      busyRef.current = true;
      setBusy(kind === 'item' ? 'Excluindo item…' : 'Removendo anexo…');
      try {
        for (const att of toDelete) {
          setBusy(`Removendo do GitHub: ${att.name}…`);
          await adapter.deleteAttachment(att, permanent);
        }
        let result: CommitResult = 'ok';
        if (kind === 'item') {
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
          if (kind === 'item' && selectedId === item.id) setSelectedId(null);
          if (kind === 'item' && viewer?.itemId === item.id) setViewer(null);
          if (kind === 'attachment' && attachment && viewer?.attachmentId === attachment.id) setViewer(null);
          const where =
            mode === 'github' && toDelete.length
              ? ' e anexo(s) removido(s) do repositório (o histórico do Git guarda as versões anteriores)'
              : mode === 'demo'
                ? ' (modo local)'
                : '';
          toast('success', kind === 'item' ? `Item excluído${where}.` : `Anexo removido${where}.`);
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
    const q = query.trim().toLowerCase();
    const normQ = q ? normalizeTitle(query) : '';
    const list = library.items.filter((it) => {
      if (filter === 'pending' && it.enrichedAt) return false;
      if (filter === 'enriched' && !it.enrichedAt) return false;
      if (filter === 'pdf' && !it.attachments.length) return false;
      if (filter === 'oa' && !it.openAccess?.isOa) return false;
      if (!q) return true;
      const hay = [
        it.title,
        it.source,
        it.doi,
        it.abstract,
        it.year != null ? String(it.year) : '',
        ...it.authors.map((a) => a.name),
        ...it.keywords,
        ...it.keywordsPlus,
        ...it.tags,
        ...it.subjects,
        ...it.topics,
      ]
        .join(' ')
        .toLowerCase();
      if (hay.includes(q)) return true;
      if (normQ && normalizeTitle(hay).includes(normQ)) return true;
      return false;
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
  }, [library, query, filter, sort]);

  const counts = useMemo(() => {
    const items = library.items;
    return {
      all: items.length,
      pending: items.filter((it) => !it.enrichedAt).length,
      enriched: items.filter((it) => Boolean(it.enrichedAt)).length,
      pdf: items.filter((it) => it.attachments.length > 0).length,
      oa: items.filter((it) => it.openAccess?.isOa).length,
    };
  }, [library]);

  const topTags = useMemo(() => {
    const map = new Map<string, number>();
    for (const it of library.items) for (const t of it.tags ?? []) map.set(t, (map.get(t) ?? 0) + 1);
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]).slice(0, 10);
  }, [library]);

  const selectedItem = useMemo(
    () => (selectedId ? library.items.find((it) => it.id === selectedId) ?? null : null),
    [library, selectedId],
  );

  const runExport = useCallback(() => {
    const items = exportScope === 'all' ? libraryRef.current.items : filteredItems;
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
  }, [exportFormat, exportScope, filteredItems, toast]);

  const openExport = useCallback(() => {
    setExportScope(filteredItems.length === libraryRef.current.items.length ? 'all' : 'filtered');
    setModal('export');
  }, [filteredItems.length]);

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
    setFilter('all');
    setQuery('');
    setModal(null);
    toast('info', 'Biblioteca de exemplo restaurada.');
  }, [setLibraryBoth, toast]);

  /* --------------------------------- render --------------------------------- */

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <div className="logo">L</div>
          <div className="brand-text">
            <b>LitSpace Drive</b>
            <span>biblioteca acadêmica no GitHub</span>
          </div>
        </div>

        <div className="global-search">
          <Icon name="search" size={16} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar por título, autor, DOI, palavra-chave, tag…"
            aria-label="Buscar na biblioteca"
          />
          {query && (
            <button className="search-clear" onClick={() => setQuery('')} aria-label="Limpar busca">
              <Icon name="x" size={14} />
            </button>
          )}
        </div>

        <div className="topbar-right">
          {saving && <span className="saving-pill">Salvando…</span>}
          {mode === 'github' ? (
            <a className="datachip" href={repoUrl} target="_blank" rel="noreferrer" title="Abrir repositório no GitHub">
              <i className="ok" /> GitHub <small>· {settings.githubOwner}/{settings.githubRepo}</small>
              <Icon name="external" size={12} />
            </a>
          ) : (
            <>
              <span className="datachip demo"><i className="amber" /> Modo local <small>· demonstração</small></span>
              <button className="btn primary sm" onClick={connectGitHub} disabled={connecting || !!busy}>
                <Icon name="git" size={15} /> {connecting ? 'Conectando…' : 'Conectar GitHub'}
              </button>
            </>
          )}
          <button className="icon-btn lg" onClick={() => setModal('settings')} title="Configurações" aria-label="Configurações">
            <Icon name="settings" size={18} />
          </button>
        </div>
      </header>

      {mode === 'demo' && (
        <div className="demo-banner">
          <Icon name="info" size={15} />
          <span>
            Você está no <b>modo local</b>: os dados ficam apenas neste navegador, para testar o fluxo. Clique em{' '}
            <b>Conectar GitHub</b> para guardar <code>library.json</code> e <code>attachments/</code> em um repositório seu
            (configure token, repositório e branch em Configurações).
          </span>
        </div>
      )}

      <main className="workspace">
        <aside className="sidebar">
          <div className="side-section">
            <h3>Biblioteca</h3>
            <nav className="side-nav">
              {(
                [
                  ['all', 'Todos os itens', 'book'],
                  ['pending', 'Pendentes', 'sparkles'],
                  ['enriched', 'Enriquecidos', 'check'],
                  ['pdf', 'Com PDF', 'file'],
                  ['oa', 'Acesso aberto', 'external'],
                ] as Array<[Filter, string, 'book' | 'sparkles' | 'check' | 'file' | 'external']>
              ).map(([id, label, icon]) => (
                <button key={id} className={'side-item' + (filter === id ? ' active' : '')} onClick={() => setFilter(id)}>
                  <Icon name={icon} size={15} />
                  <span>{label}</span>
                  <em>{counts[id]}</em>
                </button>
              ))}
            </nav>
          </div>

          {topTags.length > 0 && (
            <div className="side-section">
              <h3>Tags</h3>
              <div className="chips">
                {topTags.map(([tag, n]) => (
                  <button
                    key={tag}
                    className={'chip clickable' + (query === tag ? ' on' : '')}
                    onClick={() => setQuery(query === tag ? '' : tag)}
                    title={`Filtrar por “${tag}”`}
                  >
                    {tag} <em>{n}</em>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="side-section">
            <h3>O que é enriquecido</h3>
            <ul className="enrich-list">
              <li>Referências citadas <em>References</em></li>
              <li>Contagem de citações <em>Cited by</em></li>
              <li>Palavras-chave (Crossref, Europe PMC)</li>
              <li>Resumo e áreas (Crossref, Europe PMC)</li>
              <li>Referências citadas e citações</li>
              <li>Vínculos, instituições e países</li>
              <li>Acesso aberto e links de PDF</li>
            </ul>
            <p className="side-note">
              Sem campos gerados por IA. Exporta no formato que o LitSpace/SpaceCite lê.
            </p>
          </div>

          <div className="side-drive-card">
            <div className="side-drive-head">
              <Icon name={mode === 'github' ? 'git' : 'folder'} size={15} />
              <b>{mode === 'github' ? 'Repositório no GitHub' : 'Armazenamento local'}</b>
            </div>
            {mode === 'github' ? (
              <>
                <a href={repoUrl} target="_blank" rel="noreferrer" className="side-drive-link">
                  {settings.githubOwner}/{settings.githubRepo}
                  {settings.githubPath.trim() ? `/${settings.githubPath.trim().replace(/^\/+|\/+$/g, '')}` : ''}/ <Icon name="external" size={12} />
                </a>
                <small>library.json · revisão {library.revision} · {library.items.length} itens · cada salvamento vira um commit</small>
              </>
            ) : (
              <>
                <small>Dados neste navegador (localStorage). Nada é enviado ao GitHub enquanto não conectar.</small>
                <button className="btn sm block" onClick={connectGitHub} disabled={connecting || !!busy} style={{ marginTop: 8 }}>
                  {connecting ? 'Conectando…' : 'Conectar GitHub'}
                </button>
              </>
            )}
          </div>
        </aside>

        <section className="center">
          <div className="list-toolbar">
            <div className="list-heading">
              <b>{FILTER_LABELS[filter]}</b>
              <span>{filteredItems.length} de {library.items.length}</span>
            </div>
            <div className="toolbar-actions">
              <button className="btn primary" onClick={() => setModal('add')} disabled={!ready || !!busy}>
                <Icon name="plus" size={15} /> Adicionar
              </button>
              <button className="btn" onClick={enrichPending} disabled={!ready || !!busy || counts.pending === 0} title="Buscar metadados no Crossref, Europe PMC e OpenAlex para itens ainda não enriquecidos">
                <Icon name="sparkles" size={15} /> Enriquecer pendentes{counts.pending ? ` (${counts.pending})` : ''}
              </button>
              <button className="btn" onClick={openExport} disabled={!ready || library.items.length === 0} title="Exportar para LitSpace, SpaceCite ou Zotero">
                <Icon name="download" size={15} /> Exportar
              </button>
            </div>
          </div>

          <div className="list-subbar">
            <span className="list-hint">
              {query ? <>Busca: <b>{query}</b></> : 'Clique em um item para ver e editar os metadados completos.'}
            </span>
            <div className="list-controls">
              {mode === 'github' && (
                <button className="link-btn" onClick={() => void reloadFromGitHub()} disabled={!!busy || saving} title="Recarregar library.json do GitHub">
                  <Icon name="refresh" size={14} /> Recarregar
                </button>
              )}
              <label className="sort-label">
                Ordenar
                <select className="select sm" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
                  <option value="added">Mais recentes</option>
                  <option value="year">Ano (decrescente)</option>
                  <option value="citations">Mais citados</option>
                  <option value="title">Título (A–Z)</option>
                </select>
              </label>
            </div>
          </div>

          <div className="item-list" role="list">
            {!ready && <div className="list-empty">Carregando biblioteca…</div>}
            {ready && filteredItems.length === 0 && (
              <div className="list-empty">
                <div className="empty-icon"><Icon name="book" size={24} /></div>
                {library.items.length === 0 ? (
                  <>
                    <h3>Sua biblioteca está vazia</h3>
                    <p>Adicione por DOI, busque por título, envie PDFs ou importe uma exportação do Zotero.</p>
                    <button className="btn primary" onClick={() => setModal('add')}><Icon name="plus" size={15} /> Adicionar referência</button>
                  </>
                ) : (
                  <>
                    <h3>Nenhum item encontrado</h3>
                    <p>Tente limpar a busca ou trocar o filtro.</p>
                    <button className="btn" onClick={() => { setQuery(''); setFilter('all'); }}>Limpar filtros</button>
                  </>
                )}
              </div>
            )}
            {filteredItems.map((it) => {
              const selected = it.id === selectedId;
              const meta = [formatAuthorsShort(it.authors, 3), it.year ? String(it.year) : '', it.source || ''].filter(Boolean).join(' · ');
              return (
                <div
                  key={it.id}
                  role="listitem"
                  tabIndex={0}
                  className={'item-row' + (selected ? ' selected' : '')}
                  onClick={() => setSelectedId(it.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedId(it.id);
                    }
                  }}
                >
                  <div className="item-main">
                    <div className="item-title">{it.title || <span className="missing">(sem título — re-enriqueça pelo DOI {it.doi})</span>}</div>
                    <div className="item-meta">
                      {meta || 'Sem autores/ano/periódico'}
                      {it.doi ? <span className="item-doi"> · {it.doi}</span> : null}
                    </div>
                    <div className="item-badges">
                      <span className="badge subtle">{itemTypeLabel(it.itemType)}</span>
                      {it.citedByCount != null && <span className="badge" title="Citações (OpenAlex/Crossref)">{it.citedByCount.toLocaleString('pt-BR')} citações</span>}
                      {it.references?.length > 0 && <span className="badge" title="Referências citadas disponíveis para exportação">{it.references.length} refs.</span>}
                      {it.openAccess?.isOa && <span className="badge green">OA</span>}
                      {it.attachments.length > 0 && (
                        <span className="badge" title={it.attachments.map((a) => a.name).join(', ')}>
                          <Icon name="file" size={11} /> {it.attachments.length}
                        </span>
                      )}
                      {it.tags.slice(0, 2).map((t) => (
                        <span className="badge tag" key={t}>#{t}</span>
                      ))}
                    </div>
                  </div>
                  <div className="item-side">
                    {it.enrichedAt ? (
                      <span className="enrich-state done" title={`Enriquecido em ${it.enrichedAt}`}><Icon name="check" size={12} /> enriquecido</span>
                    ) : (
                      <span className="enrich-state pending" title="Ainda sem metadados enriquecidos"><Icon name="sparkles" size={12} /> pendente</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="list-footer">
            <span><b>{filteredItems.length}</b> itens exibidos</span>
            <span>·</span>
            <span><b>{counts.enriched}</b> enriquecidos</span>
            <span>·</span>
            <span><b>{counts.pdf}</b> com PDF</span>
            <span className="grow" />
            <span>
              Exportação LitSpace usa CSV compatível com Scopus (colunas <code>References</code>, <code>Cited by</code>, <code>Author Keywords</code>, <code>Index Keywords</code>).
            </span>
          </div>
        </section>

        <ItemDetail
          item={selectedItem}
          resetToken={reloadNonce}
          mode={mode}
          busy={!!busy}
          onSave={saveItem}
          onEnrich={handleSingleEnrich}
          onDelete={(it) => setDeleteTarget({ kind: 'item', item: it })}
          onRemoveAttachment={(it, att) => setDeleteTarget({ kind: 'attachment', item: it, attachment: att })}
          onOpenAttachment={openAttachment}
        />
      </main>

      {modal === 'add' && (
        <AddModal
          settings={settings}
          mode={mode}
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
              attachment={vAtt}
              annotations={(vItem.annotations ?? []).filter((a) => a.attachmentId === vAtt.id)}
              loadBlob={loadAttachmentBlob}
              onChange={(next) => void saveAnnotations(vItem.id, vAtt.id, next)}
              onClose={() => setViewer(null)}
            />
          </Suspense>
        );
      })()}
      {deleteTarget && (
        <DeleteModal
          title={deleteTarget.kind === 'item' ? 'Excluir item da biblioteca e do GitHub?' : 'Remover anexo do GitHub?'}
          itemTitle={deleteTarget.kind === 'item' ? deleteTarget.item.title : deleteTarget.attachment?.name || ''}
          attachments={deleteTarget.kind === 'item' ? deleteTarget.item.attachments : deleteTarget.attachment ? [deleteTarget.attachment] : []}
          mode={mode}
          kind={deleteTarget.kind}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={confirmDelete}
        />
      )}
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
