# NontonAnimeID Scraper API

API scraper untuk mengambil **data** anime dari `s13.nontonanimeid.boats`
untuk diintegrasikan ke web kamu. Kamu tidak perlu mengambil video satu-satu:
cukup panggil endpoint di bawah, render `list`-nya, lalu pakai `slug`/`url`-nya
untuk halaman detail dan episode.

## Menjalankan

```bash
npm install
cp .env.example .env   # sesuaikan isinya (sudah ada .env default di repo lokal)
npm start          # http://localhost:3000
npm run smoke      # uji live semua alur utama (home, catalog, detail, episode, CDN)
```

File `.env` dibaca otomatis (lewat `dotenv`, dimuat di `src/config.js`) dan
sudah masuk `.gitignore` supaya rahasia seperti `API_KEY` tidak ikut ter-commit.
Di Vercel/VPS variabel env asli selalu menang atas file `.env`.

Env opsional: `PORT`, `BASE_URL`, `THROTTLE_MS` (jeda antar-request, default 300),
`CACHE_TTL_MS` (default 10 menit), `EPISODE_CACHE_TTL_MS` (default 5 menit),
`HTTP_RETRIES` (default 3), `MAX_RESPONSE_BYTES` (default ±15 MB).
Untuk integrasi web ketiga ada lagi: `CORS_ORIGINS`, `API_KEY`,
`RATE_LIMIT_PER_MIN`, `TRUST_PROXY` — lihat bagian “CORS & keamanan” di bawah.

## Endpoint

Semua balasan berbentuk `{ status, data, meta }`.

| Endpoint | Parameter umum | Isi `data` |
|---|---|---|
| `GET /api/home` | `page` | `list` episode terbaru + `sections` (topRating, popularFall, latestEpisodes) |
| `GET /api/catalog` | `page` | Seluruh katalog `/anime/` per halaman |
| `GET /api/ongoing` | `page`, `per_page` | Anime ongoing (dari `/ongoing-list/`) |
| `GET /api/popular` | `page`, `genre` | Popular per genre (`Action` default; `Comedy`, `Fantasy`, `Isekai`, `Romance`, `School`) |
| `GET /api/complete` | `page`, `per_page` | Anime tamat (disaring dari label "Tamat" di stream home) |
| `GET /api/schedule` | — | Jadwal rilis per hari |
| `GET /api/genres` | `sort` (`az`/`popular`/`ongoing`) | Daftar semua genre + jumlah series |
| `GET /api/genre` | `slug`/`genre`/`name` (wajib), `page` | Anime per genre, 20/halaman |
| `GET /api/search` | `q` (wajib), `page`, `per_page` | Hasil pencarian |
| `GET /api/detail` | `slug` atau `url` | Detail anime + daftar episode |
| `GET /api/episode` | `slug` atau `url`, `server`, `resolve` | Server embed, download, skip OP/ED, rekomendasi |

Tambahan umum: `force=1` bypass cache, `legacy=1` mengembalikan bentuk lama
(`data.list`/`data.sections` saja).

Catatan pagination:

- Home, katalog, ongoing, popular, complete, genre: pakai `page` (dan
  `per_page` bila tersedia di tabel di atas).
- **Search juga pakai `page` + `per_page`**: situs sumber saat ini mengembalikan
  semua hasil dalam satu halaman, jadi API memotongnya (mis.
  `/api/search?q=naruto&per_page=5&page=2`). `meta.totalItems`/`totalPages`
  mencerminkan hasil potongan kita. Kalau kelak situsnya berpaginasi sungguhan,
  halaman server berikutnya diambil dan digabung otomatis.

### Bentuk kartu anime (dipakai semua endpoint list)

```json
{
  "slug": "kyouran-reijou-nia-liston-...",
  "title": "Kyouran Reijou Nia Liston: ...",
  "titleEn": "Nia Liston: The Merciless Maiden",
  "titleJp": "...",
  "url": "https://s13.nontonanimeid.boats/anime/kyouran-.../",
  "image": "https://i0.wp.com/...jpg",
  "rating": 7.3,
  "type": "TV",
  "season": "Fall 2026",
  "episodesText": "12 - Tamat",
  "episodeCount": 12,
  "completed": true,
  "genres": ["Fantasy", "Reincarnation"],
  "synopsis": "...",
  "seriesId": 164797
}
```

## CORS & keamanan (integrasi web ketiga)

Sudah terpasang, tinggal diatur lewat env:

