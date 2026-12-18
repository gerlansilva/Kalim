# LitSpace Drive

Biblioteca acadêmica estilo Zotero que vive no **Google Drive**, enriquece os metadados que o Zotero não exporta e exporta no formato que o **LitSpace / SpaceCite** lê.

Aplicação web estática (React + Vite), sem backend e sem segredo de cliente: toda a comunicação com o Google Drive, Crossref e OpenAlex acontece no navegador.

## O que o app faz

- **Biblioteca no Drive:** cria a pasta `LitSpace Drive/` (nome configurável) com
  - `library.json` — manifesto com itens, autores, resumo, palavras-chave, tags, notas, anexos e metadados enriquecidos;
  - `attachments/` — PDFs enviados (upload simples até 4,5 MB; resumable acima disso).
- **Exclusão que reflete no Drive:** ao excluir um item (ou remover um anexo), o app primeiro remove o arquivo do Drive e depois atualiza `library.json`. O modal de exclusão oferece:
  - **Mover para a lixeira do Drive** (padrão, recuperável por 30 dias);
  - **Excluir permanentemente do Drive** (`files.delete`, sem lixeira).
  Se a remoção no Drive falhar, o item não é removido da biblioteca.
- **Enriquecimento (Crossref + OpenAlex):** preenche justamente o que costuma faltar nas exportações do Zotero:
  - referências citadas (`References`) prontas para análise de cocitação;
  - contagem de citações (`Cited by` / `cited_by_count`);
  - palavras-chave indexadas (`Index Keywords`) e conceitos;
  - tópicos, áreas (`Subject area`) e categorias;
  - vínculos institucionais, instituições e países;
  - acesso aberto (`OA status`, URL e PDF);
  - resumo, idioma, ISSN, editora, tipo e ano quando ausentes.
- **Entrada de dados:**
  - DOI (um ou vários, um por linha; aceita URL `doi.org`);
  - busca por título/autor/tema (OpenAlex com fallback Crossref);
  - upload de PDF com extração de DOI das duas primeiras páginas (se o DOI já existir, o PDF é anexado ao item existente);
  - importação de exportações do Zotero: **BibTeX**, **RIS** e **CSL JSON**, com deduplicação por DOI / OpenAlex ID / título+ano.
- **Exportação para o LitSpace / SpaceCite** (e Zotero):
  - **CSV (LitSpace / SpaceCite)** — compatível com o parser de CSV da Scopus do SpaceCite, com as colunas `Authors`, `Author Full Names`, `Title`, `Year`, `Source title`, `Volume`, `Issue`, `Page start`, `Page end`, `DOI`, `Link`, `EID`, `Cited by`, `Abstract`, `Author Keywords`, `Index Keywords`, `Subject area`, `Affiliations`, `Document Type`, `Language of Original Document`, `References`, além de colunas extras (`Open Access`, `OA URL`, `OpenAlex ID`, `Concepts`, `Topics`, `Countries`, `Institutions`, `Tags`, `Notes`);
  - **JSON (LitSpace)** — `litspace-library-v1`, com referências, obras referenciadas, conceitos, OA e links dos PDFs;
  - **BibTeX**, **RIS** e **CSL JSON** — para reimportar no Zotero/Litmaps.
