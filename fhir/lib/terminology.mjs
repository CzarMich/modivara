import http from 'node:http';
import https from 'node:https';
import { approvedURL, publicLookup } from './network.mjs';
import { fail } from './common.mjs';
import { terminologyAuthentication } from './terminology-auth.mjs';
import {qualifyTerminology} from './terminology-qualification.mjs';

// This loopback bridge keeps deployment-owned credentials out of Java command
// arguments, child environments, diagnostic output and project/model parameters.
export async function terminologyBridge() {
  const configured=process.env.FHIR_TERMINOLOGY_URL;
  if(!configured)return null;
  const target=approvedURL(configured,{allowedOrigins:(process.env.FHIR_TERMINOLOGY_ORIGINS || '').split(',')});
  if(target.search)fail('TERMINOLOGY_URL','Terminology URL cannot contain credentials or query parameters.');
  let unavailable=false,qualifying=false;
  const used=[];
  const capture=(resource)=>{
    if(!resource||typeof resource!=="object")return;
    if(resource.resourceType==="CodeSystem"&&resource.url)capture({system:resource.url,version:resource.version});
    if(typeof resource.system==="string"&&!(resource.system.startsWith("http://hl7.org/fhir/")||resource.system.startsWith("http://terminology.hl7.org/")||resource.system.startsWith("urn:ietf:")))used.push({system:resource.system,version:resource.version||resource.systemVersion||null});
    if(resource.resourceType==="Parameters"){
      const p=Object.fromEntries((resource.parameter||[]).map(v=>[v.name,Object.entries(v).find(([key])=>key.startsWith("value"))?.[1]]));
      if(p.system)capture({system:p.system,version:p.systemVersion||p.version});
    }
    for(const value of Object.values(resource))if(value&&typeof value==="object")Array.isArray(value)?value.forEach(capture):capture(value);
  };
  const server=http.createServer(async(req,res)=>{
    // Java is confined to this bridge. It cannot turn the bridge into an open proxy.
    const request=new URL(req.url,'http://127.0.0.1');
    if(!['GET','POST'].includes(req.method)||!/^\/(?:metadata|ValueSet(?:\/\$[A-Za-z-]+)?|CodeSystem(?:\/\$[A-Za-z-]+)?|ConceptMap(?:\/\$[A-Za-z-]+)?|\$[A-Za-z-]+)?$/.test(request.pathname)){res.writeHead(403).end();return;}
    let bytes=0;const parts=[];
    for await(const data of req){bytes+=data.length;if(bytes>5_000_000){res.writeHead(413).end();return;}parts.push(data);}
    if(!qualifying){capture(Object.fromEntries(request.searchParams));try{capture(JSON.parse(Buffer.concat(parts).toString()));}catch{}}
    const url=new URL(target);url.pathname=target.pathname.replace(/\/$/,'')+request.pathname;url.search=request.search;
    const send=async(refresh=false)=>{
      const token=await terminologyAuthentication.bearer(refresh);
      const headers={accept:'application/fhir+json',...(req.headers['content-type']?{'content-type':req.headers['content-type']}:{}),...(token?{authorization:`Bearer ${token}`}:{})};
      const upstream=https.request(url,{method:req.method,headers,timeout:30_000,lookup:publicLookup},response=>{
        if(response.statusCode===401 && !refresh && terminologyAuthentication.managed()) {response.resume();void send(true).catch(()=>{unavailable=true;if(!res.headersSent)res.writeHead(502);res.end();});return;}
        if(response.statusCode>=300&&response.statusCode<400){unavailable=true;response.resume();res.writeHead(502).end();return;}
        if(response.statusCode>=500 || response.statusCode===401 || response.statusCode===403)unavailable=true;
        res.writeHead(response.statusCode,{'content-type':response.headers['content-type'] || 'application/fhir+json'});
        const responseParts=[];let size=0;response.on('data',data=>{size+=data.length;if(size>20_000_000){unavailable=true;upstream.destroy();res.destroy();}else{responseParts.push(data);res.write(data);}});response.on('end',()=>{if(!qualifying){try{capture(JSON.parse(Buffer.concat(responseParts).toString()));}catch{}}res.end();});response.on('error',()=>{unavailable=true;res.destroy();});
      });
      upstream.on('timeout',()=>upstream.destroy());upstream.on('error',()=>{unavailable=true;if(!res.headersSent)res.writeHead(502);res.end();});
      upstream.end(Buffer.concat(parts));
    };
    try{await send();}catch{unavailable=true;res.writeHead(502).end();}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const port=server.address().port;
  const base="http://127.0.0.1:"+port;
  return {qualify:async()=>{
    if(!process.env.FHIR_TERMINOLOGY_QUALIFICATION_POLICY)return null;
    let policy;try{policy=JSON.parse(process.env.FHIR_TERMINOLOGY_QUALIFICATION_POLICY);}catch{return{status:"failed",reason:"Invalid managed qualification policy",scopes:[]};}
    qualifying=true;
    try{return await qualifyTerminology(async(path,body)=>{const response=await fetch(base+path,{method:body?"POST":"GET",headers:body?{"Content-Type":"application/fhir+json"}:{},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(35000)});return{status:response.status,resource:await response.json()};},policy);}finally{qualifying=false;}
  },usedSystems:()=>[...new Map(used.map(s=>[s.system+"|"+s.version,s])).values()],url:base,socket:`127.0.0.1:${port}`,unavailable:()=>unavailable,close:()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);})};
}
export function javaPolicy(socket) {
  return `grant {\npermission java.io.FilePermission "<<ALL FILES>>", "read,write,delete,execute";\npermission java.lang.RuntimePermission "*";\npermission java.util.PropertyPermission "*", "read,write";\npermission java.lang.reflect.ReflectPermission "*";\npermission java.security.SecurityPermission "*";\npermission java.net.NetPermission "*";\npermission java.util.logging.LoggingPermission "control";\npermission java.lang.management.ManagementPermission "monitor";\n${socket?`permission java.net.SocketPermission "${socket}", "connect,resolve";`:''}\n};\n`;
}
