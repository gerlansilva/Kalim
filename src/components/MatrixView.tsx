import { useEffect, useMemo, useRef, useState } from 'react';
import type { Item } from '../types';
import { buildMatrix, matrixToCsv, matrixToMarkdown } from '../lib/matrix';
import { formatAuthorsShort, tagColorIndex } from '../lib/util';
import { Icon } from './Icon';

interface MatrixViewProps {
  items: Item[];
  onClose: () => void;
  /** Abre o PDF do item na página do trecho clicado. */
  onOpenExcerpt: (itemId: string, attachmentId: string, page: number) => void;
  /** Renderiza dentro da aba Síntese (sem o modal). */
  embedded?: boolean;
}

function downloadText(name: string, text: string, mime: string) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function MatrixView({ items, onClose, onOpenExcerpt, embedded = false }: MatrixViewProps) {
  const matrix = useMemo(() => buildMatrix(items), [items]);
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<number | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!embedded && e.key === 'Escape') onClose();
    };
    if (!embedded) window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
    };
  }, [embedded, onClose]);

  async function copyMarkdown() {
    const md = matrixToMarkdown(matrix);
    try {
      await navigator.clipboard.writeText(md);
      setCopied(true);
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopied(false), 2200);
    } catch {
      downloadText('matriz-de-trechos.md', md, 'text/markdown;charset=utf-8');
    }
  }

  const content = (
    <>
      <div className={embedded ? 'matrix-head matrix-head-inline' : 'modal-head matrix-head'}>
        <div>
          <h2 id="matrix-title">Matriz de trechos</h2>
          <p className="modal-sub">
            Cada tag de marcação vira uma coluna; cada artigo com trechos, uma linha. Clique num trecho para abrir o PDF na página.
          </p>
        </div>
        {!embedded && (
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar">
            <Icon name="x" />
          </button>
        )}
      </div>

        {matrix.totalTagged === 0 ? (
          <div className="modal-body">
            <div className="matrix-empty">
              <div className="matrix-empty-icon"><Icon name="columns" size={22} /></div>
              <h3>Sua matriz ainda está vazia</h3>
              <p>
                As colunas nascem das tags que você dá aos trechos marcados no PDF. A cada PDF lido, os trechos com a mesma tag
                alimentam a mesma coluna.
              </p>
              <ol className="matrix-steps">
                <li><span><b>Abra um PDF</b> pela lista ou pelo painel do artigo.</span></li>
                <li><span><b>Selecione um trecho</b> e destaque, sublinhe ou tache.</span></li>
                <li><span><b>Dê uma tag</b> ao trecho no card da marcação (ex.: método, achados, lacuna).</span></li>
              </ol>
              <button type="button" className="btn primary" onClick={onClose}>Voltar à biblioteca</button>
            </div>
          </div>
        ) : (
          <>
            <div className="matrix-bar">
              <div className="matrix-stats">
                <span className="count-pill">{matrix.rows.length} artigo(s)</span>
                <span className="count-pill">{matrix.columns.length} coluna(s)</span>
                <span className="count-pill">{matrix.totalTagged} trecho(s)</span>
              </div>
              <div className="matrix-actions">
                <button type="button" className="btn sm" onClick={() => void copyMarkdown()}>
                  <Icon name={copied ? 'check' : 'file'} size={13} /> {copied ? 'Copiado' : 'Copiar Markdown'}
                </button>
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => downloadText('matriz-de-trechos.csv', matrixToCsv(matrix), 'text/csv;charset=utf-8')}
                >
                  <Icon name="download" size={13} /> Exportar CSV
                </button>
              </div>
            </div>

            <div className="modal-body matrix-body">
              <div className="matrix-scroll">
                <table className="matrix-table">
                  <thead>
                    <tr>
                      <th className="matrix-paper-col" scope="col">Artigo</th>
                      {matrix.columns.map((col) => (
                        <th key={col.key} scope="col" className={'matrix-tag-head tag-c' + tagColorIndex(col.tag)}>
                          <span className="matrix-tag-label"><i className="tag-dot" />{col.tag}</span>
                          <em>{col.count}</em>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {matrix.rows.map((row) => (
                      <tr key={row.item.id}>
                        <th scope="row" className="matrix-paper">
                          <div className="matrix-paper-title">{row.item.title || 'Sem título'}</div>
                          <div className="matrix-paper-meta">
                            {row.item.authors.length > 0 && <span>{formatAuthorsShort(row.item.authors, 2)}</span>}
                            {row.item.year ? <span>{row.item.year}</span> : null}
                            {row.item.source ? <em>{row.item.source}</em> : null}
                          </div>
                         </th>
                        {matrix.columns.map((col) => {
                          const list = row.cells[col.key] ?? [];
                          return (
                            <td key={col.key} className={list.length ? 'has-cell' : 'is-empty'}>
                              {list.length === 0 ? (
                                <span className="matrix-dash" aria-label="Sem trechos nesta coluna">—</span>
                              ) : (
                                list.map((ex) => (
                                  <button
                                    key={ex.annotationId}
                                    type="button"
                                    className={'matrix-excerpt sw-' + ex.color}
                                    onClick={() => onOpenExcerpt(row.item.id, ex.attachmentId, ex.page)}
                                    title={`Abrir PDF na página ${ex.page}`}
                                  >
                                    <span className="matrix-excerpt-page">p. {ex.page}</span>
                                    <span className="matrix-excerpt-text">“{ex.text}”</span>
                                    {ex.note && <span className="matrix-excerpt-note">{ex.note}</span>}
                                  </button>
                                ))
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="matrix-foot">
              Para alimentar uma coluna, abra um PDF, selecione um trecho, marque e dê uma tag a ele. Tags iguais se somam na mesma
              coluna em todos os artigos.
            </div>
          </>
        )}
    </>
  );

  if (embedded) return <div className="matrix-embed">{content}</div>;

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal modal-xl matrix-modal" role="dialog" aria-modal="true" aria-labelledby="matrix-title">
        {content}
      </div>
    </div>
  );
}
