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

type DetailTab = 'ficha' | 'fichamento' | 'bibliometria' | 'anexos' | 'metadados';

const DETAIL_TABS: Array<{ id: DetailTab; label: string }> = [
  { id: 'ficha', label: 'Ficha' },
  { id: 'fichamento', label: 'Fichamento' },
  { id: 'bibliometria', label: 'Bibliometria' },
  { id: 'anexos', label: 'Anexos' },
  { id: 'metadados', label: 'Metadados' },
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
  return 'editado manualmente';
}

interface ItemDetailProps {
  item: Item | null;
  /** Muda quando a biblioteca é recarregada do GitHub: descarta rascunho local e usa o item remoto. */
  resetToken: number;
  mode: 'demo' | 'github';
  busy: boolean;
  onSave: (item: Item) => Promise<boolean>;
  onEnrich: (item: Item) => Promise<void>;
  /** Extrai as referências bibliográficas do texto dos PDFs anexados e salva no item. */
  onExtractPdfRefs?: (item: Item) => Promise<void> | void;
  onDelete: (item: Item) => void;
  onRemoveAttachment: (item: Item, attachment: Attachment) => void;
  onOpenAttachment: (item: Item, attachment: Attachment, page?: number) => void;
  onOpenAddPdf: () => void;
  onBack?: () => void;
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
  onExtractPdfRefs,
  onDelete,
  onRemoveAttachment,
  onOpenAttachment,
  onOpenAddPdf,
  onBack,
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
  const [tagsText, setTagsText] = useState('');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [enriching, setEnriching] = useState(false);
  const [extractingRefs, setExtractingRefs] = useState(false);
  const [showAllRefs, setShowAllRefs] = useState(false);
  const [showAllPdfRefs, setShowAllPdfRefs] = useState(false);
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
      setDraft((d) =>
        d
          ? {
              ...d,
              annotations: item.annotations ?? [],
              pdfReferences: item.pdfReferences ?? [],
              pdfRefsExtractedAt: item.pdfRefsExtractedAt,
            }
          : d,
      );
      return;
    }
    setDraft(item);
    draftRef.current = item;
    setAuthorsText(item ? authorsToText(item.authors) : '');
    setKwText(item ? keywordsToText(item.keywords) : '');
    setTagsText(item ? keywordsToText(item.tags) : '');
    setDirty(false);
    setShowAllRefs(false);
    setShowAllPdfRefs(false);
  }, [item?.id, item?.modified, resetToken]);

  if (!item || !draft) {
    return (
      <aside className="detail empty-detail">
        <div className="empty-detail-inner">
          <div className="empty-mark"><Icon name="book" size={20} /></div>
          <p>Selecione um item para ver fichamento, métricas e anexos.</p>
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

  async function handleExtractPdfRefs() {
    if (!onExtractPdfRefs || extractingRefs || busy) return;
    setExtractingRefs(true);
    try {
      await onExtractPdfRefs(item as Item);
    } finally {
      setExtractingRefs(false);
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
  const references = draft.references ?? [];
  const refsShown = showAllRefs ? references : references.slice(0, 25);
  const pdfRefs = draft.pdfReferences ?? [];
  const pdfRefsShown = showAllPdfRefs ? pdfRefs : pdfRefs.slice(0, 25);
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
    <aside className="detail" aria-label="Detalhe do item">
      <button type="button" className="d-back" onClick={onBack}>
        <Icon name="chevron" size={14} style={{ transform: 'rotate(90deg)' }} /> Biblioteca
      </button>
      <div className="detail-top">
        <header className="d-head">
          <div className="d-kicker">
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
            {!enriched && (
              <span className="d-pending" title="Sem metadados enriquecidos"><i className="dot ochre" /> Pendente</span>
            )}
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
            <div className="read-seg" role="group" aria-label="Status de leitura">
              {READING_OPTIONS.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={((draft.readingStatus ?? 'toRead') === value ? 'on ' : '') + 'rs-' + value}
                  aria-pressed={(draft.readingStatus ?? 'toRead') === value}
                  onClick={() => patch({ readingStatus: value })}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="d-nav" role="group" aria-label="Navegar entre itens">
              <button
                type="button"
                className="icon-btn"
                onClick={onPrev}
                disabled={!hasPrev}
                title="Item anterior (Alt+←)"
                aria-label="Item anterior"
              >
                <Icon name="chevronLeft" size={15} />
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={onNext}
                disabled={!hasNext}
                title="Próximo item (Alt+→)"
                aria-label="Próximo item"
              >
                <Icon name="chevronRight" size={15} />
              </button>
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

        <div className="d-tabs" role="tablist" aria-label="Seções do item">
          {DETAIL_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`dtab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`dpane-${t.id}`}
              className={'d-tab' + (tab === t.id ? ' active' : '')}
              onClick={() => {
                setTab(t.id);
                scrollRef.current?.scrollTo({ top: 0 });
                revealTop();
              }}
            >
              {t.label}
              {t.id === 'fichamento' && annotations.length > 0 && <em>{annotations.length}</em>}
              {t.id === 'anexos' && draft.attachments.length > 0 && <em>{draft.attachments.length}</em>}
            </button>
          ))}
        </div>
      </div>

      <div className="detail-scroll" ref={scrollRef}>
        {tab === 'ficha' && (
          <div className="d-pane" role="tabpanel" id="dpane-ficha" aria-labelledby="dtab-ficha">
            <div className="metrics" role="group" aria-label="Métricas">
              <div className="metric">
                <b>{draft.citedByCount != null ? draft.citedByCount.toLocaleString('pt-BR') : '—'}</b>
                <span>citações</span>
              </div>
              <div className="metric">
                <b>{draft.referenceCount != null ? draft.referenceCount.toLocaleString('pt-BR') : references.length ? references.length : '—'}</b>
                <span>referências</span>
              </div>
              <div className="metric">
                <b>{perYear != null ? perYear.toLocaleString('pt-BR') : '—'}</b>
                <span>citações/ano</span>
              </div>
              <div className="metric">
                <b>{draft.openAccess ? (draft.openAccess.isOa ? (draft.openAccess.status ? draft.openAccess.status.toUpperCase() : 'Sim') : 'Não') : '—'}</b>
                <span>acesso aberto</span>
              </div>
            </div>

            {(draft.openAccess?.pdfUrl || draft.openAccess?.url || draft.doi) && (
              <div className="d-links">
                {draft.openAccess?.pdfUrl && (
                  <a href={draft.openAccess.pdfUrl} target="_blank" rel="noreferrer">
                    PDF em acesso aberto <Icon name="external" size={11} />
                  </a>
                )}
                {draft.openAccess?.url && (
                  <a href={draft.openAccess.url} target="_blank" rel="noreferrer">
                    Página OA <Icon name="external" size={11} />
                  </a>
                )}
                {draft.doi && (
                  <a href={`https://doi.org/${draft.doi}`} target="_blank" rel="noreferrer">
                    DOI <Icon name="external" size={11} />
                  </a>
                )}
              </div>
            )}

            <div className="d-copy-row">
              <details className="more-menu copy-menu" ref={copyMenuRef}>
                <summary className="btn sm" title="Copiar referência, BibTeX, chave ou DOI">
                  <Icon name="copy" size={13} /> Copiar citação <Icon name="chevron" size={11} />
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
              <span className="d-copy-hint">ABNT, BibTeX, chave ou DOI</span>
            </div>

            <section className="d-card">
              <h4 className="d-card-title">
                Resumo{draft.abstractSource ? <em> · {sourceLabel(draft.abstractSource)}</em> : null}
              </h4>
              {draft.abstract ? (
                <p className="d-abstract-text">{draft.abstract}</p>
              ) : (
                <p className="hint">Sem resumo. Preencha na aba Metadados.</p>
              )}
            </section>

            <section className="d-card">
              <div className="tag-edit">
                <span className="mini-label">Tags</span>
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

              <div className="tag-edit">
                <span className="mini-label">Pastas <em>projeto ou capítulo</em></span>
                <div className="tag-chips">
                  {uniqueStrings([...(draft.collections ?? []), ...folders.filter((f) => (draft.collections ?? []).includes(f))]).map((f) => (
                    <span className="tag-chip folder" key={f}>
                      <Icon name="folder" size={11} /> {f}
                      <button
                        type="button"
                        aria-label={`Remover da pasta ${f}`}
                        onClick={() => patch({ collections: (draft.collections ?? []).filter((x) => x !== f) })}
                      >
                        <Icon name="x" size={10} />
                      </button>
                    </span>
                  ))}
                  <input
                    className="tag-input folder-input"
                    list="lsd-folders"
                    placeholder="+ pasta"
                    aria-label="Adicionar a uma pasta"
                    value={folderInput}
                    onChange={(e) => setFolderInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ',' || e.key === ';') {
                        e.preventDefault();
                        addFolder(folderInput);
                        setFolderInput('');
                      }
                    }}
                    onBlur={() => {
                      if (folderInput.trim()) {
                        addFolder(folderInput);
                        setFolderInput('');
                      }
                    }}
                  />
                  <datalist id="lsd-folders">
                    {folders.map((f) => (
                      <option key={f} value={f} />
                    ))}
                  </datalist>
                </div>
              </div>
            </section>
          </div>
        )}

        {tab === 'fichamento' && (
          <div className="d-pane" role="tabpanel" id="dpane-fichamento" aria-labelledby="dtab-fichamento">
            <section className="d-card">
              <h4 className="d-card-title">Leitura estruturada</h4>
              <div className="review-grid">
                {(
                  [
                    ['question', 'Pergunta', 'Pergunta, objetivo, contexto…'],
                    ['method', 'Método', 'Desenho, amostra, dados…'],
                    ['findings', 'Resultados', 'Achados principais…'],
                    ['limitations', 'Limitações', 'Lacunas e críticas…'],
                  ] as Array<['question' | 'method' | 'findings' | 'limitations', string, string]>
                ).map(([key, label, ph]) => (
                  <label key={key}>
                    <span>{label}</span>
                    <textarea
                      className="input textarea"
                      rows={2}
                      placeholder={ph}
                      value={draft.review?.[key] ?? ''}
                      onChange={(e) => patch({ review: { ...(draft.review ?? {}), [key]: e.target.value } })}
                    />
                  </label>
                ))}
              </div>
            </section>

            <section className="d-card">
              <h4 className="d-card-title">Notas livres</h4>
              <textarea
                className="input textarea"
                rows={4}
                placeholder="Anotações gerais…"
                value={draft.notes ?? ''}
                onChange={(e) => patch({ notes: e.target.value })}
                aria-label="Notas livres"
              />
            </section>

            <section className="d-card">
              <h4 className="d-card-title">Trechos do PDF <em>{annotations.length}</em></h4>
              {annotations.length === 0 ? (
                <p className="hint">Marque trechos no PDF para vê-los aqui.</p>
              ) : (
                <div className="excerpts">
                  {annotations.map((a) => {
                    const att = draft.attachments.find((x) => x.id === a.attachmentId);
                    return (
                      <button
                        key={a.id}
                        type="button"
                        className={'excerpt sw-' + a.color}
                        onClick={() => att && onOpenAttachment(item, att, a.page)}
                        title={`Abrir PDF na página ${a.page}`}
                      >
                        <span className="excerpt-page">p. {a.page}</span>
                        <span className="excerpt-text">“{a.text}”</span>
                        {a.note && <span className="excerpt-note">{a.note}</span>}
                        {a.tag && <span className={'excerpt-tag tag-c' + tagColorIndex(a.tag)}>{a.tag}</span>}
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}

        {tab === 'bibliometria' && (
          <div className="d-pane" role="tabpanel" id="dpane-bibliometria" aria-labelledby="dtab-bibliometria">
            <div className="sec-meta">
              {enriched ? (
                <>
                  Atualizado em {new Date(item.enrichedAt as string).toLocaleDateString('pt-BR')}
                  {item.enrichmentSources?.length
                    ? ` via ${item.enrichmentSources
                        .map((s) => (s === 'openalex' ? 'OpenAlex' : s === 'crossref' ? 'Crossref' : s === 'europepmc' ? 'Europe PMC' : s))
                        .join(' + ')}`
                    : ''}
                </>
              ) : (
                <span>Sem dados do Crossref/Europe PMC/OpenAlex</span>
              )}
              <button type="button" className="link-btn" onClick={handleEnrich} disabled={busy || enriching || saving}>
                <Icon name={enriched ? 'refresh' : 'sparkles'} size={13} /> {enriching ? 'Atualizando…' : enriched ? 'Atualizar' : 'Buscar metadados'}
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
            ) : (
              <p className="hint">Sem classificação temática. Use “Buscar metadados” para completar.</p>
            )}

            <section className="d-card d-stack">
              <div className="d-pane-head">
                <h4 className="d-card-title">
                  Referências extraídas do PDF <em>{pdfRefs.length}</em>
                </h4>
                {draft.attachments.length > 0 && onExtractPdfRefs && (
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => void handleExtractPdfRefs()}
                    disabled={busy || enriching || extractingRefs}
                    title="Ler a seção de referências do texto do PDF anexado"
                  >
                    <Icon name={extractingRefs ? 'refresh' : draft.pdfRefsExtractedAt ? 'refresh' : 'sparkles'} size={13} />{' '}
                    {extractingRefs
                      ? 'Extraindo…'
                      : draft.pdfRefsExtractedAt
                        ? 'Reextrair do PDF'
                        : 'Extrair referências'}
                  </button>
                )}
              </div>
              <div className="ref-card-cite pdf-refs-cite">
                <div className="ref-card-cite-top">
                  <span className="ref-card-cite-label">Ficha de referência do artigo · citação ABNT</span>
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => void copyItem('abnt')}
                    disabled={!abntCitation(draft).trim()}
                    title="Copiar a citação ABNT deste artigo"
                  >
                    <Icon name="copy" size={12} /> Copiar citação
                  </button>
                </div>
                <p>{abntCitation(draft) || 'Sem dados suficientes para montar a citação ABNT.'}</p>
              </div>
              {pdfRefs.length ? (
                <>
                  <ol className="ref-list numbered pdf-refs-list">
                    {pdfRefsShown.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ol>
                  {pdfRefs.length > 25 && (
                    <button type="button" className="link-btn" onClick={() => setShowAllPdfRefs((v) => !v)}>
                      {showAllPdfRefs ? 'Mostrar menos' : `Mostrar todas (${pdfRefs.length})`}
                    </button>
                  )}
                  {draft.pdfRefsExtractedAt && (
                    <p className="hint">
                      Extraídas do PDF em {new Date(draft.pdfRefsExtractedAt).toLocaleDateString('pt-BR')}. Para ver todas as
                      referências de todos os artigos de uma vez, abra a aba <b>Referências</b> no topo do painel central.
                    </p>
                  )}
                </>
              ) : (
                <p className="hint">
                  {draft.attachments.length === 0
                    ? 'Anexe um PDF para extrair as referências bibliográficas de dentro dele.'
                    : draft.pdfRefsExtractedAt
                      ? 'Nenhuma seção “Referências”/“References” com texto pesquisável foi encontrada neste PDF.'
                      : 'Ainda não extraídas. Clique em “Extrair referências” para ler a seção de referências do PDF.'}
                </p>
              )}
            </section>

            <section className="d-card d-stack">
              <h4 className="d-card-title">Referências citadas <em>{references.length}</em></h4>
              {references.length ? (
                <>
                  <ol className="ref-list numbered">
                    {refsShown.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ol>
                  {references.length > 25 && (
                    <button type="button" className="link-btn" onClick={() => setShowAllRefs((v) => !v)}>
                      {showAllRefs ? 'Mostrar menos' : `Mostrar mais (${references.length - 25})`}
                    </button>
                  )}
                </>
              ) : (
                <p className="hint">Nenhuma referência disponível.</p>
              )}
              {draft.referencedWorks?.length > 0 && (
                <details className="sub-det subtle">
                  <summary>Detalhes técnicos</summary>
                  <p className="hint">IDs OpenAlex das obras referenciadas: {draft.referencedWorks.length}.</p>
                </details>
              )}
            </section>
          </div>
        )}

        {tab === 'anexos' && (
          <div className="d-pane" role="tabpanel" id="dpane-anexos" aria-labelledby="dtab-anexos">
            <div className="d-pane-head">
              <h4 className="d-card-title">PDFs anexados <em>{draft.attachments.length}</em></h4>
              <button type="button" className="btn sm" onClick={onOpenAddPdf}>
                <Icon name="plus" size={13} /> Enviar PDF
              </button>
            </div>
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
            {mode === 'demo' && draft.attachments.length > 0 && (
              <p className="hint">No modo local os PDFs ficam neste navegador.</p>
            )}
          </div>
        )}

        {tab === 'metadados' && (
          <div className="d-pane" role="tabpanel" id="dpane-metadados" aria-labelledby="dtab-metadados">
            <div className="form-grid">
              <label className="span2">
                <span>Autores <em>um por linha</em></span>
                <textarea
                  className="input textarea sm"
                  rows={Math.min(6, Math.max(2, authorsText.split('\n').length))}
                  value={authorsText}
                  onChange={(e) => {
                    setAuthorsText(e.target.value);
                    setDirty(true);
                  }}
                />
              </label>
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
                <input className="input mono" value={draft.doi ?? ''} placeholder="10.xxxx/..." onChange={(e) => patch({ doi: e.target.value })} />
              </label>
              <label className="span2">
                <span>Periódico / fonte</span>
                <input className="input" value={draft.source ?? ''} onChange={(e) => patch({ source: e.target.value })} />
              </label>
              <label>
                <span>Volume</span>
                <input className="input" value={draft.volume ?? ''} onChange={(e) => patch({ volume: e.target.value })} />
              </label>
              <label>
                <span>Número</span>
                <input className="input" value={draft.issue ?? ''} onChange={(e) => patch({ issue: e.target.value })} />
              </label>
              <label>
                <span>Páginas</span>
                <input className="input" value={draft.pages ?? ''} placeholder="123-145" onChange={(e) => patch({ pages: e.target.value })} />
              </label>
              <label>
                <span>Idioma</span>
                <input className="input" value={draft.language ?? ''} onChange={(e) => patch({ language: e.target.value })} />
              </label>
              <label className="span2">
                <span>URL</span>
                <input className="input" value={draft.url ?? ''} placeholder="https://..." onChange={(e) => patch({ url: e.target.value })} />
              </label>
              <label>
                <span>Editora</span>
                <input className="input" value={draft.publisher ?? ''} onChange={(e) => patch({ publisher: e.target.value })} />
              </label>
              <label>
                <span>ISSN / ISBN</span>
                <input className="input" value={draft.issn || draft.isbn || ''} onChange={(e) => patch({ issn: e.target.value })} />
              </label>
              <label className="span2">
                <span>
                  Resumo {draft.abstractSource && <em>{sourceLabel(draft.abstractSource)}</em>}
                </span>
                <textarea
                  className="input textarea"
                  rows={5}
                  value={draft.abstract ?? ''}
                  placeholder="Sem resumo na Crossref/Europe PMC."
                  onChange={(e) => patch({ abstract: e.target.value, abstractSource: 'manual' })}
                />
              </label>
              <label className="span2">
                <span>Palavras-chave do autor <em>separadas por ;</em></span>
                <input
                  className="input"
                  value={kwText}
                  placeholder="bibliometria; ciência aberta"
                  onChange={(e) => {
                    setKwText(e.target.value);
                    setDirty(true);
                  }}
                />
              </label>
            </div>
            <div className="meta-danger">
              <button type="button" className="btn danger-ghost sm" onClick={() => onDelete(item)} disabled={busy || enriching}>
                <Icon name="trash" size={13} /> Excluir item…
              </button>
            </div>
          </div>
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
