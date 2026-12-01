// Run only against a disposable local Compose project and synthetic credentials.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';

const env = process.env;
if (!/^orca-auth-contract-test-[a-f0-9]{12}$/.test(env.COMPOSE_PROJECT_NAME || '') || !env.AUTH_PORT || !env.RELAY_PORT || !env.TEST_HOST_PUBLIC_KEY) throw new Error('Disposable test configuration required');
const auth = `http://127.0.0.1:${env.AUTH_PORT}/v1/desktop/auth/`;
const relay = `http://127.0.0.1:${env.RELAY_PORT}`;
const random = () => randomBytes(32).toString('base64url');
const digest = v => createHash('sha256').update(v).digest('base64url');
const json = (url, data, token) => fetch(url,{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:`Bearer ${token}`}:{})},body:JSON.stringify(data),redirect:'manual'});

test('rewritten Auth issues tokens accepted by real upstream Relay through Guard',async()=>{
  const verifier=random(),state=random(),nonce=random(),redirectUri='http://127.0.0.1:12345/auth/callback',localProfileId='test';
  const fields={client_id:'orca-desktop',response_type:'code',redirect_uri:redirectUri,scope:'openid profile email offline_access',nonce,state,code_challenge:digest(verifier),code_challenge_method:'S256',local_profile_id:localProfileId,password:env.AUTH_PASSWORD};
  const login=await fetch(auth+'authorize',{method:'POST',body:new URLSearchParams(fields),redirect:'manual'});assert.equal(login.status,303);
  const code=new URL(login.headers.get('location')).searchParams.get('code');const exchange=await json(auth+'session',{code,codeVerifier:verifier,state,nonce,redirectUri,localProfileId});assert.equal(exchange.status,200);const session=await exchange.json();
  const pub=Buffer.from(env.TEST_HOST_PUBLIC_KEY,'base64'),relayHostId=digest(pub).slice(0,16);const body={relayHostId,hostPublicKeyB64:pub.toString('base64')};
  const tokenResponse=await json(auth+'relay-token',body,session.accessToken);assert.equal(tokenResponse.status,200);const token=(await tokenResponse.json()).relayToken;
  const request={v:1,relayHostId,reconnect:true};const response=await json(relay+'/v1/assign',request,token);assert.equal(response.status,200,await response.clone().text());const assignment=await response.json();assert.equal(assignment.cellUrl,env.RELAY_ORIGIN);assert.equal(assignment.v,1);assert.ok(assignment.lease);
  assert.equal((await json(relay+'/v1/assign',request,session.accessToken)).status,401);
  assert.equal((await json(relay+'/v1/assign',{...request,relayHostId:'AAAAAAAAAAAAAAAA'},token)).status,403);
  assert.equal((await fetch(relay+'/v1/admin/drain')).status,404);
  assert.equal((await fetch(relay+'/ready')).status,200);
});
