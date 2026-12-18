import { useEffect, useRef, useState } from 'react';
import type { Attachment, Item, ItemType, ReadingStatus } from '../types';
import { abntCitation, bibtexForItem, citationKeyFor, copyText } from '../lib/citations';
import {
  cleanText,
  countryName,
  fixTitleCase,
  formatAuthorFull,
  formatBytes,
  isShoutyTitle,
  itemTypeLabel,
  makeAuthor,
  nowIso,
  splitFullName,
  tagColorIndex,
  uniqueStrings,
} from '../lib/util';
import { Icon } from './Icon';

const ITEM_TYPES: ItemType[] = [
  'journalArticle',
  'book',
  'bookSection',
  'conferencePaper',
  'thesis',
  'report',
  'preprint',
  'webpage',
  'other',
];

const READING_OPTIONS: Array<[ReadingStatus, string]> = [
  ['toRead', 'A ler'],
  ['reading', 'Lendo'],
  ['read', 'Lido'],
];

type DetailTab = 'ficha' | 'notas';

const DETAIL_TABS: Array<{ id: DetailTab; label: string }> = [
  { id: 'ficha', label: 'Ficha' },
  { id: 'notas', label: 'Notas' },
];

function authorsToText(authors: Item['authors']): string {
  return authors.map((a) => (a.family && a.given ? `${a.family}, ${a.given}` : a.name)).join('\n');
}

function textToAuthors(text: string): Item['authors'] {
  const out: Item['authors'] = [];
  for (const raw of text.split('\n')) {
    const line = cleanText(raw);
    if (!line) continue;
    if (line.includes(',')) {
      const [family, ...rest] = line.split(',');
      const given = rest.join(',').trim();
      out.push(makeAuthor(line, given, family.trim()));
    } else {
      const sp = splitFullName(line);
      out.push(makeAuthor(line, sp.given, sp.family));
    }
  }
  return out;
}

function keywordsToText(list: string[]): string {
  return list.join('; ');
}

function textToKeywords(text: string): string[] {
  return uniqueStrings(text.split(/[;\n]+/).map((s) => s.trim()).filter(Boolean));
}

function savedTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

function sourceLabel(src: Item['abstractSource']): string {
  if (src === 'crossref') return 'via Crossref';
  if (src === 'europepmc') return 'via Europe PMC (PubMed)';
  if (src === 'import') return 'importado';
  if (src === 'pdf') return 'lido do PDF';
  return 'editado manualmente';
}

interface TagFieldProps {
  values: string[];
  onChange: (next: string[]) => void;
  field: string;
  label: string;
  icon: string;
  display?: (v: string) => string;
  onToggleFilter?: (field: string, value: string) => void;
  isFilterActive?: (field: string, value: string) => boolean;
  editable?: boolean;
}

function RefList({
  refs,
  pages,
  onChange,
  onLocate,
}: {
  refs: string[];
  pages?: number[];
  onChange: (refs: string[], pages: number[]) => void;
  onLocate: (index: number) => void;
}) {
  const [edit, setEdit] = useState<number | null>(null);
  const [txt, setTxt] = useState('');
  const pg = (i: number) => pages?.[i] || 0;
  const commitEdit = () => {
    if (edit == null) return;
    const v = txt.replace(/\s+/g, ' ').trim();
    if (v && v !== refs[edit]) onChange(refs.map((r, i) => (i === edit ? v : r)), refs.map((_, i) => pg(i)));
    setEdit(null);
  };
  return (
    <ol className="refs">
      {refs.map((r, i) => (
        <li key={i} className={'refrow' + (pg(i) ? ' has-page' : '')}>
          {edit === i ? (
            <textarea
              className="ref-edit"
              autoFocus
              value={txt}
              rows={3}
              onChange={(e) => setTxt(e.target.value)}
              onBlur={commitEdit}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commitEdit(); }
                if (e.key === 'Escape') setEdit(null);
              }}
            />
          ) : (
            <>
              <button type="button" className="ref-text" onClick={() => pg(i) && onLocate(i)} title={pg(i) ? `Ver na página ${pg(i)}` : undefined}>
                {r}
              </button>
              {pg(i) > 0 && <span className="ref-pg">p.{pg(i)}</span>}
              <span className="ref-acts">
                <button type="button" aria-label="Corrigir" title="Corrigir" onClick={() => { setTxt(r); setEdit(i); }}><Icon name="edit" size={13} /></button>
                <button type="button" aria-label="Remover" title="Remover" onClick={() => onChange(refs.filter((_, k) => k !== i), refs.map((_, k) => pg(k)).filter((_, k) => k !== i))}><Icon name="x" size={13} /></button>
              </span>
            </>
          )}
        </li>
      ))}
    </ol>
  );
}

