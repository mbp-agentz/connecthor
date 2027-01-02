// Email alerts for Loki's new findings. Trial (owner, 2027-01-02): only to the address in ALERT_TO for two
// weeks; visitors can't sign up for alerts yet. Before they can: own consent box, unsubscribe link, and
// Resend broadcasts instead of /emails (free plan: 100 a day).
// Runs in the Loki workflow right after the scan. Remembers what was mailed in alerts.json on the orphan
// branch alerts-data (public: it must never hold an address).
// Secrets (GitHub): RESEND_API_KEY, ALERT_TO. Without them it does nothing.
// Usage: node tools/alerts.mjs loki.json out/alerts.json [--dry mail.html]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

const H = 36e5, MAX_DAY = 3, GAP = 4 * H, KEEP = 30 * 24 * H;
// Staged-looking volume is left out: it is flagged almost every hour
const KINDS = [
  ['groups', 'Many new accounts on the same long shot', x => `g:${x.id}:${x.outcome}`],
  ['fresh', 'New accounts, big long shots', x => `n:${x.wallet}:${x.id}:${x.outcome}`],
  ['flags', 'Big bets placed before the news', x => `e:${x.wallet}:${x.id}:${x.time}`],
];
const hashed = s => createHash('sha256').update(s).digest('hex').slice(0, 16);

// What is new since the last mail, and whether one may go out now (held findings go into the next one)
export function pick(loki, state, now = Date.now()) {
  const seen = state.seen || {}, sent = (state.sent || []).filter(t => now - Date.parse(t) < 24 * H);
  // new accounts from the scan's logs: a group can be gone again by the next scan, and would be lost while held
  const found = { flags: loki.flags || [], ...Object.fromEntries([['groups', 'groupLog'], ['fresh', 'freshLog']].map(([k, log]) => [k, (loki[log] || []).filter(x => now - Date.parse(x.time) < 24 * H)])) };
  const items = [], had = new Set();
  for (const [k, , key] of KINDS) for (const x of found[k]) { const h = hashed(key(x)); if (!seen[h] && !had.has(h)) { had.add(h); items.push({ kind: k, key: h, x }); } }
  const last = Math.max(0, ...sent.map(Date.parse));
  // new accounts can show up before the news, so they don't wait out the gap and the day's last mail is kept for
  // them; early bets are only known after the news
  const urgent = items.some(i => i.kind !== 'flags');
  return { items, send: items.length > 0 && (urgent ? sent.length < MAX_DAY : sent.length < MAX_DAY - 1 && now - last >= GAP) };
}
export const remember = (state, items, now = Date.now()) => ({
  seen: { ...Object.fromEntries(Object.entries(state.seen || {}).filter(([, t]) => now - Date.parse(t) < KEEP)), ...Object.fromEntries(items.map(i => [i.key, new Date(now).toISOString()])) },
  sent: [...(state.sent || []), new Date(now).toISOString()].slice(-60),
});

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const link = u => /^https:\/\//.test(u || '') ? esc(u) : 'https://connecthor.org/';
const usd = v => v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e4 ? `$${Math.round(v / 1e3)}K` : `$${Math.round(v).toLocaleString('en-US')}`;
const ct = p => `${(p * 100).toFixed(p < 0.01 || p > 0.99 ? 1 : 0)}¢`;
const pct = p => `${Math.round(p * 100)}%`;
const lead = m => m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
const when = t => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC';
const now$ = x => x.now != null ? `, now ${ct(x.now)}` : '';

const LINE = {
  groups: x => [`About ${pct(x.share)} of ${x.buyers} buyers of ${x.outcome} are new accounts. They paid ${ct(x.price)} on average${now$(x)}.`, ''],
  fresh: x => [`${usd(x.usd)} on ${x.outcome} at ${ct(x.price)}${now$(x)}.`, `${x.firstEver ? 'The first trade this account ever made' : 'The account started trading that day'}, ${when(x.time)}.`],
  flags: x => [`${usd(x.usd)} ${x.side === 'SELL' ? 'sold' : 'on'} ${x.outcome} at ${ct(x.price)}${now$(x)}.`, `${lead(x.leadMin)} before the first matching headline: “${x.headline?.title}” (${x.headline?.source}).${x.walletInfo?.isNew ? ' The account is new.' : ''}`],
};
const SHOW = 6; // per kind, biggest first

