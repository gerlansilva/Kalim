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
  mode: 'demo' | 'drive';
  kind: 'item' | 'attachment';
  onCancel: () => void;
  onConfirm: (permanent: boolean) => Promise<void> | void;
}

export function DeleteModal({ title, itemTitle, attachments, mode, kind, onCancel, onConfirm }: DeleteModalProps) {
  const driveFiles = attachments.filter((a) => a.fileId);
  const [permanent, setPermanent] = useState(false);
  const [working, setWorking] = useState(false);

  async function confirm() {
    if (working) return;
    setWorking(true);
    try {
      await onConfirm(mode === 'drive' && driveFiles.length > 0 ? permanent : false);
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
            <p className="modal-sub">{kind === 'item' ? 'Esta ação também remove o anexo do Google Drive.' : 'O arquivo será removido do Google Drive.'}</p>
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
                ? 'O item e todos os seus metadados serão retirados da biblioteca (library.json).'
                : 'O anexo será retirado deste item.'}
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

          {mode === 'drive' && driveFiles.length > 0 ? (
            <div className="radio-group">
              <label className={'radio-card' + (!permanent ? ' selected' : '')}>
                <input type="radio" name="delete-mode" checked={!permanent} onChange={() => setPermanent(false)} />
                <div>
                  <b>Mover para a lixeira do Drive</b>
                  <small>Recuperável por 30 dias na lixeira. O item some da biblioteca imediatamente.</small>
                </div>
              </label>
              <label className={'radio-card danger' + (permanent ? ' selected' : '')}>
                <input type="radio" name="delete-mode" checked={permanent} onChange={() => setPermanent(true)} />
                <div>
                  <b>Excluir permanentemente do Drive</b>
                  <small>Apaga o arquivo de vez, sem passar pela lixeira. Não dá para desfazer.</small>
                </div>
              </label>
            </div>
          ) : (
            <p className="hint">
              {mode === 'demo'
                ? 'Modo local: o item sai apenas deste navegador. Nenhum arquivo do Drive é tocado.'
                : 'Este item não tem anexos no Drive; apenas o registro em library.json será removido.'}
            </p>
          )}

          <div className="modal-actions">
            <button className="btn" onClick={onCancel} disabled={working}>Cancelar</button>
            <button className="btn danger" onClick={confirm} disabled={working}>
              {working
                ? 'Excluindo…'
                : mode === 'drive' && driveFiles.length > 0 && permanent
                  ? kind === 'item' ? 'Excluir item e arquivos de vez' : 'Excluir do Drive permanentemente'
                  : mode === 'drive' && driveFiles.length > 0
                    ? kind === 'item' ? 'Excluir item e mover anexos p/ lixeira' : 'Mover para a lixeira do Drive'
                    : 'Excluir'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------- Exportar ---------------------------------- */

interface ExportModalProps {
  format: ExportFormat;
  onFormat: (f: ExportFormat) => void;
  scope: 'filtered' | 'all';
  onScope: (s: 'filtered' | 'all') => void;
  filteredCount: number;
  allCount: number;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ExportModal({ format, onFormat, scope, onScope, filteredCount, allCount, onCancel, onConfirm }: ExportModalProps) {
  const formats: Array<[ExportFormat, string]> = [
    ['scopus-csv', 'Pronto para o LitSpace / SpaceCite: mesmo formato de CSV da Scopus, com References, Cited by, Author Keywords, Index Keywords, Abstract, Affiliations e colunas extras de enriquecimento.'],
    ['litspace-json', 'JSON completo para o LitSpace: inclui referências citadas, conceitos, tópicos, países, instituições, OA e links dos PDFs no Drive.'],
    ['bibtex', 'BibTeX para reimportar no Zotero ou Litmaps. Inclui abstract, keywords e campos extras (citedby, openalex, oaurl).'],
    ['ris', 'RIS para Zotero, LitSpace ou outros gerenciadores.'],
    ['csl-json', 'CSL JSON para Zotero (importação direta) e outros fluxos.'],
  ];
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="modal modal-md" role="dialog" aria-modal="true">
        <div className="modal-head">
          <div>
            <h2>Exportar biblioteca</h2>
            <p className="modal-sub">O arquivo é baixado neste navegador. A biblioteca continua salva no Drive.</p>
          </div>
          <button className="icon-btn" onClick={onCancel} aria-label="Fechar"><Icon name="x" /></button>
        </div>
        <div className="modal-body">
          <div className="field-label">Escopo</div>
          <div className="radio-group two">
            <label className={'radio-card compact' + (scope === 'filtered' ? ' selected' : '')}>
              <input type="radio" name="export-scope" checked={scope === 'filtered'} onChange={() => onScope('filtered')} />
              <div>
                <b>Itens filtrados ({filteredCount})</b>
                <small>Respeita a busca e os filtros ativos da barra lateral.</small>
              </div>
            </label>
            <label className={'radio-card compact' + (scope === 'all' ? ' selected' : '')}>
              <input type="radio" name="export-scope" checked={scope === 'all'} onChange={() => onScope('all')} />
              <div>
                <b>Toda a biblioteca ({allCount})</b>
                <small>Todos os itens salvos em library.json.</small>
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
                  <small>{desc}</small>
                </div>
              </label>
            ))}
          </div>

          <div className="modal-actions">
            <button className="btn" onClick={onCancel}>Cancelar</button>
            <button className="btn primary" onClick={onConfirm} disabled={(scope === 'filtered' ? filteredCount : allCount) === 0}>
              <Icon name="download" size={15} /> Baixar {scope === 'filtered' ? `${filteredCount} item(ns)` : `tudo (${allCount})`}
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
  mode: 'demo' | 'drive';
  libraryUrl?: string;
  onSave: (s: Settings) => void;
  onClose: () => void;
  onDisconnect: () => void;
  onResetDemo: () => void;
}

export function SettingsModal({ settings: initial, mode, libraryUrl, onSave, onClose, onDisconnect, onResetDemo }: SettingsModalProps) {
  const [draft, setDraft] = useState<Settings>({ ...initial });
  const [showAdvanced, setShowAdvanced] = useState(false);

  function set<K extends keyof Settings>(key: K, value: Settings[K]) {
    setDraft((d) => ({ ...d, [key]: value }));
  }

  function save() {
    onSave({
      ...draft,
      clientId: draft.clientId.trim(),
      mailto: draft.mailto.trim(),
      folderName: draft.folderName.trim() || 'LitSpace Drive',
      refLimit: Math.max(0, Math.min(200, Number(draft.refLimit) || 0)),
    });
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal modal-md" role="dialog" aria-modal="true">
        <div className="modal-head">
          <div>
            <h2>Configurações</h2>
            <p className="modal-sub">Conexão com o Google Drive e APIs de metadados.</p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Fechar"><Icon name="x" /></button>
        </div>
        <div className="modal-body">
          <label className="field-label" htmlFor="s-client">Client ID OAuth do Google (tipo “Aplicativo da Web”)</label>
          <input
            id="s-client"
            className="input mono"
            placeholder="1234567890-abc.apps.googleusercontent.com"
            value={draft.clientId}
            onChange={(e) => set('clientId', e.target.value)}
          />
          <p className="hint">
            Crie em Google Cloud → APIs e serviços → Credenciais. Ative a <b>Google Drive API</b>, configure a tela de
            consentimento (External/Testing com seu e-mail) e autorize a origem <code>{typeof location !== 'undefined' ? location.origin : 'http://localhost:5173'}</code>.
            O escopo usado é <code>drive.file</code> — o app só acessa os arquivos que ele mesmo cria.
          </p>

          <label className="field-label" htmlFor="s-folder">Nome da pasta no Google Drive</label>
          <input id="s-folder" className="input" value={draft.folderName} onChange={(e) => set('folderName', e.target.value)} />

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
          <p className="hint">
            Referências: quando a Crossref não traz a lista de referências estruturada, o app resolve até esse número de obras
            citadas no OpenAlex para montar a coluna <code>References</code>. Use 0 para desativar.
          </p>

          <button className="link-btn" onClick={() => setShowAdvanced((v) => !v)}>
            <Icon name="chevron" size={14} style={{ transform: showAdvanced ? 'rotate(180deg)' : 'none' }} /> {showAdvanced ? 'Ocultar' : 'Mostrar'} detalhes técnicos
          </button>
          {showAdvanced && (
            <div className="note">
              <b>Estrutura no Drive:</b> <code>{draft.folderName || 'LitSpace Drive'}/library.json</code> (manifesto da biblioteca) e{' '}
              <code>{draft.folderName || 'LitSpace Drive'}/attachments/</code> (PDFs). Excluir um item no app atualiza o manifesto e
              envia o anexo para a lixeira ou o apaga do Drive, conforme a opção escolhida. Nenhum token é salvo em disco; a sessão
              fica apenas na memória desta aba.
              {libraryUrl && (
                <>
                  {' '}<a href={libraryUrl} target="_blank" rel="noreferrer">Abrir pasta no Drive <Icon name="external" size={12} /></a>
                </>
              )}
            </div>
          )}

          <div className="settings-status">
            <span className={'status-dot ' + (mode === 'drive' ? 'green' : 'amber')} />
            {mode === 'drive' ? 'Conectado ao Google Drive nesta sessão.' : 'Modo local (demonstração): os dados ficam neste navegador.'}
          </div>

          <div className="modal-actions spread">
            <div>
              {mode === 'drive' ? (
                <button className="btn danger-ghost" onClick={onDisconnect}>Desconectar do Drive</button>
              ) : (
                <button className="btn danger-ghost" onClick={onResetDemo}>Restaurar exemplos</button>
              )}
            </div>
            <div className="actions-right">
              <button className="btn" onClick={onClose}>Cancelar</button>
              <button className="btn primary" onClick={save}>Salvar configurações</button>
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
            <h2>A biblioteca mudou no Drive</h2>
            <p className="modal-sub">Outro dispositivo ou aba salvou <code>library.json</code> depois desta sessão.</p>
          </div>
        </div>
        <div className="modal-body">
          <p className="hint">
            Recarregue para pegar a versão mais recente (descarta a alteração local pendente) ou sobrescreva o Drive com a
            alteração feita aqui.
          </p>
          <div className="modal-actions">
            <button className="btn" onClick={onCancel}>Cancelar</button>
            <button className="btn" onClick={onReload}><Icon name="refresh" size={14} /> Recarregar do Drive</button>
            <button className="btn danger" onClick={onOverwrite}>Sobrescrever o Drive</button>
          </div>
        </div>
      </div>
    </div>
  );
}
