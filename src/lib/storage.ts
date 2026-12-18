import type { Attachment, Library } from '../types';
import { ConflictError } from '../types';
import { newItem, nowIso, uid } from './util';

const DRIVE_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const DEMO_KEY = 'litspace-drive-demo-v1';
const DEMO_DB = 'litspace-drive-demo-files';
const DEMO_STORE = 'pdfs';
const SIMPLE_UPLOAD_LIMIT = 4.5 * 1024 * 1024;

export interface SaveOptions {
  force?: boolean;
}

export interface StorageAdapter {
  mode: 'demo' | 'drive';
  label: string;
  libraryUrl?: string;
  modifiedTime?: string;
  save(library: Library, opts?: SaveOptions): Promise<void>;
  uploadPdf(file: File): Promise<Attachment>;
  deleteAttachment(attachment: Attachment, permanent: boolean): Promise<void>;
  /** Bytes do PDF para o leitor interno. */
  getAttachmentBlob(attachment: Attachment): Promise<Blob>;
}

/** Garante campos adicionados depois (bibliotecas antigas no Drive/localStorage). */
export function normalizeLibrary(lib: Library): Library {
  return {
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
      affiliations: Array.isArray(it.affiliations) ? it.affiliations : [],
      institutions: Array.isArray(it.institutions) ? it.institutions : [],
      countries: Array.isArray(it.countries) ? it.countries : [],
    })),
  };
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

  async uploadPdf(file: File): Promise<Attachment> {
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

function driveQueryEscape(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export interface DriveInitOptions {
  getToken: (silent: boolean) => Promise<string>;
  folderName: string;
}

export class DriveStorage implements StorageAdapter {
  mode = 'drive' as const;
  label = 'Google Drive';
  libraryUrl: string;
  modifiedTime: string;
  private token: string;
  private getToken: (silent: boolean) => Promise<string>;
  private rootFolderId: string;
  private attachmentsFolderId: string;
  private libraryFileId: string;
  private folderName: string;

  private constructor(init: {
    token: string;
    getToken: (silent: boolean) => Promise<string>;
    folderName: string;
    rootFolderId: string;
    attachmentsFolderId: string;
    libraryFileId: string;
    modifiedTime: string;
    library: Library;
  }) {
    this.token = init.token;
    this.getToken = init.getToken;
    this.folderName = init.folderName;
    this.rootFolderId = init.rootFolderId;
    this.attachmentsFolderId = init.attachmentsFolderId;
    this.libraryFileId = init.libraryFileId;
    this.modifiedTime = init.modifiedTime;
    this.libraryUrl = `https://drive.google.com/drive/folders/${init.rootFolderId}`;
    this.loadedLibrary = init.library;
  }

  loadedLibrary: Library;

  static async connect(opts: DriveInitOptions): Promise<DriveStorage> {
    const token = await opts.getToken(false);
    const storage = Object.create(DriveStorage.prototype) as DriveStorage;
    storage.token = token;
    storage.getToken = opts.getToken;
    storage.folderName = opts.folderName || 'LitSpace Drive';
    storage.rootFolderId = '';
    storage.attachmentsFolderId = '';
    storage.libraryFileId = '';
    storage.modifiedTime = '';
    storage.libraryUrl = '';
    storage.loadedLibrary = emptyLibrary();

    // 1) pasta raiz visível no Drive
    const rootCacheKey = `lsd_root_${storage.folderName}`;
    const cached = localStorage.getItem(rootCacheKey);
    if (cached) {
      const meta = await storage.fetchMeta(cached).catch(() => null);
      if (meta && !meta.trashed && meta.mimeType === 'application/vnd.google-apps.folder') {
        storage.rootFolderId = cached;
      }
    }
    if (!storage.rootFolderId) {
      const q = `name='${driveQueryEscape(storage.folderName)}' and mimeType='application/vnd.google-apps.folder' and trashed=false and 'root' in parents`;
      const found = await storage.listFiles(q);
      if (found.length) storage.rootFolderId = found[0].id;
      else storage.rootFolderId = await storage.createFolder(storage.folderName, undefined);
      localStorage.setItem(rootCacheKey, storage.rootFolderId);
    }

    // 2) subpasta attachments
    const attQ = `'${storage.rootFolderId}' in parents and name='attachments' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
    const attFound = await storage.listFiles(attQ);
    if (attFound.length) storage.attachmentsFolderId = attFound[0].id;
    else storage.attachmentsFolderId = await storage.createFolder('attachments', storage.rootFolderId);

    // 3) library.json
    const libQ = `'${storage.rootFolderId}' in parents and name='library.json' and trashed=false`;
    const libFound = await storage.listFiles(libQ);
    if (libFound.length) {
      storage.libraryFileId = libFound[0].id;
      const res = await storage.authed(`${DRIVE_API}/${storage.libraryFileId}?alt=media`);
      if (!res.ok) throw new Error(`Não foi possível ler library.json do Drive (HTTP ${res.status}).`);
      const text = await res.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(text || '{}');
      } catch {
        throw new Error('library.json no Drive está corrompido (JSON inválido).');
      }
      if (!isValidLibrary(parsed)) throw new Error('library.json no Drive não está no formato esperado.');
      storage.loadedLibrary = normalizeLibrary(parsed);
      const meta = await storage.fetchMeta(storage.libraryFileId);
      storage.modifiedTime = meta.modifiedTime || '';
    } else {
      const lib = emptyLibrary();
      const created = await storage.uploadMultipart('library.json', 'application/json', new Blob([JSON.stringify(lib)], { type: 'application/json' }), storage.rootFolderId);
      storage.libraryFileId = created.id;
      storage.modifiedTime = created.modifiedTime || '';
      storage.loadedLibrary = lib;
    }
    storage.libraryUrl = `https://drive.google.com/drive/folders/${storage.rootFolderId}`;
    return storage;
  }

  private async authed(url: string, init: RequestInit = {}, canRetry = true): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${this.token}`);
    const res = await fetch(url, { ...init, headers });
    if (res.status === 401 && canRetry) {
      try {
        this.token = await this.getToken(true);
      } catch {
        throw new Error('Sessão do Google expirada. Clique em "Reconectar" para continuar.');
      }
      return this.authed(url, init, false);
    }
    return res;
  }

  private async listFiles(q: string): Promise<Array<{ id: string; name?: string; modifiedTime?: string; size?: string }>> {
    const fields = 'files(id,name,modifiedTime,size,mimeType)';
    const url = `${DRIVE_API}?q=${encodeURIComponent(q)}&fields=${encodeURIComponent(fields)}&spaces=drive&pageSize=20&orderBy=createdTime`;
    const res = await this.authed(url);
    if (!res.ok) throw new Error(`Drive recusou a listagem (HTTP ${res.status}): ${await safeText(res)}`);
    const data = await res.json();
    return Array.isArray(data.files) ? data.files : [];
  }

  private async fetchMeta(fileId: string): Promise<{ id: string; name?: string; modifiedTime?: string; trashed?: boolean; mimeType?: string }> {
    const res = await this.authed(`${DRIVE_API}/${fileId}?fields=id,name,modifiedTime,trashed,mimeType`);
    if (!res.ok) throw new Error(`Drive recusou a leitura de metadados (HTTP ${res.status})`);
    return res.json();
  }

  private async createFolder(name: string, parentId?: string): Promise<string> {
    const body: Record<string, unknown> = { name, mimeType: 'application/vnd.google-apps.folder' };
    if (parentId) body.parents = [parentId];
    const res = await this.authed(`${DRIVE_API}?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`Não foi possível criar a pasta "${name}" no Drive (HTTP ${res.status}): ${await safeText(res)}`);
    const data = await res.json();
    return data.id as string;
  }

  private async uploadMultipart(name: string, mime: string, content: Blob, parentId: string): Promise<{ id: string; modifiedTime?: string; webViewLink?: string; size?: number }> {
    const boundary = 'lsd_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
    const metadata = { name, parents: [parentId], mimeType: mime };
    const body = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
      `--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`,
      content,
      `\r\n--${boundary}--`,
    ]);
    const url = `${DRIVE_UPLOAD}?uploadType=multipart&fields=${encodeURIComponent('id,name,size,mimeType,webViewLink,modifiedTime')}`;
    const res = await this.authed(url, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    });
    if (!res.ok) throw new Error(`Falha no upload para o Drive (HTTP ${res.status}): ${await safeText(res)}`);
    return res.json();
  }

  private async uploadResumable(name: string, mime: string, file: Blob, parentId: string): Promise<{ id: string; modifiedTime?: string; webViewLink?: string; size?: number }> {
    const metadata = { name, parents: [parentId], mimeType: mime };
    const initRes = await this.authed(`${DRIVE_UPLOAD}?uploadType=resumable&fields=${encodeURIComponent('id,name,size,mimeType,webViewLink,modifiedTime')}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mime,
        'X-Upload-Content-Length': String(file.size),
      },
      body: JSON.stringify(metadata),
    });
    if (!initRes.ok) throw new Error(`Falha ao iniciar upload no Drive (HTTP ${initRes.status}): ${await safeText(initRes)}`);
    const location = initRes.headers.get('Location') || initRes.headers.get('location');
    if (!location) throw new Error('O navegador não expôs a URL de upload do Drive. Tente um PDF menor que 4,5 MB.');
    const putRes = await fetch(location, {
      method: 'PUT',
      headers: { 'Content-Type': mime, 'Content-Length': String(file.size) },
      body: file,
    });
    if (!putRes.ok && putRes.status !== 308) throw new Error(`Falha no envio do PDF ao Drive (HTTP ${putRes.status}).`);
    return putRes.json();
  }

  async save(library: Library, opts: SaveOptions = {}): Promise<void> {
    const meta = await this.fetchMeta(this.libraryFileId);
    if (!opts.force && this.modifiedTime && meta.modifiedTime && meta.modifiedTime !== this.modifiedTime) {
      throw new ConflictError();
    }
    const payload = JSON.stringify(library);
    const url = `${DRIVE_UPLOAD}/${this.libraryFileId}?uploadType=media&fields=${encodeURIComponent('id,modifiedTime')}`;
    const res = await this.authed(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: payload,
    });
    if (!res.ok) throw new Error(`Não foi possível salvar library.json no Drive (HTTP ${res.status}): ${await safeText(res)}`);
    const data = await res.json();
    if (data.modifiedTime) this.modifiedTime = data.modifiedTime;
  }

  /** Rebaixa a versão remota após conflito (quando o usuário escolhe recarregar). */
  async reload(): Promise<Library> {
    const res = await this.authed(`${DRIVE_API}/${this.libraryFileId}?alt=media`);
    if (!res.ok) throw new Error(`Não foi possível recarregar a biblioteca (HTTP ${res.status}).`);
    const parsed = JSON.parse(await res.text());
    if (!isValidLibrary(parsed)) throw new Error('library.json no Drive não está no formato esperado.');
    const meta = await this.fetchMeta(this.libraryFileId);
    this.modifiedTime = meta.modifiedTime || '';
    this.loadedLibrary = normalizeLibrary(parsed);
    return this.loadedLibrary;
  }

  async uploadPdf(file: File): Promise<Attachment> {
    const mime = file.type || 'application/pdf';
    const name = file.name || 'anexo.pdf';
    const data =
      file.size <= SIMPLE_UPLOAD_LIMIT
        ? await this.uploadMultipart(name, mime, file, this.attachmentsFolderId)
        : await this.uploadResumable(name, mime, file, this.attachmentsFolderId);
    return {
      id: uid(),
      name,
      fileId: data.id,
      webViewLink: data.webViewLink || `https://drive.google.com/file/d/${data.id}/view`,
      size: typeof data.size === 'number' ? data.size : undefined,
      mimeType: mime,
    };
  }

  async deleteAttachment(attachment: Attachment, permanent: boolean): Promise<void> {
    if (!attachment.fileId) return;
    if (permanent) {
      const res = await this.authed(`${DRIVE_API}/${attachment.fileId}`, { method: 'DELETE' });
      if (!res.ok && res.status !== 404) {
        throw new Error(`O Drive não permitiu excluir "${attachment.name}" (HTTP ${res.status}).`);
      }
    } else {
      const res = await this.authed(`${DRIVE_API}/${attachment.fileId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trashed: true }),
      });
      if (!res.ok && res.status !== 404) {
        throw new Error(`O Drive não permitiu mover "${attachment.name}" para a lixeira (HTTP ${res.status}).`);
      }
    }
  }

  async getAttachmentBlob(attachment: Attachment): Promise<Blob> {
    if (!attachment.fileId) throw new Error('Anexo sem arquivo no Drive.');
    const res = await this.authed(`${DRIVE_API}/${attachment.fileId}?alt=media`);
    if (!res.ok) throw new Error(`Não foi possível baixar "${attachment.name}" do Drive (HTTP ${res.status}).`);
    return res.blob();
  }
}

async function safeText(res: Response): Promise<string> {
  try {
    const t = await res.text();
    if (!t) return '';
    try {
      const j = JSON.parse(t);
      return j?.error?.message || t.slice(0, 180);
    } catch {
      return t.slice(0, 180);
    }
  } catch {
    return '';
  }
}
