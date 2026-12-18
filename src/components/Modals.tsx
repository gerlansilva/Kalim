import { useState } from 'react';
import type { Attachment, Settings } from '../types';
import { EXPORT_LABELS, type ExportFormat } from '../lib/exporters';
import { formatBytes } from '../lib/util';
import { Icon } from './Icon';

/* ---------------------------------- Excluir ---------------------------------- */

interface DeleteModalProps {
  title: string;
  itemTitle: string;
  attachments: Attachment[];
  mode: 'demo' | 'github' | 'drive';
  kind: 'item' | 'attachment' | 'bulk';
  onCancel: () => void;
  onConfirm: (permanent: boolean) => Promise<void> | void;
}

export function DeleteModal({ title, itemTitle, attachments, mode, kind, onCancel, onConfirm }: DeleteModalProps) {
  const [working, setWorking] = useState(false);
  const repoFiles = attachments.filter((a) => (mode === 'drive' ? a.fileId : a.repoPath));

  async function confirm() {
    if (working) return;
    setWorking(true);
    try {
      await onConfirm(mode !== 'demo');
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !working && onCancel()}>
      <div className="modal modal-sm" role="dialog" aria-modal="true">
        <div className="modal-head">
          <div>
            <h2>{title}</h2>
            <p className="modal-sub">
              {mode !== 'demo'
                ? kind === 'item'
                  ? `Remove o item e os anexos ${mode === 'drive' ? 'do Drive' : 'do repositório'}.`
                  : kind === 'bulk'
                    ? `Remove os itens selecionados e os anexos ${mode === 'drive' ? 'do Drive' : 'do repositório'}.`
                    : `Remove o arquivo ${mode === 'drive' ? 'do Drive' : 'do repositório'}.`
                : 'Modo local: mexe só neste navegador.'}
            </p>
          </div>
          <button className="icon-btn" onClick={onCancel} disabled={working} aria-label="Fechar">
            <Icon name="x" />
          </button>
        </div>
        <div className="modal-body">
          <div className="danger-box">
            <div className="danger-title">{itemTitle || '(sem título)'}</div>
            <p>
              {kind === 'item'
                ? 'O item e todos os seus metadados saem da biblioteca (library.json).'
                : kind === 'bulk'
                  ? 'Os itens selecionados e todos os seus metadados saem da biblioteca (library.json).'
                  : 'O anexo e suas marcações saem deste item.'}
            </p>
          </div>

          {attachments.length > 0 && (
            <div className="att-list">
              {attachments.map((a) => (
                <div className="att-row static" key={a.id}>
                  <Icon name="file" size={15} />
                  <span className="att-name">{a.name}</span>
                  <span className="att-size">{formatBytes(a.size)}</span>
                </div>
              ))}
            </div>
          )}

          <p className="hint">
            {mode === 'demo'
              ? 'Nada sai deste navegador.'
              : mode === 'drive'
                ? 'Os PDFs são apagados do Drive.'
                : mode === 'github' && repoFiles.length > 0
                  ? 'Os PDFs são removidos em um novo commit. O histórico do Git continua com as versões anteriores.'
                  : 'Apenas o registro em library.json é atualizado em um novo commit.'}
          </p>

          <div className="modal-actions">
            <button className="btn" onClick={onCancel} disabled={working}>Cancelar</button>
            <button className="btn danger" onClick={confirm} disabled={working}>
              {working
                ? 'Excluindo…'
                : mode !== 'demo' && repoFiles.length > 0
                  ? kind === 'item'
                    ? 'Excluir item e anexos'
                    : kind === 'bulk'
                      ? 'Excluir itens e anexos'
                      : 'Remover anexo'
                  : 'Excluir'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------- Exportar ---------------------------------- */

type ExportScope = 'filtered' | 'all' | 'selected';

interface ExportModalProps {
  format: ExportFormat;
  onFormat: (f: ExportFormat) => void;
  scope: ExportScope;
  onScope: (s: ExportScope) => void;
  filteredCount: number;
  allCount: number;
  selectedCount: number;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ExportModal({
  format,
  onFormat,
  scope,
  onScope,
  filteredCount,
  allCount,
  selectedCount,
  onCancel,
  onConfirm,
}: ExportModalProps) {
  const exportCount = scope === 'filtered' ? filteredCount : scope === 'selected' ? selectedCount : allCount;
  const formats: Array<[ExportFormat, string]> = [
    ['scopus-csv', 'LitSpace (formato Scopus)'],
    ['kalim-csv', 'Tabela completa, com tags e notas'],
    ['litspace-json', 'LitSpace — biblioteca completa'],
    ['bibtex', 'Zotero, Litmaps'],
    ['ris', 'Zotero e similares'],
    ['csl-json', 'Zotero'],
  ];
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="modal modal-md" role="dialog" aria-modal="true">
        <div className="modal-head">
          <div>
            <h2>Exportar biblioteca</h2>
          </div>
          <button className="icon-btn" onClick={onCancel} aria-label="Fechar"><Icon name="x" /></button>
        </div>
        <div className="modal-body">
          <div className="field-label">Escopo</div>
          <div className="radio-group">
            {selectedCount > 0 && (
              <label className={'radio-card compact' + (scope === 'selected' ? ' selected' : '')}>
                <input type="radio" name="export-scope" checked={scope === 'selected'} onChange={() => onScope('selected')} />
                <div>
                  <b>Selecionados ({selectedCount})</b>
                </div>
              </label>
            )}
            <label className={'radio-card compact' + (scope === 'filtered' ? ' selected' : '')}>
              <input type="radio" name="export-scope" checked={scope === 'filtered'} onChange={() => onScope('filtered')} />
              <div>
                <b>Itens filtrados ({filteredCount})</b>
              </div>
            </label>
            <label className={'radio-card compact' + (scope === 'all' ? ' selected' : '')}>
              <input type="radio" name="export-scope" checked={scope === 'all'} onChange={() => onScope('all')} />
              <div>
                <b>Toda a biblioteca ({allCount})</b>
              </div>
            </label>
          </div>

          <div className="field-label" style={{ marginTop: 14 }}>Formato</div>
          <div className="radio-group">
            {formats.map(([f, desc]) => (
              <label key={f} className={'radio-card compact' + (format === f ? ' selected' : '')}>
                <input type="radio" name="export-format" checked={format === f} onChange={() => onFormat(f)} />
                <div>
                  <b>{EXPORT_LABELS[f]}</b>
                </div>
              </label>
            ))}
          </div>

          <div className="modal-actions">
            <button className="btn" onClick={onCancel}>Cancelar</button>
            <button className="btn primary" onClick={onConfirm} disabled={exportCount === 0}>
              <Icon name="download" size={15} />{' '}
              {scope === 'all' ? `Baixar tudo (${allCount})` : scope === 'selected' ? `Baixar selecionados (${selectedCount})` : `Baixar (${filteredCount})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------- Configurações ---------------------------------- */

interface SettingsModalProps {
  settings: Settings;
  mode: 'demo' | 'github' | 'drive';
  libraryUrl?: string;
  onSave: (s: Settings) => void;
  onClose: () => void;
  onDisconnect: () => void;
  onResetDemo: () => void;
}

function cleanPathInput(p: string): string {
  return p.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\/{2,}/g, '/');
}

export function SettingsModal({ settings: initial, mode, libraryUrl, onSave, onClose, onDisconnect, onResetDemo }: SettingsModalProps) {
  const [draft, setDraft] = useState<Settings>({ ...initial });
  const [showAdvanced, setShowAdvanced] = useState(false);

  function set<K extends keyof Settings>(key: K, value: Settings[K]) {
    setDraft((d) => ({ ...d, [key]: value }));
  }

  function normalized(): Settings {
    let owner = draft.githubOwner.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\/+$/g, '');
    let repo = draft.githubRepo.trim().replace(/\.git$/i, '').replace(/\/+$/g, '');
    // Aceita "owner/repo" colado no campo de owner.
    if (owner.includes('/') && !repo) {
      const [o, ...rest] = owner.split('/');
      owner = o;
      repo = rest.join('/');
    }
    return {
      ...draft,
      githubToken: draft.githubToken.trim(),
      githubOwner: owner,
      githubRepo: repo,
      githubBranch: draft.githubBranch.trim() || 'main',
      githubPath: cleanPathInput(draft.githubPath),
      mailto: draft.mailto.trim(),
      refLimit: Math.max(0, Math.min(200, Number(draft.refLimit) || 0)),
    };
  }

  const path = cleanPathInput(draft.githubPath);
  const prefix = path ? `${path}/` : '';
  const repoLabel = draft.githubOwner.trim() && draft.githubRepo.trim() ? `${draft.githubOwner.trim()}/${draft.githubRepo.trim()}` : 'owner/repo';

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal modal-md" role="dialog" aria-modal="true">
        <div className="modal-head">
          <div>
            <h2>Configurações</h2>
            <p className="modal-sub">Repositório GitHub e APIs de metadados.</p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Fechar"><Icon name="x" /></button>
        </div>
        <div className="modal-body">
          <div className="field-label">Repositório GitHub</div>
          <div className="field-row">
            <div>
              <label className="field-label" htmlFor="s-owner">Owner</label>
              <input id="s-owner" className="input" placeholder="seu-usuario" value={draft.githubOwner} onChange={(e) => set('githubOwner', e.target.value)} autoComplete="off" />
            </div>
            <div>
              <label className="field-label" htmlFor="s-repo">Repositório</label>
              <input id="s-repo" className="input" placeholder="minha-biblioteca" value={draft.githubRepo} onChange={(e) => set('githubRepo', e.target.value)} autoComplete="off" />
            </div>
          </div>
          <div className="field-row">
            <div style={{ maxWidth: 150 }}>
              <label className="field-label" htmlFor="s-branch">Branch</label>
              <input id="s-branch" className="input" placeholder="main" value={draft.githubBranch} onChange={(e) => set('githubBranch', e.target.value)} autoComplete="off" />
            </div>
            <div>
              <label className="field-label" htmlFor="s-path">Pasta no repositório (opcional)</label>
              <input id="s-path" className="input" placeholder="ex.: biblioteca (vazio = raiz)" value={draft.githubPath} onChange={(e) => set('githubPath', e.target.value)} autoComplete="off" />
            </div>
          </div>
          <p className="hint">
            Arquivos em <code>{repoLabel}/{prefix}library.json</code> e <code>{repoLabel}/{prefix}attachments/</code>. Cada salvamento vira um commit; o histórico do Git guarda as versões anteriores.
          </p>

          <label className="field-label" htmlFor="s-token">Token pessoal do GitHub</label>
          <input
            id="s-token"
            className="input mono"
            type="password"
            placeholder="github_pat_… ou ghp_…"
            value={draft.githubToken}
            onChange={(e) => set('githubToken', e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
          <p className="hint">
            Fine-grained: acesso ao repositório escolhido com <b>Contents: Read and write</b>. Token clássico: escopo <code>repo</code>.{' '}
            <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">Criar token no GitHub <Icon name="external" size={11} /></a>
            {' '}O token fica salvo apenas neste navegador.
          </p>

          <div className="field-row">
            <div>
              <label className="field-label" htmlFor="s-mailto">E-mail (OpenAlex/Crossref polite pool)</label>
              <input id="s-mailto" className="input" type="email" placeholder="voce@universidade.br" value={draft.mailto} onChange={(e) => set('mailto', e.target.value)} />
            </div>
            <div style={{ maxWidth: 130 }}>
              <label className="field-label" htmlFor="s-reflimit">Máx. referências</label>
              <input id="s-reflimit" className="input" type="number" min={0} max={200} value={draft.refLimit} onChange={(e) => set('refLimit', Number(e.target.value))} />
            </div>
          </div>

          <button className="link-btn" onClick={() => setShowAdvanced((v) => !v)}>
            <Icon name="chevron" size={14} style={{ transform: showAdvanced ? 'rotate(180deg)' : 'none' }} /> {showAdvanced ? 'Ocultar' : 'Mostrar'} detalhes técnicos
          </button>
          {showAdvanced && (
            <div className="note">
              <b>Estrutura:</b> <code>{prefix}library.json</code> (manifesto) e <code>{prefix}attachments/</code> (PDFs, até 25 MB cada). A gravação usa o <i>sha</i> do arquivo: se outro dispositivo salvou antes, o app abre o aviso de conflito. Ao excluir, o app remove o PDF em um commit e atualiza o manifesto.
              {libraryUrl && (
                <>
                  {' '}<a href={libraryUrl} target="_blank" rel="noreferrer">Abrir no GitHub <Icon name="external" size={12} /></a>
                </>
              )}
            </div>
          )}

          <div className="settings-status">
            <span className={'status-dot ' + (mode !== 'demo' ? 'green' : 'amber')} />
            {mode === 'github' ? `Conectado a ${repoLabel}.` : mode === 'drive' ? 'Conectado ao Google Drive.' : 'Modo local: os dados ficam neste navegador.'}
          </div>

          <div className="modal-actions spread">
            <div>
              {mode !== 'demo' ? (
                <button className="btn danger-ghost" onClick={onDisconnect}>{mode === 'drive' ? 'Desconectar do Google' : 'Desconectar do GitHub'}</button>
              ) : (
                <button className="btn danger-ghost" onClick={onResetDemo}>Restaurar exemplos</button>
              )}
            </div>
            <div className="actions-right">
              <button className="btn" onClick={onClose}>Cancelar</button>
              <button className="btn primary" onClick={() => onSave(normalized())}>Salvar configurações</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------- Conflito ---------------------------------- */

interface ConflictModalProps {
  onReload: () => void;
  onOverwrite: () => void;
  onCancel: () => void;
}

export function ConflictModal({ onReload, onOverwrite, onCancel }: ConflictModalProps) {
  return (
    <div className="modal-backdrop">
      <div className="modal modal-sm" role="alertdialog" aria-modal="true">
        <div className="modal-head">
          <div>
            <h2>A biblioteca mudou no GitHub</h2>
            <p className="modal-sub">Outro dispositivo ou aba fez um commit em <code>library.json</code> depois desta sessão.</p>
          </div>
        </div>
        <div className="modal-body">
          <p className="hint">
            Recarregue para pegar a versão mais recente (descarta a alteração local pendente) ou sobrescreva com a alteração feita aqui.
          </p>
          <div className="modal-actions">
            <button className="btn" onClick={onCancel}>Cancelar</button>
            <button className="btn" onClick={onReload}><Icon name="refresh" size={14} /> Recarregar do GitHub</button>
            <button className="btn danger" onClick={onOverwrite}>Sobrescrever no GitHub</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------ Entrar com GitHub ------------------------------ */

export const GITHUB_TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=repo&description=Kalim';

interface ConnectModalProps {
  /** Recebe a chave; devolve uma mensagem de erro, ou nada quando deu certo. */
  onConnect: (token: string) => Promise<string | void>;
  /** Entra com o Google; devolve uma mensagem de erro, ou nada. Ausente = botão escondido. */
  onGoogle?: () => Promise<string | void>;
  /** Entra com o GitHub num clique (OAuth). Ausente = o GitHub pede a chave colada. */
  onGitHub?: () => void;
  /** Já existe chave salva neste navegador: o botão do GitHub conecta direto. */
  onUseSaved?: () => Promise<string | void>;
  onAdvanced: () => void;
  onClose: () => void;
}

function GoogleG({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

export function ConnectModal({ onConnect, onGoogle, onGitHub, onUseSaved, onAdvanced, onClose }: ConnectModalProps) {
  const choose = !!(onGoogle || onGitHub);
  const [view, setView] = useState<'choose' | 'token'>(choose ? 'choose' : 'token');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run(fn: () => Promise<string | void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    const msg = await fn();
    setBusy(false);
    if (msg) setError(msg);
  }
  const go = () => token.trim() && run(() => onConnect(token.trim()));
  function github() {
    if (onUseSaved) void run(onUseSaved);
    else if (onGitHub) onGitHub();
    else setView('token');
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal connect-modal" role="dialog" aria-modal="true" aria-label="Entrar">
        <button className="icon-btn connect-x" onClick={onClose} aria-label="Fechar"><Icon name="x" /></button>
        {view === 'choose' ? (
          <div className="connect-choose">
            {onGoogle && (
              <button type="button" className="btn connect-big" onClick={() => void run(onGoogle)} disabled={busy}>
                <GoogleG size={22} /> Google
              </button>
            )}
            <button type="button" className="btn connect-big" onClick={github} disabled={busy}>
              <Icon name="git" size={22} /> GitHub
            </button>
            {busy && <p className="connect-wait"><Icon name="refresh" size={14} /></p>}
          </div>
        ) : (
          <>
            <div className="connect-icon"><Icon name="git" size={26} /></div>
            <a className="btn primary connect-step" href={GITHUB_TOKEN_URL} target="_blank" rel="noreferrer">
              <span className="step-n">1</span> Gerar chave no GitHub <Icon name="external" size={14} />
            </a>
            <div className="connect-step paste">
              <span className="step-n">2</span>
              <input
                className="input mono"
                type="password"
                placeholder="Colar a chave"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void go()}
                autoComplete="off"
                spellCheck={false}
                aria-label="Chave do GitHub"
              />
              <button className="btn primary icon-only" onClick={() => void go()} disabled={!token.trim() || busy} aria-label="Conectar" title="Conectar">
                {busy ? <Icon name="refresh" size={16} /> : <Icon name="check" size={16} />}
              </button>
            </div>
          </>
        )}
        {error && <p className="connect-error">{error}</p>}
        <button className="link-btn connect-adv" onClick={onAdvanced} title="Escolher outro repositório"><Icon name="settings" size={13} /></button>
      </div>
    </div>
  );
}
