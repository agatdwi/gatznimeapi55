// Relay gratis di Cloudflare Workers (plan gratis, tanpa kartu kredit).
// Dipakai aplikasi saat IP server (mis. Vercel) diblokir Cloudflare situs
// sumber dengan 403: request dikirim ke Worker ini, lalu Worker yang
// mengambilnya memakai jaringan Cloudflare.
//
// Deploy: lihat bagian "Relay Cloudflare Worker" di README.md.
// Secret: RELAY_TOKEN (env/secret Worker) — wajib sama dengan
// RELAY_TOKEN di aplikasi.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/health') {
      return Response.json({ ok: true });
    }
    if (request.method !== 'GET' && request.method !== 'POST') {
      return Response.json({ error: 'method not allowed' }, { status: 405 });
    }
    if (!env.RELAY_TOKEN) {
      return Response.json({ error: 'RELAY_TOKEN belum di-set' }, { status: 500 });
    }
    if (request.headers.get('x-relay-token') !== env.RELAY_TOKEN) {
      return Response.json({ error: 'invalid relay token' }, { status: 401 });
    }

    const target = url.searchParams.get('url');
    if (!target) {
      return Response.json({ error: 'param url wajib' }, { status: 400 });
    }

    let u;
    try {
      u = new URL(target);
    } catch {
      return Response.json({ error: 'url tidak valid' }, { status: 400 });
    }
    const host = u.hostname.toLowerCase();
    const allowed =
      host === 's13.nontonanimeid.boats' ||
      host.endsWith('.nontonanimeid.boats') ||
      host === 'kotakanimeid.link' ||
      host.endsWith('.kotakanimeid.link');
    if (!allowed || u.protocol !== 'https:') {
      return Response.json({ error: 'domain tidak diizinkan: ' + host }, { status: 403 });
    }

    const headers = {};
    for (const [k, v] of request.headers) {
      const lk = k.toLowerCase();
      if (lk === 'host' || lk === 'x-relay-token') continue;
      headers[k] = v;
    }

    let resp;
    try {
      resp = await fetch(u.toString(), {
        method: request.method,
        headers,
        // Body POST diteruskan apa adanya (form urlencoded dari aplikasi).
        body: request.method === 'POST' ? await request.text() : undefined,
        // Redirect dikembalikan apa adanya; aplikasi yang memvalidasi
        // dan mengikutinya secara manual (anti-SSRF).
        redirect: 'manual',
        // Jangan pakai cache Cloudflare: token & halaman dinamis.
        cf: { cacheTtl: 0, cacheEverything: false },
      });
    } catch (e) {
      return Response.json(
        { error: 'relay fetch gagal: ' + (e && e.message ? e.message : String(e)) },
        { status: 502 }
      );
    }

    const respHeaders = {};
    for (const [k, v] of resp.headers) {
      if (k.toLowerCase() === 'set-cookie') continue;
      respHeaders[k] = v;
    }
    const cookies = resp.headers.getSetCookie ? resp.headers.getSetCookie() : [];
    if (cookies.length) respHeaders['x-relay-set-cookie'] = JSON.stringify(cookies);

    return new Response(resp.body, {
      status: resp.status,
      statusText: resp.statusText,
      headers: respHeaders,
    });
  },
};
