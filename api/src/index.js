const prodOrigins = new Set([
  'https://sigmaone-eth.github.io',
]);
const statuses = new Set(['new', 'read', 'archived']);
const encoder = new TextEncoder();
const maxBody = 2.5 * 1024 * 1024;
const maxSmallBody = 4096;
const maxShot = 1572864;
const shotTtlSeconds = 90 * 86400;

function allowedOrigins(env) {
  const list = new Set(prodOrigins);
  if (typeof env.DEV_ORIGINS === 'string') {
    for (const item of env.DEV_ORIGINS.split(',')) {
      const origin = item.trim();
      if (origin) list.add(origin);
    }
  }
  return list;
}

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readJson(request, limit = maxBody) {
  if (Number(request.headers.get('content-length')) > limit) throw new ApiError(413, 'too_large');
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError(400, 'bad_json');
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new ApiError(413, 'too_large');
    }
    text += decoder.decode(value, { stream: true });
  }
  try {
    return JSON.parse(text + decoder.decode());
  } catch {
    throw new ApiError(400, 'bad_json');
  }
}

function string(value, limit) {
  if (typeof value !== 'string') throw new ApiError(400, 'bad_input');
  return value.slice(0, limit);
}

function number(value) {
  if (!Number.isFinite(value)) throw new ApiError(400, 'bad_input');
  return value;
}

function entries(values = [], limit, clean) {
  if (!Array.isArray(values)) throw new ApiError(400, 'bad_input');
  return JSON.stringify(values.slice(0, limit).map(value => {
    if (!value || typeof value !== 'object') throw new ApiError(400, 'bad_input');
    return clean(value);
  }));
}

