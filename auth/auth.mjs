// Minimal personal Orca Cloud protocol adapter. Node.js built-ins only.
// Wire contract: stablyai/orca, pinned commit in relay/upstream.json.
import * as crypto from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const PREFIX = '/v1/desktop/auth/';
const ACCESS_SECONDS = 3600;
const REFRESH_SECONDS = 90 * 86400;
const RELAY_SECONDS = 300;
const CODE_MS = 300_000;
const encoded = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const digest = value => crypto.createHash('sha256').update(value).digest();
const random = () => crypto.randomBytes(32).toString('base64url');
const opaque = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
const fail = (status, error) => Object.assign(new Error(error), { status });
const equal = (a, b) => typeof a === 'string' && typeof b === 'string' && crypto.timingSafeEqual(digest(a), digest(b));

function configuration(env) {
  const issuer = new URL(env.AUTH_ISSUER);
  if (issuer.origin !== env.AUTH_ISSUER || issuer.protocol !== 'https:') throw new Error('AUTH_ISSUER must be an HTTPS origin');
  const password = env.AUTH_PASSWORD;
  if (!password || password.length < 16) throw new Error('AUTH_PASSWORD must have at least 16 characters');
  const signingKey = crypto.createPrivateKey(env.AUTH_SIGNING_KEY.replaceAll('\\n', '\n'));
  if (signingKey.asymmetricKeyType !== 'ec' || signingKey.asymmetricKeyDetails.namedCurve !== 'prime256v1') throw new Error('AUTH_SIGNING_KEY must be P-256');
  const hosts = new Set((env.AUTH_ALLOWED_RELAY_HOSTS || '').split(',').map(x => x.trim()).filter(Boolean));
  if (!hosts.size || [...hosts].some(x => !/^[A-Za-z0-9_-]{16}$/.test(x))) throw new Error('Configure approved host IDs');
  const until = env.AUTH_ENROLLMENT_UNTIL ? Date.parse(env.AUTH_ENROLLMENT_UNTIL) : 0;
  if (!Number.isFinite(until)) throw new Error('Invalid enrollment deadline');
  return { issuer: issuer.origin, password, signingKey, hosts, until, email: env.AUTH_EMAIL || 'owner@orca.local' };
}

