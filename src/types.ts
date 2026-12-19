export type ItemType =
  | 'journalArticle'
  | 'book'
  | 'bookSection'
  | 'conferencePaper'
  | 'thesis'
  | 'report'
  | 'preprint'
  | 'webpage'
  | 'other';

export interface Author {
  name: string;
  given?: string;
  family?: string;
  /** IES/instituições do autor (OpenAlex ou edição manual). */
  institutions?: string[];
  /** Países do autor (código ISO alpha-2 ou nome). */
  countries?: string[];
  /** Vínculos completos do autor como vieram da fonte (ex.: afiliação Crossref/OpenAlex). */
  affiliations?: string[];
}

export interface Attachment {
  id: string;
  name: string;
  /** No GitHub: sha do blob no repositório (usado para excluir com segurança). No modo local: "local:<id>". */
  fileId?: string;
  /** Caminho do PDF dentro do repositório do GitHub (ex.: attachments/artigo-a1b2c3d4.pdf). */
  repoPath?: string;
  webViewLink?: string;
  size?: number;
  mimeType?: string;
  local?: boolean;
}

export interface Concept {
  name: string;
  score?: number;
}

export interface OpenAccessInfo {
  isOa: boolean;
  status?: string;
  url?: string;
  pdfUrl?: string;
}

export type AnnotationColor = 'yellow' | 'green' | 'blue' | 'pink' | 'purple';
export type AnnotationStyle = 'highlight' | 'underline' | 'strikethrough';
/** Tipo da anotação no PDF; ausente = 'markup' (marca-texto em um trecho de texto). */
export type AnnotationKind = 'markup' | 'note' | 'text' | 'shape' | 'draw';
export type ShapeKind = 'rect' | 'oval' | 'arrow';
export type AnnotationFont = 'helvetica' | 'times' | 'courier';

export interface AnnotationRect {
  /** Coordenadas normalizadas (0..1) em relação à largura/altura da página. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface AnnotationPoint {
  /** Coordenadas normalizadas (0..1) em relação à largura/altura da página. */
  x: number;
  y: number;
}

export interface Annotation {
  id: string;
  attachmentId: string;
  page: number;
  text: string;
  note?: string;
  /** Tag/coluna da matriz de síntese (ex.: método, achados, lacuna). */
  tag?: string;
  color: AnnotationColor;
  /** Como o trecho é marcado; ausente = 'highlight' (bibliotecas antigas). */
  style?: AnnotationStyle;
  rects: AnnotationRect[];
  created: string;
  modified?: string;
  /** Tipo da anotação; ausente = 'markup' (compatível com bibliotecas antigas). */
  kind?: AnnotationKind;
  /** Forma geométrica quando kind = 'shape'. */
  shape?: ShapeKind;
  /** Traços livres (kind = 'draw') ou segmento da seta (kind = 'shape' + shape = 'arrow'). */
  strokes?: AnnotationPoint[][];
  /** Caixa de texto (kind = 'text'): tamanho em pt, fonte e estilos. */
  fontSize?: number;
  fontFamily?: AnnotationFont;
  bold?: boolean;
  italic?: boolean;
}

export type ReadingStatus = 'toRead' | 'reading' | 'read';

export interface ItemReview {
  question?: string;
  method?: string;
  findings?: string;
  limitations?: string;
}

export interface Item {
  id: string;
  itemType: ItemType;
  title: string;
  authors: Author[];
  year?: number | null;
  source?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  doi?: string;
  url?: string;
  publisher?: string;
  issn?: string;
  isbn?: string;
  abstract?: string;
  /** Origem do resumo: Crossref (editora), Europe PMC (PubMed), importação (Zotero) ou edição manual. Nunca OpenAlex/IA. */
  abstractSource?: 'crossref' | 'europepmc' | 'import' | 'manual' | 'pdf';
  language?: string;

