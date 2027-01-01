using System.Text.Json.Nodes;
using Modeller.Core;
namespace Modeller.Application;

/// <summary>Server-owned native execution. Clinical policy and expert assessment are never inferred from native execution.</summary>
public static class GovernanceQualification
{
    public const string Policy="native-model-review-v2";
    private static string S(JsonObject o,string key)=>KnowledgeCorpus.Text(o,key,"");
    public static JsonObject Manifest(SnapshotRepository repository,string project,string standard){
        var files=new JsonArray();
        foreach(var a in repository.Artifacts(project).OfType<JsonObject>().OrderBy(a=>S(a,"path"),StringComparer.Ordinal)){
            var hash=a["content"] is JsonValue?Data.Hash(S(a,"content")):Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(Convert.FromBase64String(S(a,"content_base64"))));
            if(hash!=S(a,"sha256"))throw new ProcessingException("GOVERNANCE_SOURCE_INTEGRITY_FAILED");
            files.Add(new JsonObject{["path"]=S(a,"path"),["revision"]=S(a,"revision"),["sha256"]=hash,["metadata_sha256"]=Data.Hash(Data.Canonical(a["metadata"]))});
        }
        var assembly=typeof(GovernanceQualification).Assembly.Location;
        return new JsonObject{["schema"]=1,["standard"]=standard,["project"]=project,["project_sha256"]=Data.Hash(Data.Canonical(repository.Project(project))),["files"]=files,["policy"]=Policy,["local_terminology_policy_sha256"]=Data.Hash(Environment.GetEnvironmentVariable("GOVERNANCE_LOCAL_TERMINOLOGY_NAMESPACES")??"[\"urn:local:\"]"),["terminology_provider_sha256"]=Data.Hash(Environment.GetEnvironmentVariable("TERMINOLOGY_FHIR_BASE_URL")??""),["support_terminology_sha256"]=Data.Hash(new KnowledgeCorpus(Environment.GetEnvironmentVariable("MODELLER_RESOURCE_ROOT")??"/app/resources").Resource("openehr://terminology")["text"]!.GetValue<string>()),["native_engine_configuration_sha256"]=Data.Hash(Data.Canonical(new JsonObject{["openEHR"]=Environment.GetEnvironmentVariable("OPENEHR_ENGINE_URL")??"",["FHIR"]=Environment.GetEnvironmentVariable("FHIR_ENGINE_URL")??""})),["native_toolchain_deployment_pin_sha256"]=Data.Hash(Environment.GetEnvironmentVariable("GOVERNANCE_NATIVE_TOOLCHAIN_IDENTITY")??""),["executor_sha256"]=Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(File.ReadAllBytes(assembly))),["native_scope"]=standard=="FHIR"?"R4 4.0.1; SUSHI and HL7 Validator; external terminology not assumed":"RM 1.0.2; ADL/OET/OPT 1.4 bounded legacy; not full AOM"};
    }
    public static string Digest(JsonObject manifest)=>Data.Hash(Data.Canonical(manifest));
    public static JsonObject Retain(JsonObject report){
        var root=Environment.GetEnvironmentVariable("GOVERNANCE_RECEIPT_PATH")??Path.Combine(Path.GetDirectoryName(Environment.GetEnvironmentVariable("GOVERNANCE_DATABASE_PATH")??"/data/governance/audit.sqlite")!,"native-receipts");
        if(!Path.IsPathFullyQualified(root))throw new ProcessingException("GOVERNANCE_RECEIPT_PATH_INVALID");SnapshotRepository.Safe(root);Directory.CreateDirectory(root);
        var bytes=System.Text.Encoding.UTF8.GetBytes(report.ToJsonString());var hash=Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(bytes));var file=Path.Combine(root,hash+".json");SnapshotRepository.Safe(file);
        if(!File.Exists(file)){try{EncryptedCdrStore.WritePrivate(file,bytes);}catch(IOException)when(File.Exists(file)){}}
        if(Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(File.ReadAllBytes(file)))!=hash)throw new ProcessingException("GOVERNANCE_RECEIPT_INTEGRITY_FAILED");
        var summary=(JsonObject)report.DeepClone();summary.Remove("native_receipts");summary.Remove("manifest");summary["native_receipt_sha256"]=hash;summary["native_receipt_id"]=hash+".json";summary["native_receipt_count"]=(report["native_receipts"] as JsonArray)?.Count??0;return summary;
    }
    public static async Task<JsonObject> Execute(SnapshotRepository repository,JsonObject source,JsonObject manifest,StandardsGateway gateway,string tenant,CancellationToken cancellation,JsonObject? view=null,ModellingIdentity? actor=null){
        var project=S(source,"project");var path=S(source,"path");var standard=KnowledgeCorpus.Text(source,"standard","openEHR");var artifact=repository.Artifact(project,path,S(source,"revision"));var artifacts=repository.Artifacts(project).OfType<JsonObject>().ToArray();var checks=new JsonArray();var receipts=new JsonArray();var terminologyModels=new List<JsonObject>();
        void Check(string name,bool ok,string reason,bool invalid=false)=>checks.Add(new JsonObject{["name"]=name,["status"]=ok?"PASS":invalid?"FAIL":"INCOMPLETE",["reason"]=reason});
        async Task<JsonObject?> Native(string operation,string content,JsonArray? dependencies){try{var r=await gateway.Native(operation,content,dependencies,cancellation);receipts.Add(new JsonObject{["operation"]=operation,["report"]=r.DeepClone()});Check(operation+":"+receipts.Count,r["valid"]?.GetValue<bool>()==true,"Actual native engine receipt retained.",true);return r;}catch(ProcessingException e){Check(operation,false,e.Code);return null;}}
        async Task<JsonObject?> Fhir(string operation,JsonObject parameters){try{var r=await gateway.Fhir(operation,parameters,tenant,cancellation);receipts.Add(new JsonObject{["operation"]=operation,["report"]=r.DeepClone()});return r;}catch(ProcessingException e){Check(operation,false,e.Code);return null;}}
        if(standard=="FHIR"){
            var config=FhirWorkspace.Configuration(Data.ParseStrict(System.Text.Encoding.UTF8.GetBytes(S(repository.Artifact(project,FhirWorkspace.ProjectPath),"content"))) as JsonObject??throw new ProcessingException("FHIR_PROJECT_FIELD_REQUIRED"));
            var outputs=artifacts.Where(a=>S(a,"path").StartsWith("fhir/",StringComparison.Ordinal)&&S(a,"path").EndsWith(".json",StringComparison.Ordinal)&&(Data.ParseStrict(System.Text.Encoding.UTF8.GetBytes(S(a,"content"))) as JsonObject)?["resourceType"]?.GetValue<string>()=="StructureDefinition").ToArray();
            terminologyModels.AddRange(outputs);
            var profiles=new JsonArray(outputs.Select(a=>(JsonNode)JsonValue.Create(S(a,"content"))!).ToArray());
            if(path.EndsWith(".fsh",StringComparison.Ordinal)){
                var files=new JsonArray(artifacts.Where(a=>S(a,"path").StartsWith("fhir/input/fsh/",StringComparison.Ordinal)&&S(a,"path").EndsWith(".fsh",StringComparison.Ordinal)).Select(a=>(JsonNode)new JsonObject{["path"]=S(a,"path")[5..],["content"]=S(a,"content")}).ToArray());
                var compiled=await Fhir("fsh.compile",new JsonObject{["project"]=config.DeepClone(),["files"]=files});Check("native_compile",compiled?["success"]?.GetValue<bool>()==true,"Actual SUSHI execution, not imported caller evidence.",true);
                var produced=(compiled?["files"] as JsonArray??[]).OfType<JsonObject>().Where(f=>S(f,"content").Contains("\"StructureDefinition\"",StringComparison.Ordinal)).ToArray();
                Check("compiled_outputs",produced.Length>0&&produced.All(f=>outputs.Count(a=>S(a,"path")=="fhir/"+S(f,"path")&&Data.Hash(S(a,"content"))==Data.Hash(S(f,"content")))==1)&&outputs.Length==produced.Length,"Every generated StructureDefinition must match a stored output at its exact native output path and raw SHA-256; no normalization.",true);
            }else{
                Check("import_representation",artifact["metadata"]?["representation"]?.GetValue<string>()=="imported","Direct native imports require explicit immutable imported representation; no fictitious FSH regeneration.");
                checks.Add(new JsonObject{["name"]="compiled_outputs",["status"]="NOT_APPLICABLE",["reason"]="Exact imported JSON profile is natively validated; no unprovided FSH regeneration claimed."});
            }
            Check("profile_inventory",outputs.Length>0,"At least one exact native StructureDefinition required.");
            foreach(var output in outputs){var validated=await Fhir("artifact.validate",new JsonObject{["project"]=config.DeepClone(),["content"]=S(output,"content"),["profiles"]=profiles.DeepClone()});Check("native_validation:"+S(output,"path"),validated?["structuralValid"]?.GetValue<bool>()==true,"Native structural validity is separate from terminology qualification and publication readiness.",true);}
            var contracts=FhirValidationContracts.Read(repository,project);
            if(contracts.Count>0){
                var instances=artifacts.Where(a=>S(a,"path").StartsWith("fhir/tests/instances/",StringComparison.Ordinal)&&S(a,"path").EndsWith(".json",StringComparison.Ordinal)).ToArray();
                var definitions=outputs.Select(a=>Data.ParseStrict(System.Text.Encoding.UTF8.GetBytes(S(a,"content"))) as JsonObject??throw new ProcessingException("FHIR_VALIDATION_CONTRACT_INVALID")).ToArray();
                var covered=new HashSet<string>(StringComparer.Ordinal);
                Check("group_instance_inventory",instances.Length>0,"Version-bound cross-resource contracts require actual stored synthetic instance evidence.");
                foreach(var instance in instances){
                    var resource=Data.ParseStrict(System.Text.Encoding.UTF8.GetBytes(S(instance,"content"))) as JsonObject??throw new ProcessingException("FHIR_VALIDATION_CONTRACT_INVALID");
                    var grouped=FhirValidationContracts.Apply(resource,new JsonObject(),contracts,definitions);
                    receipts.Add(new JsonObject{["operation"]="group_instance_validation:"+S(instance,"path"),["report"]=grouped.DeepClone()});
                    if(grouped["applicable"]?.GetValue<bool>()!=true)continue;
                    Check("group_instance_validation:"+S(instance,"path"),grouped["valid"]?.GetValue<bool>()==true,"Group context and exact profile editions are checked separately from native instance conformance.",true);
                    foreach(var contract in ((JsonArray)grouped["checks"]!).OfType<JsonObject>())foreach(var profile in contract["seriesProfiles"] as JsonArray??[])covered.Add(profile!.GetValue<string>());
                    // Derive coverage from actual declared profiles, never caller assertions.
                    foreach(var contract in contracts.OfType<JsonObject>())foreach(var url in (JsonArray)contract["seriesProfiles"]!){
                        var canonical=url!.GetValue<string>();
                        if((resource["entry"] as JsonArray??[]).OfType<JsonObject>().Any(e=>(e["resource"]?["meta"]?["profile"] as JsonArray??[]).OfType<JsonValue>().Any(v=>v.GetValue<string>().Split('|')[0]==canonical)))covered.Add(canonical);
                    }
                    var native=await Fhir("artifact.validate",new JsonObject{["project"]=config.DeepClone(),["content"]=S(instance,"content"),["profiles"]=profiles.DeepClone()});
                    Check("native_instance_validation:"+S(instance,"path"),native?["structuralValid"]?.GetValue<bool>()==true,"Actual HL7 Validator instance result retained alongside cross-resource findings.",true);
                }
                Check("group_instance_coverage",contracts.OfType<JsonObject>().SelectMany(c=>((JsonArray)c["seriesProfiles"]!).Select(p=>p!.GetValue<string>())).All(covered.Contains),"Every contracted series profile requires a submitted instance; native SD validation alone is insufficient.");
            }

        }else{
            var deps=new JsonArray(artifacts.Where(a=>S(a,"path").StartsWith("archetypes/",StringComparison.Ordinal)&&S(a,"path").EndsWith(".adl",StringComparison.Ordinal)).Select(a=>(JsonNode)new JsonObject{["identifier"]=Path.GetFileNameWithoutExtension(S(a,"path")),["content"]=S(a,"content")}).ToArray());
            if(path.EndsWith(".oet",StringComparison.Ordinal)){
                var compiled=await Native("compile/template",S(artifact,"content"),deps);var opt=compiled?["output"] as JsonObject;var matches=opt is null?[]:artifacts.Where(a=>S(a,"path").EndsWith(".opt",StringComparison.Ordinal)&&Data.Hash(S(a,"content"))==S(opt,"sha256")).ToArray();Check("compiled_outputs",matches.Length==1,"Exactly one stored OPT must equal the actual compiler output byte-for-byte; raw builds retained.",true);
                if(matches.Length==1){terminologyModels.Add(matches[0]);await Native("inspect/opt",S(matches[0],"content"),null);var template=Imports.Xml(S(matches[0],"content")).Descendants().FirstOrDefault(e=>e.Name.LocalName=="template_id")?.Value;var instances=artifacts.Where(a=>S(a,"path").StartsWith("tests/compositions/",StringComparison.Ordinal)&&S(a,"path").EndsWith(".json",StringComparison.Ordinal)).ToArray();Check("instance_inventory",instances.Length>0,"Canonical synthetic instance checks are required; missing evidence is incomplete.");foreach(var i in instances)await Native("validate/composition",S(i,"content"),new JsonArray(new JsonObject{["identifier"]=template,["content"]=S(matches[0],"content")}));}
            }else if(path.EndsWith(".adl",StringComparison.Ordinal)){terminologyModels.Add(artifact);await Native("validate/archetype",S(artifact,"content"),deps);checks.Add(new JsonObject{["name"]="compiled_outputs",["status"]="NOT_APPLICABLE",["reason"]="A standalone archetype has native parse/model validation; it does not claim template compilation."});}
            else Check("source_format",false,"Qualification supports OET/ADL source, not a standalone unbound OPT.");
        }
        var nativePassed=NativeChecksPassed(checks);
        Check("source_integrity",Data.Hash(S(artifact,"content"))==S(source,"sha256"),"Server reads the exact recorded source revision and raw hash.",true);
        Check("native_conformance",nativePassed,"Actual native pipeline in the declared bounded standards profile, not full AOM or clinical equivalence.",true);
        Check("dependencies",nativePassed,"Native compilation/validation resolved the stored complete project dependency context; raw native receipts retained.",true);
        Check("repository_policy",S(repository.Project(project),"status")=="ACTIVE","Active project and complete current bundle under the local mutation lease.",true);
        var requirements=await GovernanceAssessment.Evaluate(repository,source,view,gateway,cancellation);
        foreach(var step in (JsonArray)requirements["steps"]!)checks.Add(step!.DeepClone());
        JsonObject terminology;
        if(actor is null)terminology=new JsonObject{["status"]="INCOMPLETE",["reason"]="Authenticated qualification actor unavailable."};
        else{
            using var remote=new RemoteDefinitions(actor);
            terminology=await GovernanceTerminology.Evaluate(repository,source,terminologyModels,actor,remote,cancellation);
        }
        checks.Add(new JsonObject{["name"]="terminology",["status"]=terminology["status"]!.DeepClone(),["reason"]=terminology["reason"]!.DeepClone()});
        receipts.Add(new JsonObject{["operation"]="requirements_and_review",["report"]=requirements.DeepClone()});
        receipts.Add(new JsonObject{["operation"]="terminology_qualification",["report"]=terminology.DeepClone()});
        var valid=checks.OfType<JsonObject>().All(c=>S(c,"status") is "PASS" or "NOT_APPLICABLE");
        return new JsonObject{["schema"]=2,["origin"]="SERVER_NATIVE_EXECUTOR",["receipt_id"]=Guid.NewGuid().ToString(),["completed_at"]=DateTimeOffset.UtcNow.ToString("O"),["policy"]=Policy,["standard"]=standard,["status"]=valid?"PASS":checks.OfType<JsonObject>().Any(c=>S(c,"status")=="FAIL")?"INVALID":"INCOMPLETE",["release_eligible"]=valid,["qualification_reason"]=valid?"EXACT_NATIVE_AND_INDEPENDENT_REVIEW_EVIDENCE":"QUALIFICATION_PREREQUISITES_INCOMPLETE",["clinical_approval"]=false,["clinical_semantic_assessment"]=requirements["semantic_assessment"]!.DeepClone(),["review_event_hash"]=requirements["review_event_hash"]?.DeepClone(),["content_sha256"]=S(source,"sha256"),["manifest"]=manifest.DeepClone(),["manifest_sha256"]=Digest(manifest),["steps"]=checks,["native_receipts"]=receipts};
    }
    public static bool NativeChecksPassed(JsonArray checks)
    {
        if(checks.OfType<JsonObject>().Count()!=checks.Count)return false;
        var native=checks.OfType<JsonObject>().Where(c=>!S(c,"name").StartsWith("group_",StringComparison.Ordinal)).ToArray();
        return native.Length>0&&native.All(c=>S(c,"status") is "PASS" or "NOT_APPLICABLE");
    }

}
