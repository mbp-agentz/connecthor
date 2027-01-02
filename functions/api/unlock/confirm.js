// POST /api/unlock/confirm {token}: the emailed link was opened. Saves the address as a Resend contact
// (unsubscribed unless the person ticked the news box) and sets the cookie index.html reads (UNLOCKED).
// A POST from the page, not a plain GET link, so mail scanners that fetch links don't confirm for people.
import { ready, verify, json, sameOrigin, resend } from '../../../lib/unlock.js';

async function save(env, { email, news }) {
  const made = await resend(env, 'POST', '/contacts', { email, unsubscribed: !news }).catch(() => null);
  if (!news) return !!(made && made.ok);
  // may already be on the list as unsubscribed: news is only ever switched on here, never off
  const up = await resend(env, 'PATCH', '/contacts/' + encodeURIComponent(email), { unsubscribed: false }).catch(() => null);
  return !!(up && up.ok);
}

export async function onRequestPost({ request, env }) {
  if (!ready(env)) return json({ error: 'closed' }, 503);
  if (!sameOrigin(request)) return json({ error: 'bad request' }, 400);
  let b; try { b = await request.json(); } catch (e) { return json({ error: 'bad request' }, 400); }
  const d = await verify(b && b.token, env.UNLOCK_SECRET);
  if (!d) return json({ error: 'expired' }, 410);
  // a failed save must not lock out someone who confirmed
  if (!await save(env, d)) console.log('unlock: contact not saved');
  // Readable by the page on purpose and without personal data: this is a sign-up gate, not protection (the tool data is public)
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return json({ ok: true, tool: d.tool }, 200, { 'set-cookie': `ct_unlocked=1; Path=/; Max-Age=31536000; SameSite=Lax${secure}` });
}
