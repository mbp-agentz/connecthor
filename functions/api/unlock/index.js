// POST /api/unlock {email, news, tool}: emails a link that opens the greyed-out tool results.
import { TOOLS, TTL, ready, sign, cleanEmail, json, sameOrigin, resend } from '../../../lib/unlock.js';

// Brake against using the form to flood someone's inbox. Counters sit in the edge cache (per data centre,
// no database) under a hash, so neither address nor IP is stored in the clear.
async function allow(env, origin, what, max, secs) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(env.UNLOCK_SECRET + what));
  const key = new Request(origin + '/api/unlock/brake/' + [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join(''));
  const hit = await caches.default.match(key), n = hit ? +await hit.text() : 0;
  if (n >= max) return false;
  await caches.default.put(key, new Response(String(n + 1), { headers: { 'cache-control': `max-age=${secs}` } }));
  return true;
}

const mail = link => ({
  subject: 'Your link to unlock connecTHOR',
  text: `Open this link to see everything the connecTHOR tools find:\n\n${link}\n\nIt works for 24 hours. To unlock another device, sign up there with the same address.\n\nYou didn't ask for this? Ignore this email and nothing happens.\n\nconnecTHOR · https://connecthor.org`,
  html: `<div style="font:16px/1.5 Arial,sans-serif;color:#0f172a;max-width:480px"><p style="font-size:20px;font-weight:bold">Unlock connecTHOR</p><p>Open this link to see everything the tools find.</p><p><a href="${link}" style="display:inline-block;background:#1d4ed8;color:#ffffff;font-weight:bold;text-decoration:none;padding:12px 22px;border-radius:4px">Unlock the tools</a></p><p>It works for 24 hours. To unlock another device, sign up there with the same address.</p><p style="color:#475569;font-size:14px">You didn't ask for this? Ignore this email and nothing happens.</p><p style="color:#475569;font-size:14px">connecTHOR · <a href="https://connecthor.org" style="color:#475569">connecthor.org</a></p></div>`,
});

export async function onRequestPost({ request, env }) {
  if (!ready(env)) return json({ error: 'closed' }, 503);
  if (!sameOrigin(request)) return json({ error: 'bad request' }, 400);
  let b; try { b = await request.json(); } catch (e) { return json({ error: 'bad request' }, 400); }
  if (b && b.website) return json({ ok: true }); // hidden field: only bots fill it in
  const email = cleanEmail(b && b.email);
  if (!email) return json({ error: 'email' }, 400);
  const { origin } = new URL(request.url), ip = request.headers.get('cf-connecting-ip') || '-';
  if (!await allow(env, origin, 'ip ' + ip, 8, 3600) || !await allow(env, origin, 'to ' + email, 2, 900)) return json({ error: 'slow down' }, 429);
  const token = await sign({ email, news: b.news === true, tool: TOOLS.includes(b.tool) ? b.tool : null, exp: Math.floor(Date.now() / 1000) + TTL }, env.UNLOCK_SECRET);
  // the token sits behind "#", so it never reaches a server log
  const res = await resend(env, 'POST', '/emails', { from: env.UNLOCK_FROM || 'connecTHOR <hello@connecthor.org>', to: [email], ...mail(`${origin}/unlock#t=${token}`) }).catch(() => null);
  if (!res || !res.ok) { console.log('unlock: email not sent, HTTP ' + (res ? res.status : 'none')); return json({ error: 'not sent' }, 502); }
  return json({ ok: true });
}
