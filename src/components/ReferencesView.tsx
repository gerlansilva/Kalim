import { useEffect, useMemo, useRef, useState } from 'react';
import type { Item } from '../types';
import { copyText } from '../lib/citations';
import { foldForSearch } from '../lib/pdfnav';
import { formatAuthorsShort } from '../lib/util';
import { Icon } from './Icon';

interface ReferencesViewProps {
  items: Item[];
  /** Mensagem da operação em andamento na biblioteca (ou null). */
  busyLabel?: string | null;
  onOpenItem: (itemId: string) => void;
  onExtract: () => void;
  onBack: () => void;
}

function formatAllReferences(groups: Array<{ item: Item; refs: string[] }>): string {
  const blocks = groups.map(({ item, refs }) => {
    const head = `${item.title || 'Sem título'}${item.year ? ` (${item.year})` : ''}`;
    return head + '\n' + refs.map((r, i) => `${i + 1}. ${r}`).join('\n');
  });
  return blocks.join('\n\n');
}

export function ReferencesView({ items, busyLabel, onOpenItem, onExtract, onBack }: ReferencesViewProps) {
  const [query, setQuery] = useState('');
  const [copied, setCopied] = useState(false);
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

  const groups = useMemo(
    () =>
      items
        .map((item) => ({ item, refs: (item.pdfReferences ?? []).filter((r) => String(r ?? '').trim()) }))
        .filter((g) => g.refs.length > 0),
    [items],
  );
  const total = useMemo(() => groups.reduce((n, g) => n + g.refs.length, 0), [groups]);

  const qFold = foldForSearch(query.trim());
  const filteredGroups = useMemo(() => {
    if (!qFold) return groups;
    return groups
      .map((g) => ({ ...g, refs: g.refs.filter((r) => foldForSearch(r).includes(qFold)) }))
      .filter((g) => g.refs.length > 0);
  }, [groups, qFold]);
  const matched = useMemo(() => filteredGroups.reduce((n, g) => n + g.refs.length, 0), [filteredGroups]);

  const extractingThis = Boolean(busyLabel && /Extraindo referências/i.test(busyLabel));

  async function copyAll() {
    const text = formatAllReferences(filteredGroups);
    if (!text) return;
    const ok = await copyText(text);
    if (!ok) return;
    setCopied(true);
    if (copyTimer.current) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopied(false), 2200);
  }

  return (
    <div className="matrix-embed refs-view">
      <div className="matrix-head matrix-head-inline">
        <div>
          <h2>Referências dos PDFs</h2>
          <p className="modal-sub">
            Referências bibliográficas extraídas da seção “Referências”/“References” do texto dos PDFs anexados à biblioteca.
          </p>
        </div>
      </div>

      {itemsWithPdf === 0 ? (
        <div className="modal-body">
          <div className="matrix-empty refs-empty">
            <div className="matrix-empty-icon">
              <Icon name="quote" size={22} />
            </div>
            <h3>Nenhum PDF anexado ainda</h3>
            <p>Adicione PDFs à biblioteca para extrair as referências bibliográficas de dentro deles.</p>
            <button type="button" className="btn primary" onClick={onBack}>
              Ir para a biblioteca
            </button>
          </div>
        </div>
      ) : total === 0 ? (
        <div className="modal-body">
          <div className="matrix-empty refs-empty">
            <div className="matrix-empty-icon">
              <Icon name="quote" size={22} />
            </div>
            <h3>Nenhuma referência extraída ainda</h3>
            <p>
              Há {itemsWithPdf} PDF(s) na biblioteca. A extração procura a seção “Referências”/“References” no texto do PDF; PDFs
              escaneados sem texto pesquisável ou sem essa seção não geram entradas.
            </p>
            <button type="button" className="btn primary" onClick={onExtract} disabled={!!busyLabel}>
              <Icon name={extractingThis ? 'refresh' : 'sparkles'} size={14} />{' '}
              {extractingThis ? 'Extraindo…' : `Extrair dos PDFs (${pendingCount || itemsWithPdf})`}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="matrix-bar refs-bar">
            <div className="matrix-stats">
              <span className="count-pill">{groups.length} artigo(s)</span>
              <span className="count-pill">{total.toLocaleString('pt-BR')} referência(s)</span>
              {qFold && <span className="count-pill">{matched.toLocaleString('pt-BR')} encontrada(s)</span>}
            </div>
            <div className="matrix-actions refs-actions">
              <label className="refs-search">
                <Icon name="search" size={13} />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filtrar referências…"
                  aria-label="Filtrar referências extraídas"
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
                disabled={!!busyLabel}
                title={pendingCount > 0 ? 'Ler as referências dos PDFs que ainda não foram processados' : 'Ler novamente todos os PDFs'}
              >
                <Icon name={extractingThis ? 'refresh' : pendingCount > 0 ? 'sparkles' : 'refresh'} size={13} />{' '}
                {extractingThis ? 'Extraindo…' : pendingCount > 0 ? `Extrair dos PDFs (${pendingCount})` : 'Reextrair'}
              </button>
              <button type="button" className="btn sm" onClick={() => void copyAll()} disabled={filteredGroups.length === 0}>
                <Icon name={copied ? 'check' : 'copy'} size={13} /> {copied ? 'Copiado' : 'Copiar todas'}
              </button>
            </div>
          </div>

          <div className="matrix-body refs-body">
            <div className="matrix-scroll refs-scroll">
              {filteredGroups.length === 0 ? (
                <p className="hint refs-no-match">
                  Nenhuma referência corresponde a “{query.trim()}”.
                </p>
              ) : (
                filteredGroups.map(({ item, refs }) => {
                  const meta = [
                    item.authors.length ? formatAuthorsShort(item.authors, 3) : '',
                    item.year ? String(item.year) : '',
                    item.source || '',
                  ]
                    .filter(Boolean)
                    .join(' · ');
                  const extractedAt = item.pdfRefsExtractedAt
                    ? new Date(item.pdfRefsExtractedAt).toLocaleDateString('pt-BR')
                    : '';
                  return (
                    <section className="refs-group" key={item.id}>
                      <header className="refs-group-head">
                        <div className="refs-group-title">
                          <h3>{item.title || 'Sem título'}</h3>
                          <p>
                            {meta ? <span>{meta}</span> : null}
                            <em>
                              {refs.length.toLocaleString('pt-BR')} referência(s) do PDF
                              {extractedAt ? ` · extraída(s) em ${extractedAt}` : ''}
                            </em>
                          </p>
                        </div>
                        <button type="button" className="btn sm" onClick={() => onOpenItem(item.id)}>
                          Abrir artigo
                        </button>
                      </header>
                      <ol className="refs-list">
                        {refs.map((ref, i) => (
                          <li key={i}>
                            <span className="refs-num">{i + 1}</span>
                            <span className="refs-text">{ref}</span>
                          </li>
                        ))}
                      </ol>
                    </section>
                  );
                })
              )}
            </div>
          </div>

          <div className="matrix-foot">
            Extraído do texto do PDF anexado, sem alterar as referências vindas do Crossref/OpenAlex (aba Bibliometria do artigo). PDFs
            escaneados sem camada de texto não podem ser lidos.
          </div>
        </>
      )}
    </div>
  );
}
