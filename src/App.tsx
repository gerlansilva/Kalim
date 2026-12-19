import { mergeParsed, registryMatches } from './lib/pdfparse';
import { fetchCitationCounts } from './lib/citerefresh';
import { readCachedLibrary, writeCachedLibrary, cacheKey } from './lib/libcache';
import { Fragment, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Annotation, AnnotationColor, Attachment, FolderFichamento, Item, Library, Settings } from './types';
import { ConflictError } from './types';
import { AddModal } from './components/AddModal';
import { InternetResults } from './components/InternetResults';
import { MetadataModal, blankItem } from './components/MetadataModal';
import { EmptyArt } from './components/EmptyArt';
import { Icon } from './components/Icon';
import { ItemDetail } from './components/ItemDetail';

// O leitor carrega o pdf.js sob demanda (fica fora do bundle inicial).
const PdfViewer = lazy(() => import('./components/PdfReader').then((m) => ({ default: m.PdfViewer })));
import { MatrixView } from './components/MatrixView';
import { WriteView } from './components/WriteView';
import { ConflictModal, ConnectModal, DeleteModal, ExportModal, SettingsModal } from './components/Modals';
import { updateFolderFichamento } from './lib/fichamento';
import { renameLibraryValue, renameSearchField, type RenameKind } from './lib/tags';
import {
  deleteFolderInLibrary,
  folderRenameTarget,
  normalizeFolderName,
  renameFolderInLibrary,
  replaceFolderPrefix,
} from './lib/folders';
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
import { DemoStorage, DriveStorage, GitHubStorage, clearPdfCache, emptyLibrary, type StorageAdapter } from './lib/storage';
import workerUrl from './lib/pdfWorker';
import { GITHUB_OAUTH_READY, GOOGLE_CLIENT_ID } from './config';
import { finishGitHubLogin, startGitHubLogin } from './lib/ghoauth';
import { googleProfile, googleSignOut, requestGoogleToken } from './lib/google';
import {
  canonicalPdfName,
  extractDoisFromText,
  formatAuthorsShort,
  formatBytes,
  formatDoiUrl,
  itemTypeLabel,
  normalizeDoi,
  normalizeTitle,
  nowIso,
  tagColorIndex,
  uid,
  uniqueStrings,
} from './lib/util';

const SETTINGS_KEY = 'lsd_settings_v1';
const AUTOCONNECT_KEY = 'lsd_autoconnect_v1';
const CITE_REFRESH_KEY = 'kalim_cite_refresh_at';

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

type SortKey = 'added' | 'year' | 'citations' | 'title' | 'author' | 'source';
type CommitResult = 'ok' | 'skipped' | 'conflict' | 'error';
type ExportScope = 'filtered' | 'all' | 'selected';

interface Toast {
  id: string;
  kind: 'success' | 'error' | 'info';
  text: string;
}

const STATUS_FACETS: FacetKey[] = ['toRead', 'reading', 'read'];
const FILTER_FACETS: FacetKey[] = ['important', 'pdf', 'oa', 'pending', 'notes', 'annotations'];
const IMPORTANT_TAG = 'importante';

