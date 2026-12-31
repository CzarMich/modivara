import https from 'node:https';
import path from 'node:path';
import { readFile as readSecret } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { approvedURL, publicLookup } from './network.mjs';
import { fail } from './common.mjs';

async function tokenRequest(url, fields) {
  const body = new URLSearchParams(fields).toString();
  return new Promise((resolve, reject) => {
    const req = https.request(url, {method:'POST', lookup:publicLookup, timeout:30_000,
      headers:{accept:'application/json','content-type':'application/x-www-form-urlencoded','content-length':Buffer.byteLength(body)}}, res => {
      if (res.statusCode !== 200 || Number(res.headers['content-length'] || 0) > 32768) {res.resume();reject(new Error('oauth unavailable'));return;}
      let size=0;const chunks=[];
      res.on('data', chunk=>{size+=chunk.length;if(size>32768)res.destroy(new Error('oauth response limit'));else chunks.push(chunk);});
      res.on('end',()=>{try{resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));}catch{reject(new Error('oauth response invalid'));}});
      res.on('error',reject);
    });
    req.on('timeout',()=>req.destroy(new Error('oauth timeout')));req.on('error',reject);req.end(body);
  });
}

// Dependency injection is in-process testing only; tool/project input cannot configure authentication.
export function managedTerminologyAuth({env=process.env, readFile=readSecret, request=tokenRequest, now=Date.now}={}) {
  let cached, expires=0, fingerprint, pending;
  async function bearer(force=false) {
    const oauth=env.FHIR_TERMINOLOGY_OAUTH_FILE;
    const tokenFile=env.FHIR_TERMINOLOGY_TOKEN_FILE;
    if(oauth && tokenFile)fail('TERMINOLOGY_CONFIGURATION_INVALID','Choose one deployment-owned authentication method.');
    if(!oauth) {
      if(!tokenFile)return '';
      if(!path.isAbsolute(tokenFile))fail('TERMINOLOGY_CREDENTIAL_INVALID','Invalid managed credential configuration.');
      const token=(await readFile(tokenFile,'utf8')).trim();
      if(!token || token.length>16384 || /[\s\x00-\x1f\x7f]/.test(token))fail('TERMINOLOGY_CREDENTIAL_INVALID','Invalid managed credential configuration.');
      return token;
    }
    if(pending)return pending;
    pending=(async()=>{
      try {
        if(!path.isAbsolute(oauth))throw new Error();
        const bytes=await readFile(oauth);
        if(Buffer.byteLength(bytes)>16384)throw new Error();
        const hash=createHash('sha256').update(bytes).digest('hex');
        if(!force && cached && fingerprint===hash && now()<expires)return cached;
        cached=undefined;
        const config=JSON.parse(bytes.toString());
        if(!config || Array.isArray(config) || Object.keys(config).some(k=>!['token_url','client_id','client_secret','scope','audience'].includes(k)))throw new Error();
        for(const key of ['token_url','client_id','client_secret'])if(typeof config[key]!=='string'||!config[key])throw new Error();
        const url=approvedURL(config.token_url,{allowedOrigins:(env.FHIR_TERMINOLOGY_OAUTH_ORIGINS || new URL(config.token_url).origin).split(',')});
        if(url.search)throw new Error();
        const fields={grant_type:'client_credentials',client_id:config.client_id,client_secret:config.client_secret};
        for(const key of ['scope','audience'])if(config[key]!==undefined){if(typeof config[key]!=='string'||!config[key])throw new Error();fields[key]=config[key];}
        const value=await request(url,fields);
        if(typeof value.access_token!=='string'||!value.access_token||value.access_token.length>16384||/[\s\x00-\x1f\x7f]/.test(value.access_token)||String(value.token_type).toLowerCase()!=='bearer'||!Number.isFinite(value.expires_in)||value.expires_in<=0||value.expires_in>86400)throw new Error();
        cached=value.access_token;fingerprint=hash;expires=now()+(value.expires_in-Math.min(30,value.expires_in/10))*1000;
        return cached;
      } catch {fail('TERMINOLOGY_OAUTH_UNAVAILABLE','Managed terminology authentication could not complete.');}
    })();
    try{return await pending;}finally{pending=undefined;}
  }
  return {bearer, managed:()=>Boolean(env.FHIR_TERMINOLOGY_OAUTH_FILE)};
}
export const terminologyAuthentication=managedTerminologyAuth();