function TagField({ values, onChange, field, label, icon, display, onToggleFilter, isFilterActive, editable = true }: TagFieldProps) {
  const [text, setText] = useState('');
  const commit = () => {
    const parts = text.split(/[;\n]+/).map((x) => x.trim()).filter(Boolean);
    if (parts.length) onChange(uniqueStrings([...values, ...parts]));
    setText('');
  };
  return (
    <div className="tagfield">
      <span className="tagfield-label" title={label}><Icon name={icon as any} size={14} /></span>
      <div className="tagfield-chips">
        {values.map((v) => {
          const on = isFilterActive?.(field, v);
          return (
            <span className={'tchip' + (on ? ' on' : '')} key={v}>
              <button type="button" className="tchip-label" title={on ? 'Remover filtro' : 'Filtrar a biblioteca'} onClick={() => onToggleFilter?.(field, v)}>
                {display ? display(v) : v}
              </button>
              {editable && (
                <button type="button" className="tchip-x" aria-label="Remover" onClick={() => onChange(values.filter((x) => x !== v))}>
                  <Icon name="x" size={11} />
                </button>
              )}
            </span>
          );
        })}
        {editable && (
          <input
            className="tagfield-input"
            value={text}
            placeholder="+"
            aria-label={label}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ';') {
                e.preventDefault();
                commit();
              } else if (e.key === 'Backspace' && !text && values.length) onChange(values.slice(0, -1));
            }}
            onBlur={commit}
          />
        )}
      </div>
    </div>
  );
}

interface ItemDetailProps {
  item: Item | null;
  /** Muda quando a biblioteca é recarregada do GitHub: descarta rascunho local e usa o item remoto. */
  resetToken: number;
  mode: 'demo' | 'github' | 'drive';
  busy: boolean;
  onSave: (item: Item) => Promise<boolean>;
  onEnrich: (item: Item) => Promise<void>;
  onDelete: (item: Item) => void;
  onRemoveAttachment: (item: Item, attachment: Attachment) => void;
  onOpenAttachment: (item: Item, attachment: Attachment, page?: number, find?: string) => void;
  onOpenAddPdf: () => void;
  onFindPdf?: (item: Item) => void;
  /** Lê a lista de referências do PDF anexado. */
  onExtractRefs?: (item: Item) => Promise<void>;
  onToggleFilter?: (field: string, value: string) => void;
  onResolveMatch?: (item: Item, accept: boolean) => void;
  isFilterActive?: (field: string, value: string) => boolean;
  onBack?: () => void;
  /** Dentro do leitor de PDF: sem navegação entre itens nem botão de fechar. */
  embedded?: boolean;
  folders?: string[];
  onToast?: (kind: 'success' | 'error' | 'info', text: string) => void;
  hasPrev?: boolean;
  hasNext?: boolean;
  onPrev?: () => void;
  onNext?: () => void;
}

