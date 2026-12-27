// Cloudflare Worker for this site: serves the static files and runs the site's
// existing Netlify Functions unchanged, at the same /.netlify/functions/<name> addresses.
// Keys that were Netlify environment variables go in Cloudflare → Worker → Settings →
// Variables and Secrets; the functions read them from process.env as before.
const FUNCTIONS = {
  'ask': () => import('../netlify/functions/ask.js'),
  'tracker': () => import('../netlify/functions/tracker.js')
};

function fromBase64(s) { return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); }

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const m = url.pathname.match(/^\/\.netlify\/functions\/([A-Za-z0-9_-]+)\/?$/);
    if (!m || !FUNCTIONS[m[1]]) return env.ASSETS.fetch(request);

    for (const [k, v] of Object.entries(env)) if (typeof v === 'string' && process.env[k] === undefined) process.env[k] = v;
    const mod = await FUNCTIONS[m[1]]();
    const handler = mod.handler || mod.default?.handler;
    if (typeof handler !== 'function') return new Response('Function not found', { status: 404 });

    const headers = Object.fromEntries(request.headers);
    const ip = request.headers.get('cf-connecting-ip') || '';
    headers['x-forwarded-for'] ??= ip;
    headers['x-nf-client-connection-ip'] ??= ip;
    const event = {
      httpMethod: request.method,
      path: url.pathname,
      rawUrl: request.url,
      rawQuery: url.search.slice(1),
      headers,
      multiValueHeaders: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, [v]])),
      queryStringParameters: Object.fromEntries(url.searchParams),
      body: ['GET', 'HEAD'].includes(request.method) ? null : await request.text(),
      isBase64Encoded: false
    };
    let r;
    try {
      r = await handler(event, { clientContext: {} });
    } catch (e) {
      console.error(e);
      return new Response(JSON.stringify({ error: 'server_error' }), { status: 500, headers: { 'content-type': 'application/json' } });
    }
    if (r instanceof Response) return r;
    r = r || {};
    const out = new Headers(r.headers || {});
    for (const [k, vals] of Object.entries(r.multiValueHeaders || {})) for (const v of vals) out.append(k, v);
    return new Response(r.isBase64Encoded ? fromBase64(r.body || '') : (r.body ?? ''), { status: r.statusCode || 200, headers: out });
  }
};