export function mail(items, loki) {
  const places = [...new Set([...items].sort((a, b) => (b.x.usd || 0) - (a.x.usd || 0)).map(i => i.x.country).filter(Boolean))].slice(0, 3);
  const n = items.length, subject = n === 1 ? `Loki: ${items[0].x.question}` : `Loki: ${n} unusual bets${places.length ? ` on ${places.join(', ')}` : ''}`;
  const parts = KINDS.map(([k, title]) => ({ k, title, list: items.filter(i => i.kind === k).map(i => i.x).sort((a, b) => (b.usd || 0) - (a.usd || 0)) })).filter(p => p.list.length);
  const f = loki.freshTest, g = loki.groupTest;
  const tests = [parts.some(p => p.k === 'fresh') && f && `Bets like those by new accounts came true ${pct(f.won)} of the time in ${f.n} past cases, no better than others at that price (${pct(f.allWon)}).`,
    parts.some(p => p.k === 'groups') && g && `Groups of new accounts were right ${pct(g.won)} of the time in ${g.n} past cases, at an average price of ${ct(g.paid)}.`].filter(Boolean);
  const note = ['An observation, not a tip and not proof of inside knowledge.', ...tests].join(' ');
  const foot = `Loki scans Polymarket every hour. At most ${MAX_DAY} emails a day.`;
  const text = [...parts.flatMap(p => [p.title.toUpperCase(), '', ...p.list.slice(0, SHOW).flatMap(x => [x.question, ...LINE[p.k](x).filter(Boolean), link(x.url), '']), ...(p.list.length > SHOW ? [`and ${p.list.length - SHOW} more on https://connecthor.org`, ''] : [])]), note, '', foot, 'connecTHOR · https://connecthor.org'].join('\n');
  const html = `<div style="font:16px/1.5 Arial,sans-serif;color:#0f172a;max-width:560px">${parts.map(p => `<h2 style="font-size:18px;margin:24px 0 4px">${esc(p.title)}</h2>${p.list.slice(0, SHOW).map(x => {
    const [a, b] = LINE[p.k](x);
    return `<div style="padding:12px 0;border-bottom:1px solid #e2e8f0"><a href="${link(x.url)}" style="color:#1d4ed8;font-weight:bold">${esc(x.question)}</a><div>${esc(a)}</div>${b ? `<div style="color:#475569;font-size:14px">${esc(b)}</div>` : ''}</div>`;
  }).join('')}${p.list.length > SHOW ? `<p style="font-size:14px">and ${p.list.length - SHOW} more in Loki</p>` : ''}`).join('')}<p style="margin:24px 0"><a href="https://connecthor.org/" style="display:inline-block;background:#1d4ed8;color:#ffffff;font-weight:bold;text-decoration:none;padding:12px 22px;border-radius:4px">Open connecTHOR</a></p><p style="font-size:14px;color:#475569">${esc(note)}</p><p style="font-size:14px;color:#475569">${esc(foot)}</p></div>`;
  return { subject, text, html };
}

async function main() {
  const [file, out, dry, page] = process.argv.slice(2), { RESEND_API_KEY: key, ALERT_TO: to } = process.env;
  const loki = JSON.parse(readFileSync(file, 'utf8'));
  if (!dry && (!key || !to)) return console.log('alerts: not set up (RESEND_API_KEY, ALERT_TO), nothing sent');
  if (Date.now() - Date.parse(loki.updated) > 2 * H && !dry) return console.log('alerts: the scan is old, nothing sent');
  let state = {};
  if (!dry) {
    // the API, not raw.githubusercontent.com: that one may serve a copy some minutes old and mail twice
    const r = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/contents/alerts.json?ref=alerts-data`, { headers: { accept: 'application/vnd.github.raw+json', 'user-agent': 'connecthor-alerts', authorization: `Bearer ${process.env.GITHUB_TOKEN}` }, signal: AbortSignal.timeout(20000) });
    if (r.ok) state = await r.json(); else if (r.status !== 404) throw new Error(`alerts: state HTTP ${r.status}, nothing sent`); // 404 = first run
  }
  const { items, send } = pick(loki, state);
  if (!send) return console.log(`alerts: ${items.length} new, ${items.length ? 'held for the next mail' : 'nothing to send'}`);
  const m = mail(items, loki);
  if (dry) { writeFileSync(page, m.html); return console.log(m.subject + '\n\n' + m.text); }
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST', signal: AbortSignal.timeout(20000), body: JSON.stringify({ from: 'connecTHOR <alerts@connecthor.org>', to: [to], ...m }),
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', 'idempotency-key': 'loki-' + hashed(items.map(i => i.key).sort().join()) },
  });
  if (!r.ok) throw new Error(`alerts: Resend HTTP ${r.status}, tried again next hour`); // no response body: the log is public
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(remember(state, items)));
  console.log(`alerts: mailed ${items.length} findings`);
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