function decodeShot(shot) {
  if (shot == null) return null;
  const prefix = 'data:image/jpeg;base64,';
  if (typeof shot !== 'string' || !shot.startsWith(prefix)) throw new ApiError(400, 'bad_shot');
  const encoded = shot.slice(prefix.length);
  if (encoded.length > 4 * Math.ceil(maxShot / 3)) throw new ApiError(400, 'bad_shot');
  try {
    const binary = atob(encoded);
    if (!binary.startsWith('\xff\xd8\xff') || binary.length > maxShot || btoa(binary) !== encoded) {
      throw new Error();
    }
    return Uint8Array.from(binary, char => char.charCodeAt(0));
  } catch {
    throw new ApiError(400, 'bad_shot');
  }
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function digest(value) {
  return crypto.subtle.digest('SHA-256', encoder.encode(value));
}

async function ipHash(request, env) {
  let ip = request.headers.get('cf-connecting-ip') || 'unknown';
  if (ip.includes(':')) {
    try {
      // URL parsing canonicalizes IPv6 spellings (including embedded IPv4).
      const address = new URL('http://[' + ip + ']').hostname.slice(1, -1);
      const [head, tail] = address.split('::');
      const left = head ? head.split(':') : [];
      const right = tail ? tail.split(':') : [];
      const groups = [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
      ip = groups.slice(0, 3).join(':') + '::/48';
      if (groups.slice(0, 6).join(':') === '0:0:0:0:0:ffff') {
        const [hi, lo] = groups.slice(6).map(group => parseInt(group, 16));
        ip = [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.');
      }
    } catch {
      // Keep raw header value if it is not valid IPv6 syntax.
    }
  }
  // Never mix ADMIN_PASSWORD into stored IP hashes; use a dedicated rotatable secret.
  const secret = env.RATE_LIMIT_SECRET || 'foundations-api-rate-limit-v1';
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return base64url(await crypto.subtle.sign('HMAC', key, encoder.encode(ip)));
}

async function takeHit(db, kind, hash, limit, windowMs) {
  const now = Date.now();
  const [hit] = await db.batch([
    db.prepare(`INSERT INTO hits (kind, ip_hash, at) SELECT ?, ?, ?
      WHERE (SELECT count(*) FROM hits WHERE kind = ? AND ip_hash = ? AND at > ?) < ?`)
      .bind(kind, hash, now, kind, hash, now - windowMs, limit),
    db.prepare('DELETE FROM hits WHERE at <= ?').bind(now - 3600000),
  ]);
  if (!hit.meta.changes) throw new ApiError(429, 'rate_limited');
}

async function submit(request, env) {
  if (Number(request.headers.get('content-length')) > maxBody) throw new ApiError(413, 'too_large');
  // Enforce per-IP and global quotas before buffering or decoding up to 2.5 MiB.
  const hash = await ipHash(request, env);
  await takeHit(env.DB, 'bug', hash, 10, 3600000);
  await takeHit(env.DB, 'bug_global', 'global', 200, 3600000);
  const body = await readJson(request);
  if (typeof body?.text !== 'string') throw new ApiError(400, 'bad_input');
  const text = string(body.text.trim(), 2000);
  if (text.length < 3) throw new ApiError(400, 'bad_input');
  const id = crypto.randomUUID();
  const consoleJson = entries(body.console, 30, ({ t, level, msg }) => {
    if (level !== 'warn' && level !== 'error') throw new ApiError(400, 'bad_input');
    return { t: number(t), level, msg: string(msg, 500) };
  });
  const requests = entries(body.requests, 20, ({ t, url, status }) => ({
    t: number(t), url: string(url, 300), status: number(status),
  }));
  const clicks = entries(body.clicks, 20, ({ t, target }) => ({ t: number(t), target: string(target, 120) }));
  const boxes = entries(body.boxes, 20, ({ x, y, w, h }) => ({ x: number(x), y: number(y), w: number(w), h: number(h) }));
  const shot = decodeShot(body.shot);
  const insert = env.DB.prepare(`INSERT INTO bugs
    (id, created_at, text, page, ua, build, context, console_json, requests_json, clicks_json, boxes_json, has_shot)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(
    id, new Date().toISOString(), text, string(body.page ?? '', 500), string(body.ua ?? '', 400),
    string(body.build ?? '', 40), string(body.context ?? '', 6000), consoleJson, requests, clicks, boxes, Number(!!shot),
  );
  if (shot) await env.SHOTS.put('shot:' + id, shot, { expirationTtl: shotTtlSeconds });
  try {
    await insert.run();
  } catch (error) {
    if (shot) await env.SHOTS.delete('shot:' + id);
    throw error;
  }
  return { id };
}

async function tokenHash(token, password) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return base64url(await crypto.subtle.sign('HMAC', key, encoder.encode(token)));
}

async function login(request, env) {
  if (!env.ADMIN_PASSWORD) throw new ApiError(503, 'not_configured');
  const hash = await ipHash(request, env);
  await takeHit(env.DB, 'login_fail', hash, 8, 15 * 60000);
  const body = await readJson(request, maxSmallBody);
  const supplied = new Uint8Array(await digest(typeof body?.password === 'string' ? body.password : ''));
  const expected = new Uint8Array(await digest(env.ADMIN_PASSWORD));
  let difference = 0;
  for (let i = 0; i < expected.length; i++) difference |= supplied[i] ^ expected[i];
  if (difference) throw new ApiError(401, 'wrong_password');

  const token = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const now = Date.now();
  const expires = now + 30 * 86400000;
  await env.DB.batch([
    env.DB.prepare('INSERT INTO sessions (token_hash, expires) VALUES (?, ?)').bind(await tokenHash(token, env.ADMIN_PASSWORD), expires),
    env.DB.prepare('DELETE FROM sessions WHERE expires <= ?').bind(now),
    env.DB.prepare("DELETE FROM hits WHERE kind = 'login_fail' AND ip_hash = ?").bind(hash),
  ]);
  return { token, expires: new Date(expires).toISOString() };
}

async function authenticate(request, env) {
  const bearer = /^Bearer ([\w-]{43})$/i.exec(request.headers.get('authorization') || '');
  if (!bearer || !env.ADMIN_PASSWORD) throw new ApiError(401, 'unauthorized');
  const hash = await tokenHash(bearer[1], env.ADMIN_PASSWORD);
  const valid = await env.DB.prepare('SELECT 1 FROM sessions WHERE token_hash = ? AND expires > ?').bind(hash, Date.now()).first();
  if (!valid) throw new ApiError(401, 'unauthorized');
  return hash;
}

async function listBugs(db, status) {
  if (status !== 'all' && !statuses.has(status)) throw new ApiError(400, 'bad_status');
  const where = status === 'all' ? '' : 'WHERE status = ?';
  const query = db.prepare(`SELECT id, created_at, status, substr(text, 1, 200) AS text, page, has_shot,
    json_array_length(console_json) AS logs, json_array_length(requests_json) AS requests,
    json_array_length(clicks_json) AS clicks FROM bugs ${where} ORDER BY created_at DESC, rowid DESC LIMIT 500`);
  const [list, totals] = await db.batch([
    status === 'all' ? query : query.bind(status),
    db.prepare('SELECT status, count(*) AS n FROM bugs GROUP BY status'),
  ]);
  const counts = { new: 0, read: 0, archived: 0 };
  for (const row of totals.results) counts[row.status] = row.n;
  const bugs = list.results.map(({ logs, requests, clicks, has_shot, ...row }) => ({
    ...row, has_shot: !!has_shot, counts: { console: logs, requests, clicks },
  }));
  return { bugs, counts };
}

async function bugDetail(request, env, id) {
  if (request.method === 'PATCH') {
    const status = (await readJson(request, maxSmallBody))?.status;
    if (!statuses.has(status)) throw new ApiError(400, 'bad_status');
    const updated = await env.DB.prepare('UPDATE bugs SET status = ? WHERE id = ?').bind(status, id).run();
    if (!updated.meta.changes) throw new ApiError(404, 'not_found');
    return { ok: true };
  }
  if (request.method === 'DELETE') {
    const row = await env.DB.prepare('SELECT has_shot FROM bugs WHERE id = ?').bind(id).first();
    if (!row) throw new ApiError(404, 'not_found');
    if (row.has_shot) await env.SHOTS.delete('shot:' + id);
    const removed = await env.DB.prepare('DELETE FROM bugs WHERE id = ?').bind(id).run();
    if (!removed.meta.changes) throw new ApiError(404, 'not_found');
    return { ok: true };
  }
  if (request.method !== 'GET') throw new ApiError(405, 'method_not_allowed');
  const row = await env.DB.prepare('SELECT * FROM bugs WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, 'not_found');
  const { console_json, requests_json, clicks_json, boxes_json, has_shot, ...fields } = row;
  return { bug: {
    ...fields, has_shot: !!has_shot, console: JSON.parse(console_json), requests: JSON.parse(requests_json),
    clicks: JSON.parse(clicks_json), boxes: JSON.parse(boxes_json),
  } };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const origin = request.headers.get('origin');
    const origins = allowedOrigins(env);
    const headers = { vary: 'Origin', 'cache-control': 'no-store' };
    if (origins.has(origin)) {
      headers['access-control-allow-origin'] = origin;
      headers['access-control-allow-methods'] = 'GET, POST, PATCH, DELETE, OPTIONS';
      headers['access-control-allow-headers'] = 'content-type, authorization';
      headers['access-control-max-age'] = '86400';
    }
    const json = (body, status = 200) => Response.json(body, { status, headers });
    try {
      const admin = path.startsWith('/admin/');
      if ((admin || origin !== null) && !origins.has(origin)) throw new ApiError(403, 'forbidden');
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
      if (path === '/bugs' && request.method === 'POST') return json(await submit(request, env), 201);
      if (!admin) throw new ApiError(404, 'not_found');
      if (path === '/admin/login' && request.method === 'POST') return json(await login(request, env));
      const hash = await authenticate(request, env);
      if (path === '/admin/logout' && request.method === 'POST') {
        await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(hash).run();
        return json({ ok: true });
      }
      if (path === '/admin/bugs' && request.method === 'GET') {
        return json(await listBugs(env.DB, url.searchParams.get('status') ?? 'all'));
      }
      const detail = /^\/admin\/bugs\/([^/]+)$/.exec(path);
      if (detail) return json(await bugDetail(request, env, detail[1]));
      const shot = /^\/admin\/shots\/([\da-f-]{36})$/.exec(path);
      if (shot && request.method === 'GET') {
        const value = await env.SHOTS.get('shot:' + shot[1], 'stream');
        if (!value) throw new ApiError(404, 'not_found');
        return new Response(value, { headers: {
          ...headers, 'content-type': 'image/jpeg', 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store',
        } });
      }
      throw new ApiError(404, 'not_found');
    } catch (error) {
      if (error instanceof ApiError) return json({ error: error.message }, error.status);
      return json({ error: 'server_error' }, 500);
    }
  },
};
