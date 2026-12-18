import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { pdfjs } from '../lib/pdfjs';
import { canonicalTag } from '../lib/matrix';
import { countryName, formatAuthorFull, formatAuthorsShort, nowIso, tagColorIndex, uid, uniqueStrings } from '../lib/util';
import type { Annotation, AnnotationColor, AnnotationRect, AnnotationStyle, Attachment, Item } from '../types';
import { Icon } from './Icon';

const COLORS: Array<{ id: AnnotationColor; label: string; swatch: string }> = [
  { id: 'yellow', label: 'Amarelo', swatch: '#f6d743' },
  { id: 'green', label: 'Verde', swatch: '#5fd07a' },
  { id: 'blue', label: 'Azul', swatch: '#62a9f5' },
  { id: 'pink', label: 'Rosa', swatch: '#f58ab8' },
  { id: 'purple', label: 'Roxo', swatch: '#b592f5' },
];

const STYLES: Array<{ id: AnnotationStyle; label: string; title: string }> = [
  { id: 'highlight', label: 'Destaque', title: 'Destacar trecho' },
  { id: 'underline', label: 'Sublinhado', title: 'Sublinhar trecho' },
  { id: 'strikethrough', label: 'Tachado', title: 'Tachar trecho' },
];

const MIN_SCALE = 0.4;
const MAX_SCALE = 4;

interface PdfViewerProps {
  item: Item;
  attachment: Attachment;
  annotations: Annotation[];
  /** Tags já usadas em marcações da biblioteca (para reaproveitar a mesma coluna). */
  knownTags: string[];
  /** Página inicial ao abrir (ex.: clique num trecho da matriz). */
  initialPage?: number;
  loadBlob: (attachment: Attachment) => Promise<Blob>;
  onChange: (next: Annotation[]) => void;
  onClose: () => void;
}

interface PendingSelection {
  text: string;
  rects: AnnotationRect[];
  left: number;
  top: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Limpa o texto selecionado: remove hífens de quebra de linha e espaços duplicados. */
function cleanSelection(value: string): string {
  return String(value || '')
    .replace(/\u00ad/g, '')
    .replace(/([a-zà-ÿ])-\s*\n\s*([a-zà-ÿ])/g, '$1$2')
    .replace(/\s*\n\s*/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/** Junta retângulos da mesma linha (a seleção costuma vir fragmentada em vários spans). */
function mergeRects(rects: AnnotationRect[]): AnnotationRect[] {
  const sorted = [...rects].sort((a, b) => a.y - b.y || a.x - b.x);
  const out: AnnotationRect[] = [];
  for (const r of sorted) {
    const prev = out[out.length - 1];
    if (prev) {
      const overlap = Math.min(prev.y + prev.h, r.y + r.h) - Math.max(prev.y, r.y);
      const minH = Math.min(prev.h, r.h);
      const gap = r.x - (prev.x + prev.w);
      if (minH > 0 && overlap >= minH * 0.55 && gap >= -0.003 && gap <= 0.015) {
        const right = Math.max(prev.x + prev.w, r.x + r.w);
        const bottom = Math.max(prev.y + prev.h, r.y + r.h);
        prev.x = Math.min(prev.x, r.x);
        prev.y = Math.min(prev.y, r.y);
        prev.w = right - prev.x;
        prev.h = bottom - prev.y;
        continue;
      }
    }
    out.push({ ...r });
  }
  return out;
}

function AnnotationCard({
  ann,
  active,
  knownTags,
  onJump,
  onUpdate,
  onDelete,
}: {
  ann: Annotation;
  active: boolean;
  knownTags: string[];
  onJump: () => void;
  onUpdate: (patch: Partial<Annotation>) => void;
  onDelete: () => void;
}) {
  const [note, setNote] = useState(ann.note ?? '');
  const [tag, setTag] = useState(ann.tag ?? '');
  const savedTagRef = useRef(ann.tag ?? '');
  useEffect(() => {
    setNote(ann.note ?? '');
  }, [ann.id, ann.note]);
  useEffect(() => {
    setTag(ann.tag ?? '');
    savedTagRef.current = ann.tag ?? '';
  }, [ann.id, ann.tag]);
  const dirty = note !== (ann.note ?? '');
  const trimmedTag = tag.replace(/\s+/g, ' ').trim();

  function commitTag(raw: string) {
    const next = canonicalTag(raw, knownTags) ?? '';
    if (next === savedTagRef.current) {
      if (raw !== next) setTag(next);
      return;
    }
    savedTagRef.current = next;
    setTag(next);
    onUpdate({ tag: next || undefined });
  }

  return (
    <div className={'ann-card' + (active ? ' active' : '')} id={`ann-card-${ann.id}`}>
      <div className="ann-card-head">
        <button className="ann-page" onClick={onJump} title="Ir para a página">
          p. {ann.page}
        </button>
        <span className={`ann-dot hl-${ann.color}`} />
        <span className="ann-date">{new Date(ann.created).toLocaleDateString('pt-BR')}</span>
        <button className="icon-btn danger" onClick={onDelete} title="Excluir marcação" aria-label="Excluir marcação">
          <Icon name="trash" size={13} />
        </button>
      </div>
      <blockquote className="ann-text" title={ann.text}>{ann.text}</blockquote>
      <div className="ann-tag-row">
        <i className={'tag-dot' + (trimmedTag ? ' tag-c' + tagColorIndex(trimmedTag) : '')} aria-hidden="true" />
        <input
          className="ann-tag"
          id={`ann-tag-${ann.id}`}
          list="ann-tag-options"
          value={tag}
          maxLength={40}
          placeholder="Tag da coluna (ex.: método, lacuna…)"
          aria-label="Tag da coluna na matriz de síntese"
          onChange={(e) => setTag(e.target.value)}
          onBlur={(e) => commitTag(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitTag(e.currentTarget.value);
              e.currentTarget.blur();
            }
          }}
        />
      </div>
      <textarea
        className="ann-note"
        rows={2}
        placeholder="Adicionar nota…"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            if (dirty) onUpdate({ note: note.trim() || undefined });
          }
        }}
      />
      {dirty && (
        <div className="ann-note-actions">
          <button className="btn sm" onClick={() => setNote(ann.note ?? '')}>Cancelar</button>
          <button className="btn primary sm" onClick={() => onUpdate({ note: note.trim() || undefined })}>Salvar nota</button>
        </div>
      )}
    </div>
  );
}

