import { useEffect, useMemo, useRef, useState, type FormEvent, type RefObject } from 'react';
import type { Attachment, Item, Settings } from '../types';
import { itemFromSearchResult, searchWorks, type SearchResult } from '../lib/enrich';
import { findDuplicate } from '../lib/importers';
import { internetTerm, plainQueryText } from '../lib/discovery';
import { facetCounts, matchesQuery, type FacetKey } from '../lib/search';
import {
  extractDoisFromText,
  formatAuthorsShort,
  itemTypeLabel,
  normalizeDoi,
} from '../lib/util';
import { Icon } from './Icon';

type Scope = 'all' | 'library' | 'internet';

const SCOPES: Array<{ id: Scope; label: string; icon: 'sparkles' | 'book' | 'globe' }> = [
  { id: 'all', label: 'Tudo', icon: 'sparkles' },
  { id: 'library', label: 'Minha biblioteca', icon: 'book' },
  { id: 'internet', label: 'Internet', icon: 'globe' },
];

const QUICK_FACETS: Array<[FacetKey, string]> = [
  ['toRead', 'A ler'],
  ['reading', 'Lendo'],
  ['read', 'Lidos'],
  ['pdf', 'Com PDF'],
];

export interface HomeViewProps {
  items: Item[];
  settings: Settings;
  ready: boolean;
  busy: boolean;
  searchRef: RefObject<HTMLInputElement | null>;
  onAddSearchResult: (r: SearchResult) => Promise<void>;
  onAddDois: (input: string, opts?: { fetchPdf?: boolean }) => Promise<void>;
  onOpenAdd: (tab: 'doi' | 'title' | 'pdf' | 'import') => void;
  onOpenItem: (item: Item) => void;
  onOpenPdf: (item: Item, attachment: Attachment) => void;
  onGoLibrary: (query?: string, facet?: FacetKey) => void;
}

function foldText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function resultKey(r: SearchResult, i: number): string {
  return r.openAlexId || r.doi || `${r.title}|${i}`;
}

function pdfOf(item: Item): Attachment | undefined {
  return item.attachments.find((a) => a.fileId || a.repoPath);
}

function LibraryRow({
  item,
  onOpen,
  onOpenPdf,
}: {
  item: Item;
  onOpen: () => void;
  onOpenPdf?: () => void;
}) {
  const authors = formatAuthorsShort(item.authors, 3);
  return (
    <div className="home-item">
      <button type="button" className="home-item-open" onClick={onOpen} title="Abrir na biblioteca">
        <span className="home-item-title">{item.title || 'Sem título'}</span>
        <span className="home-item-meta">
          {authors && <span>{authors}</span>}
          {authors && (item.year != null || item.source) && <span className="dot">·</span>}
          {item.year != null && <span>{item.year}</span>}
          {item.year != null && item.source && <span className="dot">·</span>}
          {item.source && <span>{item.source}</span>}
        </span>
        <span className="home-item-tags">
          <span className="home-tag">{itemTypeLabel(item.itemType)}</span>
        </span>
      </button>
      {onOpenPdf && (
        <button type="button" className="home-open-pdf" onClick={onOpenPdf} title="Abrir o PDF">
          <Icon name="file" size={13} /> PDF
        </button>
      )}
    </div>
  );
}

