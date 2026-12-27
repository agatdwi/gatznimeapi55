# Hidoristream Scraper API

API scraper untuk mengambil **data** anime dari `v10.hidoristream.online`
(theme WordPress "animestream") untuk diintegrasikan ke web kamu. Kamu tidak
perlu mengambil video satu-satu: cukup panggil endpoint di bawah, render
`list`-nya, lalu pakai `slug`/`url`-nya untuk halaman detail dan episode.

## Menjalankan

```bash
npm install
cp .env.example .env   # sesuaikan isinya (sudah ada .env default di repo lokal)
npm start          # http://localhost:3000
npm run smoke      # uji live semua alur utama (home, catalog, detail, episode, dll)
```

File `.env` dibaca otomatis (lewat `dotenv`, dimuat di `src/config.js`) dan
sudah masuk `.gitignore` supaya rahasia seperti `API_KEY` tidak ikut ter-commit.
Di Vercel/VPS variabel env asli selalu menang atas file `.env`.

Env opsional: `PORT`, `BASE_URL` (default `https://v10.hidoristream.online`),
`THROTTLE_MS` (jeda antar-request, default 300), `CACHE_TTL_MS` (default 10
menit), `EPISODE_CACHE_TTL_MS` (default 5 menit), `HTTP_RETRIES` (default 3),
`MAX_RESPONSE_BYTES` (default ±15 MB), `SOURCE_PROXY_URL`, `RELAY_URL`,
`RELAY_TOKEN`. Untuk integrasi web ketiga: `CORS_ORIGINS`, `API_KEY`,
`RATE_LIMIT_PER_MIN`, `TRUST_PROXY` — lihat bagian “CORS & keamanan” di bawah.

## Endpoint

Semua balasan berbentuk `{ status, data, meta }`.

| Endpoint | Parameter umum | Isi `data` |
|---|---|---|
| `GET /api/home` | `page` | `list` rilisan terbaru (20/halaman, dari `/` dan `/page/n/`) + `sections` (`topRating`, `popularFall`, `popularWeekly`, `popularMonthly`, `popularAlltime`, `ongoing`, `completeLatest`, `blog`, `latestEpisodes`) |
| `GET /api/catalog` | `page`, `status`, `type`, `sub`, `order`, `genre` | Seluruh katalog `/anime/` per halaman (30/halaman) + filter lengkap form situs |
| `GET /api/ongoing` | `page` | Anime ongoing (`/anime/?status=ongoing`, 30/halaman) |
| `GET /api/complete` | `page` | Anime tamat (`/anime/?status=completed`, 30/halaman) |
| `GET /api/upcoming` | `page` | Segera tayang (`/anime/?status=upcoming`, 30/halaman) |
| `GET /api/popular` | `page`, `genre`, `period` | Populer (`/anime/?order=popular`, 30/halaman) atau 5 terpopuler beranda per `period=weekly|monthly|alltime` |
| `GET /api/schedule` | — | Jadwal rilis per hari (`/schedule/`) |
| `GET /api/genres` | `sort` (`az`) | Daftar semua genre (90) dari form filter `/anime/` |
| `GET /api/genre` | `slug`/`genre`/`name` (wajib), `page` | Anime per genre (`/genres/<slug>/`, 10/halaman, ada `totalPages`) |
| `GET /api/azlists` | `show` (`A`–`Z`, `0-9`, `.`), `page` | Daftar anime A–Z (`/az-lists/`, 10/halaman) |
| `GET /api/search` | `q` (wajib), `page`, `per_page` | Hasil pencarian (`/?s=q`), page/per_page di sisi API |
| `GET /api/detail` | `slug` atau `url` | Detail anime + daftar episode + `taxonomy` (link studio/season/director/cast/genre) |
| `GET /api/episode` | `slug` atau `url`, `server`, `resolve` | Server embed/direct, download, navigasi prev/next, rekomendasi, taksonomi |
| `GET /api/studio/:slug` | `page` | Anime dari satu studio (`/studio/<slug>/`) |
| `GET /api/cast/:slug` | `page` | Anime dari satu cast/seiyuu (`/cast/<slug>/`) |
| `GET /api/director/:slug` | `page` | Anime dari satu sutradara (`/director/<slug>/`) |
| `GET /api/season/:slug` | — | Anime per musim (`/season/<slug>/`, mis. `fall-2026`) |
| `GET /api/blog` | — | Daftar artikel blog (`/blog/`) |
| `GET /api/blog/:slug` | slug/URL | Isi satu artikel blog (teks + `contentHtml`) |