function openAccessLabel(item: Item): string {
  const oa = item.openAccess;
  if (!oa) return '—';
  if (!oa.isOa) return 'Não';
  return oa.status ? oa.status.toUpperCase() : 'Sim';
}

/** Painel discreto da ficha do artigo ao lado do PDF: cada campo separado. */
function PdfMetaPanel({ item }: { item: Item }) {
  const inst = item.institutions ?? [];
  const aff = item.affiliations ?? [];
  const countries = uniqueStrings((item.countries ?? []).map(countryName).filter(Boolean));
  const authorsFull = item.authors.map((a) => formatAuthorFull(a)).join('; ');
  const iesText = inst.length
    ? inst.slice(0, 2).join(' · ') + (inst.length > 2 ? ` +${inst.length - 2}` : '')
    : '—';
  const iesTitle = inst.length ? inst.join('\n') : aff.length ? aff.join('\n') : undefined;
  const refs = item.referenceCount ?? (item.references?.length || null);
  const fmt = (n: number | null | undefined) => (n != null ? n.toLocaleString('pt-BR') : '—');

  return (
    <details className="pdf-ficha" open>
      <summary>
        <span>Ficha do artigo</span>
        <em>{item.year ?? '—'}{item.source ? ` · ${item.source}` : ''}</em>
      </summary>
      <dl className="pdf-fields">
        <div>
          <dt>Ano</dt>
          <dd>{item.year ?? '—'}</dd>
        </div>
        <div>
          <dt>Citações</dt>
          <dd>{fmt(item.citedByCount)}</dd>
        </div>
        <div className="wide">
          <dt>Autor</dt>
          <dd className="clamp" title={authorsFull || undefined}>{authorsFull || '—'}</dd>
        </div>
        <div>
          <dt>Periódico</dt>
          <dd className="clamp" title={item.source || undefined}>{item.source || '—'}</dd>
        </div>
        <div>
          <dt>Acesso</dt>
          <dd>{openAccessLabel(item)}</dd>
        </div>
        <div className="wide">
          <dt>IES</dt>
          <dd className="clamp" title={iesTitle}>{iesText}</dd>
        </div>
        <div>
          <dt>País</dt>
          <dd>{countries.length ? countries.join(' · ') : '—'}</dd>
        </div>
        <div>
          <dt>Referências</dt>
          <dd>{fmt(refs)}</dd>
        </div>
        {item.doi && (
          <div className="wide">
            <dt>DOI</dt>
            <dd>
              <a href={`https://doi.org/${item.doi}`} target="_blank" rel="noreferrer" title="Abrir no doi.org">{item.doi}</a>
            </dd>
          </div>
        )}
      </dl>
    </details>
  );
}

