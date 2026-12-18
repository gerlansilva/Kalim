/** Identificadores públicos dos logins (não são segredos). Podem vir do build (VITE_*) ou ser preenchidos aqui. */
const env = import.meta.env as Record<string, string | undefined>;

/** ID do cliente OAuth do Google (tipo "Aplicativo da Web"). Vazio = botão do Google some. */
export const GOOGLE_CLIENT_ID: string = env.VITE_GOOGLE_CLIENT_ID || '';
/** ID do OAuth App do GitHub. Vazio = o GitHub usa a chave colada à mão. */
export const GITHUB_CLIENT_ID: string = env.VITE_GITHUB_CLIENT_ID || '';
/** Endereço da Worker que troca o código do GitHub pelo token (veja worker/). */
export const AUTH_WORKER_URL: string = (env.VITE_AUTH_WORKER_URL || '').replace(/\/+$/, '');

export const GITHUB_OAUTH_READY = !!(GITHUB_CLIENT_ID && AUTH_WORKER_URL);
