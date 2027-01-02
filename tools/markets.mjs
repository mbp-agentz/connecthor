// A stored set of Polymarket's busiest geopolitical markets, so the globe opens with real bets instead of
// waiting for the venues (Polymarket's own feeds are ~4 MB, Kalshi's discovery takes 20 s). The page shows
// it with its time and replaces it as soon as Polymarket answers (index.html: window.__markets, loadPoly).
// The page's own parser runs here, so both always agree. Polymarket only: Kalshi's terms forbid storing
// and passing on its data.
// Runs at :05 and :25 in GitHub Actions (.github/workflows/markets.yml), started by the ticker Worker,
// and writes markets.json to the orphan branch markets-data.
// Usage: node tools/markets.mjs [out.json]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const OUT = process.argv[2] || 'markets.json', KEEP = 150;
const lines = readFileSync(new URL('../index.html', import.meta.url), 'utf8').split('\n');
// one top-level declaration from the page's script: from its first line until it parses
function grab(name) {
  const at = lines.findIndex(l => l.startsWith(`const ${name}=`) || l.startsWith(`function ${name}(`));
  if (at < 0) throw new Error(`index.html has no top-level ${name}`);
  for (let n = 1; n <= 60; n++) {
    const src = lines.slice(at, at + n).join('\n');
    try { new Function(src); return src } catch { /* not complete yet */ }
  }
  throw new Error(`cannot read ${name} from index.html`);
}
const NAMES = ['GAMMA', 'POLY_FEEDS', 'hash', 'parseArr', 'num', 'displayPrice', 'LOCS', 'CONFLICT_RE', 'DEADLINE_RE', 'mkLadder', 'getLocs', 'getLoc', 'getCat', 'parseEvent'];
// several share a line (const GAMMA=…,DATA_API=…), which is fine: the whole line comes along once
const { GAMMA, POLY_FEEDS, parseEvent } = new Function([...new Set(NAMES.map(grab))].join('\n') + '\nreturn {GAMMA,POLY_FEEDS,parseEvent}')();

async function feed(q) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(`${GAMMA}/events?closed=false&active=true&limit=100&order=volume24hr&ascending=false${q ? '&' + q : ''}`,
        { headers: { 'user-agent': 'ConnecTHOR/1.0 (+https://github.com/mbp-agentz/connecthor)' }, signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } catch (e) { if (i >= 2) throw new Error(`Polymarket ${q || 'all'}: ${e.message}`); await new Promise(r => setTimeout(r, 2000 * (i + 1))); }
  }
}
const byId = new Map();
for (const list of await Promise.all(POLY_FEEDS.map(feed))) for (const e of list) if (!byId.has(e.id)) { const m = parseEvent(e); if (m) byId.set(e.id, m); }
const markets = [...byId.values()].sort((a, b) => b.vol24 - a.vol24 || b.volume - a.volume).slice(0, KEEP);
if (markets.length < 30) throw new Error(`only ${markets.length} markets: keeping the last file`);
const out = JSON.stringify({ updated: new Date().toISOString(), markets });
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, out);
console.log(`wrote ${OUT}: ${markets.length} of ${byId.size} markets, ${Math.round(out.length / 1024)} KB`);