- **Conflitos de edição:** antes de salvar, o app compara o `modifiedTime` remoto do `library.json`. Se outro dispositivo/aba salvou antes, aparece um modal para **recarregar do Drive** ou **sobrescrever**.
- **Leitor de PDF com marcações:** clique no nome de um anexo para abrir o PDF dentro do app (pdf.js). Selecione um trecho para **destacar, sublinhar ou tachar** (5 cores), clique numa marcação para ir à página e adicione **notas**. As marcações ficam no `item.annotations` do `library.json`, então acompanham a biblioteca no Drive e aparecem na contagem de cada anexo. O leitor tem navegação por página, zoom, ajuste à tela, atalhos (←/→ e Esc) e, conectado ao Drive, atalho para abrir o arquivo no Google Drive. A ideia de estilos de marcação foi inspirada no visualizador do [Cite](https://github.com/gerlansilva/cite-desktop).
- **Modo local (demonstração):** sem Client ID configurado, o app funciona com uma biblioteca de exemplo salva no `localStorage` — inclui busca, enriquecimento, PDF e exportação. Nada é enviado ao Drive; no modo local os PDFs enviados ficam no IndexedDB do navegador (chave `litspace-drive-demo-files`), e “Restaurar biblioteca de exemplo” também limpa esses arquivos.

## Validação com o SpaceCite

O CSV gerado foi lido pelo parser real do SpaceCite (`spacecite-core`, exemplo `inspect`):

- 5 registros lidos, sem avisos;
- item enriquecido: `refs=69`, `kw=2` (autor) + indexadas, `addr` e `cat` preenchidos;
- referências interpretadas como `autor | ano | fonte` (ex.: `Acedo | 2006 | Journal of Management Studies`).

## Configurar o Google Drive (uma vez)

1. Acesse <https://console.cloud.google.com/> e crie (ou selecione) um projeto.
2. Em **APIs e serviços → Biblioteca**, ative a **Google Drive API**.
3. Em **APIs e serviços → Tela de consentimento OAuth**:
   - tipo **External**; em modo **Testing**, adicione seu e-mail em **Usuários de teste**;
   - escopos: não precisa adicionar manualmente (o app pede `drive.file`).
4. Em **APIs e serviços → Credenciais → Criar credenciais → ID do cliente OAuth**:
   - tipo **Aplicativo da Web**;
   - **Origens JavaScript autorizadas**: `http://localhost:5173` (dev) e a URL onde for publicado (ex.: `https://seu-app.pages.dev`);
   - não precisa de segredo nem de URI de redirecionamento.
5. Copie o Client ID e faça uma das opções:
   - crie `.env` com `VITE_GOOGLE_CLIENT_ID=seu-client-id.apps.googleusercontent.com`; ou
   - cole o Client ID no próprio app em **Configurações**.

O escopo usado é `https://www.googleapis.com/auth/drive.file`: o app só enxerga e gerencia arquivos/pastas que ele mesmo criou (ou que o usuário abrir pelo Google Picker). Tokens ficam apenas na memória da aba; ao recarregar a página, basta clicar em **Conectar Google Drive** novamente.

## Rodar

```bash
npm install
cp .env.example .env   # preencha VITE_GOOGLE_CLIENT_ID (opcional para testar em modo local)
npm run dev            # http://localhost:5173
```

Build de produção:

```bash
npm run build          # gera dist/ estático
npm run preview
```

Testes:

```bash
npm test
```

O `dist/` pode ser publicado em Cloudflare Pages, Netlify, Vercel ou GitHub Pages. Depois adicione a URL publicada nas **Origens JavaScript autorizadas** do Client ID.

## Publicar no GitHub Pages (para outras pessoas usarem)

O app é 100% estático, então o GitHub Pages serve bem: cada pessoa que abrir o site conecta **o próprio Google Drive** e tem a própria biblioteca (não há banco compartilhado). O repositório já inclui o workflow `.github/workflows/deploy.yml`, que roda testes, faz build com `base` correto (`/<nome-do-repo>/`) e publica o `dist/` a cada push na branch `main`.

1. Crie o repositório no GitHub (pode ser público) e envie o código para a branch `main`.
2. Em **Settings → Pages → Build and deployment**, escolha **Source: GitHub Actions**.
3. (Opcional) Em **Settings → Secrets and variables → Actions → Variables**, crie a variável `VITE_GOOGLE_CLIENT_ID` com o Client ID público. Sem ela, cada usuário pode colar o próprio Client ID em Configurações, mas o normal é o app já vir com o seu.
4. Em **Google Cloud → Credenciais → seu OAuth Client**, adicione a origem publicada, ex.: `https://SEU-USUARIO.github.io`.
5. Para uso por terceiros, publique o app OAuth (tire de **Testing**). Enquanto estiver em Testing, só até 100 usuários de teste conseguem entrar; com `drive.file` (escopo sensível), o Google pode exigir verificação do app para exibir a tela de consentimento sem aviso.

Alternativa: conectar o mesmo repositório ao **Cloudflare Pages** ou **Netlify** (build `npm run build`, saída `dist`) — a URL fica na raiz e não precisa de `VITE_BASE` nem de workflow.

### Limite importante sobre "outras pessoas"

Cada usuário tem a biblioteca dele no Drive dele. Se a ideia for uma **biblioteca compartilhada** (um grupo lendo e editando a mesma pasta no Drive), o desenho atual não atende: `drive.file` só enxerga arquivos criados pelo próprio app no Drive de quem conectou. Para isso seria necessário um backend com service account/credenciais da organização apontando para uma pasta compartilhada (ou escopo mais amplo do Drive + Google Picker), com controle de acesso próprio. Vale decidir se o objetivo é "cada um com a sua biblioteca" (GitHub Pages resolve) ou "biblioteca do laboratório" (precisa desse ajuste).

## Estrutura do projeto

```
src/
  App.tsx                 estado da biblioteca, Drive, enriquecimento, exclusão, exportação
  types.ts                Item, Library, Attachment, Settings, ConflictError
  lib/
    auth.ts               Google Identity Services (token OAuth, escopo drive.file)
    storage.ts            DemoStorage (localStorage) e DriveStorage (Drive REST API v3)
    enrich.ts             busca + mescla de metadados (Crossref + OpenAlex) e resolução de referências
    openalex.ts           API OpenAlex
    crossref.ts           API Crossref
    bibtex.ts / ris.ts / csl.ts   parsers e exporters Zotero-compatíveis
    importers.ts          detecção de formato, deduplicação
    exporters.ts          CSV Scopus/LitSpace, JSON LitSpace e utilitários de download
    pdf.ts / pdfjs.ts     extração de texto/DOI e configuração do worker do pdf.js
    util.ts               normalização de DOI, autores, anos, HTML, entidades etc.
  components/
    AddModal.tsx          DOI, título, PDF, importar Zotero
    ItemDetail.tsx        edição, metadados enriquecidos, anexos, exclusão
    PdfViewer.tsx         leitor de PDF com destaque, sublinhado, tachado e notas
    Modals.tsx            excluir, exportar, configurações, conflito
tests/core.test.ts        testes de parsers, exportação, enriquecimento e armazenamento local
```

## Modelo de dados no Drive

```
LitSpace Drive/
├── library.json      { version: 1, revision, updatedAt, items: Item[] }
└── attachments/
    ├── artigo-1.pdf  (upload via API; webViewLink salvo no Item)
    └── ...
```

O `library.json` guarda também o que foi enriquecido (`enrichedAt`, `enrichmentSources`, `openAlexId`, `referencedWorks`, `references`, `keywordsPlus`, `concepts`, `affiliations`, `countries`, `openAccess`, `citedByCount`) e as marcações dos PDFs (`annotations`: `attachmentId`, `page`, `text`, `note`, `color`, `style`, `rects` normalizados de 0 a 1). No modo local tudo isso fica em `localStorage` na chave `litspace-drive-demo-v1`, e os bytes dos PDFs ficam no IndexedDB `litspace-drive-demo-files`. Bibliotecas antigas sem `annotations` são normalizadas ao carregar.

### Como as referências citadas são obtidas

1. Se a Crossref retorna `reference` (lista depositada pela editora), as referências são montadas a partir dela, priorizando o texto `unstructured`.
2. Caso contrário, o app pega `referenced_works` do OpenAlex e resolve os metadados das obras citadas em lotes de 50 IDs (`/works?filter=openalex_id:...`), formatando no padrão de referência da Scopus aceito pelo parser do SpaceCite: `AUTOR, Título, Fonte, Ano, Volume, Páginas`.
3. O número máximo de obras citadas resolvidas é configurável em **Configurações → Máx. referências** (padrão 50; 0 desativa).

## Limitações conhecidas

- O Drive não é banco de dados: o controle de concorrência é otimista (comparação de `modifiedTime` + modal de conflito), não fusão automática de edições simultâneas.
- O `drive.file` não acessa arquivos que já estavam no Drive sem serem criados pelo app.
- Contagem de citações, referências e conceitos dependem da cobertura do OpenAlex/Crossref e podem variar em relação à Scopus/WoS.
- Referências via OpenAlex são limitadas pelo parâmetro `Máx. referências`; a formatação usa o primeiro autor, título, fonte, ano, volume e páginas.
- Sem gerenciamento de coleções hierárquicas ou sincronização bidirecional com o Zotero desktop (o fluxo é importar/exportar). O Zotero não importa as marcações do PDF feitas aqui; elas ficam no `library.json` e no JSON do LitSpace.
- As marcações são posicionadas por coordenadas normalizadas por página; PDFs com rotação de página incomum podem desalinhar o realce.
- A busca é feita sobre o `library.json` local em memória, não no conteúdo dos PDFs nem das marcações.
- O leitor não pesquisa texto dentro do PDF, não traduz e não desenha formas (o Cite desktop tem esses recursos); aqui o foco é destacar/sublinhar/tachar e anotar.
- O upload resumable depende de o navegador expor o cabeçalho `Location`; se não expuser, o app pede um PDF menor que 4,5 MB.
- O token do Google fica só na memória da aba (não é persistido); após recarregar, reconecte-se.
- Crossref/OpenAlex são chamados direto do navegador; para uso intenso, configure o e-mail no *polite pool* em Configurações.

## Privacidade e segurança

- Nenhum servidor intermediário: metadados vão do navegador direto para Google Drive, Crossref e OpenAlex.
- Sem `client_secret` no frontend.
- O app só cria/altera arquivos dentro da pasta que ele mesmo criou (`drive.file`).
- No modo local, nada sai do navegador (exceto as consultas públicas ao Crossref/OpenAlex quando você enriquece).
