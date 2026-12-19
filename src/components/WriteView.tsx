import { useEffect, useMemo, useRef, useState } from 'react';
import type { Item } from '../types';
import {
  CITATION_STYLES,
  bibliographyFor,
  citationStyleLabel,
  copyText,
  inTextCitation,
  type CitationStyle,
} from '../lib/citations';
import { downloadText } from '../lib/exporters';
import { compactAuthors } from '../lib/onlineSearch';
import { Icon } from './Icon';

const DRAFT_KEY = 'lsd_writer_v1';
const STYLE_KEY = 'lsd_citation_style';
const MAX_RESULTS = 80;

interface WriteViewProps {
  items: Item[];
  onToast: (kind: 'info' | 'success' | 'error', text: string) => void;
}

function stripAccents(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sanitizeDraft(html: string): string {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  tpl.content.querySelectorAll('script,iframe,object,embed,link,style,meta').forEach((n) => n.remove());
  tpl.content.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      if (/^on/i.test(attr.name)) el.removeAttribute(attr.name);
    }
  });
  return tpl.innerHTML;
}

function loadInitialStyle(): CitationStyle {
  try {
    const saved = localStorage.getItem(STYLE_KEY);
    if (saved && CITATION_STYLES.some((s) => s.id === saved)) return saved as CitationStyle;
  } catch {
    // mantém o padrão
  }
  return 'abnt';
}

/**
 * “Citar e escrever”: rascunho com citações dinâmicas no estilo escolhido e bibliografia automática.
 * O texto fica salvo neste navegador e pode ser levado para o Word (.doc) ou para o Google Docs.
 */
