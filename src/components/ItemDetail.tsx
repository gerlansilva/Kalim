import { useEffect, useRef, useState } from 'react';
import type { Attachment, Item, ItemType } from '../types';
import {
  cleanText,
  formatAuthorFull,
  formatBytes,
  formatDateShort,
  itemTypeLabel,
  makeAuthor,
  nowIso,
  splitFullName,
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

interface ItemDetailProps {
  item: Item | null;
  /** Muda quando a biblioteca é recarregada do GitHub: descarta rascunho local e usa o item remoto. */
  resetToken: number;
  mode: 'demo' | 'github';
  busy: boolean;
  onSave: (item: Item) => Promise<boolean>;
  onEnrich: (item: Item) => Promise<void>;
  onDelete: (item: Item) => void;
  onRemoveAttachment: (item: Item, attachment: Attachment) => void;
  onOpenAttachment: (item: Item, attachment: Attachment) => void;
}

export function ItemDetail({ item, resetToken, mode, busy, onSave, onEnrich, onDelete, onRemoveAttachment, onOpenAttachment }: ItemDetailProps) {
  const [draft, setDraft] = useState<Item | null>(item);
  const [authorsText, setAuthorsText] = useState('');
  const [kwText, setKwText] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [enriching, setEnriching] = useState(false);
  const draftRef = useRef<Item | null>(draft);
  draftRef.current = draft;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const resetRef = useRef(resetToken);

  useEffect(() => {
    const externalReset = resetRef.current !== resetToken;
    resetRef.current = resetToken;
    const current = draftRef.current;
    // Se o usuário tem edições não salvas e o item só mudou por causa de marcações
    // salvas no leitor de PDF, preserva o rascunho e sincroniza apenas as marcações.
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
  }, [item?.id, item?.modified, resetToken]);

  if (!item || !draft) {
    return (
      <aside className="detail empty-detail">
        <div className="empty-detail-inner">
          <div className="empty-icon"><Icon name="book" size={26} /></div>
          <h3>Selecione um item</h3>
          <p>À direita aparecem os metadados completos, os campos que o Zotero não exporta (referências citadas, citações, palavras-chave indexadas, áreas, vínculos e acesso aberto) e os anexos no GitHub.</p>
          <p className="hint">Use <b>Adicionar</b> para incluir por DOI, título, PDF ou importar uma exportação do Zotero.</p>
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

  return (
    <aside className="detail">
      <div className="detail-scroll">
        <div className="detail-head">
          <div className="detail-type-row">
            <select
              className="select sm"
              value={draft.itemType}
              onChange={(e) => patch({ itemType: e.target.value as ItemType })}
              aria-label="Tipo do item"
            >
              {ITEM_TYPES.map((t) => (
                <option key={t} value={t}>{itemTypeLabel(t)}</option>
              ))}
            </select>
            <span className={'badge ' + (enriched ? 'green' : 'amber')}>{enriched ? 'Enriquecido' : 'Pendente'}</span>
            <span className="detail-id" title={item.id}>#{item.id.slice(0, 6)}</span>
          </div>
          <textarea
            className="detail-title-input"
            rows={3}
            value={draft.title}
            placeholder="Título do trabalho"
            onChange={(e) => patch({ title: e.target.value })}
            aria-label="Título"
          />
        </div>

        <section className="d-section">
          <h4>Metadados bibliográficos</h4>
          <div className="form-grid">
            <label className="span2">
              <span>Autores <em>um por linha — “Sobrenome, Nome”</em></span>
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
              <input
                className="input"
                value={draft.issn || draft.isbn || ''}
                onChange={(e) => patch({ issn: e.target.value })}
              />
            </label>
            <label className="span2">
              <span>
                Resumo
                {draft.abstractSource && (
                  <em>
                    {draft.abstractSource === 'crossref'
                      ? 'via Crossref'
                      : draft.abstractSource === 'europepmc'
                        ? 'via Europe PMC (PubMed)'
                        : draft.abstractSource === 'import'
                          ? 'importado'
                          : 'editado manualmente'}
                  </em>
                )}
              </span>
              <textarea className="input textarea" rows={5} value={draft.abstract ?? ''} onChange={(e) => patch({ abstract: e.target.value, abstractSource: 'manual' })} />
            </label>
            <label className="span2">
              <span>Palavras-chave do autor <em>separadas por ;</em></span>
              <input className="input" value={kwText} placeholder="bibliometria; ciência aberta" onChange={(e) => { setKwText(e.target.value); setDirty(true); }} />
            </label>
            <label className="span2">
              <span>Tags pessoais <em>separadas por ;</em></span>
              <input className="input" value={tagsText} placeholder="para ler; capítulo 2" onChange={(e) => { setTagsText(e.target.value); setDirty(true); }} />
            </label>
            <label className="span2">
              <span>Notas</span>
              <textarea className="input textarea" rows={3} value={draft.notes ?? ''} onChange={(e) => patch({ notes: e.target.value })} />
            </label>
          </div>
        </section>

        <section className="d-section">
          <div className="section-head">
            <h4>Metadados enriquecidos</h4>
            <button className="btn primary sm" onClick={handleEnrich} disabled={busy || enriching || saving} title="Buscar no Crossref, Europe PMC e OpenAlex">
              <Icon name="sparkles" size={14} /> {enriching ? 'Enriquecendo…' : enriched ? 'Re-enriquecer' : 'Enriquecer'}
            </button>
          </div>
          {enriched ? (
            <p className="enrich-meta">
              Atualizado em {formatDateShort(item.enrichedAt)}
              {item.enrichmentSources?.length ? ` via ${item.enrichmentSources.map((s) => (s === 'openalex' ? 'OpenAlex' : s === 'crossref' ? 'Crossref' : s === 'europepmc' ? 'Europe PMC' : s)).join(' + ')}` : ''}
            </p>
          ) : (
            <p className="hint">
              O botão busca no Crossref e no Europe PMC (resumo, palavras-chave e áreas, dados reais das editoras/indexadores)
              e no OpenAlex só campos objetivos: citações, acesso aberto, vínculos e referências. Nada gerado por IA.
            </p>
          )}

          <div className="metric-grid">
            <div className="metric">
              <span>Citações</span>
              <b>{item.citedByCount != null ? item.citedByCount.toLocaleString('pt-BR') : '—'}</b>
            </div>
            <div className="metric">
              <span>Referências</span>
              <b>{item.referenceCount != null ? item.referenceCount.toLocaleString('pt-BR') : item.references?.length ? item.references.length : '—'}</b>
            </div>
            <div className="metric">
              <span>Acesso aberto</span>
              <b>
                {item.openAccess
                  ? item.openAccess.isOa
                    ? (item.openAccess.status ? item.openAccess.status.toUpperCase() : 'Sim')
                    : 'Não'
                  : '—'}
              </b>
            </div>
          </div>

          {(item.openAccess?.url || item.openAccess?.pdfUrl) && (
            <div className="oa-links">
              {item.openAccess?.pdfUrl && (
                <a className="chip-link" href={item.openAccess.pdfUrl} target="_blank" rel="noreferrer">
                  <Icon name="file" size={13} /> PDF em acesso aberto
                </a>
              )}
              {item.openAccess?.url && (
                <a className="chip-link" href={item.openAccess.url} target="_blank" rel="noreferrer">
                  <Icon name="external" size={13} /> Página OA
                </a>
              )}
            </div>
          )}

          {keywordsPlus.length > 0 && (
            <div className="chip-block">
              <div className="chip-label">Palavras-chave indexadas <em>MeSH / indexadores</em></div>
              <div className="chips">
                {keywordsPlus.map((k) => (
                  <span className="chip" key={k}>{k}</span>
                ))}
              </div>
            </div>
          )}

          {concepts.length > 0 && (
            <div className="chip-block">
              <div className="chip-label">Conceitos</div>
              <div className="chips">
                {concepts.map((c) => (
                  <span className="chip soft" key={c.name} title={c.score != null ? `score ${c.score.toFixed(2)}` : undefined}>{c.name}</span>
                ))}
              </div>
            </div>
          )}

          {(draft.topics?.length ?? 0) > 0 && (
            <div className="kv-line"><b>Tópicos:</b> {draft.topics!.join('; ')}</div>
          )}
          {(draft.subjects?.length ?? 0) > 0 && (
            <div className="kv-line"><b>Áreas:</b> {draft.subjects!.join('; ')}</div>
          )}
          {(draft.countries?.length ?? 0) > 0 && (
            <div className="kv-line"><b>Países:</b> {draft.countries!.join(', ')}</div>
          )}
          {(draft.institutions?.length ?? 0) > 0 && (
            <div className="kv-line clamp"><b>Instituições:</b> {draft.institutions!.join('; ')}</div>
          )}
          {(draft.affiliations?.length ?? 0) > 0 && (
            <details className="refs">
              <summary>Vínculos institucionais ({draft.affiliations!.length})</summary>
              <ul className="ref-list">
                {draft.affiliations!.map((a, i) => (
                  <li key={i}>{a}</li>
                ))}
              </ul>
            </details>
          )}

          <details className="refs" open={false}>
            <summary>Referências citadas ({draft.references?.length ?? 0})</summary>
            {draft.references?.length ? (
              <ol className="ref-list numbered">
                {draft.references.slice(0, 400).map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ol>
            ) : (
              <p className="hint">Nenhuma referência citada disponível. Re-enriqueça o item: o app tenta obter a lista pela Crossref ou resolver as obras referenciadas no OpenAlex.</p>
            )}
            {draft.referencedWorks?.length > 0 && (
              <p className="hint">IDs OpenAlex das obras referenciadas: {draft.referencedWorks.length} (usados para montar a lista quando a Crossref não a fornece).</p>
            )}
          </details>
        </section>

        <section className="d-section">
          <div className="section-head">
            <h4>Anexos <em>{draft.attachments.length}</em></h4>
          </div>
          {draft.attachments.length === 0 ? (
            <p className="hint">Sem PDF anexado. Use “Adicionar → PDF”; depois clique no anexo para ler e marcar.</p>
          ) : (
            <div className="att-list">
              {draft.attachments.map((a) => {
                const annCount = (draft.annotations ?? []).filter((x) => x.attachmentId === a.id).length;
                const canOpen = Boolean(a.fileId);
                return (
                  <div className="att-row" key={a.id}>
                    <Icon name="file" size={15} />
                    {canOpen ? (
                      <button className="att-name att-open" onClick={() => onOpenAttachment(item, a)} title="Abrir PDF e fazer marcações">
                        {a.name}
                      </button>
                    ) : (
                      <span className="att-name" title={a.name}>{a.name}</span>
                    )}
                    {annCount > 0 && (
                      <span className="att-ann-count" title={`${annCount} marcação(ões)`}>{annCount}</span>
                    )}
                    <span className="att-size">{formatBytes(a.size)}</span>
                    {canOpen ? (
                      <button className="icon-btn" onClick={() => onOpenAttachment(item, a)} title="Abrir PDF e fazer marcações" aria-label={`Abrir PDF ${a.name}`}>
                        <Icon name="book" size={14} />
                      </button>
                    ) : (
                      <span className="att-local" title="PDF sem bytes neste navegador: remova e envie de novo">sem arquivo</span>
                    )}
                    {a.webViewLink && (
                      <a className="icon-btn" href={a.webViewLink} target="_blank" rel="noreferrer" title="Abrir no GitHub">
                        <Icon name="external" size={14} />
                      </a>
                    )}
                    <button className="icon-btn danger" onClick={() => onRemoveAttachment(item, a)} title="Remover anexo" disabled={saving || enriching}>
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          {draft.attachments.length > 0 && (
            <p className="hint">Clique no PDF para ler e marcar. No modo local ele fica no IndexedDB deste navegador; conectado, em <code>attachments/</code> no GitHub.</p>
          )}
        </section>
      </div>

      <div className="detail-footer">
        {dirty ? (
          <div className="save-bar">
            <span><span className="status-dot amber" /> Alterações não salvas</span>
            <div>
              <button className="btn sm" onClick={discard} disabled={saving}>Descartar</button>
              <button className="btn primary sm" onClick={handleSave} disabled={saving}>{saving ? 'Salvando…' : 'Salvar'}</button>
            </div>
          </div>
        ) : (
          <div className="detail-footer-row">
            <button className="btn danger-ghost sm" onClick={() => onDelete(item)} disabled={busy || enriching}>
              <Icon name="trash" size={14} /> Excluir item…
            </button>
            <span className="saved-note">Salvo {formatDateShort(item.modified)}</span>
          </div>
        )}
      </div>
    </aside>
  );
}
