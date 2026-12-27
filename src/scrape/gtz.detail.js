const cheerio = require('cheerio');
const { SITE } = require('../config');
const { fetchHtml, postForm, absoluteUrl } = require('../lib/http');
const { cleanText, findJsonLd, normalizeCards, decodeInlineScripts } = require('../lib/normalize');
const { cacheGet, cacheSet } = require('../lib/cache');

const MAX_LOADMORE_PAGES = Number(process.env.DETAIL_MAX_EPISODE_PAGES || 250);

function parseEpisodeItems($, root) {
  let scope = root ? $(root) : $('body');
  if (!scope.length) scope = $.root();
  const items = [];
  scope.find('a.episode-item').each((_, a) => {
    const href = absoluteUrl($(a).attr('href'));
    const title = cleanText($(a).find('.ep-title').first().text()) || cleanText($(a).attr('title')) || null;
    // Judul bisa "Episode 1077.5" atau gabungan "Episode 775-776":
    // utamakan angka dari judul, fallback dari URL (-episode-<n>/).
    const fromTitle = title && title.match(/Episode\s+([\d.]+)(?:\s*-\s*(\d+))?/i);
    const fromUrl = String(href).match(/-episode-(\d+)\/?$/);
    items.push({
      episode: fromTitle ? Number(fromTitle[1]) : fromUrl ? Number(fromUrl[1]) : null,
      episodeEnd: fromTitle && fromTitle[2] ? Number(fromTitle[2]) : null,
      title,
      date: $(a).find('time.ep-date').first().attr('datetime') || null,
      url: href,
    });
  });
  return items;
}

// Ekstrak objek JSON mulai dari '{' pertama setelah marker,
// menghormati string & escape (isi "posts" sendiri berbentuk JSON string).
function extractBalancedObject(text, marker) {
  const start = text.indexOf(marker);
  if (start < 0) return null;
  const open = text.indexOf('{', start);
  if (open < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (escaped) { escaped = false; continue; }
    if (ch === '\\') { escaped = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(open, i + 1);
    }
  }
  return null;
}

// Konfigurasi LoadMore episode di halaman detail (seri panjang >20 episode):
// script inline misha_scripts_series-js-extra {nonce, posts, total_posts, ...}
function loadmore2Config(html) {
  for (const decoded of decodeInlineScripts(html, 'misha_loadmore_params2')) {
    const obj = extractBalancedObject(decoded, 'misha_loadmore_params2');
    if (!obj) continue;
    try {
      return JSON.parse(obj);
    } catch { /* abaikan */ }
  }
  return null;
}

// Ambil semua episode lewat AJAX loadmore2 sampai habis.
// cfg.posts adalah string JSON query persis dari halaman ("value" atau
// "meta_value" tergantung seri) — pakai apa adanya.
async function fetchAllEpisodesViaLoadmore(cfg, already, { referer = null, maxPages = MAX_LOADMORE_PAGES } = {}) {
  if (!cfg) return [...already];
  const out = [...already];
  const seen = new Set(out.map((e) => e.url));
  const total = Number(cfg.total_posts) || 0;

  for (let page = Number(cfg.current_page) || 1; page <= maxPages; page++) {
    if (total && out.length >= total) break;
    let text;
    try {
      ({ text } = await postForm(cfg.ajaxurl || '/wp-admin/admin-ajax.php', {
        action: 'loadmore2',
        nonce: cfg.nonce || '',
        query: cfg.posts,
        page,
        type: cfg.type || 'anime',
        posts_to_display: cfg.posts_to_display || '20',
        is_large_series: cfg.is_large_series || '',
        total_posts: cfg.total_posts || '',
      }, { referer: referer || undefined }));
    } catch {
      break;
    }
    if (!text || !text.trim() || text.trim() === '0') break;
    const $frag = cheerio.load(text, null, false);
    const items = parseEpisodeItems($frag, 'body');
    const fresh = items.filter((i) => i.url && !seen.has(i.url));
    if (!fresh.length) break;
    fresh.forEach((i) => seen.add(i.url));
    out.push(...fresh);
  }
  return out;
}

function mergeEpisodes(domEpisodes, ldEpisodes) {
  const byUrl = new Map();
  for (const e of ldEpisodes || []) if (e.url) byUrl.set(e.url, e);
  for (const e of domEpisodes) if (e.url) byUrl.set(e.url, e); // DOM menang (ada tanggal)
  return [...byUrl.values()].sort((a, b) => (a.episode || 0) - (b.episode || 0));
}

// --- Cadangan bila halaman detail ditolak Cloudflare (403 setelah retry) ---
// Sumber cadangan: katalog hub situs sendiri (statis, publik) untuk metadata
// dasar + LoadMore episode. Hasilnya ditandai fallback:true supaya jelas
// datanya tidak selengkap halaman detail asli.
let hubCatalogCache = null;
async function fetchHubCatalog() {
  if (hubCatalogCache) return hubCatalogCache;
  const { html } = await fetchHtml('/wp-content/uploads/kotak-hub/catalog.json');
  hubCatalogCache = JSON.parse(html);
  return hubCatalogCache;
}