  /** Palavras-chave do autor (Zotero/BibTeX/RIS/Europe PMC). */
  keywords: string[];
  /** Termos indexados reais (MeSH do Europe PMC/PubMed): vão para "Index Keywords". */
  keywordsPlus: string[];
  concepts: Concept[];
  /** Categorias/áreas (Crossref subject). */
  subjects: string[];
  topics: string[];

  citedByCount?: number | null;
  /** Quando a contagem de citações foi conferida pela última vez (ISO). */
  citedAt?: string;
  /** Referências citadas já formatadas (prontas para a coluna References). */
  references: string[];
  referencedWorks: string[];
  /** Referências bibliográficas extraídas do texto dos PDFs anexados (seção Referências/References). */
  pdfReferences?: string[];
  /** Quando as referências do PDF foram extraídas pela última vez. */
  pdfRefsExtractedAt?: string;
  referenceCount?: number | null;

  affiliations: string[];
  institutions: string[];
  countries: string[];

  openAccess?: OpenAccessInfo | null;
  openAlexId?: string;

  tags: string[];
  notes?: string;
  collections?: string[];
  /** Status de leitura para revisão de literatura (ausente = 'toRead'). */
  readingStatus?: ReadingStatus;
  /** Registro externo (Crossref etc.) que não confere com o PDF: aguarda ✓ ou ✗ do usuário. */
  pendingMatch?: Item;
  /** Página do PDF em que cada referência começa (mesma ordem de references); só existe quando a lista foi lida do PDF. */
  refPages?: number[];
  /** Fichamento estruturado. */
  review?: ItemReview;

  attachments: Attachment[];
  /** Marcações (destaques e notas) feitas nos PDFs anexados. */
  annotations?: Annotation[];

  enrichedAt?: string;
  enrichmentSources?: string[];
  created: string;
  modified: string;
}

export type FichamentoDecision = 'incluir' | 'excluir' | 'pendente';

export interface FichamentoMemo {
  /** Função da citação (ex.: definição conceitual, apoio teórico…). */
  funcao?: string;
  /** Obra/referência citada no texto, se houver. */
  ref?: string;
  texto?: string;
  /** Páginas ou localização no texto. */
  paginas?: string;
}

export interface FolderDocFicha {
  decisao?: FichamentoDecision;
  justificativa?: string;
  /** Respostas dos eixos/campos definidos para a pasta. */
  campos?: Record<string, string>;
  /** Como o documento usa outras obras citadas. */
  memorandos?: FichamentoMemo[];
}

export interface FolderFichamento {
  /** Eixos/campos da ficha desta pasta (ausente = eixos padrão). */
  eixos?: string[];
  /** Síntese do conjunto de documentos da pasta. */
  sintese?: string;
  /** Ficha por documento (chave = id do item). */
  docs?: Record<string, FolderDocFicha>;
  atualizadoEm?: string;
}

export interface Library {
  version: 1;
  revision: number;
  updatedAt: string;
  items: Item[];
  /** Nome da categoria de cada cor de marca-texto (coluna do fichamento). */
  folders?: string[];
  categories?: Partial<Record<AnnotationColor, string>>;
  /** Fichamentos vinculados às pastas (chave = caminho da pasta, ex.: "Revisão/Livros"). */
  fichamentos?: Record<string, FolderFichamento>;
}

export interface Settings {
  /** Token pessoal do GitHub (fine-grained ou clássico com escopo repo). Fica só neste navegador. */
  githubToken: string;
  githubOwner: string;
  githubRepo: string;
  githubBranch: string;
  /** Pasta opcional dentro do repositório; vazia = raiz (library.json + attachments/). */
  githubPath: string;
  mailto: string;
  refLimit: number;
}

export class ConflictError extends Error {
  constructor(message = 'A biblioteca foi alterada em outro dispositivo.') {
    super(message);
    this.name = 'ConflictError';
  }
}

export interface AttachmentRef {
  itemId: string;
  attachmentId: string;
}
