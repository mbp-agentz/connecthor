// Heimdall's slow channels: official travel warnings and Wikipedia attention, per LOCS country.
// Runs every 3 hours in GitHub Actions (.github/workflows/heimdall.yml) and writes heimdall.json to
// the heimdall-data branch; the page merges it with its own live channels (aircraft, news, odds).
// Sources (official, free, no key): US State Department advisories (RSS), German Foreign Office
// (open data JSON), UK FCDO (GOV.UK content API), Wikimedia pageviews (daily, per article), Google Trends'
// public "trending now" RSS per country (no key; Trends has no free API for keyword history),
// Polymarket bets on internet blackouts, cyberattacks and sabotage (Gamma search, no key) and AWS's
// public health dashboard (regional outages).
// Usage: node tools/heimdall.mjs [out.json] [previous file or URL]
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';

const OUT = process.argv[2] || 'heimdall.json', PREV = process.argv[3] || OUT;
const UA = 'ConnecTHOR-Heimdall/1.0 (+https://github.com/mbp-agentz/connecthor)';
const H = 3600e3, DAY = 24 * H;
const FRESH = 72 * H;   // an advisory change counts as a signal for three days
const WIKI_X = 2;       // yesterday's views at least twice the 4-week median…
const WIKI_MIN = 3000;  // …and enough views that it isn't a rounding blip

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const LOCS = Function('return ' + html.match(/const LOCS=(\{[^\n]*?\});/)[1])();
const COUNTRIES = [...new Set(Object.values(LOCS).map(v => v.c))].filter(c => c !== 'NATO' && c !== 'EU');
const CONFLICT_RE = Function('return ' + html.match(/const CONFLICT_RE=(\/.*?\/i);/)[1])();
// German trends come in German; the feeds' news titles are mostly English elsewhere
const CONFLICT_DE = /\b(krieg|angriff|luftangriff|rakete|milit[äa]r|truppen|invasion|evakuier|waffenruhe|atom)/i;
const TREND_GEOS = ['US', 'GB', 'DE', 'CA', 'AU', 'IN'];
const SPORT_RE = /\b(vs\.?|v|fc|cup|league|match|score|odds|prediction)\b/i;
const TREND_MIN = 1000; // one trend with 1,000+ searches, or two trends, light a country
const SKIP_KEYS = new Set(['bitcoin', 'fed', 'trump']); // not places in a search sense
// Net and cyber channel. Bets: searched by topic, kept when the question names a LOCS place, has real money
// (tiny ones like "another Cloudflare incident", $276, say nothing) and doesn't end within 3 days
const NET_Q = ['internet blackout', 'internet shutdown', 'cyberattack', 'cyber attack', 'hack', 'ransomware', 'sabotage', 'undersea cable', 'power grid', 'blackout'];
const NET_RE = /\b(internet (blackout|shutdown|outage)|blackout|cyber ?attacks?|hack(s|ed|ers?)?|ransomware|sabotage|(undersea|submarine) cables?|power grid)\b/i;
const NET_MIN = 1e4, NET_MOVE = 0.05; // $10K+ volume; lit at a 5-point move in 24h, like the odds channel
// AWS regions in LOCS countries (AWS lists open events by region name)
const AWS_C = { 'N. Virginia': 'USA', Ohio: 'USA', Oregon: 'USA', 'N. California': 'USA', 'Tel Aviv': 'Israel', Frankfurt: 'Germany', London: 'UK', Paris: 'France', Tokyo: 'Japan', Osaka: 'Japan', Seoul: 'South Korea', Mumbai: 'India', Hyderabad: 'India', Taipei: 'Taiwan', Mexico: 'Mexico', Canada: 'Canada', Calgary: 'Canada', 'Sao Paulo': 'Brazil', 'São Paulo': 'Brazil', 'Cape Town': 'South Africa', Sydney: 'Australia', Melbourne: 'Australia' };

