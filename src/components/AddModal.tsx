import { useRef, useState } from 'react';
import type { DragEvent } from 'react';
import type { Item, Settings } from '../types';
import { searchWorks, type SearchResult } from '../lib/enrich';
import { parseImportText } from '../lib/importers';
import { formatAuthorsShort, itemTypeLabel } from '../lib/util';
import { Icon } from './Icon';

type Tab = 'doi' | 'title' | 'pdf' | 'import';

interface AddModalProps {
  settings: Settings;
  mode: 'demo' | 'drive';
  onClose: () => void;
  onAddDois: (input: string) => Promise<void>;
  onAddSearchResult: (r: SearchResult) => Promise<void>;
  onAddPdfs: (files: File[]) => Promise<void>;
  onImportItems: (items: Item[]) => Promise<void>;
}

export function AddModal({ settings, mode, onClose, onAddDois, onAddSearchResult, onAddPdfs, onImportItems }: AddModalProps) {
  const [tab, setTab] = useState<Tab>('doi');
  const [doiText, setDoiText] = useState('');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [addingId, setAddingId] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [importPreview, setImportPreview] = useState<{ filename: string; items: Item[]; error: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const pdfInput = useRef<HTMLInputElement>(null);
  const importInput = useRef<HTMLInputElement>(null);

  async function handleDoi() {
    if (!doiText.trim() || submitting) return;
    setSubmitting(true);
    await onAddDois(doiText);
    setSubmitting(false);
    onClose();
  }

  async function handleSearch() {
    if (!query.trim() || searching) return;
    setSearching(true);
    setSearchError('');
    setResults(null);
    try {
      const found = await searchWorks(query, { mailto: settings.mailto, refLimit: settings.refLimit }, 7);
      setResults(found);
      if (!found.length) setSearchError('Nenhum resultado encontrado. Tente outro título ou use o DOI.');
    } catch (e) {
      setSearchError(e instanceof Error ? e.message : 'Falha na busca.');
    } finally {
      setSearching(false);
    }
  }

  async function handleAddResult(r: SearchResult, idx: number) {
    if (addingId != null) return;
    setAddingId(idx);
    await onAddSearchResult(r);
    setAddingId(null);
    onClose();
  }

  async function handlePdfs(files: FileList | File[] | null) {
    if (!files) return;
    const arr = Array.from(files).filter((f) => f.size >= 0);
    if (!arr.length || submitting) return;
    setSubmitting(true);
    await onAddPdfs(arr);
    setSubmitting(false);
    onClose();
  }

  async function handleImportFile(file: File | undefined) {
    if (!file) return;
    try {
      const text = await file.text();
      const items = parseImportText(file.name, text);
      if (!items.length) {
        setImportPreview({ filename: file.name, items: [], error: 'Nenhuma referência reconhecida no arquivo.' });
        return;
      }
      setImportPreview({ filename: file.name, items, error: '' });
    } catch (e) {
      setImportPreview({ filename: file.name, items: [], error: e instanceof Error ? e.message : 'Falha ao ler o arquivo.' });
    }
  }

  async function confirmImport() {
    if (!importPreview || !importPreview.items.length || submitting) return;
    setSubmitting(true);
    await onImportItems(importPreview.items);
    setSubmitting(false);
    onClose();
  }

  function onDropPdf(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(false);
    void handlePdfs(e.dataTransfer.files);
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal modal-md" role="dialog" aria-modal="true" aria-label="Adicionar referências">
        <div className="modal-head">
          <div>
            <h2>Adicionar à biblioteca</h2>
            <p className="modal-sub">Tudo é salvo em <code>library.json</code> no Drive; PDFs vão para <code>attachments/</code>.</p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Fechar">
            <Icon name="x" />
          </button>
        </div>

        <div className="tabs">
          {(
            [
              ['doi', 'DOI'],
              ['title', 'Título'],
              ['pdf', 'PDF'],
              ['import', 'Importar Zotero'],
            ] as Array<[Tab, string]>
          ).map(([id, label]) => (
            <button key={id} className={'tab' + (tab === id ? ' active' : '')} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>

        {tab === 'doi' && (
          <div className="modal-body">
            <label className="field-label" htmlFor="doi-input">DOI(s)</label>
            <textarea
              id="doi-input"
              className="input textarea"
              rows={5}
              autoFocus
              placeholder={'10.1177/1094428114562629\n10.1016/j.jbusres.2021.04.070\nhttps://doi.org/10.1002/asi.20317'}
              value={doiText}
              onChange={(e) => setDoiText(e.target.value)}
            />
            <p className="hint">
              Um por linha (aceita URL do doi.org). O app busca os metadados no <b>Crossref</b> e no <b>OpenAlex</b>:
              resumo, palavras-chave indexadas, áreas, vínculos, acesso aberto, citações e as referências citadas que o Zotero não exporta.
            </p>
            <div className="modal-actions">
              <button className="btn" onClick={onClose}>Cancelar</button>
              <button className="btn primary" onClick={handleDoi} disabled={!doiText.trim() || submitting}>
                {submitting ? 'Adicionando…' : 'Adicionar e enriquecer'}
              </button>
            </div>
          </div>
        )}

        {tab === 'title' && (
          <div className="modal-body">
            <label className="field-label" htmlFor="title-input">Título, autor ou tema</label>
            <div className="search-row">
              <input
                id="title-input"
                className="input"
                autoFocus
                placeholder="Ex.: bibliometric methods in management and organization"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
              />
              <button className="btn primary" onClick={handleSearch} disabled={!query.trim() || searching}>
                {searching ? 'Buscando…' : 'Buscar'}
              </button>
            </div>
            <p className="hint">Busca no OpenAlex (com fallback no Crossref). Ao adicionar, o item já entra enriquecido.</p>
            {searchError && <div className="alert">{searchError}</div>}
            {results && results.length > 0 && (
              <div className="result-list">
                {results.map((r, i) => (
                  <div className="result-row" key={(r.openAlexId || r.doi || '') + i}>
                    <div className="result-main">
                      <div className="result-title">{r.title}</div>
                      <div className="result-meta">
                        {formatAuthorsShort(r.authors.map((name) => ({ name })), 3)}
                        {r.year ? ` · ${r.year}` : ''}
                        {r.source ? ` · ${r.source}` : ''}
                      </div>
                      <div className="result-badges">
                        <span className="badge">{itemTypeLabel(r.itemType)}</span>
                        {r.doi && <span className="badge mono">{r.doi}</span>}
                        {r.citedByCount != null && <span className="badge">{r.citedByCount} citações</span>}
                        {r.isOa && <span className="badge green">Acesso aberto</span>}
                      </div>
                    </div>
                    <button className="btn primary sm" onClick={() => handleAddResult(r, i)} disabled={addingId != null}>
                      {addingId === i ? 'Adicionando…' : 'Adicionar'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'pdf' && (
          <div className="modal-body">
            <div
              className={'dropzone' + (dragOver ? ' over' : '')}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={onDropPdf}
              onClick={() => pdfInput.current?.click()}
              role="button"
              tabIndex={0}
            >
              <Icon name="file" size={26} />
              <b>Arraste PDFs aqui ou clique para escolher</b>
              <span>O arquivo é enviado para a pasta <code>attachments/</code> no Drive. O app tenta extrair o DOI das duas primeiras páginas e enriquecer o item automaticamente.</span>
            </div>
            <input
              ref={pdfInput}
              type="file"
              accept="application/pdf,.pdf"
              multiple
              hidden
              onChange={(e) => {
                void handlePdfs(e.target.files);
                e.target.value = '';
              }}
            />
            {mode === 'demo' && (
              <p className="hint">
                <b>Modo local:</b> o PDF não sai do seu computador; só o nome do arquivo fica registrado como anexo. Conecte o Google Drive para enviar os arquivos.
              </p>
            )}
            <div className="modal-actions">
              <button className="btn" onClick={onClose}>Cancelar</button>
            </div>
          </div>
        )}

        {tab === 'import' && (
          <div className="modal-body">
            <p className="hint">
              Exporte do Zotero em <b>Arquivo → Exportar biblioteca</b> escolhendo <b>BibTeX</b>, <b>RIS</b> ou <b>CSL JSON</b> e
              importe aqui. Itens duplicados (mesmo DOI ou título/ano) são ignorados. Depois use “Enriquecer pendentes” para preencher o que falta.
            </p>
            <div className="dropzone sm" onClick={() => importInput.current?.click()} role="button" tabIndex={0}>
              <Icon name="folder" size={22} />
              <b>Escolher arquivo .bib, .ris ou .json</b>
              <span>Exportações do Zotero, Mendeley, Litmaps e similares.</span>
            </div>
            <input
              ref={importInput}
              type="file"
              accept=".bib,.bibtex,.ris,.json,application/json"
              hidden
              onChange={(e) => {
                void handleImportFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            {importPreview && (
              <div className="import-preview">
                <div className="import-file">
                  <Icon name="file" size={14} /> {importPreview.filename}
                </div>
                {importPreview.error ? (
                  <div className="alert">{importPreview.error}</div>
                ) : (
                  <>
                    <div className="import-count">
                      <b>{importPreview.items.length}</b> referência(s) reconhecida(s)
                    </div>
                    <ul className="mini-list">
                      {importPreview.items.slice(0, 5).map((it) => (
                        <li key={it.id}>
                          <span>{it.title || '(sem título)'}</span>
                          <em>{it.year || 's/ ano'}</em>
                        </li>
                      ))}
                    </ul>
                    {importPreview.items.length > 5 && <div className="hint">… e mais {importPreview.items.length - 5}.</div>}
                  </>
                )}
              </div>
            )}
            <div className="modal-actions">
              <button className="btn" onClick={onClose}>Cancelar</button>
              <button className="btn primary" onClick={confirmImport} disabled={!importPreview || !importPreview.items.length || !!importPreview.error || submitting}>
                {submitting ? 'Importando…' : 'Importar para a biblioteca'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
