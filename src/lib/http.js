const { SITE } = require('../config');

let lastRequestAt = 0;

// Cookie jar super sederhana: situs ini butuh sesi yang sama antar-request
// (mis. _kotak_did dari admin-ajax). Kita simpan name=value saja.
const jar = new Map();

// Gabungkan request GET yang sama secara bersamaan supaya tidak dobel
// menghajar situs sumber (dan tidak memicu blokir Cloudflare).
const inflight = new Map();

function storeCookies(res) {
  try {
    const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const c of list) {
      const pair = c.split(';')[0];
      const i = pair.indexOf('=');
      if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
  } catch { /* abaikan */ }
}

function cookieHeader() {
  if (!jar.size) return null;
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

// Cookie dari Worker relay datang sebagai header JSON x-relay-set-cookie.
function storeRelayCookies(res) {
  try {
    const raw = res.headers.get('x-relay-set-cookie');
    if (!raw) return;
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return;
    for (const c of list) {
      const pair = String(c).split(';')[0];
      const i = pair.indexOf('=');
      if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
  } catch { /* abaikan */ }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function throttle() {
  const wait = lastRequestAt + SITE.throttleMs - Date.now();
  if (wait > 0) await sleep(wait);
  lastRequestAt = Date.now();
}

class HttpError extends Error {
  constructor(message, { status = 502, url, cause, upstreamStatus = null } = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.url = url;
    this.cause = cause;
    this.upstreamStatus = upstreamStatus;
  }
}

// ---------- SSRF guard ----------
// Semua URL yang akan di-fetch wajib lolos allowlist ini:
//  - origin persis sama dengan BASE_URL (situs sumber)
//  - subdomain *.hidoristream.online (situs utama: v10, i0, i2, dst.) via HTTPS
//  - subdomain *.hidoristream.my.id (stream embed, ayokunjungi, dst.) via HTTPS
// URL liar dari HTML sumber (mis. http://169.254.169.254/...) ditolak di sini,
// termasuk target redirect mana pun.
function assertAllowedUrl(rawUrl) {
  let u;
  let base;
  try {
    u = rawUrl instanceof URL ? rawUrl : new URL(String(rawUrl));
    base = new URL(SITE.baseUrl);
  } catch {
    throw new HttpError('URL tidak valid', { status: 400, url: String(rawUrl) });
  }
  if (u.username || u.password) {
    throw new HttpError('URL dengan kredensial tidak diizinkan', { status: 403, url: u.toString() });
  }
  if (!['http:', 'https:'].includes(u.protocol)) {
    throw new HttpError(`Protokol tidak diizinkan: ${u.protocol}`, { status: 403, url: u.toString() });
  }

  const host = u.hostname.toLowerCase();
  const baseHost = base.hostname.toLowerCase();

  // Origin yang persis sama dengan BASE_URL (termasuk port kustom saat tes lokal)
  if (host === baseHost && u.port === base.port) return u;

  const suffixes = SITE.allowedHostSuffixes || [];
  const inFamily = suffixes.some((s) => {
    const suffix = String(s).toLowerCase().replace(/^\./, '');
    return host === suffix || host.endsWith(`.${suffix}`);
  });

  if (inFamily && u.protocol === 'https:') return u;

  throw new HttpError(`URL di luar domain yang diizinkan: ${host}`, {
    status: 403,
    url: u.toString(),
  });
}

function resolveUrl(pathOrUrl) {
  const raw = String(pathOrUrl || '');
  if (/^https?:\/\//i.test(raw)) return assertAllowedUrl(raw).toString();
  if (raw.startsWith('//')) return assertAllowedUrl(new URL(raw, SITE.baseUrl)).toString();
  return `${SITE.baseUrl.replace(/\/$/, '')}/${raw.replace(/^\//, '')}`;
}

async function readBodyLimited(res, urlForError) {
  const limit = SITE.maxResponseBytes > 0 ? SITE.maxResponseBytes : 15 * 1024 * 1024;
  if (!res.body || typeof res.body.getReader !== 'function') {
    const text = await res.text().catch(() => '');
    if (Buffer.byteLength(text, 'utf8') > limit) {
      throw new HttpError('Respons situs sumber terlalu besar', { status: 502, url: urlForError });
    }
    return text;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        try { await reader.cancel(); } catch { /* abaikan */ }
        throw new HttpError('Respons situs sumber terlalu besar', { status: 502, url: urlForError });
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    try { reader.releaseLock(); } catch { /* abaikan */ }
  }
  return Buffer.concat(chunks).toString('utf8');
}

// ---------- proxy keluar opsional ----------
// Bila SOURCE_PROXY_URL diisi (mis. proxy HTTP di VPS/proxy residensial),
// semua fetch ke situs sumber lewat sana. Ini jalur perbaikan utama saat
// IP datacenter (Vercel) diblokir Cloudflare dengan 403: yang terlihat
// server sumber adalah IP proxy, bukan IP datacenter.
let proxyDispatcher;
let proxyTried = false;
function getProxyDispatcher() {
  if (proxyTried) return proxyDispatcher || null;
  proxyTried = true;
  const proxyUrl = process.env.SOURCE_PROXY_URL || process.env.HTTPS_PROXY || process.env.HTTP_PROXY;
  if (!proxyUrl) return null;
  try {
    const { ProxyAgent } = require('undici');
    proxyDispatcher = new ProxyAgent(proxyUrl);
  } catch {
    proxyDispatcher = null;
  }
  return proxyDispatcher || null;
}

// ---------- relay Cloudflare Worker opsional ----------
// Alternatif gratis tanpa proxy/VPS berbayar: RELAY_URL = URL Worker
// (mis. https://kotak-relay.<akun>.workers.dev) + RELAY_TOKEN yang sama
// dengan secret Worker. Aktif hanya bila keduanya diisi.
let relayConfig = false;
function getRelayConfig() {
  if (relayConfig !== false) return relayConfig;
  const base = String(process.env.RELAY_URL || '').replace(/\/$/, '');
  const token = String(process.env.RELAY_TOKEN || '');
  relayConfig = base && token ? { base, token } : null;
  return relayConfig;
}

// Header client-hints yang konsisten dengan User-Agent Chrome yang dipakai,
// supaya permukaan header kita menyerupai satu browser yang sama terus.
function secChHeaders(ua) {
  const m = String(ua || '').match(/Chrome\/(\d+)/);
  if (!m) return {};
  const v = m[1];
  const platform = /Windows/.test(ua) ? '"Windows"'
    : /Macintosh|Mac OS/.test(ua) ? '"macOS"'
    : /Android/.test(ua) ? '"Android"'
    : /Linux/.test(ua) ? '"Linux"'
    : '"Windows"';
  return {
    'Sec-CH-UA': `"Chromium";v="${v}", "Google Chrome";v="${v}", "Not-A.Brand";v="99"`,
    'Sec-CH-UA-Mobile': /Mobile|Android/.test(ua) ? '?1' : '?0',
    'Sec-CH-UA-Platform': platform,
  };
}

const RETRYABLE_STATUS = new Set([403, 408, 429, 500, 502, 503, 504]);

function mapUpstreamStatus(upstream) {
  if (upstream === 404) return 404;
  // 401 dari relay = token salah antara aplikasi & Worker (bukan upstream).
  if (upstream === 401) return 503;
  if (upstream === 403 || upstream === 429) return 503;
  return 502;
}

// Satu kali percobaan HTTP. Tidak melempar untuk status HTTP apa pun,
// hanya untuk error jaringan/timeout/guard.
// Redirect diikuti manual (maks 5) dan SETIAP tujuan redirect divalidasi
// ke allowlist yang sama, supaya server sumber tidak bisa mengarahkan
// kita ke alamat internal (SSRF via redirect).
async function attemptOnce(initialUrl, { method, body, contentType, referer, headers, timeoutMs }) {
  assertAllowedUrl(initialUrl);
  await throttle();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let currentUrl = String(initialUrl);
  let currentMethod = String(method || 'GET').toUpperCase();
  let currentBody = body;
  let currentContentType = contentType;
  try {
    for (let redirects = 0; ; redirects++) {
      // Sec-Fetch-* sesuai jenis request: navigasi dokumen untuk halaman HTML,
      // sisanya subresource/ajax. Site dihitung dari asal Referer.
      const isNavigation =
        currentMethod === 'GET' && String(headers.Accept || '').includes('text/html');
      let fetchSite = 'cross-site';
      try {
        if (referer && new URL(referer).host === new URL(currentUrl).host) fetchSite = 'same-origin';
      } catch { /* biarkan cross-site */ }
      const hdrs = {
        'User-Agent': SITE.userAgent,
        'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
        'Accept-Encoding': 'gzip, deflate, br',
        ...secChHeaders(SITE.userAgent),
        ...(isNavigation
          ? {
              'Upgrade-Insecure-Requests': '1',
              'Sec-Fetch-Dest': 'document',
              'Sec-Fetch-Mode': 'navigate',
              'Sec-Fetch-Site': fetchSite,
              'Sec-Fetch-User': '?1',
            }
          : {
              'Sec-Fetch-Dest': 'empty',
              'Sec-Fetch-Mode': currentMethod === 'POST' ? 'cors' : 'no-cors',
              'Sec-Fetch-Site': fetchSite,
            }),
        Referer: referer,
        ...headers,
      };
      if (currentContentType) hdrs['Content-Type'] = currentContentType;
      const ck = cookieHeader();
      if (ck) hdrs.Cookie = ck;

      const dispatcher = typeof getProxyDispatcher === 'function' ? getProxyDispatcher() : null;
      const relay = getRelayConfig();
      let fetchUrl = currentUrl;
      let fetchHeaders = hdrs;
      let fetchBody = currentMethod === 'GET' || currentMethod === 'HEAD' ? undefined : currentBody;
      if (relay) {
        // Lewat Cloudflare Worker relay (relay/worker.js): URL asli dibawa
        // sebagai query ?url=..., token diverifikasi Worker. Guard allowlist
        // tetap berlaku di sini untuk URL asli sebelum dikirim.
        fetchUrl = `${relay.base}/?url=${encodeURIComponent(currentUrl)}`;
        fetchHeaders = { ...hdrs, 'x-relay-token': relay.token };
      }
      const res = await fetch(fetchUrl, {
        method: currentMethod,
        body: fetchBody,
        signal: controller.signal,
        headers: fetchHeaders,
        redirect: 'manual',
        ...(dispatcher ? { dispatcher } : {}),
      });
      storeRelayCookies(res);
      storeCookies(res);

      const location = res.headers.get('location');
      if ([301, 302, 303, 307, 308].includes(res.status) && location) {
        if (redirects >= 5) {
          try { await res.body?.cancel(); } catch { /* abaikan */ }
          throw new HttpError('Terlalu banyak redirect dari situs sumber', {
            status: 502,
            url: String(initialUrl),
          });
        }
        const nextUrl = new URL(location, currentUrl).toString();
        assertAllowedUrl(nextUrl);
        try { await res.body?.cancel(); } catch { /* abaikan */ }
        if (res.status === 303 || ((res.status === 301 || res.status === 302) && currentMethod === 'POST')) {
          currentMethod = 'GET';
          currentBody = null;
          currentContentType = null;
        }
        currentUrl = nextUrl;
        continue;
      }

      const text = await readBodyLimited(res, currentUrl);
      return {
        status: res.status,
        text,
        headers: res.headers,
        url: currentUrl,
        challenge: res.status === 429 && res.headers.get('x-kotak-challenge') === 'required',
      };
    }
  } finally {
    clearTimeout(timer);
  }
}

// Pemanasan sesi: singgah ke beranda untuk menyegarkan cookie.
// Dipakai di antara percobaan ulang saat Cloudflare menolak kita.
async function warmSession() {
  try {
    await attemptOnce(`${SITE.baseUrl}/`, {
      method: 'GET',
      referer: `${SITE.baseUrl}/`,
      headers: { Accept: 'text/html,application/xhtml+xml' },
      timeoutMs: Math.min(SITE.timeoutMs, 10000),
    });
  } catch { /* abaikan, percobaan berikutnya tetap jalan */ }
}

async function requestWithRetries(pathOrUrl, opts) {
  const {
    method = 'GET',
    body = null,
    contentType = null,
    referer = `${SITE.baseUrl}/`,
    headers = {},
    timeoutMs = SITE.timeoutMs,
    retries = SITE.httpRetries ?? 3,
  } = opts;
  const url = assertAllowedUrl(resolveUrl(pathOrUrl)).toString();
  const maxAttempts = Math.max(1, retries + 1);
  let lastNetworkErr = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    let res;
    try {
      res = await attemptOnce(url, { method, body, contentType, referer, headers, timeoutMs });
    } catch (err) {
      // Error SSRF/ukuran/redirect bukan error jaringan: langsung teruskan,
      // jangan di-retry dan jangan disamarkan jadi 504.
      if (err instanceof HttpError) throw err;
      lastNetworkErr = err;
      if (attempt < maxAttempts - 1) {
        await sleep(Math.min(4000, 600 * 2 ** attempt) + Math.random() * 250);
        await warmSession();
        continue;
      }
      break;
    }

    const isLast = attempt >= maxAttempts - 1;

    // Tantangan Kotak: browsernya redirect ke ?kotak_player_challenge=1
    // lalu mengulang. Kita tiru persis itu.
    if (res.challenge && !isLast) {
      const sep = referer.includes('?') ? '&' : '?';
      try {
        await attemptOnce(`${referer}${sep}kotak_player_challenge=1`, {
          method: 'GET',
          referer,
          headers: {},
          timeoutMs,
        });
      } catch { /* abaikan */ }
      await sleep(300);
      continue;
    }

    if (RETRYABLE_STATUS.has(res.status) && !isLast) {
      await sleep(Math.min(4000, 700 * 2 ** attempt) + Math.random() * 250);
      await warmSession();
      continue;
    }

    if (res.status >= 400) {
      let hint = '';
      if (res.status === 401) {
        hint = ' (relay Cloudflare menolak token — samakan RELAY_TOKEN di aplikasi & Worker)';
      } else if (res.status === 403 || res.status === 429) {
        hint = ' (Cloudflare menolak sesi kami sementara — coba lagi sebentar, atau naikkan THROTTLE_MS)';
      }
      throw new HttpError(`Situs sumber membalas ${res.status}${hint}`, {
        status: mapUpstreamStatus(res.status),
        url,
        upstreamStatus: res.status,
      });
    }

    return { text: res.text, url: res.url || url, status: res.status, headers: res.headers };
  }

  const aborted = lastNetworkErr && lastNetworkErr.name === 'AbortError';
  throw new HttpError(
    aborted ? `Timeout setelah ${timeoutMs}ms` : `Gagal mengambil halaman: ${lastNetworkErr ? lastNetworkErr.message : 'error tidak diketahui'}`,
    { status: 504, url, cause: lastNetworkErr }
  );
}

async function requestText(pathOrUrl, opts = {}) {
  const method = (opts.method || 'GET').toUpperCase();
  if (method === 'GET' && opts.coalesce !== false) {
    const url = resolveUrl(pathOrUrl);
    const key = `GET ${url} ${opts.referer || ''}`;
    const existing = inflight.get(key);
    if (existing) return existing;
    const p = requestWithRetries(pathOrUrl, opts).finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  }
  return requestWithRetries(pathOrUrl, opts);
}

async function fetchHtml(pathOrUrl, opts = {}) {
  const { text, url } = await requestText(pathOrUrl, {
    headers: { Accept: 'text/html,application/xhtml+xml', ...(opts.headers || {}) },
    ...opts,
  });
  return { html: text, url };
}

async function postForm(pathOrUrl, params, opts = {}) {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (Array.isArray(v)) v.forEach((item) => body.append(k, String(item)));
    else body.append(k, String(v));
  }
  return requestText(pathOrUrl, {
    method: 'POST',
    body: body.toString(),
    contentType: 'application/x-www-form-urlencoded; charset=UTF-8',
    headers: { 'X-Requested-With': 'XMLHttpRequest', ...(opts.headers || {}) },
    ...opts,
    coalesce: false,
  });
}

function absoluteUrl(href, base = SITE.baseUrl) {
  if (!href) return null;
  try {
    return new URL(href, base).toString();
  } catch {
    return null;
  }
}

function slugFromHref(href) {
  if (!href) return null;
  const m = String(href).match(/\/anime\/([^/?#]+)\/?(?:[?#].*)?$/);
  return m ? m[1] : null;
}

module.exports = { fetchHtml, postForm, requestText, absoluteUrl, slugFromHref, HttpError, resolveUrl, assertAllowedUrl };