// Names per source. w = Wikipedia article, f = GOV.UK travel-advice slug (null: none), i = ISO3 (German
// Foreign Office), us = start of the State Department title. Defaults: the country name itself.
const ISO3 = { USA: 'USA', Ukraine: 'UKR', Russia: 'RUS', China: 'CHN', Taiwan: 'TWN', Iran: 'IRN', Israel: 'ISR', Gaza: 'PSE', Lebanon: 'LBN', Syria: 'SYR', Yemen: 'YEM', Venezuela: 'VEN', 'North Korea': 'PRK', 'South Korea': 'KOR', India: 'IND', Pakistan: 'PAK', Greenland: 'GRL', France: 'FRA', Germany: 'DEU', UK: 'GBR', Japan: 'JPN', Mexico: 'MEX', Canada: 'CAN', Romania: 'ROU', Falklands: 'FLK', 'Saudi Arabia': 'SAU', Qatar: 'QAT', Egypt: 'EGY', Turkey: 'TUR', Brazil: 'BRA', Argentina: 'ARG', Colombia: 'COL', Cuba: 'CUB', Panama: 'PAN', Poland: 'POL', Hungary: 'HUN', Serbia: 'SRB', Sudan: 'SDN', 'DR Congo': 'COD', Ethiopia: 'ETH', Somalia: 'SOM', Philippines: 'PHL', Vietnam: 'VNM', Australia: 'AUS', 'South Africa': 'ZAF', Nigeria: 'NGA' };
const NAMES = {
  USA: { w: 'United States', f: 'usa', us: null }, UK: { w: 'United Kingdom', f: null, us: 'United Kingdom' },
  Gaza: { w: 'Gaza Strip', f: 'the-occupied-palestinian-territories' }, 'DR Congo': { w: 'Democratic Republic of the Congo', f: 'democratic-republic-of-the-congo', us: 'Democratic Republic of the Congo' },
  Falklands: { w: 'Falkland Islands', f: 'falkland-islands', us: 'Falkland Islands' }, Greenland: { f: null },
};
const nameOf = c => ({ w: c, f: c.toLowerCase().replace(/ /g, '-'), us: c, ...(NAMES[c] || {}) });

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function get(url, type = 'json', tries = 2) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
      return type === 'json' ? await r.json() : await r.text();
    } catch (e) { if (i >= tries - 1) throw e; await sleep(1500) }
  }
}
async function pool(items, n, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; try { out[k] = await fn(items[k]) } catch (e) { console.warn(e.message); out[k] = null } } }));
  return out;
}
const strip = s => s.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const DEPART_RE = /ordered departure|authorized departure|leave (the country |immediately|now)|evacuat/i;

