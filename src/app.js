const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const path = require('path');
const { SITE } = require('./config');

const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);

// ---------- CORS ----------
// Default: terbuka untuk semua origin (enak untuk mulai integrasi).
// Produksi: set CORS_ORIGINS=https://webkamu.com,https://admin.webkamu.com
// Request tanpa Origin / same-origin (dashboard ini sendiri) selalu lolos.
const allowedOrigins = SITE.corsOrigins; // ['*'] atau daftar origin
app.use((req, res, next) => {
  const mw = cors({
    credentials: false,
    methods: ['GET', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-API-Key', 'Authorization'],
    origin(origin, cb) {
      if (!origin) return cb(null, true);
      if (allowedOrigins.includes('*')) return cb(null, true);
      try {
        const reqHost = req.get('host');
        if (reqHost && new URL(origin).host === reqHost) return cb(null, true);
      } catch { /* lanjut ke cek allowlist */ }
      return cb(null, allowedOrigins.includes(origin));
    },
  });
  return mw(req, res, next);
});

// ---------- header keamanan ----------
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  // cross-origin = web lain boleh fetch JSON API ini (fetch/XHR antar-domain)
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  // HSTS hanya bila request memang lewat HTTPS (langsung / di belakang proxy)
  const proto = String(req.get('x-forwarded-proto') || '').split(',')[0].trim();
  if (req.secure || proto === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  }
  next();
});

// ---------- rate limit per IP (khusus /api) ----------
const rateBuckets = new Map();
function rateLimit(req, res, next) {
  const limit = SITE.rateLimitPerMin;
  if (!limit || limit <= 0) return next();
  const key = req.ip || req.socket?.remoteAddress || 'unknown';
  const now = Date.now();
  let bucket = rateBuckets.get(key);
  if (!bucket || now - bucket.startedAt > 60_000) {
    bucket = { startedAt: now, count: 0 };
    rateBuckets.set(key, bucket);
  }
  bucket.count += 1;
  if (bucket.count > limit) {
    res.setHeader('Retry-After', String(Math.max(1, Math.ceil((bucket.startedAt + 60_000 - now) / 1000))));
    return res.status(429).json({ status: false, message: 'Terlalu banyak request dari IP ini. Coba lagi sebentar.' });
  }
  return next();
}

// Bersihkan bucket kedaluwarsa sesekali agar memori tidak menumpuk.
setInterval(() => {
  const now = Date.now();
  for (const [k, b] of rateBuckets) if (now - b.startedAt > 120_000) rateBuckets.delete(k);
}, 60_000).unref();

// ---------- API key opsional ----------
// Aktif bila env API_KEY diisi. Web integrasi mengirim header:
//   X-API-Key: <kunci>   atau   Authorization: Bearer <kunci>
function keysEqual(a, b) {
  // Bandingkan lewat hash agar timing-safe dan panjang kunci tidak bocor.
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function requireApiKey(req, res, next) {
  if (!SITE.apiKey) return next();
  const provided =
    req.get('x-api-key') ||
    (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (provided && keysEqual(provided, SITE.apiKey)) return next();
  return res.status(401).json({ status: false, message: 'API key tidak valid atau belum dikirim (header X-API-Key).' });
}

app.use(express.json({ limit: '64kb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (_req, res) => res.json({ status: true, uptime: process.uptime() }));
// Respons API tidak boleh disimpan cache publik/bersama: berisi token
// .m3u8 berumur pendek dan bergantung pada API key pemanggil.
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
}, rateLimit, requireApiKey, require('./route/gtz.route'));

app.use((_req, res) => res.status(404).json({ status: false, message: 'Route tidak ditemukan' }));

// Error handler terakhir: jangan bocorkan stack trace ke client.
app.use((err, _req, res, _next) => {
  console.error('[api]', err && err.message ? err.message : err);
  res.status(err.status || 500).json({ status: false, message: err.message || 'Terjadi kesalahan pada server' });
});

module.exports = app;
