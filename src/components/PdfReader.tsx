import { looksScanned, pageContentWithOcr, ocrPageContent, hasOcrCache } from '../lib/ocr';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { splitReferences } from '../lib/pdfparse';
import { pdfjs } from '../lib/pdfjs';
import { COLOR_ORDER, categoryNames, type CategoryNames } from '../lib/categories';
import { findCitations, resolveCitation } from '../lib/citelinks';
import { foldForSearch, searchPages, type PdfSearchResult } from '../lib/pdfnav';
import { nowIso, uid } from '../lib/util';
import { downloadText } from '../lib/exporters';
import {
  SHAPE_LABELS,
  annotationKind,
  annotationsToMarkdown,
  arrowHead,
  clamp01,
  filterAnnotations,
  markdownFileName,
  pointsBounds,
  rectFromPoints,
  svgPoints,
} from '../lib/pdfannot';
import type {
  Annotation,
  AnnotationColor,
  AnnotationFont,
  AnnotationPoint,
  AnnotationRect,
  AnnotationStyle,
  Attachment,
  Item,
  Library,
  ShapeKind,
} from '../types';
import { Icon, type IconName } from './Icon';

/** Paleta de marcação (tema pastel do Paperpile / MetaPDF). */
const COLORS: Array<{ id: AnnotationColor; base: string; soft: string }> = [
  { id: 'yellow', base: 'var(--hl-yellow)', soft: 'var(--hl-yellow-soft)' },
  { id: 'green', base: 'var(--hl-green)', soft: 'var(--hl-green-soft)' },
  { id: 'blue', base: 'var(--hl-blue)', soft: 'var(--hl-blue-soft)' },
  { id: 'pink', base: 'var(--hl-pink)', soft: 'var(--hl-pink-soft)' },
  { id: 'purple', base: 'var(--hl-purple)', soft: 'var(--hl-purple-soft)' },
];

const COLOR_SWATCH: Record<AnnotationColor, string> = {
  yellow: 'var(--hl-yellow)',
  green: 'var(--hl-green)',
  blue: 'var(--hl-blue)',
  pink: 'var(--hl-pink)',
  purple: 'var(--hl-purple)',
};

type MarkupTool = AnnotationStyle;
type ShapeTool = ShapeKind | 'draw';
type Tool = 'select' | 'comment' | 'text' | MarkupTool | ShapeTool;
type SideTab = 'search' | 'annotations' | 'thumbnails';
type MenuId = 'more' | 'markup' | 'shapes' | 'text' | 'color' | null;

interface TextOpts {
  fontFamily: AnnotationFont;
  fontSize: number;
  bold: boolean;
  italic: boolean;
}

const MARKUP_MENU: Array<{ id: MarkupTool; label: string; shortcut: string; icon: IconName }> = [
  { id: 'highlight', label: 'Destaque', shortcut: 'H', icon: 'highlighter' },
  { id: 'underline', label: 'Sublinhado', shortcut: 'U', icon: 'underline' },
  { id: 'strikethrough', label: 'Tachado', shortcut: 'T', icon: 'strikethrough' },
];

const SHAPE_MENU: Array<{ id: ShapeTool; label: string; shortcut: string; icon: IconName }> = [
  { id: 'rect', label: 'Retângulo', shortcut: 'R', icon: 'shapes' },
  { id: 'oval', label: 'Elipse', shortcut: 'O', icon: 'oval' },
  { id: 'arrow', label: 'Seta', shortcut: 'A', icon: 'arrow' },
  { id: 'draw', label: 'Rabisco livre', shortcut: 'P', icon: 'draw' },
];

const TEXT_FONTS: Array<{ id: AnnotationFont; label: string }> = [
  { id: 'helvetica', label: 'Helvetica' },
  { id: 'times', label: 'Times' },
  { id: 'courier', label: 'Courier' },
];

const TEXT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24];

const SHORTCUTS: Array<[string, string]> = [
  ['V / 0', 'Selecionar texto'],
  ['H', 'Destacar trecho'],
  ['U', 'Sublinhar trecho'],
  ['T', 'Tachar trecho'],
  ['X', 'Caixa de texto'],
  ['N', 'Adicionar comentário'],
  ['R', 'Retângulo'],
  ['O', 'Elipse'],
  ['A', 'Seta'],
  ['P', 'Rabisco livre'],
  ['Delete', 'Excluir anotação selecionada'],
  ['⌘F', 'Buscar no documento'],
  ['⌘G / G', 'Ir para a página'],
  ['Esc', 'Cancelar / fechar'],
  ['?', 'Mostrar atalhos'],
];

const MIN_SCALE = 0.4;
const MAX_SCALE = 4;
const TEXT_BOX_WIDTH = 0.32;

function fontStack(font: AnnotationFont | undefined): string {
  if (font === 'times') return 'Times New Roman, Times, serif';
  if (font === 'courier') return 'Courier New, Courier, monospace';
  return 'Helvetica, Arial, sans-serif';
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function isNarrowScreen(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(max-width: 900px)').matches;
}

function kindIcon(ann: Annotation): IconName {
  const kind = annotationKind(ann);
  if (kind === 'markup') {
    if (ann.style === 'underline') return 'underline';
    if (ann.style === 'strikethrough') return 'strikethrough';
    return 'highlighter';
  }
  if (kind === 'note') return 'comment';
  if (kind === 'text') return 'text';
  if (kind === 'shape') {
    if (ann.shape === 'oval') return 'oval';
    if (ann.shape === 'arrow') return 'arrow';
    return 'shapes';
  }
  return 'draw';
}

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

/** Marca na camada de texto os trechos que correspondem a uma referência (busca pelo começo, senão pelo fim). */
function markRef(layer: HTMLElement, ref: string) {
  const norm = (t: string) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
  const spans = Array.from(layer.querySelectorAll('span:not(.cite-link)')).filter(
    (e) => Array.from(e.children).every((c) => c.classList.contains('cite-link')) && (e.textContent || '').trim(),
  );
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
    if (tail >= 0) {
      to = tail + probe;
      from = Math.max(0, to - r.length);
    }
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

/* ------------------------------ controles pequenos ------------------------------ */

function ToolButton({
  icon,
  label,
  shortcut,
  active,
  onClick,
  className,
}: {
  icon: IconName;
  label: string;
  shortcut?: string;
  active?: boolean;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={'pdf-tool' + (active ? ' active' : '') + (className ? ' ' + className : '')}
      aria-label={label}
      aria-pressed={!!active}
      title={shortcut ? `${label} (${shortcut})` : label}
      onClick={onClick}
    >
      <Icon name={icon} size={18} />
    </button>
  );
}

function TextBoxEditor({
  style,
  initial,
  onCancel,
  onSave,
}: {
  style: CSSProperties;
  initial: string;
  onCancel: () => void;
  onSave: (value: string) => void;
}) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);
  const finish = (fn: () => void) => {
    if (done.current) return;
    done.current = true;
    fn();
  };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.select();
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, []);
  return (
    <textarea
      ref={ref}
      className="pv-text-editor"
      style={style}
      value={value}
      rows={1}
      placeholder="Digite o texto…"
      aria-label="Texto da anotação"
      onChange={(e) => {
        setValue(e.target.value);
        const el = e.currentTarget;
        el.style.height = 'auto';
        el.style.height = `${el.scrollHeight}px`;
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onBlur={() => finish(() => onSave(value))}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          finish(onCancel);
        } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          finish(() => onSave(value));
        }
      }}
    />
  );
}

function NoteEditor({
  initial,
  isNew,
  onCancel,
  onSave,
}: {
  initial: string;
  isNew: boolean;
  onCancel: () => void;
  onSave: (value: string) => void;
}) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);
  const finish = (fn: () => void) => {
    if (done.current) return;
    done.current = true;
    fn();
  };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    if (initial) el.select();
  }, [initial]);
  return (
    <div className="pv-note-pop" onPointerDown={(e) => e.stopPropagation()}>
      <textarea
        ref={ref}
        value={value}
        placeholder="Escreva um comentário…"
        aria-label="Comentário da anotação"
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => finish(() => onSave(value))}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            finish(onCancel);
          } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            finish(() => onSave(value));
          }
        }}
      />
      <div className="pv-note-actions">
        <button type="button" className="pv-mini" onPointerDown={(e) => e.preventDefault()} onClick={() => finish(onCancel)}>
          {isNew ? 'Descartar' : 'Cancelar'}
        </button>
        <button type="button" className="pv-mini primary" onPointerDown={(e) => e.preventDefault()} onClick={() => finish(() => onSave(value))}>
          Salvar
        </button>
      </div>
    </div>
  );
}