- **CORS** — default semua origin boleh (enak untuk mulai). Produksi batasi:
  `CORS_ORIGINS=https://webkamu.com,https://admin.webkamu.com`
  Dashboard sendiri (same-origin) selalu bisa dibuka. Origin di luar daftar
  tidak mendapat header `Access-Control-Allow-Origin`, jadi browser menolaknya.
- **API key (opsional)** — set `API_KEY=<rahasia>` lalu semua `/api/*` wajib
  mengirim header `X-API-Key: <rahasia>` atau `Authorization: Bearer <rahasia>`.
  Dashboard punya kolom API key di header untuk keperluan ini.
  **Penting:** API key yang dipakai langsung dari JavaScript browser web ketiga
  akan terlihat siapa pun yang membuka devtools. Untuk produksi, panggil API
  ini dari server/proxy web kamu sendiri (server-to-server), bukan dari browser
  pengunjung — atau kosongkan `API_KEY` dan andalkan `CORS_ORIGINS` + rate limit.
- **Rate limit** — `RATE_LIMIT_PER_MIN` (default 120/IP/menit) → `429` +
  `Retry-After` bila lewat. Di belakang reverse proxy (nginx/Cloudflare)
  set `TRUST_PROXY=1` supaya IP asli yang dihitung.
- **Header keamanan** — `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`,
  `Permissions-Policy`, HSTS (hanya bila HTTPS), dan `Cache-Control: no-store`
  pada semua respons `/api` (token `.m3u8` tidak tertahan cache bersama).
- **Validasi input** — `page`/`per_page` harus bilangan bulat dalam rentang,
  string dibatasi panjang & karakternya, `sort`/`resolve` divalidasi whitelist,
  slug divalidasi polanya. Input liar → `400`, bukan `500`.
- **Anti-SSRF** — server hanya me-fetch URL yang lolos allowlist: origin
  `BASE_URL`, subdomain `*.nontonanimeid.boats`, dan host embed/CDN resmi
  `*.kotakanimeid.link` (HTTPS). Ini berlaku juga untuk target redirect
  (maks 5) dan dibatasi ukurannya (`MAX_RESPONSE_BYTES`). URL dari parameter
  pengguna selalu dibangun ulang dari slug, tidak pernah di-fetch apa adanya.

### Ketahanan terhadap perubahan HTML situs sumber

Layout situs bisa berubah sewaktu-waktu; scraper tidak bergantung pada satu
selector saja. Urutan jalur parser kartu: selector utama → anchor generik
`/anime/<slug>/` di area yang sama → generik satu halaman → JSON-LD
`ItemList`. Detail punya cadangan serupa (link episode generik + JSON-LD
`TVSeries` + fallback katalog hub). Episode punya cadangan daftar server dari
konfigurasi `kotakajax` bila markup tab berubah. Jadi selama struktur
dasarnya (link `/anime/...`, JSON-LD, AJAX) masih ada, data tetap terkirim
meski class CSS-nya diganti.

## Deploy ke Vercel

Sudah disiapkan: `api/index.js` mengekspor app Express sebagai fungsi
serverless, dan `vercel.json` me-rewrite semua route ke sana
(`maxDuration` 60 detik, folder dashboard ikut terbawa).

Langkah:

1. Push repo ini ke GitHub, lalu **Add New Project** di Vercel → pilih repo.
   Framework preset: **Other**. Build command & output directory: kosongkan.
2. Di **Settings → Environment Variables**, isi sesuai kebutuhan:
   `CORS_ORIGINS`, `API_KEY`, `TRUST_PROXY=1`, `THROTTLE_MS=100`,
   `HTTP_RETRIES=2`, `RATE_LIMIT_PER_MIN`.
3. Deploy. Dashboard tersedia di `/`, API di `/api/...`, health di `/health`.

Perbedaan di serverless yang perlu diketahui:

- Cache, cookie jar, dan penghitung rate-limit hidup **per instance** dan
  hilang saat cold start — halaman yang sama bisa di-scrape ulang di instance
  baru. Di server biasa (VPS/`npm start`) semuanya menetap selama proses hidup.
- Seri raksasa (mis. Detective Conan 1.000+ episode butuh puluhan request
  LoadMore) bisa mendekati batas 60 detik, terutama di plan dengan batas
  durasi lebih rendah. Untuk beban seperti itu server yang selalu hidup
  (VPS) lebih nyaman; Vercel cocok untuk katalog normal + cache dari web kamu.
