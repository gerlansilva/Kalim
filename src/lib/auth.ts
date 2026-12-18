declare global {
  interface Window {
    google?: any;
  }
}

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const GIS_URL = 'https://accounts.google.com/gsi/client';
const CONSENT_KEY = 'lsd_google_consent';

let gisPromise: Promise<void> | null = null;

export function loadGis(): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('Sem window'));
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (!gisPromise) {
    gisPromise = new Promise<void>((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>(`script[src="${GIS_URL}"]`);
      if (existing) {
        existing.addEventListener('load', () => resolve(), { once: true });
        existing.addEventListener('error', () => reject(new Error('Falha ao carregar o Google Identity Services.')), { once: true });
        return;
      }
      const s = document.createElement('script');
      s.src = GIS_URL;
      s.async = true;
      s.defer = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('Falha ao carregar o Google Identity Services.'));
      document.head.appendChild(s);
    });
  }
  return gisPromise;
}

/**
 * Pede um access token do Google Drive (escopo drive.file, só arquivos criados pelo app).
 * silent=true tenta renovar sem mostrar consentimento (usado em refresh de 401).
 */
export async function requestDriveToken(clientId: string, silent = false): Promise<string> {
  if (!clientId) throw new Error('Configure o Client ID OAuth do Google nas configurações.');
  await loadGis();
  return new Promise<string>((resolve, reject) => {
    let settled = false;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      fn();
    };
    let client: any;
    try {
      client = window.google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: DRIVE_SCOPE,
        callback: (resp: any) => {
          if (!resp || resp.error) {
            done(() => reject(new Error(resp?.error_description || resp?.error || 'Autorização Google recusada.')));
            return;
          }
          localStorage.setItem(CONSENT_KEY, '1');
          done(() => resolve(resp.access_token as string));
        },
        error_callback: (err: any) => {
          const msg = err?.message || err?.type || 'Falha na autenticação Google.';
          done(() => reject(new Error(msg === 'popup_closed' ? 'Janela de login fechada.' : String(msg))));
        },
      });
    } catch (e) {
      reject(e);
      return;
    }
    const prompt = silent && localStorage.getItem(CONSENT_KEY) ? '' : localStorage.getItem(CONSENT_KEY) ? '' : 'consent';
    try {
      client.requestAccessToken({ prompt });
    } catch (e) {
      done(() => reject(e instanceof Error ? e : new Error(String(e))));
    }
  });
}

export function forgetGoogleConsent(): void {
  localStorage.removeItem(CONSENT_KEY);
}
