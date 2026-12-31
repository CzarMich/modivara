import test from 'node:test';
import assert from 'node:assert/strict';
import { managedTerminologyAuth } from '../lib/terminology-auth.mjs';

test('managed native validator auth renews, coalesces, rotates and fails closed',async()=>{
 let clock=0,calls=0,reject=false;
 let content=JSON.stringify({token_url:'https://auth.example.org/token',client_id:'synthetic',client_secret:'private-fixture'});
 const auth=managedTerminologyAuth({env:{FHIR_TERMINOLOGY_OAUTH_FILE:'/private/fixture.json'},now:()=>clock,readFile:async()=>Buffer.from(content),request:async(url,fields)=>{
  assert.equal(url.href,'https://auth.example.org/token');assert.equal(fields.grant_type,'client_credentials');calls++;if(reject)throw new Error('private-fixture');
  return {access_token:`synthetic-token-${calls}`,token_type:'Bearer',expires_in:100};
 }});
 const first=await auth.bearer();assert.equal(await auth.bearer(),first);assert.equal(calls,1);
 clock=91000;const values=await Promise.all([auth.bearer(),auth.bearer()]);assert.equal(calls,2);assert.equal(values[0],values[1]);assert.notEqual(first,values[0]);
 await auth.bearer(true);assert.equal(calls,3);
 content+='\n';await auth.bearer();assert.equal(calls,4);
 reject=true;await assert.rejects(auth.bearer(true),e=>e.code==='TERMINOLOGY_OAUTH_UNAVAILABLE'&&!e.message.includes('private-fixture'));
 await assert.rejects(auth.bearer(),e=>e.code==='TERMINOLOGY_OAUTH_UNAVAILABLE');
});
test('conflicting deployment authentication and invalid token lifetime are rejected',async()=>{
 const conflict=managedTerminologyAuth({env:{FHIR_TERMINOLOGY_OAUTH_FILE:'/x',FHIR_TERMINOLOGY_TOKEN_FILE:'/y'}});
 await assert.rejects(conflict.bearer(),e=>e.code==='TERMINOLOGY_CONFIGURATION_INVALID');
 const bad=managedTerminologyAuth({env:{FHIR_TERMINOLOGY_OAUTH_FILE:'/x'},readFile:async()=>Buffer.from(JSON.stringify({token_url:'https://auth.example.org/token',client_id:'x',client_secret:'y'})),request:async()=>({access_token:'token',token_type:'Bearer',expires_in:0})});
 await assert.rejects(bad.bearer(),e=>e.code==='TERMINOLOGY_OAUTH_UNAVAILABLE');
});