/* ------------------------------ cartão de marcação ------------------------------ */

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
  const kind = annotationKind(ann);
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState(ann.note ?? '');
  useEffect(() => {
    setNote(ann.note ?? '');
  }, [ann.id, ann.note]);

  const excerpt =
    kind === 'note'
      ? ann.note || 'Comentário'
      : kind === 'shape'
        ? SHAPE_LABELS[ann.shape ?? 'rect']
        : kind === 'draw'
          ? 'Rabisco livre'
          : ann.text || (kind === 'text' ? 'Caixa de texto' : 'Trecho');

  const save = () => {
    const trimmed = note.trim();
    onUpdate({ note: trimmed || undefined });
    setEditing(false);
  };
  const cancel = () => {
    setNote(ann.note ?? '');
    setEditing(false);
  };
  const showNotePreview = kind !== 'note' && !editing && (ann.note ?? '').trim().length > 0;

  return (
    <div className={'ann-card c-' + ann.color + (active ? ' active' : '')}>
      <span className="ann-bar" aria-hidden="true" />
      <div className="ann-body">
        <button type="button" className="ann-excerpt" onClick={onJump} title={excerpt}>
          {excerpt}
        </button>
        {showNotePreview && (
          <button type="button" className="ann-note-preview" onClick={() => setEditing(true)} title="Editar nota">
            <span>{ann.note}</span>
          </button>
        )}
        {active && (
          <div className="ann-colors" role="group" aria-label="Categoria do trecho">
            {COLOR_ORDER.map((c) => (
              <button
                key={c}
                type="button"
                className={'ann-cdot' + (ann.color === c ? ' on' : '')}
                style={{ background: COLOR_SWATCH[c] }}
                title={names[c]}
                aria-label={names[c]}
                aria-pressed={ann.color === c}
                onClick={() => ann.color !== c && onUpdate({ color: c })}
              />
            ))}
            <span>{names[ann.color]}</span>
          </div>
        )}
        {editing && (
          <div className="ann-edit">
            <textarea
              autoFocus
              rows={3}
              value={note}
              placeholder={kind === 'note' ? 'Escreva um comentário…' : 'Adicionar nota…'}
              aria-label={kind === 'note' ? 'Comentário' : 'Nota da marcação'}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  save();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  cancel();
                }
              }}
            />
            <div className="ann-edit-actions">
              <button type="button" onClick={cancel}>Cancelar</button>
              <button type="button" className="primary" onClick={save}>Salvar</button>
            </div>
          </div>
        )}
        <div className="ann-meta">
          <button type="button" className="ann-page-btn" onClick={onJump} title={`Ir para a página ${ann.page}`}>
            <Icon name={kindIcon(ann)} size={12} /> Página {ann.page}
          </button>
          <span className="ann-spacer" />
          <button
            type="button"
            className="ann-act"
            onClick={() => setEditing((v) => !v)}
            title={kind === 'note' ? 'Editar comentário' : ann.note ? 'Editar nota' : 'Adicionar nota'}
            aria-label={kind === 'note' ? 'Editar comentário' : ann.note ? 'Editar nota' : 'Adicionar nota'}
          >
            <Icon name="edit" size={13} />
          </button>
          <button type="button" className="ann-act danger" onClick={onDelete} title="Excluir anotação" aria-label="Excluir anotação">
            <Icon name="trash" size={13} />
          </button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------ miniaturas ------------------------------ */

function PageThumb({
  doc,
  pageNumber,
  active,
  onJump,
}: {
  doc: any;
  pageNumber: number;
  active: boolean;
  onJump: () => void;
}) {
  const btnRef = useRef<HTMLButtonElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);

  useEffect(() => {
    const el = btnRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { rootMargin: '420px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!near) return;
    let cancelled = false;
    let task: any = null;
    (async () => {
      try {
        const page = await doc.getPage(pageNumber);
        if (cancelled) return;
        const vp1 = page.getViewport({ scale: 1 });
        const vp = page.getViewport({ scale: 104 / vp1.width });
        const canvas = canvasRef.current;
        if (!canvas) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.max(1, Math.floor(vp.width * dpr));
        canvas.height = Math.max(1, Math.floor(vp.height * dpr));
        canvas.style.width = `${Math.floor(vp.width)}px`;
        canvas.style.height = `${Math.floor(vp.height)}px`;
        task = page.render({ canvas, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
        await task.promise;
      } catch {
        /* miniatura é opcional */
      }
    })();
    return () => {
      cancelled = true;
      try {
        task?.cancel();
      } catch {
        /* ignora */
      }
    };
  }, [near, doc, pageNumber]);

  return (
    <button ref={btnRef} type="button" className={'pv-thumb' + (active ? ' active' : '')} onClick={onJump} title={`Ir para a página ${pageNumber}`} aria-label={`Página ${pageNumber}`}>
      <canvas ref={canvasRef} />
      <span>{pageNumber}</span>
    </button>
  );
}

/* ------------------------------ formas e rabiscos no SVG ------------------------------ */

function VectorAnnotation({ ann, width, height, active }: { ann: Annotation; width: number; height: number; active: boolean }) {
  const kind = annotationKind(ann);
  const cls = `pv-vec pv-c-${ann.color}${active ? ' active' : ''}`;
  if (kind === 'shape') {
    const r = ann.rects[0];
    if (!r) return null;
    const x = r.x * width;
    const y = r.y * height;
    const rw = Math.max(1, r.w * width);
    const rh = Math.max(1, r.h * height);
    if (ann.shape === 'oval') {
      return <ellipse className={cls} cx={x + rw / 2} cy={y + rh / 2} rx={rw / 2} ry={rh / 2} />;
    }
    if (ann.shape === 'arrow') {
      const from = ann.strokes?.[0]?.[0] ?? { x: r.x, y: r.y };
      const to = ann.strokes?.[0]?.[1] ?? { x: r.x + r.w, y: r.y + r.h };
      const head = arrowHead(from, to, width, height, 10 + (active ? 2 : 0));
      return (
        <g className={cls}>
          <line x1={from.x * width} y1={from.y * height} x2={to.x * width} y2={to.y * height} />
          <polygon className="pv-arrow-head" points={head.map((p) => p.join(',')).join(' ')} />
        </g>
      );
    }
    return <rect className={cls} x={x} y={y} width={rw} height={rh} rx={1} />;
  }
  if (kind === 'draw') {
    const strokes = ann.strokes ?? [];
    if (!strokes.length) return null;
    return (
      <g className={cls}>
        {strokes.map((pts, i) =>
          pts.length === 1 ? (
            <circle key={i} className="pv-dot" cx={pts[0].x * width} cy={pts[0].y * height} r={1.6} />
          ) : (
            <polyline key={i} points={svgPoints(pts, width, height)} />
          ),
        )}
      </g>
    );
  }
  return null;
}

/* ------------------------------ página ------------------------------ */

interface PendingSelection {
  page: number;
  text: string;
  raw: string;
  rects: AnnotationRect[];
  left: number;
  top: number;
}

type AnnotationDraft = Partial<Annotation> & Pick<Annotation, 'kind' | 'rects'>;

interface Draft {
  tool: ShapeTool;
  start: AnnotationPoint;
  end: AnnotationPoint;
  points: AnnotationPoint[];
}

interface TextEditState {
  id?: string;
  x: number;
  y: number;
  w: number;
  initial: string;
  fontFamily: AnnotationFont;
  fontSize: number;
  bold: boolean;
  italic: boolean;
}

interface NoteEditState {
  id?: string;
  x: number;
  y: number;
  initial: string;
}

/** Cartão de comentário na margem direita, alinhado ao trecho marcado. */
function CommentCard({
  ann, top, active, editing, menuOpen, names, onActivate, onEdit, onMenu, onUpdate, onDelete, onMeasure,
}: {
  ann: Annotation;
  top: number;
  active: boolean;
  editing: boolean;
  menuOpen: boolean;
  names: CategoryNames;
  onActivate: () => void;
  onEdit: (on: boolean) => void;
  onMenu: (on: boolean) => void;
  onUpdate: (patch: Partial<Annotation>) => void;
  onDelete: () => void;
  onMeasure: (id: string, h: number) => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const report = () => onMeasure(ann.id, el.offsetHeight);
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ann.id, onMeasure]);
  const [text, setText] = useState(ann.note ?? '');
  useEffect(() => setText(ann.note ?? ''), [ann.note, editing]);
  const commit = () => {
    const t = text.trim();
    if (t !== (ann.note ?? '').trim()) onUpdate({ note: t || undefined });
    onEdit(false);
  };
  return (
    <div
      ref={boxRef}
      className={'pv-card pv-c-' + ann.color + (active ? ' active' : '') + (menuOpen ? ' menu-open' : '')}
      style={{ top }}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => { e.stopPropagation(); onActivate(); }}
    >
      {editing ? (
        <textarea
          className="pv-card-input"
          autoFocus
          rows={3}
          ref={(el) => {
            if (el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; }
          }}
          value={text}
          placeholder="Adicionar comentário"
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Escape') { setText(ann.note ?? ''); onEdit(false); }
            else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commit(); }
          }}
        />
      ) : (
        <button type="button" className={'pv-card-text' + (ann.note ? '' : ' empty')} onClick={() => onEdit(true)}>
          {ann.note || 'Adicionar comentário'}
        </button>
      )}
      <button type="button" className="pv-card-more" aria-label="Mais opções" title="Mais opções" onClick={(e) => { e.stopPropagation(); onMenu(!menuOpen); }}>
        <span aria-hidden="true">⋮</span>
      </button>
      {menuOpen && (
        <div className="pv-card-menu" role="menu">
          {COLORS.map((c) => (
            <button key={c.id} type="button" role="menuitem" className="pv-card-opt" onClick={() => { onUpdate({ color: c.id }); onMenu(false); }}>
              <span className="pv-card-sw" style={{ background: c.soft }}>{ann.color === c.id ? '✓' : ''}</span>
              <span>{names[c.id]}</span>
            </button>
          ))}
          <div className="pv-card-sep" />
          <button type="button" role="menuitem" className="pv-card-opt danger" onClick={onDelete}>
            <Icon name="trash" size={14} /> <span>Remover</span>
          </button>
        </div>
      )}
    </div>
  );
}

