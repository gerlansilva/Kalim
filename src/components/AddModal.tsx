import { useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import type { Item, Settings } from '../types';
import { fetchSearchAbstract, searchWorks, type SearchResult } from '../lib/enrich';
import { doisFromPmids } from '../lib/europepmc';
import { analyzePaste, extractDoiFromHtml, parseImportText } from '../lib/importers';
import { compactAuthors, highlightSegments, type SearchScope } from '../lib/onlineSearch';
import { itemTypeLabel } from '../lib/util';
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
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState(false);
  const searchPageRef = useRef(1);
  const searchTokRef = useRef(0);
  const searchQueryRef = useRef('');
  const searchScopeRef = useRef<SearchScope>('articles');
  const searchSentinelRef = useRef<HTMLDivElement>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [scope, setScope] = useState<SearchScope>('articles');
  const [addedKeys, setAddedKeys] = useState<Set<string>>(() => new Set());
  const [openAbstract, setOpenAbstract] = useState<string | null>(null);
  const [abstracts, setAbstracts] = useState<Record<string, string>>({});
  const [abstractBusy, setAbstractBusy] = useState<string | null>(null);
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
  const queryInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const analysis = useMemo(() => analyzePaste(doiText), [doiText]);
  const queryPaste = useMemo(() => analyzePaste(query), [query]);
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

  function resultKey(r: SearchResult) {
    return r.doi || r.openAlexId || r.title;
  }

  /** Como no Paperpile, o mesmo campo aceita título/autor/tema, DOI, URL ou PMID. */
  async function handleSearch() {
    const raw = query.trim();
    if (!raw || searching || submitting) return;
    const pasted = analyzePaste(raw);
    setSearchError('');
    setHasMore(false);
    setLoadingMore(false);
    setMoreError(false);
    if (pasted.kind === 'dois' && pasted.dois.length) {
      setSubmitting(true);
      await onAddDois(pasted.dois.join('\n'), { fetchPdf: fetchOa });
      setSubmitting(false);
      onClose();
      return;
    }
    if (pasted.kind === 'pmids' && pasted.pmids.length) {
      setSubmitting(true);
      const { dois, missing } = await doisFromPmids(pasted.pmids, settings.mailto);
      if (dois.length) {
        await onAddDois(dois.join('\n'), { fetchPdf: fetchOa });
        setSubmitting(false);
        onClose();
      } else {
        setSubmitting(false);
        setSearchError(`Não encontrei DOI no Europe PMC para ${missing.length} PMID(s).`);
      }
      return;
    }
    if (pasted.kind === 'url') {
      setSubmitting(true);
      try {
        await addFromUrl(pasted.url);
      } catch (e) {
        setSearchError(e instanceof Error ? e.message : 'Não foi possível ler o link.');
      } finally {
        setSubmitting(false);
      }
      return;
    }
    setSearching(true);
    setResults(null);
    setOpenAbstract(null);
    const tok = ++searchTokRef.current;
    searchPageRef.current = 1;
    searchQueryRef.current = raw;
    searchScopeRef.current = scope;
    setMoreError(false);
    const limit = 20;
    try {
      const found = await searchWorks(raw, { mailto: settings.mailto, refLimit: settings.refLimit }, limit, scope);
      if (tok !== searchTokRef.current) return;
      setResults(found);
      setHasMore(found.length >= limit);
      if (!found.length) setSearchError('Nenhum resultado. Tente outro termo, outro filtro ou o DOI.');
    } catch (e) {
      if (tok !== searchTokRef.current) return;
      setSearchError(e instanceof Error ? e.message : 'Falha na busca.');
    } finally {
      if (tok === searchTokRef.current) setSearching(false);
    }
  }

  async function loadMoreResults() {
    const raw = searchQueryRef.current;
    if (!raw || searching || loadingMore || !hasMore) return;
    const nextPage = searchPageRef.current + 1;
    const tok = searchTokRef.current;
    setLoadingMore(true);
    setMoreError(false);
    try {
      const found = await searchWorks(
        raw,
        { mailto: settings.mailto, refLimit: settings.refLimit },
        20,
        searchScopeRef.current,
        nextPage,
      );
      if (tok !== searchTokRef.current) return;
      searchPageRef.current = nextPage;
      setResults((prev) => {
        const base = prev ?? [];
        const seen = new Set(base.map((r) => resultKey(r)));
        const merged = [...base];
        for (const r of found) {
          const k = resultKey(r);
          if (!seen.has(k)) {
            seen.add(k);
            merged.push(r);
          }
        }
        return merged;
      });
      setHasMore(found.length >= 20);
    } catch {
      if (tok !== searchTokRef.current) return;
      setMoreError(true);
    } finally {
      setLoadingMore(false);
    }
  }

  /** Ao rolar a lista de resultados, a próxima página é buscada automaticamente. */
  useEffect(() => {
    const node = searchSentinelRef.current;
    if (tab !== 'title' || !node || !results || results.length === 0 || !hasMore || loadingMore || searching || moreError) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadMoreResults();
      },
      { root: node.closest('.pp-result-list'), rootMargin: '220px 0px' },
    );
    io.observe(node);
    return () => io.disconnect();
  }, [tab, results, hasMore, loadingMore, searching, moreError]);

  async function toggleAbstract(r: SearchResult) {
    const key = resultKey(r);
    if (openAbstract === key) {
      setOpenAbstract(null);
      return;
    }
    setOpenAbstract(key);
    if (!r.abstract && abstracts[key] == null) {
      setAbstractBusy(key);
      try {
        const text = await fetchSearchAbstract(r, settings.mailto);
        setAbstracts((prev) => ({ ...prev, [key]: text }));
      } catch {
        setAbstracts((prev) => ({ ...prev, [key]: '' }));
      } finally {
        setAbstractBusy(null);
      }
    }
  }

  async function handleAddResult(r: SearchResult, idx: number) {
    if (addingId != null) return;
    setAddingId(idx);
    await onAddSearchResult(r);
    setAddedKeys((prev) => new Set(prev).add(resultKey(r)));
    setAddingId(null);
  }

  function addFieldToken(token: string) {
    setQuery((q) => (q.trim() ? q.replace(/\s+$/, '') + ' ' : '') + token);
    queryInput.current?.focus();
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
              ['doi', 'Colar', 'paste'],
              ['title', 'Buscar online', 'search'],
              ['pdf', 'Enviar PDFs', 'upload'],
              ['import', 'Importar arquivo', 'doclist'],
            ] as Array<[Tab, string, 'paste' | 'search' | 'upload' | 'doclist']>
          ).map(([id, label, icon]) => (
            <button key={id} className={'tab' + (tab === id ? ' active' : '')} onClick={() => setTab(id)}>
              <Icon name={icon} size={13} /> {label}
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
            <div className="pp-search-row">
              <select
                className="pp-scope"
                aria-label="Tipo de busca"
                value={scope}
                onChange={(e) => {
                  setScope(e.target.value as SearchScope);
                  setResults(null);
                  setSearchError('');
                  setOpenAbstract(null);
                  setHasMore(false);
                }}
              >
                <option value="articles">Artigos</option>
                <option value="books">Livros</option>
              </select>
              <input
                ref={queryInput}
                id="title-input"
                className="input"
                autoFocus
                aria-label="Buscar online ou colar URL/DOI"
                placeholder="Buscar online ou colar URL/DOI"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setSearchError('');
                }}
                onKeyDown={(e) => e.key === 'Enter' && !searching && void handleSearch()}
              />
              <button className="btn primary" onClick={() => void handleSearch()} disabled={!query.trim() || searching || submitting}>
                {searching || submitting ? 'Buscando…' : 'Buscar'}
              </button>
            </div>
            <div className="pp-field-hints">
              <span>Filtrar por:</span>
              {(['title:', 'author:', 'year:'] as const).map((tok) => (
                <button key={tok} type="button" className="pp-chip" onClick={() => addFieldToken(tok)}>{tok}</button>
              ))}
              <span className="pp-field-note">ou cole DOI, URL, PMID, arXiv</span>
            </div>
            {queryPaste.kind === 'dois' && (
              <div className="paste-detect">
                <Icon name="check" size={13} /> {queryPaste.dois.length} DOI reconhecido — Enter adiciona direto e busca o PDF.
              </div>
            )}
            {queryPaste.kind === 'url' && (
              <div className="paste-detect">
                <Icon name="check" size={13} /> Link reconhecido — Enter tenta baixar o PDF ou ler o DOI da página.
              </div>
            )}
            {queryPaste.kind === 'pmids' && (
              <div className="paste-detect">
                <Icon name="check" size={13} /> {queryPaste.pmids.length} PMID(s) reconhecido(s) — o DOI é buscado no Europe PMC.
              </div>
            )}

            {searchError && <div className="alert">{searchError}</div>}
            {!searching && !searchError && !results && (
              <div className="pp-search-empty">
                <Icon name="search" size={22} />
                <b>Buscar {scope === 'books' ? 'livros' : 'artigos'}</b>
                <span>Título, autores, URL, DOI, PMID, arXiv ID…</span>
              </div>
            )}
            {searching && (
              <div className="pp-search-empty">
                <span className="meta-mini-spin" />
                <b>Buscando {scope === 'books' ? 'livros' : 'artigos'} online…</b>
              </div>
            )}
            {results && results.length > 0 && (
              <div className="pp-result-list">
                <div className="pp-result-count">
                  {results.length}{hasMore ? '+' : ''} resultado(s) · {scope === 'books' ? 'Livros' : 'Artigos'}
                </div>
                {results.map((r, i) => {
                  const key = resultKey(r);
                  const added = addedKeys.has(key);
                  const absOpen = openAbstract === key;
                  const absText = abstracts[key] ?? r.abstract ?? '';
                  return (
                    <div className={'pp-result' + (absOpen ? ' open' : '')} key={key + i}>
                      <div className="pp-result-main">
                        <div className="pp-result-title">
                          {highlightSegments(r.title, query).map((seg, j) =>
                            seg.hit ? <mark key={j}>{seg.text}</mark> : <span key={j}>{seg.text}</span>,
                          )}
                        </div>
                        {r.authors.length > 0 && <div className="pp-result-authors">{compactAuthors(r.authors)}</div>}
                        <div className="pp-result-meta">
                          {r.source && <span className="pp-source" title={r.source}>{r.source}</span>}
                          {r.year != null && <span>{r.year}</span>}
                          <span className="pp-type">{itemTypeLabel(r.itemType)}</span>
                        </div>
                        <div className="pp-result-tools">
                          <button
                            type="button"
                            className={'item-tool' + (absOpen ? ' on' : '')}
                            title={absOpen ? 'Recolher resumo' : 'Ver resumo'}
                            onClick={() => void toggleAbstract(r)}
                          >
                            <Icon name="book" size={13} /> Resumo
                          </button>
                          {r.isOa && (
                            <span className="item-tool on" title="PDF de acesso aberto disponível">
                              <Icon name="paperclip" size={13} /> PDF OA
                            </span>
                          )}
                          {r.citedByCount != null && (
                            <span className="item-tool on" title="Citações no OpenAlex/Crossref">
                              <Icon name="quote" size={13} /> {r.citedByCount} citações
                            </span>
                          )}
                        </div>
                        {absOpen && (
                          <div className="pp-abstract">
                            {abstractBusy === key
                              ? 'Carregando resumo…'
                              : absText || 'Resumo não disponível para este resultado.'}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        className={'pp-add-btn' + (added ? ' added' : '')}
                        onClick={() => void handleAddResult(r, i)}
                        disabled={addingId != null || added}
                        title={added ? 'Já adicionado à biblioteca' : 'Adicionar à biblioteca (busca o PDF automaticamente)'}
                        aria-label={added ? 'Já adicionado' : `Adicionar ${r.title || 'resultado'}`}
                      >
                        {addingId === i ? <span className="meta-mini-spin" /> : added ? <Icon name="check" size={16} /> : <Icon name="plus" size={16} />}
                      </button>
                    </div>
                  );
                })}
                <div className="pp-result-more" ref={searchSentinelRef} aria-live="polite">
                  {loadingMore ? (
                    <span className="pp-more-loading">
                      <span className="meta-mini-spin" /> Carregando mais resultados…
                    </span>
                  ) : moreError ? (
                    <button type="button" className="btn sm" onClick={() => { setMoreError(false); void loadMoreResults(); }}>
                      Não foi possível carregar mais · Tentar de novo
                    </button>
                  ) : hasMore ? null : (
                    <span>Fim dos resultados</span>
                  )}
                </div>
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
              <b>Escolher arquivo .ris, .bib ou .json</b>
              <span>Scopus, OpenAlex, Web of Science, Zotero, Mendeley, EndNote ou Litmaps.</span>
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