export function PdfViewer({ item, attachment, annotations, knownTags, initialPage, loadBlob, onChange, onClose }: PdfViewerProps) {
  const [doc, setDoc] = useState<any | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [pageNum, setPageNum] = useState(1);
  const [base, setBase] = useState({ w: 612, h: 792 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pageError, setPageError] = useState('');
  const [rendering, setRendering] = useState(false);
  const [fitMode, setFitMode] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [stageW, setStageW] = useState(0);
  const [stageH, setStageH] = useState(0);
  const [pending, setPending] = useState<PendingSelection | null>(null);
  const [pendingStyle, setPendingStyle] = useState<AnnotationStyle>('highlight');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [pageInput, setPageInput] = useState('1');

  const stageRef = useRef<HTMLDivElement>(null);
  const pageWrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);

  /* Trava a rolagem da página ao fundo enquanto o leitor está aberto. */
  useEffect(() => {
    const html = document.documentElement;
    const prevHtml = html.style.overflow;
    const prevBody = document.body.style.overflow;
    html.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    return () => {
      html.style.overflow = prevHtml;
      document.body.style.overflow = prevBody;
    };
  }, []);

  /* Mede a área disponível para o modo "ajustar à largura". */
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      setStageW(el.clientWidth);
      setStageH(el.clientHeight);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /* Carrega o PDF (do GitHub ou do IndexedDB, conforme o adaptador). */
  useEffect(() => {
    let cancelled = false;
    let task: any = null;
    let loadedDoc: any = null;
    setDoc(null);
    setError('');
    setPageError('');
    setLoading(true);
    setPending(null);
    setPageNum(1);
    setPageInput('1');
    setFitMode(true);
    setActiveId(null);
    (async () => {
      try {
        const blob = await loadBlob(attachment);
        const buf = await blob.arrayBuffer();
        if (cancelled) return;
        task = pdfjs.getDocument({ data: new Uint8Array(buf) });
        const d = await task.promise;
        if (cancelled) {
          void d.destroy();
          return;
        }
        loadedDoc = d;
        const first = await d.getPage(1);
        const vp = first.getViewport({ scale: 1 });
        setBase({ w: vp.width, h: vp.height });
        setNumPages(d.numPages);
        if (initialPage && initialPage > 1) {
          const start = clamp(Math.round(initialPage), 1, d.numPages);
          setPageNum(start);
          setPageInput(String(start));
        }
        setDoc(d);
        setLoading(false);
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : 'Não foi possível abrir o PDF.');
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
      const d = loadedDoc;
      const t = task;
      // Pequeno atraso: evita destruir o documento enquanto o StrictMode remonta o efeito.
      window.setTimeout(() => {
        try {
          t?.destroy?.();
        } catch {
          /* ignora */
        }
        if (d) {
          try {
            void d.destroy();
          } catch {
            /* ignora */
          }
        }
      }, 0);
    };
  }, [attachment.id, loadBlob]);

  const fitScale = useMemo(() => {
    if (!base.w || !base.h || !stageW) return 1;
    const byWidth = (stageW - 48) / base.w;
    const byHeight = stageH > 240 ? (stageH - 40) / base.h : byWidth;
    return clamp(Math.min(byWidth, byHeight), MIN_SCALE, 2.5);
  }, [base.w, base.h, stageW, stageH]);

  const scale = fitMode ? fitScale : zoom;

  /* Renderiza a página atual: canvas + camada de texto selecionável. */
  useEffect(() => {
    if (!doc) return;
    let cancelled = false;
    let renderTask: any = null;
    let textLayer: any = null;
    setRendering(true);
    setPageError('');
    setPending(null);
    (async () => {
      try {
        const page = await doc.getPage(pageNum);
        if (cancelled) return;
        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current;
        const layer = textLayerRef.current;
        const wrap = pageWrapRef.current;
        if (!canvas || !layer || !wrap) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        const cssW = Math.floor(viewport.width);
        const cssH = Math.floor(viewport.height);
        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;
        wrap.style.width = `${cssW}px`;
        wrap.style.height = `${cssH}px`;
        wrap.style.setProperty('--total-scale-factor', String(scale));
        wrap.style.setProperty('--scale-round-x', '1px');
        wrap.style.setProperty('--scale-round-y', '1px');
        layer.innerHTML = '';
        renderTask = page.render({
          canvas,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });
        await renderTask.promise;
        if (cancelled) return;
        const textContent = await page.getTextContent();
        if (cancelled) return;
        textLayer = new pdfjs.TextLayer({ textContentSource: textContent, container: layer, viewport });
        await textLayer.render();
        if (cancelled) {
          try {
            textLayer.cancel();
          } catch {
            /* ignora */
          }
          return;
        }
        setRendering(false);
      } catch (e: any) {
        if (cancelled) return;
        const name = e?.name || '';
        if (name === 'RenderingCancelledException' || name === 'AbortException') return;
        setPageError(e instanceof Error ? e.message : 'Falha ao renderizar a página.');
        setRendering(false);
      }
    })();
    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        /* ignora */
      }
      try {
        textLayer?.cancel();
      } catch {
        /* ignora */
      }
    };
  }, [doc, pageNum, scale]);

  /* Volta ao topo ao trocar de página. */
  useEffect(() => {
    setPageInput(String(pageNum));
    if (stageRef.current) stageRef.current.scrollTop = 0;
  }, [pageNum]);

  const goToPage = useCallback(
    (n: number) => {
      if (!numPages) return;
      setPageNum(clamp(Math.round(n), 1, numPages));
    },
    [numPages],
  );

  const changeZoom = useCallback(
    (dir: 1 | -1) => {
      const next = clamp(scale + dir * 0.15, MIN_SCALE, MAX_SCALE);
      setFitMode(false);
      setZoom(next);
    },
    [scale],
  );

  /* Atalhos de teclado. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
      if (e.key === 'Escape') {
        if (pending) setPending(null);
        else onClose();
        return;
      }
      if (typing || pending) return;
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        goToPage(pageNum - 1);
      } else if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        goToPage(pageNum + 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [goToPage, onClose, pageNum, pending]);

  /* Captura a seleção de texto dentro da camada de texto. */
  const handleTextMouseUp = useCallback(() => {
    const layer = textLayerRef.current;
    const wrap = pageWrapRef.current;
    if (!layer || !wrap) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      setPending(null);
      return;
    }
    const range = sel.getRangeAt(0);
    if (!layer.contains(range.commonAncestorContainer)) {
      setPending(null);
      return;
    }
    const text = cleanSelection(sel.toString());
    if (!text) {
      setPending(null);
      return;
    }
    const box = wrap.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) return;
    const raw: AnnotationRect[] = [];
    for (const r of Array.from(range.getClientRects())) {
      if (r.width < 1 || r.height < 1) continue;
      if (r.bottom <= box.top || r.top >= box.bottom) continue;
      const x = clamp((r.left - box.left) / box.width, 0, 1);
      const y = clamp((r.top - box.top) / box.height, 0, 1);
      const w = clamp(r.width / box.width, 0, 1 - x);
      const h = clamp(r.height / box.height, 0, 1 - y);
      if (w > 0.002 && h > 0.002) raw.push({ x, y, w, h });
    }
    if (!raw.length) {
      setPending(null);
      return;
    }
    const rects = mergeRects(raw);
    const last = rects[rects.length - 1];
    const widthPx = box.width;
    const heightPx = box.height;
    const left = clamp((last.x + last.w) * widthPx, 142, Math.max(142, widthPx - 142));
    const top = clamp((last.y + last.h) * heightPx + 10, 8, Math.max(8, heightPx - 96));
    setPending({ text: text.slice(0, 2000), rects, left, top });
  }, []);

  const saveAnnotation = useCallback(
    (color: AnnotationColor) => {
      if (!pending) return;
      const ann: Annotation = {
        id: uid(),
        attachmentId: attachment.id,
        page: pageNum,
        text: pending.text,
        color,
        style: pendingStyle,
        rects: pending.rects,
        created: nowIso(),
      };
      onChange([...annotations, ann]);
      setPending(null);
      setActiveId(ann.id);
      try {
        window.getSelection()?.removeAllRanges();
      } catch {
        /* ignora */
      }
    },
    [annotations, attachment.id, onChange, pageNum, pending, pendingStyle],
  );

  const updateAnnotation = useCallback(
    (id: string, patch: Partial<Annotation>) => {
      onChange(
        annotations.map((a) => (a.id === id ? { ...a, ...patch, modified: nowIso() } : a)),
      );
    },
    [annotations, onChange],
  );

  const deleteAnnotation = useCallback(
    (id: string) => {
      onChange(annotations.filter((a) => a.id !== id));
      if (activeId === id) setActiveId(null);
    },
    [activeId, annotations, onChange],
  );

  const pageAnnotations = useMemo(() => annotations.filter((a) => a.page === pageNum), [annotations, pageNum]);
  const sortedAnnotations = useMemo(
    () => [...annotations].sort((a, b) => a.page - b.page || a.created.localeCompare(b.created)),
    [annotations],
  );
  const tagOptions = useMemo(
    () =>
      uniqueStrings([...knownTags, ...annotations.map((a) => a.tag || '')].map((t) => t.trim()).filter(Boolean)).sort((a, b) =>
        a.localeCompare(b, 'pt-BR', { sensitivity: 'base' }),
      ),
    [knownTags, annotations],
  );

  const jumpTo = useCallback(
    (ann: Annotation) => {
      setActiveId(ann.id);
      if (ann.page !== pageNum) setPageNum(ann.page);
      window.setTimeout(() => {
        document.getElementById(`ann-card-${ann.id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }, 30);
    },
    [pageNum],
  );

  return (
    <div className="pdf-viewer" role="dialog" aria-modal="true" aria-label={`Leitor de PDF: ${attachment.name}`}>
      <header className="pdf-topbar">
        <div className="pdf-title" title={attachment.name}>
          <Icon name="file" size={16} />
          <span>{attachment.name}</span>
        </div>
        <div className="pdf-tools">
          <div className="pdf-group">
            <button className="btn sm" onClick={() => goToPage(pageNum - 1)} disabled={pageNum <= 1 || !doc} title="Página anterior (←)" aria-label="Página anterior">‹</button>
            <input
              className="pdf-page-input"
              value={pageInput}
              inputMode="numeric"
              aria-label="Página"
              onChange={(e) => setPageInput(e.target.value.replace(/[^0-9]/g, ''))}
              onBlur={() => {
                const n = parseInt(pageInput, 10);
                if (Number.isFinite(n)) goToPage(n);
                else setPageInput(String(pageNum));
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  const n = parseInt(pageInput, 10);
                  if (Number.isFinite(n)) goToPage(n);
                  (e.target as HTMLInputElement).blur();
                }
              }}
            />
            <span className="pdf-pages">/ {numPages || '–'}</span>
            <button className="btn sm" onClick={() => goToPage(pageNum + 1)} disabled={pageNum >= numPages || !doc} title="Próxima página (→)" aria-label="Próxima página">›</button>
          </div>
          <div className="pdf-group">
            <button className="btn sm" onClick={() => changeZoom(-1)} disabled={!doc} title="Diminuir zoom" aria-label="Diminuir zoom">−</button>
            <span className="pdf-zoom">{Math.round(scale * 100)}%</span>
            <button className="btn sm" onClick={() => changeZoom(1)} disabled={!doc} title="Aumentar zoom" aria-label="Aumentar zoom">+</button>
            <button className={'btn sm' + (fitMode ? ' active' : '')} onClick={() => setFitMode(true)} disabled={!doc} title="Ajustar à tela">Ajustar</button>
          </div>
          {attachment.webViewLink && (
            <a className="btn sm" href={attachment.webViewLink} target="_blank" rel="noreferrer" title="Abrir no GitHub">
              <Icon name="external" size={13} /> GitHub
            </a>
          )}
          <button className="btn sm" onClick={onClose} title="Fechar leitor (Esc)" aria-label="Fechar leitor">
            <Icon name="x" size={14} />
          </button>
        </div>
      </header>

      <div className="pdf-body">
        <div className="pdf-stage" ref={stageRef}>
          {loading && (
            <div className="pdf-status"><span className="spinner dark" /> Carregando PDF…</div>
          )}
          {error && !loading && (
            <div className="pdf-status pdf-error">
              <Icon name="alert" size={20} />
              <p>{error}</p>
              <button className="btn" onClick={onClose}>Fechar</button>
            </div>
          )}
          {doc && !error && (
            <div className="pdf-page-scroll">
              <div className={'pdf-page' + (rendering ? ' is-rendering' : '')} ref={pageWrapRef}>
                <canvas ref={canvasRef} className="pdf-canvas" />
                <div className="pdf-highlights" aria-hidden="true">
                  {pageAnnotations.map((ann) =>
                    ann.rects.map((r, i) => (
                      <span
                        key={`${ann.id}-${i}`}
                        className={`pdf-hl pdf-hl-${ann.color} pdf-hl-${ann.style ?? 'highlight'}` + (activeId === ann.id ? ' active' : '')}
                        style={{
                          left: `${r.x * 100}%`,
                          top: `${r.y * 100}%`,
                          width: `${r.w * 100}%`,
                          height: `${r.h * 100}%`,
                        }}
                      />
                    )),
                  )}
                </div>
                <div className="pdf-text-layer textLayer" ref={textLayerRef} onMouseUp={handleTextMouseUp} />
                {pending && (
                  <div className="pdf-popover" style={{ left: pending.left, top: pending.top }} role="dialog" aria-label="Marcar seleção">
                    <div className="pdf-popover-row">
                      {STYLES.map((st) => (
                        <button
                          key={st.id}
                          className={'pdf-style-btn' + (pendingStyle === st.id ? ' active' : '')}
                          title={st.title}
                          aria-pressed={pendingStyle === st.id}
                          onClick={() => setPendingStyle(st.id)}
                        >
                          {st.label}
                        </button>
                      ))}
                    </div>
                    <div className="pdf-popover-row">
                      <span className="pdf-popover-label">Cor:</span>
                      {COLORS.map((c) => (
                        <button
                          key={c.id}
                          className="pdf-swatch"
                          style={{ background: c.swatch }}
                          title={`${pendingStyle === 'highlight' ? 'Destacar' : pendingStyle === 'underline' ? 'Sublinhar' : 'Tachar'} em ${c.label.toLowerCase()}`}
                          aria-label={`Aplicar marcação ${c.label.toLowerCase()}`}
                          onClick={() => saveAnnotation(c.id)}
                        />
                      ))}
                      <button className="pdf-popover-cancel" onClick={() => setPending(null)}>Cancelar</button>
                    </div>
                  </div>
                )}
              </div>
              {pageError && <p className="pdf-page-error">{pageError}</p>}
            </div>
          )}
        </div>

        <aside className="pdf-side">
          <PdfMetaPanel item={item} />
          <div className="pdf-side-head">
            <strong>Marcações</strong>
            <span className="count-pill">{annotations.length}</span>
          </div>
          <p className="pdf-side-hint">
            Selecione um trecho para marcar. Dê uma tag ao card para alimentar a coluna da matriz de síntese; clique numa marcação
            para ir até a página.
          </p>
          {sortedAnnotations.length === 0 ? (
            <p className="pdf-side-empty">Nenhuma marcação neste PDF ainda.</p>
          ) : (
            <div className="ann-list">
              {sortedAnnotations.map((ann) => (
                <AnnotationCard
                  key={ann.id}
                  ann={ann}
                  active={activeId === ann.id}
                  knownTags={tagOptions}
                  onJump={() => jumpTo(ann)}
                  onUpdate={(patch) => updateAnnotation(ann.id, patch)}
                  onDelete={() => deleteAnnotation(ann.id)}
                />
              ))}
            </div>
          )}
          <datalist id="ann-tag-options">
            {tagOptions.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        </aside>
      </div>
    </div>
  );
}
