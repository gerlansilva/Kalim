import type {
  FichamentoDecision,
  FichamentoMemo,
  FolderDocFicha,
  FolderFichamento,
  Item,
  Library,
} from '../types';
import { abntInText, type Matrix } from './matrix';

export const DEFAULT_FICHA_EIXOS = ['Pergunta', 'Método', 'Achados', 'Limitações'];

export const FUNCOES_CITACAO = [
  'Definição conceitual',
  'Apoio teórico',
  'Apoio metodológico',
  'Apoio empírico',
  'Contextualização',
  'Crítica',
  'Exemplo',
  'Outra',
];

export const DECISAO_LABELS: Record<FichamentoDecision, string> = {
  pendente: 'Pendente',
  incluir: 'Incluir',
  excluir: 'Excluir',
};

export function fichaEixos(ficha?: FolderFichamento): string[] {
  if (ficha && Array.isArray(ficha.eixos)) return [...ficha.eixos];
  return [...DEFAULT_FICHA_EIXOS];
}

export function fichaDoDoc(ficha: FolderFichamento | undefined, itemId: string): FolderDocFicha {
  return ficha?.docs?.[itemId] ?? {};
}

function cleanMemo(m: FichamentoMemo): FichamentoMemo | null {
  const texto = String(m.texto ?? '').trim();
  const ref = String(m.ref ?? '').trim();
  const paginas = String(m.paginas ?? '').trim();
  const funcao = String(m.funcao ?? '').trim();
  if (!texto && !ref && !paginas) return null;
  const out: FichamentoMemo = {};
  if (funcao) out.funcao = funcao;
  if (ref) out.ref = ref;
  if (texto) out.texto = texto;
  if (paginas) out.paginas = paginas;
  return out;
}

/** Versão limpa da ficha de um documento: remove campos vazios e decisão "pendente" explícita. */
export function cleanDocFicha(doc: FolderDocFicha | undefined): FolderDocFicha {
  const out: FolderDocFicha = {};
  if (!doc) return out;
  if (doc.decisao === 'incluir' || doc.decisao === 'excluir') out.decisao = doc.decisao;
  const just = String(doc.justificativa ?? '').trim();
  if (just) out.justificativa = just;
  if (doc.campos) {
    const campos: Record<string, string> = {};
    for (const [k, v] of Object.entries(doc.campos)) {
      const key = String(k ?? '').trim();
      const value = String(v ?? '').trim();
      if (key && value) campos[key] = value;
    }
    if (Object.keys(campos).length) out.campos = campos;
  }
  if (Array.isArray(doc.memorandos)) {
    const memos = doc.memorandos.map(cleanMemo).filter((m): m is FichamentoMemo => Boolean(m));
    if (memos.length) out.memorandos = memos;
  }
  return out;
}

function withDocs(ficha: FolderFichamento, docs: Record<string, FolderDocFicha>): FolderFichamento {
  const next: FolderFichamento = { ...ficha };
  if (Object.keys(docs).length) next.docs = docs;
  else delete next.docs;
  return next;
}

/** Atualiza a ficha de um documento dentro do fichamento da pasta (imutável). */
export function setDocFicha(ficha: FolderFichamento, itemId: string, doc: FolderDocFicha): FolderFichamento {
  const docs: Record<string, FolderDocFicha> = { ...(ficha.docs ?? {}) };
  const cleaned = cleanDocFicha(doc);
  if (Object.keys(cleaned).length) docs[itemId] = cleaned;
  else delete docs[itemId];
  return withDocs(ficha, docs);
}

export function setFolderSintese(ficha: FolderFichamento, sintese: string): FolderFichamento {
  const next: FolderFichamento = { ...ficha };
  if (sintese.trim()) next.sintese = sintese;
  else delete next.sintese;
  return next;
}

/** Define os eixos da pasta e remove respostas de eixos que deixaram de existir. */
export function setFolderEixos(ficha: FolderFichamento, eixos: string[]): FolderFichamento {
  const clean: string[] = [];
  for (const raw of eixos) {
    const name = String(raw ?? '').trim().slice(0, 60);
    if (name && !clean.includes(name)) clean.push(name);
    if (clean.length >= 16) break;
  }
  const next: FolderFichamento = { ...ficha, eixos: clean };
  const keep = new Set(clean);
  if (ficha.docs) {
    const docs: Record<string, FolderDocFicha> = {};
    for (const [id, doc] of Object.entries(ficha.docs)) {
      const campos = doc.campos
        ? Object.fromEntries(Object.entries(doc.campos).filter(([k]) => keep.has(k)))
        : undefined;
      const cleaned = cleanDocFicha({ ...doc, campos });
      if (Object.keys(cleaned).length) docs[id] = cleaned;
    }
    if (Object.keys(docs).length) next.docs = docs;
    else delete next.docs;
  }
  return next;
}

