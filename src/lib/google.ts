import { GOOGLE_CLIENT_ID } from '../config';

const GIS_SRC = 'https://accounts.google.com/gsi/client';
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata openid email profile';
const HINT_KEY = 'kalim-google-hint';

interface TokenResponse {
  access_token?: string;
  expires_in?: number | string;
  error?: string;
  error_description?: string;
}
interface TokenClient {
  requestAccessToken(o?: { prompt?: string; hint?: string }): void;
}
interface GoogleGlobal {
  accounts: {
    oauth2: {
      initTokenClient(c: {
        client_id: string;
        scope: string;
        callback: (r: TokenResponse) => void;
        error_callback?: (e: { type?: string }) => void;
      }): TokenClient;
      revoke?(token: string, done?: () => void): void;
    };
  };
}

let loading: Promise<GoogleGlobal> | null = null;

function loadGis(): Promise<GoogleGlobal> {
  const w = window as unknown as { google?: GoogleGlobal };
  if (w.google?.accounts?.oauth2) return Promise.resolve(w.google);
  if (loading) return loading;
  loading = new Promise<GoogleGlobal>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = GIS_SRC;
    s.async = true;
    s.onload = () => (w.google?.accounts?.oauth2 ? resolve(w.google) : reject(new Error('Não consegui carregar o login do Google.')));
    s.onerror = () => {
      loading = null;
      reject(new Error('Não consegui falar com o Google. Verifique a conexão.'));
    };
    document.head.appendChild(s);
  });
  return loading;
}

export interface GoogleSession {
  token: string;
  expiresAt: number;
}

let session: GoogleSession | null = null;

export function googleHint(): string {
  try {
    return localStorage.getItem(HINT_KEY) || '';
  } catch {
    return '';
  }
}

/**
 * Pede um token de acesso ao Google. `silent` tenta sem tela (só funciona se a pessoa já autorizou e o
 * navegador permitir); sem `silent`, abre a janelinha de escolha da conta.
 */
export async function requestGoogleToken(silent = false): Promise<string> {
  if (!GOOGLE_CLIENT_ID) throw new Error('Login do Google não configurado.');
  if (session && session.expiresAt - Date.now() > 60_000) return session.token;
  const g = await loadGis();
  return new Promise<string>((resolve, reject) => {
    const client = g.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: DRIVE_SCOPE,
      callback: (r) => {
        if (r.error || !r.access_token) {
          reject(new Error(r.error === 'access_denied' ? 'Entrada cancelada.' : r.error_description || 'O Google não liberou o acesso.'));
          return;
        }
        session = { token: r.access_token, expiresAt: Date.now() + Number(r.expires_in || 3600) * 1000 };
        resolve(r.access_token);
      },
      error_callback: (e) => reject(new Error(e?.type === 'popup_closed' ? 'Entrada cancelada.' : 'A janela do Google foi bloqueada. Permita pop-ups e tente de novo.')),
    });
    const hint = googleHint();
    client.requestAccessToken(silent ? { prompt: 'none', hint } : hint ? { hint } : {});
  });
}

export async function googleProfile(token: string): Promise<{ email: string; name: string }> {
  const r = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) return { email: '', name: '' };
  const j = await r.json();
  const email = String(j.email || '');
  try {
    if (email) localStorage.setItem(HINT_KEY, email);
  } catch {
    // ignora
  }
  return { email, name: String(j.name || '') };
}

export function googleSignOut(): void {
  const t = session?.token;
  session = null;
  try {
    localStorage.removeItem(HINT_KEY);
  } catch {
    // ignora
  }
  const w = window as unknown as { google?: GoogleGlobal };
  if (t) w.google?.accounts?.oauth2?.revoke?.(t);
}
