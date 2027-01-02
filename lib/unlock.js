// Shared by /api/unlock and /api/unlock/confirm: a signed, expiring token carries the address from the
// form to the emailed link, so nothing is stored before the address is confirmed.
// Secrets (Cloudflare Pages → Settings → Variables): RESEND_API_KEY, UNLOCK_SECRET (32+ random characters).
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const key = secret => crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);

export const TOOLS = ['tyr', 'mj', 'loki', 'valk', 'heim'];
export const TTL = 24 * 3600; // seconds a link stays valid
export const ready = env => !!(env && env.RESEND_API_KEY && env.UNLOCK_SECRET && env.UNLOCK_SECRET.length >= 32);

export async function sign(data, secret) {
  const body = b64(enc.encode(JSON.stringify(data)));
  return body + '.' + b64(await crypto.subtle.sign('HMAC', await key(secret), enc.encode(body)));
}

export async function verify(token, secret, now = Date.now()) {
  try {
    const [body, sig] = String(token).split('.');
    if (!await crypto.subtle.verify('HMAC', await key(secret), unb64(sig), enc.encode(body))) return null;
    const d = JSON.parse(dec.decode(unb64(body)));
    return d.exp * 1000 > now ? d : null;
  } catch (e) { return null; }
}

export const cleanEmail = s => {
  const e = String(s || '').trim().toLowerCase();
  return e.length <= 254 && /^[^\s@<>"',;:()\\]+@[^\s@<>"',;:()\\]+\.[a-z0-9-]{2,}$/.test(e) ? e : null;
};

export const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
});

// Same-origin JSON only: other sites can't make a visitor's browser send the form
export const sameOrigin = request => request.headers.get('origin') === new URL(request.url).origin
  && (request.headers.get('content-type') || '').startsWith('application/json');

export const resend = (env, method, path, body, headers = {}) => fetch((env.RESEND_URL || 'https://api.resend.com') + path, {
  method, body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
  headers: { authorization: 'Bearer ' + env.RESEND_API_KEY, 'content-type': 'application/json', ...headers },
});
