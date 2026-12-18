// Cloudflare Worker: troca o "code" do GitHub pelo token. Não guarda nada.
// Segredos (Settings > Variables): GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET. Variável: ALLOWED_ORIGIN (ex.: https://gerlansilva.github.io)
export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = origin === env.ALLOWED_ORIGIN || /^http:\/\/localhost(:\d+)?$/.test(origin);
    const cors = {
      'Access-Control-Allow-Origin': allowed ? origin : env.ALLOWED_ORIGIN,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      Vary: 'Origin',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const url = new URL(request.url);
    if (request.method !== 'POST' || url.pathname !== '/token' || !allowed) {
      return new Response('{"error":"not_allowed"}', { status: 403, headers: { ...cors, 'Content-Type': 'application/json' } });
    }
    let body = {};
    try { body = await request.json(); } catch { /* vazio */ }
    if (!body.code) return new Response('{"error":"no_code"}', { status: 400, headers: { ...cors, 'Content-Type': 'application/json' } });
    const gh = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: env.GITHUB_CLIENT_ID,
        client_secret: env.GITHUB_CLIENT_SECRET,
        code: body.code,
        redirect_uri: body.redirect_uri,
      }),
    });
    const j = await gh.json().catch(() => ({}));
    if (!j.access_token) return new Response('{"error":"github_refused"}', { status: 401, headers: { ...cors, 'Content-Type': 'application/json' } });
    return new Response(JSON.stringify({ access_token: j.access_token }), { headers: { ...cors, 'Content-Type': 'application/json' } });
  },
};