interface PageViewProps {
  doc: any;
  pageNumber: number;
  scale: number;
  base: { w: number; h: number };
  root: HTMLElement | null;
  annotations: Annotation[];
  activeId: string | null;
  find?: string;
  refs?: string[];
  onCite?: (ref: number) => void;
  popover: ReactNode;
  tool: Tool;
  color: AnnotationColor;
  textOpts: TextOpts;
  registerEl: (n: number, el: HTMLDivElement | null) => void;
  onSelect: (sel: PendingSelection | null) => void;
  onCreateMarkup: (page: number, text: string, rects: AnnotationRect[], style: MarkupTool) => void;
  onCreate: (page: number, partial: AnnotationDraft) => void;
  onUpdate: (id: string, patch: Partial<Annotation>) => void;
  onDelete: (id: string) => void;
  onActivate: (id: string | null) => void;
  showComments: boolean;
  names: CategoryNames;
  getContent: (page: any) => Promise<any>;
  onShowComments: () => void;
}

/** Uma página do PDF: canvas + camada de texto + marcações + anotações vetoriais. Só é desenhada perto da área visível. */
function PdfPageView({
  doc,
  pageNumber,
  scale,
  base,
  root,
  annotations,
  activeId,
  find,
  refs,
  onCite,
  popover,
  tool,
  color,
  textOpts,
  registerEl,
  onSelect,
  onCreateMarkup,
  onCreate,
  onUpdate,
  onDelete,
  onActivate,
  showComments,
  names,
  getContent,
  onShowComments,
}: PageViewProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [size, setSize] = useState<{ w: number; h: number; scale: number } | null>(null);
  const [err, setErr] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [textEdit, setTextEdit] = useState<TextEditState | null>(null);
  const [noteEdit, setNoteEdit] = useState<NoteEditState | null>(null);
  const [cardEditId, setCardEditId] = useState<string | null>(null);
  const [cardH, setCardH] = useState<Record<string, number>>({});
  const onMeasure = useCallback((id: string, h: number) => {
    setCardH((cur) => (Math.abs((cur[id] ?? 0) - h) > 1 ? { ...cur, [id]: h } : cur));
  }, []);
  const [cardMenuId, setCardMenuId] = useState<string | null>(null);
  const [hlBar, setHlBar] = useState<{ id: string; sub: 'style' | 'color' | null } | null>(null);
  useEffect(() => {
    if (!hlBar) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t?.closest?.('.pv-hl-bar')) setHlBar(null);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [hlBar]);

  useLayoutEffect(() => {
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
        const textContent = await getContent(page);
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
  }, [doc, pageNumber, scale, near, find, refs, getContent]);

  const handleMouseUp = useCallback(() => {
    const layer = layerRef.current;
    const wrap = wrapRef.current;
    if (!layer || !wrap) return;
    const canMark = tool === 'select' || tool === 'highlight' || tool === 'underline' || tool === 'strikethrough';
    if (!canMark) {
      onSelect(null);
      return;
    }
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
    if (tool === 'select') {
      const last = rects[rects.length - 1];
      const left = clamp((last.x + last.w) * box.width, 142, Math.max(142, box.width - 142));
      const top = clamp((last.y + last.h) * box.height + 10, 8, Math.max(8, box.height - 96));
      onSelect({ page: pageNumber, text: text.slice(0, 2000), raw: sel.toString(), rects, left, top });
    } else {
      onCreateMarkup(pageNumber, text.slice(0, 2000), rects, tool);
      try {
        sel.removeAllRanges();
      } catch {
        /* ignora */
      }
      onSelect(null);
    }
  }, [onCreateMarkup, onSelect, pageNumber, tool]);

  const pagePoint = (e: ReactPointerEvent<HTMLDivElement>): AnnotationPoint => {
    const box = wrapRef.current?.getBoundingClientRect();
    if (!box || box.width < 2 || box.height < 2) return { x: 0, y: 0 };
    return { x: clamp01((e.clientX - box.left) / box.width), y: clamp01((e.clientY - box.top) / box.height) };
  };

  const inkTool = tool === 'text' || tool === 'comment' || tool === 'rect' || tool === 'oval' || tool === 'arrow' || tool === 'draw';

  const onInkDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const p = pagePoint(e);
    if (tool === 'text') {
      e.preventDefault();
      const x = clamp(p.x, 0.02, 0.98 - TEXT_BOX_WIDTH);
      const y = clamp(p.y, 0.01, 0.95);
      onActivate(null);
      setTextEdit({ x, y, w: TEXT_BOX_WIDTH, initial: '', ...textOpts });
      return;
    }
    if (tool === 'comment') {
      e.preventDefault();
      setNoteEdit({ x: p.x, y: p.y, initial: '' });
      return;
    }
    if (tool === 'rect' || tool === 'oval' || tool === 'arrow' || tool === 'draw') {
      e.preventDefault();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* ignora */
      }
      setDraft({ tool, start: p, end: p, points: [p] });
    }
  };

  const onInkMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draft) return;
    const p = pagePoint(e);
    setDraft((d) => {
      if (!d) return d;
      if (d.tool === 'draw') {
        const last = d.points[d.points.length - 1];
        if (last && Math.hypot(p.x - last.x, p.y - last.y) < 0.004) return { ...d, end: p };
        return { ...d, end: p, points: [...d.points, p] };
      }
      return { ...d, end: p };
    });
  };

  const onInkUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = draft;
    if (!d) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignora */
    }
    setDraft(null);
    if (d.tool === 'rect' || d.tool === 'oval') {
      const rect = rectFromPoints(d.start, d.end);
      if (rect.w < 0.012 || rect.h < 0.012) return;
      onCreate(pageNumber, { kind: 'shape', shape: d.tool, color, text: '', rects: [rect] });
    } else if (d.tool === 'arrow') {
      if (Math.hypot(d.end.x - d.start.x, d.end.y - d.start.y) < 0.02) return;
      onCreate(pageNumber, {
        kind: 'shape',
        shape: 'arrow',
        color,
        text: '',
        rects: [pointsBounds([d.start, d.end])],
        strokes: [[d.start, d.end]],
      });
    } else if (d.tool === 'draw') {
      if (!d.points.length) return;
      onCreate(pageNumber, { kind: 'draw', color, text: '', rects: [pointsBounds(d.points)], strokes: [d.points] });
    }
  };

  const saveTextEdit = (value: string) => {
    const state = textEdit;
    setTextEdit(null);
    if (!state) return;
    const text = value.trim();
    if (state.id) {
      if (!text) onDelete(state.id);
      else onUpdate(state.id, { text });
      return;
    }
    if (!text) return;
    onCreate(pageNumber, {
      kind: 'text',
      color,
      text,
      rects: [{ x: state.x, y: state.y, w: state.w, h: 0.04 }],
      fontSize: state.fontSize,
      fontFamily: state.fontFamily,
      bold: state.bold,
      italic: state.italic,
    });
  };

  const saveNoteEdit = (value: string) => {
    const state = noteEdit;
    setNoteEdit(null);
    if (!state) return;
    const note = value.trim();
    if (state.id) {
      onUpdate(state.id, { note: note || undefined });
      return;
    }
    if (!note) return;
    onCreate(pageNumber, {
      kind: 'note',
      color,
      text: '',
      note,
      rects: [{ x: state.x, y: state.y, w: 0.024, h: 0.024 }],
    });
  };

  const openNote = (ann: Annotation) => {
    const r = ann.rects[0] ?? { x: 0.05, y: 0.05, w: 0.024, h: 0.024 };
    onActivate(ann.id);
    setNoteEdit({ id: ann.id, x: r.x, y: r.y, initial: ann.note ?? '' });
  };

  const textStyle = (
    x: number,
    y: number,
    w: number,
    fontSize: number,
    fontFamily: AnnotationFont | undefined,
    bold: boolean | undefined,
    italic: boolean | undefined,
  ): CSSProperties => ({
    left: `${x * 100}%`,
    top: `${y * 100}%`,
    width: `${w * 100}%`,
    fontSize: `${fontSize * scale}px`,
    fontFamily: fontStack(fontFamily),
    fontWeight: bold ? 700 : 400,
    fontStyle: italic ? 'italic' : 'normal',
  });

  const w = size && size.scale === scale ? size.w : Math.floor(base.w * scale);
  const h = size && size.scale === scale ? size.h : Math.floor(base.h * scale);

  let draftAnn: Annotation | null = null;
  if (draft) {
    const common = { id: 'draft', attachmentId: '', page: pageNumber, text: '', color, created: '' };
    if (draft.tool === 'rect' || draft.tool === 'oval') {
      draftAnn = { ...common, kind: 'shape', shape: draft.tool, rects: [rectFromPoints(draft.start, draft.end)] };
    } else if (draft.tool === 'arrow') {
      draftAnn = {
        ...common,
        kind: 'shape',
        shape: 'arrow',
        rects: [pointsBounds([draft.start, draft.end])],
        strokes: [[draft.start, draft.end]],
      };
    } else {
      draftAnn = { ...common, kind: 'draw', rects: [pointsBounds(draft.points)], strokes: [draft.points] };
    }
  }

  const vectors = annotations.filter((a) => {
    const k = annotationKind(a);
    return k === 'shape' || k === 'draw';
  });
  const markups = annotations.filter((a) => annotationKind(a) === 'markup');
  const textBoxes = annotations.filter((a) => annotationKind(a) === 'text');
  const notePins = annotations.filter((a) => annotationKind(a) === 'note');
  const balloons = annotations.filter((a) => annotationKind(a) !== 'note' && annotationKind(a) !== 'markup' && (a.note ?? '').trim().length > 0);
  const cards = useMemo(() => {
    if (!showComments || !size) return [] as Array<{ ann: Annotation; top: number }>;
    const list = annotations
      .filter((a) => annotationKind(a) === 'markup' && a.rects[0])
      .sort((a, b) => a.rects[0].y - b.rects[0].y);
    let floor = 0;
    return list.map((ann) => {
      const note = (ann.note ?? '').trim();
      const h = cardH[ann.id] ?? (cardEditId === ann.id ? 112 : 92 + Math.max(0, Math.ceil(note.length / 28) - 3) * 19);
      const top = Math.max(ann.rects[0].y * size.h - 4, floor);
      floor = top + h + 8;
      return { ann, top };
    });
  }, [annotations, showComments, size, cardEditId, cardH]);

  return (
    <div
      className="pdf-page"
      data-page={pageNumber}
      ref={wrapRef}
      style={{
        width: w,
        height: h,
        ['--total-scale-factor' as any]: String(scale),
        ['--scale-round-x' as any]: '1px',
        ['--scale-round-y' as any]: '1px',
      }}
    >
      <canvas ref={canvasRef} className="pdf-canvas" />
      <div className="pdf-highlights" aria-hidden="true">
        {markups.map((ann) =>
          ann.rects.map((r, i) => (
            <span
              key={`${ann.id}-${i}`}
              className={`pdf-hl pdf-hl-${ann.color} pdf-hl-${ann.style ?? 'highlight'} pdf-hl-kind-${annotationKind(ann)}` + (activeId === ann.id ? ' active' : '')}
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
          const sel = window.getSelection();
          if (sel && !sel.isCollapsed) return;
          const link = (e.target as HTMLElement).closest?.('.cite-link') as HTMLElement | null;
          if (link && onCite) {
            onCite(Number(link.dataset.ref));
            return;
          }
          const box = wrapRef.current?.getBoundingClientRect();
          if (!box || tool !== 'select') return;
          const nx = (e.clientX - box.left) / box.width;
          const ny = (e.clientY - box.top) / box.height;
          const hit = markups.find((a) => a.rects.some((r) => nx >= r.x && nx <= r.x + r.w && ny >= r.y && ny <= r.y + r.h));
          if (hit) {
            onActivate(hit.id);
            setHlBar({ id: hit.id, sub: null });
          } else {
            setHlBar(null);
          }
        }}
      />
      <svg className="pdf-vectors" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
        {vectors.map((ann) => (
          <VectorAnnotation key={ann.id} ann={ann} width={w} height={h} active={activeId === ann.id} />
        ))}
        {draftAnn && (
          <g className="pv-draft">
            <VectorAnnotation ann={draftAnn} width={w} height={h} active={false} />
          </g>
        )}
      </svg>
      <div className="pdf-objects">
        {textBoxes.map((ann) => {
          if (textEdit?.id === ann.id) return null;
          const r = ann.rects[0] ?? { x: 0.05, y: 0.05, w: TEXT_BOX_WIDTH, h: 0.04 };
          return (
            <div
              key={ann.id}
              className={'pv-textbox pv-c-' + ann.color + (activeId === ann.id ? ' active' : '')}
              style={textStyle(r.x, r.y, r.w, ann.fontSize ?? 12, ann.fontFamily, ann.bold, ann.italic)}
              title="Clique duas vezes para editar"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onActivate(ann.id);
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                onActivate(ann.id);
                setTextEdit({
                  id: ann.id,
                  x: r.x,
                  y: r.y,
                  w: r.w,
                  initial: ann.text,
                  fontFamily: ann.fontFamily ?? 'helvetica',
                  fontSize: ann.fontSize ?? 12,
                  bold: !!ann.bold,
                  italic: !!ann.italic,
                });
              }}
            >
              {ann.text}
            </div>
          );
        })}
        {textEdit &&
          (() => {
            // Ao editar uma caixa existente, as opções da barra (fonte, tamanho, negrito) valem na hora.
            const cur = textEdit.id ? annotations.find((a) => a.id === textEdit.id) : undefined;
            return (
              <TextBoxEditor
                key={textEdit.id ?? 'novo-texto'}
                style={textStyle(
                  textEdit.x,
                  textEdit.y,
                  textEdit.w,
                  cur?.fontSize ?? textEdit.fontSize,
                  cur?.fontFamily ?? textEdit.fontFamily,
                  cur ? !!cur.bold : textEdit.bold,
                  cur ? !!cur.italic : textEdit.italic,
                )}
                initial={textEdit.initial}
                onCancel={() => setTextEdit(null)}
                onSave={saveTextEdit}
              />
            );
          })()}
        {notePins.map((ann) => {
          if (noteEdit?.id === ann.id) return null;
          const r = ann.rects[0] ?? { x: 0.05, y: 0.05, w: 0.024, h: 0.024 };
          return (
            <div key={ann.id} className="pv-note-anchor" style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%` }}>
              <button
                type="button"
                className={'pv-note-pin pv-c-' + ann.color + (activeId === ann.id ? ' active' : '')}
                title={ann.note || 'Comentário'}
                aria-label="Abrir comentário"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  openNote(ann);
                }}
              >
                <Icon name="comment" size={13} />
              </button>
            </div>
          );
        })}
        {balloons.map((ann) => {
          const r = ann.rects[0];
          if (!r) return null;
          return (
            <button
              type="button"
              key={'balloon-' + ann.id}
              className={'pv-balloon pv-c-' + ann.color + (activeId === ann.id ? ' active' : '')}
              style={{ top: `calc(${r.y * 100}% - 4px)` }}
              title={ann.note}
              aria-label="Abrir comentário"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                openNote(ann);
              }}
            >
              <Icon name="comment" size={13} />
            </button>
          );
        })}
        {hlBar && (() => {
          const ann = markups.find((a) => a.id === hlBar.id);
          if (!ann || !ann.rects.length) return null;
          const last = ann.rects[ann.rects.length - 1];
          const first = ann.rects[0];
          const cur = COLORS.find((c) => c.id === ann.color);
          const styleItem = MARKUP_MENU.find((m) => m.id === (ann.style ?? 'highlight')) ?? MARKUP_MENU[0];
          return (
            <div
              className="pv-hl-bar"
              style={{ left: `${Math.min(first.x, 0.5) * 100}%`, top: `calc(${(last.y + last.h) * 100}% + 8px)` }}
              onPointerDown={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onMouseUp={(e) => e.stopPropagation()}
            >
              <div className="pv-hl-row">
                <button type="button" title="Comentar" aria-label="Comentar" onClick={() => { onShowComments(); setCardEditId(ann.id); setHlBar(null); }}>
                  <Icon name="comment" size={20} />
                </button>
                <button type="button" title="Estilo da marcação" aria-label="Estilo da marcação" className={hlBar.sub === 'style' ? 'on' : ''} onClick={() => setHlBar({ id: ann.id, sub: hlBar.sub === 'style' ? null : 'style' })}>
                  <Icon name={styleItem.icon} size={20} />
                </button>
                <button type="button" title="Cor" aria-label="Cor" className={hlBar.sub === 'color' ? 'on' : ''} onClick={() => setHlBar({ id: ann.id, sub: hlBar.sub === 'color' ? null : 'color' })}>
                  <span className="pv-hl-sw" style={{ background: cur?.soft }} />
                </button>
                <span className="pv-hl-sep" />
                <button type="button" title="Excluir marcação" aria-label="Excluir marcação" onClick={() => { setHlBar(null); onDelete(ann.id); }}>
                  <Icon name="trash" size={20} />
                </button>
              </div>
              {hlBar.sub === 'style' && (
                <div className="pv-hl-sub">
                  {MARKUP_MENU.map((m) => (
                    <button key={m.id} type="button" className={m.id === styleItem.id ? 'on' : ''} title={m.label} aria-label={m.label} onClick={() => { onUpdate(ann.id, { style: m.id }); setHlBar({ id: ann.id, sub: null }); }}>
                      <Icon name={m.icon} size={20} />
                    </button>
                  ))}
                </div>
              )}
              {hlBar.sub === 'color' && (
                <div className="pv-hl-sub">
                  {COLORS.map((c) => (
                    <button key={c.id} type="button" className={c.id === ann.color ? 'on' : ''} title={names[c.id]} aria-label={names[c.id]} onClick={() => { onUpdate(ann.id, { color: c.id }); setHlBar({ id: ann.id, sub: null }); }}>
                      <span className="pv-hl-sw" style={{ background: c.soft }} />
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })()}
        {cards.map(({ ann, top }) => (
          <CommentCard
            key={'card-' + ann.id}
            ann={ann}
            top={top}
            active={activeId === ann.id}
            editing={cardEditId === ann.id}
            menuOpen={cardMenuId === ann.id}
            names={names}
            onActivate={() => onActivate(ann.id)}
            onEdit={(on) => { setCardEditId(on ? ann.id : null); setCardMenuId(null); }}
            onMenu={(on) => setCardMenuId(on ? ann.id : null)}
            onUpdate={(patch) => onUpdate(ann.id, patch)}
            onDelete={() => { setCardMenuId(null); onDelete(ann.id); }}
            onMeasure={onMeasure}
          />
        ))}
        {noteEdit && (
          <div className="pv-note-anchor" style={{ left: `${noteEdit.x * 100}%`, top: `${noteEdit.y * 100}%` }}>
            <div
              className="pv-note-wrap"
              style={noteEdit.x > 0.58 ? { right: 26, left: 'auto', top: -8 } : { left: 26, right: 'auto', top: -8 }}
            >
              <NoteEditor
                key={noteEdit.id ?? 'nova-nota'}
                initial={noteEdit.initial}
                isNew={!noteEdit.id}
                onCancel={() => setNoteEdit(null)}
                onSave={saveNoteEdit}
              />
            </div>
          </div>
        )}
      </div>
      {inkTool && (
        <div
          className={'pdf-ink-layer tool-' + tool}
          onPointerDown={onInkDown}
          onPointerMove={onInkMove}
          onPointerUp={onInkUp}
          onPointerCancel={() => setDraft(null)}
        />
      )}
      {popover}
      {err && <p className="pdf-page-error">{err}</p>}
    </div>
  );
}

/* ------------------------------ leitor ------------------------------ */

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

export function PdfViewer({
  item,
  attachment,
  annotations,
  categories,
  initialPage,
  loadBlob,
  onChange,
  onExtractRefs,
  initialFind,
  references,
  refPages,
  rightPane,
  onClose,
}: PdfViewerProps) {
  const [doc, setDoc] = useState<any | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [pageNum, setPageNum] = useState(1);
  const [base, setBase] = useState({ w: 612, h: 792 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [zoomMode, setZoomMode] = useState<'width' | 'page' | 'custom'>('width');
  const [zoom, setZoom] = useState(1);
  const [stageW, setStageW] = useState(0);
  const [showComments, setShowComments] = useState<boolean>(() => {
    try { return localStorage.getItem('kalim_show_comments') !== '0'; } catch { return true; }
  });
  const ocrKey = 'kalim_ocr_' + attachment.id;
  const [ocrOn, setOcrOn] = useState<boolean>(() => {
    try { return localStorage.getItem(ocrKey) === '1'; } catch { return false; }
  });
  const [scanned, setScanned] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<{ done: number; total: number } | null>(null);
  const ocrRunRef = useRef(0);
  const ocrOnRef = useRef(ocrOn);
  ocrOnRef.current = ocrOn;
  useEffect(() => {
    try { setOcrOn(localStorage.getItem(ocrKey) === '1'); } catch { setOcrOn(false); }
    setScanned(false);
    setOcrProgress(null);
    ocrRunRef.current += 1;
  }, [ocrKey]);
  const getContent = useCallback((page: any) => pageContentWithOcr(page, attachment.id, ocrOn), [attachment.id, ocrOn]);
  const showCommentsOn = useCallback(() => {
    setShowComments(true);
    try { localStorage.setItem('kalim_show_comments', '1'); } catch { /* ignora */ }
  }, []);
  const toggleComments = useCallback(() => {
    setShowComments((v) => {
      try { localStorage.setItem('kalim_show_comments', v ? '0' : '1'); } catch { /* ignora */ }
      return !v;
    });
  }, []);
  const [stageH, setStageH] = useState(0);
  const [pending, setPending] = useState<PendingSelection | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [pageInput, setPageInput] = useState('1');
  const [sideTab, setSideTab] = useState<SideTab>('annotations');
  const [mobileSide, setMobileSide] = useState(false);
  const [sideCollapsed, setSideCollapsed] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [searchResult, setSearchResult] = useState<PdfSearchResult | null>(null);
  const [searchingPdf, setSearchingPdf] = useState(false);
  const [searchProgress, setSearchProgress] = useState('');
  const [searchError, setSearchError] = useState('');
  const [hitIndex, setHitIndex] = useState(0);
  const [tool, setTool] = useState<Tool>('select');
  const [shapeTool, setShapeTool] = useState<ShapeTool>('rect');
  const [color, setColor] = useState<AnnotationColor>('yellow');
  const [textOpts, setTextOpts] = useState<TextOpts>({ fontFamily: 'helvetica', fontSize: 12, bold: false, italic: false });
  const [menu, setMenu] = useState<MenuId>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [annQuery, setAnnQuery] = useState('');
  const [notice, setNotice] = useState('');
  const [citeFlash, setCiteFlash] = useState<{ page: number; text: string } | null>(null);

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
  const pageInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const noticeTimer = useRef<number | null>(null);

  const flash = useCallback((msg: string) => {
    setNotice(msg);
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(''), 2400);
  }, []);
  useEffect(
    () => () => {
      if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    },
    [],
  );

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

  /* Mede a área disponível para os modos "ajustar à largura" e "ajustar à página". */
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
    setLoading(true);
    setPending(null);
    setPageNum(1);
    setPageInput('1');
    setZoomMode('width');
    setZoom(1);
    setActiveId(null);
    setSideTab('annotations');
    setMobileSide(false);
    setTool('select');
    setMenu(null);
    setSearchResult(null);
    setSearchTerm('');
    setSearchError('');
    setSearchingPdf(false);
    setHitIndex(0);
    setCiteFlash(null);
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
        try {
          const probe = Math.min(d.numPages, 3);
          let empty = 0;
          for (let n = 1; n <= probe; n++) {
            if (looksScanned(await (await d.getPage(n)).getTextContent())) empty += 1;
          }
          if (!cancelled) setScanned(empty === probe);
        } catch {
          // ignora
        }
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

  const fitWidth = useMemo(() => {
    if (!base.w || !stageW) return 1;
    // 76px de folga: 18px de padding de cada lado + o balão de comentário (32px) na margem direita.
    return clamp((stageW - 76 - (showComments ? 270 : 0)) / base.w, MIN_SCALE, 2.5);
  }, [base.w, stageW, showComments]);
  const fitPage = useMemo(() => {
    if (!base.w || !base.h || !stageW || !stageH) return 1;
    return clamp(Math.min((stageW - 76 - (showComments ? 270 : 0)) / base.w, (stageH - 36) / base.h), MIN_SCALE, 2.5);
  }, [base.w, base.h, stageW, stageH, showComments]);
  const scale = zoomMode === 'width' ? fitWidth : zoomMode === 'page' ? fitPage : zoom;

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

  /* Clique numa citação do texto: vai até a referência na lista do artigo (com a página dela). */
  const goToReference = useCallback(
    async (i: number) => {
      const text = references?.[i];
      if (!text || !doc) return;
      let page = refPages?.[i] || 0;
      if (!page) {
        const probe = foldForSearch(text).replace(/\s+/g, ' ').slice(0, 40);
        for (let n = doc.numPages; n >= 1 && !page; n--) {
          const tc = await getContent(await doc.getPage(n));
          if (foldForSearch(tc.items.map((it: any) => it.str).join(' ')).replace(/\s+/g, ' ').includes(probe)) page = n;
        }
      }
      if (!page) return;
      setCiteFlash({ page, text });
      goToPage(page);
    },
    [doc, references, refPages, goToPage, getContent],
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

  /* Ao abrir (ou pedir outra referência): rola para a página pedida antes da primeira pintura,
     para que só as páginas próximas do trecho sejam desenhadas (e não a página 1 antes). */
  useLayoutEffect(() => {
    if (!doc || !stageEl) return;
    const target = initialPage && initialPage >= 1 ? clamp(Math.round(initialPage), 1, doc.numPages) : 1;
    setPageNum(target);
    setPageInput(String(target));
    scrollToPage(target);
  }, [doc, stageEl, initialPage, initialFind, scrollToPage]);

  const zoomBy = useCallback(
    (dir: 1 | -1) => {
      setZoomMode('custom');
      setZoom(clamp(scale + dir * 0.15, MIN_SCALE, MAX_SCALE));
    },
    [scale],
  );

  const focusPageInput = useCallback(() => {
    const el = pageInputRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, []);

  const openSearch = useCallback(() => {
    setSideTab('search');
    setSideCollapsed(false);
    if (isNarrowScreen()) setMobileSide(true);
    window.setTimeout(() => {
      const el = searchInputRef.current;
      if (el) {
        el.focus();
        el.select();
      }
    }, 50);
  }, []);

  /** Extrai (e memoriza) o texto de uma página para a busca textual. */
  const extractPageText = useCallback(async (targetDoc: any, pageNumber: number): Promise<string> => {
    const cache = pageTextCacheRef.current;
    const cached = cache.get(pageNumber);
    if (cached != null) return cached;
    const page = await targetDoc.getPage(pageNumber);
    const content = await getContent(page);
    let out = '';
    for (const item of (content.items ?? []) as Array<{ str?: string; hasEOL?: boolean }>) {
      if (typeof item.str !== 'string') continue;
      out += item.str;
      out += item.hasEOL ? '\n' : ' ';
    }
    const text = out.replace(/[ \t]+/g, ' ').trim();
    cache.set(pageNumber, text);
    return text;
  }, [getContent]);


  /* OCR: liga o reconhecimento e processa todas as páginas em segundo plano (resultado fica guardado no navegador). */
  useEffect(() => {
    pageTextCacheRef.current = new Map();
  }, [ocrOn]);
  const startOcr = useCallback(async () => {
    if (!doc) return;
    try { localStorage.setItem(ocrKey, '1'); } catch { /* ignora */ }
    setOcrOn(true);
    const run = ++ocrRunRef.current;
    const total = doc.numPages;
    setOcrProgress({ done: 0, total });
    let done = 0;
    try {
      for (let n = 1; n <= total; n++) {
        if (ocrRunRef.current !== run) return;
        const page = await doc.getPage(n);
        if (!(await hasOcrCache(attachment.id, n)) && looksScanned(await page.getTextContent())) {
          await ocrPageContent(page, attachment.id);
        }
        done += 1;
        setOcrProgress({ done, total });
      }
      flash('Texto reconhecido em todas as páginas');
    } catch (e) {
      flash('Não foi possível fazer o OCR. Confira a conexão com a internet.');
    } finally {
      if (ocrRunRef.current === run) setOcrProgress(null);
    }
  }, [doc, attachment.id, ocrKey, flash]);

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

  /* Fecha menus ao clicar fora. */
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (!target || !target.closest || !target.closest('.pdf-dd')) setMenu(null);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [menu]);

  const updateAnnotation = useCallback(
    (id: string, patch: Partial<Annotation>) => {
      onChange(annotations.map((a) => (a.id === id ? { ...a, ...patch, modified: nowIso() } : a)));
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

  const savePending = useCallback(
    (c: AnnotationColor) => {
      if (!pending) return;
      const ann: Annotation = {
        id: uid(),
        attachmentId: attachment.id,
        page: pending.page,
        text: pending.text,
        color: c,
        style: 'highlight',
        kind: 'markup',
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
    [annotations, attachment.id, onChange, pending],
  );

  const createMarkup = useCallback(
    (page: number, text: string, rects: AnnotationRect[], style: MarkupTool) => {
      const ann: Annotation = {
        id: uid(),
        attachmentId: attachment.id,
        page,
        text,
        color,
        style,
        kind: 'markup',
        rects,
        created: nowIso(),
      };
      onChange([...annotations, ann]);
      setActiveId(ann.id);
    },
    [annotations, attachment.id, color, onChange],
  );

  const createAnnotation = useCallback(
    (page: number, partial: AnnotationDraft) => {
      const ann: Annotation = {
        id: uid(),
        attachmentId: attachment.id,
        page,
        text: '',
        color,
        created: nowIso(),
        ...partial,
      };
      onChange([...annotations, ann]);
      setActiveId(ann.id);
    },
    [annotations, attachment.id, color, onChange],
  );

  const activate = useCallback(
    (id: string | null) => {
      setActiveId(id);
      if (!id) return;
      const ann = annotations.find((a) => a.id === id);
      if (!ann) return;
      setColor(ann.color);
      if (annotationKind(ann) === 'text') {
        setTextOpts({
          fontFamily: ann.fontFamily ?? 'helvetica',
          fontSize: ann.fontSize ?? 12,
          bold: !!ann.bold,
          italic: !!ann.italic,
        });
      }
    },
    [annotations],
  );

  const sortedAnnotations = useMemo(
    () => [...annotations].sort((a, b) => a.page - b.page || a.created.localeCompare(b.created)),
    [annotations],
  );
  const visibleAnnotations = useMemo(() => filterAnnotations(sortedAnnotations, annQuery, categoryNames(categories)), [annQuery, categories, sortedAnnotations]);
  const names = useMemo(() => categoryNames(categories), [categories]);

  const jumpTo = useCallback(
    (ann: Annotation) => {
      activate(ann.id);
      goToPage(ann.page, ann.rects[0]?.y ?? 0);
      window.setTimeout(() => {
        document.getElementById(`ann-card-${ann.id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }, 30);
    },
    [activate, goToPage],
  );

  const pickTool = useCallback((next: Tool, toggle = false) => {
    setMenu(null);
    setPending(null);
    setTool((prev) => (toggle && prev === next && next !== 'select' ? 'select' : next));
  }, []);

  const selectMarkup = (id: MarkupTool) => {
    setMenu(null);
    setPending(null);
    setTool(id);
  };

  const selectShape = (id: ShapeTool) => {
    setShapeTool(id);
    setMenu(null);
    setPending(null);
    setTool(id);
  };

  const changeColor = (c: AnnotationColor) => {
    setColor(c);
    setMenu(null);
    if (activeId) {
      const cur = annotations.find((a) => a.id === activeId);
      if (cur && cur.color !== c) updateAnnotation(activeId, { color: c });
    }
  };

  const patchTextOpts = (patch: Partial<TextOpts>) => {
    setTextOpts((o) => ({ ...o, ...patch }));
    if (activeId) {
      const cur = annotations.find((a) => a.id === activeId);
      if (cur && annotationKind(cur) === 'text') updateAnnotation(activeId, patch);
    }
  };

  const togglePanel = useCallback(() => {
    if (isNarrowScreen()) setMobileSide((v) => !v);
    else setSideCollapsed((v) => !v);
  }, []);

  const downloadPdf = useCallback(async () => {
    try {
      const blob = await loadBlob(attachment);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = attachment.name || 'documento.pdf';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch {
      flash('Não foi possível baixar o PDF.');
    }
  }, [attachment, flash, loadBlob]);

  const copySummary = async () => {
    if (!sortedAnnotations.length) {
      flash('Nenhuma marcação para resumir.');
      return;
    }
    const md = annotationsToMarkdown(item.title || attachment.name, attachment.name, sortedAnnotations, names);
    try {
      if (!navigator.clipboard?.writeText) throw new Error('sem clipboard');
      await navigator.clipboard.writeText(md);
      flash('Resumo das marcações copiado.');
    } catch {
      flash('Não foi possível copiar o resumo. Use Exportar.');
    }
  };

  const exportMarkdown = () => {
    if (!sortedAnnotations.length) {
      flash('Nenhuma marcação para exportar.');
      return;
    }
    const md = annotationsToMarkdown(item.title || attachment.name, attachment.name, sortedAnnotations, names);
    downloadText(markdownFileName(attachment.name), md, 'text/markdown;charset=utf-8');
    flash('Marcações exportadas em Markdown.');
  };

  /* Atalhos de teclado. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
      if (e.key === 'Escape') {
        if (menu) {
          setMenu(null);
          return;
        }
        if (showShortcuts) {
          setShowShortcuts(false);
          return;
        }
        if (typing) {
          t?.blur?.();
          return;
        }
        if (pending) {
          setPending(null);
          return;
        }
        if (tool !== 'select') {
          setTool('select');
          return;
        }
        onClose();
        return;
      }
      if (typing) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        openSearch();
        return;
      }
      if (mod && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        focusPageInput();
        return;
      }
      if (mod || e.altKey) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (activeId) {
          e.preventDefault();
          deleteAnnotation(activeId);
        }
        return;
      }
      const k = e.key.toLowerCase();
      if (k === '0' || k === 'v') {
        setPending(null);
        setTool('select');
      } else if (k === 'h') setTool('highlight');
      else if (k === 'u') setTool('underline');
      else if (k === 't') setTool('strikethrough');
      else if (k === 'r') selectShape('rect');
      else if (k === 'o') selectShape('oval');
      else if (k === 'a') selectShape('arrow');
      else if (k === 'p') selectShape('draw');
      else if (k === 'x') setTool('text');
      else if (k === 'n') setTool('comment');
      else if (k === 'g') focusPageInput();
      else if (k === '?') setShowShortcuts(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeId, deleteAnnotation, focusPageInput, menu, onClose, openSearch, pending, showShortcuts, tool]);

  const markupStyle: MarkupTool | null = tool === 'highlight' || tool === 'underline' || tool === 'strikethrough' ? tool : null;
  const currentMarkup = MARKUP_MENU.find((m) => m.id === markupStyle) ?? MARKUP_MENU[0];
  const currentShape = SHAPE_MENU.find((s) => s.id === shapeTool) ?? SHAPE_MENU[0];
  const shapeActive = SHAPE_MENU.some((s) => s.id === tool);
  const panelOn = isNarrowScreen() ? mobileSide : !sideCollapsed;

  return (
    <div className="pdf-viewer" role="dialog" aria-modal="true" aria-label={`Leitor de PDF: ${attachment.name}`}>
      <header className="pdf-topbar">
        <div className="pdf-tb-left">
          <button type="button" className="pdf-tb-btn" onClick={() => zoomBy(-1)} disabled={!doc} title="Diminuir zoom" aria-label="Diminuir zoom">
            <Icon name="zoomOut" size={18} />
          </button>
          <button type="button" className="pdf-tb-btn" onClick={() => zoomBy(1)} disabled={!doc} title="Aumentar zoom" aria-label="Aumentar zoom">
            <Icon name="zoomIn" size={18} />
          </button>
          <div className={'pdf-dd' + (menu === 'more' ? ' open' : '')}>
            <button
              type="button"
              className="pdf-tb-btn"
              aria-haspopup="menu"
              aria-expanded={menu === 'more'}
              aria-label="Mais opções"
              title="Mais opções"
              onClick={() => setMenu((m) => (m === 'more' ? null : 'more'))}
            >
              <Icon name="more" size={18} />
            </button>
            {menu === 'more' && (
              <div className="pdf-menu pdf-menu-more" role="menu">
                <button type="button" role="menuitem" onClick={() => { setMenu(null); openSearch(); }}>
                  <Icon name="search" size={15} /> Buscar no documento <kbd>⌘F</kbd>
                </button>
                <button type="button" role="menuitem" onClick={() => { setMenu(null); focusPageInput(); }}>
                  <Icon name="doclist" size={15} /> Ir para a página… <kbd>⌘G</kbd>
                </button>
                <hr />
                <button type="button" role="menuitemradio" aria-checked={zoomMode === 'width'} onClick={() => { setZoomMode('width'); setMenu(null); }}>
                  <Icon name="columns" size={15} /> Ajustar à largura {zoomMode === 'width' && <Icon name="check" size={14} className="pdf-menu-check" />}
                </button>
                <button type="button" role="menuitemradio" aria-checked={zoomMode === 'page'} onClick={() => { setZoomMode('page'); setMenu(null); }}>
                  <Icon name="file" size={15} /> Ajustar à página {zoomMode === 'page' && <Icon name="check" size={14} className="pdf-menu-check" />}
                </button>
                <button type="button" role="menuitemradio" aria-checked={zoomMode === 'custom' && Math.round(zoom * 100) === 100} onClick={() => { setZoomMode('custom'); setZoom(1); setMenu(null); }}>
                  <Icon name="zoomIn" size={15} /> Tamanho real (100%) {zoomMode === 'custom' && Math.round(zoom * 100) === 100 && <Icon name="check" size={14} className="pdf-menu-check" />}
                </button>
                <hr />
                <button type="button" role="menuitem" disabled={!doc} onClick={() => { setMenu(null); void downloadPdf(); }}>
                  <Icon name="download" size={15} /> Baixar PDF
                </button>
                <button type="button" role="menuitem" onClick={() => { setMenu(null); setShowShortcuts(true); }}>
                  <Icon name="info" size={15} /> Atalhos de teclado <kbd>?</kbd>
                </button>
              </div>
            )}
          </div>
          <span className="pdf-tb-sep" aria-hidden="true" />
        </div>
        <div className="pdf-title" title={attachment.name}>
          <Icon name="file" size={15} />
          <span>{attachment.name}</span>
        </div>
        <div className="pdf-tb-tools" role="toolbar" aria-label="Ferramentas de anotação">
          <ToolButton icon="cursor" label="Selecionar texto" shortcut="V" active={tool === 'select'} onClick={() => pickTool('select')} />
          <ToolButton icon="comment" label="Adicionar comentário" shortcut="N" active={tool === 'comment'} onClick={() => pickTool('comment', true)} />
          <span className="pdf-tb-sep" aria-hidden="true" />
          <div className={'pdf-dd' + (menu === 'markup' ? ' open' : '')}>
            <div className="pdf-split">
              <ToolButton
                icon={currentMarkup.icon}
                label={currentMarkup.label}
                shortcut={currentMarkup.shortcut}
                active={markupStyle !== null}
                onClick={() => pickTool(markupStyle ?? 'highlight', true)}
              />
              <button
                type="button"
                className={'pdf-tool pdf-caret' + (markupStyle ? ' active' : '')}
                aria-label="Escolher tipo de marcação"
                aria-haspopup="menu"
                aria-expanded={menu === 'markup'}
                title="Destaque, sublinhado ou tachado"
                onClick={() => setMenu((m) => (m === 'markup' ? null : 'markup'))}
              >
                <Icon name="chevron" size={12} />
              </button>
            </div>
            {menu === 'markup' && (
              <div className="pdf-menu" role="menu">
                <div className="pdf-menu-label">Marcar texto</div>
                {MARKUP_MENU.map((m) => (
                  <button key={m.id} type="button" role="menuitemradio" aria-checked={tool === m.id} onClick={() => selectMarkup(m.id)}>
                    <Icon name={m.icon} size={15} /> {m.label} <kbd>{m.shortcut}</kbd>
                    {tool === m.id && <Icon name="check" size={14} className="pdf-menu-check" />}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className={'pdf-dd' + (menu === 'shapes' ? ' open' : '')}>
            <div className="pdf-split">
              <ToolButton
                icon={currentShape.icon}
                label={currentShape.label}
                shortcut={currentShape.shortcut}
                active={shapeActive}
                onClick={() => pickTool(shapeTool, true)}
              />
              <button
                type="button"
                className={'pdf-tool pdf-caret' + (shapeActive ? ' active' : '')}
                aria-label="Escolher forma"
                aria-haspopup="menu"
                aria-expanded={menu === 'shapes'}
                title="Formas e rabisco"
                onClick={() => setMenu((m) => (m === 'shapes' ? null : 'shapes'))}
              >
                <Icon name="chevron" size={12} />
              </button>
            </div>
            {menu === 'shapes' && (
              <div className="pdf-menu" role="menu">
                <div className="pdf-menu-label">Desenhar no PDF</div>
                {SHAPE_MENU.map((s) => (
                  <button key={s.id} type="button" role="menuitemradio" aria-checked={tool === s.id} onClick={() => selectShape(s.id)}>
                    <Icon name={s.icon} size={15} /> {s.label} <kbd>{s.shortcut}</kbd>
                    {tool === s.id && <Icon name="check" size={14} className="pdf-menu-check" />}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className={'pdf-dd' + (menu === 'text' ? ' open' : '')}>
            <div className="pdf-split">
              <ToolButton icon="text" label="Caixa de texto" shortcut="X" active={tool === 'text'} onClick={() => pickTool('text', true)} />
              <button
                type="button"
                className={'pdf-tool pdf-caret' + (tool === 'text' ? ' active' : '')}
                aria-label="Opções de texto"
                aria-haspopup="dialog"
                aria-expanded={menu === 'text'}
                title="Fonte, tamanho e estilo"
                onClick={() => setMenu((m) => (m === 'text' ? null : 'text'))}
              >
                <Icon name="chevron" size={12} />
              </button>
            </div>
            {menu === 'text' && (
              <div className="pdf-menu pdf-text-opts" role="dialog" aria-label="Opções de texto">
                <div className="pdf-text-opts-row">
                  <label>
                    Fonte
                    <select value={textOpts.fontFamily} onChange={(e) => patchTextOpts({ fontFamily: e.target.value as AnnotationFont })}>
                      {TEXT_FONTS.map((f) => (
                        <option key={f.id} value={f.id}>{f.label}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Tamanho
                    <select value={textOpts.fontSize} onChange={(e) => patchTextOpts({ fontSize: Number(e.target.value) })}>
                      {TEXT_SIZES.map((sz) => (
                        <option key={sz} value={sz}>{sz}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="pdf-text-opts-row">
                  <div className="pdf-text-opts-styles">
                    <button type="button" className={textOpts.bold ? 'on' : ''} aria-pressed={textOpts.bold} title="Negrito" onClick={() => patchTextOpts({ bold: !textOpts.bold })} style={{ fontWeight: 700 }}>B</button>
                    <button type="button" className={textOpts.italic ? 'on' : ''} aria-pressed={textOpts.italic} title="Itálico" onClick={() => patchTextOpts({ italic: !textOpts.italic })} style={{ fontStyle: 'italic' }}>I</button>
                  </div>
                  <span
                    className="pdf-text-preview"
                    style={{
                      fontFamily: fontStack(textOpts.fontFamily),
                      fontSize: Math.min(20, textOpts.fontSize + 4),
                      fontWeight: textOpts.bold ? 700 : 400,
                      fontStyle: textOpts.italic ? 'italic' : 'normal',
                    }}
                    aria-hidden="true"
                  >
                    Aa
                  </span>
                </div>
              </div>
            )}
          </div>
          <div className={'pdf-dd' + (menu === 'color' ? ' open' : '')}>
            <button
              type="button"
              className="pdf-tool pdf-color-btn"
              aria-haspopup="menu"
              aria-expanded={menu === 'color'}
              aria-label={`Cor: ${names[color]}`}
              title={`Cor da anotação: ${names[color]}`}
              onClick={() => setMenu((m) => (m === 'color' ? null : 'color'))}
            >
              <span className="pdf-color-dot" style={{ background: COLOR_SWATCH[color] }} />
              <Icon name="chevron" size={12} />
            </button>
            {menu === 'color' && (
              <div className="pdf-menu" role="menu">
                <div className="pdf-menu-label">Categoria / cor</div>
                {COLOR_ORDER.map((c) => (
                  <button
                    key={c}
                    type="button"
                    role="menuitemradio"
                    aria-checked={color === c}
                    className={'pdf-color-opt' + (color === c ? ' on' : '')}
                    onClick={() => changeColor(c)}
                  >
                    <span className="pdf-color-dot" style={{ background: COLOR_SWATCH[c] }} /> {names[c]}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            type="button"
            className="pdf-tool danger"
            disabled={!activeId}
            onClick={() => activeId && deleteAnnotation(activeId)}
            title="Excluir anotação selecionada (Delete)"
            aria-label="Excluir anotação selecionada"
          >
            <Icon name="trash" size={17} />
          </button>
        </div>
        <div className="pdf-tb-right">
          {(scanned || ocrOn) && (
            <button
              type="button"
              className={'pdf-tb-btn pv-ocr-btn' + (ocrOn ? ' on' : '')}
              onClick={() => void startOcr()}
              disabled={!!ocrProgress}
              title={ocrProgress ? `Reconhecendo texto… ${ocrProgress.done}/${ocrProgress.total}` : ocrOn ? 'Reconhecer o texto das páginas que faltam (OCR)' : 'Este PDF parece escaneado: reconhecer o texto (OCR)'}
              aria-label="Reconhecer texto (OCR)"
            >
              <Icon name="text" size={18} />
              {ocrProgress && <span className="pv-ocr-count">{ocrProgress.done}/{ocrProgress.total}</span>}
            </button>
          )}
          <button type="button" className="pdf-tb-btn" onClick={openSearch} title="Buscar no documento (⌘F)" aria-label="Buscar no documento">
            <Icon name="search" size={18} />
          </button>
          <button
            type="button"
            className={'pdf-tb-btn pv-panel-btn' + (panelOn ? ' on' : '')}
            onClick={togglePanel}
            title="Painel lateral"
            aria-label="Mostrar ou recolher painel lateral"
            aria-pressed={panelOn}
          >
            <Icon name="panelLeft" size={18} />
          </button>
          {attachment.webViewLink && (
            <a className="pdf-tb-btn" href={attachment.webViewLink} target="_blank" rel="noreferrer" title="Abrir no GitHub" aria-label="Abrir no GitHub">
              <Icon name="external" size={16} />
            </a>
          )}
          <button type="button" className="pdf-tb-btn" onClick={onClose} title="Fechar leitor (Esc)" aria-label="Fechar leitor">
            <Icon name="x" size={18} />
          </button>
        </div>
      </header>

      <div className="pdf-body">
        {mobileSide && <div className="pdf-side-scrim" onClick={() => setMobileSide(false)} aria-hidden="true" />}
        <aside className={'pdf-side pdf-left' + (mobileSide ? ' open' : '') + (sideCollapsed ? ' collapsed' : '')}>
          <div className="pv-side-top">
            <div className="pdf-tabs" role="tablist" aria-label="Painéis do leitor">
              <button
                type="button"
                role="tab"
                aria-selected={sideTab === 'search'}
                className={'pdf-tab' + (sideTab === 'search' ? ' active' : '')}
                onClick={() => setSideTab('search')}
                title="Buscar no documento"
                aria-label="Buscar no documento"
              >
                <Icon name="search" size={16} />
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sideTab === 'annotations'}
                className={'pdf-tab' + (sideTab === 'annotations' ? ' active' : '')}
                onClick={() => setSideTab('annotations')}
                title={`Marcações (${annotations.length})`}
                aria-label="Marcações"
              >
                <Icon name="highlighter" size={16} />
                {annotations.length > 0 && <em>{annotations.length}</em>}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sideTab === 'thumbnails'}
                className={'pdf-tab' + (sideTab === 'thumbnails' ? ' active' : '')}
                onClick={() => setSideTab('thumbnails')}
                title="Miniaturas das páginas"
                aria-label="Miniaturas das páginas"
              >
                <Icon name="grid" size={16} />
              </button>
            </div>
            <button type="button" className="pv-collapse" onClick={togglePanel} title="Recolher painel" aria-label="Recolher painel">
              <Icon name="panelLeft" size={16} />
            </button>
          </div>

          {sideTab === 'annotations' && (
            <div className="pdf-pane pdf-pane-ann">
              <div className="pv-ann-search">
                <input
                  type="search"
                  placeholder="Buscar anotações"
                  aria-label="Buscar anotações"
                  value={annQuery}
                  onChange={(e) => setAnnQuery(e.target.value)}
                />
              </div>
              <div className="pv-ann-scroll">
                {sortedAnnotations.length === 0 ? (
                  <div className="pdf-pane-empty">
                    <Icon name="highlighter" size={20} />
                    <p>Selecione um trecho no PDF e escolha uma cor para destacar, ou use as ferramentas da barra para comentar, desenhar e inserir texto.</p>
                  </div>
                ) : visibleAnnotations.length === 0 ? (
                  <div className="pdf-pane-empty">
                    <Icon name="search" size={20} />
                    <p>Nenhuma anotação encontrada para “{annQuery}”.</p>
                  </div>
                ) : (
                  <div className="ann-list">
                    {visibleAnnotations.map((ann) => (
                      <div key={ann.id} id={`ann-card-${ann.id}`}>
                        <AnnotationCard
                          ann={ann}
                          active={activeId === ann.id}
                          names={names}
                          onJump={() => jumpTo(ann)}
                          onUpdate={(patch) => updateAnnotation(ann.id, patch)}
                          onDelete={() => deleteAnnotation(ann.id)}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="pv-ann-foot">
                <button type="button" onClick={() => void copySummary()} title="Copiar o resumo das marcações em Markdown">
                  <Icon name="doclist" size={14} /> Resumo
                </button>
                <button type="button" onClick={exportMarkdown} title="Baixar as marcações em Markdown">
                  <Icon name="download" size={14} /> Exportar
                </button>
              </div>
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
                    ref={searchInputRef}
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
                        <button type="button" className="btn sm" onClick={() => goToHit(hitIndex - 1)} title="Página anterior com resultado" aria-label="Resultado anterior">‹</button>
                        <span>{hitIndex + 1}/{searchResult.pages.length}</span>
                        <button type="button" className="btn sm" onClick={() => goToHit(hitIndex + 1)} title="Próxima página com resultado" aria-label="Próximo resultado">›</button>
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
                      <button type="button" className="pdf-hit-page" onClick={() => goToHit(idx)} title={`Ir para a página ${hit.page}`}>
                        p. {hit.page} <em>{hit.count}×</em>
                      </button>
                      {hit.snippets.map((s, i) => (
                        <button type="button" key={i} className="pdf-hit-snippet" onClick={() => goToHit(idx)} title={`Abrir a página ${hit.page}`}>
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

          {sideTab === 'thumbnails' &&
            (doc ? (
              <div className="pdf-pane pv-thumbs">
                {Array.from({ length: numPages }, (_, k) => k + 1).map((n) => (
                  <PageThumb key={n} doc={doc} pageNumber={n} active={pageNum === n} onJump={() => goToPage(n)} />
                ))}
              </div>
            ) : (
              <div className="pdf-pane pdf-pane-empty">
                <p>Carregando páginas…</p>
              </div>
            ))}
        </aside>

        <div className="pdf-stage-wrap">
          <button type="button" className={'pv-comments-toggle' + (showComments ? ' on' : '')} onClick={toggleComments} title={showComments ? 'Ocultar comentários' : 'Mostrar comentários'} aria-label={showComments ? 'Ocultar comentários' : 'Mostrar comentários'} aria-pressed={showComments}>
            <Icon name="comment" size={16} />
            {!showComments && <span className="pv-strike" aria-hidden="true" />}
          </button>
          <div className="pdf-stage" ref={setStage} onScroll={onStageScroll}>
            {loading && (
              <div className="pdf-status"><span className="spinner dark" /> Carregando PDF…</div>
            )}
            {error && !loading && (
              <div className="pdf-status pdf-error">
                <Icon name="alert" size={20} />
                <p>{error}</p>
                <button type="button" className="btn" onClick={onClose}>Fechar</button>
              </div>
            )}
            {doc && !error && (
              <div className={'pdf-page-scroll' + (showComments ? ' with-comments' : '')}>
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
                    find={citeFlash && citeFlash.page === n ? citeFlash.text : initialFind && n === (initialPage ?? 1) ? initialFind : undefined}
                    refs={references}
                    onCite={(i) => void goToReference(i)}
                    tool={tool}
                    color={color}
                    textOpts={textOpts}
                    registerEl={registerEl}
                    onSelect={setPending}
                    onCreateMarkup={createMarkup}
                    onCreate={createAnnotation}
                    onUpdate={updateAnnotation}
                    onDelete={deleteAnnotation}
                    onActivate={activate}
                    showComments={showComments}
                    names={names}
                    getContent={getContent}
                    onShowComments={showCommentsOn}
                    popover={
                      pending && pending.page === n ? (
                        <div className="pdf-popover" style={{ left: pending.left, top: pending.top }} role="dialog" aria-label="Marcar seleção">
                          <div className="pdf-popover-row">
                            {COLORS.map((c) => (
                              <button
                                key={c.id}
                                type="button"
                                className="pdf-swatch"
                                data-color={c.id}
                                style={{ background: c.soft }}
                                title={names[c.id]}
                                aria-label={names[c.id]}
                                onClick={() => savePending(c.id)}
                              />
                            ))}
                            {onExtractRefs && (
                              <button
                                type="button"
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
                            <button type="button" className="pdf-popover-cancel" onClick={() => setPending(null)} title="Cancelar" aria-label="Cancelar">
                              <Icon name="x" size={13} />
                            </button>
                          </div>
                        </div>
                      ) : null
                    }
                  />
                ))}
              </div>
            )}
          </div>
          {doc && !error && (
            <div className="pdf-page-pill">
              <input
                ref={pageInputRef}
                value={pageInput}
                inputMode="numeric"
                aria-label="Página atual"
                onChange={(e) => setPageInput(e.target.value.replace(/[^0-9]/g, ''))}
                onFocus={(e) => e.currentTarget.select()}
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
              <span>/ {numPages || '–'}</span>
            </div>
          )}
        </div>

        {rightPane && <aside className="pdf-right">{rightPane}</aside>}
      </div>

      {notice && (
        <div className="pdf-toast" role="status">{notice}</div>
      )}

      {showShortcuts && (
        <div className="pdf-modal-scrim" role="presentation" onClick={() => setShowShortcuts(false)}>
          <div className="pdf-shortcuts" role="dialog" aria-modal="true" aria-label="Atalhos de teclado" onClick={(e) => e.stopPropagation()}>
            <div className="pdf-shortcuts-head">
              <strong>Atalhos do leitor</strong>
              <button type="button" onClick={() => setShowShortcuts(false)} aria-label="Fechar atalhos" title="Fechar">
                <Icon name="x" size={16} />
              </button>
            </div>
            <div className="pdf-shortcuts-grid">
              {SHORTCUTS.map(([key, label]) => (
                <div className="pdf-shortcuts-row" key={key}>
                  <span>{label}</span>
                  <kbd>{key}</kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
