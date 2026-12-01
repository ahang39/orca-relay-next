import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { createAuthService } from './auth.mjs';

const random = () => randomBytes(32).toString('base64url');
const hash = data => createHash('sha256').update(data).digest('base64url');
const fixtureKey = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({format:'pem',type:'pkcs8'});
const pub = randomBytes(32);
const host = hash(pub).slice(0,16);
const fixturePassword = 'local-test-password-not-a-real-secret';
const prefix = '/v1/desktop/auth/';

async function harness(t, overrides = {}) {
  let time = Date.now();
  const env = { AUTH_ISSUER:'https://auth.example.test', AUTH_PASSWORD:fixturePassword, AUTH_SIGNING_KEY:fixtureKey, AUTH_ALLOWED_RELAY_HOSTS:host, AUTH_ENROLLMENT_UNTIL:new Date(time + 600_000).toISOString(), ...overrides };
  const server = createAuthService(env, () => time);
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (endpoint, payload, token) => fetch(base+prefix+endpoint,{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:`Bearer ${token}`}:{})},body:JSON.stringify(payload),redirect:'manual'});
  async function authorize(overrides={}) {
    const verifier=random(), nonce=random(), state=random(), redirectUri='http://127.0.0.1:54321/auth/callback', localProfileId='test-profile';
    const fields={client_id:'orca-desktop',response_type:'code',redirect_uri:redirectUri,scope:'openid profile email offline_access',nonce,state,code_challenge:hash(verifier),code_challenge_method:'S256',local_profile_id:localProfileId,...overrides};
    const res=await fetch(base+prefix+'authorize',{method:'POST',body:new URLSearchParams({...fields,password:fixturePassword}),redirect:'manual'});
    assert.equal(res.status,303); const callback=new URL(res.headers.get('location')); assert.equal(callback.searchParams.get('state'),state);
    return {code:callback.searchParams.get('code'),codeVerifier:verifier,nonce,state,redirectUri,localProfileId};
  }
  return {base, post, authorize, advance:ms=>{time+=ms}, env};
}

test('official desktop contract, host allowlist and token types',async t=>{
  const h=await harness(t); const grant=await h.authorize(); const result=await h.post('session',grant); assert.equal(result.status,200); const session=await result.json();
  assert.equal(session.cloud.userId,'owner'); assert.equal(session.capabilities.flags['relay.use'],true);
  assert.equal((await h.post('session',grant)).status,400);
  assert.equal((await h.post('capabilities',{},session.accessToken)).status,200);
  assert.equal((await h.post('capabilities',{},session.refreshToken)).status,401);
  assert.equal((await h.post('profile',{},session.accessToken)).status,401);
  assert.equal((await h.post('profile',{refreshToken:session.refreshToken},session.accessToken)).status,200);
  assert.equal((await h.post('refresh',{refreshToken:session.accessToken})).status,401);
  const relay=await h.post('relay-token',{relayHostId:host,hostPublicKeyB64:pub.toString('base64')},session.accessToken); assert.equal(relay.status,200); const auth=await relay.json();
  assert.deepEqual(Object.keys(auth).sort(),['expiresAt','relayToken']); const claims=JSON.parse(Buffer.from(auth.relayToken.split('.')[1],'base64url')); assert.equal(claims.aud,'orca-relay');assert.equal(claims.relayHostId,host);assert.equal(claims.exp-claims.iat,300);
  const other=randomBytes(32); assert.equal((await h.post('relay-token',{relayHostId:hash(other).slice(0,16),hostPublicKeyB64:other.toString('base64')},session.accessToken)).status,403);
  assert.equal((await h.post('relay-token',{relayHostId:host,hostPublicKeyB64:other.toString('base64')},session.accessToken)).status,400);
  const keys=await (await fetch(h.base+'/.well-known/jwks.json')).json(); assert.equal(keys.keys.length,1);assert.equal(keys.keys[0].d,undefined);
  h.advance(601000); assert.equal((await fetch(h.base+prefix+'authorize')).status,403);
  assert.equal((await h.post('refresh',{refreshToken:session.refreshToken})).status,200);
  assert.equal((await h.post('relay-token',{relayHostId:host,hostPublicKeyB64:pub.toString('base64')},session.accessToken)).status,200);
});

test('PKCE binds all authorization context and consumes failed codes',async t=>{
  const h=await harness(t);
  for(const [field,value] of [['nonce',random()],['state',random()],['localProfileId','other'],['codeVerifier',random()],['redirectUri','http://127.0.0.1:12345/auth/callback']]){
    const grant=await h.authorize(); assert.equal((await h.post('session',{...grant,[field]:value})).status,400,field);assert.equal((await h.post('session',grant)).status,400,'spent');
  }
  const grant=await h.authorize(); h.advance(301000); assert.equal((await h.post('session',grant)).status,400);
});

test('default closed; malformed requests and unknown routes denied',async t=>{
  const h=await harness(t,{AUTH_ENROLLMENT_UNTIL:''}); assert.equal((await fetch(h.base+prefix+'authorize')).status,403);assert.equal((await h.post('session',{})).status,403);assert.equal((await h.post('connector-token',{})).status,404);assert.equal((await h.post('refresh',{refreshToken:'invalid'})).status,401);assert.equal((await fetch(h.base+prefix+'refresh')).status,405); assert.equal((await fetch(h.base+'/health')).status,200);
});

test('malformed and oversized requests, wrong password, loopback restrictions',async t=>{
  const h=await harness(t);const url=h.base+prefix+'authorize';const q={client_id:'orca-desktop',response_type:'code',redirect_uri:'https://attacker.example/auth/callback',scope:'openid',nonce:random(),state:random(),code_challenge:random(),code_challenge_method:'S256',local_profile_id:'test'};
  assert.equal((await fetch(url+'?'+new URLSearchParams(q))).status,400);q.redirect_uri='http://127.0.0.1:54321/auth/callback';const page=await fetch(url+'?'+new URLSearchParams(q));assert.equal(page.status,200);assert.match(page.headers.get('content-security-policy'), /form-action 'self' http:\/\/127\.0\.0\.1:54321\/auth\/callback;/);
  const dup=new URLSearchParams(q);dup.append('state',random());assert.equal((await fetch(url+'?'+dup)).status,400);
  const retry=await fetch(url,{method:'POST',body:new URLSearchParams({...q,password:'wrong'})});assert.equal(retry.status,401);assert.equal(retry.headers.get('content-security-policy'),page.headers.get('content-security-policy'));
  assert.equal((await fetch(h.base+prefix+'refresh',{method:'POST',body:'abc'})).status,415);
  assert.equal((await h.post('refresh',{refreshToken:'x'.repeat(17000)})).status,413);
});