export function createAuthService(env = process.env, clock = Date.now) {
  const cfg = configuration(env);
  const publicKey = crypto.createPublicKey(cfg.signingKey);
  const keyId = digest(publicKey.export({ format: 'der', type: 'spki' })).toString('base64url').slice(0, 16);
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: keyId, alg: 'ES256', use: 'sig' };
  const codes = new Map();
  let failureWindow = [];
  const closed = () => clock() >= cfg.until;
  const requireEnrollment = () => { if (closed()) throw fail(403, 'enrollment_locked'); };
  const account = () => ({
    cloud: { cloudProfileId: 'owner', userId: 'owner', email: cfg.email, displayName: 'Owner', activeOrgId: 'personal', activeOrgName: 'Personal', linkedAt: clock() },
    organizations: [{ orgId: 'personal', name: 'Personal', role: 'Owner' }],
    capabilities: { flags: { 'relay.use': true }, refreshedAt: clock() }
  });

  function issue(fields, lifetime) {
    const time = Math.floor(clock() / 1000);
    const message = `${encoded({ typ: 'JWT', alg: 'ES256', kid: keyId })}.${encoded({ ...fields, sub: 'owner', iss: cfg.issuer, iat: time, exp: time + lifetime })}`;
    const sig = crypto.sign('sha256', Buffer.from(message), { key: cfg.signingKey, dsaEncoding: 'ieee-p1363' });
    return { token: `${message}.${sig.toString('base64url')}`, expiry: (time + lifetime) * 1000 };
  }

  function authenticate(token, type) {
    try {
      if (typeof token !== 'string' || token.length > 8192) throw Error();
      const parts = token.split('.');
      if (parts.length !== 3 || parts.some(x => !/^[A-Za-z0-9_-]+$/.test(x))) throw Error();
      const [head, body, signature] = parts;
      const header = JSON.parse(Buffer.from(head, 'base64url'));
      if (header.alg !== 'ES256' || header.kid !== keyId || header.crit !== undefined) throw Error();
      const sig = Buffer.from(signature, 'base64url');
      if (sig.length !== 64 || !crypto.verify('sha256', Buffer.from(`${head}.${body}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, sig)) throw Error();
      const claims = JSON.parse(Buffer.from(body, 'base64url'));
      const now = Math.floor(clock() / 1000);
      if (claims.iss !== cfg.issuer || claims.sub !== 'owner' || claims.typ !== type || !Number.isSafeInteger(claims.exp) || claims.exp <= now || !Number.isSafeInteger(claims.iat) || claims.iat > now + 30) throw Error();
      return claims;
    } catch { throw fail(401, 'invalid_grant'); }
  }

  function loginSession() {
    const access = issue({ typ: 'access' }, ACCESS_SECONDS);
    const refresh = issue({ typ: 'refresh', jti: random() }, REFRESH_SECONDS);
    return { ...account(), accessToken: access.token, refreshToken: refresh.token, expiresAt: access.expiry };
  }

  function authorizationRequest(params) {
    const keys = ['client_id','response_type','redirect_uri','scope','nonce','state','code_challenge','code_challenge_method','local_profile_id'];
    const fields = Object.fromEntries(keys.map(k => [k, params.get(k)]));
    const redirect = fields.redirect_uri;
    const port = typeof redirect === 'string' && /^http:\/\/127\.0\.0\.1:(\d{1,5})\/auth\/callback$/.exec(redirect);
    if (keys.some(k => params.getAll(k).length !== 1) || fields.client_id !== 'orca-desktop' || fields.response_type !== 'code' || fields.code_challenge_method !== 'S256' || !port || Number(port[1]) < 1 || Number(port[1]) > 65535 || !opaque(fields.state) || !opaque(fields.nonce) || !opaque(fields.code_challenge) || !fields.local_profile_id || fields.local_profile_id.length > 256 || !fields.scope || fields.scope.length > 256) throw fail(400, 'invalid_request');
    return fields;
  }

  const escape = value => String(value).replace(/[&<>"']/g, ch => `&#${ch.codePointAt(0)};`);
  function form(fields, error = '') {
    const hidden = Object.entries(fields).map(([k,v]) => `<input type="hidden" name="${escape(k)}" value="${escape(v)}">`).join('');
    return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Personal Relay</title><style>body{font:16px system-ui;max-width:320px;margin:12vh auto;padding:20px}input,button{box-sizing:border-box;width:100%;padding:12px;margin:8px 0}p{color:#a22}</style><h1>Personal Relay</h1><form method="post" action="${PREFIX}authorize">${hidden}<p>${escape(error)}</p><label>Access password<input type="password" name="password" required autofocus autocomplete="current-password"></label><button>Authorize desktop</button></form></html>`;
  }
  async function read(req, format) {
    const expected = format === 'form' ? 'application/x-www-form-urlencoded' : 'application/json';
    if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== expected) throw fail(415, 'unsupported_media_type');
    const declared = Number(req.headers['content-length'] || 0);
    if (declared > 16384) throw fail(413, 'request_too_large');
    const chunks = []; let size = 0;
    for await (const part of req) { size += part.length; if (size > 16384) throw fail(413, 'request_too_large'); chunks.push(part); }
    const raw = Buffer.concat(chunks).toString('utf8');
    if (format === 'form') return new URLSearchParams(raw);
    let body; try { body = JSON.parse(raw); } catch { throw fail(400, 'invalid_request'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw fail(400, 'invalid_request');
    return body;
  }
  const contentPolicy = (callback = '') => `default-src 'none'; style-src 'unsafe-inline'; form-action 'self'${callback ? ' ' + callback : ''}; frame-ancestors 'none'; base-uri 'none'`;
  // Chromium applies form-action to the 303 destination as well as the POST.
  // Only the validated, request-specific desktop loopback callback is permitted.
  function loginPage(res, status, fields, error = '') {
    return respond(res, status, form(fields, error), { 'content-security-policy': contentPolicy(new URL(fields.redirect_uri).href) });
  }
  function respond(res, status, value, headers = {}) {
    const html = typeof value === 'string';
    res.writeHead(status, { 'content-type': html ? 'text/html; charset=utf-8' : 'application/json', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'content-security-policy': contentPolicy(), ...headers });
    res.end(html ? value : JSON.stringify(value));
  }
  const methods = new Set(['session','refresh','logout','profile','org','capabilities','relay-token']);
  return createServer({ requestTimeout: 15000, headersTimeout: 10000, maxHeaderSize: 16384 }, async (req, res) => {
    try {
      const url = new URL(req.url, cfg.issuer);
      if (req.method === 'GET' && url.pathname === '/health') return respond(res, 200, { ok: true });
      if (req.method === 'GET' && url.pathname === '/.well-known/jwks.json') return respond(res, 200, { keys: [jwk] });
      if (url.pathname === PREFIX + 'authorize') {
        requireEnrollment();
        if (!['GET','POST'].includes(req.method)) throw fail(405, 'method_not_allowed');
        const params = req.method === 'GET' ? url.searchParams : await read(req, 'form');
        const fields = authorizationRequest(params);
        if (req.method === 'GET') return loginPage(res, 200, fields);
        requireEnrollment();
        const now = clock();
        failureWindow = failureWindow.filter(t => now - t < 60_000);
        if (failureWindow.length >= 10) throw fail(429, 'try_again_later');
        if (params.getAll('password').length !== 1 || !equal(params.get('password'), cfg.password)) {
          failureWindow.push(now);
          return loginPage(res, 401, fields, 'Incorrect password.');
        }
        for (const [code, grant] of codes) if (now >= grant.expiry) codes.delete(code);
        if (codes.size >= 128) throw fail(429, 'try_again_later');
        const code = random();
        codes.set(code, { ...fields, expiry: now + CODE_MS });
        const callback = new URL(fields.redirect_uri);
        callback.searchParams.set('code', code);
        callback.searchParams.set('state', fields.state);
        return respond(res, 303, '', { location: callback.href });
      }
      const operation = url.pathname.startsWith(PREFIX) ? url.pathname.slice(PREFIX.length) : '';
      if (!methods.has(operation)) throw fail(404, 'not_found');
      if (req.method !== 'POST') throw fail(405, 'method_not_allowed');
      if (operation === 'session') requireEnrollment();
      const body = await read(req, 'json');
      if (operation === 'session') {
        const grant = codes.get(body.code);
        codes.delete(body.code);
        if (!grant || clock() >= grant.expiry || !opaque(body.codeVerifier) || !equal(digest(body.codeVerifier).toString('base64url'), grant.code_challenge) || body.redirectUri !== grant.redirect_uri || body.nonce !== grant.nonce || body.state !== grant.state || body.localProfileId !== grant.local_profile_id) throw fail(400, 'invalid_grant');
        requireEnrollment();
        return respond(res, 200, loginSession());
      }
      if (operation === 'refresh') { authenticate(body.refreshToken, 'refresh'); return respond(res, 200, loginSession()); }
      authenticate(/^Bearer (\S+)$/.exec(req.headers.authorization || '')?.[1], 'access');
      if (operation === 'profile') { authenticate(body.refreshToken, 'refresh'); if (body.orgId && body.orgId !== 'personal') throw fail(400, 'invalid_org'); return respond(res, 200, loginSession()); }
      if (operation === 'logout') { authenticate(body.refreshToken, 'refresh'); return respond(res, 200, {}); }
      if (operation === 'org' && body.orgId !== 'personal') throw fail(400, 'invalid_org');
      if (operation === 'org' || operation === 'capabilities') return respond(res, 200, account());
      const pub = typeof body.hostPublicKeyB64 === 'string' ? Buffer.from(body.hostPublicKeyB64, 'base64') : Buffer.alloc(0);
      const id = digest(pub).toString('base64url').slice(0,16);
      if (pub.length !== 32 || pub.toString('base64') !== body.hostPublicKeyB64 || body.relayHostId !== id) throw fail(400, 'invalid_host');
      if (!cfg.hosts.has(id)) throw fail(403, 'host_not_allowed');
      const relay = issue({ aud: 'orca-relay', prof: 'owner', org: 'personal', purpose: 'host-control', relayHostId: id }, RELAY_SECONDS);
      return respond(res, 200, { relayToken: relay.token, expiresAt: relay.expiry });
    } catch (err) { if (!res.headersSent) respond(res, err.status || 400, err.status ? { error: err.message } : { error: 'invalid_request' }); else res.destroy(); }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) createAuthService().listen(Number(process.env.PORT || 8081), '0.0.0.0');
