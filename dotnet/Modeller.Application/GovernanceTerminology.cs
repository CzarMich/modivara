using System.Text.Json.Nodes;
using Modeller.Core;

namespace Modeller.Application;

/// <summary>Derives terminology work from actual models; operator/catalogue results are checked, not caller success claims.</summary>
public static class GovernanceTerminology
{
    private static string S(JsonObject o,string key)=>KnowledgeCorpus.Text(o,key,"");
    public static async Task<JsonObject> Evaluate(SnapshotRepository repository,JsonObject source,IEnumerable<JsonObject> models,ModellingIdentity actor,RemoteDefinitions remote,CancellationToken cancellation)
    {
        var standard=KnowledgeCorpus.Text(source,"standard","openEHR");var project=S(source,"project");
        var inventory=new JsonArray();var reports=new JsonArray();var unresolved=new JsonArray();
        void Coding(string system,string code,string version,string? location=null)=>inventory.Add(new JsonObject{["kind"]="code_system",["canonical"]=system,["version"]=version,["code"]=code,["location"]=location});
        void Set(string canonical,string? location=null){var split=canonical.Split('|');inventory.Add(new JsonObject{["kind"]="value_set",["canonical"]=split[0],["version"]=split.Length==2?split[1]:"",["location"]=location});}
        foreach(var model in models){
            var path=S(model,"path");var content=S(model,"content");
            if(standard=="FHIR"){
                void Walk(JsonNode? n,string location){
                    if(n is JsonObject o){
                        if(o["binding"] is JsonObject binding&&binding["valueSet"] is JsonValue value)Set(value.GetValue<string>(),location+"/binding");
                        if(o["system"] is JsonValue system&&o["code"] is JsonValue code)Coding(system.GetValue<string>(),code.GetValue<string>(),S(o,"version"),location);
                        foreach(var p in o)Walk(p.Value,location+"/"+p.Key);
                    }else if(n is JsonArray array)for(var i=0;i<array.Count;i++)Walk(array[i],location+"/"+i);
                }
                Walk(Data.ParseStrict(System.Text.Encoding.UTF8.GetBytes(content)),path);
            }else if(path.EndsWith(".opt",StringComparison.Ordinal)){
                var inspected=XmlTerminologyInspection.Inspect(content,"opt");
                foreach(var binding in (inspected["existing_bindings"] as JsonArray??[]))unresolved.Add(new JsonObject{["reason"]="EXTERNAL_ONTOLOGY_BINDING_EDITION_REQUIRES_EXPLICIT_QUALIFICATION",["binding"]=binding?.DeepClone()});
                foreach(var slot in ((JsonArray)inspected["slots"]!).OfType<JsonObject>()){
                    foreach(var coding in ((JsonArray)slot["codings"]!).OfType<JsonObject>()){
                        var system=S(coding,"terminology_id");
                        if(system=="local")continue; // Native OPT/archetype validation resolves local definitions.
                        if(system=="openehr"){
                            try{
                                var corpus=new KnowledgeCorpus(Environment.GetEnvironmentVariable("MODELLER_RESOURCE_ROOT")??"/app/resources");
                                var found=corpus.Resolve(new JsonObject{["input"]=S(coding,"code")});
                                reports.Add(new JsonObject{["kind"]="openehr_support_terminology",["code"]=S(coding,"code"),["result"]=found});
                            }catch(ProcessingException e){unresolved.Add(new JsonObject{["reason"]=e.Code,["code"]=S(coding,"code")});}
                        }else Coding(system,S(coding,"code"),S(coding,"version"),path+S(slot,"location"));
                    }
                    foreach(var reference in ((JsonArray)slot["existing_references"]!).OfType<JsonObject>()){
                        if(S(reference,"canonical")!="")Set(S(reference,"canonical"),path+S(slot,"location"));
                        else unresolved.Add(new JsonObject{["reason"]="TERMINOLOGY_REFERENCE_UNRESOLVED",["reference"]=reference.DeepClone()});
                    }
                }
                foreach(var finding in ((JsonArray)inspected["findings"]!).OfType<JsonObject>())unresolved.Add(finding.DeepClone());
            }else if(path.EndsWith(".adl",StringComparison.Ordinal)&&new[]{"term_bindings","constraint_bindings","CODE_PHRASE","DV_CODED_TEXT","DV_ORDINAL"}.Any(marker=>content.Contains(marker,StringComparison.Ordinal)))
                unresolved.Add(new JsonObject{["reason"]="ARCHETYPE_CODED_TERMINOLOGY_REQUIRES_EXACT_OPT_OR_NATIVE_INVENTORY",["path"]=path});
        }
        JsonArray pins=[];
        try{
            var lockPath=standard=="FHIR"?"fhir/terminology/qualification-lock.json":"terminology/qualification-lock.json";
            var artifact=repository.Artifact(project,lockPath);
            var document=Data.ParseStrict(System.Text.Encoding.UTF8.GetBytes(S(artifact,"content"))) as JsonObject??throw new ProcessingException("GOVERNANCE_TERMINOLOGY_LOCK_INVALID");
            Data.Keys(document,"schema","resources");
            if(document["schema"]?.GetValue<int>()!=1||document["resources"] is not JsonArray{Count:<=500} rows)throw new ProcessingException("GOVERNANCE_TERMINOLOGY_LOCK_INVALID");
            foreach(var r in rows.OfType<JsonObject>()){Data.Keys(r,"kind","canonical","version");TerminologyWorkspace.Canonical(Data.Required(r,"canonical"));if(S(r,"kind") is not("code_system" or "value_set")||string.IsNullOrWhiteSpace(S(r,"version")))throw new ProcessingException("GOVERNANCE_TERMINOLOGY_LOCK_INVALID");}
            if(rows.OfType<JsonObject>().Count()!=rows.Count)throw new ProcessingException("GOVERNANCE_TERMINOLOGY_LOCK_INVALID");pins=rows;
        }catch(ProcessingException e)when(e.Code=="ARTIFACT_NOT_FOUND"){}
        var service=new TerminologyWorkspace(repository,actor,remote,standard=="FHIR"?"fhir/terminology/catalogue/":"terminology/catalogue/");
        foreach(var item in inventory.OfType<JsonObject>().DistinctBy(x=>Data.Canonical(new JsonArray(x["kind"]?.DeepClone(),x["canonical"]?.DeepClone(),x["version"]?.DeepClone(),x["code"]?.DeepClone())))){
            var canonical=S(item,"canonical");var version=S(item,"version");
            try{
                TerminologyWorkspace.Canonical(canonical);
                var matches=pins.OfType<JsonObject>().Where(p=>S(p,"kind")==S(item,"kind")&&S(p,"canonical")==canonical&&(version==""||S(p,"version")==version)).ToArray();
                if(version==""){if(matches.Length!=1)throw new ProcessingException("GOVERNANCE_TERMINOLOGY_EDITION_REQUIRED");version=S(matches[0],"version");}
                var args=new JsonObject{["project"]=project,["kind"]=S(item,"kind"),["canonical"]=canonical,["version"]=version};
                var entry=(JsonObject)await service.Execute("terminology_catalogue_get",args,cancellation);
                var resource=(JsonObject)entry["resource"]!;
                if(S(resource,"source")=="local"){
                    var namespaces=Data.ParseStrict(System.Text.Encoding.UTF8.GetBytes(Environment.GetEnvironmentVariable("GOVERNANCE_LOCAL_TERMINOLOGY_NAMESPACES")??"[\"urn:local:\"]")) as JsonArray??throw new ProcessingException("GOVERNANCE_LOCAL_TERMINOLOGY_POLICY_INVALID");
                    if(!namespaces.OfType<JsonValue>().Select(n=>n.GetValue<string>()).Any(prefix=>prefix.Length>0&&canonical.StartsWith(prefix,StringComparison.Ordinal)))throw new ProcessingException("GOVERNANCE_LOCAL_TERMINOLOGY_AUTHORITY_UNCONFIRMED");
                    if(S(item,"kind")=="code_system"){
                        var validated=await service.Execute("terminology_catalogue_validate",new JsonObject{["project"]=project,["system"]=canonical,["version"]=version,["code"]=S(item,"code")},cancellation);
                        reports.Add(new JsonObject{["request"]=item.DeepClone(),["result"]=validated.DeepClone()});
                        if(validated["valid"]?.GetValue<bool>()!=true)throw new ProcessingException("GOVERNANCE_TERMINOLOGY_CODE_NOT_VALID");
                    }else{
                        // Only a fully enumerated closed local value set can supply closure evidence here.
                        if(resource["dependencies"] is not JsonArray{Count:0}||resource["concepts"] is not JsonArray concepts)throw new ProcessingException("GOVERNANCE_VALUESET_CLOSURE_REQUIRED");
                        foreach(var concept in concepts.OfType<JsonObject>()){
                            if(S(concept,"version")=="")throw new ProcessingException("GOVERNANCE_VALUESET_CODE_EDITION_REQUIRED");
                            var validated=await service.Execute("terminology_catalogue_validate",new JsonObject{["project"]=project,["system"]=S(concept,"system"),["version"]=S(concept,"version"),["code"]=S(concept,"code")},cancellation);
                            reports.Add(new JsonObject{["request"]=concept.DeepClone(),["result"]=validated.DeepClone()});
                            if(validated["valid"]?.GetValue<bool>()!=true)throw new ProcessingException("GOVERNANCE_VALUESET_CODE_NOT_VALID");
                        }
                        reports.Add(new JsonObject{["request"]=item.DeepClone(),["closed_local_value_set"]=entry.DeepClone()});
                    }
                }else{
                    var external=new FhirTerminology(remote);
                    if(S(item,"kind")=="code_system"){
                        var validated=await external.Execute("terminology_validate_code",new JsonObject{["system"]=canonical,["version"]=version,["code"]=S(item,"code")},cancellation);reports.Add(new JsonObject{["request"]=item.DeepClone(),["result"]=validated.DeepClone()});
                        if(validated["valid"]?.GetValue<bool>()!=true||validated["version_confirmed"]?.GetValue<bool>()!=true)throw new ProcessingException("GOVERNANCE_EXTERNAL_CODE_UNQUALIFIED");
                    }else{
                        var expanded=await external.Execute("terminology_expand",new JsonObject{["valueSet"]=canonical,["version"]=version,["count"]=1000,["offset"]=0},cancellation);reports.Add(new JsonObject{["request"]=item.DeepClone(),["result"]=expanded.DeepClone()});
                        if(expanded["version_confirmed"]?.GetValue<bool>()!=true||expanded["page"]?["complete"]?.GetValue<bool>()!=true)throw new ProcessingException("GOVERNANCE_EXTERNAL_VALUESET_CLOSURE_UNCONFIRMED");
                    }
                }
            }catch(ProcessingException e){unresolved.Add(new JsonObject{["request"]=item.DeepClone(),["reason"]=e.Code});}
        }
        return new JsonObject{["status"]=unresolved.Count==0?inventory.Count==0&&reports.Count==0?"NOT_APPLICABLE":"PASS":"INCOMPLETE",["reason"]="Derived actual model terminology; exact selected editions and complete membership/provider confirmations required. Clinical suitability is reviewed separately.",["inventory"]=inventory,["reports"]=reports,["unresolved"]=unresolved};
    }
}
