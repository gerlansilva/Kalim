import { splitReferences } from '../lib/pdfparse';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { pdfjs } from '../lib/pdfjs';
import { COLOR_ORDER, categoryNames, type CategoryNames } from '../lib/categories';
import { findCitations, resolveCitation } from '../lib/citelinks';
import { flattenOutline, foldForSearch, searchPages, type OutlineEntry, type PdfSearchResult } from '../lib/pdfnav';
import { countryName, formatAuthorFull, formatAuthorsShort, nowIso, uid, uniqueStrings } from '../lib/util';
import type { Annotation, AnnotationColor, Library, AnnotationRect, AnnotationStyle, Attachment, Item } from '../types';
import { Icon } from './Icon';

/** Paleta de marcação (tema pastel do Paperpile + roxo equivalente do Prancha). */
const COLORS: Array<{ id: AnnotationColor; label: string; base: string; soft: string }> = [
  { id: 'yellow', label: 'Amarelo', base: 'var(--hl-yellow)', soft: 'var(--hl-yellow-soft)' },
  { id: 'green', label: 'Verde', base: 'var(--hl-green)', soft: 'var(--hl-green-soft)' },
  { id: 'blue', label: 'Azul', base: 'var(--hl-blue)', soft: 'var(--hl-blue-soft)' },
  { id: 'pink', label: 'Rosa', base: 'var(--hl-pink)', soft: 'var(--hl-pink-soft)' },
  { id: 'purple', label: 'Roxo', base: 'var(--hl-purple)', soft: 'var(--hl-purple-soft)' },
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
  /** Nome da categoria de cada cor de marca-texto. */
  categories: Library['categories'];
  /** Página inicial ao abrir (ex.: clique num trecho da matriz). */
  initialPage?: number;
  loadBlob: (attachment: Attachment) => Promise<Blob>;
  onChange: (next: Annotation[]) => void;
  /** Recebe as referências lidas da seleção; devolve quantas eram novas. */
  onExtractRefs?: (refs: string[], page: number) => number;
  /** Texto de uma referência a destacar na página inicial. */
  initialFind?: string;
  /** Referências do item e a página de cada uma: citações no texto levam até elas. */
  references?: string[];
  refPages?: number[];
  /** Painel da direita (informações do artigo, editáveis). */
  rightPane?: ReactNode;
  onClose: () => void;
}

