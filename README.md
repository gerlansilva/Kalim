# Kalim

**Kalim** é uma biblioteca acadêmica estilo Zotero que guarda os dados em um **repositório GitHub**, enriquece os metadados que o Zotero não exporta e exporta no formato que o **LitSpace / SpaceCite** lê. A interface usa a identidade visual “Prancha” (papel quente, teal, serifa editorial).

Aplicação web estática (React + Vite), sem backend: toda a comunicação com o GitHub, Crossref, Europe PMC e OpenAlex acontece no navegador.

## O que o app faz

- **Biblioteca no GitHub:** lê e grava `library.json` na branch escolhida (raiz ou pasta opcional), com os PDFs em `attachments/` renomeados de forma organizada (chave do artigo quando os metadados existem, ex.: `elsamani2026bridging-a1b2c3d4.pdf`; senão slug do arquivo/título + sufixo único). Cada salvamento vira um commit.
- **Exclusão refletida no repositório:** remover um item ou anexo apaga o PDF via Contents API e atualiza `library.json` em um novo commit. O histórico do Git preserva as versões anteriores. Se a remoção do arquivo falhar, o item não é removido da biblioteca.
- **Conflitos de edição:** a gravação usa o `sha` do blob de `library.json`. Se outro dispositivo/aba fez commit antes, o app abre o modal de conflito: **Recarregar do GitHub** (descarta o rascunho local) ou **Sobrescrever no GitHub**.
- **Enriquecimento com fontes reais (sem campos de IA do OpenAlex):**
  - **Crossref** (metadados depositados pela editora): título, autores, veículo, ano, volume, páginas, DOI, idioma, editora, tipo, resumo (`abstract`), áreas (`subject`), referências citadas (`reference`) e contagem de citações;
  - **Europe PMC** (PubMed/PMC, pelo DOI): resumo quando a Crossref não traz, palavras-chave do autor (`keywordList`) e descritores MeSH (exibidos como palavras-chave indexadas);
  - **OpenAlex**, apenas campos objetivos: contagem de citações, acesso aberto, URLs de PDF, vínculos institucionais/instituições/países, IDs de obras referenciadas (para montar `References` quando a Crossref não fornece a lista) e retratação.
  - O OpenAlex **não** é usado para `abstract_inverted_index`, `keywords`, `concepts`, `topics` nem `primary_topic` — nesses campos o OpenAlex usa modelos de IA. O resumo só vem da Crossref, do Europe PMC, de importação (Zotero) ou de edição manual; a origem fica em `abstractSource`.
- **Entrada de dados:** **colar inteligente** que detecta DOI(s), URLs doi.org, PMID(s) (converte em DOI pelo Europe PMC), BibTeX, RIS e CSL JSON no mesmo campo; busca por título/autor/tema; upload de PDF com extração de DOI das duas primeiras páginas (se o DOI já existir, anexa ao item existente) e importação de arquivos do Zotero com deduplicação.
- **Exportação:**
  - **CSV (LitSpace / SpaceCite)** — compatível com o parser de CSV da Scopus do SpaceCite, com `Authors`, `Title`, `Year`, `Source title`, `DOI`, `Cited by`, `Abstract`, `Author Keywords`, `Index Keywords`, `Subject area`, `Affiliations`, `References` e colunas extras (`Open Access`, `OpenAlex ID`, `Countries`, `Institutions`, `Tags`, `Notes`);
  - **JSON (LitSpace)** — `litspace-library-v1`;
  - **BibTeX**, **RIS** e **CSL JSON**.