/** Aplica uma atualização ao fichamento de uma pasta e registra o horário. */
export function updateFolderFichamento(
  library: Library,
  folder: string,
  updater: (current: FolderFichamento) => FolderFichamento,
  stamp: string,
): Library {
  const before = library.fichamentos?.[folder] ?? {};
  const next = { ...updater(before), atualizadoEm: stamp };
  return {
    ...library,
    fichamentos: { ...(library.fichamentos ?? {}), [folder]: next },
  };
}

/** Referências disponíveis para busca: extraídas do PDF, referências do item e obras referenciadas. */
export function extractedReferences(item: Pick<Item, 'references' | 'pdfReferences' | 'referencedWorks'>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const lists = [item.references, item.pdfReferences, item.referencedWorks];
  for (const list of lists) {
    for (const raw of list ?? []) {
      const value = String(raw ?? '').trim();
      if (!value) continue;
      const key = value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR').replace(/\s+/g, ' ');
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(value);
    }
  }
  return out;
}

/** Busca nas referências extraídas, sem diferenciar maiúsculas nem acentos; mantém a ordem original. */
export function filterReferences(references: string[], query: string, limit = 8): string[] {
  const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
  const q = norm(query).trim();
  if (!q) return references.slice(0, limit);
  const tokens = q.split(/\s+/).filter(Boolean);
  const scored: Array<{ ref: string; index: number; score: number }> = [];
  references.forEach((ref, index) => {
    const n = norm(ref);
    if (!tokens.every((t) => n.includes(t))) return;
    scored.push({ ref, index, score: n.startsWith(q) ? 0 : 1 });
  });
  scored.sort((a, b) => a.score - b.score || a.index - b.index);
  return scored.slice(0, limit).map((x) => x.ref);
}

function mdClean(s: string): string {
  return String(s ?? '').replace(/\r?\n/g, ' ').trim();
}

/** Ficha completa da pasta em Markdown: síntese, decisões, eixos, memorandos e trechos marcados. */
export function fichamentoToMarkdown(
  folderName: string,
  items: Item[],
  ficha: FolderFichamento | undefined,
  matrix?: Matrix,
): string {
  const f = ficha ?? {};
  const eixos = fichaEixos(f);
  const sorted = [...items].sort(
    (a, b) =>
      (b.year ?? 0) - (a.year ?? 0) ||
      (a.title || '').localeCompare(b.title || '', 'pt-BR', { sensitivity: 'base' }),
  );
  const byId = new Map((matrix?.rows ?? []).map((r) => [r.item.id, r]));
  const lines: string[] = [`# Fichamento — ${folderName}`, ''];
  if (f.atualizadoEm) lines.push(`_Atualizado em ${f.atualizadoEm.slice(0, 10)}_`, '');
  lines.push('## Síntese da pasta', '', f.sintese?.trim() || '_Sem síntese._', '');
  lines.push(`## Documentos (${sorted.length})`, '');
  for (const item of sorted) {
    const doc = f.docs?.[item.id] ?? {};
    lines.push(`### ${item.title || 'Sem título'}`, '');
    lines.push(`**Citação:** ${abntInText(item)}  `);
    lines.push(`**Decisão:** ${DECISAO_LABELS[doc.decisao ?? 'pendente']}  `);
    if (doc.justificativa?.trim()) lines.push(`**Justificativa:** ${mdClean(doc.justificativa)}  `);
    lines.push('');
    for (const eixo of eixos) {
      const value = doc.campos?.[eixo]?.trim();
      if (value) lines.push(`**${eixo}:** ${mdClean(value)}`, '');
    }
    if (doc.memorandos?.length) {
      lines.push('**Memorandos de citação:**', '');
      for (const memo of doc.memorandos) {
        const head = [memo.funcao, memo.ref, memo.paginas].filter(Boolean).join(' · ');
        const text = mdClean(memo.texto ?? '');
        lines.push(`- ${head ? `**${mdClean(head)}:** ` : ''}${text}`);
      }
      lines.push('');
    }
    const row = byId.get(item.id);
    for (const col of matrix?.columns ?? []) {
      const list = row?.cells[col.key] ?? [];
      if (!list.length) continue;
      lines.push(`**${col.name}:**`, '');
      for (const ex of list) {
        const note = ex.note ? ` — ${mdClean(ex.note)}` : '';
        lines.push(`- “${mdClean(ex.text)}” (p. ${ex.page})${note}`);
      }
      lines.push('');
    }
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}