interface PendingSelection {
  page: number;
  text: string;
  raw: string;
  rects: AnnotationRect[];
  left: number;
  top: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Limpa o texto selecionado: remove hífens de quebra de linha e espaços duplicados. */
/** Marca na camada de texto os trechos que correspondem a uma referência (busca pelo começo, senão pelo fim). */
/** Sublinha, na camada de texto, as citações que têm referência correspondente. */
function linkCitations(layer: HTMLElement, refs: string[]) {
  if (!refs.length) return;
  for (const sp of Array.from(layer.querySelectorAll('span'))) {
    if (sp.children.length || sp.childNodes.length !== 1 || sp.firstChild?.nodeType !== 3) continue;
    const text = sp.textContent || '';
    if (!/\d{4}/.test(text)) continue;
    const found = findCitations(text)
      .map((c) => ({ ...c, ref: resolveCitation(refs, c.surname, c.year) }))
      .filter((c) => c.ref >= 0);
    if (!found.length) continue;
    const frag = document.createDocumentFragment();
    let pos = 0;
    for (const c of found) {
      if (c.start < pos) continue;
      if (c.start > pos) frag.append(text.slice(pos, c.start));
      const a = document.createElement('span');
      a.className = 'cite-link';
      a.dataset.ref = String(c.ref);
      a.textContent = text.slice(c.start, c.end);
      frag.append(a);
      pos = c.end;
    }
    if (pos < text.length) frag.append(text.slice(pos));
    sp.replaceChildren(frag);
  }
}

function markRef(layer: HTMLElement, ref: string) {
  const norm = (t: string) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
  const spans = Array.from(layer.querySelectorAll('span:not(.cite-link)')).filter((e) => Array.from(e.children).every((c) => c.classList.contains('cite-link')) && (e.textContent || '').trim());
  let all = '';
  const starts: number[] = [];
  for (const sp of spans) {
    starts.push(all.length);
    all += norm(sp.textContent || '');
  }
  const r = norm(ref);
  if (r.length < 12) return;
  const probe = Math.min(36, r.length);
  let from = all.indexOf(r.slice(0, probe));
  let to = from >= 0 ? from + r.length : -1;
  if (from < 0) {
    const tail = all.indexOf(r.slice(-probe));
    if (tail >= 0) { to = tail + probe; from = Math.max(0, to - r.length); }
  }
  if (from < 0) return;
  let first: Element | null = null;
  spans.forEach((sp, i) => {
    const a = starts[i];
    const b = a + norm(sp.textContent || '').length;
    if (b > from && a < to) {
      sp.classList.add('ref-hit');
      if (!first) first = sp;
    }
  });
  (first as Element | null)?.scrollIntoView({ block: 'center' });
}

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
  names,
  onJump,
  onUpdate,
  onDelete,
}: {
  ann: Annotation;
  active: boolean;
  names: CategoryNames;
  onJump: () => void;
  onUpdate: (patch: Partial<Annotation>) => void;
  onDelete: () => void;
}) {
  const [note, setNote] = useState(ann.note ?? '');
  useEffect(() => {
    setNote(ann.note ?? '');
  }, [ann.id, ann.note]);
  const dirty = note !== (ann.note ?? '');

  return (
    <div className={'ann-card' + (active ? ' active' : '')} id={`ann-card-${ann.id}`}>
      <div className="ann-card-head">
        <button className="ann-page" onClick={onJump} title="Ir para a página">
          p. {ann.page}
        </button>
        <span className="ann-date">{new Date(ann.created).toLocaleDateString('pt-BR')}</span>
        <button className="icon-btn danger" onClick={onDelete} title="Excluir marcação" aria-label="Excluir marcação">
          <Icon name="trash" size={13} />
        </button>
      </div>
      <blockquote className="ann-text" title={ann.text}>{ann.text}</blockquote>
      <div className="ann-cats" role="group" aria-label="Categoria do trecho">
        {COLOR_ORDER.map((c) => (
          <button
            key={c}
            type="button"
            className={'ann-cat hl-' + c + (ann.color === c ? ' on' : '')}
            title={names[c]}
            aria-label={names[c]}
            aria-pressed={ann.color === c}
            onClick={() => ann.color !== c && onUpdate({ color: c })}
          />
        ))}
        <span className="ann-cat-name">{names[ann.color]}</span>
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


/** Painel discreto da ficha do artigo ao lado do PDF: cada campo separado. */

interface PageViewProps {
  doc: any;
  pageNumber: number;
  scale: number;
  base: { w: number; h: number };
  root: HTMLElement | null;
  annotations: Annotation[];
  activeId: string | null;
  find?: string;
  popover: ReactNode;
  refs?: string[];
  onCite?: (ref: number) => void;
  registerEl: (n: number, el: HTMLDivElement | null) => void;
  onSelect: (sel: PendingSelection | null) => void;
}

/** Uma página do PDF: canvas + camada de texto + marcações. Só é desenhada perto da área visível. */
function PdfPageView({ doc, pageNumber, scale, base, root, annotations, activeId, find, popover, refs, onCite, registerEl, onSelect }: PageViewProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [size, setSize] = useState<{ w: number; h: number; scale: number } | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    registerEl(pageNumber, wrapRef.current);
    return () => registerEl(pageNumber, null);
  }, [pageNumber, registerEl]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || !root) return;
    const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { root, rootMargin: '1400px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [root]);

  useEffect(() => {
    if (!near) {
      const c = canvasRef.current;
      if (c) {
        c.width = 0;
        c.height = 0;
      }
      if (layerRef.current) layerRef.current.innerHTML = '';
      return;
    }
    let cancelled = false;
    let renderTask: any = null;
    let textLayer: any = null;
    setErr('');
    (async () => {
      try {
        const page = await doc.getPage(pageNumber);
        if (cancelled) return;
        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current;
        const layer = layerRef.current;
        const wrap = wrapRef.current;
        if (!canvas || !layer || !wrap) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const cssW = Math.floor(viewport.width);
        const cssH = Math.floor(viewport.height);
        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;
        setSize({ w: cssW, h: cssH, scale });
        layer.innerHTML = '';
        renderTask = page.render({ canvas, viewport, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
        await renderTask.promise;
        if (cancelled) return;
        const textContent = await page.getTextContent();
        if (cancelled) return;
        textLayer = new pdfjs.TextLayer({ textContentSource: textContent, container: layer, viewport });
        await textLayer.render();
        if (cancelled) return;
        if (refs?.length) linkCitations(layer, refs);
        if (find) markRef(layer, find);
      } catch (e: any) {
        if (cancelled) return;
        const name = e?.name || '';
        if (name === 'RenderingCancelledException' || name === 'AbortException') return;
        setErr(e instanceof Error ? e.message : 'Falha ao renderizar a página.');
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
  }, [doc, pageNumber, scale, near, find, refs]);

  const handleMouseUp = useCallback(() => {
    const layer = layerRef.current;
    const wrap = wrapRef.current;
    if (!layer || !wrap) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      onSelect(null);
      return;
    }
    const range = sel.getRangeAt(0);
    if (!layer.contains(range.commonAncestorContainer)) {
      onSelect(null);
      return;
    }
    const text = cleanSelection(sel.toString());
    if (!text) {
      onSelect(null);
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
      onSelect(null);
      return;
    }
    const rects = mergeRects(raw);
    const last = rects[rects.length - 1];
    const left = clamp((last.x + last.w) * box.width, 142, Math.max(142, box.width - 142));
    const top = clamp((last.y + last.h) * box.height + 10, 8, Math.max(8, box.height - 96));
    onSelect({ page: pageNumber, text: text.slice(0, 2000), raw: sel.toString(), rects, left, top });
  }, [onSelect, pageNumber]);

  const w = size && size.scale === scale ? size.w : Math.floor(base.w * scale);
  const h = size && size.scale === scale ? size.h : Math.floor(base.h * scale);

  return (
    <div
      className="pdf-page"
      data-page={pageNumber}
      ref={wrapRef}
      style={{ width: w, height: h, ['--total-scale-factor' as any]: String(scale), ['--scale-round-x' as any]: '1px', ['--scale-round-y' as any]: '1px' }}
    >
      <canvas ref={canvasRef} className="pdf-canvas" />
      <div className="pdf-highlights" aria-hidden="true">
        {annotations.map((ann) =>
          ann.rects.map((r, i) => (
            <span
              key={`${ann.id}-${i}`}
              className={`pdf-hl pdf-hl-${ann.color} pdf-hl-${ann.style ?? 'highlight'}` + (activeId === ann.id ? ' active' : '')}
              style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` }}
            />
          )),
        )}
      </div>
      <div
        className="pdf-text-layer textLayer"
        ref={layerRef}
        onMouseUp={handleMouseUp}
        onClick={(e) => {
          const link = (e.target as HTMLElement).closest?.('.cite-link') as HTMLElement | null;
          if (!link || !onCite) return;
          const sel = window.getSelection();
          if (sel && !sel.isCollapsed) return;
          onCite(Number(link.dataset.ref));
        }}
      />
      {popover}
      {err && <p className="pdf-page-error">{err}</p>}
    </div>
  );
}

export function PdfViewer({ item, attachment, annotations, categories, initialPage, loadBlob, onChange, onExtractRefs, initialFind, references, refPages, rightPane, onClose }: PdfViewerProps) {
  const [doc, setDoc] = useState<any | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [pageNum, setPageNum] = useState(1);
  const [base, setBase] = useState({ w: 612, h: 792 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pageError, setPageError] = useState('');
  const [fitMode, setFitMode] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [stageW, setStageW] = useState(0);
  const [stageH, setStageH] = useState(0);
  const [pending, setPending] = useState<PendingSelection | null>(null);
  const [pendingStyle, setPendingStyle] = useState<AnnotationStyle>('highlight');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [pageInput, setPageInput] = useState('1');
  const [sideTab, setSideTab] = useState<'annotations' | 'outline' | 'search'>('annotations');
  const [mobileSide, setMobileSide] = useState(false);
  const [outline, setOutline] = useState<OutlineEntry[] | null>(null);
  const [outlineError, setOutlineError] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [searchResult, setSearchResult] = useState<PdfSearchResult | null>(null);
  const [searchingPdf, setSearchingPdf] = useState(false);
  const [searchProgress, setSearchProgress] = useState('');
  const [searchError, setSearchError] = useState('');
  const [hitIndex, setHitIndex] = useState(0);

  const stageRef = useRef<HTMLDivElement>(null);
  const pageEls = useRef<Map<number, HTMLDivElement>>(new Map());
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null);
  const setStage = useCallback((el: HTMLDivElement | null) => {
    (stageRef as any).current = el;
    if (el) setStageEl(el);
  }, []);
  const registerEl = useCallback((n: number, el: HTMLDivElement | null) => {
    if (el) pageEls.current.set(n, el);
    else pageEls.current.delete(n);
  }, []);
  const pageTextCacheRef = useRef<Map<number, string>>(new Map());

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
    setSideTab('annotations');
    setMobileSide(false);
    setOutline(null);
    setOutlineError('');
    setSearchResult(null);
    setSearchTerm('');
    setSearchError('');
    setSearchingPdf(false);
    setHitIndex(0);
    pageTextCacheRef.current = new Map();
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

  /* Lê o sumário embutido no PDF (outline) e resolve as páginas de cada entrada. */
  useEffect(() => {
    if (!doc) {
      setOutline(null);
      return;
    }
    let cancelled = false;
    setOutline(null);
    setOutlineError('');
    (async () => {
      try {
        const raw = await doc.getOutline();
        if (cancelled) return;
        if (!raw || !raw.length) {
          setOutline([]);
          return;
        }
        const entries = await flattenOutline(raw, async (dest: unknown) => {
          const resolved = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
          if (!Array.isArray(resolved) || !resolved.length) return null;
          const idx = await doc.getPageIndex(resolved[0]);
          return typeof idx === 'number' ? idx + 1 : null;
        });
        if (!cancelled) setOutline(entries);
      } catch (e) {
        if (!cancelled) {
          setOutline([]);
          setOutlineError(e instanceof Error ? e.message : 'Não foi possível ler o sumário.');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [doc]);

  const fitScale = useMemo(() => {
    if (!base.w || !base.h || !stageW) return 1;
    return clamp((stageW - 56) / base.w, MIN_SCALE, 2.5);
  }, [base.w, base.h, stageW]);

  const scale = fitMode ? fitScale : zoom;

  const [flash, setFlash] = useState<{ page: number; text: string } | null>(null);
  const refList = references ?? [];
  /** Clique numa citação do texto: vai até a referência na lista do artigo. */
  const goToReference = useCallback(
    async (i: number) => {
      const text = refList[i];
      if (!text || !doc) return;
      let page = refPages?.[i] || 0;
      if (!page) {
        const probe = foldForSearch(text).replace(/\s+/g, ' ').slice(0, 40);
        for (let n = doc.numPages; n >= 1 && !page; n--) {
          const tc = await (await doc.getPage(n)).getTextContent();
          if (foldForSearch(tc.items.map((it: any) => it.str).join(' ')).replace(/\s+/g, ' ').includes(probe)) page = n;
        }
      }
      if (!page) return;
      setFlash({ page, text });
      setPageNum(page);
      setPageInput(String(page));
      scrollToPage(page);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc, refList, refPages],
  );

  /** Rola até uma página (e, se dado, até uma altura relativa dentro dela). */
  const scrollToPage = useCallback((n: number, yFrac = 0) => {
    const stage = stageRef.current;
    const el = pageEls.current.get(n);
    if (!stage || !el) return;
    const top = el.getBoundingClientRect().top - stage.getBoundingClientRect().top + stage.scrollTop + el.offsetHeight * yFrac - (yFrac ? 80 : 12);
    stage.scrollTo({ top: Math.max(0, top) });
  }, []);

  const goToPage = useCallback(
    (n: number, yFrac = 0) => {
      if (!numPages) return;
      const t = clamp(Math.round(n), 1, numPages);
      setPageNum(t);
      setPageInput(String(t));
      scrollToPage(t, yFrac);
    },
    [numPages, scrollToPage],
  );

  /* A página atual acompanha a rolagem. */
  const onStageScroll = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const ref = stage.getBoundingClientRect().top + stage.clientHeight * 0.3;
    let cur = 1;
    for (const [n, el] of pageEls.current) {
      if (el.getBoundingClientRect().top <= ref && n > cur) cur = n;
    }
    setPageNum((p) => {
      if (p !== cur) setPageInput(String(cur));
      return cur;
    });
  }, []);

  /* Ao abrir (ou pedir outra referência): vai para a página pedida. */
  useEffect(() => {
    if (!doc || !stageEl) return;
    const target = initialPage && initialPage >= 1 ? clamp(Math.round(initialPage), 1, doc.numPages) : 1;
    const t = window.setTimeout(() => {
      setPageNum(target);
      setPageInput(String(target));
      scrollToPage(target);
    }, 60);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, stageEl, initialPage, initialFind]);

  const changeZoom = useCallback(
    (dir: 1 | -1) => {
      const next = clamp(scale + dir * 0.15, MIN_SCALE, MAX_SCALE);
      setFitMode(false);
      setZoom(next);
    },
    [scale],
  );

  /** Extrai (e memoriza) o texto de uma página para a busca textual. */
  const extractPageText = useCallback(async (targetDoc: any, pageNumber: number): Promise<string> => {
    const cache = pageTextCacheRef.current;
    const cached = cache.get(pageNumber);
    if (cached != null) return cached;
    const page = await targetDoc.getPage(pageNumber);
    const content = await page.getTextContent();
    let out = '';
    for (const item of (content.items ?? []) as Array<{ str?: string; hasEOL?: boolean }>) {
      if (typeof item.str !== 'string') continue;
      out += item.str;
      out += item.hasEOL ? '\n' : ' ';
    }
    const text = out.replace(/[ \t]+/g, ' ').trim();
    cache.set(pageNumber, text);
    return text;
  }, []);

  const runPdfSearch = useCallback(
    async (rawTerm?: string) => {
      const term = String(rawTerm ?? searchTerm).trim();
      if (!doc || !term || searchingPdf) return;
      setSearchError('');
      setSearchResult(null);
      setSearchingPdf(true);
      setHitIndex(0);
      try {
        const total = doc.numPages;
        const texts: string[] = [];
        for (let i = 1; i <= total; i++) {
          setSearchProgress(`${i}/${total}`);
          texts.push(await extractPageText(doc, i));
          // Cede o event loop de tempos em tempos para a interface não travar em PDFs longos.
          if (i % 4 === 0) await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
        }
        const result = searchPages(texts, term, 2);
        setSearchResult(result);
        if (result.pages.length > 0) {
          setHitIndex(0);
          goToPage(result.pages[0].page);
        }
      } catch (e) {
        setSearchError(e instanceof Error ? e.message : 'Falha ao buscar no PDF.');
      } finally {
        setSearchingPdf(false);
        setSearchProgress('');
      }
    },
    [doc, extractPageText, goToPage, searchTerm, searchingPdf],
  );

  const pageHits = searchResult?.pages ?? [];
  const goToHit = useCallback(
    (idx: number) => {
      if (!pageHits.length) return;
      const next = ((idx % pageHits.length) + pageHits.length) % pageHits.length;
      setHitIndex(next);
      goToPage(pageHits[next].page);
    },
    [goToPage, pageHits],
  );

  /* Atalhos de teclado. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
      if (e.key === 'Escape') {
        if (typing) return;
        if (pending) setPending(null);
        else onClose();
        return;
      }
      if (typing || pending) return;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, pending]);

  const saveAnnotation = useCallback(
    (color: AnnotationColor) => {
      if (!pending) return;
      const ann: Annotation = {
        id: uid(),
        attachmentId: attachment.id,
        page: pending.page,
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
    [annotations, attachment.id, onChange, pending, pendingStyle],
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

  const sortedAnnotations = useMemo(
    () => [...annotations].sort((a, b) => a.page - b.page || a.created.localeCompare(b.created)),
    [annotations],
  );
  const names = useMemo(() => categoryNames(categories), [categories]);

  const jumpTo = useCallback(
    (ann: Annotation) => {
      setActiveId(ann.id);
      goToPage(ann.page, ann.rects[0]?.y ?? 0);
      window.setTimeout(() => {
        document.getElementById(`ann-card-${ann.id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }, 30);
    },
    [goToPage],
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
          </div>
          <div className="pdf-group">
            <button className="btn sm" onClick={() => changeZoom(-1)} disabled={!doc} title="Diminuir zoom" aria-label="Diminuir zoom">−</button>
            <span className="pdf-zoom">{Math.round(scale * 100)}%</span>
            <button className="btn sm" onClick={() => changeZoom(1)} disabled={!doc} title="Aumentar zoom" aria-label="Aumentar zoom">+</button>
            <button className={'btn sm' + (fitMode ? ' active' : '')} onClick={() => setFitMode(true)} disabled={!doc} title="Ajustar à tela">Ajustar</button>
          </div>
          <button
            type="button"
            className={'btn sm pdf-side-toggle' + (mobileSide ? ' active' : '')}
            onClick={() => setMobileSide((v) => !v)}
            title="Marcações, sumário e busca"
            aria-label="Painéis do PDF"
            aria-expanded={mobileSide}
          >
            <Icon name="list" size={14} /> Painéis
          </button>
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
        {mobileSide && <div className="pdf-side-scrim" onClick={() => setMobileSide(false)} aria-hidden="true" />}
        <aside className={'pdf-side pdf-left' + (mobileSide ? ' open' : '')}>
          <div className="pdf-tabs" role="tablist" aria-label="Painéis do leitor">
            <button
              type="button"
              role="tab"
              aria-selected={sideTab === 'annotations'}
              className={'pdf-tab' + (sideTab === 'annotations' ? ' active' : '')}
              onClick={() => setSideTab('annotations')}
              title="Marcações no PDF"
            >
              <Icon name="quote" size={16} />{annotations.length > 0 && <em>{annotations.length}</em>}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sideTab === 'outline'}
              className={'pdf-tab' + (sideTab === 'outline' ? ' active' : '')}
              onClick={() => setSideTab('outline')}
              title="Sumário do PDF"
            >
              <Icon name="list" size={16} />
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sideTab === 'search'}
              className={'pdf-tab' + (sideTab === 'search' ? ' active' : '')}
              onClick={() => setSideTab('search')}
              title="Buscar no texto do PDF"
            >
              <Icon name="search" size={16} />
            </button>
          </div>

          {sideTab === 'annotations' && (
            <div className="pdf-pane pdf-pane-ann">
              <div className="pdf-side-head">
                <strong>Marcações</strong>
                <span className="count-pill">{annotations.length}</span>
              </div>
              {sortedAnnotations.length === 0 ? (
                <div className="pdf-pane-empty">
                  <Icon name="quote" size={20} />
                  <p>Selecione um trecho no PDF para destacar, anotar ou adicionar como referência.</p>
                </div>
              ) : (
                <div className="ann-list">
                  {sortedAnnotations.map((ann) => (
                    <AnnotationCard
                      key={ann.id}
                      ann={ann}
                      active={activeId === ann.id}
                      names={names}
                      onJump={() => jumpTo(ann)}
                      onUpdate={(patch) => updateAnnotation(ann.id, patch)}
                      onDelete={() => deleteAnnotation(ann.id)}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {sideTab === 'outline' && (
            <div className="pdf-pane pdf-pane-outline">
              {outline === null ? (
                <p className="pdf-side-hint"><span className="spinner dark" /> Lendo sumário do PDF…</p>
              ) : outline.length === 0 ? (
                <div className="pdf-pane-empty">
                  <Icon name="list" size={20} />
                  <p>{outlineError || 'Este PDF não tem sumário embutido. Use a aba Buscar ou o número da página na barra superior.'}</p>
                </div>
              ) : (
                <nav className="outline-list" aria-label="Sumário do PDF">
                  {outline.map((entry, i) => (
                    <button
                      key={i}
                      type="button"
                      className="outline-item"
                      style={{ paddingLeft: 10 + Math.min(entry.depth, 5) * 12 }}
                      onClick={() => entry.page != null && goToPage(entry.page)}
                      disabled={entry.page == null}
                      title={entry.page != null ? `Ir para a página ${entry.page}` : 'Sem página'}
                    >
                      <span
                        className="outline-title"
                        style={{ fontWeight: entry.bold ? 700 : undefined, fontStyle: entry.italic ? 'italic' : undefined }}
                      >
                        {entry.title}
                      </span>
                      {entry.page != null && <em>{entry.page}</em>}
                    </button>
                  ))}
                </nav>
              )}
            </div>
          )}

          {sideTab === 'search' && (
            <div className="pdf-pane pdf-pane-search">
              <form
                className="pdf-search-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void runPdfSearch();
                }}
              >
                <div className="search-row">
                  <input
                    className="input"
                    placeholder="Buscar no PDF…"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    aria-label="Buscar termo no PDF"
                    disabled={!doc || searchingPdf}
                  />
                  <button type="submit" className="btn primary sm" disabled={!doc || !searchTerm.trim() || searchingPdf}>
                    {searchingPdf ? 'Buscando…' : 'Buscar'}
                  </button>
                </div>
              </form>
              {searchError && <div className="alert">{searchError}</div>}
              {searchingPdf && (
                <p className="pdf-side-hint">
                  <span className="spinner dark" /> Extraindo o texto do PDF ({searchProgress || '…'} páginas)…
                </p>
              )}
              {searchResult && !searchingPdf && (
                <div className="pdf-hits-head">
                  {searchResult.total > 0 ? (
                    <>
                      <span>
                        <b>{searchResult.total}</b> ocorrência(s) em {searchResult.pages.length} página(s)
                      </span>
                      <div className="pdf-hits-nav">
                        <button
                          type="button"
                          className="btn sm"
                          onClick={() => goToHit(hitIndex - 1)}
                          title="Página anterior com resultado"
                          aria-label="Resultado anterior"
                        >
                          ‹
                        </button>
                        <span>{hitIndex + 1}/{searchResult.pages.length}</span>
                        <button
                          type="button"
                          className="btn sm"
                          onClick={() => goToHit(hitIndex + 1)}
                          title="Próxima página com resultado"
                          aria-label="Próximo resultado"
                        >
                          ›
                        </button>
                      </div>
                    </>
                  ) : (
                    <span>Nenhuma ocorrência de “{searchResult.term}”.</span>
                  )}
                </div>
              )}
              {searchResult && searchResult.pages.length > 0 && (
                <div className="pdf-hits">
                  {searchResult.pages.map((hit, idx) => (
                    <div key={hit.page} className={'pdf-hit' + (idx === hitIndex ? ' active' : '')}>
                      <button
                        type="button"
                        className="pdf-hit-page"
                        onClick={() => goToHit(idx)}
                        title={`Ir para a página ${hit.page}`}
                      >
                        p. {hit.page} <em>{hit.count}×</em>
                      </button>
                      {hit.snippets.map((s, i) => (
                        <button
                          type="button"
                          key={i}
                          className="pdf-hit-snippet"
                          onClick={() => goToHit(idx)}
                          title={`Abrir a página ${hit.page}`}
                        >
                          {s.before}
                          <mark>{s.match}</mark>
                          {s.after}
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              )}
              {!searchResult && !searchingPdf && !searchError && (
                <div className="pdf-pane-empty">
                  <Icon name="search" size={20} />
                  <p>Digite uma palavra ou frase para procurar em todas as páginas do PDF. A busca ignora acentos e maiúsculas.</p>
                </div>
              )}
            </div>
          )}

        </aside>
        <div className="pdf-stage" ref={setStage} onScroll={onStageScroll}>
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
              {Array.from({ length: numPages }, (_, k) => k + 1).map((n) => (
                <PdfPageView
                  key={n}
                  doc={doc}
                  pageNumber={n}
                  scale={scale}
                  base={base}
                  root={stageEl}
                  annotations={annotations.filter((a) => a.page === n)}
                  activeId={activeId}
                  find={flash && flash.page === n ? flash.text : initialFind && n === (initialPage ?? 1) ? initialFind : undefined}
                  refs={references}
                  onCite={(i) => void goToReference(i)}
                  registerEl={registerEl}
                  onSelect={setPending}
                  popover={
                    pending && pending.page === n ? (
                      <div className="pdf-popover" style={{ left: pending.left, top: pending.top }} role="dialog" aria-label="Marcar seleção">
                        <div className="pdf-popover-row">
                          {COLORS.map((c) => (
                            <button
                              key={c.id}
                              className="pdf-swatch"
                              data-color={c.id}
                              style={{ background: pendingStyle === 'highlight' ? c.soft : c.base }}
                              title={names[c.id]}
                              aria-label={names[c.id]}
                              onClick={() => saveAnnotation(c.id)}
                            />
                          ))}
                          {onExtractRefs && (
                            <button
                              className="pdf-popover-refs"
                              title="Adicionar como referências"
                              aria-label="Adicionar como referências"
                              onClick={() => {
                                const refs = splitReferences(pending.raw.replace(/\u00ad/g, '').split(/\n/)).filter((r) => r.length <= 700);
                                onExtractRefs(refs, pending.page);
                                window.getSelection()?.removeAllRanges();
                                setPending(null);
                              }}
                            >
                              <Icon name="list" size={14} />
                            </button>
                          )}
                          <button className="pdf-popover-cancel" onClick={() => setPending(null)} title="Cancelar" aria-label="Cancelar"><Icon name="x" size={13} /></button>
                        </div>
                      </div>
                    ) : null
                  }
                />
              ))}
            </div>
          )}
        </div>

        {rightPane && <aside className="pdf-right">{rightPane}</aside>}
      </div>
    </div>
  );
}