async function episodeExists(slug, n) {
  try {
    const { requestText } = require('../lib/http');
    await requestText(`/${slug}-episode-${n}/`, { retries: 0, timeoutMs: 12000 });
    return true;
  } catch (e) {
    return e.status !== 404;
  }
}

// Cari episode terakhir dengan binary search (dipakai hanya di jalur fallback,
// saat jumlah episode tidak tercatat di katalog hub, mis. Conan/One Piece).
async function probeTotalEpisodes(slug, cap = 5000) {
  if (!(await episodeExists(slug, 1))) return 0;
  let lo = 1;
  let hi = cap;
  if (await episodeExists(slug, hi)) return hi;
  while (lo < hi) {
    const mid = Math.floor((lo + hi + 1) / 2);
    if (await episodeExists(slug, mid)) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

async function fallbackDetail(url, slug, cause) {
  const catalog = await fetchHubCatalog();
  const row = (catalog.rows || []).find((r) => r[3] === slug);
  if (!row) throw cause;

  const [seriesId, titleJp, titleEn, , imgPath, rating, , , knownCount, year, , genreIdx] = row;
  const genres = (genreIdx || []).map((i) => catalog.g?.[i]).filter(Boolean);
  const poster = imgPath ? `${catalog.ib || ''}${imgPath}${catalog.iq || ''}` : null;

  let episodes = [];
  try {
    // Nonce loadmore sama untuk home & series di situs ini; ambil dari beranda.
    const { html: homeHtml } = await fetchHtml('/');
    let nonce = '';
    for (const decoded of decodeInlineScripts(homeHtml, 'misha_loadmore_params')) {
      nonce = (decoded.match(/"nonce"\s*:\s*"([^"]+)"/) || [])[1] || nonce;
    }
    // LoadMore hanya melayani chunk ke-2 dst (chunk pertama khusus di HTML
    // detail yang sedang diblokir), jadi hasilnya digabung dengan URL
    // episode hasil konstruksi di bawah.
    for (const q of [`{"meta_value":${seriesId},"order":"DESC"}`, `{"value":${seriesId},"order":"DESC"}`]) {
      const got = await fetchAllEpisodesViaLoadmore(
        { ajaxurl: '/wp-admin/admin-ajax.php', nonce, posts: q, current_page: '1', type: 'anime', posts_to_display: '20', total_posts: '0' },
        [],
        { referer: url, maxPages: Number(process.env.DETAIL_FALLBACK_MAX_PAGES || 70) }
      );
      if (got.length > episodes.length) episodes = got;
      if (episodes.length) break;
    }
  } catch { /* lanjut ke konstruksi URL di bawah */ }

  // Lengkapi daftar episode dari pola URL /<slug>-episode-<n>/
  let total = Number(knownCount) || 0;
  if (!total) {
    try { total = await probeTotalEpisodes(slug); } catch { total = 0; }
  }
  if (total > 0) {
    const byNum = new Map(episodes.map((e) => [e.episode, e]));
    const filled = [];
    for (let n = 1; n <= total; n++) {
      filled.push(byNum.get(n) || {
        episode: n,
        episodeEnd: null,
        title: `Episode ${n}`,
        date: null,
        url: `${SITE.baseUrl}/${slug}-episode-${n}/`,
      });
    }
    episodes = filled;
  }

  episodes.sort((a, b) => (a.episode || 0) - (b.episode || 0));
  return {
    source: url,
    scrapedAt: new Date().toISOString(),
    fallback: true,
    fallbackReason: cause.message,
    title: titleJp || titleEn || null,
    titleEn: titleEn || null,
    titleJp: titleJp || null,
    url,
    seriesId,
    cover: poster,
    poster,
    rating: Number(rating) || null,
    genres,
    aired: year ? String(year) : null,
    synopsis: null,
    totalEpisodes: episodes.length || null,
    episodes,
  };
}

async function scrapeDetail(url, { force = false } = {}) {
  const key = `detail:${url}`;
  if (!force) {
    const hit = cacheGet(key);
    // Hasil fallback tidak boleh menimpa/menahan hasil asli; pakai hanya bila segar.
    if (hit && !hit.value.fallback) return { ...hit.value, cached: hit.fresh };
    if (hit?.value.fallback && hit.fresh) return { ...hit.value, cached: true };
  }

  let html;
  let source;
  try {
    ({ html, source } = await fetchHtml(url));
  } catch (err) {
    const slug = (String(url).match(/\/anime\/([^/?#]+)/) || [])[1];
    if (slug && [502, 503, 504].includes(err.status)) {
      try {
        const fb = await fallbackDetail(url, slug, err);
        return { ...fb, cached: false };
      } catch { /* jatuh ke error asli di bawah */ }
    }
    throw err;
  }

  const $ = cheerio.load(html);
  const ld = findJsonLd($, 'TVSeries') || {};

  const details = {};
  $('ul.details-list li').each((_, el) => {
    const rawLabel = cleanText($(el).find('.detail-label, strong').first().text()).replace(/:\s*$/, '');
    const label = rawLabel.toLowerCase().replace(/[^\w]+/g, '_').replace(/^_+|_+$/g, '');
    if (!label) return;
    if (label === 'synonyms') {
      details.synonyms = cleanText($(el).clone().find('strong').remove().end().text());
      return;
    }
    const value = cleanText($(el).clone().children().first().remove().end().text()) || cleanText($(el).text());
    details[label] = value;
  });

  let episodes = parseEpisodeItems($, '.episode-list-items');
  if (!episodes.length) {
    // Cadangan bila markup daftar episode berubah: semua link episode di artikel.
    const generic = [];
    $('article a[href]').each((_, a) => {
      const href = absoluteUrl($(a).attr('href'));
      if (!href || /\/anime\//.test(href) || !/-episode-\d/.test(href)) return;
      const title = cleanText($(a).find('.ep-title').first().text()) || cleanText($(a).attr('title')) || cleanText($(a).text()) || null;
      const fromTitle = title && title.match(/Episode\s+([\d.]+)(?:\s*-\s*(\d+))?/i);
      const fromUrl = href.match(/-episode-(\d+)\/?$/);
      generic.push({
        episode: fromTitle ? Number(fromTitle[1]) : fromUrl ? Number(fromUrl[1]) : null,
        episodeEnd: fromTitle && fromTitle[2] ? Number(fromTitle[2]) : null,
        title,
        date: $(a).find('time').first().attr('datetime') || null,
        url: href,
      });
    });
    // Link pertama/terakhir (.ep-link) ikut terambil — dedupe di mergeEpisodes.
    episodes = generic;
  }
  const lmCfg = loadmore2Config(html);
  const cfgTotal = lmCfg ? Number(lmCfg.total_posts) || 0 : 0;
  if (lmCfg && cfgTotal > episodes.length) {
    episodes = await fetchAllEpisodesViaLoadmore(lmCfg, episodes, { referer: source });
  }
  episodes = mergeEpisodes(episodes, (ld.episode || []).map((e) => ({
    episode: e.episodeNumber ? Number(e.episodeNumber) : null,
    title: e.name || null,
    date: e.datePublished || null,
    url: e.url || null,
  })));

  const quickInfo = cleanText($('.anime-card__quick-info').first().text());
  const firstEp = $('.meta-episode-item.first a.ep-link').first().attr('href');
  const lastEp = $('.meta-episode-item.last a.ep-link').first().attr('href');
  const seriesId =
    Number($('#ka-series-batch').attr('data-series-id')) ||
    Number((($('article').first().attr('id') || '').match(/post-(\d+)/) || [])[1]) ||
    null;
  const batchSummaryRaw = $('#ka-series-batch').attr('data-summary');
  let batch = null;
  if (batchSummaryRaw) {
    try { batch = JSON.parse(batchSummaryRaw); } catch { /* abaikan */ }
  }

  const genreTags = $('.anime-card__genres a.genre-tag').map((_, e) => cleanText($(e).text())).get().filter(Boolean);

  const value = {
    source,
    scrapedAt: new Date().toISOString(),
    seriesId,
    title: cleanText($('.anime-card h1.entry-title').first().text()) || ld.name || null,
    titleEn: $('h1.entry-title span').first().attr('data-title-en') || (Array.isArray(ld.alternateName) ? ld.alternateName[0] : null),
    titleJp: $('h1.entry-title span').first().attr('data-title-jp') || null,
    url: ld.url || source,
    cover: ld.image?.url || absoluteUrl($('.anime-card__sidebar img').first().attr('src')) || null,
    poster: absoluteUrl($('.anime-card__sidebar img').first().attr('src') || $('.anime-card__sidebar img').first().attr('data-src')) || ld.image?.url || null,
    rating: parseFloat(cleanText($('.anime-card__score .value').first().text())) || null,
    type: cleanText($('.anime-card__score .type').first().text()) || null,
    synopsis: cleanText($('.synopsis-prose').first().text()) || ld.description || null,
    trailer: absoluteUrl($('a.trailerbutton').attr('href')) || null,
    genres: genreTags.length ? genreTags : ld.genre || [],
    studio: ld.productionCompany?.name || details.studios || null,
    details,
    quickInfo: quickInfo || null,
    status: cleanText($('.anime-card__quick-info .status-airing, .anime-card__quick-info .status-finish').first().text()) || null,
    season: cleanText($('.anime-card__quick-info .info-item.season').first().text()) || null,
    aired: ld.startDate || details.aired || null,
    ended: ld.endDate || null,
    firstEpisodeUrl: absoluteUrl(firstEp),
    lastEpisodeUrl: absoluteUrl(lastEp),
    totalEpisodes: episodes.length || (ld.numberOfEpisodes ? Number(ld.numberOfEpisodes) : null),
    episodes,
    batch,
    recommended: normalizeCards($, '#recommended-series, .related-series-grid, .related'),
  };

  cacheSet(key, value, SITE.cacheTtlMs, SITE.cacheMax);
  return { ...value, cached: false };
}

module.exports = { scrapeDetail, loadmore2Config, fetchAllEpisodesViaLoadmore, fallbackDetail };
