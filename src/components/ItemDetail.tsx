import { useEffect, useId, useRef, useState } from 'react';
import type { Attachment, Author, Item, ItemType } from '../types';
import {
  CITATION_STYLES,
  bibtexForItem,
  citationFor,
  citationKeyFor,
  citationStyleLabel,
  copyText,
  risForItem,
  type CitationStyle,
} from '../lib/citations';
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
import {
  authorLabel,
  preserveAuthorDetails,
  renameLibraryValue,
  renameListValue,
  type RenameKind,
} from '../lib/tags';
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

type FieldKey = 'source' | 'volume' | 'issue' | 'pages' | 'publisher' | 'issn' | 'isbn';

/** Campos de publicação que cada tipo de item mostra por padrão (como o esquema do Zotero). Campos com valor nunca somem. */
const TYPE_FIELDS: Record<ItemType, FieldKey[]> = {
  journalArticle: ['source', 'volume', 'issue', 'pages', 'issn'],
  book: ['publisher', 'isbn', 'pages'],
  bookSection: ['source', 'publisher', 'pages', 'isbn'],
  conferencePaper: ['source', 'publisher', 'pages'],
  thesis: ['publisher', 'pages'],
  report: ['publisher', 'pages'],
  preprint: ['publisher', 'pages'],
  webpage: ['publisher'],
  other: ['source', 'volume', 'issue', 'pages', 'publisher', 'issn', 'isbn'],
};

const SOURCE_LABEL: Record<ItemType, string> = {
  journalArticle: 'Periódico',
  book: 'Coleção / série',
  bookSection: 'Livro',
  conferencePaper: 'Anais do evento',
  thesis: 'Fonte',
  report: 'Fonte',
  preprint: 'Fonte',
  webpage: 'Fonte',
  other: 'Fonte',
};

function publisherLabel(type: ItemType): string {
  if (type === 'thesis' || type === 'report') return 'Instituição';
  if (type === 'preprint') return 'Repositório';
  if (type === 'webpage') return 'Site';
  return 'Editora';
}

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
  display?: (v: string) => string;
  onToggleFilter?: (field: string, value: string) => void;
  isFilterActive?: (field: string, value: string) => boolean;
  editable?: boolean;
  /** Separadores aceitos ao digitar/colar valores. O padrão preserva vírgulas (ex.: "Sobrenome, Nome"). */
  splitPattern?: RegExp;
  /** Sugestões exibidas no datalist (ex.: pastas existentes). */
  suggestions?: string[];
  /** Dentro de uma seção que já tem título (ex.: Pastas), não repete o rótulo. */
  hideLabel?: boolean;
  /** Quando definido, cada chip pode ser renomeado em toda a biblioteca. */
  onRename?: (from: string, to: string) => void;
  /** Texto do campo vazio (padrão "+"). */
  placeholder?: string;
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
              <button type="button" className="ref-text" onClick={() => pg(i) && onLocate(i)} title={pg(i) ? `${r}\nVer na página ${pg(i)}` : r}>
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