// ---- US State Department: one RSS with every country's level ----
async function usAdvisories() {
  const xml = await get('https://travel.state.gov/_res/rss/TAsTWs.xml', 'text'), out = new Map();
  for (const it of xml.split('<item>').slice(1)) {
    const title = strip((it.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || ''), m = title.match(/^(.*?) - Level (\d)/);
    if (!m) continue;
    const desc = strip((it.match(/<description>([\s\S]*?)<\/description>/) || [])[1] || '');
    out.set(m[1].trim(), { level: +m[2], title, date: Date.parse((it.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1] || ''), url: strip((it.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || ''), depart: DEPART_RE.test(desc) });
  }
  return out;
}
// ---- German Foreign Office: one JSON with warning flags per country ----
async function aaWarnings() {
  const d = await get('https://www.auswaertiges-amt.de/opendata/travelwarning'), out = new Map();
  for (const [id, x] of Object.entries(d.response || {})) {
    if (!x || !x.iso3CountryCode) continue;
    const level = x.warning ? 4 : x.partialWarning ? 3 : x.situationWarning || x.situationPartWarning ? 2 : 1;
    out.set(x.iso3CountryCode, { level, date: (x.lastModified || 0) * 1000, title: x.title, url: "https://www.auswaertiges-amt.de/de/ReiseUndSicherheit/reise-und-sicherheitshinweise", id });
  }
  return out;
}
// ---- UK FCDO: one call per country ----
async function fcdo(slug) {
  const d = await get(`https://www.gov.uk/api/content/foreign-travel-advice/${slug}`); if (!d) return null;
  const st = d.details.alert_status || [], ch = (d.details.change_history || [])[0] || {};
  const level = st.some(s => s === 'avoid_all_travel_to_whole_country') ? 4 : st.some(s => s.startsWith('avoid_all_travel')) ? 3 : st.length ? 2 : 1;
  return { level, date: Date.parse(ch.public_timestamp || d.public_updated_at || ''), note: (ch.note || '').trim(), url: `https://www.gov.uk/foreign-travel-advice/${slug}` };
}
// ---- Wikipedia: daily views of the country's article ----
const ymd = t => new Date(t).toISOString().slice(0, 10).replace(/-/g, '');
async function wiki(title, now) {
  const d = await get(`https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/${encodeURIComponent(title.replace(/ /g, '_'))}/daily/${ymd(now - 35 * DAY)}/${ymd(now - DAY)}`);
  const v = ((d && d.items) || []).map(x => x.views); if (v.length < 10) return null;
  const last = v[v.length - 1], base = v.slice(-29, -1).sort((a, b) => a - b), med = base[base.length >> 1] || 1;
  return { title, v: last, med, ratio: +(last / med).toFixed(2), lit: last >= WIKI_MIN && last / med >= WIKI_X, spark: v.slice(-14) };
}

// ---- Google Trends: today's trending searches per country, with the news Google attached ----
const unent = s => s.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
async function trends() {
  const by = new Map(), seen = new Set();
  const feeds = await pool(TREND_GEOS, 3, async geo => [geo, await get(`https://trends.google.com/trending/rss?geo=${geo}`, 'text')]);
  let n = 0;
  for (const f of feeds) {
    if (!f || !f[1]) continue;
    const [geo, xml] = f;
    for (const it of xml.split('<item>').slice(1)) {
      n++;
      const q = unent(strip((it.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '')), traffic = parseInt(((it.match(/<ht:approx_traffic>([\d,]+)/) || [])[1] || '0').replace(/,/g, ''));
      const news = [...it.matchAll(/<ht:news_item_title>([\s\S]*?)<\/ht:news_item_title>/g)].map(m => unent(strip(m[1])));
      const url = unent(strip((it.match(/<ht:news_item_url>([\s\S]*?)<\/ht:news_item_url>/) || [])[1] || ''));
      // the search itself must name the place (news titles alone dragged in China and the UK), it must not
      // be a match ("somalia vs ghana"), and the conflict word sits in the search or in a news title naming the place
      if (SPORT_RE.test(q)) continue;
      const lq = ' ' + q.toLowerCase() + ' ', war = t => CONFLICT_RE.test(t) || CONFLICT_DE.test(t);
      const keys = Object.entries(LOCS).filter(([k]) => !SKIP_KEYS.has(k) && lq.includes(k));
      const cs = new Set(keys.map(([, v]) => v.c).filter(c => war(q) || news.some(t => war(t) && keys.some(([k, v]) => v.c === c && (' ' + t.toLowerCase() + ' ').includes(k)))));
      for (const c of cs) {
        if (!COUNTRIES.includes(c) || seen.has(c + '|' + q.toLowerCase())) continue;
        seen.add(c + '|' + q.toLowerCase());
        if (!by.has(c)) by.set(c, []);
        by.get(c).push({ q, traffic, geo, url, news: news[0] || '' });
      }
    }
  }
  return { by, n, geos: feeds.filter(f => f && f[1]).map(f => f[0]) };
}

// ---- Net and cyber: Polymarket bets per country ----
const KEY_RE = Object.entries(LOCS).filter(([k]) => !SKIP_KEYS.has(k)).map(([k, v]) => [new RegExp('\\b' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i'), v.c]);
async function netBets(now) {
  const seen = new Set(), out = [];
  for (const q of NET_Q) {
    const d = await get(`https://gamma-api.polymarket.com/public-search?q=${encodeURIComponent(q)}&limit_per_type=20&events_status=active`).catch(e => (console.warn('net bets:', e.message), null));
    for (const e of (d && d.events) || []) for (const m of e.markets || []) {
      if (seen.has(m.id) || m.closed || !NET_RE.test(m.question || '')) continue;
      seen.add(m.id);
      const vol = +m.volumeNum || +m.volume || 0, end = Date.parse(m.endDate || '');
      if (vol < NET_MIN || (isFinite(end) && end - now < 3 * DAY)) continue;
      let p = null; try { p = +JSON.parse(m.outcomePrices)[0] } catch { }
      const cs = [...new Set(KEY_RE.filter(([re]) => re.test(m.question)).map(([, c]) => c))].filter(c => COUNTRIES.includes(c));
      out.push({ q: m.question, p, move: +(m.oneDayPriceChange || 0), vol: Math.round(vol), slug: e.slug, cs });
    }
    await sleep(300);
  }
  return out;
}
// ---- AWS public health dashboard: open events (UTF-16 JSON) ----
async function awsEvents() {
  const r = await fetch('https://health.aws.amazon.com/public/currentevents', { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('AWS HTTP ' + r.status);
  const b = new Uint8Array(await r.arrayBuffer()); // UTF-16 with a byte-order mark (big-endian FE FF as of 2026-12)
  const d = JSON.parse(new TextDecoder(b[0] === 0xFE ? 'utf-16be' : b[0] === 0xFF ? 'utf-16le' : 'utf-8').decode(b).replace(/^\uFEFF/, ''));
  return (Array.isArray(d) ? d : []).map(e => ({ t: +e.date * 1000, region: e.region_name || '', status: +e.status || 0, what: e.service_name || '', summary: e.summary || '' }));
}

async function loadPrev() {
  try { return /^https?:/.test(PREV) ? await get(PREV) : existsSync(PREV) ? JSON.parse(readFileSync(PREV, 'utf8')) : null } catch { return null }
}

const trendOf = xs => {
  if (!xs || !xs.length) return null;
  xs.sort((a, b) => b.traffic - a.traffic);
  return { lit: xs.length >= 2 || xs[0].traffic >= TREND_MIN, traffic: xs.reduce((t, x) => t + x.traffic, 0), items: xs.slice(0, 3) };
};

async function main() {
  const now = Date.now(), prev = await loadPrev(), prevBy = new Map(((prev && prev.countries) || []).map(c => [c.country, c]));
  const [us, aa] = await Promise.all([usAdvisories().catch(e => (console.warn(e.message), new Map())), aaWarnings().catch(e => (console.warn(e.message), new Map()))]);
  const uk = new Map((await pool(COUNTRIES, 4, async c => { const f = nameOf(c).f; return f ? [c, await fcdo(f)] : null })).filter(Boolean));
  const wk = new Map(await pool(COUNTRIES, 4, async c => [c, await wiki(nameOf(c).w, now)]));
  const tr = await trends().catch(e => (console.warn('Google Trends:', e.message), { by: new Map(), n: 0, geos: [] }));
  const bets = await netBets(now).catch(e => (console.warn('net bets:', e.message), []));
  const aws = await awsEvents().catch(e => (console.warn('AWS:', e.message), []));
  const out = [];
  for (const c of COUNTRIES) {
    const n = nameOf(c), p = prevBy.get(c), items = [];
    const usA = n.us ? [...us.entries()].find(([k]) => k === n.us || k.startsWith(n.us + ',')) : null;
    if (usA) items.push({ src: 'US', ...usA[1] });
    const aaA = aa.get(ISO3[c]); if (aaA) items.push({ src: 'DE', ...aaA });
    const ukA = uk.get(c); if (ukA) items.push({ src: 'UK', ...ukA });
    // A level raised since the last run is the strongest sign; keep that moment for three days
    for (const it of items) {
      const old = p && (p.official.items || []).find(x => x.src === it.src);
      it.raisedAt = old && it.level > old.level ? now : old && old.raisedAt && now - old.raisedAt < FRESH ? old.raisedAt : null;
      it.fresh = now - it.date < FRESH;
    }
    // counts: a raised level, a fresh departure call, or a fresh update while at level 3+ (FCDO: a security note)
    const hits = items.filter(it => it.raisedAt || (it.fresh && it.depart) || (it.fresh && it.level >= 3 && (it.src !== 'UK' || /strike|attack|conflict|military|security|tension|leave|evacuat|border|missile/i.test(it.note || ''))));
    const strong = items.some(it => it.raisedAt || (it.fresh && it.depart));
    // net and cyber: the country's biggest mover among its blackout/cyber bets, or a fresh AWS outage in a region there
    const nb = bets.filter(b => b.cs.includes(c)).sort((a, b) => Math.abs(b.move) - Math.abs(a.move) || b.vol - a.vol);
    const aw = aws.filter(e => AWS_C[e.region] === c && e.status >= 2 && now - e.t < FRESH);
    const net = nb.length || aw.length ? { lit: (nb.length > 0 && Math.abs(nb[0].move) >= NET_MOVE) || aw.length > 0, bet: nb[0] || null, aws: aw.map(e => `AWS ${e.region}: ${e.what} (${e.summary})`) } : null;
    out.push({ country: c, net, official: { lit: hits.length > 0, strong, why: hits.map(it => it.src + (it.raisedAt ? ' raised to level ' + it.level : it.depart ? ' departure call' : ' updated at level ' + it.level)), items: items.map(({ fresh, ...it }) => it) }, wiki: wk.get(c) || null, trends: trendOf(tr.by.get(c)) });
  }
  mkdirSync(dirname(OUT) || '.', { recursive: true });
  // bets that name no country (CISA directives, "EU blames Russia"…): global context, biggest first
  const netGlobal = bets.filter(b => !b.cs.length).sort((a, b) => b.vol - a.vol).slice(0, 3);
  writeFileSync(OUT, JSON.stringify({ updated: new Date(now).toISOString(), trends: { geos: tr.geos, n: tr.n }, net: { bets: bets.length, global: netGlobal }, countries: out }));
  const lit = out.filter(x => x.official.lit || (x.wiki && x.wiki.lit) || x.trends || x.net);
  console.log(`net bets ${bets.length} (${bets.filter(b => b.cs.length).length} with a country) · AWS events ${aws.length}`);
  console.log(`wrote ${OUT}: ${out.length} countries · US ${us.size} · DE ${aa.size} · UK ${uk.size} · wiki ${[...wk.values()].filter(Boolean).length} · trends ${tr.n} from ${tr.geos.join('/')}`);
  for (const x of lit) console.log(' ', x.country.padEnd(13), x.official.lit ? '🏛️ ' + x.official.why.join(', ') : '', x.wiki && x.wiki.lit ? `📖 ${x.wiki.v} views (${x.wiki.ratio}× median)` : '', x.trends ? `🔎 ${x.trends.lit ? 'LIT ' : ''}${x.trends.items.map(t => `"${t.q}" ${t.traffic}+ ${t.geo}`).join(', ')}` : '', x.net ? `💻 ${x.net.lit ? 'LIT ' : ''}${x.net.bet ? `"${x.net.bet.q}" ${Math.round(x.net.bet.move * 100)} pts, $${x.net.bet.vol}` : ''} ${x.net.aws.join(', ')}` : '');
}
main().catch(e => { console.error(e); process.exit(1) });
