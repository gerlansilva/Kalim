import { useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import type { Item, Settings } from '../types';
import { searchWorks, type SearchResult } from '../lib/enrich';
import { doisFromPmids } from '../lib/europepmc';
import { analyzePaste, extractDoiFromHtml, parseImportText } from '../lib/importers';
import { formatAuthorsShort, itemTypeLabel } from '../lib/util';
import { Icon } from './Icon';

type Tab = 'doi' | 'title' | 'pdf' | 'import';

interface AddModalProps {
  settings: Settings;
  mode: 'demo' | 'github' | 'drive';
  initialTab?: Tab;
  onClose: () => void;
  onAddDois: (input: string, opts?: { fetchPdf?: boolean }) => Promise<void>;
  onAddSearchResult: (r: SearchResult) => Promise<void>;
  onAddPdfs: (files: File[]) => Promise<void>;
  onImportItems: (items: Item[]) => Promise<void>;
  /** Fecha o modal de adição e abre o formulário de metadados em branco (estilo “Create new” do Paperpile). */
  onCreateManual: () => void;
}

export function AddModal({ settings, mode, initialTab = 'doi', onClose, onAddDois, onAddSearchResult, onAddPdfs, onImportItems, onCreateManual }: AddModalProps) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [doiText, setDoiText] = useState('');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [addingId, setAddingId] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [importPreview, setImportPreview] = useState<{ filename: string; items: Item[]; error: string } | null>(null);
  const [pasteError, setPasteError] = useState('');
  const [fetchOa, setFetchOa] = useState(true);
  const [pdfDoi, setPdfDoi] = useState('');
  const [pdfDoiError, setPdfDoiError] = useState('');
  const [readingClipboard, setReadingClipboard] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const pdfInput = useRef<HTMLInputElement>(null);
  const importInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const analysis = useMemo(() => analyzePaste(doiText), [doiText]);
  const pdfDoiAnalysis = useMemo(() => analyzePaste(pdfDoi), [pdfDoi]);
  const pdfDoiCount = pdfDoiAnalysis.kind === 'dois' ? pdfDoiAnalysis.dois.length : 0;

  const pastedBib = useMemo(() => {
    if (analysis.kind !== 'bibliography') return null;
    try {
      const items = parseImportText(analysis.filename, doiText);
      return { items, error: items.length ? '' : 'Nenhuma referência reconhecida no texto colado.' };
    } catch (e) {
      return { items: [] as Item[], error: e instanceof Error ? e.message : 'Falha ao interpretar o texto colado.' };
    }
  }, [analysis, doiText]);

  async function pasteFromClipboard() {
    setPasteError('');
    try {
      if (!navigator.clipboard?.readText) throw new Error('sem clipboard');
      setReadingClipboard(true);
      const text = await navigator.clipboard.readText();
      setReadingClipboard(false);
      if (!text.trim()) {
        setPasteError('A área de transferência está vazia.');
        return;
      }
      setDoiText(text);
    } catch {
      setReadingClipboard(false);
      setPasteError('O navegador não liberou a leitura da área de transferência. Use Ctrl/⌘+V no campo acima.');
    }
  }

  async function handlePasteAction() {
    if (submitting || analysis.kind === 'empty' || analysis.kind === 'unknown') return;
    setPasteError('');
    if (analysis.kind === 'bibliography') {
      if (!pastedBib || !pastedBib.items.length || pastedBib.error) {
        setPasteError(pastedBib?.error || 'Nenhuma referência reconhecida no texto colado.');
        return;
      }
      setSubmitting(true);
      await onImportItems(pastedBib.items);
      setSubmitting(false);
      onClose();
      return;
    }
    if (analysis.kind === 'pmids') {
      setSubmitting(true);
      const { dois, missing } = await doisFromPmids(analysis.pmids, settings.mailto);
      if (dois.length) {
        await onAddDois(dois.join('\n'), { fetchPdf: fetchOa });
        setSubmitting(false);
        onClose();
      } else {
        setSubmitting(false);
        setPasteError(`Não encontrei DOI no Europe PMC para ${missing.length} PMID(s).`);
      }
      return;
    }
    if (analysis.kind === 'url') {
      setSubmitting(true);
      try {
        await addFromUrl(analysis.url);
      } catch (e) {
        setPasteError(e instanceof Error ? e.message : 'Não foi possível ler o link.');
      } finally {
        setSubmitting(false);
      }
      return;
    }
    // DOIs e URLs doi.org
    setSubmitting(true);
    await onAddDois(analysis.dois.join('\n'), { fetchPdf: fetchOa });
    setSubmitting(false);
    onClose();
  }

  async function handlePdfByDoi() {
    if (submitting || !pdfDoiCount) return;
    setPdfDoiError('');
    setSubmitting(true);
    await onAddDois(pdfDoi, { fetchPdf: true });
    setSubmitting(false);
    onClose();
  }

  /** Link de artigo ou de PDF: tenta baixar o PDF, depois o DOI (arXiv e metatags da página). */
  async function addFromUrl(url: string) {
    const ax = url.match(/arxiv\.org\/(?:abs|pdf)\/([0-9]{4}\.[0-9]{4,5}|[a-z-]+\/[0-9]{7})(?:v\d+)?/i);
    if (ax) {
      await onAddDois(`10.48550/arXiv.${ax[1]}`, { fetchPdf: fetchOa });
      onClose();
      return;
    }
    const looksPdf = /\.pdf($|[?#])/i.test(url) || /\/pdf(\/|$)/i.test(url);
    const fallbackName = (url.split('/').pop() || 'artigo.pdf').split('?')[0].replace(/\.pdf$/i, '').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').trim().slice(0, 80) || 'artigo';
    if (looksPdf) {
      const { fetchPdfFile } = await import('../lib/findpdf');
      const file = await fetchPdfFile(url, fallbackName + '.pdf');
      if (!file) throw new Error('O link não devolveu um PDF acessível (pode exigir login ou bloquear o download). Baixe o arquivo e use a aba PDF.');
      await onAddPdfs([file]);
      onClose();
      return;
    }
    let res: Response;
    try {
      res = await fetch(url, { redirect: 'follow' });
    } catch {
      throw new Error('O site bloqueou a leitura direta da página. Baixe o PDF e use a aba PDF, ou cole o DOI.');
    }
    if (!res.ok) throw new Error(`A página respondeu ${res.status}. Verifique o link ou cole o DOI.`);
    const ct = res.headers.get('content-type') || '';
    if (/pdf/i.test(ct)) {
      const blob = await res.blob();
      await onAddPdfs([new File([blob], fallbackName + '.pdf', { type: 'application/pdf' })]);
      onClose();
      return;
    }
    const html = await res.text();
    const doi = extractDoiFromHtml(html);
    if (!doi) throw new Error('Abri a página, mas não encontrei um DOI. Cole o DOI, o BibTeX/RIS ou use a aba PDF.');
    await onAddDois(doi, { fetchPdf: fetchOa });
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
      if (!found.length) setSearchError('Nenhum resultado. Tente outro termo ou o DOI.');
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
    e.stopPropagation();
    setDragOver(false);
    void handlePdfs(e.dataTransfer.files);
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal modal-md" role="dialog" aria-modal="true" aria-label="Adicionar referências">
        <div className="modal-head">
          <div>
            <h2>Adicionar à biblioteca</h2>
            <p className="modal-sub">Envie PDFs, cole DOI/link/BibTeX, busque online ou preencha os metadados manualmente.</p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Fechar">
            <Icon name="x" />
          </button>
        </div>

        <div className="tabs add-tabs">
          {(
            [
              ['doi', 'Colar'],
              ['title', 'Buscar online'],
              ['pdf', 'Enviar PDFs'],
              ['import', 'Importar arquivo'],
            ] as Array<[Tab, string]>
          ).map(([id, label]) => (
            <button key={id} className={'tab' + (tab === id ? ' active' : '')} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
          <button type="button" className="tab tab-manual" onClick={onCreateManual} title="Criar referência em branco e preencher os metadados manualmente (N)">
            <Icon name="edit" size={12} /> Criar manualmente
          </button>
        </div>

        {tab === 'doi' && (
          <div className="modal-body">
            <div className="paste-head">
              <label className="field-label" htmlFor="doi-input">Colar DOI, link de artigo ou de PDF, PMID, BibTeX, RIS ou CSL JSON</label>
              <button
                type="button"
                className="btn sm"
                onClick={() => void pasteFromClipboard()}
                disabled={submitting || readingClipboard}
                title="Ler a área de transferência e detectar o tipo automaticamente"
              >
                <Icon name="paste" size={13} /> {readingClipboard ? 'Colando…' : 'Colar'}
              </button>
            </div>
            <textarea
              id="doi-input"
              className="input textarea mono"
              rows={6}
              autoFocus
              placeholder={'10.1177/1094428114562629\nhttps://doi.org/10.1016/j.jbusres.2021.04.070\nhttps://exemplo.org/artigo.pdf\nPMID: 28912345\n@article{chave, title={...}}\nTY  - JOUR …'}
              value={doiText}
              onChange={(e) => {
                setDoiText(e.target.value);
                setPasteError('');
              }}
            />
            {analysis.kind === 'dois' && (
              <div className="paste-detect">
                <Icon name="check" size={13} /> {analysis.dois.length} DOI(s) reconhecido(s) no texto colado.
              </div>
            )}
            {analysis.kind === 'pmids' && (
              <div className="paste-detect">
                <Icon name="check" size={13} /> {analysis.pmids.length} PMID(s) reconhecido(s) — o DOI é buscado no Europe PMC.
              </div>
            )}
            {analysis.kind === 'url' && (
              <div className="paste-detect">
                <Icon name="check" size={13} /> Link reconhecido — vou tentar baixar o PDF ou ler o DOI da página.
              </div>
            )}
            {analysis.kind === 'bibliography' && (
              <div className="paste-detect">
                <Icon name="check" size={13} />{' '}
                {analysis.format === 'bibtex' ? 'BibTeX' : analysis.format === 'ris' ? 'RIS' : 'CSL JSON'} reconhecido
                {pastedBib && pastedBib.items.length ? ` · ${pastedBib.items.length} referência(s)` : ''}.
              </div>
            )}
            {pastedBib && pastedBib.error && <div className="alert">{pastedBib.error}</div>}
            {pastedBib && pastedBib.items.length > 0 && (
              <ul className="mini-list">
                {pastedBib.items.slice(0, 5).map((it) => (
                  <li key={it.id}>
                    <span>{it.title || '(sem título)'}</span>
                    <em>{it.year || 's/ ano'}</em>
                  </li>
                ))}
              </ul>
            )}
            {(analysis.kind === 'dois' || analysis.kind === 'pmids' || analysis.kind === 'url') && (
              <label className="paste-opt">
                <input type="checkbox" checked={fetchOa} onChange={(e) => setFetchOa(e.target.checked)} />
                <span>Baixar PDF de acesso aberto quando disponível (Unpaywall/OpenAlex)</span>
              </label>
            )}
            {pasteError && <div className="alert">{pasteError}</div>}
            <div className="modal-actions">
              <button className="btn" onClick={onClose}>Cancelar</button>
              <button
                className="btn primary"
                onClick={() => void handlePasteAction()}
                disabled={
                  analysis.kind === 'empty' ||
                  analysis.kind === 'unknown' ||
                  submitting ||
                  (analysis.kind === 'bibliography' && (!pastedBib || !pastedBib.items.length || Boolean(pastedBib.error)))
                }
              >
                {submitting
                  ? 'Processando…'
                  : analysis.kind === 'bibliography'
                    ? `Importar ${pastedBib?.items.length ?? 0} referência(s)`
                    : analysis.kind === 'pmids'
                      ? `Adicionar ${analysis.pmids.length} PMID(s)`
                      : analysis.kind === 'dois' && analysis.dois.length > 1
                        ? `Adicionar ${analysis.dois.length} DOIs`
                        : analysis.kind === 'url'
                          ? 'Adicionar do link'
                          : 'Adicionar'}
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
              onDragEnter={(e) => e.stopPropagation()}
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={onDropPdf}
              onClick={() => pdfInput.current?.click()}
              role="button"
              tabIndex={0}
            >
              <Icon name="file" size={26} />
              <b>Arraste PDFs ou clique para escolher</b>
              <span>Um ou vários arquivos: o DOI e o título são lidos do PDF e os metadados são completados.</span>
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
            <div className="pdf-by-doi">
              <label className="field-label" htmlFor="pdf-doi-input">Ou baixe o PDF pelo DOI</label>
              <div className="search-row">
                <input
                  id="pdf-doi-input"
                  className="input"
                  placeholder="10.1177/1094428114562629"
                  value={pdfDoi}
                  onChange={(e) => {
                    setPdfDoi(e.target.value);
                    setPdfDoiError('');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && pdfDoiCount) void handlePdfByDoi();
                  }}
                />
                <button className="btn primary" onClick={() => void handlePdfByDoi()} disabled={!pdfDoiCount || submitting}>
                  {submitting ? 'Buscando…' : 'Baixar PDF'}
                </button>
              </div>
              {pdfDoi && !pdfDoiCount && (
                <div className="hint">Cole um DOI válido (ex.: 10.1177/1094428114562629) ou um link que contenha o DOI.</div>
              )}
              <div className="hint">
                Busca os metadados e tenta baixar o PDF de acesso aberto. Se o artigo não tiver cópia aberta, a referência é adicionada sem PDF.
              </div>
              {pdfDoiError && <div className="alert">{pdfDoiError}</div>}
            </div>
            <div className="modal-actions">
              <button className="btn" onClick={onClose}>Cancelar</button>
            </div>
          </div>
        )}

        {tab === 'import' && (
          <div className="modal-body">
            <div className="dropzone sm" onClick={() => importInput.current?.click()} role="button" tabIndex={0}>
              <Icon name="folder" size={22} />
              <b>Escolher arquivo .bib, .ris ou .json</b>
              <span>Bibliotecas do Zotero, Mendeley, EndNote ou Litmaps.</span>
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
                {submitting ? 'Importando…' : 'Importar'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