export function WriteView({ items, onToast }: WriteViewProps) {
  const [style, setStyle] = useState<CitationStyle>(loadInitialStyle);
  const [query, setQuery] = useState('');
  const [citedIds, setCitedIds] = useState<string[]>([]);
  const [words, setWords] = useState(0);
  const [savedAt, setSavedAt] = useState<Date | null>(null);

  const editorRef = useRef<HTMLDivElement>(null);
  const pickerInputRef = useRef<HTMLInputElement>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const saveTimer = useRef<number | null>(null);
  const loadedRef = useRef(false);

  const byId = useMemo(() => new Map(items.map((it) => [it.id, it])), [items]);
  const citedItems = useMemo(
    () => citedIds.map((id) => byId.get(id)).filter((it): it is Item => Boolean(it)),
    [citedIds, byId],
  );
  const bibliography = useMemo(
    () => bibliographyFor(citedItems, style, citedIds),
    [citedItems, style, citedIds],
  );

  const filtered = useMemo(() => {
    const tokens = stripAccents(query.trim()).split(/\s+/).filter(Boolean);
    const list = tokens.length
      ? items.filter((it) => {
          const hay = stripAccents(
            [
              it.title || '',
              ...(it.authors ?? []).map((a) => [a.given, a.family, a.name].filter(Boolean).join(' ')),
              it.year != null ? String(it.year) : '',
              it.source || '',
              (it.tags ?? []).join(' '),
            ].join(' '),
          );
          return tokens.every((t) => hay.includes(t));
        })
      : items;
    return list;
  }, [items, query]);

  /** Reaplica o estilo em todas as citações do texto e recalcula a bibliografia. */
  function applyStyle() {
    const ed = editorRef.current;
    if (!ed) return;
    const order: string[] = [];
    const spans = Array.from(ed.querySelectorAll<HTMLElement>('.wr-cite[data-id]'));
    for (const sp of spans) {
      const id = sp.dataset.id || '';
      if (id && !order.includes(id)) order.push(id);
    }
    const numbers = new Map(order.map((id, i) => [id, i + 1]));
    for (const sp of spans) {
      const it = byId.get(sp.dataset.id || '');
      if (it) {
        sp.textContent = inTextCitation(it, style, numbers.get(it.id));
        sp.title = `Citação ${citationStyleLabel(style)} · ${it.title || ''}`;
      } else {
        sp.textContent = '(referência removida)';
        sp.removeAttribute('title');
      }
    }
    const plain = ed.innerText.replace(/\u00a0/g, ' ').trim();
    setWords(plain ? plain.split(/\s+/).length : 0);
    setCitedIds((prev) => (prev.length === order.length && prev.every((id, i) => id === order[i]) ? prev : order));
  }

  function saveDraftNow() {
    const ed = editorRef.current;
    if (!ed) return;
    const stamp = new Date();
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ html: ed.innerHTML, updatedAt: stamp.toISOString() }));
      setSavedAt(stamp);
    } catch {
      // localStorage indisponível: o texto continua na tela
    }
  }

  function scheduleSave() {
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(saveDraftNow, 500);
  }

  // Carrega o rascunho salvo uma única vez.
  useEffect(() => {
    const ed = editorRef.current;
    if (!ed || loadedRef.current) return;
    loadedRef.current = true;
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (raw) {
        const draft = JSON.parse(raw) as { html?: string; updatedAt?: string };
        if (typeof draft.html === 'string') ed.innerHTML = sanitizeDraft(draft.html);
        if (draft.updatedAt) setSavedAt(new Date(draft.updatedAt));
      }
    } catch {
      // rascunho inválido: começa vazio
    }
  }, []);

  // Mantém os textos das citações e a bibliografia em dia quando o estilo ou a biblioteca mudam.
  useEffect(() => {
    applyStyle();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [style, items]);

  // Salva ao sair da tela.
  useEffect(() => {
    return () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      const ed = editorRef.current;
      if (ed && loadedRef.current) {
        try {
          localStorage.setItem(DRAFT_KEY, JSON.stringify({ html: ed.innerHTML, updatedAt: new Date().toISOString() }));
        } catch {
          // ignora
        }
      }
    };
  }, []);

  // Guarda a última posição do cursor dentro do editor (o clique no painel não tira a seleção).
  useEffect(() => {
    const onSel = () => {
      const sel = window.getSelection();
      const ed = editorRef.current;
      if (!sel || !sel.rangeCount || !ed) return;
      const r = sel.getRangeAt(0);
      if (ed.contains(r.commonAncestorContainer)) savedRangeRef.current = r.cloneRange();
    };
    document.addEventListener('selectionchange', onSel);
    return () => document.removeEventListener('selectionchange', onSel);
  }, []);

  function changeStyle(next: CitationStyle) {
    setStyle(next);
    try {
      localStorage.setItem(STYLE_KEY, next);
    } catch {
      // ignora
    }
  }

  function insertCitation(item: Item) {
    const ed = editorRef.current;
    if (!ed) return;
    ed.focus();
    let range: Range;
    const saved = savedRangeRef.current;
    if (saved && ed.contains(saved.commonAncestorContainer)) {
      range = saved.cloneRange();
    } else {
      range = document.createRange();
      range.selectNodeContents(ed);
      range.collapse(false);
    }
    const before = (() => {
      const pre = range.cloneRange();
      pre.selectNodeContents(ed);
      try {
        pre.setEnd(range.startContainer, range.startOffset);
      } catch {
        return '';
      }
      return pre.toString();
    })();
    range.deleteContents();
    const span = document.createElement('span');
    span.className = 'wr-cite';
    span.dataset.id = item.id;
    span.contentEditable = 'false';
    span.textContent = inTextCitation(item, style, citedIds.length + 1);
    const frag = document.createDocumentFragment();
    if (before && !/\s$/.test(before)) frag.appendChild(document.createTextNode(' '));
    frag.appendChild(span);
    const tail = document.createTextNode('\u00a0');
    frag.appendChild(tail);
    range.insertNode(frag);
    const sel = window.getSelection();
    const caret = document.createRange();
    caret.setStartAfter(tail);
    caret.collapse(true);
    sel?.removeAllRanges();
    sel?.addRange(caret);
    savedRangeRef.current = caret.cloneRange();
    applyStyle();
    scheduleSave();
  }

  function onEditorInput() {
    applyStyle();
    scheduleSave();
  }

  function onEditorPaste(e: React.ClipboardEvent<HTMLDivElement>) {
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain');
    if (!text) return;
    const sel = window.getSelection();
    const ed = editorRef.current;
    if (!sel || !sel.rangeCount || !ed) return;
    const range = sel.getRangeAt(0);
    if (!ed.contains(range.commonAncestorContainer)) return;
    range.deleteContents();
    const node = document.createTextNode(text);
    range.insertNode(node);
    const after = document.createRange();
    after.setStartAfter(node);
    after.collapse(true);
    sel.removeAllRanges();
    sel.addRange(after);
    savedRangeRef.current = after.cloneRange();
    applyStyle();
    scheduleSave();
  }

  function clearDraft() {
    if (!window.confirm('Limpar o texto e as citações? O rascunho salvo será apagado.')) return;
    const ed = editorRef.current;
    if (ed) ed.innerHTML = '';
    savedRangeRef.current = null;
    try {
      localStorage.removeItem(DRAFT_KEY);
    } catch {
      // ignora
    }
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    setSavedAt(null);
    applyStyle();
    ed?.focus();
    onToast('info', 'Rascunho limpo.');
  }

  function focusPicker() {
    const input = pickerInputRef.current;
    if (!input) return;
    input.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    input.focus();
  }

  /** HTML do corpo do texto com as citações já resolvidas (sem destaque visual). */
  function bodyHtml(): string {
    const ed = editorRef.current;
    if (!ed) return '';
    const clone = ed.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('.wr-cite').forEach((sp) => {
      sp.replaceWith(document.createTextNode(sp.textContent || ''));
    });
    let html = clone.innerHTML.replace(/&nbsp;/g, ' ').replace(/\u00a0/g, ' ');
    html = html.replace(/\r?\n/g, '<br>');
    if (!/<(p|div|h[1-6]|ul|ol|blockquote|table)[\s>]/i.test(html)) {
      html = `<p style="margin:0 0 10pt 0;text-align:justify">${html}</p>`;
    } else {
      html = html
        .replace(/<div(\s[^>]*)?>/gi, '<p style="margin:0 0 10pt 0;text-align:justify">')
        .replace(/<\/div>/gi, '</p>');
    }
    return html;
  }

  function bibHtml(): string {
    return bibliography
      .map(
        (b) =>
          `<p class="bib" style="margin:0 0 8pt 0;padding-left:24pt;text-indent:-24pt;text-align:left">${escapeHtml(b.text)}</p>`,
      )
      .join('');
  }

  function exportWord() {
    const body = bodyHtml();
    const refs = bibHtml();
    const doc = `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head>
<meta charset="utf-8">
<title>Documento Kalim</title>
<!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom></w:WordDocument></xml><![endif]-->
<style>
@page { size: 21cm 29.7cm; margin: 2.5cm; }
body { font-family: 'Times New Roman', Times, serif; font-size: 12pt; line-height: 150%; color: #000; }
p { margin: 0 0 10pt 0; text-align: justify; }
h2.bib { font-size: 12pt; font-weight: bold; margin: 18pt 0 10pt 0; }
p.bib { margin: 0 0 8pt 0; padding-left: 24pt; text-indent: -24pt; text-align: left; }
</style>
</head>
<body>
${body || '<p></p>'}
${bibliography.length ? `<h2 class="bib">Referências</h2>${refs}` : ''}
</body>
</html>`;
    const date = new Date().toISOString().slice(0, 10);
    downloadText(`kalim-texto-${date}.doc`, doc, 'application/msword');
    onToast('success', 'Arquivo do Word baixado (.doc) com citações e referências.');
  }

  function plainText(): string {
    const ed = editorRef.current;
    const text = ed ? ed.innerText.replace(/\u00a0/g, ' ').trim() : '';
    const refs = bibliography.map((b) => b.text).join('\n');
    return [text, bibliography.length ? `Referências\n${refs}` : ''].filter(Boolean).join('\n\n');
  }

  async function copyForDocs() {
    const body = bodyHtml();
    const refs = bibHtml();
    const html = `<div style="font-family:Arial,sans-serif;font-size:12pt;line-height:1.5;color:#000">${body}${
      bibliography.length ? `<p style="font-weight:bold;margin:18pt 0 8pt 0">Referências</p>${refs}` : ''
    }</div>`;
    const plain = plainText();
    let ok = false;
    try {
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/html': new Blob([html], { type: 'text/html' }),
            'text/plain': new Blob([plain], { type: 'text/plain' }),
          }),
        ]);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) ok = await copyText(plain);
    onToast(
      ok ? 'success' : 'error',
      ok
        ? 'Texto com citações e referências copiado. Cole no Google Docs ou no Word.'
        : 'Não foi possível copiar para a área de transferência.',
    );
  }

  const hasContent = words > 0 || citedIds.length > 0;
  const shown = filtered.slice(0, MAX_RESULTS);
  const savedLabel = savedAt
    ? `Rascunho salvo às ${savedAt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
    : 'Salvamento automático';

  return (
    <div className="wr">
      <div className="wr-bar">
        <div className="wr-head">
          <b><Icon name="edit" size={16} /> Citar e escrever</b>
          <span className="wr-sub">Citações dinâmicas e referências no estilo escolhido</span>
        </div>
        <div className="wr-actions">
          <label className="wr-style">
            <span>Estilo</span>
            <select
              className="cite-style"
              value={style}
              onChange={(e) => changeStyle(e.target.value as CitationStyle)}
              aria-label="Estilo de citação e referências"
              title="Estilo das citações no texto e da lista de referências"
            >
              {CITATION_STYLES.map((s) => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </select>
          </label>
          <button type="button" className="btn sm" onClick={focusPicker} title="Buscar uma referência e inserir no texto">
            <Icon name="plus" size={13} /> Inserir citação
          </button>
          <button type="button" className="btn sm" onClick={() => void copyForDocs()} disabled={!hasContent} title="Copia texto + citações + referências formatados para colar no Google Docs ou Word">
            <Icon name="copy" size={13} /> Google Docs
          </button>
          <button type="button" className="btn sm" onClick={exportWord} disabled={!hasContent} title="Baixa um arquivo .doc com citações e referências para abrir no Word">
            <Icon name="download" size={13} /> Word (.doc)
          </button>
          <button type="button" className="qa-btn wr-clear" onClick={clearDraft} disabled={!hasContent} title="Limpar rascunho" aria-label="Limpar rascunho">
            <Icon name="trash" size={15} />
          </button>
        </div>
      </div>

      <div className="wr-body">
        <div className="wr-paper">
          <div className="wr-sheet">
            <div
              ref={editorRef}
              className="wr-editor"
              contentEditable
              suppressContentEditableWarning
              spellCheck
              role="textbox"
              aria-multiline="true"
              aria-label="Texto do documento"
              data-placeholder="Comece a escrever… Use o painel ao lado para inserir citações no estilo escolhido. As Referências são montadas automaticamente."
              onInput={onEditorInput}
              onPaste={onEditorPaste}
            />
            {citedItems.length > 0 && (
              <div className="wr-bib" aria-label="Referências geradas automaticamente">
                <h3>Referências</h3>
                {bibliography.map((b) => (
                  <p key={b.id} className="wr-bib-item">{b.text}</p>
                ))}
              </div>
            )}
          </div>
          <div className="wr-foot">
            <span>{words} {words === 1 ? 'palavra' : 'palavras'}</span>
            {citedItems.length > 0 && (
              <span>· {citedItems.length} {citedItems.length === 1 ? 'referência citada' : 'referências citadas'}</span>
            )}
            <span className="wr-foot-spacer" />
            <span>{savedLabel}</span>
          </div>
        </div>

        <aside className="wr-picker" aria-label="Inserir citação da biblioteca">
          <div className="wr-picker-head">
            <b>Referências da biblioteca</b>
            <div className="wr-search">
              <Icon name="search" size={14} />
              <input
                ref={pickerInputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar por autor, título, ano…"
                aria-label="Buscar referência para citar"
                autoComplete="off"
                spellCheck={false}
              />
              {query && (
                <button type="button" onClick={() => setQuery('')} aria-label="Limpar busca" title="Limpar busca">
                  <Icon name="x" size={12} />
                </button>
              )}
            </div>
          </div>
          <div className="wr-results">
            {items.length === 0 && (
              <p className="wr-empty">Sua biblioteca está vazia. Adicione referências na Biblioteca para citá-las aqui.</p>
            )}
            {items.length > 0 && filtered.length === 0 && (
              <p className="wr-empty">Nenhuma referência encontrada para “{query.trim()}”.</p>
            )}
            {shown.map((it) => {
              const isCited = citedIds.includes(it.id);
              const num = citedIds.indexOf(it.id) + 1;
              return (
                <button
                  key={it.id}
                  type="button"
                  className={'wr-res' + (isCited ? ' cited' : '')}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => insertCitation(it)}
                  title={`Inserir citação ${citationStyleLabel(style)}: ${inTextCitation(it, style, num > 0 ? num : citedIds.length + 1)}`}
                >
                  <span className="wr-res-main">
                    <span className="wr-res-title">{it.title || '(sem título)'}</span>
                    <span className="wr-res-meta">
                      {it.authors.length > 0 && <span>{compactAuthors(it.authors.map((au) => au.name || [au.given, au.family].filter(Boolean).join(' ')), 3)}</span>}
                      {it.year != null && <span>{it.year}</span>}
                      {it.source && <span className="wr-res-source">{it.source}</span>}
                    </span>
                  </span>
                  <span className="wr-res-cite">{inTextCitation(it, style, num > 0 ? num : citedIds.length + 1)}</span>
                  <span className="wr-res-plus" aria-hidden="true"><Icon name={isCited ? 'check' : 'plus'} size={14} /></span>
                </button>
              );
            })}
          </div>
          <div className="wr-picker-foot">
            {filtered.length > shown.length ? `Mostrando ${shown.length} de ${filtered.length}` : `${filtered.length} ${filtered.length === 1 ? 'referência' : 'referências'}`}
            {' · '}clique para inserir no cursor
          </div>
        </aside>
      </div>
    </div>
  );
}
