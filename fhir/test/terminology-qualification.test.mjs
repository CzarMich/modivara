import test from "node:test";
import assert from "node:assert/strict";
import {qualifyTerminology,qualificationCovers} from "../lib/terminology-qualification.mjs";
const policy={version:1,systems:[{system:"https://example.org/codes",version:"1",positiveCode:"a",outsideCode:"b",invalidCode:"invalid"}]};
const parameters=values=>({resourceType:"Parameters",parameter:Object.entries(values).map(([name,value])=>({name,[typeof value==="boolean"?"valueBoolean":"valueString"]:value}))});
const fixture=async(path,body)=>{
 const url=new URL("https://example.org"+path),code=url.searchParams.get("code"),version=url.searchParams.get("version");
 if(path==="/metadata")return{status:200,resource:{resourceType:"CapabilityStatement",fhirVersion:"4.0.1"}};
 if(path.startsWith("/metadata?"))return{status:200,resource:{resourceType:"TerminologyCapabilities"}};
 if(path.startsWith("/CodeSystem/$lookup"))return{status:200,resource:parameters({code,version:version||"1"})};
 if(path.startsWith("/CodeSystem/$validate-code"))return{status:200,resource:parameters({result:version==="1"&&code!=="invalid",version})};
 const vs=body.parameter.find(p=>p.name==="valueSet").resource;
 if(path.startsWith("/ValueSet/$expand"))return{status:200,resource:{...vs,expansion:{total:1,contains:[{system:vs.compose.include[0].system,version:"1",code:"a"}]}}};
 return{status:200,resource:parameters({result:body.parameter.find(p=>p.name==="code").valueCode==="a",valueSetVersion:"1.0.0"})};
};
test("measured qualification records the real operation scope and checks both positive and negative controls",async()=>{
 const q=await qualifyTerminology(fixture,policy);assert.equal(q.status,"passed");assert.equal(q.checks.length,12);assert.equal(q.hl7Certification,false);
 assert.equal(qualificationCovers(q,[{system:policy.systems[0].system,version:"1"}]),true);
 assert.equal(qualificationCovers(q,[{system:policy.systems[0].system,version:"2"}]),false);
 assert.equal(qualificationCovers(q,[{system:"https://unknown.example/codes"}]),false);
});
test("an always-green server or unsupported expansion cannot be marked qualified",async()=>{
 const always=await qualifyTerminology(async(path,body)=>path.startsWith("/CodeSystem/$validate-code")?{status:200,resource:parameters({result:true,version:"1"})}:fixture(path,body),policy);
 assert.equal(always.status,"failed");assert.match(always.reason,/invalid/);
 const missing=await qualifyTerminology(async(path,body)=>path.startsWith("/ValueSet/$expand")?{status:404,resource:{resourceType:"OperationOutcome"}}:fixture(path,body),policy);
 assert.equal(missing.status,"failed");assert.equal(qualificationCovers(missing,[]),false);
});