Tambahan umum: `force=1` bypass cache, `legacy=1` mengembalikan bentuk lama
(`data.list`/`data.sections` saja).

Catatan pagination:

- **Home**: 20 item/halaman (`/`, `/page/2/`, ...). `list` bisa berisi item
  episode (`kind: "episode"`) dan sesekali seri/batch (`kind: "series"`).
- **Katalog, ongoing, complete, popular**: 30 seri/halaman. Halaman berikutnya
  lewat `?page=n` (bukan `/anime/page/n/`). Situs hanya punya tombol
  Selanjutnya/Sebelumnya, jadi `totalPages` bernilai `null` — pakai
  `meta.hasNextPage`/`nextPage`.
- **Genre**: 10 seri/halaman, `/genres/<slug>/page/n/`, `totalPages` tersedia.
- **Search**: situs menampilkan 10 hasil/halaman (`/page/n/?s=q`). API tetap
  melayani `page` + `per_page` (default 20): halaman server yang diperlukan
  diambil dan dipotong sesuai permintaan (mis.
  `/api/search?q=one&per_page=20&page=2`). `totalItems`/`totalPages` dihitung dari
  halaman terakhir sumber.

Filter `/api/catalog` (semua opsional, sesuai form filter situs):

```
status   = ongoing | completed | upcoming | hiatus
type     = tv | movie | ova | ona | special | bd | music | live action
sub      = sub | dub | raw
order    = title | titlereverse | update | latest | popular | rating
genre    = slug/nama genre, bisa lebih dari satu (pisahkan koma atau ulangi param)
page     = nomor halaman (30 seri per halaman)
```

Contoh: `/api/catalog?status=completed&type=tv&sub=sub&order=rating&genre=action,shounen&page=1`.
Nilai di luar daftar dijawab `400` dengan pesan yang menyebut nilai yang sah.

**Fitur web lain yang tersedia:**
- **AZ List** `/api/azlists?show=A&page=1` — daftar A–Z (10/halaman, `totalPages` tersedia).
- **Segera Tayang** `/api/upcoming?page=1` — `status=upcoming`, 30/halaman.
- **Popular beranda** `/api/popular?period=weekly|monthly|alltime` — 5 judul terpopuler
  dari widget beranda (bisa difilter `genre=`), atau tanpa `period` untuk archive
  `/anime/?order=popular` 30/halaman.
- **Taksonomi** `/api/studio/<slug>`, `/api/cast/<slug>`, `/api/director/<slug>`
  (masing-masing `page`, 10/halaman untuk cast) dan `/api/season/<slug>`
  (60 judul per musim, markup `.card`). Link siap pakai ada di
  `data.taxonomy` pada hasil detail/episode: `{ studio, season, director, casts[], genres[] }`.
- **Blog** `/api/blog` dan `/api/blog/<slug>` — artikel/berita situs (judul, ringkasan,
  tanggal, penulis, `content` teks dan `contentHtml`).

### Bentuk kartu anime (dipakai semua endpoint list)

Kartu seri (katalog/ongoing/complete/popular/genre/search/rekomendasi/jadwal):

```json
{
  "slug": "black-clover-season-2-subtitle-indonesia",
  "kind": "series",
  "title": "Black Clover Season 2 Subtitle Indonesia",
  "titleEn": null,
  "titleJp": null,
  "url": "https://v10.hidoristream.online/anime/black-clover-season-2-subtitle-indonesia/",
  "image": "https://v10.hidoristream.online/wp-content/uploads/2026/09/...jpg",
  "rating": null,
  "type": "TV",
  "status": "Completed",
  "episodesText": "Completed",
  "episodeCount": null,
  "completed": true,
  "genres": [],
  "seriesId": 31704,
  "seriesTitle": "Black Clover Season 2 Subtitle Indonesia",
  "episodeLabel": null,
  "episodeNumber": null,
  "sub": null
}
```

