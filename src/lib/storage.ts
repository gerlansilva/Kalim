import { migrateCategories } from './categories';
import type { Attachment, Library } from '../types';
import { ConflictError } from '../types';
import { newItem, nowIso, uid } from './util';

const GH_API = 'https://api.github.com';
const DEMO_KEY = 'litspace-drive-demo-v1';
const DEMO_DB = 'litspace-drive-demo-files';
const DEMO_STORE = 'pdfs';
/** Limite de envio direto de PDF via Contents API (base64 em JSON). */
export const MAX_PDF_BYTES = 25 * 1024 * 1024;

export interface SaveOptions {
  force?: boolean;
  message?: string;
}

export interface StorageAdapter {
  mode: 'demo' | 'github' | 'drive';
  label: string;
  libraryUrl?: string;
  save(library: Library, opts?: SaveOptions): Promise<void>;
  /** Envia o PDF; `suggestedName` permite nomear o arquivo com a chave do artigo (ex.: zupic2015bibliometric.pdf). */
  uploadPdf(file: File, suggestedName?: string): Promise<Attachment>;
  deleteAttachment(attachment: Attachment, permanent: boolean): Promise<void>;
  /** Bytes do PDF para o leitor interno. */
  getAttachmentBlob(attachment: Attachment): Promise<Blob>;
  /** Relê a biblioteca do serviço (após conflito). */
  reload?(): Promise<Library>;
}

/** Garante campos adicionados depois (bibliotecas antigas no GitHub/localStorage). */
export function normalizeLibrary(lib: Library): Library {
  return migrateCategories({
    ...lib,
    items: (lib.items ?? []).map((it) => ({
      ...it,
      annotations: Array.isArray(it.annotations) ? it.annotations : [],
      attachments: Array.isArray(it.attachments) ? it.attachments : [],
      tags: Array.isArray(it.tags) ? it.tags : [],
      keywords: Array.isArray(it.keywords) ? it.keywords : [],
      keywordsPlus: Array.isArray(it.keywordsPlus) ? it.keywordsPlus : [],
      concepts: Array.isArray(it.concepts) ? it.concepts : [],
      subjects: Array.isArray(it.subjects) ? it.subjects : [],
      topics: Array.isArray(it.topics) ? it.topics : [],
      references: Array.isArray(it.references) ? it.references : [],
      referencedWorks: Array.isArray(it.referencedWorks) ? it.referencedWorks : [],
      pdfReferences: Array.isArray(it.pdfReferences) ? it.pdfReferences : [],
      affiliations: Array.isArray(it.affiliations) ? it.affiliations : [],
      institutions: Array.isArray(it.institutions) ? it.institutions : [],
      countries: Array.isArray(it.countries) ? it.countries : [],
    })),
  });
}

/* --------------------- IndexedDB (PDFs no modo local) --------------------- */

function idbOpen(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB indisponível neste ambiente.'));
      return;
    }
    const req = indexedDB.open(DEMO_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DEMO_STORE)) db.createObjectStore(DEMO_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Falha ao abrir o armazenamento local de PDFs.'));
  });
}

async function idbPut(key: string, value: Blob): Promise<void> {
  const db = await idbOpen();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(DEMO_STORE, 'readwrite');
      tx.objectStore(DEMO_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Falha ao salvar o PDF localmente.'));
    });
  } finally {
    db.close();
  }
}

async function idbGet(key: string): Promise<Blob | undefined> {
  const db = await idbOpen();
  try {
    return await new Promise<Blob | undefined>((resolve, reject) => {
      const tx = db.transaction(DEMO_STORE, 'readonly');
      const req = tx.objectStore(DEMO_STORE).get(key);
      req.onsuccess = () => resolve(req.result as Blob | undefined);
      req.onerror = () => reject(req.error ?? new Error('Falha ao ler o PDF local.'));
    });
  } finally {
    db.close();
  }
}

async function idbDelete(key: string): Promise<void> {
  try {
    const db = await idbOpen();
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(DEMO_STORE, 'readwrite');
        tx.objectStore(DEMO_STORE).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } finally {
      db.close();
    }
  } catch {
    // ignora
  }
}

async function idbClear(): Promise<void> {
  try {
    const db = await idbOpen();
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(DEMO_STORE, 'readwrite');
        tx.objectStore(DEMO_STORE).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } finally {
      db.close();
    }
  } catch {
    // ignora
  }
}

