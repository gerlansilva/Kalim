import { useMemo, useRef, useState } from 'react';
import type { AnnotationColor, Item, Library } from '../types';
import { abntInText, buildMatrix, excerptLine, matrixToCsv, matrixToLongCsv, matrixToMarkdown } from '../lib/matrix';
import { Icon } from './Icon';

interface MatrixViewProps {
  items: Item[];
  categories?: Library['categories'];
  onRename: (color: AnnotationColor, name: string) => void;
  /** Abre o PDF do item na página do trecho clicado. */
  onOpenExcerpt: (itemId: string, attachmentId: string, page: number) => void;
  /** Pasta à qual o fichamento está restrito. */
  folderName?: string;
}

function download(name: string, text: string, mime: string) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ColumnName({ name, onSave }: { name: string; onSave: (v: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  if (!editing) {
    return (
      <button
        type="button"
        className="fx-name"
        title="Renomear categoria"
        onClick={() => {
          setValue(name);
          setEditing(true);
        }}
      >
        {name}
      </button>
    );
  }
  const done = () => {
    setEditing(false);
    if (value.trim() && value.trim() !== name) onSave(value.trim());
  };
  return (
    <input
      className="fx-name-input"
      autoFocus
      value={value}
      maxLength={40}
      aria-label="Nome da categoria"
      onChange={(e) => setValue(e.target.value)}
      onBlur={done}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          setValue(name);
          setEditing(false);
        }
      }}
    />
  );
}

export function MatrixView({ items, categories, onRename, onOpenExcerpt, folderName }: MatrixViewProps) {
  const matrix = useMemo(() => buildMatrix(items, categories), [items, categories]);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [menu, setMenu] = useState(false);
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);

  const allOpen = matrix.rows.length > 0 && matrix.rows.every((r) => open[r.item.id]);
  const toggleAll = () => setOpen(Object.fromEntries(matrix.rows.map((r) => [r.item.id, !allOpen])));

  async function copyMarkdown() {
    setMenu(false);
    const md = matrixToMarkdown(matrix);
    try {
      await navigator.clipboard.writeText(md);
      setCopied(true);
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      download('fichamento.md', md, 'text/markdown;charset=utf-8');
    }
  }

  const folderChip = folderName ? (
    <span className="fx-folder-chip" title={folderName}>
      <Icon name="folder" size={13} /> {folderName}
    </span>
  ) : null;

  if (matrix.total === 0) {
    return (
      <div className="fx fx-empty">
        {folderChip}
        <Icon name="quote" size={28} />
        <p>
          {folderName
            ? `Nenhum trecho marcado nos PDFs dos artigos da pasta “${folderName}”.`
            : 'Os trechos marcados nos PDFs aparecem aqui.'}
        </p>
        {folderName && (
          <p className="fx-empty-hint">Marque trechos nos PDFs dos artigos desta pasta para montar o fichamento dela.</p>
        )}
      </div>
    );
  }

  return (
    <div className="fx">
      <div className="fx-bar">
        {folderChip}
        <span className="fx-count">{matrix.rows.length} documentos · {matrix.total} trechos</span>
        <span className="fx-spacer" />
        <button type="button" className="icon-btn" onClick={toggleAll} title={allOpen ? 'Recolher tudo' : 'Expandir tudo'} aria-label={allOpen ? 'Recolher tudo' : 'Expandir tudo'}>
          <Icon name="list" size={18} />
        </button>
        <div className="fx-menu-wrap">
          <button type="button" className="btn sm" onClick={() => setMenu((v) => !v)} aria-expanded={menu}>
            <Icon name={copied ? 'check' : 'download'} size={14} /> {copied ? 'Copiado' : 'Exportar'}
          </button>
          {menu && (
            <div className="fx-menu" role="menu" onMouseLeave={() => setMenu(false)}>
              <button type="button" role="menuitem" onClick={() => { setMenu(false); download('fichamento.csv', matrixToCsv(matrix), 'text/csv;charset=utf-8'); }}>
                Tabela (CSV)
              </button>
              <button type="button" role="menuitem" onClick={() => { setMenu(false); download('trechos.csv', matrixToLongCsv(matrix), 'text/csv;charset=utf-8'); }}>
                Um trecho por linha (CSV)
              </button>
              <button type="button" role="menuitem" onClick={() => void copyMarkdown()}>
                Copiar Markdown
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="fx-scroll">
        <table className="fx-table">
          <thead>
            <tr>
              <th scope="col" className="fx-doc-col">Documento</th>
              {matrix.columns.map((col) => (
                <th key={col.key} scope="col">
                  <i className={'fx-dot hl-' + col.key} aria-hidden="true" />
                  <ColumnName name={col.name} onSave={(v) => onRename(col.key, v)} />
                  <em>{col.count}</em>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {matrix.rows.map((row) => {
              const expanded = !!open[row.item.id];
              return (
                <tr key={row.item.id}>
                  <th scope="row" className="fx-doc">
                    <button
                      type="button"
                      className={'fx-row-toggle' + (expanded ? ' open' : '')}
                      onClick={() => setOpen((o) => ({ ...o, [row.item.id]: !expanded }))}
                      aria-expanded={expanded}
                      title={expanded ? 'Recolher' : 'Expandir'}
                      aria-label={expanded ? 'Recolher linha' : 'Expandir linha'}
                    >
                      <Icon name="chevron" size={14} />
                    </button>
                    <div className="fx-title">{row.item.title || 'Sem título'}</div>
                    <div className="fx-cite">{abntInText(row.item)}</div>
                  </th>
                  {matrix.columns.map((col) => {
                    const list = row.cells[col.key] ?? [];
                    if (!list.length) return <td key={col.key} className="fx-none">·</td>;
                    const shown = expanded ? list : list.slice(0, 1);
                    return (
                      <td key={col.key}>
                        <div className={expanded ? '' : 'fx-clamp'}>
                          {shown.map((ex) => (
                            <button
                              key={ex.annotationId}
                              type="button"
                              className="fx-quote"
                              onClick={() => onOpenExcerpt(row.item.id, ex.attachmentId, ex.page)}
                              title={ex.note ? `Nota: ${ex.note}` : `Abrir o PDF na página ${ex.page}`}
                            >
                              {excerptLine(ex)}
                            </button>
                          ))}
                        </div>
                        {!expanded && list.length > 1 && (
                          <button type="button" className="fx-more" onClick={() => setOpen((o) => ({ ...o, [row.item.id]: true }))}>
                            +{list.length - 1} {list.length > 2 ? 'trechos' : 'trecho'}
                          </button>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
