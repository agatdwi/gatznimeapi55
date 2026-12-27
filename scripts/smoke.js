// Smoke test live: npm run smoke
// Boleh diatur: SMOKE_SLUG=<slug-anime> UNTUK_DETAIL
process.env.THROTTLE_MS = process.env.THROTTLE_MS || '80';

const { scrapeHome } = require('../src/scrape/gtz.home');
const { scrapeCatalog } = require('../src/scrape/gtz.catalog');
const { scrapeDetail, fallbackDetail } = require('../src/scrape/gtz.detail');
const { scrapeEpisode } = require('../src/scrape/gtz.episode');
const { scrapeGenres, scrapeGenre } = require('../src/scrape/gtz.genre');
const { scrapeSearch } = require('../src/scrape/gtz.search');
const { scrapeOngoing } = require('../src/scrape/gtz.ongoing');
const { scrapeComplete } = require('../src/scrape/gtz.complete');
const { scrapePopular } = require('../src/scrape/gtz.popular');
const { scrapeSchedule } = require('../src/scrape/gtz.schedule');

const BASE = 'https://v10.hidoristream.online';
const SERIES_SLUG = process.env.SMOKE_SLUG || 'black-clover-season-2-subtitle-indonesia';
const EP_SLUG = 'black-clover-season-2-episode-1-subtitle-indonesia';

function assert(cond, msg) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!cond) process.exitCode = 1;
}

