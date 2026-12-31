import {createHash} from "node:crypto";
const hash=value=>createHash("sha256").update(JSON.stringify(value??null)).digest("hex");
const value=(resource,name)=>{const p=resource.parameter?.find(p=>p.name===name);return p&&Object.entries(p).find(([key])=>key.startsWith("value"))?.[1];};
export async function qualifyTerminology(request,policy){
 const checks=[],scopes=[];
 const evidence={status:"failed",kind:"scoped-adapter-contract",hl7Certification:false,clinicalApproval:false,checkedAt:new Date().toISOString(),policySha256:hash(policy),checks,scopes};
 try{
  if(policy&&Object.keys(policy).some(k=>!["version","systems"].includes(k)))throw Error("Invalid deployment qualification fields");
  if(!policy||policy.version!==1||!Array.isArray(policy.systems)||!policy.systems.length||policy.systems.length>10)throw Error("Invalid deployment qualification policy");
  const check=async(name,path,body,verify)=>{
   const result=await request(path,body),success=result.status===200&&verify(result.resource);
   checks.push({name,success,http:result.status,responseSha256:hash(result.resource)});
   if(!success)throw Error("Terminology qualification failed: "+name);
   return result.resource;
  };
  const metadata=await check("FHIR capability statement","/metadata",null,r=>r.resourceType==="CapabilityStatement"&&r.fhirVersion==="4.0.1");
  await check("Terminology capabilities","/metadata?mode=terminology",null,r=>r.resourceType==="TerminologyCapabilities");
  evidence.server={software:metadata.software,metadataSha256:hash(metadata)};
  for(const system of policy.systems){
   const canonical=new URL(system.system);if(canonical.username||canonical.password||canonical.search||canonical.hash||!["http:","https:","urn:"].includes(canonical.protocol))throw Error("Invalid qualification system identifier");
   if(Object.keys(system).some(k=>!["system","version","positiveCode","outsideCode","invalidCode"].includes(k)))throw Error("Invalid qualification fixture fields");
   if(!system.system||!system.version||!system.positiveCode||!system.outsideCode||!system.invalidCode||system.positiveCode===system.outsideCode)throw Error("Incomplete terminology qualification fixture");
   const query={system:system.system,version:system.version};
   await check("Lookup "+system.system,"/CodeSystem/$lookup?"+new URLSearchParams({...query,code:system.positiveCode}),null,r=>r.resourceType==="Parameters"&&value(r,"code")===system.positiveCode&&value(r,"version")===system.version);
   await check("Default edition confirmed "+system.system,"/CodeSystem/$lookup?"+new URLSearchParams({system:system.system,code:system.positiveCode}),null,r=>r.resourceType==="Parameters"&&value(r,"code")===system.positiveCode&&value(r,"version")===system.version);
   for(const [code,expected,label]of [[system.positiveCode,true,"valid"],[system.outsideCode,true,"outside code is real"],[system.invalidCode,false,"invalid"]]){
    await check("Code validity "+label+" "+system.system,"/CodeSystem/$validate-code?"+new URLSearchParams({...query,code}),null,r=>r.resourceType==="Parameters"&&value(r,"result")===expected&&(!expected||value(r,"version")===system.version));
   }
   await check("Uninstalled edition rejected "+system.system,"/CodeSystem/$validate-code?"+new URLSearchParams({system:system.system,version:"invalid-modivara-edition",code:system.positiveCode}),null,r=>r.resourceType==="Parameters"&&value(r,"result")===false);
   const vs={resourceType:"ValueSet",url:"https://example.org/modivara/qualification/"+hash(system).slice(0,16),version:"1.0.0",status:"draft",compose:{include:[{system:system.system,version:system.version,concept:[{code:system.positiveCode}]}]}};
   await check("Versioned inline expansion "+system.system,"/ValueSet/$expand",{resourceType:"Parameters",parameter:[{name:"valueSet",resource:vs}]},r=>r.resourceType==="ValueSet"&&r.expansion?.total===1&&r.expansion.contains?.some(c=>c.system===system.system&&c.version===system.version&&c.code===system.positiveCode));
   for(const [code,expected]of [[system.positiveCode,true],[system.outsideCode,false]]){
    await check("Explicit membership "+expected+" "+system.system,"/ValueSet/$validate-code",{resourceType:"Parameters",parameter:[{name:"valueSet",resource:vs},{name:"system",valueUri:system.system},{name:"systemVersion",valueString:system.version},{name:"code",valueCode:code}]},r=>r.resourceType==="Parameters"&&value(r,"result")===expected&&value(r,"valueSetVersion")==="1.0.0");
   }
   const invalidVs=structuredClone(vs);invalidVs.compose.include[0].concept=[{code:system.invalidCode}];
   await check("Invalid enumerated code rejected "+system.system,"/ValueSet/$validate-code",{resourceType:"Parameters",parameter:[{name:"valueSet",resource:invalidVs},{name:"system",valueUri:system.system},{name:"systemVersion",valueString:system.version},{name:"code",valueCode:system.invalidCode}]},r=>r.resourceType==="Parameters"&&value(r,"result")===false);
   scopes.push({system:system.system,version:system.version,defaultVersionVerified:true,operations:["lookup","code-validity","explicit-valueset-membership","explicit-valueset-expansion"],displayValidation:"not-qualified",clinicalSemantics:"not-established"});
  }
  evidence.status="passed";
 }catch(error){evidence.reason=String(error.message).slice(0,500);}
 return evidence;
}
export function qualificationCovers(qualification,used){return qualification?.status==="passed"&&used.every(request=>qualification.scopes.some(scope=>scope.system===request.system&&(request.version?request.version===scope.version:scope.defaultVersionVerified===true)));}
