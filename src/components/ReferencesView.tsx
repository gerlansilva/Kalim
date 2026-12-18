import { useEffect, useMemo, useRef, useState } from 'react';
import type { Item } from '../types';
import { abntCitation, copyText } from '../lib/citations';
import { foldForSearch } from '../lib/pdfnav';
import { itemTypeLabel } from '../lib/util';
import {
  referenceCardAuthors,
  referenceCardFields,
  referenceCardSearchText,
  referenceCardText,
} from '../lib/refcard';
import { Icon } from './Icon';

interface ReferencesViewProps {
  items: Item[];
  /** Mensagem da operação em andamento na biblioteca (ou null). */
  busyLabel?: string | null;
  onOpenItem: (itemId: string) => void;
  /** Extrai/atualiza as referências do PDF de um artigo. */
  onExtractItem?: (itemId: string) => void;
  /** Extrai as referências de todos os PDFs ainda não processados. */
  onExtract: () => void;
  onBack: () => void;
}

interface RefGroup {
  item: Item;
  /** Referências exibidas (todas ou filtradas pela busca). */
  refs: string[];
  /** Todas as referências extraídas do PDF do artigo. */
  allRefs: string[];
  /** A busca casou com os dados da ficha do artigo (mostra todas as referências). */
  cardMatched: boolean;
}

function formatAllReferences(groups: RefGroup[]): string {
  return groups
    .filter((g) => g.refs.length > 0)
    .map(({ item, refs }) => {
      const head = `${item.title || 'Sem título'}${item.year ? ` (${item.year})` : ''}`;
      return head + '\n' + refs.map((r, i) => `${i + 1}. ${r}`).join('\n');
    })
    .join('\n\n');
}

