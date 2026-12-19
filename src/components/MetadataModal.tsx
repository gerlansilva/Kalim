import { useEffect, useId, useState } from 'react';
import type { Attachment, Item, ItemType } from '../types';
import {
  CITATION_STYLES,
  citationFor,
  citationStyleLabel,
  copyText,
  type CitationStyle,
} from '../lib/citations';
import {
  cleanText,
  itemTypeLabel,
  makeAuthor,
  normalizeDoi,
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

/** Modelo vazio para "Criar manualmente", com todos os campos que o schema aceita. */
export function blankItem(): Item {
  const now = nowIso();
  return {
    id: '',
    itemType: 'journalArticle',
    title: '',
    authors: [],
    year: null,
    source: '',
    volume: '',
    issue: '',
    pages: '',
    doi: '',
    url: '',
    publisher: '',
    issn: '',
    isbn: '',
    abstract: '',
    language: '',
    keywords: [],
    keywordsPlus: [],
    concepts: [],
    subjects: [],
    topics: [],
    citedByCount: null,
    references: [],
    referencedWorks: [],
    referenceCount: null,
    affiliations: [],
    institutions: [],
    countries: [],
    openAccess: null,
    tags: [],
    notes: '',
    attachments: [],
    created: now,
    modified: now,
  };
}

function ChipEditor({
  values,
  onChange,
  suggestions,
  colored = false,
  placeholder,
  label,
}: {
  values: string[];
  onChange: (next: string[]) => void;
  suggestions?: string[];
  colored?: boolean;
  placeholder: string;
  label: string;
}) {
  const [text, setText] = useState('');
  const listId = useId();
  const commit = () => {
    const parts = text
      .split(/[;,\n]+/)
      .map((s) => s.trim().replace(/^#/, ''))
      .filter(Boolean);
    if (parts.length) onChange(uniqueStrings([...values, ...parts]));
    setText('');
  };
  return (
    <div className="meta-chip-editor">
      {values.map((v) => (
        <span key={v} className={'meta-tag' + (colored ? ' tag-c' + tagColorIndex(v) : ' kw')}>
          {colored && <i className="tag-dot" />}
          {v}
          <button type="button" aria-label={`Remover ${v}`} title={`Remover ${v}`} onClick={() => onChange(values.filter((x) => x !== v))}>
            <Icon name="x" size={10} />
          </button>
        </span>
      ))}
      <input
        className="meta-chip-input"
        value={text}
        placeholder={placeholder}
        aria-label={label}
        list={suggestions?.length ? listId : undefined}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',' || e.key === ';') {
            e.preventDefault();
            commit();
          } else if (e.key === 'Backspace' && !text && values.length) {
            onChange(values.slice(0, -1));
          }
        }}
        onBlur={commit}
      />
      {suggestions && suggestions.length > 0 && (
        <datalist id={listId}>
          {suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      )}
    </div>
  );
}

export interface MetadataModalProps {
  item: Item;
  mode: 'edit' | 'create';
  allTags: string[];
  onClose: () => void;
  onSave: (item: Item) => Promise<boolean>;
  /** Busca metadados pelo DOI sem gravar; o formulário recebe os campos encontrados para revisão. */
  onFetchMetadata: (item: Item) => Promise<Item | null>;
  onOpenAttachment?: (item: Item, attachment: Attachment) => void;
  onToast?: (kind: 'success' | 'error' | 'info', text: string) => void;
}

export function MetadataModal({
  item,
  mode,
  allTags,
  onClose,
  onSave,
  onFetchMetadata,
  onOpenAttachment,
  onToast,
}: MetadataModalProps) {
  const [draft, setDraft] = useState<Item>(item);
  const [authorsText, setAuthorsText] = useState(() => authorsToText(item.authors));
  const [saving, setSaving] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState('');
  const [citeStyle, setCiteStyle] = useState<CitationStyle>(() => {
    try {
      const saved = localStorage.getItem('lsd_citation_style');
      if (saved && CITATION_STYLES.some((s) => s.id === saved)) return saved as CitationStyle;
    } catch {
      // localStorage indisponível: mantém o padrão
    }
    return 'abnt';
  });

  /* teclado: Esc fecha (se não estiver gravando) */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving && !fetching) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, saving, fetching]);

  function touch(p: Partial<Item>) {
    setDraft((d) => ({ ...d, ...p }));
    if (error) setError('');
  }

  function buildFinal(): Item {
    const title = cleanText(draft.title);
    const doi = cleanText(draft.doi ?? '').replace(/^https?:\/\/(dx\.)?doi\.org\//i, '');
    const url = cleanText(draft.url ?? '');
    const today = nowIso();
    return {
      ...draft,
      title,
      authors: textToAuthors(authorsText),
      year: draft.year ?? null,
      source: cleanText(draft.source ?? ''),
      volume: cleanText(draft.volume ?? ''),
      issue: cleanText(draft.issue ?? ''),
      pages: cleanText(draft.pages ?? ''),
      doi,
      url,
      publisher: cleanText(draft.publisher ?? ''),
      issn: cleanText(draft.issn ?? ''),
      isbn: cleanText(draft.isbn ?? ''),
      abstract: (draft.abstract ?? '').trim(),
      notes: (draft.notes ?? '').trim(),
      language: cleanText(draft.language ?? ''),
      keywords: uniqueStrings(draft.keywords.map((k) => k.trim()).filter(Boolean)),
      tags: uniqueStrings(draft.tags.map((t) => t.trim().replace(/^#/, '')).filter(Boolean)),
      modified: today,
      created: item.created || today,
    };
  }

  const final = buildFinal();
  const citation = citationFor(final, citeStyle);
  const attachment = draft.attachments.find((a) => a.fileId || a.repoPath) ?? draft.attachments[0];

  async function refresh() {
    if (fetching || saving) return;
    if (!normalizeDoi(draft.doi || '')) {
      onToast?.('info', 'Informe um DOI para buscar os metadados automaticamente.');
      return;
    }
    setFetching(true);
    setError('');
    try {
      const enriched = await onFetchMetadata(final);
      if (!enriched) return;
      setDraft((d) => ({
        ...d,
        itemType: enriched.itemType || d.itemType,
        title: enriched.title || d.title,
        authors: enriched.authors?.length ? enriched.authors : d.authors,
        year: enriched.year ?? d.year,
        source: enriched.source || d.source,
        volume: enriched.volume ?? d.volume,
        issue: enriched.issue ?? d.issue,
        pages: enriched.pages ?? d.pages,
        publisher: enriched.publisher ?? d.publisher,
        issn: enriched.issn ?? d.issn,
        isbn: enriched.isbn ?? d.isbn,
        doi: enriched.doi || d.doi,
        url: enriched.url || d.url,
        abstract: enriched.abstract || d.abstract,
        abstractSource: enriched.abstract ? enriched.abstractSource ?? 'manual' : d.abstractSource,
        language: enriched.language ?? d.language,
        keywords: enriched.keywords?.length ? enriched.keywords : d.keywords,
        keywordsPlus: enriched.keywordsPlus?.length ? enriched.keywordsPlus : d.keywordsPlus,
        concepts: enriched.concepts?.length ? enriched.concepts : d.concepts,
        subjects: enriched.subjects?.length ? enriched.subjects : d.subjects,
        topics: enriched.topics?.length ? enriched.topics : d.topics,
        citedByCount: enriched.citedByCount ?? d.citedByCount,
        openAccess: enriched.openAccess ?? d.openAccess,
        openAlexId: enriched.openAlexId ?? d.openAlexId,
        references: enriched.references?.length ? enriched.references : d.references,
        referenceCount: enriched.referenceCount ?? d.referenceCount,
        enrichedAt: enriched.enrichedAt ?? d.enrichedAt,
        enrichmentSources: enriched.enrichmentSources?.length ? enriched.enrichmentSources : d.enrichmentSources,
      }));
      if (enriched.authors?.length) setAuthorsText(authorsToText(enriched.authors));
    } finally {
      setFetching(false);
    }
  }

  async function save() {
    if (saving || fetching) return;
    if (!final.title && !final.doi) {
      setError('Informe ao menos o título ou o DOI da referência.');
      return;
    }
    setError('');
    setSaving(true);
    let ok = false;
    try {
      ok = await onSave(final);
    } catch {
      ok = false;
    } finally {
      setSaving(false);
    }
    if (ok) onClose();
  }

  async function copyCitation() {
    const ok = await copyText(citation);
    onToast?.(ok ? 'success' : 'error', ok ? `Citação ${citationStyleLabel(citeStyle)} copiada.` : 'Não foi possível copiar a citação.');
  }

  function changeCiteStyle(next: CitationStyle) {
    setCiteStyle(next);
    try {
      localStorage.setItem('lsd_citation_style', next);
    } catch {
      // sem persistência: só nesta sessão
    }
  }

  return (
    <div
      className="modal-backdrop meta-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving && !fetching) onClose();
      }}
    >
      <div className="modal meta-modal" role="dialog" aria-modal="true" aria-label={mode === 'create' ? 'Criar referência manualmente' : 'Editar metadados'}>
        <div className="meta-mhead">
          <h2>{mode === 'create' ? 'Nova referência' : 'Editar metadados'}</h2>
          <div className="meta-mhead-actions">
            <button
              type="button"
              className="btn sm"
              onClick={() => void refresh()}
              disabled={saving || fetching}
              title="Buscar metadados pelo DOI em Crossref, Europe PMC e OpenAlex"
            >
              {fetching ? <span className="meta-mini-spin" aria-hidden="true" /> : <Icon name="refresh" size={13} />}
              {fetching ? 'Atualizando…' : 'Atualizar metadados'}
            </button>
            {mode === 'edit' && attachment && onOpenAttachment && (
              <button
                type="button"
                className="btn sm"
                onClick={() => {
                  onClose();
                  onOpenAttachment(draft, attachment);
                }}
                disabled={saving || fetching}
                title="Abrir o PDF anexado"
              >
                <Icon name="file" size={13} /> Abrir PDF
              </button>
            )}
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar" disabled={saving}>
              <Icon name="x" size={16} />
            </button>
          </div>
        </div>

        <div className="meta-mbody">
          <div className="meta-form">
            <div className="meta-row">
              <label htmlFor="meta-type">Tipo</label>
              <select
                id="meta-type"
                className="input meta-select"
                value={draft.itemType}
                onChange={(e) => touch({ itemType: e.target.value as ItemType })}
              >
                {ITEM_TYPES.map((t) => (
                  <option key={t} value={t}>{itemTypeLabel(t)}</option>
                ))}
              </select>
            </div>

            <hr className="meta-sep" />

            <div className="meta-row">
              <label htmlFor="meta-title">Título</label>
              <textarea
                id="meta-title"
                className="input"
                rows={Math.min(4, Math.max(2, Math.ceil((draft.title.length || 1) / 74)))}
                value={draft.title}
                placeholder="Título do trabalho"
                onChange={(e) => touch({ title: e.target.value })}
              />
            </div>

            <div className="meta-row">
              <label htmlFor="meta-authors">Autores</label>
              <div>
                <textarea
                  id="meta-authors"
                  className="input"
                  rows={Math.min(6, Math.max(2, authorsText.split('\n').length))}
                  value={authorsText}
                  placeholder={'Sobrenome, Nome\nSobrenome, Nome'}
                  onChange={(e) => {
                    setAuthorsText(e.target.value);
                    touch({ authors: textToAuthors(e.target.value) });
                  }}
                />
                <span className="meta-hint">Um autor por linha, no formato “Sobrenome, Nome”.</span>
              </div>
            </div>

            <div className="meta-row">
              <label htmlFor="meta-abstract">Resumo</label>
              <textarea
                id="meta-abstract"
                className="input"
                rows={4}
                value={draft.abstract ?? ''}
                placeholder="Resumo do trabalho…"
                onChange={(e) => touch({ abstract: e.target.value, abstractSource: 'manual' })}
              />
            </div>

            <div className="meta-row">
              <label htmlFor="meta-notes">Notas / Comentários</label>
              <textarea
                id="meta-notes"
                className="input"
                rows={3}
                value={draft.notes ?? ''}
                placeholder="Anotações livres sobre este item…"
                onChange={(e) => touch({ notes: e.target.value })}
              />
            </div>

            <hr className="meta-sep" />

            <div className="meta-row">
              <label htmlFor="meta-source">{SOURCE_LABEL[draft.itemType]}</label>
              <input
                id="meta-source"
                className="input"
                value={draft.source ?? ''}
                placeholder={draft.itemType === 'journalArticle' ? 'Nome do periódico' : 'Nome da obra / evento / série'}
                onChange={(e) => touch({ source: e.target.value })}
              />
            </div>

            <div className="meta-row meta-row-2">
              <div className="meta-cell">
                <label htmlFor="meta-year">Ano</label>
                <input
                  id="meta-year"
                  className="input"
                  inputMode="numeric"
                  value={draft.year ?? ''}
                  placeholder="2024"
                  onChange={(e) => {
                    const v = e.target.value.replace(/\D/g, '').slice(0, 4);
                    touch({ year: v ? Number(v) : null });
                  }}
                />
              </div>
              <div className="meta-cell">
                <label htmlFor="meta-doi">DOI</label>
                <input
                  id="meta-doi"
                  className="input mono"
                  value={draft.doi ?? ''}
                  placeholder="10.xxxx/xxxxx"
                  onChange={(e) => touch({ doi: e.target.value })}
                />
              </div>
            </div>

            <div className="meta-row meta-row-3">
              <div className="meta-cell">
                <label htmlFor="meta-volume">Volume</label>
                <input id="meta-volume" className="input" value={draft.volume ?? ''} onChange={(e) => touch({ volume: e.target.value })} />
              </div>
              <div className="meta-cell">
                <label htmlFor="meta-issue">Número</label>
                <input id="meta-issue" className="input" value={draft.issue ?? ''} onChange={(e) => touch({ issue: e.target.value })} />
              </div>
              <div className="meta-cell">
                <label htmlFor="meta-pages">Páginas</label>
                <input id="meta-pages" className="input" value={draft.pages ?? ''} onChange={(e) => touch({ pages: e.target.value })} />
              </div>
            </div>

            <div className="meta-row">
              <label htmlFor="meta-publisher">{publisherLabel(draft.itemType)}</label>
              <input
                id="meta-publisher"
                className="input"
                value={draft.publisher ?? ''}
                placeholder="Editora, instituição ou repositório"
                onChange={(e) => touch({ publisher: e.target.value })}
              />
            </div>

            <div className="meta-row meta-row-3">
              <div className="meta-cell">
                <label htmlFor="meta-issn">ISSN</label>
                <input id="meta-issn" className="input" value={draft.issn ?? ''} onChange={(e) => touch({ issn: e.target.value })} />
              </div>
              <div className="meta-cell">
                <label htmlFor="meta-isbn">ISBN</label>
                <input id="meta-isbn" className="input" value={draft.isbn ?? ''} onChange={(e) => touch({ isbn: e.target.value })} />
              </div>
              <div className="meta-cell">
                <label htmlFor="meta-language">Idioma</label>
                <input id="meta-language" className="input" value={draft.language ?? ''} placeholder="pt, en…" onChange={(e) => touch({ language: e.target.value })} />
              </div>
            </div>

            <div className="meta-row">
              <label htmlFor="meta-url">URL</label>
              <input
                id="meta-url"
                className="input"
                value={draft.url ?? ''}
                placeholder="https://…"
                onChange={(e) => touch({ url: e.target.value })}
              />
            </div>

            <hr className="meta-sep" />

            <div className="meta-row">
              <span className="meta-lbl">Palavras-chave</span>
              <ChipEditor
                label="Palavras-chave"
                values={draft.keywords}
                onChange={(next) => touch({ keywords: next })}
                placeholder="+ palavra-chave"
              />
            </div>

            <div className="meta-row">
              <span className="meta-lbl">Tags</span>
              <ChipEditor
                label="Tags"
                values={draft.tags}
                onChange={(next) => touch({ tags: next })}
                suggestions={allTags}
                colored
                placeholder="+ tag"
              />
            </div>

            <div className="meta-cite" aria-label="Prévia da citação">
              <div className="meta-cite-head">
                <b>Citação</b>
                <button type="button" className="home-link" onClick={() => void copyCitation()} disabled={!citation.trim()}>
                  <Icon name="copy" size={12} /> Copiar
                </button>
              </div>
              {final.title || final.authors.length ? (
                <p>{citation}</p>
              ) : (
                <p className="meta-cite-empty">Preencha título e autores para ver a citação formatada.</p>
              )}
              <div className="meta-cite-foot">
                <span>Estilo</span>
                <select
                  className="meta-cite-style"
                  aria-label="Estilo de citação"
                  value={citeStyle}
                  onChange={(e) => changeCiteStyle(e.target.value as CitationStyle)}
                >
                  {CITATION_STYLES.map((s) => (
                    <option key={s.id} value={s.id}>{s.label}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        </div>

        <div className="meta-mfoot">
          <span className="meta-mfoot-status">
            {saving ? 'Salvando…' : error ? <em className="meta-error">{error}</em> : mode === 'create' ? 'A referência entra na biblioteca como “A ler”.' : 'As alterações valem para toda a biblioteca.'}
          </span>
          <div className="meta-mfoot-actions">
            <button type="button" className="btn" onClick={onClose} disabled={saving}>
              Cancelar
            </button>
            <button type="button" className="btn primary" onClick={() => void save()} disabled={saving || fetching}>
              {saving ? 'Salvando…' : mode === 'create' ? 'Adicionar à biblioteca' : 'Salvar'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