function TagField({
  values,
  onChange,
  field,
  label,
  display,
  onToggleFilter,
  isFilterActive,
  editable = true,
  splitPattern = /[;\n]+/,
  suggestions,
  hideLabel = false,
  onRename,
  placeholder = '+',
}: TagFieldProps) {
  const [text, setText] = useState('');
  const [renaming, setRenaming] = useState<{ old: string; value: string } | null>(null);
  const cancelRenameRef = useRef(false);
  const listId = useId();
  const commit = () => {
    const parts = text.split(splitPattern).map((x) => x.trim()).filter(Boolean);
    if (parts.length) onChange(uniqueStrings([...values, ...parts]));
    setText('');
  };
  const startRename = (v: string) => {
    cancelRenameRef.current = false;
    setRenaming({ old: v, value: display ? display(v) : v });
  };
  const commitRename = () => {
    const cur = renaming;
    setRenaming(null);
    if (!cur) return;
    if (cancelRenameRef.current) {
      cancelRenameRef.current = false;
      return;
    }
    const next = cur.value.replace(/\s+/g, ' ').trim();
    if (!next || next === cur.old) return;
    onRename?.(cur.old, next);
  };
  const commaSplits = splitPattern.source.includes(',');
  return (
    <div className={'tagfield' + (hideLabel ? ' no-label' : '')}>
      {!hideLabel && <span className="tagfield-label" title={label}>{label}</span>}
      <div className="tagfield-chips">
        {values.map((v) => {
          const on = isFilterActive?.(field, v);
          if (renaming?.old === v) {
            return (
              <span className="tchip editing" key={v}>
                <input
                  className="tchip-input"
                  autoFocus
                  value={renaming.value}
                  aria-label={`Novo nome para ${v}`}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => setRenaming({ old: v, value: e.target.value })}
                  onBlur={commitRename}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      e.currentTarget.blur();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      cancelRenameRef.current = true;
                      setRenaming(null);
                    }
                  }}
                />
              </span>
            );
          }
          return (
            <span className={'tchip' + (on ? ' on' : '')} key={v}>
              <button
                type="button"
                className="tchip-label"
                title={on ? 'Remover filtro' : onToggleFilter ? 'Filtrar a biblioteca' : display ? display(v) : v}
                onClick={() => onToggleFilter?.(field, v)}
                onDoubleClick={() => onRename && startRename(v)}
              >
                {display ? display(v) : v}
              </button>
              {editable && onRename && (
                <button
                  type="button"
                  className="tchip-edit"
                  aria-label={`Renomear ${v}`}
                  title="Renomear em toda a biblioteca"
                  onClick={() => startRename(v)}
                >
                  <Icon name="edit" size={10} />
                </button>
              )}
              {editable && (
                <button type="button" className="tchip-x" aria-label={`Remover ${v}`} title={`Remover ${v}`} onClick={() => onChange(values.filter((x) => x !== v))}>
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
            placeholder={placeholder}
            aria-label={label}
            list={suggestions?.length ? listId : undefined}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ';' || (commaSplits && e.key === ',')) {
                e.preventDefault();
                commit();
              } else if (e.key === 'Backspace' && !text && values.length) onChange(values.slice(0, -1));
            }}
            onBlur={commit}
          />
        )}
        {suggestions && suggestions.length > 0 && (
          <datalist id={listId}>
            {suggestions.map((s) => <option key={s} value={s} />)}
          </datalist>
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
  /** Abre o formulário completo de metadados (estilo “Edit metadata” do Paperpile). */
  onEditMetadata?: (item: Item) => void;
  onOpenAddPdf: () => void;
  onFindPdf?: (item: Item) => void;
  /** Lê a lista de referências do PDF anexado. */
  onExtractRefs?: (item: Item) => Promise<void>;
  /** Leitura de referências em andamento (mostra progresso e evita repetir o clique). */
  extractingRefs?: boolean;
  onToggleFilter?: (field: string, value: string) => void;
  onResolveMatch?: (item: Item, accept: boolean) => void;
  isFilterActive?: (field: string, value: string) => boolean;
  onBack?: () => void;
  /** Dentro do leitor de PDF: sem navegação entre itens nem botão de fechar. */
  embedded?: boolean;
  folders?: string[];
  onToast?: (kind: 'success' | 'error' | 'info', text: string) => void;
  /** Renomeia autor/palavra-chave/tag/IES/país em toda a biblioteca. */
  onRenameValue?: (kind: RenameKind, from: string, to: string) => void;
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
  onEditMetadata,
  onOpenAddPdf,
  onFindPdf,
  onExtractRefs,
  extractingRefs = false,
  onToggleFilter,
  isFilterActive,
  onResolveMatch,
  onBack,
  embedded = false,
  folders = [],
  onToast,
  onRenameValue,
  hasPrev = false,
  hasNext = false,
  onPrev,
  onNext,
}: ItemDetailProps) {
  const [draft, setDraft] = useState<Item | null>(item);
  const [authorsText, setAuthorsText] = useState('');
  const [kwText, setKwText] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [renamingTag, setRenamingTag] = useState<{ old: string; value: string } | null>(null);
  const cancelTagRenameRef = useRef(false);
  const [enriching, setEnriching] = useState(false);
  const [citeStyle, setCiteStyle] = useState<CitationStyle>(() => {
    try {
      const saved = localStorage.getItem('lsd_citation_style');
      if (saved && CITATION_STYLES.some((s) => s.id === saved)) return saved as CitationStyle;
    } catch {
      // localStorage indisponível: mantém o padrão
    }
    return 'abnt';
  });
  const scrollRef = useRef<HTMLDivElement>(null);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const savingRef = useRef(false);
  const queueRef = useRef(false);
  const resetRef = useRef(resetToken);
  const copyMenuRef = useRef<HTMLDetailsElement>(null);
  const abstractFoldRef = useRef<HTMLDetailsElement>(null);
  const notesFoldRef = useRef<HTMLDetailsElement>(null);
  const foldersFoldRef = useRef<HTMLDetailsElement>(null);
  const tagsFoldRef = useRef<HTMLDetailsElement>(null);
  const latestRef = useRef({ draft, authorsText, kwText, tagsText });
  latestRef.current = { draft, authorsText, kwText, tagsText };
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [item?.id]);

  useEffect(() => {
    const externalReset = resetRef.current !== resetToken;
    resetRef.current = resetToken;
    const current = latestRef.current.draft;
    // Ao trocar de item com edição pendente, salva o rascunho anterior antes de descartá-lo.
    if (item?.id !== current?.id && dirtyRef.current) {
      void saveRef.current();
    }
    // Marcações salvas no leitor de PDF não descartam um rascunho em edição.
    // Um recarregamento explícito do GitHub (resetToken) descarta o rascunho.
    if (!externalReset && item && current && current.id === item.id && dirtyRef.current) {
      setDraft((d) => (d ? { ...d, annotations: item.annotations ?? [] } : d));
      return;
    }
    setDraft(item);
    setAuthorsText(item ? authorsToText(item.authors) : '');
    setKwText(item ? keywordsToText(item.keywords) : '');
    setTagsText(item ? keywordsToText(item.tags) : '');
    dirtyRef.current = false;
    setDirty(false);
  }, [item?.id, item?.modified, resetToken]);

  function buildFinalFrom(d: Item, aText: string, kText: string, tText: string): Item {
    return {
      ...d,
      title: cleanText(d.title),
      authors: preserveAuthorDetails(textToAuthors(aText), d.authors ?? []),
      keywords: textToKeywords(kText),
      tags: textToKeywords(tText),
      annotations: d.annotations ?? [],
      modified: nowIso(),
    };
  }

  /**
   * Salva o rascunho atual. Se uma gravação já estiver em andamento, marca para repetir depois;
   * se o usuário continuou editando durante a gravação, salva de novo sem perder a última alteração.
   */
  async function performSave(): Promise<boolean> {
    const snap = latestRef.current;
    if (!dirtyRef.current || !snap.draft) return true;
    if (savingRef.current) {
      queueRef.current = true;
      return false;
    }
    savingRef.current = true;
    setSaving(true);
    let ok = false;
    try {
      ok = await onSaveRef.current(buildFinalFrom(snap.draft, snap.authorsText, snap.kwText, snap.tagsText));
    } catch {
      ok = false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
    let unchanged = false;
    if (ok) {
      const cur = latestRef.current;
      unchanged =
        cur.draft === snap.draft &&
        cur.authorsText === snap.authorsText &&
        cur.kwText === snap.kwText &&
        cur.tagsText === snap.tagsText;
      if (unchanged && !queueRef.current) {
        dirtyRef.current = false;
        setDirty(false);
      }
    }
    const again = queueRef.current || (ok && dirtyRef.current && !unchanged);
    queueRef.current = false;
    if (again && dirtyRef.current) return performSave();
    return ok;
  }

  /* Salva sozinho, pouco depois da última alteração (sem botão Salvar). */
  const saveRef = useRef<() => Promise<boolean>>(async () => false);
  saveRef.current = performSave;

  useEffect(() => {
    if (!dirty) return;
    const t = window.setTimeout(() => void saveRef.current(), 900);
    return () => window.clearTimeout(t);
  }, [dirty, draft, authorsText, kwText, tagsText]);

  // Ao fechar o painel/leitor com edição pendente, grava imediatamente.
  const flushRef = useRef<() => void>(() => {});
  flushRef.current = () => {
    if (dirtyRef.current && latestRef.current.draft) void saveRef.current();
  };
  useEffect(() => () => flushRef.current(), []);

  if (!item || !draft) {
    return (
      <aside className="detail empty-detail">
        <div className="empty-detail-inner">
          <div className="empty-mark"><Icon name="book" size={20} /></div>
        </div>
      </aside>
    );
  }

  /** Abre a seção e foca o primeiro campo editável (usado pelos botões “+” dos títulos). */
  function quickAdd(ref: { current: HTMLDetailsElement | null }, selector = 'textarea, input') {
    const el = ref.current;
    if (!el) return;
    el.open = true;
    window.setTimeout(() => el.querySelector<HTMLElement>(selector)?.focus(), 30);
  }

  function touch() {
    dirtyRef.current = true;
    setDirty(true);
  }

  function patch(p: Partial<Item>) {
    setDraft((d) => (d ? { ...d, ...p } : d));
    touch();
  }

  async function handleEnrich() {
    if (enriching || busy) return;
    setEnriching(true);
    try {
      if (dirtyRef.current) {
        const ok = await performSave();
        if (!ok && dirtyRef.current) return;
      }
      const cur = latestRef.current;
      if (!cur.draft) return;
      await onEnrich(buildFinalFrom(cur.draft, cur.authorsText, cur.kwText, cur.tagsText));
    } finally {
      setEnriching(false);
    }
  }

  async function handleExtractRefs() {
    if (!onExtractRefs || !item) return;
    if (dirtyRef.current) {
      const ok = await performSave();
      if (!ok && dirtyRef.current) return;
    }
    await onExtractRefs(item);
  }

  const savedItem = item;

  function discard() {
    setDraft(savedItem);
    setAuthorsText(authorsToText(savedItem.authors));
    setKwText(keywordsToText(savedItem.keywords));
    setTagsText(keywordsToText(savedItem.tags));
    dirtyRef.current = false;
    setDirty(false);
  }

  const enriched = Boolean(item.enrichedAt);
  const liveAuthors = preserveAuthorDetails(textToAuthors(authorsText), draft.authors ?? []);
  const tags = textToKeywords(tagsText);
  const isImportant = tags.includes('importante');
  function toggleImportantDraft() {
    const next = isImportant ? tags.filter((t) => t !== 'importante') : [...tags, 'importante'];
    setTagsText(keywordsToText(next));
    touch();
  }
  const year = draft.year;
  const references = draft.references ?? [];
  const displayTitle = draft.title || 'Sem título';
  const notesCount = (draft.notes ?? '').trim() ? 1 : 0;
  const collectionsCount = draft.collections?.length ?? 0;
  const fieldValues: Record<FieldKey, string | undefined> = {
    source: draft.source,
    volume: draft.volume,
    issue: draft.issue,
    pages: draft.pages,
    publisher: draft.publisher,
    issn: draft.issn,
    isbn: draft.isbn,
  };
  const visibleField = (k: FieldKey) => TYPE_FIELDS[draft.itemType].includes(k) || Boolean(fieldValues[k]?.trim());

  function addTag(raw: string) {
    const parts = raw.split(/[;,\n]+/).map((s) => s.trim().replace(/^#/, '')).filter(Boolean);
    if (!parts.length) return;
    const next = uniqueStrings([...textToKeywords(tagsText), ...parts]);
    setTagsText(keywordsToText(next));
    touch();
  }

  function renameAuthorTag(from: string, to: string) {
    if (!draft) return;
    const target = cleanText(to);
    if (!target || target === from) return;
    const before = preserveAuthorDetails(textToAuthors(authorsText), draft.authors ?? []);
    const renamed = renameLibraryValue([{ ...draft, authors: before }], 'author', from, target)[0];
    const authors = renamed.authors ?? before;
    setAuthorsText(authorsToText(authors));
    patch({ authors });
    onRenameValue?.('author', from, target);
  }

  function renameKeywordTag(from: string, to: string) {
    const target = cleanText(to);
    if (!target || target === from) return;
    const res = renameListValue(textToKeywords(kwText), from, target);
    if (!res.changed) return;
    setKwText(keywordsToText(res.list));
    onRenameValue?.('keyword', from, target);
    touch();
  }

  function renameTagChip(from: string, to: string) {
    const target = cleanText(to);
    if (!target || target === from) return;
    const res = renameListValue(textToKeywords(tagsText), from, target);
    if (!res.changed) return;
    setTagsText(keywordsToText(res.list));
    onRenameValue?.('tag', from, target);
    touch();
  }

  function commitTagRename() {
    const cur = renamingTag;
    setRenamingTag(null);
    if (!cur) return;
    if (cancelTagRenameRef.current) {
      cancelTagRenameRef.current = false;
      return;
    }
    const next = cur.value.replace(/\s+/g, ' ').trim();
    if (next && next !== cur.old) renameTagChip(cur.old, next);
  }

  function renameMeta(kind: 'institution' | 'country', from: string, to: string) {
    if (!draft) return;
    const target = cleanText(to);
    if (!target || target === from) return;
    const before = { ...draft, authors: preserveAuthorDetails(textToAuthors(authorsText), draft.authors ?? []) };
    const next = renameLibraryValue([before], kind, from, target)[0];
    setDraft((d) => (d ? { ...d, institutions: next.institutions, countries: next.countries, authors: next.authors } : d));
    onRenameValue?.(kind, from, target);
    touch();
  }

  /** Edita IES ou país de um autor específico (mantém os demais campos do autor). */
  function setAuthorMeta(index: number, p: Partial<Author>) {
    if (!draft) return;
    const base = preserveAuthorDetails(textToAuthors(authorsText), draft.authors ?? []);
    patch({ authors: base.map((a, i) => (i === index ? { ...a, ...p } : a)) });
  }

  function changeCiteStyle(next: CitationStyle) {
    setCiteStyle(next);
    try {
      localStorage.setItem('lsd_citation_style', next);
    } catch {
      // sem persistência: só nesta sessão
    }
  }

  async function copyItem(kind: 'citation' | 'bibtex' | 'ris' | 'key' | 'doi') {
    if (!draft) return;
    const final = buildFinalFrom(draft, authorsText, kwText, tagsText);
    let text = '';
    let label = '';
    if (kind === 'citation') {
      text = citationFor(final, citeStyle);
      label = `Citação ${citationStyleLabel(citeStyle)}`;
    } else if (kind === 'bibtex') {
      text = bibtexForItem(final);
      label = 'BibTeX';
    } else if (kind === 'ris') {
      text = risForItem(final);
      label = 'RIS';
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
    const done = label.startsWith('Citação') ? `${label} copiada.` : `${label} copiado.`;
    onToast?.(ok ? 'success' : 'error', ok ? done : `Não foi possível copiar ${label}.`);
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
                  <button type="button" onClick={() => void copyItem('citation')}>
                    <Icon name="quote" size={13} /> Citação {citationStyleLabel(citeStyle)}
                  </button>
                  <button type="button" onClick={() => void copyItem('bibtex')}>
                    <span className="mp-tok">@</span> BibTeX
                  </button>
                  <button type="button" onClick={() => void copyItem('ris')}>
                    <span className="mp-tok">RIS</span> RIS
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
            {liveAuthors.length > 0 && <span>{liveAuthors.slice(0, 6).map((a) => formatAuthorFull(a)).join('; ')}</span>}
            {liveAuthors.length > 6 && <span> +{liveAuthors.length - 6}</span>}
            {(year || draft.source) && (
              <span className="d-source">
                {year ? ` ${year}` : ''}
                {year && draft.source ? ' · ' : ' '}
                {draft.source ? <i>{draft.source}</i> : null}
              </span>
            )}
            {draft.citedByCount != null && (
              <span className="d-cites" title="Número de citações do documento (OpenAlex/Crossref)">
                <Icon name="quote" size={12} /> {draft.citedByCount} {draft.citedByCount === 1 ? 'citação' : 'citações'}
              </span>
            )}
          </div>
          <div className="cite-bar" role="group" aria-label="Copiar referência">
            <select
              className="cite-style"
              aria-label="Estilo de citação"
              title="Estilo de citação"
              value={citeStyle}
              onChange={(e) => changeCiteStyle(e.target.value as CitationStyle)}
            >
              {CITATION_STYLES.map((s) => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </select>
            <button
              type="button"
              className="btn sm"
              onClick={() => void copyItem('citation')}
              title={`Copiar referência no estilo ${citationStyleLabel(citeStyle)}`}
            >
              <Icon name="copy" size={12} /> Copiar citação
            </button>
            <button type="button" className="btn sm" onClick={() => void copyItem('bibtex')} title="Copiar entrada BibTeX">
              BibTeX
            </button>
            <button type="button" className="btn sm" onClick={() => void copyItem('ris')} title="Copiar registro RIS">
              RIS
            </button>
          </div>
          {onEditMetadata && (
            <div className="d-edit-row">
              <button
                type="button"
                className="btn sm d-edit-meta"
                onClick={() => onEditMetadata(buildFinalFrom(draft, authorsText, kwText, tagsText))}
                title="Abrir formulário completo de metadados (tipo, título, autores, periódico, DOI, tags…)"
              >
                <Icon name="edit" size={12} /> Editar metadados
              </button>
            </div>
          )}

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
          <div className="d-pane">
            <div className="form-grid">
              <div className="span2 tf-row">
                <TagField
                  field="autor"
                  label="Autores"
                  values={liveAuthors.map(authorLabel)}
                  onChange={(v) => { setAuthorsText(v.join('\n')); touch(); }}
                  onToggleFilter={onToggleFilter}
                  isFilterActive={isFilterActive}
                  onRename={renameAuthorTag}
                />
              </div>
              {liveAuthors.length > 0 && (
                <div className="span2 author-meta" aria-label="IES e país por autor">
                  {liveAuthors.map((a, idx) => {
                    const label = authorLabel(a);
                    return (
                      <div className="am-row" key={`${label}-${idx}`}>
                        <div className="am-name" title={label}>{label}</div>
                        <div className="am-fields">
                          <div className="am-field">
                            <span className="am-lbl">IES</span>
                            <TagField
                              field="ies"
                              label={`IES de ${label}`}
                              hideLabel
                              placeholder="+ IES"
                              values={a.institutions ?? []}
                              onChange={(v) => setAuthorMeta(idx, { institutions: v })}
                              onToggleFilter={onToggleFilter}
                              isFilterActive={isFilterActive}
                            />
                          </div>
                          <div className="am-field">
                            <span className="am-lbl">País</span>
                            <TagField
                              field="pais"
                              label={`País de ${label}`}
                              hideLabel
                              placeholder="+ país"
                              values={a.countries ?? []}
                              display={(c) => countryName(c) || c}
                              onChange={(v) => setAuthorMeta(idx, { countries: v })}
                              onToggleFilter={onToggleFilter}
                              isFilterActive={isFilterActive}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              <label>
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
              <label>
                <span>DOI</span>
                <input className="input mono" value={draft.doi ?? ''} title={draft.doi ?? ''} onChange={(e) => patch({ doi: e.target.value })} />
              </label>
              {visibleField('source') && (
                <label className="span2">
                  <span>{SOURCE_LABEL[draft.itemType]}</span>
                  <input className="input" value={draft.source ?? ''} title={draft.source ?? ''} onChange={(e) => patch({ source: e.target.value })} />
                </label>
              )}
              {visibleField('volume') && (
                <label>
                  <span>Volume</span>
                  <input className="input" value={draft.volume ?? ''} onChange={(e) => patch({ volume: e.target.value })} />
                </label>
              )}
              {visibleField('issue') && (
                <label>
                  <span>Número</span>
                  <input className="input" value={draft.issue ?? ''} onChange={(e) => patch({ issue: e.target.value })} />
                </label>
              )}
              {visibleField('pages') && (
                <label>
                  <span>Páginas</span>
                  <input className="input" value={draft.pages ?? ''} onChange={(e) => patch({ pages: e.target.value })} />
                </label>
              )}
              <label>
                <span>Idioma</span>
                <input className="input" value={draft.language ?? ''} onChange={(e) => patch({ language: e.target.value })} />
              </label>
              {visibleField('publisher') && (
                <label>
                  <span>{publisherLabel(draft.itemType)}</span>
                  <input className="input" value={draft.publisher ?? ''} title={draft.publisher ?? ''} onChange={(e) => patch({ publisher: e.target.value })} />
                </label>
              )}
              {visibleField('issn') && (
                <label>
                  <span>ISSN</span>
                  <input className="input" value={draft.issn ?? ''} onChange={(e) => patch({ issn: e.target.value })} />
                </label>
              )}
              {visibleField('isbn') && (
                <label>
                  <span>ISBN</span>
                  <input className="input" value={draft.isbn ?? ''} onChange={(e) => patch({ isbn: e.target.value })} />
                </label>
              )}
              <label className="span2">
                <span>URL</span>
                <input className="input" value={draft.url ?? ''} title={draft.url ?? ''} onChange={(e) => patch({ url: e.target.value })} />
              </label>
              <div className="divider-label">Classificação</div>
              <div className="span2 tf-row">
                <TagField
                  field="kw"
                  label="Palavras-chave"
                  values={textToKeywords(kwText)}
                  onChange={(v) => { setKwText(keywordsToText(v)); touch(); }}
                  onToggleFilter={onToggleFilter}
                  isFilterActive={isFilterActive}
                  splitPattern={/[;,\n]+/}
                  onRename={renameKeywordTag}
                />
              </div>
              {(draft.institutions?.length ?? 0) > 0 && (
                <div className="span2 tf-row">
                  <TagField
                    field="ies"
                    label="IES"
                    values={draft.institutions ?? []}
                    onChange={(v) => patch({ institutions: v })}
                    onToggleFilter={onToggleFilter}
                    isFilterActive={isFilterActive}
                    onRename={(from, to) => renameMeta('institution', from, to)}
                  />
                </div>
              )}
              {(draft.countries?.length ?? 0) > 0 && (
                <div className="span2 tf-row">
                  <TagField
                    field="pais"
                    label="País"
                    values={draft.countries ?? []}
                    display={(c) => countryName(c) || c}
                    onChange={(v) => patch({ countries: v })}
                    onToggleFilter={onToggleFilter}
                    isFilterActive={isFilterActive}
                    onRename={(from, to) => renameMeta('country', from, to)}
                  />
                </div>
              )}
              {(draft.keywordsPlus?.length ?? 0) > 0 && (
                <div className="span2 tf-row">
                  <TagField
                    field="kwp"
                    label="Palavras-chave indexadas"
                    values={draft.keywordsPlus ?? []}
                    onChange={(v) => patch({ keywordsPlus: v })}
                    splitPattern={/[;,\n]+/}
                  />
                </div>
              )}
              {(draft.subjects?.length ?? 0) > 0 && (
                <div className="span2 tf-row">
                  <TagField
                    field="areas"
                    label="Áreas"
                    values={draft.subjects ?? []}
                    onChange={(v) => patch({ subjects: v })}
                  />
                </div>
              )}
              {(draft.topics?.length ?? 0) > 0 && (
                <div className="span2 tf-row">
                  <TagField
                    field="topicos"
                    label="Tópicos"
                    values={draft.topics ?? []}
                    onChange={(v) => patch({ topics: v })}
                  />
                </div>
              )}
              {(draft.concepts?.length ?? 0) > 0 && (
                <div className="span2 tf-row">
                  <TagField
                    field="conceitos"
                    label="Conceitos"
                    values={(draft.concepts ?? []).map((c) => c.name)}
                    onChange={(names) => {
                      const prev = new Map((draft.concepts ?? []).map((c) => [c.name, c]));
                      patch({ concepts: names.map((name) => prev.get(name) ?? { name }) });
                    }}
                    splitPattern={/[;,\n]+/}
                  />
                </div>
              )}
              {(draft.affiliations?.length ?? 0) > 0 && (
                <div className="span2 tf-row">
                  <TagField
                    field="vinculos"
                    label="Vínculos"
                    values={draft.affiliations ?? []}
                    onChange={(v) => patch({ affiliations: v })}
                    splitPattern={/\n+/}
                  />
                </div>
              )}
            </div>
            <div className="d-meta-actions">
              <button
                type="button"
                className="btn sm"
                onClick={() => void handleEnrich()}
                disabled={busy || enriching || saving}
                title={enriched ? `Atualizar metadados (última vez em ${new Date(item.enrichedAt as string).toLocaleDateString('pt-BR')})` : 'Buscar metadados via Crossref, Europe PMC e OpenAlex'}
              >
                <Icon name="refresh" size={14} /> {enriched ? 'Atualizar metadados' : 'Buscar metadados'}
              </button>
            </div>
          </div>
          </details>
        )}

        <details className="d-fold d-abstract" ref={abstractFoldRef} open={Boolean(draft.abstract?.trim())}>
          <summary className="has-add">
            <Icon name="quote" size={14} /> Resumo
            {draft.abstractSource && <em className="src-tag">{sourceLabel(draft.abstractSource)}</em>}
            <button
              type="button"
              className="fold-add"
              title="Editar resumo"
              aria-label="Editar resumo"
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); quickAdd(abstractFoldRef); }}
            >
              <Icon name="plus" size={13} />
            </button>
          </summary>
          <div className="d-pane">
            <textarea
              className="input textarea"
              rows={6}
              value={draft.abstract ?? ''}
              placeholder="Resumo do trabalho…"
              aria-label="Resumo"
              onChange={(e) => patch({ abstract: e.target.value, abstractSource: 'manual' })}
            />
          </div>
        </details>

        <details className="d-fold d-attachments" open>
          <summary className="has-add">
            <Icon name="file" size={14} /> Anexos <em className="count">{draft.attachments.length}</em>
            <button
              type="button"
              className="fold-add"
              title="Anexar PDF"
              aria-label="Anexar PDF"
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); onOpenAddPdf(); }}
            >
              <Icon name="plus" size={13} />
            </button>
          </summary>
          <div className="d-pane">
            <div className="att-tools">
              {draft.attachments.length === 0 && onFindPdf && (
                <button type="button" className="btn sm" onClick={() => onFindPdf(item)} title="Procurar uma cópia aberta do artigo">
                  <Icon name="search" size={13} /> Buscar PDF
                </button>
              )}
              <button type="button" className="btn sm" onClick={onOpenAddPdf} title="Anexar um PDF do computador">
                <Icon name="plus" size={13} /> Anexar PDF
              </button>
            </div>
            {draft.attachments.length === 0 ? (
              <p className="hint">
                Nenhum PDF anexado. Use “Buscar PDF” para localizar uma cópia aberta ou “Anexar PDF” para enviar um arquivo do computador.
              </p>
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

        <details className="d-fold" ref={notesFoldRef} open={Boolean(draft.notes?.trim())}>
          <summary className="has-add">
            <Icon name="paste" size={14} /> Notas <em className="count">{notesCount}</em>
            <button
              type="button"
              className="fold-add"
              title="Adicionar nota"
              aria-label="Adicionar nota"
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); quickAdd(notesFoldRef); }}
            >
              <Icon name="plus" size={13} />
            </button>
          </summary>
          <div className="d-pane">
            <textarea
              className="input textarea"
              rows={4}
              value={draft.notes ?? ''}
              placeholder="Notas livres sobre este item…"
              onChange={(e) => patch({ notes: e.target.value })}
              aria-label="Notas"
            />
          </div>
        </details>

        <details className="d-fold" ref={foldersFoldRef}>
          <summary className="has-add">
            <Icon name="folder" size={14} /> Pastas <em className="count">{collectionsCount}</em>
            <button
              type="button"
              className="fold-add"
              title="Adicionar à pasta"
              aria-label="Adicionar à pasta"
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); quickAdd(foldersFoldRef, '.tagfield-input'); }}
            >
              <Icon name="plus" size={13} />
            </button>
          </summary>
          <div className="d-pane">
            <TagField
              field="pasta"
              label="Pastas"
              hideLabel
              values={draft.collections ?? []}
              onChange={(v) => patch({ collections: v })}
              suggestions={folders}
            />
          </div>
        </details>

        <details className="d-fold d-tags" ref={tagsFoldRef} open={tags.length > 0}>
          <summary className="has-add">
            <Icon name="tag" size={14} /> Tags <em className="count">{tags.length}</em>
            <button
              type="button"
              className="fold-add"
              title="Adicionar tag"
              aria-label="Adicionar tag"
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); quickAdd(tagsFoldRef, '.tag-input'); }}
            >
              <Icon name="plus" size={13} />
            </button>
          </summary>
          <div className="d-pane">
              <div className="tag-edit">
                <div className="tag-chips">
                  {tags.map((t) => (
                    renamingTag?.old === t ? (
                      <span className="tag-chip editing" key={t}>
                        <input
                          className="tag-chip-input"
                          autoFocus
                          value={renamingTag.value}
                          aria-label={`Novo nome para a tag ${t}`}
                          onFocus={(e) => e.currentTarget.select()}
                          onChange={(e) => setRenamingTag({ old: t, value: e.target.value })}
                          onBlur={commitTagRename}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              e.currentTarget.blur();
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              cancelTagRenameRef.current = true;
                              setRenamingTag(null);
                            }
                          }}
                        />
                      </span>
                    ) : (
                      <span className={'tag-chip tag-c' + tagColorIndex(t)} key={t}>
                        {t}
                        <button
                          type="button"
                          aria-label={`Renomear tag ${t}`}
                          title="Renomear em toda a biblioteca"
                          onClick={() => {
                            cancelTagRenameRef.current = false;
                            setRenamingTag({ old: t, value: t });
                          }}
                        >
                          <Icon name="edit" size={10} />
                        </button>
                        <button
                          type="button"
                          aria-label={`Remover tag ${t}`}
                          onClick={() => {
                            setTagsText(keywordsToText(tags.filter((x) => x !== t)));
                            touch();
                          }}
                        >
                          <Icon name="x" size={10} />
                        </button>
                      </span>
                    )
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

        {(references.length > 0 || draft.attachments.length > 0) && (
          <details className="d-fold" open={references.length === 0 ? draft.attachments.length > 0 : !enriched}>
            <summary><Icon name="doclist" size={14} /> Referências <em className="count">{references.length}</em></summary>
            <div className="d-pane">
              {onExtractRefs && draft.attachments.length > 0 && (
                <div className="ref-tools">
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => void handleExtractRefs()}
                    disabled={busy || saving || extractingRefs}
                    title="Ler a lista de referências do PDF anexado"
                  >
                    {extractingRefs ? (
                      <><span className="meta-mini-spin" /> Lendo referências…</>
                    ) : (
                      <><Icon name="doclist" size={14} /> Ler referências do PDF</>
                    )}
                  </button>
                </div>
              )}
              {references.length ? (
                <RefList
                  refs={references}
                  pages={draft.refPages}
                  onChange={(refs, pages) => patch({ references: refs, refPages: pages })}
                  onLocate={(i) => {
                    const att = draft.attachments.find((a) => a.fileId) ?? draft.attachments[0];
                    if (att) onOpenAttachment(item, att, draft.refPages?.[i] || undefined, references[i]);
                  }}
                />
              ) : (
                <p className="hint">
                  {draft.attachments.length > 0
                    ? 'Nenhuma referência lida ainda. Use o botão acima para ler a lista do PDF ou selecione o texto das referências no leitor.'
                    : 'Nenhuma referência cadastrada.'}
                </p>
              )}
            </div>
          </details>
        )}

      </div>

      <div className="d-foot">
        <span className="saved-note">{dirty || saving ? 'Salvando…' : `Salvo às ${savedTime(item.modified) || '—'}`}</span>
      </div>
    </aside>
  );
}