export function ReferencesView({ items, busyLabel, onOpenItem, onExtractItem, onExtract, onBack }: ReferencesViewProps) {
  const [query, setQuery] = useState('');
  const [copied, setCopied] = useState<string | null>(null);
  const copyTimer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
    };
  }, []);

  const itemsWithPdf = useMemo(() => items.filter((it) => it.attachments.length > 0).length, [items]);
  const pendingCount = useMemo(
    () => items.filter((it) => it.attachments.length > 0 && !it.pdfRefsExtractedAt).length,
    [items],
  );

  const cards = useMemo(
    () =>
      items.map((item) => ({
        item,
        allRefs: (item.pdfReferences ?? []).map((r) => String(r ?? '').trim()).filter(Boolean),
      })),
    [items],
  );
  const total = useMemo(() => cards.reduce((n, c) => n + c.allRefs.length, 0), [cards]);

  const qFold = foldForSearch(query.trim());
  const groups = useMemo<RefGroup[]>(() => {
    if (!qFold) return cards.map((c) => ({ ...c, refs: c.allRefs, cardMatched: false }));
    const out: RefGroup[] = [];
    for (const c of cards) {
      if (foldForSearch(referenceCardSearchText(c.item)).includes(qFold)) {
        out.push({ ...c, refs: c.allRefs, cardMatched: true });
        continue;
      }
      const refs = c.allRefs.filter((r) => foldForSearch(r).includes(qFold));
      if (refs.length) out.push({ ...c, refs, cardMatched: false });
    }
    return out;
  }, [cards, qFold]);
  const matchedRefs = useMemo(() => groups.reduce((n, g) => n + g.refs.length, 0), [groups]);

  const extractingThis = Boolean(busyLabel && /Extraindo referências/i.test(busyLabel));

  async function copyWith(key: string, text: string) {
    if (!text) return;
    const ok = await copyText(text);
    if (!ok) return;
    setCopied(key);
    if (copyTimer.current) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopied(null), 2200);
  }

  return (
    <div className="matrix-embed refs-view">
      <div className="matrix-head matrix-head-inline">
        <div>
          <h2>Fichas de referência</h2>
          <p className="modal-sub">
            Uma ficha bibliográfica para cada artigo da biblioteca, com as referências extraídas da seção
            “Referências”/“References” do texto dos PDFs anexados.
          </p>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="modal-body">
          <div className="matrix-empty refs-empty">
            <div className="matrix-empty-icon">
              <Icon name="quote" size={22} />
            </div>
            <h3>Biblioteca vazia</h3>
            <p>Adicione artigos e PDFs à biblioteca para gerar as fichas de referência e extrair as referências dos PDFs.</p>
            <button type="button" className="btn primary" onClick={onBack}>
              Ir para a biblioteca
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="matrix-bar refs-bar">
            <div className="matrix-stats">
              <span className="count-pill">
                {qFold ? `${groups.length} de ${cards.length} ficha(s)` : `${cards.length} ficha(s)`}
              </span>
              <span className="count-pill">{total.toLocaleString('pt-BR')} referência(s)</span>
              {qFold && <span className="count-pill">{matchedRefs.toLocaleString('pt-BR')} encontrada(s)</span>}
            </div>
            <div className="matrix-actions refs-actions">
              <label className="refs-search">
                <Icon name="search" size={13} />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filtrar por artigo ou referência…"
                  aria-label="Filtrar fichas e referências extraídas"
                />
                {query && (
                  <button type="button" className="search-clear" onClick={() => setQuery('')} aria-label="Limpar filtro">
                    <Icon name="x" size={12} />
                  </button>
                )}
              </label>
              <button
                type="button"
                className="btn sm"
                onClick={onExtract}
                disabled={!!busyLabel || itemsWithPdf === 0}
                title={
                  itemsWithPdf === 0
                    ? 'Nenhum PDF anexado na biblioteca'
                    : pendingCount > 0
                      ? 'Ler as referências dos PDFs que ainda não foram processados'
                      : 'Ler novamente todos os PDFs'
                }
              >
                <Icon name={extractingThis ? 'refresh' : pendingCount > 0 ? 'sparkles' : 'refresh'} size={13} />{' '}
                {extractingThis ? 'Extraindo…' : pendingCount > 0 ? `Extrair dos PDFs (${pendingCount})` : 'Reextrair'}
              </button>
              <button
                type="button"
                className="btn sm"
                onClick={() => void copyWith('all', formatAllReferences(groups))}
                disabled={matchedRefs === 0}
                title="Copiar as referências extraídas exibidas"
              >
                <Icon name={copied === 'all' ? 'check' : 'copy'} size={13} />{' '}
                {copied === 'all' ? 'Copiado' : 'Copiar referências'}
              </button>
            </div>
          </div>

          <div className="matrix-body refs-body">
            <div className="matrix-scroll refs-scroll">
              {groups.length === 0 ? (
                <p className="hint refs-no-match">Nenhuma ficha ou referência corresponde a “{query.trim()}”.</p>
              ) : (
                <>
                  {itemsWithPdf === 0 && (
                    <div className="refs-banner">
                      <span>
                        <b>Nenhum PDF anexado ainda.</b> As fichas abaixo continuam disponíveis; anexe um PDF a um artigo para
                        extrair as referências bibliográficas de dentro dele.
                      </span>
                      <button type="button" className="btn sm" onClick={onBack}>
                        Ir para a biblioteca
                      </button>
                    </div>
                  )}
                  {itemsWithPdf > 0 && total === 0 && (
                    <div className="refs-banner">
                      <span>
                        <b>Nenhuma referência extraída ainda.</b> Há {itemsWithPdf} PDF(s) na biblioteca. A extração procura a
                        seção “Referências”/“References” no texto do PDF; PDFs escaneados sem texto pesquisável ou sem essa
                        seção não geram entradas.
                      </span>
                      <button type="button" className="btn sm primary" onClick={onExtract} disabled={!!busyLabel}>
                        <Icon name={extractingThis ? 'refresh' : 'sparkles'} size={13} />{' '}
                        {extractingThis ? 'Extraindo…' : `Extrair dos PDFs (${pendingCount || itemsWithPdf})`}
                      </button>
                    </div>
                  )}

                  {groups.map(({ item, refs, allRefs, cardMatched }) => {
                    const hasPdf = item.attachments.length > 0;
                    const title = String(item.title ?? '').trim() || 'Sem título';
                    const authors = referenceCardAuthors(item);
                    const fields = referenceCardFields(item);
                    const cite = abntCitation(item).trim();
                    const extractedAt = item.pdfRefsExtractedAt
                      ? new Date(item.pdfRefsExtractedAt).toLocaleDateString('pt-BR')
                      : '';
                    const pdfName = item.attachments[0]?.name || 'PDF';
                    const pending = hasPdf && !item.pdfRefsExtractedAt;
                    const canExtractThis = hasPdf && Boolean(onExtractItem);
                    const cardKey = `card:${item.id}`;
                    const citeKey = `cite:${item.id}`;
                    const titleId = `ref-title-${item.id}`;
                    return (
                      <article className="ref-card" key={item.id} aria-labelledby={titleId}>
                        <header className="ref-card-head">
                          <div className="ref-card-kicker">
                            <span className="ref-card-label">Ficha de referência</span>
                            <span className="badge subtle">{itemTypeLabel(item.itemType)}</span>
                            {item.year != null && <span className="badge mono">{item.year}</span>}
                            <span className={'badge ' + (allRefs.length ? 'green' : 'subtle')}>
                              {allRefs.length
                                ? `${allRefs.length.toLocaleString('pt-BR')} referência(s) do PDF`
                                : hasPdf
                                  ? 'sem referências extraídas'
                                  : 'sem PDF'}
                            </span>
                          </div>
                          <div className="ref-card-actions">
                            <button
                              type="button"
                              className="btn sm"
                              onClick={() => void copyWith(cardKey, referenceCardText(item))}
                              title="Copiar a ficha completa (dados bibliográficos, citação ABNT e referências do PDF)"
                            >
                              <Icon name={copied === cardKey ? 'check' : 'copy'} size={13} />{' '}
                              {copied === cardKey ? 'Ficha copiada' : 'Copiar ficha'}
                            </button>
                            <button type="button" className="btn sm" onClick={() => onOpenItem(item.id)}>
                              Abrir artigo
                            </button>
                          </div>
                        </header>

                        <h3 className="ref-card-title" id={titleId}>
                          {title}
                        </h3>
                        <p className="ref-card-authors">{authors || 'Autores não informados'}</p>

                        {cite && (
                          <div className="ref-card-cite">
                            <div className="ref-card-cite-top">
                              <span className="ref-card-cite-label">Citação ABNT</span>
                              <button
                                type="button"
                                className="link-btn"
                                onClick={() => void copyWith(citeKey, cite)}
                                title="Copiar a citação ABNT deste artigo"
                              >
                                <Icon name={copied === citeKey ? 'check' : 'copy'} size={12} />{' '}
                                {copied === citeKey ? 'Copiada' : 'Copiar citação'}
                              </button>
                            </div>
                            <p>{cite}</p>
                          </div>
                        )}

                        {fields.length > 0 && (
                          <dl className="ref-card-fields">
                            {fields.map((f) => (
                              <div className="ref-field" key={`${f.label}:${f.value}`}>
                                <dt>{f.label}</dt>
                                <dd>
                                  {f.href ? (
                                    <a href={f.href} target="_blank" rel="noreferrer">
                                      {f.value}
                                    </a>
                                  ) : (
                                    f.value
                                  )}
                                </dd>
                              </div>
                            ))}
                          </dl>
                        )}

                        <section className="ref-card-refs">
                          <header className="ref-card-refs-head">
                            <h4>
                              Referências extraídas do PDF{' '}
                              <em>
                                {allRefs.length === 0 || refs.length === allRefs.length
                                  ? allRefs.length.toLocaleString('pt-BR')
                                  : `${refs.length.toLocaleString('pt-BR')} de ${allRefs.length.toLocaleString('pt-BR')}`}
                              </em>
                            </h4>
                            <div className="ref-card-refs-meta">
                              {qFold && cardMatched && allRefs.length > 0 && (
                                <span className="ref-card-note">busca na ficha: todas as referências do artigo</span>
                              )}
                              {hasPdf && (
                                <span>
                                  {pdfName}
                                  {item.attachments.length > 1 ? ` +${item.attachments.length - 1}` : ''}
                                  {extractedAt ? ` · extraída(s) em ${extractedAt}` : ''}
                                </span>
                              )}
                              {canExtractThis && (
                                <button
                                  type="button"
                                  className="link-btn"
                                  onClick={() => onExtractItem?.(item.id)}
                                  disabled={!!busyLabel}
                                  title={
                                    allRefs.length
                                      ? 'Ler novamente a seção de referências do PDF'
                                      : 'Ler a seção de referências do PDF'
                                  }
                                >
                                  <Icon name={extractingThis ? 'refresh' : allRefs.length ? 'refresh' : 'sparkles'} size={12} />{' '}
                                  {extractingThis ? 'Extraindo…' : allRefs.length ? 'Reextrair' : 'Extrair referências'}
                                </button>
                              )}
                            </div>
                          </header>

                          {refs.length > 0 ? (
                            <>
                              <ol className="refs-list">
                                {refs.map((ref, i) => (
                                  <li key={i}>
                                    <span className="refs-num">{i + 1}</span>
                                    <span className="refs-text">{ref}</span>
                                  </li>
                                ))}
                              </ol>
                              {qFold && refs.length < allRefs.length && (
                                <p className="hint refs-filter-note">
                                  {refs.length.toLocaleString('pt-BR')} de {allRefs.length.toLocaleString('pt-BR')}{' '}
                                  referência(s) deste artigo correspondem à busca.
                                </p>
                              )}
                            </>
                          ) : pending ? (
                            <p className="hint">Referências ainda não extraídas deste PDF. Clique em “Extrair referências”.</p>
                          ) : hasPdf ? (
                            <p className="hint">
                              Nenhuma seção “Referências”/“References” com texto pesquisável foi encontrada neste PDF.
                            </p>
                          ) : (
                            <p className="hint">
                              Sem PDF anexado. Anexe um PDF ao artigo na aba Anexos para extrair as referências bibliográficas.
                            </p>
                          )}
                        </section>
                      </article>
                    );
                  })}
                </>
              )}
            </div>
          </div>

          <div className="matrix-foot">
            Cada artigo da biblioteca tem sua ficha de referência; as referências extraídas do PDF ficam separadas das referências
            vindas do Crossref/OpenAlex (aba Bibliometria do artigo). PDFs escaneados sem camada de texto não podem ser lidos.
          </div>
        </>
      )}
    </div>
  );
}
