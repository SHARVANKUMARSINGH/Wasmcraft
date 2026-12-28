/**
 * Wasmcraft CORS Relay for GitHub Pages (1-file Cloudflare Worker)
 * Proxies ONLY official Mojang & Microsoft Minecraft authentication endpoints
 * that do not send Access-Control-Allow-Origin headers for browser static sites.
 *
 * Deploy free on https://workers.cloudflare.com/ (100,000 req/day free tier).
 * Then paste your worker URL (e.g. https://wasmcraft-relay.yourname.workers.dev)
 * into Wasmcraft -> Settings -> Mojang Relay URL.
 */

const ALLOWED_HOSTS = new Set([
  'libraries.minecraft.net',
  'resources.download.minecraft.net',
  'piston-meta.mojang.com',
  'piston-data.mojang.com',
  'launchermeta.mojang.com',
  'launcher.mojang.com',
  'sessionserver.mojang.com',
  'login.microsoftonline.com',
  'user.auth.xboxlive.com',
  'xsts.auth.xboxlive.com',
  'api.minecraftservices.com',
]);

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '*';
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, Range',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges',
    'Vary': 'Origin',
  };
}

export default {
  async fetch(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    const reqUrl = new URL(request.url);
    const targetParam = reqUrl.searchParams.get('url');
    if (!targetParam) {
      return new Response(
        JSON.stringify({ ok: true, service: 'wasmcraft-mojang-relay', usage: '?url=https://libraries.minecraft.net/...' }),
        { status: 200, headers: { 'Content-Type': 'application/json', ...corsHeaders(request) } }
      );
    }

    let target;
    try {
      target = new URL(targetParam);
    } catch {
      return new Response('Invalid target url', { status: 400, headers: corsHeaders(request) });
    }

    if (target.protocol !== 'https:' || !ALLOWED_HOSTS.has(target.hostname)) {
      return new Response(`Host not allowed: ${target.hostname}`, { status: 403, headers: corsHeaders(request) });
    }

    const forwardHeaders = new Headers();
    const range = request.headers.get('Range');
    if (range) forwardHeaders.set('Range', range);
    const contentType = request.headers.get('Content-Type');
    if (contentType) forwardHeaders.set('Content-Type', contentType);
    const auth = request.headers.get('Authorization');
    if (auth) forwardHeaders.set('Authorization', auth);
    forwardHeaders.set('Accept', request.headers.get('Accept') || '*/*');

    const upstream = await fetch(target.toString(), {
      method: request.method,
      headers: forwardHeaders,
      body: request.method === 'POST' ? request.body : undefined,
      redirect: 'follow',
    });

    const respHeaders = new Headers(upstream.headers);
    for (const [k, v] of Object.entries(corsHeaders(request))) {
      respHeaders.set(k, v);
    }
    respHeaders.set('Cache-Control', request.method === 'GET' ? 'public, max-age=86400, no-transform' : 'no-store');

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: respHeaders,
    });
  },
};