Kartu rilisan episode (home / “Episode Lainnya”) punya `kind: "episode"`,
`url` ke halaman episode, `seriesTitle` (judul seri), `episodeLabel`
("Episode 12"), dan `episodeNumber` (12).

Detail anime (`/api/detail`) mengembalikan `episodes[]` berbentuk
`{ episode, episodeEnd, title, date, dateText, url }` terurut dari episode
paling awal, serta `seriesId`, `title`, `titleEn`, `titleJp`,
`alternateTitles`, `poster`, `rating`, `type`, `status`, `season`, `aired`,
`duration`, `studio`, `director`, `casts`, `genres`, `synopsis`,
`firstEpisodeUrl`, `lastEpisodeUrl`, `totalEpisodes`, `recommended`.

Episode (`/api/episode`) mengembalikan `player.servers[]` dengan
`{ serverName, label, type: "iframe"|"video", embed, directUrl, host,
active, cdn }`, `downloads[]` (`{ quality, service, url }`), `downloadGroups[]`,
`navigation` (`prev`, `next`, `allEpisodes`, `prevSlug`, `nextSlug`,
`prevEpisode`, `nextEpisode`), `relatedEpisodes[]`, `recommended[]`, `specs`,
`rating`, `genres`, `poster`, `publishedAt`. URL episode bisa diberikan sebagai
slug (`black-clover-season-2-episode-1-subtitle-indonesia`) atau URL penuh.

Untuk film/spesial yang URL-nya tanpa `-episode-N` (mis.
`/virgin-punk-clockwork-girl-subtitle-indonesia/`), kirim URL penuh ke
`/api/episode?url=...`.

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
  `Retry-After` bila lewat. Di belakang reverse proxy (nginx/Cloudflare/Vercel)
  set `TRUST_PROXY=1` supaya IP asli yang dihitung.
- **Header keamanan** — `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`,
  `Permissions-Policy`, HSTS (hanya bila HTTPS), dan `Cache-Control: no-store`
  pada semua respons `/api`.
- **Validasi input** — `page`/`per_page` harus bilangan bulat dalam rentang,
  string dibatasi panjang & karakternya, `sort`/`resolve` divalidasi whitelist,
  slug divalidasi polanya. Input liar → `400`, bukan `500`.
- **Anti-SSRF** — server hanya me-fetch URL yang lolos allowlist: origin
  `BASE_URL`, subdomain `*.hidoristream.online`, dan `*.hidoristream.my.id`
  (HTTPS, untuk stream embed). Ini berlaku juga untuk target redirect
  (maks 5) dan dibatasi ukurannya (`MAX_RESPONSE_BYTES`). URL dari parameter
  pengguna selalu dibangun ulang dari slug, tidak pernah di-fetch apa adanya.

### Ketahanan terhadap perubahan HTML situs sumber

Layout situs bisa berubah sewaktu-waktu; scraper tidak bergantung pada satu
selector saja. Urutan jalur parser kartu: selector utama (`article.bs` /
`div.bs` / `.bsx`) → anchor generik di container yang sama (`.listupd`) →
JSON-LD `ItemList`. Detail punya cadangan: link `-episode-N` generik, lalu
fallback pencarian situs (ditandai `"fallback": true`) bila halaman detail
tetap diblokir. Episode punya cadangan iframe default `#embed_holder` bila
`select.mirror` hilang, serta jalur cadangan link Prev/Next. Jadi selama
struktur dasarnya (link `/anime/...`, `/anime/?...`, `select.mirror`) masih
ada, data tetap terkirim meski class CSS-nya diganti.

## Deploy ke Vercel

Sudah disiapkan: `api/index.js` mengekspor app Express sebagai fungsi
serverless, dan `vercel.json` me-rewrite semua route ke sana
(`maxDuration` 60 detik, folder dashboard ikut terbawa).

Langkah:

1. Push repo ini ke GitHub, lalu **Add New Project** di Vercel → pilih repo.
   Framework preset: **Other**. Build command & output directory: kosongkan.