(async () => {
  // --- HOME ---
  const h1 = await scrapeHome(1, { force: true });
  assert(h1.list.length === 20, `home p1 = 20 item (dapat ${h1.list.length})`);
  assert(
    h1.sections.topRating.length > 0 && h1.sections.popularWeekly.length > 0 && h1.sections.ongoing.length > 0,
    `home sections: topRating=${h1.sections.topRating.length} weekly=${h1.sections.popularWeekly.length} ongoing=${h1.sections.ongoing.length}`
  );
  assert(h1.list[0]?.kind === 'episode' && h1.list[0]?.episodeNumber > 0, `home item pertama episode: ${h1.list[0]?.title?.slice(0, 45)} (ep ${h1.list[0]?.episodeNumber})`);

  const h2 = await scrapeHome(2, { force: true });
  assert(h2.list.length === 20 && h2.list[0].slug !== h1.list[0].slug, `home p2 = 20 item dan BEDA dari p1 (${h2.list[0]?.title?.slice(0, 40)})`);

  // --- KATALOG / ARCHIVE ---
  const c1 = await scrapeCatalog(1, { force: true });
  const c2 = await scrapeCatalog(2, { force: true });
  assert(c1.list.length === 30 && c1.list[0].slug !== c2.list[0].slug, `catalog p1/p2 = 30 item dan beda (next=${c1.nextPage})`);

  const on1 = await scrapeOngoing(1, { force: true });
  assert(on1.list.length === 30, `ongoing p1 = 30 item (first: ${on1.list[0]?.title?.slice(0, 40)})`);

  const co1 = await scrapeComplete(1, { force: true });
  assert(co1.list.length === 30 && co1.list[0].status === 'Completed', `complete p1 = 30 item (${co1.list[0]?.title?.slice(0, 40)})`);

  const po = await scrapePopular(1, { force: true, genre: 'Action' });
  assert(po.list.length === 30 && po.genre?.slug === 'action', `popular Action p1 = 30 item (first: ${po.list[0]?.title?.slice(0, 40)})`);

  // --- GENRE ---
  const gl = await scrapeGenres({ force: true });
  assert(gl.list.length >= 80 && gl.list.some((g) => g.slug === 'action'), `genres list=${gl.list.length} (action -> ${gl.list.find((g) => g.slug === 'action')?.name})`);
  const ga1 = await scrapeGenre('action', 1, { force: true });
  const ga2 = await scrapeGenre('Action', 2, { force: true });
  assert(ga1.list.length === 10 && ga1.totalPages > 1 && ga1.list[0].slug !== ga2.list[0].slug, `genre action p1/p2 = 10 item, beda, totalPages=${ga1.totalPages}`);

  // --- SEARCH (page & per_page sisi API di atas 10 hasil/halaman sumber) ---
  const s1 = await scrapeSearch('one', 1, { force: true, perPage: 10 });
  const s2 = await scrapeSearch('one', 2, { perPage: 10 });
  assert(s1.list.length === 10 && s1.list[0].slug !== s2.list[0].slug && s1.totalItems > 10, `search "one" per_page=10: total=${s1.totalItems}, totalPages=${s1.totalPages}, p1/p2 beda`);
  const se = await scrapeSearch('zzzzqqqxyz', 1, { force: true, perPage: 10 });
  assert(se.list.length === 0 && se.totalItems === 0, `search tanpa hasil = 0 item`);

  // --- DETAIL ---
  const det = await scrapeDetail(`${BASE}/anime/${SERIES_SLUG}/`, { force: true });
  assert(!!det.title && det.episodes.length === 13 && det.rating === 8.9, `detail "${det.title}" episode=${det.episodes.length} rating=${det.rating}`);
  assert(det.firstEpisodeUrl && det.lastEpisodeUrl && det.recommended.length > 0, `detail navigasi+rekomendasi: recommended=${det.recommended.length}`);

  const op = await scrapeDetail(`${BASE}/anime/one-piece-subtitle-indonesia/`, { force: true });
  assert(op.episodes.length >= 60 && op.episodes[0].episode < op.episodes[op.episodes.length - 1].episode, `detail One Piece: eps=${op.episodes.length} (${op.episodes[0].episode}-${op.episodes[op.episodes.length - 1].episode})`);

  const fb = await fallbackDetail(`${BASE}/anime/${SERIES_SLUG}/`, SERIES_SLUG, new Error('simulasi 403'));
  assert(fb.fallback === true && fb.title === det.title, `fallback detail (simulasi 403): "${fb.title}" fallback=${fb.fallback}`);

  // --- JADWAL ---
  const sch = await scrapeSchedule({ force: true });
  const schDays = sch.list.filter((d) => d.items.length);
  assert(schDays.length >= 5, `schedule: ${schDays.length} hari berisi (${schDays.map((d) => d.day).slice(0, 3).join(', ')}…)`);

  // --- SSRF GUARD ---
  const { assertAllowedUrl } = require('../src/lib/http');
  const blocked = (u) => { try { assertAllowedUrl(u); return false; } catch { return true; } };
  assert(
    blocked('http://169.254.169.254/latest/meta-data/') &&
      blocked('https://evil.example/phish') &&
      blocked('https://s13.nontonanimeid.boats/') &&
      !blocked('https://stream.hidoristream.my.id/embed/x') &&
      !blocked(`${BASE}/anime/x/`),
    'SSRF guard: metadata/evil/domain lama ditolak, domain hidoristream boleh'
  );

  // --- EPISODE ---
  const ep = await scrapeEpisode(`${BASE}/${EP_SLUG}/`, { force: true });
  const servers = ep.player.servers;
  assert(
    servers.length >= 3 && servers.every((s) => s.embed || s.directUrl),
    `episode servers=${servers.length}: ${servers.map((s) => `${s.serverName}(${s.type})`).join(', ')}`
  );
  assert(servers.some((s) => s.active), `ada server aktif: ${servers.find((s) => s.active)?.serverName}`);
  assert(ep.navigation.prev === null && ep.navigation.nextEpisode === 2, `navigasi episode 1: prev=null, next=${ep.navigation.nextSlug}`);
  assert(ep.downloads.length > 0, `downloads=${ep.downloads.length} (quality: ${[...new Set(ep.downloads.map((d) => d.quality))].join(', ')})`);
  assert(ep.relatedEpisodes.length >= 1 && ep.recommended.length >= 1, `episode lainnya=${ep.relatedEpisodes.length}, rekomendasi=${ep.recommended.length}`);

  const epr = await scrapeEpisode(`${BASE}/${EP_SLUG}/`, { force: true, resolve: 'all' });
  const direct = epr.player.servers.find((s) => s.directUrl);
  assert(!!direct?.cdn?.master, `resolve direct mirror: ${direct?.cdn?.master || '-'}`);

  console.log(process.exitCode ? '\nADA YANG GAGAL' : '\nSEMUA LULUS');
})().catch((e) => {
  console.error('SMOKE ERROR', e.stack || e);
  process.exit(1);
});
