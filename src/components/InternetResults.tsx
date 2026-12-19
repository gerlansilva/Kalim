import { useEffect, useMemo, useRef, useState } from 'react';
import type { Item, Settings } from '../types';
import { itemFromSearchResult, searchWorks, type SearchResult } from '../lib/enrich';
import { internetTerm } from '../lib/discovery';
import { findDuplicate } from '../lib/importers';
import { compactAuthors, highlightSegments } from '../lib/onlineSearch';
import { extractDoisFromText, itemTypeLabel, normalizeDoi } from '../lib/util';
import { Icon } from './Icon';

const PAGE_SIZE = 20;

interface InternetResultsProps {
  query: string;
  settings: Settings;
  items: Item[];
  ready: boolean;
  busy: boolean;
  onAddSearchResult: (r: SearchResult) => Promise<void>;
  onAddDois: (input: string, opts?: { fetchPdf?: boolean }) => Promise<void>;
  onOpenItem: (item: Item) => void;
}

/**
 * Resultados da busca online exibidos dentro da Biblioteca, abaixo dos itens locais.
 * Substitui a antiga tela “Início”: a busca do topo pesquisa a biblioteca e a internet juntas.
 */
export function InternetResults({
  query,
  settings,
  items,
  ready,
  busy,
  onAddSearchResult,
  onAddDois,
  onOpenItem,
}: InternetResultsProps) {
  const raw = query.trim();
  const doi = useMemo(() => (raw ? extractDoisFromText(raw)[0] ?? '' : ''), [raw]);
  const term = useMemo(() => internetTerm(raw), [raw]);

  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [status, setStatus] = useState<'loading' | 'done' | 'error'>('loading');
  const [error, setError] = useState('');
  const [settledTerm, setSettledTerm] = useState('');
  const [adding, setAdding] = useState<string | null>(null);
  const [addingDoi, setAddingDoi] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const [added, setAdded] = useState<Set<string>>(() => new Set());
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState(false);
  const reqRef = useRef(0);
  const pageRef = useRef(1);
  const sentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (doi || term.length < 2) {
      reqRef.current++;
      setResults(null);
      setError('');
      setSettledTerm('');
      setStatus('loading');
      setHasMore(false);
      setLoadingMore(false);
      setMoreError(false);
      return;
    }
    const req = ++reqRef.current;
    pageRef.current = 1;
    setStatus('loading');
    setError('');
    setHasMore(false);
    setLoadingMore(false);
    setMoreError(false);
    const limit = PAGE_SIZE;
    const t = window.setTimeout(
      () => {
        searchWorks(term, { mailto: settings.mailto, refLimit: settings.refLimit }, limit)
          .then((found) => {
            if (req !== reqRef.current) return;
            setResults(found);
            setHasMore(found.length >= limit);
            setSettledTerm(term);
            setStatus('done');
          })
          .catch((e) => {
            if (req !== reqRef.current) return;
            setError(e instanceof Error ? e.message : 'Não foi possível pesquisar na internet.');
            setResults(null);
            setSettledTerm(term);
            setStatus('error');
          });
      },
      retryTick ? 0 : 600,
    );
    return () => window.clearTimeout(t);
  }, [term, doi, settings.mailto, settings.refLimit, retryTick]);

  const doiExisting = useMemo(
    () => (doi ? items.find((it) => normalizeDoi(it.doi) === normalizeDoi(doi)) ?? null : null),
    [items, doi],
  );

  if (!raw) return null;
  const shortTerm = !doi && term.length < 2;

  const fresh = settledTerm === term;
  const loading = !doi && !shortTerm && !fresh;
  const list = !doi && !shortTerm && fresh && status === 'done' ? results : null;

  const loadMoreRef = useRef<() => Promise<void>>(async () => {});

  /** A próxima página entra sozinha ao chegar perto do fim da lista. */
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !list || list.length === 0 || !hasMore || loadingMore || moreError) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadMoreRef.current();
      },
      { rootMargin: '300px 0px' },
    );
    io.observe(node);
    return () => io.disconnect();
  }, [list, hasMore, loadingMore, moreError]);

  async function addDoi() {
    if (!doi || addingDoi) return;
    setAddingDoi(true);
    try {
      await onAddDois(doi, { fetchPdf: true });
    } finally {
      setAddingDoi(false);
    }
  }

  function mergeResults(base: SearchResult[], next: SearchResult[]): SearchResult[] {
    const seen = new Set(base.map((r) => r.openAlexId || r.doi || r.title));
    const out = [...base];
    for (const r of next) {
      const k = r.openAlexId || r.doi || r.title;
      if (!seen.has(k)) {
        seen.add(k);
        out.push(r);
      }
    }
    return out;
  }

  async function loadMore() {
    if (loadingMore || !hasMore) return;
    const nextPage = pageRef.current + 1;
    const req = reqRef.current;
    setLoadingMore(true);
    setMoreError(false);
    try {
      const found = await searchWorks(
        term,
        { mailto: settings.mailto, refLimit: settings.refLimit },
        PAGE_SIZE,
        'articles',
        nextPage,
      );
      if (req !== reqRef.current) return;
      pageRef.current = nextPage;
      setResults((prev) => mergeResults(prev ?? [], found));
      setHasMore(found.length >= PAGE_SIZE);
    } catch {
      if (req !== reqRef.current) return;
      setMoreError(true);
    } finally {
      setLoadingMore(false);
    }
  }
  loadMoreRef.current = loadMore;

  async function addResult(r: SearchResult, key: string) {
    if (adding != null) return;
    setAdding(key);
    try {
      await onAddSearchResult(r);
      setAdded((prev) => new Set(prev).add(key));
    } finally {
      setAdding(null);
    }
  }

  return (
    <section className="lib-net" aria-label="Resultados na internet">
      {doi && (
        <div className="lib-net-doi">
          <span className="lib-net-doi-icon">
            <Icon name={doiExisting ? 'check' : 'file'} size={16} />
          </span>
          <div className="lib-net-doi-text">
            <b>{doiExisting ? 'Este artigo já está na sua biblioteca' : 'DOI detectado'}</b>
            <span>{doi}</span>
            {!doiExisting && <em>Os metadados e o PDF de acesso aberto são buscados automaticamente.</em>}
          </div>
          {doiExisting ? (
            <button type="button" className="btn sm" onClick={() => onOpenItem(doiExisting)}>Abrir na biblioteca</button>
          ) : (
            <button type="button" className="btn primary sm" onClick={() => void addDoi()} disabled={addingDoi || busy || !ready}>
              {addingDoi ? 'Adicionando…' : 'Adicionar à biblioteca'}
            </button>
          )}
        </div>
      )}

      {!doi && (
        <>
          <header className="lib-net-head">
            <h2>
              <Icon name="globe" size={15} /> Resultados online
              {list && <em>{list.length}{hasMore ? '+' : ''}</em>}
              {loading && <em>…</em>}
            </h2>
          </header>

          {shortTerm && (
            <div className="lib-net-state">
              <Icon name="search" size={16} />
              <span>Digite pelo menos 2 letras (título, autor ou tema) ou cole um DOI para buscar na internet.</span>
            </div>
          )}

          {loading && (
            <div className="lib-net-state" aria-live="polite">
              <span className="lib-net-spin" aria-hidden="true" />
              <span>Pesquisando na internet por “{term}”…</span>
            </div>
          )}

          {!shortTerm && !loading && status === 'error' && (
            <div className="lib-net-state error" role="alert">
              <Icon name="alert" size={16} />
              <span>Não foi possível pesquisar na internet. {error}</span>
              <button type="button" className="btn sm" onClick={() => setRetryTick((n) => n + 1)}>Tentar de novo</button>
            </div>
          )}

          {list && list.length === 0 && (
            <div className="lib-net-state">
              <Icon name="search" size={16} />
              <span>Nenhum artigo encontrado na internet para “{term}”. Tente termos mais curtos ou em inglês.</span>
            </div>
          )}

          {list && list.length > 0 && (
            <div className="lib-net-list">
              {list.map((r, i) => {
                const key = r.openAlexId || r.doi || `${r.title}|${i}`;
                const existing = findDuplicate(items, itemFromSearchResult(r));
                const isAdded = added.has(key);
                const busyAdd = adding === key;
                return (
                  <div className="lib-net-row" key={key + i}>
                    <div className="lib-net-main">
                      <div className="lib-net-title">
                        {highlightSegments(r.title || '(sem título)', term).map((seg, j) =>
                          seg.hit ? <mark key={j}>{seg.text}</mark> : <span key={j}>{seg.text}</span>,
                        )}
                      </div>
                      {r.authors.length > 0 && <div className="lib-net-authors">{compactAuthors(r.authors, 5)}</div>}
                      <div className="lib-net-meta">
                        {r.source && <span className="lib-net-source" title={r.source}>{r.source}</span>}
                        {r.year != null && <span>{r.year}</span>}
                        <span className="lib-net-type">{itemTypeLabel(r.itemType)}</span>
                        {r.isOa && <span className="lib-net-oa">Acesso aberto</span>}
                      </div>
                    </div>
                    {existing ? (
                      <button type="button" className="lib-net-btn added" onClick={() => onOpenItem(existing)} title="Abrir na biblioteca">
                        <Icon name="check" size={13} /> Na biblioteca
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="lib-net-btn"
                        onClick={() => void addResult(r, key)}
                        disabled={adding != null || isAdded || busy || !ready}
                        title={isAdded ? 'Adicionado à biblioteca' : 'Adicionar à biblioteca (baixa o PDF automaticamente)'}
                        aria-label={isAdded ? 'Adicionado' : `Adicionar ${r.title || 'resultado'}`}
                      >
                        {busyAdd ? <span className="meta-mini-spin" /> : isAdded ? <Icon name="check" size={15} /> : <Icon name="plus" size={15} />}
                      </button>
                    )}
                  </div>
                );
              })}
              <div className="lib-net-more" ref={sentinelRef} aria-live="polite">
                {loadingMore ? (
                  <span className="lib-net-more-loading">
                    <span className="lib-net-spin" aria-hidden="true" /> Carregando mais resultados…
                  </span>
                ) : moreError ? (
                  <button type="button" className="btn sm" onClick={() => { setMoreError(false); void loadMore(); }}>
                    Não foi possível carregar mais · Tentar de novo
                  </button>
                ) : hasMore ? null : (
                  <span>Fim dos resultados · OpenAlex · Crossref</span>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