2. Di **Settings → Environment Variables**, isi sesuai kebutuhan:
   `CORS_ORIGINS`, `API_KEY`, `TRUST_PROXY=1`, `THROTTLE_MS=100`,
   `HTTP_RETRIES=2`, `RATE_LIMIT_PER_MIN`,
   `BASE_URL=https://v10.hidoristream.online`.
3. Deploy. Dashboard tersedia di `/`, API di `/api/...`, health di `/health`.

Perbedaan di serverless yang perlu diketahui:

- Cache, cookie jar, dan penghitung rate-limit hidup **per instance** dan
  hilang saat cold start — halaman yang sama bisa di-scrape ulang di instance
  baru. Di server biasa (VPS/`npm start`) semuanya menetap selama proses hidup.
- Detail seri dengan banyak episode (mis. One Piece 70 episode di daftar) tetap
  cepat karena satu halaman detail sudah berisi seluruh daftar episode.
- IP Vercel adalah IP datacenter: Cloudflare situs sumber lebih mudah
  menantangnya dibanding IP rumahan. Naikkan `THROTTLE_MS` bila sering kena
  403, dan andalkan cache + fallback detail yang sudah ada.
- **Kena 403 di Vercel?** Bedakan dari pesannya:
  - `Situs sumber membalas 403 (Cloudflare...)` (status API 503) → IP
    datacenter diblokir Cloudflare. Perbaikannya: pakai relay Cloudflare Worker
    (di bawah) atau isi `SOURCE_PROXY_URL` dengan proxy HTTP milikmu.
  - `URL di luar domain yang diizinkan: <host>` (status 403) → env `BASE_URL`
    di Vercel salah (mis. terisi domain deploy sendiri/localhost). Harus
    `https://v10.hidoristream.online`.
  - Halaman HTML milik Vercel (bukan JSON) → Deployment Protection/domain
    belum benar di project Vercel-nya.

### Relay gratis via Cloudflare Worker (bila tidak punya proxy)

Bila IP Vercel/datacenter diblokir Cloudflare (403) dan kamu tidak punya
proxy/VPS, selaikan request lewat **Cloudflare Worker** gratis
(`relay/worker.js`): Worker yang mengambil halaman sumber, aplikasi tetap
tidak berubah selain dua env.

Deploy sekali (dashboard, tanpa install apa pun):

1. cloudflare.com → menu kiri **Compute → Workers & Pages** (di sebagian akun
   **Build → Compute & AI → Workers & Pages**) → **Create application** →
   **Create Worker** → beri nama (mis. `hido-relay`) → **Deploy**.
2. **Edit code** → tempel isi `relay/worker.js` → **Deploy**.
3. **Settings → Variables → Add variable**: `RELAY_TOKEN` = token rahasia
   pilihanmu (secret).
4. Catat URL Worker-nya (mis. `https://hido-relay.<subdomain>.workers.dev`).

Lalu di env aplikasi (lokal/Vercel) isi:

```
RELAY_URL=https://hido-relay.<subdomain>.workers.dev
RELAY_TOKEN=<token yang sama>
```

Relay menolak domain selain `*.hidoristream.online` dan `*.hidoristream.my.id`,
jadi ia bukan proxy terbuka untuk umum. Plan gratis Cloudflare Workers:
100.000 request/hari, tanpa kartu kredit. Alternatif via CLI ada di
`relay/package.json` (`npm run deploy`).

### Soal "terdeteksi nge-scrape" oleh situs sumber

Tidak ada pengaturan yang membuat scraper **100% tidak terdeteksi** — server
tujuan selalu bisa mengenali pola dari alamat IP, sidik jari TLS/HTTP client,
kelengkapan header, dan perilaku request. Yang bisa (dan sudah) dilakukan di
sini adalah membuatnya berperilaku seperti pengunjung yang sopan dan konsisten,
bukan menyamara sebagai browser:

- User-Agent browser yang sama terus pada satu proses, `Referer` beranda,
  cookie sesi yang dipertahankan antar-request, pemanasan sesi saat ditolak.
- Jeda antar-request (`THROTTLE_MS`, default 300ms), cache 10 menit /
  episode 5 menit, dan penggabungan request GET yang sama — situs sumber
  tidak dihajar berulang untuk data yang sama. Jangan panggil `force=1`
  berulang-ulang dari web kamu.
