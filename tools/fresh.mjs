// Loki's third check (since 2026-12-28): a new wallet that puts a large sum on an unlikely outcome of a war bet.
// Loki's early-bet rule needs a headline within 12 h of the trade, so it can't see a bet placed days ahead: on
// 2026-12-23 a wallet's very first trade was $5,000 on "US strike on Cuba by December 31?" at 9.6¢; the strike came
// on 2026-12-28. Backtest over 734 settled war bets with $100K+ traded (closed 2025-12-01 to 2026-12-17): 153 such bets in 13
// events, 31% won at 22¢ paid on average; ALL bets of that size and price won 34%, also at 22¢. So a new wallet is
// something to look at, not a better forecast: the panel says so, and these never count as "early bets" or go into
// `flags` (aggregaTHOR writes stories from those).
export const FRESH = { usd: 2500, trade: 2000, paid: 0.35, days: 1, prior: 2, window: 24 * 36e5 };
export const FRESH_TEST = { n: 153, events: 13, won: 0.31, paid: 0.22, allWon: 0.34 };

// is this wallet's record so far (its first trades, oldest first: [{ t (ms), id }]) that of a new one at time t?
export const isFresh = (first, id, t) => first.length > 0 && t - first[0].t <= FRESH.days * 864e5 && first.filter(x => x.t < t && x.id !== id).length <= FRESH.prior;

// markets: [{ id, question, url, country, war, outcomes, prices }]; getJSON(url); pool(items, n, fn)
export async function freshBets(markets, { getJSON, pool, data, now = Date.now() }) {
  const cands = new Map();
  await pool(markets.filter(m => m.war), 4, async m => {
    const d = await getJSON(`${data}/v2/trades?condition_id=${m.id}&limit=500&filter_type=CASH&filter_amount=${FRESH.trade}`);
    for (const t of d.data || []) {
      const at = +t.timestamp * 1000, price = +t.price, usd = +t.size * price;
      if (t.side !== 'BUY' || !t.proxy_wallet || !(price <= FRESH.paid) || at > now || now - at > FRESH.window) continue;
      const k = t.proxy_wallet + m.id + t.outcome_index, c = cands.get(k) || { m, wallet: t.proxy_wallet, who: t.pseudonym || t.name || '', outcome: t.outcome, oi: +t.outcome_index, usd: 0, size: 0, at };
      c.usd += usd; c.size += +t.size; c.at = Math.min(c.at, at); cands.set(k, c);
    }
  });
  const big = [...cands.values()].filter(c => c.usd >= FRESH.usd - 1); // -1: a $5,000 order adds up to $4,999.99
  const firsts = new Map((await pool([...new Set(big.map(c => c.wallet))], 3, async w => {
    const d = await getJSON(`${data}/v2/activity?user=${w}&limit=50&sort_direction=ASC`);
    return [w, (d.data || []).filter(x => x.type === 'TRADE').map(x => ({ t: +x.timestamp * 1000, id: x.condition_id }))];
  })).filter(Boolean));
  return big.filter(c => isFresh(firsts.get(c.wallet) || [], c.m.id, c.at)).sort((a, b) => b.usd - a.usd).slice(0, 10).map(c => ({
    id: c.m.id, question: c.m.question, url: c.m.url, country: c.m.country, wallet: c.wallet, who: c.who || c.wallet.slice(0, 6) + '…' + c.wallet.slice(-4),
    outcome: c.outcome, usd: Math.round(c.usd), price: +(c.usd / c.size).toFixed(3), now: c.m.prices[c.oi] ?? null, time: new Date(c.at).toISOString(),
    firstEver: firsts.get(c.wallet)[0].t === c.at,
  }));
}