- **Revisão de literatura e fichamento:** status de leitura (**A ler / Lendo / Lido**), fichamento estruturado (pergunta, método, resultados, limitações), notas livres, tags e **pastas** por projeto/capítulo; trechos marcados no PDF aparecem no fichamento. O visual enxuto é inspirado no Zotero e no Paperpile: barra superior mínima, **barra lateral fixa** (Biblioteca, Filtros, Síntese, Pastas, Tags) com rolagem própria e **conta/estado de conexão no rodapé** (avatar, repositório ou “Entrar com GitHub”, menu de recarregar/configurações/desconectar), **abas Biblioteca/Síntese/Referências** no painel central, lista densa de referências e painel de detalhe organizado em **abas Ficha, Fichamento, Bibliometria, Anexos e Metadados**. Em telas estreitas a barra lateral vira uma gaveta acessada pelo botão de menu no topo.
- **Busca com operadores e filtros combináveis:** a busca entende `autor:`, `título:`, `ano:` (aceita `>=`, `<=`, `>` `<` e faixas `2015-2020`), `periódico:`, `tag:`, `pasta:`, `tipo:`, `notas:`, `resumo:`, `doi:`, flags `is:pdf`, `is:fichado`, `is:marcacoes`, `is:lido`, `is:lendo`, `is:aler`, `is:aberto`, `is:pendente`, `is:importante`, frases entre `"aspas"` e exclusão com `-termo`. Os filtros da barra lateral e o popover **Filtros** são combináveis (status de leitura somam entre si; os demais cruzam com o status), com contagem por faceta. A sintaxe aparece ao focar o campo de busca.
- **Seleção múltipla e citações rápidas:** caixas de seleção em cada linha abrem a barra flutuante de ações em lote (exportar selecionados, adicionar tag, mover para pasta, marcar lidos/a ler, excluir). No painel do item há **Copiar citação** (ABNT, BibTeX, chave ou DOI), **Corrigir maiúsculas** em títulos em caixa alta e navegação Anterior/Próximo. Atalhos: `/` busca, `A` adicionar, `F` filtros, `E` exportar, `Esc` limpar seleção, `Alt+←/→` item anterior/próximo.
- **Leitor de PDF com marcações:** abre o PDF dentro do app (pdf.js), com **destaque, sublinhado ou tachado** em 5 cores, notas por marcação, navegação, zoom e atalhos (←/→ e Esc). A aba lateral tem **Ficha** (ano, autor, periódico, IES, país, citações, referências, acesso e DOI), **Marcações**, **Sumário** (outline embutido no PDF) e **Buscar** (busca textual em todas as páginas, ignorando acentos e maiúsculas, com contagem, trechos destacados e navegação entre resultados). As marcações ficam em `item.annotations` no `library.json`. Inspirado no visualizador do [Cite](https://github.com/gerlansilva/cite-desktop).
- **Matriz de síntese por tags:** cada marcação pode receber uma **tag de coluna** (ex.: método, achados, lacuna). Tags iguais se somam na mesma coluna em todos os PDFs lidos; a matriz cruza artigos (linhas) × tags (colunas), abre o PDF na página do trecho clicado e exporta em CSV/Markdown. Acesse pela aba **Síntese** no painel central, pela barra lateral (**Síntese → Matriz de trechos**) ou pelo menu ⋯.
- **Fichas de referência e referências extraídas dos PDFs:** a aba **Referências** do painel central (e **Síntese → Referências** na barra lateral) mostra uma **ficha de referência para cada artigo da biblioteca**, com autores por extenso, título, tipo, periódico/evento/editora, ano, volume, número, páginas, ISSN/ISBN, DOI e URL (links clicáveis), chave de citação, **citação ABNT** pronta e botões **Copiar ficha** e **Copiar citação**.
  - Ao anexar um PDF (ou pelo botão **Extrair referências** na ficha, no card **Referências extraídas do PDF** da aba Bibliometria ou em **Reextrair**), o app lê o texto do PDF com pdf.js, localiza a seção “Referências”/“References”/“Bibliography” (do fim para o começo, até 120 páginas) e separa as entradas bibliográficas no estilo numerado (`[1]`, `1.`, `1)`) ou autor-data, juntando linhas quebradas e descartando rodapés e números de página.
  - As referências extraídas ficam em `item.pdfReferences` (`pdfRefsExtractedAt` registra a data) e aparecem em cada ficha; a aba tem busca que filtra tanto pelos dados da ficha quanto pelo texto das referências (sem acento/caixa), contagem por artigo, **Copiar referências**, **Reextrair** e extração em lote dos PDFs ainda não processados.
  - Essas referências são independentes das referências citadas obtidas via Crossref/OpenAlex (`item.references`), que não são alteradas. Artigos sem PDF continuam com sua ficha; PDFs escaneados sem camada de texto não podem ser lidos.

- **Modo local (demonstração):** sem conectar o GitHub, a biblioteca fica no `localStorage` e os PDFs no IndexedDB (`litspace-drive-demo-files`). “Restaurar exemplos” limpa ambos.

## Conectar o GitHub

1. Crie um repositório (vazio não: faça um commit inicial, ex.: um README) e escolha a branch, por exemplo `main`.
2. Crie um token pessoal em <https://github.com/settings/personal-access-tokens/new>:
   - **Fine-grained token**: em *Repository access* escolha o repositório da biblioteca; em *Permissions → Repository permissions* dê **Contents: Read and write**.
   - Ou **token clássico** com escopo `repo` (necessário para repositórios privados).
3. No app, clique no bloco de conta no **rodapé da barra lateral** para abrir **Configurações**, informe owner, repositório, branch, pasta opcional, o token e salve. Depois clique em **Conectar GitHub** (no mesmo menu de conta).
4. Na primeira conexão o app cria `library.json` (e `attachments/` quando o primeiro PDF é enviado).

O token fica salvo no `localStorage` deste navegador (chave `lsd_settings_v1`), como no modo “lembrar sessão” de ferramentas web. Use um token fine-grained restrito ao repositório da biblioteca e revogue-o em <https://github.com/settings/tokens> se necessário.

## Rodar

```bash
npm install
npm run dev            # http://localhost:5173
```

Build e testes:

```bash
npm test
npm run build
npm run preview
```

Não há variável de ambiente obrigatória. `VITE_BASE` só é necessário para publicar em subcaminho diferente de `/<nome-do-repositorio>/`.

## Publicar no GitHub Pages

O repositório já inclui `.github/workflows/deploy.yml`, que roda testes, faz o build com `VITE_BASE=/<nome-do-repo>/` e publica `dist/` a cada push na `main`. Basta em **Settings → Pages → Build and deployment** escolher **Source: GitHub Actions**. A versão pública está em <https://gerlansilva.github.io/Kalim/>. O código também existe no repositório <https://github.com/gerlansilva/litspace-drive> (nome anterior).

Cada pessoa que abrir o site conecta **o próprio repositório GitHub** (ou o mesmo repositório, se for colaboradora). Para uma biblioteca compartilhada, adicione as pessoas como colaboradoras do repositório; o controle de concorrência evita sobrescritas silenciosas, mas não há fusão automática de edições simultâneas.

## Estrutura do projeto

```
src/
  App.tsx                 estado da biblioteca, GitHub, enriquecimento, exclusão, exportação
  types.ts                Item, Library, Attachment, Settings, ConflictError
  lib/
    storage.ts            DemoStorage (localStorage/IndexedDB) e GitHubStorage (GitHub REST API v3)
    enrich.ts             busca + mescla de metadados (Crossref + Europe PMC + OpenAlex)
    crossref.ts           API Crossref
    europepmc.ts          API Europe PMC (resumo e palavras-chave reais)
    openalex.ts           API OpenAlex (somente campos objetivos)
    bibtex.ts / ris.ts / csl.ts   parsers e exporters Zotero-compatíveis
    importers.ts          detecção de formato, deduplicação e colar inteligente (DOI/PMID/bibliografia)
    exporters.ts          CSV Scopus/LitSpace, JSON LitSpace e downloads
    search.ts             operadores de busca, facetas combináveis e contagens
    citations.ts          citação ABNT, chave de citação e cópia para a área de transferência
    pdf.ts / pdfjs.ts     extração de texto/DOI e configuração do worker do pdf.js
    pdfnav.ts             busca textual entre páginas do PDF e sumário (outline)
    pdfrefs.ts            extração de referências bibliográficas do texto do PDF
    refcard.ts            ficha de referência do artigo (campos, citação ABNT e texto para cópia)
    matrix.ts             matriz de síntese (artigos × tags de marcações) e exportação CSV/Markdown
    util.ts               normalização de DOI, autores, anos, países, HTML, nome canônico de PDF etc.
  components/
    AddModal.tsx          colar inteligente, título, PDF, importar Zotero
    EmptyArt.tsx          ilustrações dos estados vazios
    ItemDetail.tsx        edição, metadados enriquecidos, anexos, cópia de citações, exclusão
    PdfViewer.tsx         leitor de PDF com abas Ficha/Marcações/Sumário/Buscar
    MatrixView.tsx        matriz de síntese (colunas por tag, linhas por artigo)
    ReferencesView.tsx    aba global de fichas de referência e referências extraídas dos PDFs
    Modals.tsx            excluir (item/anexo/lote), exportar (filtrados/selecionados/tudo), configurações, conflito
tests/core.test.ts        testes de parsers, exportação, enriquecimento e armazenamento
```

## Modelo de dados no repositório

```
<repo>/<pasta opcional>/
├── library.json      { version: 1, revision, updatedAt, items: Item[] }
└── attachments/
    ├── artigo-x8f2k1a9.pdf
    └── ...
```

`library.json` guarda também status de leitura (`readingStatus`), fichamento (`review`), pastas (`collections`) e o enriquecimento (`enrichedAt`, `enrichmentSources`, `abstractSource`, `openAlexId`, `referencedWorks`, `references`, `pdfReferences`, `pdfRefsExtractedAt`, `keywordsPlus`, `affiliations`, `countries`, `openAccess`, `citedByCount`) e as marcações (`annotations`: `attachmentId`, `page`, `text`, `note`, `tag`, `color`, `style`, `rects` normalizados). Bibliotecas antigas sem `annotations` são normalizadas ao carregar. O `Attachment` guarda `repoPath` (caminho do PDF no repositório), `fileId` (sha do blob) e `webViewLink`.

### Como as referências citadas são obtidas

1. Se a Crossref retorna `reference` (lista depositada pela editora), as referências são montadas a partir dela.
2. Caso contrário, o app usa `referenced_works` do OpenAlex e resolve os metadados em lotes de 50 IDs, formatando no padrão `AUTOR, Título, Fonte, Ano, Volume, Páginas`.
3. O máximo é configurável em **Configurações → Máx. referências** (padrão 50; 0 desativa).

## Limitações conhecidas

- A API de Contents do GitHub aceita arquivos de até 1 MB via JSON base64; o `library.json` precisa caber nesse limite. O upload de PDF usa o mesmo endpoint e por isso tem limite de **25 MB por PDF** (o app mostra erro claro acima disso).
- Controle de concorrência otimista por `sha`, sem fusão automática. Se o `library.json` tiver edições simultâneas, use o modal de conflito.
- Páginas de editoras geralmente bloqueiam leitura direta do navegador (CORS); por isso resumo/palavras-chave vêm da Crossref e do Europe PMC, do PDF (via importação/leitura) ou de edição manual.
- Cobertura de resumo/palavras-chave depende de a editora depositar o resumo na Crossref ou de o artigo estar indexado no PubMed/Europe PMC (mais forte em saúde e ciências da vida).
- Referências via OpenAlex dependem de `Máx. referências`. A extração de referências do PDF depende de o PDF ter camada de texto e uma seção de referências reconhecível; ela não usa OCR nem interpreta referências em notas de rodapé.
- As marcações do PDF ficam no `library.json`; o Zotero não as importa. Não há coleções hierárquicas nem sincronização bidirecional com o Zotero desktop.
- A busca da biblioteca é sobre o `library.json` em memória, não no texto dos PDFs; a busca textual no conteúdo do PDF existe dentro do leitor (aba **Buscar**) e extrai o texto sob demanda, sem indexar a biblioteca inteira.
- O token fica no `localStorage`; quem tiver acesso ao navegador/perfil consegue lê-lo. Prefira token fine-grained com acesso apenas ao repositório da biblioteca e revogue quando não usar.

## Privacidade e segurança

- Sem servidor intermediário: os dados vão do navegador direto para `api.github.com`, Crossref, Europe PMC e OpenAlex.
- O token nunca é gravado no repositório: fica apenas no `localStorage` do navegador.
- No modo local, nada é enviado ao GitHub (apenas as consultas públicas de enriquecimento quando acionadas).
- A biblioteca em repositório público é legível por qualquer pessoa; para dados privados, use repositório privado.
