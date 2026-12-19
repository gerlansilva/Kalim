import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react';
import type {
  AnnotationColor,
  FichamentoDecision,
  FichamentoMemo,
  FolderDocFicha,
  FolderFichamento,
  Item,
  Library,
} from '../types';
import {
  DECISAO_LABELS,
  FUNCOES_CITACAO,
  cleanDocFicha,
  extractedReferences,
  fichaDoDoc,
  fichaEixos,
  fichamentoToMarkdown,
  filterReferences,
  setDocFicha,
  setFolderEixos,
  setFolderSintese,
} from '../lib/fichamento';
import { abntInText, buildMatrix, excerptLine, matrixToCsv, matrixToLongCsv, matrixToMarkdown } from '../lib/matrix';
import { Icon } from './Icon';

interface MatrixViewProps {
  items: Item[];
  categories?: Library['categories'];
  onRename: (color: AnnotationColor, name: string) => void;
  /** Abre o PDF do item na página do trecho clicado. */
  onOpenExcerpt: (itemId: string, attachmentId: string, page: number) => void;
  /** Pasta dona deste fichamento. */
  folderName: string;
  /** Fichamento guardado para a pasta. */
  fichamento?: FolderFichamento;
  /** Atualiza o fichamento da pasta (salvo em library.json). */
  onFichamento: (updater: (current: FolderFichamento) => FolderFichamento) => void;
  /** Lê as referências do PDF do item (para a busca nos memorandos). */
  onExtractRefs?: (item: Item) => void;
  /** Item cujas referências estão sendo lidas agora. */
  extractingRefsId?: string | null;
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

function fileSlug(name: string): string {
  return (
    name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase() || 'pasta'
  );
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

function FolderSynthesis({
  sintese,
  eixos,
  onSintese,
  onEixos,
}: {
  sintese: string;
  eixos: string[];
  onSintese: (value: string) => void;
  onEixos: (next: string[]) => void;
}) {
  const [text, setText] = useState(sintese);
  const textRef = useRef(text);
  textRef.current = text;
  const [newEixo, setNewEixo] = useState('');

  useEffect(() => {
    setText(sintese);
    textRef.current = sintese;
  }, [sintese]);

  const saveText = () => {
    const value = textRef.current.trim();
    if (value === sintese.trim()) return;
    onSintese(value);
  };

  const addEixo = () => {
    const name = newEixo.trim().slice(0, 60);
    if (!name || eixos.includes(name) || eixos.length >= 16) return;
    onEixos([...eixos, name]);
    setNewEixo('');
  };

  return (
    <section className="fch-synth" aria-label="Síntese da pasta">
      <div className="fch-synth-head">
        <b><Icon name="quote" size={14} /> Síntese da pasta</b>
        <span>O que estes documentos dizem juntos: consensos, tensões, lacunas. Salva ao sair do campo.</span>
      </div>
      <textarea
        className="fch-textarea fch-synth-text"
        value={text}
        placeholder="Escreva a síntese do conjunto de documentos desta pasta…"
        aria-label="Síntese da pasta"
        onChange={(e) => { textRef.current = e.target.value; setText(e.target.value); }}
        onBlur={saveText}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') e.currentTarget.blur();
        }}
      />
      <div className="fch-eixos">
        <span className="fch-eixos-label">Eixos da ficha</span>
        {eixos.map((eixo) => (
          <span className="fch-eixo-chip" key={eixo}>
            {eixo}
            <button
              type="button"
              title={`Remover eixo “${eixo}”`}
              aria-label={`Remover eixo ${eixo}`}
              onClick={() => onEixos(eixos.filter((x) => x !== eixo))}
            >
              <Icon name="x" size={11} />
            </button>
          </span>
        ))}
        <span className="fch-eixo-add">
          <input
            value={newEixo}
            maxLength={60}
            placeholder="Novo eixo…"
            aria-label="Nome do novo eixo"
            onChange={(e) => setNewEixo(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addEixo();
              }
            }}
          />
          <button type="button" onClick={addEixo} disabled={!newEixo.trim()}>
            <Icon name="plus" size={11} /> Eixo
          </button>
        </span>
      </div>
    </section>
  );
}