- IP Vercel adalah IP datacenter: Cloudflare situs sumber lebih mudah
  menantangnya dibanding IP rumahan. Naikkan `THROTTLE_MS` bila sering kena
  403, dan andalkan cache + fallback detail yang sudah ada.
- **Kena 403 di Vercel?** Bedakan dari pesannya:
  - `Situs sumber membalas 403 (Cloudflare...)` (status API 503) → IP
    datacenter diblokir Cloudflare. Perbaikannya: isi `SOURCE_PROXY_URL`
    dengan proxy HTTP (VPS/proxy residensial kamu) di env Vercel, agar
    request keluar lewat IP tersebut; atau jalankan di server non-serverless.
    Header browser yang lebih lengkap sudah dipasang, tapi reputasi IP
    datacenter tidak bisa ditutup header saja.
  - `URL di luar domain yang diizinkan: <host>` (status 403) → env
    `BASE_URL` di Vercel salah (mis. terisi domain deploy sendiri/localhost).
    Harus `https://s13.nontonanimeid.boats`.
  - Halaman HTML milik Vercel (bukan JSON) → Deployment Protection/domain
    belum benar di project Vercel-nya.

### Relay gratis via Cloudflare Worker (bila tidak punya proxy)

Bila IP Vercel/datacenter diblokir Cloudflare (403) dan kamu tidak punya
proxy/VPS, selaikan request lewat **Cloudflare Worker** gratis
(`relay/worker.js`): Worker yang mengambil halaman sumber, aplikasi tetap
tidak berubah selain dua env.

Deploy sekali (dashboard, tanpa install apa pun):

1. cloudflare.com → **Workers & Pages** → **Create** → **Worker** →
   beri nama (mis. `kotak-relay`) → **Deploy**.
2. Edit kode (kode di `relay/worker.js`) → **Deploy**.
3. **Settings → Variables → Add variable**: `RELAY_TOKEN` = token rahasia
   pilihanmu (secret).
4. Catat URL Worker-nya (mis. `https://kotak-relay.<subdomain>.workers.dev`).

Lalu di env aplikasi (lokal/Vercel) isi:

```
RELAY_URL=https://kotak-relay.<subdomain>.workers.dev
RELAY_TOKEN=<token yang sama>
```

Relay menolak domain selain `*.nontonanimeid.boats` dan
`*.kotakanimeid.link`, jadi ia bukan proxy terbuka untuk umum.
Catatan jujur: Worker gratis berbagi egress Cloudflare — Cloudflare
situs sumber umumnya tidak memblokir lalu lintas dari jaringannya sendiri,
tapi tidak ada jaminan 100%. Plan gratis: 100.000 request/hari, tanpa
kartu kredit. Alternatif via CLI ada di `relay/package.json`
(`npm run deploy`).

### Soal "terdeteksi nge-scrape" oleh situs sumber

Tidak ada pengaturan yang membuat scraper **100% tidak terdeteksi** — server
tujuan selalu bisa mengenali pola dari alamat IP, sidik jari TLS/HTTP client,
kelengkapan header, dan perilaku request. Yang bisa (dan sudah) dilakukan di
sini adalah membuatnya berperilaku seperti pengunjung yang sopan dan konsisten,
bukan menyamar sebagai browser:

- User-Agent browser yang sama terus pada satu proses, `Referer` beranda,
  cookie sesi yang dipertahankan antar-request, pemanasan sesi saat ditolak.
- Jeda antar-request (`THROTTLE_MS`, default 300ms), cache 10 menit /
  episode 5 menit, dan penggabungan request GET yang sama — situs sumber
  tidak dihajar berulang untuk data yang sama. Jangan panggil `force=1`
  berulang-ulang dari web kamu.
- Retry dengan backoff hanya saat ditolak sesaat (403/429/5xx).

Browser automation sungguhan (Playwright/Chromium) secara teknis lebih mirip
browser asli, tapi berat, lambat, tidak cocok di serverless Vercel, dan tetap
terdeteksi lewat IP/perilaku. Untuk volume besar dan stabil jangka panjang,
pertimbangkan izin/API resmi pemilik situs atau sumber data berlisensi.

## Alur integrasi di web kamu

1. **Beranda** — `GET /api/home?page=1` (beserta `page=2`, dst. untuk pagination).
2. **Katalog** — `GET /api/catalog?page=1` s.d. `meta.totalPages` (195 halaman × 20).
3. **Detail** — `GET /api/detail?slug=<slug-dari-kartu>` → ambil `episodes[]`.
4. **Halaman nonton** — `GET /api/episode?slug=<slug-episode>` →
   pakai `data.player.servers[].embed` sebagai `src` iframe, dan
   tombol ganti server = daftar `servers[]` itu sendiri.