export default function App() {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const [library, setLibrary] = useState<Library>(emptyLibrary);
  const libraryRef = useRef(library);
  const storageRef = useRef<StorageAdapter | null>(null);
  /** PDFs já baixados nesta sessão: reabrir um trecho não baixa de novo do GitHub. */
  const blobCacheRef = useRef<Map<string, Promise<Blob>>>(new Map());
  const [mode, setMode] = useState<'demo' | 'github' | 'drive'>('demo');
  const [repoUrl, setRepoUrl] = useState('');
  const [driveEmail, setDriveEmail] = useState('');
  const cloudName = mode === 'drive' ? 'Google Drive' : 'GitHub';
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [netQuery, setNetQuery] = useState('');
  const [libSearchOpen, setLibSearchOpen] = useState(false);
  const [facets, setFacets] = useState<FacetKey[]>([]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [sort, setSort] = useState<SortKey>('added');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const changeSort = (k: SortKey) => {
    setSort(k);
    setSortDir(k === 'added' || k === 'year' || k === 'citations' ? 'desc' : 'asc');
  };
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [pdfDragOver, setPdfDragOver] = useState(false);
  const pdfDragDepth = useRef(0);
  const [bulkPanel, setBulkPanel] = useState<'tag' | 'folder' | null>(null);
  const [bulkTag, setBulkTag] = useState('');
  const [bulkFolder, setBulkFolder] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);
  const netSearchRef = useRef<HTMLInputElement>(null);

  const [ready, setReady] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const busyRef = useRef(false);

  const [modal, setModal] = useState<'add' | 'export' | 'settings' | 'connect' | null>(null);
  const [metaModal, setMetaModal] = useState<{ item: Item; mode: 'edit' | 'create' } | null>(null);
  const [newTagOpen, setNewTagOpen] = useState(false);
  const [renamingTag, setRenamingTag] = useState<string | null>(null);
  const [addTab, setAddTab] = useState<'doi' | 'title' | 'pdf' | 'import'>('doi');
  const [stateOpen, setStateOpen] = useState(false);
  const [centerTab, setCenterTab] = useState<'library' | 'write'>('library');
  const [folderTab, setFolderTab] = useState<'docs' | 'fichamento'>('docs');
  const [sideOpen, setSideOpen] = useState(false);
  const [sideCollapsed, setSideCollapsed] = useState(() => { try { return localStorage.getItem('kalim-side-collapsed') === '1'; } catch { return false; } });
  const toggleSide = () => setSideCollapsed((v) => { const n = !v; try { localStorage.setItem('kalim-side-collapsed', n ? '1' : '0'); } catch { /* ignora */ } return n; });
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
  type OpenDoc = { itemId: string; attachmentId: string; page?: number; find?: string };
  const [docs, setDocs] = useState<OpenDoc[]>([]);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; item: Item } | null>(null);
  const [pdfMenu, setPdfMenu] = useState<{ x: number; y: number; item: Item } | null>(null);
  const [pdfBusyId, setPdfBusyId] = useState<string | null>(null);
  const [refsBusyId, setRefsBusyId] = useState<string | null>(null);
  const refsBusyRef = useRef<string | null>(null);
  const [rowPanel, setRowPanel] = useState<{ id: string; kind: 'abstract' | 'notes' | 'references' } | null>(null);
  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    window.addEventListener('click', close);
    window.addEventListener('keydown', close);
    window.addEventListener('scroll', close, true);
    return () => { window.removeEventListener('click', close); window.removeEventListener('keydown', close); window.removeEventListener('scroll', close, true); };
  }, [ctxMenu]);
  useEffect(() => {
    if (!pdfMenu) return;
    const close = () => setPdfMenu(null);
    window.addEventListener('click', close);
    window.addEventListener('keydown', close);
    window.addEventListener('scroll', close, true);
    return () => { window.removeEventListener('click', close); window.removeEventListener('keydown', close); window.removeEventListener('scroll', close, true); };
  }, [pdfMenu]);
  const [attachTo, setAttachTo] = useState<string | null>(null);
  const [openFolders, setOpenFolders] = useState<Set<string>>(new Set());
  const [newFolder, setNewFolder] = useState<{ parent: string } | null>(null);
  const [renamingFolder, setRenamingFolder] = useState<string | null>(null);
  const [activeDoc, setActiveDoc] = useState<string | null>(null);
  const docKey = (d: { itemId: string; attachmentId: string }) => d.itemId + '|' + d.attachmentId;
  const viewer = docs.find((d) => docKey(d) === activeDoc) ?? null;
  const closeDocsWhere = useCallback((pred: (d: OpenDoc) => boolean) => {
    setDocs((prev) => {
      const next = prev.filter((d) => !pred(d));
      setActiveDoc((cur) => (cur && next.some((d) => docKey(d) === cur) ? cur : next.length ? docKey(next[next.length - 1]) : null));
      return next;
    });
  }, []);
  const openDoc = useCallback((itemId: string, attachmentId: string, page?: number, find?: string) => {
    const key = itemId + '|' + attachmentId;
    setDocs((prev) => (prev.some((d) => docKey(d) === key) ? prev.map((d) => (docKey(d) === key ? { ...d, page, find } : d)) : [...prev, { itemId, attachmentId, page, find }]));
    setActiveDoc(key);
  }, []);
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

  // Fecha o popover de filtros ao clicar fora.
  useEffect(() => {
    if (!filtersOpen) return;
    const onDown = (e: MouseEvent) => {
      const el = e.target as Element | null;
      if (!el?.closest?.('.filters-wrap')) setFiltersOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [filtersOpen]);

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
    const s0 = settingsRef.current;
    let auto0 = false;
    try {
      auto0 = localStorage.getItem(AUTOCONNECT_KEY) === '1';
    } catch {
      auto0 = false;
    }
    const ckey = cacheKey(s0.githubOwner, s0.githubRepo, s0.githubBranch, s0.githubPath);
    const cachedP = auto0 && s0.githubToken.trim() && s0.githubOwner.trim() && s0.githubRepo.trim() ? readCachedLibrary(ckey) : Promise.resolve(null);
    Promise.all([demo.load(), cachedP]).then(async ([lib, cached]) => {
      if (cancelled) return;
      if (cached) {
        cachedViewRef.current = true;
        setLibraryBoth(cached);
        setMode('github');
      } else {
        setLibraryBoth(lib);
      }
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
        cachedViewRef.current = false;
        setLibraryBoth(adapter.loadedLibrary);
        if (!cached) {
          setSelectedId(null);
          setFacets([]);
          setFolder(null);
          setTagFilter(null);
          setSelectedIds(new Set());
          setQuery('');
        }
      } catch (e) {
        if (cachedViewRef.current) {
          cachedViewRef.current = false;
          setMode('demo');
          setLibraryBoth(lib);
        }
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

  useEffect(() => {
    if (mode !== 'github' || cachedViewRef.current) return;
    const s = settingsRef.current;
    const key = cacheKey(s.githubOwner, s.githubRepo, s.githubBranch, s.githubPath);
    const t = window.setTimeout(() => void writeCachedLibrary(key, library), 1200);
    return () => window.clearTimeout(t);
  }, [library, mode]);

  const cachedViewRef = useRef(false);
  const citeBusyRef = useRef(false);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const pendingSaveRef = useRef<Library | null>(null);
  const commit = useCallback(
    async (updater: (lib: Library) => Library | null, opts: { force?: boolean; optimistic?: boolean } = {}): Promise<CommitResult> => {
      const adapter = storageRef.current;
      if (!adapter) return 'error';
      if (cachedViewRef.current) {
        toast('info', 'Conectando ao GitHub… espere um instante para editar.');
        return 'skipped';
      }
      const base = libraryRef.current;
      const updated = updater(base);
      if (!updated) return 'skipped';
      const stamped: Library = {
        ...updated,
        version: 1,
        revision: (base.revision || 0) + 1,
        updatedAt: nowIso(),
      };
      if (opts.optimistic) {
        // Mostra na hora e grava em segundo plano; só a versão mais nova vai para o servidor.
        libraryRef.current = stamped;
        setLibrary(stamped);
        pendingSaveRef.current = stamped;
        setSaving(true);
        saveChainRef.current = saveChainRef.current.then(async () => {
          const next = pendingSaveRef.current;
          if (!next) return;
          pendingSaveRef.current = null;
          try {
            await adapter.save(next);
          } catch (e) {
            if (e instanceof ConflictError) setConflict({ next });
            else toast('error', e instanceof Error ? e.message : 'Falha ao salvar a biblioteca.');
          } finally {
            if (!pendingSaveRef.current) setSaving(false);
          }
        });
        return 'ok';
      }
      await saveChainRef.current;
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
      setModal('connect');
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

  /** Entrada simples: com a chave, descobre o usuário, cria (se faltar) o repositório privado e conecta. */
  const connectWithToken = useCallback(async (token: string): Promise<string | void> => {
    const api = async (path: string, init?: RequestInit) =>
      fetch('https://api.github.com' + path, {
        ...init,
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
      });
    try {
      const u = await api('/user');
      if (u.status === 401) return 'Chave não aceita pelo GitHub.';
      if (!u.ok) return 'Não consegui falar com o GitHub.';
      const login: string = (await u.json()).login;
      const name = settingsRef.current.githubRepo.trim() || 'kalim-biblioteca';
      const owner = settingsRef.current.githubOwner.trim() || login;
      const r = await api(`/repos/${owner}/${name}`);
      if (r.status === 404) {
        const c = await api('/user/repos', {
          method: 'POST',
          body: JSON.stringify({ name, private: true, auto_init: true, description: 'Biblioteca do Kalim' }),
        });
        if (!c.ok) return 'Não consegui criar o repositório. A chave precisa do acesso "repo".';
      } else if (!r.ok) {
        return 'Não consegui acessar o repositório.';
      }
      const next = { ...settingsRef.current, githubToken: token, githubOwner: owner, githubRepo: name, githubBranch: settingsRef.current.githubBranch || 'main' };
      setSettings(next);
      settingsRef.current = next;
      try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(next)); } catch { /* ignora */ }
      setModal(null);
      await connectGitHub();
    } catch {
      return 'Sem conexão com o GitHub.';
    }
  }, [connectGitHub]);

  const connectDrive = useCallback(async (silent = false): Promise<string | void> => {
    if (busyRef.current) return;
    setConnecting(true);
    try {
      const first = await requestGoogleToken(silent);
      const prof = await googleProfile(first);
      // token vencido (1 h): tenta renovar sem tela; se o navegador não deixar, abre a janelinha
      const getToken = async () => {
        try {
          return await requestGoogleToken(true);
        } catch {
          return requestGoogleToken(false);
        }
      };
      const adapter = await DriveStorage.connect(getToken);
      storageRef.current = adapter;
      try {
        localStorage.setItem(AUTOCONNECT_KEY, 'drive');
      } catch {
        // ignora
      }
      setRepoUrl('');
      setDriveEmail(prof.email);
      setMode('drive');
      setLibraryBoth(adapter.loadedLibrary);
      setSelectedId(null);
      setFacets([]);
      setFolder(null);
      setTagFilter(null);
      setSelectedIds(new Set());
      setQuery('');
      setModal(null);
      if (!silent) toast('success', `Conectado ao Google Drive${prof.email ? ' · ' + prof.email : ''}`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Falha ao entrar com o Google.';
      if (!silent) return msg;
    } finally {
      setConnecting(false);
    }
  }, [setLibraryBoth, toast]);

  // Ao abrir: volta do GitHub (?code=…) ou reconecta ao Google sem tela
  const loginInitRef = useRef(false);
  useEffect(() => {
    if (!ready || loginInitRef.current) return;
    loginInitRef.current = true;
    void (async () => {
      try {
        const tok = await finishGitHubLogin();
        if (tok) {
          const msg = await connectWithToken(tok);
          if (msg) toast('error', msg);
          return;
        }
      } catch (e) {
        toast('error', e instanceof Error ? e.message : 'Falha ao entrar com o GitHub.');
        return;
      }
      let auto = '';
      try {
        auto = localStorage.getItem(AUTOCONNECT_KEY) || '';
      } catch {
        auto = '';
      }
      if (auto === 'drive' && GOOGLE_CLIENT_ID) await connectDrive(true);
    })();
  }, [ready, connectWithToken, connectDrive, toast]);

  const disconnectGitHub = useCallback(async () => {
    const demo = new DemoStorage();
    const wasDrive = storageRef.current?.mode === 'drive';
    try {
      localStorage.removeItem(AUTOCONNECT_KEY);
    } catch {
      // ignora
    }
    if (wasDrive) {
      googleSignOut();
      setDriveEmail('');
    }
    blobCacheRef.current.clear();
    if (storageRef.current?.mode === 'github') void clearPdfCache();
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
    toast('info', wasDrive ? 'Desconectado do Google. De volta ao modo local.' : 'Desconectado do GitHub. De volta ao modo local. O token salvo continua em Configurações.');
  }, [setLibraryBoth, toast]);

  const reloadFromGitHub = useCallback(async () => {
    const adapter = storageRef.current;
    if (!adapter?.reload) return;
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(`Recarregando do ${adapter.label}…`);
    try {
      const lib = await adapter.reload();
      setLibraryBoth(lib);
      setReloadNonce((n) => n + 1);
      setConflict(null);
      toast('info', `Biblioteca recarregada do ${adapter.label}.`);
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
    async (input: string, opts?: { fetchPdf?: boolean }) => {
      const fetchOa = opts?.fetchPdf !== false;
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
        let attachedExisting = 0;
        let pdfAdded = 0;
        let pdfBlocked = 0;
        let duplicates = 0;
        let failed = 0;
        let lastError = '';
        let lastAddedId = '';
        const findPdfMod = fetchOa ? await import('./lib/findpdf') : null;
        for (let i = 0; i < candidates.length; i++) {
          const raw = candidates[i];
          const norm = normalizeDoi(raw) || raw;
          const adapter = storageRef.current;
          const fresh = libraryRef.current.items.find((it) => normalizeDoi(it.doi) === norm) ?? null;
          if (fresh) {
            let attached = false;
            const hasPdf = fresh.attachments.some((a) => Boolean(a.fileId || a.repoPath));
            if (findPdfMod && adapter && !hasPdf) {
              try {
                setBusy(`Buscando PDF de acesso aberto para item existente (${i + 1}/${candidates.length})…`);
                const r = await findPdfMod.findPdf(fresh, settingsRef.current.mailto);
                if (r.file) {
                  setBusy(`Enviando PDF (${i + 1}/${candidates.length})…`);
                  const att = await adapter.uploadPdf(r.file, canonicalPdfName(fresh, r.file.name));
                  const result = await commit((lib) => ({
                    ...lib,
                    items: lib.items.map((it) =>
                      it.id === fresh.id ? { ...it, attachments: [...it.attachments, att], modified: nowIso() } : it,
                    ),
                  }));
                  if (result === 'ok') {
                    attachedExisting++;
                    lastAddedId = fresh.id;
                    attached = true;
                  } else if (result === 'conflict') {
                    duplicates++;
                    break;
                  }
                } else if (r.page) {
                  pdfBlocked++;
                }
              } catch {
                // sem PDF de acesso aberto: segue como duplicado
              }
            }
            if (!attached) duplicates++;
            continue;
          }
          setBusy(`Buscando metadados (${i + 1}/${candidates.length})…`);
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
            let final = enriched;
            let gotPdf = false;
            if (findPdfMod && adapter) {
              try {
                setBusy(`Buscando PDF de acesso aberto (${i + 1}/${candidates.length})…`);
                const r = await findPdfMod.findPdf(enriched, settingsRef.current.mailto);
                if (r.file) {
                  setBusy(`Enviando PDF (${i + 1}/${candidates.length})…`);
                  const att = await adapter.uploadPdf(r.file, canonicalPdfName(enriched, r.file.name));
                  final = { ...enriched, attachments: [att] };
                  gotPdf = true;
                } else if (r.page) {
                  pdfBlocked++;
                }
              } catch {
                // adiciona só os metadados
              }
            }
            const result = await commit((lib) => ({ ...lib, items: [...lib.items, final] }));
            if (result === 'ok') {
              added++;
              if (gotPdf) pdfAdded++;
              lastAddedId = final.id;
            } else if (result === 'conflict' || result === 'error') {
              if (result === 'error') failed++;
              break;
            }
          } catch (e) {
            failed++;
            lastError = e instanceof Error ? e.message : '';
          }
        }
        if (added || attachedExisting) {
          if (lastAddedId) setSelectedId(lastAddedId);
          const parts: string[] = [];
          if (added) parts.push(`${added} item(ns) adicionado(s)`);
          if (attachedExisting) parts.push(`${attachedExisting} PDF(s) anexado(s) a item(ns) existente(s)`);
          if (pdfAdded) parts.push(`${pdfAdded} com PDF`);
          if (duplicates) parts.push(`${duplicates} duplicado(s)`);
          if (failed) parts.push(`${failed} falha(s)`);
          let message = parts.join(', ') + '.';
          if (fetchOa && pdfAdded === 0 && attachedExisting === 0 && added > 0) {
            message += pdfBlocked
              ? ' O PDF de acesso aberto existe, mas o site bloqueou o download automático; use “Arquivo” no item para abrir a página ou buscar no Google.'
              : ' Nenhum PDF de acesso aberto encontrado.';
          }
          toast('success', message + (failed && lastError ? ' ' + lastError : ''));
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
          // Como o Paperpile faz por padrão: tenta baixar e anexar o PDF de acesso aberto.
          let pdfAttached = false;
          try {
            const adapter = storageRef.current;
            if (adapter) {
              setBusy('Procurando PDF de acesso aberto…');
              const { findPdf } = await import('./lib/findpdf');
              const rpdf = await findPdf(final, settingsRef.current.mailto);
              if (rpdf.file) {
                setBusy('Enviando PDF…');
                const att = await adapter.uploadPdf(rpdf.file, canonicalPdfName(final, rpdf.file.name));
                const saved = await commit((lib) => ({
                  ...lib,
                  items: lib.items.map((it) =>
                    it.id === final.id ? { ...it, attachments: [...it.attachments, att], modified: nowIso() } : it,
                  ),
                }));
                pdfAttached = saved === 'ok';
              }
            }
          } catch {
            // sem PDF de acesso aberto: mantém só a referência
          }
          toast(
            'success',
            pdfAttached
              ? 'Trabalho adicionado com PDF.'
              : final.enrichedAt
                ? 'Trabalho adicionado (sem PDF de acesso aberto).'
                : 'Trabalho adicionado (enriquecimento falhou; tente re-enriquecer).',
          );
        }
      });
    },
    [commit, enrichSettings, runBusy, toast],
  );

  const addPdfs = useCallback(
    async (files: File[], forItemId?: string) => {
      await runBusy('Processando PDF(s)…', async () => {
        const { extractPdfInfo } = await import('./lib/pdf');
        let added = 0;
        let attached = 0;
        let failed = 0;
        let lastError = '';
        let toOpen: { itemId: string; attId: string } | null = null;
        const target = forItemId ?? attachTo;
        const targetItem = target ? libraryRef.current.items.find((it) => it.id === target) ?? null : null;
        for (let i = 0; i < files.length; i++) {
          const file = files[i];
          const adapter = storageRef.current;
          if (!adapter) break;
          try {
            setBusy(`Lendo PDF ${i + 1}/${files.length}: ${file.name}…`);
            let info: { doi?: string; title?: string; parsed?: import('./lib/pdfparse').ParsedArticle } = {};
            try {
              info = await extractPdfInfo(file);
            } catch {
              info = {};
            }
            const doi = info.doi ? normalizeDoi(info.doi) || info.doi : '';
            const existing = targetItem ?? (doi ? findDuplicate(libraryRef.current.items, { doi } as Item) : null);

            if (existing) {
              setBusy(`Enviando PDF ${i + 1}/${files.length} para o ${storageRef.current?.label ?? 'GitHub'}…`);
              // Renomeia no repositório com a chave do artigo (ex.: zupic2015bibliometric-a1b2c3d4.pdf).
              const att = await adapter.uploadPdf(file, canonicalPdfName(existing, file.name));
              const result = await commit((lib) => ({
                ...lib,
                items: lib.items.map((it) =>
                  it.id === existing.id ? mergeParsed({ ...it, attachments: [...it.attachments, att], modified: nowIso() }, info.parsed) : it,
                ),
              }));
              if (result === 'ok') {
                attached++;
                toOpen = { itemId: existing.id, attId: att.id };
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
            const pdfTitle = info.parsed?.title || '';
            if (pdfTitle && final !== base && !registryMatches(pdfTitle, info.parsed?.year, final)) {
              const cand = final;
              final = { ...base, title: pdfTitle, pendingMatch: cand };
            }
            final = mergeParsed(final, info.parsed);
            setBusy(`Enviando PDF ${i + 1}/${files.length} para o ${storageRef.current?.label ?? 'GitHub'}…`);
            const att = await adapter.uploadPdf(file, canonicalPdfName(final, file.name));
            final = { ...final, attachments: [att] };
            const result = await commit((lib) => ({ ...lib, items: [...lib.items, final] }));
            if (result === 'ok') {
              added++;
              toOpen = { itemId: final.id, attId: att.id };
              setSelectedId(final.id);
            } else if (result === 'conflict') break;
            else failed++;
          } catch (e) {
            failed++;
            lastError = e instanceof Error ? e.message : '';
          }
        }
        if (toOpen && files.length === 1) openDoc(toOpen.itemId, toOpen.attId);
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
    [commit, enrichSettings, runBusy, toast, attachTo, openDoc],
  );

  /* Arraste e solte PDFs em qualquer lugar do app (fora dos modais). */
  const dragHasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  const dragInsideModal = (e: React.DragEvent) => Boolean((e.target as HTMLElement | null)?.closest?.('.modal-backdrop'));
  const onAppDragEnter = useCallback((e: React.DragEvent) => {
    if (!dragHasFiles(e) || dragInsideModal(e)) return;
    e.preventDefault();
    pdfDragDepth.current += 1;
    setPdfDragOver(true);
  }, []);
  const onAppDragOver = useCallback((e: React.DragEvent) => {
    if (!dragHasFiles(e) || dragInsideModal(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }, []);
  const onAppDragLeave = useCallback((e: React.DragEvent) => {
    if (!dragHasFiles(e) || dragInsideModal(e)) return;
    pdfDragDepth.current = Math.max(0, pdfDragDepth.current - 1);
    if (!pdfDragDepth.current) setPdfDragOver(false);
  }, []);
  const onAppDrop = useCallback(
    (e: React.DragEvent) => {
      if (!dragHasFiles(e) || dragInsideModal(e)) return;
      e.preventDefault();
      pdfDragDepth.current = 0;
      setPdfDragOver(false);
      const all = Array.from(e.dataTransfer.files ?? []);
      const pdfs = all.filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
      if (!pdfs.length) {
        toast('info', 'Solte arquivos PDF para adicionar à biblioteca.');
        return;
      }
      if (pdfs.length < all.length) {
        toast('info', `${all.length - pdfs.length} arquivo(s) ignorado(s): só PDFs são aceitos.`);
      }
      void addPdfs(pdfs);
    },
    [addPdfs, toast],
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
      }), { optimistic: true });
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
      }), { optimistic: true });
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
      }), { optimistic: true });
    },
    [commit],
  );


  /* --------------------------- atualização de citações --------------------------- */

  const refreshCitations = useCallback(
    async (opts: { silent?: boolean; ids?: Set<string> } = {}) => {
      if (citeBusyRef.current || cachedViewRef.current) return;
      const all = libraryRef.current.items.filter((it) => (!opts.ids || opts.ids.has(it.id)) && (it.doi || it.openAlexId));
      if (!all.length) {
        if (!opts.silent) toast('info', 'Nenhum item com DOI para atualizar.');
        return;
      }
      citeBusyRef.current = true;
      if (!opts.silent) setBusy(`Atualizando citações… 0/${all.length}`);
      try {
        const ups = await fetchCitationCounts(all, settingsRef.current.mailto, (d, t) => {
          if (!opts.silent) setBusy(`Atualizando citações… ${Math.min(d, t)}/${t}`);
        });
        const stamp = nowIso();
        const map = new Map(ups.map((u) => [u.id, u.count]));
        const before = new Map(all.map((it) => [it.id, it.citedByCount ?? 0]));
        let changed = 0;
        let delta = 0;
        for (const [id, n] of map) {
          if ((before.get(id) ?? 0) !== n) {
            changed += 1;
            delta += n - (before.get(id) ?? 0);
          }
        }
        if (map.size) {
          await commit(
            (lib) => ({
              ...lib,
              items: lib.items.map((it) => (map.has(it.id) ? { ...it, citedByCount: map.get(it.id)!, citedAt: stamp } : it)),
            }),
            { optimistic: true },
          );
        }
        try { localStorage.setItem(CITE_REFRESH_KEY, String(Date.now())); } catch { /* ignora */ }
        if (!opts.silent || changed) {
          toast(
            'success',
            changed
              ? `Citações atualizadas: ${changed} ${changed === 1 ? 'item mudou' : 'itens mudaram'} (${delta >= 0 ? '+' : ''}${delta} no total).`
              : `Citações conferidas em ${map.size} ${map.size === 1 ? 'item' : 'itens'}; nada mudou.`,
          );
        }
      } catch (e) {
        if (!opts.silent) toast('error', e instanceof Error ? e.message : 'Não foi possível atualizar as citações.');
      } finally {
        citeBusyRef.current = false;
        if (!opts.silent) setBusy(null);
      }
    },
    [commit, toast],
  );

  // Uma vez por semana, ao abrir a biblioteca conectada, confere as citações em segundo plano.
  useEffect(() => {
    if (mode === 'demo' || connecting || cachedViewRef.current || !library.items.length) return;
    let last = 0;
    try { last = Number(localStorage.getItem(CITE_REFRESH_KEY) || 0); } catch { last = 0; }
    if (Date.now() - last < 7 * 24 * 3600 * 1000) return;
    const t = window.setTimeout(() => void refreshCitations({ silent: true }), 6000);
    return () => window.clearTimeout(t);
  }, [mode, connecting, library.items.length, refreshCitations]);

  /* --------------------------------- leitor de PDF --------------------------------- */

  const openAttachment = useCallback((item: Item, attachment: Attachment, page?: number, find?: string) => {
    openDoc(item.id, attachment.id, page, find);
  }, [openDoc]);

  const openExcerpt = useCallback((itemId: string, attachmentId: string, page: number) => {
    openDoc(itemId, attachmentId, page);
  }, [openDoc]);

  const openWrite = useCallback(() => {
    setSelectedId(null);
    setNetQuery('');
    setCenterTab('write');
    setSideOpen(false);
    setStateOpen(false);
  }, []);

  const loadAttachmentBlob = useCallback(async (attachment: Attachment): Promise<Blob> => {
    const adapter = storageRef.current;
    if (!adapter) throw new Error('Armazenamento indisponível.');
    const key = [adapter.mode, attachment.id, attachment.fileId || attachment.repoPath || '', attachment.size ?? ''].join('|');
    const cache = blobCacheRef.current;
    const hit = cache.get(key);
    if (hit) {
      cache.delete(key);
      cache.set(key, hit);
      return hit;
    }
    const pending = adapter.getAttachmentBlob(attachment).catch((e) => {
      cache.delete(key);
      throw e;
    });
    cache.set(key, pending);
    while (cache.size > 8) {
      const oldest = cache.keys().next().value;
      if (!oldest) break;
      cache.delete(oldest);
    }
    return pending;
  }, []);

  const extractRefsFromPdf = useCallback(
    async (item: Item): Promise<void> => {
      if (refsBusyRef.current === item.id) return;
      const current = libraryRef.current.items.find((x) => x.id === item.id) ?? item;
      const att = current.attachments.find((a) => Boolean(a.fileId || a.repoPath)) ?? current.attachments[0];
      if (!att) {
        toast('info', 'Este item não tem PDF anexado para extrair referências.');
        return;
      }
      refsBusyRef.current = item.id;
      setRefsBusyId(item.id);
      toast('info', 'Lendo as referências do PDF…');
      try {
        // Baixa o PDF e carrega o leitor em paralelo: no GitHub, o download é a parte mais lenta.
        const [blob, { extractPdfInfo }] = await Promise.all([
          loadAttachmentBlob(att),
          import('./lib/pdf'),
        ]);
        const info = await extractPdfInfo(new File([blob], att.name || 'artigo.pdf', { type: 'application/pdf' }));
        const refs = info.parsed?.references ?? [];
        if (!refs.length) {
          toast('info', 'Não achei uma lista de referências neste PDF. No leitor, selecione o texto das referências e use o botão de lista para adicioná-las.');
          return;
        }
        const pages = info.parsed?.referencePages;
        const result = await commit((lib) => ({
          ...lib,
          items: lib.items.map((x) => (x.id === item.id ? { ...x, references: refs, refPages: pages, modified: nowIso() } : x)),
        }));
        if (result === 'ok') {
          toast('success', `${refs.length} ${refs.length === 1 ? 'referência lida' : 'referências lidas'} do PDF.`);
        }
      } catch (e) {
        toast('error', e instanceof Error ? e.message : 'Não consegui ler o PDF.');
      } finally {
        refsBusyRef.current = null;
        setRefsBusyId(null);
      }
    },
    [commit, loadAttachmentBlob, toast],
  );

  const createFolder = useCallback(async (parent: string, name: string) => {
    const clean = normalizeFolderName(name);
    if (!clean) return;
    const path = parent ? parent + '/' + clean : clean;
    await commit((lib) => ({ ...lib, folders: Array.from(new Set([...(lib.folders ?? []), path])) }));
    if (parent) setOpenFolders((prev) => new Set(prev).add(parent));
  }, [commit]);
  const renameFolder = useCallback(async (path: string, name: string) => {
    const target = folderRenameTarget(path, name);
    if (!target) return;
    const stamp = nowIso();
    const result = await commit((lib) => renameFolderInLibrary(lib, path, name, stamp));
    if (result === 'ok') {
      const rep = (p: string) => replaceFolderPrefix(p, path, target);
      setOpenFolders((prev) => new Set(Array.from(prev, rep)));
      setFolder((cur) => (cur ? rep(cur) : cur));
      toast('success', `Pasta renomeada para “${target}”.`);
    }
  }, [commit, toast]);
  const deleteFolder = useCallback(async (path: string) => {
    const lib = libraryRef.current;
    const known = [...(lib.folders ?? []), ...lib.items.flatMap((it) => it.collections ?? [])];
    const hasSubs = known.some((f) => f.startsWith(path + '/'));
    const ok = window.confirm(
      `Excluir a pasta “${path}”${hasSubs ? ' e suas subpastas' : ''}? Os itens continuam na biblioteca.`,
    );
    if (!ok) return;
    const stamp = nowIso();
    const result = await commit((cur) => deleteFolderInLibrary(cur, path, stamp));
    if (result === 'ok') {
      setOpenFolders((prev) => new Set(Array.from(prev).filter((p) => p !== path && !p.startsWith(path + '/'))));
      setFolder((cur) => {
        if (cur && (cur === path || cur.startsWith(path + '/'))) {
          setFolderTab('docs');
          return null;
        }
        return cur;
      });
      setRenamingFolder((cur) => (cur === path ? null : cur));
      toast('success', `Pasta “${path}” excluída.`);
    }
  }, [commit, toast]);
  const moveToFolder = useCallback(async (itemId: string, path: string) => {
    await commit((lib) => ({ ...lib, items: lib.items.map((it) => (it.id === itemId ? { ...it, collections: Array.from(new Set([...(it.collections ?? []), path])) } : it)) }), { optimistic: true });
  }, [commit]);
  const renameCategory = useCallback(
    async (color: AnnotationColor, name: string) => {
      await commit((lib) => ({ ...lib, categories: { ...(lib.categories ?? {}), [color]: name.trim().slice(0, 40) } }), { optimistic: true });
    },
    [commit],
  );

  /** Renomeia autor, palavra-chave, tag, IES ou país em toda a biblioteca. */
  const renameValue = useCallback(
    async (kind: RenameKind, from: string, to: string) => {
      const fromText = from.trim();
      const target = to.trim();
      if (!fromText || !target || fromText === target) return;
      const field = renameSearchField(kind);
      const oldTok = `${field}:"${fromText.replace(/"/g, '')}"`;
      const newTok = `${field}:"${target.replace(/"/g, '')}"`;
      setQuery((q) => (q.includes(oldTok) ? q.split(oldTok).join(newTok) : q));
      if (kind === 'tag') setTagFilter((cur) => (cur === fromText ? target : cur));
      await commit((lib) => ({ ...lib, items: renameLibraryValue(lib.items, kind, fromText, target) }), { optimistic: true });
      toast('success', `“${fromText}” renomeado para “${target}” em toda a biblioteca.`);
    },
    [commit, toast],
  );

  const updateFichamento = useCallback(
    (path: string, updater: (current: FolderFichamento) => FolderFichamento) => {
      const stamp = nowIso();
      void commit((lib) => updateFolderFichamento(lib, path, updater, stamp), { optimistic: true });
    },
    [commit],
  );

  const addRefsToItem = useCallback(
    (itemId: string, refs: string[], page = 0): number => {
      const it = libraryRef.current.items.find((x) => x.id === itemId);
      const have = new Set((it?.references ?? []).map((r) => normalizeTitle(r)));
      const fresh = refs.filter((r) => !have.has(normalizeTitle(r)));
      if (fresh.length) {
        void commit((lib) => ({
          ...lib,
          items: lib.items.map((x) =>
            x.id === itemId
              ? {
                  ...x,
                  references: [...(x.references ?? []), ...fresh],
                  refPages: [...(x.refPages ?? (x.references ?? []).map(() => 0)), ...fresh.map(() => page)],
                  modified: nowIso(),
                }
              : x,
          ),
        }), { optimistic: true });
      }
      toast('info', fresh.length ? `${fresh.length} ${fresh.length === 1 ? 'referência adicionada' : 'referências adicionadas'}` : 'Nenhuma referência nova');
      return fresh.length;
    },
    [commit, toast],
  );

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
      }), { optimistic: true });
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
          setBusy(`Removendo do ${storageRef.current?.label ?? 'GitHub'}: ${att.name}…`);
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
            closeDocsWhere((d) => bulkIds.has(d.itemId));
          } else if (kind === 'item') {
            setSelectedIds((prev) => {
              if (!prev.has(item.id)) return prev;
              const next = new Set(prev);
              next.delete(item.id);
              return next;
            });
            if (selectedId === item.id) setSelectedId(null);
            closeDocsWhere((d) => d.itemId === item.id);
          }
          if (kind === 'attachment' && attachment) closeDocsWhere((d) => d.attachmentId === attachment.id);
          const where =
            mode !== 'demo' && toDelete.length
              ? (mode === 'github' ? ' e anexo(s) removido(s) do repositório (o histórico do Git guarda as versões anteriores)' : ' e anexo(s) removido(s) do Drive')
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
    [commit, deleteTarget, mode, selectedId, toast, closeDocsWhere],
  );

  /* --------------------------------- exportar --------------------------------- */

  const filteredItems = useMemo(() => {
    const list = library.items.filter((it) => {
      if (folder && !(it.collections ?? []).some((c) => c === folder || c.startsWith(folder + '/'))) return false;
      if (tagFilter && !(it.tags ?? []).includes(tagFilter)) return false;
      if (!matchesFacets(it, facets)) return false;
      if (!matchesQuery(it, query)) return false;
      return true;
    });
    const dir = sortDir === 'asc' ? 1 : -1;
    const au = (i: Item) => (i.authors[0]?.family || i.authors[0]?.name || '');
    const key = (i: Item): string | number | null => {
      switch (sort) {
        case 'year': return i.year ?? null;
        case 'citations': return i.citedByCount ?? null;
        case 'title': return i.title || null;
        case 'author': return au(i) || null;
        case 'source': return i.source || null;
        default: return i.created || null;
      }
    };
    const sorted = [...list].sort((a, b) => {
      const x = key(a), y = key(b);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'pt-BR');
      return c * dir || a.title.localeCompare(b.title, 'pt-BR');
    });
    return sorted;
  }, [library, query, facets, sort, sortDir, folder, tagFilter]);

  const inFolder = (it: Item, path: string) => (it.collections ?? []).some((c) => c === path || c.startsWith(path + '/'));
  const folderCount = (path: string) => library.items.filter((it) => inFolder(it, path)).length;
  const matrixItems = useMemo(
    () => (folder ? library.items.filter((it) => inFolder(it, folder)) : []),
    [library, folder],
  );
  const renderFolderNodes = (parent: string): React.ReactNode => {
    const prefix = parent ? parent + '/' : '';
    const kids = new Set<string>();
    for (const f of folders) if (f.startsWith(prefix)) kids.add(prefix + f.slice(prefix.length).split('/')[0]);
    return Array.from(kids).sort((a, b) => a.localeCompare(b, 'pt-BR')).map((path) => {
      const name = path.slice(prefix.length);
      const hasKids = folders.some((f) => f.startsWith(path + '/'));
      const open = openFolders.has(path);
      return (
        <div key={path}>
          <div
            className={'ftree-row' + (folder === path ? ' on' : '')}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { const id = e.dataTransfer.getData('text/kalim-item'); if (id) void moveToFolder(id, path); }}
          >
            <button type="button" className="ftree-chev" aria-label={open ? 'Recolher' : 'Expandir'} onClick={() => setOpenFolders((prev) => { const n = new Set(prev); if (n.has(path)) n.delete(path); else n.add(path); return n; })} style={{ visibility: hasKids ? 'visible' : 'hidden' }}>
              <Icon name="chevron" size={11} style={{ transform: open ? 'rotate(90deg)' : undefined }} />
            </button>
            {renamingFolder === path ? (
              <input
                autoFocus
                className="ftree-input"
                defaultValue={name}
                aria-label={`Novo nome da pasta ${name}`}
                onBlur={() => setRenamingFolder(null)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setRenamingFolder(null);
                  if (e.key === 'Enter') {
                    const value = (e.target as HTMLInputElement).value;
                    setRenamingFolder(null);
                    void renameFolder(path, value);
                  }
                }}
              />
            ) : (
              <>
                <button type="button" className="ftree-name" title={path} onClick={() => {
                  setFolder(folder === path ? null : path);
                  setFolderTab('docs');
                  setNetQuery('');
                  if (centerTab !== 'library') setCenterTab('library');
                  setSideOpen(false);
                }}>
                  <Icon name="folder" size={14} /> <span>{name}</span><em>{folderCount(path)}</em>
                </button>
                <button type="button" className="ftree-edit" title="Renomear pasta" aria-label={`Renomear pasta ${name}`} onClick={() => setRenamingFolder(path)}><Icon name="edit" size={12} /></button>
                <button type="button" className="ftree-add" title="Nova subpasta" aria-label="Nova subpasta" onClick={() => { setOpenFolders((prev) => new Set(prev).add(path)); setNewFolder({ parent: path }); }}><Icon name="plus" size={12} /></button>
                <button type="button" className="ftree-del" title="Excluir pasta" aria-label={`Excluir pasta ${name}`} onClick={() => void deleteFolder(path)}><Icon name="trash" size={12} /></button>
              </>
            )}
          </div>
          {open && (
            <div className="ftree-kids">
              {renderFolderNodes(path)}
              {newFolder && newFolder.parent === path && (
                <input autoFocus className="ftree-input" placeholder="Nome" onBlur={() => setNewFolder(null)} onKeyDown={(e) => { if (e.key === 'Escape') setNewFolder(null); if (e.key === 'Enter') { void createFolder(path, (e.target as HTMLInputElement).value); setNewFolder(null); } }} />
              )}
            </div>
          )}
        </div>
      );
    });
  };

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
    for (const f of library.folders ?? []) if (f.trim()) set.add(f.trim());
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [library]);

  const topTags = useMemo(() => {
    const map = new Map<string, number>();
    for (const it of library.items) for (const t of it.tags ?? []) {
      if (!t || t === IMPORTANT_TAG) continue;
      map.set(t, (map.get(t) ?? 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]).slice(0, 12);
  }, [library]);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const it of library.items) for (const t of it.tags ?? []) {
      if (t && t !== IMPORTANT_TAG) set.add(t);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [library]);

  /* ----------------------------- filtros e seleção ----------------------------- */

  const toggleFacet = useCallback((f: FacetKey) => {
    setFacets((prev) => (prev.includes(f) ? prev.filter((x) => x !== f) : [...prev, f]));
  }, []);

  const clearAllFilters = useCallback(() => {
    setQuery('');
    setFacets([]);
    setFolder(null);
    setFolderTab('docs');
    setTagFilter(null);
  }, []);

  const toggleExpanded = useCallback((id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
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
      }), { optimistic: true });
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
    setLibSearchOpen(true);
    setQuery((q) => {
      const trimmed = q.trim();
      if (!trimmed) return token;
      return /[\s(]$/.test(trimmed) || trimmed.endsWith('"') || trimmed.endsWith(':') ? `${trimmed}${token}` : `${trimmed} ${token}`;
    });
    window.setTimeout(() => searchInputRef.current?.focus(), 0);
  }, []);

  const resolveMatch = useCallback(
    async (item: Item, accept: boolean) => {
      const cand = item.pendingMatch;
      if (!cand) return;
      await commit((lib) => ({
        ...lib,
        items: lib.items.map((it) =>
          it.id !== item.id
            ? it
            : accept
              ? { ...cand, id: it.id, created: it.created, attachments: it.attachments, tags: it.tags, collections: it.collections, annotations: it.annotations, notes: it.notes, pendingMatch: undefined, modified: nowIso() }
              : { ...it, pendingMatch: undefined, modified: nowIso() },
        ),
      }));
    },
    [commit],
  );

  const toggleFilter = useCallback((field: string, value: string) => {
    const tok = `${field}:"${value.replace(/"/g, '')}"`;
    setQuery((q) => (q.includes(tok) ? q.replace(tok, '').replace(/\s+/g, ' ').trim() : (q.trim() ? q.trim() + ' ' : '') + tok));
  }, []);
  const isFilterActive = useCallback((field: string, value: string) => query.includes(`${field}:"${value.replace(/"/g, '')}"`), [query]);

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
      exportFormat === 'scopus-csv' || exportFormat === 'kalim-csv'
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
    setAttachTo(null);
    setModal('add');
  }, []);

  /* --------------------- metadados no estilo “Edit metadata” --------------------- */

  const openEditMetadata = useCallback((item: Item) => {
    setCtxMenu(null);
    setMetaModal({ item, mode: 'edit' });
  }, []);

  const openCreateManual = useCallback(() => {
    setNewTagOpen(false);
    setModal(null);
    setMetaModal({ item: blankItem(), mode: 'create' });
  }, []);

  const fetchMetadataForModal = useCallback(
    async (draft: Item): Promise<Item | null> => {
      try {
        const enriched = await enrichItem({ ...draft, id: draft.id || 'rascunho' }, enrichSettings());
        toast('success', 'Metadados encontrados. Revise os campos e salve.');
        return enriched;
      } catch (e) {
        toast('error', e instanceof Error ? e.message : 'Não foi possível buscar os metadados.');
        return null;
      }
    },
    [enrichSettings, toast],
  );

  const createManualItem = useCallback(
    async (draft: Item): Promise<boolean> => {
      const now = nowIso();
      const base: Item = {
        ...draft,
        id: uid(),
        title: draft.title.trim() || draft.doi || 'Sem título',
        tags: uniqueStrings(draft.tags ?? []),
        attachments: [],
        annotations: [],
        readingStatus: draft.readingStatus ?? 'toRead',
        created: now,
        modified: now,
      };
      if (findDuplicate(libraryRef.current.items, base)) {
        toast('info', 'Já existe um item parecido na biblioteca.');
        return false;
      }
      const result = await commit((lib) => ({ ...lib, items: [...lib.items, base] }));
      if (result === 'conflict') {
        toast('info', 'Resolva o conflito para adicionar a referência.');
        return false;
      }
      if (result !== 'ok') return false;
      setSelectedId(base.id);
      setCenterTab('library');
      setSideOpen(false);
      toast('success', 'Referência adicionada à biblioteca.');
      return true;
    },
    [commit, toast],
  );

  const saveFromMetaModal = useCallback(
    async (draft: Item): Promise<boolean> => {
      if (!metaModal) return false;
      if (metaModal.mode === 'create') return createManualItem(draft);
      const ok = await saveItem({
        ...draft,
        id: metaModal.item.id,
        created: metaModal.item.created,
        attachments: metaModal.item.attachments,
        annotations: metaModal.item.annotations,
        readingStatus: metaModal.item.readingStatus,
        review: metaModal.item.review,
      });
      if (ok) {
        setReloadNonce((n) => n + 1);
        toast('success', 'Metadados salvos.');
      }
      return ok;
    },
    [metaModal, createManualItem, saveItem, toast],
  );

  /** Cria uma tag já no item aberto (ou avisa que é preciso abrir um item). */
  const addTagFromSidebar = useCallback(
    async (raw: string) => {
      const tag = raw.trim().replace(/^#+/, '').replace(/[;,\n]+/g, ' ').trim();
      if (!tag) return;
      const target = selectedItem;
      if (!target) {
        toast('info', 'Abra um item para aplicar a tag.');
        return;
      }
      if ((target.tags ?? []).includes(tag)) {
        toast('info', `Este item já tem a tag “${tag}”.`);
        return;
      }
      const result = await commit((lib) => ({
        ...lib,
        items: lib.items.map((it) =>
          it.id === target.id ? { ...it, tags: [...(it.tags ?? []), tag], modified: nowIso() } : it,
        ),
      }));
      if (result === 'ok') toast('success', `Tag “${tag}” aplicada.`);
    },
    [commit, selectedItem, toast],
  );

  const findPdfFor = useCallback(
    async (item: Item) => {
      if (pdfBusyId === item.id) return;
      setPdfBusyId(item.id);
      toast('info', 'Buscando PDF online…');
      try {
        const { findPdf } = await import('./lib/findpdf');
        const r = await findPdf(item, settingsRef.current.mailto);
        if (r.file) {
          await addPdfs([r.file], item.id);
          return;
        }
        toast(
          'info',
          r.page
            ? 'PDF não encontrado. Use “Abrir página do artigo” ou “Buscar no Google” no menu Arquivo.'
            : 'PDF não encontrado. Use “Buscar no Google” ou “Anexar PDF…” no menu Arquivo.',
        );
      } catch (e) {
        toast('error', e instanceof Error ? e.message : 'Não foi possível buscar o PDF.');
      } finally {
        setPdfBusyId(null);
      }
    },
    [toast, addPdfs, pdfBusyId],
  );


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
    blobCacheRef.current.clear();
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

  /* Pré-carrega o leitor de PDF e o worker em segundo plano quando há PDFs na biblioteca. */
  const hasPdfs = useMemo(() => library.items.some((it) => it.attachments.length > 0), [library]);
  useEffect(() => {
    if (!ready || !hasPdfs) return;
    let cancelled = false;
    let idleId: number | null = null;
    let timerId: number | null = null;
    const prefetch = () => {
      if (cancelled) return;
      void import('./components/PdfReader');
      if (typeof document !== 'undefined' && !document.querySelector('link[data-kalim-prefetch="pdf-worker"]')) {
        const link = document.createElement('link');
        link.rel = 'prefetch';
        link.href = workerUrl;
        link.dataset.kalimPrefetch = 'pdf-worker';
        document.head.appendChild(link);
      }
    };
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
    if (typeof ric === 'function') {
      idleId = ric(prefetch, { timeout: 3000 });
    } else {
      timerId = window.setTimeout(prefetch, 1500);
    }
    return () => {
      cancelled = true;
      const cic = (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
      if (idleId != null) cic?.(idleId);
      if (timerId != null) window.clearTimeout(timerId);
    };
  }, [ready, hasPdfs]);

  /* ------------------------------ atalhos de teclado ------------------------------ */

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (viewer || modal || metaModal) return;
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
        setCenterTab('library');
        setFolderTab('docs');
        setLibSearchOpen(true);
        window.setTimeout(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        }, 0);
      } else if (e.key === 'a' || e.key === 'A') {
        if (ready && !busy) {
          e.preventDefault();
          openAdd('doi');
        }
      } else if (e.key === 'n' || e.key === 'N') {
        if (ready && !busy) {
          e.preventDefault();
          openCreateManual();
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
    metaModal,
    centerTab,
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
    openCreateManual,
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
          : 'Biblioteca';
  const headingDetail =
    facets.length > 1 || (facets.length === 1 && (tagFilter || folder)) ? ` · ${facets.map((f) => FACET_LABELS[f]).join(' + ')}` : '';
  const mobileFacetValue = facets.length === 1 ? facets[0] : 'all';
  const bulkReadToggle: 'read' | 'toRead' = selectedItems.some((it) => (it.readingStatus ?? 'toRead') !== 'read') ? 'read' : 'toRead';
  const internetMode = centerTab === 'library' && netQuery.trim().length > 0;
  const folderFichaView = centerTab === 'library' && Boolean(folder) && folderTab === 'fichamento' && !internetMode;

  return (
    <div
      className={'app' + (selectedIds.size ? ' has-bulk' : '') + (pdfDragOver ? ' pdf-dragging' : '')}
      onDragEnter={onAppDragEnter}
      onDragOver={onAppDragOver}
      onDragLeave={onAppDragLeave}
      onDrop={onAppDrop}
    >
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
          <img className="brand-mark" src={import.meta.env.BASE_URL + 'logo.svg'} alt="" />
          <b className="brand-name">Kalim</b>
        </div>


      <div className="view-tabs" role="tablist" aria-label="Visões">
        {docs.map((d) => {
          const it = library.items.find((x) => x.id === d.itemId);
          if (!it) return null;
          const lab = it.authors[0]?.family || it.authors[0]?.name || it.title;
          return (
            <div key={docKey(d)} className={'view-tab doc' + (docKey(d) === activeDoc ? ' active' : '')}>
              <button type="button" className="doc-open" title={it.title} onClick={() => setActiveDoc(docKey(d))}>
                <Icon name="file" size={14} /> <span>{lab}{it.year ? ' ' + it.year : ''}</span>
              </button>
              <button type="button" className="doc-x" title="Fechar" aria-label="Fechar" onClick={() => closeDocsWhere((x) => docKey(x) === docKey(d))}><Icon name="x" size={12} /></button>
            </div>
          );
        })}
      </div>


        <div className="search-wrap">
          <div className="global-search">
            <Icon name="search" size={15} />
            <input
              ref={netSearchRef}
              value={netQuery}
              onChange={(e) => {
                setNetQuery(e.target.value);
                if (e.target.value.trim() && centerTab !== 'library') setCenterTab('library');
              }}
              placeholder="Buscar na internet (título, autor, DOI…)"
              title="Buscar artigos online: título, autor, tema ou DOI. Os resultados aparecem abaixo."
              aria-label="Buscar na internet"
              autoComplete="off"
              spellCheck={false}
            />
            {netQuery && (
              <button className="search-clear" onClick={() => { setNetQuery(''); netSearchRef.current?.focus(); }} aria-label="Limpar busca na internet">
                <Icon name="x" size={14} />
              </button>
            )}
          </div>
        </div>

        <div className="quick-add" role="group" aria-label="Adicionar de outras formas">
          <button
            type="button"
            className="qa-btn"
            aria-label="Enviar PDFs"
            data-tip="Enviar PDFs"
            onClick={() => openAdd('pdf')}
            disabled={!ready || !!busy}
          >
            <Icon name="upload" size={16} />
          </button>
          <button
            type="button"
            className="qa-btn"
            aria-label="Importar arquivo RIS/BibTeX (Scopus, OpenAlex, Web of Science)"
            data-tip="Importar RIS/BibTeX (Scopus, OpenAlex, Web of Science)"
            onClick={() => openAdd('import')}
            disabled={!ready || !!busy}
          >
            <Icon name="doclist" size={16} />
          </button>
          <button
            type="button"
            className="qa-btn"
            aria-label="Colar DOI ou link do artigo"
            data-tip="Colar DOI ou link do artigo"
            onClick={() => openAdd('doi')}
            disabled={!ready || !!busy}
          >
            <Icon name="link" size={16} />
          </button>
        </div>

        <div className="topbar-right">
          {saving && <span className="saving-pill">Salvando…</span>}
        </div>
      </header>

      <main
        className={
          'workspace' +
          (sideCollapsed ? ' side-collapsed' : '') +
          (folderFichaView ? ' is-matrix' : '') +
          (centerTab === 'write' ? ' is-write' : '')
        }
      >
        <aside className={'sidebar' + (sideOpen ? ' open' : '')}>
          <div className="side-mobile-head">
            <div className="brand">
              <img className="brand-mark" src={import.meta.env.BASE_URL + 'logo.svg'} alt="" />
              <b className="brand-name">Kalim</b>
            </div>
            <button type="button" className="icon-btn" onClick={() => setSideOpen(false)} aria-label="Fechar navegação">
              <Icon name="x" size={16} />
            </button>
          </div>

          <div className="side-scroll">
            <div className="side-group">
              <div className="side-head side-head-plain">
                <h3>Minha biblioteca</h3>
              </div>
              <nav className="side-nav" aria-label="Biblioteca">
                <button
                  type="button"
                  className={'side-item' + (!hasAnyFilter && centerTab === 'library' ? ' active' : '')}
                  onClick={() => {
                    clearAllFilters();
                    setNetQuery('');
                    setCenterTab('library');
                    setSideOpen(false);
                  }}
                  title="Mostrar todos os itens"
                >
                  <Icon name="book" size={15} />
                  <span>Biblioteca</span>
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
                      setNetQuery('');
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
                <button
                  type="button"
                  className={'side-item' + (centerTab === 'write' ? ' active' : '')}
                  onClick={openWrite}
                  title="Citar e escrever"
                >
                  <Icon name="edit" size={15} />
                  <span>Escrever</span>
                </button>
              </nav>
            </div>

            <div className="side-group">
              <div className="side-head">
                <h3>Pastas</h3>
                <button type="button" className="icon-btn" title="Nova pasta" aria-label="Nova pasta" onClick={() => setNewFolder({ parent: '' })}><Icon name="plus" size={14} /></button>
              </div>
              <div className="ftree">
                {renderFolderNodes('')}
                {newFolder && newFolder.parent === '' && (
                  <input autoFocus className="ftree-input" placeholder="Nome" onBlur={() => setNewFolder(null)} onKeyDown={(e) => { if (e.key === 'Escape') setNewFolder(null); if (e.key === 'Enter') { void createFolder('', (e.target as HTMLInputElement).value); setNewFolder(null); } }} />
                )}
              </div>
            </div>

            <div className="side-group">
              <div className="side-head">
                <h3>Tags</h3>
                <button
                  type="button"
                  className="icon-btn"
                  title={selectedItem ? 'Nova tag no item aberto' : 'Nova tag'}
                  aria-label="Nova tag"
                  onClick={() => setNewTagOpen(true)}
                >
                  <Icon name="plus" size={14} />
                </button>
              </div>
              {newTagOpen && (
                <input
                  autoFocus
                  className="ftree-input"
                  placeholder="Nova tag"
                  aria-label="Nome da nova tag"
                  onBlur={() => setNewTagOpen(false)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setNewTagOpen(false);
                      return;
                    }
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const input = e.target as HTMLInputElement;
                      const value = input.value;
                      input.value = '';
                      setNewTagOpen(false);
                      void addTagFromSidebar(value);
                    }
                  }}
                />
              )}
              {topTags.length > 0 ? (
                <div className="tag-list">
                  {topTags.map(([tag, n]) => (
                    renamingTag === tag ? (
                      <input
                        key={tag}
                        autoFocus
                        className="tag-rename-input"
                        defaultValue={tag}
                        aria-label={`Novo nome para a tag ${tag}`}
                        onFocus={(e) => e.currentTarget.select()}
                        onBlur={() => setRenamingTag(null)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            setRenamingTag(null);
                            return;
                          }
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            const value = e.currentTarget.value.trim();
                            setRenamingTag(null);
                            if (value && value !== tag) void renameValue('tag', tag, value);
                          }
                        }}
                      />
                    ) : (
                      <div className={'tag-pill tag-c' + tagColorIndex(tag)} key={tag}>
                        <button
                          type="button"
                          className={'tag-row tag-c' + tagColorIndex(tag) + (tagFilter === tag ? ' on' : '')}
                          onClick={() => {
                            setTagFilter(tagFilter === tag ? null : tag);
                            setNetQuery('');
                            setCenterTab('library');
                            setSideOpen(false);
                          }}
                          title={`Filtrar por “${tag}” · clique no lápis para renomear`}
                        >
                          <span><i className="tag-dot" /> {tag}</span>
                          <em>{n}</em>
                        </button>
                        <button
                          type="button"
                          className="tag-pencil"
                          title={`Renomear tag “${tag}” em toda a biblioteca`}
                          aria-label={`Renomear tag ${tag}`}
                          onClick={() => setRenamingTag(tag)}
                        >
                          <Icon name="edit" size={11} />
                        </button>
                      </div>
                    )
                  ))}
                </div>
              ) : (
                <p className="side-empty-hint">Use + para criar uma tag no item aberto.</p>
              )}
            </div>
          </div>

          <div className="side-account">
            <button type="button" className="icon-btn side-collapse" onClick={toggleSide} title={sideCollapsed ? 'Expandir barra' : 'Recolher barra'} aria-label={sideCollapsed ? 'Expandir barra' : 'Recolher barra'}>
              <Icon name={sideCollapsed ? 'chevronRight' : 'chevronLeft'} size={16} />
            </button>
            <button
              type="button"
              className={'account-btn ' + (mode !== 'demo' ? 'ok' : 'local')}
              onClick={() => (mode !== 'demo' ? setStateOpen((v) => !v) : setModal('connect'))}
              aria-expanded={stateOpen}
              aria-haspopup="menu"
              title={mode === 'drive' ? driveEmail : mode === 'github' ? `${settings.githubOwner}/${settings.githubRepo}` : 'Entrar'}
            >
              <span className="account-avatar">
                {mode === 'drive' ? (driveEmail || 'G').slice(0, 1).toUpperCase() : mode === 'github' ? (settings.githubOwner || 'G').slice(0, 1).toUpperCase() : <Icon name="user" size={15} />}
              </span>
              <span className="account-text">
                <b>{mode === 'drive' ? driveEmail || 'Google Drive' : mode === 'github' ? `${settings.githubOwner}/${settings.githubRepo}` : 'Entrar'}</b>
                <em>
                  {mode !== 'demo' ? (
                    <>
                      <i className="dot green" /> {cloudName} conectado
                    </>
                  ) : (
                    ''
                  )}
                </em>
              </span>
              <Icon name="chevron" size={13} className="account-chev" />
            </button>

            {stateOpen && (
              <div className="state-menu account-menu" role="menu">
                {mode !== 'demo' ? (
                  <>
                    <div className="sm-head"><i className="dot green" /> {cloudName} conectado</div>
                    {mode === 'github' && (
                      <a href={repoUrl} target="_blank" rel="noreferrer" role="menuitem" onClick={() => setStateOpen(false)}>
                        Abrir repositório <Icon name="external" size={12} />
                      </a>
                    )}
                    <button type="button" role="menuitem" onClick={() => { setStateOpen(false); setSideOpen(false); void reloadFromGitHub(); }} disabled={!!busy || saving}>
                      <Icon name="refresh" size={13} /> Recarregar
                    </button>
                    <button type="button" role="menuitem" onClick={() => { setStateOpen(false); setSideOpen(false); void refreshCitations(); }} disabled={!!busy}>
                      <Icon name="quote" size={13} /> Atualizar citações
                    </button>
                    {mode === 'github' && (
                      <button type="button" role="menuitem" onClick={() => { setStateOpen(false); setSideOpen(false); setModal('settings'); }}>
                        <Icon name="settings" size={13} /> Configurações
                      </button>
                    )}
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
                      onClick={() => { setStateOpen(false); setSideOpen(false); setModal('connect'); }}
                      disabled={connecting || !!busy}
                    >
                      <Icon name="user" size={13} /> {connecting ? 'Conectando…' : 'Entrar'}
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
          {centerTab === 'library' && (
            <>
          <div className="center-head">
            <div className="view-title">
              <b>{internetMode ? 'Na internet' : heading}</b>
              <span>
                {internetMode
                  ? 'OpenAlex · Crossref'
                  : folderFichaView
                    ? `${matrixItems.length} ${matrixItems.length === 1 ? 'documento' : 'documentos'} · síntese e fichas`
                    : <>{filteredItems.length}{headingDetail}</>}
              </span>
            </div>
            {!internetMode && !folderFichaView && (
            <div className="head-actions">
              <div className="sortbox head-sort">
                <select
                  value={sort}
                  onChange={(e) => changeSort(e.target.value as SortKey)}
                  aria-label="Ordenar por"
                  title="Ordenar por"
                >
                  <option value="added">Data de adição</option>
                  <option value="title">Título</option>
                  <option value="author">Autor</option>
                  <option value="year">Ano</option>
                  <option value="source">Publicação</option>
                  <option value="citations">Citações</option>
                </select>
                <button
                  type="button"
                  className="icon-btn sort-dir"
                  onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                  title={sortDir === 'asc' ? 'Ordem crescente' : 'Ordem decrescente'}
                  aria-label={sortDir === 'asc' ? 'Ordem crescente (alternar)' : 'Ordem decrescente (alternar)'}
                >
                  <Icon name="chevron" size={12} style={{ transform: sortDir === 'asc' ? 'rotate(180deg)' : undefined }} />
                </button>
              </div>
              <button
                type="button"
                className={'qa-btn lib-search-toggle' + (libSearchOpen || query ? ' on' : '')}
                onClick={() => {
                  if (libSearchOpen || query) {
                    setQuery('');
                    setLibSearchOpen(false);
                    setSearchOpen(false);
                  } else {
                    setLibSearchOpen(true);
                    window.setTimeout(() => searchInputRef.current?.focus(), 0);
                  }
                }}
                data-tip="Buscar na biblioteca (/)"
                aria-label="Buscar na biblioteca (/)"
                aria-pressed={libSearchOpen || !!query}
              >
                <Icon name="search" size={16} />
              </button>
              <button
                type="button"
                className="qa-btn"
                onClick={() => openExport()}
                disabled={!ready || library.items.length === 0}
                data-tip="Exportar para o LitSpace (E)"
                aria-label="Exportar para o LitSpace (E)"
              >
                <Icon name="download" size={16} />
              </button>
              <div className="filters-wrap">
                <button
                  type="button"
                  className={'qa-btn' + (facets.length ? ' on' : '')}
                  onClick={() => setFiltersOpen((v) => !v)}
                  disabled={!ready}
                  data-tip="Filtrar por características (F)"
                  aria-label="Filtros"
                  aria-haspopup="dialog"
                  aria-expanded={filtersOpen}
                >
                  <Icon name="filter" size={16} />
                  {facets.length > 0 && <span className="filter-badge">{facets.length}</span>}
                </button>
                {filtersOpen && (
                  <div className="filters-pop" role="dialog" aria-label="Filtros da biblioteca">
                    <div className="fp-title">Filtros <em>características</em></div>
                    {FILTER_FACETS.map((id) => {
                      const on = facets.includes(id);
                      return (
                        <label key={id} className={'fp-row' + (on ? ' on' : '')}>
                          <input type="checkbox" checked={on} onChange={() => toggleFacet(id)} />
                          <span className="fp-label">{FACET_LABELS[id]}</span>
                          <em>{scopedFacetCounts[id]}</em>
                        </label>
                      );
                    })}
                    <div className="fp-foot">
                      <span>{facets.length ? `${facets.length} filtro(s) ativo(s)` : 'Nenhum filtro ativo'}</span>
                      {facets.length > 0 && (
                        <button type="button" className="link-btn" onClick={() => setFacets([])}>Limpar</button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
            )}
          </div>

          {!internetMode && folder && (
            <div className="folder-tabs" role="tablist" aria-label={`Visão da pasta ${folder}`}>
              <button
                type="button"
                role="tab"
                aria-selected={folderTab === 'docs'}
                className={'folder-tab' + (folderTab === 'docs' ? ' on' : '')}
                onClick={() => setFolderTab('docs')}
              >
                <Icon name="book" size={14} /> Documentos <em>{folderCount(folder)}</em>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={folderTab === 'fichamento'}
                className={'folder-tab' + (folderTab === 'fichamento' ? ' on' : '')}
                onClick={() => {
                  setFolderTab('fichamento');
                  setSelectedId(null);
                }}
              >
                <Icon name="columns" size={14} /> Fichamento
              </button>
            </div>
          )}

          {!internetMode && !folderFichaView && (libSearchOpen || query) && (
            <div
              className="lib-search-bar"
              onFocus={() => setSearchOpen(true)}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSearchOpen(false);
              }}
            >
              <div className="lib-search-box">
                <Icon name="search" size={15} />
                <input
                  ref={searchInputRef}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Buscar na biblioteca…"
                  title='Buscar por título, autor, ano… use autor:, ano:, is:pdf, tag:, "frase" e -excluir'
                  aria-label="Buscar na biblioteca"
                  autoComplete="off"
                  spellCheck={false}
                />
                {query && (
                  <button
                    type="button"
                    className="search-clear"
                    onClick={() => { setQuery(''); searchInputRef.current?.focus(); }}
                    aria-label="Limpar busca na biblioteca"
                  >
                    <Icon name="x" size={14} />
                  </button>
                )}
                <kbd className="search-kbd" title="Pressione / para buscar">/</kbd>
              </div>
              {searchOpen && (
                <div className="search-pop" role="dialog" aria-label="Sintaxe da busca na biblioteca">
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
          )}

          {internetMode ? (
            <InternetResults
              query={netQuery}
              settings={settings}
              items={library.items}
              ready={ready}
              busy={!!busy}
              onAddSearchResult={addSearchResult}
              onAddDois={addByDois}
              onOpenItem={(item) => {
                setNetQuery('');
                setQuery('');
                setFacets([]);
                setFolder(null);
                setTagFilter(null);
                setSelectedId(item.id);
                setSideOpen(false);
              }}
            />
          ) : folderFichaView && folder ? (
            <MatrixView
              key={folder}
              items={matrixItems}
              folderName={folder}
              fichamento={library.fichamentos?.[folder]}
              categories={library.categories}
              onRename={(c, n) => void renameCategory(c, n)}
              onOpenExcerpt={openExcerpt}
              onFichamento={(updater) => updateFichamento(folder, updater)}
              onExtractRefs={(it) => void extractRefsFromPdf(it)}
              extractingRefsId={refsBusyId}
            />
          ) : (
          <>
          <div className="center-sub" hidden={!hasAnyFilter}>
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
                <button type="button" className="fchip" onClick={() => { setFolder(null); setFolderTab('docs'); }}>
                  Pasta: {folder} <Icon name="x" size={11} />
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
          </div>

          <div className="item-list" role="grid" aria-label="Itens">
            {!ready && <div className="list-empty">Carregando…</div>}
            {ready && filteredItems.length === 0 && (
              <div className="list-empty">
                {library.items.length === 0 ? (
                  <>
                    <EmptyArt kind="library" />
                    <button type="button" className="btn primary" onClick={() => openAdd('doi')}><Icon name="plus" size={15} /> Adicionar artigo</button>
                  </>
                ) : (
                  <>
                    <EmptyArt kind="search" />
                    <button type="button" className="btn" onClick={clearAllFilters}><Icon name="x" size={14} /> Limpar filtros</button>
                  </>
                )}
              </div>
            )}
            {filteredItems.map((it) => {
              const selected = it.id === selectedId;
              const bulkChecked = selectedIds.has(it.id);
              const rs = it.readingStatus ?? 'toRead';
              const annCount = it.annotations?.length ?? 0;
              const pdf = it.attachments.length > 0 ? pdfTarget(it) : undefined;
              const note = (it.notes ?? '').trim();
              const isImportant = (it.tags ?? []).includes(IMPORTANT_TAG);
              const rowTags = (it.tags ?? []).filter((t) => t && t !== IMPORTANT_TAG);
              const childCount = it.attachments.length + (note ? 1 : 0);
              const expanded = expandedIds.has(it.id);
              return (
                <Fragment key={it.id}>
                  <div
                    role="row"
                    tabIndex={0}
                    aria-selected={selected}
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData('text/kalim-item', it.id)}
                    className={'item-row' + (selected ? ' selected' : '') + (bulkChecked ? ' bulk-selected' : '') + (expanded ? ' expanded' : '')}
                    onClick={() => setSelectedId(it.id)}
                    onDoubleClick={() => pdf && openAttachment(it, pdf)}
                    onContextMenu={(e) => { e.preventDefault(); setSelectedId(it.id); setCtxMenu({ x: Math.min(e.clientX, window.innerWidth - 220), y: Math.min(e.clientY, window.innerHeight - 230), item: it }); }}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === 'Enter') { e.preventDefault(); if (pdf) openAttachment(it, pdf); else setSelectedId(it.id); }
                      if (e.key === ' ') { e.preventDefault(); setSelectedId(it.id); }
                    }}
                  >
                    <span className="c-sel">
                      <input type="checkbox" className="row-check" checked={bulkChecked} onClick={(e) => e.stopPropagation()} onChange={() => toggleSelect(it.id)} aria-label="Selecionar" />
                      <button type="button" className={'rstat btn-rstat ' + rs} title={rs === 'read' ? 'Lido' : rs === 'reading' ? 'Lendo' : 'A ler'} aria-label="Status de leitura" onClick={(e) => { e.stopPropagation(); cycleReading(it); }} />
                      <span className="row-grip" aria-hidden="true"><Icon name="grip" size={12} /></span>
                    </span>
                    <div className="item-main">
                      <div className="item-line">
                        <span className="item-title-row">
                          <span className="c-title-text" title={it.title}>{it.pendingMatch && <Icon name="alert" size={12} />}{it.title || <i className="missing">Sem título</i>}</span>
                          <button
                            type="button"
                            className={'row-star' + (isImportant ? ' on' : '')}
                            title={isImportant ? 'Remover de Importantes' : 'Marcar como importante'}
                            aria-label={isImportant ? 'Remover de Importantes' : 'Marcar como importante'}
                            aria-pressed={isImportant}
                            onClick={(e) => { e.stopPropagation(); toggleImportant(it); }}
                          >
                            <Icon name="star" size={13} />
                          </button>
                        </span>
                      </div>
                      {it.authors.length > 0 && (
                        <div className="item-authors" title={it.authors.map((a) => a.family || a.name).join(', ')}>
                          {formatAuthorsShort(it.authors, 3)}
                        </div>
                      )}
                      <div className="item-meta">
                        {it.source && <span className="meta-source" title={it.source}>{it.source}</span>}
                        {it.year != null && <span className="meta-year">{it.year}</span>}
                        <span className="meta-type">{itemTypeLabel(it.itemType)}</span>
                        {it.citedByCount != null && (
                          <span className="meta-cites" title="Número de citações do documento (OpenAlex/Crossref)">
                            {it.citedByCount} {it.citedByCount === 1 ? 'citação' : 'citações'}
                          </span>
                        )}
                        <button
                          type="button"
                          className="row-labels-btn"
                          title="Rótulos e metadados"
                          aria-label={`Editar rótulos e metadados de ${it.title || 'item'}`}
                          onClick={(e) => { e.stopPropagation(); openEditMetadata(it); }}
                        >
                          <Icon name="more" size={12} />
                        </button>
                      </div>
                      {rowTags.length > 0 && (
                        <div className="item-labels">
                          {rowTags.slice(0, 4).map((t) => (
                            <button
                              key={t}
                              type="button"
                              className={'row-tag tag-c' + tagColorIndex(t)}
                              title={`Filtrar por “${t}”`}
                              onClick={(e) => {
                                e.stopPropagation();
                                clearAllFilters();
                                setTagFilter(t);
                                setNetQuery('');
                                setCenterTab('library');
                                setSideOpen(false);
                              }}
                            >
                              <i className="tag-dot" /> {t}
                            </button>
                          ))}
                          {rowTags.length > 4 && <span className="row-tag-more">+{rowTags.length - 4}</span>}
                        </div>
                      )}
                      <div className="item-tools">
                        <button
                          type="button"
                          className={'item-tool' + (it.abstract?.trim() || (rowPanel?.id === it.id && rowPanel.kind === 'abstract') ? ' on' : '')}
                          title={it.abstract?.trim() ? 'Ver resumo' : 'Ver resumo / editar nos metadados'}
                          onClick={(e) => {
                            e.stopPropagation();
                            setRowPanel((cur) =>
                              cur && cur.id === it.id && cur.kind === 'abstract' ? null : { id: it.id, kind: 'abstract' },
                            );
                          }}
                        >
                          <Icon name="book" size={13} /> Resumo
                        </button>
                        <button
                          type="button"
                          className={'item-tool' + (pdf ? ' on' : '')}
                          title={
                            pdf
                              ? 'Abrir arquivo PDF'
                              : 'Adicionar PDF: encontrar online, anexar, abrir página ou buscar no Google'
                          }
                          disabled={pdfBusyId === it.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (pdf) {
                              openAttachment(it, pdf);
                              return;
                            }
                            const r = e.currentTarget.getBoundingClientRect();
                            setCtxMenu(null);
                            setPdfMenu({
                              x: Math.max(8, Math.min(r.left, window.innerWidth - 230)),
                              y: Math.min(r.bottom + 4, window.innerHeight - 200),
                              item: it,
                            });
                          }}
                        >
                          {pdfBusyId === it.id ? <span className="meta-mini-spin" /> : <Icon name="paperclip" size={13} />}{' '}
                          {pdfBusyId === it.id ? 'Buscando PDF…' : 'Arquivo'}
                        </button>
                        <button
                          type="button"
                          className={'item-tool' + (note || annCount > 0 || (rowPanel?.id === it.id && rowPanel.kind === 'notes') ? ' on' : '')}
                          title={note || annCount > 0 ? 'Ver notas e comentários' : 'Ver notas / editar nos metadados'}
                          onClick={(e) => {
                            e.stopPropagation();
                            setRowPanel((cur) =>
                              cur && cur.id === it.id && cur.kind === 'notes' ? null : { id: it.id, kind: 'notes' },
                            );
                          }}
                        >
                          <Icon name="comment" size={13} /> Comentário{annCount > 0 ? ` (${annCount})` : ''}
                        </button>
                        <button
                          type="button"
                          className="item-tool"
                          title="Editar metadados"
                          onClick={(e) => { e.stopPropagation(); openEditMetadata(it); }}
                        >
                          <Icon name="edit" size={13} /> Metadados
                        </button>
                        <button
                          type="button"
                          className={'item-tool' + ((it.references?.length ?? 0) > 0 || (rowPanel?.id === it.id && rowPanel.kind === 'references') ? ' on' : '')}
                          title={
                            (it.references?.length ?? 0) > 0
                              ? `Ver ${it.references!.length} referência(s) extraída(s) do PDF`
                              : pdf
                                ? 'Extrair referências do PDF'
                                : 'Sem PDF para extrair referências'
                          }
                          disabled={!pdf && !(it.references?.length ?? 0)}
                          onClick={(e) => {
                            e.stopPropagation();
                            setRowPanel((cur) =>
                              cur && cur.id === it.id && cur.kind === 'references' ? null : { id: it.id, kind: 'references' },
                            );
                            if (pdf && !(it.references?.length ?? 0)) void extractRefsFromPdf(it);
                          }}
                        >
                          {refsBusyId === it.id ? (
                            <><span className="meta-mini-spin" /> Lendo referências…</>
                          ) : (
                            <><Icon name="doclist" size={13} /> Referências{(it.references?.length ?? 0) > 0 ? ` (${it.references!.length})` : ''}</>
                          )}
                        </button>
                        {childCount > 0 && (
                          <button
                            type="button"
                            className={'item-tool item-expand' + (expanded ? ' open' : '')}
                            title={expanded ? 'Recolher anexos e notas' : 'Expandir anexos e notas'}
                            aria-label={expanded ? 'Recolher anexos e notas' : 'Expandir anexos e notas'}
                            aria-expanded={expanded}
                            onClick={(e) => { e.stopPropagation(); toggleExpanded(it.id); }}
                          >
                            <Icon name="chevron" size={12} />
                          </button>
                        )}
                      </div>
                    </div>
                    <span className="row-actions">
                      <button
                        type="button"
                        className="row-more"
                        title="Mais ações"
                        aria-label={`Mais ações para ${it.title || 'item'}`}
                        aria-haspopup="menu"
                        onClick={(e) => {
                          e.stopPropagation();
                          const r = e.currentTarget.getBoundingClientRect();
                          setCtxMenu({ x: Math.max(8, Math.min(r.right - 214, window.innerWidth - 222)), y: Math.min(r.bottom + 4, window.innerHeight - 280), item: it });
                        }}
                      >
                        <Icon name="more" size={16} />
                      </button>
                    </span>
                  </div>
                  {rowPanel?.id === it.id && (
                    <div className="row-panel" role="region" aria-label={`${rowPanel.kind === 'abstract' ? 'Resumo' : rowPanel.kind === 'notes' ? 'Comentários' : 'Referências'} de ${it.title || 'item'}`}>
                      {rowPanel.kind === 'abstract' && (
                        <>
                          <div className="row-panel-head">
                            <b><Icon name="book" size={13} /> Resumo</b>
                            <button type="button" className="row-panel-act" onClick={(e) => { e.stopPropagation(); openEditMetadata(it); }}>
                              <Icon name="edit" size={12} /> Editar
                            </button>
                          </div>
                          {it.abstract?.trim() ? (
                            <div className="row-panel-text">{it.abstract.trim()}</div>
                          ) : (
                            <div className="row-panel-empty">Sem resumo cadastrado. Clique em Editar para preencher nos metadados.</div>
                          )}
                        </>
                      )}
                      {rowPanel.kind === 'notes' && (
                        <>
                          <div className="row-panel-head">
                            <b><Icon name="comment" size={13} /> Comentários</b>
                            <button type="button" className="row-panel-act" onClick={(e) => { e.stopPropagation(); openEditMetadata(it); }}>
                              <Icon name="edit" size={12} /> Editar
                            </button>
                          </div>
                          {note ? (
                            <div className="row-panel-text">{note}</div>
                          ) : (
                            <div className="row-panel-empty">Sem notas ou comentários. Clique em Editar para escrever nos metadados.</div>
                          )}
                          {annCount > 0 && (
                            <div className="row-panel-extra">{annCount} marcação(ões) no PDF{annCount > 0 ? ' — abra o arquivo para ver os destaques.' : ''}</div>
                          )}
                        </>
                      )}
                      {rowPanel.kind === 'references' && (
                        <>
                          <div className="row-panel-head">
                            <b><Icon name="doclist" size={13} /> Referências <em className="row-panel-count">{it.references?.length ?? 0}</em></b>
                            {pdf && (
                              <button
                                type="button"
                                className="row-panel-act"
                                onClick={(e) => { e.stopPropagation(); void extractRefsFromPdf(it); }}
                                disabled={refsBusyId === it.id}
                              >
                                {refsBusyId === it.id ? (
                                  <><span className="meta-mini-spin" /> Lendo referências…</>
                                ) : (
                                  <><Icon name="doclist" size={12} /> Ler referências do PDF</>
                                )}
                              </button>
                            )}
                          </div>
                          {(it.references?.length ?? 0) > 0 ? (
                            <ol className="row-ref-list">
                              {it.references!.map((ref, i) => {
                                const pg = it.refPages?.[i] || 0;
                                return (
                                  <li key={i}>
                                    {pdf ? (
                                      <button
                                        type="button"
                                        className="row-ref-btn"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          openAttachment(it, pdf, pg || undefined, ref);
                                        }}
                                        title={pg ? `Ver no PDF · página ${pg}` : 'Ver no PDF'}
                                      >
                                        {ref}
                                        {pg > 0 && <em>p.{pg}</em>}
                                      </button>
                                    ) : (
                                      ref
                                    )}
                                  </li>
                                );
                              })}
                            </ol>
                          ) : (
                            <div className="row-panel-empty">
                              {pdf
                                ? 'Nenhuma referência lida ainda. Use “Ler referências do PDF” para extrair a lista.'
                                : 'Sem PDF anexado para extrair referências.'}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                  {expanded && childCount > 0 && (
                    <div className="item-children" role="group" aria-label={`Anexos e notas de ${it.title || 'item'}`}>
                      {it.attachments.map((a) => (
                        <button
                          type="button"
                          key={a.id}
                          className="child-row"
                          onClick={(e) => { e.stopPropagation(); openAttachment(it, a); }}
                          title={`Abrir ${a.name}`}
                        >
                          <Icon name="file" size={13} />
                          <span className="child-name">{a.name}</span>
                          <span className="child-meta">{a.size ? formatBytes(a.size) : ''}</span>
                        </button>
                      ))}
                      {note && (
                        <button
                          type="button"
                          className="child-row"
                          onClick={(e) => {
                            e.stopPropagation();
                            setRowPanel((cur) => (cur && cur.id === it.id && cur.kind === 'notes' ? null : { id: it.id, kind: 'notes' }));
                          }}
                          title="Ver notas do item"
                        >
                          <Icon name="paste" size={13} />
                          <span className="child-name">{note.replace(/\s+/g, ' ').slice(0, 110)}</span>
                          <span className="child-meta">Nota</span>
                        </button>
                      )}
                    </div>
                  )}
                </Fragment>
              );
            })}
          </div>
          </>
          )}
            </>
          )}
          {centerTab === 'write' && <WriteView items={library.items} onToast={toast} />}
        </section>

      </main>

      {selectedIds.size > 0 && (
        <div className="bulk-bar" role="region" aria-label="Ações para itens selecionados">
          <div className="bb-count">
            <b>{selectedIds.size}</b> selecionado{selectedIds.size > 1 ? 's' : ''}
          </div>
          <div className="bb-actions">
            <button type="button" className="bb-btn" onClick={() => openExport('selected')} title="Exportar os selecionados" aria-label="Exportar">
              <Icon name="download" size={16} />
            </button>
            <button
              type="button"
              title="Adicionar tag"
              aria-label="Adicionar tag"
              className={'bb-btn' + (bulkPanel === 'tag' ? ' active' : '')}
              onClick={() => setBulkPanel(bulkPanel === 'tag' ? null : 'tag')}
              aria-expanded={bulkPanel === 'tag'}
            >
              <Icon name="tag" size={16} />
            </button>
            <button
              type="button"
              className={'bb-btn' + (bulkPanel === 'folder' ? ' active' : '')}
              onClick={() => setBulkPanel(bulkPanel === 'folder' ? null : 'folder')}
              aria-expanded={bulkPanel === 'folder'}
              title="Adicionar à pasta"
              aria-label="Adicionar à pasta"
            >
              <Icon name="folder" size={16} />
            </button>
            <button
              type="button"
              className="bb-btn"
              onClick={() => void bulkSetStatus(bulkReadToggle)}
              disabled={saving || !selectedItems.length}
              title={bulkReadToggle === 'read' ? 'Marcar como lidos' : 'Marcar como a ler'}
              aria-label={bulkReadToggle === 'read' ? 'Marcar como lidos' : 'Marcar como a ler'}
            >
              <Icon name={bulkReadToggle === 'read' ? 'check' : 'book'} size={16} />
            </button>
            <button
              type="button"
              className="bb-btn danger"
              onClick={() => {
                if (selectedItems.length) setDeleteTarget({ kind: 'bulk', item: selectedItems[0], items: selectedItems });
              }}
              disabled={saving || !selectedItems.length}
              title="Excluir"
              aria-label="Excluir"
            >
              <Icon name="trash" size={16} />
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
                placeholder="Adicionar à pasta…"
                value={bulkFolder}
                onChange={(e) => setBulkFolder(e.target.value)}
                aria-label="Pasta para os itens selecionados"
              />
              <datalist id="bulk-folder-list">
                {folders.map((f) => (
                  <option key={f} value={f} />
                ))}
              </datalist>
              <button className="btn primary sm" type="submit" disabled={!bulkFolder.trim() || saving}>Adicionar</button>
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
          onCreateManual={openCreateManual}
        />
      )}
      {metaModal && (
        <MetadataModal
          key={(metaModal.item.id || 'nova') + ':' + metaModal.mode}
          item={metaModal.item}
          mode={metaModal.mode}
          allTags={allTags}
          onClose={() => setMetaModal(null)}
          onSave={saveFromMetaModal}
          onFetchMetadata={fetchMetadataForModal}
          onOpenAttachment={metaModal.mode === 'edit' ? openAttachment : undefined}
          onToast={toast}
          onRenameValue={(kind, from, to) => void renameValue(kind, from, to)}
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
      {modal === 'connect' && (
        <ConnectModal
          onConnect={connectWithToken}
          onGoogle={GOOGLE_CLIENT_ID ? () => connectDrive(false) : undefined}
          onGitHub={GITHUB_OAUTH_READY ? startGitHubLogin : undefined}
          onUseSaved={
            settings.githubToken.trim() && settings.githubOwner.trim() && settings.githubRepo.trim()
              ? async () => {
                  setModal(null);
                  await connectGitHub();
                }
              : undefined
          }
          onAdvanced={() => setModal('settings')}
          onClose={() => setModal(null)}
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
          <div className="pdf-shell">
            <div className="doc-tabs" role="tablist" aria-label="Documentos abertos">
              <button type="button" className="doc-tab home" title="Biblioteca" aria-label="Biblioteca" onClick={() => setActiveDoc(null)}>
                <Icon name="book" size={15} />
              </button>
              {docs.map((d) => {
                const it = library.items.find((x) => x.id === d.itemId);
                if (!it) return null;
                const k = docKey(d);
                const label = it.authors?.[0]?.family || it.authors?.[0]?.name || it.title;
                return (
                  <div key={k} className={'doc-tab' + (k === activeDoc ? ' active' : '')} role="tab" aria-selected={k === activeDoc}>
                    <button type="button" className="doc-tab-main" title={it.title} onClick={() => setActiveDoc(k)}>
                      <Icon name="file" size={13} /> <span>{label}{it.year ? ' ' + it.year : ''}</span>
                    </button>
                    <button type="button" className="doc-tab-x" title="Fechar aba" aria-label="Fechar aba" onClick={() => closeDocsWhere((x) => docKey(x) === k)}>
                      <Icon name="x" size={12} />
                    </button>
                  </div>
                );
              })}
            </div>
            <Suspense
              fallback={
                <div className="pdf-viewer">
                  <div className="pdf-status"><span className="spinner dark" /></div>
                </div>
              }
            >
              <PdfViewer
                key={docKey(viewer)}
                item={vItem}
                attachment={vAtt}
                annotations={(vItem.annotations ?? []).filter((a) => a.attachmentId === vAtt.id)}
                categories={library.categories}
                initialPage={viewer.page}
                loadBlob={loadAttachmentBlob}
                onChange={(next) => void saveAnnotations(vItem.id, vAtt.id, next)}
                onExtractRefs={(refs, pg) => addRefsToItem(vItem.id, refs, pg)}
                initialFind={viewer.find}
                references={vItem.references}
                refPages={vItem.refPages}
                rightPane={
                  <ItemDetail
                    item={vItem}
                    resetToken={reloadNonce}
                    mode={mode}
                    busy={!!busy}
                    embedded
                    onSave={saveItem}
                    onEnrich={handleSingleEnrich}
                    onDelete={(it) => setDeleteTarget({ kind: 'item', item: it })}
                    onRemoveAttachment={(it, att) => setDeleteTarget({ kind: 'attachment', item: it, attachment: att })}
                    onOpenAttachment={openAttachment}
                    onEditMetadata={openEditMetadata}
                    onOpenAddPdf={() => { openAdd('pdf'); setAttachTo(vItem.id); }}
                    onFindPdf={(it) => void findPdfFor(it)}
                    onExtractRefs={extractRefsFromPdf}
                    extractingRefs={refsBusyId === vItem.id}
                    onToggleFilter={toggleFilter}
                    onResolveMatch={resolveMatch}
                    isFilterActive={isFilterActive}
                    folders={folders}
                    onToast={toast}
                    onRenameValue={(kind, from, to) => void renameValue(kind, from, to)}
                  />
                }
                onClose={() => closeDocsWhere((x) => docKey(x) === docKey(viewer))}
              />
            </Suspense>
          </div>
        );
      })()}
      {ctxMenu && (() => {
        const it = ctxMenu.item;
        const pdf = it.attachments.length > 0 ? pdfTarget(it) : undefined;
        return (
          <div className="ctx-menu" style={{ left: ctxMenu.x, top: ctxMenu.y }} role="menu" onClick={(e) => e.stopPropagation()}>
            {pdf && <button type="button" role="menuitem" onClick={() => { setCtxMenu(null); openAttachment(it, pdf); }}><Icon name="file" size={14} /> Abrir PDF</button>}
            <button type="button" role="menuitem" onClick={() => { setCtxMenu(null); void findPdfFor(it); }}><Icon name="download" size={14} /> Encontrar PDF online</button>
            <button type="button" role="menuitem" onClick={() => openEditMetadata(it)}><Icon name="edit" size={14} /> Editar metadados</button>
            <button type="button" role="menuitem" onClick={() => { setCtxMenu(null); void handleSingleEnrich(it); }}><Icon name="search" size={14} /> {it.enrichedAt ? 'Atualizar metadados' : 'Buscar metadados'}</button>
            <button type="button" role="menuitem" onClick={() => { setCtxMenu(null); toggleImportant(it); }}><Icon name="star" size={14} /> Importante</button>
            {folders.length > 0 && (
              <div className="ctx-sub">
                <button type="button" role="menuitem"><Icon name="folder" size={14} /> Adicionar à pasta <Icon name="chevron" size={12} /></button>
                <div className="ctx-menu ctx-submenu" role="menu">
                  {folders.map((f) => (
                    <button type="button" role="menuitem" key={f} onClick={() => { setCtxMenu(null); void moveToFolder(it.id, f); }}>{f.replace(/\//g, ' › ')}</button>
                  ))}
                </div>
              </div>
            )}
            <hr />
            <button type="button" role="menuitem" className="danger" onClick={() => { setCtxMenu(null); setDeleteTarget({ kind: 'item', item: it }); }}><Icon name="trash" size={14} /> Excluir</button>
          </div>
        );
      })()}
      {pdfMenu && (() => {
        const it = pdfMenu.item;
        const page = it.url || (it.doi ? `https://doi.org/${it.doi}` : '');
        const google = `https://www.google.com/search?q=${encodeURIComponent(`"${it.title || it.doi || ''}" filetype:pdf`)}`;
        return (
          <div className="ctx-menu pdf-menu" style={{ left: pdfMenu.x, top: pdfMenu.y }} role="menu" onClick={(e) => e.stopPropagation()}>
            <div className="ctx-title">Adicionar PDF</div>
            <button type="button" role="menuitem" onClick={() => { setPdfMenu(null); void findPdfFor(it); }}>
              <Icon name="download" size={14} /> Encontrar PDF online
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setPdfMenu(null);
                setAttachTo(it.id);
                setSelectedId(it.id);
                openAdd('pdf');
              }}
            >
              <Icon name="paperclip" size={14} /> Anexar PDF…
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={!page}
              onClick={() => { setPdfMenu(null); if (page) window.open(page, '_blank', 'noopener'); }}
            >
              <Icon name="external" size={14} /> Abrir página do artigo
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => { setPdfMenu(null); window.open(google, '_blank', 'noopener'); }}
            >
              <Icon name="search" size={14} /> Buscar no Google
            </button>
          </div>
        );
      })()}
      {deleteTarget && (() => {
        const bulkList = deleteTarget.kind === 'bulk' ? deleteTarget.items ?? [] : [];
        const title =
          deleteTarget.kind === 'bulk'
            ? `Excluir ${bulkList.length} item(ns) da biblioteca${mode !== 'demo' ? ` e do ${cloudName}` : ''}?`
            : deleteTarget.kind === 'item'
              ? `Excluir item da biblioteca${mode !== 'demo' ? ` e do ${cloudName}` : ''}?`
              : `Remover anexo${mode !== 'demo' ? ` do ${cloudName}` : ''}?`;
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
              toast('success', `Alteração salva no ${cloudName}.`);
            }
          }}
        />
      )}

      {pdfDragOver && (
        <div className="pdf-drop-overlay" aria-hidden="true">
          <div className="pdf-drop-card">
            <Icon name="file" size={30} />
            <b>Solte os PDFs para adicionar à biblioteca</b>
            <span>O DOI, o título, os autores, o ano e as referências são reconhecidos automaticamente.</span>
          </div>
        </div>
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