function nextMemo(memos: FichamentoMemo[] | undefined): FichamentoMemo[] {
  return [...(memos ?? []), { funcao: FUNCOES_CITACAO[0], texto: '' }];
}

function RefCombobox({
  value,
  references,
  canExtract,
  extracting,
  onChange,
  onSelect,
  onCommit,
  onExtract,
}: {
  value: string;
  references: string[];
  canExtract: boolean;
  extracting: boolean;
  onChange: (value: string) => void;
  onSelect: (ref: string) => void;
  onCommit: () => void;
  onExtract?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const hasRefs = references.length > 0;
  const exact = value.trim().length > 0 && references.includes(value.trim());
  const suggestions = useMemo(() => {
    if (exact) {
      const current = value.trim();
      return [current, ...references.filter((r) => r !== current)].slice(0, 8);
    }
    return filterReferences(references, value, 8);
  }, [references, value, exact]);

  useEffect(() => {
    setActive(0);
  }, [value, open]);

  const choose = (ref: string) => {
    setOpen(false);
    onSelect(ref);
  };

  return (
    <div className="fch-ref-wrap">
      <input
        className="fch-input fch-memo-ref"
        placeholder={hasRefs ? 'Buscar nas referências extraídas…' : 'Obra/referência citada (opcional)'}
        aria-label="Obra ou referência citada"
        role="combobox"
        aria-expanded={open && hasRefs}
        aria-controls={listId}
        aria-autocomplete="list"
        autoComplete="off"
        value={value}
        onFocus={() => {
          if (hasRefs) setOpen(true);
        }}
        onChange={(e) => {
          onChange(e.target.value);
          if (hasRefs) setOpen(true);
        }}
        onBlur={() => {
          setOpen(false);
          onCommit();
        }}
        onKeyDown={(e) => {
          if (!hasRefs) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
            setActive((i) => Math.min(i + 1, Math.max(suggestions.length - 1, 0)));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setOpen(true);
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === 'Enter') {
            if (open && suggestions.length) {
              e.preventDefault();
              choose(suggestions[Math.min(active, suggestions.length - 1)]);
            }
          } else if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
      />
      {open && hasRefs && (
        <div className="fch-ref-pop" role="listbox" id={listId} aria-label="Referências extraídas">
          <div className="fch-ref-pop-head">
            <span>Referências extraídas do PDF</span>
            <em>{references.length}</em>
          </div>
          {suggestions.length ? (
            suggestions.map((ref, i) => (
              <button
                key={ref}
                type="button"
                role="option"
                aria-selected={i === active}
                className={'fch-ref-opt' + (i === active ? ' on' : '')}
                onPointerDown={(e) => e.preventDefault()}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(ref)}
              >
                {ref}
              </button>
            ))
          ) : (
            <div className="fch-ref-none">Nenhuma referência extraída corresponde à busca.</div>
          )}
        </div>
      )}
      {!hasRefs && canExtract && onExtract && (
        <button
          type="button"
          className="fch-ref-extract"
          onClick={onExtract}
          disabled={extracting}
          title="Ler as referências do PDF deste documento"
        >
          {extracting ? (
            <><span className="meta-mini-spin" /> Lendo referências…</>
          ) : (
            <><Icon name="doclist" size={12} /> Ler referências do PDF</>
          )}
        </button>
      )}
      {!hasRefs && !canExtract && <span className="fch-ref-hint">Nenhuma referência extraída deste documento.</span>}
    </div>
  );
}

function DocFicha({
  item,
  doc,
  eixos,
  onSave,
  onExtractRefs,
  extractingRefs,
}: {
  item: Item;
  doc: FolderDocFicha;
  eixos: string[];
  onSave: (doc: FolderDocFicha) => void;
  onExtractRefs?: (item: Item) => void;
  extractingRefs: boolean;
}) {
  const [draft, setDraft] = useState<FolderDocFicha>(() => ({
    ...doc,
    campos: { ...(doc.campos ?? {}) },
    memorandos: (doc.memorandos ?? []).map((m) => ({ ...m })),
  }));
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const savedClean = cleanDocFicha(doc);

  const apply = (next: FolderDocFicha) => {
    draftRef.current = next;
    setDraft(next);
  };

  const save = (next: FolderDocFicha) => {
    const cleaned = cleanDocFicha(next);
    if (JSON.stringify(cleaned) === JSON.stringify(savedClean)) return;
    onSave(cleaned);
  };

  const setDecision = (decisao: FichamentoDecision) => {
    const next: FolderDocFicha = { ...draftRef.current, decisao: decisao === 'pendente' ? undefined : decisao };
    apply(next);
    save(next);
  };

  const setCampo = (eixo: string, value: string) => {
    const cur = draftRef.current;
    apply({ ...cur, campos: { ...(cur.campos ?? {}), [eixo]: value } });
  };

  const setMemo = (index: number, patch: Partial<FichamentoMemo>, commitNow = false) => {
    const cur = draftRef.current;
    const memorandos = (cur.memorandos ?? []).map((m, i) => (i === index ? { ...m, ...patch } : m));
    const next: FolderDocFicha = { ...cur, memorandos };
    apply(next);
    if (commitNow) save(next);
  };

  const addMemo = () => {
    const cur = draftRef.current;
    apply({ ...cur, memorandos: nextMemo(cur.memorandos) });
  };

  const removeMemo = (index: number) => {
    const cur = draftRef.current;
    const memorandos = (cur.memorandos ?? []).filter((_, i) => i !== index);
    const next: FolderDocFicha = { ...cur, memorandos };
    apply(next);
    save(next);
  };

  const decisao: FichamentoDecision = draft.decisao ?? 'pendente';
  const memos = draft.memorandos ?? [];
  const references = useMemo(() => extractedReferences(item), [item]);
  const canExtract = item.attachments.length > 0;

  return (
    <div className="fch-doc-grid">
      <div className="fch-doc-col">
        <div className="fch-doc-head">
          <b><Icon name="edit" size={13} /> Ficha do documento</b>
          <div className="fch-decisao" role="group" aria-label="Decisão de elegibilidade">
            {(['incluir', 'excluir', 'pendente'] as FichamentoDecision[]).map((opt) => (
              <button
                key={opt}
                type="button"
                className={`fch-dec-btn ${opt}${decisao === opt ? ' on' : ''}`}
                aria-pressed={decisao === opt}
                onClick={() => setDecision(opt)}
              >
                {DECISAO_LABELS[opt]}
              </button>
            ))}
          </div>
        </div>
        <label className="fch-field">
          <span>Justificativa da decisão</span>
          <textarea
            className="fch-textarea"
            rows={2}
            value={draft.justificativa ?? ''}
            placeholder="Por que incluir ou excluir este documento do corpus?"
            onChange={(e) => apply({ ...draftRef.current, justificativa: e.target.value })}
            onBlur={() => save(draftRef.current)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') e.currentTarget.blur();
            }}
          />
        </label>
        {eixos.length === 0 ? (
          <div className="fch-empty-note">Nenhum eixo definido para esta pasta. Adicione eixos no bloco de síntese acima.</div>
        ) : (
          eixos.map((eixo) => (
            <label className="fch-field" key={eixo}>
              <span>{eixo}</span>
              <textarea
                className="fch-textarea"
                rows={2}
                value={draft.campos?.[eixo] ?? ''}
                placeholder={`Anote ${eixo.toLowerCase()} neste documento…`}
                onChange={(e) => setCampo(eixo, e.target.value)}
                onBlur={() => save(draftRef.current)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') e.currentTarget.blur();
                }}
              />
            </label>
          ))
        )}
      </div>

      <div className="fch-doc-col">
        <div className="fch-memos-head">
          <b><Icon name="quote" size={13} /> Memorandos de citação</b>
          <button type="button" className="btn sm" onClick={addMemo}>
            <Icon name="plus" size={12} /> Memorando
          </button>
        </div>
        {memos.length === 0 ? (
          <div className="fch-empty-note">
            Registre como este documento usa outras obras: função da citação, trecho e páginas.
          </div>
        ) : (
          <div className="fch-memos">
            {memos.map((memo, index) => (
              <div className="fch-memo" key={index}>
                <div className="fch-memo-top">
                  <select
                    className="fch-select"
                    aria-label="Função da citação"
                    value={memo.funcao || FUNCOES_CITACAO[0]}
                    onChange={(e) => setMemo(index, { funcao: e.target.value }, true)}
                  >
                    {FUNCOES_CITACAO.map((f) => (
                      <option key={f} value={f}>{f}</option>
                    ))}
                  </select>
                  <RefCombobox
                    value={memo.ref ?? ''}
                    references={references}
                    canExtract={canExtract}
                    extracting={extractingRefs}
                    onChange={(value) => setMemo(index, { ref: value })}
                    onSelect={(ref) => setMemo(index, { ref }, true)}
                    onCommit={() => save(draftRef.current)}
                    onExtract={onExtractRefs ? () => onExtractRefs(item) : undefined}
                  />
                  <input
                    className="fch-input"
                    placeholder="p. ex.: p. 12"
                    aria-label="Páginas do memorando"
                    value={memo.paginas ?? ''}
                    onChange={(e) => setMemo(index, { paginas: e.target.value })}
                    onBlur={() => save(draftRef.current)}
                  />
                  <button
                    type="button"
                    className="fch-memo-del"
                    title="Remover memorando"
                    aria-label="Remover memorando"
                    onClick={() => removeMemo(index)}
                  >
                    <Icon name="trash" size={13} />
                  </button>
                </div>
                <textarea
                  className="fch-textarea"
                  rows={2}
                  placeholder="Como o texto usa esta obra? (ex.: define o conceito de X, critica a abordagem Y…)"
                  aria-label="Memorando"
                  value={memo.texto ?? ''}
                  onChange={(e) => setMemo(index, { texto: e.target.value })}
                  onBlur={() => save(draftRef.current)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') e.currentTarget.blur();
                  }}
                />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function MatrixView({
  items,
  categories,
  onRename,
  onOpenExcerpt,
  folderName,
  fichamento,
  onFichamento,
  onExtractRefs,
  extractingRefsId,
}: MatrixViewProps) {
  const matrix = useMemo(() => buildMatrix(items, categories), [items, categories]);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [menu, setMenu] = useState(false);
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);
  const ficha = fichamento ?? {};
  const eixos = fichaEixos(ficha);

  const rows = useMemo(() => {
    const byId = new Map(matrix.rows.map((r) => [r.item.id, r]));
    return [...items]
      .sort(
        (a, b) =>
          (b.year ?? 0) - (a.year ?? 0) ||
          (a.title || '').localeCompare(b.title || '', 'pt-BR', { sensitivity: 'base' }),
      )
      .map((item) => {
        const row = byId.get(item.id);
        return { item, cells: row?.cells ?? {}, total: row?.total ?? 0 };
      });
  }, [items, matrix]);

  const allOpen = rows.length > 0 && rows.every((r) => open[r.item.id]);
  const toggleAll = () => setOpen(Object.fromEntries(rows.map((r) => [r.item.id, !allOpen])));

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

  const saveSintese = (value: string) => {
    onFichamento((cur) => setFolderSintese(cur, value));
  };
  const saveEixos = (next: string[]) => {
    onFichamento((cur) => setFolderEixos(cur, next));
  };
  const saveDoc = (itemId: string, doc: FolderDocFicha) => {
    onFichamento((cur) => setDocFicha(cur, itemId, doc));
  };

  if (items.length === 0) {
    return (
      <div className="fx fx-empty">
        <Icon name="folder" size={28} />
        <p>Esta pasta ainda não tem documentos.</p>
        <p className="fx-empty-hint">Arraste artigos para a pasta na barra lateral ou use o menu “Adicionar à pasta”.</p>
      </div>
    );
  }

  const docCount = rows.length;
  const docLabel = docCount === 1 ? 'documento' : 'documentos';
  const exLabel = matrix.total === 1 ? 'trecho' : 'trechos';

  return (
    <div className="fx">
      <div className="fx-bar">
        <span className="fx-count">{docCount} {docLabel} · {matrix.total} {exLabel}</span>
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
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenu(false);
                  download('fichamento.csv', matrixToCsv(matrix), 'text/csv;charset=utf-8');
                }}
              >
                Tabela (CSV)
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenu(false);
                  download('trechos.csv', matrixToLongCsv(matrix), 'text/csv;charset=utf-8');
                }}
              >
                Um trecho por linha (CSV)
              </button>
              <button type="button" role="menuitem" onClick={() => void copyMarkdown()}>
                Copiar Markdown
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenu(false);
                  download(
                    `fichamento-${fileSlug(folderName)}.md`,
                    fichamentoToMarkdown(folderName, rows.map((r) => r.item), ficha, matrix),
                    'text/markdown;charset=utf-8',
                  );
                }}
              >
                Ficha da pasta (Markdown)
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="fx-scroll">
        <FolderSynthesis sintese={ficha.sintese ?? ''} eixos={eixos} onSintese={saveSintese} onEixos={saveEixos} />
        <table className={'fx-table' + (matrix.columns.length === 0 ? ' no-matrix' : '')}>
          <thead>
            <tr>
              <th scope="col" className="fx-doc-col">Documento</th>
              <th scope="col" className="fx-ficha-col">Decisão</th>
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
            {rows.map((row) => {
              const expanded = !!open[row.item.id];
              const doc = fichaDoDoc(ficha, row.item.id);
              const decisao: FichamentoDecision = doc.decisao ?? 'pendente';
              const memos = doc.memorandos?.length ?? 0;
              return (
                <Fragment key={row.item.id}>
                  <tr>
                    <th scope="row" className="fx-doc">
                      <button
                        type="button"
                        className={'fx-row-toggle' + (expanded ? ' open' : '')}
                        onClick={() => setOpen((o) => ({ ...o, [row.item.id]: !expanded }))}
                        aria-expanded={expanded}
                        title={expanded ? 'Recolher' : 'Expandir ficha e trechos'}
                        aria-label={expanded ? 'Recolher linha' : 'Expandir linha'}
                      >
                        <Icon name="chevron" size={14} />
                      </button>
                      <div className="fx-title">{row.item.title || 'Sem título'}</div>
                      <div className="fx-cite">{abntInText(row.item)}</div>
                    </th>
                    <td className="fch-dec-cell">
                      <span className={'fch-pill ' + decisao}>{DECISAO_LABELS[decisao]}</span>
                      {memos > 0 && <span className="fch-memo-count">{memos} {memos === 1 ? 'memorando' : 'memorandos'}</span>}
                    </td>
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
                  {expanded && (
                    <tr className="fch-row">
                      <td colSpan={matrix.columns.length + 2}>
                        <div className="fch-doc">
                          <DocFicha
                            item={row.item}
                            doc={doc}
                            eixos={eixos}
                            onSave={(next) => saveDoc(row.item.id, next)}
                            onExtractRefs={onExtractRefs}
                            extractingRefs={extractingRefsId === row.item.id}
                          />
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
