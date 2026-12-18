import { AUTH_WORKER_URL, GITHUB_CLIENT_ID } from '../config';

const STATE_KEY = 'kalim-gh-state';

function redirectUri(): string {
  return location.origin + location.pathname;
}

/** Leva a pessoa para a tela de autorização do GitHub. */
export function startGitHubLogin(): void {
  const state = crypto.randomUUID();
  try {
    sessionStorage.setItem(STATE_KEY, state);
  } catch {
    // sem sessionStorage a verificação abaixo falha; o login não prossegue
  }
  const q = new URLSearchParams({ client_id: GITHUB_CLIENT_ID, redirect_uri: redirectUri(), scope: 'repo', state });
  location.assign('https://github.com/login/oauth/authorize?' + q.toString());
}

/**
 * Chamar ao abrir o app: se o GitHub acabou de devolver a pessoa com ?code=…, troca o código pelo token
 * (na Worker) e limpa o endereço. Devolve o token, '' se não era um retorno, ou lança erro.
 */
export async function finishGitHubLogin(): Promise<string> {
  const p = new URLSearchParams(location.search);
  const code = p.get('code');
  const state = p.get('state');
  if (!code || !state) return '';
  let expected = '';
  try {
    expected = sessionStorage.getItem(STATE_KEY) || '';
    sessionStorage.removeItem(STATE_KEY);
  } catch {
    // ignora
  }
  history.replaceState(null, '', location.pathname + location.hash);
  if (!expected || expected !== state) throw new Error('Entrada recusada: o retorno do GitHub não confere.');
  const r = await fetch(AUTH_WORKER_URL + '/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, redirect_uri: redirectUri() }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error('O GitHub não liberou a entrada. Tente de novo.');
  return String(j.access_token);
}
