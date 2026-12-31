import test from "node:test";
import assert from "node:assert/strict";
import {generatedProfileNarrative} from "../lib/narrative.mjs";
test("generated narratives retain all metadata and exact declared/effective constraints as escaped XHTML",()=>{
 const resource={resourceType:"StructureDefinition",id:"synthetic",title:"A <script>title</script>",url:"https://example.org/profile",version:"1",description:"A & B",differential:{element:[{id:"Patient.active",path:"Patient.active",min:1,fixedBoolean:true}]},snapshot:{element:[{id:"Patient",path:"Patient",max:"1"},{id:"Patient.active",path:"Patient.active",min:1,fixedBoolean:true}]}};
 const text=generatedProfileNarrative(resource);
 assert.equal(text.status,"generated");assert.match(text.div,/xmlns="http:\/\/www.w3.org\/1999\/xhtml"/);assert.match(text.div,/&lt;script&gt;/);assert.doesNotMatch(text.div,/<script>/);assert.match(text.div,/fixedBoolean/);assert.match(text.div,/Resolved elements/);assert.match(text.div,/Authored constraints/);
 assert.equal(resource.text,undefined);
 assert.equal(generatedProfileNarrative({...resource,text:{status:"additional",div:"original"}}),null);
});
