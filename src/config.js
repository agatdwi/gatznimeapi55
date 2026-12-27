// Muat .env bila ada (lokal). Di Vercel/serverless env asli selalu menang
// karena dotenv tidak menimpa variabel yang sudah terisi.
try {
  require('dotenv').config({ quiet: true });
} catch { /* dotenv tidak ada / .env tidak ditemukan: pakai default di bawah */ }

// Host yang boleh di-fetch (allowlist anti-SSRF).
//  - origin persis BASE_URL selalu boleh
//  - subdomain *.hidoristream.online (situs utama: v10, i0, i2, dst.)
//  - subdomain *.hidoristream.my.id (stream embed, ayokunjungi, dst.)
const DEFAULT_BASE_URL = 'https://v10.hidoristream.online';
const ALLOWED_HOST_SUFFIXES = ['hidoristream.online', 'hidoristream.my.id'];

// Semua pengaturan situs dan route ada di satu tempat.
const SITE = {
  baseUrl: (process.env.BASE_URL || DEFAULT_BASE_URL).replace(/\/$/, ''),
  allowedHostSuffixes: ALLOWED_HOST_SUFFIXES,
  userAgent:
    process.env.SITE_UA ||
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  timeoutMs: Number(process.env.SITE_TIMEOUT_MS || 20000),
  cacheTtlMs: Number(process.env.CACHE_TTL_MS || 10 * 60 * 1000),
  episodeCacheTtlMs: Number(process.env.EPISODE_CACHE_TTL_MS || 5 * 60 * 1000),
  cacheMax: Number(process.env.CACHE_MAX || 300),
  throttleMs: Number(process.env.THROTTLE_MS || 300),
  httpRetries: Number(process.env.HTTP_RETRIES || 3),
  // CORS: '*' = semua origin boleh (default). Batasi di produksi, contoh:
  // CORS_ORIGINS=https://webkamu.com,https://admin.webkamu.com
  corsOrigins: (process.env.CORS_ORIGINS || '*')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  // API key opsional. Bila diisi, semua /api/* wajib header X-API-Key / Bearer.
  apiKey: process.env.API_KEY || '',
  rateLimitPerMin: Number(process.env.RATE_LIMIT_PER_MIN || 120),
  // Batas ukuran respons situs sumber (proteksi dari respons raksasa/DoS).
  maxResponseBytes: Number(process.env.MAX_RESPONSE_BYTES || 15 * 1024 * 1024),
  homePerPage: 20, // Rilisan Terbaru di beranda: 20 per halaman
  catalogPerPage: 30, // /anime/ dan archive filter: 30 per halaman
  genrePerPage: 10, // /genres/<slug>/: 10 per halaman
  searchPerPage: 10, // /?s=: 10 per halaman di sumber
};

// Selector theme "animestream" di v10.hidoristream.online.
const SELECTORS = {
  card: 'article.bs, div.bs, .bsx',
  catalogGrid: '.listupd',
  pagination: '.pagination, .hpage',
  episodeList: '.eplister ul li a',
  mirrors: 'select.mirror option',
  downloads: '.mctnx .soraurlx',
};

const ROUTES = {
  health: '/health',
  home: '/home',
  catalog: '/catalog',
  ongoing: '/ongoing',
  popular: '/popular',
  complete: '/complete',
  schedule: '/schedule',
  genres: '/genres',
  genre: '/genre',
  search: '/search',
  detail: '/detail',
  episode: '/episode',
};

module.exports = { SITE, SELECTORS, ROUTES, DEFAULT_BASE_URL, ALLOWED_HOST_SUFFIXES };