5. **CDN langsung (opsional)** — tambahkan `&resolve=active` (atau `all`) →
   tiap server dapat `cdn.master` (`.m3u8`) + `cdn.variants[]` (480p/720p/1080p)
   untuk player HLS native di web kamu.
   Data skip OP/ED ada di `data.skip.segments` (`op`/`ed`/`recap`:
   `{start, end}` dalam detik) untuk tombol Skip dan auto-next episode
   dari `data.navigation.next`. Tombol Prev/Next juga tersedia di
   `data.navigation.prev`/`next` (URL), plus `prevSlug`/`nextSlug` dan
   `prevEpisode`/`nextEpisode` — `null` di episode pertama/terakhir.

Contoh slug episode:
`/api/episode?slug=kyouran-reijou-nia-liston-byoujaku-reijou-ni-tensei-shita-kamigoroshi-no-bujin-no-karei-naru-musouroku-episode-1`

## Catatan penting (sumber kebenaran perilaku situs)

- **Home per halaman**: 20 item/halaman. Halaman 2+ diambil lewat AJAX
  `action=loadmore` (offset + `displayed_posts[]`), sama seperti tombol
  "Load More" situsnya. **Jangan** pakai `/page/2/` — isinya sama dengan halaman 1.
- **Katalog**: halaman 1 = `/anime/`, halaman n = `/anime/page/n/` (20/halaman).
- **Halaman `/anime/...` butuh `Referer` dari beranda**, kalau tidak Cloudflare
  menjawab 403. `src/lib/http.js` sudah mengirimnya otomatis, dan bila situs
  menolak sesaat (403/429/5xx) request diulang otomatis sampai `HTTP_RETRIES`
  kali (default 3) dengan pemanasan sesi — tidak langsung 502. Bila tetap
  gagal, pesan errornya menyebut status asli dari situs sumber.
- **Detail seri panjang**: daftar episode di HTML hanya 20 terbaru. Sisanya
  diambil otomatis lewat AJAX `loadmore2`, jadi `episodes[]` selalu lengkap
  (termasuk title gabungan seperti `Episode 775-776` → `episodeEnd`).
- **Detail cadangan**: bila halaman detail tetap diblokir setelah retry,
  API menjawab dari katalog hub situs + daftar episode hasil konstruksi
  LoadMore/pola URL, ditandai `"fallback": true`. Data ini tidak selengkap
  halaman asli (sinopsis bisa kosong), tapi web kamu tidak ikut 502.
- **Server video** di-load lewat AJAX `action=player_ajax`
  (`post`, `nume`, `serverName`, `nonce` dari halaman episode).
  Scraper menembaknya otomatis dan mengembalikan iframe embed per server.
- **Token CDN `.m3u8` punya masa berlaku** (`cdn.expiryEpoch` di hasil resolve).
  Jangan simpan permanen; panggil ulang endpoint episode dengan `resolve=active`
  saat pengguna menonton.
- Hasil di-cache (list/detail 10 menit, episode 5 menit) supaya web kamu tetap
  cepat dan tidak menghajar situs sumber. Pakai `force=1` untuk bypass.

## Struktur kode

```
src/
  app.js               express + static dashboard
  config.js            base URL, cache, throttle, selector
  lib/http.js          fetch + POST form + cookie jar + retry challenge
  lib/normalize.js     parser kartu (4 bentuk kartu situs), pagination, JSON-LD
  lib/embed.js         decode halaman embed (base64+XOR) -> sumber .m3u8
  lib/slug.js          slug/URL <-> target detail/episode
  scrape/gtz.home.js       home + LoadMore AJAX (chunk 20-an)
  scrape/gtz.catalog.js    katalog /anime/page/n/
  scrape/gtz.detail.js     detail + daftar episode
  scrape/gtz.episode.js    episode + server AJAX + download + skip
  scrape/gtz.search.js     pencarian page/per_page (gabung halaman server bila ada)
  scrape/gtz.ongoing.js    /ongoing-list/
  scrape/gtz.popular.js    /popular-series/ per tab genre
  scrape/gtz.complete.js   saringan "Tamat" dari stream home
  scrape/gtz.schedule.js   /jadwal-rilis/ per hari
  services/ controllers/ route/
scripts/smoke.js       uji live end-to-end
examples/              contoh hasil scrape mentah (Episode 1 Nia Liston)
```