/* --------------------- cache local dos PDFs do GitHub --------------------- */

const PDF_CACHE_DB = 'litspace-drive-pdf-cache';
const PDF_CACHE_STORE = 'pdfs';
const PDF_CACHE_MAX_ENTRIES = 12;
const PDF_CACHE_MAX_BYTES = 160 * 1024 * 1024;

interface CachedPdf {
  blob: Blob;
  at: number;
}

function pdfCacheOpen(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB indisponível neste ambiente.'));
      return;
    }
    const req = indexedDB.open(PDF_CACHE_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PDF_CACHE_STORE)) db.createObjectStore(PDF_CACHE_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Falha ao abrir o cache de PDFs.'));
  });
}

async function pdfCacheGet(key: string): Promise<Blob | undefined> {
  if (typeof indexedDB === 'undefined') return undefined;
  let db: IDBDatabase | null = null;
  try {
    db = await pdfCacheOpen();
    return await new Promise<Blob | undefined>((resolve) => {
      const tx = db!.transaction(PDF_CACHE_STORE, 'readonly');
      const req = tx.objectStore(PDF_CACHE_STORE).get(key);
      req.onsuccess = () => {
        const value = req.result as CachedPdf | Blob | undefined;
        if (value instanceof Blob) resolve(value);
        else if (value && value.blob instanceof Blob) resolve(value.blob);
        else resolve(undefined);
      };
      req.onerror = () => resolve(undefined);
    });
  } catch {
    return undefined;
  } finally {
    db?.close();
  }
}

async function pdfCacheTrim(db: IDBDatabase): Promise<void> {
  const entries: Array<{ key: IDBValidKey; at: number; size: number }> = [];
  await new Promise<void>((resolve) => {
    const tx = db.transaction(PDF_CACHE_STORE, 'readonly');
    const req = tx.objectStore(PDF_CACHE_STORE).openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve();
        return;
      }
      const value = cursor.value as CachedPdf | Blob | undefined;
      const at = value && !(value instanceof Blob) && typeof value.at === 'number' ? value.at : 0;
      const size = value instanceof Blob ? value.size : (value?.blob?.size ?? 0);
      entries.push({ key: cursor.key, at, size });
      cursor.continue();
    };
    req.onerror = () => resolve();
  });
  if (entries.length <= PDF_CACHE_MAX_ENTRIES && entries.reduce((n, e) => n + e.size, 0) <= PDF_CACHE_MAX_BYTES) return;
  entries.sort((a, b) => a.at - b.at);
  let count = entries.length;
  let bytes = entries.reduce((n, e) => n + e.size, 0);
  const remove: IDBValidKey[] = [];
  for (const entry of entries) {
    if (count <= PDF_CACHE_MAX_ENTRIES && bytes <= PDF_CACHE_MAX_BYTES) break;
    // Mantém o mais recente (último da lista ordenada por horário).
    if (entry === entries[entries.length - 1]) continue;
    remove.push(entry.key);
    count--;
    bytes -= entry.size;
  }
  if (!remove.length) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(PDF_CACHE_STORE, 'readwrite');
    const store = tx.objectStore(PDF_CACHE_STORE);
    for (const key of remove) store.delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