export function ItemDetail({
  item,
  resetToken,
  mode,
  busy,
  onSave,
  onEnrich,
  onDelete,
  onRemoveAttachment,
  onOpenAttachment,
  onOpenAddPdf,
  onFindPdf,
  onExtractRefs,
  onToggleFilter,
  isFilterActive,
  onResolveMatch,
  onBack,
  embedded = false,
  folders = [],
  onToast,
  hasPrev = false,
  hasNext = false,
  onPrev,
  onNext,
}: ItemDetailProps) {
  const [draft, setDraft] = useState<Item | null>(item);
  const [authorsText, setAuthorsText] = useState('');
  const [kwText, setKwText] = useState('');
  const [revealed, setRevealed] = useState<string[]>([]);
  const [tagsText, setTagsText] = useState('');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [enriching, setEnriching] = useState(false);
  const [showAllRefs, setShowAllRefs] = useState(false);
  const [folderInput, setFolderInput] = useState('');
  const [tab, setTab] = useState<DetailTab>('ficha');
  const scrollRef = useRef<HTMLDivElement>(null);
  const draftRef = useRef<Item | null>(draft);
  draftRef.current = draft;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const resetRef = useRef(resetToken);
  const copyMenuRef = useRef<HTMLDetailsElement>(null);

  // Em telas estreitas a página rola inteira: ao trocar de item ou aba, traz o topo do detalhe à vista.
  function revealTop() {
    if (window.matchMedia('(max-width: 900px)').matches) {
      scrollRef.current?.closest('.detail')?.querySelector('.detail-top')?.scrollIntoView({ block: 'start' });
    }
  }

  useEffect(() => {
    setTab('ficha');
    scrollRef.current?.scrollTo({ top: 0 });
  }, [item?.id]);

  useEffect(() => {
    const externalReset = resetRef.current !== resetToken;
    resetRef.current = resetToken;
    const current = draftRef.current;
    // Marcações salvas no leitor de PDF não descartam um rascunho em edição.
    // Um recarregamento explícito do GitHub (resetToken) descarta o rascunho.
    if (!externalReset && item && current && current.id === item.id && dirtyRef.current) {
      setDraft((d) => (d ? { ...d, annotations: item.annotations ?? [] } : d));
      return;
    }
    setDraft(item);
    draftRef.current = item;
    setAuthorsText(item ? authorsToText(item.authors) : '');
    setKwText(item ? keywordsToText(item.keywords) : '');
    setTagsText(item ? keywordsToText(item.tags) : '');
    setDirty(false);
    setShowAllRefs(false);
  }, [item?.id, item?.modified, resetToken]);

  if (!item || !draft) {
    return (
      <aside className="detail empty-detail">
        <div className="empty-detail-inner">
          <div className="empty-mark"><Icon name="book" size={20} /></div>
          
        </div>
      </aside>
    );
  }

  function patch(p: Partial<Item>) {
    setDraft((d) => (d ? { ...d, ...p } : d));
    setDirty(true);
  }

  function buildFinal(): Item {
    const d = draft as Item;
    return {
      ...d,
      title: cleanText(d.title),
      authors: textToAuthors(authorsText),
      keywords: textToKeywords(kwText),
      tags: textToKeywords(tagsText),
      annotations: d.annotations ?? [],
      modified: nowIso(),
    };
  }

  async function handleSave(): Promise<boolean> {
    if (saving) return false;
    setSaving(true);
    const ok = await onSave(buildFinal());
    setSaving(false);
    if (ok) setDirty(false);
    return ok;
  }

  async function handleEnrich() {
    if (enriching || busy) return;
    setEnriching(true);
    try {
      let target = draft as Item;
      if (dirty) {
        const ok = await handleSave();
        if (!ok) return;
        target = draftRef.current as Item;
      }
      await onEnrich(target);
    } finally {
      setEnriching(false);
    }
  }

  const savedItem = item;

  function discard() {
    setDraft(savedItem);
    draftRef.current = savedItem;
    setAuthorsText(authorsToText(savedItem.authors));
    setKwText(keywordsToText(savedItem.keywords));
    setTagsText(keywordsToText(savedItem.tags));
    setDirty(false);
  }

  const enriched = Boolean(item.enrichedAt);
  const concepts = draft.concepts ?? [];
  const keywordsPlus = draft.keywordsPlus ?? [];
  const annotations = (draft.annotations ?? []).slice().sort((a, b) => a.page - b.page || a.created.localeCompare(b.created));
  const tags = textToKeywords(tagsText);
  const isImportant = tags.includes('importante');
  function toggleImportantDraft() {
    const next = isImportant ? tags.filter((t) => t !== 'importante') : [...tags, 'importante'];
    setTagsText(keywordsToText(next));
    setDirty(true);
  }
  const year = draft.year;
  const perYear =
    typeof draft.citedByCount === 'number' && year ? Math.round(draft.citedByCount / Math.max(1, new Date().getFullYear() - year)) : null;
  const show = (name: string, v: unknown) => Boolean(v) || revealed.includes(name);
  const FIELD_ICONS: Array<[string, unknown]> = [
    ['Ano', draft.year], ['DOI', draft.doi], ['Periódico / fonte', draft.source], ['Volume', draft.volume], ['Número', draft.issue],
    ['Páginas', draft.pages], ['Idioma', draft.language], ['URL', draft.url], ['Editora', draft.publisher], ['ISSN / ISBN', draft.issn || draft.isbn], ['Resumo', draft.abstract],
  ];
  const missingFields = FIELD_ICONS.filter(([n, v]) => !show(n, v)).map(([n]) => n);
  const references = draft.references ?? [];
  const refsShown = showAllRefs ? references : references.slice(0, 25);
  const displayTitle = draft.title || 'Sem título';

  function addTag(raw: string) {
    const clean = raw.trim().replace(/^#/, '');
    if (!clean) return;
    const next = uniqueStrings([...textToKeywords(tagsText), clean]);
    setTagsText(keywordsToText(next));
    setDirty(true);
  }

  function addFolder(raw: string) {
    const clean = raw.trim();
    if (!clean) return;
    patch({ collections: uniqueStrings([...(draft?.collections ?? []), clean]) });
  }

  async function copyItem(kind: 'abnt' | 'bibtex' | 'key' | 'doi') {
    const final = buildFinal();
    let text = '';
    let label = '';
    if (kind === 'abnt') {
      text = abntCitation(final);
      label = 'Citação ABNT';
    } else if (kind === 'bibtex') {
      text = bibtexForItem(final);
      label = 'BibTeX';
    } else if (kind === 'key') {
      text = citationKeyFor(final);
      label = 'Chave de citação';
    } else {
      text = final.doi ? `https://doi.org/${final.doi}` : '';
      label = 'DOI';
    }
    if (!text.trim()) {
      copyMenuRef.current?.removeAttribute('open');
      onToast?.('info', kind === 'doi' ? 'Este item ainda não tem DOI.' : 'Nada para copiar neste item.');
      return;
    }
    const ok = await copyText(text);
    copyMenuRef.current?.removeAttribute('open');
    onToast?.(ok ? 'success' : 'error', ok ? `${label} copiado.` : `Não foi possível copiar ${label}.`);
  }

  const shouty = isShoutyTitle(draft.title);

  return (
    <aside className={'detail' + (embedded ? ' embedded' : '')} aria-label="Detalhe do item">
      <button type="button" className="d-back" onClick={onBack}>
        <Icon name="chevron" size={14} style={{ transform: 'rotate(90deg)' }} /> Biblioteca
      </button>
      <div className="detail-top">
        <header className="d-head">
          <div className="d-kicker">
            {onBack && <button type="button" className="d-close icon-btn" onClick={onBack} title="Fechar painel" aria-label="Fechar painel"><Icon name="x" size={15} /></button>}
            <button
              type="button"
              className={'d-star star-btn' + (isImportant ? ' on' : '')}
              onClick={toggleImportantDraft}
              title={isImportant ? 'Remover de Importantes' : 'Marcar como importante'}
              aria-label={isImportant ? 'Remover de Importantes' : 'Marcar como importante'}
              aria-pressed={isImportant}
            >
              <Icon name="star" size={14} />
            </button>
            <div className="d-copy-row">
              <details className="more-menu copy-menu" ref={copyMenuRef}>
                <summary className="icon-btn" title="Copiar referência, BibTeX, chave ou DOI">
                  <Icon name="copy" size={13} /> <Icon name="chevron" size={11} />
                </summary>
                <div className="more-pop">
                  <button type="button" onClick={() => void copyItem('abnt')}>
                    <Icon name="quote" size={13} /> Citação ABNT
                  </button>
                  <button type="button" onClick={() => void copyItem('bibtex')}>
                    <span className="mp-tok">@</span> BibTeX
                  </button>
                  <button type="button" onClick={() => void copyItem('key')} title={citationKeyFor(draft)}>
                    <span className="mp-tok">#</span> Chave: <em className="mp-val">{citationKeyFor(draft)}</em>
                  </button>
                  <button type="button" onClick={() => void copyItem('doi')} disabled={!draft.doi}>
                    <span className="mp-tok">doi</span> {draft.doi ? 'Copiar DOI' : 'Sem DOI'}
                  </button>
                </div>
              </details>
            </div>
          </div>

          <textarea
            className="d-title"
            rows={Math.min(4, Math.max(1, Math.ceil(displayTitle.length / 34)))}
            value={draft.title}
            placeholder="Título do trabalho"
            onChange={(e) => patch({ title: e.target.value })}
            aria-label="Título"
          />
          {shouty && (
            <div className="d-fix-row">
              <button
                type="button"
                className="d-fix"
                onClick={() => {
                  patch({ title: fixTitleCase(draft.title) });
                  onToast?.('info', 'Título convertido para caixa de frase.');
                }}
                title="Converter caixa alta para caixa de frase, preservando siglas"
              >
                <Icon name="sparkles" size={12} /> Corrigir maiúsculas
              </button>
            </div>
          )}
          <div className="d-byline">
            {draft.authors.length > 0 && <span>{draft.authors.slice(0, 6).map((a) => formatAuthorFull(a)).join('; ')}</span>}
            {draft.authors.length > 6 && <span> +{draft.authors.length - 6}</span>}
            {(year || draft.source) && (
              <span className="d-source">
                {year ? ` ${year}` : ''}
                {year && draft.source ? ' · ' : ' '}
                {draft.source ? <i>{draft.source}</i> : null}
              </span>
            )}
          </div>

        </header>

      </div>

      <div className="detail-scroll" ref={scrollRef}>
        {item.pendingMatch && (
          <div className="match-bar">
            <Icon name="alert" size={15} />
            <span className="match-title" title={item.pendingMatch.title}>{item.pendingMatch.title}</span>
            <button type="button" className="match-btn ok" title="É a mesma obra: usar os dados do registro" aria-label="É a mesma obra" onClick={() => onResolveMatch?.(item, true)}><Icon name="check" size={15} /></button>
            <button type="button" className="match-btn" title="Não é: manter os dados do PDF" aria-label="Não é a mesma obra" onClick={() => onResolveMatch?.(item, false)}><Icon name="x" size={15} /></button>
          </div>
        )}
        {(
          <details className="d-fold d-info" open>
            <summary><Icon name="list" size={14} /> Informações</summary>
            <select
              className="d-type"
              value={draft.itemType}
              onChange={(e) => patch({ itemType: e.target.value as ItemType })}
              aria-label="Tipo do item"
            >
              {ITEM_TYPES.map((t) => (
                <option key={t} value={t}>{itemTypeLabel(t)}</option>
              ))}
            </select>
          <div className="d-pane" role="tabpanel" id="dpane-metadados" aria-labelledby="dtab-metadados">
            <div className="form-grid">
              <div className="span2 tf-row">
                <TagField
                  field="autor"
                  label="Autores"
                  icon="users"
                  values={authorsText.split('\n').map((x) => x.trim()).filter(Boolean)}
                  onChange={(v) => { setAuthorsText(v.join('\n')); setDirty(true); }}
                  onToggleFilter={onToggleFilter}
                  isFilterActive={isFilterActive}
                />
              </div>
              <label hidden={!show("Ano", draft.year)}>
                <span>Ano</span>
                <input
                  className="input"
                  inputMode="numeric"
                  value={draft.year ?? ''}
                  onChange={(e) => {
                    const v = e.target.value.replace(/\D/g, '').slice(0, 4);
                    patch({ year: v ? Number(v) : null });
                  }}
                />
              </label>
              <label hidden={!show("DOI", draft.doi)}>
                <span>DOI</span>
                <input className="input mono" value={draft.doi ?? ''} onChange={(e) => patch({ doi: e.target.value })} />
              </label>
              <label className="span2" hidden={!show("Periódico / fonte", draft.source)}>
                <span>Periódico / fonte</span>
                <input className="input" value={draft.source ?? ''} onChange={(e) => patch({ source: e.target.value })} />
              </label>
              <label hidden={!show("Volume", draft.volume)}>
                <span>Volume</span>
                <input className="input" value={draft.volume ?? ''} onChange={(e) => patch({ volume: e.target.value })} />
              </label>
              <label hidden={!show("Número", draft.issue)}>
                <span>Número</span>
                <input className="input" value={draft.issue ?? ''} onChange={(e) => patch({ issue: e.target.value })} />
              </label>
              <label hidden={!show("Páginas", draft.pages)}>
                <span>Páginas</span>
                <input className="input" value={draft.pages ?? ''} onChange={(e) => patch({ pages: e.target.value })} />
              </label>
              <label hidden={!show("Idioma", draft.language)}>
                <span>Idioma</span>
                <input className="input" value={draft.language ?? ''} onChange={(e) => patch({ language: e.target.value })} />
              </label>
              <label className="span2" hidden={!show("URL", draft.url)}>
                <span>URL</span>
                <input className="input" value={draft.url ?? ''} onChange={(e) => patch({ url: e.target.value })} />
              </label>
              <label hidden={!show("Editora", draft.publisher)}>
                <span>Editora</span>
                <input className="input" value={draft.publisher ?? ''} onChange={(e) => patch({ publisher: e.target.value })} />
              </label>
              <label hidden={!show("ISSN / ISBN", (draft.issn || draft.isbn))}>
                <span>ISSN / ISBN</span>
                <input className="input" value={draft.issn || draft.isbn || ''} onChange={(e) => patch({ issn: e.target.value })} />
              </label>
              <label className="span2" hidden={!show("Resumo", draft.abstract)}>
                <span>
                  Resumo {draft.abstractSource && <em>{sourceLabel(draft.abstractSource)}</em>}
                </span>
                <textarea
                  className="input textarea"
                  rows={5}
                  value={draft.abstract ?? ''}
                  
                  onChange={(e) => patch({ abstract: e.target.value, abstractSource: 'manual' })}
                />
              </label>
              <div className="span2 tf-row">
                <TagField
                  field="kw"
                  label="Palavras-chave"
                  icon="tag"
                  values={textToKeywords(kwText)}
                  onChange={(v) => { setKwText(keywordsToText(v)); setDirty(true); }}
                  onToggleFilter={onToggleFilter}
                  isFilterActive={isFilterActive}
                />
              </div>
              {(draft.institutions?.length ?? 0) > 0 && (
                <div className="span2 tf-row">
                  <TagField
                    field="ies"
                    label="IES"
                    icon="building"
                    values={draft.institutions ?? []}
                    onChange={(v) => patch({ institutions: v })}
                    onToggleFilter={onToggleFilter}
                    isFilterActive={isFilterActive}
                  />
                </div>
              )}
              {(draft.countries?.length ?? 0) > 0 && (
                <div className="span2 tf-row">
                  <TagField
                    field="pais"
                    label="País"
                    icon="globe"
                    values={draft.countries ?? []}
                    display={(c) => countryName(c) || c}
                    onChange={(v) => patch({ countries: v })}
                    onToggleFilter={onToggleFilter}
                    isFilterActive={isFilterActive}
                  />
                </div>
              )}
              {missingFields.length > 0 && (
                <div className="span2 add-fields">
                  {missingFields.map((n) => (
                    <button type="button" key={n} className="add-field" onClick={() => setRevealed((r) => [...r, n])}>
                      <Icon name="plus" size={11} /> {n}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          </details>
        )}
        {(
          <div className="d-pane" role="tabpanel" id="dpane-ficha" aria-labelledby="dtab-ficha">


            <details className="d-fold" open={tags.length > 0}>
              <summary><Icon name="tag" size={14} /> Tags</summary>
              <div className="d-fold-body">
              <div className="tag-edit">
                <div className="tag-chips">
                  {tags.map((t) => (
                    <span className={'tag-chip tag-c' + tagColorIndex(t)} key={t}>
                      {t}
                      <button
                        type="button"
                        aria-label={`Remover tag ${t}`}
                        onClick={() => {
                          setTagsText(keywordsToText(tags.filter((x) => x !== t)));
                          setDirty(true);
                        }}
                      >
                        <Icon name="x" size={10} />
                      </button>
                    </span>
                  ))}
                  <input
                    className="tag-input"
                    placeholder="+ tag"
                    aria-label="Adicionar tag"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ',' || e.key === ';') {
                        e.preventDefault();
                        addTag((e.target as HTMLInputElement).value);
                        (e.target as HTMLInputElement).value = '';
                      }
                    }}
                    onBlur={(e) => {
                      if (e.target.value.trim()) {
                        addTag(e.target.value);
                        e.target.value = '';
                      }
                    }}
                  />
                </div>
              </div>

              </div>
            </details>
          </div>
        )}

        {(
          <div className="d-pane" role="tabpanel" id="dpane-notas" aria-labelledby="dtab-notas">

            <details className="d-fold" open={Boolean(draft.notes?.trim())}>
              <summary><Icon name="paste" size={14} /> Notas</summary>
              <textarea
                className="input textarea"
                rows={4}
                value={draft.notes ?? ''}
                onChange={(e) => patch({ notes: e.target.value })}
                aria-label="Notas"
              />
            </details>
          </div>
        )}

        {(enriched || references.length > 0 || draft.attachments.length > 0) && (
          <details className="d-fold" open={!enriched}>
            <summary><Icon name="list" size={14} /> Referências <em className="count">{references.length}</em></summary>
          <div className="d-pane" role="tabpanel" id="dpane-bibliometria" aria-labelledby="dtab-bibliometria">
            <div className="sec-meta icon-only">
              {onExtractRefs && draft.attachments.length > 0 && (
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => void onExtractRefs(item)}
                  disabled={busy || saving}
                  title="Ler as referências do PDF"
                  aria-label="Ler as referências do PDF"
                >
                  <Icon name="doclist" size={15} />
                </button>
              )}
              <button
                type="button"
                className="icon-btn"
                onClick={handleEnrich}
                disabled={busy || enriching || saving}
                title={enriched ? `Atualizar metadados (última vez em ${new Date(item.enrichedAt as string).toLocaleDateString('pt-BR')})` : 'Buscar metadados'}
                aria-label="Buscar metadados"
              >
                <Icon name="refresh" size={15} />
              </button>
            </div>

            {(keywordsPlus.length > 0 ||
              concepts.length > 0 ||
              (draft.subjects?.length ?? 0) > 0 ||
              (draft.topics?.length ?? 0) > 0 ||
              (draft.countries?.length ?? 0) > 0 ||
              (draft.institutions?.length ?? 0) > 0 ||
              (draft.affiliations?.length ?? 0) > 0) ? (
              <section className="d-card d-stack">
                <h4 className="d-card-title">Classificação</h4>
                {keywordsPlus.length > 0 && (
                  <div className="kv-block">
                    <div className="mini-label">Palavras-chave indexadas <em>MeSH</em></div>
                    <div className="chips">
                      {keywordsPlus.map((k) => (
                        <span className="chip" key={k}>{k}</span>
                      ))}
                    </div>
                  </div>
                )}

                {concepts.length > 0 && (
                  <div className="kv-block">
                    <div className="mini-label">Conceitos</div>
                    <div className="chips">
                      {concepts.map((c) => (
                        <span className="chip soft" key={c.name} title={c.score != null ? `score ${c.score.toFixed(2)}` : undefined}>{c.name}</span>
                      ))}
                    </div>
                  </div>
                )}

                {(draft.subjects?.length ?? 0) > 0 && (
                  <div className="kv"><b>Áreas</b><span>{draft.subjects!.join(' · ')}</span></div>
                )}
                {(draft.topics?.length ?? 0) > 0 && (
                  <div className="kv"><b>Tópicos</b><span>{draft.topics!.join(' · ')}</span></div>
                )}
                {(draft.countries?.length ?? 0) > 0 && (
                  <div className="kv"><b>Países</b><span>{uniqueStrings(draft.countries!.map(countryName).filter(Boolean)).join(' · ')}</span></div>
                )}
                {(draft.institutions?.length ?? 0) > 0 && (
                  <div className="kv"><b>IES</b><span>{draft.institutions!.join('; ')}</span></div>
                )}
                {(draft.affiliations?.length ?? 0) > 0 && (
                  <details className="sub-det">
                    <summary>Vínculos institucionais ({draft.affiliations!.length})</summary>
                    <ul className="ref-list">
                      {draft.affiliations!.map((a, i) => (
                        <li key={i}>{a}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </section>
            ) : null}

            <section className="d-card d-stack">
              {references.length ? (
                <>
                  <RefList
                    refs={references}
                    pages={draft.refPages}
                    onChange={(refs, pages) => patch({ references: refs, refPages: pages })}
                    onLocate={(i) => {
                      const att = draft.attachments[0];
                      if (att) onOpenAttachment(item, att, draft.refPages?.[i] || undefined, references[i]);
                    }}
                  />
                </>
              ) : null}
              {draft.referencedWorks?.length > 0 && (
                <details className="sub-det subtle">
                  <summary>Detalhes técnicos</summary>
                  
                </details>
              )}
            </section>
          </div>
          </details>
        )}

        {draft.attachments.length === 0 && (
          <div className="pdf-find">
            {onFindPdf && (
              <button type="button" className="pill" onClick={() => onFindPdf(item)} title="Procurar uma cópia aberta do artigo">
                <Icon name="search" size={13} /> Buscar PDF
              </button>
            )}
            <button type="button" className="pill" onClick={onOpenAddPdf} title="Anexar um PDF do computador">
              <Icon name="plus" size={13} /> Anexar
            </button>
          </div>
        )}

        {draft.attachments.length > 0 && (
          <details className="d-fold" open>
            <summary><Icon name="file" size={14} /> PDFs{draft.attachments.length > 0 ? ` (${draft.attachments.length})` : ''}</summary>
          <div className="d-pane" role="tabpanel" id="dpane-anexos" aria-labelledby="dtab-anexos">
            {draft.attachments.length === 0 ? (
              <div className="att-empty">
                <span>Nenhum PDF anexado.</span>
                <button type="button" className="btn sm" onClick={onOpenAddPdf}>Enviar PDF</button>
              </div>
            ) : (
              <div className="att-list">
                {draft.attachments.map((a) => {
                  const annCount = (draft.annotations ?? []).filter((x) => x.attachmentId === a.id).length;
                  const canOpen = Boolean(a.fileId);
                  return (
                    <div className="att-row" key={a.id}>
                      <Icon name="file" size={15} />
                      {canOpen ? (
                        <button type="button" className="att-name att-open" onClick={() => onOpenAttachment(item, a)} title="Abrir PDF e fazer marcações">
                          {a.name}
                        </button>
                      ) : (
                        <span className="att-name" title={a.name}>{a.name}</span>
                      )}
                      <span className="att-meta">
                        {a.size ? formatBytes(a.size) : ''}
                        {annCount > 0 ? ` · ${annCount} marcação(ões)` : ''}
                      </span>
                      {canOpen ? (
                        <button type="button" className="btn primary sm" onClick={() => onOpenAttachment(item, a)} aria-label={`Abrir PDF ${a.name}`}>
                          Abrir PDF
                        </button>
                      ) : (
                        <span className="att-local" title="PDF sem bytes neste navegador: remova e envie de novo">PDF indisponível</span>
                      )}
                      {a.webViewLink && (
                        <a className="icon-btn" href={a.webViewLink} target="_blank" rel="noreferrer" title="Abrir no GitHub" aria-label="Abrir no GitHub">
                          <Icon name="external" size={14} />
                        </a>
                      )}
                      <button type="button" className="icon-btn danger" onClick={() => onRemoveAttachment(item, a)} title="Remover anexo" aria-label="Remover anexo" disabled={saving || enriching}>
                        <Icon name="trash" size={14} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
                      </div>
          </details>
        )}

      </div>

      <div className="d-foot">
        {dirty ? (
          <div className="save-bar">
            <span><i className="dot ochre" /> Alterações não salvas</span>
            <div>
              <button type="button" className="btn sm" onClick={discard} disabled={saving}>Descartar</button>
              <button type="button" className="btn primary sm" onClick={handleSave} disabled={saving}>
                {saving ? 'Salvando…' : 'Salvar'}
              </button>
            </div>
          </div>
        ) : (
          <span className="saved-note">Salvo às {savedTime(item.modified) || '—'}</span>
        )}
      </div>
    </aside>
  );
}