export function HomeView({
  items,
  settings,
  ready,
  busy,
  searchRef,
  onAddSearchResult,
  onAddDois,
  onOpenAdd,
  onOpenItem,
  onOpenPdf,
  onGoLibrary,
}: HomeViewProps) {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<Scope>('all');
  const [netResults, setNetResults] = useState<SearchResult[] | null>(null);
  const [netStatus, setNetStatus] = useState<'loading' | 'done' | 'error'>('loading');
  const [netError, setNetError] = useState('');
  const [netSettledTerm, setNetSettledTerm] = useState('');
  const [tick, setTick] = useState(0);
  const [retryTick, setRetryTick] = useState(0);
  const [adding, setAdding] = useState<string | null>(null);
  const [addingDoi, setAddingDoi] = useState(false);
  const reqRef = useRef(0);
  const runNowRef = useRef(false);

  const raw = query.trim();
  const showNet = scope !== 'library';
  const doi = useMemo(() => (raw ? extractDoisFromText(raw)[0] ?? '' : ''), [raw]);
  const term = useMemo(() => internetTerm(raw), [raw]);

  /* Pesquisa na internet com debounce; Enter e cliques em sugestões disparam na hora. */
  useEffect(() => {
    if (!showNet || !raw || doi || term.length < 2) {
      reqRef.current++;
      setNetStatus('loading');
      setNetError('');
      setNetResults(null);
      setNetSettledTerm('');
      return;
    }
    const instant = runNowRef.current;
    runNowRef.current = false;
    const t = window.setTimeout(
      () => {
        const req = ++reqRef.current;
        setNetStatus('loading');
        setNetError('');
        searchWorks(term, { mailto: settings.mailto, refLimit: settings.refLimit }, 12)
          .then((found) => {
            if (req !== reqRef.current) return;
            setNetResults(found);
            setNetSettledTerm(term);
            setNetStatus('done');
          })
          .catch((e) => {
            if (req !== reqRef.current) return;
            setNetError(e instanceof Error ? e.message : 'Não foi possível pesquisar na internet.');
            setNetResults(null);
            setNetSettledTerm(term);
            setNetStatus('error');
          });
      },
      instant ? 0 : 650,
    );
    return () => window.clearTimeout(t);
  }, [raw, term, doi, showNet, settings.mailto, settings.refLimit, tick, retryTick]);

  const localResults = useMemo(() => {
    if (!raw) return [];
    const matched = items.filter((it) => matchesQuery(it, query));
    const q = foldText(plainQueryText(query));
    if (!q) return matched;
    const score = (it: Item): number => {
      const title = foldText(it.title || '');
      let s = 0;
      if (title === q) s += 10;
      else if (title.startsWith(q)) s += 6;
      else if (title.includes(q)) s += 4;
      const authors = foldText(it.authors.map((a) => a.name).join(' '));
      if (authors.includes(q)) s += 2;
      return s;
    };
    return matched
      .map((it, i) => ({ it, i, s: score(it) }))
      .sort((a, b) => b.s - a.s || a.i - b.i)
      .map((x) => x.it);
  }, [items, raw, query]);

  const doiExisting = useMemo(
    () => (doi ? items.find((it) => normalizeDoi(it.doi) === normalizeDoi(doi)) ?? null : null),
    [items, doi],
  );

  const netFresh = term.length >= 2 && netSettledTerm === term;
  const netLoading = showNet && !doi && term.length >= 2 && !netFresh;
  const netList = netFresh && netStatus === 'done' && netResults ? netResults : null;

  const counts = useMemo(() => facetCounts(items), [items]);

  const recent = useMemo(
    () =>
      [...items]
        .sort((a, b) => String(b.created || '').localeCompare(String(a.created || '')))
        .slice(0, 5),
    [items],
  );

  const topics = useMemo(() => {
    const map = new Map<string, { label: string; n: number }>();
    for (const it of items) {
      for (const rawTopic of [...(it.tags ?? []), ...(it.keywords ?? []), ...(it.keywordsPlus ?? [])]) {
        const label = String(rawTopic ?? '').trim();
        if (!label || label.toLowerCase() === 'importante') continue;
        const key = label.toLowerCase();
        const cur = map.get(key);
        if (cur) cur.n++;
        else map.set(key, { label, n: 1 });
      }
    }
    return Array.from(map.values())
      .sort((a, b) => b.n - a.n || a.label.localeCompare(b.label, 'pt-BR'))
      .slice(0, 6)
      .map((x) => x.label);
  }, [items]);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!raw) {
      searchRef.current?.focus();
      return;
    }
    if (showNet && !doi && term.length >= 2) {
      runNowRef.current = true;
      setTick((n) => n + 1);
    }
  }

  function clearQuery() {
    setQuery('');
    searchRef.current?.focus();
  }

  function pickTopic(label: string) {
    runNowRef.current = true;
    setScope('all');
    setQuery(label);
    searchRef.current?.focus();
  }

  function retryNet() {
    runNowRef.current = true;
    setRetryTick((n) => n + 1);
  }

  async function addResult(r: SearchResult, key: string) {
    if (adding != null) return;
    setAdding(key);
    try {
      await onAddSearchResult(r);
    } finally {
      setAdding(null);
    }
  }

  async function addDoi() {
    if (!doi || addingDoi) return;
    setAddingDoi(true);
    try {
      await onAddDois(doi, { fetchPdf: true });
    } finally {
      setAddingDoi(false);
    }
  }

  function renderInternetBody() {
    if (term.length < 2) {
      return (
        <div className="home-state">
          <Icon name="globe" size={22} />
          {raw ? (
            <p>Os filtros digitados valem só para a biblioteca. Inclua um título, autor ou tema para pesquisar na internet.</p>
          ) : (
            <p>Digite pelo menos 2 letras para pesquisar em bases científicas abertas.</p>
          )}
        </div>
      );
    }
    if (netFresh && netStatus === 'error') {
      return (
        <div className="home-state error" role="alert">
          <Icon name="alert" size={22} />
          <p><b>Não foi possível pesquisar na internet.</b></p>
          <p>{netError}</p>
          <button type="button" className="btn sm" onClick={retryNet}>Tentar de novo</button>
        </div>
      );
    }
    if (netList) {
      if (!netList.length) {
        return (
          <div className="home-state">
            <Icon name="search" size={22} />
            <p><b>Nenhum artigo encontrado na internet para “{term}”.</b></p>
            <p>Tente termos mais curtos ou em inglês, ou busque pelo título exato.</p>
          </div>
        );
      }
      return (
        <div className="home-net-list">
          {netList.map((r, i) => {
            const key = resultKey(r, i);
            const existing = findDuplicate(items, itemFromSearchResult(r));
            return (
              <div className="home-net-item" key={key}>
                <div className="home-net-main">
                  <div className="home-net-title">{r.title || '(sem título)'}</div>
                  <div className="home-net-meta">
                    {[
                      formatAuthorsShort(r.authors.map((name) => ({ name })), 3),
                      r.year != null ? String(r.year) : '',
                      r.source || '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                  <div className="home-net-badges">
                    <span className="home-tag">{itemTypeLabel(r.itemType)}</span>
                    {r.citedByCount != null && <span className="home-tag">{r.citedByCount} citações</span>}
                    {r.isOa && <span className="home-tag oa">Acesso aberto</span>}
                    {r.doi && <span className="home-tag doi" title={r.doi}>{r.doi}</span>}
                  </div>
                </div>
                <div className="home-net-actions">
                  {r.doi && (
                    <a
                      className="home-icon-link"
                      href={`https://doi.org/${r.doi}`}
                      target="_blank"
                      rel="noreferrer"
                      title="Abrir no navegador"
                      aria-label="Abrir no navegador"
                    >
                      <Icon name="external" size={14} />
                    </a>
                  )}
                  {existing ? (
                    <button
                      type="button"
                      className="home-added"
                      onClick={() => onOpenItem(existing)}
                      title="Abrir na biblioteca"
                    >
                      <Icon name="check" size={13} /> Na biblioteca
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn primary sm home-add-btn"
                      onClick={() => void addResult(r, key)}
                      disabled={adding != null || busy || !ready}
                    >
                      {adding === key ? 'Adicionando…' : (
                        <>
                          <Icon name="plus" size={13} /> Adicionar
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      );
    }
    return (
      <div className="home-state" aria-live="polite">
        <span className="home-spinner" aria-hidden="true" />
        <p><b>Pesquisando na internet…</b></p>
        <p>Consultando OpenAlex e Crossref por “{term}”.</p>
      </div>
    );
  }

  const showLocal = scope !== 'internet';
  const showNetSection = showNet && !doi;
  const split = showLocal && showNetSection;

  return (
    <div className="home-scroll">
      <section className="home-hero">
        <div className="home-hero-inner">
          <div className="home-kicker">
            <Icon name="sparkles" size={13} /> Pesquisa unificada
          </div>
          <h1>Sua biblioteca e a literatura científica, na mesma busca.</h1>
          <p>
            Digite um título, autor, tema ou DOI. Os artigos da sua biblioteca aparecem na hora e, em seguida,
            os trabalhos de bases científicas abertas para adicionar com um clique.
          </p>
          <form className="home-search" role="search" onSubmit={onSubmit}>
            <Icon name="search" size={20} />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Título, autor, tema ou DOI…"
              aria-label="Pesquisar na biblioteca e na internet"
              autoComplete="off"
              spellCheck={false}
            />
            {query && (
              <button type="button" className="home-search-clear" onClick={clearQuery} title="Limpar busca" aria-label="Limpar busca">
                <Icon name="x" size={14} />
              </button>
            )}
            <button type="submit" className="home-search-go">Pesquisar</button>
          </form>
          <div className="home-scope-row">
            <div className="home-scope" role="tablist" aria-label="Onde pesquisar">
              {SCOPES.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  role="tab"
                  aria-selected={scope === s.id}
                  onClick={() => setScope(s.id)}
                >
                  <Icon name={s.icon} size={14} /> {s.label}
                </button>
              ))}
            </div>
            <span className="home-scope-hint">
              {scope === 'internet' ? (
                <>Consulta bases abertas (OpenAlex e Crossref) e adiciona à biblioteca com um clique.</>
              ) : (
                <>Na biblioteca, refine com <code>autor:</code>, <code>ano:</code> ou <code>is:pdf</code>.</>
              )}
            </span>
          </div>
        </div>
      </section>

      <div className="home-body">
        {!raw ? (
          <div className="home-start">
            <section className="home-card home-recent" aria-label="Sua biblioteca">
              <header className="home-card-head">
                <h2>
                  <Icon name="book" size={16} /> Sua biblioteca <span className="home-count">{items.length}</span>
                </h2>
                <button type="button" className="home-link" onClick={() => onGoLibrary()}>
                  Ver biblioteca <Icon name="chevronRight" size={13} />
                </button>
              </header>
              {items.length === 0 ? (
                <div className="home-state">
                  <Icon name="book" size={22} />
                  <p><b>Sua biblioteca ainda está vazia.</b></p>
                  <p>Pesquise um tema acima ou adicione por DOI, PDF ou arquivo.</p>
                </div>
              ) : (
                <>
                  <div className="home-recent-list">
                    {recent.map((it) => {
                      const pdf = pdfOf(it);
                      return (
                        <LibraryRow
                          key={it.id}
                          item={it}
                          onOpen={() => onOpenItem(it)}
                          onOpenPdf={pdf ? () => onOpenPdf(it, pdf) : undefined}
                        />
                      );
                    })}
                  </div>
                  <div className="home-stats">
                    {QUICK_FACETS.map(([id, label]) => (
                      <button key={id} type="button" className="home-stat" onClick={() => onGoLibrary(undefined, id)}>
                        {label} <b>{counts[id]}</b>
                      </button>
                    ))}
                  </div>
                </>
              )}
              {topics.length > 0 && (
                <div className="home-topics">
                  <span>Explore por tema:</span>
                  {topics.map((t) => (
                    <button key={t} type="button" className="home-chip" onClick={() => pickTopic(t)}>
                      #{t}
                    </button>
                  ))}
                </div>
              )}
            </section>

            <aside className="home-card home-actions" aria-label="Outras formas de adicionar">
              <header className="home-card-head">
                <h2>
                  <Icon name="plus" size={16} /> Adicionar de outras formas
                </h2>
              </header>
              <div className="home-action-list">
                <button type="button" onClick={() => onOpenAdd('doi')} disabled={!ready || busy}>
                  <span className="home-action-icon"><Icon name="paste" size={16} /></span>
                  <span>
                    <b>Colar DOI, link ou BibTeX</b>
                    <em>Detecta automaticamente o que você colou</em>
                  </span>
                  <Icon name="chevronRight" size={14} />
                </button>
                <button type="button" onClick={() => onOpenAdd('pdf')} disabled={!ready || busy}>
                  <span className="home-action-icon"><Icon name="file" size={16} /></span>
                  <span>
                    <b>Enviar PDFs</b>
                    <em>Lê o DOI e completa os metadados</em>
                  </span>
                  <Icon name="chevronRight" size={14} />
                </button>
                <button type="button" onClick={() => onOpenAdd('import')} disabled={!ready || busy}>
                  <span className="home-action-icon"><Icon name="folder" size={16} /></span>
                  <span>
                    <b>Importar arquivo</b>
                    <em>BibTeX, RIS ou CSL JSON (Zotero, Mendeley)</em>
                  </span>
                  <Icon name="chevronRight" size={14} />
                </button>
              </div>
              <div className="home-tip">
                <Icon name="info" size={14} />
                <p>Dica: pressione <kbd>/</kbd> para focar a busca ou cole um DOI direto no campo acima.</p>
              </div>
            </aside>
          </div>
        ) : (
          <>
            {showNet && doi && (
              <div className="home-doi">
                <span className="home-doi-icon">
                  <Icon name={doiExisting ? 'check' : 'file'} size={18} />
                </span>
                <div className="home-doi-text">
                  <b>{doiExisting ? 'Este artigo já está na sua biblioteca' : 'DOI detectado'}</b>
                  <span>{doi}</span>
                  {!doiExisting && (
                    <em>Os metadados e o PDF de acesso aberto são buscados automaticamente.</em>
                  )}
                </div>
                {doiExisting ? (
                  <button type="button" className="btn sm" onClick={() => onOpenItem(doiExisting)}>
                    Abrir na biblioteca
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn primary sm"
                    onClick={() => void addDoi()}
                    disabled={addingDoi || busy || !ready}
                  >
                    {addingDoi ? 'Adicionando…' : 'Adicionar à biblioteca'}
                  </button>
                )}
              </div>
            )}

            <div className={'home-results' + (split ? ' is-split' : '')}>
              {showLocal && (
                <section className="home-section" aria-label="Resultados na sua biblioteca">
                  <header className="home-sec-head">
                    <h2>
                      <Icon name="book" size={15} /> Na sua biblioteca <em>{localResults.length}</em>
                    </h2>
                    {localResults.length > 0 && (
                      <button type="button" className="home-link" onClick={() => onGoLibrary(query)}>
                        Abrir na biblioteca <Icon name="chevronRight" size={13} />
                      </button>
                    )}
                  </header>
                  {localResults.length === 0 ? (
                    <div className="home-state">
                      <Icon name="book" size={22} />
                      <p><b>Nenhum artigo da sua biblioteca corresponde a “{raw}”.</b></p>
                      {showNetSection && <p>Veja os resultados da internet e adicione com um clique.</p>}
                    </div>
                  ) : (
                    <div className="home-list">
                      {localResults.slice(0, 8).map((it) => {
                        const pdf = pdfOf(it);
                        return (
                          <LibraryRow
                            key={it.id}
                            item={it}
                            onOpen={() => onOpenItem(it)}
                            onOpenPdf={pdf ? () => onOpenPdf(it, pdf) : undefined}
                          />
                        );
                      })}
                      {localResults.length > 8 && (
                        <button type="button" className="home-more" onClick={() => onGoLibrary(query)}>
                          Ver todos os {localResults.length} resultados na biblioteca
                        </button>
                      )}
                    </div>
                  )}
                </section>
              )}

              {showNetSection && (
                <section className="home-section" aria-label="Resultados na internet" aria-busy={netLoading}>
                  <header className="home-sec-head">
                    <h2>
                      <Icon name="globe" size={15} /> Na internet
                      {netList && <em>{netList.length}</em>}
                      {netLoading && <em>…</em>}
                    </h2>
                    {netList && netList.length > 0 && <span className="home-sec-note">OpenAlex · Crossref</span>}
                  </header>
                  {renderInternetBody()}
                </section>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
