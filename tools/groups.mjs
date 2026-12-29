// Loki's fourth check (since 2026-12-29): many new accounts buying the same unlikely outcome of a war bet on one day.
// No single one has to be large (that is tools/fresh.mjs). An observation, not an alarm. Backtest over 734 settled war
// bets with $100K+ traded (closed 2025-12-01 to 2026-12-17), buys of $10+ at 35¢ or less, one UTC day at a time:
//   >=10 new accounts and >=40% of the buyers new: 159 bet sides in 67 events, 10% came true, 12¢ paid on average
//   >=5 and >=25%: 320 sides, 14% came true at 15¢. But 27% of the buyers are new on an ordinary day, so this one fires constantly
// So the price already said as much. Never counted as an early bet, never in `flags` (aggregaTHOR writes stories from
// those), and no wallet is named. Live it looks at the last 24 hours instead of a UTC day.
export const GROUP = { trade: 10, paid: 0.35, ageDays: 7, buyers: 10, fresh: 10, share: 0.4, sample: 40, pages: 12, window: 24 * 36e5 };
export const GROUP_TEST = { n: 159, events: 67, won: 0.10, paid: 0.12, usual: 0.27 };

// up to n buyers, drawn evenly over the day's buyers in wallet order (wallet addresses are random)
export const draw = (list, n) => { const l = [...list].sort((a, b) => a.wallet < b.wallet ? -1 : 1); return l.length <= n ? l : Array.from({ length: n }, (_, i) => l[Math.floor(i * l.length / n)]); };

// markets: [{ id, question, url, country, war, outcomes, prices }]; getJSON(url); pool(items, n, fn)
export async function newGroups(markets, { getJSON, pool, data, now = Date.now(), rule = GROUP }) {
  const sides = [];
  await pool(markets.filter(m => m.war), 4, async m => {
    const by = new Map(); let cur = '';
    for (let p = 0; p < rule.pages; p++) {
      const d = await getJSON(`${data}/v2/trades?condition_id=${m.id}&limit=500&filter_type=CASH&filter_amount=${rule.trade}${cur && '&cursor=' + encodeURIComponent(cur)}`);
      const rows = d.data || [];
      for (const t of rows) {
        const at = +t.timestamp * 1000, price = +t.price, size = +t.size;
        if (t.side !== 'BUY' || !t.proxy_wallet || !(price <= rule.paid) || at > now || now - at > rule.window) continue;
        const s = by.get(+t.outcome_index) || by.set(+t.outcome_index, { m, oi: +t.outcome_index, outcome: t.outcome, buyers: new Map() }).get(+t.outcome_index);
        const b = s.buyers.get(t.proxy_wallet) || { wallet: t.proxy_wallet, usd: 0, size: 0, at };
        b.usd += size * price; b.size += size; b.at = Math.min(b.at, at); s.buyers.set(t.proxy_wallet, b);
      }
      if (!d.pagination?.has_more || !rows.length || now - rows.at(-1).timestamp * 1000 > rule.window) break;
      cur = d.pagination.next_cursor;
    }
    for (const s of by.values()) if (s.buyers.size >= rule.buyers) sides.push({ ...s, buyers: [...s.buyers.values()], picked: draw(s.buyers.values(), rule.sample) });
  });
  const first = new Map();
  await pool([...new Set(sides.flatMap(s => s.picked.map(b => b.wallet)))], 6, async w => {
    const d = await getJSON(`${data}/v2/activity?user=${w}&limit=1&sort_direction=ASC`);
    const t = +d.data?.[0]?.timestamp * 1000; if (t) first.set(w, t);
  });
  return sides.map(s => {
    const known = s.picked.filter(b => first.has(b.wallet)), share = known.length ? known.filter(b => b.at - first.get(b.wallet) <= rule.ageDays * 864e5).length / known.length : 0;
    const usd = s.buyers.reduce((a, b) => a + b.usd, 0), size = s.buyers.reduce((a, b) => a + b.size, 0);
    return { id: s.m.id, question: s.m.question, url: s.m.url, country: s.m.country, outcome: s.outcome, buyers: s.buyers.length, checked: known.length, share: +share.toFixed(3), fresh: Math.round(share * s.buyers.length), usd: Math.round(usd), price: +(usd / size).toFixed(3), now: s.m.prices[s.oi] ?? null, time: new Date(now).toISOString() };
  }).filter(g => g.checked >= rule.buyers && g.fresh >= rule.fresh && g.share >= rule.share).sort((a, b) => b.share - a.share).slice(0, 5);
}