- Retry dengan backoff hanya saat ditolak sesaat (403/429/5xx).

Library "bypass Cloudflare 403" di npm/GitHub (`cloudscraper`, `hooman`,
`nathcf`, `FlareSolverr`, `wreq-js`, dll.) tidak menyelesaikan blokir berbasis
IP datacenter: `cloudscraper`/`hooman` hanya untuk challenge JS lama,
`FlareSolverr`/stealth browser butuh Chromium + Docker (tidak bisa di Vercel),
dan `wreq-js`/`curl-impersonate` hanya mengubah sidik jari TLS, bukan IP.
Karena dari IP rumahan `fetch` Node biasa saja sudah mendapat 200, penyebab 403
di Vercel adalah reputasi IP — itulah sebabnya relay/proxy di atas adalah
perbaikan yang benar. Untuk volume besar jangka panjang, pertimbangkan
izin/API resmi pemilik situs atau sumber data berlisensi.

## Alur integrasi di web kamu

1. **Beranda** — `GET /api/home?page=1` (lalu `page=2`, dst. sampai
   `meta.hasNextPage` false). Item `kind: "episode"` link ke halaman tonton;
   `kind: "series"` link ke detail.
2. **Katalog** — `GET /api/catalog?page=1` (30 seri/halaman, cek
   `meta.hasNextPage`).
3. **Detail** — `GET /api/detail?slug=<slug-dari-kartu>` → ambil `episodes[]`
   (sudah terurut episode 1 dst.).
4. **Halaman nonton** — `GET /api/episode?slug=<slug-episode>` →
   pakai `data.player.servers[].embed` sebagai `src` iframe (atau
   `directUrl` untuk server `<video>` mp4), dan tombol ganti server =
   daftar `player.servers[]` itu sendiri. Prev/Next episode ada di
   `data.navigation`.
5. **Download** — `data.downloads[]` (`quality`, `service`, `url`).

Contoh slug detail & episode (Black Clover Season 2):

```
/api/detail?slug=black-clover-season-2-subtitle-indonesia
/api/episode?slug=black-clover-season-2-episode-1-subtitle-indonesia
/api/episode?url=https://v10.hidoristream.online/black-clover-season-2-episode-1-subtitle-indonesia/
```

### `resolve=active|all` (opsional)

Situs memakai player embed ter-obfuscate dengan API terenkripsi di
`stream.hidoristream.my.id`. Scraper tetap mencoba mencari URL video langsung
(`.m3u8`/`.mp4`) di HTML embed sebagai usaha terbaik (`cdns` bisa `null`).
Untuk server bertipe `video` (`directUrl`), `resolve` selalu berhasil mengisi
`cdn.master` (mp4). Bila butuh streaming langsung, pakai `embed` (iframe) atau
`directUrl` — keduanya sudah tersedia tanpa `resolve`.

## Catatan penting (sumber kebenaran perilaku situs)

- **Home** (`/` dan `/page/n/`): 20 item “Rilisan Terbaru” per halaman.
  Kebanyakan item adalah post episode di root (mis.
  `/end-black-clover-season-2-episode-13-subtitle-indonesia/` → `kind: "episode"`,
  `seriesTitle` = judul seri, `episodeLabel` = "Episode 13"); sebagian adalah
  post seri `/anime/...`. Sidebar: `Anime Populer` weekly/monthly/alltime
  (`.wpop-*`), `Anime Ongoing (Airing)` (`.ongoingseries`), dan section
  “Anime Complete Terbaru!” (listupd kedua).
- **Katalog** = `/anime/?page=n` (bentuk `/anime/page/n/` mengembalikan
  halaman 1 juga). Filter situs: `?status=ongoing|completed|upcoming|hiatus`,
  `?type=tv|movie|ova|...`, `?sub=sub|dub|raw`,
  `?order=popular|rating|update|latest|title`, `?genre[]=<slug>`.
  Halaman =
  `30` kartu seri.
- **Genre**: situs tidak punya halaman daftar `/genres/` (404). Daftar 90
  genre diambil dari checkbox `genre[]` di form filter `/anime/`. Halaman genre
  ada di `/genres/<slug>/` dan `/genres/<slug>/page/<n>/` (10/halaman,
  `.pagination` berisi nomor halaman sampai terakhir).
