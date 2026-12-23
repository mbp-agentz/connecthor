# ⚡ ConnecTHOR

Pentagon Pizza Index + geopolitical prediction-market intel on a 3D globe, in a single static `index.html`. Inspired by [PizzINT](https://www.pizzint.watch/).

**Live: https://connecthor.org**

## Features

- **🍕 Pentagon Pizza Watch** - "Popular Times"-style busyness charts for pizza shops near the Pentagon, each scored against its usual level for that hour (QUIET / NOMINAL / BUSY / SPIKE)
- **DOUGHCON level** - a DEFCON-style 5→1 alert level driven by the combined pizza index, with a 24-hour history sparkline
- **📉 Nothing Ever Happens Index** - 0-100 tension score from the volume-weighted odds of conflict/escalation markets (ceasefire markets inverted), with the top driving markets
- **Interactive 3D Globe** - Polymarket markets, Pentagon beacon whose pulse speeds up with DOUGHCON, pizza shops, arcs to hotspots
- **Intel Feed** - live world news (BBC, NYT, Al Jazeera, NPR, Guardian via RSS) tagged MILITARY / DIPLOMACY / ECONOMY, plus a breaking ticker
- **Markets tab** - live Polymarket odds streamed in real time, 24h change and volume
- **Flow tab** - real Polymarket trades with a whale filter; whale trades arc across the globe
- **Hotspots tab** - countries ranked by escalation odds × money at stake, with the top market for each; top hotspots are labelled on the globe
- **Linked intel** - headlines that mention a country link to that country's busiest market
- **✈ Military aircraft** - live positions of military aircraft broadcasting ADS-B ([adsb.lol](https://adsb.lol), free community data, with adsb.fi as backup; needs the Cloudflare `/api` proxy; many military flights don't broadcast, so it's a partial picture)
- **Layer toggles** - switch markets, connections, trades, pizza shops and aircraft on/off (remembered per browser)
- **🌗 Globe view** - night lights, daylight (Blue Marble), or **live sun**: the real day/night line for right now, updated every minute
- **Kalshi** - geopolitical series found by tag (Iran, International, International elections), whale trades in Flow, 7-day price chart per market (needs the Cloudflare proxy)
- **News coverage gauge** - share of world news about military conflict over 7 days ([GDELT](https://www.gdeltproject.org/))
- **Signal types** - headlines classified as Nuclear / Aerial / Naval / Cyber / Ground / Military / Diplomacy / Economy, with filters
- **☢ Doomsday Clock** - current setting from the Bulletin of the Atomic Scientists (85 seconds to midnight, Jan 2026)
- **Shareable links** - `#m=<market id>` opens a market directly; Esc closes it
- **Calm motion** - slow auto-rotate and spotlight, smooth in-place updates, a ticker that only refreshes between loops; honours the OS "reduce motion" setting

### About the pizza data

Real foot traffic comes from [BestTime.app](https://besttime.app) (a commercial foot-traffic API; Google Maps Popular Times has no API and scraping it breaks Google's terms). Until it is set up, or whenever the feed is down, the panel falls back to a clearly labelled **SIMULATED** model with generic shop names.

How it fits together:
- `pizza-venues.json`: the pizza places within 2.5 km of the Pentagon and each one's typical week (BestTime forecast, US Eastern clock hours). Written by `tools/pizza-setup.mjs` via the **Pizza venues** GitHub Action, which opens a PR (monthly, or run it by hand).
- `/api/pizza` (in `functions/api`): fetches BestTime's live busyness for each venue with the private key, cached for an hour (BestTime refreshes live data hourly). Cost: about 1 credit per venue per hour per Cloudflare location serving visitors, plus ~41 credits per monthly venue refresh.

One-time setup:
1. Create an account at https://besttime.app and open **API keys**; copy the **private** key (`pri_…`).
2. GitHub → **Settings → Secrets and variables → Actions → New repository secret**: `BESTTIME_PRIVATE_KEY`.
3. Cloudflare → **Workers & Pages → connecthor → Settings → Variables and Secrets → Add** (type **Secret**, environment **Production**): `BESTTIME_PRIVATE_KEY`, same value.
4. GitHub → **Actions → Pizza venues → Run workflow**. Check the venue list in the run summary, then merge the pull request it opens; the deploy workflow puts it live.

## 🚀 Deploy

### Cloudflare Pages (recommended: full data)
Browsers can't read Kalshi, the military-aircraft feed or the news RSS feeds directly (no CORS headers, bot challenges). On Cloudflare Pages, `functions/api/[[path]].js` serves them as `/api/*`: an allow-listed proxy with edge caching that also merges the RSS feeds into `/api/news`.

The live project `connecthor` is a direct-upload project, so a GitHub Action deploys it (`.github/workflows/deploy.yml`):
- every merge to `main` → production (connecthor.org)
- every pull request → preview at `https://pr-<number>.connecthor.pages.dev`, linked in a PR comment

One-time setup (works from a phone browser):
1. Cloudflare dashboard → profile icon → **My Profile → API Tokens → Create Token → Custom token**. Permission: **Account · Cloudflare Pages · Edit**, account: the one that owns `connecthor`. Create and copy the token.
2. Cloudflare dashboard → **Workers & Pages**: copy the **Account ID** (right-hand side, or from the URL `dash.cloudflare.com/<account-id>/…`).
3. GitHub → repo **Settings → Secrets and variables → Actions → New repository secret**: `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
4. Re-run the latest "Deploy to Cloudflare Pages" run under **Actions**, or push/merge anything.

Local test: `npx wrangler pages dev .` → http://localhost:8788

### GitHub Pages (static only)
Settings → Pages → deploy from `main`. Works without a server, but with less data: no Kalshi or aircraft, and news falls back to GDELT headlines. The page detects which host it's on.

## 📊 Polymarket connections

All public and keyless. On Cloudflare Pages every REST call goes through `/api` first (cached, CORS added), then direct; on GitHub Pages calls go direct.

| Connection | Endpoint | Used for |
|---|---|---|
| Gamma API | `gamma-api.polymarket.com/events` (geopolitics, world, politics, middle-east, economy tags + top 24h volume) | Markets on the globe, odds, 24h change, 24h volume, liquidity, bid/ask |
| CLOB WebSocket | `wss://ws-subscriptions-clob.polymarket.com/ws/market` | Live price updates for the 100 busiest markets (header shows **Price stream LIVE**) |
| Data API | `data-api.polymarket.com/trades` (polled every 15s) | Real trade flow, whale filter (≥ $5K), globe pulses and whale arcs, ticker |
| Data API | `data-api.polymarket.com/v2/prices-history` | 7-day price chart in the market detail panel |

### Other prediction markets

| Venue | Endpoint | Notes |
|---|---|---|
| Kalshi | `api.elections.kalshi.com/trade-api/v2/events` | US-regulated, real money; politics/world/economics events only |
| Manifold | `api.manifold.markets/v0/search-markets` | Play money (Ṁ) — shown but excluded from the NEH index and $ totals |
| PredictIt | `www.predictit.org/api/marketdata/all/` | US politics, prices only (no volume). Returned 403 to every client tested in Oct 2026, so usually absent |

The market detail panel lists **the same question on other venues** with the odds gap, e.g. Polymarket 40% vs Kalshi 34% (−6). The Markets tab filters by venue.

Globe arcs connect every location a market mentions (e.g. *Israel strike on Iran* draws Israel ↔ Iran). If Polymarket is unreachable the page falls back to sample markets and a clearly labelled simulated flow.

## 🛠️ Customization

### Add Your Own Markets

Edit the `MARKETS` array in `index.html`:

```javascript
const SAMPLE_MARKETS = [
  {
    id: 'unique-id',
    question: 'Your market question?',
    outcomePrices: '0.65,0.35',  // YES,NO probabilities
    volume: '1000000',
    slug: 'polymarket-slug',
    endDate: '2026-12-31'
  },
  // ... more markets
];
```

### Add Location Keywords

Expand the `LOCS` object to map new keywords:

```javascript
const LOCATIONS = {
  // ... existing locations
  'your_keyword': { lat: 40.7128, lng: -74.0060, country: 'New York' },
};
```

### Customize Colors

Modify the color logic in `getColor`:

```javascript
const getColor = (market) => {
  if (market.yesPrice >= 0.7) return '#22c55e';  // Green
  if (market.yesPrice >= 0.4) return '#eab308';  // Yellow  
  return '#ef4444';  // Red
};
```

## 📁 Project Structure

```
polyglobe/
├── index.html      # Complete standalone app
├── favicon.svg     # Site icon (+ favicon.ico, favicon-32.png, apple-touch-icon.png, icon-512.png)
└── README.md       # This file
```

## 🔧 Technology Stack

- **React 18** - UI framework (via CDN)
- **globe.gl** - 3D WebGL globe visualization
- **Three.js** - 3D rendering engine
- **Babel** - JSX transformation (browser)

## 📜 License

MIT License - Feel free to use and modify.

## 🙏 Credits

- [Polymarket](https://polymarket.com) - Prediction market data
- [globe.gl](https://globe.gl) - Globe visualization library
- [Three.js](https://threejs.org) - 3D graphics
- Inspired by [PizzINT Polyglobe](https://pizzint.watch/polyglobe)

---

**Disclaimer:** This is an educational project. Trading on prediction markets involves financial risk. Always do your own research.