async function pdfCachePut(key: string, blob: Blob): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  let db: IDBDatabase | null = null;
  try {
    db = await pdfCacheOpen();
    await new Promise<void>((resolve) => {
      const tx = db!.transaction(PDF_CACHE_STORE, 'readwrite');
      tx.objectStore(PDF_CACHE_STORE).put({ blob, at: Date.now() } satisfies CachedPdf, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    await pdfCacheTrim(db);
  } catch {
    // cache é opcional
  } finally {
    db?.close();
  }
}

/** Apaga o cache local de PDFs baixados do GitHub. */
export async function clearPdfCache(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  let db: IDBDatabase | null = null;
  try {
    db = await pdfCacheOpen();
    await new Promise<void>((resolve) => {
      const tx = db!.transaction(PDF_CACHE_STORE, 'readwrite');
      tx.objectStore(PDF_CACHE_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignora
  } finally {
    db?.close();
  }
}

export function emptyLibrary(): Library {
  return { version: 1, revision: 0, updatedAt: nowIso(), items: [] };
}

export function seedLibrary(): Library {
  const seeds: Array<Parameters<typeof newItem>[0]> = [
    {
      title: 'Bibliometric methods in management and organization',
      authors: [
        { name: 'Ivan Zupic', given: 'Ivan', family: 'Zupic' },
        { name: 'Tomaž Čater', given: 'Tomaž', family: 'Čater' },
      ],
      year: 2015,
      source: 'Organizational Research Methods',
      volume: '18',
      issue: '3',
      pages: '429-472',
      doi: '10.1177/1094428114562629',
      url: 'https://doi.org/10.1177/1094428114562629',
      keywords: ['bibliometric methods', 'science mapping', 'literature review'],
      tags: ['métodos'],
    },
    {
      title: 'How to conduct a bibliometric analysis: An overview and guidelines',
      authors: [
        { name: 'Naveen Donthu', given: 'Naveen', family: 'Donthu' },
        { name: 'Satish Kumar', given: 'Satish', family: 'Kumar' },
        { name: 'Debmalya Mukherjee', given: 'Debmalya', family: 'Mukherjee' },
        { name: 'Nitesh Pandey', given: 'Nitesh', family: 'Pandey' },
        { name: 'Weng Marc Lim', given: 'Weng Marc', family: 'Lim' },
      ],
      year: 2021,
      source: 'Journal of Business Research',
      volume: '133',
      pages: '285-296',
      doi: '10.1016/j.jbusres.2021.04.070',
      url: 'https://doi.org/10.1016/j.jbusres.2021.04.070',
      keywords: ['bibliometric analysis', 'guidelines'],
    },
    {
      title: 'bibliometrix: An R-tool for comprehensive science mapping analysis',
      authors: [
        { name: 'Massimo Aria', given: 'Massimo', family: 'Aria' },
        { name: 'Corrado Cuccurullo', given: 'Corrado', family: 'Cuccurullo' },
      ],
      year: 2017,
      source: 'Journal of Informetrics',
      volume: '11',
      issue: '4',
      pages: '959-975',
      doi: '10.1016/j.joi.2017.08.007',
      url: 'https://doi.org/10.1016/j.joi.2017.08.007',
      keywords: ['bibliometrix', 'science mapping', 'R'],
    },
    {
      title: 'Software survey: VOSviewer, a computer program for bibliometric mapping',
      authors: [{ name: 'Nees Jan van Eck', given: 'Nees Jan', family: 'van Eck' }, { name: 'Ludo Waltman', given: 'Ludo', family: 'Waltman' }],
      year: 2010,
      source: 'Scientometrics',
      volume: '84',
      issue: '2',
      pages: '523-538',
      doi: '10.1007/s11192-009-0146-3',
      url: 'https://doi.org/10.1007/s11192-009-0146-3',
      keywords: ['VOSviewer', 'bibliometric mapping', 'visualization'],
    },
    {
      title: 'CiteSpace II: Detecting and visualizing emerging trends and transient patterns in scientific literature',
      authors: [{ name: 'Chaomei Chen', given: 'Chaomei', family: 'Chen' }],
      year: 2006,
      source: 'Journal of the American Society for Information Science and Technology',
      volume: '57',
      issue: '3',
      pages: '359-377',
      doi: '10.1002/asi.20317',
      url: 'https://doi.org/10.1002/asi.20317',
      keywords: ['CiteSpace', 'visualization', 'emerging trends'],
    },
  ];
  return {
    version: 1,
    revision: 1,
    updatedAt: nowIso(),
    items: seeds.map((s) => newItem(s)),
  };
}

function isValidLibrary(v: unknown): v is Library {
  if (!v || typeof v !== 'object') return false;
  const lib = v as Library;
  return Array.isArray(lib.items) && typeof lib.version === 'number';
}

export class DemoStorage implements StorageAdapter {
  mode = 'demo' as const;
  label = 'Modo local (demonstração)';

  async load(): Promise<Library> {
    try {
      const raw = localStorage.getItem(DEMO_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (isValidLibrary(parsed)) {
          const lib = normalizeLibrary(parsed);
          localStorage.setItem(DEMO_KEY, JSON.stringify(lib));
          return lib;
        }
      }
    } catch {
      // ignora e recria
    }
    const seed = seedLibrary();
    localStorage.setItem(DEMO_KEY, JSON.stringify(seed));
    return seed;
  }

  async save(library: Library): Promise<void> {
    localStorage.setItem(DEMO_KEY, JSON.stringify(library));
  }

  async uploadPdf(file: File, _suggestedName?: string): Promise<Attachment> {
    const id = uid();
    let stored = true;
    try {
      await idbPut(id, file);
    } catch {
      stored = false;
    }
    return {
      id,
      name: file.name,
      size: file.size,
      mimeType: file.type || 'application/pdf',
      local: true,
      // Se o IndexedDB não estiver disponível, o PDF não poderá ser aberto aqui.
      fileId: stored ? `local:${id}` : undefined,
    };
  }

  async deleteAttachment(attachment: Attachment): Promise<void> {
    await idbDelete(attachment.id);
  }

  async getAttachmentBlob(attachment: Attachment): Promise<Blob> {
    let blob: Blob | undefined;
    try {
      blob = await idbGet(attachment.id);
    } catch {
      blob = undefined;
    }
    if (!blob) {
      throw new Error('Este PDF está registrado no modo local, mas os bytes não estão armazenados neste navegador. Remova o anexo e envie o PDF novamente.');
    }
    return blob;
  }

  async reset(): Promise<void> {
    localStorage.removeItem(DEMO_KEY);
    await idbClear();
  }
}

/* ---------------------------------- GitHub ---------------------------------- */

/** Erro retornado pela API do GitHub (status HTTP + mensagem amigável). */
export class GitHubError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'GitHubError';
    this.status = status;
  }
}

export function normalizeRepoPath(p: string): string {
  return String(p || '')
    .replace(/\\/g, '/')
    .split('/')
    .map((seg) => seg.trim())
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .join('/');
}

function encodePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function encodeText(text: string): string {
  return bytesToBase64(new TextEncoder().encode(text));
}

function decodeText(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

function safeRepoSegment(name: string): string {
  const base =
    String(name || '')
      .replace(/\.pdf$/i, '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'anexo';
  return `${base}-${uid().slice(0, 8)}.pdf`;
}

function formatMb(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1).replace('.', ',');
}

async function githubErrorMessage(res: Response): Promise<string> {
  let detail = '';
  try {
    const text = await res.text();
    if (text) {
      try {
        const j = JSON.parse(text);
        detail = String(j?.message || '');
        if (Array.isArray(j?.errors)) {
          const extra = j.errors.map((e: any) => e?.message || e?.code || '').filter(Boolean).join('; ');
          if (extra) detail += (detail ? ' ' : '') + extra;
        }
      } catch {
        detail = text.slice(0, 160);
      }
    }
  } catch {
    /* ignora */
  }
  if (res.status === 401) return 'Token do GitHub inválido ou expirado. Confira o token em Configurações.';
  if (res.status === 403) {
    if (res.headers.get('x-ratelimit-remaining') === '0' || /rate limit/i.test(detail)) {
      return 'Limite de requisições do GitHub atingido. Tente novamente em alguns minutos.';
    }
    return `O GitHub recusou a operação (HTTP 403). Verifique se o token tem permissão de Contents: Read and write neste repositório.${detail ? ' ' + detail : ''}`;
  }
  if (res.status === 404) {
    return 'Repositório, branch ou arquivo não encontrado no GitHub. Verifique owner/repo, a branch e as permissões do token.';
  }
  return `GitHub respondeu ${res.status}${detail ? ': ' + detail : ''}`;
}

type GitHubAllowStatus = '409' | '422' | '404' | '403' | '401' | number;

interface GitHubContentMeta {
  sha: string;
  path?: string;
  html_url?: string;
  content?: string;
  encoding?: string;
  size?: number;
}

interface GitHubPutResult {
  content?: { sha?: string; path?: string; html_url?: string };
  commit?: { sha?: string };
}

export interface GitHubInitOptions {
  token: string;
  owner: string;
  repo: string;
  branch?: string;
  /** Pasta opcional dentro do repositório (ex.: "biblioteca"). Vazia = raiz. */
  basePath?: string;
}

export class GitHubStorage implements StorageAdapter {
  mode = 'github' as const;
  label = 'GitHub';
  libraryUrl = '';
  librarySha = '';
  loadedLibrary: Library = emptyLibrary();

  private token: string;
  private owner: string;
  private repo: string;
  private branch: string;
  private basePath: string;
  private libraryPath: string;
  private attachmentsDir: string;
  private repoHtmlUrl = '';
  /** PDFs já baixados nesta sessão (por caminho + sha do blob). */
  private pdfCache = new Map<string, Promise<Blob>>();

  private constructor(init: { token: string; owner: string; repo: string; branch: string; basePath: string }) {
    this.token = init.token;
    this.owner = init.owner;
    this.repo = init.repo;
    this.branch = init.branch;
    this.basePath = init.basePath;
    this.libraryPath = init.basePath ? `${init.basePath}/library.json` : 'library.json';
    this.attachmentsDir = init.basePath ? `${init.basePath}/attachments` : 'attachments';
  }

  static async connect(opts: GitHubInitOptions): Promise<GitHubStorage> {
    const token = String(opts.token || '').trim();
    const owner = String(opts.owner || '').trim();
    const repo = String(opts.repo || '').trim().replace(/\.git$/i, '');
    if (!token) throw new Error('Informe o token pessoal do GitHub em Configurações.');
    if (!owner || !repo) throw new Error('Informe o repositório do GitHub (owner/repo) em Configurações.');
    const basePath = normalizeRepoPath(opts.basePath || '');
    const storage = new GitHubStorage({ token, owner, repo, branch: String(opts.branch || '').trim(), basePath });

    const infoRes = await storage.gh(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`);
    const info = await infoRes.json();
    storage.repoHtmlUrl = info.html_url || `https://github.com/${owner}/${repo}`;
    storage.branch = storage.branch || info.default_branch || 'main';
    if (info.permissions && info.permissions.push === false) {
      throw new Error(`O token não tem permissão de escrita em ${owner}/${repo}. Gere um token com Contents: Read and write.`);
    }

    const refRes = await storage.gh(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${storage.branch.split('/').map(encodeURIComponent).join('/')}`,
      {},
      { allow: [404, 409] },
    );
    if (refRes.status === 404 || refRes.status === 409) {
      throw new Error(`A branch "${storage.branch}" não existe em ${owner}/${repo} (ou o repositório ainda está vazio). Crie um commit inicial ou ajuste a branch em Configurações.`);
    }

    await storage.loadOrCreate();
    storage.libraryUrl = storage.buildLibraryUrl();
    return storage;
  }

  private buildLibraryUrl(): string {
    if (!this.basePath) return this.repoHtmlUrl;
    const branch = this.branch.split('/').map(encodeURIComponent).join('/');
    return `${this.repoHtmlUrl}/tree/${branch}/${encodePath(this.basePath)}`;
  }

  private repoApi(): string {
    return `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}`;
  }

  private contentsUrl(path: string): string {
    return `${this.repoApi()}/contents/${encodePath(path)}`;
  }

  private branchUrl(): string {
    return this.branch.split('/').map(encodeURIComponent).join('/');
  }

  private async gh(url: string, init: RequestInit = {}, opts: { allow?: GitHubAllowStatus[] } = {}): Promise<Response> {
    const headers = new Headers(init.headers || {});
    headers.set('Authorization', `Bearer ${this.token}`);
    if (!headers.has('Accept')) headers.set('Accept', 'application/vnd.github+json');
    headers.set('X-GitHub-Api-Version', '2022-11-28');
    // Sem cache HTTP: recarregar precisa enxergar o commit mais recente do library.json.
    const res = await fetch(url.startsWith('http') ? url : `${GH_API}${url}`, { cache: 'no-store', ...init, headers });
    if (!res.ok && !(opts.allow || []).includes(res.status)) {
      throw new GitHubError(res.status, await githubErrorMessage(res));
    }
    return res;
  }

  private async fetchLibraryMeta(): Promise<GitHubContentMeta | null> {
    const res = await this.gh(`${this.contentsUrl(this.libraryPath)}?ref=${encodeURIComponent(this.branch)}`, {}, { allow: [404] });
    if (res.status === 404) return null;
    return res.json();
  }

  private async readContentBytes(meta: GitHubContentMeta): Promise<Uint8Array> {
    if (typeof meta.content === 'string' && meta.content.length > 0) return base64ToBytes(meta.content);
    if (typeof meta.size === 'number' && meta.size === 0) return new Uint8Array();
    if (!meta.sha) throw new Error('O GitHub não retornou o sha de library.json.');
    const res = await this.gh(`${this.repoApi()}/git/blobs/${meta.sha}`);
    const blob = await res.json();
    if (!blob || blob.encoding !== 'base64' || typeof blob.content !== 'string') {
      throw new Error('Formato de blob inesperado do GitHub ao ler library.json.');
    }
    return base64ToBytes(blob.content);
  }

  private async putFile(path: string, base64: string, message: string, sha?: string): Promise<GitHubPutResult> {
    const body: Record<string, unknown> = { message, content: base64, branch: this.branch };
    if (sha) body.sha = sha;
    const res = await this.gh(
      this.contentsUrl(path),
      { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
      { allow: [409, 422] },
    );
    if (!res.ok) throw new GitHubError(res.status, await githubErrorMessage(res));
    return res.json();
  }

  private isConflictStatus(e: unknown): e is GitHubError {
    if (!(e instanceof GitHubError)) return false;
    if (e.status === 409) return true;
    return e.status === 422 && /sha|already exists|does not match|expected/i.test(e.message);
  }

  private async loadOrCreate(): Promise<void> {
    let meta = await this.fetchLibraryMeta();
    if (!meta) {
      const lib = emptyLibrary();
      try {
        const created = await this.putFile(this.libraryPath, encodeText(JSON.stringify(lib)), 'Criar biblioteca Kalim');
        const sha = created?.content?.sha;
        if (!sha) throw new Error('O GitHub não retornou o sha de library.json.');
        this.librarySha = sha;
        this.loadedLibrary = lib;
        return;
      } catch (e) {
        if (e instanceof GitHubError && e.status === 404) {
          throw new Error('Não foi possível criar library.json no repositório. Verifique se a branch existe e se o token tem permissão de escrita (Contents: Read and write).');
        }
        if (this.isConflictStatus(e)) meta = await this.fetchLibraryMeta();
        else throw e;
      }
    }
    if (!meta) throw new Error('library.json não foi encontrado no repositório.');
    await this.loadExisting(meta);
  }

  private async loadExisting(meta: GitHubContentMeta): Promise<void> {
    const bytes = await this.readContentBytes(meta);
    let parsed: unknown;
    try {
      parsed = JSON.parse(decodeText(bytes) || '{}');
    } catch {
      throw new Error('library.json no repositório está corrompido (JSON inválido).');
    }
    if (!isValidLibrary(parsed)) throw new Error('library.json no repositório não está no formato esperado.');
    this.librarySha = meta.sha;
    this.loadedLibrary = normalizeLibrary(parsed);
  }

  async save(library: Library, opts: SaveOptions = {}): Promise<void> {
    const payload = encodeText(JSON.stringify(library));
    const message = opts.message || `Atualizar biblioteca (revisão ${library.revision})`;
    let sha = this.librarySha;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const data = await this.putFile(this.libraryPath, payload, message, sha || undefined);
        const newSha = data?.content?.sha;
        if (!newSha) throw new Error('O GitHub não retornou o sha de library.json depois de salvar.');
        this.librarySha = newSha;
        return;
      } catch (e) {
        if (this.isConflictStatus(e)) {
          if (opts.force && attempt === 0) {
            const meta = await this.fetchLibraryMeta();
            if (!meta) throw new Error('library.json não existe mais no repositório.');
            sha = meta.sha;
            this.librarySha = meta.sha;
            continue;
          }
          throw new ConflictError('A biblioteca no GitHub foi alterada por outro dispositivo ou aba.');
        }
        throw e;
      }
    }
  }

  /** Recarrega library.json do GitHub e atualiza o sha conhecido (após conflito). */
  async reload(): Promise<Library> {
    const meta = await this.fetchLibraryMeta();
    if (!meta) throw new Error('library.json não foi encontrado no repositório.');
    await this.loadExisting(meta);
    return this.loadedLibrary;
  }

  async uploadPdf(file: File, suggestedName?: string): Promise<Attachment> {
    const mime = file.type || 'application/pdf';
    const name = file.name || 'anexo.pdf';
    if (file.size > MAX_PDF_BYTES) {
      throw new Error(`"${name}" tem ${formatMb(file.size)} MB; o limite para envio direto ao GitHub é ${formatMb(MAX_PDF_BYTES)} MB.`);
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const baseName = (suggestedName || name).replace(/\.pdf$/i, '') + '.pdf';
    const repoPath = `${this.attachmentsDir}/${safeRepoSegment(baseName)}`;
    const res = await this.gh(this.contentsUrl(repoPath), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: `Adicionar PDF: ${name}`, content: bytesToBase64(bytes), branch: this.branch }),
    });
    const data = await res.json();
    const sha = data?.content?.sha;
    if (!sha) throw new Error('O GitHub não retornou o sha do PDF enviado.');
    return {
      id: uid(),
      name,
      fileId: sha,
      repoPath: data?.content?.path || repoPath,
      webViewLink: data?.content?.html_url || `${this.repoHtmlUrl}/blob/${this.branchUrl()}/${encodePath(repoPath)}`,
      size: file.size,
      mimeType: mime,
    };
  }

  private async currentFileSha(repoPath: string): Promise<string | null> {
    const res = await this.gh(`${this.contentsUrl(repoPath)}?ref=${encodeURIComponent(this.branch)}`, {}, { allow: [404] });
    if (res.status === 404) return null;
    const meta = await res.json();
    return typeof meta?.sha === 'string' ? meta.sha : null;
  }

  async deleteAttachment(attachment: Attachment): Promise<void> {
    const repoPath = attachment.repoPath;
    if (!repoPath) return;
    for (let attempt = 0; attempt < 2; attempt++) {
      const sha = attempt === 0 ? attachment.fileId : await this.currentFileSha(repoPath);
      if (!sha) return;
      const res = await this.gh(
        this.contentsUrl(repoPath),
        {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: `Remover PDF: ${attachment.name}`, sha, branch: this.branch }),
        },
        { allow: [404, 409, 422] },
      );
      if (res.ok) return;
      if (res.status === 404) return; // já não existe no repositório
      if ((res.status === 409 || res.status === 422) && attempt === 0) continue; // sha desatualizado: busca o atual e tenta de novo
      throw new GitHubError(res.status, await githubErrorMessage(res));
    }
  }

  async getAttachmentBlob(attachment: Attachment): Promise<Blob> {
    if (!attachment.repoPath) throw new Error('Anexo sem caminho no repositório do GitHub.');
    const repoPath = attachment.repoPath;
    const key = `${repoPath}|${attachment.fileId || ''}`;
    const hit = this.pdfCache.get(key);
    if (hit) {
      // Refresh LRU: o mesmo PDF costuma ser reaberto em vários trechos.
      this.pdfCache.delete(key);
      this.pdfCache.set(key, hit);
      return hit;
    }
    const pending = (async () => {
      // O blob é imutável (fileId = sha do blob): pode ficar em cache entre recarregamentos.
      const cached = await pdfCacheGet(key);
      if (cached) return cached;
      const res = await this.gh(
        `${this.contentsUrl(repoPath)}?ref=${encodeURIComponent(this.branch)}`,
        { headers: { Accept: 'application/vnd.github.raw' }, cache: 'default' },
        { allow: [404] },
      );
      if (res.status === 404) {
        throw new Error(`"${attachment.name}" não foi encontrado no repositório (pode ter sido removido em outro dispositivo).`);
      }
      const blob = await res.blob();
      void pdfCachePut(key, blob);
      return blob;
    })().catch((e) => {
      this.pdfCache.delete(key);
      throw e;
    });
    this.pdfCache.set(key, pending);
    if (this.pdfCache.size > 8) {
      const oldest = this.pdfCache.keys().next().value;
      if (oldest) this.pdfCache.delete(oldest);
    }
    return pending;
  }
}


/* ------------------------------- Google Drive ------------------------------- */

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3';

export class DriveError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'DriveError';
    this.status = status;
  }
}

/**
 * Guarda a biblioteca e os PDFs na pasta escondida do app no Drive (escopo drive.appdata):
 * o Kalim não enxerga mais nada do Drive da pessoa, e ela também não vê estes arquivos na lista do Drive.
 */
export class DriveStorage implements StorageAdapter {
  mode = 'drive' as const;
  label = 'Google Drive';
  loadedLibrary: Library = emptyLibrary();
  private fileId = '';
  private version = '';

  private constructor(private getToken: () => Promise<string>) {}

  static async connect(getToken: () => Promise<string>): Promise<DriveStorage> {
    const d = new DriveStorage(getToken);
    await d.loadOrCreate();
    return d;
  }

  private async api(url: string, init: RequestInit = {}, allow: number[] = []): Promise<Response> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.getToken();
      const headers = new Headers(init.headers || {});
      headers.set('Authorization', `Bearer ${token}`);
      const res = await fetch(url, { cache: 'no-store', ...init, headers });
      if (res.status === 401 && attempt === 0) continue; // token vencido: o provedor renova na próxima chamada
      if (!res.ok && !allow.includes(res.status)) {
        let msg = '';
        try {
          msg = (await res.json())?.error?.message || '';
        } catch {
          // ignora
        }
        throw new DriveError(res.status, msg || `O Google Drive respondeu ${res.status}.`);
      }
      return res;
    }
    throw new DriveError(401, 'Sessão do Google expirada. Entre de novo.');
  }

  private async findLibrary(): Promise<{ id: string; version: string } | null> {
    const q = encodeURIComponent("name = 'library.json' and 'appDataFolder' in parents and trashed = false");
    const res = await this.api(`${DRIVE_API}/files?spaces=appDataFolder&q=${q}&fields=files(id,version)&pageSize=1`);
    const j = await res.json();
    const f = j?.files?.[0];
    return f ? { id: String(f.id), version: String(f.version) } : null;
  }

  private async readLibrary(): Promise<void> {
    const res = await this.api(`${DRIVE_API}/files/${this.fileId}?alt=media`);
    let parsed: unknown;
    try {
      parsed = JSON.parse((await res.text()) || '{}');
    } catch {
      throw new Error('A biblioteca no Drive está corrompida (JSON inválido).');
    }
    if (!isValidLibrary(parsed)) throw new Error('A biblioteca no Drive não está no formato esperado.');
    this.loadedLibrary = normalizeLibrary(parsed);
    const meta = await (await this.api(`${DRIVE_API}/files/${this.fileId}?fields=version`)).json();
    this.version = String(meta.version);
  }

  private async loadOrCreate(): Promise<void> {
    const found = await this.findLibrary();
    if (found) {
      this.fileId = found.id;
      await this.readLibrary();
      return;
    }
    const lib = emptyLibrary();
    const created = await this.multipart({ name: 'library.json', parents: ['appDataFolder'] }, new Blob([JSON.stringify(lib)], { type: 'application/json' }), 'POST', `${DRIVE_UPLOAD}/files`);
    this.fileId = created.id;
    this.version = created.version;
    this.loadedLibrary = lib;
  }

  private async multipart(meta: Record<string, unknown>, body: Blob, method: 'POST' | 'PATCH', url: string): Promise<{ id: string; version: string }> {
    const boundary = 'kalim' + uid().replace(/-/g, '');
    const form = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n`,
      `--${boundary}\r\nContent-Type: ${body.type || 'application/octet-stream'}\r\n\r\n`,
      body,
      `\r\n--${boundary}--`,
    ]);
    const res = await this.api(`${url}${url.includes('?') ? '&' : '?'}uploadType=multipart&fields=id,version`, {
      method,
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body: form,
    });
    const j = await res.json();
    return { id: String(j.id), version: String(j.version) };
  }

  async save(library: Library, opts: SaveOptions = {}): Promise<void> {
    if (!opts.force) {
      const cur = await (await this.api(`${DRIVE_API}/files/${this.fileId}?fields=version`)).json();
      if (String(cur.version) !== this.version) throw new ConflictError('A biblioteca no Drive foi alterada por outro dispositivo ou aba.');
    }
    const r = await this.multipart({}, new Blob([JSON.stringify(library)], { type: 'application/json' }), 'PATCH', `${DRIVE_UPLOAD}/files/${this.fileId}`);
    this.version = r.version;
  }

  async reload(): Promise<Library> {
    await this.readLibrary();
    return this.loadedLibrary;
  }

  async uploadPdf(file: File, suggestedName?: string): Promise<Attachment> {
    const name = file.name || 'anexo.pdf';
    const stored = (suggestedName || name).replace(/\.pdf$/i, '') + '.pdf';
    const r = await this.multipart({ name: stored, parents: ['appDataFolder'] }, new Blob([file], { type: 'application/pdf' }), 'POST', `${DRIVE_UPLOAD}/files`);
    return { id: uid(), name, fileId: r.id, size: file.size, mimeType: file.type || 'application/pdf' };
  }

  async deleteAttachment(attachment: Attachment): Promise<void> {
    if (!attachment.fileId) return;
    await this.api(`${DRIVE_API}/files/${attachment.fileId}`, { method: 'DELETE' }, [404]);
  }

  async getAttachmentBlob(attachment: Attachment): Promise<Blob> {
    if (!attachment.fileId) throw new Error('Anexo sem arquivo no Drive.');
    const res = await this.api(`${DRIVE_API}/files/${attachment.fileId}?alt=media`, {}, [404]);
    if (res.status === 404) throw new Error(`"${attachment.name}" não foi encontrado no Drive (pode ter sido removido em outro dispositivo).`);
    return res.blob();
  }
}