- **Detail**: `/anime/<slug>-subtitle-indonesia/`. Daftar episode ada di
  `.eplister ul li a` (di HTML urut terbaru dulu; API mengurutkan dari episode
  paling awal). Tidak ada loadmore episode. `seriesId` dari
  `.bookmark[data-id]`. Film/spesial juga punya halaman player di root tanpa
  `-episode-N`.
- **Episode**: URL di root `/<slug>-episode-N-subtitle-indonesia/`. Daftar
  server ada di `<select class="mirror">` dengan `value` = base64 dari potongan
  HTML (`<iframe src=...>` atau `<video><source src=...mp4>`); label server =
  teks option (mis. `vastads`, `abyss`, `support agar tetap aktif`, `p4m`).
  Server aktif = yang iframe-nya sama dengan `#embed_holder iframe`. Download
  ada di `.mctnx .soraurlx` (grup `strong` = kualitas `720p`/`1080P`, link
  per layanan). Navigasi Prev/Next/Semua Episode di `.naveps .nvs`
  (`.nolink` berarti tidak ada). Tidak ada data skip OP/ED (`skip: null`).
- **Search**: `/?s=<q>`, halaman berikutnya `/page/<n>/?s=<q>`, 10 hasil
  per halaman dengan `.pagination`; tanpa hasil → kode 200 dengan 0 kartu.
- **Referer & Cloudflare**: `src/lib/http.js` mengirim `Referer` beranda,
  User-Agent Chrome konsisten, header `Sec-CH-UA`/`Sec-Fetch-*`, cookie jar,
  dan mengulang otomatis (`HTTP_RETRIES`, default 3) saat situs menolak sesaat
  (403/429/5xx) dengan pemanasan sesi. Bila tetap gagal, pesan errornya menyebut
  status asli dari situs sumber.
- **Cache**: list/detail 10 menit, episode 5 menit (indikator `cached`).
  Pakai `force=1` untuk bypass. Di Vercel cache hidup per instance.

## Struktur kode

```
src/
  app.js               express + static dashboard
  config.js            base URL, allowlist domain, cache, throttle, selector
  lib/http.js          fetch + POST form + cookie jar + retry + guard + relay/proxy
  lib/normalize.js     parser kartu (theme animestream), infobox, pagination, JSON-LD
  lib/embed.js         ekstraksi URL video langsung dari halaman embed (best-effort)
  lib/slug.js          slug/URL <-> target detail/episode
  scrape/gtz.home.js       home /page/n/ + sections (populer/ongoing/complete/blog)
  scrape/gtz.archive.js    helper /anime/?page=&status=&type=&sub=&order=&genre[] + validasi filter
  scrape/gtz.catalog.js    katalog /anime/ (+ filter)
  scrape/gtz.ongoing.js    /anime/?status=ongoing
  scrape/gtz.complete.js   /anime/?status=completed
  scrape/gtz.upcoming.js   /anime/?status=upcoming
  scrape/gtz.popular.js    /anime/?order=popular atau widget beranda per periode
  scrape/gtz.genre.js      daftar genre + /genres/<slug>/page/n/
  scrape/gtz.azlist.js     /az-lists/?show=A&page=n
  scrape/gtz.taxonomy.js   /studio, /cast, /director, /season/<slug>
  scrape/gtz.blog.js       /blog/ + /blog/<slug>/
  scrape/gtz.search.js     /?s= & /page/n/?s= (page/per_page di sisi API)
  scrape/gtz.schedule.js   /schedule/ per hari
  scrape/gtz.detail.js     detail /anime/... + daftar episode + taksonomi + fallback
  scrape/gtz.episode.js    episode + select.mirror base64 + download + nav + taksonomi
  services/ controllers/ route/
scripts/smoke.js       uji live end-to-end
api/index.js            entrypoint Vercel
relay/worker.js         relay Cloudflare Worker (opsional, untuk 403 datacenter)
vercel.json             konfigurasi deploy Vercel
examples/              contoh hasil scrape mentah situs LAMA (arsip, bukan format baru)
```
